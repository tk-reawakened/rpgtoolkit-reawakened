// The whole of what the editor page may ask the main process for. The preload offers these named calls and nothing else;
// the main process checks the sender and every argument again, because the page is not trusted with the file system.

import type { DirectoryEntry, FileChange, FileStat, PlatformResult, ProjectHandle } from "@tk-reawakened/platform-services";

export const CHANNELS = {
  openProject: "tkr-editor:open-project",
  initialProject: "tkr-editor:initial-project",
  fs: "tkr-editor:fs",
  watch: "tkr-editor:watch",
  unwatch: "tkr-editor:unwatch",
  fileChange: "tkr-editor:file-change",
  pickSavePath: "tkr-editor:pick-save-path",
} as const;

/** One file operation, always naming the project it was made for. */
export type FsRequest =
  | { readonly op: "list" | "read" | "createFolder" | "stat" | "delete"; readonly projectId: string; readonly path: string }
  | { readonly op: "readBounded"; readonly projectId: string; readonly path: string; readonly maxBytes: number }
  | { readonly op: "write"; readonly projectId: string; readonly path: string; readonly bytes: Uint8Array }
  | { readonly op: "rename"; readonly projectId: string; readonly path: string; readonly to: string };

export type FsValue = readonly DirectoryEntry[] | Uint8Array | FileStat | void;

/** One change another program (or the editor) made below the project, as the main process saw it. */
export interface ProjectFileChange {
  readonly projectId: string;
  readonly change: FileChange;
}

export interface EditorBridge {
  /** The project named on the command line, if any. */
  initialProject(): Promise<PlatformResult<ProjectHandle> | null>;
  /** Show the folder picker. A cancelled choice is `unavailable`. */
  openProject(): Promise<PlatformResult<ProjectHandle>>;
  fs(request: FsRequest): Promise<PlatformResult<FsValue>>;
  /** Start reporting the project's changes; asking again for the same project changes nothing. */
  watch(request: { readonly projectId: string }): Promise<PlatformResult<void>>;
  unwatch(request: { readonly projectId: string }): Promise<PlatformResult<void>>;
  /** Hear the changes of the watched project. Returns the call that stops listening. */
  onFileChange(listener: (event: ProjectFileChange) => void): () => void;
  /** Show the system's save window. The answer is a project-relative path, or `null` when nothing was chosen. */
  pickSavePath(request: { readonly projectId: string; readonly suggested: string }): Promise<PlatformResult<string | null>>;
}
