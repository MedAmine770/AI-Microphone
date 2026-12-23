// Page script (runs in the site's own JavaScript world, before the site's scripts).
// Wraps getUserMedia so the site receives ClearMic's processed microphone track.
//
// Rules:
//  - The real mic is opened FIRST, then the audio engine is started: Chrome lets audio run while
//    the page is capturing, even before the user has clicked (docs/RESULTS.md, "paused audio").
//  - Any failure hands the site the normal mic, with Chrome's usual processing. Never silence.
//  - Stopping the processed track (and all its clones) releases the real mic.
//  - If the real mic ends (unplugged), the processed track ends too and fires "ended".
import { buildPipeline, PipelineError, type Pipeline } from "../shared/pipeline.ts";
import { measureAddedDelay } from "../shared/delay.ts";
import type { FrameStatus, PageConfig, PipelineStatus, WorkletMsg } from "../shared/types.ts";

(() => {
  const md = navigator.mediaDevices;
  if (!md || (window as any).__clearmicInstalled) return;
  (window as any).__clearmicInstalled = true;

  const origGUM = MediaDevices.prototype.getUserMedia;
  const origStop = MediaStreamTrack.prototype.stop;
  const origTrackClone = MediaStreamTrack.prototype.clone;
  const origStreamClone = MediaStream.prototype.clone;
  const isTestHost = location.hostname === "localhost" || location.hostname === "127.0.0.1";

  // ---------- private channel to the extension (bridge script) ----------
  let port: MessagePort | null = null;
  let config: PageConfig | null = null;
  let wasmBytes: Promise<ArrayBuffer | null> | null = null;
  const configWaiters: ((c: PageConfig | null) => void)[] = [];
  const wasmWaiters: ((b: ArrayBuffer | null) => void)[] = [];

  const onPortMessage = (ev: MessageEvent) => {
    const m = ev.data;
    if (m?.type === "config") {
      config = m.config as PageConfig;
      configWaiters.splice(0).forEach((f) => f(config));
      for (const p of pipelines.values()) p.pipeline.send({ type: "settings", settings: config.chainSettings });
    } else if (m?.type === "wasm") {
      wasmWaiters.splice(0).forEach((f) => f(m.bytes ?? null));
    }
  };
  // Handshake: a MessageChannel set up before the site's own scripts run, so the site can't listen in.
  const helloListener = (ev: MessageEvent) => {
    if (ev.source !== window) return;
    if (ev.data?.type === "clearmic:bridge-ready" && !port) {
      window.postMessage({ type: "clearmic:hello" }, "*"); // the bridge started after our first hello
      return;
    }
    if (ev.data?.type !== "clearmic:port" || !ev.ports[0]) return;
    window.removeEventListener("message", helloListener);
    port = ev.ports[0];
    port.onmessage = onPortMessage;
  };
  window.addEventListener("message", helloListener);
  window.postMessage({ type: "clearmic:hello" }, "*");

  const getConfig = (ms: number) =>
    config
      ? Promise.resolve(config)
      : new Promise<PageConfig | null>((resolve) => {
          configWaiters.push(resolve);
          setTimeout(() => resolve(null), ms);
        });

  const getWasm = () => {
    if (!wasmBytes) {
      wasmBytes = new Promise<ArrayBuffer | null>((resolve) => {
        if (!port) return resolve(null);
        wasmWaiters.push(resolve);
        port.postMessage({ type: "need-wasm" });
        setTimeout(() => resolve(null), 1500);
      });
    }
    return wasmBytes;
  };

  // ---------- status ----------
  const status: FrameStatus = { host: location.hostname, offRequests: 0, pipelines: [], updatedAt: Date.now() };
  let reportTimer: ReturnType<typeof setTimeout> | null = null;
  const report = () => {
    if (reportTimer) return;
    reportTimer = setTimeout(() => {
      reportTimer = null;
      status.updatedAt = Date.now();
      const live = status.pipelines.filter((p) => p.state === "working");
      const old = status.pipelines.filter((p) => p.state !== "working").slice(-3);
      status.pipelines = [...old, ...live];
      port?.postMessage({ type: "status", status });
    }, 100);
  };
  const setStatus = (s: PipelineStatus) => {
    const i = status.pipelines.findIndex((p) => p.id === s.id);
    if (i >= 0) status.pipelines[i] = s;
    else status.pipelines.push(s);
    report();
  };

  // ---------- one shared audio engine per page ----------
  let ctx: AudioContext | null = null;
  const getCtx = () => {
    if (!ctx || ctx.state === "closed") ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
    return ctx;
  };

  // ---------- live pipelines ----------
  interface Live {
    id: string;
    raw: MediaStreamTrack;
    pipeline: Pipeline;
    tracks: Set<MediaStreamTrack>; // processed track + clones handed to the site
    released: boolean;
    status: PipelineStatus;
  }
  const pipelines = new Map<string, Live>();
  const trackOwner = new WeakMap<MediaStreamTrack, Live>();
  const debugRaw: MediaStreamTrack[] = [];
  let nextId = 1;

  const release = (live: Live, why: "stopped" | "device-ended") => {
    if (live.released) return;
    live.released = true;
    live.pipeline.disconnect();
    origStop.call(live.raw);
    if (why === "device-ended") {
      for (const t of live.tracks) {
        if (t.readyState === "live") {
          origStop.call(t);
          t.dispatchEvent(new Event("ended")); // what a real unplugged track does
        }
      }
    }
    live.status = { ...live.status, state: "ended", detail: why, updatedAt: Date.now() };
    setStatus(live.status);
    pipelines.delete(live.id);
    if (pipelines.size === 0 && ctx && ctx.state === "running") ctx.suspend().catch(() => {});
  };

  /** What the site asked for (or Chrome's defaults), so getSettings() doesn't surprise it. */
  const siteProcessingSettings = (c: MediaTrackConstraints | boolean) => {
    const o = typeof c === "object" ? c : {};
    const v = (x: unknown, d: boolean) => (typeof x === "boolean" ? x : (x as any)?.exact ?? (x as any)?.ideal ?? d);
    return { noiseSuppression: v(o.noiseSuppression, true), autoGainControl: v(o.autoGainControl, true) };
  };

  /** Makes a processed (or cloned) track look and behave like the real one to the site. */
  const adopt = (t: MediaStreamTrack, live: Live, siteConstraints: MediaTrackConstraints | boolean) => {
    live.tracks.add(t);
    trackOwner.set(t, live);
    const raw = live.raw;
    Object.defineProperties(t, {
      label: { get: () => raw.label, configurable: true },
      muted: { get: () => raw.muted, configurable: true },
    });
    t.stop = function (this: MediaStreamTrack) {
      origStop.call(this);
      if ([...live.tracks].every((x) => x.readyState === "ended")) release(live, "stopped");
    };
    t.clone = function (this: MediaStreamTrack) {
      const c = origTrackClone.call(this);
      adopt(c, live, siteConstraints);
      return c;
    };
    t.getSettings = () => ({ ...raw.getSettings(), ...siteProcessingSettings(siteConstraints) });
    t.getCapabilities = () => raw.getCapabilities();
    t.getConstraints = () => (typeof siteConstraints === "object" ? siteConstraints : {});
    t.applyConstraints = async (c?: MediaTrackConstraints) => {
      // Forward device choices; keep Chrome's own noise suppression/AGC off while ClearMic runs.
      const { noiseSuppression: _n, autoGainControl: _a, ...rest } = c ?? {};
      await raw.applyConstraints({ ...rest, noiseSuppression: false, autoGainControl: false });
    };
  };

  // Streams cloned with MediaStream.clone(): adopt the cloned processed tracks too.
  MediaStream.prototype.clone = function (this: MediaStream) {
    const src = this.getTracks();
    const out = origStreamClone.call(this);
    out.getTracks().forEach((t, i) => {
      const live = src[i] && trackOwner.get(src[i]);
      if (live && !live.released) adopt(t, live, true);
    });
    return out;
  };

  const withoutBrowserProcessing = (audio: boolean | MediaTrackConstraints): MediaTrackConstraints => ({
    ...(typeof audio === "object" ? audio : {}),
    noiseSuppression: false,
    autoGainControl: false,
  });

  async function processed(self: MediaDevices, constraints: MediaStreamConstraints, cfg: PageConfig): Promise<MediaStream> {
    const id = `p${nextId++}`;
    const audio = constraints.audio!;
    // 1. Open the real mic first (its own processing off; ClearMic replaces it).
    const stream = await origGUM.call(self, { ...constraints, audio: withoutBrowserProcessing(audio) });
    const raw = stream.getAudioTracks()[0];
    if (!raw) return stream;

    const fallback = async (reason: PipelineStatus["reason"], detail: string): Promise<MediaStream> => {
      setStatus({ id, state: "fallback", reason, detail, micLabel: raw.label, updatedAt: Date.now() });
      // Hand back the normal mic with Chrome's usual processing.
      // Release our copy first: while it is open, Chrome hands back the same source with its
      // processing still off.
      stream.getTracks().forEach((t) => origStop.call(t));
      try {
        return await origGUM.call(self, constraints);
      } catch {
        try {
          return await origGUM.call(self, constraints); // device can be briefly busy after release
        } catch { /* last resort below */ }
      }
      try {
        const again = await origGUM.call(self, { ...constraints, audio: withoutBrowserProcessing(audio) });
        await again.getAudioTracks()[0]?.applyConstraints({ noiseSuppression: true, autoGainControl: true }).catch(() => {});
        return again;
      } catch (e) {
        // The mic can no longer be opened at all (e.g. unplugged meanwhile): report it like Chrome would,
        // rather than hand back a dead track.
        throw e;
      }
    };

    // 2. Start the audio engine and the chain.
    const live: Partial<Live> = { id, raw, tracks: new Set(), released: false };
    const onMessage = (m: WorkletMsg) => {
      const l = live as Live;
      if (!l.status) return;
      if (m.type === "stats") {
        l.status = { ...l.status, snrDb: m.snrDb, noiseStrength: m.noiseStrength, levelerGainDb: m.levelerGainDb, cpuLoad: m.load, updatedAt: Date.now() };
        setStatus(l.status);
      } else if (m.type === "state") {
        port?.postMessage({ type: "mic-state", label: raw.label, state: m.state });
      } else if (m.type === "overload") {
        // Too slow for real time: Chrome's own noise suppression takes over (better than none).
        raw.applyConstraints({ noiseSuppression: true }).catch(() => {});
        l.status = { ...l.status, noiseBy: "chrome", updatedAt: Date.now() };
        setStatus(l.status);
      }
    };
    let pipeline: Pipeline;
    try {
      // Test-only (localhost): force a failure to check the fallback path.
      const forced = isTestHost ? localStorage.getItem("clearmic:force-fail") : null;
      if (forced) throw new PipelineError(forced as PipelineStatus["reason"] & string as any, "forced by test");
      const wasm = await getWasm();
      pipeline = await buildPipeline(getCtx(), raw, {
        workletUrl: cfg.workletUrl,
        wasm,
        settings: cfg.chainSettings,
        state: cfg.micStates[raw.label] ?? null,
        onMessage,
      });
    } catch (e) {
      const reason = e instanceof PipelineError ? e.reason : "error";
      return fallback(reason, String(e instanceof Error ? e.message : e).slice(0, 200));
    }

    // 3. Hand the site the processed track.
    const l = live as Live;
    l.pipeline = pipeline;
    l.status = {
      id, state: "working", backend: pipeline.backend, noiseBy: "clearmic",
      chainLatencyMs: Math.round((pipeline.latencySamples / 48) * 10) / 10, micLabel: raw.label, updatedAt: Date.now(),
    };
    pipelines.set(id, l);
    if (isTestHost) debugRaw.push(raw);
    adopt(pipeline.processed, l, audio);
    raw.addEventListener("ended", () => release(l, "device-ended"));
    raw.addEventListener("mute", () => l.tracks.forEach((t) => t.dispatchEvent(new Event("mute"))));
    raw.addEventListener("unmute", () => l.tracks.forEach((t) => t.dispatchEvent(new Event("unmute"))));
    setStatus(l.status);
    return new MediaStream([pipeline.processed, ...stream.getVideoTracks()]);
  }

  const wrapped = async function getUserMedia(this: MediaDevices, constraints?: MediaStreamConstraints): Promise<MediaStream> {
    if (!constraints?.audio) return origGUM.call(this, constraints);
    const cfg = await getConfig(1500);
    if (!cfg || !cfg.active) {
      status.offRequests++;
      report();
      return origGUM.call(this, constraints);
    }
    return processed(this, constraints, cfg);
  };
  Object.defineProperty(wrapped, "name", { value: "getUserMedia" });
  MediaDevices.prototype.getUserMedia = wrapped;

  // Test hook, only on local test pages: lets end-to-end tests check the real mic's state.
  if (isTestHost) {
    (window as any).__clearmicDebug = {
      pipelines: () => [...pipelines.values()].map((l) => ({ id: l.id, rawState: l.raw.readyState, tracks: l.tracks.size })),
      /** Every real mic track ClearMic opened, including released ones. */
      rawStates: () => debugRaw.map((t) => t.readyState),
      lastRaw: () => debugRaw[debugRaw.length - 1] ?? null,
      simulateUnplug: () => {
        for (const l of pipelines.values()) {
          origStop.call(l.raw);
          l.raw.dispatchEvent(new Event("ended"));
        }
      },
      status: () => status,
      /** Added delay of a processed track the site received, vs. the real mic behind it. */
      measureRaw: (a: MediaStreamTrack, b: MediaStreamTrack, seconds = 3) => measureAddedDelay(a, b, seconds),
      measureDelay: (processedTrack: MediaStreamTrack, seconds = 4) => {
        const live = trackOwner.get(processedTrack);
        if (!live) throw new Error("not a ClearMic track");
        return measureAddedDelay(live.raw, processedTrack, seconds);
      },
    };
  }
})();
