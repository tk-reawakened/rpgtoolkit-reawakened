// Author-tool safety (#4584 path confinement, #4581 non-destructive regeneration).
import { test } from "node:test";
import { equal, ok, throws } from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { contained, readContained, readHomeMusic, replacePack } from "../basic-demo-opening/author.mjs";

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

test("regeneration replaces a previous pack with the complete staged output", () => {
  const target = temp("tkr-pack-replace-");
  mkdirSync(join(target, "files"));
  writeFileSync(join(target, "pack.json"), "old manifest");
  writeFileSync(join(target, "files", "asset"), "old asset");
  replacePack(target, new Map([["pack.json", "new manifest"], ["files/asset", "new asset"]]));
  equal(readFileSync(join(target, "pack.json"), "utf8"), "new manifest");
  equal(readFileSync(join(target, "files", "asset"), "utf8"), "new asset");
});
 
test("a failed staging write leaves the entire previous pack intact", () => {
  const base = temp("tkr-pack-stage-");
  const target = join(base, "pack");
  mkdirSync(join(target, "files"), { recursive: true });
  writeFileSync(join(target, "pack.json"), "old manifest");
  writeFileSync(join(target, "files", "asset"), "old asset");
  const tree = new Map([["pack.json", "new manifest"], ["files/asset", null]]);
  throws(() => replacePack(target, tree));
  equal(readFileSync(join(target, "pack.json"), "utf8"), "old manifest");
  equal(readFileSync(join(target, "files", "asset"), "utf8"), "old asset");
  const stage = readdirSync(base).find((name) => name.startsWith(".opening-stage-"));
  ok(stage);
  equal(readFileSync(join(base, stage, "generated", "pack.json"), "utf8"), "new manifest");
});
 
test("a replaced staging file is never truncated", () => {
  const base = temp("tkr-stage-replace-");
  const target = join(base, "pack");
  const artist = join(base, "artist");
  mkdirSync(target);
  mkdirSync(artist);
  writeFileSync(join(target, "pack.json"), "old pack");
  writeFileSync(join(artist, "pack.json"), "artist data");
  const script = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const write = fs.writeFileSync;
    let swapped = false;
    fs.writeFileSync = (file, ...args) => {
      if (!swapped && String(file).endsWith("/generated/pack.json")) {
        swapped = true;
        fs.renameSync(file.slice(0, -"/pack.json".length), file.slice(0, -"/generated/pack.json".length) + "/displaced");
        fs.renameSync(${JSON.stringify(artist)}, file.slice(0, -"/pack.json".length));
      }
      return write(file, ...args);
    };
    syncBuiltinESMExports();
    const { replacePack } = await import(${JSON.stringify(new URL("../basic-demo-opening/author.mjs", import.meta.url).href)});
    replacePack(${JSON.stringify(target)}, new Map([["pack.json", "new pack"]]));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  equal(run.status, 1, run.stderr);
  ok(run.stderr.includes("EEXIST"), run.stderr);
  const stage = readdirSync(base).find((name) => name.startsWith(".opening-stage-"));
  ok(stage);
  equal(readFileSync(join(base, stage, "generated", "pack.json"), "utf8"), "artist data");
  equal(readFileSync(join(target, "pack.json"), "utf8"), "old pack");
});
 
test("a failed swap restores the entire previous pack", () => {
  const target = temp("tkr-pack-swap-");
  mkdirSync(join(target, "files"));
  writeFileSync(join(target, "pack.json"), "old manifest");
  writeFileSync(join(target, "files", "asset"), "old asset");
  const script = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (from.endsWith("/generated")) throw new Error("simulated swap failure");
      return rename(from, to);
    };
    syncBuiltinESMExports();
    const { replacePack } = await import(${JSON.stringify(new URL("../basic-demo-opening/author.mjs", import.meta.url).href)});
    replacePack(${JSON.stringify(target)}, new Map([["pack.json", "new manifest"], ["files/asset", "new asset"]]));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  equal(run.status, 1);
  ok(run.stderr.includes("simulated swap failure"), run.stderr);
  equal(readFileSync(join(target, "pack.json"), "utf8"), "old manifest");
  equal(readFileSync(join(target, "files", "asset"), "utf8"), "old asset");
});

