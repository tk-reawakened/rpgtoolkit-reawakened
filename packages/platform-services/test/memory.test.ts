// The in-memory double of platform-services (AD-20, AD-22 `./testing`) behaves as a host's file system, project,
// settings and edit stream would, because every other package's tests lean on it.
import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { bindProjectFileSystem, type FileChange } from "../src/index.ts";
import { createMemoryPlatformServices } from "../src/testing.ts";

const bytes = (...values: number[]): Uint8Array => new Uint8Array(values);

test("project binding preserves prototype methods and their receiver", async () => {
  class Adapter {
    readonly delegate = createMemoryPlatformServices().fs;
    list(path: string) { return this.delegate.list(path); }
    read(path: string) { return this.delegate.read(path); }
    write(path: string, value: Uint8Array) { return this.delegate.write(path, value); }
    createFolder(path: string) { return this.delegate.createFolder(path); }
    stat(path: string) { return this.delegate.stat(path); }
    delete(path: string) { return this.delegate.delete(path); }
    rename(from: string, to: string) { return this.delegate.rename(from, to); }
    watch(path: string, callback: (event: FileChange) => void) { return this.delegate.watch(path, callback); }
  }
  const fs = bindProjectFileSystem("A", new Adapter());
  ok((await fs.write("file", bytes(4))).ok);
  const read = await fs.read("file");
  ok(read.ok);
  deepEqual(read.value, bytes(4));
  ok((await fs.list("")).ok);
});

test("memory bounded project reads enforce limits, cancellation and project binding without whole-read fallback", async () => {
  const host = createMemoryPlatformServices({ project: { id: "A", name: "A" }, files: { "data.bin": bytes(1, 2, 3), "empty.bin": bytes() } });
  const exact = await host.fs.readProjectBounded("A", "data.bin", 3, new AbortController().signal);
  ok(exact.ok);
  deepEqual([...exact.value], [1, 2, 3]);
  const zero = await host.fs.readProjectBounded("A", "empty.bin", 0, new AbortController().signal);
  ok(zero.ok);
  deepEqual([...zero.value], []);
  const overflow = await host.fs.readProjectBounded("A", "data.bin", 2, new AbortController().signal);
  ok(!overflow.ok);
  equal(overflow.error.code, "invalid-request");
  const cancelled = new AbortController();
  cancelled.abort();
  const aborted = await host.fs.readProjectBounded("A", "data.bin", 3, cancelled.signal);
  ok(!aborted.ok);
  const wrongProject = await host.fs.readProjectBounded("B", "data.bin", 3, new AbortController().signal);
  ok(!wrongProject.ok);
  equal(wrongProject.error.code, "unavailable");
  let wholeReadCalls = 0;
  const unsupported = bindProjectFileSystem("A", {
    ...host.fs,
    read(path) {
      wholeReadCalls += 1;
      return host.fs.read(path);
    },
  });
  const unavailable = await unsupported.readProjectBounded("A", "data.bin", 3, new AbortController().signal);
  ok(!unavailable.ok);
  ok(unavailable.error.message.includes("safe bounded project reads"));
  equal(unavailable.error.code, "unavailable");
  equal(wholeReadCalls, 0);
});


test("write, read, stat and list agree, and the caller's arrays are copies", async () => {
  const host = createMemoryPlatformServices();
  const input = bytes(1, 2, 3);
  const written = await host.fs.write("Main/game.gam", input);
  equal(written.ok, true);
  input[0] = 99;

  const read = await host.fs.read("Main/game.gam");
  ok(read.ok);
  deepEqual([...read.value], [1, 2, 3], "a later change to the input must not reach the stored file");
  read.value[1] = 99;
  deepEqual([...(host.bytesOf("Main/game.gam") ?? [])], [1, 2, 3], "a change to the read bytes must not reach the file");

  const stat = await host.fs.stat("Main/game.gam");
  ok(stat.ok);
  equal(stat.value.kind, "file");
  equal(stat.value.size, 3);

  const folder = await host.fs.list("Main");
  ok(folder.ok);
  deepEqual(folder.value, [{ name: "game.gam", kind: "file" }]);
  const root = await host.fs.list("");
  ok(root.ok);
  deepEqual(root.value, [{ name: "Main", kind: "directory" }]);
  const dirStat = await host.fs.stat("Main");
  ok(dirStat.ok);
  equal(dirStat.value.kind, "directory");
});

