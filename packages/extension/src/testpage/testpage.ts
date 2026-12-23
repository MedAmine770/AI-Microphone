// Test page: record once, play Before/After at matched loudness, show measurements, measure delay.
import { Chain, type ChainState } from "../../../dsp/src/chain.ts";
import { integratedLufs } from "../../../dsp/src/kweight.ts";
import { RnnoiseModule } from "../../../dsp/src/rnnoise.ts";
import { TONE_BANDS } from "../../../dsp/src/autotone.ts";
import { buildPipeline } from "../shared/pipeline.ts";
import { measureAddedDelay } from "../shared/delay.ts";
import { chainSettingsFor, DEFAULT_USER_SETTINGS, MAX_SAVED_MICS, type UserSettings } from "../shared/types.ts";

declare const chrome: any;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const SECONDS = Math.min(30, Math.max(2, Number(params.get("seconds")) || 10));
const FS = 48000;

const RAW_CONSTRAINTS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };

let recorded: { raw: Float32Array; processed: Float32Array; label: string } | null = null;
let playback: { ctx: AudioContext; gains: [GainNode, GainNode]; stop: () => void } | null = null;
let pick: "before" | "after" = "after";

// ---------- microphones ----------
async function listMics(): Promise<void> {
  const devices = await navigator.mediaDevices.enumerateDevices();
  const sel = $<HTMLSelectElement>("mic");
  const current = sel.value;
  sel.length = 1;
  for (const d of devices.filter((d) => d.kind === "audioinput" && d.deviceId !== "default")) {
    const o = document.createElement("option");
    o.value = d.deviceId;
    o.textContent = d.label || "Microphone";
    sel.append(o);
  }
  sel.value = current;
}

async function openMic(): Promise<MediaStreamTrack> {
  const id = $<HTMLSelectElement>("mic").value;
  const s = await navigator.mediaDevices.getUserMedia({ audio: { ...RAW_CONSTRAINTS, ...(id ? { deviceId: { exact: id } } : {}) } });
  return s.getAudioTracks()[0];
}

// ---------- recording ----------
async function record(track: MediaStreamTrack, seconds: number, onLevel: (rms: number, left: number) => void): Promise<Float32Array> {
  const ctx = new AudioContext({ sampleRate: FS });
  await ctx.resume();
  const src = ctx.createMediaStreamSource(new MediaStream([track]));
  const proc = ctx.createScriptProcessor(2048, 1, 1);
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(proc);
  proc.connect(mute).connect(ctx.destination);
  const total = seconds * FS;
  const out = new Float32Array(total);
  let n = 0;
  await new Promise<void>((resolve) => {
    proc.onaudioprocess = (ev) => {
      const x = ev.inputBuffer.getChannelData(0);
      const k = Math.min(x.length, total - n);
      out.set(x.subarray(0, k), n);
      n += k;
      let acc = 0;
      for (let i = 0; i < k; i++) acc += x[i] * x[i];
      onLevel(Math.sqrt(acc / Math.max(1, k)), (total - n) / FS);
      if (n >= total) resolve();
    };
  });
  proc.onaudioprocess = null;
  await ctx.close();
  return out;
}

// ---------- processing (same chain as on calls) ----------
async function loadRnnoise(): Promise<RnnoiseModule> {
  const bytes = await (await fetch(chrome.runtime.getURL("rnnoise.wasm"))).arrayBuffer();
  return RnnoiseModule.fromWasm(bytes);
}

async function userSettings(): Promise<UserSettings> {
  const { settings } = await chrome.storage.local.get("settings");
  return { ...DEFAULT_USER_SETTINGS, ...(settings ?? {}) };
}

function runChain(chain: Chain, x: Float32Array): Float32Array {
  const y = new Float32Array(x.length);
  for (let s = 0; s < x.length; s += 128) chain.process(x.subarray(s, s + 128), y.subarray(s, Math.min(x.length, s + 128)));
  return y;
}

async function processRecording(raw: Float32Array, label: string): Promise<{ processed: Float32Array; chain: Chain }> {
  const u = await userSettings();
  const { micStates } = await chrome.storage.local.get("micStates");
  const chain = new Chain(await loadRnnoise(), chainSettingsFor({ ...u, enabled: true }, true));
  chain.restoreState((micStates ?? {})[label]);
  runChain(chain, raw); // let it settle on this mic first, as a few seconds into a call
  const y = runChain(chain, raw);
  // Align with the original (the chain delays by its latency) for A/B switching.
  const L = chain.latency;
  const processed = new Float32Array(raw.length);
  processed.set(y.subarray(L));
  await saveMicState(label, chain.getState());
  return { processed, chain };
}

