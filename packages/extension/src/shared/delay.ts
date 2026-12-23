// Measures ClearMic's total added delay: the real mic and the processed track are recorded
// side by side in one audio engine, and the lag between them is found by cross-correlation.
// Both recordings pass through the same recording path, so only ClearMic's delay remains.

/** Records two tracks in sync for `seconds`. Returns [a, b] at the context's sample rate. */
export async function recordPair(a: MediaStreamTrack, b: MediaStreamTrack, seconds: number): Promise<{ fs: number; a: Float32Array; b: Float32Array }> {
  const ctx = new AudioContext({ sampleRate: 48000 });
  await ctx.resume().catch(() => {});
  const sa = ctx.createMediaStreamSource(new MediaStream([a]));
  const sb = ctx.createMediaStreamSource(new MediaStream([b]));
  const merge = ctx.createChannelMerger(2);
  sa.connect(merge, 0, 0);
  sb.connect(merge, 0, 1);
  // ScriptProcessor is deprecated but runs anywhere (no extra worklet module needed on the page).
  const proc = ctx.createScriptProcessor(4096, 2, 1);
  const mute = ctx.createGain();
  mute.gain.value = 0;
  merge.connect(proc);
  proc.connect(mute).connect(ctx.destination);
  const total = Math.round(seconds * ctx.sampleRate);
  const ra = new Float32Array(total), rb = new Float32Array(total);
  let n = 0;
  await new Promise<void>((resolve) => {
    proc.onaudioprocess = (ev) => {
      const x = ev.inputBuffer.getChannelData(0), y = ev.inputBuffer.getChannelData(1);
      const k = Math.min(x.length, total - n);
      ra.set(x.subarray(0, k), n);
      rb.set(y.subarray(0, k), n);
      n += k;
      if (n >= total) resolve();
    };
  });
  proc.onaudioprocess = null;
  const fs = ctx.sampleRate;
  ctx.close();
  return { fs, a: ra, b: rb };
}

/** Lag of b behind a at one window start, in samples, searched up to `maxLag`. */
function lagAt(a: Float32Array, b: Float32Array, start: number, win: number, maxLag: number): { lag: number; confidence: number } {
  let bestC = -Infinity, lag = 0, ea = 0;
  for (let i = start; i < start + win; i++) ea += a[i] * a[i];
  for (let l = 0; l <= maxLag; l++) {
    let c = 0;
    for (let i = start; i < start + win; i++) c += a[i] * b[i + l];
    if (c > bestC) { bestC = c; lag = l; }
  }
  let eb = 0;
  for (let i = start + lag; i < start + lag + win; i++) eb += b[i] * b[i];
  return { lag, confidence: bestC / Math.sqrt(ea * eb + 1e-20) }; // normalised correlation, 0..1
}

/**
 * Lag of b behind a, in samples: median over the 3 loudest non-overlapping windows of a
 * (one window can be fooled by a pause or by the processing changing the sound).
 */
export function lagSamples(a: Float32Array, b: Float32Array, fs: number, maxLag: number): { lag: number; confidence: number } {
  const win = Math.min(Math.round(fs / 2), a.length - maxLag);
  if (win <= 0) return { lag: 0, confidence: 0 };
  const step = Math.round(fs / 20);
  const cands: { s: number; e: number }[] = [];
  for (let s = 0; s + win + maxLag <= a.length; s += step) {
    let e = 0;
    for (let i = s; i < s + win; i += 4) e += a[i] * a[i];
    cands.push({ s, e });
  }
  cands.sort((x, y) => y.e - x.e);
  const picked: number[] = [];
  for (const c of cands) {
    if (picked.every((p) => Math.abs(p - c.s) >= win)) picked.push(c.s);
    if (picked.length === 3) break;
  }
  const r = picked.map((s) => lagAt(a, b, s, win, maxLag)).filter((x) => x.confidence > 0.3);
  if (!r.length) return { lag: 0, confidence: 0 };
  r.sort((x, y) => x.lag - y.lag);
  const mid = r[Math.floor(r.length / 2)];
  return { lag: mid.lag, confidence: mid.confidence };
}

/** Total added delay in ms (null if the audio was too quiet or unlike to measure). */
export async function measureAddedDelay(raw: MediaStreamTrack, processed: MediaStreamTrack, seconds = 4): Promise<{ ms: number | null; confidence: number }> {
  const { fs, a, b } = await recordPair(raw, processed, seconds);
  const { lag, confidence } = lagSamples(a, b, fs, Math.round(0.15 * fs));
  return { ms: confidence > 0.3 ? (lag / fs) * 1000 : null, confidence };
}
