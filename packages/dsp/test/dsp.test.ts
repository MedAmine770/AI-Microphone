import { describe, expect, it } from "vitest";
import { Biquad } from "../src/biquad.ts";
import { integratedLufs } from "../src/kweight.ts";
import { Denoiser, DENOISER_LATENCY } from "../src/denoiser.ts";
import { Leveler, Limiter, Compressor } from "../src/dynamics.ts";
import { AutoTone, TONE_BANDS } from "../src/autotone.ts";
import { Chain } from "../src/chain.ts";
import { clampSettings, DEFAULT_SETTINGS } from "../src/settings.ts";
import { FS, add, bestLag, inBlocks, loadJs, loadWasm, noise, rmsDb, sine, vowels } from "./signals.ts";

describe("biquad", () => {
  it("4th-order 80 Hz high-pass cuts rumble and keeps the voice", () => {
    const a = new Biquad("highpass", FS, 80, 0.5412);
    const b = new Biquad("highpass", FS, 80, 1.3066);
    const at = (f: number) => a.responseDb(f, FS) + b.responseDb(f, FS);
    expect(at(30)).toBeLessThan(-30);
    expect(at(80)).toBeCloseTo(-3, 0);
    expect(Math.abs(at(1000))).toBeLessThan(0.05);
  });

  it("hum notch removes 60 Hz and leaves 1 kHz alone", () => {
    const n = new Biquad("peaking", FS, 60, 20, -18);
    expect(n.responseDb(60, FS)).toBeCloseTo(-18, 1);
    expect(Math.abs(n.responseDb(1000, FS))).toBeLessThan(0.05);
  });
});

describe("loudness", () => {
  it("BS.1770: a 1 kHz sine at -20 dBFS peak reads -23.0 LUFS", () => {
    expect(integratedLufs(sine(FS * 5, 997, 0.1))).toBeCloseTo(-23.0, 1);
  });
});

describe("rnnoise", () => {
  it("WebAssembly and plain-JS builds give identical output", () => {
    const a = loadWasm().createState();
    const b = loadJs().createState();
    const x = vowels(1);
    for (let s = 0; s + 480 <= x.length; s += 480) {
      const fa = x.slice(s, s + 480), fb = x.slice(s, s + 480);
      expect(a.processFrame(fa)).toBe(b.processFrame(fb));
      expect(fa).toEqual(fb);
    }
  });

  it("total denoiser delay is 960 samples (20 ms), for wet and dry alike", () => {
    const x = vowels(3);
    for (const strength of [1, 0]) {
      const d = new Denoiser(loadWasm());
      d.setStrength(strength);
      // Skip the strength ramp by starting at the target.
      (d as any).strength = strength;
      const y = x.slice();
      d.processBlock(y);
      expect(bestLag(x, y, 1500)).toBeGreaterThanOrEqual(DENOISER_LATENCY - 1);
      expect(bestLag(x, y, 1500)).toBeLessThanOrEqual(DENOISER_LATENCY);
    }
    expect(DENOISER_LATENCY).toBe(960);
  });

  it("at strength 0 the output is exactly the delayed input", () => {
    const d = new Denoiser(loadWasm());
    d.setStrength(0);
    (d as any).strength = 0;
    const x = vowels(1);
    const y = x.slice();
    d.processBlock(y);
    let maxDiff = 0;
    for (let i = DENOISER_LATENCY; i < x.length; i++) maxDiff = Math.max(maxDiff, Math.abs(y[i] - x[i - DENOISER_LATENCY]));
    expect(maxDiff).toBe(0);
  });

  it("removes background noise in speech pauses (≥ 10 dB) while keeping the speech (within 3 dB)", () => {
    const d = new Denoiser(loadWasm());
    d.setStrength(1);
    (d as any).strength = 1;
    const speech = vowels(6, 0.3);
    const x = add(speech, noise(FS * 6, 0.01));
    const y = x.slice();
    d.processBlock(y);
    // Pauses are 300–420 ms of every 420 ms syllable cycle; measure the pause after 3 s.
    const L = DENOISER_LATENCY;
    const pause = (sig: Float32Array, lag: number) => {
      let acc = 0, n = 0;
      for (let i = 3 * FS; i < 6 * FS - L; i++) {
        const t = (i / FS) % 0.42;
        if (t > 0.33 && t < 0.41) { acc += sig[i + lag] ** 2; n++; }
      }
      return 10 * Math.log10(acc / n);
    };
    expect(pause(x, 0) - pause(y, L)).toBeGreaterThan(10);
    const speechLoss = rmsDb(speech, 3 * FS, 5 * FS) - rmsDb(y, 3 * FS + L, 5 * FS + L);
    expect(Math.abs(speechLoss)).toBeLessThan(3);
  });
});

