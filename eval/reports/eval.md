# Evaluation: PESQ / STOI (20 clips, 20 LibriSpeech)

PESQ wideband (1.0–4.64, higher is better) and STOI (0–1, higher is better), mean over clips.
'Worse' = clips where the full chain lowered PESQ by more than 0.05 (STOI: by more than 0.01).
Tone error: mean 1/3-octave level difference from the clean original, 125 Hz-6.3 kHz (dB, lower is better).

New mic: the chain starts fresh on each 4-10 s clip. Next call: it starts from the state the previous
clip on the same 'mic' (condition) settled on. Settled: it has already heard a few seconds of this clip.
Worse/tone columns use the settled result.

| Condition | PESQ before | after: new mic | after: next call | after: settled | Δ PESQ (settled) | STOI before | STOI after (settled) | Δ STOI | Worse (PESQ) | Worse (STOI) | Tone error before → after |
|---|---|---|---|---|---|---|---|---|---|---|---|
| clean | 4.64 | 4.38 | 4.32 | 4.37 | -0.28 | 1.000 | 0.996 | -0.004 | 18/20 | 1/20 | 0.0 → 0.6 dB |
| hiss | 1.26 | 1.84 | 1.83 | 2.25 | +0.99 | 0.913 | 0.934 | +0.021 | 0/20 | 0/20 | 1.5 → 0.8 dB |
| hum | 1.84 | 2.50 | 2.60 | 2.82 | +0.98 | 0.974 | 0.972 | -0.002 | 0/20 | 1/20 | 0.2 → 0.7 dB |
| thin | 4.02 | 4.05 | 4.05 | 4.13 | +0.12 | 0.967 | 0.969 | +0.003 | 0/20 | 0/20 | 10.0 → 8.7 dB |
| low | 3.77 | 3.38 | 3.63 | 3.73 | -0.04 | 0.996 | 0.994 | -0.002 | 6/20 | 1/20 | 0.0 → 0.5 dB |
| clipping | 3.52 | 3.38 | 3.39 | 3.46 | -0.06 | 0.981 | 0.977 | -0.004 | 9/20 | 2/20 | 0.4 → 0.8 dB |
| laptop | 1.47 | 1.85 | 1.88 | 2.06 | +0.59 | 0.811 | 0.861 | +0.049 | 0/20 | 0/20 | 5.1 → 5.8 dB |
| rumble | 2.76 | 3.74 | 3.92 | 3.98 | +1.22 | 0.998 | 0.995 | -0.004 | 0/20 | 1/20 | 0.0 → 0.6 dB |
| keyboard | 1.23 | 1.24 | 1.24 | 1.25 | +0.02 | 0.851 | 0.854 | +0.003 | 0/20 | 1/20 | 2.6 → 2.4 dB |
| echo | 1.31 | 1.30 | 1.30 | 1.31 | +0.01 | 0.754 | 0.754 | -0.000 | 1/20 | 1/20 | 1.2 → 1.3 dB |

## High-pass tradeoff (settled, mean PESQ)

Default: 60 Hz, rising to 100 Hz while rumble is detected. Note: several LibriSpeech 'clean' recordings contain real
low rumble (20-70 Hz at -8 to -17 dB of their energy); PESQ counts removing it as damage, because the reference has it.

| Condition | 60 Hz base (default) | 40 Hz base | 20 Hz (≈ no high-pass) | default, rumble switch off |
|---|---|---|---|---|
| clean | 4.37 | 4.38 | 4.40 | 4.44 |
| hiss | 2.25 | 2.23 | 2.23 | 2.22 |
| hum | 2.82 | 2.83 | 2.82 | 2.66 |
| thin | 4.13 | 4.14 | 4.14 | 4.13 |
| low | 3.73 | 3.74 | 3.73 | 3.77 |
| clipping | 3.46 | 3.46 | 3.46 | 3.51 |
| laptop | 2.06 | 2.06 | 2.07 | 2.06 |
| rumble | 3.98 | 3.99 | 3.98 | 3.57 |
| keyboard | 1.25 | 1.25 | 1.25 | 1.26 |
| echo | 1.31 | 1.31 | 1.31 | 1.30 |

## What each part contributes (mean PESQ / STOI)

| Condition | Unprocessed | Full chain (cold) | Full chain (settled) | Noise removal only (cold) | Everything except noise removal (cold) |
|---|---|---|---|---|---|
| clean | 4.64 / 1.000 | 4.38 / 0.996 | 4.37 / 0.996 | 4.38 / 0.998 | 4.40 / 0.996 |
| hiss | 1.26 / 0.913 | 1.84 / 0.929 | 2.25 / 0.934 | 1.86 / 0.931 | 1.26 / 0.909 |
| hum | 1.84 / 0.974 | 2.50 / 0.971 | 2.82 / 0.972 | 2.51 / 0.973 | 2.03 / 0.970 |
| thin | 4.02 / 0.967 | 4.05 / 0.964 | 4.13 / 0.969 | 4.02 / 0.966 | 4.03 / 0.964 |
| low | 3.77 / 0.996 | 3.38 / 0.991 | 3.73 / 0.994 | 3.70 / 0.994 | 3.33 / 0.991 |
| clipping | 3.52 / 0.981 | 3.38 / 0.975 | 3.46 / 0.977 | 3.46 / 0.968 | 3.38 / 0.976 |
| laptop | 1.47 / 0.811 | 1.85 / 0.845 | 2.06 / 0.861 | 1.85 / 0.848 | 1.50 / 0.807 |
| rumble | 2.76 / 0.998 | 3.74 / 0.993 | 3.98 / 0.995 | 3.75 / 0.996 | 3.74 / 0.994 |
| keyboard | 1.23 / 0.851 | 1.24 / 0.852 | 1.25 / 0.854 | 1.24 / 0.853 | 1.22 / 0.848 |
| echo | 1.31 / 0.754 | 1.30 / 0.753 | 1.31 / 0.754 | 1.32 / 0.751 | 1.29 / 0.754 |
