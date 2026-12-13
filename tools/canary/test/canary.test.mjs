import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EDITOR_PATH, headersFile, writeSite } from "../assemble.mjs";
import { stampCanary } from "../stamp.mjs";
import worker from "../worker.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const PAGE = "<title>RPG Toolkit editor</title>\n<h1>RPG Toolkit editor</h1>";

test("stamp names the commit in the title and a badge", () => {
  const stamped = stampCanary(PAGE, SHA);
  assert.match(stamped, /<title>RPG Toolkit editor \(canary 0123456\)<\/title>/);
  assert.match(stamped, /<h1>RPG Toolkit editor<\/h1>\n\s*<span class="tkr-canary-badge" title="Canary build of commit 0123456789abcdef0123456789abcdef01234567\./);
});

test("stamp refuses a bad SHA and a page whose markers drifted", () => {
  assert.throws(() => stampCanary(PAGE, "main"), /40-character/);
  assert.throws(() => stampCanary("<title>Other</title><h1>RPG Toolkit editor</h1>", SHA), /exactly once/);
});

test("headers keep the editor's framing ban and the player worker's scope", () => {
  const text = headersFile();
  assert.match(text, new RegExp(`${EDITOR_PATH}\\n  Content-Security-Policy: frame-ancestors 'none'\\n  X-Frame-Options: DENY`));
  assert.match(text, /\/apps\/service-worker\.js\n  Service-Worker-Allowed: \/packages\/runner-web\/app\//);
});

/** An ASSETS binding over a directory, as Cloudflare's static-assets fetcher answers. */
function assetsOver(directory) {
  return {
    async fetch(input) {
      const path = new URL(input instanceof Request ? input.url : input).pathname;
      try {
        return new Response(readFileSync(join(directory, path)));
      } catch {
        return new Response("not found", { status: 404 });
      }
    },
  };
}

test("a file over the part size is split on disk and served whole by the worker", async () => {
  globalThis.FixedLengthStream ??= class extends TransformStream { constructor() { super(); } };
  const root = mkdtempSync(join(tmpdir(), "tkr-canary-"));
  try {
    const big = Uint8Array.from({ length: 25 }, (_, index) => index);
    mkdirSync(join(root, "src", "a"), { recursive: true });
    writeFileSync(join(root, "src", "a", "big.js"), big);
    writeFileSync(join(root, "src", "a", "small.js"), "small");
    const out = join(root, "out");
    const large = writeSite(join(root, "src"), out, ["a/big.js", "a/small.js"], 10);
    assert.deepEqual(Object.keys(large), ["/a/big.js"]);
    assert.equal(large["/a/big.js"].parts.length, 3);
    assert.equal(readFileSync(join(out, "a", "small.js"), "utf8"), "small");

    const env = { ASSETS: assetsOver(out) };
    const pending = [];
    const ctx = { waitUntil: (promise) => pending.push(promise) };
    const response = await worker.fetch(new Request("https://editor.example/a/big.js"), env, ctx);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-length"), "25");
    assert.equal(response.headers.get("content-type"), "text/javascript; charset=utf-8");
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), big);
    await Promise.all(pending);

    const etag = response.headers.get("etag");
    const cached = await worker.fetch(new Request("https://editor.example/a/big.js", { headers: { "if-none-match": etag } }), env, ctx);
    assert.equal(cached.status, 304);

    const root302 = await worker.fetch(new Request("https://editor.example/"), env, ctx);
    assert.equal(root302.status, 302);
    assert.equal(root302.headers.get("location"), `https://editor.example${EDITOR_PATH}`);

    const missing = await worker.fetch(new Request("https://editor.example/nope.js"), env, ctx);
    assert.equal(missing.status, 404);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
