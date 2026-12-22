import { build } from "esbuild";
import { copyFileSync } from "node:fs";
const common = { bundle: true, format: "iife", target: "chrome120", logLevel: "warning" };
await build({ ...common, entryPoints: ["src/probe.ts"], outfile: "ext/probe-main.js", define: { __WORLD__: '"main"' } });
await build({ ...common, entryPoints: ["src/probe.ts"], outfile: "ext/probe-isolated.js", define: { __WORLD__: '"isolated"' } });
await build({ ...common, format: "esm", entryPoints: ["src/probe-worklet.ts"], outfile: "ext/probe-worklet.js" });
copyFileSync("../vendor/rnnoise/rnnoise.wasm", "ext/rnnoise.wasm");
console.log("built");
