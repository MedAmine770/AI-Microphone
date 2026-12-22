# Results

## Milestone 1 (2026-12-22): audio chain, offline

20 LibriSpeech test-clean clips (10 female, 10 male speakers, 4–10 s), degraded 7 ways, run
through the real chain (same code as the extension, v0.1 defaults), scored against the clean
original. Full per-clip scores: `eval/reports/m1.json`. Regenerate: `npm run eval`.

**Settled** = the chain had already heard a few seconds of the speaker (as in a real call).
**Cold** = fresh start on each short clip. Both are reported; cold start is a real cost in the first ~1.5 s.

| Condition | PESQ before | after (cold) | after (settled) | Δ settled | STOI before | after (settled) | Clips worse (PESQ) | Tone error before → after |
|---|---|---|---|---|---|---|---|---|
| clean (control) | 4.64 | 4.10 | 4.30 | **−0.35** | 1.000 | 0.994 | **20/20** | 0.0 → 0.7 dB |
| hiss (SNR 10 dB) | 1.26 | 2.13 | 2.20 | **+0.94** | 0.913 | 0.932 | 0/20 | 1.5 → 0.8 dB |
| hum (50 Hz, SNR 10 dB) | 1.84 | 2.62 | 2.71 | **+0.86** | 0.974 | 0.972 | 0/20 | 0.2 → 0.8 dB |
| thin (cheap-mic tone) | 4.02 | 3.87 | 4.13 | +0.11 | 0.967 | 0.966 | 0/20 | 10.0 → 8.6 dB |
| low (−45 dBFS) | 3.77 | 3.34 | 3.74 | −0.03 | 0.996 | 0.994 | 6/20 | 0.0 → 0.5 dB |
| clipping (1.8% of samples) | 3.52 | 3.23 | 3.45 | **−0.07** | 0.981 | 0.976 | **10/20** | 0.4 → 0.9 dB |
| laptop (thin + fan + quiet) | 1.47 | 2.01 | 1.95 | **+0.48** | 0.811 | 0.856 | 0/20 | 5.1 → 5.3 dB |

PESQ wideband 1.0–4.64; STOI 0–1; "worse" = PESQ drop > 0.05. Tone error = mean ⅓-octave level
difference from the original, 125 Hz–6.3 kHz.

### Where it helps
- **Noise and hum:** the big wins (+0.86 to +0.94 PESQ), all from RNNoise. Hum is removed by RNNoise
  even with the hum notch off; the notch is for the tuning agent to switch on (Milestone 4).
- **Laptop mic:** +0.48 PESQ and the best intelligibility gain (STOI +0.045).

### Where it gets worse (honest list)
1. **Clean speech: −0.35 PESQ, every clip.** About 0.2 of this is the 80 Hz high-pass: PESQ penalises
   its low-frequency phase shift (a textbook scipy filter scores *worse*, 4.29; a zero-phase one,
   impossible live, 4.51). The rest is RNNoise, which still runs at 20% strength on a clean mic.
   Whether this is audible needs a listening check: compare `eval/out/degraded/clean/*` with
   `eval/out/processed/full_settled/clean/*`.
2. **Clipping: −0.07 PESQ, half the clips worse.** The chain does no de-clipping, and RNNoise slightly
   damages distorted speech. A clipped mic can only be fixed by lowering its input gain; the coach
   (Milestone 4) will say so.
3. **Cold start:** the first ~1.5 s of a call is worse while the leveler and noise estimate settle
   (e.g. low: 3.34 cold vs 3.74 settled). Milestone 4 can start from the test-page measurement.
4. **Tone correction barely moves PESQ/STOI.** These metrics largely ignore spectral balance, so I
   added the tone-error column. "thin" improves 10.0 → 8.6 dB; most of what's left is the 125–300 Hz
   region the cheap mic didn't capture, which the chain deliberately does not invent.
   On "laptop" the error rises slightly (5.1 → 5.3) because removing fan noise exposes the missing lows.
5. Hum and clean pick up ~0.6 dB of tone error (auto tone and the high-pass). A ±3 dB dead band
   already reduced clean from 1.1 to 0.7 dB.

### Fixes made during this milestone (found by the evaluation)
- Compressor detector followed the raw waveform and distorted the voice (STOI 0.940 on clean).
  Rebuilt with a 10 ms RMS detector and gain smoothing (→ 0.993). Defaults made gentler.
- RNNoise at full strength hurt clean, thin and clipped speech. Strength now follows the measured SNR
  (full at ≤ 15 dB, down to 20% at ≥ 40 dB). The noise floor uses a minimum tracker; a voice-gated
  estimate read 15 dB SNR on a clean signal.
- Auto-tone target calibrated on 40 clean clips that are not in the evaluation set.

### Limits of this evaluation
- Synthetic noises only (white/pink hiss, mains hum, low-passed pink "fan"). No keyboards, babble,
  traffic or reverberant rooms yet.
- PESQ and STOI work at 16 kHz and see nothing above 8 kHz; LibriSpeech has nothing above 8 kHz
  either. Your own 48 kHz recordings (`eval/corpus/own/`) are supported but none are in yet.
- One default setting for everyone. The tuning agents (Milestone 4) are meant to close the gap per mic.

## Latency (rechecked)

| Part | Samples @ 48 kHz | ms |
|---|---|---|
| RNNoise frame buffering | 480 | 10.0 |
| RNNoise algorithmic delay (measured by cross-correlation: 479–480) | 480 | 10.0 |
| Limiter look-ahead | 48 | 1.0 |
| **Chain total (unit-tested)** | **1008** | **21.0** |
| Web Audio graph (mic source → worklet → output track), resampling | to be measured in Milestone 2 | est. 3–15 |

RNNoise does add 10 ms on top of its 10 ms frame. The plan's 18 ms estimate was low;
the chain alone is 21 ms. The end-to-end figure, measured in Chrome with a fake mic, is a Milestone 2
test with the 40 ms limit. If it comes in high, the limiter look-ahead (1 ms) and frame buffering
(could be 448 instead of 480 samples for 128-sample blocks) are the only cheap savings.

## CPU

| | Per 10 ms frame (RNNoise only) | Whole chain, % of one core |
|---|---|---|
| WebAssembly, Node | 0.12 ms | 1.2% |
| Plain-JS build, Node | 0.55 ms | ≈ 5–6% (unit test limit: 25%) |
| Plain-JS build, Chromium worklet (site check) | 0.63 ms | — |

Measured on this Mac. Slow laptops may be 3–4× slower: the plain-JS build would then use about
20–25% of a core. That's the case where Milestone 2 falls back to Chrome's own noise suppression.
