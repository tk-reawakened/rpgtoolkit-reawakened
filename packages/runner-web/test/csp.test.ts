import { existsSync, readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { equal, ok } from "node:assert/strict";

const here = resolve(fileURLToPath(import.meta.url), "..", "..", "..", "..");

function read(relative: string): string {
  return readFileSync(resolve(here, relative), "utf8");
}

/** Player and browser proof pages that load the synth permit only the bundled decoder's WebAssembly. */
const BASE_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:;";
const STRICT_POLICY = BASE_POLICY.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'");
const WASM_PAGES = [
  "packages/runner-web/app/index.html",
  "packages/runner-web/app/audio.html",
  "packages/runner-web/app/decode.html",
  "packages/runner-web/app/video.html",
  "packages/runner-desktop/app/player.html",
  "packages/runner-desktop/app/player-measure.html",
  "packages/runner-mobile/app/player.html",
];

function pages(): string[] {
  const found: string[] = [];
  const runners = readdirSync(resolve(here, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith("runner-"));
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(resolve(directory, entry.name));
      else if (entry.name.endsWith(".html")) found.push(relative(here, resolve(directory, entry.name)));
    }
  };
  for (const runner of runners) {
    const app = resolve(here, "packages", runner.name, "app");
    if (!existsSync(app)) continue;
    walk(app);
  }
  return found.sort();
}

test("every player/browser page carries the strict Content-Security-Policy", () => {
  const all = pages();
  ok(all.length > 0, "expected pages to enumerate, found none");
  for (const relative of all) {
    const html = read(relative);
    const csp = html.match(/<meta[^>]*http-equiv="Content-Security-Policy"[^>]*content="([^"]*)"/i);
    if (csp === null) throw new Error(`${relative}: no Content-Security-Policy meta tag found`);
    const policy = csp[1] ?? "";
    ok(!policy.includes("'unsafe-eval'"), `${relative}: CSP must not allow JavaScript unsafe-eval`);
    ok(/script-src 'self'/.test(policy), `${relative}: script-src must remain same-origin`);
    equal(
      policy.trim().replace(/\s+/g, " "),
      WASM_PAGES.includes(relative) ? STRICT_POLICY : BASE_POLICY,
      `${relative}: CSP must match the approved policy exactly`,
    );
  }
});

test("desktop main process uses the event-object console-message listener", () => {
  const source = read("packages/runner-desktop/src/main.ts");
  const deprecated = source.match(/\.on\("console-message"\s*,\s*\(_event,\s*level,\s*message\)/);
  equal(deprecated, null, "console-message listener must not use the deprecated positional signature");
  ok(
    /\.on\("console-message"\s*,\s*\(event\)\s*=>\s*console\.error\(`renderer\[\$\{event\.level\}\]:\s*\$\{event\.message\}`\)/.test(source),
    "console-message listener must read level and message from the event object",
  );
});
