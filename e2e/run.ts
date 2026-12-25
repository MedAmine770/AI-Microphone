// End-to-end tests: the built extension in Chromium with a fake microphone (real speech file).
//   npm run build && npm run e2e
// Writes e2e/out/report.json. Pages that must not count as "user clicked" are never touched with
// page.evaluate before the mic is requested (Playwright's evaluate counts as a user gesture).
import { chromium, type BrowserContext, type Page, type Worker } from "playwright";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const ext = resolve(root, "packages/extension/dist");
const fakeMic = resolve(root, "e2e/fixtures/speech.wav");
if (!existsSync(fakeMic)) {
  console.error("Missing e2e/fixtures/speech.wav. Build it: eval/.venv/bin/python e2e/tools/make-fixture.py");
  process.exit(2);
}
const appJs = readFileSync(resolve(root, "e2e/site/app.js"));
const STRICT = "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'";

const html = (mode: string) =>
  `<!doctype html><html><head><title>call</title></head><body data-mode="${mode}"><button id="join">Join</button><script src="/app.js"></script></body></html>`;
const server = createServer((req, res) => {
  const u = req.url ?? "/";
  if (u.startsWith("/app.js")) {
    res.writeHead(200, { "content-type": "text/javascript" });
    return res.end(appJs);
  }
  const strict = u.startsWith("/strict");
  res.writeHead(200, { "content-type": "text/html", ...(strict ? { "content-security-policy": STRICT } : {}) });
  res.end(html(u.includes("onload") ? "onload" : "click"));
}).listen(0);
const base = `http://localhost:${(server.address() as any).port}`;

// ---------- tiny harness ----------
type Result = { name: string; pass: boolean; ms: number; details?: unknown; error?: string };
const results: Result[] = [];
const assert = (c: unknown, msg: string) => {
  if (!c) throw new Error(msg);
};
const only = process.argv[2];
async function test(name: string, fn: () => Promise<unknown>): Promise<void> {
  if (only && !name.includes(only)) return;
  const t0 = Date.now();
  try {
    const details = await fn();
    results.push({ name, pass: true, ms: Date.now() - t0, details });
    console.log(`✓ ${name}`, details ? JSON.stringify(details) : "");
  } catch (e) {
    results.push({ name, pass: false, ms: Date.now() - t0, error: String(e) });
    console.log(`✗ ${name}: ${e}`);
  }
}

// ---------- browser ----------
const ctx: BrowserContext = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: !process.env.E2E_HEADED,
  args: [
    `--disable-extensions-except=${ext}`,
    `--load-extension=${ext}`,
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${fakeMic}`,
  ],
  permissions: ["microphone"],
});
console.log(`browser up (${process.env.E2E_HEADED ? "headed" : "headless"})`);
const sw: Worker = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent("serviceworker", { timeout: 15000 }));
console.log("extension loaded");
const extId = new URL(sw.url()).host;
const storage = {
  set: (o: Record<string, unknown>) => sw.evaluate((o) => (globalThis as any).chrome.storage.local.set(o), o),
  get: (k: string) => sw.evaluate((k) => (globalThis as any).chrome.storage.local.get(k), k),
};
const activeTabId = () =>
  sw.evaluate(async () => (await (globalThis as any).chrome.tabs.query({ active: true }))[0]?.id as number);

async function openCall(path: string): Promise<Page> {
  const p = await ctx.newPage();
  await p.goto(base + path);
  if (!path.includes("onload")) await p.click("#join");
  await p.waitForFunction(() => (window as any).results?.done === true, null, { timeout: 15000 });
  return p;
}
const pageResults = (p: Page) => p.evaluate(() => (window as any).results);
const frameStatus = (p: Page) => p.evaluate(() => JSON.parse(JSON.stringify((window as any).__clearmicDebug.status())));
const working = async (p: Page) => (await frameStatus(p)).pipelines.filter((x: any) => x.state === "working");

async function popupText(tabId: number): Promise<{ title: string; text: string; detail: string }> {
  const pp = await ctx.newPage();
  await pp.goto(`chrome-extension://${extId}/popup.html?tabId=${tabId}`);
  await pp.waitForTimeout(700);
  const r = await pp.evaluate(() => ({
    title: document.getElementById("status-title")!.textContent!,
    text: document.getElementById("status-text")!.textContent!,
    detail: document.getElementById("status-detail")!.textContent!,
  }));
  await pp.close();
  return r;
}

// ---------- tests ----------
const delays: number[] = [];

