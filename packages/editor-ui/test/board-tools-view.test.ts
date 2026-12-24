// The board canvas and tile tools of story 12.10 in the real view, on a top-down board and both isometric layouts, under
// the same DOM shim as the other view tests: pointer gestures on the canvas, keyboard paths, layer visibility, undo and
// redo, the retained brush (a tile, a dropped tile and a whole tile bitmap), and what is and is not an edit.
import { after, before, test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import {
  createCommandRegistry,
  boardExtent,
  boardTileAt,
  boardToScreen,
  buildNewBoard,
  cellCentre,
  clampViewport,
  createBoardDocument,
  createDocumentIdentity,
  DEFAULT_EDITOR_PREFERENCES,
  pixelToCell,
  previewBoard,
  type BoardCoordSystem,
  type BoardDocument,
  type BoardPreviewRequest,
  type Cell,
  type EditorPreferences,
} from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { TILE_BITMAP_MAGIC, writeTileBitmap, type TileBitmap } from "@tk-reawakened/editor-model/testing";
import { createBrowserSession, type BrowserSession } from "../dist/brush.js";
import type { BoardPreferencesSource, BoardViewDocument, ViewHandle } from "../src/mount.ts";
import type { mount as MountFn, BoardInspectorAction, BoardInspectorResult, BoardInspectorState, BoardWorkspacePort } from "../src/index.ts";
import { exampleTileset } from "./fixtures.ts";

import { connectEditorCommands } from "../dist/editor-commands.js";

const PATH = "Boards/map.brd";
const GRASS = "village.tst1";
const ROCK = "village.tst2";

let mount: typeof MountFn;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  // The DOM shim must exist before the view module loads, so the import cannot be static.
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
});

after(() => GlobalRegistrator.unregister());

interface Setup {
  readonly host: MemoryPlatformServices;
  readonly doc: BoardDocument;
  readonly session: BrowserSession;
  readonly el: HTMLElement;
  readonly previews: BoardPreviewRequest[];
  readonly centre: Cell;
  prefs: EditorPreferences;
  dispose(): void;
}

async function setup(system: BoardCoordSystem, options: { undo?: boolean; layers?: number; size?: number; files?: Record<string, Uint8Array>; boardWorkspace?: BoardWorkspacePort } = {}): Promise<Setup> {
  const built = buildNewBoard({ name: "map", coordSystem: system, pixelCoordinates: false, width: options.size ?? 8, height: options.size ?? 8, layers: options.layers ?? 2, backgroundImage: "", template: null });
  if (!built.ok) throw new Error(built.message);
  const host = createMemoryPlatformServices({ files: { [PATH]: built.bytes, "Tiles/village.tst": exampleTileset(), ...(options.files ?? {}) } });
  const opened = createBoardDocument(host.fs, createDocumentIdentity("memory-project", PATH), built.bytes);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const doc = opened.document;
  const session = createBrowserSession();
  const previews: BoardPreviewRequest[] = [];
  const view: BoardViewDocument = {
    kind: doc.kind,
    identity: doc.identity,
    getSnapshot: () => doc.getSnapshot(),
    subscribe: (listener) => doc.subscribe(listener),
    apply: (command) => doc.apply(command),
    save: () => doc.save(),
    resolveConflict: (choice) => doc.resolveConflict(choice),
    preview: async (request) => {
      previews.push(request ?? {});
      const preview = await previewBoard(host.fs, "memory-project", doc.serialize(), request);
      return preview.ok ? { ok: true, width: preview.width, height: preview.height, rgba: preview.rgba, warnings: preview.warnings, objectBounds: preview.objectBounds } : preview;
    },
    ...(options.undo === false ? {} : { undo: () => doc.undo(), redo: () => doc.redo() }),
  };
  const el = document.createElement("div");
  document.body.append(el);
  const board = doc.getSnapshot();
  const extent = boardExtent(board);
  const centre = pixelToCell(board, extent.width / 2, extent.height / 2);
  if (centre === null) throw new Error("no centre cell");
  const state: Setup = { host, doc, session, el, previews, centre, prefs: { ...DEFAULT_EDITOR_PREFERENCES, revertToDrawAfterFlood: true, recursiveFlood: false }, dispose: () => handle?.dispose() };
  const source: BoardPreferencesSource = { get: () => state.prefs, subscribe: () => () => undefined };
  let handle: ViewHandle | undefined;
  await act(() => {
    handle = mount(el, { nativeRegionBrushAuthoring: null, document: view, services: host, browser: { session, fs: host.fs, layout: { projectFolder: "" }, curationPort: null }, boardPreferences: source,
      ...(options.boardWorkspace === undefined ? {} : { boardWorkspace: options.boardWorkspace }) });
  });
  await settle();
  if (handle === undefined) throw new Error("no view");
  return state;
}

