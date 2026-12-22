// Block-size-independent RNNoise stage with a strength control.
//
// Latency: 480 samples of frame buffering + 480 samples inside RNNoise = 960 samples (20 ms at 48 kHz).
// The dry signal is delayed by the same amount, so blending at any strength stays in phase.
import { RNNOISE_FRAME, type RnnoiseModule, type RnnoiseState } from "./rnnoise.ts";

/** RNNoise's own algorithmic delay, measured (see packages/dsp/test/denoiser.test.ts). */
export const RNNOISE_ALGO_DELAY = 480;
export const DENOISER_LATENCY = RNNOISE_FRAME + RNNOISE_ALGO_DELAY;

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
  private strength = 1;
  private target = 1;
  private maxStrength = 1;
  private auto = false;
  // Long-term input power while speaking / in pauses (for the SNR estimate).
  private speechMs = 0;
  private speechSec = 0;
  private floorMs = -1;
  private elapsedSec = 0;
  /** Estimated input SNR in dB (null until enough speech and pauses were heard). */
  snrDb: number | null = null;

  constructor(module: RnnoiseModule) {
    this.state = module.createState();
  }

  /**
   * `max` is the strength cap. With `auto`, strength follows the measured SNR:
   * full strength at ≤ 15 dB, easing to 20% of the cap at ≥ 40 dB (a clean mic barely needs it).
   */
  setStrength(max: number, auto = false): void {
    this.maxStrength = Math.min(1, Math.max(0, max));
    this.auto = auto;
    this.target = this.autoTarget();
  }

  private autoTarget(): number {
    if (!this.auto || this.snrDb === null) return this.maxStrength;
    const t = Math.min(1, Math.max(0, (40 - this.snrDb) / 25));
    return this.maxStrength * (0.2 + 0.8 * t);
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
    if (this.speechSec > 1.5 && this.elapsedSec > 2) {
      this.snrDb = Math.min(80, 10 * Math.log10((this.speechMs + 1e-12) / (this.floorMs + 1e-12)));
      this.target = this.autoTarget();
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

  get currentStrength(): number {
    return this.strength;
  }

  destroy(): void {
    this.state.destroy();
  }
}
