import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { publish, restore, stage } from "../staging.mjs";

const tag = "v1.2.3";
const player = "apps/browser/player.js";
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "editor-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const assets = {};
  for (const path of ["tools/browser/editor-web/index.html", "tools/browser/editor-web/dist/editor-web.js",
    "tools/browser/editor-web/service-worker.js", "packages/runner-web/app/index.html", "apps/service-worker.js",
    player, "LICENSE", "THIRD_PARTY_NOTICES", "media/extra.bin"]) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), `original ${path}`);
    assets[path] = hash("sha256", `original ${path}`);
  }
  writeFileSync(join(root, "inventory.json"), JSON.stringify(assets));
  return { root, archive: join(root, "private"), out: join(root, "restored") };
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
