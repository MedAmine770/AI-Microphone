// Runs the real ClearMic chain (same code as the extension) over every degraded clip.
// Output is trimmed by the chain's latency so it lines up with the reference for scoring.
//
//   node eval/run-chain.ts
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Chain, RnnoiseModule } from "../packages/dsp/src/index.ts";
import { readWav, writeWav } from "./wav.ts";

const root = resolve(import.meta.dirname, "..");
const wasm = RnnoiseModule.fromWasm(readFileSync(resolve(root, "vendor/rnnoise/rnnoise.wasm")));

/** Variants isolate what each part of the chain contributes. */
export const VARIANTS: Record<string, unknown> = {
  full: {}, // the v0.1 defaults
  denoise_only: { tone: { auto: false }, leveler: { enabled: false }, compressor: { enabled: false } },
  no_denoise: { noise: { enabled: false } },
  // Same as full, but the chain first hears the clip once (like a user a few seconds into a call),
  // so the leveler and noise estimate have settled. Cold start is the 'full' variant.
  full_settled: {},
  // Next call on the same mic: starts from the state the previous clip (same condition) settled on.
  full_saved: {},
  // Tradeoff check: 40 Hz, or 20 Hz (effectively no high-pass), instead of 60 Hz (settled).
  hp40_settled: { highpassHz: 40 },
  hp20_settled: { highpassHz: 20 },
  // Tradeoff check: never switch to the 100 Hz rumble filter.
  norumble_settled: { rumbleAuto: false },
};
const SETTLED = new Set(["full_settled", "hp40_settled", "hp20_settled", "norumble_settled"]);
const SAVED = new Set(["full_saved"]);

const degradedDir = resolve(root, "eval/out/degraded");
const conditions = readdirSync(degradedDir);
const timing: Record<string, { audioSec: number; cpuMs: number }> = {};

for (const [variant, settings] of Object.entries(VARIANTS)) {
  for (const cond of conditions) {
    const outDir = resolve(root, `eval/out/processed/${variant}/${cond}`);
    mkdirSync(outDir, { recursive: true });
    let saved: unknown = null;
    for (const f of readdirSync(resolve(degradedDir, cond)).filter((f) => f.endsWith(".wav")).sort()) {
      const { fs, data } = readWav(resolve(degradedDir, cond, f));
      if (fs !== 48000) throw new Error(`${f}: expected 48 kHz`);
      const chain = new Chain(wasm, settings);
      const L = chain.latency;
      if (SAVED.has(variant) && saved) chain.restoreState(saved);
      if (SETTLED.has(variant)) {
        const tmp = new Float32Array(128);
        for (let s = 0; s + 128 <= data.length; s += 128) chain.process(data.subarray(s, s + 128), tmp);
      }
      // Pad the end by the latency so no speech is cut off.
      const input = new Float32Array(data.length + L);
      input.set(data);
      const out = new Float32Array(input.length);
      const t0 = performance.now();
      for (let s = 0; s < input.length; s += 128) {
        const e = Math.min(input.length, s + 128);
        chain.process(input.subarray(s, e), out.subarray(s, e));
      }
      if (SAVED.has(variant)) saved = chain.getState();
      if (SETTLED.has(variant) || SAVED.has(variant)) {
        writeWav(resolve(outDir, f), fs, out.subarray(L));
        chain.destroy();
        continue;
      }
      const t = (timing[variant] ??= { audioSec: 0, cpuMs: 0 });
      t.cpuMs += performance.now() - t0;
      t.audioSec += data.length / fs;
      writeWav(resolve(outDir, f), fs, out.subarray(L));
      chain.destroy();
    }
  }
}

const summary = Object.fromEntries(
  Object.entries(timing).map(([v, t]) => [v, { cpuPercentOfOneCore: +((t.cpuMs / 1000 / t.audioSec) * 100).toFixed(2) }]),
);
writeFileSync(resolve(root, "eval/out/timing.json"), JSON.stringify(summary, null, 2));
console.log("chain CPU (Node, WebAssembly RNNoise):", summary);
