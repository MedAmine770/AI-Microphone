# ClearMic

Makes a cheap microphone sound closer to a good one, live, on your own computer.
Stage 1 is a Chrome extension (in progress). Status: **Milestones 2+3 done — the extension works end to end (tested in Chromium with a fake mic); not yet tried on a real call.**

- Site check (which call sites can run the chain): [docs/SITECHECK.md](docs/SITECHECK.md)
- Evaluation results and known weaknesses: [docs/RESULTS.md](docs/RESULTS.md)
- Earlier Python desktop app (kept as-is, not part of ClearMic): [legacy-desktop/](legacy-desktop/)

## The audio chain (`packages/dsp`)

```
mic → 60 Hz high-pass (100 Hz while rumble is detected) → hum notch (off by default) → RNNoise (eases off on clean mics) → auto tone → EQ → leveler → compressor → limiter
```

Plain TypeScript, so the same code runs in Chrome's AudioWorklet and in Node for testing.
Added delay: 1008 samples = 21 ms (RNNoise 20 ms, limiter 1 ms). If anything fails, the block
passes the plain mic through; it never outputs silence for audio it received.
RNNoise runs as WebAssembly where the site allows it, and as plain JavaScript (identical output) where it doesn't.

## Load the extension

```bash
npm install
npm run build            # → packages/extension/dist
```

Chrome → `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → pick
`packages/extension/dist`. Click the ClearMic icon for status and switches; **Test your mic** opens
the before/after test page.

## Tests

```bash
npm test                 # 42 unit tests (audio chain + popup status)
npm run e2e              # 14 end-to-end tests in Chromium with a fake mic (build first)
E2E_HEADED=1 npm run e2e # same, on your real audio device; also enforces the 40 ms delay limit
```

The e2e fake mic `e2e/fixtures/speech.wav` (6 LibriSpeech clips) is built locally, never committed:
prepare the eval corpus, then run `eval/.venv/bin/python e2e/tools/make-fixture.py`.

## Evaluation

Requirements: Node 22+, Python 3.11+, ffmpeg.

```bash
npm install
npm run typecheck

# Evaluation (first time only: Python env + 350 MB LibriSpeech download)
python3 -m venv eval/.venv && eval/.venv/bin/pip install -r eval/python/requirements.txt
mkdir -p eval/corpus/raw && curl -L https://www.openslr.org/resources/12/test-clean.tar.gz | tar xz -C eval/corpus/raw
npm run eval             # writes eval/reports/eval.md
```

Listen to the results: `eval/out/degraded/<condition>/<clip>.wav` (before) and
`eval/out/processed/full_settled/<condition>/<clip>.wav` (after).

**Your own recordings:** put 48 kHz mono WAV files of clean speech in `eval/corpus/own/` and run
`npm run eval` again. They are degraded and scored like the LibriSpeech clips.

## Layout

```
packages/dsp/      audio chain + unit tests
packages/extension/ Chrome extension: page script, worklet, popup, test page, e2e-facing hooks
e2e/               end-to-end tests (Playwright)
vendor/rnnoise/    RNNoise WebAssembly (from @jitsi/rnnoise-wasm) and its plain-JS build
eval/              corpus prep, degradations, chain runner, PESQ/STOI scoring
sitecheck/         probe extension used for the site check
docs/              results
```

Licences: RNNoise BSD-3-Clause; @jitsi/rnnoise-wasm Apache-2.0; LibriSpeech CC BY 4.0.
