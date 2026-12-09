import type { Colorref } from "@tk-reawakened/core";
import { boardObjectGuide, sameStoredValue, zoomOf, type BoardDocumentSnapshot, type BoardEditor, type BoardEditorState, type BoardObjectKind } from "@tk-reawakened/editor-model";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { BoardCanvasBookmark, BoardInspectorAction, BoardInspectorResult, BoardInspectorState, BoardTileSelection, BoardWorkspacePort } from "./board-workspace-port.ts";

interface BoardWorkspaceOptions {
  readonly port: BoardWorkspacePort | undefined;
  readonly editor: BoardEditor;
  readonly state: BoardEditorState;
  readonly objectMode: BoardObjectKind;
  readonly snapshot: BoardDocumentSnapshot;
  readonly colourPicking: boolean;
  getSnapshot(): BoardDocumentSnapshot;
  chooseStart(revision: number): void;
  setStart(column: number, row: number, layer: number, revision: number): Promise<boolean>;
  chooseColour(accept: (colour: Colorref) => void): void;
  /** The move/copy offset the board keeps for its selected tiles. */
  readonly tileOffset: { readonly columns: string; readonly rows: string };
  setTileOffset(columns: string, rows: string): void;
  moveTiles(copy: boolean): Promise<void>;
  eraseTiles(): Promise<void>;
}

const sameTiles = (a: BoardTileSelection | null | undefined, b: BoardEditorState["selection"]): boolean =>
  a == null ? b === null : b !== null && a.layer === b.layer && a.x0 === b.rect.x0 && a.y0 === b.rect.y0 && a.x1 === b.rect.x1 && a.y1 === b.rect.y1;

const OK: BoardInspectorResult = { ok: true };
const CLOSED: BoardInspectorResult = { ok: false, message: "The original board view closed. Nothing was changed." };
const STALE: BoardInspectorResult = { ok: false, message: "The original board selection changed. Nothing was changed." };
const FAILED: BoardInspectorResult = { ok: false, message: "The board action did not complete. Check the canvas for the reason." };

