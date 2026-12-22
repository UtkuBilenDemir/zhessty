// Fails the build if the packaged add-on is missing anything it needs at runtime.
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const xpi = process.argv[2];
if (!xpi) throw new Error("usage: verify-xpi.mjs <file.xpi>");
const listing = execFileSync("unzip", ["-Z1", xpi], { encoding: "utf8" }).split("\n").filter(Boolean);
const required = [
  "manifest.json", "bootstrap.js", "icon.svg", "icon-48.png", "icon-96.png",
  "content/logo.svg", "content/panel.html", "content/panel.js", "content/panel.css",
  "content/workspace.html", "content/workspace.js", "content/workspace.css",
  "content/model/chess-tiles-v2.onnx", "content/standard.svg", "content/openings.json",
  "content/ort/ort-wasm-simd-threaded.mjs", "content/ort/ort-wasm-simd-threaded.wasm",
  "content/engine/stockfish-19-lite-single.js", "content/engine/stockfish-19-lite-single.wasm",
  "content/engine/COPYING.txt", "content/NOTICE.md",
  "content/licenses/COPYING-GPL-3.0.txt", "content/licenses/fenshot-LICENSE",
  "content/licenses/cm-chessboard-LICENSE", "content/licenses/chess.js-LICENSE",
  "content/licenses/onnxruntime-LICENSE.txt", "content/licenses/pieces-CC-BY-SA-3.0.txt",
];
const missing = required.filter(name => !listing.includes(name));
if (missing.length) throw new Error(`XPI is missing: ${missing.join(", ")}`);

const read = name => execFileSync("unzip", ["-p", xpi, name], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const manifest = JSON.parse(read("manifest.json"));
const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
if (manifest.version !== pkg.version) throw new Error(`manifest ${manifest.version} != package ${pkg.version}`);
if (!manifest.applications?.zotero?.id) throw new Error("manifest has no Zotero add-on ID");
const engine = read("content/engine/stockfish-19-lite-single.js");
if (!engine.includes("MODIFIED for Zhessty") || !engine.includes("WebAssembly.instantiate(b,e)") || engine.includes("WebAssembly.instantiateStreaming(t,e)", engine.indexOf("*/") + 2)) {
  throw new Error("Stockfish patch is missing or incomplete.");
}
console.log(`XPI verified: ${listing.length} entries, version ${manifest.version}`);
