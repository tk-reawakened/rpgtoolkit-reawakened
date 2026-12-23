import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { createWebFileSystem, readBoundedWebProjectFile } from "../src/filesystem.ts";

type FakeFile = { bytes: Uint8Array; denyWrite?: boolean; reportedSize?: number; streamFactory?: () => ReadableStream<Uint8Array>; beforeContents?: () => void; opened?: number };
type FakeNode = FakeDirectory | FakeFile;

class FakeDirectory {
  readonly kind = "directory";
  readonly children = new Map<string, FakeNode>();
  denyNewFileWrites = false;
  beforeFileCreate?: (name: string) => void | Promise<void>;
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeDirectory> {
    const existing = this.children.get(name);
    if (existing instanceof FakeDirectory) return existing;
    if (existing) throw new DOMException("Not a directory", "TypeMismatchError");
    if (!options?.create) throw new DOMException("Not found", "NotFoundError");
    const child = new FakeDirectory();
    this.children.set(name, child);
    return child;
  }
  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FileSystemFileHandle> {
    let existing = this.children.get(name);
    if (!existing && options?.create) {
      await this.beforeFileCreate?.(name);
      existing = this.children.get(name);
    }
    if (existing instanceof FakeDirectory) throw new DOMException("Is a directory", "TypeMismatchError");
    if (!existing && !options?.create) throw new DOMException("Not found", "NotFoundError");
    const denyNewFileWrite = !existing && this.denyNewFileWrites;
    const file = existing ?? { bytes: new Uint8Array() };
    this.children.set(name, file);
    return {
      getFile: async () => (file.opened = (file.opened ?? 0) + 1, {
        size: file.reportedSize ?? file.bytes.length,
        lastModified: 1,
        arrayBuffer: async () => { file.beforeContents?.(); return file.bytes.slice().buffer; },
        stream: () => file.streamFactory?.() ?? new ReadableStream<Uint8Array>({
          start(controller) { controller.enqueue(file.bytes.slice()); controller.close(); },
        }),
        slice: (start = 0, end = file.bytes.length) => ({ arrayBuffer: async () => { file.beforeContents?.(); return file.bytes.slice(start, end).buffer; } }) as Blob,
      } as File),
      createWritable: async () => {
        if (file.denyWrite || denyNewFileWrite) throw new DOMException("Permission denied", "NotAllowedError");
        let staged = new Uint8Array();
        return { write: async (bytes: ArrayBuffer) => { staged = new Uint8Array(bytes.slice(0)); }, close: async () => { file.bytes = staged; }, abort: async () => undefined } as FileSystemWritableFileStream;
      },
    } as FileSystemFileHandle;
  }
  async *entries(): AsyncIterableIterator<[string, FileSystemHandle]> {
    for (const [name, child] of this.children) yield [name, child instanceof FakeDirectory ? { kind: "directory" } as FileSystemDirectoryHandle : { kind: "file" } as FileSystemFileHandle];
  }
  async removeEntry(name: string): Promise<void> {
    if (!this.children.delete(name)) throw new DOMException("Not found", "NotFoundError");
  }
}

function fixture() {
  const root = new FakeDirectory();
  root.children.set("game.gam", { bytes: new Uint8Array([1, 2, 3]) });
  return { root, fs: createWebFileSystem(root as unknown as FileSystemDirectoryHandle, "project") };
}

