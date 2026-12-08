import type { PlatformResult } from "@tk-reawakened/platform-services";

/** Shared host/UI protocol for docs/spec/editor/tileset-curation.md. Draft actions never write project files. */
export type CurationPaneId = "left" | "right";
export type CurationAssetKind = "legacy" | "native";
export interface CurationCandidate {
  readonly path: string;
  readonly kind: CurationAssetKind;
}
export interface CurationTilePicture {
  readonly width: number;
  readonly height: number;
  /** Row-major RGBA numbers survive the VS Code JSON boundary without another pixel representation. */
  readonly rgba: readonly number[];
}
export interface CurationTileRow {
  readonly index: number;
  readonly label: string;
  readonly identity: string | null;
  readonly picture: CurationTilePicture | null;
  readonly problem: string | null;
}
export interface CurationPane {
  readonly path: string;
  readonly kind: CurationAssetKind;
  readonly format: string;
  readonly tileCount: number;
  readonly selected: number | null;
  readonly pageStart: number;
  readonly rows: readonly CurationTileRow[];
  readonly changed: boolean;
}
export interface CurationUse {
  readonly path: string;
  readonly location: string;
  readonly message: string;
}
export interface CurationReviewFile {
  readonly path: string;
  readonly action: "create" | "replace" | "delete" | "unchanged";
  readonly beforeOrder: readonly string[];
  readonly afterOrder: readonly string[];
  readonly explanation: string;
}
export interface CurationReview {
  readonly id: string;
  readonly purpose: "initial" | "remaining" | "inverse";
  readonly files: readonly CurationReviewFile[];
  readonly knownUses: readonly CurationUse[];
  readonly uncertainUses: readonly CurationUse[];
  readonly rebuildPaths: readonly string[];
  readonly refusals: readonly CurationUse[];
  readonly changedIndices: boolean;
  readonly changedBrushFootprint: boolean;
  readonly nonAtomicCreation: boolean;
}
export interface CurationReceipt {
  readonly path: string;
  readonly status: "pending" | "writing" | "written" | "failed";
  readonly message: string | null;
}
export interface CurationRecoveryEntry {
  readonly id: string;
  readonly name: string;
  readonly files: readonly CurationReceipt[];
}
export interface CurationInsertionPreview {
  readonly kind: "gph" | "iso";
  readonly targetPath: string;
  readonly position: number;
  readonly total: number;
  readonly pageStart: number;
  readonly rows: readonly CurationTileRow[];
}
export interface CurationSnapshot {
  readonly owner: { readonly mainPath: string; readonly projectFolder: string };
  readonly candidates: readonly CurationCandidate[];
  readonly left: CurationPane | null;
  readonly right: CurationPane | null;
  readonly activePane: CurationPaneId;
  readonly columns: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly staged: boolean;
  readonly insertionPreview: CurationInsertionPreview | null;
  readonly needsRecovery: boolean;
  readonly review: CurationReview | null;
  readonly recovery: readonly CurationRecoveryEntry[];
  readonly acceptedUnsaved: readonly string[];
  readonly message: string | null;
  readonly published: boolean;
  readonly closed: boolean;
}
export type CurationOperation =
  | { readonly kind: "delete" }
  | { readonly kind: "blank" }
  | { readonly kind: "dedupe" }
  | { readonly kind: "move"; readonly position: number }
  | { readonly kind: "insert"; readonly position: number; readonly newTilePath: string | null }
  | { readonly kind: "duplicate"; readonly position: number; readonly newTilePath: string }
  | { readonly kind: "import-gph"; readonly position: number; readonly wildcard: string }
  | { readonly kind: "export-gph"; readonly destination: string };
export type CurationRequest =
  | { readonly action: "open"; readonly path: string }
  | { readonly action: "choose"; readonly pane: CurationPaneId; readonly path: string | null; readonly discardDraft: boolean }
  | { readonly action: "select"; readonly pane: CurationPaneId; readonly index: number | null }
  | { readonly action: "display"; readonly columns: number }
  | { readonly action: "page"; readonly pane: CurationPaneId; readonly start: number }
  | { readonly action: "insertion-preview-page"; readonly start: number }
  | { readonly action: "accept-insertion" | "cancel-insertion" }
  | { readonly action: "operate"; readonly operation: CurationOperation }
  | { readonly action: "undo" | "redo" | "review" | "discard" | "cancel" | "recovery-list" }
  | { readonly action: "confirm"; readonly reviewId: string; readonly acknowledgeIndices: boolean; readonly acknowledgeFootprint: boolean; readonly acknowledgeNonAtomic: boolean }
  | { readonly action: "recover"; readonly groupId: string; readonly mode: "remaining" | "inverse"; readonly repairPaths: readonly string[]; readonly adoptPaths: readonly string[] }
  | { readonly action: "history-review"; readonly source: { readonly kind: "timeline"; readonly entryId: string } | { readonly kind: "checkpoint"; readonly groupId: string; readonly path: string | null } }
  | { readonly action: "discard-accepted"; readonly path: string };

/** One host-owned session; the same receiving-boundary authority serves web and packaged VS Code. */
export interface TilesetCurationPort {
  /** A per-invocation receiving surface can close without closing the project's shared session. */
  dispatch(request: CurationRequest, isReceivingCurrent?: (() => boolean) | null): Promise<PlatformResult<CurationSnapshot>>;
}