test("paths compare ASCII-folded and keep the stored case (ADR 0022 D1.1)", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/Game.GAM": bytes(7) } });
  const read = await host.fs.read("main/game.gam");
  ok(read.ok, "a differently cased path names the same file");
  await host.fs.write("MAIN/GAME.gam", bytes(8));
  const listed = await host.fs.list("main");
  ok(listed.ok);
  deepEqual(listed.value, [{ name: "Game.GAM", kind: "file" }], "one file, under its first spelling");
  // U+212A KELVIN SIGN is not the ASCII letter k: the fold is not Unicode case folding.
  await host.fs.write("Main/Kit.gam", bytes(9));
  equal((await host.fs.read("main/KIT.GAM")).ok, true, "ASCII case differences fold");
  const kelvin = await host.fs.read("main/\u212Ait.gam");
  equal(kelvin.ok, false, "the Kelvin sign is not a k");
});

test("failures are values with a code: missing, wrong kind, invalid path, existing destination", async () => {
  const host = createMemoryPlatformServices({ files: { "a/b.txt": bytes(1), "a/c.txt": bytes(2) } });
  const code = async (result: Promise<{ readonly ok: boolean; readonly error?: { readonly code: string } }>) => {
    const settled = await result;
    return settled.ok ? "ok" : settled.error?.code;
  };
  equal(await code(host.fs.read("a/missing.txt")), "not-found");
  equal(await code(host.fs.read("a")), "is-a-directory");
  equal(await code(host.fs.list("a/b.txt")), "not-a-directory");
  equal(await code(host.fs.write("a", bytes(1))), "is-a-directory");
  for (const bad of ["", "/a", "a//b", "a/../b", "./a", "a\\b"]) {
    equal(await code(host.fs.read(bad)), "invalid-path", bad);
  }
  equal(await code(host.fs.rename("a/b.txt", "a/c.txt")), "already-exists");
  equal(await code(host.fs.delete("nope")), "not-found");
  deepEqual([...(host.bytesOf("a/c.txt") ?? [])], [2], "a refused rename changes nothing");
});

test("rename and delete move and remove files and folders", async () => {
  const host = createMemoryPlatformServices({ files: { "a/b.txt": bytes(1), "a/sub/c.txt": bytes(2) } });
  equal((await host.fs.rename("a", "z")).ok, true);
  equal(host.bytesOf("a/b.txt"), undefined);
  deepEqual([...(host.bytesOf("z/sub/c.txt") ?? [])], [2]);
  equal((await host.fs.delete("z/sub")).ok, true);
  equal(host.bytesOf("z/sub/c.txt"), undefined);
  deepEqual([...(host.bytesOf("z/b.txt") ?? [])], [1]);
});

test("watch reports changes below its path and stops when disposed", async () => {
  const host = createMemoryPlatformServices();
  const seen: FileChange[] = [];
  const watch = await host.fs.watch("Main", (change) => seen.push(change));
  ok(watch.ok);
  equal(host.watchCount(), 1);
  await host.fs.write("Main/a.gam", bytes(1));
  await host.fs.write("Main/a.gam", bytes(2));
  await host.fs.write("Other/b.gam", bytes(3));
  await host.fs.delete("Main/a.gam");
  deepEqual(seen, [
    { kind: "created", path: "Main/a.gam" },
    { kind: "changed", path: "Main/a.gam" },
    { kind: "deleted", path: "Main/a.gam" },
  ]);
  watch.value.dispose();
  equal(host.watchCount(), 0);
  await host.fs.write("Main/c.gam", bytes(4));
  equal(seen.length, 3, "a disposed watch hears nothing");
});