test("web filesystem obeys project-relative path, file operation and unsupported-operation contracts", async () => {
  const { fs } = fixture();
  const listing = await fs.list("");
  ok(listing.ok);
  deepEqual(listing.value, [{ name: "game.gam", kind: "file" }]);
  const root = await fs.stat("");
  ok(root.ok);
  equal(root.value.kind, "directory");
  for (const path of ["../game.gam", "/game.gam", "Main\\game.gam", "Main//game.gam"]) {
    const result = await fs.read(path);
    ok(!result.ok && result.error.code === "invalid-path", path);
  }
  const written = await fs.write("Main/sub.gam", new Uint8Array([4, 5]));
  ok(written.ok);
  const nested = await fs.read("Main/sub.gam");
  ok(nested.ok);
  deepEqual([...nested.value], [4, 5]);
  const renamed = await fs.rename("game.gam", "copy.gam");
  ok(!renamed.ok && renamed.error.code === "unavailable");
  const watched = await fs.watch("", () => undefined);
  ok(!watched.ok && watched.error.code === "unavailable");
});
test("web project bounded reads enforce actual bytes, snapshot length and zero/exact limits", async () => {
  const { root, fs } = fixture();
  const signal = new AbortController().signal;
  const exact = await fs.readProjectBounded("project", "game.gam", 3, signal);
  ok(exact.ok);
  deepEqual([...exact.value], [1, 2, 3]);
  const emptyFile = { bytes: new Uint8Array() };
  root.children.set("empty.bin", emptyFile);
  const empty = await fs.readProjectBounded("project", "empty.bin", 0, signal);
  ok(empty.ok);
  deepEqual([...empty.value], []);
  deepEqual([...await readBoundedWebProjectFile(root as unknown as FileSystemDirectoryHandle, "empty.bin", 0, signal)], []);
  const zero = await fs.readProjectBounded("project", "game.gam", 0, signal);
  ok(!zero.ok);

  const file = root.children.get("game.gam");
  if (!file || file instanceof FakeDirectory) throw new Error("fixture file missing");
  file.reportedSize = 2;
  file.bytes = new Uint8Array([1, 2, 3, 4]);
  await rejects(readBoundedWebProjectFile(root as unknown as FileSystemDirectoryHandle, "game.gam", 3, signal), /exceeded the 3-byte bounded read limit/);
  file.reportedSize = 4;
  file.bytes = new Uint8Array([1, 2, 3]);
  await rejects(readBoundedWebProjectFile(root as unknown as FileSystemDirectoryHandle, "game.gam", 4, signal), /changed or was truncated/);
});

test("web project bounded reads cancel blocked reads and release listeners and locks", async () => {
  const { root, fs } = fixture();
  let cancelled = false;
  let aborted = false;
  let stream: ReadableStream<Uint8Array> | undefined;
  let markReadStarted = (): void => undefined;
  let stopRead: (() => void) | undefined;
  const readStarted = new Promise<void>((resolve) => { markReadStarted = resolve; });
  const listeners = new Set<() => void>();
  const signal = {
    get aborted() { return aborted; },
    addEventListener(_type: "abort", listener: () => void) { listeners.add(listener); },
    removeEventListener(_type: "abort", listener: () => void) { listeners.delete(listener); },
  };
  const file = root.children.get("game.gam");
  if (!file || file instanceof FakeDirectory) throw new Error("fixture file missing");
  file.streamFactory = () => stream = new ReadableStream<Uint8Array>({
    pull() {
      markReadStarted();
      return new Promise<void>((resolve) => { stopRead = resolve; });
    },
    cancel() {
      cancelled = true;
      stopRead?.();
    },
  });
  const pending = fs.readProjectBounded("project", "game.gam", 3, signal);
  await readStarted;
  equal(listeners.size, 1);
  aborted = true;
  for (const listener of listeners) listener();
  equal(cancelled, true);
  const result = await pending;
  ok(!result.ok);
  equal(listeners.size, 0);
  if (!stream) throw new Error("stream fixture missing");
  equal(stream.locked, false);
});

test("web project bounded reads reject pre-abort, wrong project and invalid path", async () => {
  const { root, fs } = fixture();
  let fileLookups = 0;
  const getFileHandle = root.getFileHandle.bind(root);
  root.getFileHandle = async (name, options) => {
    fileLookups += 1;
    return getFileHandle(name, options);
  };
  const controller = new AbortController();
  controller.abort();
  const preAborted = await fs.readProjectBounded("project", "game.gam", 3, controller.signal);
  ok(!preAborted.ok);
  equal(preAborted.error.code, "io-error");
  equal(fileLookups, 0);
  const wrongProject = await fs.readProjectBounded("other", "game.gam", 3, new AbortController().signal);
  ok(!wrongProject.ok);
  equal(wrongProject.error.code, "unavailable");
  const invalidPath = await fs.readProjectBounded("project", "../game.gam", 3, new AbortController().signal);
  ok(!invalidPath.ok);
  equal(invalidPath.error.code, "invalid-path");
  equal(fileLookups, 0);
});

test("web filesystem reads a bounded file prefix", async () => {
  const { fs } = fixture();
  const prefix = await fs.readPrefix?.("game.gam", 2);
  ok(prefix?.ok);
  deepEqual([...prefix.value], [1, 2]);
  const invalid = await fs.readPrefix?.("../game.gam", 2);
  ok(invalid !== undefined && !invalid.ok && invalid.error.code === "invalid-path");
});


