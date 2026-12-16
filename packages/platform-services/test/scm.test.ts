import git from "isomorphic-git";
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { createGitFileSystem, createGitScmService } from "../src/scm.ts";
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

test("a plain folder reports SCM unavailable without changing files", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/game.prg": bytes("unchanged\n") } });
  const scm = createGitScmService(host.fs);
  const status = await scm.status();
  if (status.ok) throw new Error("A plain folder must not advertise Git status.");
  equal(status.error.code, "unavailable");
  deepEqual([...(host.bytesOf("Main/game.prg") ?? [])], [...bytes("unchanged\n")]);
});
