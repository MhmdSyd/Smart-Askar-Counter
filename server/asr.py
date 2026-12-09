"""Moonshine Arabic ONNX speech-to-text wrapper (+ candidate rescoring)."""
import os
import threading
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

MODEL_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models", "moonshine-ar")
SAMPLE_RATE = 16000
MAX_AUDIO_SECONDS = 7
BOS, EOS = 1, 2


class Recognizer:
    def __init__(self):
        options = ort.SessionOptions()
        options.intra_op_num_threads = 4
        providers = ["CPUExecutionProvider"]
        self.encoder = ort.InferenceSession(
            os.path.join(MODEL_DIR, "encoder_q8.onnx"), sess_options=options, providers=providers)
        self.decoder = ort.InferenceSession(
            os.path.join(MODEL_DIR, "decoder_q8.onnx"), sess_options=options, providers=providers)
        self.tokenizer = Tokenizer.from_file(os.path.join(MODEL_DIR, "tokenizer.json"))
        self.lock = threading.RLock()

    # ---------- audio ----------
    @staticmethod
    def prepare_audio(audio):
        audio = np.asarray(audio, dtype=np.float32)
        if len(audio) == 0:
            raise ValueError("Empty audio")
        if np.sqrt(np.mean(audio ** 2)) < 0.003:
            raise ValueError("Audio is too quiet or silent")

        threshold = max(0.003, np.max(np.abs(audio)) * 0.04)
        active = np.where(np.abs(audio) > threshold)[0]
        if len(active) == 0:
            raise ValueError("No speech detected")
        audio = audio[max(0, active[0] - 3200): min(len(audio), active[-1] + 4800)]
        audio = audio[: MAX_AUDIO_SECONDS * SAMPLE_RATE]

        # Peak-normalize so quiet and loud speakers look the same to the model
        peak = float(np.max(np.abs(audio)))
        if peak > 0:
            audio = audio * min(0.9 / peak, 20.0)

        remainder = len(audio) % 80
        if remainder:
            audio = np.pad(audio, (0, 80 - remainder))
        return audio.astype(np.float32)

    # ---------- steps ----------
    def encode(self, audio):
        audio = self.prepare_audio(audio)
        hidden = self.encoder.run(["hidden_states"], {"input_values": audio.reshape(1, -1)})[0]
        return {"hidden": hidden, "duration": len(audio) / SAMPLE_RATE}

    def _logits(self, hidden, prefix):
        return self.decoder.run(
            ["logits"],
            {"input_ids": np.array([prefix], dtype=np.int64), "encoder_hidden_states": hidden},
        )[0][0]

    def decode(self, prep):
        """Greedy decoding (same as the original script)."""
        tokens = [BOS]
        for _ in range(int(prep["duration"] * 6.5) + 2):
            nxt = int(np.argmax(self._logits(prep["hidden"], tokens)))
            if nxt == EOS:
                break
            tokens.append(nxt)
        return self.tokenizer.decode(tokens[1:], skip_special_tokens=True).strip()

    def score_variants(self, prep, variants):
        """variants: {zikr_id: [text, ...]} -> {zikr_id: best mean log-prob per token}.

        Closed-vocabulary rescoring: instead of asking "what did you hear?", ask the
        decoder "how likely is it that this exact zikr was said?" for each candidate.
        """
        cache = {}  # prefix -> log-probs (shared between candidates)

        def logprobs(prefix):
            key = tuple(prefix)
            if key not in cache:
                logits = self._logits(prep["hidden"], prefix).astype(np.float64)
                m = logits.max()
                cache[key] = logits - (m + np.log(np.exp(logits - m).sum()))
            return cache[key]

        out = {}
        for zid, texts in variants.items():
            best = -np.inf
            for text in texts:
                ids = self.tokenizer.encode(text, add_special_tokens=False).ids
                if not ids:
                    continue
                prefix, total = [BOS], 0.0
                for tok in ids + [EOS]:
                    total += float(logprobs(prefix)[tok])
                    prefix.append(tok)
                best = max(best, total / (len(ids) + 1))
            out[zid] = best
        return out
