// Builds the processed track: real mic → AudioWorklet (ClearMic chain) → new track.
// Used by the page script (for sites) and by the test page, so both measure the same thing.
import type { Backend, FallbackReason, WorkletCmd, WorkletMsg } from "./types.ts";

export class PipelineError extends Error {
  reason: FallbackReason;
  constructor(reason: FallbackReason, message: string) {
    super(message);
    this.reason = reason;
  }
}

export const withTimeout = <T,>(p: Promise<T>, ms: number, onTimeout: () => Error): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(onTimeout()), ms);
    p.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); },
    );
  });

const workletLoads = new WeakMap<BaseAudioContext, Promise<void>>();

/** Loads the worklet module once per context. Always from the extension's own URL (see docs/SITECHECK.md). */
export function ensureWorklet(ctx: BaseAudioContext, url: string): Promise<void> {
  let p = workletLoads.get(ctx);
  if (!p) {
    p = withTimeout(ctx.audioWorklet.addModule(url), 4000, () => new PipelineError("worklet-blocked", "worklet load timed out"))
      .catch((e) => {
        workletLoads.delete(ctx);
        throw e instanceof PipelineError ? e : new PipelineError("worklet-blocked", String(e));
      });
    workletLoads.set(ctx, p);
  }
  return p;
}

/** Makes sure the audio engine runs. Called only after the real mic is open (Chrome allows audio while capturing). */
export async function ensureRunning(ctx: AudioContext, ms = 800): Promise<void> {
  if (ctx.state === "running") return;
  try {
    await withTimeout(ctx.resume(), ms, () => new Error("resume timed out"));
  } catch {
    /* checked below */
  }
  if ((ctx.state as string) !== "running") throw new PipelineError("paused", `audio engine is ${ctx.state}`);
}

export interface PipelineInit {
  workletUrl: string;
  wasm: ArrayBuffer | null;
  settings: unknown;
  state: unknown;
  onMessage?: (m: WorkletMsg) => void;
}

export interface Pipeline {
  processed: MediaStreamTrack;
  backend: Backend;
  wasmError?: string;
  latencySamples: number;
  send(cmd: WorkletCmd): void;
  /** Disconnects the graph and stops the worklet. Does not stop the real mic. */
  disconnect(): void;
}

export async function buildPipeline(ctx: AudioContext, raw: MediaStreamTrack, init: PipelineInit): Promise<Pipeline> {
  await ensureRunning(ctx);
  await ensureWorklet(ctx, init.workletUrl);

  let node: AudioWorkletNode;
  try {
    node = new AudioWorkletNode(ctx, "clearmic", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
      processorOptions: { wasm: init.wasm ? init.wasm.slice(0) : null, settings: init.settings, state: init.state },
    });
  } catch (e) {
    throw new PipelineError("error", `worklet node: ${e}`);
  }

  let resolveReady!: (m: Extract<WorkletMsg, { type: "ready" }>) => void;
  let resolveAlive!: () => void;
  const ready = new Promise<Extract<WorkletMsg, { type: "ready" }>>((r) => (resolveReady = r));
  const alive = new Promise<void>((r) => (resolveAlive = r));
  node.port.onmessage = (ev: MessageEvent<WorkletMsg>) => {
    const m = ev.data;
    if (m?.type === "ready") resolveReady(m);
    else if (m?.type === "alive") resolveAlive();
    init.onMessage?.(m);
  };

  const src = ctx.createMediaStreamSource(new MediaStream([raw]));
  const dest = ctx.createMediaStreamDestination();
  dest.channelCount = 1;
  dest.channelCountMode = "explicit";
  src.connect(node);
  node.connect(dest);
  const disconnect = () => {
    try { node.port.postMessage({ type: "stop" } satisfies WorkletCmd); } catch { /* closed */ }
    try { src.disconnect(); } catch { /* already */ }
    try { node.disconnect(); } catch { /* already */ }
  };

  try {
    const r = await withTimeout(ready, 2000, () => new PipelineError("error", "worklet did not start"));
    // Proves audio actually flows through the worklet before the site gets the track.
    await withTimeout(alive, 1500, () => new PipelineError("no-audio", "no audio reached the worklet"));
    const processed = dest.stream.getAudioTracks()[0];
    if (!processed) throw new PipelineError("error", "no output track");
    return {
      processed,
      backend: r.backend,
      wasmError: r.wasmError,
      latencySamples: r.latency,
      send: (cmd) => node.port.postMessage(cmd),
      disconnect,
    };
  } catch (e) {
    disconnect();
    throw e;
  }
}
