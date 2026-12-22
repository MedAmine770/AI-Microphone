// Site check: loads the probe extension in Chromium and visits each site without signing in.
// Usage: node sitecheck/run.ts   (after `node build.mjs` in sitecheck/)
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const here = resolve(import.meta.dirname);
const ext = resolve(here, "ext");
const fakeMic = resolve(here, "out/tone.wav");

// Local control pages: one with a strict policy (no WebAssembly, no blob/data scripts), one with none.
const server = createServer((req, res) => {
  const strict = req.url?.startsWith("/strict");
  res.writeHead(200, {
    "content-type": "text/html",
    ...(strict ? { "content-security-policy": "default-src 'self'; script-src 'self'; worker-src 'self'" } : {}),
  });
  res.end(`<!doctype html><title>${strict ? "strict" : "open"}</title><p>control page</p>`);
}).listen(0);
const port = (server.address() as any).port;

const sites: [string, string][] = [
  ["Control: no CSP", `http://localhost:${port}/open`],
  ["Control: strict CSP", `http://localhost:${port}/strict`],
  ["Google Meet", "https://meet.google.com/abc-defg-hij"],
  ["Zoom web", "https://app.zoom.us/wc/join/1234567890"],
  ["Teams web", "https://teams.microsoft.com/v2/"],
  ["Teams (free)", "https://teams.live.com/v2/"],
  ["Discord web", "https://discord.com/login"],
];

const ctx = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  args: [
    `--disable-extensions-except=${ext}`,
    `--load-extension=${ext}`,
    "--use-fake-device-for-media-stream",
    `--use-file-for-fake-audio-capture=${fakeMic}`,
  ],
  permissions: ["microphone"],
});

const rows: any[] = [];
for (const [name, url] of sites) {
  const page = await ctx.newPage();
  const row: any = { site: name, url };
  const docCsp: string[] = [];
  page.on("response", (r) => {
    if (r.request().resourceType() === "document" && r.frame() === page.mainFrame()) {
      docCsp.push(`${r.url()} => ${r.headers()["content-security-policy"] ?? "(none)"}`);
    }
  });
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(4000); // let SPAs settle / redirect
    row.finalUrl = page.url();
    row.docCsp = docCsp;
    row.metaCsp = await page.evaluate(() =>
      [...document.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]')].map((m) => m.getAttribute("content")),
    );
    await page.keyboard.press("Shift"); // a user gesture, like a real click on "Join"
    row.main = await page.evaluate(async () => {
      const f = (window as any).__clearmicProbeMain;
      if (!f) return { fatal: "main-world probe not injected" };
      try {
        return await f();
      } catch (e) {
        return { fatal: String(e) };
      }
    });
    row.isolated = await page.evaluate(
      () =>
        new Promise((res) => {
          const h = (ev: MessageEvent) => {
            if (ev.data?.type === "clearmic-isolated-result") {
              window.removeEventListener("message", h);
              res(ev.data.result);
            }
          };
          window.addEventListener("message", h);
          window.postMessage({ type: "clearmic-run-isolated" }, "*");
          setTimeout(() => res({ fatal: "isolated probe timeout" }), 20000);
        }),
    );
  } catch (e) {
    row.error = String(e);
  }
  rows.push(row);
  console.log(JSON.stringify(row));
  await page.close();
}

mkdirSync(resolve(here, "out"), { recursive: true });
writeFileSync(resolve(here, "out/results.json"), JSON.stringify(rows, null, 2));
await ctx.close();
server.close();
