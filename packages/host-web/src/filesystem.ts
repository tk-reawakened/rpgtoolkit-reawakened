import type { DirectoryEntry, FileChange, FileStat, FileSystemService, ReadSignal } from "@tk-reawakened/platform-services";
import { bindProjectFileSystem, platformError, platformOk, type PlatformResult } from "@tk-reawakened/platform-services";

/** How many times a file is opened again when a save replaces it while it is being read. */
const READ_ATTEMPTS = 5;

/**
 * Read an existing file's contents. A `File` is a snapshot: when a save replaces the file before the snapshot has been
 * read, Chromium fails that read with "not found" or "not readable", although the file is there before and after (#5337).
 * The file is then opened again. A file that is really gone fails in `getFile`, which is never retried.
 */
async function readContents<T>(handle: FileSystemFileHandle, read: (source: File) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    const source = await handle.getFile();
    try {
      return await read(source);
    } catch (error) {
      if (!(error instanceof DOMException && (error.name === "NotFoundError" || error.name === "NotReadableError"))) throw error;
      // The file was just opened, so never report it as missing.
      if (attempt === READ_ATTEMPTS) throw new DOMException(`The file could not be read after ${READ_ATTEMPTS} tries. It may be changing, or in use by another program. ${error.message}`, "NotReadableError");
    }
  }
}

/** Read a project file through its stream, refusing oversized files before and during the read. */
export async function readBoundedWebProjectFile(root: FileSystemDirectoryHandle, path: string, maxBytes: number, signal?: ReadSignal): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error("The bounded project read limit must be a non-negative safe integer.");
  if (signal?.aborted) throw new Error(`Project read was cancelled: ${path}.`);
  const parts = path.split("/");
  if (!parts.length || parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))) {
    throw new Error(`Invalid project path: ${path}`);
  }
  let parent = root;
  for (const segment of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
  const handle = await parent.getFileHandle(parts.at(-1)!);
  return await readContents(handle, (file) => readBoundedFile(file, path, maxBytes, signal));
}