async function saveMicState(label: string, state: ChainState): Promise<void> {
  if (!label) return;
  const { micStates } = await chrome.storage.local.get("micStates");
  const all: Record<string, unknown> = micStates ?? {};
  delete all[label];
  all[label] = state;
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_SAVED_MICS))) delete all[k];
  await chrome.storage.local.set({ micStates: all });
}

// ---------- matched-loudness playback ----------
const peakDb = (x: Float32Array) => {
  let p = 0;
  for (const v of x) p = Math.max(p, Math.abs(v));
  return 20 * Math.log10(p + 1e-12);
};

/** Gains that play both versions at the same loudness, without clipping either. Exported for tests via window. */
function matchedGains(a: Float32Array, b: Float32Array): { target: number; gains: [number, number]; lufs: [number, number] } {
  const la = integratedLufs(a), lb = integratedLufs(b);
  const headroom = Math.min(la - peakDb(a), lb - peakDb(b)) - 1; // keep peaks ≤ -1 dBFS
  const target = Math.min(-20, headroom);
  return { target, gains: [10 ** ((target - la) / 20), 10 ** ((target - lb) / 20)], lufs: [la, lb] };
}

function stopPlayback(): void {
  playback?.stop();
  playback = null;
  $("play").textContent = "Play";
}

