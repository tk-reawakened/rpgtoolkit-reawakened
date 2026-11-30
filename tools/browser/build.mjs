// Browser bundle build (D-8): esbuild, one IIFE per entry point, no runtime import().
//
//   node tools/browser/build.mjs
//
// Bundles the player page and the conformance page from the same `tsc -b` output the headless runner uses, into
// `apps/`. Nothing here is a dev server: the bundles are the artefacts the lane serves.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { bundleOptions } from "./bundle-options.mjs";
import { writeClosingManifest } from "../closing/manifest.mjs";
import { assertNoBuildOutputCollisions, hostBuildOutput } from "../build-outputs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
assertNoBuildOutputCollisions();
const out = join(root, "apps", "browser");
const synthRequire = createRequire(join(root, "packages", "synth", "package.json"));
const decoderPath = createRequire(synthRequire.resolve("spessasynth_core")).resolve("stb-vorbis");
const decoderBase64 = readFileSync(decoderPath, "utf8").match(/var y="([^"]+)"/)?.[1];
if (decoderBase64 === undefined) throw new Error(`bundled stb-vorbis module was not found in ${decoderPath}`);
const decoderWasm = Buffer.from(decoderBase64, "base64");
const approvedDecoderWasmSha256 = readFileSync(join(root, "packages/runner-web/test/approved-decoder-wasm.sha256"), "utf8").trim();
if (createHash("sha256").update(decoderWasm).digest("hex") !== approvedDecoderWasmSha256) {
  throw new Error("the bundled stb-vorbis WebAssembly digest differs from the reviewed approval pin");
}
const wasmMagic = Buffer.from([0, 97, 115, 109]);
function assertOnlyBundledDecoderWasm(file) {
  const contents = readFileSync(file, "utf8");
  const modules = [...contents.matchAll(/AGFzbQ[A-Za-z0-9+/=]*/g)]
    .map((match) => Buffer.from(match[0], "base64"))
    .filter((bytes) => bytes.subarray(0, wasmMagic.length).equals(wasmMagic));
  if (modules.length === 0) throw new Error(`${file} does not embed the bundled stb-vorbis decoder`);
  if (modules.some((bytes) => !bytes.equals(decoderWasm))) {
    throw new Error(`${file} embeds WebAssembly other than the bundled stb-vorbis decoder`);
  }
}

const entries = [
  { in: join(root, "packages/runner-web/app/main.ts"), out: "player.js" },
  { in: join(root, "packages/runner-web/app/vectors.ts"), out: "vectors.js" },
  { in: join(root, "packages/runner-web/app/agreement.ts"), out: "agreement.js" },
  { in: join(root, "packages/runner-web/app/parity.ts"), out: "parity.js" },
  { in: join(root, "packages/runner-web/app/closing.ts"), out: "closing.js" },
  { in: join(root, "packages/runner-web/app/audio.ts"), out: "audio.js" },
  { in: join(root, "packages/runner-web/app/video.ts"), out: "video.js" },
  { in: join(root, "packages/runner-web/app/storage.ts"), out: "storage.js" },
  { in: join(root, "packages/runner-web/src/decode-worker.ts"), out: "decode-worker.js" },
  { in: join(root, "packages/runner-web/src/audio-worklet.ts"), out: "audio-worklet.js" },
  { in: join(root, "packages/runner-web/app/decode.ts"), out: "decode.js" },
  { in: join(root, "packages/runner-web/app/worker-probe.ts"), out: "worker-probe.js" },
];