test("a host without the fileWatch capability answers unavailable", async () => {
  const host = createMemoryPlatformServices({ capabilities: ["folderWrite"] });
  equal(host.capabilities.has("fileWatch"), false);
  const watch = await host.fs.watch("", () => undefined);
  equal(watch.ok, false);
  if (!watch.ok) equal(watch.error.code, "unavailable");
});

test("failWrites makes writes fail and change nothing until it is cleared", async () => {
  const host = createMemoryPlatformServices({ files: { "m.gam": bytes(1) } });
  host.failWrites({ code: "permission-denied", message: "the folder is read-only" });
  const refused = await host.fs.write("m.gam", bytes(2));
  equal(refused.ok, false);
  if (!refused.ok) {
    equal(refused.error.code, "permission-denied");
    equal(refused.error.message, "the folder is read-only");
  }
  deepEqual([...(host.bytesOf("m.gam") ?? [])], [1]);
  equal((await host.fs.read("m.gam")).ok, true, "reads still work");
  host.failWrites(null);
  equal((await host.fs.write("m.gam", bytes(2))).ok, true);
  deepEqual([...(host.bytesOf("m.gam") ?? [])], [2]);
});

test("project, settings and the edit stream keep what they are given", async () => {
  const host = createMemoryPlatformServices({ project: { id: "p1", name: "Demo" } });
  const opened = await host.project.open();
  ok(opened.ok);
  deepEqual(opened.value, { id: "p1", name: "Demo" });
  const recent = await host.project.recent();
  ok(recent.ok);
  equal(recent.value.length, 1);

  const before = await host.settings.get("user", "editor.autosave");
  ok(before.ok);
  equal(before.value, null);
  await host.settings.set("user", "editor.autosave", true);
  const user = await host.settings.get("user", "editor.autosave");
  const project = await host.settings.get("project", "editor.autosave");
  ok(user.ok && project.ok);
  equal(user.value, true);
  equal(project.value, null, "layers are kept apart");
  await host.settings.set("user", "editor.autosave", null);
  const after = await host.settings.get("user", "editor.autosave");
  ok(after.ok);
  equal(after.value, null, "null resets the layer");

  host.document.edited({ document: "d", editId: "edit-1", label: "Set game title" });
  deepEqual(host.editedEvents, [{ document: "d", editId: "edit-1", label: "Set game title" }]);
});

test("a file cannot be written below another file, as on a real file system", async () => {
  const host = createMemoryPlatformServices({ files: { "a/b": bytes(1) } });
  const refused = await host.fs.write("a/b/c", bytes(2));
  equal(refused.ok, false);
  if (!refused.ok) equal(refused.error.code, "not-a-directory");
  deepEqual([...(host.bytesOf("a/b") ?? [])], [1], "the file is untouched");
  equal(host.bytesOf("a/b/c"), undefined);
  const deeper = await host.fs.write("A/B/c/d", bytes(3));
  equal(deeper.ok, false, "the ancestor is found whatever its case");
  const sibling = await host.fs.write("a/c", bytes(4));
  equal(sibling.ok, true, "a sibling of the file is fine");
});

test("a folder cannot be moved into itself, and a file cannot be moved below a file", async () => {
  const host = createMemoryPlatformServices({ files: { "a/b.txt": bytes(1), "f.txt": bytes(2) } });
  const into = await host.fs.rename("a", "a/sub");
  equal(into.ok, false);
  if (!into.ok) equal(into.error.code, "invalid-path");
  equal(host.bytesOf("a/sub/b.txt"), undefined);
  deepEqual([...(host.bytesOf("a/b.txt") ?? [])], [1], "a refused rename changes nothing");
  const below = await host.fs.rename("a/b.txt", "f.txt/b.txt");
  equal(below.ok, false);
  if (!below.ok) equal(below.error.code, "not-a-directory");
  equal((await host.fs.rename("a", "a2")).ok, true, "a sibling name still works");
  equal(host.bytesOf("a/b.txt"), undefined);
  deepEqual([...(host.bytesOf("a2/b.txt") ?? [])], [1]);
});