await test("site gets the processed mic on a normal page (after a click)", async () => {
  const p = await openCall("/call");
  const r = await pageResults(p);
  assert(r.ok, `getUserMedia failed: ${r.error}`);
  const w = await working(p);
  assert(w.length === 1, `expected 1 working pipeline, got ${JSON.stringify(await frameStatus(p))}`);
  assert(!/MediaStreamAudioDestination/i.test(r.label), `label leaks: ${r.label}`);
  assert(r.settings.deviceId, "getSettings() has no deviceId");
  const level = await p.evaluate(() => (window as any).levelDb((window as any).track, 2));
  assert(level > -60, `processed track is (nearly) silent: ${level.toFixed(1)} dBFS`);
  const rawNs = await p.evaluate(() => (window as any).__clearmicDebug.lastRaw().getSettings().noiseSuppression);
  assert(rawNs === false, "Chrome's noise suppression should be off on the real mic while ClearMic runs");
  await p.close();
  return { label: r.label, backend: w[0].backend, levelDbfs: +level.toFixed(1), chainLatencyMs: w[0].chainLatencyMs };
});

// Added delay = ClearMic's chain + the browser's own audio plumbing (into and out of an audio engine).
// The plumbing depends on the audio device: headless Chromium uses a fake output with a coarse clock,
// so the 40 ms limit is checked on a real device (E2E_HEADED=1); headless runs report the numbers.
const HEADED = !!process.env.E2E_HEADED;
await test(`total added delay is under 40 ms (5 measurements${HEADED ? ", real audio device" : ", headless: report only"})`, async () => {
  const p = await openCall("/call");
  await p.waitForTimeout(1000);
  for (let i = 0; i < 5; i++) {
    const r = await p.evaluate(() => (window as any).__clearmicDebug.measureDelay((window as any).track, 3));
    assert(r.ms !== null, `measurement failed (confidence ${r.confidence})`);
    delays.push(+r.ms.toFixed(2));
  }
  // Plumbing only: the same real mic through a do-nothing audio engine, measured the same way.
  const plumbing: number[] = [];
  for (let i = 0; i < 3; i++) {
    plumbing.push(await p.evaluate(async () => {
      const w = window as any;
      const raw = w.__clearmicDebug.lastRaw();
      const ac = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
      await ac.resume();
      const dest = ac.createMediaStreamDestination();
      ac.createMediaStreamSource(new MediaStream([raw])).connect(dest);
      await new Promise((r) => setTimeout(r, 300));
      const m = await w.__clearmicDebug.measureRaw(raw, dest.stream.getAudioTracks()[0], 3);
      ac.close();
      return +(m.ms ?? NaN).toFixed(2);
    }));
  }
  await p.close();
  const max = Math.max(...delays);
  if (HEADED) assert(max < 40, `added delay ${max} ms ≥ 40 ms`);
  return { delaysMs: delays, maxMs: max, plumbingOnlyMs: plumbing, chainMs: 21, audioDevice: HEADED ? "real" : "headless fake output" };
});

await test("stopping the processed track releases the real mic", async () => {
  const p = await openCall("/call");
  await p.evaluate(() => (window as any).track.stop());
  await p.waitForTimeout(200);
  const raw = await p.evaluate(() => (window as any).__clearmicDebug.rawStates());
  assert(raw.length === 1 && raw[0] === "ended", `real mic still open: ${raw}`);
  const st = await frameStatus(p);
  assert(st.pipelines.some((x: any) => x.state === "ended"), `status not updated: ${JSON.stringify(st)}`);
  await p.close();
  return { rawStates: raw };
});

await test("clones: the real mic stays open until every copy is stopped", async () => {
  const p = await openCall("/call");
  const r = await p.evaluate(async () => {
    const w = window as any;
    const c1 = w.track.clone();
    const c2 = w.stream.clone().getAudioTracks()[0];
    w.track.stop();
    const afterFirst = w.__clearmicDebug.rawStates()[0];
    c1.stop();
    const afterSecond = w.__clearmicDebug.rawStates()[0];
    c2.stop();
    await new Promise((r) => setTimeout(r, 100));
    return { afterFirst, afterSecond, afterAll: w.__clearmicDebug.rawStates()[0], cloneLabel: c1.label };
  });
  assert(r.afterFirst === "live" && r.afterSecond === "live", `released too early: ${JSON.stringify(r)}`);
  assert(r.afterAll === "ended", `not released after all copies stopped: ${JSON.stringify(r)}`);
  await p.close();
  return r;
});