mkdirSync(out, { recursive: true });
for (const entry of entries) {
  await build({
    entryPoints: [entry.in],
    outfile: hostBuildOutput(root, "browser", entry.out),
    ...bundleOptions,
    // The worker and the AudioWorklet are single-file IIFE bundles with no runtime import(); so is every page entry.
  });
  console.log(`built apps/browser/${entry.out}`);
}
const editorWebOut = join(here, "editor-web", "dist", "editor-web.js");
const editorWebDist = dirname(editorWebOut);
mkdirSync(editorWebDist, { recursive: true });
copyFileSync(join(root, "media/icons/favicon.ico"), join(editorWebDist, "favicon.ico"));
copyFileSync(join(root, "media/icons/png/tkr-32.png"), join(editorWebDist, "tkr-32.png"));
copyFileSync(join(root, "media/icons/png/tkr-128.png"), join(editorWebDist, "tkr-128.png"));
copyFileSync(join(root, "media/icons/png/tkr-192.png"), join(editorWebDist, "tkr-192.png"));
copyFileSync(join(root, "media/icons/png/tkr-512.png"), join(editorWebDist, "tkr-512.png"));
copyFileSync(join(root, "packages/editor-ui/src/tileset-browser.css"), join(editorWebDist, "tileset-browser.css"));
copyFileSync(join(root, "packages/editor-ui/src/tileset-art.css"), join(editorWebDist, "tileset-art.css"));
copyFileSync(join(root, "packages/editor-ui/src/board-objects.css"), join(editorWebDist, "board-objects.css"));
copyFileSync(join(root, "packages/editor-ui/src/program-view.css"), join(editorWebDist, "program-view.css"));
copyFileSync(join(root, "packages/editor-ui/src/visual-events.css"), join(editorWebDist, "visual-events.css"));
copyFileSync(join(root, "packages/editor-ui/src/skin-view.css"), join(editorWebDist, "skin-view.css"));
// The audition plays through the same AudioWorklet the player uses, and falls back to the bundled default SoundFont
// (`docs/spec/engine/audio-media.md#soundfont-layers`, rank 4). Both load from the page's own origin.
await build({
  entryPoints: [join(root, "packages/runner-web/src/audio-worklet.ts")],
  outfile: join(editorWebDist, "audio-worklet.js"),
  ...bundleOptions,
});
assertOnlyBundledDecoderWasm(join(editorWebDist, "audio-worklet.js"));
copyFileSync(join(root, "media/soundfonts/TK-16.sf2"), join(editorWebDist, "TK-16.sf2"));
// The page bundle carries Monaco (story 11.7). Its icon font is the one non-script asset: the file loader emits it next
// to the bundle under its own name and the bundle's stylesheet points at it, so the page loads it from its own origin
// (`font-src 'self'`, ADR 0029). `docs/findings/monaco-integration/README.md` records what the bundle holds.
await build({
  entryPoints: [join(here, "editor-web", "page.ts")],
  outfile: editorWebOut,
  ...bundleOptions,
  loader: { ".ttf": "file" },
  assetNames: "[name]",
  alias: {
    ...bundleOptions.alias,
    "@tk-reawakened/host-web": join(root, "packages/host-web/src/index.ts"),
    "@tk-reawakened/editor-model": join(root, "packages/editor-model/src/index.ts"),
    "@tk-reawakened/editor-ui/monaco": join(root, "packages/editor-ui/src/monaco-surface.ts"),
    "@tk-reawakened/editor-ui": join(root, "packages/editor-ui/src/index.ts"),
  },
});
console.log("built tools/browser/editor-web/dist/editor-web.js");
// Monaco's editor worker and the language server's worker are classic same-origin scripts, one IIFE each, so the page needs
// neither a `blob:` worker nor `unsafe-eval` (ADR 0029).
await build({
  entryPoints: [join(root, "packages/editor-ui/node_modules/monaco-editor/esm/vs/editor/editor.worker.js")],
  outfile: join(editorWebDist, "monaco-editor.worker.js"),
  ...bundleOptions,
});
console.log("built tools/browser/editor-web/dist/monaco-editor.worker.js");
await build({
  entryPoints: [join(root, "packages/host-web/src/language-worker.ts")],
  outfile: join(editorWebDist, "language-worker.js"),
  ...bundleOptions,
});
console.log("built tools/browser/editor-web/dist/language-worker.js");