/** Let the asynchronous file reads and pictures finish: each turn is one pass of the event loop, never a wait on the clock. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 12; turn += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
  }
};

const brush = async (s: Setup, tile: string): Promise<void> => {
  await act(() => s.session.update({ selection: { kind: "tiles", path: "Tiles/village.tst", reference: tile, label: `brush ${tile}`, boardTile: tile } as never }));
};

const canvas = (s: Setup): HTMLCanvasElement => {
  const found = s.el.querySelector<HTMLCanvasElement>("canvas.tkr-board-canvas");
  if (found === null) throw new Error("no canvas");
  return found;
};

/** The screen position of a cell's middle in the view's first, unscrolled viewport. */
function screenOf(s: Setup, cell: Cell): { x: number; y: number } {
  const board = s.doc.getSnapshot();
  const viewport = clampViewport(board, { x: 0, y: 0, zoomIndex: 2, width: canvas(s).width, height: canvas(s).height });
  const centre = cellCentre(board, cell.x, cell.y);
  return boardToScreen(viewport, centre.x, centre.y);
}

function pointer(type: string, position: { x: number; y: number }, extra: { ctrl?: boolean; shift?: boolean; button?: number } = {}): Event {
  const event = new MouseEvent(type, { clientX: position.x, clientY: position.y, button: extra.button ?? 0, ctrlKey: extra.ctrl === true, shiftKey: extra.shift === true, bubbles: true, cancelable: true });
  return event;
}

async function gesture(s: Setup, from: Cell, to: Cell, extra: { ctrl?: boolean } = {}): Promise<void> {
  const target = canvas(s);
  await act(() => { target.dispatchEvent(pointer("pointerdown", screenOf(s, from), extra)); });
  await act(() => { target.dispatchEvent(pointer("pointermove", screenOf(s, to), extra)); });
  await act(async () => { target.dispatchEvent(pointer("pointerup", screenOf(s, to), extra)); await Promise.resolve(); });
  await settle();
}

const click = (s: Setup, cell: Cell): Promise<void> => gesture(s, cell, cell);

const near = (s: Setup, dx: number, dy: number): Cell => ({ x: s.centre.x + dx, y: s.centre.y + dy });
const tileAt = (s: Setup, layer: number, cell: Cell): string | null => boardTileAt(s.doc.getSnapshot(), layer, cell.x, cell.y);
const tool = (s: Setup, name: string): HTMLButtonElement => {
  const found = s.el.querySelector<HTMLButtonElement>(`[data-tool="${name}"]`);
  if (found === null) throw new Error(`no ${name} tool`);
  return found;
};
/** Story 30.3: the board's modes are a menu; choose one as a person does. */
const chooseMode = async (s: Setup, mode: string): Promise<void> => {
  await act(() => button(s, ".tkr-board-mode-menu > button").click());
  await act(() => button(s, `[role="menuitemradio"][data-board-mode="${mode}"]`).click());
};

