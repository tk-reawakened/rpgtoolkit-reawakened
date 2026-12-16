import git, { type FsClient } from "isomorphic-git";
import type { FileStat, FileSystemService } from "./fs.ts";
import { platformError, platformOk, type PlatformResult } from "./result.ts";

export interface ScmFileStatus {
  readonly path: string;
  readonly staged: boolean;
  readonly unstaged: boolean;
  readonly conflicted?: boolean;
}

export interface ScmComparison {
  readonly before: Uint8Array | null;
  readonly after: Uint8Array | null;
  readonly binary: boolean;
  readonly mode: { readonly before: number | null; readonly after: number | null } | null;
}

export interface ScmPreview {
  readonly path: string;
  /** The HEAD-to-index comparison, or null when nothing is staged for this path. */
  readonly staged: ScmComparison | null;
  /** The index-to-working-tree comparison, or null when the path is unchanged on disk. */
  readonly unstaged: ScmComparison | null;
  /** The combined HEAD-to-working-tree bytes retained for callers that only need a summary. */
  readonly before: Uint8Array | null;
  readonly after: Uint8Array | null;
  readonly binary: boolean;
}

export interface ScmCommitIdentity {
  readonly name: string;
  readonly email: string;
}

export interface ScmCommit {
  readonly oid: string;
  readonly message: string;
  readonly author: ScmCommitIdentity;
  readonly timestamp: number;
}

export interface ScmService {
  status(): Promise<PlatformResult<readonly ScmFileStatus[]>>;
  diff(path: string): Promise<PlatformResult<ScmPreview>>;
  stage(path: string): Promise<PlatformResult<void>>;
  /** Uses the selected repository's configured user.name and user.email; never invents an identity. */
  commit(message: string): Promise<PlatformResult<ScmCommit>>;
  log(): Promise<PlatformResult<readonly ScmCommit[]>>;
}

/** The confined file operations Git needs; a host file system or the desktop project-files adapter satisfies this. */
export type ScmProjectFiles = Pick<FileSystemService, "list" | "read" | "write" | "createFolder" | "stat" | "delete" | "rename" | "readLink">;

interface TextEncoderLike {
  encode(input: string): Uint8Array;
}

interface TextDecoderLike {
  decode(input: Uint8Array): string;
}

interface TextEncoderConstructor {
  new (): TextEncoderLike;
}

interface TextDecoderConstructor {
  new (encoding?: string): TextDecoderLike;
}

const TextEncoderClass = Reflect.get(globalThis, "TextEncoder") as TextEncoderConstructor;
const TextDecoderClass = Reflect.get(globalThis, "TextDecoder") as TextDecoderConstructor;

interface IndexEntry {
  readonly path: string;
  readonly stage: number;
  readonly oid: string;
  readonly mode: number;
}

function gitPath(path: string): string {
  if (!path.startsWith("/") || path.includes("\\") || path.split("/").some((part) => part === "..")) {
    throw Object.assign(new Error("Git requested a path outside the selected project."), { code: "EINVAL" });
  }
  return path.split("/").filter((part) => part !== "" && part !== ".").join("/");
}

function fsFailure(code: string, path: string): never {
  throw Object.assign(new Error(`${code}: ${path}`), { code });
}

type GitSymlinkTargetStyle = "posix" | "windows";

export interface GitScmOptions {
  readonly symlinkTargetStyle?: GitSymlinkTargetStyle;
}

function gitLinkTarget(target: string, style: GitSymlinkTargetStyle): string {
  return style === "windows" ? target.replaceAll("\\", "/") : target;
}

function gitLinkBytes(target: string, style: GitSymlinkTargetStyle): Uint8Array {
  return new TextEncoderClass().encode(gitLinkTarget(target, style));
}

function fromResult<T>(result: PlatformResult<T>, path: string): T {
  if (result.ok) return result.value;
  const code = result.error.code === "not-found" ? "ENOENT"
    : result.error.code === "not-a-directory" ? "ENOTDIR"
      : result.error.code === "is-a-directory" ? "EISDIR"
        : result.error.code === "already-exists" ? "EEXIST"
          : result.error.code === "permission-denied" ? "EACCES"
            : result.error.code === "invalid-path" ? "EINVAL" : "EIO";
  return fsFailure(code, path);
}

