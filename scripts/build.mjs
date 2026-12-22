import { build } from "esbuild";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const root = new URL("../", import.meta.url);
const target = new URL("dist/zhessty/", root);
const pkg = JSON.parse(await readFile(new URL("package.json", root), "utf8"));
const REPO = "UtkuBilenDemir/zhessty";

const copy = (from, to) => cp(new URL(from, root), new URL(to, target));

await rm(new URL("dist/", root), { recursive: true, force: true });
for (const dir of ["model", "ort", "engine", "licenses"]) {
  await mkdir(new URL(`content/${dir}/`, target), { recursive: true });
}

// Manifest: the package version is the single source of truth.
const manifest = JSON.parse(await readFile(new URL("plugin/manifest.json", root), "utf8"));
manifest.version = pkg.version;
await writeFile(new URL("manifest.json", target), JSON.stringify(manifest, null, 2) + "\n");
await copy("plugin/bootstrap.js", "bootstrap.js");
await copy("plugin/icon.svg", "icon.svg");
await copy("plugin/icon.svg", "content/logo.svg");
await copy("plugin/icon-48.png", "icon-48.png");
await copy("plugin/icon-96.png", "icon-96.png");

for (const name of ["panel.html", "panel.css", "workspace.html", "workspace.css", "workspace.js"]) {
  await copy(`plugin/${name}`, `content/${name}`);
}

// Notices and licences travel with the binary.
await copy("NOTICE.md", "content/NOTICE.md");
// Opening names (Lichess chess-openings, CC0), indexed by position.
{
  const { buildOpeningIndex } = await import(new URL("src/openings.mjs", root));
  const tsv = await Promise.all(["a", "b", "c", "d", "e"].map(l => readFile(new URL(`data/openings/${l}.tsv`, root), "utf8")));
  await writeFile(new URL("content/openings.json", target), JSON.stringify(buildOpeningIndex(tsv)));
}
await copy("LICENSE", "content/licenses/COPYING-GPL-3.0.txt");
await copy("licenses/onnxruntime-LICENSE.txt", "content/licenses/onnxruntime-LICENSE.txt");
await copy("licenses/pieces-CC-BY-SA-3.0.txt", "content/licenses/pieces-CC-BY-SA-3.0.txt");
for (const [packageName, output] of [
  ["@scoriiu/fenshot", "fenshot-LICENSE"],
  ["cm-chessboard", "cm-chessboard-LICENSE"],
  ["chess.js", "chess.js-LICENSE"],
]) {
  await copy(`node_modules/${packageName}/LICENSE`, `content/licenses/${output}`);
}

// Recognition model, board pieces and ONNX runtime.
await copy("node_modules/@scoriiu/fenshot/model/chess-tiles-v2.onnx", "content/model/chess-tiles-v2.onnx");
await copy("node_modules/cm-chessboard/assets/pieces/standard.svg", "content/standard.svg");
for (const name of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
  await copy(`node_modules/onnxruntime-web/dist/${name}`, `content/ort/${name}`);
}

// Stockfish.js. The wasm is unchanged. In the JS, Zotero serves resource files
// as "application/wasm;charset=UTF-8", which instantiateStreaming rejects, so
// that single call is replaced with buffered instantiation (GPL notice below).
await copy("node_modules/stockfish/bin/stockfish-19-lite-single.wasm", "content/engine/stockfish-19-lite-single.wasm");
const engineSource = await readFile(new URL("node_modules/stockfish/bin/stockfish-19-lite-single.js", root), "utf8");
const streaming = "WebAssembly.instantiateStreaming(t,e)";
if (engineSource.split(streaming).length !== 2) throw new Error("Stockfish.js layout changed; review the Zotero wasm patch.");
const modificationNotice = "/* MODIFIED for Zhessty: the single call WebAssembly.instantiateStreaming(t,e) was replaced by\n"
  + "   t.arrayBuffer().then(b=>WebAssembly.instantiate(b,e)) because Zotero serves wasm with a charset in its MIME type.\n"
  + "   See NOTICE.md. Corresponding source: https://github.com/nmrugg/stockfish.js (v19.0.2) and https://github.com/" + REPO + ". */\n";
await writeFile(new URL("content/engine/stockfish-19-lite-single.js", target),
  modificationNotice + engineSource.replace(streaming, "t.arrayBuffer().then(function(b){return WebAssembly.instantiate(b,e)})"));
await copy("node_modules/stockfish/Copying.txt", "content/engine/COPYING.txt");

await build({
  entryPoints: [fileURLToPath(new URL("src/panel.js", root))],
  bundle: true,
  format: "iife",
  target: "firefox140",
  minify: false,
  legalComments: "linked",
  outfile: fileURLToPath(new URL("content/panel.js", target)),
  loader: { ".css": "empty" },
});
const css = await readFile(new URL("node_modules/cm-chessboard/assets/chessboard.css", root), "utf8");
await writeFile(new URL("content/panel.css", target), (await readFile(new URL("content/panel.css", target), "utf8")) + "\n" + css);

// Package: a versioned file for releases and an unversioned one for local installs.
const xpi = `zhessty-${pkg.version}.xpi`;
execFileSync("zip", ["-q", "-r", "-X", `../${xpi}`, "."], { cwd: fileURLToPath(target) });
await cp(new URL(`dist/${xpi}`, root), new URL("dist/zhessty.xpi", root));
const hash = createHash("sha256").update(await readFile(new URL(`dist/${xpi}`, root))).digest("hex");
const updates = {
  addons: {
    [manifest.applications.zotero.id]: {
      updates: [{
        version: pkg.version,
        update_link: `https://github.com/${REPO}/releases/download/v${pkg.version}/${xpi}`,
        update_hash: `sha256:${hash}`,
        applications: { zotero: { strict_min_version: manifest.applications.zotero.strict_min_version } },
      }],
    },
  },
};
await writeFile(new URL("dist/updates.json", root), JSON.stringify(updates, null, 2) + "\n");

execFileSync(process.execPath, [fileURLToPath(new URL("verify-xpi.mjs", import.meta.url)), fileURLToPath(new URL(`dist/${xpi}`, root))], { stdio: "inherit" });
console.log(`Built dist/${xpi} (also dist/zhessty.xpi) and dist/updates.json`);
