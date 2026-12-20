import git from "isomorphic-git";
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { createGitFileSystem, createGitScmService } from "../src/scm.ts";
import { platformError } from "../src/result.ts";
import { createMemoryPlatformServices } from "../src/testing.ts";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

test("Git status, read-only preview, staging, commit and log use the bound project", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/game.prg": bytes("old\n") } });
  const otherFolder = createMemoryPlatformServices({ files: { "Main/game.prg": bytes("not selected\n") } });
  const fs = createGitFileSystem(host.fs);
  await git.init({ fs, dir: "/", defaultBranch: "main" });
  await git.add({ fs, dir: "/", filepath: "Main/game.prg" });
  await git.commit({ fs, dir: "/", message: "initial", author: { name: "Toolkit", email: "toolkit@example.invalid" } });

  await host.fs.write("Main/game.prg", bytes("new\n"));
  await host.fs.write("Main/other.prg", bytes("leave unstaged\n"));
  const scm = createGitScmService(host.fs);
  await git.setConfig({ fs, dir: "/", path: "user.name", value: "Toolkit" });
  await git.setConfig({ fs, dir: "/", path: "user.email", value: "toolkit@example.invalid" });
  const status = await scm.status();
  if (!status.ok) throw new Error(status.error.message);
  deepEqual(status.value.map(({ path }) => path), ["Main/game.prg", "Main/other.prg"]);
  const preview = await scm.diff("Main/game.prg");
  if (!preview.ok) throw new Error(preview.error.message);
  equal(preview.value.binary, false);
  equal(new TextDecoder().decode(preview.value.before), "old\n");
  equal(new TextDecoder().decode(preview.value.after), "new\n");
  deepEqual([...(otherFolder.bytesOf("Main/game.prg") ?? [])], [...bytes("not selected\n")]);
  ok((await scm.stage("Main/game.prg")).ok);
  await host.fs.write("Main/game.prg", bytes("working tree after stage\n"));
  const split = await scm.diff("Main/game.prg");
  if (!split.ok) throw new Error(split.error.message);
  equal(new TextDecoder().decode(split.value.staged?.before ?? undefined), "old\n");
  equal(new TextDecoder().decode(split.value.staged?.after ?? undefined), "new\n");
  equal(new TextDecoder().decode(split.value.unstaged?.before ?? undefined), "new\n");
  equal(new TextDecoder().decode(split.value.unstaged?.after ?? undefined), "working tree after stage\n");
  ok((await scm.commit("only game")).ok);

  const commits = await scm.log();
  if (!commits.ok) throw new Error(commits.error.message);
  equal(commits.value.length, 2);
  equal(commits.value[0]!.message, "only game\n");
  const remaining = await scm.status();
  if (!remaining.ok) throw new Error(remaining.error.message);
  deepEqual(remaining.value.map(({ path }) => path), ["Main/game.prg", "Main/other.prg"]);
});

test("SCM status, diff and log wait behind a pending stage", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/game.prg": bytes("old\n") } });
  const fs = createGitFileSystem(host.fs);
  const repo = { fs, dir: "/" };
  await git.init({ ...repo, defaultBranch: "main" });
  await git.add({ ...repo, filepath: "Main/game.prg" });
  await git.commit({ ...repo, message: "initial", author: { name: "Toolkit", email: "toolkit@example.invalid" } });
  await host.fs.write("Main/game.prg", bytes("new\n"));

  let holdNextRead = false;
  let repoProbes = 0;
  let signalReadStarted!: () => void;
  const readStarted = new Promise<void>((resolve) => { signalReadStarted = resolve; });
  let releaseRead!: () => void;
  const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
  const project = {
    ...host.fs,
    async stat(path: string) {
      if (path === ".git") repoProbes += 1;
      return host.fs.stat(path);
    },
    async read(path: string) {
      if (holdNextRead && path === "Main/game.prg") {
        holdNextRead = false;
        signalReadStarted();
        await readGate;
      }
      return host.fs.read(path);
    },
  };
  const scm = createGitScmService(project);
  holdNextRead = true;
  const stagePromise = scm.stage("Main/game.prg");
  try {
    await readStarted;
    const probesDuringStage = repoProbes;
    const statusPromise = scm.status();
    const diffPromise = scm.diff("Main/game.prg");
    const logPromise = scm.log();
    await Promise.resolve();
    equal(repoProbes, probesDuringStage, "read operations queue behind stage rather than observe the old index");

    releaseRead();
    ok((await stagePromise).ok);
    const [status, diff, log] = await Promise.all([statusPromise, diffPromise, logPromise]);
    ok(status.ok);
    deepEqual(status.value, [{ path: "Main/game.prg", staged: true, unstaged: false }]);
    ok(diff.ok);
    equal(new TextDecoder().decode(diff.value.staged?.after ?? undefined), "new\n");
    ok(log.ok);
    equal(log.value.length, 1);
  } finally {
    releaseRead();
  }
});