// The editor is a separate installable app. Its worker owns only its exact static shell, not player caches or projects.
const editorShell = [
  "./index.html", "./manifest.webmanifest",
  "./dist/editor-web.js", "./dist/editor-web.css", "./dist/monaco-editor.worker.js", "./dist/language-worker.js",
  "./dist/audio-worklet.js", "./dist/TK-16.sf2",
  "./dist/codicon.ttf", "./dist/tileset-browser.css", "./dist/tileset-art.css", "./dist/board-objects.css",
  "./dist/program-view.css", "./dist/visual-events.css", "./dist/skin-view.css", "./dist/favicon.ico", "./dist/tkr-32.png", "./dist/tkr-128.png",
  "./dist/tkr-192.png", "./dist/tkr-512.png",
];
const editorHash = createHash("sha256");
for (const path of editorShell) {
  editorHash.update(path);
  editorHash.update(readFileSync(join(here, "editor-web", path)));
}
await build({
  entryPoints: [join(here, "editor-web", "worker.js")],
  outfile: join(here, "editor-web", "service-worker.js"),
  ...bundleOptions,
  define: {
    "__EDITOR_VERSION__": JSON.stringify(editorHash.digest("hex").slice(0, 16)),
    "__EDITOR_SHELL__": JSON.stringify(editorShell),
  },
});
console.log("built tools/browser/editor-web/service-worker.js");

for (const file of ["player.js", "audio-worklet.js", "decode-worker.js"]) {
  assertOnlyBundledDecoderWasm(hostBuildOutput(root, "browser", file));
}

// The browser page owns its bundled-asset manifest. Desktop and mobile emit their own host-specific copies from the same
// source folders, so building one host can never overwrite another host's index.
const folders = ["media/fonts", "media/cursors", "media/soundfonts", "stock/stock_menu", "stock/stock_battle", "stock/stock_rpg"];
const bundled = folders.flatMap((folder) =>
  readdirSync(join(root, folder), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${folder}/${entry.name}`)
    .sort(),
);
writeFileSync(hostBuildOutput(root, "browser", "bundled.json"), `${JSON.stringify({ folders, files: bundled }, null, 2)}\n`);
console.log(`built apps/browser/closing-files.json (${writeClosingManifest(root, "browser")} fetched games listed)`);
console.log(`built apps/browser/bundled.json (${bundled.length} bundled assets listed)`);

// Precache manifest (issue #934): listing app shell files, content-derived version, and bundled assets.
const shellFiles = [
  "packages/runner-web/app/index.html",
  "apps/browser/player.js",
  "apps/browser/decode-worker.js",
  "apps/browser/audio-worklet.js",
  "apps/browser/bundled.json",
  "golden/closing/plan.json",
];
const hasher = createHash("sha256");
for (const rel of shellFiles) {
  const full = join(root, rel);
  if (existsSync(full)) {
    hasher.update(rel);
    hasher.update(readFileSync(full));
  }
}
for (const rel of bundled) {
  const full = join(root, rel);
  if (existsSync(full)) {
    hasher.update(rel);
    hasher.update(readFileSync(full));
  }
}
const version = hasher.digest("hex").slice(0, 16);

const precache = {
  version,
  shell: [
    "/packages/runner-web/app/index.html",
    "/apps/browser/player.js",
    "/apps/browser/decode-worker.js",
    "/apps/browser/audio-worklet.js",
    "/apps/browser/bundled.json",
    "/apps/browser/precache.json",
    "/golden/closing/plan.json",
  ],
  bundled: bundled.map((path) => `/${path}`),
};
writeFileSync(hostBuildOutput(root, "browser", "precache.json"), `${JSON.stringify(precache, null, 2)}\n`);
console.log(`built apps/browser/precache.json (version ${version}, ${precache.shell.length + precache.bundled.length} precached URLs)`);

// The service worker bundle embeds the content-derived version and precache manifest
await build({
  entryPoints: [join(root, "packages/runner-web/src/service-worker.ts")],
  outfile: hostBuildOutput(root, "browser", "service-worker.js"),
  ...bundleOptions,
  define: {
    "__SERVICE_WORKER_VERSION__": JSON.stringify(version),
    "__PRECACHE_MANIFEST__": JSON.stringify(JSON.stringify(precache)),
  },
});
console.log(`built apps/service-worker.js (version ${version})`);
