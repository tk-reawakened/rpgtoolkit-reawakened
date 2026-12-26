import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { BinaryReader, readBoard, writeTileBitmap } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import {
  boardExtent,
  boardToScreen,
  cellCentre,
  clampViewport,
  DEFAULT_ZOOM_INDEX,
  pixelToCell,
  previewBoard,
  screenToBoard,
  zoomOf,
  zoomTo,
  type BoardShape,
  type Cell,
  type Viewport,
} from "@tk-reawakened/editor-model";
import { holdNextWrite } from "./support/hold-write.ts";
import { evaluateStoredRead, readStoredBytes } from "./support/stored-file.ts";
import { expectSaved, expectUnsaved } from "./support/document-state.ts";

// Story 12.10 in the shipped browser editor page (`tools/browser/editor-web/index.html`): the real `host-web` workbench in Chromium, under the page's strict CSP,
// creates a board in each coordinate layout through its own "New board…" dialog, then draws on the real canvas with the
// real mouse, navigates it with the real wheel, hides a layer, undoes and redoes, saves to the project folder, and
// reads the bytes back from the folder. Nothing here is a host shim: the folder is the browser's own origin-private
// file system and the pointer events are the browser's own.

const tileset = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail1.tst", import.meta.url)));
/** The shipped editor page: it opens the project's game and mounts the shared workbench (Files, tabs, board editors). */
const EDITOR_URL = "/tools/browser/editor-web/index.html";
const validMain = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));

/** A one-cell tile bitmap of the second tile with a red-and-blue-shifting tint: stamping it over that tile changes only the shading. */
const tintStamp = (() => {
  const written = writeTileBitmap({
    magic: "TK3 TILEBITMAP",
    major: 3,
    minor: 0,
    width: 1,
    height: 1,
    cells: [
      { tile: "village.tst2", r: 90, g: 0, b: -60 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
      { tile: "", r: 0, g: 0, b: 0 },
    ],
    residue: new Uint8Array(0),
  });
  if (!written.ok) throw new Error(written.error.message);
  return Array.from(written.value);
})();

interface ProofWindow extends Window { __tkrCspViolations?: string[] }

const SYSTEMS = [
  { label: "top-down", value: "2d", coordType: 0 },
  { label: "iso-stacked", value: "iso-stacked", coordType: 1 },
  { label: "iso-rotated", value: "iso-rotated", coordType: 2 },
] as const;

/** A project folder in the browser's origin-private file system, handed to the page as what the folder picker returns. */
async function installFolder(page: Page, files: readonly { readonly path: string; readonly bytes: readonly number[] }[]): Promise<string> {
  const folder = `TkrBoard-${randomUUID()}`;
  await page.addInitScript(async ({ inputs, name }) => {
    const storage = await navigator.storage.getDirectory();
    const root = await storage.getDirectoryHandle(name, { create: true });
    for (const input of inputs) {
      const parts = input.path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
      if ((await file.getFile()).size > 0) continue;
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
  }, { inputs: files, name: folder });
  return folder;
}

async function readFolderFile(page: Page, folder: string, path: string): Promise<Uint8Array> {
  const bytes = await evaluateStoredRead(page, async ({ name, file }) => {
    let handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    const parts = file.split("/");
    for (const part of parts.slice(0, -1)) handle = await handle.getDirectoryHandle(part);
    const found = await (await handle.getFileHandle(parts.at(-1)!)).getFile();
    return Array.from(new Uint8Array(await found.arrayBuffer()));
  }, { name: folder, file: path });
  return Uint8Array.from(bytes);
}

/** The size and painted cells of the board on disk, or `null` while it is not yet a whole, readable board. */
async function storedBoardShape(page: Page, folder: string, path: string): Promise<{ sizeX: number; sizeY: number; sizeL: number; cells: number; painted: number } | null> {
  const bytes = await readStoredBytes(page, { folderName: folder, path }, { missingAttempts: 1 });
  if (bytes === null) return null;
  const parsed = readBoard(new BinaryReader(bytes));
  if (!parsed.ok) return null;
  const { sizeX, sizeY, sizeL, tileMatrix } = parsed.value;
  return { sizeX, sizeY, sizeL, cells: tileMatrix.length, painted: tileMatrix.filter((index) => index !== 0).length };
}

async function pngPixelHash(page: Page, png: Uint8Array): Promise<string> {
  return page.evaluate(async (bytes) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
    const target = document.createElement("canvas");
    target.width = image.width;
    target.height = image.height;
    const context = target.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(pixels));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }, Array.from(png));
}