test("mode-only changes appear in status and staging preserves the executable bit", async () => {
  const host = createMemoryPlatformServices({ files: { "tool.sh": bytes("#!/bin/sh\n") } });
  let executable = false;
  const project = {
    ...host.fs,
    stat: async (path: string) => {
      const result = await host.fs.stat(path);
      return result.ok && path === "tool.sh"
        ? { ...result, value: { ...result.value, executable } }
        : result;
    },
  };
  const fs = createGitFileSystem(project);
  const repo = { fs, dir: "/" };
  await git.init({ ...repo, defaultBranch: "main" });
  await git.add({ ...repo, filepath: "tool.sh" });
  await git.commit({ ...repo, message: "initial", author: { name: "Toolkit", email: "toolkit@example.invalid" } });
  const scm = createGitScmService(project);
  executable = true;

  const status = await scm.status();
  if (!status.ok) throw new Error(status.error.message);
  deepEqual(status.value, [{ path: "tool.sh", staged: false, unstaged: true }]);

  const preview = await scm.diff("tool.sh");
  if (!preview.ok) throw new Error(preview.error.message);
  deepEqual((preview.value.unstaged as { readonly mode?: { readonly before: number | null; readonly after: number | null } } | null)?.mode,
    { before: 0o100644, after: 0o100755 });

  ok((await scm.stage("tool.sh")).ok);
  const stagedStatus = await scm.status();
  ok(stagedStatus.ok);
  deepEqual(stagedStatus.value, [{ path: "tool.sh", staged: true, unstaged: false }]);
  const stagedPreview = await scm.diff("tool.sh");
  ok(stagedPreview.ok);
  deepEqual(stagedPreview.value.staged?.mode, { before: 0o100644, after: 0o100755 });
  deepEqual(stagedPreview.value.unstaged, null);
  const index = await project.read(".git/index");
  if (!index.ok) throw new Error(index.error.message);
  const view = new DataView(index.value.buffer, index.value.byteOffset, index.value.byteLength);
  let offset = 12;
  let mode: number | undefined;
  for (let entry = 0; entry < view.getUint32(8); entry += 1) {
    const entryMode = view.getUint32(offset + 24);
    const flags = view.getUint16(offset + 60);
    let cursor = offset + 62 + ((flags & 0x4000) === 0 ? 0 : 2);
    let end = cursor;
    while (end < index.value.byteLength && index.value[end] !== 0) end += 1;
    if (new TextDecoder().decode(index.value.subarray(cursor, end)) === "tool.sh") mode = entryMode;
    offset += Math.ceil((end - offset + 1) / 8) * 8;
  }
  equal(mode, 0o100755);
});

