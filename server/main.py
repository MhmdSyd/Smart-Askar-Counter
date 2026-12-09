import os
import json
import time
import wave
import numpy as np
from typing import Optional
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from asr import Recognizer
from audio import SAMPLE_RATE
from azkar import match_azkar, scoring_variants

BASE = os.path.dirname(os.path.abspath(__file__))
DEBUG_DIR = os.path.join(BASE, "debug")
WEB_DIR = os.path.join(BASE, "..", "web")

# --- defaults (the app sends its own values with every request) ---
RESCORE = os.environ.get("RESCORE", "1") == "1"
RESCORE_MIN = float(os.environ.get("RESCORE_MIN", "-2"))
RESCORE_MARGIN = float(os.environ.get("RESCORE_MARGIN", "0.7"))
RESCORE_MAX_SEC = float(os.environ.get("RESCORE_MAX_SEC", "3.5"))
DEBUG_AUDIO = os.environ.get("DEBUG_AUDIO", "1") == "1"

state = {}


@asynccontextmanager
async def lifespan(app):
    print("Loading Moonshine Arabic ONNX...")
    state["asr"] = Recognizer()
    print("Model loaded.")
    yield


app = FastAPI(lifespan=lifespan)
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


def parse_payload(body: bytes):
    """Body = 4-byte big-endian JSON length + JSON {"azkar": [...]} + raw 16 kHz mono int16 PCM."""
    if len(body) < 4:
        raise ValueError("payload too short")
    n = int.from_bytes(body[:4], "big")
    meta = json.loads(body[4:4 + n].decode("utf-8"))
    return meta.get("azkar", []), body[4 + n:]


def _save_debug(pcm, info):
    """Keep each utterance + what the model heard, so errors can be studied."""
    if not DEBUG_AUDIO:
        return
    os.makedirs(DEBUG_DIR, exist_ok=True)
    if len(os.listdir(DEBUG_DIR)) > 800:
        return
    name = time.strftime("%Y%m%d-%H%M%S") + f"-{int(time.time() * 1000) % 1000:03d}"
    with wave.open(os.path.join(DEBUG_DIR, name + ".wav"), "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SAMPLE_RATE)
        w.writeframes(pcm)
    with open(os.path.join(DEBUG_DIR, "log.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"file": name + ".wav", **info}, ensure_ascii=False) + "\n")


def _process(pcm: bytes, azkar, rescore: bool, rmin: float, rmar: float):
    audio = np.frombuffer(pcm[: len(pcm) // 2 * 2], dtype="<i2").astype(np.float32) / 32768.0
    asr = state["asr"]
    rescued, scores = False, None

    with asr.lock:
        try:
            prep = asr.encode(audio)
        except ValueError:
            return {"text": "", "matches": [], "rescued": False}

        text = asr.decode(prep)
        matches = match_azkar(text, azkar)

        # Nothing matched: the model probably heard a similar-sounding wrong word.
        # Ask the decoder which known zikr is the most likely instead.
        if not matches and rescore and len(azkar) >= 2 and prep["duration"] <= RESCORE_MAX_SEC:
            try:
                scores = asr.score_variants(prep, scoring_variants(azkar))
                ranked = sorted(scores.items(), key=lambda kv: kv[1], reverse=True)
                if (ranked[0][1] >= rmin and ranked[0][1] - ranked[1][1] >= rmar):
                    matches, rescued = [ranked[0][0]], True
            except Exception as e:  # never break counting because of rescoring
                print("Rescoring failed:", e)

    info = {"text": text, "matches": matches, "rescued": rescued,
            "duration": round(prep["duration"], 2)}
    if scores:
        info["top_scores"] = {k: round(v, 2) for k, v in
                              sorted(scores.items(), key=lambda kv: kv[1], reverse=True)[:3]}
    _save_debug(pcm, info)
    print(info)
    return {"text": text, "matches": matches, "rescued": rescued}


@app.post("/api/transcribe")
async def transcribe(request: Request, rescore: Optional[int] = None,
                     rmin: Optional[float] = None, rmar: Optional[float] = None):
    """See parse_payload(). Query params come from the app's Settings."""
    body = await request.body()
    try:
        azkar, pcm = parse_payload(body)
    except Exception:
        raise HTTPException(status_code=400, detail="bad payload")
    if len(pcm) < 3200:  # < 0.1 s
        return {"text": "", "matches": [], "rescued": False}
    return await run_in_threadpool(
        _process, pcm, azkar,
        RESCORE if rescore is None else bool(rescore),
        RESCORE_MIN if rmin is None else rmin,
        RESCORE_MARGIN if rmar is None else rmar,
    )


# Must be last: serves the web UI (index.html, app.js, azkar.json, ...) from /
app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
