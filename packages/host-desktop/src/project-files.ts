// The editor's file system, in the main process, confined to one folder the user chose.
//
// Two rules keep a request inside that folder: a path is project-relative with no `.`, `..` or empty segment, and no
// segment that exists may be a link. Links are not followed at all, so none can lead out. A write goes to a temporary
// file first and is renamed over the target, so a failed save leaves the old bytes.

import { constants } from "node:fs";
import { access, lstat, mkdir, open, readdir, readlink, realpath, rename, rm, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { platformError, platformOk, type DirectoryEntry, type FileStat, type PlatformResult } from "@tk-reawakened/platform-services";

import { projectSegments } from "./security.ts";

export interface ProjectFiles {
  /** The folder, with every link in its own path resolved. */
  readonly root: string;
  list(path: string): Promise<PlatformResult<readonly DirectoryEntry[]>>;
  read(path: string): Promise<PlatformResult<Uint8Array>>;
  readLink(path: string): Promise<PlatformResult<string>>;
  readBounded(path: string, maxBytes: number): Promise<PlatformResult<Uint8Array>>;
  write(path: string, bytes: Uint8Array): Promise<PlatformResult<void>>;
  createFolder(path: string): Promise<PlatformResult<void>>;
  stat(path: string): Promise<PlatformResult<FileStat>>;
  delete(path: string): Promise<PlatformResult<void>>;
  rename(from: string, to: string): Promise<PlatformResult<void>>;
  /**
   * The project path of a host path the user chose, or `null` when it is outside the folder or reached through a link.
   * Links above the project folder are the user's own way to it and are resolved.
   */
  relative(hostPath: string): Promise<string | null>;
}

class Refusal extends Error {
  readonly code: "permission-denied" | "not-a-directory" | "is-a-directory" | "io-error";
  constructor(code: Refusal["code"], message: string) {
    super(message);
    this.code = code;
  }
}

function errno(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
}

/** Turn a host failure into the shared error shape. The message never carries a host-native path. */
function failure(error: unknown, path: string): PlatformResult<never> {
  const name = path === "" ? "The project folder" : path;
  if (error instanceof Refusal) return platformError(error.code, `${name}: ${error.message}`);
  const code = errno(error);
  if (code === "ENOENT") return platformError("not-found", `${name} does not exist.`);
  if (code === "EACCES" || code === "EPERM" || code === "EROFS" || code === "ELOOP") {
    return platformError("permission-denied", `${name}: the system refused the operation.`);
  }
  if (code === "ENOTDIR") return platformError("not-a-directory", `${name}: part of the path is not a folder.`);
  if (code === "EISDIR") return platformError("is-a-directory", `${name} is a folder.`);
  return platformError("io-error", `${name}: the operation failed${code === "" ? "." : ` (${code}).`}`);
}

const invalid = (path: string): PlatformResult<never> => platformError("invalid-path", `Invalid project path: ${path}`);

/** What Windows answers while another program has a file open: a virus scanner, the search indexer, a second editor. */
const IN_USE: ReadonlySet<string> = new Set(["EACCES", "EPERM", "EBUSY"]);
/** The waits between attempts, in milliseconds: about 1.6 s in all, then the save reports the refusal. */
const REPLACE_WAITS_MS: readonly number[] = [10, 20, 50, 100, 200, 400, 800];

export interface ReplaceFileOptions {
  readonly platform?: NodeJS.Platform;
  readonly move?: (from: string, to: string) => Promise<void>;
  readonly pause?: (ms: number) => Promise<unknown>;
}

/**
 * Rename a finished temporary file over the file it replaces. Windows refuses that while another program has either file
 * open, which usually lasts a moment, so there it is tried again for a short, fixed time. Other systems allow it, so a
 * refusal there is final, as is any other error.
 */
export async function replaceFile(temporary: string, target: string, options: ReplaceFileOptions = {}): Promise<void> {
  const move = options.move ?? rename;
  const pause = options.pause ?? delay;
  const waits = (options.platform ?? process.platform) === "win32" ? REPLACE_WAITS_MS : [];
  for (const wait of waits) {
    try {
      return await move(temporary, target);
    } catch (error) {
      if (!IN_USE.has(errno(error))) throw error;
    }
    await pause(wait);
  }
  await move(temporary, target);
}

/** Make a rename durable. Windows cannot open a folder to sync it, and its rename needs no such step. */
async function syncFolder(folder: string): Promise<void> {
  if (process.platform === "win32") return;
  const handle = await open(folder, constants.O_RDONLY);
  try {
    await handle.sync();
  } catch (error) {
    // A file system that cannot sync a folder says so; any other failure means the write is not known to be durable.
    if (errno(error) !== "EINVAL" && errno(error) !== "ENOTSUP") throw error;
  } finally {
    await handle.close();
  }
}

export async function createProjectFiles(folder: string): Promise<ProjectFiles> {
  const root = await realpath(folder);

  /**
   * The host path of `parts`, after checking that no existing segment is a link. `finalLink` lets the last segment be one,
   * for the calls that act on the link itself.
   */
  const locate = async (parts: readonly string[], finalLink = false): Promise<string> => {
    let current = root;
    for (let index = 0; index < parts.length; index += 1) {
      current = join(current, parts[index]!);
      let info;
      try {
        info = await lstat(current);
      } catch (error) {
        if (errno(error) !== "ENOENT") throw error;
        return join(current, ...parts.slice(index + 1));
      }
      if (info.isSymbolicLink() && !(finalLink && index === parts.length - 1)) {
        throw new Refusal("permission-denied", "the path goes through a link, which the editor does not follow.");
      }
    }
    return current;
  };

  const readFile = async (path: string, maxBytes: number | null): Promise<PlatformResult<Uint8Array>> => {
    const parts = projectSegments(path, false);
    if (parts === null) return invalid(path);
    try {
      const handle = await open(await locate(parts), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const info = await handle.stat();
        if (info.isDirectory()) throw new Refusal("is-a-directory", "this is a folder.");
        const tooLarge = () => new Refusal("io-error", `the file exceeds the ${maxBytes}-byte bounded read limit.`);
        if (maxBytes !== null && info.size > maxBytes) throw tooLarge();
        const bytes = await handle.readFile();
        if (maxBytes !== null && bytes.byteLength > maxBytes) throw tooLarge();
        return platformOk(new Uint8Array(bytes));
      } finally {
        await handle.close();
      }
    } catch (error) {
      return failure(error, path);
    }
  };

  let temporaries = 0;

  return {
    root,
    async relative(hostPath) {
      // The highest ancestor that is the project folder: a link further down must stay in the answer, to be refused.
      let current = hostPath;
      const below: string[] = [];
      let found: readonly string[] | null = null;
      for (;;) {
        // The drive or filesystem root is compared too: a project folder may be one.
        if (await realpath(current).catch(() => null) === root) found = [...below];
        if (dirname(current) === current) break;
        below.unshift(basename(current));
        current = dirname(current);
      }
      if (found === null) return null;
      const path = found.join("/");
      const parts = projectSegments(path, false);
      if (parts === null) return null;
      try {
        await locate(parts);
      } catch {
        return null;
      }
      return path;
    },
    async list(path) {
      const parts = projectSegments(path, true);
      if (parts === null) return invalid(path);
      try {
        const entries = await readdir(await locate(parts), { withFileTypes: true });
        return platformOk(entries.map((entry): DirectoryEntry => ({
          name: entry.name,
          kind: entry.isSymbolicLink() ? "link" : entry.isDirectory() ? "directory" : "file",
        })));
      } catch (error) {
        return failure(error, path);
      }
    },
    read: (path) => readFile(path, null),
    async readLink(path) {
      const parts = projectSegments(path, false);
      if (parts === null) return invalid(path);
      try {
        return platformOk(await readlink(await locate(parts, true)));
      } catch (error) {
        return failure(error, path);
      }
    },
    async readBounded(path, maxBytes) {
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
        return platformError("invalid-request", "Bounded read limit must be a non-negative safe integer.");
      }
      return readFile(path, maxBytes);
    },
    async write(path, bytes) {
      const parts = projectSegments(path, false);
      if (parts === null) return invalid(path);
      let temporary: string | null = null;
      try {
        const target = await locate(parts);
        await mkdir(dirname(target), { recursive: true });
        let mode: number | null = null;
        try {
          const info = await lstat(target);
          if (info.isDirectory()) throw new Refusal("is-a-directory", "this is a folder.");
          // Renaming over a read-only file would succeed, so refuse it here as an ordinary save would.
          await access(target, constants.W_OK);
          mode = info.mode & 0o777;
        } catch (error) {
          if (errno(error) !== "ENOENT") throw error;
        }
        temporaries += 1;
        const candidate = join(dirname(target), `.${basename(target)}.tkr-${process.pid}-${temporaries}.tmp`);
        const handle = await open(candidate, "wx", mode ?? 0o666);
        temporary = candidate;
        try {
          // `open` filters the mode through the umask; a replaced file keeps the permissions it had.
          if (mode !== null) await handle.chmod(mode);
          await handle.writeFile(bytes);
          await handle.sync();
        } finally {
          await handle.close();
        }
        await replaceFile(temporary, target);
        temporary = null;
        await syncFolder(dirname(target));
        return platformOk(undefined);
      } catch (error) {
        if (temporary !== null) await unlink(temporary).catch(() => undefined);
        return failure(error, path);
      }
    },
    async createFolder(path) {
      const parts = projectSegments(path, false);
      if (parts === null) return invalid(path);
      try {
        await mkdir(await locate(parts), { recursive: true });
        return platformOk(undefined);
      } catch (error) {
        // `mkdir` reports a file at the path as EEXIST.
        return errno(error) === "EEXIST" ? platformError("not-a-directory", `${path} is not a folder.`) : failure(error, path);
      }
    },
    async stat(path) {
      const parts = projectSegments(path, true);
      if (parts === null) return invalid(path);
      try {
        const info = await lstat(await locate(parts, true));
        const kind = info.isSymbolicLink() ? "link" : info.isDirectory() ? "directory" : "file";
        return platformOk({ kind, size: kind === "file" ? info.size : 0, modifiedMs: info.mtimeMs, executable: kind === "file" && (info.mode & 0o111) !== 0 });
      } catch (error) {
        return failure(error, path);
      }
    },
    async delete(path) {
      const parts = projectSegments(path, false);
      if (parts === null) return invalid(path);
      try {
        const target = await locate(parts, true);
        await lstat(target);
        await rm(target, { recursive: true });
        return platformOk(undefined);
      } catch (error) {
        return failure(error, path);
      }
    },
    async rename(from, to) {
      const source = projectSegments(from, false);
      const target = projectSegments(to, false);
      if (source === null || target === null) return invalid(source === null ? from : to);
      try {
        const sourcePath = await locate(source, true);
        const targetPath = await locate(target, true);
        const moved = await lstat(sourcePath);
        const taken = await lstat(targetPath).then(
          // Where case is not significant, a change of case finds the source itself, which is not in the way.
          (found) => !(from.toLowerCase() === to.toLowerCase() && found.ino === moved.ino && found.dev === moved.dev),
          (error: unknown) => {
            if (errno(error) === "ENOENT") return false;
            throw error;
          },
        );
        if (taken) return platformError("already-exists", `${to} already exists.`);
        await rename(sourcePath, targetPath);
        return platformOk(undefined);
      } catch (error) {
        return failure(error, from);
      }
    },
  };
}
