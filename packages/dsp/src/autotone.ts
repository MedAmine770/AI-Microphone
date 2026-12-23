// Adaptive tone correction ("tone correction" in the popup).
//
// Measures the long-term speech spectrum in 4 bands relative to a 700–1500 Hz reference band,
// compares it with a target measured from clean speech, and corrects part of the difference.
// Rules:
//  - adapts only during speech (voice-activity gated), slowly (seconds), within ±limits;
//  - never boosts a band whose speech is less than 12 dB above its own noise floor,
//    i.e. it does not pretend to restore sound the mic never captured.
import { Biquad, type BiquadType } from "./biquad.ts";

interface Band {
  name: string;
  lo: number;
  hi: number;
  eqType: BiquadType;
  eqHz: number;
  eqQ: number;
}

export const TONE_BANDS: Band[] = [
  { name: "low", lo: 100, hi: 250, eqType: "lowshelf", eqHz: 220, eqQ: 0.7 },
  { name: "lowmid", lo: 250, hi: 700, eqType: "peaking", eqHz: 400, eqQ: 1.0 },
  { name: "presence", lo: 1500, hi: 4000, eqType: "peaking", eqHz: 2500, eqQ: 0.9 },
  { name: "air", lo: 4500, hi: 7500, eqType: "highshelf", eqHz: 5000, eqQ: 0.7 },
];
const REF = { lo: 700, hi: 1500 };

/**
 * Target band levels in dB relative to the reference band: the mean long-term speech
 * balance of 40 clean LibriSpeech utterances that are not in the evaluation set
 * (eval/calibrate-tone.ts → eval/reports/tone-target.json).
 */
export let TONE_TARGET_DB = [1.9, 5.4, -4.5, -13.2];
export function setToneTarget(t: number[]): void {
  TONE_TARGET_DB = t.slice(0, TONE_BANDS.length);
}

const CORRECTION_FRACTION = 0.6;
/** Voices differ naturally by a few dB per band; only correct deviations beyond this. */
const DEAD_BAND_DB = 3;
const MIN_BAND_SNR_FOR_BOOST_DB = 12;

/** Two cascaded band-pass biquads ≈ a band filter for energy measurement. */
class BandMeter {
  private f1: Biquad;
  private f2: Biquad;
  speech = 0; // long-term mean square while speaking
  noise = 0; // long-term mean square while silent
  constructor(fs: number, lo: number, hi: number) {
    const fc = Math.sqrt(lo * hi);
    const q = fc / (hi - lo);
    this.f1 = new Biquad("bandpass", fs, fc, q);
    this.f2 = new Biquad("bandpass", fs, fc, q);
  }
  blockMs(buf: Float32Array): number {
    let acc = 0;
    for (let i = 0; i < buf.length; i++) {
      const y = this.f2.process(this.f1.process(buf[i]));
      acc += y * y;
    }
    return acc / buf.length;
  }
}

export class AutoTone {
  maxBoostDb = 6;
  maxCutDb = 9;
  enabled = true;
  /** Current applied gains in dB per band (for meters, tests and the coach). */
  readonly gainsDb = TONE_BANDS.map(() => 0);
  /** Bands that were not boosted because the mic did not capture them. */
  readonly notCaptured = TONE_BANDS.map(() => false);

  private fs: number;
  private meters: BandMeter[];
  private ref: BandMeter;
  private eq: Biquad[];
  private speechSec = 0;
  private sinceUpdate = 0;

  constructor(fs: number) {
    this.fs = fs;
    this.meters = TONE_BANDS.map((b) => new BandMeter(fs, b.lo, b.hi));
    this.ref = new BandMeter(fs, REF.lo, REF.hi);
    this.eq = TONE_BANDS.map((b) => new Biquad(b.eqType, fs, b.eqHz, b.eqQ, 0));
  }

  processBlock(buf: Float32Array, vad: number): void {
    // Measure on the input (before correction).
    const n = buf.length;
    const tau = 6; // seconds
    const a = Math.exp(-n / (tau * this.fs));
    const all = [...this.meters, this.ref];
    for (const m of all) {
      const ms = m.blockMs(buf);
      if (vad > 0.7) m.speech = a * m.speech + (1 - a) * ms;
      else if (vad < 0.2) m.noise = a * m.noise + (1 - a) * ms;
    }
    if (vad > 0.7) this.speechSec += n / this.fs;
    this.sinceUpdate += n / this.fs;
    if (this.sinceUpdate >= 0.25) {
      this.sinceUpdate = 0;
      this.update();
    }
    if (!this.enabled) return;
    // Always run the filters (a 0 dB filter is transparent) so gain changes never click.
    for (let b = 0; b < this.eq.length; b++) this.eq[b].processBlock(buf);
  }

  /** Starts from the corrections a previous call settled on (same mic). */
  restoreGains(gains: unknown): void {
    if (!Array.isArray(gains)) return;
    for (let b = 0; b < TONE_BANDS.length; b++) {
      const g = Number(gains[b]);
      if (!Number.isFinite(g)) continue;
      this.gainsDb[b] = Math.min(this.maxBoostDb, Math.max(-this.maxCutDb, g));
      const band = TONE_BANDS[b];
      this.eq[b].set(band.eqType, this.fs, band.eqHz, band.eqQ, this.gainsDb[b]);
    }
  }

  /** Measured speech level of each band relative to the 700–1500 Hz band, in dB (null before speech). */
  measuredRelDb(): (number | null)[] {
    if (!(this.ref.speech > 0)) return TONE_BANDS.map(() => null);
    const refDb = 10 * Math.log10(this.ref.speech);
    return this.meters.map((m) => (m.speech > 0 ? 10 * Math.log10(m.speech) - refDb : null));
  }

  private update(): void {
    // Wait for 3 s of speech before changing anything.
    const want = TONE_BANDS.map(() => 0);
    if (this.enabled && this.speechSec >= 3 && this.ref.speech > 0) {
      const refDb = 10 * Math.log10(this.ref.speech);
      for (let b = 0; b < TONE_BANDS.length; b++) {
        const m = this.meters[b];
        const relDb = 10 * Math.log10(m.speech + 1e-20) - refDb;
        const dev = TONE_TARGET_DB[b] - relDb;
        let corr = CORRECTION_FRACTION * Math.sign(dev) * Math.max(0, Math.abs(dev) - DEAD_BAND_DB);
        const snrDb = 10 * Math.log10((m.speech + 1e-20) / (m.noise + 1e-20));
        this.notCaptured[b] = m.noise > 0 && snrDb < MIN_BAND_SNR_FOR_BOOST_DB;
        if (corr > 0 && this.notCaptured[b]) corr = 0;
        want[b] = Math.min(this.maxBoostDb, Math.max(-this.maxCutDb, corr));
      }
    }
    // Slew: at most 0.5 dB per update (2 dB/s).
    for (let b = 0; b < TONE_BANDS.length; b++) {
      const d = want[b] - this.gainsDb[b];
      const next = this.gainsDb[b] + Math.max(-0.5, Math.min(0.5, d));
      if (next !== this.gainsDb[b]) {
        this.gainsDb[b] = Math.abs(next) < 0.05 ? 0 : next;
        const band = TONE_BANDS[b];
        this.eq[b].set(band.eqType, this.fs, band.eqHz, band.eqQ, this.gainsDb[b]);
      }
    }
  }
}
