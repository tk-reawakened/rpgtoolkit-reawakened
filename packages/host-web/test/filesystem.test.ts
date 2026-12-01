import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { createWebFileSystem, readBoundedWebProjectFile } from "../src/filesystem.ts";

type FakeFile = { bytes: Uint8Array; denyWrite?: boolean; reportedSize?: number };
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
      getFile: async () => ({
        size: file.reportedSize ?? file.bytes.length,
        lastModified: 1,
        arrayBuffer: async () => file.bytes.slice().buffer,
        stream: () => new ReadableStream<Uint8Array>({
          start(controller) { controller.enqueue(file.bytes.slice()); controller.close(); },
        }),
        slice: (start = 0, end = file.bytes.length) => ({ arrayBuffer: async () => file.bytes.slice(start, end).buffer }) as Blob,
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
test("web project bounded reads refuse oversized files and stream accepted contents", async () => {
  const { root } = fixture();
  const bytes = await readBoundedWebProjectFile(root as unknown as FileSystemDirectoryHandle, "game.gam", 3);
  deepEqual([...bytes], [1, 2, 3]);
  const file = root.children.get("game.gam");
  if (!file || file instanceof FakeDirectory) throw new Error("fixture file missing");
  file.reportedSize = 2;
  await rejects(readBoundedWebProjectFile(root as unknown as FileSystemDirectoryHandle, "game.gam", 2), /bounded read limit/);
});
test("web filesystem reads a bounded file prefix", async () => {
  const { fs } = fixture();
  const prefix = await fs.readPrefix?.("game.gam", 2);
  ok(prefix?.ok);
  deepEqual([...prefix.value], [1, 2]);
  const invalid = await fs.readPrefix?.("../game.gam", 2);
  ok(invalid !== undefined && !invalid.ok && invalid.error.code === "invalid-path");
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