/** Adapt the project's confined filesystem without giving Git a native path or general shell access. */
export function createGitFileSystem(project: ScmProjectFiles, options: GitScmOptions = {}): FsClient {
  const symlinkTargetStyle = options.symlinkTargetStyle ?? "posix";
  let indexModes: Promise<Map<string, number>> | null = null;
  const readFile = async (name: string, options?: string | { readonly encoding?: string | null }): Promise<Uint8Array | string> => {
    const path = gitPath(name);
    let result = await project.read(path);
    if (!result.ok && result.error.code === "permission-denied" && project.readLink !== undefined) {
      const info = await project.stat(path);
      if (info.ok && info.value.kind === "link") {
        const target = await project.readLink(path);
        result = target.ok ? platformOk(gitLinkBytes(target.value, symlinkTargetStyle)) : target;
      }
    }
    const bytes = fromResult(result, path);
    const encoding = typeof options === "string" ? options : options?.encoding;
    return typeof encoding === "string" ? new TextDecoderClass(encoding).decode(bytes) : bytes;
  };
  const writeFile = async (name: string, data: Uint8Array | string): Promise<void> => {
    const path = gitPath(name);
    if (path === "") fsFailure("EISDIR", name);
    fromResult(await project.write(path, typeof data === "string" ? new TextEncoderClass().encode(data) : data), path);
    if (path === ".git/index") indexModes = null;
  };
  const remove = async (name: string): Promise<void> => {
    const path = gitPath(name);
    if (path === "") fsFailure("EISDIR", name);
    fromResult(await project.delete(path), path);
  };
  const stat = async (name: string) => {
    const path = gitPath(name);
    const value = fromResult(await project.stat(path), path);
    const modified = Math.floor(value.modifiedMs / 1000);
    const modifiedNanoseconds = Math.floor(value.modifiedMs % 1000) * 1_000_000;
    let mode = fileMode(value);
    if (value.kind === "file" && value.executable === null) {
      indexModes ??= indexEntries(project).then((result) => new Map(
        result.ok ? result.value.filter((entry) => entry.stage === 0).map((entry) => [entry.path, entry.mode]) : [],
      ));
      mode = (await indexModes).get(path) ?? mode;
    }
    return {
      ctimeSeconds: modified, ctimeNanoseconds: modifiedNanoseconds, mtimeSeconds: modified, mtimeNanoseconds: modifiedNanoseconds,
      dev: 1, ino: 0, mode, uid: 0, gid: 0, size: value.size,
      isFile: () => value.kind === "file", isDirectory: () => value.kind === "directory", isSymbolicLink: () => value.kind === "link",
    };
  };
  const readdir = async (name: string): Promise<string[]> => {
    const path = gitPath(name);
    return fromResult(await project.list(path), path).map((entry) => entry.name);
  };
  const mkdir = async (name: string): Promise<void> => {
    const path = gitPath(name);
    if (path === "") return;
    fromResult(await project.createFolder(path), path);
  };
  const rmdir = async (name: string): Promise<void> => {
    const path = gitPath(name);
    const children = fromResult(await project.list(path), path);
    if (children.length !== 0) fsFailure("ENOTEMPTY", path);
    fromResult(await project.delete(path), path);
  };
  const rename = async (from: string, to: string): Promise<void> => {
    const source = gitPath(from);
    const destination = gitPath(to);
    if (source === "" || destination === "") fsFailure("EINVAL", `${from} -> ${to}`);
    fromResult(await project.rename(source, destination), `${source} -> ${destination}`);
  };
  const unsupportedLink = async (...paths: string[]): Promise<never> => fsFailure("EINVAL", paths.join(" -> "));
  const readlink = async (name: string): Promise<string> => {
    const path = gitPath(name);
    if (project.readLink === undefined) return unsupportedLink(path);
    return gitLinkTarget(fromResult(await project.readLink(path), path), symlinkTargetStyle);
  };
  const promises = { readFile, writeFile, unlink: remove, readdir, mkdir, rmdir, stat, lstat: stat, rename, readlink, symlink: unsupportedLink };
  return { promises } as FsClient;
}