describe("adaptive noise strength", () => {
  const run = (x: Float32Array) => {
    const d = new Denoiser(loadWasm());
    d.setStrength(1, true);
    inBlocks(x, 128, (inp, out) => {
      out.set(inp);
      d.processBlock(out);
    });
    return d;
  };
  it("does no harm on a clean mic: strength goes to 0", () => {
    const d = run(add(vowels(8, 0.3), noise(FS * 8, 0.00005)));
    expect(d.snrDb!).toBeGreaterThan(35);
    expect(d.currentStrength).toBe(0);
  });
  it("starts a new mic at 0 (do no harm) until it knows the mic is noisy", () => {
    const d = new Denoiser(loadWasm());
    d.setStrength(1, true);
    expect(d.currentStrength).toBe(0);
  });
  it("stays at full strength on a noisy mic", () => {
    const d = run(add(vowels(8, 0.3), noise(FS * 8, 0.03)));
    expect(d.snrDb!).toBeLessThan(20);
    expect(d.currentStrength).toBeGreaterThan(0.85);
  });
});

describe("dynamics", () => {
  it("limiter never exceeds its ceiling, even on extreme input", () => {
    const l = new Limiter(FS, 1);
    l.setCeilingDb(-1);
    const ceil = Math.pow(10, -1 / 20);
    const x = noise(FS * 2, 4, 11);
    for (let i = 0; i < x.length; i += 977) x[i] = 50; // isolated huge spikes
    const y = inBlocks(x, 128, (inp, out) => {
      out.set(inp);
      l.processBlock(out);
    });
    let peak = 0;
    for (const v of y) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThanOrEqual(ceil + 1e-6);
  });

  it("limiter leaves quiet audio untouched apart from its 1 ms delay", () => {
    const l = new Limiter(FS, 1);
    const x = sine(FS, 440, 0.2);
    const y = x.slice();
    l.processBlock(y);
    for (let i = l.lookahead; i < x.length; i++) expect(y[i]).toBeCloseTo(x[i - l.lookahead], 6);
  });

  it("leveler brings quiet speech to the target and holds gain in pauses", () => {
    const lev = new Leveler(FS);
    lev.targetLufs = -18;
    const x = vowels(10, 0.3);
    const scale = Math.pow(10, (-36 - integratedLufs(x)) / 20); // speech at -36 LUFS
    const quiet = x.map((v) => v * scale);
    const y = inBlocks(quiet, 128, (inp, out) => {
      out.set(inp);
      lev.processBlock(out, 1);
    });
    expect(integratedLufs(y.subarray(6 * FS))).toBeGreaterThan(-20.5);
    expect(integratedLufs(y.subarray(6 * FS))).toBeLessThan(-15.5);
    const held = lev.gainDb;
    inBlocks(noise(FS * 3, 0.001), 128, (inp, out) => {
      out.set(inp);
      lev.processBlock(out, 0);
    });
    expect(lev.gainDb).toBe(held);
  });

  it("compressor reduces loud peaks and leaves quiet audio", () => {
    const c = new Compressor(FS);
    const loud = sine(FS, 300, 0.9);
    c.processBlock(loud);
    expect(c.reductionDb).toBeLessThan(-6);
    const c2 = new Compressor(FS);
    const quiet = sine(FS, 300, 0.01);
    c2.processBlock(quiet);
    expect(c2.reductionDb).toBe(0);
  });
});

