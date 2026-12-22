// Calibrates the auto-tone target: the mean long-term speech balance of clean recordings.
// Uses LibriSpeech test-clean utterances that are NOT in the evaluation set, so the
// evaluation of tone correction is not scored against its own training data.
//
//   node eval/calibrate-tone.ts       → prints the target and writes eval/reports/tone-target.json
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Chain, RnnoiseModule, TONE_BANDS } from "../packages/dsp/src/index.ts";

const root = resolve(import.meta.dirname, "..");
const ls = resolve(root, "eval/corpus/raw/LibriSpeech/test-clean");
const evalSources = new Set(
  (JSON.parse(readFileSync(resolve(root, "eval/corpus/clips.json"), "utf8")) as { source: string }[]).map((c) => c.source),
);
const wasm = RnnoiseModule.fromWasm(readFileSync(resolve(root, "vendor/rnnoise/rnnoise.wasm")));

function decode48(path: string): Float32Array {
  const raw = execFileSync("ffmpeg", ["-loglevel", "error", "-i", path, "-ac", "1", "-ar", "48000", "-f", "f32le", "-"], {
    maxBuffer: 1 << 28,
  });
  return new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4).slice();
}

const picks: string[] = [];
for (const spk of readdirSync(ls).sort()) {
  const files = readdirSync(join(ls, spk), { recursive: true })
    .map(String)
    .filter((f) => f.endsWith(".flac"))
    .sort();
  // Two utterances per speaker, skipping any used for evaluation.
  let n = 0;
  for (const f of files.slice(3)) {
    const rel = `eval/corpus/raw/LibriSpeech/test-clean/${spk}/${f}`;
    if (evalSources.has(rel)) continue;
    picks.push(join(ls, spk, f));
    if (++n === 2) break;
  }
  if (picks.length >= 40) break;
}

const sums = TONE_BANDS.map(() => 0);
const counts = TONE_BANDS.map(() => 0);
for (const p of picks) {
  const x = decode48(p);
  const chain = new Chain(wasm, { tone: { auto: false }, leveler: { enabled: false }, compressor: { enabled: false } });
  const out = new Float32Array(128);
  for (let s = 0; s + 128 <= x.length; s += 128) chain.process(x.subarray(s, s + 128), out);
  chain.getStats().toneRelDb.forEach((v, b) => {
    if (v !== null) {
      sums[b] += v;
      counts[b]++;
    }
  });
  chain.destroy();
}
const target = sums.map((s, b) => +(s / counts[b]).toFixed(1));
mkdirSync(resolve(root, "eval/reports"), { recursive: true });
writeFileSync(
  resolve(root, "eval/reports/tone-target.json"),
  JSON.stringify({ clips: picks.length, bands: TONE_BANDS.map((b) => b.name), targetDb: target }, null, 2),
);
console.log(`tone target from ${picks.length} clean clips:`, Object.fromEntries(TONE_BANDS.map((b, i) => [b.name, target[i]])));