test("a post-preflight symlink cannot cause cleanup outside the pack", () => {
  const base = temp("tkr-pack-race-");
  const target = join(base, "pack");
  const outside = join(base, "outside");
  mkdirSync(join(target, "files"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(target, "pack.json"), "old manifest");
  writeFileSync(join(target, "files", "asset"), "old asset");
  writeFileSync(join(outside, "asset"), "outside");
  const script = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const write = fs.writeFileSync;
    let changed = false;
    fs.writeFileSync = (path, ...args) => {
      const result = write(path, ...args);
      if (!changed && String(path).includes("/generated/")) {
        changed = true;
        fs.renameSync(${JSON.stringify(join(target, "files"))}, ${JSON.stringify(join(base, "original-files"))});
        fs.symlinkSync(${JSON.stringify(outside)}, ${JSON.stringify(join(target, "files"))});
      }
      return result;
    };
    syncBuiltinESMExports();
    const { replacePack } = await import(${JSON.stringify(new URL("../basic-demo-opening/author.mjs", import.meta.url).href)});
    replacePack(${JSON.stringify(target)}, new Map([["pack.json", "new"], ["files/asset", "new"]]));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  equal(run.status, 1, run.stderr);
  ok(/symlink/.test(run.stderr), run.stderr);
  equal(readFileSync(join(outside, "asset"), "utf8"), "outside");
  equal(readFileSync(join(base, "original-files", "asset"), "utf8"), "old asset");
  equal(readFileSync(join(target, "pack.json"), "utf8"), "old manifest");
  ok(readdirSync(base).some((name) => name.startsWith(".opening-stage-")));
});

test("a pack modified during staging is restored rather than replaced", () => {
  const base = temp("tkr-pack-changed-");
  const target = join(base, "pack");
  mkdirSync(target);
  writeFileSync(join(target, "pack.json"), "old manifest");
  const script = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const write = fs.writeFileSync;
    let changed = false;
    fs.writeFileSync = (path, ...args) => {
      const result = write(path, ...args);
      if (!changed && String(path).includes("/generated/")) {
        changed = true;
        write(${JSON.stringify(join(target, "pack.json"))}, "artist edit");
      }
      return result;
    };
    syncBuiltinESMExports();
    const { replacePack } = await import(${JSON.stringify(new URL("../basic-demo-opening/author.mjs", import.meta.url).href)});
    replacePack(${JSON.stringify(target)}, new Map([["pack.json", "new"]]));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  equal(run.status, 1);
  ok(run.stderr.includes("changed during staging"), run.stderr);
  equal(readFileSync(join(target, "pack.json"), "utf8"), "artist edit");
  ok(readdirSync(base).some((name) => name.startsWith(".opening-stage-")));
});
 
test("failed publication and rollback report both errors and preserve the backup", () => {
  const base = temp("tkr-pack-rollback-");
  const target = join(base, "pack");
  mkdirSync(target);
  writeFileSync(join(target, "pack.json"), "old manifest");
  const script = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (from.endsWith("/generated")) {
        fs.mkdirSync(to);
        fs.writeFileSync(to + "/artist", "concurrent");
        throw new Error("publication failed");
      }
      return rename(from, to);
    };
    syncBuiltinESMExports();
    const { replacePack } = await import(${JSON.stringify(new URL("../basic-demo-opening/author.mjs", import.meta.url).href)});
    replacePack(${JSON.stringify(target)}, new Map([["pack.json", "new"]]));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  equal(run.status, 1);
  ok(run.stderr.includes("publication failed") && run.stderr.includes("rollback failed"), run.stderr);
  const staging = readdirSync(base).find((name) => name.startsWith(".opening-stage-"));
  ok(staging);
  const backup = join(base, staging, "previous");
  ok(run.stderr.includes(backup), run.stderr);
  equal(readFileSync(join(backup, "pack.json"), "utf8"), "old manifest");
  equal(readFileSync(join(target, "artist"), "utf8"), "concurrent");
});

