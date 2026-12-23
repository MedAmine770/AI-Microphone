// The ClearMic audio chain. Pure TypeScript: the same code runs in the AudioWorklet and in Node.
//
//   input → high-pass → hum notch → RNNoise → auto tone → fixed EQ → leveler → compressor → limiter
//
// Safety: if any stage throws or produces a non-finite sample, the block is replaced by the
// unprocessed input and all filter state is reset. The chain never outputs silence for audio it received.
import { Biquad } from "./biquad.ts";
import { AutoTone } from "./autotone.ts";
import { Denoiser } from "./denoiser.ts";
import { Compressor, Leveler, Limiter } from "./dynamics.ts";
import { RumbleDetector } from "./rumble.ts";
import type { RnnoiseModule } from "./rnnoise.ts";
import { clampSettings, DEFAULT_SETTINGS, type ChainSettings } from "./settings.ts";

export const SAMPLE_RATE = 48000;

export interface ChainStats {
  vad: number;
  snrDb: number | null;
  noiseStrength: number;
  levelerGainDb: number;
  compReductionDb: number;
  toneGainsDb: number[];
  toneNotCaptured: boolean[];
  /** Measured band levels vs 700–1500 Hz (dB), for diagnosis. */
  toneRelDb: (number | null)[];
  bypassCount: number;
  lastError: string | null;
  rumble: boolean;
  highpassHz: number;
}

/** What a call settled on, saved per mic so the next call starts from it. */
export interface ChainState {
  v: 1;
  levelerGainDb: number;
  snrDb: number | null;
  toneGainsDb: number[];
  rumble: boolean;
}

export const RUMBLE_HIGHPASS_HZ = 100;

export class Chain {
  readonly fs = SAMPLE_RATE;
  private settings: ChainSettings = DEFAULT_SETTINGS;
  private hp = [new Biquad(), new Biquad()];
  private hpStages = 1;
  private rumble: RumbleDetector;
  private hum: Biquad[] = [];
  private denoiser: Denoiser | null;
  private tone: AutoTone;
  private eq: Biquad[] = [];
  private leveler: Leveler;
  private comp: Compressor;
  private limiter: Limiter;
  private scratch = new Float32Array(128);
  // When RNNoise is present, the bypass path is delayed to match, so a bypass does not jump in time.
  private bypassDelay: Float32Array;
  private bypassPos = 0;
  private bypassOut = new Float32Array(128);
  private stats: ChainStats = {
    vad: 0, snrDb: null, noiseStrength: 0, levelerGainDb: 0, compReductionDb: 0, toneGainsDb: [], toneNotCaptured: [], toneRelDb: [], bypassCount: 0, lastError: null, rumble: false, highpassHz: 60,
  };

  /** `rnnoise` may be null (no noise removal available): the chain still runs. */
  constructor(rnnoise: RnnoiseModule | null, settings?: unknown) {
    this.denoiser = rnnoise ? new Denoiser(rnnoise) : null;
    this.tone = new AutoTone(this.fs);
    this.rumble = new RumbleDetector(this.fs);
    this.leveler = new Leveler(this.fs);
    this.comp = new Compressor(this.fs);
    this.limiter = new Limiter(this.fs, 1);
    this.bypassDelay = new Float32Array(this.latency);
    this.update(settings ?? DEFAULT_SETTINGS);
  }

  /** Total added delay in samples (constant for the life of the chain). */
  get latency(): number {
    return (this.denoiser?.latency ?? 0) + this.limiter.lookahead;
  }

  get hasDenoiser(): boolean {
    return this.denoiser !== null;
  }

  getSettings(): ChainSettings {
    return this.settings;
  }

  getStats(): ChainStats {
    return {
      ...this.stats,
      toneGainsDb: [...this.tone.gainsDb],
      toneNotCaptured: [...this.tone.notCaptured],
      toneRelDb: this.tone.measuredRelDb(),
    };
  }

  update(input: unknown): void {
    const s = clampSettings(input);
    this.settings = s;
    const fs = this.fs;
    this.setHighpass();
    this.hum = s.humNotch.enabled
      ? Array.from({ length: s.humNotch.harmonics }, (_, k) =>
          new Biquad("peaking", fs, s.humNotch.baseHz * (k + 1), 20, -s.humNotch.depthDb))
      : [];
    this.denoiser?.setStrength(s.noise.enabled ? s.noise.strength : 0, s.noise.auto);
    this.tone.enabled = s.tone.auto;
    this.tone.maxBoostDb = s.tone.maxBoostDb;
    this.tone.maxCutDb = s.tone.maxCutDb;
    this.eq = s.eq.map((b) => new Biquad(b.type, fs, b.freqHz, b.q, b.gainDb));
    this.leveler.targetLufs = s.leveler.targetLufs;
    this.leveler.maxGainDb = s.leveler.maxGainDb;
    this.comp.thresholdDb = s.compressor.thresholdDb;
    this.comp.ratio = s.compressor.ratio;
    this.comp.setTimes(s.compressor.attackMs, s.compressor.releaseMs);
    this.limiter.setCeilingDb(s.limiter.ceilingDb);
  }

