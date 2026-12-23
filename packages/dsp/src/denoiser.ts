// Block-size-independent RNNoise stage with a strength control.
//
// Latency: 480 samples of frame buffering + 480 samples inside RNNoise = 960 samples (20 ms at 48 kHz).
// The dry signal is delayed by the same amount, so blending at any strength stays in phase.
import { RNNOISE_FRAME, type RnnoiseModule, type RnnoiseState } from "./rnnoise.ts";

/** RNNoise's own algorithmic delay, measured (see packages/dsp/test/denoiser.test.ts). */
export const RNNOISE_ALGO_DELAY = 480;
export const DENOISER_LATENCY = RNNOISE_FRAME + RNNOISE_ALGO_DELAY;

/** Measured SNR at or above which noise removal is fully off (full strength 20 dB below it). */
export let AUTO_CLEAN_SNR_DB = 40;
/** For evaluation sweeps only. */
export function setAutoCleanSnrDb(v: number): void {
  AUTO_CLEAN_SNR_DB = v;
}

export class Denoiser {
  readonly latency = DENOISER_LATENCY;
  /** Voice-activity probability of the latest frame (0..1). */
  vad = 0;

  private state: RnnoiseState;
  private inFrame = new Float32Array(RNNOISE_FRAME);
  private outFrame = new Float32Array(RNNOISE_FRAME);
  private pos = 0;
  // Dry path: ring buffer delayed by DENOISER_LATENCY.
  private dry = new Float32Array(DENOISER_LATENCY);
  private dryPos = 0;
  private strength = 0;
  private target = 0;
  private maxStrength = 1;
  private auto = false;
  // Long-term input power while speaking / in pauses (for the SNR estimate).
  private speechMs = 0;
  private speechSec = 0;
  private floorMs = -1;
  private elapsedSec = 0;
  /** True once suspended (computer too slow): RNNoise stops; the dry path keeps the same delay. */
  suspended = false;
  /** Estimated input SNR in dB (null until enough speech and pauses were heard). */
  snrDb: number | null = null;

  constructor(module: RnnoiseModule) {
    this.state = module.createState();
  }

  /**
   * `max` is the strength cap. With `auto`, strength follows the measured SNR:
   * full strength at ≤ 20 dB, down to 0 (plain signal) at ≥ 40 dB: do no harm to a clean mic.
   * A new mic starts at 0 and eases in (100 ms ramp) once the first estimate (~1.5 s) says it's needed.
   */
  setStrength(max: number, auto = false): void {
    this.maxStrength = Math.min(1, Math.max(0, max));
    this.auto = auto;
    this.target = this.suspended ? 0 : this.autoTarget();
  }

  private autoTarget(): number {
    if (!this.auto) return this.maxStrength;
    if (this.snrDb === null) return 0;
    const t = Math.min(1, Math.max(0, (AUTO_CLEAN_SNR_DB - this.snrDb) / 20));
    return this.maxStrength * t;
  }

  /**
   * Called once per 10 ms frame with that frame's input power and RNNoise's verdict on it.
   * Speech level: mean power of frames RNNoise is sure are speech.
   * Noise floor: minimum tracker (follows drops at once, rises at most 1 dB/s), robust to
   * the speech tails that a voice-activity gate lets through.
   */
  private track(frameMs: number, vad: number): void {
    const sec = RNNOISE_FRAME / 48000;
    this.elapsedSec += sec;
    if (vad > 0.8) {
      const a = Math.exp(-sec / 4);
      this.speechMs = this.speechSec ? a * this.speechMs + (1 - a) * frameMs : frameMs;
      this.speechSec += sec;
    }
    if (this.floorMs < 0 || frameMs < this.floorMs) this.floorMs = frameMs;
    else this.floorMs *= Math.pow(10, (1 * sec) / 10);
    if (this.speechSec > 0.8 && this.elapsedSec > 1.2) {
      this.snrDb = Math.min(80, 10 * Math.log10((this.speechMs + 1e-12) / (this.floorMs + 1e-12)));
      if (!this.suspended) this.target = this.autoTarget();
    }
  }

  processBlock(buf: Float32Array): void {
    const step = 1 / 4800; // 100 ms strength ramp: no clicks when toggling
    for (let i = 0; i < buf.length; i++) {
      const x = buf[i];
      // Wet: buffered frame output.
      const wet = this.outFrame[this.pos];
      this.inFrame[this.pos] = x;
      // Dry: same total delay.
      const d = this.dry[this.dryPos];
      this.dry[this.dryPos] = x;
      if (++this.dryPos === DENOISER_LATENCY) this.dryPos = 0;

      if (this.strength !== this.target) {
        this.strength += Math.sign(this.target - this.strength) * Math.min(step, Math.abs(this.target - this.strength));
      }
      buf[i] = this.strength * wet + (1 - this.strength) * d;

      if (++this.pos === RNNOISE_FRAME) {
        this.pos = 0;
        this.outFrame.set(this.inFrame);
        if (this.suspended) {
          this.vad = 0.8; // unknown: assume speech so the leveler keeps adapting
          continue;
        }
        const v = this.state.processFrame(this.outFrame);
        this.vad = Number.isFinite(v) ? v : 0;
        if (this.auto) {
          let acc = 0;
          for (let k = 0; k < RNNOISE_FRAME; k++) acc += this.inFrame[k] * this.inFrame[k];
          this.track(acc / RNNOISE_FRAME, this.vad);
        }
      }
    }
  }

  /** Stops RNNoise to save CPU. Output becomes the plain (equally delayed) signal. */
  suspend(): void {
    this.suspended = true;
    this.target = 0;
    this.strength = 0;
  }

  /** Starts from a previous call's SNR estimate (same mic), until a fresh one is available. */
  restoreSnr(snrDb: number): void {
    if (!Number.isFinite(snrDb)) return;
    this.snrDb = Math.min(80, Math.max(-10, snrDb));
    this.target = this.autoTarget();
    this.strength = this.target;
  }

  get currentStrength(): number {
    return this.strength;
  }

  destroy(): void {
    this.state.destroy();
  }
}
