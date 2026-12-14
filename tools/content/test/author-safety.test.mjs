// Author-tool safety (#4584 path confinement, #4581 non-destructive regeneration).
import { test } from "node:test";
import { equal, ok, throws } from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { contained, readContained, readHomeMusic } from "../basic-demo-opening/author.mjs";

const AUTHOR = resolve("tools/content/basic-demo-opening/author.mjs");
const temp = (prefix) => mkdtempSync(join(tmpdir(), prefix));

test("a pack path must stay relative and inside its root", () => {
  const root = temp("tkr-root-");
  ok(contained(root, "files/Boards/home.brd").startsWith(root));
  throws(() => contained(root, "../escape.prg"), /outside|non-relative/);
  throws(() => contained(root, "/etc/passwd"), /non-relative/);
  throws(() => contained(root, "files\\Boards\\home.brd"), /non-relative/);
});

test("a symlink is refused instead of followed", () => {
  const root = temp("tkr-link-");
  writeFileSync(join(root, "real.prg"), "END\n");
  symlinkSync(join(root, "real.prg"), join(root, "link.prg"));
  throws(() => readContained(root, "link.prg"), /symlink/);
  mkdirSync(join(root, "real-dir"));
  writeFileSync(join(root, "real-dir", "inside.prg"), "END\n");
  symlinkSync(join(root, "real-dir"), join(root, "linked-dir"));
  throws(() => readContained(root, "linked-dir/inside.prg"), /symlink/);
});

test("the home music must be the file the library's manifest records as CC0", () => {
  const library = temp("tkr-library-");
  const released = resolve("content/library/starter-audio");
  const cue = readFileSync(join(released, "files/Media/music/interior.mid"));
  const manifest = JSON.parse(readFileSync(join(released, "pack.json"), "utf8"));
  const write = (record, bytes) => {
    mkdirSync(join(library, "files/Media/music"), { recursive: true });
    writeFileSync(join(library, "pack.json"), JSON.stringify(record));
    writeFileSync(join(library, "files/Media/music/interior.mid"), bytes);
  };
  write(manifest, cue);
  ok(Buffer.from(readHomeMusic(library).bytes).equals(cue));
  write(manifest, Buffer.concat([cue, Buffer.from([0])]));
  throws(() => readHomeMusic(library), /does not match the starter-audio manifest/);
  write({ ...manifest, licences: manifest.licences.map((entry) => ({ ...entry, spdx: "LicenseRef-Unknown" })) }, cue);
  throws(() => readHomeMusic(library), /no longer records .* as CC0-1\.0/);
});

test("regeneration refuses unexpected files and changes nothing", () => {
  const target = temp("tkr-pack-refuse-");
  mkdirSync(join(target, "files", "Boards"), { recursive: true });
  const handoff = join(target, "files", "Boards", "artist-handoff.png");
  writeFileSync(handoff, "keep me");
  const run = spawnSync(process.execPath, [AUTHOR], { env: { ...process.env, TKR_CONTENT_PACK_DIR: target }, encoding: "utf8" });
  equal(run.status, 1, run.stderr);
  ok(run.stderr.includes("does not own"), "the refusal names the unexpected files");
  equal(readFileSync(handoff, "utf8"), "keep me", "the untracked handoff survives");
  equal(existsSync(join(target, "pack.json")), false, "nothing was written");
});

test("regeneration writes the whole pack and leaves no temporary files", () => {
  const target = temp("tkr-pack-write-");
  const run = spawnSync(process.execPath, [AUTHOR], { env: { ...process.env, TKR_CONTENT_PACK_DIR: target }, encoding: "utf8" });
  equal(run.status, 0, run.stderr);
  ok(existsSync(join(target, "pack.json")));
  const listed = readdirSync(target, { recursive: true, encoding: "utf8" }).map((entry) => entry.split("\\").join("/"));
  equal(listed.filter((entry) => entry.endsWith(".tmp." + process.pid)).length, 0, "no temporary writer files remain");
  ok(listed.includes("files/Boards/home.brd"));
});

test("a later symlinked destination is refused before the manifest is replaced", () => {
  const target = temp("tkr-pack-partial-");
  // A first successful write gives the pack a manifest and assets.
  const first = spawnSync(process.execPath, [AUTHOR], { env: { ...process.env, TKR_CONTENT_PACK_DIR: target }, encoding: "utf8" });
  equal(first.status, 0, first.stderr);
  const manifestBefore = readFileSync(join(target, "pack.json"), "utf8");
  const outside = join(mkdtempSync(join(tmpdir(), "tkr-pack-outside-")), "outside.tst");
  writeFileSync(outside, "outside");
  const later = join(target, "files", "Tiles", "home-interior.tst");
  rmSync(later);
  symlinkSync(outside, later);
  const again = spawnSync(process.execPath, [AUTHOR], { env: { ...process.env, TKR_CONTENT_PACK_DIR: target }, encoding: "utf8" });
  equal(again.status, 1, again.stderr);
  ok(/symlink/.test(again.stderr));
  equal(readFileSync(join(target, "pack.json"), "utf8"), manifestBefore, "the manifest was not replaced");
  equal(readFileSync(outside, "utf8"), "outside", "the linked target was not written");
});

test("a later destination of the wrong type is refused before any earlier asset is replaced", () => {
  const target = temp("tkr-pack-shape-");
  const first = spawnSync(process.execPath, [AUTHOR], { env: { ...process.env, TKR_CONTENT_PACK_DIR: target }, encoding: "utf8" });
  equal(first.status, 0, first.stderr);
  const earlier = join(target, "files", "Boards", "home.brd");
  writeFileSync(earlier, "distinct earlier bytes");
  const manifestBefore = readFileSync(join(target, "pack.json"), "utf8");
  const later = join(target, "files", "Tiles", "home-interior.tst");
  rmSync(later);
  mkdirSync(later);
  const again = spawnSync(process.execPath, [AUTHOR], { env: { ...process.env, TKR_CONTENT_PACK_DIR: target }, encoding: "utf8" });
  equal(again.status, 1, again.stderr);
  ok(/not a file/.test(again.stderr), again.stderr);
  equal(readFileSync(earlier, "utf8"), "distinct earlier bytes", "the distinct earlier asset was not replaced");
  equal(readFileSync(join(target, "pack.json"), "utf8"), manifestBefore, "the manifest was not replaced");
});