test("an unreported host executable mode preserves the index mode", async () => {
  const host = createMemoryPlatformServices({ files: { "tool.sh": bytes("#!/bin/sh\necho old\n") } });
  let executable: boolean | null = true;
  const project = {
    ...host.fs,
    stat: async (path: string) => {
      const result = await host.fs.stat(path);
      return result.ok && path === "tool.sh"
        ? { ...result, value: { ...result.value, executable } }
        : result;
    },
  };
  const fs = createGitFileSystem(project);
  const repo = { fs, dir: "/" };
  await git.init({ ...repo, defaultBranch: "main" });
  await git.add({ ...repo, filepath: "tool.sh" });
  await git.commit({ ...repo, message: "initial", author: { name: "Toolkit", email: "toolkit@example.invalid" } });
  const scm = createGitScmService(project);
  executable = null;

  const clean = await scm.status();
  if (!clean.ok) throw new Error(clean.error.message);
  deepEqual(clean.value, []);
  const cleanPreview = await scm.diff("tool.sh");
  if (!cleanPreview.ok) throw new Error(cleanPreview.error.message);
  equal(cleanPreview.value.unstaged, null);

  await host.fs.write("tool.sh", bytes("#!/bin/sh\necho new\n"));
  const changed = await scm.status();
  if (!changed.ok) throw new Error(changed.error.message);
  deepEqual(changed.value, [{ path: "tool.sh", staged: false, unstaged: true }]);
  ok((await scm.stage("tool.sh")).ok);

  const index = await project.read(".git/index");
  if (!index.ok) throw new Error(index.error.message);
  const view = new DataView(index.value.buffer, index.value.byteOffset, index.value.byteLength);
  let offset = 12;
  let mode: number | undefined;
  for (let entry = 0; entry < view.getUint32(8); entry += 1) {
    const entryMode = view.getUint32(offset + 24);
    const flags = view.getUint16(offset + 60);
    let cursor = offset + 62 + ((flags & 0x4000) === 0 ? 0 : 2);
    let end = cursor;
    while (end < index.value.byteLength && index.value[end] !== 0) end += 1;
    if (new TextDecoder().decode(index.value.subarray(cursor, end)) === "tool.sh") mode = entryMode;
    offset += Math.ceil((end - offset + 1) / 8) * 8;
  }
  equal(mode, 0o100755);
});

test("a tracked child under a replaced directory does not block status", async () => {
  const host = createMemoryPlatformServices({ files: { "folder/child.txt": bytes("old\n") } });
  const project = {
    ...host.fs,
    stat: async (path: string) => {
      if (path === "folder/child.txt") {
        const parent = await host.fs.stat("folder");
        if (parent.ok && parent.value.kind === "file") return platformError("not-a-directory", "folder is a file");
      }
      return host.fs.stat(path);
    },
  };
  const fs = createGitFileSystem(project);
  const repo = { fs, dir: "/" };
  await git.init({ ...repo, defaultBranch: "main" });
  await git.add({ ...repo, filepath: "folder/child.txt" });
  await git.commit({ ...repo, message: "initial", author: { name: "Toolkit", email: "toolkit@example.invalid" } });
  await git.setConfig({ ...repo, path: "user.name", value: "Toolkit" });
  await git.setConfig({ ...repo, path: "user.email", value: "toolkit@example.invalid" });

  await host.fs.delete("folder/child.txt");
  await host.fs.write("folder", bytes("replacement\n"));
  const scm = createGitScmService(project);
  const status = await scm.status();
  if (!status.ok) throw new Error(status.error.message);
  deepEqual(status.value.map(({ path }) => path), ["folder", "folder/child.txt"]);
  ok((await scm.stage("folder/child.txt")).ok);
  ok((await scm.stage("folder")).ok);
  const staged = await scm.status();
  if (!staged.ok) throw new Error(staged.error.message);
  deepEqual(staged.value, [
    { path: "folder", staged: true, unstaged: false },
    { path: "folder/child.txt", staged: true, unstaged: false },
  ]);
});