test("catalog generation refuses to scan during the pack swap", () => {
  const root = temp("tkr-pack-catalog-");
  const target = join(root, "content", "basic-demo", "opening");
  const lock = join(root, "content", "catalog.json.generate.lock");
  mkdirSync(target, { recursive: true });
  mkdirSync(join(root, "packages", "editor-model", "src"), { recursive: true });
  writeFileSync(join(target, "pack.json"), "old manifest");
  const script = `
    import fs from "node:fs";
    import { spawnSync } from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      const result = rename(from, to);
      if (to.endsWith("/previous")) {
        for (const flags of [[], ["--check"]]) {
          const run = spawnSync(process.execPath, [${JSON.stringify(resolve("tools/content/generate.mjs"))}, "--root", ${JSON.stringify(root)}, ...flags], { encoding: "utf8" });
          if (run.status !== 1 || !run.stderr.includes("already running")) throw new Error("catalog did not honor lock: " + run.stderr);
        }
      }
      return result;
    };
    syncBuiltinESMExports();
    const { replacePack } = await import(${JSON.stringify(new URL("../basic-demo-opening/author.mjs", import.meta.url).href)});
    replacePack(${JSON.stringify(target)}, new Map([["pack.json", "new"]]), ${JSON.stringify(lock)});
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  equal(run.status, 0, run.stderr);
  equal(readFileSync(join(target, "pack.json"), "utf8"), "new");
  equal(existsSync(join(root, "content", "catalog.json")), false);
  const stage = readdirSync(join(root, "content", "basic-demo")).find((name) => name.startsWith(".opening-stage-"));
  ok(stage);
  equal(readFileSync(join(root, "content", "basic-demo", stage, "previous", "pack.json"), "utf8"), "old manifest");
});

test("a replacement inserted in the previous pack during publication is never deleted", () => {
  const base = temp("tkr-pack-cleanup-race-");
  const target = join(base, "pack");
  mkdirSync(join(target, "files"), { recursive: true });
  writeFileSync(join(target, "pack.json"), "old manifest");
  writeFileSync(join(target, "files", "asset"), "old asset");
  const script = `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      const result = rename(from, to);
      if (from.endsWith("/generated")) {
        const backup = from.slice(0, -"/generated".length) + "/previous/files/asset";
        fs.renameSync(backup, backup + ".original");
        fs.writeFileSync(backup, "artist replacement");
      }
      return result;
    };
    syncBuiltinESMExports();
    const { replacePack } = await import(${JSON.stringify(new URL("../basic-demo-opening/author.mjs", import.meta.url).href)});
    replacePack(${JSON.stringify(target)}, new Map([["pack.json", "new"], ["files/asset", "new"]]));
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  equal(run.status, 0, run.stderr);
  const stage = readdirSync(base).find((name) => name.startsWith(".opening-stage-"));
  ok(stage);
  const backup = join(base, stage, "previous", "files");
  equal(readFileSync(join(backup, "asset"), "utf8"), "artist replacement");
  equal(readFileSync(join(backup, "asset.original"), "utf8"), "old asset");
});
 
function authorCliFixture() {
  const root = temp("tkr-pack-cli-");
  const tools = join(root, "tools", "content");
  mkdirSync(tools, { recursive: true });
  cpSync(resolve("tools/content/basic-demo-opening"), join(tools, "basic-demo-opening"), { recursive: true });
  cpSync(resolve("tools/content/lock.mjs"), join(tools, "lock.mjs"));
  cpSync(resolve("LICENSE"), join(root, "LICENSE"));
  symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir");
  symlinkSync(resolve("media"), join(root, "media"), "dir");
  mkdirSync(join(root, "content", "basic-demo", "opening"), { recursive: true });
  symlinkSync(resolve("content/library"), join(root, "content", "library"), "dir");
  const alias = join(root, "alias");
  symlinkSync(join(root, "content", "basic-demo"), alias, "dir");
  const target = join(root, "content", "basic-demo", "opening");
  writeFileSync(join(target, "pack.json"), "old manifest");
  const lock = join(root, "content", "catalog.json.generate.lock");
  const author = realpathSync(join(tools, "basic-demo-opening", "author.mjs"));
  return { root, alias, target, lock, author };
}
 
test("the author CLI uses the catalog lock through a symlinked parent", () => {
  const { alias, target, lock, author } = authorCliFixture();
  writeFileSync(lock, "other process");
  const run = spawnSync(process.execPath, [author], { env: { ...process.env, TKR_CONTENT_PACK_DIR: join(alias, "opening") }, encoding: "utf8" });
  equal(run.status, 1, run.stderr);
  ok(run.stderr.includes("already running"), run.stderr);
  equal(readFileSync(join(target, "pack.json"), "utf8"), "old manifest");
  equal(readFileSync(lock, "utf8"), "other process");
});
 
