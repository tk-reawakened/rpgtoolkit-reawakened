// Assembles the BASIC DEMO! site (#5162).
//
//   pnpm build && pnpm browser:build && node tools/editor-vscode-test/demo-package.ts dist/demo-games && node tools/demo/assemble.mjs --sha <40-hex commit>
//
// Writes `dist/demo/`, which `tools/demo/wrangler.jsonc` deploys as a static-assets Worker at demo.tk-reawakened.com.
// The site holds only the player, the files the player fetches, the packaged Demo and the page that starts it. The page
// is the player's own page with a start screen and a build label added, so the player and its element ids are unchanged.
// The editor, its bundles and the other test pages are not copied.
//
// The player lists what it needs in `apps/browser/precache.json`; that list is the source here, so a file the player
// starts to need cannot be forgotten. The offline service worker is replaced by a no-op: this page is always online, and a
// worker that cached the page would keep an old build on screen. Cloudflare serves at most 25 MiB per static asset, so
// the build refuses a larger file instead of failing later at upload.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Cloudflare's limit for one static asset. */
export const MAX_ASSET_BYTES = 25 * 1024 * 1024;
/** The size of one stored part of the package; `worker.mjs` answers byte ranges from these. */
export const PART_BYTES = 1024 * 1024;
export const PLAYER_PAGE = "packages/runner-web/app/index.html";
const SOURCE_URL = "https://github.com/tk-reawakened/rpgtoolkit-reawakened/commit/";

const SCRIPT = '<script src="../../../apps/browser/player.js"></script>';
const TITLE = "<title>TK Reawakened player</title>";
const STYLE_END = "</style>";
const BODY_END = "</body>";

/** The page: the player's page with the start screen, the build label and the demo script. */
export function demoPage(playerHtml, { sha, packagePath }) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`demo: expected a 40-character lowercase commit SHA, got "${sha}"`);
  for (const marker of [SCRIPT, TITLE, STYLE_END, BODY_END]) {
    const count = playerHtml.split(marker).length - 1;
    if (count !== 1) throw new Error(`demo: expected ${marker} exactly once in the player page, found ${count}`);
  }
  const short = sha.slice(0, 7);
  const start = [
    '<div id="demo-start" role="dialog" aria-labelledby="demo-start-title" aria-describedby="demo-start-note">',
    '  <h1 id="demo-start-title">BASIC DEMO!</h1>',
    '  <p><span class="demo-flag">Early preview</span></p>',
    '  <button type="button" id="demo-start-button" disabled>Loading…</button>',
    '  <p id="demo-start-note">Made for a keyboard. Phones and tablets have not been tested yet. Sound plays once you start.</p>',
    "</div>",
  ].join("\n    ");
  const footer = [
    '<footer id="demo-footer">',
    '  <span class="demo-flag">Early preview</span>',
    `  <span>build <a href="${SOURCE_URL}${sha}" rel="noreferrer">${short}</a></span>`,
    "  <span>Saves may stop working while the game is in development.</span>",
    '  <a href="/LICENSE">Licence</a>',
    '  <a href="/THIRD_PARTY_NOTICES">Notices</a>',
    "</footer>",
  ].join("\n    ");
  return playerHtml
    .replace(TITLE, `<title>BASIC DEMO! (early preview ${short})</title>\n    <meta name="demo-package" content="${packagePath}">\n    <link rel="stylesheet" href="/demo/demo.css">`)
    .replace(SCRIPT, `${footer}\n    ${start}\n    <script src="/demo/start.js"></script>`);
}

/** The service worker the player registers. It does nothing, so no page or package is ever served from a cache. */
export const NO_OP_WORKER = "// The demo page is always online; see tools/demo/assemble.mjs.\nself.addEventListener(\"install\", () => self.skipWaiting());\nself.addEventListener(\"activate\", (event) => event.waitUntil(self.clients.claim()));\n";

/** The `_headers` file. Nothing here is cached beyond revalidation, so a new deploy shows at the next visit. */
export function headersFile() {
  return [
    "/*",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: no-referrer",
    "  Cache-Control: public, max-age=0, must-revalidate",
    "/LICENSE",
    "  Content-Type: text/plain; charset=utf-8",
    "/THIRD_PARTY_NOTICES",
    "  Content-Type: text/plain; charset=utf-8",
    "/",
    "  Content-Security-Policy: frame-ancestors 'none'",
    "  X-Frame-Options: DENY",
    // The player registers its worker with the scope of its own page; the no-op worker needs this to register quietly.
    "/apps/service-worker.js",
    "  Service-Worker-Allowed: /packages/runner-web/app/",
    "",
  ].join("\n");
}

