// The whole of what the editor page may ask the main process for. The preload offers these named calls and nothing else;
// the main process checks the sender and every argument again, because the page is not trusted with the file system.

import type { DirectoryEntry, FileStat, PlatformResult, ProjectHandle } from "@tk-reawakened/platform-services";

export const CHANNELS = {
  openProject: "tkr-editor:open-project",
  initialProject: "tkr-editor:initial-project",
  fs: "tkr-editor:fs",
} as const;

/** One file operation, always naming the project it was made for. */
export type FsRequest =
  | { readonly op: "list" | "read" | "createFolder" | "stat" | "delete"; readonly projectId: string; readonly path: string }
  | { readonly op: "readBounded"; readonly projectId: string; readonly path: string; readonly maxBytes: number }
  | { readonly op: "write"; readonly projectId: string; readonly path: string; readonly bytes: Uint8Array }
  | { readonly op: "rename"; readonly projectId: string; readonly path: string; readonly to: string };

export type FsValue = readonly DirectoryEntry[] | Uint8Array | FileStat | void;

export interface EditorBridge {
  /** The project named on the command line, if any. */
  initialProject(): Promise<PlatformResult<ProjectHandle> | null>;
  /** Show the folder picker. A cancelled choice is `unavailable`. */
  openProject(): Promise<PlatformResult<ProjectHandle>>;
  fs(request: FsRequest): Promise<PlatformResult<FsValue>>;
}