test("a case-only rename changes the stored case and keeps the content; a taken name still refuses", async () => {
  const host = createMemoryPlatformServices({
    files: { "Main/Game.gam": bytes(1), "Dir/x.txt": bytes(2), "Other/y.txt": bytes(3) },
  });
  const seen: FileChange[] = [];
  await host.fs.watch("", (change) => seen.push(change));
  equal((await host.fs.rename("Main/Game.gam", "Main/game.gam")).ok, true);
  const listed = await host.fs.list("Main");
  ok(listed.ok);
  deepEqual(listed.value, [{ name: "game.gam", kind: "file" }]);
  deepEqual([...(host.bytesOf("Main/GAME.gam") ?? [])], [1], "same file, content kept");
  equal((await host.fs.rename("Dir", "DIR")).ok, true, "a folder too");
  const root = await host.fs.list("");
  ok(root.ok);
  ok(root.value.some((entry) => entry.name === "DIR"), JSON.stringify(root.value));
  deepEqual([...(host.bytesOf("dir/x.txt") ?? [])], [2]);
  deepEqual(seen.slice(0, 2), [
    { kind: "deleted", path: "Main/Game.gam" },
    { kind: "created", path: "Main/game.gam" },
  ]);
  const taken = await host.fs.rename("Other/y.txt", "main/GAME.GAM");
  equal(taken.ok, false);
  if (!taken.ok) equal(taken.error.code, "already-exists");
});

test("pickFile answers in turn with copies of the bytes, and cancels when none is left (T-05)", async () => {
  const host = createMemoryPlatformServices();
  const bytes = new Uint8Array([1, 2, 3]);
  host.answerFilePicks({ name: "hero.png", bytes }, null);
  const first = await host.dialogs.pickFile?.({ title: "Choose a picture", extensions: [".png"] });
  deepEqual(first, { name: "hero.png", bytes: new Uint8Array([1, 2, 3]) });
  bytes[0] = 9;
  deepEqual(first?.bytes, new Uint8Array([1, 2, 3]), "the answer is a copy: the caller's array is not shared");
  equal(await host.dialogs.pickFile?.({ title: "Again", extensions: [] }), null, "an answer of null cancels");
  equal(await host.dialogs.pickFile?.({ title: "None left", extensions: [] }), null, "with none left a request is cancelled");
  deepEqual(host.filePickRequests.map((request) => request.title), ["Choose a picture", "Again", "None left"]);
});

test("shell.openExternal records an existing project file and refuses a missing or malformed path", async () => {
  const host = createMemoryPlatformServices({ files: { "Misc/readme.txt": new Uint8Array([1]) } });
  ok((await host.shell?.openExternal("Misc/readme.txt"))?.ok);
  const missing = await host.shell?.openExternal("Misc/none.txt");
  ok(missing !== undefined && !missing.ok);
  equal(missing.error.code, "not-found");
  const bad = await host.shell?.openExternal("../outside.txt");
  ok(bad !== undefined && !bad.ok);
  equal(bad.error.code, "invalid-path");
  deepEqual(host.openedExternally, ["Misc/readme.txt"]);
});

test("language.connect is present only with the capability, records what the client sends and plays the server", async () => {
  equal(createMemoryPlatformServices({}).language, undefined);
  const host = createMemoryPlatformServices({
    capabilities: ["languageServer"],
    onLanguageMessage: (message, session) => {
      if (message.method === "ping") session.push({ jsonrpc: "2.0", id: message.id as number, result: "pong" });
    },
  });
  const connected = await host.language!.connect({ project: { main: "Main/game.gam" } });
  ok(connected.ok);
  if (!connected.ok) return;
  const received: unknown[] = [];
  connected.value.onMessage((message) => received.push(message.result));
  connected.value.send({ jsonrpc: "2.0", id: 1, method: "ping" });
  deepEqual(host.languageSessions[0]!.sent, [{ jsonrpc: "2.0", id: 1, method: "ping" }]);
  deepEqual(host.languageSessions[0]!.options, { project: { main: "Main/game.gam" } });
  deepEqual(received, ["pong"]);
  equal(connected.value.uriOf("Prg/a.prg"), "file:///project/Prg/a.prg");
  const closed: string[] = [];
  connected.value.onClose((reason) => closed.push(reason.reason));
  host.languageSessions[0]!.stop("the server stopped");
  deepEqual(closed, ["server-stopped"]);
  connected.value.send({ jsonrpc: "2.0", id: 2, method: "ping" });
  equal(host.languageSessions[0]!.sent.length, 1);
  const late: string[] = [];
  connected.value.onClose((reason) => late.push(reason.message));
  deepEqual(late, ["the server stopped"]);
});