const cellButton = (page: Page, cell: Cell, text: string): Locator =>
  page.getByRole("button", { name: `Column ${cell.x + 1}, row ${cell.y + 1}: ${text}`, exact: true });
const tileButtons = (page: Page, tile: string): Locator => page.locator(`.tkr-board-cell[aria-label$=": ${tile}"]`);
const state = (page: Page): Locator => page.locator(".tkr-board-state");

/** Where a board pixel is on the page, given the canvas's box on the page and the editor's viewport. */
function onPage(box: { x: number; y: number; width: number; height: number }, viewport: Viewport, shape: BoardShape, cell: Cell): { x: number; y: number } {
  const centre = cellCentre(shape, cell.x, cell.y);
  const screen = boardToScreen(viewport, centre.x, centre.y);
  // The view shows the board's pixels 1:1 and is as large as the canvas's box on the page.
  return { x: box.x + screen.x, y: box.y + screen.y };
}

for (const system of SYSTEMS) {
  test(`production browser workbench, ${system.label} board: real canvas drawing, navigation, layer visibility, undo and redo, saved to the folder`, async ({ page }) => {
    await page.addInitScript(() => {
      window.addEventListener("securitypolicyviolation", (event) => {
        const target = window as ProofWindow;
        (target.__tkrCspViolations ??= []).push(event.effectiveDirective);
      });
    });
    const folder = await installFolder(page, [{ path: "Game/example.gam", bytes: validMain }, { path: "Tiles/village.tst", bytes: tileset }, { path: "Bitmap/tint.tbm", bytes: tintStamp }]);
    await page.goto(EDITOR_URL);
    await page.getByRole("button", { name: "Open project folder" }).click();

    // The board is made through the workbench's own dialog.
    await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Board…" }).click();
    const dialog = page.getByRole("dialog", { name: "New board" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Name", { exact: true }).fill("meadow");
    await dialog.getByLabel("Layout").selectOption(system.value);
    await dialog.getByLabel("Width in tiles").fill("8");
    await dialog.getByLabel("Height in tiles").fill("8");
    await dialog.getByLabel("Layers").fill("2");
    await dialog.getByRole("button", { name: "Create board" }).click();
    await expect(page.getByRole("heading", { name: "Board", exact: true })).toBeVisible();
    await expectSaved(page);

    const shape: BoardShape = { sizeX: 8, sizeY: 8, coordType: system.coordType };
    const extent = boardExtent(shape);
    const centre = pixelToCell(shape, extent.width / 2, extent.height / 2)!;
    const near = (dx: number, dy: number): Cell => ({ x: centre.x + dx, y: centre.y + dy });

    // Choose the second tile as the brush: a selection, not an edit.
    await page.locator('[data-browser-reference="village.tst2"] .tkr-tileset-browser-source').click();
    await expect(page.locator('[data-browser-reference="village.tst2"] .tkr-tileset-browser-source')).toHaveAttribute("aria-pressed", "true");
    await expectSaved(page);

    // The proof below relies on the 8 × 8 board fitting the view at 100%, so zooming back re-centres it. Since #2978 the
    // board shelf sits beside the canvas; folding the inspector away gives the canvas the width this board needs.
    await page.getByRole("button", { name: "Collapse right inspector", exact: true }).click();
    const canvas = page.locator("canvas.tkr-board-canvas");
    await canvas.scrollIntoViewIfNeeded();
    let box = (await canvas.boundingBox())!;
    expect(box.width).toBeGreaterThan(100);
    // The view is as large as the box the editor gives the board.
    const VIEW = await canvas.evaluate((element) => ({ width: (element as HTMLCanvasElement).width, height: (element as HTMLCanvasElement).height }));
    expect(VIEW).toEqual({ width: Math.round(box.width), height: Math.round(box.height) });
    let viewport = clampViewport(shape, { x: 0, y: 0, zoomIndex: 2, width: VIEW.width, height: VIEW.height });

    // Navigation first, with the real wheel: Ctrl+wheel zooms a fixed step around the pointer, the wheel scrolls up and
    // down, Shift+wheel across. None of it is an edit.
    const focus = onPage(box, viewport, shape, centre);
    await page.mouse.move(focus.x, focus.y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -100);
    await page.keyboard.up("Control");
    await expect(page.locator(".tkr-board-zoom")).toHaveText("200%");
    viewport = zoomTo(shape, viewport, 3, { x: ((focus.x - box.x) * VIEW.width) / box.width, y: ((focus.y - box.y) * VIEW.height) / box.height });
    await page.mouse.wheel(0, 60);
    await page.keyboard.down("Shift");
    await page.mouse.wheel(0, 40);
    await page.keyboard.up("Shift");
    viewport = clampViewport(shape, { ...viewport, y: viewport.y + 60 / 2 });
    viewport = clampViewport(shape, { ...viewport, x: viewport.x + 40 / 2 });
    await expectSaved(page);

    // One click with the real mouse, at the zoomed and scrolled view: the cell painted is the one the layout snaps to.
    const here = screenToBoard(viewport, 0, 0);
    const target = pixelToCell(shape, here.x + VIEW.width / 4 / 1, here.y + VIEW.height / 4 / 1);
    expect(target, "a cell lies a quarter of the way into the zoomed view").not.toBeNull();
    const at = onPage(box, viewport, shape, target!);
    await page.mouse.click(at.x, at.y);
    await expectUnsaved(page);
    await expect(tileButtons(page, "village.tst2")).toHaveCount(1);
    await expect(cellButton(page, target!, "village.tst2")).toBeVisible();
    await page.getByRole("toolbar", { name: "Board view" }).getByRole("button", { name: "Undo", exact: true }).click();
    await expect(tileButtons(page, "village.tst2")).toHaveCount(0);
    await expectSaved(page);

    // Back to 100% (the zoom steps are fixed and the view re-centres the small board), then one drag across the board.
    await canvas.scrollIntoViewIfNeeded();
    box = (await canvas.boundingBox())!;
    const zoomBackFocus = onPage(box, viewport, shape, centre);
    await page.mouse.move(zoomBackFocus.x, zoomBackFocus.y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, 100);
    await page.keyboard.up("Control");
    await expect(page.locator(".tkr-board-zoom")).toHaveText("100%");
    viewport = clampViewport(shape, { x: 0, y: 0, zoomIndex: 2, width: VIEW.width, height: VIEW.height });
    const probe = boardToScreen(viewport, cellCentre(shape, near(0, 0).x, near(0, 0).y).x, cellCentre(shape, near(0, 0).x, near(0, 0).y).y);
    const pixel = (): Promise<string> => canvas.evaluate((element, point) => {
      const context = (element as HTMLCanvasElement).getContext("2d")!;
      return Array.from(context.getImageData(Math.round(point.x), Math.round(point.y), 1, 1).data).join(",");
    }, probe);
    // The engine's picture is on the canvas: an empty cell is the board's own black, not the editor's grey surround.
    await expect.poll(pixel).toBe("0,0,0,255");
    const emptyPixel = await pixel();
    const from = onPage(box, viewport, shape, near(-2, -1));
    const to = onPage(box, viewport, shape, near(2, 1));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 8 });
    await page.mouse.up();
    await expectUnsaved(page);
    await expect(cellButton(page, near(-2, -1), "village.tst2")).toBeVisible();
    await expect(cellButton(page, near(2, 1), "village.tst2")).toBeVisible();
    const drawn = await tileButtons(page, "village.tst2").count();
    expect(drawn).toBeGreaterThanOrEqual(5);
    // The pointer left the focus on the canvas, so the real keyboard reaches the board from here.
    await expect(canvas).toBeFocused();
    // The rendered canvas shows it: the drawn cell's pixel is the tile's, not the board's own colour.
    await expect.poll(pixel).not.toBe(emptyPixel);
    const drawnPixel = await pixel();

    // One Undo takes the whole drag back, one Redo puts it back; Ctrl+Z and Ctrl+Shift+Z do the same.
    await page.getByRole("toolbar", { name: "Board view" }).getByRole("button", { name: "Undo", exact: true }).click();
    await expect(tileButtons(page, "village.tst2")).toHaveCount(0);
    await expect.poll(pixel, { message: "the canvas shows the undo" }).toBe(emptyPixel);
    await page.getByRole("toolbar", { name: "Board view" }).getByRole("button", { name: "Redo", exact: true }).click();
    await expect(tileButtons(page, "village.tst2")).toHaveCount(drawn);
    await expect.poll(pixel, { message: "the canvas shows the redo" }).toBe(drawnPixel);
    await canvas.focus();
    await page.keyboard.press("Control+z");
    await expect(tileButtons(page, "village.tst2")).toHaveCount(0);
    await expect.poll(pixel).toBe(emptyPixel);
    await page.keyboard.press("Control+Shift+z");
    await expect(tileButtons(page, "village.tst2")).toHaveCount(drawn);
    await expect.poll(pixel).toBe(drawnPixel);

    // Hiding a layer changes the picture and nothing else: the drawn cell's pixel is the board's own, then the tile's.
    const withTile = drawnPixel;
    await page.getByRole("region", { name: "Board" }).getByLabel("Layer", { exact: true }).selectOption({ index: 1 });
    await expect(page.locator(".tkr-board-layers-disclosure")).toHaveAttribute("open", ""); // Layers is an open section of the board shelf since #2978.
    await page.getByLabel("Layer 1", { exact: false }).first().uncheck();
    await expect.poll(pixel).not.toBe(withTile);
    await expectUnsaved(page, { timeout: 1_000 });
    await page.getByRole("button", { name: "Show all", exact: true }).click();
    await expect.poll(pixel).toBe(withTile);

    // Save, and read the saved board back from the project folder.
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expectSaved(page);
    const saved = await readFolderFile(page, folder, "Boards/meadow.brd");
    const read = readBoard(new BinaryReader(saved));
    expect(read.ok).toBe(true);
    if (read.ok) {
      expect(read.value.coordType).toBe(system.coordType);
      const painted = read.value.tileMatrix.filter((index) => index !== 0);
      expect(painted.length).toBe(drawn);
      expect(painted.every((index) => read.value.lut[index] === "village.tst2")).toBe(true);
      const layerCells = (read.value.sizeX + (system.coordType === 2 ? read.value.sizeY : 0)) * (read.value.sizeY + (system.coordType === 2 ? read.value.sizeX : 0));
      expect(read.value.tileMatrix.slice(layerCells).every((index) => index === 0), "only layer 1 holds tiles").toBe(true);
    }

    // The Rectangle tool on this layout, with the real mouse: the edge, then Ctrl fills it; Ctrl+Z takes the last one back.
    await page.getByRole("button", { name: "Rectangle", exact: true }).click();
    await expect(page.getByRole("button", { name: "Rectangle", exact: true })).toHaveAttribute("aria-pressed", "true");
    // Clicking the buttons above may have scrolled the page: measure the canvas again before pointing at it.
    await canvas.scrollIntoViewIfNeeded();
    box = (await canvas.boundingBox())!;
    const cornerA = onPage(box, viewport, shape, near(-3, -2));
    const cornerB = onPage(box, viewport, shape, near(3, 2));
    // The grid shows the current layer (the second, changed above), which holds no tiles yet.
    const base = await tileButtons(page, "village.tst2").count();
    await page.mouse.move(cornerA.x, cornerA.y);
    await page.mouse.down();
    await page.mouse.move(cornerB.x, cornerB.y, { steps: 6 });
    await page.mouse.up();
    await expectUnsaved(page);
    const edge = await tileButtons(page, "village.tst2").count();
    expect(edge).toBeGreaterThan(base);
    await page.mouse.move(cornerA.x, cornerA.y);
    await page.keyboard.down("Control");
    await page.mouse.down();
    await page.mouse.move(cornerB.x, cornerB.y, { steps: 6 });
    await page.mouse.up();
    await page.keyboard.up("Control");
    await expect.poll(() => tileButtons(page, "village.tst2").count()).toBeGreaterThan(edge);
    await page.keyboard.press("Control+z");
    await expect.poll(() => tileButtons(page, "village.tst2").count()).toBe(edge);
    await page.keyboard.press("Control+z");
    await expect.poll(() => tileButtons(page, "village.tst2").count()).toBe(base);
    await expectSaved(page);

    // A stamp that changes only the shading (the tile under it is the stamp's own tile) still redraws the rendered canvas,
    // and so do its Undo and Redo. The picture depends on the shading as well as the tiles.
    await page.getByRole("button", { name: "Draw", exact: true }).click();
    await canvas.scrollIntoViewIfNeeded();
    box = (await canvas.boundingBox())!;
    const middleOfCell = onPage(box, viewport, shape, centre);
    await page.mouse.click(middleOfCell.x, middleOfCell.y);
    await expect(tileButtons(page, "village.tst2")).toHaveCount(base + 1);
    // Only the second layer is shown, so the pixel under test is that layer's own (the first layer's tile is drawn there too).
    await page.getByLabel("Layer 1", { exact: false }).first().uncheck();
    await expect.poll(pixel).not.toBe(emptyPixel);
    const plainPixel = await pixel();
    await page.locator(".tkr-tileset-browser select").selectOption("Bitmap/tint.tbm");
    await page.locator('[data-browser-reference="tint.tbm"] .tkr-tileset-browser-source').click();
    await expect(page.locator(".tkr-board-brush-state")).toHaveText("Stamp: tint.tbm, 1 × 1 cells");
    // Choosing the source scrolled the page: measure the canvas again before pointing at it.
    await canvas.scrollIntoViewIfNeeded();
    box = (await canvas.boundingBox())!;
    const stampAt = onPage(box, viewport, shape, centre);
    await page.mouse.click(stampAt.x, stampAt.y);
    await expect(tileButtons(page, "village.tst2")).toHaveCount(base + 1);
    await expect.poll(pixel, { message: "the canvas shows the tint although no tile changed" }).not.toBe(plainPixel);
    const tintedPixel = await pixel();
    await page.keyboard.press("Control+z");
    await expect.poll(pixel, { message: "the canvas shows the undo of the tint" }).toBe(plainPixel);
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(pixel, { message: "the canvas shows the redo of the tint" }).toBe(tintedPixel);
    expect(await page.evaluate(() => (window as ProofWindow).__tkrCspViolations ?? [])).toEqual([]);
  });
}

