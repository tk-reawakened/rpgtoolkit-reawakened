import { platformError, type Disposable, type PlatformResult } from "./result.ts";

/**
 * The `fs` surface of AD-20: `list`, `read`, `write`, `stat`, `delete`, `rename`, `watch`.
 *
 * Every path is **project-relative with `/` separators**, with no leading `/`, no `.` or `..` segment and no empty
 * segment; `""` names the project root, and only `list`, `stat` and `watch` accept it. This is the identity form of
 * ADR 0022 D1.1 before it is ASCII-folded for comparison. A host that is handed anything else answers `invalid-path`.
 * Ordinary paths address the service's project. Document I/O also supplies its project identity, so a project switch
 * cannot redirect an in-flight read or write (ADR 0022 D1.1).
 */
export interface FileSystemService {
  /** The entries directly inside the folder `path`, in no promised order. */
  list(path: string): Promise<PlatformResult<readonly DirectoryEntry[]>>;
  /** Read a symbolic link's target string without following the link; hosts without links may omit this capability. */
  readLink?(path: string): Promise<PlatformResult<string>>;
  /** The whole file as bytes. */
  read(path: string): Promise<PlatformResult<Uint8Array>>;
  /** Read at most the first `maxBytes` bytes. Hosts without a safe bounded read may omit this capability. */
  readPrefix?(path: string, maxBytes: number): Promise<PlatformResult<Uint8Array>>;
  /** Read only from the identified project. The host binds the operation to that project through completion. */
  readProject(projectId: string, path: string): Promise<PlatformResult<Uint8Array>>;
  /** Read a complete file only when its actual bytes fit the supplied bound; cancellation is enforced while reading. */
  readProjectBounded(projectId: string, path: string, maxBytes: number, signal: ReadSignal): Promise<PlatformResult<Uint8Array>>;
  /** Project-bound enumeration, metadata and deletion; accepted operations retain their original project. */
  listProject(projectId: string, path: string): Promise<PlatformResult<readonly DirectoryEntry[]>>;
  statProject(projectId: string, path: string): Promise<PlatformResult<FileStat>>;
  deleteProject(projectId: string, path: string): Promise<PlatformResult<void>>;
  /** Write only to the identified project; a project mismatch fails without changing either project. `expected` is as for `write`. */
  writeProject(projectId: string, path: string, bytes: Uint8Array, expected?: Uint8Array): Promise<PlatformResult<void>>;
  /**
   * Replace the file's content with `bytes`, creating the file (and any missing folder) when it does not exist. The
   * result is `ok` only when the host reports the bytes durably written (ADR 0022 D3.3); a failed write leaves the
   * previous content in place or reports it did not.
   *
   * `expected`, when given, is the content the caller last checked at `path`. A host that guards replacement fails the
   * write when it finds other content, and leaves that content in place; other hosts ignore it. It is not an atomic
   * conditional write: a writer that arrives after the host's last check is still replaced.
   */
  write(path: string, bytes: Uint8Array, expected?: Uint8Array): Promise<PlatformResult<void>>;
  /**
   * Make the folder `path`, and any missing folder above it, so an empty folder can exist (a new project's reserved
   * folders, story 11.10). It is `ok` when the folder already exists; a file at `path` or at one of its ancestors is
   * `not-a-directory` and nothing is changed. `""` (the root) is not a valid argument.
   */
  createFolder(path: string): Promise<PlatformResult<void>>;
  /** The kind, size, modification time and executable bit of a file or folder. */
  stat(path: string): Promise<PlatformResult<FileStat>>;
  /** Remove a file, or a folder and everything in it. */
  delete(path: string): Promise<PlatformResult<void>>;
  /** Move a file or folder to a path that does not exist yet. */
  rename(from: string, to: string): Promise<PlatformResult<void>>;
  /**
   * Call `onChange` for each change below `path` until the returned handle is disposed. A host that cannot observe
   * files answers `unavailable` and does not list `fileWatch` among its capabilities (ADR 0022 D3.5).
   */
  watch(path: string, onChange: (change: FileChange) => void): Promise<PlatformResult<Disposable>>;
}

/** DOM-free structural subset of AbortSignal used by platform services. */
export interface ReadSignal {
  readonly aborted: boolean;
  addEventListener(type: "abort", listener: () => void): void;
  removeEventListener(type: "abort", listener: () => void): void;
}

type BoundedRead = (path: string, maxBytes: number, signal: ReadSignal) => Promise<PlatformResult<Uint8Array>>;

/** Add project-identified operations to a filesystem permanently bound to one project. */
export function bindProjectFileSystem(
  projectId: string,
  fs: Omit<FileSystemService, "readProject" | "readProjectBounded" | "writeProject" | "listProject" | "statProject" | "deleteProject"> & { readonly readBounded?: BoundedRead },
  isActive: () => boolean = () => true,
): FileSystemService {
  const unavailable = () => Promise.resolve(platformError("unavailable", "The document's project is unavailable."));
  return {
    list: (path) => fs.list(path),
    read: (path) => fs.read(path),
    ...(fs.readLink === undefined ? {} : { readLink: (path: string) => fs.readLink!(path) }),
    write: (path, bytes, expected) => fs.write(path, bytes, expected),
    createFolder: (path) => fs.createFolder(path),
    stat: (path) => fs.stat(path),
    ...(fs.readPrefix === undefined ? {} : { readPrefix: (path: string, maxBytes: number) => fs.readPrefix!(path, maxBytes) }),
    delete: (path) => fs.delete(path),
    rename: (from, to) => fs.rename(from, to),
    watch: (path, onChange) => fs.watch(path, onChange),
    listProject: (requested, path) => requested === projectId && isActive()
      ? fs.list(path) : unavailable(),
    statProject: (requested, path) => requested === projectId && isActive()
      ? fs.stat(path) : unavailable(),
    deleteProject: (requested, path) => requested === projectId && isActive()
      ? fs.delete(path) : unavailable(),
    readProject: (requested, path) => requested === projectId && isActive()
      ? fs.read(path) : unavailable(),
    readProjectBounded: (requested, path, maxBytes, signal) => {
      if (requested !== projectId || !isActive()) return unavailable();
      if (fs.readBounded === undefined) {
        return Promise.resolve(platformError("unavailable", "This filesystem adapter does not support safe bounded project reads."));
      }
      return fs.readBounded(path, maxBytes, signal);
    },
    writeProject: (requested, path, bytes, expected) => requested === projectId && isActive()
      ? fs.write(path, bytes, expected) : unavailable(),
  };
}

/** What a path names. */
export type FileKind = "file" | "directory" | "link";

/** One child of a folder. */
export interface DirectoryEntry {
  /** The final path segment, as stored (case kept). */
  readonly name: string;
  readonly kind: FileKind;
}


/** What `stat` reports. */
export interface FileStat {
  readonly kind: FileKind;
  /** The size in bytes; `0` for a folder. */
  readonly size: number;
  /** The last modification, in milliseconds since the epoch of the host's clock. */
  readonly modifiedMs: number;
  /** Whether a regular file has any executable bit set; null when the host cannot inspect POSIX mode. */
  readonly executable: boolean | null;
}

/** One observed change. */
export interface FileChange {
  readonly kind: "created" | "changed" | "deleted";
  /** The project-relative path of the file or folder that changed, as the host stores it. */
  readonly path: string;
}
