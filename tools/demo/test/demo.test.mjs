import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MAX_ASSET_BYTES, NO_OP_WORKER, PART_BYTES, demoPage, headersFile, playerFiles, writeSite } from "../assemble.mjs";
import worker, { parseRange } from "../worker.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SHA = "0123456789abcdef0123456789abcdef01234567";
const PLAYER = readFileSync(join(here, "..", "..", "..", "packages/runner-web/app/index.html"), "utf8");

test("the page is the player's page with a start screen, a footer naming the build, and the demo script", () => {
  const page = demoPage(PLAYER, { sha: SHA, packagePath: "games/X.tpk" });
  assert.match(page, /<title>BASIC DEMO! \(early preview 0123456\)<\/title>/);
  assert.match(page, /<meta name="demo-package" content="games\/X\.tpk">/);
  assert.match(page, /<footer id="demo-footer">[\s\S]*Early preview[\s\S]*commit\/0123456789abcdef0123456789abcdef01234567[\s\S]*Saves may stop working/);
  assert.match(page, /<button type="button" id="demo-start-button" disabled>/);
  assert.match(page, /<script src="\/demo\/start\.js"><\/script>/);
  // The player itself loads only after the demo script has set its package: nothing here names it.
  assert.doesNotMatch(page, /<script src="[^"]*\/apps\/browser\/player\.js">/);
  // The game's own elements are untouched.
  assert.match(page, /<canvas id="screen"[^>]*>/);
  assert.match(page, /<div id="stage">/);
});

test("the page refuses a bad SHA and a player page whose markers drifted", () => {
  assert.throws(() => demoPage(PLAYER, { sha: "main", packagePath: "x" }), /40-character/);
  assert.throws(() => demoPage(PLAYER.replace("</body>", ""), { sha: SHA, packagePath: "x" }), /exactly once/);
});

test("the demo script is the only script the page runs before the player, and the CSP allows it", () => {
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(PLAYER)?.[1] ?? "";
  assert.match(csp, /script-src 'self'/);
  assert.doesNotMatch(demoPage(PLAYER, { sha: SHA, packagePath: "x" }), /<script>/);
});

