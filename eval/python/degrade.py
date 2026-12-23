"""Degrades clean 48 kHz speech to imitate bad microphones. Deterministic (fixed seeds).

Conditions (each written to eval/out/degraded/<condition>/<id>.wav):
  clean     unchanged (control: shows what processing does to good audio)
  hiss      broadband hiss, SNR 10 dB
  hum       50 Hz mains hum with harmonics, SNR 10 dB
  thin      cheap-mic tone: 400 Hz high-pass (24 dB/oct), +5 dB peak at 3.5 kHz, 6.5 kHz low-pass
  low       speech at -45 dBFS with preamp hiss at -80 dBFS, 16-bit
  clipping  driven 8 dB into hard clipping
  laptop    thin + fan noise (SNR 12 dB) + speech at -35 dBFS
  rumble    low-frequency rumble below 60 Hz (handling noise / traffic), SNR 5 dB
  keyboard  typing: key press + release clicks in bursts, SNR 10 dB (RMS)
  echo      room reverberation: RT60 0.5 s, direct-to-reverberant ratio +3 dB

All noises and the room response here are synthetic. Real-world noise (keyboards, babble, traffic) is not covered yet.
"""
import json
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.signal import butter, lfilter, sosfilt

ROOT = Path(__file__).resolve().parents[2]
FS = 48000
CONDITIONS = ["clean", "hiss", "hum", "thin", "low", "clipping", "laptop", "rumble", "keyboard", "echo"]


