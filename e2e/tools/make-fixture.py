"""Builds the e2e fake-mic file e2e/fixtures/speech.wav from the eval corpus (not committed:
it is downloaded LibriSpeech speech). Run after preparing the corpus (see README, Evaluation):
    eval/.venv/bin/python e2e/tools/make-fixture.py
"""
import json
from pathlib import Path

import numpy as np
from scipy.io import wavfile

ROOT = Path(__file__).resolve().parents[2]
clips = json.loads((ROOT / "eval/corpus/clips.json").read_text())[:6]
parts = []
for c in clips:
    _, x = wavfile.read(ROOT / f"eval/corpus/clean48/{c['id']}.wav")
    parts += [x.astype(np.float64), np.zeros(int(0.6 * 48000))]
x = np.concatenate(parts)
x *= 10 ** (-24 / 20) / np.sqrt(np.mean(x[np.abs(x) > 1e-3] ** 2))
x += 10 ** (-50 / 20) * np.random.default_rng(5).standard_normal(len(x))  # light room hiss
out = ROOT / "e2e/fixtures/speech.wav"
out.parent.mkdir(parents=True, exist_ok=True)
wavfile.write(out, 48000, (np.clip(x, -1, 1) * 32767).astype(np.int16))
print(f"wrote {out} ({len(x) / 48000:.1f} s)")