  /**
   * High-pass: base frequency at 12 dB/oct (gentle, little phase shift). While rumble is
   * detected: at least 100 Hz at 24 dB/oct.
   */
  private setHighpass(): void {
    const s = this.settings;
    const rumble = s.rumbleAuto && this.rumble.active;
    if (rumble) {
      const f = Math.max(s.highpassHz, RUMBLE_HIGHPASS_HZ);
      this.hp[0].set("highpass", this.fs, f, 0.5412);
      this.hp[1].set("highpass", this.fs, f, 1.3066);
      this.hpStages = 2;
      this.stats.highpassHz = f;
    } else {
      this.hp[0].set("highpass", this.fs, s.highpassHz, Math.SQRT1_2);
      this.hpStages = 1;
      this.stats.highpassHz = s.highpassHz;
    }
    this.stats.rumble = rumble;
  }

  /** Computer too slow: stop RNNoise (same delay, plain signal through that stage). */
  suspendDenoiser(): void {
    this.denoiser?.suspend();
  }

  get denoiserSuspended(): boolean {
    return this.denoiser?.suspended ?? false;
  }

  /** Snapshot to save for this mic. */
  getState(): ChainState {
    return {
      v: 1,
      levelerGainDb: this.leveler.gainDb,
      snrDb: this.denoiser?.snrDb ?? null,
      toneGainsDb: [...this.tone.gainsDb],
      rumble: this.rumble.active,
    };
  }

  /** Starts from a previous call's state (same mic). Bad input is ignored. */
  restoreState(input: unknown): void {
    if (!input || typeof input !== "object") return;
    const st = input as Partial<ChainState>;
    if (st.v !== 1) return;
    if (typeof st.levelerGainDb === "number") this.leveler.restoreGain(st.levelerGainDb);
    if (typeof st.snrDb === "number") this.denoiser?.restoreSnr(st.snrDb);
    this.tone.restoreGains(st.toneGainsDb);
    if (typeof st.rumble === "boolean") {
      this.rumble.restore(st.rumble);
      this.setHighpass();
    }
  }

  /** Processes `input` into `output` (same length, any length). Never throws. */
  process(input: Float32Array, output: Float32Array): void {
    if (this.scratch.length < input.length) this.scratch = new Float32Array(input.length);
    const buf = this.scratch.subarray(0, input.length);
    buf.set(input);
    // Keep the bypass delay line current so a fallback stays time-aligned.
    const delayed = this.delayForBypass(input);
    if (!this.settings.enabled) {
      // Switched off: the plain mic, time-aligned so switching back and forth does not jump.
      output.set(delayed);
      try {
        this.run(buf); // keep filters and meters warm
      } catch {
        this.resetFilters();
      }
      return;
    }
    try {
      this.run(buf);
      for (let i = 0; i < buf.length; i++) {
        if (!Number.isFinite(buf[i])) throw new Error("non-finite sample");
      }
      output.set(buf);
    } catch (e) {
      this.stats.bypassCount++;
      this.stats.lastError = e instanceof Error ? e.message : String(e);
      output.set(delayed);
      this.resetFilters();
    }
  }

  private run(buf: Float32Array): void {
    const s = this.settings;
    // Input sanity: non-finite input is passed through untouched by the bypass path.
    for (let i = 0; i < buf.length; i++) if (!Number.isFinite(buf[i])) throw new Error("non-finite input");
    if (this.rumble.measure(buf) && s.rumbleAuto) this.setHighpass();
    this.hp[0].processBlock(buf);
    if (this.hpStages === 2) this.hp[1].processBlock(buf);
    for (const h of this.hum) h.processBlock(buf);
    // RNNoise keeps running even at strength 0 so latency never changes mid-call.
    this.denoiser?.processBlock(buf);
    const vad = this.denoiser ? this.denoiser.vad : 0.8; // without RNNoise: assume speech
    this.stats.vad = vad;
    this.stats.snrDb = this.denoiser?.snrDb ?? null;
    this.stats.noiseStrength = this.denoiser?.currentStrength ?? 0;
    this.tone.processBlock(buf, vad);
    for (const b of this.eq) b.processBlock(buf);
    if (s.leveler.enabled) this.leveler.processBlock(buf, vad);
    this.stats.levelerGainDb = this.leveler.gainDb;
    if (s.compressor.enabled) {
      this.comp.processBlock(buf);
      this.stats.compReductionDb = this.comp.reductionDb;
    }
    this.limiter.processBlock(buf);
  }

  private delayForBypass(input: Float32Array): Float32Array {
    if (this.bypassOut.length < input.length) this.bypassOut = new Float32Array(input.length);
    const out = this.bypassOut.subarray(0, input.length);
    const d = this.bypassDelay;
    for (let i = 0; i < input.length; i++) {
      const x = Number.isFinite(input[i]) ? input[i] : 0;
      out[i] = d[this.bypassPos];
      d[this.bypassPos] = x;
      if (++this.bypassPos === d.length) this.bypassPos = 0;
    }
    return out;
  }

  private resetFilters(): void {
    for (const b of [...this.hp, ...this.hum, ...this.eq]) b.reset();
  }

  destroy(): void {
    this.denoiser?.destroy();
  }
}