function play(): void {
  if (!recorded) return;
  if (playback) return stopPlayback();
  const ctx = new AudioContext({ sampleRate: FS });
  const m = matchedGains(recorded.raw, recorded.processed);
  const mk = (x: Float32Array, g: number) => {
    const buf = ctx.createBuffer(1, x.length, FS);
    buf.copyToChannel(x as Float32Array<ArrayBuffer>, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(ctx.destination);
    return { src, gain, g };
  };
  const a = mk(recorded.raw, m.gains[0]);
  const b = mk(recorded.processed, m.gains[1]);
  const t = ctx.currentTime + 0.05;
  a.src.start(t);
  b.src.start(t); // started together: switching keeps your place
  const gains: [GainNode, GainNode] = [a.gain, b.gain];
  const apply = () => {
    const now = ctx.currentTime;
    a.gain.gain.setTargetAtTime(pick === "before" ? a.g : 0, now, 0.01);
    b.gain.gain.setTargetAtTime(pick === "after" ? b.g : 0, now, 0.01);
  };
  apply();
  b.src.onended = () => stopPlayback();
  playback = { ctx, gains, stop: () => { try { a.src.stop(); b.src.stop(); } catch { /* ended */ } ctx.close(); } };
  (playback as any).apply = apply;
  $("play").textContent = "Stop";
}

function setPick(p: "before" | "after"): void {
  pick = p;
  $("pick-before").setAttribute("aria-pressed", String(p === "before"));
  $("pick-after").setAttribute("aria-pressed", String(p === "after"));
  (playback as any)?.apply?.();
}

// ---------- measurements ----------
function describe(raw: Float32Array, chain: Chain, lufsBefore: number): [string, string, string?][] {
  const st = chain.getStats();
  let clipped = 0;
  for (const v of raw) if (Math.abs(v) >= 0.99) clipped++;
  const clipPct = (100 * clipped) / raw.length;
  const rows: [string, string, string?][] = [];
  rows.push(["Your level", lufsBefore < -38 ? `Quiet (${lufsBefore.toFixed(0)} LUFS). ClearMic raises it.` : lufsBefore > -14 ? `Loud (${lufsBefore.toFixed(0)} LUFS)` : `Good (${lufsBefore.toFixed(0)} LUFS)`, lufsBefore < -38 ? "warn" : "good"]);
  const snr = st.snrDb;
  rows.push(["Background noise", snr === null ? "Couldn't tell (no pause heard)" : snr >= 35 ? "Very little. Noise removal stays off." : snr >= 20 ? `Some (${snr.toFixed(0)} dB below your voice)` : `A lot (${snr.toFixed(0)} dB below your voice)`, snr !== null && snr < 20 ? "warn" : "good"]);
  rows.push(["Noise removal used", `${Math.round(st.noiseStrength * 100)}%`]);
  rows.push(["Clipping", clipPct < 0.01 ? "None" : `${clipPct.toFixed(2)}% of the time. Lower your mic's input volume: ClearMic can't undo clipping.`, clipPct < 0.01 ? "good" : "warn"]);
  rows.push(["Rumble", st.rumble ? `Yes. Extra low cut at ${st.highpassHz} Hz.` : "None"]);
  rows.push(["Level change", `${st.levelerGainDb >= 0 ? "+" : ""}${st.levelerGainDb.toFixed(1)} dB`]);
  const tone = TONE_BANDS.map((b, i) => (Math.abs(st.toneGainsDb[i]) >= 0.5 ? `${b.name} ${st.toneGainsDb[i] > 0 ? "+" : ""}${st.toneGainsDb[i].toFixed(1)} dB` : null)).filter(Boolean);
  rows.push(["Tone correction", tone.length ? tone.join(", ") : "None needed"]);
  const missing = TONE_BANDS.filter((_, i) => st.toneNotCaptured[i]).map((b) => b.name);
  if (missing.length) rows.push(["Not captured by your mic", `${missing.join(", ")}: ClearMic won't fake it`, "warn"]);
  rows.push(["Delay ClearMic adds (chain)", `${((chain.latency / FS) * 1000).toFixed(0)} ms. Use "Delay check" below for the total.`]);
  return rows;
}

function showMeasurements(rows: [string, string, string?][]): void {
  const dl = $("measurements");
  dl.replaceChildren();
  for (const [k, v, cls] of rows) {
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    if (cls) dd.className = cls;
    dl.append(dt, dd);
  }
}

// ---------- actions ----------
$("record").addEventListener("click", async () => {
  stopPlayback();
  const btn = $<HTMLButtonElement>("record");
  btn.disabled = true;
  $("record-error").textContent = "";
  let track: MediaStreamTrack | null = null;
  try {
    track = await openMic();
    await listMics();
    const raw = await record(track, SECONDS, (rms, left) => {
      $("meter-bar").style.width = `${Math.min(100, Math.max(0, (20 * Math.log10(rms + 1e-9) + 60) * (100 / 60)))}%`;
      $("countdown").textContent = `${Math.ceil(left)} s`;
    });
    const label = track.label;
    track.stop();
    track = null;
    $("countdown").textContent = "Processing…";
    const { processed, chain } = await processRecording(raw, label);
    recorded = { raw, processed, label };
    const m = matchedGains(raw, processed);
    $("matched").textContent = `Both play at ${m.target.toFixed(0)} LUFS, so you compare sound, not volume.`;
    showMeasurements(describe(raw, chain, m.lufs[0]));
    (window as any).__clearmicTest = { lufsBefore: m.lufs[0], lufsAfter: m.lufs[1], gains: m.gains, target: m.target,
      playedLufs: [m.lufs[0] + 20 * Math.log10(m.gains[0]), m.lufs[1] + 20 * Math.log10(m.gains[1])], label };
    $("listen-card").hidden = false;
    $("measure-card").hidden = false;
    $("countdown").textContent = "Done";
    btn.textContent = "Record again";
  } catch (e) {
    $("record-error").textContent = e instanceof DOMException && e.name === "NotAllowedError"
      ? "ClearMic needs permission to use your mic. Allow it in the address bar, then try again."
      : `Couldn't record: ${e instanceof Error ? e.message : e}`;
    $("countdown").textContent = "";
  } finally {
    track?.stop();
    btn.disabled = false;
    $("meter-bar").style.width = "0";
  }
});

$("play").addEventListener("click", play);
$("pick-before").addEventListener("click", () => setPick("before"));
$("pick-after").addEventListener("click", () => setPick("after"));

$("delay").addEventListener("click", async () => {
  const out = $("delay-result");
  const btn = $<HTMLButtonElement>("delay");
  btn.disabled = true;
  out.textContent = "Listening… talk or clap";
  let raw: MediaStreamTrack | null = null;
  let ctx: AudioContext | null = null;
  try {
    raw = await openMic(); // mic first, then the audio engine (same order as on call sites)
    ctx = new AudioContext({ sampleRate: FS, latencyHint: "interactive" });
    const bytes = await (await fetch(chrome.runtime.getURL("rnnoise.wasm"))).arrayBuffer();
    const p = await buildPipeline(ctx, raw, {
      workletUrl: chrome.runtime.getURL("worklet.js"), wasm: bytes,
      settings: chainSettingsFor({ ...(await userSettings()), enabled: true }, true), state: null,
    });
    await new Promise((r) => setTimeout(r, 1000)); // let the chain settle first
    const r = await measureAddedDelay(raw, p.processed, 4);
    p.disconnect();
    out.textContent = r.ms === null
      ? "Too quiet to measure. Try again and talk or clap."
      : `Added delay: ${r.ms.toFixed(0)} ms (limit 40 ms) ${r.ms < 40 ? "✓" : "✗"}`;
    out.className = r.ms !== null && r.ms < 40 ? "good" : "warn";
    (window as any).__clearmicDelay = r;
  } catch (e) {
    out.textContent = `Couldn't measure: ${e instanceof Error ? e.message : e}`;
  } finally {
    raw?.stop();
    ctx?.close();
    btn.disabled = false;
  }
});

navigator.mediaDevices.addEventListener?.("devicechange", () => listMics().catch(() => {}));
listMics().catch(() => {});

// Diagnostics for automated tests (this is an extension page: web sites cannot reach it).
(window as any).__clearmicTestDebug = { openMic, buildPipeline, measureAddedDelay, chainSettingsFor, userSettings, FS };