function prefixCollision(left: string, right: string): boolean {
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

function indexPrefixCollision(entries: readonly IndexEntry[]): readonly [string, string] | null {
  const paths = new Set(entries.filter((entry) => entry.stage === 0).map((entry) => entry.path));
  for (const path of paths) {
    let separator = path.indexOf("/");
    while (separator !== -1) {
      const parent = path.slice(0, separator);
      if (paths.has(parent)) return [parent, path];
      separator = path.indexOf("/", separator + 1);
    }
  }
  return null;
}

function invalidDocumentPath(path: string): boolean {
  return path.length === 0 || path.includes("\\") || path.startsWith("/")
    || path.split("/").some((part) => part === "" || part === "." || part === ".." || part.toLowerCase() === ".git");
}

function thrown(error: unknown): PlatformResult<never> {
  if (typeof error === "object" && error !== null && "code" in error && error.code === "EUNSUPPORTED") {
    return platformError("unavailable", error instanceof Error ? error.message : "This host cannot safely handle this symbolic link.");
  }
  return platformError("io-error", error instanceof Error ? error.message : "Git operation failed.");
}

function notFound(error: unknown): boolean {
  if (typeof error === "object" && error !== null && "code" in error && String(error.code).toLowerCase().includes("notfound")) return true;
  return /not found|could not find|does not exist/i.test(error instanceof Error ? error.message : String(error));
}

function requireRepo(project: ScmProjectFiles): Promise<PlatformResult<void>> {
  return Promise.all([project.stat(".git"), project.stat(".git/commondir"), project.stat(".git/gitdir")]).then(([root, common, linked]) => {
    if (!root.ok || root.value.kind !== "directory") {
      return platformError("unavailable", "This selected folder is not a supported Git repository.");
    }
    if (common.ok || linked.ok) {
      return platformError("unavailable", "Linked Git worktrees or external Git directories are not supported.");
    }
    return platformOk(undefined);
  });
}

const submodulesUnsupported = (): PlatformResult<never> => platformError(
  "unavailable",
  "In-editor source control does not support Git submodules; use a Git client to inspect, stage, or commit this repository.",
);

function fileMode(stat: FileStat, fallbackMode: number | null = null): number {
  return stat.kind === "directory" ? 0o040000 : stat.kind === "link" ? 0o120000
    : stat.executable === null ? fallbackMode ?? 0o100644 : stat.executable ? 0o100755 : 0o100644;
}

function hex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

async function indexEntries(project: ScmProjectFiles): Promise<PlatformResult<readonly IndexEntry[]>> {
  const read = await project.read(".git/index");
  if (!read.ok) return read.error.code === "not-found" ? platformOk([]) : read;
  try {
    const bytes = read.value;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.byteLength < 12 || view.getUint32(0) !== 0x44495243) {
      return platformError("io-error", "The selected Git index could not be read.");
    }
    const version = view.getUint32(4);
    if (version !== 2 && version !== 3) return platformError("unavailable", "This Git index version is not supported by the in-editor source control.");
    const count = view.getUint32(8);
    const found: IndexEntry[] = [];
    let offset = 12;
    for (let index = 0; index < count; index += 1) {
      if (offset + 62 > bytes.byteLength) return platformError("io-error", "The selected Git index is truncated.");
      const mode = view.getUint32(offset + 24);
      const oid = hex(bytes.subarray(offset + 40, offset + 60));
      const flags = view.getUint16(offset + 60);
      let cursor = offset + 62;
      if ((flags & 0x4000) !== 0) cursor += 2;
      if (cursor > bytes.byteLength) return platformError("io-error", "The selected Git index is truncated.");
      let end = cursor;
      while (end < bytes.byteLength && bytes[end] !== 0) end += 1;
      if (end >= bytes.byteLength) return platformError("io-error", "The selected Git index entry has no path terminator.");
      const path = new TextDecoderClass().decode(bytes.subarray(cursor, end));
      found.push({ path, stage: (flags >> 12) & 3, oid, mode });
      const rawLength = end - offset + 1;
      offset += Math.ceil(rawLength / 8) * 8;
    }
    return platformOk(found);
  } catch (error) {
    return thrown(error);
  }
}