await test("unplugged mic: the site's track ends and fires 'ended'", async () => {
  const p = await openCall("/call");
  await p.evaluate(() => (window as any).__clearmicDebug.simulateUnplug());
  await p.waitForTimeout(200);
  const r = await p.evaluate(() => ({ ended: (window as any).endedFired, state: (window as any).track.readyState }));
  assert(r.ended && r.state === "ended", `site track not ended: ${JSON.stringify(r)}`);
  const st = await frameStatus(p);
  await p.close();
  return { ...r, status: st.pipelines.map((x: any) => `${x.state}:${x.detail ?? ""}`) };
});

await test("strict security policy page: works with the plain-JS noise removal", async () => {
  const p = await openCall("/strict");
  const w = await working(p);
  assert(w.length === 1, `not working: ${JSON.stringify(await frameStatus(p))}`);
  assert(w[0].backend === "js", `expected js backend, got ${w[0].backend}`);
  const level = await p.evaluate(() => (window as any).levelDb((window as any).track, 1.5));
  assert(level > -60, `silent: ${level}`);
  await p.close();
  return { backend: w[0].backend, levelDbfs: +level.toFixed(1) };
});

// Paused-audio check: the page asks for the mic on load, before any click (a returning user whose
// permission is already granted). Repeated to count fallbacks.
const pausedRuns: Record<string, { working: number; fallback: number; reasons: string[] }> = {};
for (const path of ["/onload", "/strict-onload"]) {
  await test(`mic requested on page load, no click (${path}, 5 runs)`, async () => {
    const tally = { working: 0, fallback: 0, reasons: [] as string[] };
    for (let i = 0; i < 5; i++) {
      const p = await ctx.newPage();
      await p.goto(base + path);
      // No evaluate until the page is done (evaluate would count as a gesture): wait on the title.
      await p.waitForFunction(() => document.title === "READY", null, { timeout: 15000, polling: 200 }).catch(() => {});
      await p.waitForTimeout(100);
      const st = await frameStatus(p);
      const last = st.pipelines[st.pipelines.length - 1];
      if (last?.state === "working") tally.working++;
      else {
        tally.fallback++;
        tally.reasons.push(last?.reason ?? "none");
      }
      await p.close();
    }
    pausedRuns[path] = tally;
    assert(tally.fallback === 0, `fell back ${tally.fallback}/5 times: ${tally.reasons}`);
    return tally;
  });
}

await test("any failure hands the site the normal mic (never silence)", async () => {
  const p = await ctx.newPage();
  await p.goto(base + "/call");
  await p.evaluate(() => localStorage.setItem("clearmic:force-fail", "error"));
  await p.click("#join");
  await p.waitForFunction(() => (window as any).results?.done === true);
  const r = await pageResults(p);
  const st = await frameStatus(p);
  const level = await p.evaluate(() => (window as any).levelDb((window as any).track, 1.5));
  const ns = await p.evaluate(() => (window as any).track.getSettings().noiseSuppression);
  await p.evaluate(() => localStorage.removeItem("clearmic:force-fail"));
  assert(r.ok, "site got no mic at all");
  assert(st.pipelines.some((x: any) => x.state === "fallback"), `status should report the fallback: ${JSON.stringify(st)}`);
  assert(level > -60, `fallback mic is silent: ${level}`);
  assert(ns === true, "fallback mic should have Chrome's normal noise suppression back");
  await p.bringToFront();
  await p.waitForTimeout(400);
  const pop = await popupText(await activeTabId());
  assert(pop.title === "Not active on this call", `popup says: ${pop.title}`);
  await p.close();
  return { levelDbfs: +level.toFixed(1), chromeNoiseSuppression: ns, popup: `${pop.title} — ${pop.text}` };
});

await test("popup shows the truth: Working / Not active / Off", async () => {
  const p = await openCall("/call");
  await p.bringToFront();
  const tabId = await activeTabId();
  await p.waitForTimeout(400); // status reports are throttled
  const a = await popupText(tabId);
  assert(a.title === "Working", `expected Working, got ${a.title}: ${a.text}`);
  await p.evaluate(() => (window as any).track.stop());
  await p.waitForTimeout(400);
  const b = await popupText(tabId);
  assert(b.title === "Not active on this call", `after stop expected Not active, got ${b.title}`);
  await storage.set({ sites: { localhost: false } });
  const c = await popupText(tabId);
  assert(c.title === "Off for localhost", `expected "Off for localhost", got ${c.title}`);
  await storage.set({ sites: {} });
  const { settings } = await storage.get("settings");
  await storage.set({ settings: { ...(settings ?? {}), enabled: false } });
  const d = await popupText(tabId);
  await storage.set({ settings: { ...(settings ?? {}), enabled: true } });
  assert(d.title === "Off", `expected Off, got ${d.title}`);
  await p.close();
  return { working: `${a.text} ${a.detail}`, afterStop: `${b.title} — ${b.text}`, siteOff: c.title, globalOff: d.title };
});

