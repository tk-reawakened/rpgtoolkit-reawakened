// Watching the open project folder, in the main process, so the shared editor learns of changes other programs make.
//
// macOS and Windows watch the whole tree with one native recursive watcher. Linux has none, and Node's emulation of it
// can lose a file that was replaced by a rename, so there every folder gets its own watcher. Links are never followed.
// A burst of events for one path is reported once, after the path has been quiet for a moment.

import { watch, type FSWatcher } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { join } from "node:path";

import type { FileChange } from "@tk-reawakened/platform-services";

export interface ProjectWatch {
  dispose(): void;
}

export interface ProjectWatchOptions {
  readonly platform?: NodeJS.Platform;
  /** How long a path must be quiet before it is reported. */
  readonly quietMs?: number;
}

/** The temporary file a save writes beside its target (`project-files.ts`); it is the editor's own and never reported. */
const TEMPORARY = /^\..*\.tkr-\d+-\d+\.tmp$/;

const GONE: ReadonlySet<string> = new Set(["ENOENT", "ENOTDIR", "EACCES", "EPERM"]);

function errno(error: unknown): string {
  return typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
}

const child = (folder: string, name: string): string => (folder === "" ? name : `${folder}/${name}`);

/**
 * Report every change below `root` to `onChange` with a project-relative path; `""` means "something changed and the
 * system did not say what". Rejects when the system refuses to watch (for example its watcher limit is reached).
 */
export async function watchProject(
  root: string,
  onChange: (change: FileChange) => void,
  options: ProjectWatchOptions = {},
): Promise<ProjectWatch> {
  const recursive = (options.platform ?? process.platform) !== "linux";
  const quietMs = options.quietMs ?? 100;
  const watchers = new Map<string, FSWatcher>();
  const pending = new Map<string, ReturnType<typeof setTimeout>>();
  let disposed = false;

  const host = (path: string): string => (path === "" ? root : join(root, ...path.split("/")));

  const report = (path: string): void => {
    if (disposed) return;
    clearTimeout(pending.get(path));
    pending.set(path, setTimeout(() => {
      pending.delete(path);
      void lstat(host(path)).then(
        (): FileChange["kind"] => "changed",
        (error: unknown): FileChange["kind"] => (errno(error) === "ENOENT" || errno(error) === "ENOTDIR" ? "deleted" : "changed"),
      ).then((kind) => {
        if (!disposed) onChange({ kind, path });
      });
    }, quietMs));
  };

  /** Close the watchers of `folder` and of every folder below it. */
  const drop = (folder: string): void => {
    for (const [path, watcher] of watchers) {
      if (folder === "" || path === folder || path.startsWith(`${folder}/`)) {
        watcher.close();
        watchers.delete(path);
      }
    }
  };

  const open = (folder: string, listener: (event: string, name: string | null) => void): void => {
    const watcher = watch(host(folder), { recursive }, listener);
    // An unhandled watcher error would end the main process. A folder that goes away reports one on some systems.
    watcher.on("error", () => {
      drop(folder);
      report(folder);
    });
    watchers.set(folder, watcher);
  };

  /** Linux: watch `folder` and every folder in it. The watcher goes on first, so nothing is made unseen. */
  const add = async (folder: string): Promise<void> => {
    if (disposed || watchers.has(folder)) return;
    try {
      open(folder, (event, name) => {
        if (name === null) return report(folder);
        if (TEMPORARY.test(name)) return;
        const path = child(folder, name);
        report(path);
        // A rename means an entry came, went or was replaced: whatever was watched under the name is stale.
        if (event !== "rename") return;
        drop(path);
        void lstat(host(path)).then(async (info) => {
          if (!info.isDirectory()) return;
          await add(path);
          // Files put there before the watcher was on are covered by reporting the folder again.
          report(path);
        }).catch(() => undefined);
      });
      const entries = await readdir(host(folder), { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) await add(child(folder, entry.name));
      }
    } catch (error) {
      // A folder that vanished or cannot be read is not watched; running out of watchers fails the whole watch.
      if (folder === "" || !GONE.has(errno(error))) throw error;
      drop(folder);
    }
  };

  const dispose = (): void => {
    disposed = true;
    drop("");
    for (const timer of pending.values()) clearTimeout(timer);
    pending.clear();
  };

  try {
    if (recursive) {
      open("", (_event, name) => {
        if (name === null) return report("");
        const path = name.replaceAll("\\", "/");
        if (!TEMPORARY.test(path.slice(path.lastIndexOf("/") + 1))) report(path);
      });
    } else {
      await add("");
    }
  } catch (error) {
    dispose();
    throw error;
  }
  return { dispose };
}
