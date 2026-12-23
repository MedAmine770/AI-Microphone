"""Scores degraded and processed clips against the clean reference with PESQ (wideband) and STOI.

Both metrics run at 16 kHz, so they cannot see anything above 8 kHz.
Writes eval/reports/m1.json (every score) and eval/reports/m1.md (summary table).
"""
import json
import sys
from pathlib import Path

import numpy as np
from pesq import pesq
from pystoi import stoi
from scipy.io import wavfile
from scipy.signal import resample_poly, welch

ROOT = Path(__file__).resolve().parents[2]
CONDITIONS = ["clean", "hiss", "hum", "thin", "low", "clipping", "laptop", "rumble", "keyboard", "echo"]
VARIANTS = ["full", "full_saved", "full_settled", "hp40_settled", "hp20_settled", "norumble_settled", "denoise_only", "no_denoise"]
WORSE = 0.05  # a PESQ drop smaller than this counts as "no change", not "worse"


def load16(path: Path) -> np.ndarray:
    sr, x = wavfile.read(path)
    x = x.astype(np.float64)
    if sr == 48000:
        x = resample_poly(x, 1, 3)
    elif sr != 16000:
        raise ValueError(f"{path}: {sr} Hz")
    return x


def score(ref: np.ndarray, deg: np.ndarray) -> tuple[float, float]:
    n = min(len(ref), len(deg))
    ref, deg = ref[:n], deg[:n]
    peak = np.max(np.abs(deg)) or 1.0
    deg = deg / peak * 0.5  # PESQ and STOI are level-normalised; this just avoids range issues
    return float(pesq(16000, ref, deg, "wb")), float(stoi(ref, deg, 16000, extended=False))


THIRD_OCT = [125 * 2 ** (k / 3) for k in range(0, 18)]  # 125 Hz .. ~6.3 kHz centres


def band_levels(x: np.ndarray) -> np.ndarray:
    f, p = welch(x, 16000, nperseg=2048)
    out = []
    for fc in THIRD_OCT:
        m = (f >= fc / 2 ** (1 / 6)) & (f < fc * 2 ** (1 / 6))
        out.append(10 * np.log10(p[m].mean() + 1e-20))
    out = np.array(out)
    return out - out.mean()


def tone_error(ref: np.ndarray, deg: np.ndarray) -> float:
    """Mean absolute 1/3-octave level difference (dB), after matching overall level."""
    return float(np.mean(np.abs(band_levels(ref) - band_levels(deg))))


def main() -> None:
    clips = json.loads((ROOT / "eval/corpus/clips.json").read_text())
    rows = []
    for clip in clips:
        ref = load16(ROOT / f"eval/corpus/ref16/{clip['id']}.wav")
        for cond in CONDITIONS:
            deg = load16(ROOT / f"eval/out/degraded/{cond}/{clip['id']}.wav")
            p, s = score(ref, deg)
            rows.append({"clip": clip["id"], "condition": cond, "variant": "unprocessed", "pesq": p, "stoi": s,
                         "tone": tone_error(ref, deg)})
            for v in VARIANTS:
                out = load16(ROOT / f"eval/out/processed/{v}/{cond}/{clip['id']}.wav")
                p, s = score(ref, out)
                rows.append({"clip": clip["id"], "condition": cond, "variant": v, "pesq": p, "stoi": s,
                             "tone": tone_error(ref, out)})
        print(".", end="", file=sys.stderr, flush=True)
    print(file=sys.stderr)
    out = ROOT / "eval/reports"
    out.mkdir(parents=True, exist_ok=True)
    (out / "eval.json").write_text(json.dumps(rows, indent=1))

    def get(cond, variant, key):
        return np.array([r[key] for r in rows if r["condition"] == cond and r["variant"] == variant])

    lines = [
        f"# Evaluation: PESQ / STOI ({len(clips)} clips, {sum(not c['fullband'] for c in clips)} LibriSpeech)",
        "",
        "PESQ wideband (1.0–4.64, higher is better) and STOI (0–1, higher is better), mean over clips.",
        f"'Worse' = clips where the full chain lowered PESQ by more than {WORSE} (STOI: by more than 0.01).",
        "Tone error: mean 1/3-octave level difference from the clean original, 125 Hz-6.3 kHz (dB, lower is better).",
        "",
        "New mic: the chain starts fresh on each 4-10 s clip. Next call: it starts from the state the previous",
        "clip on the same 'mic' (condition) settled on. Settled: it has already heard a few seconds of this clip.",
        "Worse/tone columns use the settled result.",
        "",
        "| Condition | PESQ before | after: new mic | after: next call | after: settled | Δ PESQ (settled) | STOI before | STOI after (settled) | Δ STOI | Worse (PESQ) | Worse (STOI) | Tone error before → after |",
        "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ]
    for cond in CONDITIONS:
        pb, pa = get(cond, "unprocessed", "pesq"), get(cond, "full_settled", "pesq")
        pc = get(cond, "full", "pesq")
        ps = get(cond, "full_saved", "pesq")
        sb, sa = get(cond, "unprocessed", "stoi"), get(cond, "full_settled", "stoi")
        lines.append(
            f"| {cond} | {pb.mean():.2f} | {pc.mean():.2f} | {ps.mean():.2f} | {pa.mean():.2f} | {pa.mean() - pb.mean():+.2f} | "
            f"{sb.mean():.3f} | {sa.mean():.3f} | {sa.mean() - sb.mean():+.3f} | "
            f"{int(((pa - pb) < -WORSE).sum())}/{len(pb)} | {int(((sa - sb) < -0.01).sum())}/{len(sb)} | "
            f"{get(cond, 'unprocessed', 'tone').mean():.1f} → {get(cond, 'full_settled', 'tone').mean():.1f} dB |")
    lines += [
        "",
        "## High-pass tradeoff (settled, mean PESQ)",
        "",
        "Default: 60 Hz, rising to 100 Hz while rumble is detected. Note: several LibriSpeech 'clean' recordings contain real",
        "low rumble (20-70 Hz at -8 to -17 dB of their energy); PESQ counts removing it as damage, because the reference has it.",
        "",
        "| Condition | 60 Hz base (default) | 40 Hz base | 20 Hz (≈ no high-pass) | default, rumble switch off |",
        "|---|---|---|---|---|",
    ]
    for cond in CONDITIONS:
        lines.append(f"| {cond} | {get(cond, 'full_settled', 'pesq').mean():.2f} | {get(cond, 'hp40_settled', 'pesq').mean():.2f} | {get(cond, 'hp20_settled', 'pesq').mean():.2f} | {get(cond, 'norumble_settled', 'pesq').mean():.2f} |")
    lines += [
        "",
        "## What each part contributes (mean PESQ / STOI)",
        "",
        "| Condition | Unprocessed | Full chain (cold) | Full chain (settled) | Noise removal only (cold) | Everything except noise removal (cold) |",
        "|---|---|---|---|---|---|",
    ]
    for cond in CONDITIONS:
        cells = [f"{get(cond, v, 'pesq').mean():.2f} / {get(cond, v, 'stoi').mean():.3f}"
                 for v in ["unprocessed", "full", "full_settled", "denoise_only", "no_denoise"]]
        lines.append(f"| {cond} | " + " | ".join(cells) + " |")
    (out / "eval.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