async function readBoundedFile(file: File, path: string, maxBytes: number, signal?: ReadSignal): Promise<Uint8Array> {
  if (signal?.aborted) throw new Error(`Project read was cancelled: ${path}.`);
  if (file.size > maxBytes) throw new Error(`Project file exceeds the ${maxBytes}-byte bounded read limit: ${path}.`);
  const reader = file.stream().getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let aborted = signal?.aborted ?? false;
  const cancelOnAbort = (): void => {
    aborted = true;
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", cancelOnAbort);
  try {
    if (signal?.aborted) cancelOnAbort();
    while (true) {
      if (aborted) throw new Error(`Project read was cancelled: ${path}.`);
      const next = await reader.read();
      if (aborted) throw new Error(`Project read was cancelled: ${path}.`);
      if (next.done) break;
      const chunk = next.value;
      if (chunk.byteLength > maxBytes - total) {
        void reader.cancel().catch(() => undefined);
        throw new Error(`Project file exceeded the ${maxBytes}-byte bounded read limit: ${path}.`);
      }
      total += chunk.byteLength;
      chunks.push(chunk);
    }
    if (total !== file.size) throw new Error(`Project file changed or was truncated while reading: ${path}.`);
  } finally {
    signal?.removeEventListener("abort", cancelOnAbort);
    reader.releaseLock();
  }
  if (chunks.length === 1) return chunks[0]!;
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}


/** File System Access-backed project storage. The root handle is never exposed outside this adapter. */
export function createWebFileSystem(root: FileSystemDirectoryHandle, projectId: string): FileSystemService {
  const valid = (path: string, allowRoot = false): string[] | null => {
    if (path === "" && allowRoot) return [];
    if (!path || path.startsWith("/") || path.includes("\\")) return null;
    const parts = path.split("/");
    return parts.some((part) => !part || part === "." || part === "..") ? null : parts;
  };
  const fail = (error: unknown, path: string): PlatformResult<never> => {
    const name = error instanceof DOMException ? error.name : "";
    const code = name === "NotFoundError" ? "not-found" : name === "IsADirectoryError" ? "is-a-directory" : name === "TypeMismatchError" ? "not-a-directory" : name === "NotAllowedError" || name === "SecurityError" ? "permission-denied" : "io-error";
    return platformError(code, `${path}: ${error instanceof Error ? error.message : String(error)}`);
  };
  /**
   * Folders already reached, by path. A handle names a path, not one folder on disk, so it still answers correctly after
   * the folder is removed ("not found") or made again. Walking from the root each time was most of the wait when a
   * project of several hundred files was created.
   */
  const reached = new Map<string, FileSystemDirectoryHandle>();
  const step = async (parent: FileSystemDirectoryHandle, parts: readonly string[], create: boolean): Promise<FileSystemDirectoryHandle> => {
    const handle = await parent.getDirectoryHandle(parts.at(-1)!, { create });
    reached.set(parts.join("/"), handle);
    return handle;
  };
  const dir = async (parts: readonly string[], create = false): Promise<FileSystemDirectoryHandle> => {
    if (parts.length === 0) return root;
    if (!create) return reached.get(parts.join("/")) ?? await step(await dir(parts.slice(0, -1)), parts, false);
    // Always ask for the last folder itself: another program may have removed it since it was reached.
    const parent = parts.length === 1 ? root : reached.get(parts.slice(0, -1).join("/"));
    if (parent !== undefined) {
      try { return await step(parent, parts, true); }
      catch (error) {
        if (parent === root || refused(error)) throw error;
        // The kept handle may be what no longer works, so the folders above are asked for again, up to the root.
      }
    }
    return await step(await dir(parts.slice(0, -1), true), parts, true);
  };
  /** What is in a folder. A kept handle can call a folder "not found" whose path now holds a file, so a failure is checked from the root. */
  const entriesOf = async (parts: readonly string[]): Promise<DirectoryEntry[]> => {
    // The folder that no longer works can be this one or any above it.
    const kept = parts.some((_, index) => reached.has(parts.slice(0, index + 1).join("/")));
    try {
      const result: DirectoryEntry[] = [];
      for await (const [name, entry] of (await dir(parts)).entries()) result.push({ name, kind: entry.kind });
      return result;
    } catch (error) {
      if (!kept || refused(error)) throw error;
      forget(parts.slice(0, 1));
      return await entriesOf(parts);
    }
  };
  const refused = (error: unknown): boolean => error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "SecurityError");
  const forget = (parts: readonly string[]): void => {
    const path = parts.join("/");
    for (const key of reached.keys()) if (key === path || key.startsWith(`${path}/`)) reached.delete(key);
  };
  const file = async (parts: readonly string[], create = false): Promise<FileSystemFileHandle> => {
    if (!parts.length) throw new DOMException("Project root is a directory", "TypeMismatchError");
    const parent = await dir(parts.slice(0, -1), create);
    try {
      return await parent.getFileHandle(parts[parts.length - 1]!, { create });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TypeMismatchError") {
        throw new DOMException(error.message, "IsADirectoryError");
      }
      throw error;
    }
  };
  const fs = bindProjectFileSystem(projectId, {
    async list(path) {
      const parts = valid(path, true); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`);
      try { return platformOk(await entriesOf(parts)); }
      catch (error) { return fail(error, path || "."); }
    },
    async read(path) {
      const parts = valid(path); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`);
      try { return platformOk(new Uint8Array(await readContents(await file(parts), (source) => source.arrayBuffer()))); }
      catch (error) { return fail(error, path); }
    },
    async readPrefix(path, maxBytes) {
      const parts = valid(path); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`);
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) return platformError("invalid-request", "Prefix length must be a non-negative safe integer.");
      try {
        return platformOk(new Uint8Array(await readContents(await file(parts), (source) => source.slice(0, maxBytes).arrayBuffer())));
      } catch (error) { return fail(error, path); }
    },
    async readBounded(path, maxBytes, signal) {
      if (!valid(path)) return platformError("invalid-path", `Invalid project path: ${path}`);
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) return platformError("invalid-request", "Bounded read limit must be a non-negative safe integer.");
      try { return platformOk(await readBoundedWebProjectFile(root, path, maxBytes, signal)); }
      catch (error) { return fail(error, path); }
    },

    async write(path, bytes) {
      const parts = valid(path); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`);
      let target: FileSystemFileHandle | undefined;
      let existed = false;
      try {
        target = await file(parts);
        existed = true;
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "NotFoundError")) return fail(error, path);
      }
      let writable: FileSystemWritableFileStream | undefined;
      try {
        target ??= await file(parts, true);
        writable = await target.createWritable({ keepExistingData: false });
        const buffer = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(buffer).set(bytes);
        await writable.write(buffer);
        await writable.close();
        return platformOk(undefined);
      } catch (error) {
        try { await writable?.abort(); } catch { /* Keep the original write error. */ }
        const failure = fail(error, path);
        if (existed || failure.ok) return failure;
        return platformError(failure.error.code, `${failure.error.message}. A destination may remain; this browser API cannot prove that this write created it, and removing it could delete another writer's file.`);
      }
    },
    async createFolder(path) {
      const parts = valid(path); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`);
      try { await dir(parts, true); return platformOk(undefined); }
      catch (error) { return fail(error, path); }
    },
    async stat(path) {
      const parts = valid(path, true); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`);
      try { if (!parts.length) return platformOk({ kind: "directory", size: 0, modifiedMs: 0, executable: false }); const target = await dir(parts.slice(0, -1)); try { const handle = await target.getFileHandle(parts.at(-1)!); const entry = await handle.getFile(); return platformOk({ kind: "file", size: entry.size, modifiedMs: entry.lastModified, executable: null }); } catch (error) { if (!(error instanceof DOMException) || error.name !== "TypeMismatchError") throw error; await target.getDirectoryHandle(parts.at(-1)!); return platformOk({ kind: "directory", size: 0, modifiedMs: 0, executable: false }); } }
      catch (error) { return fail(error, path || "."); }
    },
    async delete(path) { const parts = valid(path); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`); try { await (await dir(parts.slice(0, -1))).removeEntry(parts.at(-1)!, { recursive: true }); forget(parts); return platformOk(undefined); } catch (error) { return fail(error, path); } },
    async rename(from, to) { const source = valid(from); const target = valid(to); if (!source || !target) return platformError("invalid-path", `Invalid project path: ${!source ? from : to}`); return platformError("unavailable", "File System Access does not provide a portable atomic rename."); },
    async watch(_path, _onChange) { return platformError("unavailable", "This browser cannot watch project changes."); },
  });
  return fs;
}
