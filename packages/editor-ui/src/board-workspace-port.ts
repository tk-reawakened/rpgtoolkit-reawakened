import type { Colorref } from "@tk-reawakened/core";
import type { BoardEditorState, BoardObjectKind, BoardObjectSelection } from "@tk-reawakened/editor-model";

/** The small canvas-owned context that can follow the board into a separate host view. */
export interface BoardInspectorState {
  readonly mode: BoardEditorState["mode"];
  readonly objectMode: BoardObjectKind;
  readonly selection: BoardObjectSelection | null;
  readonly pointSelection: readonly number[];
  readonly lockedGuides: BoardEditorState["lockedGuides"];
  readonly layer: number;
  readonly busy: boolean;
  readonly settings: boolean;
  readonly revision: number;
}

/** Board gestures initiated in a separate inspector. An action names the state it was prepared from. */
export type BoardInspectorAction =
  | { readonly type: "settings"; readonly open: boolean }
  | { readonly type: "select"; readonly index: number | null }
  | { readonly type: "return-to-draft"; readonly selection: BoardObjectSelection }
  | { readonly type: "select-points"; readonly indices: readonly number[] }
  | { readonly type: "create" }
  | { readonly type: "remove" }
  | { readonly type: "move"; readonly index: number }
  | { readonly type: "pick-start" }
  | { readonly type: "set-start"; readonly column: number; readonly row: number; readonly layer: number }
  | { readonly type: "pick-transparent" };

/** Picking a colour can complete after the user has moved to another editor. */
export type BoardInspectorResult =
  | { readonly ok: true; readonly colour?: Colorref }
  | { readonly ok: false; readonly message: string };

/** Canvas view state, not a document snapshot. The host may keep it when it recreates a webview. */
export interface BoardCanvasBookmark {
  readonly mode: BoardEditorState["mode"];
  readonly tool: BoardEditorState["tool"];
  readonly layer: number;
  readonly x: number;
  readonly hidden: BoardEditorState["hidden"];
  readonly hiddenObjectTypes: BoardEditorState["hiddenObjectTypes"];
  readonly hiddenGuides: BoardEditorState["hiddenGuides"];
  readonly lockedGuides: BoardEditorState["lockedGuides"];
  readonly y: number;
  readonly zoomIndex: number;
  readonly selection: BoardObjectSelection | null;
  readonly revision: number;
  readonly settings: boolean;
}

/** Where one live canvas puts its inspector. Neither host gives the shelf ownership of the document. */
export type BoardWorkspacePort = {
  readonly kind: "local";
  readonly inspector: HTMLElement;
  reveal(): void;
  reportNotice(message: string): void;
} | {
  readonly kind: "separate";
  reveal(): void;
  publish(state: BoardInspectorState): void;
  listen(handler: (action: BoardInspectorAction, context: BoardInspectorState) => Promise<BoardInspectorResult>): () => void;
  loadBookmark(): BoardCanvasBookmark | null;
  storeBookmark(bookmark: BoardCanvasBookmark): void;
};