test("a refused language connection says so, and a disposed one is told it ended", async () => {
  const host = createMemoryPlatformServices({ capabilities: ["languageServer"] });
  host.failLanguage("the worker could not start");
  const refused = await host.language!.connect({ project: null });
  ok(!refused.ok);
  if (!refused.ok) equal(refused.error.code, "unavailable");
  host.failLanguage(null);
  const connected = await host.language!.connect({ project: null });
  ok(connected.ok);
  if (!connected.ok) return;
  const reasons: string[] = [];
  connected.value.onClose((closed) => reasons.push(closed.reason));
  connected.value.dispose();
  connected.value.dispose();
  deepEqual(reasons, ["disposed"]);
  equal(host.languageSessions.length, 1);
  equal(host.languageSessions[0]!.disposed(), true);
});

test("createFolder makes empty folders that list, stat, rename and delete like folders with files", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/game.gam": bytes(1) } });
  ok((await host.fs.createFolder("Game/Boards")).ok);
  ok((await host.fs.createFolder("game/BOARDS")).ok, "an existing folder, under another case, is fine");
  const root = await host.fs.list("");
  ok(root.ok);
  deepEqual(root.value.map((entry) => entry.name).sort(), ["Game", "Main"]);
  const inner = await host.fs.list("Game");
  ok(inner.ok);
  deepEqual(inner.value, [{ name: "Boards", kind: "directory" }]);
  const stat = await host.fs.stat("Game/Boards");
  ok(stat.ok);
  equal(stat.value.kind, "directory");
  const code = async (result: Promise<{ readonly ok: boolean; readonly error?: { readonly code: string } }>) => {
    const settled = await result;
    return settled.ok ? "ok" : settled.error?.code;
  };
  equal(await code(host.fs.createFolder("Main/game.gam")), "not-a-directory", "a file is not a folder");
  equal(await code(host.fs.createFolder("Main/game.gam/inside")), "not-a-directory", "nothing is made below a file");
  equal(await code(host.fs.createFolder("")), "invalid-path");
  ok((await host.fs.rename("Game/Boards", "Game/Maps")).ok);
  const renamed = await host.fs.list("Game");
  ok(renamed.ok);
  deepEqual(renamed.value, [{ name: "Maps", kind: "directory" }]);
  ok((await host.fs.delete("Game")).ok);
  equal(await code(host.fs.stat("Game")), "not-found");
  host.failWrites({ code: "io-error", message: "disk full" });
  equal(await code(host.fs.createFolder("Later")), "io-error", "a refused host refuses folders as it refuses files");
});

test("project-bound deletion stays on its accepted project and refuses later retired calls", async () => {
  const original = createMemoryPlatformServices({ files: { "created.tbm": bytes(1), "kept.tbm": bytes(2) } });
  const other = createMemoryPlatformServices({ files: { "created.tbm": bytes(3) } });
  let active = true;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  const fs = bindProjectFileSystem("original", { ...original.fs, delete: async (path) => { await wait; return original.fs.delete(path); } }, () => active);
  const pending = fs.deleteProject("original", "created.tbm");
  active = false; release();
  ok((await pending).ok); equal(original.bytesOf("created.tbm"), undefined); deepEqual(other.bytesOf("created.tbm"), bytes(3));
  equal((await fs.deleteProject("original", "kept.tbm")).ok, false);
  equal((await fs.listProject("original", "")).ok, false); equal((await fs.statProject("original", "kept.tbm")).ok, false);
  deepEqual(original.bytesOf("kept.tbm"), bytes(2));
});
