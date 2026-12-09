"""Audio preparation shared by the server and the tests (numpy only). JS twin: web/engine.js."""
import numpy as np

SAMPLE_RATE = 16000
MAX_AUDIO_SECONDS = 7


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