test("a file replaced by a save while it is read is opened again, and is never reported as missing (#5337)", async () => {
  for (const name of ["NotFoundError", "NotReadableError"]) {
    const { root, fs } = fixture();
    const file = root.children.get("game.gam") as FakeFile;
    /** The next `count` reads of the contents meet a save that has just written `bytes`. */
    const replaceDuring = (count: number, bytes: readonly number[]): void => {
      file.opened = 0;
      let left = count;
      file.beforeContents = () => { if (left > 0) { left -= 1; file.bytes = new Uint8Array(bytes); throw new DOMException("replaced", name); } };
      file.streamFactory = () => new ReadableStream<Uint8Array>({
        start(controller) {
          try { file.beforeContents!(); controller.enqueue(file.bytes.slice()); controller.close(); } catch (error) { controller.error(error); }
        },
      });
    };
    const reads = [
      ["read", () => fs.read("game.gam"), [4, 5, 6]],
      ["readPrefix", () => fs.readPrefix!("game.gam", 2), [4, 5]],
      ["readBounded", () => fs.readProjectBounded("project", "game.gam", 3, new AbortController().signal), [4, 5, 6]],
    ] as const;
    for (const [label, read, expected] of reads) {
      replaceDuring(4, [4, 5, 6]);
      const result = await read();
      ok(result.ok, `${label} after ${name}`);
      deepEqual([...result.value], expected, `${label} gives the saved contents`);
      equal(file.opened, 5);

      replaceDuring(Number.POSITIVE_INFINITY, [7]);
      const refused = await read();
      ok(!refused.ok);
      equal(refused.error.code, "io-error", `${label}: the file exists, so it is not "not found"`);
      equal(file.opened, 5, "the attempts are limited");
    }
    root.children.delete("game.gam");
    const missing = await fs.read("game.gam");
    ok(!missing.ok && missing.error.code === "not-found", "a missing file is reported at once");
  }
});

test("web filesystem distinguishes a final directory from a non-directory parent during file access", async () => {
  const { root, fs } = fixture();
  root.children.set("folder", new FakeDirectory());
  for (const result of [await fs.read("folder"), await fs.write("folder", new Uint8Array([1]))]) {
    ok(!result.ok);
    equal(result.error.code, "is-a-directory");
  }
  for (const result of [await fs.read("game.gam/child"), await fs.write("game.gam/child", new Uint8Array([1]))]) {
    ok(!result.ok);
    equal(result.error.code, "not-a-directory");
  }
});

test("web filesystem reports a refused durable write and preserves the prior bytes", async () => {
  const { root, fs } = fixture();
  const file = root.children.get("game.gam");
  if (!file || file instanceof FakeDirectory) throw new Error("fixture file missing");
  file.denyWrite = true;
  const result = await fs.write("game.gam", new Uint8Array([9, 9]));
  ok(!result.ok);
  equal(result.error.code, "permission-denied");
  deepEqual([...file.bytes], [1, 2, 3]);
});
test("web filesystem keeps a refused new destination because it cannot prove ownership", async () => {
  const { root, fs } = fixture();
  const boards = await root.getDirectoryHandle("Boards", { create: true });
  boards.denyNewFileWrites = true;
  const result = await fs.write("Boards/failed.brd", new Uint8Array([9, 9]));
  ok(!result.ok);
  equal(result.error.code, "permission-denied");
  ok(result.error.message.includes("cannot prove that this write created it"));
  const file = boards.children.get("failed.brd");
  ok(file !== undefined && !(file instanceof FakeDirectory));
  deepEqual([...file.bytes], []);
});

test("web filesystem never deletes a file another writer creates before the failed destination handle returns", async () => {
  const { root, fs } = fixture();
  root.beforeFileCreate = (name) => {
    if (name === "raced.brd") root.children.set(name, { bytes: new Uint8Array([4, 5, 6]), denyWrite: true });
  };
  const result = await fs.write("raced.brd", new Uint8Array([9, 9]));
  ok(!result.ok);
  equal(result.error.code, "permission-denied");
  ok(result.error.message.includes("another writer's file"));
  const file = root.children.get("raced.brd");
  ok(file !== undefined && !(file instanceof FakeDirectory));
  deepEqual([...file.bytes], [4, 5, 6]);
});

