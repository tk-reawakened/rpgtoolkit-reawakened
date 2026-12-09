// Story 30.3: the native board inspector carries the selected tiles and their actions across the webview wire. The
// validators accept exactly the shapes the board publishes and refuse anything else, so a malformed message never
// reaches a board.
import { equal } from "node:assert/strict";
import { test } from "node:test";
import { isBoardBookmark, isInspectorAction, isInspectorState } from "../src/board-inspector-wire.ts";

const state = {
  mode: "tiles", objectMode: "vectors", selection: null, pointSelection: [], lockedGuides: [], layer: 0, busy: false, settings: false, revision: 3,
} as const;
const tiles = { layer: 0, x0: 1, y0: 2, x1: 3, y1: 2, columns: "-2", rows: "0" };

test("the inspector state carries selected tiles, and an older publisher without them is still valid", () => {
  equal(isInspectorState(state), true, "absent means no selected tiles");
  equal(isInspectorState({ ...state, tileSelection: null }), true);
  equal(isInspectorState({ ...state, tileSelection: tiles }), true);
  equal(isInspectorState({ ...state, tileSelection: { ...tiles, x0: -1 } }), false, "a negative cell is refused");
  equal(isInspectorState({ ...state, tileSelection: { ...tiles, columns: 2 } }), false, "the typed offset stays text");
  equal(isInspectorState({ ...state, tileSelection: { ...tiles, rows: "9".repeat(17) } }), false, "an overlong offset is refused");
  equal(isBoardBookmark({ ...state, tool: "select", hidden: [], hiddenObjectTypes: [], hiddenGuides: [], x: 0, y: 0, zoomIndex: 2 }), true,
    "a stored bookmark, which never holds a selection of tiles, still restores");
});

test("the tile actions cross the wire only in their exact shapes", () => {
  equal(isInspectorAction({ type: "tile-offset", columns: "2", rows: "-1" }), true);
  equal(isInspectorAction({ type: "tile-offset", columns: 2, rows: "-1" }), false);
  equal(isInspectorAction({ type: "move-tiles", copy: true }), true);
  equal(isInspectorAction({ type: "move-tiles" }), false);
  equal(isInspectorAction({ type: "erase-tiles" }), true);
  equal(isInspectorAction({ type: "clear-tiles" }), true);
  equal(isInspectorAction({ type: "paint-tiles" }), false, "an unknown action is refused");
});