def active_rms(x: np.ndarray) -> float:
    """RMS over 20 ms frames within 30 dB of the loudest frame (rough active speech level)."""
    n = FS // 50
    frames = x[: len(x) // n * n].reshape(-1, n)
    e = np.sqrt((frames ** 2).mean(axis=1) + 1e-20)
    act = e[e > e.max() * 10 ** (-30 / 20)]
    return float(np.sqrt((act ** 2).mean()))


def at_snr(speech: np.ndarray, noise: np.ndarray, snr_db: float) -> np.ndarray:
    g = active_rms(speech) / (np.sqrt((noise ** 2).mean()) * 10 ** (snr_db / 20))
    return speech + g * noise


def pink(n: int, rng: np.random.Generator) -> np.ndarray:
    # Voss-McCartney-ish via 1/f filter (Kellet's coefficients).
    w = rng.standard_normal(n)
    b = [0.049922035, -0.095993537, 0.050612699, -0.004408786]
    a = [1, -2.494956002, 2.017265875, -0.522189400]
    return lfilter(b, a, w)


def peaking(f0: float, gain_db: float, q: float):
    A = 10 ** (gain_db / 40)
    w0 = 2 * np.pi * f0 / FS
    alpha = np.sin(w0) / (2 * q)
    b = [1 + alpha * A, -2 * np.cos(w0), 1 - alpha * A]
    a = [1 + alpha / A, -2 * np.cos(w0), 1 - alpha / A]
    return np.array(b) / a[0], np.array(a) / a[0]


def thin(x: np.ndarray) -> np.ndarray:
    y = sosfilt(butter(4, 400, "highpass", fs=FS, output="sos"), x)
    b, a = peaking(3500, 5, 1.2)
    y = lfilter(b, a, y)
    return sosfilt(butter(2, 6500, "lowpass", fs=FS, output="sos"), y)


def set_level(x: np.ndarray, dbfs: float) -> np.ndarray:
    return x * (10 ** (dbfs / 20) / active_rms(x))


def degrade(x: np.ndarray, cond: str, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = len(x)
    if cond == "clean":
        return x
    if cond == "hiss":
        w = rng.standard_normal(n)
        return at_snr(x, 0.7 * w + 0.3 * pink(n, rng) / 10, 10)
    if cond == "hum":
        t = np.arange(n) / FS
        hum = sum(a * np.sin(2 * np.pi * 50 * k * t + k) for k, a in zip(range(1, 6), [1, 0.5, 0.35, 0.2, 0.1]))
        return at_snr(x, hum, 10)
    if cond == "thin":
        return thin(x)
    if cond == "low":
        y = set_level(x, -45) + 10 ** (-80 / 20) * rng.standard_normal(n)
        return np.round(y * 32767) / 32767
    if cond == "clipping":
        y = set_level(x, -20) * 10 ** (8 / 20)
        peak = np.max(np.abs(y))
        y = y / peak * 10 ** (8 / 20)  # peak 8 dB over full scale
        return np.clip(y, -1, 1)
    if cond == "laptop":
        fan = sosfilt(butter(2, 2000, "lowpass", fs=FS, output="sos"), pink(n, rng))
        y = at_snr(thin(x), fan, 12)
        return set_level(y, -35)
    if cond == "rumble":
        r = np.cumsum(rng.standard_normal(n))  # brown noise
        r = sosfilt(butter(4, 60, "lowpass", fs=FS, output="sos"), r - np.mean(r))
        r = sosfilt(butter(2, 15, "highpass", fs=FS, output="sos"), r)
        return at_snr(x, r, 5)
    if cond == "keyboard":
        return at_snr(x, keyboard(n, rng), 10)
    if cond == "echo":
        return reverb(x, rng)
    raise ValueError(cond)


def click(rng: np.random.Generator) -> np.ndarray:
    """One key transient: a short bright burst plus a small low thump."""
    m = int(0.012 * FS)
    t = np.arange(m) / FS
    burst = rng.standard_normal(m) * np.exp(-t / 0.0015)
    burst = sosfilt(butter(2, [1500, 6000], "bandpass", fs=FS, output="sos"), burst)
    thump = np.sin(2 * np.pi * 220 * t) * np.exp(-t / 0.004) * 0.3
    return burst + thump * np.max(np.abs(burst))


def keyboard(n: int, rng: np.random.Generator) -> np.ndarray:
    out = np.zeros(n)
    t = rng.uniform(0, 0.5)
    while t < n / FS - 0.2:
        burst_end = t + rng.uniform(1.0, 3.0)  # a burst of typing
        while t < min(burst_end, n / FS - 0.2):
            for offset, gain in ((0.0, 1.0), (rng.uniform(0.07, 0.12), 0.6)):  # press, release
                i = int((t + offset) * FS)
                c = click(rng) * gain * rng.uniform(0.6, 1.2)
                out[i:i + len(c)] += c[: max(0, n - i)]
            t += rng.exponential(1 / 7)  # ~7 keys per second
        t = burst_end + rng.uniform(0.3, 1.5)  # pause between bursts
    return out


def reverb(x: np.ndarray, rng: np.random.Generator, rt60: float = 0.5, drr_db: float = 3.0) -> np.ndarray:
    """Synthetic room: direct path at t=0 plus exponentially decaying diffuse tail (no added delay)."""
    m = int(rt60 * 1.2 * FS)
    t = np.arange(m) / FS
    tail = rng.standard_normal(m) * np.exp(-6.91 * t / rt60)
    tail[: int(0.002 * FS)] = 0  # reflections start after 2 ms
    tail = sosfilt(butter(1, 4000, "lowpass", fs=FS, output="sos"), tail)  # walls absorb highs
    tail *= 10 ** (-drr_db / 20) / np.sqrt(np.sum(tail ** 2))
    h = tail
    h[0] = 1.0
    y = np.convolve(x, h)[: len(x)]
    return y * (active_rms(x) / active_rms(y))


def main() -> None:
    clips = json.loads((ROOT / "eval/corpus/clips.json").read_text())
    stats = {}
    for i, clip in enumerate(clips):
        sr, x = wavfile.read(ROOT / f"eval/corpus/clean48/{clip['id']}.wav")
        assert sr == FS
        x = set_level(x.astype(np.float64), -26)  # common starting level
        for cond in CONDITIONS:
            y = degrade(x, cond, seed=1000 + i)
            out = ROOT / f"eval/out/degraded/{cond}/{clip['id']}.wav"
            out.parent.mkdir(parents=True, exist_ok=True)
            wavfile.write(out, FS, y.astype(np.float32))
            if cond == "clipping":
                stats.setdefault("clipped_fraction", []).append(float(np.mean(np.abs(y) >= 0.999)))
    if "clipped_fraction" in stats:
        print(f"clipping: mean {100 * np.mean(stats['clipped_fraction']):.1f}% of samples clipped")


if __name__ == "__main__":
    main()
