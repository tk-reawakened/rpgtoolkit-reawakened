import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { hash } from "node:crypto";
import { once } from "node:events";
import fs, { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { publish, restore, stage, stageChannels, withdraw } from "./staging.mjs";

const tag = "v1.2.3";
const player = "apps/browser/player.js";
const editor = "/tools/browser/editor-web/index.html";
const entry = "/packages/runner-web/app/index.html";
const build = (version) => `/builds/${version}`;
const layoutMarker = '{"assetPrefix":"build-version","onlineLaunch":true}';
// The mount and the script that fills it; the surrounding download instructions are static text and prove nothing.
const recoveryControls = /(?=[^]*<section id="beta-recovery"><\/section>)(?=[^]*<script defer src="\/recover\.js"><\/script>)/;
function fixture(t, { layout = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "editor-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const assets = {};
  for (const path of ["tools/browser/editor-web/index.html", "tools/browser/editor-web/dist/editor-web.js",
    "tools/browser/editor-web/service-worker.js", "packages/runner-web/app/index.html", "apps/service-worker.js",
    player, "tools/browser/beta-recovery.js", "LICENSE", "THIRD_PARTY_NOTICES", "media/extra.bin",
    ...(layout ? ["tools/browser/staging-layout.json"] : [])]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    const content = path === "tools/browser/staging-layout.json" ? layoutMarker : `original ${path}`;
    writeFileSync(join(root, path), content);
    assets[path] = hash("sha256", content);
  }
  writeFileSync(join(root, "inventory.json"), JSON.stringify(assets));
  return {
    root, archive: join(root, "private"), out: join(root, "restored"),
    setAsset(path, text) {
      writeFileSync(join(root, path), text);
      assets[path] = hash("sha256", text);
      writeFileSync(join(root, "inventory.json"), JSON.stringify(assets));
    },
  };
}

async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => {
    server.close(resolve);
    // All assertions have settled. Don't retain the fixture for a final streamed response's keep-alive timeout.
    server.closeAllConnections();
  }));
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

test("a partial upload and a different player cannot reserve a tag or replace a complete release", (t) => {
  const { root, archive, out } = fixture(t);
  rmSync(join(root, "media/extra.bin"));
  assert.throws(() => publish(root, archive, tag), /extra.bin/);
  writeFileSync(join(root, "media/extra.bin"), "original media/extra.bin");
  writeFileSync(join(root, player), "different");
  assert.throws(() => publish(root, archive, tag), /Changed asset: apps\/browser\/player.js/);
  writeFileSync(join(root, player), `original ${player}`);
  const digest = publish(root, archive, tag);
  writeFileSync(join(root, player), "newer player");
  assert.throws(() => publish(root, archive, tag), /already published/);
  restore(archive, digest, out);
  assert.equal(readFileSync(join(out, player), "utf8"), `original ${player}`);
  assert.throws(() => restore(archive, digest, out), /EEXIST/);
});

test("a legacy release restores unchanged but cannot be promoted to the prefixed layout", async (t) => {
  const { root, archive, out } = fixture(t, { layout: false });
  const digest = publish(root, archive, tag);
  restore(archive, digest, out);
  assert.equal(readFileSync(join(out, player), "utf8"), `original ${player}`);
  await assert.rejects(stage(archive, tag), /version-prefixed staging layout/);
  assert.equal(existsSync(join(archive, tag)), true);
});

test("a cache-first archive can be restored but cannot be admitted as an online-checked release", async (t) => {
  const { root, archive, out, setAsset } = fixture(t);
  setAsset("tools/browser/staging-layout.json", '{"assetPrefix":"build-version"}');
  const digest = publish(root, archive, tag);
  await assert.rejects(stage(archive, tag), /online launch checks/);
  restore(archive, digest, out);
  assert.equal(readFileSync(join(out, player), "utf8"), `original ${player}`);
});

test("a damaged archive cannot start a player or leave a partial restoration", async (t) => {
  const { root, archive, out } = fixture(t);
  const digest = publish(root, archive, tag);
  writeFileSync(join(archive, digest, "assets", player), "damage");
  await assert.rejects(stage(archive, tag), /Changed asset/);
  assert.throws(() => restore(archive, digest, out), /Changed asset/);
  assert.equal(existsSync(out), false);
});

test("reject public archive permissions, non-release tags and non-digest lookups", (t) => {
  const { root, archive, out } = fixture(t);
  mkdirSync(archive);
  chmodSync(archive, 0o755);
  assert.throws(() => publish(root, archive, tag), /owner-only/);
  chmodSync(archive, 0o700);
  for (const invalid of ["v1.02.3", "v1.2", "../v1.2.3", "v1.2.3-beta.01", "v1.2.3-beta.0", "v1.2.3-beta"]) {
    assert.throws(() => publish(root, archive, invalid), /Expected staging tag/);
  }
  assert.throws(() => restore(archive, "../private", out), /SHA-256/);
});

