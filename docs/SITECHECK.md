# Site check: can ClearMic load its audio code on each site?

Run 2026-12-22 with Playwright's Chromium (headless, fake microphone), not signed in.
Raw results: `sitecheck/out/results.json`. Rerun: `node sitecheck/build.mjs && node sitecheck/run.ts`
(run from `sitecheck/` for the build, from the repo root for the run).

The probe tries what the extension will do: load the AudioWorklet three ways, compile RNNoise
as WebAssembly (in the page and inside the worklet), run the plain-JavaScript RNNoise build
inside the worklet, and pass fake-mic audio through it.

| Site (page tested) | Worklet from extension URL | Worklet from blob: / data: | WebAssembly in worklet | Plain-JS RNNoise in worklet | Audio flows | Confidence |
|---|---|---|---|---|---|---|
| Control: no security policy | ✅ | ✅ / ✅ | ✅ | ✅ 0.63 ms/frame | ✅ | — |
| Control: strict policy | ✅ | ❌ / ❌ | ❌ | ✅ 0.64 ms/frame | ✅ | — |
| Google Meet (meeting-code page on meet.google.com) | ✅ | ✅ / ✅ | ✅ | ✅ | ✅ | High: same origin and policy as the call page |
| Zoom web (app.zoom.us/wc join page) | ✅ | ✅ / ✅ | ✅ | ✅ | ✅ | High: this is the web client page |
| Teams work (teams.microsoft.com) | — | — | — | — | — | **Not tested: redirected to the Microsoft sign-in page.** Its policy header (before redirect) has no `wasm-unsafe-eval`, so WebAssembly is probably blocked. |
| Teams free (teams.live.com) | ✅ | ❌ / ❌ | ❌ | ✅ | ✅ | Medium: landing page, same policy family as the app |
| Discord web (discord.com/login) | ✅ | ✅ / ❌ | ✅ | ✅ | ✅ | Medium-high: same single-page app as /app |

0.63 ms per 10 ms frame ≈ 6% of one core (this Mac). WebAssembly: ≈ 0.13–0.15 ms/frame.

## What this decides

1. **Always load the worklet from the extension's own URL.** It worked on every site, including
   the strict control page. blob: and data: URLs are blocked by strict policies; we don't need them.
2. **Try WebAssembly RNNoise inside the worklet; if it fails, use the plain-JS build.** WebAssembly
   is blocked on the strict control and on Teams. The JS build worked everywhere and gives
   bit-identical output (unit test). It costs about 4–5× the CPU of WebAssembly (still ~6% of a core here).
   If a slow machine can't keep up even so, the plan's fallback applies: turn Chrome's own noise
   suppression back on instead of running with none (built in Milestone 2).
3. **The page's own world is enough.** Running in the extension's isolated world gave no advantage
   for the worklet: the worklet always follows the page's policy.
4. **The audio engine starts paused on every site** until the user clicks or types.
   *Correction (2026-12-23):* this check said it "resumed after a key press"; that was not a valid test,
   because Playwright's script calls count as a user gesture. Redone properly: an engine started
   *after* the mic is live runs without any click. The extension now opens the mic first, then starts
   its engine, and falls back to the plain mic if it's still paused. See RESULTS.md, "Paused audio".
5. Meet requires Trusted Types; loading the worklet by URL was not affected.

## Untested in v0.1

- **Teams (work/school): untested, skipped for v0.1** (as decided). Expected: plain-JS RNNoise (no WebAssembly).
- Optional: one real call on Meet, Zoom and Discord in Milestone 2/3 to confirm the in-call page.
