import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { hash } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { publish, restore, stage } from "./staging.mjs";

const tag = "v1.2.3";
const player = "apps/browser/player.js";
const editor = "/tools/browser/editor-web/index.html";
const entry = "/packages/runner-web/app/index.html";
const build = (version) => `/builds/${version}`;
const layoutMarker = '{"assetPrefix":"build-version"}';
function fixture(t, { layout = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), "editor-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const assets = {};
  for (const path of ["tools/browser/editor-web/index.html", "tools/browser/editor-web/dist/editor-web.js",
    "tools/browser/editor-web/service-worker.js", "packages/runner-web/app/index.html", "apps/service-worker.js",
    player, "LICENSE", "THIRD_PARTY_NOTICES", "media/extra.bin",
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
  t.after(() => new Promise((resolve) => server.close(resolve)));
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
  for (const invalid of ["v1.02.3", "v1.2", "../v1.2.3", "v1.2.3-beta.1"]) {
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

test("the serving CLI prints the first tag's minor link and promotes further tags over stdin", { timeout: 1000 }, async (t) => {
  const { root, archive } = fixture(t);
  for (const version of ["1.2.3", "1.2.4", "1.3.0"]) publish(root, archive, `v${version}`);
  const cli = fileURLToPath(new URL("./staging.mjs", import.meta.url));
  const child = spawn(process.execPath, [cli, "serve", archive, tag, "v1.3.0"], { stdio: ["pipe", "pipe", "inherit"] });
  const closed = once(child, "close");
  t.after(async () => {
    child.kill();
    await closed;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const first = await lines.next();
  const { origin, pathname } = new URL(first.value);
  assert.equal(pathname, "/1.2/");
  const tagAt = async (path) => (await (await fetch(origin + path)).json()).tag;
  assert.equal(await tagAt("/release.json"), "v1.3.0");
  assert.equal(await tagAt("/1.2/release.json"), tag);
  child.stdin.end("v1.9.0\nv1.2.4\n");
  assert.match((await lines.next()).value, /^Refused v1\.9\.0:/);
  assert.equal((await lines.next()).value, "Selected v1.2.4");
  assert.equal(await tagAt("/1.2/release.json"), "v1.2.4");
  assert.equal(await tagAt("/release.json"), "v1.3.0");
});
