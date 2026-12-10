import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { copyPayloads } from "@tk-reawakened/content-tools/payloads";

const extensionRoot = dirname(fileURLToPath(import.meta.url));
const source = resolve(extensionRoot, "../../packages/host-vscode/dist");
const destination = resolve(extensionRoot, "dist");
const repositoryRoot = resolve(extensionRoot, "../..");
// Copy the payload first: copyPayloads proves the build root is plain before it clears dist/content.
const payloads = copyPayloads(repositoryRoot, resolve(destination, "content"), destination, { clear: true });
await mkdir(destination, { recursive: true });
await mkdir(resolve(destination, "player-assets"), { recursive: true });
for (const file of ["extension.js", "extension.js.map", "extension.browser.js", "extension.browser.js.map", "webview.js", "webview.js.map", "terrain-scene.js", "terrain-scene.js.map", "terrain-scene.css", "creator-tests-webview.js", "creator-tests-webview.js.map", "visual-events.js", "visual-events.js.map", "visual-events-webview.js", "visual-events-webview.js.map", "visual-fixtures-webview.js", "visual-fixtures-webview.js.map", "first-board-tutorial.js", "first-board-tutorial.js.map", "tileset-browser.css", "image-asset.css", "tileset-curation.css", "tileset-art.css", "board-objects.css", "artwork-source.css", "visual-events.css", "skin-view.css", "player.js", "audio-worklet.js", "decode-worker.js"]) {
  await cp(resolve(source, file), resolve(destination, file));
}
await cp(resolve(repositoryRoot, "media/icons/png/tkr-128.png"), resolve(destination, "icon.png"));
await cp(resolve(repositoryRoot, "media/icons/png/tkr-128.png"), resolve(destination, "tkr-128.png"));
const assetFolders = ["media/fonts", "media/cursors", "media/soundfonts", "stock/stock_menu", "stock/stock_battle", "stock/stock_rpg"];
for (const folder of assetFolders) {
  await cp(resolve(repositoryRoot, folder), resolve(destination, "player-assets", folder), { recursive: true });
}
const assets = [];
async function collect(folder) {
  for (const entry of await readdir(resolve(destination, "player-assets", folder), { withFileTypes: true })) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) await collect(path);
    else if (entry.isFile()) assets.push(path);
  }
}
for (const folder of assetFolders) await collect(folder);
assets.sort();
await writeFile(resolve(destination, "player-assets.json"), JSON.stringify(assets));
if (payloads.length > 0) console.log(`copied ${payloads.length} deferred content payload file(s)`);
const manifest = JSON.parse(await readFile(resolve(extensionRoot, "package.json"), "utf8"));
if (manifest.main !== "./dist/extension.js" || manifest.browser !== "./dist/extension.browser.js") throw new Error("The editor extension must declare both desktop and web entry points.");
