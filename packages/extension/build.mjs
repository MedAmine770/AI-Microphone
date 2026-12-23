// Builds the unpacked extension into packages/extension/dist (load that folder in chrome://extensions).
import { build } from "esbuild";
import { cpSync, mkdirSync, copyFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "dist");
mkdirSync(out, { recursive: true });
const common = { bundle: true, target: "chrome116", logLevel: "warning", legalComments: "none" };
const entry = (src, file, format = "iife") =>
  build({ ...common, format, entryPoints: [resolve(here, src)], outfile: resolve(out, file) });
await Promise.all([
  entry("src/inject/main.ts", "main.js"),
  entry("src/inject/bridge.ts", "bridge.js"),
  entry("src/background/sw.ts", "sw.js"),
  entry("src/popup/popup.ts", "popup.js"),
  entry("src/testpage/testpage.ts", "testpage.js"),
  entry("src/worklet/processor.ts", "worklet.js", "esm"),
]);
cpSync(resolve(here, "static"), out, { recursive: true });
for (const f of ["popup/popup.html", "popup/popup.css", "testpage/testpage.html", "testpage/testpage.css"]) {
  copyFileSync(resolve(here, "src", f), resolve(out, f.split("/")[1]));
}
copyFileSync(resolve(here, "../../vendor/rnnoise/rnnoise.wasm"), resolve(out, "rnnoise.wasm"));
console.log("built", out);
