// Author-tool safety (#4584 path confinement, #4581 non-destructive regeneration).
import { test } from "node:test";
import { equal, ok, throws } from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { contained, readContained } from "../basic-demo-opening/author.mjs";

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