test("default and minor selectors choose the highest admitted versions numerically", async (t) => {
  const { root, archive } = fixture(t);
  for (const version of ["1.9.9", "1.9.10", "1.10.0", "1.10.9007199254740993", "1.10.9007199254740992"]) {
    publish(root, archive, `v${version}`);
  }
  const { server, minor, promote } = await stage(archive, "v1.9.9");
  const origin = await listen(t, server);
  const versionAt = async (path) => (await (await fetch(origin + path)).json()).version;
  const redirect = async (path, version) => {
    const response = await fetch(origin + path, { redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), build(version) + editor);
    assert.equal(response.headers.get("cache-control"), "no-store");
  };
  assert.equal(minor, "/1.9/");
  await redirect("/", "1.9.9");
  assert.equal((await fetch(origin + "/1.10/release.json")).status, 404);
  assert.equal((await fetch(origin + "/1.10/")).status, 404);
  assert.equal((await fetch(origin + build("1.10.0") + "/release.json")).status, 404);

  for (const version of ["1.10.0", "1.9.10", "1.10.9007199254740992", "1.10.9007199254740993"]) {
    promote(`v${version}`);
  }
  assert.equal(await versionAt("/1.9/release.json"), "1.9.10");
  assert.equal(await versionAt("/release.json"), "1.10.9007199254740993");
  assert.equal(await versionAt("/1.10/release.json"), "1.10.9007199254740993");
  await redirect("/1.9/", "1.9.10");
  await redirect("/1.10/", "1.10.9007199254740993");
  await redirect("/", "1.10.9007199254740993");
});

