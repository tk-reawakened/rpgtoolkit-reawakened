// The whole of what the editor page may ask the main process for. The preload offers these named calls and nothing else;
// the main process checks the sender and every argument again, because the page is not trusted with the file system.

import type { DirectoryEntry, FileChange, FileStat, PlatformResult, ProjectHandle } from "@tk-reawakened/platform-services";

export interface RecentProjectSummary {
  readonly project: ProjectHandle;
  /** A path-free label that distinguishes projects with the same folder name. */
  readonly label: string;
}

export interface ProjectEntryCandidate {
  readonly candidateId: string;
  readonly project: ProjectHandle;
  /** Project-relative `.gam` files. */
  readonly mainPaths: readonly string[];
  /** Exact main selected from a file drop/OS open, or `null` for a folder. */
  readonly requestedMainPath: string | null;
}

export type ProjectEntryNotice =
  | { readonly kind: "candidate"; readonly candidate: ProjectEntryCandidate }
  | { readonly kind: "rejected"; readonly message: string };

export interface ProjectAssociationGuidance {
  readonly available: boolean;
  readonly message: string;
}

export const CHANNELS = {
  openProject: "tkr-editor:open-project",
  initialProject: "tkr-editor:initial-project",
  recentProjects: "tkr-editor:recent-projects",
  reopenProject: "tkr-editor:reopen-project",
  verifyProjectEntry: "tkr-editor:verify-project-entry",
  activateProject: "tkr-editor:activate-project",
  discardProjectEntry: "tkr-editor:discard-project-entry",
  associationGuidance: "tkr-editor:association-guidance",
  aboutVersion: "tkr-editor:about-version",
  openAboutLink: "tkr-editor:open-about-link",
  openHelpLink: "tkr-editor:open-help-link",
  stageDroppedProject: "tkr-editor:stage-dropped-project",
  projectEntryNotice: "tkr-editor:project-entry-notice",
  fs: "tkr-editor:fs",
  scm: "tkr-editor:scm",
  watch: "tkr-editor:watch",
  unwatch: "tkr-editor:unwatch",
  fileChange: "tkr-editor:file-change",
  pickSavePath: "tkr-editor:pick-save-path",
} as const;

/** One file operation, always naming the project it was made for. */
export type FsRequest =
  | { readonly op: "list" | "read" | "readLink" | "createFolder" | "stat" | "delete"; readonly projectId: string; readonly path: string }
  | { readonly op: "readBounded"; readonly projectId: string; readonly path: string; readonly maxBytes: number }
  | { readonly op: "write"; readonly projectId: string; readonly path: string; readonly bytes: Uint8Array }
  | { readonly op: "rename"; readonly projectId: string; readonly path: string; readonly to: string };

export type FsValue = readonly DirectoryEntry[] | Uint8Array | FileStat | string | void;

/** One change another program (or the editor) made below the project, as the main process saw it. */
export interface ProjectFileChange {
  readonly projectId: string;
  readonly change: FileChange;
}

export interface EditorBridge {
  /** Whether native filesystem paths use Windows separators. */
  readonly windowsPathSemantics: boolean;
  /** Stage the command-line project or game without changing the active project. */
  initialProject(): Promise<PlatformResult<ProjectEntryCandidate> | null>;
  /** Show the folder picker and stage its result without changing the active project. */
  openProject(): Promise<PlatformResult<ProjectEntryCandidate>>;
  /** Return recent project handles only; native paths remain in the main process. */
  recentProjects(): Promise<PlatformResult<readonly RecentProjectSummary[]>>;
  /** Revalidate a recent project id and stage its original main through the normal entry flow. */
  reopenProject(request: { readonly projectId: string }): Promise<PlatformResult<ProjectEntryCandidate>>;
  /** Validate a candidate main in the main process and return its content digest. */
  verifyProjectEntry(request: { readonly candidateId: string; readonly mainPath: string }): Promise<PlatformResult<{ readonly digest: string }>>;
  /** Activate only the exact main validated for this candidate. */
  activateProject(request: { readonly candidateId: string; readonly mainPath: string; readonly digest: string }): Promise<PlatformResult<ProjectHandle>>;
  /** Discard a staged candidate without affecting the active project. */
  discardProjectEntry(request: { readonly candidateId: string }): Promise<PlatformResult<void>>;
  /** Guidance only: the application never changes or claims the OS association choice. */
  associationGuidance(): Promise<PlatformResult<ProjectAssociationGuidance>>;
  /** Read the desktop application's own version for the About dialog. */
  aboutVersion(): Promise<PlatformResult<string>>;
  /** Open only one of the About dialog's fixed external destinations. */
  openAboutLink(url: string): Promise<PlatformResult<void>>;
  /** Receive a file/folder launch or a refusal without exposing a native path to the page. */
  onProjectEntryNotice(listener: (notice: ProjectEntryNotice) => void): () => void;
  fs(request: FsRequest): Promise<PlatformResult<FsValue>>;
  /** Start reporting the project's changes; asking again for the same project changes nothing. */
  watch(request: { readonly projectId: string }): Promise<PlatformResult<string>>;
  unwatch(request: { readonly projectId: string; readonly watchId: string }): Promise<PlatformResult<void>>;
  /** Hear the changes of the watched project. Returns the call that stops listening. */
  onFileChange(listener: (event: ProjectFileChange) => void): () => void;
  /** Show the system's save window. The answer is a project-relative path, or `null` when nothing was chosen. */
  pickSavePath(request: { readonly projectId: string; readonly suggested: string }): Promise<PlatformResult<string | null>>;
}
