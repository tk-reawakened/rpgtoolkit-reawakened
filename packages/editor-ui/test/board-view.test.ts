// The board view of story 12.1 over the real board model and the in-memory platform-services double, under the same DOM
// shim as the settings view. Assertions are on the DOM and on bytes, not on Preact internals.
import { readFileSync } from "node:fs";
import { setImmediate as nextTurn } from "node:timers/promises";
import { after, before, test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { options as preactOptions } from "preact";
import { createEmptyBoard, writeBoard } from "@tk-reawakened/core";
import { boardTileAt, createDocumentIdentity, openBoardDocument, previewBoard, type BoardDocument, type BoardPicture, type BoardPreviewRequest } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { assetKey, BinaryReader, compositeTileBitmap, decodeTileTexture, readTileset, TILE_ANIMATION_MAGIC, TILE_BITMAP_MAGIC, readTileBitmap, writeTileAnimation, writeTileBitmap, type TileAnimation, type TileBitmap } from "@tk-reawakened/editor-model/testing";
import { createBrowserSession, type BrowserSession } from "../dist/brush.js";
import type { BoardViewDocument, ViewHandle } from "../src/mount.ts";
import type { SourceVisit } from "../src/source-visit.ts";
import type { TilesetBrowserContext } from "../src/tileset-browser.tsx";
import { exampleBoard, exampleTileset } from "./fixtures.ts";


const PATH = "Boards/village.brd";
const identity = createDocumentIdentity("memory-project", PATH);

let mount: typeof import("../src/index.ts").mount;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
});

after(() => GlobalRegistrator.unregister());

interface Setup {
  readonly host: MemoryPlatformServices;
  readonly doc: BoardDocument;
  readonly view: BoardViewDocument;
  readonly browser: TilesetBrowserContext;
  readonly previewRequests: BoardPreviewRequest[];
  readonly el: HTMLElement;
}

function repeatedArtworkBoard(): Uint8Array {
  const cells = 34 * 3;
  const written = writeBoard({
    ...createEmptyBoard(),
    sizeX: 34,
    sizeY: 3,
    sizeL: 1,
    tileMatrix: new Array<number>(cells).fill(1),
    tileRuns: [{ lutIndex: 1, count: cells, marker: true }],
    lut: ["", "village.tst1"],
    layerTitles: ["", "ground"],
  });
  if (!written.ok) throw new Error(`could not write repeated-artwork board fixture: ${written.error.message}`);
  return written.value;
}

async function setup(
  bytes: Uint8Array = exampleBoard(),
  session: BrowserSession = createBrowserSession(),
  extraFiles: Readonly<Record<string, Uint8Array>> = {},
  seedSecondLayer = true,
): Promise<Setup> {
  const host = createMemoryPlatformServices({ files: { [PATH]: bytes, "Tiles/village.tst": exampleTileset(), ...extraFiles } });
  const opened = await openBoardDocument(host.fs, identity);
  if (!opened.ok) throw new Error(`open failed: ${JSON.stringify(opened.error)}`);
  const doc = opened.document;
  const previewRequests: BoardPreviewRequest[] = [];
  // The committed board names tile 8 of a tileset the committed tileset (two tiles) lacks: use tile 2 there, as a saved project would.
  if (seedSecondLayer) {
    ok(doc.apply({ type: "set-tile", layer: 1, x: 2, y: 2, tile: "village.tst2" }).ok);
    ok((await doc.save()).ok);
  }
  // What a host gives the view: the model plus a picture composed from the project's files.
  const view: BoardViewDocument = {
    kind: doc.kind,
    identity: doc.identity,
    getSnapshot: () => doc.getSnapshot(),
    subscribe: (listener) => doc.subscribe(listener),
    apply: (command) => doc.apply(command),
    save: () => doc.save(),
    resolveConflict: (choice) => doc.resolveConflict(choice),
    preview: async (request) => {
      previewRequests.push(request ?? {});
      const preview = await previewBoard(host.fs, "memory-project", doc.serialize(), request);
      return preview.ok ? { ok: true, width: preview.width, height: preview.height, rgba: preview.rgba, warnings: preview.warnings, objectBounds: preview.objectBounds } : preview;
    },
  };
  const el = document.createElement("div");
  document.body.append(el);
  return { host, doc, view, browser: { session, fs: host.fs, layout: { projectFolder: "" }, curationPort: null }, previewRequests, el };
}

async function show(
  s: Setup,
  browser: TilesetBrowserContext = s.browser,
  navigation?: { readonly initialBoardPath?: string },
): Promise<ViewHandle> {
  let handle: ViewHandle | undefined;
  await act(() => {
    handle = mount(s.el, { nativeRegionBrushAuthoring: null, document: s.view, services: s.host, browser, ...(navigation === undefined ? {} : { navigation }) });
  });
  // Flush the in-memory reads and effect updates without depending on elapsed wall-clock time.
  for (let turn = 0; turn < 8; turn += 1) {
    await act(() => nextTurn());
  }
  if (handle === undefined) throw new Error("mount returned nothing");
  return handle;
}

const cell = (el: HTMLElement, column: number, row: number): HTMLButtonElement => {
  const found = el.querySelector<HTMLButtonElement>(`[aria-label^="Column ${column}, row ${row}:"]`);
  if (found === null) throw new Error(`no cell at column ${column}, row ${row}`);
  return found;
};
const field = (el: HTMLElement): HTMLInputElement => {
  const found = el.querySelector<HTMLInputElement>('.tkr-board-cell-row input[type="text"]');
  if (found === null) throw new Error("no tile field");
  return found;
};
const save = (el: HTMLElement): HTMLButtonElement => {
  const found = el.querySelector<HTMLButtonElement>(".tkr-board-save");
  if (found === null) throw new Error("no Save button");
  return found;
};
const alerts = (el: HTMLElement): string[] => [...el.querySelectorAll('[role="alert"]')].map((node) => node.textContent ?? "");
const state = (el: HTMLElement): string => el.querySelector(".tkr-board-state")?.textContent ?? "";

