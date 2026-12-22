// ITU-R BS.1770 K-weighting filter (48 kHz coefficients), used for loudness (LUFS).
import { Biquad } from "./biquad.ts";

export class KWeighting {
  private shelf = new Biquad();
  private hp = new Biquad();

  constructor() {
    this.shelf.setRaw(1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585);
    this.hp.setRaw(1, -2, 1, -1.99004745483398, 0.99007225036621);
  }

  process(x: number): number {
    return this.hp.process(this.shelf.process(x));
  }

  reset(): void {
    this.shelf.reset();
    this.hp.reset();
  }
}

/** Mean-square of K-weighted audio → LUFS (mono). */
export const msToLufs = (ms: number) => -0.691 + 10 * Math.log10(Math.max(ms, 1e-12));

/**
 * Integrated loudness (BS.1770-4, mono) with the -70 LUFS absolute and -10 LU relative gates.
 * Used by tests, the eval harness and the test page's loudness matching.
 */
export function integratedLufs(x: Float32Array, fs = 48000): number {
  const k = new KWeighting();
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) y[i] = k.process(x[i]);
  const block = Math.round(0.4 * fs);
  const hop = Math.round(0.1 * fs);
  const ms: number[] = [];
  for (let s = 0; s + block <= y.length; s += hop) {
    let acc = 0;
    for (let i = s; i < s + block; i++) acc += y[i] * y[i];
    ms.push(acc / block);
  }
  const abs = ms.filter((m) => msToLufs(m) > -70);
  if (!abs.length) return -Infinity;
  const mean = (a: number[]) => a.reduce((p, c) => p + c, 0) / a.length;
  const rel = msToLufs(mean(abs)) - 10;
  const gated = abs.filter((m) => msToLufs(m) > rel);
  return msToLufs(mean(gated.length ? gated : abs));
}
