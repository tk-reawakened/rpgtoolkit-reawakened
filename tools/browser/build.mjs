// Browser bundle build (D-8): esbuild, one IIFE per entry point, no runtime import().
//
//   node tools/browser/build.mjs
//
// Bundles the player page and the conformance page from the same `tsc -b` output the headless runner uses, into
// `apps/`. The bundle list lives in `bundles.mjs`; `dev.mjs` watches the same list (#3744). This build also makes the
// service workers and manifests, which only a release needs.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { bundleOptions } from "./bundle-options.mjs";
import { copyEditorStatics, editorBundles, editorWebDist, runnerBundles, runnerEntries } from "./bundles.mjs";
import { writeClosingManifest } from "../closing/manifest.mjs";
import { assertNoBuildOutputCollisions, hostBuildOutput } from "../build-outputs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
assertNoBuildOutputCollisions();
const out = join(root, "apps", "browser");

const entries = runnerEntries(root);
mkdirSync(out, { recursive: true });

for (const bundle of runnerBundles(root)) {
  await build(bundle.options);
  console.log(`built ${bundle.label}`);
}
copyEditorStatics(root);
for (const bundle of editorBundles(root)) {
  await build(bundle.options);
  console.log(`built ${bundle.label}`);
}
if (readFileSync(join(editorWebDist, "audio-worklet.js"), "utf8").includes("AGFzbQ")) {
  throw new Error("tools/browser/editor-web/dist/audio-worklet.js contains a WebAssembly module; the browser editor forbids instantiation");
}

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

// No browser artefact may contain a WebAssembly module: the page's strict `script-src 'self'` forbids instantiation, and
// the only dependency that ships one (the Vorbis decoder) is aliased to a stub (#1325,
// `docs/spec/engine/runners.md#csp-and-banks`). A bundle that starts carrying `AGFzbQ` again would violate the policy at
// runtime, so the build says so here rather than in a browser console.
for (const entry of entries) {
  const bundled = readFileSync(hostBuildOutput(root, "browser", entry.out), "utf8");
  if (bundled.includes("AGFzbQ")) throw new Error(`apps/browser/${entry.out} contains a WebAssembly module; the browser player forbids instantiation`);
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