test("web createFolder makes an empty folder and its parents, accepts an existing folder, and refuses a file in the way", async () => {
  const { root, fs } = fixture();
  ok((await fs.createFolder("Boards")).ok);
  ok((await fs.createFolder("Game/Boards/old")).ok, "missing parents are made");
  ok((await fs.createFolder("Boards")).ok, "an existing folder is not an error");
  const listed = await fs.list("Boards");
  ok(listed.ok);
  deepEqual(listed.value, [], "the folder is empty");
  ok(root.children.get("Game") instanceof FakeDirectory);
  const onFile = await fs.createFolder("game.gam");
  ok(!onFile.ok && onFile.error.code === "not-a-directory");
  const belowFile = await fs.createFolder("game.gam/inside");
  ok(!belowFile.ok && belowFile.error.code === "not-a-directory");
  for (const path of ["", "../x", "/x", "a\\b", "a//b"]) {
    const invalid = await fs.createFolder(path);
    ok(!invalid.ok && invalid.error.code === "invalid-path", `"${path}"`);
  }
});

/** A folder handle that, like a browser's, names a path: it answers for whatever is at that path now. */
function pathHandle(root: FakeDirectory, parts: readonly string[], counts: { lookups: number }): FileSystemDirectoryHandle {
  const here = async (): Promise<FakeDirectory> => {
    let at = root;
    for (const part of parts) at = await at.getDirectoryHandle(part);
    return at;
  };
  return {
    kind: "directory",
    getDirectoryHandle: async (name: string, options?: { create?: boolean }) => {
      counts.lookups += 1;
      await (await here()).getDirectoryHandle(name, options);
      return pathHandle(root, [...parts, name], counts);
    },
    getFileHandle: async (name: string, options?: { create?: boolean }) => await (await here()).getFileHandle(name, options),
    entries: async function* () { yield* (await here()).entries(); },
    removeEntry: async (name: string) => { await (await here()).removeEntry(name); },
  } as unknown as FileSystemDirectoryHandle;
}

test("a folder already reached is not looked up from the root again", async () => {
  const counts = { lookups: 0 };
  const fs = createWebFileSystem(pathHandle(new FakeDirectory(), [], counts), "project");
  ok((await fs.write("A/B/C/first.bin", new Uint8Array([1]))).ok);
  counts.lookups = 0;
  for (let index = 0; index < 10; index += 1) {
    ok((await fs.read("A/B/C/first.bin")).ok);
    ok((await fs.stat("A/B/C/first.bin")).ok);
    ok((await fs.list("A/B/C")).ok);
  }
  equal(counts.lookups, 0, "reading, checking and listing in a known folder look nothing up");
  ok((await fs.write("A/B/C/second.bin", new Uint8Array([2]))).ok);
  equal(counts.lookups, 1, "making a file asks for its folder once, not for every folder above it");
});

test("a folder that another program removes or makes again is seen as it is now", async () => {
  const root = new FakeDirectory();
  const fs = createWebFileSystem(pathHandle(root, [], { lookups: 0 }), "project");
  ok((await fs.write("A/B/old.bin", new Uint8Array([1]))).ok);
  await root.removeEntry("A");
  for (const result of [await fs.read("A/B/old.bin"), await fs.list("A/B"), await fs.stat("A/B/old.bin")]) {
    ok(!result.ok && result.error.code === "not-found");
  }
  ok((await fs.createFolder("A/B")).ok);
  ok((await root.getDirectoryHandle("A")).children.has("B"), "the removed folders are really made again");
  await root.removeEntry("A");
  ok((await fs.write("A/B/new.bin", new Uint8Array([2]))).ok);
  const names = await fs.list("A/B");
  ok(names.ok);
  deepEqual(names.value.map((entry) => entry.name), ["new.bin"]);
  ok((await fs.delete("A")).ok);
  const gone = await fs.list("A/B");
  ok(!gone.ok && gone.error.code === "not-found");
});

