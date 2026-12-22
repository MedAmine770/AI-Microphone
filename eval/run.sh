#!/usr/bin/env bash
# Full evaluation: corpus → degrade → run the real chain → PESQ/STOI report (eval/reports/m1.md).
# First time: python3 -m venv eval/.venv && eval/.venv/bin/pip install -r eval/python/requirements.txt
#             and download LibriSpeech test-clean into eval/corpus/raw (see README).
set -euo pipefail
cd "$(dirname "$0")/.."
PY=eval/.venv/bin/python
$PY eval/python/prepare_corpus.py
$PY eval/python/degrade.py
node eval/run-chain.ts
$PY eval/python/score.py
