// Site-check probe. Bundled twice: once for the page's main world, once for the
// extension's isolated world. Tests the ways ClearMic could load its audio code.
declare const chrome: any;
declare const __WORLD__: "main" | "isolated";

type Result = Record<string, unknown>;

const withTimeout = <T,>(p: Promise<T>, ms: number, what: string) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`${what}: timeout ${ms}ms`)), ms))]);

const errText = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 200);

interface Assets { workletUrl: string; workletText: string; wasm: ArrayBuffer }

let assetsPromise: Promise<Assets>;
if (__WORLD__ === "isolated") {
  // The isolated world can always read extension files; it shares them with the main world.
  assetsPromise = (async () => {
    const workletUrl = chrome.runtime.getURL("probe-worklet.js");
    const [workletText, wasm] = await Promise.all([
      fetch(workletUrl).then((r) => r.text()),
      fetch(chrome.runtime.getURL("rnnoise.wasm")).then((r) => r.arrayBuffer()),
    ]);
    return { workletUrl, workletText, wasm };
  })();
  assetsPromise.then((a) => {
    const send = () => window.postMessage({ type: "clearmic-assets", ...a, wasm: a.wasm.slice(0) }, "*");
    send();
    window.addEventListener("message", (ev) => {
      if (ev.source === window && ev.data?.type === "clearmic-need-assets") send();
    });
  });
} else {
  assetsPromise = new Promise((resolve) => {
    window.addEventListener("message", (ev) => {
      if (ev.source === window && ev.data?.type === "clearmic-assets") resolve(ev.data);
    });
    window.postMessage({ type: "clearmic-need-assets" }, "*");
  });
}

const atStart = (() => {
  try {
    const c = new AudioContext({ sampleRate: 48000 });
    const s = c.state;
    c.close();
    return s;
  } catch (e) {
    return errText(e);
  }
})();

async function tryAddModule(how: "ext" | "blob" | "data", a: Assets): Promise<AudioContext> {
  const ctx = new AudioContext({ sampleRate: 48000 });
  let url = a.workletUrl;
  if (how === "blob") url = URL.createObjectURL(new Blob([a.workletText], { type: "text/javascript" }));
  if (how === "data") url = "data:text/javascript;base64," + btoa(unescape(encodeURIComponent(a.workletText)));
  try {
    await withTimeout(ctx.audioWorklet.addModule(url), 5000, "addModule");
    return ctx;
  } catch (e) {
    ctx.close();
    throw e;
  }
}

async function run(): Promise<Result> {
  const r: Result = { world: __WORLD__, ctxStateAtDocStart: atStart };
  r.userActivation = navigator.userActivation?.hasBeenActive ?? null;
  const a = await withTimeout(assetsPromise, 5000, "assets");

  try {
    await WebAssembly.compile(a.wasm.slice(0));
    r.wasmMainThread = "ok";
  } catch (e) {
    r.wasmMainThread = errText(e);
  }

  let ctx: AudioContext | null = null;
  const worklet: Record<string, string> = {};
  for (const how of ["ext", "blob", "data"] as const) {
    try {
      const c = await tryAddModule(how, a);
      worklet[how] = "ok";
      if (!ctx) ctx = c;
      else c.close();
    } catch (e) {
      worklet[how] = errText(e);
    }
  }
  r.worklet = worklet;
  if (!ctx) return r;

  try {
    const node = new AudioWorkletNode(ctx, "clearmic-probe");
    const ask = <T,>(msg: unknown, type: string) =>
      withTimeout(
        new Promise<T>((resolve) => {
          const h = (ev: MessageEvent) => {
            if (ev.data?.type === type) {
              node.port.removeEventListener("message", h);
              resolve(ev.data);
            }
          };
          node.port.addEventListener("message", h);
          node.port.start();
          node.port.postMessage(msg);
        }),
        5000,
        type,
      );
    const rep = await ask<{ report: Result }>({ type: "wasm", bytes: a.wasm.slice(0) }, "report");
    Object.assign(r, rep.report);

    await ctx.resume().catch(() => {});
    await new Promise((res) => setTimeout(res, 300));
    r.ctxStateAfterResume = ctx.state;
    try {
      const stream = await withTimeout(navigator.mediaDevices.getUserMedia({ audio: true }), 5000, "getUserMedia");
      const src = ctx.createMediaStreamSource(stream);
      const dest = ctx.createMediaStreamDestination();
      src.connect(node).connect(dest);
      await new Promise((res) => setTimeout(res, 1500));
      const lv = await ask<Result>({ type: "levels" }, "levels");
      r.audioFlow = { inDb: lv.inDb, outDb: lv.outDb, samples: lv.samples, outTrack: dest.stream.getAudioTracks()[0]?.readyState };
      stream.getTracks().forEach((t) => t.stop());
    } catch (e) {
      r.audioFlow = errText(e);
    }
  } catch (e) {
    r.workletRun = errText(e);
  }
  ctx.close();
  return r;
}

if (__WORLD__ === "main") {
  (window as any).__clearmicProbeMain = run;
} else {
  window.addEventListener("message", async (ev) => {
    if (ev.source === window && ev.data?.type === "clearmic-run-isolated") {
      let result: Result;
      try {
        result = await run();
      } catch (e) {
        result = { world: "isolated", fatal: errText(e) };
      }
      window.postMessage({ type: "clearmic-isolated-result", result }, "*");
    }
  });
}
