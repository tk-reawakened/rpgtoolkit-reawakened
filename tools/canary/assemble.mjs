// Assembles the editor canary site from the browser build (#5070).
//
//   pnpm build && pnpm browser:build && node tools/canary/assemble.mjs
//
// Writes `dist/editor-canary/`, which `tools/canary/wrangler.jsonc` deploys as a Cloudflare static-assets Worker. Files
// keep the paths `tools/browser/serve.mjs` serves them at, because the editor opens its player at the absolute
// `/packages/runner-web/app/index.html` and the player fetches `/apps/...`, `/media/...`, `/stock/...` and
// `/golden/closing/plan.json`. Only what the editor and its same-origin player need is copied.
//
// Cloudflare serves at most 25 MiB per static asset, so a larger file is stored as content-addressed parts under
// `/_canary/parts/` and listed in `/_canary/large-files.json`; `worker.mjs` joins the parts back at the file's own path.

import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The largest part stored as one asset: under Cloudflare's 25 MiB limit with room to spare. */
export const PART_BYTES = 24 * 1024 * 1024;

/** The editor page; `/` redirects here. */
export const EDITOR_PATH = "/tools/browser/editor-web/index.html";

/**
 * The `_headers` file. The editor's framing ban must be a response header, because `frame-ancestors` is ignored in the
 * page's meta CSP; the player's worker needs `Service-Worker-Allowed` for its `/packages/runner-web/app/` scope. Both
 * match `pageHeaders` in `tools/browser/serve.mjs`.
 */
export function headersFile() {
  return [
    "/*",
    "  X-Content-Type-Options: nosniff",
    "  Referrer-Policy: no-referrer",
    "/LICENSE",
    "  Content-Type: text/plain; charset=utf-8",
    "/THIRD_PARTY_NOTICES",
    "  Content-Type: text/plain; charset=utf-8",
    EDITOR_PATH,
    "  Content-Security-Policy: frame-ancestors 'none'",
    "  X-Frame-Options: DENY",
    "/apps/service-worker.js",
    "  Service-Worker-Allowed: /packages/runner-web/app/",
    "",
  ].join("\n");
}

/** Every file under `directory`, as `/`-separated paths relative to it, sorted. */
function filesUnder(directory) {
  return readdirSync(directory, { recursive: true, encoding: "utf8" })
    .map((path) => path.split("\\").join("/"))
    .filter((path) => statSync(join(directory, path)).isFile())
    .sort();
}

/** The repository-relative files the canary site serves, each at `/<path>`. */
export function siteFiles(root) {
  const editor = "tools/browser/editor-web";
  const bundled = JSON.parse(readFileSync(join(root, "apps/browser/bundled.json"), "utf8")).files;
  const files = [
    `${editor}/index.html`,
    `${editor}/manifest.webmanifest`,
    `${editor}/service-worker.js`,
    ...filesUnder(join(root, editor, "dist")).map((path) => `${editor}/dist/${path}`),
    "packages/runner-web/app/index.html",
    "apps/service-worker.js",
    "LICENSE",
    "THIRD_PARTY_NOTICES",
    ...filesUnder(join(root, "apps/browser")).map((path) => `apps/browser/${path}`),
    "golden/closing/plan.json",
    ...bundled,
  ];
  for (const path of files) {
    if (!existsSync(join(root, path))) throw new Error(`assemble: ${path} is missing; run pnpm build && pnpm browser:build first`);
  }
  return [...new Set(files)];
}

/** Copy `files` from `root` into `out`, splitting any file over `partBytes`; returns the large-file manifest. */
export function writeSite(root, out, files, partBytes = PART_BYTES) {
  rmSync(out, { recursive: true, force: true });
  const large = {};
  for (const path of files) {
    const source = join(root, path);
    const size = statSync(source).size;
    if (size <= partBytes) {
      mkdirSync(dirname(join(out, path)), { recursive: true });
      copyFileSync(source, join(out, path));
      continue;
    }
    const bytes = readFileSync(source);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const parts = [];
    for (let start = 0, index = 0; start < size; start += partBytes, index += 1) {
      const part = `/_canary/parts/${sha256}.${index}`;
      mkdirSync(dirname(join(out, part)), { recursive: true });
      writeFileSync(join(out, part), bytes.subarray(start, start + partBytes));
      parts.push(part);
    }
    large[`/${path}`] = { size, sha256, parts };
  }
  mkdirSync(join(out, "_canary"), { recursive: true });
  writeFileSync(join(out, "_canary", "large-files.json"), `${JSON.stringify(large, null, 2)}\n`);
  writeFileSync(join(out, "_headers"), headersFile());
  return large;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const out = join(root, "dist", "editor-canary");
  try {
    const files = siteFiles(root);
    const large = writeSite(root, out, files);
    console.log(`assembled ${out}: ${files.length} files, ${Object.keys(large).length} stored in parts (${Object.keys(large).join(", ") || "none"})`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
