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

test("a plain folder reports SCM unavailable without changing files", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/game.prg": bytes("unchanged\n") } });
  const scm = createGitScmService(host.fs);
  const status = await scm.status();
  if (status.ok) throw new Error("A plain folder must not advertise Git status.");
  equal(status.error.code, "unavailable");
  deepEqual([...(host.bytesOf("Main/game.prg") ?? [])], [...bytes("unchanged\n")]);
});
