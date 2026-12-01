import type { DirectoryEntry, FileChange, FileStat, FileSystemService } from "@tk-reawakened/platform-services";
import { bindProjectFileSystem, platformError, platformOk, type PlatformResult } from "@tk-reawakened/platform-services";

/** Read a project file through its stream, refusing oversized files before and during the read. */
export async function readBoundedWebProjectFile(root: FileSystemDirectoryHandle, path: string, maxBytes: number): Promise<Uint8Array> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error("The bounded project read limit must be a non-negative safe integer.");
  const parts = path.split("/");
  if (!parts.length || parts.some((part) => !part || part === "." || part === ".." || part.includes("\\"))) {
    throw new Error(`Invalid project path: ${path}`);
  }
  let parent = root;
  for (const segment of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(segment);
  const handle = await parent.getFileHandle(parts.at(-1)!);
  const file = await handle.getFile();
  if (file.size > maxBytes) throw new Error(`Project file exceeds the ${maxBytes}-byte bounded read limit: ${path}.`);
  const reader = file.stream().getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      if (next.value.byteLength > maxBytes - total) {
        await reader.cancel();
        throw new Error(`Project file exceeded the ${maxBytes}-byte bounded read limit: ${path}.`);
      }
      total += next.value.byteLength;
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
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
  const dir = async (parts: readonly string[], create = false): Promise<FileSystemDirectoryHandle> => {
    let handle = root;
    for (const part of parts) handle = await handle.getDirectoryHandle(part, { create });
    return handle;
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
      try { const result: DirectoryEntry[] = []; for await (const [name, entry] of (await dir(parts)).entries()) result.push({ name, kind: entry.kind }); return platformOk(result); }
      catch (error) { return fail(error, path || "."); }
    },
    async read(path) {
      const parts = valid(path); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`);
      try { const target = await file(parts); const source = await target.getFile(); return platformOk(new Uint8Array(await source.arrayBuffer())); }
      catch (error) { return fail(error, path); }
    },
    async readPrefix(path, maxBytes) {
      const parts = valid(path); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`);
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) return platformError("invalid-request", "Prefix length must be a non-negative safe integer.");
      try {
        const target = await file(parts);
        const source = await target.getFile();
        return platformOk(new Uint8Array(await source.slice(0, maxBytes).arrayBuffer()));
      } catch (error) { return fail(error, path); }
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
      try { if (!parts.length) return platformOk({ kind: "directory", size: 0, modifiedMs: 0 }); const target = await dir(parts.slice(0, -1)); try { const handle = await target.getFileHandle(parts.at(-1)!); const entry = await handle.getFile(); return platformOk({ kind: "file", size: entry.size, modifiedMs: entry.lastModified }); } catch (error) { if (!(error instanceof DOMException) || error.name !== "TypeMismatchError") throw error; await target.getDirectoryHandle(parts.at(-1)!); return platformOk({ kind: "directory", size: 0, modifiedMs: 0 }); } }
      catch (error) { return fail(error, path || "."); }
    },
    async delete(path) { const parts = valid(path); if (!parts) return platformError("invalid-path", `Invalid project path: ${path}`); try { await (await dir(parts.slice(0, -1))).removeEntry(parts.at(-1)!, { recursive: true }); return platformOk(undefined); } catch (error) { return fail(error, path); } },
    async rename(from, to) { const source = valid(from); const target = valid(to); if (!source || !target) return platformError("invalid-path", `Invalid project path: ${!source ? from : to}`); return platformError("unavailable", "File System Access does not provide a portable atomic rename."); },
    async watch(_path, _onChange) { return platformError("unavailable", "This browser cannot watch project changes."); },
  });
  return fs;
}
