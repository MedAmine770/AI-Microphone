# ClearMic

Makes a cheap microphone sound closer to a good one, live, on your own computer.
Stage 1 is a Chrome extension (in progress). Status: **Milestone 1 done — the audio chain, its tests and a first PESQ/STOI evaluation.**

- Site check (which call sites can run the chain): [docs/SITECHECK.md](docs/SITECHECK.md)
- Evaluation results and known weaknesses: [docs/RESULTS.md](docs/RESULTS.md)

## The audio chain (`packages/dsp`)

```
mic → 80 Hz high-pass → hum notch (off by default) → RNNoise → auto tone → EQ → leveler → compressor → limiter
```

Plain TypeScript, so the same code runs in Chrome's AudioWorklet and in Node for testing.
Added delay: 1008 samples = 21 ms (RNNoise 20 ms, limiter 1 ms). If anything fails, the block
passes the plain mic through; it never outputs silence for audio it received.
RNNoise runs as WebAssembly where the site allows it, and as plain JavaScript (identical output) where it doesn't.

## Try it

Requirements: Node 22+, Python 3.11+, ffmpeg.

```bash
npm install
npm test                 # 27 unit tests
npm run typecheck

# Evaluation (first time only: Python env + 350 MB LibriSpeech download)
python3 -m venv eval/.venv && eval/.venv/bin/pip install -r eval/python/requirements.txt
mkdir -p eval/corpus/raw && curl -L https://www.openslr.org/resources/12/test-clean.tar.gz | tar xz -C eval/corpus/raw
npm run eval             # writes eval/reports/m1.md
```

Listen to the results: `eval/out/degraded/<condition>/<clip>.wav` (before) and
`eval/out/processed/full_settled/<condition>/<clip>.wav` (after).

**Your own recordings:** put 48 kHz mono WAV files of clean speech in `eval/corpus/own/` and run
`npm run eval` again. They are degraded and scored like the LibriSpeech clips.

## Layout

```
packages/dsp/      audio chain + unit tests
vendor/rnnoise/    RNNoise WebAssembly (from @jitsi/rnnoise-wasm) and its plain-JS build
eval/              corpus prep, degradations, chain runner, PESQ/STOI scoring
sitecheck/         probe extension used for the site check
docs/              results
```

Licences: RNNoise BSD-3-Clause; @jitsi/rnnoise-wasm Apache-2.0; LibriSpeech CC BY 4.0.
