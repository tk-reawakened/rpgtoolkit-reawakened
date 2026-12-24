// The browser host's esbuild bundles, in one list that `build.mjs` (the release and CI build) and `dev.mjs` (the watch
// loop, #3744) both read, so the two cannot drift.
//
// The browser host is two apps. The runner (`packages/runner-web/app/`) is the player; its bundles land in
// `apps/browser/`. The editor (`tools/browser/editor-web/`) is a separate installable app with its own shell; its bundles
// land in `tools/browser/editor-web/dist/`, and it launches games by embedding the runner's page.
//
// Each bundle is `{ label, options }`: `label` is the path the build prints, `options` the esbuild build options.
// The service workers and manifests are not here: they hash the finished bundles, so only the release build makes them.

import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundleOptions } from "./bundle-options.mjs";
import { hostBuildOutput } from "../build-outputs.mjs";
import { copyPayloads } from "@tk-reawakened/content-tools/payloads";

const here = dirname(fileURLToPath(import.meta.url));

/** The runner's entry points and the file each becomes under `apps/browser/`. */
export function runnerEntries(root) {
  return [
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
}

/** The runner's bundles. The worker and the AudioWorklet are single-file IIFE bundles with no runtime import(); so is every page entry. */
export function runnerBundles(root) {
  return runnerEntries(root).map((entry) => ({
    label: `apps/browser/${entry.out}`,
    options: { entryPoints: [entry.in], outfile: hostBuildOutput(root, "browser", entry.out), ...bundleOptions },
  }));
}

/** Where the editor's bundles and static files go. */
export const editorWebDist = join(here, "editor-web", "dist");

/** Copies the editor's icons, stylesheets and default SoundFont next to its bundles. */
/** Copy the release's deferred content payload next to the editor page; returns the asset paths it wrote. */
export function copyDeferredPayloads(root, destination = join(editorWebDist, "content"), buildRoot = editorWebDist) {
  // Clearing happens after copyPayloads proves the build root plain, so a symlinked root cannot redirect the delete.
  return copyPayloads(root, destination, buildRoot, { clear: true });
}

export function copyEditorStatics(root) {
  mkdirSync(editorWebDist, { recursive: true });
  const statics = [
    "media/icons/favicon.ico",
    "media/icons/png/tkr-32.png",
    "media/icons/png/tkr-128.png",
    "media/icons/png/tkr-192.png",
    "media/icons/png/tkr-512.png",
    "packages/editor-ui/src/tileset-browser.css",
    "packages/editor-ui/src/tileset-curation.css",
    "packages/editor-ui/src/tileset-art.css",
    "packages/editor-ui/src/board-objects.css",
    "packages/editor-ui/src/artwork-source.css",
    "packages/editor-ui/src/program-view.css",
    "packages/editor-ui/src/visual-events.css",
    "packages/editor-ui/src/skin-view.css",
    // The audition falls back to the bundled default SoundFont (`docs/spec/engine/audio-media.md#soundfont-layers`, rank 4).
    "media/soundfonts/TK-16.sf2",
  ];
  for (const path of statics) copyFileSync(join(root, path), join(editorWebDist, path.slice(path.lastIndexOf("/") + 1)));
  return statics;
}

/** Keep the page and standalone recovery export on the same source versions. */
export function editorAliases(root) {
  return {
    ...bundleOptions.alias,
    "@tk-reawakened/host-web": join(root, "packages/host-web/src/index.ts"),
    "@tk-reawakened/editor-model": join(root, "packages/editor-model/src/index.ts"),
    "@tk-reawakened/editor-ui/monaco": join(root, "packages/editor-ui/src/monaco-surface.ts"),
    "@tk-reawakened/editor-ui": join(root, "packages/editor-ui/src/index.ts"),
  };
}

/** The editor's bundles. */
export function editorBundles(root) {
  return [
    // The audition plays through the same AudioWorklet the player uses, loaded from the page's own origin.
    {
      label: "tools/browser/editor-web/dist/audio-worklet.js",
      options: {
        entryPoints: [join(root, "packages/runner-web/src/audio-worklet.ts")],
        outfile: join(editorWebDist, "audio-worklet.js"),
        ...bundleOptions,
      },
    },
    // The page bundle carries Monaco (story 11.7). Its icon font is the one non-script asset: the file loader emits it next
    // to the bundle under its own name and the bundle's stylesheet points at it, so the page loads it from its own origin
    // (`font-src 'self'`, ADR 0029). `docs/findings/monaco-integration/README.md` records what the bundle holds.
    {
      label: "tools/browser/editor-web/dist/editor-web.js",
      options: {
        entryPoints: [join(here, "editor-web", "page.ts")],
        outfile: join(editorWebDist, "editor-web.js"),
        ...bundleOptions,
        loader: { ".ttf": "file" },
        assetNames: "[name]",
        alias: editorAliases(root),
      },
    },
    // Monaco's editor worker and the language server's worker are classic same-origin scripts, one IIFE each, so the page
    // needs neither a `blob:` worker nor `unsafe-eval` (ADR 0029).
    {
      label: "tools/browser/editor-web/dist/monaco-editor.worker.js",
      options: {
        entryPoints: [join(root, "packages/editor-ui/node_modules/monaco-editor/esm/vs/editor/editor.worker.js")],
        outfile: join(editorWebDist, "monaco-editor.worker.js"),
        ...bundleOptions,
      },
    },
    {
      label: "tools/browser/editor-web/dist/language-worker.js",
      options: {
        entryPoints: [join(root, "packages/host-web/src/language-worker.ts")],
        outfile: join(editorWebDist, "language-worker.js"),
        ...bundleOptions,
      },
    },
  ];
}
