// Build the desktop editor (`host-desktop`) into packages/host-desktop/dist: the main process, the preload and the page.
//
//   node tools/desktop/build-editor.mjs

import { build } from "esbuild";
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { bundleOptions } from "../browser/bundle-options.mjs";
import { runnerEntries } from "../browser/bundles.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..", "..");
const editor = join(root, "packages", "host-desktop");
const dist = join(editor, "dist");
const renderer = join(dist, "renderer");
const player = join(dist, "player");
const playerApps = join(player, "apps", "browser");

rmSync(dist, { recursive: true, force: true });
mkdirSync(renderer, { recursive: true });
mkdirSync(playerApps, { recursive: true });

for (const [entry, outfile] of [["main.ts", "main.js"], ["editor-preload.ts", "preload.js"]]) {
  await build({
    entryPoints: [join(editor, "src", entry)],
    outfile: join(dist, outfile),
    bundle: true,
    format: "cjs",
    platform: "node",
    target: "node22",
    external: ["electron"],
    logLevel: "warning",
  });
}
await build({
  ...bundleOptions,
  entryPoints: [join(editor, "app", "renderer.ts")],
  outfile: join(renderer, "renderer.js"),
  loader: { ".ttf": "file" },
  assetNames: "[name]",
});
for (const [entry, file] of [
  [join(root, "packages", "editor-ui", "node_modules", "monaco-editor", "esm", "vs", "editor", "editor.worker.js"), "monaco-editor.worker.js"],
  [join(root, "packages", "host-web", "src", "language-worker.ts"), "language-worker.js"],
]) {
  await build({ ...bundleOptions, entryPoints: [entry], outfile: join(renderer, file) });
}

for (const file of ["index.html", "editor.css"]) copyFileSync(join(editor, "app", file), join(renderer, file));
copyFileSync(join(root, "packages", "runner-web", "app", "index.html"), join(player, "index.html"));
for (const entry of runnerEntries(root).filter(({ out }) => ["player.js", "decode-worker.js", "audio-worklet.js"].includes(out))) {
  await build({
    ...bundleOptions,
    entryPoints: [entry.in],
    outfile: join(playerApps, entry.out),
  });
}
const bundledFolders = ["media/fonts", "media/cursors", "media/soundfonts", "stock/stock_menu", "stock/stock_battle", "stock/stock_rpg"];
const bundledFiles = bundledFolders.flatMap((folder) => {
  const source = join(root, folder);
  const destination = join(player, folder);
  mkdirSync(destination, { recursive: true });
  const files = readdirSync(source, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  for (const file of files) copyFileSync(join(source, file), join(destination, file));
  return files.map((file) => `${folder}/${file}`);
});
writeFileSync(join(playerApps, "bundled.json"), `${JSON.stringify({ folders: bundledFolders, files: bundledFiles }, null, 2)}\n`);
// The empty editor pane shows the application icon.
copyFileSync(join(root, "media", "icons", "png", "tkr-128.png"), join(renderer, "tkr-128.png"));
// The same stylesheets the browser editor links; tileset-browser.css imports the rest of these.
for (const file of ["tileset-browser.css", "tileset-curation.css", "tileset-art.css", "board-objects.css", "artwork-source.css", "program-view.css", "visual-events.css", "skin-view.css"]) {
  copyFileSync(join(root, "packages", "editor-ui", "src", file), join(renderer, file));
}

// The application's own `package.json`: its name and main process, separate from the player's.
const manifest = {
  name: "tk-reawakened-editor",
  productName: "TK Reawakened Editor",
  version: "0.0.0",
  private: true,
  main: "main.js",
  description: "The TK Reawakened editor in an Electron shell (ADR 0013).",
};
writeFileSync(join(dist, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log("built host-desktop: dist/main.js, dist/preload.js, dist/renderer/, dist/player/");