async function putTile(el: HTMLElement, text: string): Promise<void> {
  await act(() => {
    field(el).value = text;
    field(el).dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => {
    field(el).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

test("the view names the board, shows its grid with every cell labelled, and draws the engine's picture", async () => {
  const s = await setup();
  await show(s);
  equal(s.el.querySelector("h2")?.textContent, "Board");
  match(s.el.querySelector(".tkr-board-summary")?.textContent ?? "", /4 × 3 cells, 2 layers/);
  equal(s.el.querySelectorAll('[role="gridcell"]').length, 12);
  equal(cell(s.el, 1, 1).getAttribute("aria-label"), "Column 1, row 1: village.tst1");
  equal(cell(s.el, 4, 3).getAttribute("aria-label"), "Column 4, row 3: village.tst1");
  ok(s.el.querySelector('canvas[role="img"]') !== null, "the board's picture is shown");
  equal(state(s.el), "All changes saved");
  // Save stays on for a clean board: it also takes text still being typed (#5015).
  equal(save(s.el).disabled, false);
  deepEqual(alerts(s.el), []);
});

test("the preview repaints when serialized composition properties change and undo restores the picture", async () => {
  const s = await setup();
  const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
  const imagePixels = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>();
  let paintedPixels: Uint8ClampedArray | undefined;
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: function (this: HTMLCanvasElement) {
      const canvas = this;
      return {
        setTransform() {},
        fillRect() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        closePath() {},
        stroke() {},
        fill() {},
        fillText() {},
        strokeText() {},
        setLineDash() {},
        strokeRect() {},
        drawImage(source: HTMLCanvasElement) {
          if (canvas.classList.contains("tkr-board-canvas")) paintedPixels = imagePixels.get(source);
        },
        createImageData(width: number, height: number) {
          return { width, height, colorSpace: "srgb", data: new Uint8ClampedArray(width * height * 4) };
        },
        putImageData(image: ImageData) { imagePixels.set(canvas, new Uint8ClampedArray(image.data)); },
        getImageData() { return { data: imagePixels.get(canvas) }; },
      } as unknown as CanvasRenderingContext2D;
    },
  });
  let latestPixels: Uint8Array | undefined;
  let previewed = false;
  const preview = s.view.preview;
  s.view.preview = async (request) => {
    const picture = await preview(request);
    if (picture.ok) latestPixels = picture.rgba;
    previewed = true;
    return picture;
  };
  try {
    await show(s);
    ok(latestPixels !== undefined);
    ok(paintedPixels !== undefined, "the board canvas paints the preview");
    const firstPixels = new Uint8Array(paintedPixels);
    const current = s.doc.getSnapshot().properties;
    previewed = false;
    await act(() => {
      ok(s.doc.apply({
        type: "set-board-fields",
        fields: { properties: { ...current, ambient: { r: 255 - current.ambient.r, g: 255 - current.ambient.g, b: 255 - current.ambient.b } } },
      }).ok);
    });
    for (let turn = 0; turn < 8 && !previewed; turn += 1) {
      await act(() => nextTurn());
    }
    ok(previewed, "the preview completes after the property edit");
    ok(latestPixels !== undefined);
    ok(paintedPixels !== undefined);
    ok(latestPixels.some((value, index) => value !== firstPixels[index]), "the serialized ambient change changes the composed pixels");
    ok(paintedPixels.some((value, index) => value !== firstPixels[index]), "the board canvas paints the changed picture");
    const changedPixels = new Uint8Array(paintedPixels);
    previewed = false;
    await act(async () => { ok((await s.doc.undo()).ok); });
    for (let turn = 0; turn < 8 && !previewed; turn += 1) {
      await act(() => nextTurn());
    }
    ok(previewed, "the preview completes after undo");
    ok(paintedPixels !== undefined);
    deepEqual(new Uint8Array(paintedPixels), firstPixels, "undo restores the original composition on the canvas");
    ok(changedPixels.some((value, index) => value !== firstPixels[index]));
  } finally {
    if (descriptor !== undefined) Object.defineProperty(HTMLCanvasElement.prototype, "getContext", descriptor);
  }
});
test("the initial board labels only the selected wall and draws its start marker across legacy path casing", async () => {
  const s = await setup();
  ok(s.doc.apply({
    type: "set-board-fields",
    fields: {
      properties: { ...s.doc.getSnapshot().properties, start: { x: 16, y: 16, layer: 1 } },
      vectors: [
        { points: [{ x: 0, y: 0 }, { x: 8, y: 8 }], attributes: 0, closed: 0, layer: 1, type: 1, handle: "" },
        { points: [{ x: 16, y: 0 }, { x: 24, y: 8 }], attributes: 0, closed: 0, layer: 1, type: 1, handle: "" },
      ],
    },
  }).ok);
  const descriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
  const markerStrokes: string[] = [];
  const wallLabels = new Set<string>();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: function (this: HTMLCanvasElement) {
      const canvas = this;
      let style = "";
      return {
        set strokeStyle(value: string) { style = value; },
        get strokeStyle() { return style; },
        setTransform() {},
        fillRect() {},
        beginPath() {},
        moveTo() {},
        lineTo() {},
        closePath() {},
        stroke() { if (canvas.classList.contains("tkr-board-canvas")) markerStrokes.push(style); },
        fill() {},
        fillText(label: string) { if (canvas.classList.contains("tkr-board-canvas") && label.startsWith("Wall ")) wallLabels.add(label); },
        strokeText() {},
        setLineDash() {},
        strokeRect() {},
        drawImage() {},
        createImageData(width: number, height: number) {
          return { width, height, colorSpace: "srgb", data: new Uint8ClampedArray(width * height * 4) };
        },
        putImageData() {},
        getImageData() { return { data: new Uint8ClampedArray() }; },
      } as unknown as CanvasRenderingContext2D;
    },
  });
  try {
    await show(s, s.browser, { initialBoardPath: "boards/VILLAGE.BRD" });
    ok(markerStrokes.includes("#ff00ff"), "the initial board's start marker is drawn");
    deepEqual([...wallLabels], [], "unselected walls do not label the canvas");
    const wall = [...s.el.querySelectorAll<HTMLButtonElement>(".tkr-board-outline-object")].find((button) => button.textContent === "Wall 2");
    ok(wall !== undefined, "the unselected wall is still discoverable in the outline");
    await act(() => wall.click());
    deepEqual([...wallLabels], ["Wall 2"], "the label on the canvas follows the selected wall");
  } finally {
    if (descriptor !== undefined) Object.defineProperty(HTMLCanvasElement.prototype, "getContext", descriptor);
  }
});
test("layer labels use the one-based title slots without changing the unused zero slot", async () => {
  const s = await setup();
  ok(s.doc.apply({ type: "set-board-fields", fields: { layerTitles: ["unused zero", "Ground", "Canopy"] } }).ok);
  await show(s);
  equal(s.el.querySelector('[role="grid"]')?.getAttribute("aria-label"), "Tiles on layer 1, Ground");
  const layer = s.el.querySelector<HTMLSelectElement>(".tkr-board-layer-row select");
  ok(layer !== null);
  await act(() => {
    layer.value = "1";
    layer.dispatchEvent(new Event("change", { bubbles: true }));
  });
  equal(s.el.querySelector('[role="grid"]')?.getAttribute("aria-label"), "Tiles on layer 2, Canopy");
  equal(s.el.querySelectorAll(".tkr-board-visibility .tkr-board-layer button").length, 0, "no visibility row may duplicate the edit selector");
  deepEqual(s.doc.getSnapshot().layerTitles, ["unused zero", "Ground", "Canopy"]);
});

test("the cell's tile field opens on request, paints with Enter and closes unchanged with Escape (#5024)", async () => {
  const s = await setup();
  await show(s);
  const canvas = s.el.querySelector<HTMLCanvasElement>(".tkr-board-canvas")!;
  const row = s.el.querySelector<HTMLElement>(".tkr-board-cell-row")!;
  const key = async (target: HTMLElement, name: string): Promise<void> => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
      await nextTurn();
    });
  };
  const type = async (value: string): Promise<void> => {
    await act(() => {
      field(s.el).value = value;
      field(s.el).dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  ok(row.hidden, "the row is not part of the default view");
  const before = boardTileAt(s.doc.getSnapshot(), 0, 0, 0)!;

  await act(() => canvas.focus());
  await key(canvas, "Enter");
  ok(!row.hidden);
  equal(document.activeElement, field(s.el));
  equal(field(s.el).value, before);

  await type("village.tst2");
  await key(field(s.el), "Escape");
  ok(row.hidden);
  equal(document.activeElement, canvas, "the keyboard is back on the board");
  equal(field(s.el).value, before);
  equal(boardTileAt(s.doc.getSnapshot(), 0, 0, 0), before, "Escape changes nothing");
  equal(s.doc.getSnapshot().dirty, false);

  const current = cell(s.el, 1, 1);
  await act(() => current.focus());
  await key(current, "Enter");
  equal(document.activeElement, field(s.el));
  await type("village.tst2");
  await key(field(s.el), "Enter");
  equal(boardTileAt(s.doc.getSnapshot(), 0, 0, 0), "village.tst2");
  ok(row.hidden, "a painted cell needs the field no longer");
  equal(document.activeElement, cell(s.el, 1, 1), "the keyboard is back on the cell it came from");
  s.el.remove();
});

test("text typed in the tile field while a paint is pending is kept when the board changes first (#5335)", async () => {
  const s = await setup();
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  s.view.apply = async (command) => { const result = s.doc.apply(command); await held; return result; };
  await show(s);
  const row = s.el.querySelector<HTMLElement>(".tkr-board-cell-row")!;
  const type = async (value: string): Promise<void> => {
    await act(() => {
      field(s.el).value = value;
      field(s.el).dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const key = async (target: HTMLElement, name: string): Promise<void> => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
      await nextTurn();
    });
  };
  await act(() => cell(s.el, 1, 1).focus());
  await key(cell(s.el, 1, 1), "Enter");
  await type("village.tst2");
  // The document takes the paint at once; its answer is still on the way when more is typed and the tile changes again.
  await act(() => {
    field(s.el).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    field(s.el).value = "village.tst";
    field(s.el).dispatchEvent(new Event("input", { bubbles: true }));
  });
  equal(boardTileAt(s.doc.getSnapshot(), 0, 0, 0), "village.tst2");
  equal(field(s.el).value, "village.tst", "the newer text stays");
  await act(async () => { release(); await nextTurn(); });
  ok(!row.hidden, "the field stays open for the text that is not painted yet");
  equal(field(s.el).value, "village.tst");

  await type("village.tst1");
  await key(field(s.el), "Enter");
  equal(boardTileAt(s.doc.getSnapshot(), 0, 0, 0), "village.tst1");
  ok(row.hidden);
  // Text that was painted is not "newer": the field follows the board again.
  await act(() => { ok(s.doc.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: "village.tst2" }).ok); });
  equal(field(s.el).value, "village.tst2");
  // Text typed back to the cell's own tile is not newer either, so a later Enter cannot paint an old tile.
  await key(cell(s.el, 1, 1), "Enter");
  await type("village.tst2x");
  await type("village.tst2");
  await act(() => { ok(s.doc.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: "village.tst1" }).ok); });
  equal(field(s.el).value, "village.tst1");
  await key(field(s.el), "Escape");
  // Neither is text dropped with Escape, nor text for another cell.
  await key(cell(s.el, 1, 1), "Enter");
  await type("dropped");
  await key(field(s.el), "Escape");
  await act(() => { ok(s.doc.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: "village.tst2" }).ok); });
  equal(field(s.el).value, "village.tst2");
  await key(cell(s.el, 1, 1), "Enter");
  await type("dropped");
  await act(() => cell(s.el, 2, 1).click());
  equal(field(s.el).value, boardTileAt(s.doc.getSnapshot(), 0, 1, 0));
  s.el.remove();
});

