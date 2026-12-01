import type { BoardInspectorAction, BoardInspectorResult, BoardInspectorState } from "@tk-reawakened/editor-ui";
import type { BridgeMessage, EditorHostRequest } from "./document-bridge.ts";

export type BoardCanvasRequest =
  | { readonly type: "board-inspector-state"; readonly state: BoardInspectorState }
  | { readonly type: "board-inspector-reveal" }
  | { readonly type: "board-inspector-result"; readonly requestId: number; readonly result: BoardInspectorResult };

export type BoardCanvasMessage = {
  readonly type: "board-inspector-action";
  readonly requestId: number;
  readonly action: BoardInspectorAction;
  readonly context: BoardInspectorState;
};

export type BoardShelfRequest = { readonly session: string } & (
  | { readonly type: "board-shelf-ready" }
  | { readonly type: "board-shelf-document"; readonly view: number; readonly packet: EditorHostRequest }
  | { readonly type: "board-shelf-action"; readonly view: number; readonly requestId: number; readonly action: BoardInspectorAction; readonly context: BoardInspectorState }
);

export type BoardShelfMessage = { readonly session: string } & BoardShelfPayload;
export type BoardShelfPayload =
  | { readonly type: "board-shelf-context"; readonly view: number | null; readonly state: BoardInspectorState | null; readonly refresh?: true }
  | { readonly type: "board-shelf-document"; readonly view: number; readonly packet: BridgeMessage }
  | { readonly type: "board-shelf-disposed"; readonly view: number }
  | { readonly type: "board-shelf-result"; readonly view: number; readonly requestId: number; readonly result: BoardInspectorResult }
  | { readonly type: "board-shelf-notice"; readonly message: string };

const family = (value: unknown): boolean => value === "vectors" || value === "programs" || value === "sprites" || value === "images";
const integer = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const object = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const selection = (value: unknown): boolean => object(value) && family(value.kind) && integer(value.index);
const indices = (value: unknown): boolean => Array.isArray(value) && value.every(integer);

export function isInspectorState(value: unknown): value is BoardInspectorState {
  return object(value) && (value.mode === "tiles" || family(value.mode))
    && family(value.objectMode)
    && (value.selection === null || selection(value.selection)) && indices(value.pointSelection)
    && integer(value.layer) && typeof value.busy === "boolean" && typeof value.settings === "boolean" && integer(value.revision);
}

export function isInspectorAction(value: unknown): value is BoardInspectorAction {
  if (!object(value)) return false;
  switch (value.type) {
    case "settings": return typeof value.open === "boolean";
    case "select": return value.index === null || integer(value.index);
    case "return-to-draft": return selection(value.selection);
    case "select-points": return indices(value.indices);
    case "move": return integer(value.index);
    case "set-start": return integer(value.column) && integer(value.row) && integer(value.layer);
    case "create": case "remove": case "pick-start": case "pick-transparent": return true;
    default: return false;
  }
}

export function sameInspectorTarget(a: BoardInspectorState, b: BoardInspectorState): boolean {
  return a.revision === b.revision && a.mode === b.mode && a.settings === b.settings
    && a.selection?.kind === b.selection?.kind && a.selection?.index === b.selection?.index;
}