describe("auto tone", () => {
  // "Speech" is band-limited noise with vad=1; "silence" is a quiet noise floor with vad=0.
  function run(speech: Float32Array, floor: Float32Array) {
    const t = new AutoTone(FS);
    for (let rep = 0; rep < 6; rep++) {
      for (const [sig, vad] of [[speech, 1], [floor, 0]] as const) {
        inBlocks(sig, 128, (inp, out) => {
          out.set(inp);
          t.processBlock(out, vad);
        });
      }
    }
    return t;
  }
  const air = TONE_BANDS.findIndex((b) => b.name === "air");
  const low = TONE_BANDS.findIndex((b) => b.name === "low");

  it("never boosts a band the mic did not capture", () => {
    const speech = noise(FS * 2, 0.2, 5);
    const lp = [new Biquad("lowpass", FS, 3000, 0.7), new Biquad("lowpass", FS, 3000, 0.7), new Biquad("lowpass", FS, 3000, 0.7)];
    for (const f of lp) f.processBlock(speech);
    const t = run(speech, noise(FS, 0.003, 9));
    expect(t.notCaptured[air]).toBe(true);
    expect(t.gainsDb[air]).toBeLessThanOrEqual(0);
  });

  it("boosts a thin low end when the mic did capture it", () => {
    const speech = noise(FS * 2, 0.2, 5);
    const hp = [new Biquad("highpass", FS, 400, 0.7), new Biquad("highpass", FS, 400, 0.7)];
    for (const f of hp) f.processBlock(speech);
    const t = run(speech, noise(FS, 0.0003, 9));
    expect(t.notCaptured[low]).toBe(false);
    expect(t.gainsDb[low]).toBeGreaterThan(1);
    expect(t.gainsDb[low]).toBeLessThanOrEqual(6);
  });
});