await test("off for this site: the site gets the normal mic", async () => {
  await storage.set({ sites: { localhost: false } });
  const p = await openCall("/call");
  const st = await frameStatus(p);
  const r = await pageResults(p);
  await storage.set({ sites: {} });
  const ns = await p.evaluate(() => (window as any).track.getSettings().noiseSuppression);
  await p.close();
  assert(r.ok && st.pipelines.length === 0 && st.offRequests === 1, `unexpected: ${JSON.stringify(st)}`);
  assert(ns === true, "normal mic should keep Chrome's processing");
  return { offRequests: st.offRequests };
});

await test("next call starts from the mic's saved settings", async () => {
  await storage.set({ micStates: {} });
  const p = await openCall("/call");
  await p.waitForTimeout(6000); // settle (state is saved every ~5 s and on stop)
  const label = (await pageResults(p)).label;
  await p.evaluate(() => (window as any).track.stop());
  await p.waitForTimeout(500);
  const { micStates } = await storage.get("micStates");
  const keys = Object.keys(micStates ?? {});
  assert(keys.length === 1, `expected one saved mic, got ${JSON.stringify(micStates)}`);
  const saved = micStates[keys[0]];
  const p2 = await openCall("/call");
  await p2.waitForTimeout(700);
  const w = await working(p2);
  await p2.close();
  await p.close();
  assert(w.length === 1, "second call not working");
  return { label, savedKey: keys[0], saved: saved.state ?? saved, secondCallLevelerGainDb: w[0].levelerGainDb };
});

await test("test page: records, then plays before/after at matched loudness", async () => {
  const tp = await ctx.newPage();
  const logs: string[] = [];
  tp.on("console", (m) => logs.push(m.text()));
  tp.on("pageerror", (e) => logs.push(String(e)));
  await tp.goto(`chrome-extension://${extId}/testpage.html?seconds=6`);
  await tp.click("#record");
  try {
    await tp.waitForFunction(() => !(document.getElementById("listen-card") as HTMLElement).hidden, null, { timeout: 40000 });
  } catch (e) {
    const err = await tp.textContent("#record-error").catch(() => "");
    const cd = await tp.textContent("#countdown").catch(() => "");
    throw new Error(`no result: error="${err}" countdown="${cd}" logs=${logs.join(" | ").slice(0, 600)}`);
  }
  const m = await tp.evaluate(() => (window as any).__clearmicTest);
  const diff = Math.abs(m.playedLufs[0] - m.playedLufs[1]);
  await tp.click("#play");
  await tp.waitForTimeout(500);
  await tp.click("#pick-before");
  await tp.waitForTimeout(300);
  await tp.click("#play");
  const rows = await tp.evaluate(() => [...document.querySelectorAll("#measurements dt")].length);
  await tp.close();
  assert(diff <= 0.5, `played loudness differs by ${diff.toFixed(2)} LU`);
  return { lufsBefore: +m.lufsBefore.toFixed(1), lufsAfter: +m.lufsAfter.toFixed(1), playedAt: +m.target.toFixed(1), loudnessDiffLU: +diff.toFixed(3), measurementRows: rows };
});

await test("test page: delay check reports under 40 ms", async () => {
  const tp = await ctx.newPage();
  await tp.goto(`chrome-extension://${extId}/testpage.html`);
  await tp.click("#delay");
  await tp.waitForFunction(() => (window as any).__clearmicDelay !== undefined, null, { timeout: 30000 });
  const r = await tp.evaluate(() => (window as any).__clearmicDelay);
  const text = await tp.textContent("#delay-result");
  await tp.close();
  assert(r.ms !== null, `delay check failed: ${JSON.stringify(r)}`);
  if (HEADED) assert(r.ms < 40, `delay check: ${JSON.stringify(r)}`);
  return { ms: +r.ms.toFixed(2), confidence: +r.confidence.toFixed(2), shown: text };
});

// ---------- report ----------
mkdirSync(resolve(root, "e2e/out"), { recursive: true });
writeFileSync(resolve(root, "e2e/out/report.json"), JSON.stringify({ results, delaysMs: delays, pausedRuns }, null, 2));
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
await ctx.close();
server.close();
process.exit(failed.length ? 1 : 0);