async function readTreeModes(repo: { readonly fs: FsClient; readonly dir: string }, oid: string | null): Promise<Map<string, number>> {
  const modes = new Map<string, number>();
  if (oid === null) return modes;
  const visit = async (treeOid: string, prefix: string): Promise<void> => {
    const { tree } = await git.readTree({ ...repo, oid: treeOid });
    for (const entry of tree) {
      const path = `${prefix}${entry.path}`;
      if (entry.type === "tree") await visit(entry.oid, `${path}/`);
      else modes.set(path, Number.parseInt(entry.mode, 8));
    }
  };
  await visit(oid, "");
  return modes;
}
async function statusRows(project: ScmProjectFiles, repo: { readonly fs: FsClient; readonly dir: string }): Promise<PlatformResult<readonly ScmFileStatus[]>> {
  try {
    const index = await indexEntries(project);
    if (!index.ok) return index;
    const headOid = await readHead(repo);
    const headModes = await readTreeModes(repo, headOid);
    if (index.value.some((entry) => entry.mode === 0o160000) || [...headModes.values()].includes(0o160000)) {
      return submodulesUnsupported();
    }
    const matrix = await git.statusMatrix({ ...repo, refresh: true });
    const conflicts = new Set(index.value.filter((entry) => entry.stage !== 0).map((entry) => entry.path));
    const indexModes = new Map(index.value.filter((entry) => entry.stage === 0).map((entry) => [entry.path, entry.mode]));
    const rows = new Map(matrix.map(([path, head, worktree, stage]) => [path, { head, worktree, stage }]));
    const paths = new Set([...rows.keys(), ...headModes.keys(), ...indexModes.keys()]);
    const listed: ScmFileStatus[] = [];
    for (const path of paths) {
      if (path === ".git") continue;
      const row = rows.get(path) ?? { head: 0, worktree: 0, stage: 0 };
      const current = await project.stat(path);
      if (!current.ok && current.error.code !== "not-found" && current.error.code !== "not-a-directory") return current;
      const headMode = headModes.get(path) ?? null;
      const indexMode = indexModes.get(path) ?? null;
      const worktreeMode = current.ok ? fileMode(current.value, indexMode) : null;
      const staged = row.head !== row.stage || headMode !== indexMode;
      const unstaged = row.worktree !== row.stage || indexMode !== worktreeMode;
      if (staged || unstaged || conflicts.has(path)) {
        listed.push({ path, staged, unstaged, ...(conflicts.has(path) ? { conflicted: true } : {}) });
      }
    }
    return platformOk(listed.sort((left, right) => left.path.localeCompare(right.path)));
  } catch (error) { return thrown(error); }
}


async function readHead(repo: { readonly fs: FsClient; readonly dir: string }): Promise<string | null> {
  try {
    return await git.resolveRef({ ...repo, ref: "HEAD" });
  } catch (error) {
    if (notFound(error)) return null;
    throw error;
  }
}

async function readBlobBytes(repo: { readonly fs: FsClient; readonly dir: string }, oid: string, filepath: string): Promise<Uint8Array | null> {
  try {
    return (await git.readBlob({ ...repo, oid, filepath })).blob;
  } catch (error) {
    if (notFound(error)) return null;
    throw error;
  }
}

async function readOidBlob(repo: { readonly fs: FsClient; readonly dir: string }, oid: string): Promise<Uint8Array | null> {
  try {
    return (await git.readBlob({ ...repo, oid })).blob;
  } catch (error) {
    if (notFound(error)) return null;
    throw error;
  }
}

function equalBytes(left: Uint8Array | null, right: Uint8Array | null): boolean {
  if (left === null || right === null) return left === right;
  if (left.byteLength !== right.byteLength) return false;
  for (let index = 0; index < left.byteLength; index += 1) if (left[index] !== right[index]) return false;
  return true;
}

