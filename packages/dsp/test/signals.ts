// Deterministic test signals and helpers for DSP unit tests.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { RnnoiseModule } from "../src/rnnoise.ts";
import { createRnnoiseAsm } from "../../../vendor/rnnoise/rnnoise-asm.js";
import { Biquad } from "../src/biquad.ts";

export const FS = 48000;

const wasmPath = fileURLToPath(new URL("../../../vendor/rnnoise/rnnoise.wasm", import.meta.url));
export const loadWasm = () => RnnoiseModule.fromWasm(readFileSync(wasmPath));
export const loadJs = () => RnnoiseModule.fromJs(createRnnoiseAsm as any);

export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32) * 2 - 1;
}

export function noise(n: number, amp: number, seed = 7): Float32Array {
  const r = rng(seed);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * r();
  return x;
}

export function sine(n: number, hz: number, amp: number): Float32Array {
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / FS);
  return x;
}

/**
 * Speech-like signal: a glottal pulse train with slowly gliding pitch, shaped by three
 * formant resonators, in ~300 ms syllables separated by short pauses.
 */
export function vowels(seconds: number, amp = 0.3, seed = 3): Float32Array {
  const n = Math.round(seconds * FS);
  const r = rng(seed);
  const src = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const t = i / FS;
    const f0 = 130 + 25 * Math.sin(2 * Math.PI * 0.7 * t);
    phase += f0 / FS;
    if (phase >= 1) phase -= 1;
    src[i] = Math.exp(-phase * 12) - 0.08 + 0.02 * r();
  }
  const formants = [
    new Biquad("bandpass", FS, 700, 5),
    new Biquad("bandpass", FS, 1200, 6),
    new Biquad("bandpass", FS, 2600, 8),
  ];
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = src[i];
    out[i] = formants[0].process(x) + 0.6 * formants[1].process(x) + 0.3 * formants[2].process(x);
  }
  // Syllables: 300 ms on, 120 ms off, with smooth edges.
  for (let i = 0; i < n; i++) {
    const t = (i / FS) % 0.42;
    const env = t < 0.3 ? Math.sin((Math.PI * t) / 0.3) ** 0.5 : 0;
    out[i] *= env;
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < n; i++) out[i] *= amp / peak;
  return out;
}

export const add = (a: Float32Array, b: Float32Array) => a.map((v, i) => v + (b[i] ?? 0));

export function rmsDb(x: Float32Array, from = 0, to = x.length): number {
  let acc = 0;
  for (let i = from; i < to; i++) acc += x[i] * x[i];
  return 10 * Math.log10(acc / Math.max(1, to - from) + 1e-20);
}

/** Lag (samples) that maximises cross-correlation of y against x. */
export function bestLag(x: Float32Array, y: Float32Array, maxLag: number, from = FS, to = x.length - maxLag): number {
  let best = -Infinity, lag = 0;
  for (let l = 0; l <= maxLag; l++) {
    let s = 0;
    for (let i = from; i < to; i++) s += x[i] * y[i + l];
    if (s > best) {
      best = s;
      lag = l;
    }
  }
  return lag;
}

/** Runs a block processor over a signal in fixed-size blocks. */
export function inBlocks(x: Float32Array, size: number, fn: (inp: Float32Array, out: Float32Array) => void): Float32Array {
  const y = new Float32Array(x.length);
  for (let s = 0; s < x.length; s += size) {
    const e = Math.min(x.length, s + size);
    fn(x.subarray(s, e), y.subarray(s, e));
  }
  return y;
}