describe("chain", () => {
  it("reports latency of 1008 samples (21 ms) with RNNoise, 48 without", () => {
    expect(new Chain(loadWasm()).latency).toBe(1008);
    expect(new Chain(null).latency).toBe(48);
  });

  it("measured delay matches the reported latency", () => {
    const c = new Chain(loadWasm(), {
      noise: { enabled: false }, tone: { auto: false }, leveler: { enabled: false }, compressor: { enabled: false },
    });
    const x = vowels(3, 0.3);
    const y = inBlocks(x, 128, (i, o) => c.process(i, o));
    // ≤ 3 samples: the 80 Hz high-pass shifts the correlation peak slightly (phase, not added delay).
    expect(Math.abs(bestLag(x, y, 1500) - c.latency)).toBeLessThanOrEqual(3);
  });

  it("is deterministic, and other block sizes stay within -30 dB of the 128-sample result", () => {
    // Chrome always uses 128-sample blocks; leveler and tone adapt per block, so other sizes differ slightly.
    const x = add(vowels(3, 0.2), noise(FS * 3, 0.01));
    const runAt = (size: number) => {
      const c = new Chain(loadWasm());
      return inBlocks(x, size, (i, o) => c.process(i, o));
    };
    const ref = runAt(128);
    const again = runAt(128);
    let same = true;
    for (let i = 0; i < ref.length; i++) if (ref[i] !== again[i]) { same = false; break; }
    expect(same).toBe(true);
    for (const size of [480, 1000]) {
      const y = runAt(size);
      const diff = ref.map((v, i) => v - y[i]);
      expect(rmsDb(diff) - rmsDb(ref)).toBeLessThan(-30);
    }
  });

  it("NaN input: passes the mic through (no NaN, no silence) and recovers", () => {
    const c = new Chain(loadWasm());
    const x = vowels(2, 0.3);
    const y = new Float32Array(x.length);
    for (let s = 0; s < x.length; s += 128) {
      const inp = x.slice(s, s + 128);
      if (s === 128 * 100) inp[5] = NaN;
      c.process(inp, y.subarray(s, s + 128));
    }
    expect(y.every(Number.isFinite)).toBe(true);
    expect(c.getStats().bypassCount).toBe(1);
    // The bypassed block is the plain mic, delayed to stay in time.
    const bypassed = y.subarray(128 * 100, 128 * 101);
    expect(rmsDb(bypassed)).toBeGreaterThan(-60);
    // Later blocks are processed normally again.
    expect(c.getStats().bypassCount).toBe(1);
    expect(rmsDb(y, FS * 1.5, FS * 2)).toBeGreaterThan(-40);
  });

  it("a stage that throws makes the block pass through, not go silent", () => {
    const c = new Chain(loadWasm());
    (c as any).limiter.processBlock = () => {
      throw new Error("boom");
    };
    const x = vowels(1, 0.3);
    const y = inBlocks(x, 128, (i, o) => c.process(i, o));
    expect(c.getStats().lastError).toBe("boom");
    // Output = input delayed by the chain latency.
    let maxDiff = 0;
    for (let i = c.latency; i < x.length; i++) maxDiff = Math.max(maxDiff, Math.abs(y[i] - x[i - c.latency]));
    expect(maxDiff).toBe(0);
  });

  it("switched off: outputs the plain mic, time-aligned", () => {
    const c = new Chain(loadWasm(), { enabled: false });
    const x = vowels(1, 0.3);
    const y = inBlocks(x, 128, (i, o) => c.process(i, o));
    let maxDiff = 0;
    for (let i = c.latency; i < x.length; i++) maxDiff = Math.max(maxDiff, Math.abs(y[i] - x[i - c.latency]));
    expect(maxDiff).toBe(0);
  });

  it("silence in gives silence out (adds no noise)", () => {
    const c = new Chain(loadWasm());
    const y = inBlocks(new Float32Array(FS * 2), 128, (i, o) => c.process(i, o));
    let peak = 0;
    for (const v of y) peak = Math.max(peak, Math.abs(v));
    expect(peak).toBeLessThan(1e-6);
  });

  it("works without RNNoise (noise removal unavailable)", () => {
    const c = new Chain(null);
    const x = add(vowels(4, 0.05), noise(FS * 4, 0.002));
    const y = inBlocks(x, 128, (i, o) => c.process(i, o));
    expect(rmsDb(y, FS * 3, FS * 4)).toBeGreaterThan(rmsDb(x, FS * 3, FS * 4)); // leveler raised it
    expect(y.every(Number.isFinite)).toBe(true);
  });

  it("uses well under the real-time CPU budget (both RNNoise builds)", () => {
    for (const [name, mod] of [["wasm", loadWasm()], ["js", loadJs()]] as const) {
      const c = new Chain(mod);
      const x = add(vowels(10, 0.2), noise(FS * 10, 0.01));
      const t0 = performance.now();
      inBlocks(x, 128, (i, o) => c.process(i, o));
      const ms = performance.now() - t0;
      const cpu = ms / 10000; // fraction of one core for real-time
      console.log(`chain CPU (${name} RNNoise): ${(cpu * 100).toFixed(1)}% of one core`);
      expect(cpu).toBeLessThan(name === "wasm" ? 0.1 : 0.25);
    }
  });
});

