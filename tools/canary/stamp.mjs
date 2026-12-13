// Marks the browser editor page as a canary build before `pnpm browser:build` (#5070).
//
//   node tools/canary/stamp.mjs --sha <40-hex commit>
//
// Run only in the canary deploy job, on a throwaway checkout: it edits `tools/browser/editor-web/index.html` in place.
// Stamping before the build means the editor's service-worker version, which hashes the page, changes with every
// deployed commit, so an installed canary picks up the new page instead of serving a cached one under an old label.

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TITLE = "<title>RPG Toolkit editor</title>";
const HEADING = "<h1>RPG Toolkit editor</h1>";

/** The page with a canary title and a badge naming `sha`; throws when the page no longer has the expected markers. */
export function stampCanary(html, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`stamp: expected a 40-character lowercase commit SHA, got "${sha}"`);
  for (const marker of [TITLE, HEADING]) {
    const count = html.split(marker).length - 1;
    if (count !== 1) throw new Error(`stamp: expected ${marker} exactly once in the editor page, found ${count}`);
  }
  const short = sha.slice(0, 7);
  const badge =
    `<span class="tkr-canary-badge" title="Canary build of commit ${sha}. Projects kept in this browser may stop opening after a format change."` +
    ` style="font-size: 0.75rem; font-weight: 600; padding: 0.1rem 0.4rem; border-radius: 0.25rem; background: #b45309; color: #fff;">canary ${short}</span>`;
  // Help > About reads the commit from this tag and shows the licence and third-party attribution.
  const commit = `<meta name="tkr-build-commit" content="${sha}">`;
  return html
    .replace(TITLE, `${commit}\n    <title>RPG Toolkit editor (canary ${short})</title>`)
    .replace(HEADING, `${HEADING}\n          ${badge}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const index = process.argv.indexOf("--sha");
  const sha = index === -1 ? "" : (process.argv[index + 1] ?? "");
  const page = join(dirname(fileURLToPath(import.meta.url)), "..", "browser", "editor-web", "index.html");
  try {
    writeFileSync(page, stampCanary(readFileSync(page, "utf8"), sha));
    console.log(`stamped ${page} as canary ${sha.slice(0, 7)}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
