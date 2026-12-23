// Fake "call site" for end-to-end tests. Asks for the mic on click, or on load (data-mode="onload").
window.results = { done: false };

async function start() {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    window.stream = s;
    const t = s.getAudioTracks()[0];
    window.track = t;
    window.endedFired = false;
    t.addEventListener("ended", () => (window.endedFired = true));
    Object.assign(window.results, { ok: true, label: t.label, settings: t.getSettings() });
  } catch (e) {
    Object.assign(window.results, { ok: false, error: String(e) });
  }
  window.results.done = true;
  document.title = "READY";
}

/** Level (dBFS RMS) of a track over `seconds`, measured the way a call site would hear it. */
window.levelDb = async (track, seconds = 1.5) => {
  const ctx = new AudioContext();
  await ctx.resume();
  const src = ctx.createMediaStreamSource(new MediaStream([track]));
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const mute = ctx.createGain();
  mute.gain.value = 0;
  src.connect(proc);
  proc.connect(mute).connect(ctx.destination);
  let acc = 0, n = 0;
  const total = seconds * ctx.sampleRate;
  await new Promise((resolve) => {
    proc.onaudioprocess = (ev) => {
      for (const v of ev.inputBuffer.getChannelData(0)) acc += v * v;
      n += 4096;
      if (n >= total) resolve();
    };
  });
  ctx.close();
  return 10 * Math.log10(acc / n + 1e-12);
};

if (document.body.dataset.mode === "onload") start();
else document.getElementById("join").addEventListener("click", start);