test("staging a replacement file before its tracked child removes the prefix collision", async () => {
  const host = createMemoryPlatformServices({ files: { "folder/child.txt": bytes("old\n") } });
  const project = {
    ...host.fs,
    stat: async (path: string) => {
      if (path === "folder/child.txt") {
        const parent = await host.fs.stat("folder");
        if (parent.ok && parent.value.kind === "file") return platformError("not-a-directory", "folder is a file");
      }
      return host.fs.stat(path);
    },
  };
  const fs = createGitFileSystem(project);
  const repo = { fs, dir: "/" };
  await git.init({ ...repo, defaultBranch: "main" });
  await git.add({ ...repo, filepath: "folder/child.txt" });
  await git.commit({ ...repo, message: "initial", author: { name: "Toolkit", email: "toolkit@example.invalid" } });
  await git.setConfig({ ...repo, path: "user.name", value: "Toolkit" });
  await git.setConfig({ ...repo, path: "user.email", value: "toolkit@example.invalid" });

  await host.fs.delete("folder/child.txt");
  await host.fs.write("folder", bytes("replacement\n"));
  const scm = createGitScmService(project);
  ok((await scm.stage("folder")).ok);
  ok((await scm.stage("folder/child.txt")).ok);
  const staged = await scm.status();
  if (!staged.ok) throw new Error(staged.error.message);
  deepEqual(staged.value, [
    { path: "folder", staged: true, unstaged: false },
    { path: "folder/child.txt", staged: true, unstaged: false },
  ]);
  const committed = await scm.commit("replace folder with file");
  if (!committed.ok) throw new Error(committed.error.message);
  const clean = await scm.status();
  if (!clean.ok) throw new Error(clean.error.message);
  deepEqual(clean.value, []);
});

test("commit refuses a prefix-colliding index left by failed replacement staging", async () => {
  const host = createMemoryPlatformServices({ files: { "folder/child.txt": bytes("tracked child\n") } });
  const fs = createGitFileSystem(host.fs);
  const repo = { fs, dir: "/" };
  await git.init({ ...repo, defaultBranch: "main" });
  await git.add({ ...repo, filepath: "folder/child.txt" });
  await git.commit({ ...repo, message: "initial", author: { name: "Toolkit", email: "toolkit@example.invalid" } });
  await git.setConfig({ ...repo, path: "user.name", value: "Toolkit" });
  await git.setConfig({ ...repo, path: "user.email", value: "toolkit@example.invalid" });

  await host.fs.delete("folder/child.txt");
  await host.fs.write("folder", bytes("replacement file\n"));
  const project = {
    ...host.fs,
    stat: async (path: string) => {
      if (path === "folder/child.txt") {
        const parent = await host.fs.stat("folder");
        if (parent.ok && parent.value.kind === "file") return platformError("not-a-directory", "folder is a file");
      }
      return host.fs.stat(path);
    },
  };
  const scm = createGitScmService(project);
  const updateIndex = git.updateIndex;
  git.updateIndex = async (options) => {
    if (options.filepath === "folder/child.txt" && options.remove === true) {
      throw Object.assign(new Error("injected index cleanup failure"), { code: "EACCES" });
    }
    return updateIndex(options);
  };

  let stage: Awaited<ReturnType<typeof scm.stage>>;
  try {
    stage = await scm.stage("folder");
  } finally {
    git.updateIndex = updateIndex;
  }
  ok(!stage.ok);
  const commit = await scm.commit("unsafe replacement");
  ok(!commit.ok);
  equal(commit.error.code, "invalid-request");
  ok(commit.error.message.includes("folder") && commit.error.message.includes("folder/child.txt"));
  const commits = await scm.log();
  ok(commits.ok);
  equal(commits.value.length, 1);
});

test("a plain folder reports SCM unavailable without changing files", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/game.prg": bytes("unchanged\n") } });
  const scm = createGitScmService(host.fs);
  const status = await scm.status();
  if (status.ok) throw new Error("A plain folder must not advertise Git status.");
  equal(status.error.code, "unavailable");
  deepEqual([...(host.bytesOf("Main/game.prg") ?? [])], [...bytes("unchanged\n")]);
});