function containsNul(bytes: Uint8Array | null): boolean {
  return bytes !== null && bytes.includes(0);
}

function comparison(before: Uint8Array | null, after: Uint8Array | null, beforeMode: number | null, afterMode: number | null): ScmComparison | null {
  const mode = beforeMode === afterMode ? null : { before: beforeMode, after: afterMode };
  if (equalBytes(before, after) && mode === null) return null;
  return { before, after, binary: containsNul(before) || containsNul(after), mode };
}

/** The same Git engine for browser and desktop; the host-provided filesystem remains the sole project authority. */
export function createGitScmService(project: ScmProjectFiles, options: GitScmOptions = {}): ScmService {
  const fs = createGitFileSystem(project, options);
  const repo = { fs, dir: "/" };
  let pending: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(action: () => Promise<T>): Promise<T> => {
    const next = pending.then(action, action);
    pending = next.then(() => undefined, () => undefined);
    return next;
  };
  return {
    status() {
      return exclusive(async () => {
        const available = await requireRepo(project);
        if (!available.ok) return available;
        return statusRows(project, repo);
      });
    },
    diff(path) {
      if (invalidDocumentPath(path)) return Promise.resolve(platformError("invalid-path", `Invalid project document path: ${path}`));
      return exclusive(async () => {
        const available = await requireRepo(project);
        if (!available.ok) return available;
        try {
        const [headOid, index] = await Promise.all([readHead(repo), indexEntries(project)]);
        if (!index.ok) return index;
        if (index.value.some((entry) => entry.path === path && entry.stage !== 0)) {
          return platformError("invalid-request", `${path} has an unmerged Git conflict. Resolve it in another Git client before previewing or committing it.`);
        }
        const headMode = (await readTreeModes(repo, headOid)).get(path) ?? null;
        const stagedEntry = index.value.find((entry) => entry.path === path && entry.stage === 0);
        if (headMode === 0o160000 || stagedEntry?.mode === 0o160000) return submodulesUnsupported();
        const head = headOid === null ? null : await readBlobBytes(repo, headOid, path);
        const stagedBytes = stagedEntry === undefined ? null : await readOidBlob(repo, stagedEntry.oid);
        const current = await project.read(path);
        if (!current.ok && current.error.code !== "not-found" && current.error.code !== "not-a-directory" && current.error.code !== "permission-denied") return current;
        let worktree = current.ok ? current.value : null;
        if (!current.ok && current.error.code === "permission-denied") {
          const info = await project.stat(path);
          if (info.ok && info.value.kind === "link" && project.readLink !== undefined) {
            const target = await project.readLink(path);
            if (!target.ok) return target;
            worktree = gitLinkBytes(target.value, options.symlinkTargetStyle ?? "posix");
          } else if (info.ok && info.value.kind === "link") {
            return platformError("unavailable", "This host cannot safely preview symbolic links.");
          } else if (!info.ok) return info;
          else return current;
        }
        const currentStat = await project.stat(path);
        if (!currentStat.ok && currentStat.error.code !== "not-found" && currentStat.error.code !== "not-a-directory") return currentStat;
        const worktreeMode = currentStat.ok ? fileMode(currentStat.value, stagedEntry?.mode ?? null) : null;
        const staged = comparison(head, stagedBytes, headMode, stagedEntry?.mode ?? null);
        const unstaged = comparison(stagedBytes, worktree, stagedEntry?.mode ?? null, worktreeMode);
        return platformOk({ path, staged, unstaged, before: head, after: worktree, binary: containsNul(head) || containsNul(worktree) });
        } catch (error) { return thrown(error); }
      });
    },
    stage(path) {
      if (invalidDocumentPath(path)) return Promise.resolve(platformError("invalid-path", `Invalid project document path: ${path}`));
      return exclusive(async () => {
        const available = await requireRepo(project);
        if (!available.ok) return available;
        try {
          const index = await indexEntries(project);
          if (!index.ok) return index;
          const collisions = index.value.filter((entry) => entry.stage === 0 && prefixCollision(path, entry.path));
          if (index.value.some((entry) => entry.stage !== 0 && prefixCollision(path, entry.path))) {
            return platformError("invalid-request", `${path} conflicts with an unmerged Git path. Staging is blocked so its worktree bytes are not silently resolved.`);
          }
          const headModes = await readTreeModes(repo, await readHead(repo));
          if (headModes.get(path) === 0o160000 || collisions.some((entry) => entry.mode === 0o160000)) {
            return submodulesUnsupported();
          }
          const current = await project.stat(path);
          if (current.ok && current.value.kind === "link") {
            if (project.readLink === undefined) return platformError("unavailable", "This host cannot safely stage symbolic links.");
            const target = fromResult(await project.readLink(path), path);
            if ((options.symlinkTargetStyle ?? "posix") === "posix" && target.includes("\\")) {
              return platformError("unavailable", "This host cannot safely stage a POSIX symbolic link target containing a backslash.");
            }
            await git.add({ ...repo, filepath: path });
            for (const entry of collisions) if (entry.path !== path) await git.updateIndex({ ...repo, filepath: entry.path, remove: true, force: true });
            return platformOk(undefined);
          }
          if (current.ok && current.value.kind === "file") {
            await git.add({ ...repo, filepath: path });
            for (const entry of collisions) if (entry.path !== path) await git.updateIndex({ ...repo, filepath: entry.path, remove: true, force: true });
            return platformOk(undefined);
          }
          if (current.ok) return platformError("is-a-directory", `${path} is a folder.`);
          if (current.error.code !== "not-found" && current.error.code !== "not-a-directory") return current;
          const row = (await git.statusMatrix({ ...repo, filepaths: [path], refresh: true })).find(([candidate]) => candidate === path);
          const inIndex = index.value.some((entry) => entry.path === path && entry.stage === 0);
          if (inIndex || (row !== undefined && row[1] !== 0)) await git.remove({ ...repo, filepath: path });
          return platformOk(undefined);
        } catch (error) { return thrown(error); }
      });
    },
    commit(message) {
      return exclusive(async () => {
        const available = await requireRepo(project);
        if (!available.ok) return available;
        if (message.trim() === "") return platformError("invalid-request", "A commit message is required.");
        try {
          const index = await indexEntries(project);
          if (!index.ok) return index;
          if (index.value.some((entry) => entry.stage !== 0)) {
            return platformError("invalid-request", "Resolve unmerged Git conflicts in another Git client before committing; no worktree bytes were changed.");
          }
          const collision = indexPrefixCollision(index.value);
          if (collision !== null) {
            return platformError("invalid-request", `Resolve conflicting Git paths ${collision[0]} and ${collision[1]} in the index before committing; no worktree bytes were changed.`);
          }
          const status = await statusRows(project, repo);
          if (!status.ok) return status;
          const staged = status.value.filter(({ staged }) => staged);
          if (staged.length === 0) return platformError("invalid-request", "Stage at least one changed file before committing.");
          const configuredName = await git.getConfig({ ...repo, path: "user.name" });
          const configuredEmail = await git.getConfig({ ...repo, path: "user.email" });
          const name = typeof configuredName === "string" ? configuredName.trim() : "";
          const email = typeof configuredEmail === "string" ? configuredEmail.trim() : "";
          if (name === "" || email === "") {
            return platformError("invalid-request", "Missing local Git commit identity. Configure user.name and user.email for this repository before committing; no identity was invented.");
          }
          const oid = await git.commit({ ...repo, message, author: { name, email } });
          const commit = await git.readCommit({ ...repo, oid });
          return platformOk({ oid, message: commit.commit.message, author: commit.commit.author, timestamp: commit.commit.committer.timestamp });
        } catch (error) { return thrown(error); }
      });
    },
    log() {
      return exclusive(async () => {
        const available = await requireRepo(project);
        if (!available.ok) return available;
        try {
          const commits = await git.log({ ...repo, depth: 100 });
          return platformOk(commits.map(({ oid, commit }) => ({
            oid, message: commit.message, author: commit.author, timestamp: commit.committer.timestamp,
          })));
        } catch (error) {
          if (notFound(error)) return platformOk([]);
          return thrown(error);
        }
      });
    },
  };
}
