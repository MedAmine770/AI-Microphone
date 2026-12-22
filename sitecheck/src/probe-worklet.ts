// Site-check worklet: reports whether WebAssembly and the plain-JS RNNoise build
// work inside this page's AudioWorklet, and passes audio through the JS build.
import { RnnoiseModule, RNNOISE_FRAME, type RnnoiseState } from "../../packages/dsp/src/rnnoise.ts";
import { createRnnoiseAsm } from "../../vendor/rnnoise/rnnoise-asm.js";

declare const registerProcessor: (name: string, ctor: unknown) => void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

function timeFrames(state: RnnoiseState, n: number): number {
  const f = new Float32Array(RNNOISE_FRAME);
  const t0 = Date.now();
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < RNNOISE_FRAME; i++) f[i] = (Math.random() - 0.5) * 0.1;
    state.processFrame(f);
  }
  return (Date.now() - t0) / n;
}

class Probe extends AudioWorkletProcessor {
  private js: RnnoiseState | null = null;
  private buf = new Float32Array(RNNOISE_FRAME);
  private fill = 0;
  private inSq = 0;
  private outSq = 0;
  private n = 0;

  constructor() {
    super();
    const report: Record<string, unknown> = {};
    try {
      const m = RnnoiseModule.fromJs(createRnnoiseAsm as any);
      this.js = m.createState();
      report.jsOk = true;
      report.jsMsPerFrame = timeFrames(this.js, 200);
    } catch (e) {
      report.jsOk = false;
      report.jsError = String(e);
    }
    this.port.onmessage = (ev: MessageEvent) => {
      if (ev.data?.type === "wasm") {
        try {
          const m = RnnoiseModule.fromWasm(ev.data.bytes);
          report.wasmOk = true;
          report.wasmMsPerFrame = timeFrames(m.createState(), 200);
        } catch (e) {
          report.wasmOk = false;
          report.wasmError = String(e);
        }
        this.port.postMessage({ type: "report", report });
      } else if (ev.data?.type === "levels") {
        const db = (x: number) => (this.n ? 10 * Math.log10(x / this.n + 1e-12) : null);
        this.port.postMessage({ type: "levels", inDb: db(this.inSq), outDb: db(this.outSq), samples: this.n });
      }
    };
  }

  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const inp = inputs[0]?.[0];
    const out = outputs[0][0];
    if (!inp) return true;
    // Pass-through via the JS denoiser (fixed 480-sample delay).
    for (let i = 0; i < inp.length; i++) {
      const x = inp[i];
      this.inSq += x * x;
      const y = this.buf[this.fill];
      this.buf[this.fill] = x;
      out[i] = y;
      this.outSq += y * y;
      this.n++;
      if (++this.fill === RNNOISE_FRAME) {
        this.fill = 0;
        if (this.js) this.js.processFrame(this.buf);
      }
    }
    return true;
  }
}

registerProcessor("clearmic-probe", Probe);