/** Every file under `directory` as `/`-separated paths relative to it, sorted. */
function filesUnder(directory) {
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .map((path) => path.split("\\").join("/"))
    .filter((path) => statSync(join(directory, path)).isFile())
    .sort();
}

/** The repository files the player needs, as site paths, from its own precache list. */
export function playerFiles(root) {
  const precache = JSON.parse(readFileSync(join(root, "apps/browser/precache.json"), "utf8"));
  const wanted = [...precache.shell, ...precache.bundled]
    .filter((path) => path !== `/${PLAYER_PAGE}` && path !== "/apps/browser/precache.json")
    .map((path) => path.slice(1));
  // The licence and notices travel with the page, as they do with the editor canary.
  wanted.push("LICENSE", "THIRD_PARTY_NOTICES");
  for (const path of wanted) {
    if (!existsSync(join(root, path))) throw new Error(`demo: ${path} is missing; run pnpm build && pnpm browser:build first`);
  }
  return [...new Set(wanted)];
}

/** Write the site. `games` holds the packaged Demo and its descriptor (`tools/editor-vscode-test/demo-package.ts`). Returns the file list. */
export function writeSite(root, out, games, sha, partBytes = PART_BYTES) {
  const packages = existsSync(games) ? filesUnder(games).filter((path) => path.endsWith(".tpk")) : [];
  if (packages.length !== 1) throw new Error(`demo: expected exactly one .tpk under ${games}/games, found ${packages.length}; run node tools/editor-vscode-test/demo-package.ts first`);
  const packagePath = packages[0];
  if (!existsSync(join(games, `${packagePath}.json`))) throw new Error(`demo: ${packagePath}.json is missing`);

  rmSync(out, { recursive: true, force: true });
  const written = [];
  const put = (path, bytes) => {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), bytes);
    written.push(path);
  };
  const copy = (from, path) => {
    mkdirSync(dirname(join(out, path)), { recursive: true });
    copyFileSync(from, join(out, path));
    written.push(path);
  };
  for (const path of playerFiles(root)) copy(join(root, path), path);
  // The package is stored in parts, not as one asset, because Cloudflare's static assets ignore byte ranges (worker.mjs).
  const archive = readFileSync(join(games, packagePath));
  const sha256 = createHash("sha256").update(archive).digest("hex");
  const parts = [];
  for (let start = 0, index = 0; start < archive.length; start += partBytes, index += 1) {
    const part = `_demo/parts/${sha256}.${index}`;
    put(part, archive.subarray(start, start + partBytes));
    parts.push(`/${part}`);
  }
  put("_demo/parts.json", `${JSON.stringify({ [`/${packagePath}`]: { size: archive.length, sha256, chunk: partBytes, parts } }, null, 2)}\n`);
  copy(join(games, `${packagePath}.json`), `${packagePath}.json`);
  copy(join(root, "tools/demo/site/start.js"), "demo/start.js");
  copy(join(root, "tools/demo/site/demo.css"), "demo/demo.css");
  put("apps/service-worker.js", NO_OP_WORKER);
  put("index.html", demoPage(readFileSync(join(root, PLAYER_PAGE), "utf8"), { sha, packagePath }));
  put("_headers", headersFile());
  for (const path of written) {
    const size = statSync(join(out, path)).size;
    if (size > MAX_ASSET_BYTES) throw new Error(`demo: ${path} is ${size} bytes, over Cloudflare's ${MAX_ASSET_BYTES}-byte limit for one asset`);
  }
  return written;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const argument = (name, fallback) => (process.argv.includes(name) ? (process.argv[process.argv.indexOf(name) + 1] ?? "") : fallback);
  try {
    const out = join(root, "dist", "demo");
    const files = writeSite(root, out, resolve(argument("--games", join(root, "dist", "demo-games"))), argument("--sha", ""));
    const bytes = files.reduce((sum, path) => sum + statSync(join(out, path)).size, 0);
    console.log(`assembled ${out}: ${files.length} files, ${bytes} bytes`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