test("a tile painted back before a slow host has answered is painted, not lost (#5362)", async () => {
  const s = await setup();
  const first = boardTileAt(s.doc.getSnapshot(), 0, 0, 0)!;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  s.view.apply = async (command) => { await held; return s.doc.apply(command); };
  await show(s);
  const paint = (value: string): Promise<void> => act(() => {
    field(s.el).value = value;
    field(s.el).dispatchEvent(new Event("input", { bubbles: true }));
    field(s.el).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  }) as Promise<void>;
  await act(async () => { cell(s.el, 1, 1).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await nextTurn(); });
  await paint("village.tst2");
  await paint(first);
  const before = s.doc.getSnapshot().edits.length;
  await act(async () => { release(); await nextTurn(); await nextTurn(); });
  equal(boardTileAt(s.doc.getSnapshot(), 0, 0, 0), first);
  equal(s.doc.getSnapshot().edits.length, before + 2, "both paints were sent");
  s.el.remove();
});

test("while a paint is unanswered the host decides whether a tile is a repeat (#5367)", async () => {
  const s = await setup();
  const at = (x: number): string => boardTileAt(s.doc.getSnapshot(), 0, x, 0)!;
  const first = at(0);
  let release!: () => void;
  let held = new Promise<void>((resolve) => { release = resolve; });
  let refuse: string | null = null;
  s.view.apply = async (command) => {
    const message = refuse;
    refuse = null;
    await held;
    return message === null ? s.doc.apply(command) : { ok: false, rejection: { reason: "invalid", message } };
  };
  await show(s);
  const select = (column: number): Promise<void> => act(async () => { cell(s.el, column, 1).click(); await nextTurn(); }) as Promise<void>;
  const paint = (value: string): Promise<void> => act(() => {
    field(s.el).value = value;
    field(s.el).dispatchEvent(new Event("input", { bubbles: true }));
    field(s.el).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  }) as Promise<void>;
  const answer = async (): Promise<void> => {
    await act(async () => { release(); await nextTurn(); await nextTurn(); });
    held = new Promise<void>((resolve) => { release = resolve; });
  };
  await act(async () => { cell(s.el, 1, 1).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await nextTurn(); });

  // Another cell is painted in between.
  await paint("village.tst2");
  await select(2);
  await paint("village.tst2");
  await select(1);
  await paint(first);
  await answer();
  deepEqual([at(0), at(1)], [first, "village.tst2"]);

  // A refusal keeps its own reason when the old tile is entered next, and is still shown.
  await act(async () => { cell(s.el, 1, 1).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await nextTurn(); });
  refuse = "The disk is full.";
  await paint("village.tst2");
  await paint(first);
  await answer();
  equal(at(0), first);
  ok(s.el.textContent?.includes("The disk is full."), "the reason is shown");
  ok(!s.el.textContent?.includes("already shows that tile"));
  s.el.remove();
});

test("Escape on the board closes the open tile field before it clears the selection (#5335)", async () => {
  const s = await setup();
  await show(s);
  const canvas = s.el.querySelector<HTMLCanvasElement>(".tkr-board-canvas")!;
  const row = s.el.querySelector<HTMLElement>(".tkr-board-cell-row")!;
  const key = async (target: HTMLElement, init: KeyboardEventInit): Promise<void> => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
      await nextTurn();
    });
  };
  await act(() => cell(s.el, 1, 1).focus());
  await key(cell(s.el, 1, 1), { key: "Enter" });
  await act(() => canvas.focus());
  await key(canvas, { key: "a", ctrlKey: true });
  const selected = (): number => s.el.querySelectorAll('[role="gridcell"][aria-selected="true"]').length;
  equal(selected(), 12);
  ok(!row.hidden);
  await key(canvas, { key: "Escape" });
  ok(row.hidden, "the first Escape closes the field");
  ok(document.activeElement === canvas, "the keyboard stays on the board");
  equal(selected(), 12, "and keeps the selection");
  await key(canvas, { key: "Escape" });
  equal(selected(), 1, "the next Escape clears the selection");
  s.el.remove();
});

test("both the Board canvas and screen-reader cell grid can be reached by keyboard", async () => {
  const s = await setup();
  await show(s);
  const canvas = s.el.querySelector<HTMLCanvasElement>(".tkr-board-canvas")!;
  equal(canvas.tabIndex, 0);
  equal(s.el.querySelectorAll('.tkr-board-cell[tabindex="0"]').length, 1);
  await act(() => {
    canvas.focus();
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
  });
  equal(document.activeElement, canvas);
  equal(cell(s.el, 2, 2).parentElement?.getAttribute("aria-selected"), "true");
  match(s.el.querySelector('label[for$="-tile"]')?.textContent ?? "", /Tile for column 2, row 2/);
  await act(() => {
    for (let step = 0; step < 6; step += 1) {
      canvas.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    }
  });
  equal(s.el.querySelector(".tkr-board-status-cell")?.textContent, "Column 1, row 2");
  const current = cell(s.el, 1, 2);
  equal(current.tabIndex, 0);
  await act(() => {
    current.focus();
    current.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  });
  equal(document.activeElement, cell(s.el, 2, 2));
});

test("board arrow focus follows the committed cell with older passive work still queued", async () => {
  const s = await setup();
  const view = await show(s);
  const previous = preactOptions.requestAnimationFrame;
  const held: Array<() => void> = [];
  // Let Preact commit DOM changes, but hold the previous render's after-paint effects.
  preactOptions.requestAnimationFrame = (run) => { held.push(run); return 0; };
  try {
    const second = cell(s.el, 2, 1);
    second.click();
    await nextTurn();
    equal(second.parentElement?.getAttribute("aria-selected"), "true");
    ok(held.length > 0, "the previous commit must have queued passive work");
    second.focus();
    second.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    await nextTurn();
    const third = cell(s.el, 3, 1);
    equal(third.parentElement?.getAttribute("aria-selected"), "true");
    equal(document.activeElement === third, true, "the DOM focus must move with the selected cell");
  } finally {
    view.dispose();
    if (previous === undefined) delete preactOptions.requestAnimationFrame;
    else preactOptions.requestAnimationFrame = previous;
    for (const run of held) run();
    s.el.remove();
  }
});

test("putting a tile edits the document, marks it unsaved and tells the host about the edit", async () => {
  const s = await setup();
  await show(s);
  await putTile(s.el, "village.tst2");
  equal(cell(s.el, 1, 1).textContent, "village.tst2");
  equal(s.doc.getSnapshot().dirty, true);
  equal(state(s.el), "Unsaved changes");
  equal(save(s.el).disabled, false);
  const [event, ...rest] = s.host.editedEvents;
  equal(rest.length, 0, "one command, one document.edited message");
  equal(event?.document, identity.key);
  match(event?.label ?? "", /village\.tst2/);
});

