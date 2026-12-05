// Build the desktop runner's three artefacts: the Electron main process and preload (Node/Electron targets, esbuild,
// `electron` external), and the player page bundles the browser lane's build already knows how to produce.
//
//   node tools/desktop/build.mjs            build into packages/runner-desktop/dist and apps/desktop/
//   node tools/desktop/build.mjs --check    build to a temp dir and report whether dist is current

import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { assertContentCurrent } from "../content/gate.mjs";

import { assertOnlyBundledDecoderWasm } from "../decoder-wasm-guard.mjs";
import { assertNoBuildOutputCollisions, hostBuildOutput } from "../build-outputs.mjs";
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
// The shipped content must be the committed source of truth before a distribution is built (#4579).
if (process.argv.includes("--check-content")) {
  try {
    assertContentCurrent(process.env.TKR_CONTENT_ROOT ? resolve(process.env.TKR_CONTENT_ROOT) : root, "distribution build");
    console.log("content: current");
    process.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
// The shipped content must be the committed source of truth before a distribution is built (#4579).
const contentGate = spawnSync(process.execPath, [join(root, "tools", "content", "generate.mjs"), "--check"], { stdio: "inherit" });
if (contentGate.status !== 0) throw new Error("content is out of date; run node tools/content/generate.mjs");
assertNoBuildOutputCollisions();
const desktop = join(root, "packages", "runner-desktop");

const shared = {
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node22",
  external: ["electron"],
  sourcemap: false,
  logLevel: "warning",
};

await build({
  ...shared,
  entryPoints: [join(desktop, "src", "main.ts")],
  outfile: join(desktop, "dist", "main.js"),
});
await build({
  ...shared,
  entryPoints: [join(desktop, "src", "preload.ts")],
  outfile: join(desktop, "dist", "preload.js"),
});
// The page bundles: shared engine and measurement page plus the attached interactive player.
mkdirSync(join(root, "apps", "desktop"), { recursive: true });
await build({
  entryPoints: [join(desktop, "app", "player.ts")],
  outfile: hostBuildOutput(root, "desktop", "player-desktop.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  logLevel: "warning",
});
await build({
  entryPoints: [join(desktop, "app", "player-live.ts")],
  outfile: hostBuildOutput(root, "desktop", "player-desktop-live.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  logLevel: "warning",
});
// The AudioWorklet module the desktop player loads from `app://player/apps/desktop/audio-worklet.js`.
await build({
  entryPoints: [join(root, "packages/runner-web/src/audio-worklet.ts")],
  outfile: hostBuildOutput(root, "desktop", "audio-worklet.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "chrome120",
  logLevel: "warning",
});
assertOnlyBundledDecoderWasm([
  hostBuildOutput(root, "desktop", "player-desktop.js"),
  hostBuildOutput(root, "desktop", "player-desktop-live.js"),
  hostBuildOutput(root, "desktop", "audio-worklet.js"),
]);

// The Electron app's own `package.json`, so `electron .` finds the main process.
const manifest = {
  name: "tk-reawakened-player",
  productName: "TK Reawakened",
  version: "0.0.0",
  private: true,
  main: "main.js",
  description: "The TK Reawakened player: the runner's web build in an Electron shell (ADR 0013).",
};
const { writeFileSync } = await import("node:fs");
writeFileSync(join(desktop, "dist", "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
// Keep the player icon with the app so it works independently of the served game directory.
cpSync(join(root, "media", "icons", "png", "tkr-512.png"), join(desktop, "dist", "icon.png"));
const { readdirSync } = await import("node:fs");
const { writeClosingManifest } = await import("../closing/manifest.mjs");
const folders = ["media/fonts", "media/cursors", "media/soundfonts", "stock/stock_menu", "stock/stock_battle", "stock/stock_rpg"];
const bundled = folders.flatMap((folder) =>
  readdirSync(join(root, folder), { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => `${folder}/${entry.name}`)
    .sort(),
);
writeFileSync(hostBuildOutput(root, "desktop", "bundled.json"), `${JSON.stringify({ folders, files: bundled }, null, 2)}\n`);
console.log(`built apps/desktop/closing-files.json (${writeClosingManifest(root, "desktop")} fetched games listed)`);
console.log(`built runner-desktop: dist/main.js, dist/preload.js, apps/desktop/player-desktop.js, apps/desktop/player-desktop-live.js (${bundled.length} bundled assets listed)`);
