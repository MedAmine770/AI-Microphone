// RNNoise wrapper. Works with either the WebAssembly build or the plain-JS (wasm2js)
// build, so it runs on pages whose security policy forbids WebAssembly.
//
// RNNoise processes 480-sample frames at 48 kHz, with samples scaled to int16 range.

export const RNNOISE_FRAME = 480;

export type RnnoiseBackendKind = "wasm" | "js";

interface RawExports {
  memoryBuffer(): ArrayBuffer;
  ctors(): void;
  create(model: number): number;
  destroy(st: number): void;
  malloc(n: number): number;
  free(p: number): void;
  processFrame(st: number, out: number, inp: number): number;
}

/** A loaded RNNoise module. Create one per AudioWorklet; it can host many denoisers. */
export class RnnoiseModule {
  private readonly raw: RawExports;
  readonly kind: RnnoiseBackendKind;

  private constructor(raw: RawExports, kind: RnnoiseBackendKind) {
    this.raw = raw;
    this.kind = kind;
    raw.ctors();
  }

  /** From WebAssembly bytes or a compiled module. Throws if the page blocks WebAssembly. */
  static fromWasm(source: BufferSource | WebAssembly.Module): RnnoiseModule {
    const mod = source instanceof WebAssembly.Module ? source : new WebAssembly.Module(source);
    let memory: WebAssembly.Memory | undefined;
    const imports = {
      a: {
        // emscripten_resize_heap
        a: (requested: number) => growTo(memory!, requested >>> 0),
        // emscripten_memcpy_big
        b: (dest: number, src: number, num: number) => {
          new Uint8Array(memory!.buffer).copyWithin(dest, src, src + num);
        },
      },
    };
    const inst = new WebAssembly.Instance(mod, imports);
    const e = inst.exports as Record<string, any>;
    memory = e.c as WebAssembly.Memory;
    return new RnnoiseModule(
      {
        memoryBuffer: () => memory!.buffer as ArrayBuffer,
        ctors: e.d, create: e.f, malloc: e.g, destroy: e.h, free: e.i, processFrame: e.j,
      },
      "wasm",
    );
  }

  /** From the plain-JS build: pass `createRnnoiseAsm` from vendor/rnnoise/rnnoise-asm.js. */
  static fromJs(factory: (imports: unknown) => Record<string, any>): RnnoiseModule {
    let mem: { buffer: ArrayBuffer; grow(pages: number): number } | undefined;
    const e = factory({
      a: (requested: number) => {
        const need = (requested >>> 0) - mem!.buffer.byteLength;
        if (need <= 0) return 1;
        return mem!.grow((need + 65535) >>> 16) >= 0 ? 1 : 0;
      },
      b: (dest: number, src: number, num: number) => {
        new Uint8Array(mem!.buffer).copyWithin(dest, src, src + num);
      },
    });
    mem = e.c;
    return new RnnoiseModule(
      {
        memoryBuffer: () => mem!.buffer,
        ctors: e.d, create: e.f, malloc: e.g, destroy: e.h, free: e.i, processFrame: e.j,
      },
      "js",
    );
  }

  /** Allocates one denoiser state. */
  createState(): RnnoiseState {
    return new RnnoiseState(this.raw);
  }
}

function growTo(memory: WebAssembly.Memory, requested: number): number {
  const need = requested - memory.buffer.byteLength;
  if (need <= 0) return 1;
  try {
    memory.grow((need + 65535) >>> 16);
    return 1;
  } catch {
    return 0;
  }
}

/** One RNNoise state: processes exactly one 480-sample frame at a time. */
export class RnnoiseState {
  private st: number;
  private inPtr: number;
  private outPtr: number;
  private readonly raw: RawExports;

  constructor(raw: RawExports) {
    this.raw = raw;
    this.st = raw.create(0);
    this.inPtr = raw.malloc(RNNOISE_FRAME * 4);
    this.outPtr = raw.malloc(RNNOISE_FRAME * 4);
    if (!this.st || !this.inPtr || !this.outPtr) throw new Error("rnnoise: allocation failed");
  }

  /**
   * Denoises one frame in place. Input/output are floats in [-1, 1].
   * Returns RNNoise's voice-activity probability (0..1).
   */
  processFrame(frame: Float32Array): number {
    // Views are recreated each call: memory growth detaches old buffers.
    const heap = new Float32Array(this.raw.memoryBuffer());
    const i0 = this.inPtr >> 2;
    for (let i = 0; i < RNNOISE_FRAME; i++) heap[i0 + i] = frame[i] * 32768;
    const vad = this.raw.processFrame(this.st, this.outPtr, this.inPtr);
    const out = new Float32Array(this.raw.memoryBuffer());
    const o0 = this.outPtr >> 2;
    for (let i = 0; i < RNNOISE_FRAME; i++) frame[i] = out[o0 + i] / 32768;
    return vad;
  }

  destroy(): void {
    if (!this.st) return;
    this.raw.destroy(this.st);
    this.raw.free(this.inPtr);
    this.raw.free(this.outPtr);
    this.st = 0;
  }
}