const button = (s: Setup, selector: string): HTMLButtonElement => {
  const found = s.el.querySelector<HTMLButtonElement>(selector);
  if (found === null) throw new Error(`no ${selector}`);
  return found;
};
const key = (s: Setup, target: Element, init: KeyboardEventInit): Promise<void> | void => act(() => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
const alerts = (s: Setup): string[] => [...s.el.querySelectorAll('[role="alert"]')].map((node) => node.textContent ?? "");

const LAYOUTS: readonly [string, BoardCoordSystem][] = [["top-down", "2d"], ["iso-stacked", "iso-stacked"], ["iso-rotated", "iso-rotated"]];

for (const [name, system] of LAYOUTS) {
  test(`${name}: a pointer click draws the retained brush as one host-reported edit, and Undo and Redo move through it`, async () => {
    const s = await setup(system);
    await brush(s, GRASS);
    const before = s.doc.serialize();
    await click(s, s.centre);
    equal(tileAt(s, 0, s.centre), GRASS);
    equal(s.host.editedEvents.length, 1, "one gesture, one document.edited message");
    match(s.host.editedEvents[0]?.label ?? "", /Draw 1 cell on layer 1/);
    await act(() => button(s, ".tkr-board-undo").click());
    deepEqual(s.doc.serialize(), before);
    equal(button(s, ".tkr-board-undo").disabled, true);
    equal(button(s, ".tkr-board-redo").disabled, false);
    await act(() => button(s, ".tkr-board-redo").click());
    equal(tileAt(s, 0, s.centre), GRASS);
    await key(s, s.el.querySelector("section")!, { key: "z", ctrlKey: true });
    equal(tileAt(s, 0, s.centre), "", "Ctrl+Z undoes");
    await key(s, s.el.querySelector("section")!, { key: "z", ctrlKey: true, shiftKey: true });
    equal(tileAt(s, 0, s.centre), GRASS, "Ctrl+Shift+Z redoes");
    deepEqual(alerts(s), []);
  });

  test(`${name}: a drag is one edit and the picture follows the document`, async () => {
    const s = await setup(system);
    await brush(s, ROCK);
    await gesture(s, near(s, -2, -1), near(s, 2, 1));
    equal(s.host.editedEvents.length, 1);
    ok(s.previews.length >= 2, "the picture was composed again after the edit");
    equal(tileAt(s, 0, near(s, -2, -1)), ROCK);
    equal(tileAt(s, 0, near(s, 2, 1)), ROCK);
  });

  test(`${name}: selecting, scrolling, zooming, layer visibility and the grid are not edits`, async () => {
    const s = await setup(system, { layers: 3 });
    await brush(s, GRASS);
    await click(s, s.centre);
    ok((await s.doc.save()).ok);
    const bytes = s.doc.serialize();
    const events = s.host.editedEvents.length;
    await act(() => tool(s, "select").click());
    await gesture(s, near(s, -1, -1), near(s, 1, 1));
    ok(s.el.querySelector(".tkr-board-selection") !== null);
    await act(() => tool(s, "scroll").click());
    await gesture(s, near(s, 0, 0), near(s, 1, 1));
    await act(() => button(s, ".tkr-board-zoom-in").click());
    await act(() => button(s, ".tkr-board-zoom-out").click());
    await act(() => button(s, ".tkr-board-grid-toggle").click());
    await act(() => button(s, ".tkr-board-only-current").click());
    await act(() => button(s, ".tkr-board-show-all").click());
    equal(s.doc.getSnapshot().dirty, false);
    equal(s.host.editedEvents.length, events);
    deepEqual(s.doc.serialize(), bytes);
  });

  test(`${name}: hiding a layer asks for a picture without it, never hides the current layer, and edits nothing`, async () => {
    const s = await setup(system, { layers: 3 });
    const boxes = [...s.el.querySelectorAll<HTMLInputElement>('.tkr-board-layers-disclosure input[type="checkbox"]')];
    equal(boxes.length, 4, "three layers and the background");
    equal(boxes[0]?.disabled, true, "the current layer's box is disabled");
    equal(boxes[3]?.disabled, true, "a board with no background image has no background to show");
    await act(() => { boxes[2]!.click(); });
    await settle();
    deepEqual(s.previews.at(-1)?.visibleLayers, [0, 1]);
    equal(s.previews.at(-1)?.showBackground, true);
    await act(() => button(s, ".tkr-board-only-current").click());
    await settle();
    deepEqual(s.previews.at(-1)?.visibleLayers, [0]);
    equal(s.previews.at(-1)?.showBackground, false);
    await act(() => button(s, ".tkr-board-show-all").click());
    await settle();
    deepEqual(s.previews.at(-1)?.visibleLayers, [0, 1, 2]);
    equal(s.previews.at(-1)?.showBackground, true);
    const layerSelect = s.el.querySelector<HTMLSelectElement>(".tkr-board-row select");
    ok(layerSelect !== null);
    await act(() => { layerSelect.value = "2"; layerSelect.dispatchEvent(new Event("change", { bubbles: true })); });
    equal(s.doc.getSnapshot().dirty, false);
    equal(s.host.editedEvents.length, 0);
  });

  test(`${name}: the keyboard reaches every tool: shortcuts pick the tool and Space applies it at the cell`, async () => {
    const s = await setup(system);
    await brush(s, GRASS);
    const section = s.el.querySelector("section")!;
    await key(s, section, { key: "s" });
    equal(tool(s, "select").getAttribute("aria-pressed"), "true");
    await key(s, section, { key: "d" });
    equal(tool(s, "draw").getAttribute("aria-pressed"), "true");
    const label = `Column ${s.centre.x + 1}, row ${s.centre.y + 1}:`;
    const cell = (): HTMLButtonElement => s.el.querySelector<HTMLButtonElement>(`[aria-label^="${label}"]`)!;
    await act(() => cell().click());
    await key(s, cell(), { key: " " });
    await settle();
    equal(tileAt(s, 0, s.centre), GRASS);
    equal(s.host.editedEvents.length, 1);
    await key(s, section, { key: "e" });
    await key(s, cell(), { key: " " });
    await settle();
    equal(tileAt(s, 0, s.centre), "");
    await key(s, section, { key: "s" });
    await key(s, cell(), { key: " " });
    await key(s, cell(), { key: "ArrowRight" });
    await key(s, s.el.querySelector(".tkr-board-canvas")!, { key: " " });
    ok(s.el.querySelector(".tkr-board-selection")?.textContent?.includes("columns"));
    await key(s, section, { key: "Escape" });
    equal(s.host.editedEvents.length, 2, "selecting and cancelling made no edit");
  });
}

test("a typed letter in a text field is text, not a tool shortcut", async () => {
  const s = await setup("2d");
  const field = s.el.querySelector<HTMLInputElement>('input[type="text"]')!;
  await key(s, field, { key: "e" });
  equal(tool(s, "draw").getAttribute("aria-pressed"), "true");
});

test("the rectangle tool is available on every layout, including iso-stacked, and draws hollow and filled with the pointer", async () => {
  for (const system of ["2d", "iso-stacked", "iso-rotated"] as const) {
    const s = await setup(system);
    equal(tool(s, "rectangle").disabled, false, `${system}: the Rectangle tool is offered`);
    await brush(s, GRASS);
    await act(() => tool(s, "rectangle").click());
    await gesture(s, near(s, -2, -1), near(s, 2, 1));
    equal(s.host.editedEvents.length, 1, `${system}: one rectangle is one edit`);
    const hollow = s.el.querySelectorAll(`.tkr-board-cell[aria-label$=": ${GRASS}"]`).length;
    ok(hollow >= 6, `${system}: ${hollow} cells on the edge`);
    await gesture(s, near(s, -2, -1), near(s, 2, 1), { ctrl: true });
    const filled = s.el.querySelectorAll(`.tkr-board-cell[aria-label$=": ${GRASS}"]`).length;
    ok(filled > hollow, `${system}: Ctrl fills it (${filled} > ${hollow})`);
    equal(s.host.editedEvents.length, 2);
  }
});

test("Draw with no brush explains what to do and edits nothing", async () => {
  const s = await setup("2d");
  await click(s, s.centre);
  match(alerts(s).join(" "), /Choose brush first/);
  equal(s.doc.getSnapshot().dirty, false);
});

test("flood fill follows the preferences: it returns to Draw, and fills across layers when asked", async () => {
  const s = await setup("2d");
  await brush(s, ROCK);
  await act(() => tool(s, "flood").click());
  await click(s, s.centre);
  equal(tool(s, "draw").getAttribute("aria-pressed"), "true", "back to Draw after a flood by default");
  equal(tileAt(s, 1, s.centre), "", "only the current layer");
  ok((await Promise.resolve(s.doc.undo())).ok);
  s.prefs = { ...DEFAULT_EDITOR_PREFERENCES, revertToDrawAfterFlood: false, recursiveFlood: true };
  await act(() => tool(s, "flood").click());
  await click(s, s.centre);
  equal(tool(s, "flood").getAttribute("aria-pressed"), "true");
  equal(tileAt(s, 1, s.centre), ROCK, "the fill continued through the other layer");
  equal(s.host.editedEvents.length, 2);
});

test("the dropper makes a board tile the retained brush and changes no document", async () => {
  const s = await setup("2d");
  await brush(s, ROCK);
  await click(s, s.centre);
  const edits = s.host.editedEvents.length;
  await act(() => s.session.update({ selection: null }));
  await act(() => tool(s, "dropper").click());
  await click(s, s.centre);
  const picked = s.session.getSnapshot().selection;
  equal(picked?.boardTile, ROCK);
  equal(picked?.path, "Tiles/village.tst");
  equal(picked?.label, "village.tst tile 2");
  equal(s.host.editedEvents.length, edits, "picking is not an edit");
  await act(() => tool(s, "draw").click());
  await click(s, near(s, 1, 0));
  equal(tileAt(s, 0, near(s, 1, 0)), ROCK, "the picked tile is the brush");
});

test("a tile bitmap chosen in the browser is stamped whole in one edit, and a stamp that does not fit is refused whole", async () => {
  const bitmap: TileBitmap = {
    magic: TILE_BITMAP_MAGIC,
    major: 3,
    minor: 0,
    width: 2,
    height: 1,
    // x outer, y inner, one padding row: (x, y) is x × 2 + y.
    cells: [
      { tile: GRASS, r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 },
      { tile: ROCK, r: 9, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 }, { tile: "", r: 0, g: 0, b: 0 },
    ],
    residue: new Uint8Array(),
  };
  const written = writeTileBitmap(bitmap);
  ok(written.ok);
  const s = await setup("2d", { files: { "Bitmap/house.tbm": written.value } });
  s.session.update({ selection: { kind: "bitmaps", path: "Bitmap/house.tbm", reference: "house.tbm", label: "house.tbm", boardTile: null } as never });
  await settle();
  match(s.el.querySelector(".tkr-board-brush-state")?.textContent ?? "", /Stamp: house\.tbm, 2 × 1 cells/);
  await click(s, near(s, 0, 0));
  equal(tileAt(s, 0, near(s, 0, 0)), GRASS);
  equal(tileAt(s, 0, near(s, 1, 0)), ROCK);
  equal(s.host.editedEvents.length, 1, "the whole grid is one edit");
  await act(() => button(s, ".tkr-board-undo").click());
  equal(tileAt(s, 0, near(s, 1, 0)), "");
  await click(s, { x: 7, y: 7 });
  match(alerts(s).join(" "), /Doesn't fit here · house\.tbm · 2 × 1 cells/);
  equal(s.host.editedEvents.length, 1);
});

test("a tile bitmap that cannot be read is explained and is no brush", async () => {
  const s = await setup("2d", { files: { "Bitmap/bad.tbm": new Uint8Array([1, 2, 3]) } });
  s.session.update({ selection: { kind: "bitmaps", path: "Bitmap/bad.tbm", reference: "bad.tbm", label: "bad.tbm", boardTile: null } as never });
  await settle();
  match(s.el.querySelector(".tkr-board-brush-state")?.textContent ?? "", /^Unsupported tile bitmap · /);
  await click(s, s.centre);
  equal(s.doc.getSnapshot().dirty, false);
});

test("a host that owns the undo stack gets no Undo button and is told to use its own", async () => {
  const s = await setup("2d", { undo: false });
  equal(s.el.querySelector(".tkr-board-undo"), null);
  match(s.el.textContent ?? "", /Use this editor's own Undo and Redo/);
});

test("select, then move the selection by numbers: one edit that Undo takes back, and a move off the board is refused", async () => {
  const s = await setup("2d");
  await brush(s, GRASS);
  await click(s, s.centre);
  await act(() => tool(s, "select").click());
  await click(s, s.centre);
  const columns = s.el.querySelector<HTMLInputElement>('.tkr-board-selection input[type="number"]')!;
  await act(() => { columns.value = "2"; columns.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button(s, ".tkr-board-move").click(); await Promise.resolve(); });
  await settle();
  equal(tileAt(s, 0, s.centre), "");
  equal(tileAt(s, 0, near(s, 2, 0)), GRASS);
  equal(s.host.editedEvents.length, 2);
  await act(() => { columns.value = "40"; columns.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { button(s, ".tkr-board-move").click(); await Promise.resolve(); });
  await settle();
  match(alerts(s).join(" "), /off the board/);
  equal(s.host.editedEvents.length, 2);
  await act(async () => { button(s, ".tkr-board-erase-selection").click(); await Promise.resolve(); });
  await settle();
  equal(tileAt(s, 0, near(s, 2, 0)), "");
});

test("pointing at a place off an iso-rotated board's picture is explained and edits nothing, and its grid cells are marked off the board", async () => {
  const s = await setup("iso-rotated");
  await brush(s, GRASS);
  const off = s.el.querySelector('[aria-label$="off the board"]');
  ok(off !== null, "the square stored grid has cells with no place on the picture");
  equal(off.getAttribute("aria-disabled"), "true");
  await act(() => { canvas(s).dispatchEvent(pointer("pointerdown", { x: 2, y: 2 })); });
  await act(async () => { canvas(s).dispatchEvent(pointer("pointerup", { x: 2, y: 2 })); await Promise.resolve(); });
  match(s.el.querySelector(".tkr-board-message")?.textContent ?? "", /^Outside board$/);
  equal(s.doc.getSnapshot().dirty, false);
});

test("clicking the canvas puts the focus in the board, so Escape, Undo and the tool keys reach it instead of the page", async () => {
  const s = await setup("2d");
  await brush(s, GRASS);
  await click(s, s.centre);
  equal(document.activeElement, canvas(s), "the canvas holds the focus after a click on it");
  equal(canvas(s).getAttribute("tabindex"), "0", "the same board surface is reachable by Tab");
  await key(s, document.activeElement!, { key: "z", ctrlKey: true });
  equal(tileAt(s, 0, s.centre), "", "Ctrl+Z from the canvas undoes");
  await key(s, document.activeElement!, { key: "e" });
  equal(tool(s, "erase").getAttribute("aria-pressed"), "true", "a tool key from the canvas picks the tool");
  await act(() => tool(s, "select").click());
  await gesture(s, near(s, -1, -1), near(s, 1, 1));
  ok(s.el.querySelector(".tkr-board-selection")?.textContent?.includes("columns"));
  await key(s, document.activeElement!, { key: "Escape" });
  // Selected tiles shows only while tiles are selected (story 30.3), so a cleared selection removes it.
  equal(s.el.querySelector(".tkr-board-selection"), null, "Escape from the canvas clears the selection");
});

test("flood preferences are read when the gesture happens: a change after the view was drawn is the one used", async () => {
  const s = await setup("2d");
  await brush(s, ROCK);
  await act(() => tool(s, "flood").click());
  // Changed with no render in between: the view must read the source, not what it last drew with.
  s.prefs = { ...DEFAULT_EDITOR_PREFERENCES, revertToDrawAfterFlood: false, recursiveFlood: true };
  await click(s, s.centre);
  equal(tool(s, "flood").getAttribute("aria-pressed"), "true", "the tool stayed, as the new preference says");
  equal(tileAt(s, 1, s.centre), ROCK, "and the fill went through the other layer");
});

/** The rendered canvas of a view: what the last `drawImage` onto the board canvas took its pixels from (the engine's picture). */
function captureRenderedPicture(): { pixelAt(canvas: HTMLCanvasElement, x: number, y: number): string; restore(): void } {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
  const pictures = new WeakMap<HTMLCanvasElement, { data: Uint8ClampedArray; width: number }>();
  const shown = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: function (this: HTMLCanvasElement) {
      const canvas = this;
      const noop = (): void => undefined;
      return new Proxy({}, {
        get: (_target, property) => {
          if (property === "putImageData") return (image: ImageData) => { pictures.set(canvas, { data: image.data, width: image.width }); };
          if (property === "drawImage") return (source: HTMLCanvasElement) => { shown.set(canvas, source); };
          if (property === "createImageData") return (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });
          return noop;
        },
        set: () => true,
      }) as unknown as CanvasRenderingContext2D;
    },
  });
  return {
    pixelAt(canvas, x, y) {
      const source = shown.get(canvas);
      const picture = source === undefined ? undefined : pictures.get(source);
      if (picture === undefined) return "not drawn";
      const at = (y * picture.width + x) * 4;
      return [...picture.data.subarray(at, at + 4)].join(",");
    },
    restore() {
      if (descriptor !== undefined) Object.defineProperty(HTMLCanvasElement.prototype, "getContext", descriptor);
    },
  };
}

test("a stamp that changes only the shading redraws the canvas, and so do its undo and redo (rendered pixels)", async () => {
  const bitmap: TileBitmap = {
    magic: TILE_BITMAP_MAGIC,
    major: 3,
    minor: 0,
    width: 1,
    height: 1,
    cells: [
      { tile: ROCK, r: 90, g: 0, b: -60 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
    ],
    residue: new Uint8Array(),
  };
  const written = writeTileBitmap(bitmap);
  ok(written.ok);
  const rendering = captureRenderedPicture();
  try {
    const s = await setup("2d", { files: { "Bitmap/tint.tbm": written.value } });
    await brush(s, ROCK);
    await click(s, s.centre);
    await settle();
    const target = canvas(s);
    const pixel = (): string => rendering.pixelAt(target, s.centre.x * 32 + 16, s.centre.y * 32 + 16);
    const plain = pixel();
    ok(plain !== "not drawn" && !plain.startsWith("0,0,0,"), `the tile is drawn: ${plain}`);
    // The stamp's one cell is the tile already there, so only the shading changes.
    await act(() => s.session.update({ selection: { kind: "bitmaps", path: "Bitmap/tint.tbm", reference: "tint.tbm", label: "tint.tbm", boardTile: null } as never }));
    await settle();
    const edits = s.host.editedEvents.length;
    await click(s, s.centre);
    await settle();
    equal(s.host.editedEvents.length, edits + 1, "a shade-only stamp is an edit");
    const tinted = pixel();
    ok(tinted !== plain, `the canvas shows the tint: ${plain} then ${tinted}`);
    await act(() => button(s, ".tkr-board-undo").click());
    await settle();
    equal(pixel(), plain, "the canvas shows the undo");
    await act(() => button(s, ".tkr-board-redo").click());
    await settle();
    equal(pixel(), tinted, "the canvas shows the redo");
  } finally {
    rendering.restore();
  }
});

test("a preference changed with no render in between is the one the next keyboard gesture uses", async () => {
  const s = await setup("2d");
  await brush(s, ROCK);
  await act(() => tool(s, "flood").click());
  const first = (): HTMLCanvasElement => s.el.querySelector<HTMLCanvasElement>(".tkr-board-canvas")!;
  // The source changes and Space follows in the same turn: Space on a cell sets the cursor and applies the tool in one
  // handler, so the view has not drawn again since the source changed. A copy taken at the last render would be stale.
  s.prefs = { ...DEFAULT_EDITOR_PREFERENCES, revertToDrawAfterFlood: false, recursiveFlood: true };
  await act(() => { first().dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })); });
  await settle();
  equal(tool(s, "flood").getAttribute("aria-pressed"), "true", "the new 'stay on Flood' preference was used");
  equal(tileAt(s, 1, { x: 0, y: 0 }), ROCK, "and the new 'across layers' preference was used");
  // And back the other way with the same shortcut.
  await act(() => tool(s, "flood").click());
  s.prefs = { ...DEFAULT_EDITOR_PREFERENCES, revertToDrawAfterFlood: true, recursiveFlood: false };
  await brush(s, GRASS);
  await act(() => { first().dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true })); });
  await settle();
  equal(tool(s, "draw").getAttribute("aria-pressed"), "true", "the changed 'return to Draw' preference was used");
});


