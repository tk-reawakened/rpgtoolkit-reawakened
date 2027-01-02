// The generator writes two outputs (#4750 review): neither may be written through a link, and a bad second destination
// must leave the first exactly as it was. Every case runs the real generator against a temporary root.
import { test } from "node:test";
import { deepEqual, equal, ok, throws } from "node:assert/strict";
import { chmodSync, closeSync, cpSync, fstatSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { acquireOutputLock, writeOutputs } from "../generate.mjs";

const repo = resolve(".");
const generator = join(repo, "tools", "content", "generate.mjs");
const scratch = mkdtempSync(join(tmpdir(), "tkr-generate-outputs-"));

/** File symlinks need a Windows privilege or developer mode; register those tests only where one can be created. */
const fileSymlinksSupported = (() => {
  const probe = mkdtempSync(join(scratch, "symlink-probe-"));
  try {
    writeFileSync(join(probe, "target"), "");
    symlinkSync(join(probe, "target"), join(probe, "link"), "file");
    return true;
  } catch {
    return false;
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
})();

/** A directory link: a junction on Windows, which needs no privilege, and a symlink elsewhere. */
const linkDirectory = (target, path) => symlinkSync(target, path, "junction");

/** Register a proof only where the platform enforces the property it proves, rather than recording a skipped test. */
const posixModes = process.platform !== "win32";
const permissionsEnforced = posixModes && process.getuid?.() !== 0;
/** POSIX lets a file be replaced while a descriptor is open on it; Windows refuses that rename. */
const canReplaceOpenFile = process.platform !== "win32";

/** A root holding one real pack and an empty output directory for the bundle, with nothing generated yet. */
function fixture() {
  const root = mkdtempSync(join(scratch, "root-"));
  cpSync(join(repo, "content", "basic-demo", "opening"), join(root, "content", "basic-demo", "opening"), { recursive: true });
  mkdirSync(join(root, "packages", "editor-model", "src"), { recursive: true });
  return { root, catalog: join(root, "content", "catalog.json"), bundle: join(root, "packages", "editor-model", "src", "bundled-content.generated.ts") };
}

const run = (root, ...flags) => spawnSync(process.execPath, [generator, ...flags, "--root", root], { cwd: repo, encoding: "utf8" });
const files = (dir) => readdirSync(dir, { recursive: true, encoding: "utf8" }).map((entry) => entry.split("\\").join("/")).sort();

/** A fixture whose two outputs hold distinct stale bytes, so "unchanged" is observable and the real run would change both. */
function stale() {
  const f = fixture();
  writeFileSync(f.catalog, "stale catalog\n");
  writeFileSync(f.bundle, "stale bundle\n");
  return f;
}

test("recovery directories are excluded from catalog scans", () => {
  const root = mkdtempSync(join(scratch, "recovery-"));
  for (const path of [".opening-stage-group/pack", "basic-demo/.opening-stage-pack"]) {
    const dir = join(root, "content", path);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pack.json"), "not a pack");
  }
  mkdirSync(join(root, "packages", "editor-model", "src"), { recursive: true });
  const result = run(root);
  equal(result.status, 0, result.stderr);
  deepEqual(JSON.parse(readFileSync(join(root, "content", "catalog.json"), "utf8")).packs, []);
});
 
test("a normal regenerate writes its outputs, leaves no temporary files, and passes --check", () => {
  const f = fixture();
  const write = run(f.root);
  equal(write.status, 0, write.stderr);
  ok(JSON.parse(readFileSync(f.catalog, "utf8")).packs.length > 0);
  ok(readFileSync(f.bundle, "utf8").startsWith("// GENERATED"));
  deepEqual(files(join(f.root, "packages", "editor-model", "src")), ["bundled-content.generated.ts"]);
  deepEqual(files(join(f.root, "content")).filter((entry) => !entry.includes("/")), ["basic-demo", "catalog.json", "payload-index.json"]);
  const payloadIndex = JSON.parse(readFileSync(join(f.root, "content", "payload-index.json"), "utf8"));
  deepEqual([payloadIndex.schema, payloadIndex.schemaVersion, Array.isArray(payloadIndex.files)], ["tkr.content-payload-index", 1, true]);
  const check = run(f.root, "--check");
  equal(check.status, 0, check.stderr);
});

test("a stale pair is replaced together by a regenerate", () => {
  const f = stale();
  const write = run(f.root);
  equal(write.status, 0, write.stderr);
  equal(run(f.root, "--check").status, 0);
});

if (fileSymlinksSupported) for (const which of ["catalog", "bundle"]) test(`a symlinked ${which} output is refused and its target is not written`, () => {
  const f = stale();
  const target = join(scratch, `${which}-target.txt`);
  writeFileSync(target, "outside");
  const output = f[which];
  rmSync(output);
  symlinkSync(target, output);
  const other = which === "catalog" ? f.bundle : f.catalog;
  const result = run(f.root);
  equal(result.status, 1, result.stderr);
  ok(/refusing symlinked output path component/.test(result.stderr), result.stderr);
  equal(readFileSync(target, "utf8"), "outside", "the link target was not written");
  equal(readFileSync(other, "utf8"), which === "catalog" ? "stale bundle\n" : "stale catalog\n", "the other output was not replaced");
  const check = run(f.root, "--check");
  equal(check.status, 1);
  ok(/refusing symlinked output path component/.test(check.stderr), check.stderr);
});

test("a symlinked ancestor of an output is refused before pack traversal and nothing is written through it", () => {
  const f = fixture();
  const outside = mkdtempSync(join(scratch, "outside-"));
  writeFileSync(join(outside, "bundled-content.generated.ts"), "outside bundle\n");
  rmSync(join(f.root, "packages", "editor-model", "src"), { recursive: true });
  linkDirectory(outside, join(f.root, "packages", "editor-model", "src"));
  writeFileSync(join(f.root, "content", "basic-demo", "opening", "pack.json"), "{ invalid pack");
  writeFileSync(f.catalog, "stale catalog\n");
  const result = run(f.root);
  equal(result.status, 1, result.stderr);
  ok(/refusing symlinked output path component packages[\\/]editor-model[\\/]src/.test(result.stderr), result.stderr);
  equal(readFileSync(join(outside, "bundled-content.generated.ts"), "utf8"), "outside bundle\n");
  deepEqual(readdirSync(outside), ["bundled-content.generated.ts"]);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n");
  const g = fixture();
  const moved = join(g.root, "real-content");
  writeFileSync(join(g.root, "content", "basic-demo", "opening", "pack.json"), "{ invalid pack");
  renameSync(join(g.root, "content"), moved);
  linkDirectory(moved, join(g.root, "content"));
  const second = run(g.root);
  equal(second.status, 1, second.stderr);
  ok(/refusing symlinked output path component content/.test(second.stderr), second.stderr);
  deepEqual(files(moved).filter((entry) => entry === "catalog.json"), []);
});

test("a second output that is a directory is refused before the first is replaced", () => {
  const f = fixture();
  writeFileSync(f.catalog, "stale catalog\n");
  mkdirSync(f.bundle);
  const result = run(f.root);
  equal(result.status, 1, result.stderr);
  ok(/the destination is not a regular file/.test(result.stderr), result.stderr);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n");
  deepEqual(readdirSync(f.bundle), []);
});

test("a missing second output directory is refused before the first is replaced", () => {
  const f = stale();
  rmSync(join(f.root, "packages"), { recursive: true });
  const result = run(f.root);
  equal(result.status, 1, result.stderr);
  ok(/does not exist/.test(result.stderr), result.stderr);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n");
});

if (permissionsEnforced) test("an unwritable second output directory is refused before the first is replaced", () => {
  const f = stale();
  const directory = dirname(f.bundle);
  chmodSync(directory, 0o555);
  try {
    const result = run(f.root);
    equal(result.status, 1, result.stderr);
    ok(/not writable/.test(result.stderr), result.stderr);
    equal(readFileSync(f.catalog, "utf8"), "stale catalog\n");
    equal(readFileSync(f.bundle, "utf8"), "stale bundle\n");
  } finally {
    chmodSync(directory, 0o755);
  }
});

test("a file in the way of an ancestor is refused", () => {
  const f = stale();
  rmSync(join(f.root, "packages"), { recursive: true });
  writeFileSync(join(f.root, "packages"), "not a directory");
  const result = run(f.root);
  equal(result.status, 1, result.stderr);
  ok(/packages is not a directory/.test(result.stderr), result.stderr);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n");
});

test("a failure while replacing puts the earlier output back and leaves no temporary files", () => {
  const f = stale();
  const outputs = [{ file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" }];
  let renames = 0;
  const failing = {
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    renameSync: (from, to) => {
      renames += 1;
      if (to === f.bundle) throw new Error("injected rename failure");
      renameSync(from, to);
    },
  };
  throws(() => writeOutputs(f.root, outputs, failing), /injected rename failure/);
  ok(renames >= 2, "the second replacement was attempted");
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n", "the first output was restored");
  equal(readFileSync(f.bundle, "utf8"), "stale bundle\n");
  deepEqual(files(join(f.root, "content")).filter((entry) => entry.startsWith(".")), []);
  deepEqual(files(dirname(f.bundle)), ["bundled-content.generated.ts"]);
});

test("regeneration preserves existing modes and uses the platform's normal mode for new outputs", () => {
  const f = stale();
  chmodSync(f.catalog, 0o600);
  chmodSync(f.bundle, 0o640);
  const expectedCatalogMode = statSync(f.catalog).mode & 0o777;
  const expectedBundleMode = statSync(f.bundle).mode & 0o777;
  const probe = join(f.root, "normal-mode-probe");
  writeFileSync(probe, "probe");
  const expectedNewMode = statSync(probe).mode & 0o777;
  const result = run(f.root);
  equal(result.status, 0, result.stderr);
  equal(statSync(f.catalog).mode & 0o777, expectedCatalogMode);
  equal(statSync(f.bundle).mode & 0o777, expectedBundleMode);
  const fresh = fixture();
  equal(run(fresh.root).status, 0);
  equal(statSync(fresh.catalog).mode & 0o777, expectedNewMode);
  equal(statSync(fresh.bundle).mode & 0o777, expectedNewMode);
});

for (const existed of [true, false]) test(`rollback preserves a foreign replacement when original output ${existed ? "existed" : "was absent"}`, () => {
  const f = fixture();
  if (existed) writeFileSync(f.catalog, "original catalog\n");
  const outputs = [{ file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" }];
  let injected = false;
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    renameSync: (from, to) => {
      if (to === f.catalog && !injected) {
        renameSync(from, to);
        writeFileSync(`${f.catalog}.foreign`, "foreign writer\n");
        renameSync(`${f.catalog}.foreign`, f.catalog);
        injected = true;
        return;
      }
      if (to === f.bundle) throw new Error("injected second-output failure");
      renameSync(from, to);
    },
  };
  throws(() => writeOutputs(f.root, outputs, racing), /destination changed/);
  ok(injected);
  equal(readFileSync(f.catalog, "utf8"), "foreign writer\n", "rollback leaves the other writer's bytes alone");
  if (existed) {
    const backup = join(dirname(f.catalog), `.catalog.json.old.${process.pid}`);
    equal(readFileSync(backup, "utf8"), "original catalog\n", "the prior bytes remain recoverable");
  }
});

test("an in-place edit to the second output is preserved and the first output is restored", () => {
  const f = stale();
  const outputs = [{ file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" }];
  let firstReplaced = false;
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    renameSync: (from, to) => {
      renameSync(from, to);
      if (to === f.catalog && !firstReplaced) {
        firstReplaced = true;
        writeFileSync(f.bundle, "foreign in-place edit\n");
      }
    },
  };
  throws(() => writeOutputs(f.root, outputs, racing), /refusing output changed during generation/);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n", "the first output was restored");
  equal(readFileSync(f.bundle, "utf8"), "foreign in-place edit\n", "the concurrent second-output edit was preserved");
});
if (posixModes) test("a concurrent mode change to the second output is preserved and the first output is restored", () => {
  const f = stale();
  chmodSync(f.catalog, 0o644);
  chmodSync(f.bundle, 0o644);
  let firstReplaced = false;
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    renameSync: (from, to) => {
      renameSync(from, to);
      if (to === f.catalog && !firstReplaced) {
        firstReplaced = true;
        chmodSync(f.bundle, 0o600);
      }
    },
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /refusing output changed during generation/);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n", "the first output was restored");
  equal(readFileSync(f.bundle, "utf8"), "stale bundle\n", "the second output bytes were preserved");
  equal(statSync(f.bundle).mode & 0o777, 0o600, "the second output mode was preserved");
});

if (posixModes) test("rollback preserves a concurrent mode change and retains the backup", () => {
  const f = stale();
  chmodSync(f.catalog, 0o644);
  chmodSync(f.bundle, 0o644);
  let firstReplaced = false;
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    renameSync: (from, to) => {
      if (to === f.catalog && !firstReplaced) {
        renameSync(from, to);
        chmodSync(to, 0o600);
        firstReplaced = true;
        return;
      }
      if (to === f.bundle) throw new Error("injected second-output failure");
      renameSync(from, to);
    },
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /preserving the prior bytes at/);
  equal(readFileSync(f.catalog, "utf8"), "new catalog\n", "rollback left the changed first output bytes untouched");
  equal(statSync(f.catalog).mode & 0o777, 0o600, "rollback left the changed first output mode untouched");
  equal(readFileSync(join(dirname(f.catalog), `.catalog.json.old.${process.pid}`), "utf8"), "stale catalog\n", "the prior bytes remain recoverable in the backup");
});

test("an edit made before its backup is copied is refused and nothing is replaced", () => {
  const f = stale();
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    readFileSync: (path, ...rest) => {
      if (path === f.bundle) writeFileSync(f.bundle, "edited before its backup\n");
      return readFileSync(path, ...rest);
    },
    rmSync: (...args) => rmSync(...args),
    renameSync: (...args) => renameSync(...args),
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /refusing output changed before its backup/);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n", "the first output was not replaced");
  equal(readFileSync(f.bundle, "utf8"), "edited before its backup\n", "the edit made before the copy was preserved");
  deepEqual(files(join(f.root, "content")).filter((entry) => entry.startsWith(".")), [], "no temporary files are left");
  deepEqual(files(dirname(f.bundle)), ["bundled-content.generated.ts"], "no temporary files are left beside the bundle");
});

test("a partial write after exclusive creation removes its own file", () => {
  const f = stale();
  let failed = false;
  const racing = {
    writeFileSync: (target, data, ...rest) => {
      if (typeof target === "number" && !failed) {
        failed = true;
        writeFileSync(target, "partial bytes");
        throw new Error("injected partial write failure");
      }
      return writeFileSync(target, data, ...rest);
    },
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /injected partial write failure/);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n", "nothing was replaced");
  deepEqual(files(join(f.root, "content")).filter((entry) => entry.startsWith(".")), [], "its own partial file was removed");
  deepEqual(files(dirname(f.bundle)), ["bundled-content.generated.ts"], "no partial file is left beside the bundle");
});

if (canReplaceOpenFile) test("a staged name swapped during its first write is preserved", () => {
  const f = stale();
  const freshCatalog = join(dirname(f.catalog), `.catalog.json.new.${process.pid}`);
  const foreign = join(dirname(f.catalog), "foreign-immediate");
  let swapped = false;
  const racing = {
    writeFileSync: (target, data, ...rest) => {
      if (typeof target === "number" && !swapped) {
        swapped = true;
        writeFileSync(foreign, "foreign immediate\n");
        renameSync(foreign, freshCatalog);
      }
      return writeFileSync(target, data, ...rest);
    },
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /refusing staged output changed/);
  equal(readFileSync(freshCatalog, "utf8"), "foreign immediate\n", "the file swapped before the first write was preserved");
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n", "the run replaced nothing");
});

test("a changed staged replacement is refused before it is published", () => {
  const f = stale();
  const freshCatalog = join(dirname(f.catalog), `.catalog.json.new.${process.pid}`);
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    afterStage: (path) => {
      if (path === join(dirname(f.bundle), `.bundled-content.generated.ts.old.${process.pid}`)) {
        writeFileSync(freshCatalog, "tampered replacement\n");
      }
    },
    rmSync: (...args) => rmSync(...args),
    renameSync: (...args) => renameSync(...args),
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /refusing staged output changed/);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n", "the tampered replacement was not published");
  equal(readFileSync(f.bundle, "utf8"), "stale bundle\n");
  deepEqual(files(join(f.root, "content")).filter((entry) => entry.startsWith(".")), [], "no temporary files are left");
  deepEqual(files(dirname(f.bundle)), ["bundled-content.generated.ts"], "no temporary files are left beside the bundle");
});

test("a staged file replaced by rename is preserved, not deleted", () => {
  const f = stale();
  const freshCatalog = join(dirname(f.catalog), `.catalog.json.new.${process.pid}`);
  const foreign = join(dirname(f.catalog), "foreign-stage");
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    afterStage: (path) => {
      if (path === join(dirname(f.bundle), `.bundled-content.generated.ts.old.${process.pid}`)) {
        writeFileSync(foreign, "foreign replacement\n");
        renameSync(foreign, freshCatalog);
      }
    },
    rmSync: (...args) => rmSync(...args),
    renameSync: (...args) => renameSync(...args),
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /refusing staged output changed/);
  equal(readFileSync(freshCatalog, "utf8"), "foreign replacement\n", "the writer's replacement was not deleted");
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n", "the run replaced nothing");
});

test("a file created at a consumed stage name survives a successful run", () => {
  const f = stale();
  const freshCatalog = join(dirname(f.catalog), `.catalog.json.new.${process.pid}`);
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    renameSync: (from, to) => {
      renameSync(from, to);
      if (to === f.catalog) writeFileSync(freshCatalog, "foreign at consumed name\n");
    },
  };
  writeOutputs(f.root, [{ file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" }], racing);
  equal(readFileSync(f.catalog, "utf8"), "new catalog\n");
  equal(readFileSync(f.bundle, "utf8"), "new bundle\n");
  equal(readFileSync(freshCatalog, "utf8"), "foreign at consumed name\n", "the file at the consumed name was left alone");
  deepEqual(files(join(f.root, "content")).filter((entry) => entry.endsWith(`.old.${process.pid}`)), [], "the backup was removed");
});

test("a changed backup is refused instead of being restored", () => {
  const f = stale();
  const backupCatalog = join(dirname(f.catalog), `.catalog.json.old.${process.pid}`);
  let replacedCatalog = false;
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    renameSync: (from, to) => {
      if (to === f.catalog && !replacedCatalog) {
        renameSync(from, to);
        replacedCatalog = true;
        return;
      }
      if (to === f.bundle) {
        writeFileSync(backupCatalog, "tampered backup\n");
        throw new Error("injected second-output failure");
      }
      renameSync(from, to);
    },
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /backup changed during generation/);
  equal(readFileSync(f.catalog, "utf8"), "new catalog\n", "the installed output was left untouched");
  equal(readFileSync(backupCatalog, "utf8"), "tampered backup\n", "the changed backup was retained");
});

test("an output ancestor replaced by a symlink before replacement is refused", () => {
  const f = stale();
  const bundleDir = dirname(f.bundle);
  const movedDir = join(f.root, "packages", "editor-model", "src-moved");
  let swapped = false;
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    afterStage: (path) => {
      if (path === join(dirname(f.bundle), `.bundled-content.generated.ts.old.${process.pid}`) && !swapped) {
        swapped = true;
        renameSync(bundleDir, movedDir);
        linkDirectory(movedDir, bundleDir);
      }
    },
    rmSync: (...args) => rmSync(...args),
    renameSync: (...args) => renameSync(...args),
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /refusing symlinked output path component/);
  ok(lstatSync(bundleDir).isSymbolicLink(), "the swapped directory remains a link");
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n", "the first output was restored");
  equal(readFileSync(join(movedDir, "bundled-content.generated.ts"), "utf8"), "stale bundle\n", "nothing was written through the link");
  ok(files(movedDir).some((entry) => entry.startsWith(".")), "temporary files behind the link were not removed through it");
});

test("rollback refuses to restore through a swapped output ancestor", () => {
  const f = stale();
  const contentDir = dirname(f.catalog);
  const movedContent = join(f.root, "content-moved");
  let replacedCatalog = false;
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    renameSync: (from, to) => {
      if (to === f.catalog && !replacedCatalog) {
        renameSync(from, to);
        replacedCatalog = true;
        return;
      }
      if (to === f.bundle) {
        renameSync(contentDir, movedContent);
        linkDirectory(movedContent, contentDir);
        throw new Error("injected second-output failure");
      }
      renameSync(from, to);
    },
  };
  throws(() => writeOutputs(f.root, [
    { file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" },
  ], racing), /refusing symlinked output path component/);
  ok(lstatSync(contentDir).isSymbolicLink(), "the swapped directory remains a link");
  equal(readFileSync(join(movedContent, "catalog.json"), "utf8"), "new catalog\n", "the installed output was not restored through the link");
  ok(files(movedContent).some((entry) => entry.startsWith(".catalog.json.old.")), "the prior bytes remain recoverable behind the link");
});

test("rollback refuses to overwrite an in-place edit to the staged file", () => {
  const f = fixture();
  const racing = {
    writeFileSync: (...args) => writeFileSync(...args),
    rmSync: (...args) => rmSync(...args),
    renameSync: (from, to) => {
      if (to === f.catalog) {
        renameSync(from, to);
        writeFileSync(to, "in-place foreign edit\n");
        return;
      }
      if (to === f.bundle) throw new Error("injected second-output failure");
      renameSync(from, to);
    },
  };
  throws(() => writeOutputs(f.root, [{ file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" }], racing), /destination changed/);
  equal(readFileSync(f.catalog, "utf8"), "in-place foreign edit\n");
});

test("lock initialization failure removes its own lock and a retry succeeds", () => {
  const path = join(scratch, "lock-retry");
  let fail = true;
  const ops = {
    openSync, closeSync, fstatSync, lstatSync, unlinkSync, readFileSync,
    writeFileSync: (...args) => {
      if (fail) {
        fail = false;
        throw new Error("injected lock initialization failure");
      }
      writeFileSync(...args);
    },
  };
  throws(() => acquireOutputLock(path, ops), /injected lock initialization failure/);
  equal(lstatSync(path, { throwIfNoEntry: false }), undefined, "failed initialization removed only its lock");
  const release = acquireOutputLock(path, ops);
  release();
  equal(lstatSync(path, { throwIfNoEntry: false }), undefined);
});

test("a failure while staging replaces nothing and a planted temporary file is left alone", () => {
  const f = stale();
  const planted = join(dirname(f.bundle), `.bundled-content.generated.ts.new.${process.pid}`);
  writeFileSync(planted, "someone else's file");
  throws(() => writeOutputs(f.root, [{ file: f.catalog, text: "new catalog\n" }, { file: f.bundle, text: "new bundle\n" }]), /EEXIST/);
  equal(readFileSync(f.catalog, "utf8"), "stale catalog\n");
  equal(readFileSync(f.bundle, "utf8"), "stale bundle\n");
  equal(readFileSync(planted, "utf8"), "someone else's file");
  deepEqual(files(join(f.root, "content")).filter((entry) => entry.startsWith(".")), []);
});
