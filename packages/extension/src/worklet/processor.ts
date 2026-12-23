// AudioWorklet processor: runs the ClearMic chain on the real-time audio thread.
// RNNoise: WebAssembly if the page allows it, otherwise the plain-JS build (identical output).
import { Chain } from "../../../dsp/src/chain.ts";
import { RnnoiseModule } from "../../../dsp/src/rnnoise.ts";
import { createRnnoiseAsm } from "../../../../vendor/rnnoise/rnnoise-asm.js";
import type { Backend, WorkletCmd, WorkletMsg } from "../shared/types.ts";

declare const registerProcessor: (name: string, ctor: unknown) => void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  constructor(options?: unknown);
}

interface Options {
  processorOptions?: { wasm?: ArrayBuffer | null; settings?: unknown; state?: unknown };
}

const BLOCK_MS = (128 / 48000) * 1000;
const OVERLOAD_LOAD = 0.6; // share of the real-time budget
const OVERLOAD_SECONDS = 3;

class ClearMicProcessor extends AudioWorkletProcessor {
  private chain: Chain | null = null;
  private stopped = false;
  private alive = false;
  private blocks = 0;
  private busyMs = 0;
  private overloadedFor = 0;
  private backend: Backend = "js";

  constructor(options: Options) {
    super();
    const o = options?.processorOptions ?? {};
    let rn: RnnoiseModule | null = null;
    let wasmError: string | undefined;
    if (o.wasm) {
      try {
        rn = RnnoiseModule.fromWasm(o.wasm);
        this.backend = "wasm";
      } catch (e) {
        wasmError = String(e).slice(0, 200);
      }
    }
    if (!rn) {
      try {
        rn = RnnoiseModule.fromJs(createRnnoiseAsm as any);
        this.backend = "js";
      } catch (e) {
        wasmError = (wasmError ? wasmError + "; " : "") + String(e).slice(0, 200);
      }
    }
    try {
      this.chain = new Chain(rn, o.settings);
      this.chain.restoreState(o.state);
    } catch {
      this.chain = null; // process() passes audio straight through
    }
    this.port.onmessage = (ev: MessageEvent<WorkletCmd>) => this.onCmd(ev.data);
    this.post({ type: "ready", backend: this.backend, latency: this.chain?.latency ?? 0, wasmError });
  }

  private post(m: WorkletMsg): void {
    this.port.postMessage(m);
  }

  private onCmd(c: WorkletCmd): void {
    if (!c || !this.chain) return;
    if (c.type === "settings") this.chain.update(c.settings);
    else if (c.type === "denoiser-off") this.chain.suspendDenoiser();
    else if (c.type === "stop") {
      this.post({ type: "state", state: this.chain.getState() });
      this.stopped = true;
    }
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    if (this.stopped) return false;
    const inp = inputs[0]?.[0];
    const out = outputs[0]?.[0];
    if (!out) return true;
    if (!inp) {
      out.fill(0); // no input connected yet
      return true;
    }
    if (!this.alive) {
      this.alive = true;
      this.post({ type: "alive" });
    }
    const t0 = Date.now();
    if (this.chain) this.chain.process(inp, out);
    else out.set(inp);
    this.busyMs += Date.now() - t0; // ms resolution; unbiased on average over many blocks
    for (let ch = 1; ch < outputs[0].length; ch++) outputs[0][ch].set(out);

    if (++this.blocks % 188 === 0 && this.chain) this.report(); // every ~0.5 s
    return true;
  }

  private report(): void {
    const chain = this.chain!;
    const load = this.busyMs / (188 * BLOCK_MS);
    this.busyMs = 0;
    const st = chain.getStats();
    this.post({
      type: "stats", vad: st.vad, snrDb: st.snrDb, noiseStrength: st.noiseStrength,
      levelerGainDb: st.levelerGainDb, load, bypassCount: st.bypassCount, rumble: st.rumble,
    });
    // Too slow for real time: hand noise removal to Chrome rather than glitching or running without it.
    if (load > OVERLOAD_LOAD && !chain.denoiserSuspended) {
      this.overloadedFor += 0.5;
      if (this.overloadedFor >= OVERLOAD_SECONDS) {
        chain.suspendDenoiser();
        this.post({ type: "overload", load });
      }
    } else this.overloadedFor = 0;
    if (this.blocks % (188 * 10) === 0) this.post({ type: "state", state: chain.getState() }); // every ~5 s
  }
}

registerProcessor("clearmic", ClearMicProcessor);