test("real board icon tools, selection and Save are commands without asset-list entries", async () => {
  const s = await setup("2d", { size: 2, layers: 1 });
  s.el.classList.add("tkr-editor-slot");
  const commands = createCommandRegistry();
  const disconnect = connectEditorCommands(s.el, commands);
  try {
    for (const label of ["Draw", "Select", "Flood fill", "Erase", "Rectangle", "Dropper", "Scroll", "Zoom"]) {
      const tools = commands.filter(label).filter((entry) => entry.label === label);
      equal(tools.length, 1, `${label} is registered only once`);
      const command = tools[0]!;
      await act(() => { commands.execute(command.id); });
      const selected = s.el.querySelector<HTMLButtonElement>(`.tkr-board-tool[aria-label="${label}"]`)!;
      equal(selected.getAttribute("aria-pressed"), "true");
      ok(selected.title.includes(label));
      ok(selected.querySelector('svg[aria-hidden="true"]'));
    }
    equal(commands.filter("More actions").length, 0);
    equal(commands.filter("Select as board brush").length, 0);
    await act(() => { commands.execute("board.toolDraw"); });
    await act(() => { commands.execute("board.selectAll"); });
    ok(s.el.querySelector('.tkr-board-selection')?.textContent?.includes("columns 1 to 2"));
    await act(() => { s.doc.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: GRASS }); });
    await settle();
    equal(commands.getCommands().find((command) => command.id === "file.save")?.disabled, false);
    await act(() => { commands.execute("file.save"); });
    await settle();
    equal(s.doc.getSnapshot().dirty, false);
  } finally { disconnect(); }
});