test("a refused promotion exposes nothing and exact builds retain their own player and assets", async (t) => {
  const { root, archive, setAsset } = fixture(t);
  const digest = publish(root, archive, tag);
  const { server, promote } = await stage(archive, tag);
  const origin = await listen(t, server);
  const old = build("1.2.3");
  const patch = build("1.2.4");
  const damaged = build("1.2.5");
  setAsset(player, "patch player");
  setAsset("media/patch-only.bin", "patch asset");
  publish(root, archive, "v1.2.4");
  assert.equal((await fetch(origin + patch + "/" + player)).status, 404);
  const rejected = await fetch(origin + "/release.json", { method: "POST", body: "v1.2.4" });
  assert.equal(rejected.status, 405);
  assert.equal(rejected.headers.get("allow"), "GET, HEAD");
  assert.equal((await (await fetch(origin + "/release.json")).json()).tag, tag);
  promote("v1.2.4");

  const damagedDigest = publish(root, archive, "v1.2.5");
  // Corrupt a non-entry asset: the editor and player having valid hashes is not enough.
  writeFileSync(join(archive, damagedDigest, "assets/media/patch-only.bin"), "damage");
  assert.throws(() => promote("v1.2.5"), /Changed asset: media\/patch-only\.bin/);
  assert.throws(() => promote(tag), /Tag already selected/);
  for (const path of ["/release.json", "/1.2/release.json"]) {
    assert.equal((await (await fetch(origin + path)).json()).tag, "v1.2.4");
  }
  const record = await (await fetch(origin + old + "/release.json")).json();
  assert.deepEqual(record, {
    tag, version: "1.2.3", channel: "staging", minor: "/1.2/", digest, available: true, editor: old + editor,
    player: { entry: old + entry, script: `${old}/${player}`, sha256: hash("sha256", `original ${player}`) },
    docs: { snapshot: "fixture-v1.2.3", href: "/help/v1.2.3/" },
  });
  assert.equal(await (await fetch(origin + record.docs.href)).text(), "Help fixture for 1.2.3");
  assert.equal(await (await fetch(origin + record.player.script)).text(), `original ${player}`);
  assert.equal(await (await fetch(origin + patch + "/" + player)).text(), "patch player");
  assert.equal(await (await fetch(origin + patch + "/media/patch-only.bin")).text(), "patch asset");
  for (const path of [damaged + "/release.json", damaged + editor, "/help/v1.2.5/", old + "/media/patch-only.bin", "/LICENSE", "/" + player]) {
    assert.equal((await fetch(origin + path)).status, 404, path);
  }
  const raw = await new Promise((resolve, reject) => {
    get(origin, { path: `${old}/%2e%2e/1.2.4/media/patch-only.bin` }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on("error", reject);
  });
  assert.equal(raw, 404);

  const editorHeaders = (await fetch(origin + record.editor, { method: "HEAD" })).headers;
  assert.equal(editorHeaders.get("x-frame-options"), "DENY");
  assert.equal(editorHeaders.get("content-security-policy"), "frame-ancestors 'none'");
  assert.equal(editorHeaders.get("x-content-type-options"), "nosniff");
  assert.equal(editorHeaders.get("referrer-policy"), "no-referrer");
  for (const prefix of [old, patch]) {
    const worker = await fetch(origin + prefix + "/apps/service-worker.js", { method: "HEAD" });
    assert.equal(worker.status, 200);
    assert.equal(worker.headers.get("service-worker-allowed"), `${prefix}/packages/runner-web/app/`);
    const license = await fetch(origin + prefix + "/LICENSE");
    assert.equal(license.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(await license.text(), "original LICENSE");
  }
});

test("named betas use a separate loopback origin, preserve beta archives, and retire in place", async (t) => {
  const { root, archive, setAsset } = fixture(t);
  publish(root, archive, tag);
  publish(root, archive, "v1.3.0-beta.2");
  publish(root, archive, "v1.3.0-beta.10");
  publish(root, archive, "v1.3.0-beta.11");
  const { server, betaServer, minor, promote } = await stageChannels(archive, "v1.2.3", "v1.3.0-beta.10", "v1.3.0-beta.2");
  const stableOrigin = await listen(t, server);
  const betaOrigin = await listen(t, betaServer);
  assert.notEqual(stableOrigin, betaOrigin);
  assert.equal(minor, "/1.2/");
  assert.equal((await (await fetch(stableOrigin + "/release.json")).json()).tag, "v1.2.3");
  assert.equal((await fetch(betaOrigin + "/")).status, 404);
  assert.equal((await fetch(betaOrigin + "/1.3/")).status, 404);
  const betaRecord = await (await fetch(betaOrigin + "/release.json")).json();
  assert.equal(betaRecord.tag, "v1.3.0-beta.10");
  assert.equal(betaRecord.channel, "beta");
  const prefix = build("1.3.0-beta.10");
  const exact = prefix + editor;
  assert.equal(await (await fetch(betaOrigin + exact)).text(), `original tools/browser/editor-web/index.html`);
  assert.equal((await fetch(stableOrigin + exact)).status, 404);
  assert.equal((await fetch(betaOrigin + `/builds/1.2.3${editor}`)).status, 404);
  for (const alias of [exact.replace("/builds/", "/%62uilds/"), exact.replace("index.html", "index%2ehtml")]) {
    assert.equal((await fetch(betaOrigin + alias)).status, 404);
  }
  assert.equal((await (await fetch(betaOrigin + prefix + "/release.json")).json()).tag, "v1.3.0-beta.10");
  assert.equal((await fetch(betaOrigin + "/recover.js")).headers.get("content-type"), "text/javascript; charset=utf-8");

  // A beta admitted out of order after stable reaches its target is retired immediately.
  setAsset(player, "release-target stable player");
  publish(root, archive, "v1.3.0");
  promote("v1.3.0");
  promote("v1.3.0-beta.11");
  assert.equal((await fetch(betaOrigin + "/release.json")).status, 404);
  const retired = await fetch(betaOrigin + exact);
  assert.equal(retired.status, 410);
  assert.match(retired.headers.get("content-security-policy"), /default-src 'none'; script-src 'self'; base-uri 'none'; frame-ancestors 'none'/);
  const html = await retired.text();
  assert.match(html, new RegExp(`href="${stableOrigin}/"`));
  assert.match(html, /download your project ZIP/i);
  assert.match(html, /Extract it into a new folder/);
  assert.match(html, /Import project ZIP in stable/);
  assert.match(html, /id="beta-recovery"/);
  assert.match(html, /src="\/recover\.js"/);
  assert.equal((await (await fetch(betaOrigin + prefix + "/release.json")).json()).available, false);
  assert.equal((await fetch(betaOrigin + "/help/v1.3.0-beta.10/")).status, 200);
  assert.equal(await (await fetch(betaOrigin + "/recover.js")).text(), "original tools/browser/beta-recovery.js");
  assert.equal((await fetch(betaOrigin + "/builds/1.3.0-beta.11" + editor)).status, 410);
  assert.equal((await fetch(betaOrigin + "/release.json")).status, 404);
});

test("stable builds predating beta recovery remain selectable; a beta must supply its own exporter", async (t) => {
  const { root, archive, setAsset } = fixture(t);
  setAsset("tools/browser/beta-recovery.js", "document.querySelector('#beta-recovery').textContent = 'Download project ZIP';");
  publish(root, archive, "v1.2.3");
  publish(root, archive, "v1.2.3-beta.1");
  await assert.rejects(stageChannels(archive, "v1.2.3-beta.1"), /first tag must be a stable/);
  await assert.rejects(stage(archive, "v1.2.3-beta.1"), /Beta tags require serve-channels/);
  const { betaServer } = await stageChannels(archive, "v1.2.3");
  const betaOrigin = await listen(t, betaServer);
  assert.equal((await fetch(betaOrigin + "/release.json")).status, 404);
  const recovery = await fetch(betaOrigin + "/recover.js");
  assert.equal(recovery.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(await recovery.text(), "document.querySelector('#beta-recovery').textContent = 'Download project ZIP';");
  const inventory = join(root, "inventory.json");
  const assets = JSON.parse(readFileSync(inventory, "utf8"));
  delete assets["tools/browser/beta-recovery.js"];
  writeFileSync(inventory, JSON.stringify(assets));
  publish(root, archive, "v1.2.4");
  const mixed = await stageChannels(archive, "v1.2.4", "v1.2.3-beta.1");
  const older = await listen(t, mixed.server);
  const retired = await listen(t, mixed.betaServer);
  assert.equal((await (await fetch(`${older}/release.json`)).json()).version, "1.2.4");
  assert.equal((await fetch(`${retired}/builds/1.2.3-beta.1${editor}`)).status, 410);
  assert.equal(await (await fetch(`${retired}/recover.js`)).text(), "document.querySelector('#beta-recovery').textContent = 'Download project ZIP';");
  withdraw(archive, "v1.2.3-beta.1", "unsafe beta exporter");
  assert.equal((await fetch(`${retired}/recover.js`)).status, 410);
  assert.throws(() => publish(root, archive, "v1.4.0-beta.1"), /missing .*beta-recovery\.js/);
});

// These start a real Node process and flush several releases to disk: well under 1 s when idle, but over it on a busy CI
// runner (#5409). The test waits for the process's own lines, so this limit only ends a hang.
const PROCESS_TIMEOUT = 10_000;

for (const command of ["serve", "serve-channels"]) test(`${command} prints origin links and promotes further tags over stdin`, { timeout: PROCESS_TIMEOUT }, async (t) => {
  const { root, archive } = fixture(t);
  for (const version of ["1.2.3", "1.2.4", "1.3.0"]) publish(root, archive, `v${version}`);
  const cli = fileURLToPath(new URL("./staging.mjs", import.meta.url));
  const extra = command === "serve-channels" ? ["v1.4.0-beta.1"] : [];
  for (const beta of extra) publish(root, archive, beta);
  const child = spawn(process.execPath, [cli, command, archive, tag, "v1.3.0", ...extra], { stdio: ["pipe", "pipe", "inherit"] });
  const closed = once(child, "close");
  t.after(async () => {
    child.kill();
    await closed;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const first = await lines.next();
  const { origin, pathname } = new URL(first.value);
  assert.equal(pathname, "/1.2/");
  if (command === "serve-channels") {
    const betaUrl = new URL((await lines.next()).value);
    assert.notEqual(betaUrl.origin, origin);
    assert.equal(betaUrl.pathname, "/builds/1.4.0-beta.1" + editor);
  }
  const tagAt = async (path) => (await (await fetch(origin + path)).json()).tag;
  assert.equal(await tagAt("/release.json"), "v1.3.0");
  assert.equal(await tagAt("/1.2/release.json"), tag);
  child.stdin.end("v1.9.0\nv1.2.4\n");
  assert.match((await lines.next()).value, /^Refused v1\.9\.0:/);
  assert.equal((await lines.next()).value, "Selected v1.2.4");
  assert.equal(await tagAt("/1.2/release.json"), "v1.2.4");
  assert.equal(await tagAt("/release.json"), "v1.3.0");
});

test("withdraw records a private immutable receipt and blocks exact launch URLs on the next request", async (t) => {
  const { userInfo } = await import("node:os");
  const { root, archive, out, setAsset } = fixture(t);
  const css = "/tools/browser/editor-web/dist/editor-web.css";
  setAsset(css.slice(1), ".editor { color: navy; }");
  const digest = publish(root, archive, tag);
  const prefix = build("1.2.3");
  const reason = "INC-42: incompatible save";
  const receiptName = `withdrawn-${tag}.json`;
  const receiptPath = join(archive, receiptName);

  chmodSync(archive, 0o755);
  try {
    assert.throws(() => withdraw(archive, tag, reason), /owner-only/);
    assert.equal(existsSync(receiptPath), false);
  } finally {
    chmodSync(archive, 0o700);
  }
  const { server } = await stage(archive, tag);
  const origin = await listen(t, server);
  const second = await listen(t, (await stage(archive, tag)).server);
  for (const listener of [origin, second]) {
    const live = await fetch(listener + prefix + editor);
    assert.equal(live.status, 200);
    assert.equal(await live.text(), `original ${editor.slice(1)}`);
  }

  for (const command of ["withdraw", "restore"]) {
    const denied = await fetch(`${origin}/${command}`, { method: "POST", body: JSON.stringify({ tag, reason, digest }) });
    assert.equal(denied.status, 405, command);
    assert.equal(denied.headers.get("allow"), "GET, HEAD");
    assert.equal((await fetch(`${origin}/${command}?tag=${tag}&digest=${digest}`)).status, 404, command);
  }
  assert.equal(existsSync(receiptPath), false);
  assert.equal((await (await fetch(origin + "/release.json")).json()).available, true);

  const cli = fileURLToPath(new URL("./staging.mjs", import.meta.url));
  const child = spawn(process.execPath, [cli, "withdraw", archive, tag, reason], { stdio: ["ignore", "ignore", "pipe"] });
  const errors = [];
  child.stderr.on("data", (chunk) => errors.push(chunk));
  const [code, signal] = await once(child, "close");
  assert.deepEqual([code, signal], [0, null], Buffer.concat(errors).toString());

  const receiptBytes = readFileSync(receiptPath, "utf8");
  const receipt = JSON.parse(receiptBytes);
  assert.deepEqual(receipt, { tag, digest, operator: userInfo().username, at: receipt.at, reason });
  assert.match(receipt.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/);
  assert.ok(Number.isFinite(Date.parse(receipt.at)));
  const stat = statSync(receiptPath);
  assert.equal(stat.uid, process.getuid());
  assert.equal(stat.mode & 0o077, 0);
  assert.throws(() => withdraw(archive, tag, "different incident"), /already withdrawn|EEXIST/i);
  assert.equal(readFileSync(receiptPath, "utf8"), receiptBytes);

  for (const [listener, path, options] of [
    [second, prefix + editor],
    [origin, prefix + editor + "?from=installed"],
    [origin, prefix + entry],
    [origin, prefix + "/" + player, { headers: { Range: "bytes=0-5" } }],
    [origin, prefix + "/tools/browser/editor-web/dist/editor-web.js"],
    [origin, prefix + css],
    [origin, prefix + "/tools/browser/editor-web/service-worker.js"],
    [origin, prefix + "/apps/service-worker.js"],
    [origin, prefix + "/tools/browser/beta-recovery.js"],
    [origin, prefix + "/media/extra.bin"],
    [origin, "/%62uilds/1.2.3" + editor],
    [origin, prefix + editor.replace("index.html", "index%2ehtml"), { method: "HEAD" }],
  ]) {
    const blocked = await fetch(listener + path, options);
    assert.equal(blocked.status, 410, `${listener}${path}`);
    assert.equal(blocked.headers.get("cache-control"), "no-store", path);
    const body = await blocked.text();
    for (const privateText of [reason, archive]) assert.ok(!body.includes(privateText), path);
  }

  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  const restarted = await listen(t, (await stage(archive, tag)).server);
  assert.equal((await fetch(restarted + prefix + editor)).status, 410);
  const exact = await fetch(restarted + prefix + "/release.json");
  assert.equal(exact.status, 200);
  const record = await exact.json();
  assert.equal(record.available, false);
  assert.equal(record.digest, digest);
  assert.equal(record.tag, tag);
  assert.equal(JSON.stringify(record).includes(reason), false);
  assert.equal(record.docs.href, `/help/${tag}/`);
  const help = await fetch(restarted + record.docs.href);
  assert.equal(help.status, 200);
  assert.equal(await help.text(), "Help fixture for 1.2.3");

  for (const path of [`/${receiptName}`, `/${digest}/manifest.json`, `/${digest}/assets/${player}`]) {
    assert.equal((await fetch(restarted + path)).status, 404, path);
  }
  restore(archive, receipt.digest, out);
  for (const [path, expected] of Object.entries(JSON.parse(readFileSync(join(root, "inventory.json"), "utf8")))) {
    assert.equal(hash("sha256", readFileSync(join(out, path))), expected, path);
  }
});

test("a damaged withdrawn release retains its refusal and Help without preventing a healthy restart", async (t) => {
  const { root, archive } = fixture(t);
  const digest = publish(root, archive, tag);
  publish(root, archive, "v1.2.4");
  writeFileSync(join(archive, digest, "assets", player), "damaged");
  await assert.rejects(stage(archive, tag, "v1.2.4"), /Changed asset/);
  withdraw(archive, tag, "damage confirmed");
  const origin = await listen(t, (await stage(archive, tag, "v1.2.4")).server);
  assert.equal((await fetch(origin + "/1.2/")).url, origin + build("1.2.4") + editor);
  assert.equal((await fetch(origin + build("1.2.3") + editor)).status, 410);
  assert.equal((await fetch(origin + build("1.2.3") + "/" + player)).status, 410);
  assert.equal((await fetch(origin + `/help/${tag}/`)).status, 200);
});

test("withdraw keeps minor pins on their own lines and a new compatible patch restores service", async (t) => {
  const { root, archive, setAsset } = fixture(t);
  for (const version of ["1.2.2", "1.2.3", "1.3.0"]) publish(root, archive, `v${version}`);
  const { server, promote } = await stage(archive, tag, "v1.3.0", "v1.2.2");
  const origin = await listen(t, server);

  for (const { incident, publishPatch, routes } of [
    { routes: [{ path: "/", version: "1.3.0" }, { path: "/1.2/", version: "1.2.3" }] },
    { incident: tag, routes: [{ path: "/", version: "1.3.0" }, { path: "/1.2/", version: "1.2.2" }] },
    { incident: "v1.3.0", routes: [
      { path: "/", version: "1.2.2", fallback: true }, { path: "/1.3/", safeVersion: "1.2.2" },
    ] },
    { incident: "v1.2.2", routes: [{ path: "/" }, { path: "/1.3/" }] },
    { publishPatch: true, routes: [{ path: "/", version: "1.3.1" }, { path: "/1.3/", version: "1.3.1" }] },
  ]) {
    if (incident) withdraw(archive, incident, `Incident affecting ${incident}`);
    if (publishPatch) {
      setAsset(player, "compatible patch player");
      publish(root, archive, "v1.3.1");
      promote("v1.3.1");
    }
    for (const { path, version, fallback = false, safeVersion } of routes) {
      const page = await fetch(origin + path, { redirect: "manual" });
      assert.equal(page.status, version ? 302 : 410, `${incident ?? "no incident"} ${path}`);
      assert.equal(page.headers.get("cache-control"), "no-store", path);
      if (version) {
        assert.equal(page.headers.get("location"), build(version) + editor, path);
      } else {
        const body = await page.text();
        assert.match(body, /withdrawn|unavailable/i, path);
        if (safeVersion) {
          const link = /\bhref=["']([^"']+)["']/.exec(body)?.[1];
          assert.ok(link, "unavailable pin should link to a safe stable build");
          assert.equal(link, "/", "the safe editor stays on the same storage origin, including localhost");
          const destination = new URL(link, origin);
          assert.equal(destination.origin, origin);
          const safePage = await fetch(destination);
          assert.equal(safePage.status, 200);
          assert.equal(new URL(safePage.url).pathname, build(safeVersion) + editor);
          await safePage.body.cancel();
        }
      }
      const metadata = await fetch(origin + path + "release.json");
      assert.equal(metadata.status, 200, path);
      const record = await metadata.json();
      assert.equal(record.available, Boolean(version), path);
      if (version) assert.equal(record.tag, `v${version}`, path);
      if (path === "/" && version) assert.equal(record.fallback ?? false, fallback);
    }
  }

  assert.equal((await fetch(origin + "/9.9/")).status, 404);
  assert.equal((await fetch(origin + build("1.3.0") + editor)).status, 410);
  const patched = await (await fetch(origin + "/1.3/release.json")).json();
  assert.equal(await (await fetch(origin + patched.player.script)).text(), "compatible patch player");
  assert.equal(await (await fetch(origin + patched.docs.href)).text(), "Help fixture for 1.3.1");
});

test("withdraw is independent by channel and a stable fallback does not revive a retired beta", async (t) => {
  const { root, archive, setAsset } = fixture(t);
  const firstBeta = "v1.3.0-beta.1";
  const secondBeta = "v1.3.0-beta.2";
  const target = "v1.3.0";
  const first = build(firstBeta.slice(1));
  const second = build(secondBeta.slice(1));
  const recovery = "tools/browser/beta-recovery.js";
  publish(root, archive, tag);
  publish(root, archive, firstBeta);
  publish(root, archive, secondBeta);
  setAsset(recovery, "target stable recovery script");
  publish(root, archive, target);
  const { server, betaServer, promote } = await stageChannels(archive, tag, firstBeta, secondBeta);
  const stableOrigin = await listen(t, server);
  const betaOrigin = await listen(t, betaServer);
  assert.equal((await (await fetch(betaOrigin + "/release.json")).json()).tag, secondBeta);

  withdraw(archive, secondBeta, "beta-only incident");
  assert.equal((await (await fetch(stableOrigin + "/release.json")).json()).tag, tag);
  assert.equal((await fetch(betaOrigin + first + editor)).status, 200);
  assert.equal((await (await fetch(betaOrigin + "/release.json")).json()).tag, firstBeta);
  for (const path of [second + editor, second + entry, `${second}/${player}`]) {
    assert.equal((await fetch(betaOrigin + path)).status, 410, path);
  }
  const withdrawnBeta = await fetch(betaOrigin + second + "/release.json");
  assert.equal(withdrawnBeta.status, 200);
  assert.equal((await withdrawnBeta.json()).available, false);
  const help = await fetch(betaOrigin + `/help/${secondBeta}/`);
  assert.equal(help.status, 200);
  assert.equal(await help.text(), `Help fixture for ${secondBeta.slice(1)}`);

  promote(target);
  assert.equal((await fetch(betaOrigin + first + editor)).status, 410);
  assert.equal(await (await fetch(betaOrigin + "/recover.js")).text(), "target stable recovery script");
  withdraw(archive, target, "target stable incident");
  assert.equal((await (await fetch(stableOrigin + "/release.json")).json()).tag, tag);
  const restarted = await listen(t, (await stageChannels(archive, tag, firstBeta, secondBeta, target)).betaServer);
  for (const listener of [betaOrigin, restarted]) {
    const retired = await fetch(listener + first + editor);
    assert.equal(retired.status, 410);
    assert.match(await retired.text(), /beta.+retired/i);
    assert.equal((await fetch(listener + "/release.json")).status, 404);
    const safeRecovery = await fetch(listener + "/recover.js");
    assert.equal(safeRecovery.status, 200);
    assert.equal(await safeRecovery.text(), `original ${recovery}`);
  }

  withdraw(archive, tag, "remaining stable incident");
  assert.equal(await (await fetch(betaOrigin + "/recover.js")).text(), `original ${recovery}`);
  assert.match(await (await fetch(betaOrigin + first + editor)).text(), recoveryControls);
  withdraw(archive, firstBeta, "no safe exporter left");
  assert.doesNotMatch(await (await fetch(betaOrigin + first + editor)).text(), /recover\.js/);
  const unavailableRecovery = await fetch(betaOrigin + "/recover.js");
  assert.equal(unavailableRecovery.status, 410);
  assert.doesNotMatch(await unavailableRecovery.text(), /target stable recovery script|original tools\/browser\/beta-recovery\.js/);
});

test("withdraw receipts still allow private restoration of a pre-incident-layout build", async (t) => {
  const { root, archive, out } = fixture(t, { layout: false });
  const digest = publish(root, archive, tag);
  const receipt = withdraw(archive, tag, "old builds cannot enforce an online refusal");
  assert.equal(receipt.digest, digest);
  assert.deepEqual(JSON.parse(readFileSync(join(archive, `withdrawn-${tag}.json`), "utf8")), receipt);
  await assert.rejects(stage(archive, tag), /layout|worker/i);
  restore(archive, receipt.digest, out);
  assert.equal(existsSync(join(out, "tools/browser/staging-layout.json")), false);
  assert.equal(readFileSync(join(out, player), "utf8"), `original ${player}`);
});

// Damage the label and its release the ways a failing disk or a careless operator can.
function rewrite(path, text) {
  chmodSync(path, 0o600);
  writeFileSync(path, text);
}
const otherBytes = JSON.stringify({ tag: "v1.2.4", channel: "staging", assets: {} });
for (const [damage, apply, verified] of [
  ["a label rewritten in place", (archive) => rewrite(join(archive, "v1.2.4"), otherBytes), true],
  ["a label that no longer parses", (archive) => rewrite(join(archive, "v1.2.4"), "damaged"), true],
  ["a missing digest manifest", (archive, digest) => rmSync(join(archive, digest, "manifest.json")), true],
  ["a label replaced by different bytes", (archive) => {
    rmSync(join(archive, "v1.2.4"));
    writeFileSync(join(archive, "v1.2.4"), otherBytes);
  }, false],
  ["a deleted label", (archive) => rmSync(join(archive, "v1.2.4")), true],
  ["a missing release directory", (archive, digest) => {
    rmSync(join(archive, digest), { recursive: true });
  }, false],
]) test(`withdrawal after ${damage} records only a verified digest and healthy builds still restart`, async (t) => {
  const { root, archive } = fixture(t);
  publish(root, archive, tag);
  const digest = publish(root, archive, "v1.2.4");
  const running = await listen(t, (await stage(archive, tag, "v1.2.4")).server);
  apply(archive, digest);
  await assert.rejects(stage(archive, tag, "v1.2.4"));
  assert.equal(withdraw(archive, "v1.2.4", "damaged records").digest, verified ? digest : null);
  t.mock.method(console, "error", () => {});
  const restarted = await listen(t, (await stage(archive, tag, "v1.2.4")).server);
  for (const origin of [running, restarted]) {
    const blocked = build("1.2.4");
    for (const path of [blocked + editor, blocked + entry, `${blocked}/${player}`]) {
      assert.equal((await fetch(origin + path)).status, 410, path);
    }
    assert.equal((await (await fetch(origin + blocked + "/release.json")).json()).available, false);
    assert.equal((await fetch(origin + "/help/v1.2.4/")).status, 200);
    assert.equal((await (await fetch(origin + "/release.json")).json()).tag, tag);
    assert.equal(await (await fetch(origin + build("1.2.3") + "/" + player)).text(), `original ${player}`);
  }
});

test("an older stable exporter serves a beta recovery page when nothing newer can, until it is withdrawn", async (t) => {
  const { root, archive, setAsset } = fixture(t);
  const recovery = "tools/browser/beta-recovery.js";
  const beta = "v1.3.0-beta.1";
  publish(root, archive, tag);
  publish(root, archive, beta);
  setAsset(recovery, "withdrawn exporter");
  const inventory = join(root, "inventory.json");
  const assets = JSON.parse(readFileSync(inventory, "utf8"));
  delete assets[recovery];
  writeFileSync(inventory, JSON.stringify(assets));
  publish(root, archive, "v1.2.4");
  const { betaServer } = await stageChannels(archive, tag, "v1.2.4", beta);
  const origin = await listen(t, betaServer);
  const page = async () => (await fetch(origin + build(beta.slice(1)) + editor)).text();
  withdraw(archive, beta, "unsafe beta");
  assert.match(await page(), recoveryControls);
  assert.equal(await (await fetch(origin + "/recover.js")).text(), `original ${recovery}`);
  withdraw(archive, tag, "unsafe exporter");
  assert.doesNotMatch(await page(), /recover\.js/);
  assert.equal((await fetch(origin + "/recover.js")).status, 410);
});

// Fail one flush of a directory, as a storage fault would, and record which directories were flushed.
function faultySync(t, directory, ready = () => true) {
  const flushed = new Set();
  const flush = fs.fsyncSync;
  let failed = false;
  const mock = t.mock.method(fs, "fsyncSync", (fd) => {
    const { ino } = fs.fstatSync(fd);
    if (!failed && ino === fs.statSync(directory, { throwIfNoEntry: false })?.ino && ready()) {
      failed = true;
      throw Object.assign(new Error("injected EIO"), { code: "EIO" });
    }
    flush(fd);
    flushed.add(ino);
  });
  syncBuiltinESMExports();
  t.after(() => {
    mock.mock.restore();
    syncBuiltinESMExports();
  });
  return flushed;
}

test("a nested private archive is created owner-only and a retry persists parents an earlier flush lost", async (t) => {
  const { root, out } = fixture(t);
  const parent = join(root, "new");
  const archive = join(parent, "private");
  const flushed = faultySync(t, root);
  assert.throws(() => publish(root, archive, tag), /injected EIO/);
  assert.equal(flushed.has(statSync(root).ino), false);
  const digest = publish(root, archive, tag);
  for (const directory of [root, parent]) assert.equal(flushed.has(statSync(directory).ino), true, directory);
  for (const directory of [parent, archive]) assert.equal(statSync(directory).mode & 0o777, 0o700, directory);
  restore(archive, digest, out);
  assert.equal(readFileSync(join(out, player), "utf8"), `original ${player}`);
  const origin = await listen(t, (await stage(archive, tag)).server);
  for (const path of [`/${digest}/manifest.json`, `/new/private/${tag}`]) assert.equal((await fetch(origin + path)).status, 404, path);
});

test("a tag bound before a failed flush finishes on retry of identical bytes only", (t) => {
  const { root, archive, out, setAsset } = fixture(t);
  mkdirSync(archive, { mode: 0o700 });
  const label = join(archive, tag);
  const flushed = faultySync(t, archive, () => existsSync(label));
  assert.throws(() => publish(root, archive, tag), /injected EIO/);
  const bound = statSync(label).ino;
  const digest = hash("sha256", readFileSync(label));
  flushed.clear();

  setAsset(player, "changed build");
  assert.throws(() => publish(root, archive, tag), /already published/);
  setAsset(player, `original ${player}`);
  const archived = join(archive, digest, "assets", player);
  writeFileSync(archived, "corrupted");
  assert.throws(() => publish(root, archive, tag), /already published.*Changed asset/);
  writeFileSync(archived, `original ${player}`);
  assert.equal(flushed.has(statSync(archive).ino), false);

  assert.equal(publish(root, archive, tag), digest);
  assert.equal(flushed.has(statSync(archive).ino), true);
  assert.equal(statSync(label).ino, bound);
  const warnings = t.mock.method(console, "error", () => {});
  withdraw(archive, tag, "unsafe build");
  assert.equal(publish(root, archive, tag), digest);
  assert.match(warnings.mock.calls[0].arguments[0], /withdrawn and stays blocked/);
  assert.throws(() => withdraw(archive, "v9.9.9", "mistyped"), /Tag not published/);
  restore(archive, digest, out);
  assert.equal(readFileSync(join(out, player), "utf8"), `original ${player}`);
});

test("a proof's staging server and directory go with a killed worker, but an ordinary stop keeps the directory",
  { timeout: PROCESS_TIMEOUT }, async (t) => {
    const { root, archive } = fixture(t);
    publish(root, archive, tag);
    const owner = fileURLToPath(new URL("./tests/support/owned-server.mjs", import.meta.url));
    const command = [owner, root, fileURLToPath(new URL("./staging.mjs", import.meta.url)), "serve", archive, tag];

    const stopped = spawn(process.execPath, command, { stdio: ["pipe", "pipe", "inherit"] });
    const closed = once(stopped, "close");
    t.after(() => stopped.kill());
    await createInterface({ input: stopped.stdout })[Symbol.asyncIterator]().next();
    stopped.kill();
    await closed;
    assert.equal(existsSync(root), true);

    // Stands in for a Playwright worker: it holds the pipe and never reaches any cleanup of its own.
    const hold = `require("node:child_process").spawn(process.execPath, process.argv.slice(1), { stdio: ["pipe", "inherit", "inherit"] })`;
    const worker = spawn(process.execPath, ["-e", hold, ...command], { stdio: ["ignore", "pipe", "inherit"], detached: true });
    t.after(() => {
      try {
        process.kill(-worker.pid, "SIGKILL");
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    });
    const lines = createInterface({ input: worker.stdout })[Symbol.asyncIterator]();
    const { origin } = new URL((await lines.next()).value);
    worker.kill("SIGKILL");
    // The pipe ends only when the worker, the owner and the server have all exited.
    assert.equal((await lines.next()).done, true);
    assert.equal(existsSync(root), false);
    await assert.rejects(fetch(origin + "/release.json"));
  });