/** Connect the shelf to a particular live canvas. Never look up the active board while an action is completing. */
export function useBoardWorkspace(options: BoardWorkspaceOptions) {
  const { port, editor, state, objectMode, snapshot, colourPicking } = options;
  const live = useRef(true);
  const latest = useRef(options);
  latest.current = options;
  const [initial] = useState(() => port?.kind === "separate" ? port.loadBookmark() : null);
  const [settings, setSettings] = useState(initial?.settings ?? false);
  const waitingColour = useRef<((result: BoardInspectorResult) => void) | null>(null);
  const preferredSelection = useRef(state.objectSelection);
  const priorSelection = preferredSelection.current;
  if (priorSelection?.kind !== state.objectSelection?.kind || priorSelection?.index !== state.objectSelection?.index) {
    if (state.objectSelection !== null && settings) setSettings(false);
    preferredSelection.current = state.objectSelection;
  }
  const { mode, objectSelection, pointSelection, layer, busy, hidden, hiddenObjectTypes, hiddenGuides, lockedGuides } = state;
  const tiles = mode === "tiles" ? state.selection : null;
  const { columns, rows } = options.tileOffset;
  const tileSelection = useMemo<BoardTileSelection | null>(() => tiles === null ? null
    : { layer: tiles.layer, x0: tiles.rect.x0, y0: tiles.rect.y0, x1: tiles.rect.x1, y1: tiles.rect.y1, columns, rows },
  [tiles?.layer, tiles?.rect.x0, tiles?.rect.y0, tiles?.rect.x1, tiles?.rect.y1, columns, rows]);
  const projection = useMemo<BoardInspectorState>(() => ({
    mode, objectMode, selection: objectSelection, pointSelection, lockedGuides, layer, busy, settings, revision: snapshot.revision, tileSelection,
  }), [mode, objectMode, objectSelection, pointSelection, lockedGuides, layer, busy, settings, snapshot.revision, tileSelection]);
  const projected = useRef(projection);
  projected.current = projection;

  const run = async (action: BoardInspectorAction, captured: BoardInspectorState): Promise<BoardInspectorResult> => {
    if (!live.current) return CLOSED;
    const current = latest.current;
    const actual = editor.getState();
    const latestSnapshot = current.getSnapshot();
    if (captured.mode !== actual.mode || captured.selection?.kind !== actual.objectSelection?.kind
      || captured.selection?.index !== actual.objectSelection?.index || captured.revision !== latestSnapshot.revision
      || !sameStoredValue(captured.lockedGuides, actual.lockedGuides)) return STALE;
    if (action.type === "settings") { setSettings(action.open); return OK; }
    if (action.type === "tile-offset" || action.type === "move-tiles" || action.type === "erase-tiles" || action.type === "clear-tiles") {
      // A tile action belongs to the exact area the inspector showed; a selection changed since then is not redirected.
      if (!sameTiles(captured.tileSelection, actual.mode === "tiles" ? actual.selection : null) || actual.selection === null) return STALE;
      if (action.type === "tile-offset") { current.setTileOffset(action.columns, action.rows); return OK; }
      if (action.type === "clear-tiles") { editor.cancel(); return OK; }
      if (actual.busy || latestSnapshot.readOnly !== null) return FAILED;
      if (action.type === "erase-tiles") await current.eraseTiles();
      else await current.moveTiles(action.copy);
      return OK;
    }
    if (actual.busy || latestSnapshot.readOnly !== null) return FAILED;
    switch (action.type) {
      case "select": editor.selectObject(action.index); return OK;
      case "return-to-draft": editor.selectTarget(action.selection); return OK;
      case "select-points": editor.selectPoints(action.indices); return OK;
      case "create": return await editor.createObject() ? OK : FAILED;
      case "remove": return await editor.removeObject() ? OK : FAILED;
      case "move": return await editor.reorderObject(action.index) ? OK : FAILED;
      case "pick-start": current.chooseStart(captured.revision); return OK;
      case "set-start": return await current.setStart(action.column, action.row, action.layer, captured.revision) ? OK : FAILED;
      case "pick-transparent": return await new Promise((resolve: (result: BoardInspectorResult) => void) => {
        const target = actual.objectSelection;
        const record = target === null ? undefined : latestSnapshot[target.kind][target.index];
        if (record !== undefined && target !== null && actual.lockedGuides.includes(boardObjectGuide(target.kind, record))) {
          resolve({ ok: false, message: "This object's guide is locked. Unlock it in the scene outline to edit." });
          return;
        }
        waitingColour.current?.(FAILED);
        waitingColour.current = resolve;
        current.chooseColour((colour) => {
          if (waitingColour.current !== resolve) return;
          waitingColour.current = null;
          const now = projected.current;
          resolve(!live.current ? CLOSED : latest.current.getSnapshot().revision !== captured.revision
            || !sameStoredValue(now.lockedGuides, captured.lockedGuides)
            || now.selection?.kind !== captured.selection?.kind || now.selection?.index !== captured.selection?.index ? STALE : { ok: true, colour });
        });
      });
    }
  };
  const runLatest = useRef(run);
  runLatest.current = run;
  useLayoutEffect(() => {
    live.current = true;
    if (initial !== null) {
      editor.setMode(initial.mode);
      editor.setTool(initial.tool);
      editor.setLayer(initial.layer);
      for (const layer of initial.hidden) editor.setLayerVisible(layer, false);
      for (const type of initial.hiddenObjectTypes) editor.setObjectTypeVisible(type, false);
      for (const group of initial.hiddenGuides) editor.setGuideVisible(group, false);
      for (const group of initial.lockedGuides) editor.setGuideLocked(group, true);
      editor.setZoomIndex(initial.zoomIndex);
      const view = editor.getState().viewport;
      const scale = zoomOf(view);
      editor.scrollBy((initial.x - view.x) * scale, (initial.y - view.y) * scale);
      if (initial.selection !== null && initial.selection.kind === initial.mode && initial.revision === latest.current.getSnapshot().revision) {
        editor.selectObject(initial.selection.index);
        preferredSelection.current = editor.getState().objectSelection;
      }
    }
    const unsubscribe = port?.kind === "separate" ? port.listen((action, target) => runLatest.current(action, target)) : undefined;
    return () => {
      live.current = false;
      unsubscribe?.();
      waitingColour.current?.(CLOSED);
      waitingColour.current = null;
    };
  }, [port, editor, initial]);
  useLayoutEffect(() => {
    if (!colourPicking && waitingColour.current !== null) {
      waitingColour.current({ ok: false, message: "Colour picking was cancelled. Nothing was changed." });
      waitingColour.current = null;
    }
  }, [colourPicking]);
  useLayoutEffect(() => { if (port?.kind === "separate") port.publish(projection); }, [port, projection]);
  const { x, y, zoomIndex } = state.viewport;
  const { tool } = state;
  useLayoutEffect(() => {
    if (port?.kind !== "separate") return;
    const bookmark: BoardCanvasBookmark = {
      mode, tool, layer, hidden, hiddenObjectTypes, hiddenGuides, lockedGuides, x, y, zoomIndex,
      selection: objectSelection, revision: snapshot.revision, settings,
    };
    port.storeBookmark(bookmark);
  }, [port, mode, tool, layer, hidden, hiddenObjectTypes, hiddenGuides, lockedGuides, x, y, zoomIndex, objectSelection, snapshot.revision, settings]);
  return { projection, run, isLive: () => live.current, openSettings: () => { setSettings(true); port?.reveal(); } };
}