describe("rumble", () => {
  const lowRumble = (n: number) => {
    const x = noise(n, 0.3, 21);
    const lp = [new Biquad("lowpass", FS, 50, 0.7), new Biquad("lowpass", FS, 50, 0.7)];
    for (const f of lp) f.processBlock(x);
    return x;
  };
  it("keeps the gentle 60 Hz high-pass on speech without rumble", () => {
    const c = new Chain(loadWasm());
    inBlocks(vowels(5, 0.3), 128, (i, o) => c.process(i, o));
    expect(c.getStats().rumble).toBe(false);
    expect(c.getStats().highpassHz).toBe(60);
  });
  it("moves to 100 Hz when rumble is detected, and back when it stops", () => {
    const c = new Chain(loadWasm());
    inBlocks(add(vowels(5, 0.1), lowRumble(FS * 5)), 128, (i, o) => c.process(i, o));
    expect(c.getStats().rumble).toBe(true);
    expect(c.getStats().highpassHz).toBe(100);
    inBlocks(vowels(10, 0.3), 128, (i, o) => c.process(i, o));
    expect(c.getStats().rumble).toBe(false);
    expect(c.getStats().highpassHz).toBe(60);
  });
});

describe("saved state (next call starts where the last one settled)", () => {
  it("restores leveler gain, noise strength and tone; ignores garbage", () => {
    const a = new Chain(loadWasm());
    const quiet = add(vowels(8, 0.01), noise(FS * 8, 0.002));
    inBlocks(quiet, 128, (i, o) => a.process(i, o));
    const st = a.getState();
    expect(st.levelerGainDb).toBeGreaterThan(10);
    const b = new Chain(loadWasm());
    b.restoreState(JSON.parse(JSON.stringify(st)));
    expect(b.getState().levelerGainDb).toBeCloseTo(st.levelerGainDb, 5);
    expect(b.getState().snrDb).toBeCloseTo(st.snrDb!, 5);
    const c = new Chain(loadWasm());
    for (const junk of [null, 5, "x", { v: 2 }, { v: 1, levelerGainDb: 1e9, snrDb: NaN, toneGainsDb: "no" }]) c.restoreState(junk);
    expect(c.getState().levelerGainDb).toBeLessThanOrEqual(18);
    expect(c.getState().snrDb).toBe(null);
  });
});

describe("settings", () => {
  it("garbage becomes the defaults", () => {
    expect(clampSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(clampSettings("x")).toEqual(DEFAULT_SETTINGS);
    expect(clampSettings({ highpassHz: NaN, noise: { strength: "max" } })).toEqual(DEFAULT_SETTINGS);
  });

  it("out-of-range values are clamped to the safe range", () => {
    const s = clampSettings({
      highpassHz: 1000,
      noise: { strength: 5 },
      humNotch: { enabled: true, baseHz: 55, harmonics: 9, depthDb: 99 },
      eq: Array.from({ length: 9 }, () => ({ type: "peaking", freqHz: 1e6, gainDb: 40, q: 100 })),
      leveler: { targetLufs: 0, maxGainDb: 60 },
      compressor: { thresholdDb: 10, ratio: 100, attackMs: 0, releaseMs: 1e5 },
      limiter: { ceilingDb: 6 },
    });
    expect(s.highpassHz).toBe(150);
    expect(clampSettings({ highpassHz: 5 }).highpassHz).toBe(20);
    expect(s.noise.strength).toBe(1);
    expect(s.noise.auto).toBe(true);
    expect(s.humNotch).toEqual({ enabled: true, baseHz: 60, harmonics: 4, depthDb: 24 });
    expect(s.eq).toHaveLength(5);
    expect(s.eq[0]).toEqual({ type: "peaking", freqHz: 12000, gainDb: 6, q: 4 });
    expect(s.leveler).toEqual({ enabled: true, targetLufs: -14, maxGainDb: 18 });
    expect(s.compressor).toEqual({ enabled: true, thresholdDb: -6, ratio: 6, attackMs: 1, releaseMs: 400 });
    expect(s.limiter.ceilingDb).toBe(-0.5);
  });

  it("unknown EQ types are dropped", () => {
    expect(clampSettings({ eq: [{ type: "evil", freqHz: 100 }] }).eq).toEqual([]);
  });
});
