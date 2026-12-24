// Browser bundle build (D-8): esbuild, one IIFE per entry point, no runtime import().
//
//   node tools/browser/build.mjs
//
// Bundles the player page and the conformance page from the same `tsc -b` output the headless runner uses, into
// `apps/`. The bundle list lives in `bundles.mjs`; `dev.mjs` watches the same list (#3744). This build also makes the
// service workers and manifests, which only a release needs.

import { createHash, hash } from "node:crypto";
import { editorCacheVersion } from "./editor-cache-version.mjs";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertContentCurrent } from "@tk-reawakened/content-tools/gate";
import { build } from "esbuild";
import { assertOnlyBundledDecoderWasm } from "../decoder-wasm-guard.mjs";
import { bundleOptions } from "./bundle-options.mjs";
import { copyDeferredPayloads, copyEditorStatics, editorAliases, editorBundles, editorWebDist, runnerBundles, runnerEntries } from "./bundles.mjs";
import { writeClosingManifest } from "../closing/manifest.mjs";
import { assertNoBuildOutputCollisions, hostBuildOutput } from "../build-outputs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
// The shipped content must be the committed source of truth before a distribution is built (#4579). Both the ordinary
// build and the cheap --check-content probe run this same gate on the root being shipped.
const gateRootIndex = process.argv.indexOf("--gate-root");
const gateRoot = process.argv.includes("--check-content") && gateRootIndex !== -1 && process.argv[gateRootIndex + 1] !== undefined
  ? resolve(process.argv[gateRootIndex + 1])
  : root;
try {
  assertContentCurrent(gateRoot, "distribution build");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
if (process.argv.includes("--check-content")) {
  console.log("content: current");
  process.exit(0);
}
// The shipped content must be the committed source of truth before a distribution is built (#4579).
assertNoBuildOutputCollisions();
const out = join(root, "apps", "browser");

const entries = runnerEntries(root);
mkdirSync(out, { recursive: true });

for (const bundle of runnerBundles(root)) {
  await build(bundle.options);
  console.log(`built ${bundle.label}`);
}
copyEditorStatics(root);
const deferredPayloads = copyDeferredPayloads(root);
for (const bundle of editorBundles(root)) {
  await build(bundle.options);
  console.log(`built ${bundle.label}`);
}

// The editor is a separate installable app. Its worker owns only its exact static shell, not player caches or projects.
const editorShell = [
  "./index.html", "./manifest.webmanifest",
  "./dist/editor-web.js", "./dist/editor-web.css", "./dist/monaco-editor.worker.js", "./dist/language-worker.js",
  "./dist/audio-worklet.js", "./dist/TK-16.sf2",
  "./dist/codicon.ttf", "./dist/tileset-browser.css", "./dist/tileset-curation.css", "./dist/tileset-art.css", "./dist/board-objects.css",
  "./dist/artwork-source.css",
  ...deferredPayloads.map((asset) => `./dist/content/${asset}`),
  "./dist/program-view.css", "./dist/visual-events.css", "./dist/skin-view.css", "./dist/favicon.ico", "./dist/tkr-32.png", "./dist/tkr-128.png",
  "./dist/tkr-192.png", "./dist/tkr-512.png",
];
// Everything in this list is downloaded on a first visit, before the editor works offline. Uncompressed bytes, counted at
// build time (ADR 0036, #5072). Raising the limit is deliberate: say in the pull request why the download should grow.
// Selected-folder Git needs the bundled Buffer polyfill; 53.5 MB keeps the offline shell below its prior cap plus 1% headroom.
const EDITOR_SHELL_LIMIT_BYTES = 53_500_000;
const editorShellBytes = editorShell.reduce((sum, path) => sum + statSync(join(here, "editor-web", path)).size, 0);
if (editorShellBytes > EDITOR_SHELL_LIMIT_BYTES) {
  throw new Error(`the editor's offline download is ${editorShellBytes} bytes; the limit is ${EDITOR_SHELL_LIMIT_BYTES}`);
}
console.log(`editor offline download: ${editorShellBytes} of ${EDITOR_SHELL_LIMIT_BYTES} bytes`);
const editorWorkerTemplate = readFileSync(join(here, "editor-web", "worker.js"));
const editorVersion = editorCacheVersion(
  editorShell,
  (path) => readFileSync(join(here, "editor-web", path)),
  editorWorkerTemplate,
);
await build({
  entryPoints: [join(here, "editor-web", "worker.js")],
  outfile: join(here, "editor-web", "service-worker.js"),
  ...bundleOptions,
  define: {
    "__EDITOR_VERSION__": JSON.stringify(editorVersion),
    "__EDITOR_SHELL__": JSON.stringify(editorShell),
  },
});
console.log("built tools/browser/editor-web/service-worker.js");

assertOnlyBundledDecoderWasm([
  ...["player.js", "audio.js", "decode.js", "video.js", "audio-worklet.js", "decode-worker.js"].map((file) =>
    hostBuildOutput(root, "browser", file),
  ),
  join(editorWebDist, "audio-worklet.js"),
]);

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

// Take a separate snapshot before the editor and player update proofs replace their live workers.
if (process.argv.includes("--staging")) {
  const releaseFiles = [
    ...editorShell.map((path) => `tools/browser/editor-web/${path.slice(2)}`),
    "tools/browser/editor-web/service-worker.js",
    ...precache.shell.map((path) => path.slice(1)),
    ...bundled,
    "apps/service-worker.js",
    "LICENSE",
    "THIRD_PARTY_NOTICES",
  ];
  const output = join(root, "dist/web-release");
  const inventory = {};
  for (const path of releaseFiles.sort()) {
    const bytes = readFileSync(join(root, path));
    const target = join(output, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    inventory[path] = hash("sha256", bytes);
  }
  // The retirement page must be able to export local copies without loading a retired editor.
  const recovery = "tools/browser/beta-recovery.js";
  const result = await build({
    ...bundleOptions,
    alias: editorAliases(root),
    entryPoints: [join(here, "editor-web/beta-recovery.ts")],
    outfile: join(output, recovery),
    write: false,
  });
  const script = result.outputFiles[0].contents;
  writeFileSync(join(output, recovery), script);
  inventory[recovery] = hash("sha256", script);
  const layoutPath = "tools/browser/staging-layout.json";
  const layout = Buffer.from('{"assetPrefix":"build-version","onlineLaunch":true}');
  const layoutTarget = join(output, layoutPath);
  mkdirSync(dirname(layoutTarget), { recursive: true });
  writeFileSync(layoutTarget, layout);
  inventory[layoutPath] = hash("sha256", layout);
  writeFileSync(join(output, "inventory.json"), JSON.stringify(inventory));
}