test("focused editor palette, shared Save and keyboard result visibility", async ({ page }, testInfo) => {
  await installFolder(page, [{ path: "Game/example.gam", bytes: validMain }, { path: "Tiles/village.tst", bytes: tileset }]);
  await page.goto(EDITOR_URL);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Board…" }).click();
  const dialog = page.getByRole("dialog", { name: "New board" });
  await dialog.getByLabel("Name", { exact: true }).fill("commands");
  await dialog.getByLabel("Width in tiles").fill("8");
  await dialog.getByLabel("Height in tiles").fill("8");
  await dialog.getByLabel("Layers").fill("2");
  await dialog.getByRole("button", { name: "Create board" }).click();
  const draw = page.getByRole("button", { name: "Draw", exact: true });
  await expect(draw).toHaveAttribute("aria-pressed", "true");
  await draw.focus();
  await expect(page.getByRole("tooltip", { name: "Draw (D)", exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("board-controls.png") });
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill("View: Rectangle");
  await search.press("Enter");
  await expect(page.getByRole("button", { name: "Rectangle", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+Shift+P");
  await search.fill("View:");
  for (let i = 0; i < 18; i++) await search.press("ArrowDown");
  const selected = page.locator('.tkr-command-palette-list [aria-selected="true"]');
  await expect(selected).toBeInViewport();
  const selectedBox = (await selected.boundingBox())!;
  const listBox = (await page.locator('.tkr-command-palette-list').boundingBox())!;
  expect(selectedBox.y).toBeGreaterThanOrEqual(listBox.y);
  expect(selectedBox.y + selectedBox.height).toBeLessThanOrEqual(listBox.y + listBox.height + 1);
  await expect(search).toBeFocused();
  await search.press("Escape");
  // One shared Save drives the real board document and updates its dirty status.
  const canvas = page.getByRole("img", { name: "The board as the engine draws it", exact: true });
  const tileField = page.getByLabel("Tile for column 2, row 1");
  await canvas.press("ArrowRight");
  await expect(canvas).toBeFocused();
  await canvas.press("Enter");
  await expect(tileField).toBeFocused();
  await tileField.fill("village.tst1");
  await tileField.press("Enter");
  await expectUnsaved(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expectSaved(page);
  // Switching editor kind removes all board actions and exposes the new editor's controls.
  await page.getByRole("tab", { name: /Game\/example.gam/ }).click();
  await page.keyboard.press("Control+Shift+P");
  await search.fill("Board:");
  await expect(page.locator('.tkr-command-palette-list [role=option]')).toHaveCount(0);
  await search.fill("Game settings:");
  await expect(page.locator('.tkr-command-palette-list [role=option]').first()).toBeVisible();
  await search.press("Escape");
  await page.getByRole("tab", { name: /Boards\/commands.brd/ }).click();
  await page.setViewportSize({ width: 820, height: 760 });
  await expect(draw).toBeVisible();
  await page.locator(".tkr-board-controls").scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("board-controls-narrow.png") });
});

test("production browser board export downloads the current view and full board from the registered action", async ({ page }) => {
  const folder = await installFolder(page, [{ path: "Game/example.gam", bytes: validMain }, { path: "Tiles/village.tst", bytes: tileset }]);
  await page.goto(EDITOR_URL);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Board…" }).click();
  const create = page.getByRole("dialog", { name: "New board" });
  await create.getByLabel("Name", { exact: true }).fill("export-proof");
  await create.getByLabel("Width in tiles").fill("8");
  await create.getByLabel("Height in tiles").fill("8");
  await create.getByLabel("Layers").fill("2");
  const held = await holdNextWrite(page, "export-proof.brd");
  await create.getByRole("button", { name: "Create board" }).click();

  // The game's tab is still the clean, active one while creation is pending, and the new file is there but empty, so
  // "saved" alone says nothing about this board (#5394). Wait for its own tab and then for the whole board on disk.
  await held.reached();
  await expectSaved(page);
  expect(await readFolderFile(page, folder, "Boards/export-proof.brd")).toHaveLength(0);
  await held.release();
  const canvas = page.locator("canvas.tkr-board-canvas");
  await expect(page.getByRole("tab", { name: "Boards/export-proof.brd", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => storedBoardShape(page, folder, "Boards/export-proof.brd")).toEqual({ sizeX: 8, sizeY: 8, sizeL: 2, cells: 128, painted: 0 });
  const boardBytesBeforeEdit = await readFolderFile(page, folder, "Boards/export-proof.brd");
  await page.locator('[data-browser-reference="village.tst2"] .tkr-tileset-browser-source').click();
  const [canvasWidth, canvasHeight] = await canvas.evaluate((element) => [(element as HTMLCanvasElement).width, (element as HTMLCanvasElement).height]);
  await canvas.click({ position: { x: canvasWidth / 2, y: canvasHeight / 2 } });
  await expectUnsaved(page);
  await expect(tileButtons(page, "village.tst2")).toHaveCount(1);
  await page.keyboard.press("Control+Shift+P");
  const modalSearch = page.getByRole("combobox", { name: "Search commands and files" });
  await modalSearch.fill("File: Export Board Image");
  await page.getByRole("button", { name: /Export Board Image/ }).click();
  const modal = page.getByRole("dialog", { name: "Export board image" });
  await expect(modal).toBeVisible();
  const prepare = modal.getByRole("button", { name: "Prepare PNG" });
  // The dialog becomes visible before it is modal: `showModal()` runs in an effect after the render, and showing it
  // modally focuses the dialog's first control. Wait for that, or it lands after the focus below and takes it away.
  await expect.poll(() => modal.evaluate((element) => (element as HTMLDialogElement).matches(":modal"))).toBe(true);
  await prepare.focus();
  await expect(prepare).toBeFocused();
  await page.keyboard.press("Control+S");
  await page.keyboard.press("Control+Z");
  await expect(prepare).toBeFocused();
  await expectUnsaved(page);
  expect(Array.from(await readFolderFile(page, folder, "Boards/export-proof.brd"))).toEqual(Array.from(boardBytesBeforeEdit));
  await expect(tileButtons(page, "village.tst2")).toHaveCount(1);
  await modal.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expectSaved(page);
  const boardBytes = await readFolderFile(page, folder, "Boards/export-proof.brd");
  const parsed = readBoard(new BinaryReader(boardBytes));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const shape = { coordType: parsed.value.coordType, sizeX: parsed.value.sizeX, sizeY: parsed.value.sizeY };
  const extent = boardExtent(shape);
  const previewHost = createMemoryPlatformServices({ files: { "Tiles/village.tst": Uint8Array.from(tileset) } });
  const expectedWhole = await previewBoard(previewHost.fs, "memory-project", boardBytes, { purpose: "export" });
  if (!expectedWhole.ok) throw new Error(expectedWhole.message);
  const expectedWholeHash = createHash("sha256").update(expectedWhole.rgba).digest("hex");
  const expectedViewport = clampViewport(shape, { x: 0, y: 0, zoomIndex: DEFAULT_ZOOM_INDEX, width: canvasWidth, height: canvasHeight });
  const zoom = zoomOf(expectedViewport);
  const expectedViewPixels = new Uint8Array(canvasWidth * canvasHeight * 4);
  for (let y = 0; y < canvasHeight; y += 1) {
    const worldY = expectedViewport.y + (y + 0.5) / zoom;
    for (let x = 0; x < canvasWidth; x += 1) {
      const target = (y * canvasWidth + x) * 4;
      expectedViewPixels.set([30, 30, 30, 255], target);
      const worldX = expectedViewport.x + (x + 0.5) / zoom;
      if (worldX < 0 || worldY < 0 || worldX >= extent.width || worldY >= extent.height) continue;
      const source = (Math.floor(worldY) * expectedWhole.width + Math.floor(worldX)) * 4;
      const alpha = expectedWhole.rgba[source + 3]!;
      const backgroundAlpha = 255 - alpha;
      expectedViewPixels[target] = Math.round((expectedWhole.rgba[source]! * alpha + 30 * backgroundAlpha) / 255);
      expectedViewPixels[target + 1] = Math.round((expectedWhole.rgba[source + 1]! * alpha + 30 * backgroundAlpha) / 255);
      expectedViewPixels[target + 2] = Math.round((expectedWhole.rgba[source + 2]! * alpha + 30 * backgroundAlpha) / 255);
    }
  }
  const expectedViewHash = createHash("sha256").update(expectedViewPixels).digest("hex");
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill("File: Export Board Image");
  await page.getByRole("button", { name: /Export Board Image/ }).click();
  await expect(modal).toBeVisible();
  await modal.getByRole("button", { name: "Prepare PNG" }).click();
  await expect(modal.getByRole("button", { name: "Export PNG…" })).toBeEnabled();
  const viewDownloadPromise = page.waitForEvent("download");
  await modal.getByRole("button", { name: "Export PNG…" }).click();
  const viewDownload = await viewDownloadPromise;
  expect(viewDownload.suggestedFilename()).toBe("export-proof.png");
  const viewPath = await viewDownload.path();
  if (viewPath === null) throw new Error("The browser did not provide the exported PNG file");
  const viewPng = readFileSync(viewPath);
  await expect(page.locator(".tkr-board-export-message")).toHaveText("Download started · export-proof.png");
  expect([...viewPng.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  const viewHeader = new DataView(viewPng.buffer, viewPng.byteOffset, viewPng.byteLength);
  expect(viewHeader.getUint32(16)).toBe(canvasWidth);
  expect(viewHeader.getUint32(20)).toBe(canvasHeight);
  expect(await pngPixelHash(page, viewPng)).toBe(expectedViewHash);

  await page.locator(".tkr-board-actions > button").click(); // More board actions is a menu since #2978.
  const wholeDialogButton = page.getByRole("menuitem", { name: "Export Board Image" });
  await wholeDialogButton.click();
  const wholeDialog = page.getByRole("dialog", { name: "Export board image" });
  await wholeDialog.getByLabel("Whole board").check();
  await wholeDialog.getByRole("button", { name: "Prepare PNG" }).click();
  await expect(wholeDialog.getByRole("button", { name: "Export PNG…" })).toBeEnabled();
  const wholeDownloadPromise = page.waitForEvent("download");
  await wholeDialog.getByRole("button", { name: "Export PNG…" }).click();
  const wholeDownload = await wholeDownloadPromise;
  const wholePath = await wholeDownload.path();
  if (wholePath === null) throw new Error("The browser did not provide the whole-board PNG file");
  const wholePng = readFileSync(wholePath);
  const wholeHeader = new DataView(wholePng.buffer, wholePng.byteOffset, wholePng.byteLength);
  expect(wholeHeader.getUint32(16)).toBe(256);
  expect(wholeHeader.getUint32(20)).toBe(256);
  expect(await pngPixelHash(page, wholePng)).toBe(expectedWholeHash);
});
