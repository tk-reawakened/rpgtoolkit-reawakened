import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse, relative, sep } from "node:path";
import test, { type TestContext } from "node:test";

import { createGitScmService } from "@tk-reawakened/platform-services";

import { createProjectFiles, replaceFile } from "../src/project-files.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

/** A project folder beside a folder outside it, both removed after the test. */
async function project(t: TestContext) {
  const base = await realpath(await mkdtemp(join(tmpdir(), "tkr-project-files-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "project");
  const outside = join(base, "outside");
  await mkdir(root);
  await mkdir(outside);
  await writeFile(join(outside, "secret.txt"), "secret");
  return { files: await createProjectFiles(root), root, outside };
}

function code(result: { readonly ok: boolean; readonly error?: { readonly code: string } }): string {
  return result.ok ? "ok" : result.error!.code;
}

test("a file written into a new folder is read, listed and stated", async (t) => {
  const { files } = await project(t);
  assert.equal(code(await files.write("Main/game.gam", bytes("one"))), "ok");
  assert.equal(code(await files.write("Main/game.gam", bytes("two!"))), "ok");

  const read = await files.read("Main/game.gam");
  assert.ok(read.ok);
  assert.deepEqual(read.value, bytes("two!"));
  const listed = await files.list("Main");
  assert.ok(listed.ok);
  assert.deepEqual(listed.value, [{ name: "game.gam", kind: "file" }], "no temporary file is left behind");
  const stat = await files.stat("Main/game.gam");
  assert.ok(stat.ok && stat.value.size === 4 && stat.value.kind === "file");
  assert.equal(code(await files.readBounded("Main/game.gam", 3)), "io-error");
});

test("paths that are not project-relative are refused", async (t) => {
  const { files } = await project(t);
  for (const path of ["../outside/secret.txt", "/etc/hosts", "a/../b", "./a", "a//b", "a\\b", ""]) {
    assert.equal(code(await files.read(path)), "invalid-path", path);
    assert.equal(code(await files.write(path, bytes("x"))), "invalid-path", path);
    assert.equal(code(await files.delete(path)), "invalid-path", path);
  }
});

// A Windows junction needs no privilege, where a file link does, so the folder case runs on every system.
test("a folder link out of the project is not followed", async (t) => {
  const { files, root, outside } = await project(t);
  await symlink(outside, join(root, "out"), "junction");

  assert.equal(code(await files.read("out/secret.txt")), "permission-denied");
  assert.equal(code(await files.write("out/secret.txt", bytes("changed"))), "permission-denied");
  assert.equal(code(await files.write("out/new.txt", bytes("x"))), "permission-denied");
  assert.equal(code(await files.list("out")), "permission-denied");
  const stat = await files.stat("out");
  assert.ok(stat.ok && stat.value.kind === "link");

  // Deleting a link removes the link and leaves what it pointed at.
  assert.equal(code(await files.delete("out")), "ok");
  assert.equal(await readFile(join(outside, "secret.txt"), "utf8"), "secret");
  assert.deepEqual(await readdir(outside), ["secret.txt"]);
});

test("a file link out of the project is not followed", async (t) => {
  const { files, root, outside } = await project(t);
  try {
    await symlink(join(outside, "secret.txt"), join(root, "leaf"), "file");
  } catch (error) {
    // Only Windows may refuse, for want of a privilege, and then there is no such link to follow. The folder-link
    // test above covers it there.
    assert.equal(process.platform, "win32", String(error));
    return;
  }
  assert.equal(code(await files.read("leaf")), "permission-denied");
  assert.equal(code(await files.write("leaf", bytes("changed"))), "permission-denied");
  const target = await files.readLink!("leaf");
  assert.ok(target.ok);
  assert.equal(target.value.replaceAll("\\", "/"), join(outside, "secret.txt").replaceAll("\\", "/"));
  assert.equal(await readFile(join(outside, "secret.txt"), "utf8"), "secret");
});

test("SCM status and staging hash a symlink target without following it", async (t) => {
  const { files, root, outside } = await project(t);
  const link = join(root, "leaf");
  const nativeTarget = relative(root, join(outside, "secret.txt"));
  const target = process.platform === "win32" ? nativeTarget.replaceAll("/", "\\") : nativeTarget;
  try {
    await symlink(target, link, "file");
  } catch (error) {
    if (process.platform === "win32") return;
    throw error;
  }
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  const scm = createGitScmService(files, { symlinkTargetStyle: process.platform === "win32" ? "windows" : "posix" });

  const status = await scm.status();
  assert.ok(status.ok, status.ok ? "" : status.error.message);
  assert.deepEqual(status.value, [{ path: "leaf", staged: false, unstaged: true }]);

  const preview = await scm.diff("leaf");
  assert.ok(preview.ok, preview.ok ? "" : preview.error.message);
  assert.ok(preview.value.after);
  const previewTarget = new TextDecoder().decode(preview.value.after);

  const staged = await scm.stage("leaf");
  assert.ok(staged.ok, staged.ok ? "" : staged.error.message);
  const stagedTarget = execFileSync("git", ["show", ":leaf"], { cwd: root, encoding: "utf8" });
  assert.equal(target.replaceAll("\\", "/"), previewTarget, "preview uses Git's POSIX symlink bytes");
  assert.equal(previewTarget, stagedTarget, "previewed symlink bytes must equal the staged Git blob");
  assert.equal(stagedTarget.includes(String.fromCharCode(92)), false, "Git symlink blobs use POSIX separators");
  assert.equal(await readFile(join(outside, "secret.txt"), "utf8"), "secret");
});

test("a tracked POSIX link with a literal backslash stays readable and cannot block unrelated staging", async (t) => {
  if (process.platform === "win32") return;
  const { files, root } = await project(t);
  const link = join(root, "leaf");
  await symlink("../outside/secret.txt", link, "file");
  await writeFile(join(root, "notes.txt"), "before\n");
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  execFileSync("git", ["config", "user.name", "SCM proof"], { cwd: root });
  execFileSync("git", ["config", "user.email", "scm@example.invalid"], { cwd: root });
  execFileSync("git", ["config", "commit.gpgsign", "false"], { cwd: root });
  execFileSync("git", ["add", "leaf", "notes.txt"], { cwd: root });
  execFileSync("git", ["commit", "--quiet", "-m", "initial"], { cwd: root });

  const target = "../outside/secret\\name.txt";
  await rm(link);
  await symlink(target, link, "file");
  await writeFile(join(root, "notes.txt"), "after\n");
  const scm = createGitScmService(files, { symlinkTargetStyle: "posix" });

  const status = await scm.status();
  assert.ok(status.ok, status.ok ? "" : status.error.message);
  assert.deepEqual(status.value, [
    { path: "leaf", staged: false, unstaged: true },
    { path: "notes.txt", staged: false, unstaged: true },
  ]);

  const preview = await scm.diff("leaf");
  assert.ok(preview.ok, preview.ok ? "" : preview.error.message);
  assert.equal(new TextDecoder().decode(preview.value.after!), target);

  const stagedLink = await scm.stage("leaf");
  assert.ok(!stagedLink.ok);
  assert.equal(stagedLink.error.code, "unavailable");
  assert.match(stagedLink.error.message, /backslash/i);

  const stagedNotes = await scm.stage("notes.txt");
  assert.ok(stagedNotes.ok, stagedNotes.ok ? "" : stagedNotes.error.message);
  const committed = await scm.commit("update notes despite unsupported link");
  assert.ok(committed.ok, committed.ok ? "" : committed.error.message);
  assert.equal(execFileSync("git", ["show", "HEAD:notes.txt"], { cwd: root, encoding: "utf8" }), "after\n");
  assert.equal(execFileSync("git", ["show", "HEAD:leaf"], { cwd: root, encoding: "utf8" }), "../outside/secret.txt");
  const remaining = await scm.status();
  assert.ok(remaining.ok, remaining.ok ? "" : remaining.error.message);
  assert.deepEqual(remaining.value, [{ path: "leaf", staged: false, unstaged: true }]);
});

test("staging a directory replacement first removes indexed descendants", async (t) => {
  const { files, root } = await project(t);
  const nested = join(root, "nested");
  await mkdir(nested);
  await writeFile(join(nested, "child.txt"), "tracked child\n");
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  execFileSync("git", ["-C", root, "config", "user.name", "SCM proof"]);
  execFileSync("git", ["-C", root, "config", "user.email", "scm@example.invalid"]);
  execFileSync("git", ["-C", root, "config", "commit.gpgsign", "false"]);
  execFileSync("git", ["-C", root, "add", "nested/child.txt"]);
  execFileSync("git", ["-C", root, "commit", "--quiet", "-m", "initial"]);
  await rm(nested, { recursive: true });
  await writeFile(nested, "replacement file\n");

  const scm = createGitScmService(files);
  const status = await scm.status();
  assert.ok(status.ok, status.ok ? "" : status.error.message);
  const staged = await scm.stage("nested");
  assert.ok(staged.ok, staged.ok ? "" : staged.error.message);
  const commit = await scm.commit("directory replacement");
  assert.ok(commit.ok, commit.ok ? "" : commit.error.message);

  const tree = execFileSync("git", ["-C", root, "ls-tree", "-r", "--name-only", "HEAD"], { encoding: "utf8" }).trim().split("\n");
  assert.ok(tree.includes("nested"));
  assert.ok(!tree.includes("nested/child.txt"));
});

test("a saved file keeps its permissions", { concurrency: false }, async (t) => {
  const { files, root } = await project(t);
  await writeFile(join(root, "game.gam"), "before");
  await chmod(join(root, "game.gam"), 0o664);
  const before = (await stat(join(root, "game.gam"))).mode;
  assert.equal(code(await files.write("game.gam", bytes("after"))), "ok");
  assert.equal((await stat(join(root, "game.gam"))).mode, before);
});

test("a refused write keeps the previous bytes", async (t) => {
  const { files, root } = await project(t);
  await writeFile(join(root, "game.gam"), "before");
  await chmod(join(root, "game.gam"), 0o444);

  const result = await files.write("game.gam", bytes("after"));
  assert.equal(code(result), "permission-denied");
  assert.ok(!result.ok && !result.error.message.includes(root), "the message carries no host path");
  assert.equal(await readFile(join(root, "game.gam"), "utf8"), "before");
  assert.deepEqual(await readdir(root), ["game.gam"]);
  await chmod(join(root, "game.gam"), 0o644);
});

test("a save on Windows waits out another program's hold on the file", async () => {
  const run = async (platform: NodeJS.Platform, refusals: number, refusal: string) => {
    let attempts = 0;
    let waited = 0;
    const outcome = await replaceFile("from", "to", {
      platform,
      move: async () => {
        attempts += 1;
        if (attempts <= refusals) throw Object.assign(new Error(refusal), { code: refusal });
      },
      pause: async (ms) => { waited += ms; },
    }).then(() => "saved", (error: NodeJS.ErrnoException) => error.code);
    return { outcome, attempts, waited };
  };
  for (const refusal of ["EPERM", "EACCES", "EBUSY"]) {
    assert.deepEqual(await run("win32", 2, refusal), { outcome: "saved", attempts: 3, waited: 30 }, refusal);
  }
  assert.deepEqual(await run("win32", Infinity, "EPERM"), { outcome: "EPERM", attempts: 8, waited: 1580 }, "a lasting refusal is reported");
  assert.deepEqual(await run("win32", 1, "ENOSPC"), { outcome: "ENOSPC", attempts: 1, waited: 0 }, "another error is final");
  assert.deepEqual(await run("linux", 1, "EPERM"), { outcome: "EPERM", attempts: 1, waited: 0 }, "other systems do not retry");
});

test("rename does not replace an existing file", async (t) => {
  const { files } = await project(t);
  await files.write("a.txt", bytes("a"));
  await files.write("b.txt", bytes("b"));
  assert.equal(code(await files.rename("a.txt", "b.txt")), "already-exists");
  assert.equal(code(await files.rename("a.txt", "c.txt")), "ok");
  assert.equal(code(await files.read("a.txt")), "not-found");
});

test("a rename may change only the case of a name", async (t) => {
  const { files, root } = await project(t);
  await writeFile(join(root, "hero.png"), "x");
  assert.equal(code(await files.rename("hero.png", "Hero.png")), "ok");
  assert.deepEqual((await readdir(root)), ["Hero.png"]);
});

test("a chosen host path is a project path only inside the folder and through no link", async (t) => {
  const { files, root, outside } = await project(t);
  await mkdir(join(root, "Misc"));
  await symlink(outside, join(root, "out"), "junction");
  await symlink(root, join(outside, "door"), "junction");

  assert.equal(await files.relative(join(root, "Misc", "new.anm")), "Misc/new.anm");
  assert.equal(await files.relative(join(root, "not-yet", "new.anm")), "not-yet/new.anm");
  assert.equal(await files.relative(join(outside, "door", "Misc", "new.anm")), "Misc/new.anm", "a link above the folder is the user's own way in");
  assert.equal(await files.relative(join(outside, "new.anm")), null);
  assert.equal(await files.relative(join(root, "out", "new.anm")), null);
  assert.equal(await files.relative(root), null, "the folder itself names no file");
});

test("a project folder that is a drive or filesystem root still takes a chosen path", async (t) => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "tkr-project-root-")));
  t.after(() => rm(base, { recursive: true, force: true }));
  const { root } = parse(base);
  const files = await createProjectFiles(root);
  assert.equal(await files.relative(join(base, "new.anm")), relative(root, join(base, "new.anm")).split(sep).join("/"));
});
