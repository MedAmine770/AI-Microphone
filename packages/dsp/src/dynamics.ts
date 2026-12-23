// Leveler (slow speech-gated gain), compressor and look-ahead limiter.
import { dbToLin } from "./biquad.ts";
import { KWeighting, msToLufs } from "./kweight.ts";

const coef = (ms: number, fs: number) => Math.exp(-1 / ((ms / 1000) * fs));

/**
 * Leveler: brings speech to a target loudness. Adapts only while someone is speaking
 * (voice-activity gated), so pauses never pump the background noise up.
 */
export class Leveler {
  targetLufs = -18;
  maxGainDb = 18;
  minGainDb = -12;
  /** Current gain in dB (exposed for meters and tests). */
  gainDb = 0;

  private k = new KWeighting();
  private ms = 0; // speech-gated long-term K-weighted mean square of the input
  private gainLin = 1;
  private gainSmooth: number;
  private speechSamples = 0;
  private restored = false;
  private fs: number;

  constructor(fs: number) {
    this.fs = fs;
    this.gainSmooth = coef(20, fs);
  }

  /** Starts from the gain a previous call settled on (same mic). */
  restoreGain(db: number): void {
    if (!Number.isFinite(db)) return;
    this.gainDb = Math.min(this.maxGainDb, Math.max(this.minGainDb, db));
    this.gainLin = dbToLin(this.gainDb);
    this.restored = true;
  }

  /** `vad` is the speech probability for this block (0..1). */
  processBlock(buf: Float32Array, vad: number): void {
    const n = buf.length;
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const y = this.k.process(buf[i]);
      acc += y * y;
    }
    const blockMs = acc / n; // measured before this stage's gain is applied: the input level

    if (vad > 0.6 && msToLufs(blockMs) > -70) {
      // Speech loudness over ~3 s of speech (faster for the first second), so the gain
      // follows the speaker, not each word.
      const tau = this.speechSamples < this.fs ? 0.5 : 3;
      const a = Math.exp(-n / (tau * this.fs));
      this.ms = this.speechSamples ? a * this.ms + (1 - a) * blockMs : blockMs;
      this.speechSamples += n;
      const desired = Math.min(this.maxGainDb, Math.max(this.minGainDb, this.targetLufs - msToLufs(this.ms)));
      const d = desired - this.gainDb;
      if (Math.abs(d) > 1 || this.speechSamples < 1.5 * this.fs) {
        // First 1.5 s of speech: ease in at 12 dB/s (new mic) or 6 dB/s (restored), then 3 dB/s up, 6 dB/s down.
        const warm = this.speechSamples < 1.5 * this.fs;
        const warmRate = this.restored ? 6 : 12;
        const up = ((warm ? warmRate : 3) * n) / this.fs;
        const down = ((warm ? Math.max(warmRate, 6) : 6) * n) / this.fs;
        this.gainDb += d > 0 ? Math.min(d, up) : Math.max(d, -down);
      }
    }
    this.gainDb = Math.min(this.maxGainDb, Math.max(this.minGainDb, this.gainDb));

    const target = dbToLin(this.gainDb);
    const c = this.gainSmooth;
    let g = this.gainLin;
    for (let i = 0; i < n; i++) {
      g = c * g + (1 - c) * target;
      buf[i] *= g;
    }
    this.gainLin = g;
  }
}

/**
 * Feed-forward compressor with a 6 dB soft knee. No make-up gain (the leveler sets level).
 * Detector: 10 ms RMS. Attack/release smooth the gain (not the signal), so it never
 * modulates within a pitch cycle (that would distort the voice).
 */
export class Compressor {
  thresholdDb = -16;
  ratio = 2.5;
  private att: number;
  private rel: number;
  private rmsCoef: number;
  private ms = 0;
  private grDb = 0;
  private fs: number;
  /** Current gain reduction in dB (≤ 0). */
  reductionDb = 0;

  constructor(fs: number) {
    this.fs = fs;
    this.att = coef(5, fs);
    this.rel = coef(120, fs);
    this.rmsCoef = coef(10, fs);
  }

  setTimes(attackMs: number, releaseMs: number): void {
    this.att = coef(attackMs, this.fs);
    this.rel = coef(releaseMs, this.fs);
  }

  private curve(levelDb: number): number {
    const t = this.thresholdDb, r = this.ratio, knee = 6;
    const over = levelDb - t;
    if (over <= -knee / 2) return 0;
    if (over >= knee / 2) return -(over - over / r);
    const x = over + knee / 2;
    return -((1 - 1 / r) * x * x) / (2 * knee);
  }

  processBlock(buf: Float32Array): void {
    let ms = this.ms, gr = this.grDb;
    const rc = this.rmsCoef;
    for (let i = 0; i < buf.length; i++) {
      const x = buf[i];
      ms = rc * ms + (1 - rc) * x * x;
      const want = this.curve(10 * Math.log10(ms + 1e-12));
      // More reduction = attack; less reduction = release.
      const c = want < gr ? this.att : this.rel;
      gr = c * gr + (1 - c) * want;
      buf[i] = x * Math.pow(10, gr / 20);
    }
    this.ms = Number.isFinite(ms) ? ms : 0;
    this.grDb = Number.isFinite(gr) ? gr : 0;
    this.reductionDb = this.grDb;
  }
}

/**
 * Look-ahead peak limiter. Output never exceeds the ceiling (a final clamp guarantees it).
 * Look-ahead is 1 ms (48 samples at 48 kHz) to keep latency low.
 */
export class Limiter {
  readonly lookahead: number;
  ceiling = dbToLin(-1);
  private delay: Float32Array;
  private gainNeed: Float32Array;
  private pos = 0;
  private g = 1;
  private rel: number;

  constructor(fs: number, lookaheadMs = 1) {
    this.lookahead = Math.max(1, Math.round((lookaheadMs / 1000) * fs));
    this.delay = new Float32Array(this.lookahead);
    this.gainNeed = new Float32Array(this.lookahead).fill(1);
    this.rel = coef(60, fs);
  }

  setCeilingDb(db: number): void {
    this.ceiling = dbToLin(db);
  }

  processBlock(buf: Float32Array): void {
    const L = this.lookahead, ceil = this.ceiling;
    for (let i = 0; i < buf.length; i++) {
      const x = buf[i];
      const ax = Math.abs(x);
      this.gainNeed[this.pos] = ax > ceil ? ceil / ax : 1;
      let need = 1;
      for (let k = 0; k < L; k++) if (this.gainNeed[k] < need) need = this.gainNeed[k];
      // Drop instantly to what the next 1 ms needs; recover smoothly.
      this.g = need < this.g ? need : this.rel * this.g + (1 - this.rel) * need;
      const y = this.delay[this.pos] * this.g;
      this.delay[this.pos] = x;
      if (++this.pos === L) this.pos = 0;
      buf[i] = y > ceil ? ceil : y < -ceil ? -ceil : y;
    }
  }
}