test("Save writes the document's bytes through the host and returns to a clean state", async () => {
  const s = await setup();
  await show(s);
  await putTile(s.el, "village.tst2");
  await act(async () => {
    save(s.el).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  deepEqual(s.host.bytesOf(PATH), s.doc.serialize());
  equal(state(s.el), "All changes saved");
  const reopened = await openBoardDocument(s.host.fs, identity);
  ok(reopened.ok);
  equal(boardTileAt(reopened.document.getSnapshot(), 0, 0, 0), "village.tst2", "the saved file holds the tile put on the selected cell");
});

test("a tile the document refuses is explained beside the field and changes nothing", async () => {
  const s = await setup();
  await show(s);
  await putTile(s.el, "bad\u0000name");
  const shown = alerts(s.el);
  equal(shown.length, 1);
  match(shown[0] ?? "", /Tile unchanged · /);
  equal(field(s.el).getAttribute("aria-invalid"), "true");
  equal(s.doc.getSnapshot().dirty, false);
});

test("a failed save keeps the edit, keeps the document dirty and names the document (ADR 0022 D3.3)", async () => {
  const s = await setup();
  const original = s.host.bytesOf(PATH);
  await show(s);
  await putTile(s.el, "village.tst2");
  s.host.failWrites({ code: "permission-denied", message: "the folder is read-only" });
  await act(async () => {
    save(s.el).click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const shown = alerts(s.el);
  equal(shown.length, 1);
  ok(shown[0]?.includes(PATH) && shown[0].includes("the folder is read-only"), shown[0]);
  equal(cell(s.el, 1, 1).textContent, "village.tst2", "the edit is still on screen");
  equal(state(s.el), "Unsaved changes");
  deepEqual(s.host.bytesOf(PATH), original, "nothing was written");
});

test("a board changed on disk shows the conflict with the ways to settle it, and a save writes nothing over it (ADR 0022 D3.5)", async () => {
  const s = await setup();
  await show(s);
  await putTile(s.el, "village.tst2");
  const theirs = (s.host.bytesOf(PATH) ?? new Uint8Array()).slice();
  theirs[theirs.length - 1] = (theirs[theirs.length - 1] ?? 0) ^ 0xff;
  s.host.seed(PATH, theirs);
  await act(async () => {
    await s.doc.checkExternal();
  });
  const group = s.el.querySelector('[role="group"][aria-label="Changed on disk"]');
  ok(group !== null, "the conflict is shown");
  ok(s.el.querySelector(".tkr-board-keep") !== null);
  equal(save(s.el).disabled, true, "Save is off while a choice waits");
  deepEqual(s.host.bytesOf(PATH), theirs);
});

test("an isometric board and a missing tileset say why there is no picture, and the grid still edits", async () => {
  const s = await setup();
  await s.host.fs.delete("Tiles/village.tst");
  await show(s);
  match(s.el.querySelector(".tkr-board-preview-state")?.textContent ?? "", /No picture · .*village\.tst/);
  await putTile(s.el, "village.tst2");
  equal(cell(s.el, 1, 1).textContent, "village.tst2");
});

test("disposing the view removes it and its subscription", async () => {
  const s = await setup();
  const handle = await show(s);
  handle.dispose();
  handle.dispose();
  equal(s.el.childNodes.length, 0);
  await s.doc.apply({ type: "set-tile", layer: 0, x: 0, y: 0, tile: "village.tst2" });
  equal(s.el.childNodes.length, 0, "a change after dispose draws nothing");
});
test("brush choice is retained per project, never paints on selection, and paints only the active board", async () => {
  const session = createBrowserSession();
  const first = await setup(exampleBoard(), session);
  const second = await setup(exampleBoard(), session);
  const otherProject = await setup(exampleBoard(), createBrowserSession());
  const firstHandle = await show(first);
  const secondHandle = await show(second);
  const otherHandle = await show(otherProject);
  const before = boardTileAt(first.doc.getSnapshot(), 0, 0, 0);
  await act(() => session.update({ selection: { kind: "tiles", path: "Tiles/village.tst", reference: "village.tst2", label: "village.tst tile 2", boardTile: "village.tst2", stamp: null } }));
  equal(boardTileAt(first.doc.getSnapshot(), 0, 0, 0), before, "selection alone never changes either board");
  equal(boardTileAt(second.doc.getSnapshot(), 0, 0, 0), before);
  equal(otherProject.el.querySelector<HTMLButtonElement>(".tkr-board-brush")?.disabled, true, "another project does not inherit the brush");
  const paint = second.el.querySelector<HTMLButtonElement>(".tkr-board-brush");
  ok(paint !== null);
  ok(!paint.disabled, `brush action should be enabled: ${paint.textContent}`);
  await act(async () => { paint.click(); await Promise.resolve(); });
  equal(boardTileAt(second.doc.getSnapshot(), 0, 0, 0), "village.tst2");
  equal(boardTileAt(first.doc.getSnapshot(), 0, 0, 0), before, "painting targets only the board whose action was invoked");
  firstHandle.dispose();

  secondHandle.dispose();
  otherHandle.dispose();
});
test("L from the focused board cell opens the retained tileset browser without changing the board", async () => {
  const s = await setup();
  const handle = await show(s);
  const active = cell(s.el, 1, 1);
  const source = s.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
  ok(source !== null);
  active.focus();
  active.dispatchEvent(new KeyboardEvent("keydown", { key: "l", bubbles: true }));
  ok(document.activeElement === source, "L focuses the source selector");
  source.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  ok(document.activeElement === active, "Escape returns to the board cell");
  equal(s.doc.getSnapshot().dirty, false, "opening the browser does not paint or edit the board");
  handle.dispose();
});

test("Choose brush reaches an empty sheet and returns to its toolbar button", async () => {
  const s = await setup();
  const handle = await show(s, { ...s.browser, fs: createMemoryPlatformServices().fs });
  try {
    const trigger = s.el.querySelector<HTMLButtonElement>('[data-command="board.chooseBrush"]')!;
    trigger.focus();
    await act(() => trigger.click());
    const focus = document.activeElement;
    ok(focus !== null && focus.matches('.tkr-board-browser[tabindex="-1"]'), "empty sheet focuses the picker, not its empty select");
    const status = document.getElementById(focus.getAttribute("aria-describedby") ?? "");
    equal(status?.textContent, "No brush sources", "the focused picker announces why the sheet is empty");
    focus.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    ok(document.activeElement === trigger, "Escape returns to the toolbar button");
  } finally {
    handle.dispose();
  }
});

test("mounted browser views share source and scroll changes through their project session", async () => {
  const session = createBrowserSession();
  const extraFiles = { "Tiles/other.tst": exampleTileset() };
  const first = await setup(exampleBoard(), session, extraFiles);
  const second = await setup(exampleBoard(), session, extraFiles);
  const firstHandle = await show(first);
  const secondHandle = await show(second);
  const firstSource = first.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
  const secondSource = second.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
  ok(firstSource !== null && secondSource !== null);
  await act(async () => {
    firstSource.value = "Tiles/other.tst";
    firstSource.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
  for (let turn = 0; turn < 100 && !second.el.textContent?.includes("other.tst tile 1"); turn += 1) await new Promise<void>((resolve) => setImmediate(resolve));
  equal(secondSource.value, "Tiles/other.tst");
  ok(second.el.textContent?.includes("other.tst tile 1"), "the already-mounted second view loads the retained source");
  const firstList = first.el.querySelector<HTMLElement>(".tkr-tileset-browser-list");
  const secondList = second.el.querySelector<HTMLElement>(".tkr-tileset-browser-list");
  ok(firstList !== null && secondList !== null);
  await act(() => {
    firstList.scrollTop = 41;
    firstList.dispatchEvent(new Event("scroll"));
  });
  equal(secondList.scrollTop, 41, "an already-mounted split view receives the shared scroll position");
  equal(first.doc.getSnapshot().dirty, false);
  equal(second.doc.getSnapshot().dirty, false);
  firstHandle.dispose();
  secondHandle.dispose();
});
test("a stale asset read cannot replace the selected source, and source plus scroll context survive remount", async () => {
  const slowPath = "Tiles/a-slow.tst";
  const fastPath = "Tiles/b-fast.tst";
  const s = await setup(exampleBoard(), createBrowserSession(), {
    [slowPath]: exampleTileset(),
    [fastPath]: exampleTileset(),
  });
  let releaseSlow!: () => void;
  let markSlowStarted!: () => void;
  const slowGate = new Promise<void>((resolve) => { releaseSlow = resolve; });
  const slowStarted = new Promise<void>((resolve) => { markSlowStarted = resolve; });
  const browser: TilesetBrowserContext = {
    ...s.browser,
    fs: {
      list: (path) => s.host.fs.list(path),
      read: async (path) => {
        if (path === slowPath) {
          markSlowStarted();
          await slowGate;
        }
        return s.host.fs.read(path);
      },
    },
  };
  const handle = await show(s, browser);
  await slowStarted;
  const source = s.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
  ok(source !== null);
  await act(async () => {
    source.value = fastPath;
    source.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  match(s.el.querySelector(".tkr-tileset-browser-item")?.textContent ?? "", /b-fast\.tst tile 1/);
  releaseSlow();
  await act(async () => { await Promise.resolve(); });
  await new Promise<void>((resolve) => setImmediate(resolve));
  match(s.el.querySelector(".tkr-tileset-browser-item")?.textContent ?? "", /b-fast\.tst tile 1/, "the stale slow read cannot replace the fast source");

  const list = s.el.querySelector<HTMLElement>(".tkr-tileset-browser-list");
  ok(list !== null);
  await act(() => {
    list.scrollTop = 37;
    list.dispatchEvent(new Event("scroll"));
  });
  equal(s.browser.session.getSnapshot().path, fastPath);
  equal(s.browser.session.getSnapshot().scrollTop, 37);
  handle.dispose();
  await show(s, browser);
  equal(s.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select")?.value, fastPath, "the active source is restored when the board view remounts");
  equal(s.el.querySelector<HTMLElement>(".tkr-tileset-browser-list")?.scrollTop, 37, "the browser scroll position is restored");
});
test("animated tiles are selectable brushes and tile bitmaps are whole stamp brushes that never paint a single board cell", async () => {
  const animation: TileAnimation = {
    magic: TILE_ANIMATION_MAGIC,
    major: 2,
    minor: 0,
    speed: 5,
    frameCount: 1,
    frames: ["village.tst2"],
  };
  const bitmap: TileBitmap = {
    magic: TILE_BITMAP_MAGIC,
    major: 3,
    minor: 0,
    width: 1,
    height: 1,
    cells: [
      { tile: "village.tst2", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
    ],
    residue: new Uint8Array(),
  };
  const animationBytes = writeTileAnimation(animation);
  const bitmapBytes = writeTileBitmap(bitmap);
  ok(animationBytes.ok);
  ok(bitmapBytes.ok);
  const s = await setup(exampleBoard(), createBrowserSession(), {
    "Tiles/walk.tan": animationBytes.value,
    "Bitmap/portrait.tbm": bitmapBytes.value,
  });
  await show(s);
  const source = s.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
  ok(source !== null);
  await act(async () => {
    source.value = "Tiles/walk.tan";
    source.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  const animationBrush = s.el.querySelector<HTMLButtonElement>(".tkr-tileset-browser-select-brush");
  ok(animationBrush !== null && !animationBrush.disabled);
  match(s.el.querySelector('[role="alert"]')?.textContent ?? "", /Animated tile: 1 frames at 200 ms per frame/);
  await act(() => animationBrush.click());
  equal(s.browser.session.getSnapshot().selection?.reference, "walk.tan");
  equal(s.doc.getSnapshot().dirty, false, "animation selection does not edit the board");

  await act(async () => {
    source.value = "Bitmap/portrait.tbm";
    source.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
  for (let turn = 0; turn < 100 && s.el.querySelector<HTMLButtonElement>(".tkr-tileset-browser-select-brush")?.textContent !== "Select stamp brush"; turn += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const bitmapBrush = s.el.querySelector<HTMLButtonElement>(".tkr-tileset-browser-select-brush");
  ok(bitmapBrush !== null && !bitmapBrush.disabled && bitmapBrush.textContent === "Select stamp brush", `a bitmap is a whole stamp brush; source=${source.value}, item=${s.el.querySelector(".tkr-tileset-browser-item")?.textContent}, message=${s.el.querySelector(".tkr-tileset-browser-message")?.textContent}`);
  match(s.el.querySelector(".tkr-tileset-browser-message")?.textContent ?? "", /Tile bitmap, 1 × 1 tiles\. Select it as a whole stamp brush/);
  match(s.el.querySelector(".tkr-tileset-browser-note")?.textContent ?? "", /Animated tiles, single pictures and isometric tilesets have no editor yet\. Browsing and brush selection do not change source files or paint a board\./);
  await act(() => bitmapBrush.click());
  deepEqual(s.browser.session.getSnapshot().selection, { kind: "bitmaps", path: "Bitmap/portrait.tbm", reference: "portrait.tbm", label: "portrait.tbm", boardTile: null, stamp: { width: 1, height: 1 } });
  const paint = s.el.querySelector<HTMLButtonElement>(".tkr-board-brush");
  ok(paint !== null && paint.disabled, "a stamp is not a single board tile, so the board's one-cell paint stays unavailable");
  equal(s.doc.getSnapshot().dirty, false, "choosing a stamp edits nothing");
});

test("Shift+F10 opens the bitmap actions, gives them focus, and Escape restores the invoking control", async () => {
  const bitmap: TileBitmap = {
    magic: TILE_BITMAP_MAGIC,
    major: 3,
    minor: 0,
    width: 1,
    height: 1,
    cells: [
      { tile: "village.tst2", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
    ],
    residue: new Uint8Array(),
  };
  const bytes = writeTileBitmap(bitmap);
  ok(bytes.ok);
  const s = await setup(exampleBoard(), createBrowserSession(), { "Bitmap/portrait.tbm": bytes.value });
  const handle = await show(s);
  const source = s.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
  ok(source !== null);
  await act(async () => {
    source.value = "Bitmap/portrait.tbm";
    source.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
  for (let turn = 0; turn < 100 && s.el.querySelector(".tkr-tileset-browser-item")?.textContent?.includes("portrait") !== true; turn += 1) await new Promise<void>((resolve) => setImmediate(resolve));
  const invoke = s.el.querySelector<HTMLButtonElement>(".tkr-tileset-browser-source");
  ok(invoke !== null);
  const shortcut = new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true });
  await act(() => { invoke.dispatchEvent(shortcut); });
  equal(shortcut.defaultPrevented, true, "Shift+F10 suppresses the browser-native context menu so the menu can return focus to its invoker");
  const close = s.el.querySelector<HTMLButtonElement>(".tkr-tileset-browser-menu button:last-child");
  ok(close !== null && close.textContent === "Close actions");
  const first = s.el.querySelector<HTMLButtonElement>(".tkr-tileset-browser-menu button:not(:disabled)");
  equal(first?.textContent, "Select as stamp brush");
  equal(document.activeElement, first, "the bitmap menu moves focus to its first enabled action");
  await act(async () => {
    close.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await Promise.resolve();
  });
  equal(s.el.querySelector(".tkr-tileset-browser-menu"), null);
  equal(document.activeElement, invoke, "Escape returns focus to the control that opened the menu");
  equal(s.doc.getSnapshot().dirty, false);
  handle.dispose();
});

test("bitmap previews resolve .gph and scale 16px tiles to their documented pixel dimensions", async () => {
  const tiny = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail2.tst", import.meta.url)));
  const single = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/files/flower.gph", import.meta.url)));
  const bitmap: TileBitmap = {
    magic: TILE_BITMAP_MAGIC,
    major: 3,
    minor: 0,
    width: 3,
    height: 1,
    cells: [
      { tile: "tileset_detail2.tst1", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "tileset_detail2.tst2", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "flower.gph", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
    ],
    residue: new Uint8Array(),
  };
  const bytes = writeTileBitmap(bitmap);
  ok(bytes.ok);
  const decoded = decodeTileTexture(assetKey("tileset_detail2.tst"), tiny);
  const tileSet = readTileset(tiny, "tileset_detail2.tst");
  const flower = decodeTileTexture(assetKey("flower.gph"), single);
  const parsedBitmap = readTileBitmap(new BinaryReader(bytes.value, "Bitmap/mix.tbm"));
  ok(decoded.ok && tileSet.ok && flower.ok && parsedBitmap.ok);
  const tileWidth = decoded.texture.w / tileSet.value.tiles.length;
  equal(tileWidth, 32, "16px detail tiles are expanded to the board's 32px tile size");
  const firstTile = new Uint8Array(tileWidth * decoded.texture.h * 4);
  const secondTile = new Uint8Array(tileWidth * decoded.texture.h * 4);
  for (let y = 0; y < decoded.texture.h; y += 1) {
    firstTile.set(decoded.texture.rgba.subarray(y * decoded.texture.w * 4, (y * decoded.texture.w + tileWidth) * 4), y * tileWidth * 4);
    secondTile.set(decoded.texture.rgba.subarray((y * decoded.texture.w + tileWidth) * 4, (y * decoded.texture.w + tileWidth * 2) * 4), y * tileWidth * 4);
  }
  const expected = compositeTileBitmap(parsedBitmap.value, new Map([
    ["tileset_detail2.tst1", { w: tileWidth, h: decoded.texture.h, rgba: firstTile }],
    ["tileset_detail2.tst2", { w: tileWidth, h: decoded.texture.h, rgba: secondTile }],
    ["flower.gph", { w: flower.texture.w, h: flower.texture.h, rgba: flower.texture.rgba }],
  ]));
  ok(expected.ok);
  equal(expected.value.w, 96);
  equal(expected.value.h, 32);
  const s = await setup(exampleBoard(), createBrowserSession(), {
    "Tiles/tileset_detail2.tst": tiny,
    "Tiles/flower.gph": single,
    "Bitmap/mix.tbm": bytes.value,
  });
  const canvasDescriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const drawnPixels = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: function (this: HTMLCanvasElement, type: string) {
      if (this.dataset.previewReference === undefined) return originalGetContext.call(this, "2d");
      const canvas = this;
      return {
        createImageData(width: number, height: number) {
          return { width, height, colorSpace: "srgb", data: new Uint8ClampedArray(width * height * 4) };
        },
        putImageData(image: ImageData) { drawnPixels.set(canvas, image.data); },
        getImageData() { return { data: drawnPixels.get(canvas) }; },
      } as unknown as CanvasRenderingContext2D;
    },
  });
  let handle: ViewHandle | undefined;
  let atlasReads = 0;
  const browser: TilesetBrowserContext = {
    ...s.browser,
    fs: {
      list: (path) => s.host.fs.list(path),
      read: (path) => {
        if (path === "Tiles/tileset_detail2.tst") atlasReads += 1;
        return s.host.fs.read(path);
      },
    },
  };
  try {
    handle = await show(s, browser);
    const source = s.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
    ok(source !== null);
    await act(async () => {
      source.value = "Bitmap/mix.tbm";
      source.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    await act(async () => {
      for (let turn = 0; turn < 100 && s.el.querySelector(".tkr-tileset-browser-item")?.textContent?.includes("mix.tbm") !== true; turn += 1) await new Promise<void>((resolve) => setImmediate(resolve));
    });
    const preview = s.el.querySelector<HTMLCanvasElement>(".tkr-tileset-browser-preview");
    ok(preview !== null, "bitmap cells resolve both a tileset index and a .gph single tile");
    equal(preview.width, expected.value.w);
    equal(preview.height, expected.value.h);
    const context = preview.getContext("2d");
    ok(context !== null);
    deepEqual([...context.getImageData(0, 0, preview.width, preview.height).data], [...expected.value.rgba], "the drawn bitmap preview matches the canonical compositor pixel-for-pixel");
    equal(atlasReads, 1, "distinct indices reuse one decoded atlas during the bitmap load");
  } finally {
    handle?.dispose();
    if (canvasDescriptor !== undefined) Object.defineProperty(HTMLCanvasElement.prototype, "getContext", canvasDescriptor);
  }
});
test("tile bitmap previews resolve Tiles-prefixed references and animated-tile frames pixel-for-pixel", async () => {
  const flowerBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/files/flower.gph", import.meta.url)));
  const makeAnimation = (frame: string) => writeTileAnimation({
    magic: TILE_ANIMATION_MAGIC,
    major: 2,
    minor: 0,
    speed: 10,
    frameCount: 1,
    frames: [frame],
  });
  const animation = makeAnimation("Tiles/middle.tan");
  const nestedAnimation = makeAnimation("Tiles/flower.gph");
  const bitmap = writeTileBitmap({
    magic: TILE_BITMAP_MAGIC,
    major: 3,
    minor: 0,
    width: 1,
    height: 1,
    cells: [
      { tile: "Tiles/walk.tan", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
    ],
    residue: new Uint8Array(),
  });
  ok(animation.ok && nestedAnimation.ok && bitmap.ok);
  const decodedFlower = decodeTileTexture(assetKey("flower.gph"), flowerBytes);
  const parsedBitmap = readTileBitmap(new BinaryReader(bitmap.value, "Bitmap/animated.tbm"));
  ok(decodedFlower.ok && parsedBitmap.ok);
  const expected = compositeTileBitmap(parsedBitmap.value, new Map([
    ["Tiles/walk.tan", { w: decodedFlower.texture.w, h: decodedFlower.texture.h, rgba: decodedFlower.texture.rgba }],
  ]));
  ok(expected.ok);
  const s = await setup(exampleBoard(), createBrowserSession(), {
    "Tiles/walk.tan": animation.value,
    "Tiles/middle.tan": nestedAnimation.value,
    "Tiles/flower.gph": flowerBytes,
    "Bitmap/animated.tbm": bitmap.value,
  });
  const canvasDescriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const drawnPixels = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: function (this: HTMLCanvasElement, type: string) {
      if (this.dataset.previewReference === undefined) return originalGetContext.call(this, "2d");
      const canvas = this;
      return {
        createImageData(width: number, height: number) {
          return { width, height, colorSpace: "srgb", data: new Uint8ClampedArray(width * height * 4) };
        },
        putImageData(image: ImageData) { drawnPixels.set(canvas, image.data); },
        getImageData() { return { data: drawnPixels.get(canvas) }; },
      } as unknown as CanvasRenderingContext2D;
    },
  });
  let handle: ViewHandle | undefined;
  try {
    handle = await show(s);
    const source = s.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
    ok(source !== null);
    await act(async () => {
      source.value = "Bitmap/animated.tbm";
      source.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    await act(async () => {
      for (let turn = 0; turn < 100 && s.el.querySelector('[data-browser-reference="Bitmap/animated.tbm"] canvas') === null; turn += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    });
    const preview = s.el.querySelector<HTMLCanvasElement>(".tkr-tileset-browser-preview");
    ok(preview !== null, `a Tiles-prefixed TAN cell resolves through its first non-empty GPH frame; item=${s.el.querySelector(".tkr-tileset-browser-item")?.textContent}; message=${s.el.querySelector(".tkr-tileset-browser-message")?.textContent}; sources=${[...(source?.options ?? [])].map((option) => option.value).join(",")}`);
    equal(preview.width, expected.value.w);
    equal(preview.height, expected.value.h);
    const context = preview.getContext("2d");
    ok(context !== null);
    deepEqual([...context.getImageData(0, 0, preview.width, preview.height).data], [...expected.value.rgba], "TAN-backed bitmap pixels equal the canonical tile-bitmap composition");
  } finally {
    handle?.dispose();
    if (canvasDescriptor !== undefined) Object.defineProperty(HTMLCanvasElement.prototype, "getContext", canvasDescriptor);
  }
});

test("optional Tiles prefixes do not collapse nested asset paths", async () => {
  const rootBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/files/flower.gph", import.meta.url)));
  const nestedBytes = new TextEncoder().encode(new TextDecoder().decode(rootBytes).replaceAll(" 7885040 ", " 16711680 "));
  const bitmap = writeTileBitmap({
    magic: TILE_BITMAP_MAGIC,
    major: 3,
    minor: 0,
    width: 2,
    height: 1,
    cells: [
      { tile: "Tiles/foo.gph", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "Tiles/Tiles/foo.gph", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
    ],
    residue: new Uint8Array(),
  });
  ok(bitmap.ok);
  const rootTexture = decodeTileTexture(assetKey("foo.gph"), rootBytes);
  const nestedTexture = decodeTileTexture(assetKey("Tiles/foo.gph"), nestedBytes);
  const parsedBitmap = readTileBitmap(new BinaryReader(bitmap.value, "Bitmap/collision.tbm"));
  ok(rootTexture.ok && nestedTexture.ok && parsedBitmap.ok);
  const expected = compositeTileBitmap(parsedBitmap.value, new Map([
    ["Tiles/foo.gph", { w: rootTexture.texture.w, h: rootTexture.texture.h, rgba: rootTexture.texture.rgba }],
    ["Tiles/Tiles/foo.gph", { w: nestedTexture.texture.w, h: nestedTexture.texture.h, rgba: nestedTexture.texture.rgba }],
  ]));
  ok(expected.ok);
  const s = await setup(exampleBoard(), createBrowserSession(), {
    "Tiles/foo.gph": rootBytes,
    "Tiles/Tiles/foo.gph": nestedBytes,
    "Bitmap/collision.tbm": bitmap.value,
  });
  const canvasDescriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const drawnPixels = new WeakMap<HTMLCanvasElement, Uint8ClampedArray>();
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    value: function (this: HTMLCanvasElement, type: string) {
      if (this.dataset.previewReference === undefined) return originalGetContext.call(this, "2d");
      const canvas = this;
      return {
        createImageData(width: number, height: number) {
          return { width, height, colorSpace: "srgb", data: new Uint8ClampedArray(width * height * 4) };
        },
        putImageData(image: ImageData) { drawnPixels.set(canvas, image.data); },
        getImageData() { return { data: drawnPixels.get(canvas) }; },
      } as unknown as CanvasRenderingContext2D;
    },
  });
  let handle: ViewHandle | undefined;
  try {
    handle = await show(s);
    const source = s.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
    ok(source !== null);
    await act(async () => {
      source.value = "Bitmap/collision.tbm";
      source.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });
    await act(async () => {
      for (let turn = 0; turn < 100 && !s.el.querySelector(".tkr-tileset-browser-item")?.textContent?.includes("collision.tbm"); turn += 1) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    });
    const preview = s.el.querySelector<HTMLCanvasElement>(".tkr-tileset-browser-preview");
    ok(preview !== null, `the bitmap draws both same-named assets from distinct nested paths; item=${s.el.querySelector(".tkr-tileset-browser-item")?.textContent}; message=${s.el.querySelector(".tkr-tileset-browser-message")?.textContent}; sources=${[...(source?.options ?? [])].map((option) => `${option.value}=${option.textContent}`).join(",")}`);
    const context = preview.getContext("2d");
    ok(context !== null);
    deepEqual([...context.getImageData(0, 0, preview.width, preview.height).data], [...expected.value.rgba], "optional Tiles prefix and nested asset identity resolve to distinct canonical pixels");
  } finally {
    handle?.dispose();
    if (canvasDescriptor !== undefined) Object.defineProperty(HTMLCanvasElement.prototype, "getContext", canvasDescriptor);
  }
});

test("tile-reference matching folds ASCII path characters without conflating Unicode case", async () => {
  const single = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/files/flower.gph", import.meta.url)));
  const bitmapFor = (reference: string): Uint8Array => {
    const written = writeTileBitmap({
      magic: TILE_BITMAP_MAGIC,
      major: 3,
      minor: 0,
      width: 1,
      height: 1,
      cells: [
        { tile: reference, r: 0, g: 0, b: 0 },
        { tile: "", r: 0, g: 0, b: 0 },
        { tile: "", r: 0, g: 0, b: 0 },
        { tile: "", r: 0, g: 0, b: 0 },
      ],
      residue: new Uint8Array(),
    });
    ok(written.ok);
    return written.value;
  };
  const s = await setup(exampleBoard(), createBrowserSession({ selection: null, path: "Bitmap/unicode.tbm", scrollTop: 0, autotileMarks: [] }), {
    "Tiles/Ä.gph": single,
    "Tiles/FLOWER.GPH": single,
    "Bitmap/unicode.tbm": bitmapFor("ä.gph"),
    "Bitmap/ascii.tbm": bitmapFor("flower.gph"),
  });
  const readPaths: string[] = [];
  const browser: TilesetBrowserContext = {
    ...s.browser,
    fs: {
      list: (path) => s.host.fs.list(path),
      read: (path) => {
        readPaths.push(path);
        return s.host.fs.read(path);
      },
    },
  };
  const handle = await show(s, browser);
  const source = s.el.querySelector<HTMLSelectElement>(".tkr-tileset-browser select");
  ok(source !== null);
  await act(async () => {
    for (let turn = 0; turn < 100 && s.el.querySelector(".tkr-tileset-browser-message") === null; turn += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  });
  equal(readPaths.includes("Tiles/Ä.gph"), false, "a lower-case Unicode reference does not resolve to an upper-case Unicode path");

  await act(async () => {
    source.value = "Bitmap/ascii.tbm";
    source.dispatchEvent(new Event("change", { bubbles: true }));
    await Promise.resolve();
  });
  for (let turn = 0; turn < 100 && s.el.querySelector('[data-browser-reference="Bitmap/ascii.tbm"]') === null; turn += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  ok(readPaths.includes("Tiles/FLOWER.GPH"), "ASCII case folding still finds the same source across extension hosts");
  handle.dispose();
});

test("the native context menu can explicitly choose a tile brush without painting", async () => {
  const s = await setup();
  const handle = await show(s);
  for (let turn = 0; turn < 100 && s.el.querySelector('[data-browser-reference="village.tst2"]') === null; turn += 1) await new Promise<void>((resolve) => setImmediate(resolve));
  const item = s.el.querySelector<HTMLElement>('[data-browser-reference="village.tst2"]');
  ok(item !== null);
  await act(() => { item.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
  const select = s.el.querySelector<HTMLButtonElement>(".tkr-tileset-browser-menu button:not(:disabled)");
  ok(select !== null && select.textContent === "Select as board brush");
  await act(() => select.click());
  equal(s.browser.session.getSnapshot().selection?.reference, "village.tst2");
  equal(s.doc.getSnapshot().dirty, false, "a context-menu brush action selects but does not paint");
  handle.dispose();
});

test("in the Shading mode, Space on a cell shades it from the keyboard, and Rectangle takes two Spaces", async () => {
  const s = await setup();
  await show(s);
  const press = async (target: HTMLElement, key: string, init: KeyboardEventInit = {}): Promise<void> => {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
      await Promise.resolve();
      await Promise.resolve();
    });
  };
  const button = (label: string): HTMLButtonElement => {
    const found = [...s.el.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
    if (found === undefined) throw new Error(`no button ${label}`);
    return found;
  };
  const base = s.doc.getSnapshot().edits.length;
  await act(() => { button("Paint shading on the board").click(); });
  await press(cell(s.el, 2, 1), " ");
  equal(s.doc.getSnapshot().shadeLayers.length, 1, "Space shaded the cell");
  equal(s.doc.getSnapshot().edits.length, base + 1);
  await act(() => { button("Rectangle").click(); });
  await press(cell(s.el, 1, 2), " ");
  match(alerts(s.el).join(" "), /Rectangle started at column 1, row 2/);
  equal(s.doc.getSnapshot().edits.length, base + 1, "the first corner changes nothing");
  await press(cell(s.el, 3, 3), " ");
  equal(s.doc.getSnapshot().edits.length, base + 2, "the second corner is one edit");
});

test("a Space held down on another board does nothing here until it is pressed again (#5291)", async () => {
  const s = await setup();
  await show(s);
  await act(() => { [...s.el.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Paint shading on the board")!.click(); });
  const base = s.doc.getSnapshot().edits.length;
  const space = (repeat: boolean): Promise<void> => act(async () => {
    cell(s.el, 2, 1).dispatchEvent(new KeyboardEvent("keydown", { key: " ", repeat, bubbles: true, cancelable: true }));
    await nextTurn();
  }) as Promise<void>;
  await space(true);
  equal(s.doc.getSnapshot().edits.length, base, "its press was not here");
  await space(false);
  equal(s.doc.getSnapshot().edits.length, base + 1);
});

test("the board export dialog explains when the host cannot download PNG files", async () => {
  const s = await setup();
  const handle = await show(s);
  try {
    await act(() => { s.el.querySelector<HTMLButtonElement>(".tkr-board-actions > button")!.click(); });
    await act(() => { s.el.querySelector<HTMLButtonElement>('[data-command="board.exportPng"]')!.click(); });
    const dialog = s.el.querySelector<HTMLDialogElement>("dialog");
    ok(dialog);
    match(dialog.textContent ?? "", /PNG export unavailable/);
    equal([...dialog.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Prepare PNG")?.disabled, true);
  } finally {
    handle.dispose();
    s.el.remove();
  }
});
test("canceling an export ignores its late preview result", async () => {
  const s = await setup();
  let resolvePreview: ((picture: BoardPicture) => void) | undefined;
  let previewStarted = false;
  let saves = 0;
  const pendingPreview = new Promise<BoardPicture>((resolve) => { resolvePreview = resolve; });
  const view: BoardViewDocument = {
    ...s.view,
    preview: (request) => {
      if (request?.purpose === "export") {
        previewStarted = true;
        return pendingPreview;
      }
      return s.view.preview(request);
    },
  };
  let handle: ViewHandle | undefined;
  try {
    await act(() => {
      handle = mount(s.el, { nativeRegionBrushAuthoring: null,
        document: view,
        services: {
          ...s.host,
          imageExport: {
            completion: "started",
            saveFile: async () => { saves += 1; return { ok: true, value: true }; },
          },
        },
        browser: s.browser,
      });
    });
    for (let turn = 0; turn < 8; turn += 1) await act(() => nextTurn());
    const button = (label: string): HTMLButtonElement => {
      const found = [...s.el.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
      if (found === undefined) throw new Error(`no button ${label}`);
      return found;
    };
    // Story 30.3: the board's file actions are items of its More board actions menu.
    const more = async (label: string): Promise<void> => {
      await act(() => s.el.querySelector<HTMLButtonElement>(".tkr-board-actions > button")!.click());
      await act(() => button(label).click());
    };
    await more("Export Board Image");
    const dialog = s.el.querySelector<HTMLDialogElement>("dialog");
    ok(dialog);
    await act(() => button("Prepare PNG").click());
    for (let turn = 0; turn < 100 && !previewStarted; turn += 1) await nextTurn();
    ok(previewStarted, "export reached the unresolved preview");
    button("Cancel").click();
    resolvePreview?.({ ok: true, width: 1, height: 1, rgba: new Uint8Array([1, 2, 3, 255]), warnings: [], objectBounds: [] });
    for (let turn = 0; turn < 8; turn += 1) await nextTurn();
    equal(dialog.isConnected, false, "cancel closes the export dialog");
    equal(s.el.querySelector(".tkr-board-export-message"), null, "the late preview did not publish a ready result");
    equal(saves, 0, "the late preview did not save or download an image");
  } finally {
    resolvePreview?.({ ok: false, message: "test cleanup" });
    handle?.dispose();
    s.el.remove();
  }
});

test("board surface invokes each host-registered upgrade action", async () => {
  const s = await setup();
  const actions: string[] = [];
  const view: BoardViewDocument = { ...s.view, runUpgradeCommand: (operation) => { actions.push(operation); } };
  let handle: ViewHandle | undefined;
  try {
    await act(() => {
      handle = mount(s.el, { nativeRegionBrushAuthoring: null, document: view, services: s.host, browser: s.browser });
    });
    const button = (label: string): HTMLButtonElement => {
      const found = [...s.el.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label);
      if (found === undefined) throw new Error(`no button ${label}`);
      return found;
    };
    // Story 30.3: the board's file actions are items of its More board actions menu.
    const more = async (label: string): Promise<void> => {
      await act(() => s.el.querySelector<HTMLButtonElement>(".tkr-board-actions > button")!.click());
      await act(() => button(label).click());
    };
    await more("Convert Stacked Coordinates");
    await more("Convert Tile Coordinates");
    await more("Upgrade Pre-Vector Board");
    deepEqual(actions, ["stacked-to-rotated", "tile-to-pixel", "pre-vector"]);
  } finally {
    handle?.dispose();
    s.el.remove();
  }
});

test("a review of a light conversion has first claim on Enter and Escape over a pending region path", async () => {
  const s = await setup();
  await show(s);
  const press = async (target: HTMLElement, key: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
    await act(async () => {
      target.dispatchEvent(event);
      await Promise.resolve();
      await Promise.resolve();
    });
    return event;
  };
  const button = (label: string): HTMLButtonElement => {
    const found = [...s.el.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === label || candidate.getAttribute("aria-label") === label);
    if (found === undefined) throw new Error(`no button ${label}`);
    return found;
  };
  const regions = (): number => s.doc.getSnapshot().vectors.length;
  const tap = async (label: string): Promise<void> => {
    await act(async () => { button(label).click(); await Promise.resolve(); await Promise.resolve(); });
  };
  const review = (): Element | null => s.el.querySelector(".tkr-board-light-review");

  // Lights and shading is a closed shelf disclosure until the author opens it (story 30.3).
  await act(() => { s.el.querySelector<HTMLDetailsElement>("details.tkr-board-lighting")!.open = true; });
  // A region path is pending: two points are placed from the keyboard and nothing is stored yet.
  await press(cell(s.el, 1, 1), "2");
  await press(cell(s.el, 1, 1), " ");
  await press(cell(s.el, 1, 1), "ArrowRight");
  await press(cell(s.el, 2, 1), " ");
  const stored = regions();
  await tap("Add spotlight");
  const lights = s.doc.getSnapshot().lights.length;
  await tap("Convert Light 1 to shading…");
  ok(review() !== null);

  // Enter on Cancel belongs to the button: the board must not see it, so it neither commits the path nor swallows the activation.
  const cancel = button("Cancel converting Light 1");
  const enter = await press(cancel, "Enter");
  equal(enter.defaultPrevented, false, "the board did not take Enter from the review's button");
  equal(regions(), stored, "Enter on Cancel did not finish the pending path");
  await act(async () => { cancel.click(); await Promise.resolve(); });
  equal(review(), null);
  equal(s.doc.getSnapshot().lights.length, lights, "Cancel kept the light");

  // Escape after focus moved off the review closes the review and not the pending path. The author can collapse the shelf
  // while the review is open (story 30.3); the review still owns Escape then (#4887), so it cannot fall through to the
  // board's pending path and leave the review unreachable.
  await tap("Convert Light 1 to shading…");
  ok(review() !== null);
  const lightingShelf = s.el.querySelector<HTMLDetailsElement>("details.tkr-board-lighting")!;
  await act(() => { lightingShelf.open = false; });
  const escape = await press(cell(s.el, 2, 1), "Escape");
  equal(escape.defaultPrevented, true);
  equal(review(), null, "Escape closed the review in the collapsed shelf");
  equal(lightingShelf.open, false, "the shelf stayed collapsed");
  const finish = await press(button("Grid"), "Enter");
  for (let turn = 0; turn < 4; turn += 1) await act(() => nextTurn());
  equal(finish.defaultPrevented, true, "the pending path survived Escape and Enter still finishes it");
  equal(alerts(s.el).join(" "), "", "finishing the path raised no complaint");
  equal(regions(), stored + 1);
});

test("Edit Tile Artwork keeps the exact count and a bounded list for many real placements", async () => {
  const s = await setup(repeatedArtworkBoard(), createBrowserSession(), {}, false);
  const visits: SourceVisit[] = [];
  await show(s, { ...s.browser, openSource: (visit) => { visits.push(visit); return Promise.resolve(null); } });
  const edit = s.el.querySelector<HTMLButtonElement>('[data-command="board.editArtwork"]');
  ok(edit);
  await act(() => { edit.click(); });
  await act(() => nextTurn());
  const context = visits.at(-1)?.context;
  ok(context);
  equal(context.knownPlacements.count, 102);
  equal(context.knownPlacements.entries.length, 100);
  deepEqual(context.knownPlacements.entries[0], { x: 0, y: 0, layer: 0, selected: false });
  deepEqual(context.knownPlacements.entries.at(-1), { x: 31, y: 2, layer: 0, selected: false }, "only the first 100 row-major matches are retained for display");
  s.el.remove();
});

test("Edit Tile Artwork follows the layer and the selection, and a failure message goes when the cursor moves", async () => {
  const s = await setup();
  ok(s.doc.apply({ type: "set-tile", layer: 0, x: 1, y: 0, tile: "Tiles/village.tst1" }).ok);
  ok((await s.doc.save()).ok);
  const visits: SourceVisit[] = [];
  let answer: () => Promise<string | null> = async () => null;
  await show(s, { ...s.browser, openSource: (visit) => { visits.push(visit); return answer(); } });
  const edit = (): HTMLButtonElement => s.el.querySelector<HTMLButtonElement>('[data-command="board.editArtwork"]')!;
  const press = async (target: HTMLElement): Promise<void> => {
    await act(() => { target.click(); });
    await act(() => nextTurn());
  };

  await press(edit());
  equal(visits.at(-1)?.path, "Tiles/village.tst");
  equal(visits.at(-1)?.tile, 1);
  const context = visits.at(-1)?.context;
  ok(context !== null && context !== undefined);
  equal(context.boardPath, PATH);
  equal(context.layer, 0);
  equal(context.tileLabel, "village.tst tile 1");
  deepEqual(context.focus, { x: 0, y: 0 });
  equal(context.neighbours.length, 3);
  equal(context.knownPlacements.count, 12, "the real 4x3 board fixture has twelve matching placements");
  deepEqual(context.knownPlacements.entries, Array.from({ length: 12 }, (_, index) => ({
    x: index % 4,
    y: Math.floor(index / 4),
    layer: 0,
    selected: false,
  })), "all actual placements match whether the stored reference includes the Tiles/ prefix");

  // Select the full layer: its top-left cell is empty, while the artwork target is a later sparse cell.
  const layer = s.el.querySelector<HTMLSelectElement>(".tkr-board-layer-row select")!;
  await act(() => {
    layer.value = "1";
    layer.dispatchEvent(new Event("change", { bubbles: true }));
  });
  equal(edit().disabled, true, "the cursor cell of this layer is empty");
  const layerTwo = s.doc.getSnapshot();
  let sourceCell: { x: number; y: number } | null = null;
  for (let row = 0; row < layerTwo.grid.height && sourceCell === null; row += 1) {
    for (let column = 0; column < layerTwo.grid.width; column += 1) {
      if (boardTileAt(layerTwo, 1, column, row) === "village.tst2") {
        sourceCell = { x: column, y: row };
        break;
      }
    }
  }
  ok(sourceCell !== null && (sourceCell.x !== 0 || sourceCell.y !== 0), "the only tile in the selected layer is below or right of its empty top-left");
  await act(() => { s.el.querySelector<HTMLButtonElement>(".tkr-board-select-all")?.click(); });
  await press(edit());
  equal(visits.at(-1)?.path, "Tiles/village.tst");
  equal(visits.at(-1)?.tile, 2);
  equal(visits.at(-1)?.context?.layer, 1);
  deepEqual(visits.at(-1)?.context?.selection, { x0: 0, y0: 0, x1: layerTwo.grid.width - 1, y1: layerTwo.grid.height - 1 });
  deepEqual(visits.at(-1)?.context?.focus, sourceCell, "focus follows the non-empty tile in the sparse multi-cell selection");
  deepEqual(visits.at(-1)?.context?.knownPlacements, { count: 1, entries: [{ ...sourceCell, layer: 1, selected: true }] }, "inventory identifies the exact selected placement on the active board");

  answer = async () => "the file is gone";
  await press(edit());
  ok(alerts(s.el).includes("Artwork not opened · the file is gone"));
  answer = async () => { throw new Error("the host failed"); };
  await press(edit());
  ok(alerts(s.el).includes("Artwork not opened · the host failed"));
  await press(cell(s.el, 2, 1));
  deepEqual(alerts(s.el).filter((text) => text.startsWith("The artwork")), []);
});
