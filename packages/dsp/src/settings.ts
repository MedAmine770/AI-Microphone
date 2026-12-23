// Chain settings, defaults and the safe ranges every setting is clamped to.
// Anything that sets the chain (popup, agents, AI) goes through clampSettings().

export interface EqBand {
  type: "lowshelf" | "peaking" | "highshelf";
  freqHz: number;
  gainDb: number;
  q: number;
}

export interface ChainSettings {
  enabled: boolean;
  /** Base high-pass (12 dB/oct). With rumbleAuto, rises to 100 Hz (24 dB/oct) while rumble is detected. */
  highpassHz: number;
  rumbleAuto: boolean;
  /** strength is the maximum; with auto, it eases off when the mic is already clean. */
  noise: { enabled: boolean; strength: number; auto: boolean };
  humNotch: { enabled: boolean; baseHz: 50 | 60; harmonics: number; depthDb: number };
  /** Adaptive tone correction. Never boosts a band the mic did not capture. */
  tone: { auto: boolean; maxBoostDb: number; maxCutDb: number };
  /** Fixed EQ chosen by the tuning agent (applied after auto tone). */
  eq: EqBand[];
  leveler: { enabled: boolean; targetLufs: number; maxGainDb: number };
  compressor: { enabled: boolean; thresholdDb: number; ratio: number; attackMs: number; releaseMs: number };
  limiter: { ceilingDb: number };
}

export const DEFAULT_SETTINGS: ChainSettings = {
  enabled: true,
  highpassHz: 60,
  rumbleAuto: true,
  noise: { enabled: true, strength: 1, auto: true },
  humNotch: { enabled: false, baseHz: 60, harmonics: 3, depthDb: 18 },
  tone: { auto: true, maxBoostDb: 6, maxCutDb: 9 },
  eq: [],
  leveler: { enabled: true, targetLufs: -20, maxGainDb: 18 },
  compressor: { enabled: true, thresholdDb: -16, ratio: 2.5, attackMs: 5, releaseMs: 120 },
  limiter: { ceilingDb: -1 },
};

export const RANGES = {
  highpassHz: [20, 150],
  noiseStrength: [0, 1],
  humHarmonics: [1, 4],
  humDepthDb: [0, 24],
  toneMaxBoostDb: [0, 6],
  toneMaxCutDb: [0, 9],
  eqBands: 5,
  eqFreqHz: [80, 12000],
  eqGainDb: [-9, 6],
  eqQ: [0.3, 4],
  targetLufs: [-26, -14],
  maxGainDb: [0, 18],
  compThresholdDb: [-40, -6],
  compRatio: [1, 6],
  compAttackMs: [1, 30],
  compReleaseMs: [40, 400],
  ceilingDb: [-3, -0.5],
} as const;

const num = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

/** Returns a valid ChainSettings from any input. Unknown or bad values fall back to defaults. */
export function clampSettings(input: unknown, base: ChainSettings = DEFAULT_SETTINGS): ChainSettings {
  const s = obj(input);
  const noise = obj(s.noise), hum = obj(s.humNotch), tone = obj(s.tone);
  const lev = obj(s.leveler), comp = obj(s.compressor), lim = obj(s.limiter);
  const R = RANGES;
  const eqIn = Array.isArray(s.eq) ? s.eq : base.eq;
  const eq: EqBand[] = eqIn.slice(0, R.eqBands).flatMap((b): EqBand[] => {
    const o = obj(b);
    const type = o.type === "lowshelf" || o.type === "peaking" || o.type === "highshelf" ? o.type : null;
    if (!type) return [];
    return [{
      type,
      freqHz: num(o.freqHz, R.eqFreqHz, 1000),
      gainDb: num(o.gainDb, R.eqGainDb, 0),
      q: num(o.q, R.eqQ, 0.7),
    }];
  });
  return {
    enabled: bool(s.enabled, base.enabled),
    highpassHz: num(s.highpassHz, R.highpassHz, base.highpassHz),
    rumbleAuto: bool(s.rumbleAuto, base.rumbleAuto),
    noise: {
      enabled: bool(noise.enabled, base.noise.enabled),
      strength: num(noise.strength, R.noiseStrength, base.noise.strength),
      auto: bool(noise.auto, base.noise.auto),
    },
    humNotch: {
      enabled: bool(hum.enabled, base.humNotch.enabled),
      baseHz: hum.baseHz === 50 || hum.baseHz === 60 ? hum.baseHz : base.humNotch.baseHz,
      harmonics: Math.round(num(hum.harmonics, R.humHarmonics, base.humNotch.harmonics)),
      depthDb: num(hum.depthDb, R.humDepthDb, base.humNotch.depthDb),
    },
    tone: {
      auto: bool(tone.auto, base.tone.auto),
      maxBoostDb: num(tone.maxBoostDb, R.toneMaxBoostDb, base.tone.maxBoostDb),
      maxCutDb: num(tone.maxCutDb, R.toneMaxCutDb, base.tone.maxCutDb),
    },
    eq,
    leveler: {
      enabled: bool(lev.enabled, base.leveler.enabled),
      targetLufs: num(lev.targetLufs, R.targetLufs, base.leveler.targetLufs),
      maxGainDb: num(lev.maxGainDb, R.maxGainDb, base.leveler.maxGainDb),
    },
    compressor: {
      enabled: bool(comp.enabled, base.compressor.enabled),
      thresholdDb: num(comp.thresholdDb, R.compThresholdDb, base.compressor.thresholdDb),
      ratio: num(comp.ratio, R.compRatio, base.compressor.ratio),
      attackMs: num(comp.attackMs, R.compAttackMs, base.compressor.attackMs),
      releaseMs: num(comp.releaseMs, R.compReleaseMs, base.compressor.releaseMs),
    },
    limiter: { ceilingDb: num(lim.ceilingDb, R.ceilingDb, base.limiter.ceilingDb) },
  };
}