test("headers keep the page unframed and let the no-op worker register quietly", () => {
  const headers = headersFile();
  assert.match(headers, /\/\n  Content-Security-Policy: frame-ancestors 'none'\n  X-Frame-Options: DENY/);
  assert.match(headers, /\/apps\/service-worker\.js\n  Service-Worker-Allowed: \/packages\/runner-web\/app\//);
  assert.match(NO_OP_WORKER, /skipWaiting/);
  assert.doesNotMatch(NO_OP_WORKER, /caches|fetch/);
});

test("the player's files come from its own precache list, minus the editor", () => {
  const root = mkdtempSync(join(tmpdir(), "tkr-demo-files-"));
  try {
    mkdirSync(join(root, "apps/browser"), { recursive: true });
    const files = ["apps/browser/player.js", "golden/closing/plan.json", "media/fonts/a.ttf", "LICENSE", "THIRD_PARTY_NOTICES"];
    for (const path of files) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), "x"); }
    writeFileSync(join(root, "apps/browser/precache.json"), JSON.stringify({
      version: "v", shell: ["/packages/runner-web/app/index.html", "/apps/browser/player.js", "/apps/browser/precache.json", "/golden/closing/plan.json"], bundled: ["/media/fonts/a.ttf"],
    }));
    assert.deepEqual(playerFiles(root), ["apps/browser/player.js", "golden/closing/plan.json", "media/fonts/a.ttf", "LICENSE", "THIRD_PARTY_NOTICES"]);
    rmSync(join(root, "media/fonts/a.ttf"));
    assert.throws(() => playerFiles(root), /media\/fonts\/a\.ttf is missing/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("range headers: one byte range is answered, anything else gets the whole file, and a range past the end is refused", () => {
  assert.deepEqual(parseRange("bytes=0-99", 1000), { start: 0, end: 99 });
  assert.deepEqual(parseRange("bytes=900-", 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange("bytes=999-5000", 1000), { start: 999, end: 999 });
  assert.deepEqual(parseRange("bytes=-100", 1000), { start: 900, end: 999 });
  assert.deepEqual(parseRange("bytes=-5000", 1000), { start: 0, end: 999 });
  assert.equal(parseRange(null, 1000), null);
  assert.equal(parseRange("bytes=0-1,5-9", 1000), null);
  assert.equal(parseRange("items=0-1", 1000), null);
  assert.equal(parseRange("bytes=1000-1001", 1000), "unsatisfiable");
  assert.equal(parseRange("bytes=5-2", 1000), "unsatisfiable");
  assert.equal(parseRange("bytes=-0", 1000), "unsatisfiable");
});

/** A site built from a small archive, and the Worker's view of it. */
function build(archive, partBytes = PART_BYTES) {
  globalThis.FixedLengthStream ??= class extends TransformStream { constructor() { super(); } };
  const root = mkdtempSync(join(tmpdir(), "tkr-demo-"));
  const src = join(root, "src");
  const games = join(root, "games");
  mkdirSync(join(games, "games"), { recursive: true });
  writeFileSync(join(games, "games", "G.tpk"), archive);
  writeFileSync(join(games, "games", "G.tpk.json"), "{}");
  mkdirSync(join(src, "apps/browser"), { recursive: true });
  for (const path of ["apps/browser/player.js", "golden/closing/plan.json", "LICENSE", "THIRD_PARTY_NOTICES"]) { mkdirSync(dirname(join(src, path)), { recursive: true }); writeFileSync(join(src, path), path); }
  writeFileSync(join(src, "apps/browser/precache.json"), JSON.stringify({ version: "v", shell: ["/packages/runner-web/app/index.html", "/apps/browser/player.js", "/golden/closing/plan.json"], bundled: [] }));
  mkdirSync(join(src, "packages/runner-web/app"), { recursive: true });
  writeFileSync(join(src, "packages/runner-web/app/index.html"), PLAYER);
  mkdirSync(join(src, "tools/demo/site"), { recursive: true });
  writeFileSync(join(src, "tools/demo/site/start.js"), "// start");
  writeFileSync(join(src, "tools/demo/site/demo.css"), "/* css */");
  const out = join(root, "out");
  const files = writeSite(src, out, games, SHA, partBytes);
  const manifest = JSON.parse(readFileSync(join(out, "_demo/parts.json"), "utf8"));
  const env = { ASSETS: { async fetch(request) {
    const path = new URL(request instanceof Request ? request.url : request).pathname;
    try { return new Response(readFileSync(join(out, path))); } catch { return new Response("missing", { status: 404 }); }
  } } };
  const get = async (headers = {}, method = "GET") => worker.fetch(new Request("https://demo.test/games/G.tpk", { method, headers }), env, { waitUntil() {} });
  return { root, out, files, manifest, get, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("the package is stored as parts, never as one asset, with its descriptor beside the manifest", () => {
  const archive = Uint8Array.from({ length: 25 }, (_, index) => index);
  const site = build(archive, 10);
  try {
    assert.ok(!site.files.includes("games/G.tpk"));
    assert.ok(site.files.includes("games/G.tpk.json"));
    assert.ok(site.files.includes("index.html") && site.files.includes("_headers") && site.files.includes("demo/start.js"));
    const entry = site.manifest["/games/G.tpk"];
    assert.equal(entry.size, 25);
    assert.equal(entry.parts.length, 3);
    assert.equal(entry.chunk, 10);
  } finally { site.cleanup(); }
});

test("the Worker answers ranges with the exact 206 the player requires, across part boundaries", async () => {
  const archive = Uint8Array.from({ length: 25 }, (_, index) => index);
  const site = build(archive, 10);
  try {
    for (const [header, start, end] of [["bytes=24-24", 24, 24], ["bytes=0-0", 0, 0], ["bytes=8-12", 8, 12], ["bytes=3-24", 3, 24], ["bytes=-4", 21, 24], ["bytes=10-19", 10, 19], ["bytes=20-", 20, 24]]) {
      const response = await site.get({ range: header });
      assert.equal(response.status, 206, header);
      assert.equal(response.headers.get("content-range"), `bytes ${start}-${end}/25`, header);
      assert.equal(response.headers.get("content-length"), String(end - start + 1), header);
      assert.equal(response.headers.get("accept-ranges"), "bytes");
      assert.match(response.headers.get("cache-control"), /no-transform/);
      assert.equal(response.headers.get("content-encoding"), null);
      assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [...archive.subarray(start, end + 1)], header);
    }
  } finally { site.cleanup(); }
});

test("the Worker serves the whole file, a HEAD, a 416 and a changed validator correctly", async () => {
  const archive = Uint8Array.from({ length: 25 }, (_, index) => (index * 7) % 256);
  const site = build(archive, 10);
  try {
    const whole = await site.get();
    assert.equal(whole.status, 200);
    assert.deepEqual([...new Uint8Array(await whole.arrayBuffer())], [...archive]);
    const head = await site.get({}, "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), "25");
    assert.equal(head.headers.get("accept-ranges"), "bytes");
    const past = await site.get({ range: "bytes=25-30" });
    assert.equal(past.status, 416);
    assert.equal(past.headers.get("content-range"), "bytes */25");
    const stale = await site.get({ range: "bytes=0-4", "if-range": '"not-the-etag"' });
    assert.equal(stale.status, 200);
    assert.equal((await stale.arrayBuffer()).byteLength, 25);
    const etag = whole.headers.get("etag");
    const matched = await site.get({ range: "bytes=0-4", "if-range": etag });
    assert.equal(matched.status, 206);
    assert.equal((await matched.arrayBuffer()).byteLength, 5);
    assert.equal((await worker.fetch(new Request("https://demo.test/games/G.tpk", { method: "POST" }), {}, {})).status, 405);
  } finally { site.cleanup(); }
});

test("other paths fall through to the assets", async () => {
  const site = build(Uint8Array.from([1, 2, 3]));
  try {
    const assets = { async fetch(request) { return new Response(new URL(request instanceof Request ? request.url : request).pathname === "/_demo/parts.json" ? "{}" : "asset"); } };
    const response = await worker.fetch(new Request("https://demo.test/apps/browser/player.js"), { ASSETS: assets }, { waitUntil() {} });
    assert.equal(await response.text(), "asset");
  } finally { site.cleanup(); }
});

test("a file over Cloudflare's per-asset limit stops the build", () => {
  assert.equal(MAX_ASSET_BYTES, 25 * 1024 * 1024);
  const site = build(Uint8Array.from([1]));
  try {
    writeFileSync(join(site.root, "src", "LICENSE"), Buffer.alloc(MAX_ASSET_BYTES + 1));
    assert.throws(() => writeSite(join(site.root, "src"), site.out, join(site.root, "games"), SHA), /over Cloudflare's/);
  } finally { site.cleanup(); }
});

test("a games directory without exactly one package is refused", () => {
  const site = build(Uint8Array.from([1]));
  try {
    rmSync(join(site.root, "games", "games", "G.tpk"));
    assert.throws(() => writeSite(join(site.root, "src"), site.out, join(site.root, "games"), SHA), /exactly one \.tpk/);
  } finally { site.cleanup(); }
});

/** Run `start.js` against a minimal page, returning the page and what the script did to it. */
function runStartScript() {
  const listeners = { window: {}, button: {}, overlay: {} };
  const dispatched = [];
  const attributes = { "demo-package": "games/G.tpk" };
  const overlay = { hidden: false, addEventListener: (type, fn) => { listeners.overlay[type] = fn; } };
  const button = { disabled: true, hidden: false, textContent: "", focus() { this.focused = true; }, addEventListener: (type, fn) => { listeners.button[type] = fn; } };
  const canvas = { focus() { this.focused = true; } };
  const appended = [];
  const intervals = [];
  const window = {
    location: { search: "", pathname: "/" },
    addEventListener: (type, fn) => { (listeners.window[type] ??= []).push(fn); },
    dispatchEvent: (event) => { dispatched.push(event.type); return true; },
  };
  const elements = { "demo-start": overlay, "demo-start-button": button, screen: canvas, "demo-start-note": {} };
  const document = {
    querySelector: (selector) => (selector === 'meta[name="demo-package"]' ? { getAttribute: () => attributes["demo-package"] } : null),
    getElementById: (id) => elements[id] ?? null,
    createElement: () => ({}),
    body: { append: (node) => appended.push(node) },
  };
  const replaced = [];
  const history = { replaceState: (_state, _title, url) => replaced.push(url) };
  const context = { window, document, history, location: window.location, performance: { now: () => 0 }, setInterval: (fn) => { intervals.push(fn); return 1; }, clearInterval() {}, URLSearchParams, Event: class { constructor(type) { this.type = type; } }, Error };
  new Function(...Object.keys(context), readFileSync(join(here, "..", "site", "start.js"), "utf8"))(...Object.values(context));
  const key = (name, extra = {}) => {
    const event = { type: "keydown", key: name, code: name, isTrusted: true, altKey: false, ctrlKey: false, metaKey: false, stopped: false, prevented: false, stopImmediatePropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; }, ...extra };
    for (const fn of listeners.window.keydown ?? []) fn(event);
    return event;
  };
  const keyup = (name) => { const event = { type: "keyup", code: name, stopped: false, stopImmediatePropagation() { this.stopped = true; } }; for (const fn of listeners.window.keyup ?? []) fn(event); return event; };
  return { overlay, button, canvas, appended, replaced, dispatched, intervals, window, key, keyup, click: () => listeners.button.click() };
}

test("the start screen sets the package, loads the player and keeps Enter from choosing New Game", () => {
  const page = runStartScript();
  assert.deepEqual(page.replaced, ["/?package=games%2FG.tpk&mode=whole"]);
  assert.deepEqual(page.appended.map((node) => node.src), ["/apps/browser/player.js"]);
  // Before the game is ready a key is held back from the game but does not start it.
  const early = page.key("Enter");
  assert.ok(early.stopped && early.prevented);
  assert.equal(page.overlay.hidden, false);
  assert.deepEqual(page.dispatched, ["tkr-host-gesture"]);
  // Once the game is ready the button is enabled and the next key starts it.
  page.window.__session = {};
  page.intervals[0]();
  assert.equal(page.button.disabled, true, "the movie check waits for the 2 s grace when no title movie exists yet");
});

test("a ready start screen starts on a key press, reports the gesture, and then leaves keys alone", () => {
  const page = runStartScript();
  page.button.disabled = false;
  const enter = page.key("Enter");
  assert.ok(enter.stopped, "the first key must not reach the game");
  assert.equal(page.overlay.hidden, true);
  assert.equal(page.canvas.focused, true);
  assert.deepEqual(page.dispatched, ["tkr-host-gesture"]);
  assert.ok(page.keyup("Enter").stopped, "its key-up is held back too");
  const next = page.key("ArrowDown");
  assert.equal(next.stopped, false, "once started, keys reach the game");
  assert.equal(page.keyup("ArrowDown").stopped, false);
});

test("Tab, shortcuts and untrusted keys do not start the screen", () => {
  const page = runStartScript();
  page.button.disabled = false;
  for (const event of [page.key("Tab"), page.key("r", { ctrlKey: true }), page.key("a", { isTrusted: false })]) assert.equal(event.stopped, false);
  assert.equal(page.overlay.hidden, false);
  assert.deepEqual(page.dispatched, []);
});

test("a click on the enabled button starts the screen", () => {
  const page = runStartScript();
  page.click();
  assert.equal(page.overlay.hidden, false, "a disabled button does not start");
  page.button.disabled = false;
  page.click();
  assert.equal(page.overlay.hidden, true);
  assert.equal(page.canvas.focused, true);
});
