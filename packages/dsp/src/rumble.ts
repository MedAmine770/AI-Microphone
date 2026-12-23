// Rumble detector: long-term share of energy below ~70 Hz (handling noise, desk thumps,
// air conditioning, traffic). Speech has almost nothing there, so a large share means rumble.
import { Biquad } from "./biquad.ts";

export const RUMBLE_ON_DB = -18;
export const RUMBLE_OFF_DB = -24;

export class RumbleDetector {
  /** True while rumble is present (with hysteresis). */
  active = false;
  /** Low-band share of total energy, in dB (for diagnosis). */
  ratioDb = -100;

  private lp1: Biquad;
  private lp2: Biquad;
  private lowMs = 0;
  private allMs = 0;
  private seconds = 0;
  private fs: number;

  constructor(fs: number) {
    this.fs = fs;
    this.lp1 = new Biquad("lowpass", fs, 70, 0.5412);
    this.lp2 = new Biquad("lowpass", fs, 70, 1.3066);
  }

  /** Measures the raw (unfiltered) input. Returns true when the state changed. */
  measure(buf: Float32Array): boolean {
    let low = 0, all = 0;
    for (let i = 0; i < buf.length; i++) {
      const x = buf[i];
      const y = this.lp2.process(this.lp1.process(x));
      low += y * y;
      all += x * x;
    }
    const n = buf.length;
    const a = Math.exp(-n / (3 * this.fs)); // 3 s memory
    this.lowMs = a * this.lowMs + (1 - a) * (low / n);
    this.allMs = a * this.allMs + (1 - a) * (all / n);
    this.seconds += n / this.fs;
    if (this.seconds < 1 || this.allMs < 1e-10) return false; // too early or silence
    this.ratioDb = 10 * Math.log10((this.lowMs + 1e-20) / this.allMs);
    const next = this.active ? this.ratioDb > RUMBLE_OFF_DB : this.ratioDb > RUMBLE_ON_DB;
    const changed = next !== this.active;
    this.active = next;
    return changed;
  }

  restore(active: boolean): void {
    this.active = active === true;
  }
}