test("an outside destination also uses the shared catalog lock", () => {
  const { root, lock, author } = authorCliFixture();
  const target = join(root, "outside", "opening");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "pack.json"), "outside pack");
  writeFileSync(lock, "other process");
  const run = spawnSync(process.execPath, [author], { env: { ...process.env, TKR_CONTENT_PACK_DIR: target }, encoding: "utf8" });
  equal(run.status, 1, run.stderr);
  ok(run.stderr.includes("already running"), run.stderr);
  equal(readFileSync(join(target, "pack.json"), "utf8"), "outside pack");
});
 
// The real CLI must build its pack to exercise the alias change between path resolution and publication.
test("the author CLI uses its resolved destination if the alias is repointed", () => {
  const { root, alias, target, author } = authorCliFixture();
  const outside = join(root, "outside");
  mkdirSync(join(outside, "opening"), { recursive: true });
  writeFileSync(join(outside, "opening", "artist"), "do not touch");
  const preload = join(root, "repoint.mjs");
  writeFileSync(preload, `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const realpath = fs.realpathSync;
    fs.realpathSync = (...args) => {
      const result = realpath(...args);
      if (String(args[0]).endsWith("/alias")) {
        fs.unlinkSync(${JSON.stringify(alias)});
        fs.symlinkSync(${JSON.stringify(outside)}, ${JSON.stringify(alias)}, "dir");
      }
      return result;
    };
    syncBuiltinESMExports();
  `);
  const run = spawnSync(process.execPath, ["--import", preload, author], { env: { ...process.env, TKR_CONTENT_PACK_DIR: join(alias, "opening") }, encoding: "utf8" });
  equal(run.status, 0, run.stderr);
  equal(readlinkSync(alias), outside, "the alias actually moved during path resolution");
  equal(readFileSync(join(outside, "opening", "artist"), "utf8"), "do not touch");
  equal(JSON.parse(readFileSync(join(target, "pack.json"), "utf8")).id, "basic-demo-opening");
});
 
// The real CLI is needed to inject the leaf replacement between its lstat and path resolution.
test("the author CLI refuses a destination leaf swapped for a symlink", () => {
  const { root, alias, target, author } = authorCliFixture();
  const outside = join(root, "unrelated-pack");
  mkdirSync(outside);
  writeFileSync(join(outside, "pack.json"), "unrelated pack");
  const saved = join(root, "original-pack");
  const preload = join(root, "swap-leaf.mjs");
  const requested = join(alias, "opening");
  writeFileSync(preload, `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    const lstat = fs.lstatSync;
    let swapped = false;
    fs.lstatSync = (...args) => {
      const result = lstat(...args);
      if (!swapped && args[0] === ${JSON.stringify(requested)}) {
        swapped = true;
        fs.renameSync(${JSON.stringify(target)}, ${JSON.stringify(saved)});
        fs.symlinkSync(${JSON.stringify(outside)}, ${JSON.stringify(target)}, "dir");
      }
      return result;
    };
    syncBuiltinESMExports();
  `);
  const run = spawnSync(process.execPath, ["--import", preload, author], { env: { ...process.env, TKR_CONTENT_PACK_DIR: requested }, encoding: "utf8" });
  equal(run.status, 1, run.stderr);
  ok(run.stderr.includes("symlink"), run.stderr);
  equal(readlinkSync(target), outside, "the leaf actually changed to a symlink");
  equal(readFileSync(join(outside, "pack.json"), "utf8"), "unrelated pack");
  equal(readFileSync(join(saved, "pack.json"), "utf8"), "old manifest");
});
 
test("an unexpected empty directory is preserved", () => {
  const target = temp("tkr-pack-directory-");
  mkdirSync(join(target, "artist"));
  throws(() => replacePack(target, new Map([["pack.json", "new manifest"]])), /does not own/);
  ok(existsSync(join(target, "artist")));
});

test("regeneration writes the whole pack and leaves no temporary files", () => {
  const base = temp("tkr-pack-write-");
  const target = join(base, "pack");
  const run = spawnSync(process.execPath, [AUTHOR], { env: { ...process.env, TKR_CONTENT_PACK_DIR: target }, encoding: "utf8" });
  equal(run.status, 0, run.stderr);
  ok(existsSync(join(target, "pack.json")));
  const listed = readdirSync(target, { recursive: true, encoding: "utf8" }).map((entry) => entry.split("\\").join("/"));
  equal(readdirSync(base).filter((name) => name.startsWith(".opening-stage-")).length, 0, "no sibling staging directories remain");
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