/** The folder at `path` keeps failing with `name` through the handles made until now; handles made later work. */
function staleHandles(root: FakeDirectory, counts: { lookups: number }) {
  let age = 0;
  let broken: { readonly before: number; readonly name: string } | null = null;
  const wrap = (handle: FileSystemDirectoryHandle, made: number, top: boolean): FileSystemDirectoryHandle => {
    const check = (): void => { if (!top && broken !== null && made < broken.before) throw new DOMException("The handle is stale", broken.name); };
    return {
      kind: "directory",
      getDirectoryHandle: async (name: string, options?: { create?: boolean }) => { check(); return wrap(await handle.getDirectoryHandle(name, options), age, false); },
      getFileHandle: async (name: string, options?: { create?: boolean }) => { check(); return await handle.getFileHandle(name, options); },
      entries: async function* () { check(); yield* (handle as unknown as FakeDirectory).entries(); },
    } as unknown as FileSystemDirectoryHandle;
  };
  return {
    root: wrap(pathHandle(root, [], counts), 0, true),
    breakAll: (name: string): void => { age += 1; broken = { before: age, name }; },
  };
}

test("a kept folder handle that stops working is replaced by a new one from the root (#5339)", async () => {
  for (const name of ["InvalidStateError", "NotReadableError", "NotFoundError"]) {
    const counts = { lookups: 0 };
    const stale = staleHandles(new FakeDirectory(), counts);
    const fs = createWebFileSystem(stale.root, "project");
    ok((await fs.write("A/B/one.bin", new Uint8Array([1]))).ok);
    stale.breakAll(name);
    const listed = await fs.list("A/B");
    ok(listed.ok, name);
    deepEqual(listed.value, [{ name: "one.bin", kind: "file" }]);
    stale.breakAll(name);
    ok((await fs.createFolder("A/B/C")).ok, name);
  }
  // Only the folder above was reached before it stopped working, not the one that is listed.
  {
    const files = new FakeDirectory();
    await createWebFileSystem(files as unknown as FileSystemDirectoryHandle, "project").write("A/B/one.bin", new Uint8Array([1]));
    const counts = { lookups: 0 };
    const stale = staleHandles(files, counts);
    const fs = createWebFileSystem(stale.root, "project");
    ok((await fs.list("A")).ok);
    stale.breakAll("NotReadableError");
    const listed = await fs.list("A/B");
    ok(listed.ok, "under a stale folder");
    deepEqual(listed.value, [{ name: "one.bin", kind: "file" }]);
    // A folder that is really missing is looked for once more from the root, and then reported.
    counts.lookups = 0;
    const missing = await fs.list("A/none");
    ok(!missing.ok && missing.error.code === "not-found");
    equal(counts.lookups, 3);
  }
  // A refused permission is not a stale handle: it is reported at once.
  const counts = { lookups: 0 };
  const stale = staleHandles(new FakeDirectory(), counts);
  const fs = createWebFileSystem(stale.root, "project");
  ok((await fs.write("A/B/one.bin", new Uint8Array([1]))).ok);
  stale.breakAll("NotAllowedError");
  counts.lookups = 0;
  for (const result of [await fs.list("A/B"), await fs.createFolder("A/B/C")]) ok(!result.ok && result.error.code === "permission-denied");
  equal(counts.lookups, 0);
});

test("a kept folder whose path now holds a file is not reported as missing (#5339)", async () => {
  const root = new FakeDirectory();
  const handle = pathHandle(root, [], { lookups: 0 });
  // Browsers say "not found" for the entries of a folder handle whose path is a file by now.
  const lenient = (folder: FileSystemDirectoryHandle): FileSystemDirectoryHandle => ({
    ...folder,
    getDirectoryHandle: async (name: string, options?: { create?: boolean }) => lenient(await folder.getDirectoryHandle(name, options)),
    entries: async function* () {
      try { yield* (folder as unknown as FakeDirectory).entries(); }
      catch { throw new DOMException("Not found", "NotFoundError"); }
    },
  }) as unknown as FileSystemDirectoryHandle;
  const fs = createWebFileSystem(lenient(handle), "project");
  ok((await fs.write(".tkr-history/groups/one.json", new Uint8Array([1]))).ok);
  ok((await fs.list(".tkr-history/groups")).ok);
  (await root.getDirectoryHandle(".tkr-history")).children.set("groups", { bytes: new Uint8Array([1]) });
  const listed = await fs.list(".tkr-history/groups");
  ok(!listed.ok);
  equal(listed.error.code, "not-a-directory", "History says that it cannot be read instead of showing no versions");
});
