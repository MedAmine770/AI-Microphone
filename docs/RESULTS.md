# Results

## Milestones 2+3 (2026-12-23): the extension, end to end

### Done-means checklist

| Requirement | Result | How it was checked |
|---|---|---|
| Load the extension and use it on a call | ✅ on a local call page; **real call not yet tried** (needs your accounts) | `npm run e2e`: 14/14 pass (Chromium, fake mic playing real speech) |
| Test page plays before/after at matched loudness | ✅ played loudness differs by 0.00 LU | e2e: records 6 s, reads the loudness of both played versions |
| Total added delay measured, under 40 ms | ✅ 30–31 ms on the call page (5/5 measurements, headless). Real audio device: chain 21 ms + browser plumbing 5–13 ms = 26–34 ms | Cross-correlation of the real mic vs the track the site gets, same recording path. See note below |
| Stopping the mic releases it | ✅ also with clones: released only when the last copy stops | e2e: state of the real mic track |
| Unplugging is handled | ✅ the site's track ends and fires `ended`; the popup says so | e2e: simulated unplug (real mic track ends) |
| On failure: normal mic, never silence | ✅ the site gets the normal mic with Chrome's noise suppression back; popup: "Not active on this call" + what to do | e2e: forced failure |
| Strict security policy (no WebAssembly) | ✅ runs the plain-JS noise removal | e2e: page with `script-src 'self'` |
| Popup tells the truth | ✅ Working / Not active on this call (+ what to do) / Off / Off for this site | e2e on real popup + 11 unit tests |
| Next call starts from saved settings | ✅ saved per mic (last 20 mics), restored on the next call | e2e + unit tests |

**About the delay number.** ClearMic's own chain adds exactly 21 ms (1008 samples: RNNoise 20 ms,
limiter 1 ms). On top of that, Chrome adds its own buffering whenever audio goes into and out of an
audio engine. Measured with *no* processing at all: 5–13 ms on this Mac's real audio device, but
15–65 ms in headless Chromium, which uses a fake speaker with a coarse clock and varies from one
engine to the next. So headless numbers are not a fair test of the 40 ms limit: the e2e suite reports
them and checks the limit only with `E2E_HEADED=1` (real device). I could not finish the headed e2e
run (the Mac's audio stopped responding to headed browsers mid-session, with or without ClearMic),
so the real-device figure comes from the separate plumbing measurement + the fixed 21 ms.
**Please press "Check delay" on the test page on your machine** — that is the honest final check.
(In headless, the test page's own delay check reads ~76 ms for the reason above.)

### Paused audio (returning user, permission already granted)

The site asks for the mic as the page loads, before any click. Fix built in: ClearMic opens the real
mic *first*, then starts its audio engine (Chrome lets an audio engine run once a mic is live).

| Test | Runs | Working | Fell back |
|---|---|---|---|
| Local page, mic requested on load, no click | 5 | 5 | 0 |
| Same, strict security policy | 5 | 5 | 0 |

Not yet measured on the real Meet / Zoom / Discord / free Teams call pages: they need signed-in
accounts I don't have. The mechanism is the same on every site (Chrome's autoplay rule), so I expect
the same result, but that is unconfirmed. If it does fall back, the popup says "Not active on this
call" with: click the page, then turn your mic off and on. **Proposed simplest fix if it happens:**
ClearMic restarts its engine on your next click and swaps the processed audio in, with no mic toggle.
Not built, because the local tests show no fallback to fix.

### Evaluation: now with rumble, keyboard and room echo

Same 20 clips. Settled = a few seconds into the call. Full table: `eval/reports/eval.md`.

| Condition | PESQ before | after (settled) | Δ | M1 Δ | Clips worse |
|---|---|---|---|---|---|
| clean | 4.64 | 4.37 | **−0.28** | −0.35 | 18/20 |
| hiss | 1.26 | 2.25 | +0.99 | +0.94 | 0/20 |
| hum | 1.84 | 2.82 | +0.98 | +0.86 | 0/20 |
| thin | 4.02 | 4.13 | +0.12 | +0.11 | 0/20 |
| low | 3.77 | 3.73 | −0.04 | −0.03 | 6/20 |
| clipping | 3.52 | 3.46 | −0.06 | −0.07 | 9/20 |
| laptop | 1.47 | 2.06 | +0.59 | +0.48 | 0/20 |
| rumble (new) | 2.76 | 3.98 | +1.22 | — | 0/20 |
| keyboard (new) | 1.23 | 1.25 | **+0.02** | — | 0/20 |
| room echo (new) | 1.31 | 1.31 | **+0.01** | — | 1/20 |

**Bad results, plainly:** keyboard clicks and room echo are essentially not fixed (+0.02, +0.01).
RNNoise doesn't remove sharp clicks well, and nothing in the chain removes echo/reverb. Clean speech
still loses 0.28 PESQ (target was 0.10).

**Clean-speech tradeoff (target ≤ 0.10 loss not met).** Where the loss comes from:

| Setting | clean | hum | rumble | hiss | laptop |
|---|---|---|---|---|---|
| Default: 60 Hz, rises to 100 Hz on rumble | 4.37 (−0.28) | 2.82 | 3.98 | 2.25 | 2.06 |
| Rumble switch off (always 60 Hz) | 4.44 (−0.20) | 2.66 | 3.57 | 2.22 | 2.06 |
| No high-pass at all (20 Hz) | 4.40 (−0.24) | 2.82 | 3.98 | 2.23 | 2.07 |

- Several LibriSpeech "clean" recordings contain real low rumble (20–70 Hz at −8 to −17 dB of their
  energy). The rumble switch correctly removes it, and PESQ counts that as damage because the
  reference still has it. Scored against a rumble-free copy of the reference, the default chain is the
  *best* of these settings (4.38 vs 4.27 for unprocessed).
- Turning the rumble switch off would save 0.08 on clean but give up 0.41 on rumble and 0.16 on hum.
  **I kept it on.** Your call if you'd rather favour clean mics.
- Noise removal is fully off on clean mics (strength 0), as you asked. It now reaches full strength at
  ≤ 20 dB measured SNR (was 15 dB): this cost 0.01 on clean and gained hum +0.24, laptop +0.07, low +0.06.
- The rest (~0.1) is the high-pass phase shift and leveling; I stopped tuning there.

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