test("text the board cannot store survives Tiles mode and can be returned to (#5015)", async (t) => {
  const s = await setup("2d");
  t.after(() => { s.dispose(); s.el.remove(); });
  await chooseMode(s, "vectors");
  await settle();
  const add = [...s.el.querySelectorAll("button")].find((button) => button.textContent === "Add vector");
  ok(add);
  await act(() => add.click());
  await settle();
  ok((await s.doc.save()).ok);
  const bytes = s.doc.serialize();
  await act(() => {
    const layer = s.el.querySelector<HTMLInputElement>('[aria-label="Layer"]');
    ok(layer);
    layer.value = "99";
    layer.dispatchEvent(new Event("input", { bubbles: true }));
    layer.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await chooseMode(s, "tiles");
  await chooseMode(s, "vectors");
  await settle();
  const back = [...s.el.querySelectorAll("button")].find((button) => button.textContent === "Return to it");
  ok(back, "the text has an accessible route back to its stored slot");
  await act(() => back.click());
  await settle();
  equal(s.el.querySelector<HTMLInputElement>('[aria-label="Layer"]')?.value, "99");
  deepEqual(s.doc.serialize(), bytes);
  equal(s.doc.getSnapshot().dirty, false);
});

test("the board's own Save writes nothing while an object field holds text the board cannot store (#5015)", async (t) => {
  const s = await setup("2d");
  t.after(() => { s.dispose(); s.el.remove(); });
  await chooseMode(s, "vectors");
  await settle();
  const press = async (name: string): Promise<void> => {
    const button = [...s.el.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name && !candidate.disabled);
    ok(button, name);
    await act(() => button.click());
    await settle();
  };
  await press("Add vector");
  await act(() => {
    const layer = s.el.querySelector<HTMLInputElement>('[aria-label="Layer"]')!;
    layer.value = "99";
    layer.dispatchEvent(new Event("input", { bubbles: true }));
    layer.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const alerts = (): string => [...s.el.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent).join();
  await press("Save");
  match(alerts(), /Not saved: .*cannot store/);
  equal(s.doc.getSnapshot().dirty, true);
  await press("Discard unapplied text");
  await press("Save");
  equal(s.doc.getSnapshot().dirty, false);
  equal(alerts().includes("Not saved"), false);
});

test("Save takes text still being typed when the board has no other change (#5015)", async (t) => {
  const s = await setup("2d");
  t.after(() => { s.dispose(); s.el.remove(); });
  await chooseMode(s, "vectors");
  await settle();
  await act(() => [...s.el.querySelectorAll("button")].find((button) => button.textContent === "Add vector")!.click());
  await settle();
  ok((await s.doc.save()).ok);
  await settle();
  await act(() => {
    const handle = s.el.querySelector<HTMLInputElement>('[aria-label="Handle"]')!;
    handle.focus();
    handle.value = "gate";
    handle.dispatchEvent(new Event("input", { bubbles: true }));
  });
  equal(s.doc.getSnapshot().dirty, false);
  const save = [...s.el.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Save")!;
  equal(save.disabled, false);
  await act(() => save.click());
  await settle();
  equal(s.doc.getSnapshot().vectors[0]!.handle, "gate");
  equal(s.doc.getSnapshot().dirty, false, "and it is in the file");
});

test("selected tiles appear in the inspector only while tiles are selected, and its Move edits the board once", async () => {
  const shelf = document.createElement("div");
  document.body.append(shelf);
  const s = await setup("2d", { boardWorkspace: { kind: "local", inspector: shelf, reveal: () => undefined, reportNotice: () => undefined } });
  await brush(s, GRASS);
  await click(s, s.centre);
  const edits = s.host.editedEvents.length;
  equal(s.el.querySelector(".tkr-board-tile-selection"), null, "the board itself holds no selection panel when it has an inspector");
  match(shelf.querySelector(".tkr-board-inspector-hint")?.textContent ?? "", /Nothing selected/);
  equal(shelf.querySelector(".tkr-board-tile-selection"), null, "nothing selected, no Selected tiles");
  await act(() => tool(s, "select").click());
  await click(s, s.centre);
  const section = shelf.querySelector(".tkr-board-tile-selection");
  ok(section !== null, "a selection shows Selected tiles in the inspector");
  match(section.textContent ?? "", new RegExp(`columns ${s.centre.x + 1} to ${s.centre.x + 1}`));
  equal(s.host.editedEvents.length, edits, "selecting is not an edit");
  const columns = shelf.querySelector<HTMLInputElement>(".tkr-board-tile-selection input[type=\"number\"]")!;
  await act(() => { columns.value = "2"; columns.dispatchEvent(new Event("input", { bubbles: true })); });
  await settle();
  equal(shelf.querySelector<HTMLInputElement>(".tkr-board-tile-selection input[type=\"number\"]")?.value, "2", "the board keeps the typed offset");
  await act(async () => { shelf.querySelector<HTMLButtonElement>(".tkr-board-tile-selection .tkr-board-move")!.click(); await Promise.resolve(); });
  await settle();
  equal(tileAt(s, 0, s.centre), "");
  equal(tileAt(s, 0, near(s, 2, 0)), GRASS);
  equal(s.host.editedEvents.length, edits + 1, "Move is one edit");
  s.dispose();
  shelf.remove();
});

test("a tile action from a separate inspector applies only to the selection it was prepared from", async () => {
  let published: BoardInspectorState | null = null;
  let handler: ((action: BoardInspectorAction, context: BoardInspectorState) => Promise<BoardInspectorResult>) | null = null;
  const s = await setup("2d", { boardWorkspace: {
    kind: "separate", reveal: () => undefined, publish: (state) => { published = state; },
    listen: (next) => { handler = next; return () => { handler = null; }; },
    loadBookmark: () => null, storeBookmark: () => undefined,
  } });
  await brush(s, GRASS);
  await click(s, s.centre);
  await click(s, near(s, 1, 0));
  await act(() => tool(s, "select").click());
  await click(s, s.centre);
  const prepared = published as BoardInspectorState | null;
  ok(prepared?.tileSelection != null, "the published inspector state carries the selected tiles");
  equal(prepared.tileSelection.x0, s.centre.x);
  // The selection moves on the canvas before the inspector's Erase arrives: the old area is refused, nothing changes.
  await click(s, near(s, 1, 0));
  const bytes = s.doc.serialize();
  const stale = await handler!({ type: "erase-tiles" }, prepared);
  equal(stale.ok, false);
  deepEqual(s.doc.serialize(), bytes, "a stale tile action changes no byte");
  equal(tileAt(s, 0, s.centre), GRASS);
  equal(tileAt(s, 0, near(s, 1, 0)), GRASS);
  // Prepared from the current selection, Erase is one edit of exactly that area.
  const current = published as BoardInspectorState | null;
  const erased = await handler!({ type: "erase-tiles" }, current!);
  await settle();
  equal(erased.ok, true);
  equal(tileAt(s, 0, s.centre), GRASS, "only the selected cell is erased");
  equal(tileAt(s, 0, near(s, 1, 0)), "");
  s.dispose();
});

test("the mode menu names the current mode, opens on it, and choosing a mode switches the board and closes the menu", async () => {
  const s = await setup("2d");
  const opener = button(s, ".tkr-board-mode-menu > button");
  equal(opener.getAttribute("aria-label"), "Board mode: Tiles");
  await act(() => opener.click());
  const items = [...s.el.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
  deepEqual(items.map((item) => item.textContent?.replace(/[●\d]/g, "").trim()), ["Tiles", "Vectors", "Programs", "Sprites", "Images"]);
  deepEqual(items.map((item) => item.getAttribute("aria-checked")), ["true", "false", "false", "false", "false"]);
  equal(document.activeElement, items[0], "the menu opens on the current mode");
  deepEqual(items.map((item) => item.getAttribute("aria-keyshortcuts")), ["1", "2", "3", "4", "5"], "each mode shows its key");
  await act(() => items[1]!.click());
  equal(s.el.querySelector('[role="menu"]'), null, "a choice closes the menu");
  equal(button(s, ".tkr-board-mode-menu > button").getAttribute("aria-label"), "Board mode: Vectors");
  equal(s.el.querySelector(".tkr-board-mode-current")?.getAttribute("data-board-mode-current"), "vectors");
  s.dispose();
});

test("the overlays menu switches guides and region filters for this view only, and stays open between switches", async () => {
  const s = await setup("2d");
  const bytes = s.doc.serialize();
  await act(() => button(s, ".tkr-board-overlays > button").click());
  const item = (name: string): HTMLButtonElement => {
    const found = [...s.el.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]')].find((candidate) => candidate.textContent?.replace("✓", "").trim() === name);
    if (found === undefined) throw new Error(`no overlay ${name}`);
    return found;
  };
  equal(item("Walls").getAttribute("aria-checked"), "true");
  await act(() => item("Walls").click());
  equal(item("Walls").getAttribute("aria-checked"), "false", "the guide is hidden and the menu is still open");
  await act(() => item("Program regions").click());
  equal(item("Program regions").getAttribute("aria-checked"), "false");
  deepEqual([...s.el.querySelectorAll(".tkr-command-menu-heading")].map((heading) => heading.textContent), ["Guides", "Regions"]);
  await act(() => item("Walls").click());
  equal(item("Walls").getAttribute("aria-checked"), "true");
  deepEqual(s.doc.serialize(), bytes, "overlays change no byte of the board");
  equal(s.host.editedEvents.length, 0, "and no edit is reported");
  s.dispose();
});
