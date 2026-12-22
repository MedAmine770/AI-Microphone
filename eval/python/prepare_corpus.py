"""Builds the clean evaluation corpus.

LibriSpeech test-clean (CC BY 4.0): 20 utterances, 10 female + 10 male speakers, 4-10 s each.
Optional own recordings: put WAV files (ideally 48 kHz) in eval/corpus/own/; they are added too.

Writes eval/corpus/clean48/<id>.wav (chain input, 48 kHz) and eval/corpus/ref16/<id>.wav
(scoring reference, 16 kHz) as float32 mono.
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import resample_poly

ROOT = Path(__file__).resolve().parents[2]
LS = ROOT / "eval/corpus/raw/LibriSpeech"
OUT48 = ROOT / "eval/corpus/clean48"
OUT16 = ROOT / "eval/corpus/ref16"
OWN = ROOT / "eval/corpus/own"


def ffmpeg_decode(path: Path, rate: int) -> np.ndarray:
    raw = subprocess.run(
        ["ffmpeg", "-loglevel", "error", "-i", str(path), "-ac", "1", "-ar", str(rate), "-af", "aresample=filter_size=64",
         "-f", "f32le", "-"],
        check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def speakers() -> dict[str, str]:
    out = {}
    for line in (LS / "SPEAKERS.TXT").read_text().splitlines():
        if line.startswith(";"):
            continue
        parts = [p.strip() for p in line.split("|")]
        if len(parts) >= 3 and parts[2] == "test-clean":
            out[parts[0]] = parts[1]
    return out


def pick() -> list[tuple[str, Path]]:
    sex = speakers()
    chosen: list[tuple[str, Path]] = []
    count = {"F": 0, "M": 0}
    for spk in sorted((LS / "test-clean").iterdir(), key=lambda p: int(p.name)):
        s = sex.get(spk.name)
        if s not in count or count[s] >= 10:
            continue
        for flac in sorted(spk.rglob("*.flac")):
            dur = float(subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(flac)],
                check=True, capture_output=True, text=True).stdout)
            if 4.0 <= dur <= 10.0:
                chosen.append((f"ls_{s}_{flac.stem}", flac))
                count[s] += 1
                break
    return chosen


def main() -> None:
    OUT48.mkdir(parents=True, exist_ok=True)
    OUT16.mkdir(parents=True, exist_ok=True)
    meta = []
    for cid, path in pick():
        x16 = ffmpeg_decode(path, 16000)
        x48 = ffmpeg_decode(path, 48000)
        wavfile.write(OUT16 / f"{cid}.wav", 16000, x16)
        wavfile.write(OUT48 / f"{cid}.wav", 48000, x48)
        meta.append({"id": cid, "source": str(path.relative_to(ROOT)), "seconds": round(len(x48) / 48000, 2),
                     "fullband": False})
    for path in sorted(OWN.glob("*.wav")) if OWN.exists() else []:
        cid = f"own_{path.stem}"
        x48 = ffmpeg_decode(path, 48000)
        wavfile.write(OUT48 / f"{cid}.wav", 48000, x48)
        wavfile.write(OUT16 / f"{cid}.wav", 16000, resample_poly(x48, 1, 3).astype(np.float32))
        meta.append({"id": cid, "source": str(path.relative_to(ROOT)), "seconds": round(len(x48) / 48000, 2),
                     "fullband": True})
    (ROOT / "eval/corpus/clips.json").write_text(json.dumps(meta, indent=2))
    print(f"{len(meta)} clips ({sum(m['fullband'] for m in meta)} own)", file=sys.stderr)


if __name__ == "__main__":
    main()
