import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { Buffer } from "node:buffer";
import { deflateSync } from "node:zlib";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { moveBoardCursor } from "./board-keyboard.ts";
import { artworkSourceCodec, boardToScreen, clampViewport, type Viewport } from "@tk-reawakened/editor-model";
import { BinaryReader, createEmptyBoard, createEmptyCharacter, expandTileToRgba, newProjectMainFile, readBoard, readTileBitmap, readTileset, TILE_BITMAP_MAGIC, tilesetDetail, writeBoard, writeCharacter, writeMainFile, writeTileBitmap, writeTileset } from "@tk-reawakened/core";
import { readScene as readNativeScene, readTileset as readNativeTileset, writeTileset as writeNativeTileset } from "@tk-reawakened/native-data";
import { runTracerScene } from "@tk-reawakened/runner-harness";
import { drawNativeShape } from "@tk-reawakened/editor-vscode-test/native-geometry-fixture";
import { evaluateStoredRead, readStoredFile, storedReadAttempt } from "./support/stored-file.ts";

type ProofWindow = Window & typeof globalThis & {
  __tkrCspViolations: string[];
  __tkrArtProjectReady: boolean;
  __tkrArtLock: FileSystemWritableFileStream | null;
};
type Rgba = readonly [number, number, number, number];
interface PixelChange { readonly x: number; readonly y: number; readonly rgba: Rgba }
const pink: Rgba = [209, 43, 115, 255];
const green: Rgba = [49, 192, 152, 255];
const blue: Rgba = [32, 176, 224, 255];
type InputFile = { readonly path: string; readonly bytes: readonly number[] };
type PickerSetup = { readonly files: readonly InputFile[]; readonly folderName: string };

const mainBytes = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
const artBytes = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail1.tst", import.meta.url)));
const otherBytes = Array.from(artBytes);
const ORIGINAL = readTileset(new Uint8Array(artBytes), "Tiles/art.tst");
if (!ORIGINAL.ok || ORIGINAL.value.version !== 20 || ORIGINAL.value.detail.code !== 1 || ORIGINAL.value.detail.size !== 32) {
  throw new Error("The authored browser fixture must be a real detail-1 32x32 TST.");
}

async function installProject(page: Page, files: readonly InputFile[]): Promise<string> {
  const folderName = `TkrArt-${randomUUID()}`;
  await page.addInitScript(async ({ files: inputs, folderName: name }: PickerSetup) => {
    const proof = window as ProofWindow;
    proof.__tkrCspViolations = [];
    proof.__tkrArtProjectReady = false;
    proof.__tkrArtLock = null;
    window.addEventListener("securitypolicyviolation", (event) => {
      proof.__tkrCspViolations.push(event.effectiveDirective);
    });
    const storage = await navigator.storage.getDirectory();
    let root: FileSystemDirectoryHandle;
    let fresh = false;
    try {
      root = await storage.getDirectoryHandle(name);
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== "NotFoundError") throw error;
      root = await storage.getDirectoryHandle(name, { create: true });
      fresh = true;
    }
    if (fresh) {
      for (const input of inputs) {
        const parts = input.path.split("/");
        let parent = root;
        for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
        const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
        const writable = await file.createWritable();
        await writable.write(new Uint8Array(input.bytes));
        await writable.close();
      }
    }
    // Only the picker is substituted. Reads, exclusive locks, writes, permissions and handles remain the browser's own.
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    proof.__tkrArtProjectReady = true;
  }, { files, folderName });
  return folderName;
}

// A project file a page just wrote can still be absent (`NotFoundError`, #4872) or fail a read that overlaps the
// editor's own write (`NotReadableError`, #4876). Neither may escape `expect.poll`, which does not retry a thrown
// error, so `storedBytesOrNull` retries both with backoff. The strict wrapper, below, does not retry absence:
// a strict read is an assertion, and waiting out the poll's 40-attempt bound before reporting a missing file made
// every "must not exist" `.rejects` check cost ~39 s, which timed this spec out (#4897 measurement).
async function storedBytesOrNull(page: Page, folderName: string, path: string): Promise<number[] | null> {
  return readStoredFile(() => page.evaluate(storedReadAttempt, { folderName, path }));
}

async function storedBytes(page: Page, folderName: string, path: string): Promise<number[]> {
  // One attempt for absence, so an absent file throws immediately (as before #4872); a stale snapshot is still
  // retried within its older #4876 bound.
  const bytes = await readStoredFile(() => page.evaluate(storedReadAttempt, { folderName, path }), { missingAttempts: 1 });
  if (bytes === null) throw new Error(`The project file ${path} has not been written yet.`);
  return bytes;
}

function decoded(bytes: readonly number[], path: string): readonly number[] {
  const result = readTileset(new Uint8Array(bytes), path);
  expect(result.ok, `core reader must decode ${path}`).toBe(true);
  if (!result.ok) throw result.error;
  const rgba = expandTileToRgba(result.value, 0);
  expect(rgba.ok).toBe(true);
  if (!rgba.ok) throw rgba.error;
  return Array.from(rgba.value);
}

function rgbaAt(pixels: readonly number[], x: number, y: number, width = 32): readonly number[] {
  const i = (x * width + y) * 4;
  return pixels.slice(i, i + 4);
}

/** A pixel surface's grid size: one number for a square surface, or [columns, rows] for a wide canvas. */
type PixelSize = number | readonly [number, number];

async function canvasPixel(_page: Page, canvas: Locator, x: number, y: number, size: PixelSize = 32): Promise<number[]> {
  const [columns, rows] = typeof size === "number" ? [size, size] : size;
  return canvas.evaluate((surface, point) => {
    if (!(surface instanceof HTMLCanvasElement)) throw new Error("The actual pixel surface is not a canvas");
    const ctx = surface.getContext("2d", { willReadFrequently: true });
    if (ctx === null) throw new Error("The actual editor canvas has no 2D context");
    const sx = Math.floor((point.x + 0.5) * surface.width / point.columns);
    const sy = Math.floor((point.y + 0.5) * surface.height / point.rows);
    return Array.from(ctx.getImageData(sx, sy, 1, 1).data);
  }, { x, y, columns, rows });
}

/** Exact numbers are folded away by default; the canvas has its own keys. */
async function openExactValues(root: Locator): Promise<void> {
  const details = root.locator("details").filter({ has: root.page().locator("summary", { hasText: "Exact values" }) });
  if (await details.getAttribute("open") === null) await details.locator("summary").click();
}

const primary = (page: Page): Locator => page.locator("#settings");
const tilesetDrawer = (page: Page): Locator => page.getByRole("complementary", { name: "Tileset inspector", exact: true });
const tileActions = (page: Page): Locator => primary(page).getByRole("region", { name: "Tile actions", exact: true });
const surface = (root: Locator): Locator => root.getByRole("img", { name: "Pixel canvas" });

async function expectPixel(page: Page, canvas: Locator, x: number, y: number, rgba: readonly number[], size: PixelSize = 32): Promise<void> {
  const visible = rgba[3] === 0 ? [0, 0, 0, 0] : rgba;
  await expect.poll(() => canvasPixel(page, canvas, x, y, size)).toEqual(visible);
}

async function beginStroke(page: Page, canvas: Locator, x: number, y: number, endX = x, endY = y): Promise<{ x: number; y: number }> {
  const position = await canvas.evaluate((element, { x, y }) => ({
    x: (x + 0.5) * element.clientWidth / 32,
    y: (y + 0.5) * element.clientHeight / 32,
  }), { x, y });
  // Scroll the intended pixel into view, not just the canvas center.
  await canvas.hover({ position });
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("The actual pixel canvas has no bounds");
  await page.mouse.down();
  const end = { x: box.x + (endX + 0.5) * box.width / 32, y: box.y + (endY + 0.5) * box.height / 32 };
  await page.mouse.move(end.x, end.y);
  return end;
}

async function openFile(page: Page, path: string, keepInitialTilesetView = false): Promise<void> {

  // The file tree is in the navigator's Files view (story 11.30); showing it again changes nothing.

  await page.getByRole("button", { name: "Files", exact: true }).click();
  const parts = path.split("/");
  for (const folder of parts.slice(0, -1)) {
    const row = page.getByRole("treeitem", { name: new RegExp(`^${folder}, folder, (?:closed|open)$`) });
    await expect(row).toBeVisible();
    if (await row.getAttribute("aria-expanded") === "false") await row.press("ArrowRight");
  }
  const item = page.getByRole("treeitem", { name: new RegExp(`^${parts.at(-1)}(?:,|$)`) });
  await item.dblclick();
  await expect(page.getByRole("tab", { name: path, exact: true }).or(
    page.getByRole("tab", { name: `${path}, unsaved changes`, exact: true }),
  )).toHaveAttribute("aria-selected", "true");
  if (!keepInitialTilesetView && /\.tst$/i.test(path)) {
    const tile = primary(page).getByRole("button", { name: "Tile", exact: true });
    await expect(tile).toBeVisible();
    if (await tile.getAttribute("aria-pressed") !== "true") await tile.click();
  }
}

/** Run one workbench command through the real palette and wait for the palette to close. */
async function runWorkbenchCommand(page: Page, label: string): Promise<void> {
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill(label);
  await page.getByRole("option").filter({ has: page.getByText(label, { exact: true }) }).click();
  await expect(search).toBeHidden();
}

/** Read the artwork bytes only after the editor acknowledges the save, so a slow flush cannot read the old revision. */
async function savedArtwork(page: Page, folder: string): Promise<number[]> {
  const tab = page.getByRole("tab", { name: /^Tiles\/art\.tst(?:, unsaved changes)?$/ });
  await expect(tab).toHaveAttribute("aria-label", "Tiles/art.tst");
  return storedBytes(page, folder, "Tiles/art.tst");
}

/** Press the artwork editor's save only when its document has edits, so the acknowledgment proves that save wrote them. */
async function saveArtwork(page: Page): Promise<void> {
  await expect(page.getByRole("tab", { name: /^Tiles\/art\.tst(?:, unsaved changes)?$/ })).toHaveAttribute("aria-label", "Tiles/art.tst, unsaved changes");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
}

async function setup(page: Page, artworkBytes: readonly number[] = artBytes): Promise<string> {
  const folder = await installProject(page, [
    { path: "Main/example.gam", bytes: mainBytes },
    { path: "Tiles/art.tst", bytes: artworkBytes },
    { path: "Tiles/other.tst", bytes: otherBytes },
    { path: "Notes/artist.txt", bytes: [97, 114, 116] },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, "Tiles/art.tst");
  return folder;
}

function changed(bytes: readonly number[], changes: readonly PixelChange[], tileIndex = 0): number[] {
  const parsed = readTileset(new Uint8Array(bytes));
  if (!parsed.ok || parsed.value.detail.bytesPerPixel !== 3) throw new Error("The independent byte oracle requires an RGB TST");
  const tiles = parsed.value.tiles.map((tile) => ({ pixels: tile.pixels.slice() }));
  for (const change of changes) {
    const at = (change.x * parsed.value.detail.size + change.y) * 3;
    tiles[tileIndex]!.pixels.set(change.rgba[3] === 0 ? [0, 1, 2] : change.rgba.slice(0, 3), at);
  }
  const written = writeTileset({ ...parsed.value, tiles });
  if (!written.ok) throw written.error;
  return Array.from(written.value);
}

/** A display pixel (row-major) of one tile, from the stored column-major bytes. */
function tilePixel(bytes: readonly number[], tileIndex: number, x: number, y: number): number[] {
  const parsed = readTileset(new Uint8Array(bytes));
  if (!parsed.ok) throw parsed.error;
  const rgba = expandTileToRgba(parsed.value, tileIndex);
  if (!rgba.ok) throw rgba.error;
  const at = (x * parsed.value.detail.size + y) * 4;
  return Array.from(rgba.value.slice(at, at + 4));
}

/** A 2 × 2 top-down board whose first cell names the given tile and whose last cell is empty. */
function sourceBoard(tile = "art.tst2"): number[] {
  const written = writeBoard({
    ...createEmptyBoard(),
    sizeX: 2,
    sizeY: 2,
    sizeL: 1,
    layerTitles: ["", ""],
    lut: ["", tile],
    tileMatrix: [1, 0, 1, 1],
    tileRuns: [
      { lutIndex: 1, count: 1, marker: false },
      { lutIndex: 0, count: 1, marker: false },
      { lutIndex: 1, count: 2, marker: true },
    ],
  });
  if (!written.ok) throw written.error;
  return Array.from(written.value);
}
function singleTileBoard(tile: string, coordType: 0 | 1 = 0): number[] {
  const written = writeBoard({
    ...createEmptyBoard(),
    sizeX: 1,
    sizeY: 1,
    sizeL: 1,
    coordType,
    layerTitles: ["", ""],
    lut: ["", tile],
    tileMatrix: [1],
    tileRuns: [{ lutIndex: 1, count: 1, marker: false }],
  });
  if (!written.ok) throw written.error;
  return Array.from(written.value);
}

async function writeBacking(page: Page, folder: string, bytes: readonly number[]): Promise<void> {
  await page.evaluate(async ({ folder, bytes }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const tiles = await root.getDirectoryHandle("Tiles");
    const file = await tiles.getFileHandle("art.tst");
    const stream = await file.createWritable();
    await stream.write(new Uint8Array(bytes));
    await stream.close();
  }, { folder, bytes });
}

function observeErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function assertCleanSurface(page: Page, errors: readonly string[], testInfo: TestInfo): Promise<void> {
  expect(await page.evaluate(() => (window as ProofWindow).__tkrCspViolations)).toEqual([]);
  expect(errors).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("editor-artwork.png"), fullPage: true });
}

test("the workbench tileset drawer follows the editor and preserves unsaved sheet work", async ({ page }, testInfo) => {
  // Fast-test exception (#2322): the workbench, canvas pixels and drawer need a real browser.
  await page.setViewportSize({ width: 1440, height: 1000 });
  const board = writeBoard(createEmptyBoard());
  if (!board.ok) throw new Error(board.error.message);
  await installProject(page, [
    { path: "Main/example.gam", bytes: mainBytes },
    { path: "Tiles/art.tst", bytes: artBytes },
    { path: "Boards/other.brd", bytes: Array.from(board.value) },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, "Tiles/art.tst", true);

  const main = primary(page);
  const drawer = tilesetDrawer(page);
  const toggle = page.getByRole("group", { name: "Panel visibility" }).locator('[data-command="workbench.collapseSide.right"]');
  await expect(drawer).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-controls", (await drawer.getAttribute("id"))!);
  const sheet = main.getByRole("img", { name: "Sheet pixel canvas" });
  await expect(sheet).toBeVisible();
  await expect(drawer.getByRole("combobox", { name: "Sheet layout" })).toHaveValue("");
  await expect(drawer).toContainText("Tiles/art.tst");
  await expect(drawer).toContainText("32 × 32 px");
  await expect(drawer).toContainText("columns ×");
  await expect(main.getByRole("complementary", { name: "Sheet selection" })).toHaveCount(0);

  await sheet.focus();
  await page.keyboard.press("ArrowRight");
  await expect(drawer).toContainText("Tile 2");
  await page.screenshot({ path: testInfo.outputPath("tileset-drawer.png") });
  await drawer.getByRole("button", { name: "Open selected tile", exact: true }).click();
  const canvas = surface(main);
  await expect(canvas).toBeVisible();
  await expect(drawer).toContainText("Tile 2");
  await main.getByLabel("Brush color").fill("#d12b73");
  await beginStroke(page, canvas, 3, 7);
  await page.mouse.up();
  await expectPixel(page, canvas, 3, 7, pink);

  await toggle.click();
  await expect(drawer).toBeHidden();
  await expect(canvas).toBeVisible();
  await toggle.click();
  await expect(drawer).toContainText("Tile 2");
  await expectPixel(page, canvas, 3, 7, pink);
  await expect(main.getByRole("status").filter({ hasText: "Unsaved changes" })).toBeVisible();
  await main.getByRole("button", { name: "Line", exact: true }).click();
  await openExactValues(main);
  await main.getByLabel("Pixel X", { exact: true }).fill("4");
  await main.getByLabel("Pixel Y", { exact: true }).fill("7");
  await canvas.press("Enter");
  await canvas.press("ArrowRight");
  await drawer.getByRole("button", { name: "Repeat", exact: true }).press("Escape");
  await canvas.press("Enter");
  await canvas.press("Escape");
  await expectPixel(page, canvas, 4, 7, tilePixel(artBytes, 1, 4, 7));

  await openFile(page, "Boards/other.brd");
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Board inspector", exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "Tiles/art.tst, unsaved changes", exact: true }).click();
  await expect(drawer).toContainText("Tile 2");
  await expectPixel(page, canvas, 3, 7, pink);
});

test("the sheet says how to select, and how to draw with the chosen tool (#5309)", async ({ page }) => {
  await installProject(page, [{ path: "Main/example.gam", bytes: mainBytes }, { path: "Tiles/art.tst", bytes: artBytes }]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, "Tiles/art.tst");
  const main = primary(page);
  await main.getByRole("button", { name: "Sheet", exact: true }).click();
  await main.getByText("Sheet gestures", { exact: true }).click();
  const gestures = main.locator("details", { hasText: "Sheet gestures" }).getByRole("listitem");
  await expect(gestures).toHaveText(["Drag to select", "Drag selection", "Alt+drag copies", "Enter opens tile", "Double-click opens tile",
    "Arrows navigate", "Shift+arrows extend", "Alt+arrows move"]);
  await main.getByRole("button", { name: "Pencil", exact: true }).click();
  await expect(gestures).toHaveText(["Arrows move", "Enter/Space applies", "Escape cancels"]);
  await main.getByRole("button", { name: "Line", exact: true }).click();
  await expect(gestures).toHaveText(["Arrows move", "Enter/Space starts shape", "Enter/Space ends shape", "Escape cancels"]);
});

test("the keys keep the chosen tile and the draw cursor visible in a scrolled tileset (#5232)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  const tiles = Array.from({ length: 600 }, (_, index) => ORIGINAL.value.tiles[index % ORIGINAL.value.tiles.length]!);
  const large = writeTileset({ ...ORIGINAL.value, tiles });
  if (!large.ok) throw new Error(large.error.message);
  await installProject(page, [{ path: "Main/example.gam", bytes: mainBytes }, { path: "Tiles/art.tst", bytes: Array.from(large.value) }]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, "Tiles/art.tst");
  const main = primary(page);
  /** How far the marked rectangle is outside its scroll box, in screen pixels; 0 means all of it can be seen. */
  const hidden = (marker: string, scroller: string): Promise<number> => main.locator(marker).evaluate((element, selector) => {
    const mark = element.getBoundingClientRect();
    const scroll = element.closest(selector)!;
    const box = scroll.getBoundingClientRect();
    return Math.max(0, box.left - mark.left, box.top - mark.top, mark.right - box.left - scroll.clientWidth, mark.bottom - box.top - scroll.clientHeight);
  }, scroller);

  const overview = main.getByRole("img", { name: /^Sheet overview/ });
  const width = (await overview.boundingBox())!.width;
  const scrollTop = () => overview.evaluate((element) => element.closest(".tkr-tileset-overview-scroll")!.scrollTop);
  for (const [key, tile] of [["End", 600], ["ArrowUp", null], ["Home", 1]] as const) {
    await overview.press(key);
    if (tile !== null) await expect(overview).toHaveAttribute("aria-label", `Sheet overview, tile ${tile} of 600`);
    await expect.poll(() => hidden(".tkr-tileset-overview rect", ".tkr-tileset-overview-scroll")).toBeLessThanOrEqual(1);
    if (key === "End") expect(await scrollTop()).toBeGreaterThan(0);
  }
  expect((await overview.boundingBox())!.width).toBe(width);

  await main.getByRole("button", { name: "Sheet", exact: true }).click();
  const sheet = main.getByRole("img", { name: "Sheet pixel canvas" });
  const sheetWidth = (await sheet.boundingBox())!.width;
  const sheetTop = () => sheet.evaluate((element) => element.closest(".tkr-tileset-sheet-scroll")!.scrollTop);
  // Choosing tiles: whole cells.
  for (let step = 0; step < 20; step += 1) await sheet.press("ArrowDown");
  expect(await sheetTop()).toBeGreaterThan(0);
  await expect.poll(() => hidden(".tkr-tileset-sheet-overlay rect.tkr-tileset-sheet-selection", ".tkr-tileset-sheet-scroll")).toBeLessThanOrEqual(1);
  // With nothing selected this move is refused. It must leave nothing behind for the next pointer press to scroll.
  await sheet.press("Alt+ArrowDown");
  const sheetScroll = main.locator(".tkr-tileset-sheet-scroll");
  await sheetScroll.evaluate((element) => { element.scrollTop = 8; });
  await sheetScroll.click({ position: { x: 12, y: 6 } });
  await expect(main.locator(".tkr-tileset-sheet-overlay rect.tkr-tileset-sheet-selection")).toHaveAttribute("y", "0");
  expect(await sheetTop()).toBe(8);
  // The open bottom panel leaves an editor area shorter than the sheet's own scroll box, so that area has to scroll too.
  await page.getByRole("group", { name: "Panel visibility" }).locator('[data-command="workbench.collapseSide.bottom"]').click();
  await expect.poll(() => main.locator(".tkr-tileset-sheet-main").evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
  for (let step = 0; step < 20; step += 1) await sheet.press("ArrowDown");
  await expect.poll(() => hidden(".tkr-tileset-sheet-overlay rect.tkr-tileset-sheet-selection", ".tkr-tileset-sheet-main")).toBeLessThanOrEqual(1);
  // Alt moves the whole selection, so all of it is brought into view, not only its first tile.
  await page.getByRole("group", { name: "Panel visibility" }).locator('[data-command="workbench.collapseSide.bottom"]').click();
  for (let step = 0; step < 6; step += 1) await sheet.press("ArrowUp");
  for (let step = 0; step < 3; step += 1) await sheet.press("Shift+ArrowDown");
  const selected = ".tkr-tileset-sheet-overlay rect.tkr-tileset-sheet-selection";
  await sheetScroll.evaluate((element, selector) => {
    const mark = element.querySelector(selector)!.getBoundingClientRect();
    element.scrollTop += mark.top + mark.height / 4 - element.getBoundingClientRect().top - element.clientHeight;
  }, selected);
  expect(await hidden(selected, ".tkr-tileset-sheet-scroll")).toBeGreaterThan(20);
  await sheet.press("Alt+ArrowDown");
  await expect.poll(() => hidden(selected, ".tkr-tileset-sheet-scroll")).toBeLessThanOrEqual(1);
  // Drawing: single pixels. The view is moved away first, so the next key has to bring the cursor back.
  await main.getByRole("button", { name: "Pencil", exact: true }).click();
  await sheet.evaluate((element) => { element.closest(".tkr-tileset-sheet-scroll")!.scrollTop = 0; });
  await sheet.press("ArrowDown");
  await expect.poll(() => hidden(".tkr-tileset-sheet-cursor", ".tkr-tileset-sheet-scroll")).toBeLessThanOrEqual(1);
  expect((await sheet.boundingBox())!.width).toBe(sheetWidth);
});

test("actual browser art gestures stay private until accepted, share history, and preserve stored files", async ({ page }, testInfo) => {
  // Actual input dispatch, independently mounted views, OPFS and reload require browser integration, not a subsecond unit.
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors = observeErrors(page);
  const folder = await setup(page);
  const main = primary(page);
  await expect(main.getByRole("note").filter({ hasText: "Shared tileset" }))
    .toHaveText(/Saving updates boards.*Other uses possible/);
  const canvas = surface(main);
  const initial = decoded(artBytes, "Tiles/art.tst");
  const toggleSecondView = async (): Promise<void> => {
    await page.getByRole("button", { name: "Application menu" }).click();
    await page.getByRole("menuitem", { name: "View", exact: true }).hover();
    await page.getByRole("menuitem", { name: "Toggle Split Second View" }).click();
  };
  await toggleSecondView();
  const mirrorRoot = page.locator("#mirror");
  await mirrorRoot.getByRole("button", { name: "Tile", exact: true }).click();
  const mirror = surface(mirrorRoot);
  await expect(mirror).toBeVisible();
  await mirrorRoot.getByLabel("Brush color").fill("#2299cc");
  await main.getByLabel("Brush color").fill("#d12b73");

  await beginStroke(page, canvas, 3, 7, 8, 7);
  expect(await canvas.evaluate((element) => element.ownerDocument.activeElement === element)).toBe(true);
  await expectPixel(page, canvas, 5, 7, pink);
  await expectPixel(page, mirror, 5, 7, rgbaAt(initial, 5, 7));
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(artBytes);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expectPixel(page, canvas, 5, 7, rgbaAt(initial, 5, 7));
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeDisabled();

  await beginStroke(page, canvas, 12, 13);
  await expectPixel(page, canvas, 12, 13, pink);
  await page.keyboard.press("Tab");
  expect(await canvas.evaluate((element) => element.ownerDocument.activeElement === element)).toBe(false);
  await page.mouse.up();
  await expectPixel(page, canvas, 12, 13, rgbaAt(initial, 12, 13));
  await expectPixel(page, mirror, 12, 13, rgbaAt(initial, 12, 13));
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeDisabled();
  await canvas.scrollIntoViewIfNeeded();

  await beginStroke(page, canvas, 3, 7, 8, 7);
  await page.mouse.up();
  for (const view of [canvas, mirror]) await expectPixel(page, view, 5, 7, pink);
  await expect(mirrorRoot.getByLabel("Brush color")).toHaveValue("#2299cc");
  await page.keyboard.press("ControlOrMeta+z");
  for (const view of [canvas, mirror]) {
    await expectPixel(page, view, 3, 7, rgbaAt(initial, 3, 7));
    await expectPixel(page, view, 8, 7, rgbaAt(initial, 8, 7));
  }
  await page.keyboard.press("ControlOrMeta+Shift+z");
  for (const view of [canvas, mirror]) await expectPixel(page, view, 5, 7, pink);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ControlOrMeta+Enter");
  await page.keyboard.press("Shift+Space");
  await expectPixel(page, mirror, 9, 7, rgbaAt(initial, 9, 7));
  await page.keyboard.press("Space");
  await expectPixel(page, mirror, 9, 7, pink);

  // Scroll to the first cell before calculating its subpixel right edge.
  await canvas.hover({ position: { x: 1, y: 1 } });
  const edge = await canvas.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const left = parseFloat(style.borderLeftWidth);
    const top = parseFloat(style.borderTopWidth);
    const width = box.width - left - parseFloat(style.borderRightWidth);
    const height = box.height - top - parseFloat(style.borderBottomWidth);
    return { x: box.left + left + width / 32 - 0.1, y: box.top + top + height / 64 };
  });
  await page.mouse.click(edge.x, edge.y);
  await expectPixel(page, mirror, 0, 0, pink);
  await expectPixel(page, mirror, 1, 0, rgbaAt(initial, 1, 0));
  const line: PixelChange[] = Array.from({ length: 6 }, (_, index) => ({ x: index + 3, y: 7, rgba: pink }));
  const accepted = changed(artBytes, [...line, { x: 9, y: 7, rgba: pink }, { x: 0, y: 0, rgba: pink }]);

  await main.getByLabel("Brush color").fill("#31c098");
  await canvas.scrollIntoViewIfNeeded();
  const pointer = await beginStroke(page, canvas, 14, 15);
  // Scrolling under a stationary captured pointer must not paint another part of the tile.
  await page.evaluate(() => window.scrollBy(0, 16));
  await page.mouse.move(pointer.x, pointer.y);
  await expectPixel(page, canvas, 14, 15, green);
  await expect(page.getByRole("tab", { name: /^Tiles\/art\.tst(?:, unsaved changes)?$/ })).toHaveAttribute("aria-label", "Tiles/art.tst, unsaved changes");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => savedArtwork(page, folder)).toEqual(accepted);
  await expectPixel(page, canvas, 14, 15, green);
  await expectPixel(page, mirror, 14, 15, rgbaAt(initial, 14, 15));
  await page.mouse.up();
  await expectPixel(page, mirror, 14, 15, green);
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeEnabled();
  await saveArtwork(page);
  const saved = changed(accepted, [{ x: 14, y: 15, rgba: green }]);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(saved);
  await toggleSecondView();
  await expect(mirrorRoot).toBeHidden();
  await toggleSecondView();
  await expect(mirror).toBeVisible();
  await expectPixel(page, mirror, 14, 15, green);
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(page, mirror, 14, 15, rgbaAt(initial, 14, 15));
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expectPixel(page, mirror, 14, 15, green);
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeDisabled();

  await openFile(page, "Tiles/other.tst");
  await expectPixel(page, surface(main), 5, 7, rgbaAt(initial, 5, 7));
  expect(await storedBytes(page, folder, "Tiles/other.tst")).toEqual(otherBytes);
  await openFile(page, "Tiles/art.tst");
  await expectPixel(page, surface(main), 14, 15, green);
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(saved);
  const notes = page.getByRole("treeitem", { name: "Notes, folder, closed", exact: true });
  await notes.press("ArrowRight");
  await page.getByRole("treeitem", { name: "artist.txt, cannot be opened here", exact: true }).dblclick();
  await expect(page.locator(".tkr-files-message")).toContainText("artist.txt");
  await expectPixel(page, surface(main), 14, 15, green);
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(saved);
  expect(await storedBytes(page, folder, "Main/example.gam")).toEqual(mainBytes);
  await page.reload();
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, "Tiles/art.tst");
  await expectPixel(page, surface(main), 14, 15, green);
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(saved);
  expect(await storedBytes(page, folder, "Main/example.gam")).toEqual(mainBytes);
  expect(await storedBytes(page, folder, "Tiles/other.tst")).toEqual(otherBytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser rotates a tile through the shared action and undoes it as one edit", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  await setup(page);
  const main = primary(page);
  const canvas = surface(main);
  await expect(canvas).toBeVisible();
  await main.getByLabel("Brush color").fill("#ff00ff");
  await beginStroke(page, canvas, 2, 4);
  await page.mouse.up();
  const marker = await canvasPixel(page, canvas, 2, 4);
  const rotatedBefore = await canvasPixel(page, canvas, 27, 2);
  expect(rotatedBefore).not.toEqual(marker);

  const rotate = main.getByRole("button", { name: "Rotate 90° Clockwise", exact: true });
  await rotate.focus();
  await page.keyboard.press("Enter");
  await expect(rotate).toBeFocused();
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(page, canvas, 2, 4, marker);
  await expectPixel(page, canvas, 27, 2, rotatedBefore);
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(page, canvas, 2, 4, tilePixel(artBytes, 0, 2, 4));
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await main.getByLabel("Brush color").fill("#ff00ff");
  await beginStroke(page, canvas, 2, 4);
  await page.mouse.up();
  const clearTile = main.locator('[data-command="tilesetArt.clear"]');
  await clearTile.focus();
  await page.keyboard.press("Enter");
  await expect(clearTile).toBeFocused();
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(page, canvas, 2, 4, marker);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await assertCleanSurface(page, errors, testInfo);
});
test("actual browser exports a separate reopened ISO tileset without changing the TST or preview", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const folder = await setup(page);
  const main = primary(page);
  const preview = tilesetDrawer(page).getByRole("img", { name: "Isometric tile preview", exact: true });
  const exportButton = tileActions(page).getByRole("button", { name: "Export Tileset as .iso", exact: true });
  await expect(preview).toBeVisible();
  await expect(exportButton).toBeEnabled();
  const projectionBefore = await preview.evaluate((surface) => {
    if (!(surface instanceof HTMLCanvasElement)) throw new Error("The isometric preview is not a canvas");
    const context = surface.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("The isometric preview has no 2D context");
    return Array.from(context.getImageData(31, 15, 1, 1).data);
  });
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
  expect(download.suggestedFilename()).toBe("art.iso");
  const outputPath = await download.path();
  if (outputPath === null) throw new Error("The browser did not retain the downloaded ISO bytes");
  const reopened = readTileset(new Uint8Array(readFileSync(outputPath)), "art.iso");
  expect(reopened.ok).toBe(true);
  if (!reopened.ok) throw reopened.error;
  expect(reopened.value.version).toBe(30);
  expect(reopened.value.detail.code).toBe(150);
  expect(reopened.value.tiles).toHaveLength(ORIGINAL.value.tiles.length);
  const firstIsoTile = expandTileToRgba(reopened.value, 0);
  const secondIsoTile = expandTileToRgba(reopened.value, 1);
  expect(firstIsoTile.ok).toBe(true);
  expect(secondIsoTile.ok).toBe(true);
  if (!firstIsoTile.ok) throw firstIsoTile.error;
  if (!secondIsoTile.ok) throw secondIsoTile.error;
  expect(rgbaAt(Array.from(firstIsoTile.value), 1, 15)).toEqual([1, 243, 60, 255]);
  expect(rgbaAt(Array.from(firstIsoTile.value), 11, 12)).toEqual([18, 179, 60, 255]);
  expect(rgbaAt(Array.from(secondIsoTile.value), 11, 12)).toEqual([16, 175, 160, 255]);
  const boardPath = "Boards/isometric-proof.brd";
  const tilePath = "Tiles/art.iso";
  const frame = runTracerScene({
    schema: 1, name: "Saved ISO tile", boardFiles: [boardPath, tilePath], ambient: [0, 0, 0],
    tick: 0, view: { viewport: [64, 64], camera: [0, 0], include: { shading: false, images: false, sprites: false } },
  }, new Map([[boardPath, new Uint8Array(sourceBoard("art.iso1"))], [tilePath, new Uint8Array(readFileSync(outputPath))]]));
  expect(frame.error).toBeNull();
  const renderedAt = (x: number, y: number): number[] => Array.from(frame.pixels.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4));
  expect(renderedAt(1, 15)).toEqual([1, 243, 60, 255]);
  expect(renderedAt(11, 12)).toEqual([18, 179, 60, 255]);
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(artBytes);
  const projectionAfter = await preview.evaluate((surface) => {
    if (!(surface instanceof HTMLCanvasElement)) throw new Error("The isometric preview is not a canvas");
    const context = surface.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("The isometric preview has no 2D context");
    return Array.from(context.getImageData(31, 15, 1, 1).data);
  });
  expect(projectionAfter).toEqual(projectionBefore);
  await assertCleanSurface(page, errors, testInfo);
});
test("actual browser offers ISO conversion for an empty tileset", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const detail = tilesetDetail(1);
  if (detail === undefined) throw new Error("The fixture TST detail is unavailable");
  const emptyTst = writeTileset({ version: 20, detail, tiles: [], residue: new Uint8Array() });
  if (!emptyTst.ok) throw emptyTst.error;
  const sourceBytes = Array.from(emptyTst.value);
  const folder = await setup(page, sourceBytes);
  const exportButton = tileActions(page).getByRole("button", { name: "Export Tileset as .iso", exact: true });
  await expect(exportButton).toBeVisible();
  await expect(exportButton).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton.click()]);
  expect(download.suggestedFilename()).toBe("art.iso");
  const outputPath = await download.path();
  if (outputPath === null) throw new Error("The browser did not retain the downloaded ISO bytes");
  const reopened = readTileset(new Uint8Array(readFileSync(outputPath)), "art.iso");
  expect(reopened.ok).toBe(true);
  if (!reopened.ok) throw reopened.error;
  expect(reopened.value.version).toBe(30);
  expect(reopened.value.detail.code).toBe(150);
  expect(reopened.value.tiles).toHaveLength(0);
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(sourceBytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser previews tile effects privately, refuses stale pixels and undoes one accepted effect", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  const errors = observeErrors(page);
  const folder = await setup(page);
  const main = primary(page);
  const canvas = surface(main);
  const marker: Rgba = [255, 0, 255, 255];
  const markerGray: Rgba = [105, 105, 105, 255];
  await main.getByLabel("Brush color").fill("#ff00ff");
  await beginStroke(page, canvas, 2, 4);
  await page.mouse.up();
  await expectPixel(page, canvas, 2, 4, marker);
  const baseline = changed(artBytes, [{ x: 2, y: 4, rgba: marker }]);
  const launch = tileActions(page).getByRole("button", { name: "Open Tile Effects", exact: true });
  const kind = main.getByRole("combobox", { name: "Effect", exact: true });
  const preview = main.getByRole("img", { name: "Effect preview", exact: true });
  const apply = main.getByRole("button", { name: "Apply Tile Effect", exact: true });
  const cancel = main.getByRole("button", { name: "Cancel Tile Effect", exact: true });
  const openGray = async () => {
    await launch.press("Enter");
    await expect(kind).toBeFocused();
    await kind.selectOption({ value: "grayscale" });
    await expectPixel(page, preview, 2, 4, markerGray);
    await expectPixel(page, canvas, 2, 4, marker);
  };
  await openGray();
  await page.setViewportSize({ width: 1160, height: 920 });
  const stageBox = (await canvas.boundingBox())!;
  const previewBox = (await preview.boundingBox())!;
  expect(previewBox.x).toBeGreaterThan(stageBox.x + stageBox.width);
  await page.setViewportSize({ width: 1440, height: 920 });
  await kind.selectOption({ value: "shadow" });
  const blockerX = main.getByLabel("Blocker X", { exact: true });
  await blockerX.fill("1");
  await main.getByLabel("Blocker Y", { exact: true }).fill("4");
  await main.getByRole("button", { name: "Add blocker", exact: true }).press("Enter");
  await expect(blockerX).toBeFocused();
  await expectPixel(page, preview, 2, 4, [128, 0, 128, 255]);
  await page.emulateMedia({ colorScheme: "dark" });
  await kind.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("tile-effect-preview.png"), animations: "disabled" });
  await main.getByRole("button", { name: "Remove blocker", exact: true }).press("Enter");
  await expect(blockerX).toBeFocused();
  await expectPixel(page, preview, 2, 4, marker);
  await kind.selectOption({ value: "grayscale" });
  await kind.focus();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => savedArtwork(page, folder)).toEqual(baseline);
  await expectPixel(page, preview, 2, 4, markerGray);
  // Escape in an effect control, not in the document chrome, restores the button that launched it.
  await expect(kind).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(launch).toBeFocused();
  await expectPixel(page, canvas, 2, 4, marker);

  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: "View", exact: true }).hover();
  await page.getByRole("menuitem", { name: "Toggle Split Second View" }).click();
  const mirrorRoot = page.locator("#mirror");
  await mirrorRoot.getByRole("button", { name: "Tile", exact: true }).click();
  const mirror = surface(mirrorRoot);
  await canvas.focus();
  await openGray();
  await mirrorRoot.getByLabel("Brush color").fill("#31c098");
  await beginStroke(page, mirror, 7, 3);
  await page.mouse.up();
  await expectPixel(page, canvas, 7, 3, green);
  await expect(apply).toBeDisabled();
  await expectPixel(page, canvas, 2, 4, marker);
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(baseline);
  await cancel.click();
  await openGray();
  await page.screenshot({ path: testInfo.outputPath("tile-effect-preview-split.png"), animations: "disabled" });
  await apply.press("Enter");
  await expect(preview).toHaveCount(0);
  await expect(launch).toBeFocused();
  await expectPixel(page, mirror, 2, 4, markerGray);
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(page, mirror, 2, 4, marker);
  await expectPixel(page, mirror, 7, 3, green);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expectPixel(page, mirror, 2, 4, markerGray);

  const withSiblingEdit = changed(baseline, [{ x: 7, y: 3, rgba: green }]);
  const pixels = decoded(withSiblingEdit, "Tiles/art.tst");
  const expected = changed(withSiblingEdit, Array.from({ length: 1024 }, (_, index) => {
    const x = Math.floor(index / 32), y = index % 32;
    const [r, g, b, a] = rgbaAt(pixels, x, y) as Rgba;
    const value = Math.floor((299 * r + 587 * g + 114 * b + 500) / 1000);
    return { x, y, rgba: [value, value, value, a] };
  }));
  await saveArtwork(page);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(expected);

  await launch.press("Enter");
  await kind.selectOption({ value: "pattern" });
  await main.getByLabel("Coverage (%)", { exact: true }).fill("0");
  await expectPixel(page, preview, 2, 4, [0, 0, 0, 0]);
  await apply.press("Enter");
  await expectPixel(page, mirror, 2, 4, [0, 0, 0, 0]);
  const erased = changed(expected, Array.from({ length: 1024 }, (_, index) => ({
    x: index % 32, y: Math.floor(index / 32), rgba: [0, 0, 0, 0] as Rgba,
  })));
  await saveArtwork(page);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(erased);

  await launch.press("Enter");
  await kind.selectOption({ value: "overlay" });
  const overlayPixel = tilePixel(artBytes, 1, 16, 16);
  expect(overlayPixel[3]).toBe(255);
  // A canvas uses premultiplied color internally; choose full opacity for the
  // RGB assertion, then ask the TST to save a preview with partial alpha.
  await main.getByLabel("Opacity (%)", { exact: true }).fill("100");
  await expectPixel(page, preview, 16, 16, overlayPixel);
  await main.getByLabel("Opacity (%)", { exact: true }).fill("50");
  await apply.press("Enter");
  await expect(main.getByText("TST pixels cannot represent partial alpha.", { exact: false })).toBeVisible();
  await expectPixel(page, canvas, 16, 16, [0, 0, 0, 0]);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(erased);
  await cancel.click();
  expect(await storedBytes(page, folder, "Tiles/other.tst")).toEqual(otherBytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser reviews one file crop and overwrites only the named legacy tile", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const imageBackground: Rgba = [17, 57, 99, 255];
  const imagePixel = (x: number, y: number): Rgba => x === 2 && y === 1 ? pink
    : x === 33 && y === 32 ? blue : x === 12 && y === 18 ? [0, 0, 0, 0] : imageBackground;
  const bytes = proofPng(34, 33, imagePixel);
  // Substitute only the OS image chooser; none of the crop, command, history,
  // byte encoding or project filesystem paths are substituted.
  await page.addInitScript((image) => {
    let choice = 0;
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: async () => {
      choice += 1;
      if (choice === 1) throw new DOMException("User cancelled", "AbortError");
      if (choice === 2) return [{ getFile: async () => new File([new Uint8Array([0, 0, 1, 0, 1, 0])], "old-art.ico") }];
      if (choice === 3) return [{ name: "missing-art.png", getFile: async () => { throw new DOMException("Removed", "NotFoundError"); } }];
      return [{ getFile: async () => new File([new Uint8Array(image)], "reference.DAT") }];
    } });
  }, bytes);
  const folder = await setup(page);
  const main = primary(page);
  const canvas = surface(main);
  const launcher = tileActions(page).getByRole("button", { name: "Import Tile Image", exact: true });
  const crop = main.getByRole("img", { name: "Tile image crop", exact: true });
  const tileSelect = main.getByLabel("Tile", { exact: true });
  await openExactValues(main);
  await tileSelect.selectOption({ label: "2" });
  await launcher.press("Enter");
  await expect(launcher).toBeFocused();
  await expect(crop).toHaveCount(0);
  await launcher.press("Enter");
  await expect(main.getByRole("alert").filter({ hasText: "old-art.ico" })).toBeVisible();
  await expect(crop).toHaveCount(0);
  await launcher.press("Enter");
  await expect(main.getByRole("alert").filter({ hasText: "Could not read missing-art.png." })).toBeVisible();
  await expect(crop).toHaveCount(0);
  await launcher.press("Enter");
  const x = main.getByLabel("Crop X", { exact: true });
  const y = main.getByLabel("Crop Y", { exact: true });
  const apply = main.getByRole("button", { name: "Replace Tile 2", exact: true });
  await expect(x).toBeFocused();
  await openExactValues(main);
  await tileSelect.selectOption({ label: "1" });
  await expect(apply).toBeDisabled();
  await expect(main.getByText("The tile or document changed.", { exact: false })).toBeVisible();
  await main.getByRole("region", { name: "Tile image import" }).getByRole("button", { name: "Cancel", exact: true }).click();
  await openExactValues(main);
  await tileSelect.selectOption({ label: "2" });
  await launcher.press("Enter");
  await expect(x).toBeFocused();
  await expect(main.getByText("reference.DAT", { exact: false })).toBeVisible();
  await x.fill("3");
  await expect(apply).toBeDisabled();
  await x.fill("2");
  await y.fill("1");
  await expectPixel(page, crop, 0, 0, pink);
  await expectPixel(page, crop, 31, 31, blue);
  await expectPixel(page, crop, 10, 17, [0, 0, 0, 0]);
  await expectPixel(page, canvas, 0, 0, tilePixel(artBytes, 1, 0, 0));
  await expect.poll(() => savedArtwork(page, folder)).toEqual(artBytes);
  await page.screenshot({ path: testInfo.outputPath("tile-import-preview.png"), animations: "disabled" });
  await apply.press("Enter");
  await expect(crop).toHaveCount(0);
  await expectPixel(page, canvas, 0, 0, pink);
  const expected = changed(artBytes, Array.from({ length: 1024 }, (_, index) => {
    const x = index % 32, y = Math.floor(index / 32);
    return { x, y, rgba: imagePixel(x + 2, y + 1) };
  }), 1);
  await saveArtwork(page);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(expected);
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(page, canvas, 0, 0, tilePixel(artBytes, 1, 0, 0));
  await saveArtwork(page);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(artBytes);
  expect(await storedBytes(page, folder, "Tiles/other.tst")).toEqual(otherBytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser imports a pixel into an editable tileset session copy", async ({ page }) => {
  const bytes = proofPng(32, 32, () => pink);
  await page.addInitScript((image) => {
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: async () => [{
      name: "art.png", getFile: async () => new File([new Uint8Array(image)], "art.png"),
    }] });
  }, bytes);
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByLabel("Open .gam session copy").setInputFiles({
    name: "standalone.tst", mimeType: "application/octet-stream", buffer: Buffer.from(artBytes),
  });
  const main = primary(page);
  const canvas = surface(main);
  await expect(page.locator("#host-status")).toContainText("standalone.tst as a session copy");
  await main.getByRole("button", { name: "Tile", exact: true }).click();
  await expect(canvas).toBeVisible();
  await expect(main.getByRole("note").filter({ hasText: "Shared tileset" })).toHaveCount(0);
  await tileActions(page).getByRole("button", { name: "Import Tile Image", exact: true }).press("Enter");
  await expectPixel(page, main.getByRole("img", { name: "Tile image crop" }), 0, 0, pink);
  await expect(main.getByRole("option", { name: "Another tileset", exact: true })).toHaveAttribute("disabled", "");
  await main.getByRole("button", { name: "Replace Tile 1", exact: true }).press("Enter");
  await expectPixel(page, canvas, 0, 0, pink);
  await expect(page.getByRole("tab", { name: "standalone.tst, unsaved changes" })).toBeVisible();
});

test("actual browser appends a reviewed tile to populated and empty legacy sets", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const detail16 = tilesetDetail(2);
  if (detail16 === undefined) throw new Error("The authored empty 16px TST detail is unavailable");
  const empty = writeTileset({ version: 20, detail: detail16, tiles: [], residue: new Uint8Array([0x71]) });
  if (!empty.ok) throw empty.error;
  const emptyBytes = Array.from(empty.value);
  const cropColor = (x: number, y: number): Rgba => x === 1 && y === 3 ? blue : x === 6 && y === 1 ? [0, 0, 0, 0] : pink;
  const image = proofPng(32, 32, cropColor);
  await page.addInitScript((bytes) => {
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: async () => [
      { getFile: async () => new File([new Uint8Array(bytes)], "proof.png", { type: "image/png" }) },
    ] });
  }, image);
  const folder = await installProject(page, [
    { path: "Main/example.gam", bytes: mainBytes },
    { path: "Tiles/art.tst", bytes: artBytes },
    { path: "Tiles/other.tst", bytes: otherBytes },
    { path: "Tiles/empty.tst", bytes: emptyBytes },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, "Tiles/art.tst");
  const main = primary(page).getByRole("region", { name: "Tileset artwork", exact: true });
  const launcher = tileActions(page).getByRole("button", { name: "Import Tile Image", exact: true });
  const region = main.getByRole("region", { name: "Tile image import" });
  const crop = main.getByRole("img", { name: "Tile image crop", exact: true });
  const destination = main.getByRole("combobox", { name: "Import destination", exact: true });
  const append = async (before: readonly number[], nextSlot: number, path: string, size: 16 | 32): Promise<void> => {
    const tab = page.getByRole("tab", { name: new RegExp(`^${path.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
    await launcher.click();
    await expect(crop).toBeVisible();
    if (nextSlot === 1) await expect(destination).toHaveValue("append");
    else await destination.selectOption("append");
    const apply = region.getByRole("button", { name: `Append Tile ${nextSlot}`, exact: true });
    await expect(apply).toBeVisible();
    await expectPixel(page, crop, 1, 3, blue, size);
    await expectPixel(page, crop, 6, 1, [0, 0, 0, 0], size);
    await page.keyboard.press("ControlOrMeta+s");
    await expect(tab).toHaveAttribute("aria-label", path);
    await region.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect.poll(() => storedBytes(page, folder, path)).toEqual(before);

    await launcher.click();
    await expect(crop).toBeVisible();
    await destination.selectOption("append");
    const nextApply = region.getByRole("button", { name: `Append Tile ${nextSlot}`, exact: true });
    await expect(nextApply).toBeVisible();
    await nextApply.click();
    const addedBlock: number[] = [];
    for (let x = 0; x < size; x += 1) {
      for (let y = 0; y < size; y += 1) {
        const color = cropColor(x, y);
        addedBlock.push(...(color[3] === 0 ? [0, 1, 2] : color.slice(0, 3)));
      }
    }
    // Keep the previous header (except the two-byte count), exact old blocks,
    // and trailing residue; the new block precedes the residue.
    const blockEnd = 6 + (nextSlot - 1) * size * size * 3;
    const expected = [...before.slice(0, blockEnd), ...addedBlock, ...before.slice(blockEnd)];
    expected[2] = nextSlot & 255;
    expected[3] = nextSlot >>> 8;
    await expect(main.getByLabel("Tile", { exact: true })).toHaveValue(String(nextSlot - 1));
    const save = page.getByRole("button", { name: "Save active editor", exact: true });
    await expect(tab).toHaveAttribute("aria-label", `${path}, unsaved changes`);
    await save.click();
    await expect(tab).toHaveAttribute("aria-label", path);
    expect(await storedBytes(page, folder, path)).toEqual(expected);
    const canvas = surface(main);
    await expectPixel(page, canvas, 1, 3, blue, size);
    await canvas.focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(tab).toHaveAttribute("aria-label", `${path}, unsaved changes`);
    await save.click();
    await expect(tab).toHaveAttribute("aria-label", path);
    expect(await storedBytes(page, folder, path)).toEqual(before);
  };

  await append(artBytes, ORIGINAL.value.tiles.length + 1, "Tiles/art.tst", 32);
  await openFile(page, "Tiles/empty.tst");
  await expect(page.getByRole("tab", { name: "Tiles/empty.tst", exact: true })).toHaveAttribute("aria-selected", "true");
  await append(emptyBytes, 1, "Tiles/empty.tst", 16);
  expect(await storedBytes(page, folder, "Tiles/other.tst")).toEqual(otherBytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser saves an image crop into new and existing tilesets without editing the source", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const cropPixel = (x: number, y: number): Rgba => x === 1 && y === 3 ? blue : x === 6 && y === 1 ? [0, 0, 0, 0] : pink;
  await page.addInitScript((bytes) => {
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: async () => [{
      name: "destination.png", getFile: async () => new File([new Uint8Array(bytes)], "destination.png", { type: "image/png" }),
    }] });
  }, proofPng(32, 32, cropPixel));
  const folder = await setup(page);
  const main = primary(page).getByRole("region", { name: "Tileset artwork", exact: true });
  const importPanel = main.getByRole("region", { name: "Tile image import" });
  const filename = main.getByRole("textbox", { name: "Tileset filename" });
  const slot = main.getByRole("spinbutton", { name: "Destination tile" });
  const review = main.getByRole("button", { name: "Review destination" });
  const save = main.locator('[data-command="tilesetDestination.save"]');
  const crop = importPanel.getByRole("img", { name: "Tile image crop" });
  const start = async (name: string): Promise<void> => {
    await tileActions(page).getByRole("button", { name: "Import Tile Image", exact: true }).click();
    await expectPixel(page, crop, 1, 3, blue);
    await main.getByRole("combobox", { name: "Import destination", exact: true }).selectOption({ label: "Another tileset" });
    await filename.fill(name);
    await review.press("Enter");
  };

  // The exact legacy column-major block, independently constructed from the asymmetric crop.
  const pixels: number[] = [];
  const changes: PixelChange[] = [];
  for (let x = 0; x < 32; x += 1) {
    for (let y = 0; y < 32; y += 1) {
      const rgba = cropPixel(x, y);
      pixels.push(...(rgba[3] === 0 ? [0, 1, 2] : rgba.slice(0, 3)));
      changes.push({ x, y, rgba });
    }
  }

  await start("created.tst");
  await expect(save).toBeEnabled();
  await expect(main.getByText("Tiles/created.tst", { exact: false }).first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("tile-destination-review.png"), animations: "disabled" });
  await save.press("Enter");
  await expect(main.getByText("Saved tile 1 to Tiles/created.tst.", { exact: true })).toBeVisible();
  expect(await storedBytes(page, folder, "Tiles/created.tst")).toEqual([20, 0, 1, 0, 1, 0, ...pixels]);
  const boardPath = "Boards/destination-proof.brd";
  const tilePath = "Tiles/created.tst";
  const frame = runTracerScene({
    schema: 1, name: "Saved tile destination", boardFiles: [boardPath, tilePath], ambient: [0, 0, 0],
    tick: 0, view: { viewport: [64, 64], camera: [0, 0], include: { shading: false, images: false, sprites: false } },
  }, new Map([[boardPath, new Uint8Array(sourceBoard("created.tst1"))], [tilePath, new Uint8Array(await storedBytes(page, folder, tilePath))]]));
  expect(frame.error).toBeNull();
  const at = (x: number, y: number): number[] => Array.from(frame.pixels.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4));
  expect(at(1, 3)).toEqual(blue);
  expect(at(3, 1)).toEqual(pink);
  await expect(crop).toHaveCount(0);

  await start("OTHER.TST");
  await expect(slot).toHaveValue(String(ORIGINAL.value.tiles.length + 1));
  await slot.fill("1");
  await expect(save).toBeEnabled();
  const changedOutside = changed(otherBytes, [{ x: 7, y: 5, rgba: green }], 1);
  await writeProjectFile(page, folder, "Tiles/other.tst", changedOutside);
  await save.press("Enter");
  await expect(main.getByRole("alert").filter({ hasText: /changed|review again/i })).toBeVisible();
  expect(await storedBytes(page, folder, "Tiles/other.tst")).toEqual(changedOutside);
  await importPanel.getByRole("button", { name: "Cancel", exact: true }).press("Enter");

  await start("other.tst");
  await expect(slot).toHaveValue(String(ORIGINAL.value.tiles.length + 1));
  await slot.fill("1");
  await save.press("Enter");
  const overwritten = changed(changedOutside, changes);
  await expect.poll(() => storedBytes(page, folder, "Tiles/other.tst")).toEqual(overwritten);
  const beforeDigest = createHash("sha256").update(new Uint8Array(changedOutside)).digest("hex");
  expect(await storedBytes(page, folder, `.tkr-history/contents/${beforeDigest}`)).toEqual(changedOutside);
  expect(await savedArtwork(page, folder)).toEqual(artBytes);
  await expect(page.getByRole("tab", { name: "Tiles/art.tst", exact: true })).toHaveAttribute("aria-label", "Tiles/art.tst");
  await expect(crop).toHaveCount(0);
  await openFile(page, "Tiles/other.tst");
  const sourceTab = page.getByRole("tab", { name: "Tiles/art.tst", exact: true });
  await sourceTab.click();
  await expect(sourceTab).toHaveAttribute("aria-selected", "true");
  await start("other.tst");
  await expect(main.getByRole("alert").filter({ hasText: /close Tiles\/other\.tst/i })).toBeVisible();
  await expect(save).toHaveCount(0);
  expect(await storedBytes(page, folder, "Tiles/other.tst")).toEqual(overwritten);
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser aligns an odd sheet, samples a source key, retains its draft on cancel, and runner renders saved output", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const blue: Rgba = [24, 68, 112, 255];
  const orange: Rgba = [184, 72, 16, 255];
  const magenta: Rgba = [255, 0, 255, 255];
  await page.addInitScript((bytes) => {
    Object.defineProperty(window, "showOpenFilePicker", { configurable: true, value: async () => [{
      name: "odd-sheet.png",
      getFile: async () => new File([new Uint8Array(bytes)], "odd-sheet.png", { type: "image/png" }),
    }] });
  }, proofPng(70, 32, (x, y) => x >= 36 && x < 39 || x === 45 && y === 8 ? magenta : x < 36 ? blue : orange));

  const folder = await setup(page);
  const main = primary(page).getByRole("region", { name: "Tileset artwork", exact: true });
  const openGrabber = tileActions(page).getByRole("button", { name: "Open Tile Grabber", exact: true });
  const open = async () => {
    await openGrabber.click();
    const panel = main.getByRole("region", { name: "Tile Grabber — 70 × 32" });
    await expect(panel).toBeVisible();
    return panel;
  };
  const align = async (panel: Locator) => {
    await panel.getByRole("spinbutton", { name: "Origin X" }).fill("1");
    await panel.getByRole("spinbutton", { name: "Left margin" }).fill("3");
    await panel.getByRole("spinbutton", { name: "Horizontal gap" }).fill("3");
  };

  let panel = await open();
  await align(panel);
  await expectPixel(page, panel.getByRole("img", { name: /Extracted tile 1/ }), 0, 0, blue);
  await page.screenshot({ path: testInfo.outputPath("tile-grabber-whole-sheet.png"), animations: "disabled" });
  await panel.getByRole("button", { name: "Cancel extraction" }).click();
  await expect(main.getByRole("region", { name: "Tile Grabber — 70 × 32" })).toHaveCount(0);
  expect(await savedArtwork(page, folder)).toEqual(artBytes);

  panel = await open();
  await align(panel);
  const source = panel.getByRole("grid", { name: /Source image extraction grid/ });
  await source.scrollIntoViewIfNeeded();
  const box = await source.boundingBox();
  expect(box).not.toBeNull();

  await panel.getByRole("checkbox", { name: "Use exact RGB transparency key" }).check();
  await expect(panel.getByLabel("RGB key")).toBeVisible();
  await panel.getByRole("button", { name: "Pick RGB key from image" }).click();
  await source.click({ position: { x: 45.5 * box!.width / 70, y: 8.5 * box!.height / 32 } });
  await expect(panel.getByLabel("RGB key")).toHaveValue("#ff00ff");
  const selectionBox = await source.boundingBox();
  expect(selectionBox).not.toBeNull();
  const point = (x: number, y: number) => ({ x: selectionBox!.x + (x + 0.5) * selectionBox!.width / 70, y: selectionBox!.y + (y + 0.5) * selectionBox!.height / 32 });
  const start = point(41, 12);
  const end = point(55, 12);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y);
  await page.mouse.up();
  await expect(panel.getByRole("status").filter({ hasText: "1 tile(s)" })).toBeVisible();
  await expectPixel(page, panel.getByRole("img", { name: /Extracted tile 1 from source cell 2, 1/ }), 0, 0, orange);

  await panel.getByRole("button", { name: "Review extraction" }).click();
  const destination = main.getByRole("region", { name: "Import tiles into another tileset" });
  await destination.getByRole("textbox", { name: "Tileset filename" }).fill("grabbed.tst");
  await destination.getByRole("spinbutton", { name: "Start slot" }).fill("1");
  await destination.getByRole("button", { name: "Review destination" }).click();
  await expect(destination.getByText(/Reviewed Tiles\/grabbed\.tst/)).toBeVisible();
  await destination.getByRole("button", { name: "Back to extraction" }).click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole("spinbutton", { name: "Origin X" })).toHaveValue("1");
  await expect(panel.getByRole("spinbutton", { name: "Left margin" })).toHaveValue("3");
  await expect(panel.getByRole("spinbutton", { name: "Horizontal gap" })).toHaveValue("3");
  await expect(panel.getByRole("status").filter({ hasText: "1 tile(s)" })).toBeVisible();
  await expect(panel.getByLabel("RGB key")).toHaveValue("#ff00ff");
  await expectPixel(page, panel.getByRole("img", { name: /Extracted tile 1 from source cell 2, 1/ }), 0, 0, orange);
  await panel.getByRole("button", { name: "Review extraction" }).click();
  await destination.getByRole("textbox", { name: "Tileset filename" }).fill("grabbed.tst");
  await destination.getByRole("spinbutton", { name: "Start slot" }).fill("1");
  await destination.getByRole("button", { name: "Review destination" }).click();
  await expect(destination.getByText(/Reviewed Tiles\/grabbed\.tst/)).toBeVisible();
  await destination.getByRole("button", { name: "Save Imported Tiles to Tileset" }).click();
  await expect(main.getByRole("status").filter({ hasText: "Saved 1 tile" })).toBeVisible();

  const tilePath = "Tiles/grabbed.tst";
  const saved = await storedBytes(page, folder, tilePath);
  const reopened = readTileset(new Uint8Array(saved), tilePath);
  expect(reopened.ok).toBe(true);
  if (reopened.ok) {
    expect(reopened.value.tiles).toHaveLength(1);
    expect(tilePixel(saved, 0, 0, 0)).toEqual(orange);
    expect(tilePixel(saved, 0, 6, 8)).toEqual([0, 1, 2, 0]);
  }
  expect(await savedArtwork(page, folder)).toEqual(artBytes);

  const boardPath = "Boards/tile-grabber-proof.brd";
  const frame = runTracerScene({
    schema: 1,
    name: "Saved Tile Grabber output",
    boardFiles: [boardPath, tilePath],
    ambient: [0, 0, 0],
    tick: 0,
    view: { viewport: [64, 64], camera: [0, 0], include: { shading: false, images: false, sprites: false } },
  }, new Map([[boardPath, new Uint8Array(sourceBoard("grabbed.tst1"))], [tilePath, new Uint8Array(saved)]]));
  expect(frame.error).toBeNull();
  const framePixel = (3 * 64 + 1) * 4;
  expect(Array.from(frame.pixels.subarray(framePixel, framePixel + 4))).toEqual(orange);

  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser saves ISO and legacy-16 tiles and runner renders their saved bytes", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const isoColor: Rgba = [67, 131, 197, 255];
  const legacyColor: Rgba = [73, 119, 151, 255];
  const inputs = [
    { name: "iso-sheet.png", bytes: proofPng(64, 32, () => isoColor) },
    { name: "legacy16-sheet.png", bytes: proofPng(16, 16, (x, y) => x === 3 && y === 4 ? legacyColor : [0, 0, 0, 0]) },
  ];
  await page.addInitScript((files: readonly { readonly name: string; readonly bytes: readonly number[] }[]) => {
    let index = 0;
    Object.defineProperty(window, "showOpenFilePicker", {
      configurable: true,
      value: async () => {
        const file = files[index++];
        if (file === undefined) throw new Error("No Tile Grabber proof image remains.");
        return [{
          name: file.name,
          getFile: async () => new File([new Uint8Array(file.bytes)], file.name, { type: "image/png" }),
        }];
      },
    });
  }, inputs);
  const folder = await setup(page);
  const main = primary(page).getByRole("region", { name: "Tileset artwork", exact: true });
  const openGrabber = tileActions(page).getByRole("button", { name: "Open Tile Grabber", exact: true });

  await openGrabber.click();
  const isoPanel = main.getByRole("region", { name: "Tile Grabber — 64 × 32" });
  await expect(isoPanel).toBeVisible();
  await isoPanel.getByRole("combobox", { name: "Mode", exact: true }).selectOption("isometric");
  await isoPanel.getByRole("button", { name: "Review extraction" }).click();
  const isoDestination = main.getByRole("region", { name: "Import tiles into another tileset" });
  await isoDestination.getByRole("textbox", { name: "Tileset filename" }).fill("grabbed.iso");
  await isoDestination.getByRole("spinbutton", { name: "Start slot" }).fill("1");
  await isoDestination.getByRole("button", { name: "Review destination" }).click();
  await expect(isoDestination.getByText(/Reviewed Tiles\/grabbed\.iso/)).toBeVisible();
  await isoDestination.getByRole("button", { name: "Save Imported Tiles to Tileset" }).click();
  await expect(main.getByRole("status").filter({ hasText: "Saved 1 tile" })).toBeVisible();

  const isoPath = "Tiles/grabbed.iso";
  const isoBytes = await storedBytes(page, folder, isoPath);
  const iso = readTileset(new Uint8Array(isoBytes), isoPath);
  if (!iso.ok) throw iso.error;
  expect(iso.value.detail.code).toBe(150);
  expect(iso.value.tiles).toHaveLength(1);
  expect(tilePixel(isoBytes, 0, 0, 0)).toEqual([0, 0, 0, 0]);
  expect(tilePixel(isoBytes, 0, 31, 15)).toEqual(isoColor);
  const isoBoard = "Boards/grabbed-iso.brd";
  const isoFrame = runTracerScene({
    schema: 1,
    name: "Saved ISO Tile Grabber output",
    boardFiles: [isoBoard, isoPath],
    ambient: [0, 0, 0],
    tick: 0,
    view: { viewport: [64, 32], camera: [0, 0], include: { shading: false, images: false, sprites: false } },
  }, new Map([[isoBoard, new Uint8Array(singleTileBoard("grabbed.iso1", 1))], [isoPath, new Uint8Array(isoBytes)]]));
  expect(isoFrame.error).toBeNull();
  expect(Array.from(isoFrame.pixels.subarray((15 * 64 + 31) * 4, (15 * 64 + 31) * 4 + 4))).toEqual(isoColor);

  await openGrabber.click();
  const legacyPanel = main.getByRole("region", { name: "Tile Grabber — 16 × 16" });
  await expect(legacyPanel).toBeVisible();
  await legacyPanel.getByRole("combobox", { name: "Mode", exact: true }).selectOption("legacy16");
  await legacyPanel.getByRole("button", { name: "Review extraction" }).click();
  const legacyDestination = main.getByRole("region", { name: "Import tiles into another tileset" });
  await legacyDestination.getByRole("textbox", { name: "Tileset filename" }).fill("grabbed16.tst");
  await legacyDestination.getByRole("spinbutton", { name: "Start slot" }).fill("1");
  await legacyDestination.getByRole("button", { name: "Review destination" }).click();
  await expect(legacyDestination.getByText(/Reviewed Tiles\/grabbed16\.tst/)).toBeVisible();
  await legacyDestination.getByRole("button", { name: "Save Imported Tiles to Tileset" }).click();
  await expect(main.getByRole("status").filter({ hasText: "Saved 1 tile" })).toBeVisible();

  const legacyPath = "Tiles/grabbed16.tst";
  const legacyBytes = await storedBytes(page, folder, legacyPath);
  const legacy = readTileset(new Uint8Array(legacyBytes), legacyPath);
  if (!legacy.ok) throw legacy.error;
  expect(legacy.value.detail.code).toBe(2);
  expect(legacy.value.tiles).toHaveLength(1);
  expect(tilePixel(legacyBytes, 0, 3, 4)).toEqual(legacyColor);
  const legacyBoard = "Boards/grabbed16.brd";
  const legacyFrame = runTracerScene({
    schema: 1,
    name: "Saved legacy-16 Tile Grabber output",
    boardFiles: [legacyBoard, legacyPath],
    ambient: [0, 0, 0],
    tick: 0,
    view: { viewport: [64, 32], camera: [0, 0], include: { shading: false, images: false, sprites: false } },
  }, new Map([[legacyBoard, new Uint8Array(singleTileBoard("grabbed16.tst1"))], [legacyPath, new Uint8Array(legacyBytes)]]));
  expect(legacyFrame.error).toBeNull();
  const legacyPixel = (x: number, y: number): number[] => Array.from(legacyFrame.pixels.subarray((y * 64 + x) * 4, (y * 64 + x) * 4 + 4));
  for (const [x, y] of [[22, 8], [23, 8], [22, 9], [23, 9]] as const) expect(legacyPixel(x, y)).toEqual(legacyColor);

  await assertCleanSurface(page, errors, testInfo);
});
test("actual browser queues distinct transforms activated during a pending edit", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  await setup(page);
  const main = primary(page);
  const canvas = surface(main);
  await main.getByLabel("Brush color").fill("#ff00ff");
  await beginStroke(page, canvas, 2, 4);
  await page.mouse.up();
  const marker = await canvasPixel(page, canvas, 2, 4);
  await page.evaluate(() => {
    const rotate = document.querySelector<HTMLButtonElement>('[data-command="tilesetArt.rotateClockwise"]');
    const mirror = document.querySelector<HTMLButtonElement>('[data-command="tilesetArt.mirrorHorizontal"]');
    if (rotate === null || mirror === null) throw new Error("Transform buttons are missing");
    rotate.click();
    mirror.click();
  });
  await expectPixel(page, canvas, 4, 2, marker);
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(page, canvas, 27, 2, marker);
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(page, canvas, 2, 4, marker);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser wrap-scroll rejects a blank amount and a full-period scroll is a quiet no-op", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  await setup(page);
  const main = primary(page);
  const actions = tileActions(page);
  await actions.locator("summary").filter({ hasText: "Cut, skew and scroll" }).click();
  const amount = actions.getByLabel("Wrap-scroll pixels");
  const scrollEast = actions.getByRole("button", { name: "Wrap-scroll East", exact: true });
  await amount.fill("7");
  await amount.fill("0");
  await expect(scrollEast).toBeDisabled();
  await amount.fill("1.5");
  await expect(scrollEast).toBeDisabled();
  await amount.fill("");
  await expect(scrollEast).toBeDisabled();
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await expect(main.getByRole("alert")).toHaveCount(0);
  await amount.fill("32");
  await expect(scrollEast).toBeEnabled();
  await scrollEast.click();
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await expect(main.getByRole("alert")).toHaveCount(0);
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser application menu stays within the available space below its trigger", async ({ page }) => {
  await setup(page);
  await page.setViewportSize({ width: 720, height: 480 });
  const trigger = page.getByRole("button", { name: "Application menu" });
  await trigger.click();
  const popup = page.locator(".tkr-app-menu-popup");
  await expect(popup).toBeVisible();
  const triggerBox = await trigger.boundingBox();
  const popupBox = await popup.boundingBox();
  const anchorBottom = await popup.getAttribute("data-anchor-bottom");
  if (triggerBox === null || popupBox === null || anchorBottom === null) throw new Error("Application menu geometry is unavailable");
  expect(Number.parseFloat(anchorBottom)).toBeCloseTo(triggerBox.y + triggerBox.height);
  const maxBlockSize = await popup.evaluate((element) => Number.parseFloat(getComputedStyle(element).maxBlockSize));
  expect(maxBlockSize).toBeCloseTo(Math.max(0, 480 - Number.parseFloat(anchorBottom) - 16));
  expect(popupBox.y).toBeGreaterThanOrEqual(triggerBox.y + triggerBox.height);
  expect(popupBox.y + popupBox.height).toBeLessThanOrEqual(480);
});

test("actual browser drawing keeps freehand segments, shape anchors and transparent brush settings", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const folder = await setup(page);
  const main = primary(page);
  const canvas = surface(main);
  await main.getByLabel("Brush color").fill("#20b0e0");
  await beginStroke(page, canvas, 3, 7, 5, 9);
  const bounds = await canvas.boundingBox();
  if (bounds === null) throw new Error("The actual pixel canvas has no bounds");
  await page.mouse.move(bounds.x + 8.5 * bounds.width / 32, bounds.y + 9.5 * bounds.height / 32);
  await page.mouse.up();
  for (const [x, y] of [[3, 7], [4, 8], [5, 9], [6, 9], [7, 9], [8, 9]] as const) {
    await expectPixel(page, canvas, x, y, blue);
  }

  await main.getByRole("button", { name: "Line", exact: true }).click();
  // Help beside the canvas says that a shape takes one press to start and one to end (#5267).
  await main.getByText("Tile gestures", { exact: true }).press("Enter");
  await expect(main.getByText("Enter/Space starts shape", { exact: true })).toBeVisible();
  await expect(main.getByText("Enter/Space ends shape", { exact: true })).toBeVisible();
  await main.getByText("Tile gestures", { exact: true }).press("Enter");
  const oneToOne = tilesetDrawer(page).getByRole("img", { name: "Tile at 1:1 pixel size" });
  const previewBeforeShape = await canvasPixel(page, oneToOne, 12, 10);
  await expect(main.getByLabel("DOS 16 palette").locator("option").nth(2)).toHaveText("0: #000000");
  await beginStroke(page, canvas, 10, 10);
  await page.mouse.up();
  const previewBounds = await canvas.boundingBox();
  if (previewBounds === null) throw new Error("The actual pixel canvas has no bounds");
  await page.mouse.move(previewBounds.x + 14.5 * previewBounds.width / 32, previewBounds.y + 10.5 * previewBounds.height / 32);
  await expectPixel(page, oneToOne, 12, 10, blue);

  await openExactValues(main);
  const pixelX = main.getByLabel("Pixel X");
  await pixelX.fill("0.5");
  await expect(pixelX).toHaveValue("1");
  await pixelX.fill("14");
  await expectPixel(page, oneToOne, 12, 10, blue);
  await pixelX.press("Escape");
  await expectPixel(page, oneToOne, 12, 10, previewBeforeShape);

  await pixelX.fill("10");
  await canvas.focus();
  await page.keyboard.press("Space");
  await pixelX.fill("14");
  await expectPixel(page, oneToOne, 12, 10, blue);
  await canvas.focus();
  await page.keyboard.press("Space");
  await expectPixel(page, canvas, 12, 10, blue);

  const drawingPixels: PixelChange[] = [
    { x: 3, y: 7, rgba: blue }, { x: 4, y: 8, rgba: blue }, { x: 5, y: 9, rgba: blue },
    { x: 6, y: 9, rgba: blue }, { x: 7, y: 9, rgba: blue }, { x: 8, y: 9, rgba: blue },
    { x: 10, y: 10, rgba: blue }, { x: 11, y: 10, rgba: blue }, { x: 12, y: 10, rgba: blue },
    { x: 13, y: 10, rgba: blue }, { x: 14, y: 10, rgba: blue },
  ];
  await saveArtwork(page);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(changed(artBytes, drawingPixels));

  const returnedShapePixels = [...drawingPixels, { x: 17, y: 17, rgba: blue }];
  const dragBounds = await canvas.boundingBox();
  if (dragBounds === null) throw new Error("The actual pixel canvas has no bounds");
  await beginStroke(page, canvas, 17, 17, 20, 20);
  await page.mouse.move(dragBounds.x + 17.5 * dragBounds.width / 32, dragBounds.y + 17.5 * dragBounds.height / 32);
  await page.mouse.up();
  await expectPixel(page, canvas, 17, 17, blue);
  await saveArtwork(page);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(changed(artBytes, returnedShapePixels));
  await beginStroke(page, canvas, 10, 12);
  await page.mouse.up();
  await beginStroke(page, canvas, 14, 12);
  const heldBounds = await canvas.boundingBox();
  if (heldBounds === null) throw new Error("The actual pixel canvas has no bounds");
  await canvas.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeDisabled();
  expect(await canvas.boundingBox()).toMatchObject({ x: heldBounds.x, y: heldBounds.y });
  await page.mouse.up();
  const keyboardGesturePixels = [
    ...returnedShapePixels,
    { x: 10, y: 12, rgba: blue }, { x: 11, y: 12, rgba: blue }, { x: 12, y: 12, rgba: blue },
    { x: 13, y: 12, rgba: blue }, { x: 14, y: 12, rgba: blue },
  ];
  await saveArtwork(page);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(changed(artBytes, keyboardGesturePixels));

  const beforeCancel = await canvasPixel(page, oneToOne, 19, 18);
  await beginStroke(page, canvas, 18, 18);
  await page.mouse.up();
  const cancelBounds = await canvas.boundingBox();
  if (cancelBounds === null) throw new Error("The actual pixel canvas has no bounds");
  await page.mouse.move(cancelBounds.x + 19.5 * cancelBounds.width / 32, cancelBounds.y + 18.5 * cancelBounds.height / 32);
  await expectPixel(page, oneToOne, 19, 18, blue);
  await main.getByLabel("Brush color").focus();
  await page.keyboard.press("Escape");
  await expectPixel(page, oneToOne, 19, 18, beforeCancel);

  const tileSelect = main.getByLabel("Tile", { exact: true });
  await openExactValues(main);
  await tileSelect.selectOption("1");
  const clearTile = main.locator('[data-command="tilesetArt.clear"]');
  await clearTile.click();
  const saveButton = page.getByRole("button", { name: "Save active editor", exact: true });
  if (await saveButton.isEnabled()) await saveArtwork(page);
  // The canvas refuses new strokes while a save is in flight; start the next shape only once it can paint again.
  await expect(canvas).toHaveAttribute("aria-disabled", "false");
  await beginStroke(page, canvas, 18, 18);
  await page.mouse.up();
  const clearBounds = await canvas.boundingBox();
  if (clearBounds === null) throw new Error("The actual pixel canvas has no bounds");
  await page.mouse.move(clearBounds.x + 19.5 * clearBounds.width / 32, clearBounds.y + 18.5 * clearBounds.height / 32);
  await expectPixel(page, oneToOne, 19, 18, blue);
  await clearTile.click();
  await expect(main.getByRole("alert")).toHaveCount(0);
  await page.mouse.move(clearBounds.x + 20.5 * clearBounds.width / 32, clearBounds.y + 18.5 * clearBounds.height / 32);
  await expectPixel(page, oneToOne, 19, 18, [0, 0, 0, 0]);
  await openExactValues(main);
  await tileSelect.selectOption("0");
  await main.getByRole("button", { name: "Pencil", exact: true }).click();
  const resetBounds = await canvas.boundingBox();
  if (resetBounds === null) throw new Error("The actual pixel canvas has no bounds");
  await page.mouse.click(resetBounds.x + 2.5 * resetBounds.width / 32, resetBounds.y + 2.5 * resetBounds.height / 32);
  await expectPixel(page, oneToOne, 2, 2, blue);
  await main.getByLabel("Pixel grid").check();
  await openExactValues(main);
  await main.getByLabel("Pixel X").fill("20");
  await main.getByLabel("Pixel Y").fill("20");
  const cursorEdge = await canvas.evaluate((surface) => {
    if (!(surface instanceof HTMLCanvasElement)) throw new Error("The actual pixel surface is not a canvas");
    const context = surface.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("The actual editor canvas has no 2D context");
    return Array.from(context.getImageData(320, 328, 1, 1).data);
  });
  expect(cursorEdge).toEqual([255, 255, 255, 255]);

  const target = await oneToOne.evaluate((surface) => {

    if (!(surface instanceof HTMLCanvasElement)) throw new Error("The actual pixel surface is not a canvas");
    const context = surface.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("The actual editor canvas has no 2D context");
    const data = context.getImageData(0, 0, surface.width, surface.height).data;
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) {
        const sx = Math.floor((x + 0.5) * surface.width / 32);
        const sy = Math.floor((y + 0.5) * surface.height / 32);
        if ((data[(sy * surface.width + sx) * 4 + 3] ?? 0) !== 0) return { x, y };
      }
    }
    return null;
  });
  if (target === null) throw new Error("The fixture needs at least one opaque tile pixel");
  await main.getByRole("button", { name: "Flood Fill", exact: true }).click();
  await main.getByLabel("DOS 16 palette").selectOption("transparent");
  await expect(main.getByRole("button", { name: "Flood Fill", exact: true })).toHaveAttribute("aria-pressed", "true");
  const clickPosition = await canvas.evaluate((element, { x, y }) => ({
    x: (x + 0.5) * element.clientWidth / 32,
    y: (y + 0.5) * element.clientHeight / 32,
  }), target);
  await canvas.click({ position: clickPosition });
  await expectPixel(page, canvas, target.x, target.y, [0, 0, 0, 0]);

  await main.getByLabel("DOS 16 palette").selectOption("custom");
  await expect(main.getByLabel("Brush color")).toHaveValue(/#[0-9a-f]{6}/i);
  await main.getByRole("button", { name: "Pencil", exact: true }).click();
  await canvas.click({ position: clickPosition });
  await expectPixel(page, canvas, target.x, target.y, blue);
  await saveArtwork(page);
  const saved = await savedArtwork(page, folder);
  expect(saved).not.toEqual(artBytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser recalls palette-bank colors and paints an eyedropper sample without altering the source pixel", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const source = changed(artBytes, [{ x: 3, y: 7, rgba: green }]);
  const folder = await setup(page, source);
  const main = primary(page);
  const bank = (index: number) => main.getByRole("radiogroup", { name: "Palette bank" }).getByRole("radio").nth(index);
  const color = main.getByLabel("Brush color", { exact: true });
  const canvas = surface(main);
  const original = tilesetDrawer(page).getByRole("img", { name: "Tile at 1:1 pixel size" });
  const dosRed: Rgba = [168, 0, 0, 255]; // Spec palette entry 4.
  const tab = page.getByRole("tab", { name: /^Tiles\/art\.tst(?:, unsaved changes)?$/ });
  const place = async (x: number, y: number): Promise<void> => {
    await openExactValues(main);
    await main.getByLabel("Pixel X", { exact: true }).fill(String(x));
    await main.getByLabel("Pixel Y", { exact: true }).fill(String(y));
    await canvas.press("Space");
  };

  await main.getByLabel("DOS 16 palette", { exact: true }).selectOption("4");
  await bank(1).click();
  await color.fill("#20b0e0");
  await bank(0).click();
  await expect(color).toHaveValue("#a80000");
  await expect(tab).toHaveAttribute("aria-label", "Tiles/art.tst");
  await place(4, 7);
  await expectPixel(page, original, 4, 7, dosRed);
  await bank(1).click();
  await expect(color).toHaveValue("#20b0e0");
  await place(5, 7);
  await expectPixel(page, original, 5, 7, blue);
  const painted = changed(source, [{ x: 4, y: 7, rgba: dosRed }, { x: 5, y: 7, rgba: blue }]);
  await saveArtwork(page);
  expect(await savedArtwork(page, folder)).toEqual(painted);

  await main.getByRole("button", { name: "Eyedropper", exact: true }).click();
  await place(3, 7);
  await expect(color).toHaveValue("#31c098");
  await expect(tab).toHaveAttribute("aria-label", "Tiles/art.tst");
  await expect(main.getByRole("button", { name: "Pencil", exact: true })).toHaveAttribute("aria-pressed", "true");
  await place(6, 7);
  await expectPixel(page, original, 6, 7, green);

  await main.getByRole("button", { name: "Filled Rectangle", exact: true }).click();
  await place(10, 10);
  await place(12, 12);
  await expectPixel(page, original, 11, 11, green);
  await main.getByRole("button", { name: "Ellipse", exact: true }).click();
  await place(16, 10);
  await place(18, 12);
  await expectPixel(page, original, 17, 10, green);
  await expectPixel(page, original, 17, 11, rgbaAt(decoded(source, "Tiles/art.tst"), 17, 11));
  await main.getByRole("button", { name: "Transparent Eraser", exact: true }).click();
  await place(10, 10);
  await expectPixel(page, original, 10, 10, [0, 0, 0, 0]);
  await expectPixel(page, original, 11, 10, green);

  const extra: PixelChange[] = [{ x: 6, y: 7, rgba: green }, { x: 10, y: 10, rgba: [0, 0, 0, 0] }];
  for (const [x, y] of [
    [11, 10], [12, 10], [10, 11], [11, 11], [12, 11], [10, 12], [11, 12], [12, 12], // filled rectangle except erased corner
    [17, 10], [16, 11], [18, 11], [17, 12], // outline only
  ] as const) extra.push({ x, y, rgba: green });
  await saveArtwork(page);
  expect(await savedArtwork(page, folder)).toEqual(changed(painted, extra));
  await assertCleanSurface(page, errors, testInfo);
});

test("actual browser art survives exclusive-lock failure, offline saving and reviewed external-file choices", async ({ page }, testInfo) => {
  // These are real browser file-system and input transitions, including a smaller third-party TST; no file port is mocked.
  const errors = observeErrors(page);
  const folder = await setup(page);
  const main = primary(page);
  const canvas = surface(main);
  await main.getByLabel("Brush color").fill("#31c098");
  await beginStroke(page, canvas, 5, 7);
  await page.mouse.up();
  await expectPixel(page, canvas, 5, 7, green);
  await page.evaluate(async (folder) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const file = await (await root.getDirectoryHandle("Tiles")).getFileHandle("art.tst");
    const options: FileSystemCreateWritableOptions & { mode: "exclusive" } = { keepExistingData: true, mode: "exclusive" };
    (window as ProofWindow).__tkrArtLock = await file.createWritable(options);
  }, folder);
  try {
    await page.getByRole("button", { name: "Save active editor", exact: true }).click();
    await expect(main.locator(".tkr-tileset-art-error")).toBeVisible();
    await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeEnabled();
    await expectPixel(page, canvas, 5, 7, green);
    expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(artBytes);
  } finally {
    await page.evaluate(async () => {
      const proof = window as ProofWindow;
      if (proof.__tkrArtLock === null) throw new Error("The actual exclusive lock was lost");
      await proof.__tkrArtLock.close();
      proof.__tkrArtLock = null;
    });
  }
  await saveArtwork(page);
  let saved = changed(artBytes, [{ x: 5, y: 7, rgba: green }]);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(saved);
  await expect(main.locator(".tkr-tileset-art-error")).toHaveCount(0);

  await page.context().setOffline(true);
  try {
    await main.getByLabel("Brush color").fill("#d12b73");
    await beginStroke(page, canvas, 11, 12);
    await page.mouse.up();
    await expectPixel(page, canvas, 11, 12, pink);
    await saveArtwork(page);
    saved = changed(saved, [{ x: 11, y: 12, rgba: pink }]);
    await expect.poll(() => savedArtwork(page, folder)).toEqual(saved);
    await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeDisabled();
  } finally {
    await page.context().setOffline(false);
  }

  await main.getByLabel("Brush color").fill("#20b0e0");
  await beginStroke(page, canvas, 25, 26);
  await page.mouse.up();
  const mine = changed(saved, [{ x: 25, y: 26, rgba: blue }]);
  const external = changed(saved, [{ x: 27, y: 28, rgba: pink }]);
  await writeBacking(page, folder, external);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  const conflict = main.getByRole("group", { name: "Changed on disk" });
  await expect(conflict).toBeVisible();
  await expectPixel(page, canvas, 25, 26, blue);
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(external);
  await conflict.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(external);
  await conflict.getByRole("button", { name: "Review conflict" }).click();
  await conflict.getByRole("button", { name: "Save my version", exact: true }).click();
  await expect(conflict).toBeHidden();
  await expect.poll(() => savedArtwork(page, folder)).toEqual(mine);
  await expect(main.locator(".tkr-tileset-art-error")).toHaveCount(0);

  await main.getByLabel("Brush color").fill("#d12b73");
  await beginStroke(page, canvas, 29, 30);
  await page.mouse.up();
  const detail = tilesetDetail(2);
  if (detail === undefined) throw new Error("The authored smaller TST detail is unavailable");
  const smaller = writeTileset({ version: 20, detail, tiles: [{ pixels: new Uint8Array(16 * 16 * 3).fill(16) }], residue: new Uint8Array([0x71]) });
  if (!smaller.ok) throw smaller.error;
  const smallerBytes = Array.from(smaller.value);
  await writeBacking(page, folder, smallerBytes);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(conflict).toBeVisible();
  await conflict.getByRole("button", { name: "Use the version on disk", exact: true }).click();
  await expect(conflict).toBeHidden();
  await expectPixel(page, canvas, 15, 15, [16, 16, 16, 255], 16);
  await canvas.focus();
  await page.keyboard.press("Space");
  await expectPixel(page, canvas, 15, 15, pink, 16);
  await saveArtwork(page);
  const final = changed(smallerBytes, [{ x: 15, y: 15, rgba: pink }]);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(final);
  expect(await storedBytes(page, folder, "Main/example.gam")).toEqual(mainBytes);
  expect(await storedBytes(page, folder, "Tiles/other.tst")).toEqual(otherBytes);
  await assertCleanSurface(page, errors, testInfo);
});

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) === 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const name = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(Buffer.concat([name, data])));
  return Buffer.concat([length, name, data, checksum]);
}

function onePixelPng(rgba: Rgba): number[] {
  return proofPng(1, 1, () => rgba);
}

function proofPng(width: number, height: number, pixelAt: (x: number, y: number) => Rgba): number[] {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 6; header[10] = 0; header[11] = 0; header[12] = 0;
  const stride = 1 + width * 4;
  const scanlines = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) scanlines.set(pixelAt(x, y), y * stride + 1 + x * 4);
  }
  return Array.from(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(scanlines)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]));
}

function artworkCheckpointFixture(): { readonly files: InputFile[]; readonly payloads: ReadonlyMap<string, number[]>; readonly source: string; readonly nested: string; readonly path: string; readonly nestedPath: string } {
  const path = "Art/outer.tkrart";
  const nestedPath = "Art/inner.tkrart";
  const payloads = new Map<string, number[]>();
  const payloadPath = (color: Rgba): string => {
    const bytes = onePixelPng(color);
    const digest = createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
    const path = `.tkr-artwork-pixels/${digest}.png`;
    payloads.set(path, bytes);
    return path;
  };
  const [baseRest, overlayRest, baseFlash, patchFlash, innerRest, innerFlash] = [
    payloadPath([240, 20, 30, 255]),
    payloadPath([30, 240, 40, 255]),
    payloadPath([50, 60, 240, 255]),
    payloadPath([170, 80, 90, 255]),
    payloadPath([70, 180, 190, 255]),
    payloadPath([200, 120, 20, 255]),
  ];
  const cel = (layer: string, png: string): string => `      - {layer: ${layer}, png: ${png}, offset: [0, 0]}`;
  const nested = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [2, 2]",
    "layers:", "  - {id: base, name: Inner base, visible: true, opacity: 255}",
    "regions:", "  - {id: whole, name: Whole}",
    "frames:", "  - id: still", "    name: Still", "    durationMs: 120",
    "    cels:", cel("base", innerRest), "    regions:", "      - {region: whole, rect: [0, 0, 2, 2]}",
    "    recipe: null", "    overrides: []",
    "  - id: flash", "    name: Flash", "    durationMs: 180",
    "    cels:", cel("base", innerFlash), "    regions:", "      - {region: whole, rect: [0, 0, 2, 2]}",
    "    recipe: null", "    overrides: []", "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const source = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [2, 2]",
    "layers:", "  - {id: ink, name: Ink, visible: true, opacity: 255}", "  - {id: light, name: Light, visible: true, opacity: 192}",
    "regions:", "  - {id: whole, name: Whole}", "  - {id: edge, name: Edge}", "  - {id: corner, name: Corner}", "  - {id: enclosing, name: Enclosing}",
    "frames:", "  - id: still", "    name: Still", "    durationMs: 120",
    "    cels:", cel("ink", baseRest), cel("light", overlayRest), "    regions:",
    "      - {region: whole, rect: [0, 0, 2, 2]}", "      - {region: edge, rect: [1, 1, 1, 1]}",
    "      - {region: corner, rect: [0, 0, 1, 1]}", "      - {region: enclosing, rect: [0, 0, 2, 2]}",
    "    recipe:", "      inputs:", `        - {sample: {source: ${nestedPath}, frame: still, region: whole}, offset: [0, 0]}`,
    "    overrides: []",
    "  - id: flash", "    name: Flash", "    durationMs: 180",
    "    cels:", cel("ink", baseFlash), "    regions:", "      - {region: whole, rect: [0, 0, 2, 2]}",
    "    recipe: null", `    overrides: [ {png: ${patchFlash}, offset: [0, 0]} ]`,
    "  - id: empty", "    name: Empty", "    durationMs: 100",
    "    cels:", cel("ink", baseRest), "    regions: []", "    recipe: null", "    overrides: []",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const files: InputFile[] = [
    { path: "Main/example.gam", bytes: mainBytes },
    { path, bytes: Array.from(new TextEncoder().encode(source)) },
    { path: nestedPath, bytes: Array.from(new TextEncoder().encode(nested)) },
    ...[...payloads].map(([path, bytes]) => ({ path, bytes })),
    { path: "Notes/keep.txt", bytes: [107, 101, 101, 112] },
  ];
  return { files, payloads, source, nested, path, nestedPath };
}

async function writeProjectFile(page: Page, folder: string, path: string, bytes: readonly number[]): Promise<void> {
  await page.evaluate(async ({ folder, path, bytes }) => {
    let root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const parts = path.split("/");
    for (const part of parts.slice(0, -1)) root = await root.getDirectoryHandle(part, { create: true });
    const file = await root.getFileHandle(parts.at(-1)!, { create: true });
    const stream = await file.createWritable();
    await stream.write(new Uint8Array(bytes));
    await stream.close();
  }, { folder, path, bytes });
}

async function savedCheckpointGroups(page: Page, folder: string): Promise<readonly { id: string; reason: string; files: readonly { path: string; after: string | null; status: string }[] }[]> {
  return evaluateStoredRead(page, async (name) => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    let groups: FileSystemDirectoryHandle;
    try {
      groups = await (await project.getDirectoryHandle(".tkr-history")).getDirectoryHandle("groups");
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return [];
      throw error;
    }
    const result: { id: string; reason: string; files: { path: string; after: string | null; status: string }[] }[] = [];
    for await (const entry of groups.values()) {
      if (entry.kind !== "file" || !entry.name.endsWith(".json")) continue;
      const group = JSON.parse(await (await entry.getFile()).text());
      result.push({ id: group.id, reason: group.reason, files: group.files });
    }
    return result;
  }, folder);
}

async function openArtworkEditorOffline(page: Page): Promise<void> {
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await page.context().setOffline(true);
  await page.reload();
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
}

async function projectPngPaths(page: Page, folder: string): Promise<string[]> {
  return page.evaluate(async (name) => {
    const paths: string[] = [];
    const walk = async (directory: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      for await (const entry of directory.values()) {
        const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
        if (entry.kind === "file") {
          if (path.toLowerCase().endsWith(".png") && !path.startsWith(".tkr-history/")) paths.push(path);
        } else {
          await walk(entry as FileSystemDirectoryHandle, path);
        }
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name), "");
    return paths.sort();
  }, folder);
}


test("browser native kitbash recipe saves, revises, reopens, and regenerates without publishing pixels", async ({ page }, testInfo) => {
  test.setTimeout(30_000);
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const sourcePath = "Art/shared.tkrart";
  const variantPath = "Art/variant.tkrart";
  const palettePath = "Art/palette.png";
  const palette = proofPng(2, 1, (x) => x === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255]);
  const generatedOutputSentinels = new Map([
    ["Generated/existing.tst", [1, 2, 3, 4]],
    ["Generated/existing.brd", [5, 6, 7, 8]],
    ["Generated/existing.tan", [9, 10, 11, 12]],
  ]);
  const shared = [
    "contract: artwork-source", "version: 1.0.0-pre.2", "canvas: [2, 1]", "layers: []",
    "regions: [{id: crop, name: Crop}]", "frames:",
    "  - id: still",
    "    name: Still",
    "    durationMs: 100",
    "    cels: []",
    "    regions:",
    "      - {region: crop, rect: [0, 0, 2, 1]}",
    "    recipe:",
    "      inputs:",
    "        - sample: {file: Art/palette.png, rect: [0, 0, 2, 1]}",
    "          offset: [0, 0]",
    "          transform: {flipX: false, quarterTurns: 0}",
    "          recolour: [{from: [255, 0, 0], to: [0, 255, 0]}]",
    "        # Keep this note before the middle input",
    "        - sample: {file: Art/palette.png, rect: [0, 0, 2, 1]}",
    "          offset: [4, 0]",
    "          transform: {flipX: false, quarterTurns: 0}",
    "          recolour: [{from: [1, 1, 1], to: [2, 2, 2]}]",
    "        - sample: {file: Art/palette.png, rect: [0, 0, 2, 1]}",
    "          offset: [6, 0]",
    "          transform: {flipX: false, quarterTurns: 0}",
    "          recolour: [{from: [1, 1, 1], to: [2, 2, 2]}]",
    "    overrides: []",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const variant = [
    "contract: artwork-source", "version: 1.0.0-pre.2", "canvas: [2, 1]", "layers: []", "regions: []", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: {inputs: [{sample: {source: Art/shared.tkrart, frame: still, region: crop}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: null}]},",
    "     overrides: [{rect: [0, 0, 2, 1], recolour: [{from: [0, 255, 0], to: [255, 255, 0]}]}]}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const folder = await installProject(page, [
    { path: "Main/example.gam", bytes: mainBytes },
    { path: sourcePath, bytes: Array.from(new TextEncoder().encode(shared)) },
    { path: variantPath, bytes: Array.from(new TextEncoder().encode(variant)) },
    { path: palettePath, bytes: palette },
    ...[...generatedOutputSentinels].map(([path, bytes]) => ({ path, bytes })),
  ]);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, variantPath);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  const canvas = editor.locator("canvas[data-artwork-pixels]");
  await expect(editor.locator(".tkr-artwork-region-map")).toHaveAttribute("data-preview", "ready");
  await expect.poll(() => canvasPixel(page, canvas, 0, 0, [2, 1])).toEqual([255, 255, 0, 255]);
  await expect.poll(() => canvasPixel(page, canvas, 1, 0, [2, 1])).toEqual([0, 0, 255, 255]);
  const initialPngPaths = await projectPngPaths(page, folder);
  const initialGeneratedOutputs = await Promise.all([...generatedOutputSentinels.keys()].map((path) => storedBytes(page, folder, path)));
  expect(initialGeneratedOutputs).toEqual([...generatedOutputSentinels.values()]);

  await openFile(page, sourcePath);
  const sharedEditor = page.getByRole("main", { name: "Native artwork source" });
  const recipeField = sharedEditor.getByLabel("Reusable recipe (JSON)");
  const recipe = JSON.parse(await recipeField.inputValue()) as { inputs: { recolour: { from: number[]; to: number[] }[] }[] };
  recipe.inputs[0]!.recolour = [{ from: [255, 0, 0], to: [255, 255, 255] }];
  recipe.inputs.pop();
  await recipeField.fill(JSON.stringify(recipe, null, 2));
  const recipeFrame = sharedEditor.getByRole("group", { name: "Still (still)" });
  await recipeFrame.getByRole("button", { name: "Preview recipe draft", exact: true }).click();
  await expect(sharedEditor.getByRole("status").filter({ hasText: "Recipe and override draft previewed." })).toBeVisible();
  await recipeFrame.getByRole("button", { name: "Apply recipe draft", exact: true }).click();
  await expect(sharedEditor.getByRole("status").filter({ hasText: "Recipe and overrides applied as one undoable source edit." })).toBeVisible();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(sharedEditor.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
  const savedSource = artworkSourceCodec.read(new Uint8Array(await storedBytes(page, folder, sourcePath)), sourcePath);
  if (!savedSource.ok) throw new Error("The saved shared artwork source must remain parseable.");
  expect(savedSource.value.text).toContain("# Keep this note before the middle input");
  expect(savedSource.value.artwork.frames[0]?.recipe).toEqual(recipe);
  expect(await storedBytes(page, folder, palettePath)).toEqual(palette);

  await page.getByRole("button", { name: `Close ${sourcePath}`, exact: true }).click();
  await page.getByRole("button", { name: `Close ${variantPath}`, exact: true }).click();
  await openFile(page, variantPath);
  const reopened = page.getByRole("main", { name: "Native artwork source" });
  await reopened.getByRole("button", { name: "Named regions", exact: true }).click();
  const reopenedCanvas = reopened.locator("canvas[data-artwork-pixels]");
  await expect(reopened.locator(".tkr-artwork-region-map")).toHaveAttribute("data-preview", "ready");
  await expect.poll(() => canvasPixel(page, reopenedCanvas, 0, 0, [2, 1])).toEqual([255, 255, 255, 255]);
  await expect.poll(() => canvasPixel(page, reopenedCanvas, 1, 0, [2, 1])).toEqual([0, 0, 255, 255]);

  const overridesField = reopened.getByLabel("Local overrides (JSON)");
  const overrides = JSON.parse(await overridesField.inputValue()) as { rect: number[]; recolour: { from: number[]; to: number[] }[] }[];
  overrides[0]!.recolour = [{ from: [255, 255, 255], to: [255, 0, 255] }];
  await overridesField.fill(JSON.stringify(overrides, null, 2));
  const overrideFrame = reopened.getByRole("group", { name: "Still (still)" });
  await overrideFrame.getByRole("button", { name: "Preview recipe draft", exact: true }).click();
  await expect(reopened.getByRole("status").filter({ hasText: "Recipe and override draft previewed." })).toBeVisible();
  await overrideFrame.getByRole("button", { name: "Apply recipe draft", exact: true }).click();
  await expect(reopened.getByRole("status").filter({ hasText: "Recipe and overrides applied as one undoable source edit." })).toBeVisible();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(reopened.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
  await page.getByRole("button", { name: `Close ${variantPath}`, exact: true }).click();
  await openFile(page, variantPath);
  const finalEditor = page.getByRole("main", { name: "Native artwork source" });
  await finalEditor.getByRole("button", { name: "Named regions", exact: true }).click();
  const finalCanvas = finalEditor.locator("canvas[data-artwork-pixels]");
  await expect(finalEditor.locator(".tkr-artwork-region-map")).toHaveAttribute("data-preview", "ready");
  await expect.poll(() => canvasPixel(page, finalCanvas, 0, 0, [2, 1])).toEqual([255, 0, 255, 255]);
  await expect.poll(() => canvasPixel(page, finalCanvas, 1, 0, [2, 1])).toEqual([0, 0, 255, 255]);
  const savedVariant = artworkSourceCodec.read(new Uint8Array(await storedBytes(page, folder, variantPath)), variantPath);
  expect(savedVariant.ok).toBe(true);
  expect(await storedBytes(page, folder, palettePath)).toEqual(palette);
  expect(await projectPngPaths(page, folder)).toEqual(initialPngPaths);
  expect(await Promise.all([...generatedOutputSentinels.keys()].map((path) => storedBytes(page, folder, path)))).toEqual(initialGeneratedOutputs);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser artwork saves checkpoint the saved nested source closure and restore it after payload corruption", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const fixture = artworkCheckpointFixture();
  const folder = await installProject(page, fixture.files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  await expect(editor.getByText("Pixels are edited directly; named regions remain a separate crop-and-geometry mode.", { exact: true })).toBeVisible();
  const firstLayer = editor.getByRole("region", { name: "Artwork layers" }).getByRole("listitem").first();
  await firstLayer.getByLabel("Name").fill("Ink revised");
  await firstLayer.getByLabel("Name").locator("..").getByRole("button", { name: "Apply", exact: true }).click();
  const afterNormalSave = fixture.source.replace("name: Ink,", 'name: "Ink revised",');
  await page.getByRole("button", { name: "Save active editor" }).click();
  await expect(editor.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
  await expect.poll(() => storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(afterNormalSave)));
  await expect(editor).not.toContainText(/\b(?:current|fresh(?:ness)?|up[-\s]to[-\s]date)\b/i);

  await firstLayer.getByLabel("Opacity").fill("200");
  await firstLayer.getByLabel("Opacity").locator("..").getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: "Save All Open Documents", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved 1 file." })).toHaveText("Saved 1 file.");
  const afterSaveAll = afterNormalSave.replace("opacity: 255}", "opacity: 200}");
  await expect.poll(() => storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(afterSaveAll)));
  await expect(editor).not.toContainText(/\b(?:current|fresh(?:ness)?|up[-\s]to[-\s]date)\b/i);

  const digestInitial = createHash("sha256").update(new TextEncoder().encode(fixture.source)).digest("hex");
  const digestAfterNormalSave = createHash("sha256").update(new TextEncoder().encode(afterNormalSave)).digest("hex");
  const groups = await savedCheckpointGroups(page, folder);
  const named = groups.filter((group) => group.reason === "named");
  expect(named).toHaveLength(2);
  const closurePaths = [
    fixture.path, fixture.nestedPath,
    ...fixture.payloads.keys(),
  ].sort();
  for (const group of named) {
    expect(group.files.map((file) => file.path).sort()).toEqual(closurePaths);
    expect(group.files.every((file) => file.status === "written")).toBe(true);
  }
  const priorToNormalSave = named.find((group) => group.files.some((file) => file.path === fixture.path && file.after === digestInitial));
  expect(priorToNormalSave).toBeDefined();
  if (priorToNormalSave === undefined) throw new Error("The normal Save did not capture the previously saved artwork manifest.");
  const priorToSaveAll = named.find((group) => group.files.some((file) => file.path === fixture.path && file.after === digestAfterNormalSave));
  expect(priorToSaveAll).toBeDefined();
  if (priorToSaveAll === undefined) throw new Error("Save All did not capture the prior saved artwork revision.");

  const damagedPath = [...fixture.payloads.keys()][0]!;
  await writeProjectFile(page, folder, damagedPath, [1, 2, 3]);
  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Project Recovery…" }).click();
  const recovery = page.getByRole("dialog");
  const groupArticle = recovery.getByRole("article", { name: `Recovery ${priorToSaveAll.id}` });
  await groupArticle.getByRole("button", { name: "Restore group", exact: true }).click();
  const replace = page.getByRole("button", { name: "Replace", exact: true });
  if (await replace.isVisible().catch(() => false)) await replace.click();
  await expect(recovery.getByRole("status")).toHaveText("Operation finished; review each file below.");
  await recovery.getByRole("button", { name: "Close recovery", exact: true }).last().click();

  expect(await storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(afterNormalSave)));
  expect(await storedBytes(page, folder, fixture.nestedPath)).toEqual(Array.from(new TextEncoder().encode(fixture.nested)));
  for (const [path, bytes] of fixture.payloads) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  expect(await storedBytes(page, folder, "Notes/keep.txt")).toEqual([107, 101, 101, 112]);
  await openFile(page, fixture.path);
  await expect(editor.getByRole("region", { name: "Artwork layers" }).getByLabel("Name").first()).toHaveValue("Ink revised");
  await expect(editor.getByRole("region", { name: "Artwork layers" }).getByLabel("Opacity").first()).toHaveValue("255");
  await assertCleanSurface(page, errors, testInfo);
});

// Issue #4295: existing native region journeys enter Named regions explicitly after every open or reopen.
test("browser native artwork edits and reopens per-frame crop geometry without writing pixels", async ({ page }, testInfo) => {
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1800, height: 900 });
  const fixture = artworkCheckpointFixture();
  const folder = await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const crop = editor.getByRole("group", { name: "whole crop" }).first();
  const map = editor.locator('svg[aria-label="Region map"]');
  const mappedCrop = editor.locator('[data-artwork-map-region="whole"]');
  const overviewCrop = editor.locator('[data-artwork-overview-region="whole"]');
  const frame = editor.getByRole("combobox", { name: "Artwork frame" });
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  await expect(map).toHaveCSS("display", "block");
  await expect(editor.locator(".tkr-artwork-source-workspace")).toHaveCSS("display", "grid");
  const beforeNavigation = await savedCheckpointGroups(page, folder);
  await frame.selectOption("flash");
  await editor.getByRole("button", { name: "Edit selected crop", exact: true }).click();
  const flashCrop = editor.locator('[data-artwork-frame="flash"][data-artwork-region="whole"]');
  await expect(flashCrop).toHaveCount(1);
  await expect(flashCrop.getByLabel("X")).toBeFocused();
  await frame.selectOption("still");
  expect(await savedCheckpointGroups(page, folder)).toEqual(beforeNavigation);
  const command = async (label: string): Promise<void> => {
    await page.keyboard.press("Control+Shift+P");
    const search = page.getByRole("combobox", { name: "Search commands and files" });
    await search.fill(label);
    await page.getByRole("option").filter({ has: page.getByText(label, { exact: true }) }).click();
    await expect(search).toBeHidden();
  };
  await expect(map).toHaveAttribute("viewBox", "0 0 2 2");
  await expect(editor.locator("[data-artwork-pixels]")).toBeVisible();
  await editor.getByRole("button", { name: "Select Whole (whole)", exact: true }).press("Enter");
  await editor.getByRole("button", { name: "Edit selected crop", exact: true }).click();
  await expect(crop.getByLabel("X")).toBeFocused();
  await crop.getByLabel("X").fill("1");
  await crop.getByLabel("Width").fill("1");
  await expect(mappedCrop).toHaveAttribute("width", "2");
  await frame.selectOption("flash");
  await expect(mappedCrop).toHaveAttribute("x", "0");
  await frame.selectOption("still");
  await expect(crop.getByLabel("X")).toHaveValue("1");
  await expect(crop.getByLabel("Width")).toHaveValue("1");
  await expect(mappedCrop).toHaveAttribute("width", "2");
  await expect.poll(() => storedBytes(page, folder, fixture.path))
    .toEqual(Array.from(new TextEncoder().encode(fixture.source)));
  await crop.getByRole("button", { name: "Apply crop" }).click();
  await expect(mappedCrop).toHaveAttribute("x", "1");
  await expect(overviewCrop).toHaveAttribute("width", "1");
  await frame.selectOption("flash");
  await expect(mappedCrop).toHaveAttribute("width", "2");
  await frame.selectOption("still");
  await editor.getByRole("button", { name: "Focus selected region", exact: true }).click();
  await expect(map).toHaveAttribute("viewBox", "1 0 1 2");
  const focusedShape = editor.locator('[data-artwork-map-region="whole"]');
  await focusedShape.focus();
  await expect(focusedShape).toBeFocused();
  await page.keyboard.press("Control+Shift+P");
  const palette = page.getByRole("combobox", { name: "Search commands and files" });
  await expect(palette).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(focusedShape).toBeFocused();
  const viewportBounds = await map.boundingBox();
  const focusedBounds = await focusedShape.boundingBox();
  if (viewportBounds === null || focusedBounds === null) throw new Error("The focused crop must be rendered");
  expect(focusedBounds.x - viewportBounds.x, "The tall crop must leave a horizontal letterbox margin").toBeGreaterThan(4);
  await page.mouse.click((viewportBounds.x + focusedBounds.x) / 2, focusedBounds.y + focusedBounds.height / 2);
  await expect(focusedShape).toHaveAttribute("aria-pressed", "true");
  await focusedShape.focus();
  await command("Select Corner (corner)");
  await expect(editor.locator('[data-artwork-map-region="corner"]')).toBeFocused();
  await expect(map).toHaveAttribute("viewBox", "0 0 1 1");
  await command("Select artwork frame Flash (flash)");
  await expect(frame).toHaveValue("flash");
  await expect(mappedCrop).toBeFocused();
  await command("Select artwork frame Still (still)");
  await expect(mappedCrop).toBeFocused();
  await command("Focus selected region");
  await command("Undo");
  await expect(mappedCrop).toHaveAttribute("x", "0");
  await expect(overviewCrop).toHaveAttribute("width", "2");
  await expect(map).toHaveAttribute("viewBox", "0 0 2 2");
  await command("Redo");
  await expect(mappedCrop).toHaveAttribute("x", "1");
  await expect(map).toHaveAttribute("viewBox", "1 0 1 2");
  await editor.getByRole("button", { name: "Select Edge (edge)", exact: true }).click();
  await editor.getByRole("button", { name: "Focus selected region", exact: true }).click();
  await expect(map).toHaveAttribute("viewBox", "1 1 1 1");
  await expect(editor.locator('[data-artwork-map-region="corner"]')).toHaveAttribute("tabindex", "-1");
  const tabTo = async (target: Locator, key: "Tab" | "Shift+Tab"): Promise<void> => {
    for (let step = 0; step < 32; step += 1) {
      if (await target.evaluate((element) => element === element.ownerDocument.activeElement)) return;
      await page.keyboard.press(key);
    }
    await expect(target).toBeFocused();
  };
  await tabTo(editor.locator('[data-artwork-map-region="edge"]'), "Shift+Tab");
  const focusedPaint = await map.screenshot({ scale: "css" });
  await tabTo(editor.getByRole("button", { name: "Whole canvas", exact: true }), "Tab");
  expect(focusedPaint.equals(await map.screenshot({ scale: "css" })), "Keyboard focus must change the painted crop, not just DOM focus").toBe(false);
  await editor.getByRole("button", { name: "Select Whole (whole)", exact: true }).press("Enter");
  await expect(editor.getByRole("button", { name: "Select Whole (whole)", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(map).toHaveAttribute("viewBox", "1 0 1 2");
  await editor.getByRole("button", { name: "Select Edge (edge)", exact: true }).click();
  await editor.getByRole("button", { name: "Whole canvas", exact: true }).click();
  await expect(editor.locator('[data-artwork-map-region="corner"]')).toHaveAttribute("tabindex", "0");
  await tabTo(editor.locator('[data-artwork-map-region="corner"]'), "Shift+Tab");
  await expect(editor.locator('[data-artwork-map-region="corner"]')).toHaveAttribute("aria-pressed", "false");
  await command("Focus selected region");
  await expect(map).toHaveAttribute("viewBox", "1 1 1 1");
  await expect(editor.locator('[data-artwork-map-region="edge"]')).toBeFocused();
  await command("Select artwork frame Empty (empty)");
  await expect(frame).toHaveValue("empty");
  await expect(editor.locator("[data-artwork-map-region]")).toHaveCount(0);
  await expect(frame).toBeFocused();
  await expect(editor.getByRole("button", { name: "Focus selected region", exact: true })).toBeDisabled();
  await frame.selectOption("still");
  await editor.getByRole("button", { name: "Select Edge (edge)", exact: true }).click();
  await editor.getByRole("button", { name: "Whole canvas", exact: true }).click();
  await tabTo(editor.locator('[data-artwork-map-region="enclosing"]'), "Shift+Tab");
  await page.keyboard.press("Enter");
  await expect(editor.locator('[data-artwork-map-region="enclosing"]')).toHaveAttribute("aria-pressed", "true");
  await tabTo(editor.locator('[data-artwork-map-region="corner"]'), "Shift+Tab");
  await page.keyboard.press("Space");
  await expect(editor.locator('[data-artwork-map-region="corner"]')).toHaveAttribute("aria-pressed", "true");
  await editor.getByRole("button", { name: "Select Edge (edge)", exact: true }).click();
  await page.emulateMedia({ forcedColors: "active" });
  const hoverButton = editor.getByRole("button", { name: "Select Corner (corner)", exact: true });
  await hoverButton.hover();
  await expect.poll(() => hoverButton.evaluate((element) => {
    const style = getComputedStyle(element);
    return style.color !== style.backgroundColor;
  }), { message: "Forced-color hover text must contrast after the shared background transition" }).toBe(true);
  const selectedBounds = await editor.locator('[data-artwork-map-region="edge"]').boundingBox();
  const unselectedBounds = await editor.locator('[data-artwork-map-region="corner"]').boundingBox();
  const mapBounds = await map.boundingBox();
  if (selectedBounds === null || unselectedBounds === null || mapBounds === null) throw new Error("The artwork crops must be visible");
  const borderPoint = { x: selectedBounds.x - mapBounds.x, y: selectedBounds.y - mapBounds.y + selectedBounds.height / 2 };
  const unselectedPoint = { x: unselectedBounds.x + unselectedBounds.width - mapBounds.x, y: unselectedBounds.y - mapBounds.y + unselectedBounds.height / 2 };
  const boundaryContrast = async (points: readonly { x: number; y: number }[]): Promise<number[]> => page.evaluate(async ({ png, points }) => {
    const image = await createImageBitmap(new Blob([new Uint8Array(png)], { type: "image/png" }));
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("Screenshot pixel decoding is unavailable");
    context.drawImage(image, 0, 0);
    image.close();
    return points.map(({ x, y }) => {
      const pixel = (offset: number) => context.getImageData(Math.round(x) + offset, Math.round(y), 1, 1).data;
      const inside = pixel(6);
      return Math.max(...[-1, 0, 1].map((offset) => {
        const border = pixel(offset);
        return Math.abs(border[0]! - inside[0]!) + Math.abs(border[1]! - inside[1]!) + Math.abs(border[2]! - inside[2]!);
      }));
    });
  }, { png: Array.from(await map.screenshot({ scale: "css" })), points });
  const contrast = await boundaryContrast([borderPoint, unselectedPoint]);
  expect(contrast[0], "The selected crop must remain visible within the later enclosing crop").toBeGreaterThan(20);
  expect(contrast[1], "The later enclosing crop must not erase unselected geometry").toBeGreaterThan(20);
  await map.click({ position: borderPoint });
  await expect(editor.locator('[data-artwork-map-region="enclosing"]')).toHaveAttribute("aria-pressed", "true");
  await map.screenshot({ path: testInfo.outputPath("native-region-map-forced-colors.png"), scale: "css" });
  expect((await boundaryContrast([unselectedPoint]))[0], "Selecting the enclosing crop must not erase earlier geometry").toBeGreaterThan(20);
  await page.emulateMedia({ forcedColors: "none" });
  const after = fixture.source.replace("rect: [0, 0, 2, 2]", "rect: [1, 0, 1, 2]");
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes`, exact: true })).toBeVisible();
  const enclosingCrop = editor.locator('[data-artwork-frame="still"][data-artwork-region="enclosing"]');
  await enclosingCrop.getByLabel("X").focus();
  await command("Save Active Document");
  await expect(editor.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
  await expect.poll(() => storedBytes(page, folder, fixture.path))
    .toEqual(Array.from(new TextEncoder().encode(after)));
  for (const [path, bytes] of fixture.payloads) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  await editor.getByRole("button", { name: "Edit selected crop", exact: true }).click();
  await expect(enclosingCrop.getByLabel("X")).toBeFocused();
  await expect(editor.getByText("Pixels are edited directly; named regions remain a separate crop-and-geometry mode.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  await expect(page.getByRole("tab", { name: fixture.path, exact: true })).toHaveCount(0);
  await openFile(page, fixture.path);
  const reopened = page.getByRole("main", { name: "Native artwork source" });
  await reopened.getByRole("button", { name: "Named regions", exact: true }).click();
  const reopenedCrop = reopened.getByRole("group", { name: "whole crop" }).first();
  await expect(reopenedCrop.getByLabel("X")).toHaveValue("1");
  await expect(reopenedCrop.getByLabel("Width")).toHaveValue("1");
  await expect.poll(() => storedBytes(page, folder, fixture.path))
    .toEqual(Array.from(new TextEncoder().encode(after)));
  const checkpoints = await savedCheckpointGroups(page, folder);
  await frame.selectOption("flash");
  await frame.selectOption("still");
  await reopened.getByRole("button", { name: "Select Corner (corner)", exact: true }).click();
  await reopened.getByRole("button", { name: "Select Whole (whole)", exact: true }).click();
  await reopened.getByRole("button", { name: "Focus selected region", exact: true }).click();
  await expect(map).toHaveAttribute("viewBox", "1 0 1 2");
  await reopened.getByRole("button", { name: "Whole canvas", exact: true }).click();
  await expect(map).toHaveAttribute("viewBox", "0 0 2 2");
  await expect(page.getByRole("tab", { name: fixture.path, exact: true })).toBeVisible();
  expect(await savedCheckpointGroups(page, folder)).toEqual(checkpoints);
  expect(await storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(after)));
  await page.setViewportSize({ width: 1600, height: 1000 });
  await reopened.getByRole("heading", { name: "Native artwork source", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("native-region-map-wide.png") });
  await page.getByRole("button", { name: "Collapse left sidebar", exact: true }).click();
  await page.setViewportSize({ width: 560, height: 1000 });
  const narrow = reopened;
  await expect.poll(() => narrow.evaluate((element) => element.clientWidth < 600 && element.scrollWidth <= element.clientWidth)).toBe(true);
  const narrowMap = await narrow.locator(".tkr-artwork-region-map").boundingBox();
  const narrowInspector = await narrow.getByRole("complementary", { name: "Source inspector" }).boundingBox();
  if (narrowMap === null || narrowInspector === null) throw new Error("The narrow map and inspector must be rendered");
  expect(narrowInspector.y).toBeGreaterThanOrEqual(narrowMap.y + narrowMap.height);
  await narrow.getByRole("button", { name: "Edit selected crop", exact: true }).click();
  const narrowX = narrow.getByRole("group", { name: "whole crop" }).first().getByLabel("X");
  await expect(narrowX).toBeFocused();
  await expect(narrowX).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("native-region-inspector-narrow.png") });
  await narrow.getByRole("heading", { name: "Native artwork source", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("native-region-map-narrow.png") });
  expect(await page.evaluate(() => (window as ProofWindow).__tkrCspViolations)).toEqual([]);
  await page.context().setOffline(false);
});

test("browser native artwork palette applies and discards only the focused crop", async ({ page }) => {
  const fixture = artworkCheckpointFixture();
  const folder = await installProject(page, fixture.files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const crops = editor.getByRole("group", { name: "whole crop", exact: true });
  const first = crops.nth(0);
  const second = crops.nth(1);
  const map = editor.locator('svg[aria-label="Region map"]');
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  const command = async (label: string): Promise<void> => {
    await page.keyboard.press("Control+Shift+P");
    const search = page.getByRole("combobox", { name: "Search commands and files" });
    await search.fill(label);
    await search.press("Enter");
    await expect(search).toBeHidden();
  };
  const property = editor.getByRole("region", { name: "Artwork layers" }).getByLabel("Name").first();
  await property.focus();
  await command("Select Edge (edge)");
  await expect(editor.locator('[data-artwork-map-region="edge"]')).toHaveAttribute("aria-pressed", "true");
  await second.getByLabel("X").focus();
  await command("Focus selected region");
  await expect(map).toHaveAttribute("viewBox", "1 1 1 1");
  await second.getByLabel("X").focus();
  await command("Whole canvas");
  await expect(map).toHaveAttribute("viewBox", "0 0 2 2");
  await first.getByLabel("Width").fill("1");
  await second.getByLabel("X").fill("1");
  await second.getByLabel("Width").fill("1");
  await command("Apply artwork region crop");
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes`, exact: true })).toBeVisible();
  await expect(first.getByLabel("Width")).toHaveValue("1");
  await editor.getByRole("button", { name: "Discard unapplied changes", exact: true }).click();
  await expect(first.getByLabel("Width")).toHaveValue("2");
  await expect(second.getByLabel("X")).toHaveValue("1");
  await expect(second.getByLabel("Width")).toHaveValue("1");
  await second.getByLabel("X").focus();
  await page.getByRole("button", { name: "Save active editor" }).click();
  const oldRect = "rect: [0, 0, 2, 2]";
  const lastRect = fixture.source.lastIndexOf(oldRect);
  const saved = fixture.source.slice(0, lastRect) + "rect: [1, 0, 1, 2]" + fixture.source.slice(lastRect + oldRect.length);
  await expect.poll(() => storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(saved)));

  await first.getByLabel("Width").fill("1");
  await second.getByLabel("Width").fill("2");
  await command("Undo");
  await expect(second.getByText("This crop changed elsewhere.", { exact: false })).toBeVisible();
  await second.getByLabel("Width").focus();
  await command("Discard stale artwork region crop");
  await expect(second.getByLabel("X")).toHaveValue("0");
  await expect(second.getByLabel("Width")).toHaveValue("2");
  await expect(second.getByRole("button", { name: "Discard stale crop draft" })).toHaveCount(0);
  await expect(first.getByLabel("Width")).toHaveValue("1");
  await expect(editor.getByText(/Unapplied field changes will not be saved/)).toBeVisible();
});

test("browser native artwork grows its canvas atomically and preserves source payloads", async ({ page }, testInfo) => {
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const fixture = artworkCheckpointFixture();
  const folder = await installProject(page, fixture.files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const canvasSize = editor.getByRole("group", { name: "Canvas size" });
  const width = canvasSize.getByRole("spinbutton", { name: "Canvas width" });
  const height = canvasSize.getByRole("spinbutton", { name: "Canvas height" });
  const map = editor.locator('svg[aria-label="Region map"]');
  const whole = editor.locator('[data-artwork-map-region="whole"]');
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  const payloadNames = (): Promise<string[]> => page.evaluate(async (name) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    const dir = await root.getDirectoryHandle(".tkr-artwork-pixels") as FileSystemDirectoryHandle & { keys(): AsyncIterableIterator<string> };
    const names: string[] = [];
    for await (const key of dir.keys()) names.push(key);
    return names.sort();
  }, folder);
  const expectedPayloadNames = Array.from(fixture.payloads, ([path]) => path.split("/").at(-1)!).sort();
  const command = async (label: string): Promise<void> => {
    await page.keyboard.press("Control+Shift+P");
    const search = page.getByRole("combobox", { name: "Search commands and files" });
    await search.fill(label);
    await page.getByRole("option").filter({ has: page.getByText(label, { exact: true }) }).click();
    await expect(search).toBeHidden();
  };
  await expect(map).toHaveAttribute("viewBox", "0 0 2 2");
  await expect(page.getByRole("button", { name: "Save active editor" })).toBeEnabled();
  await width.fill("4");
  await height.fill("3");
  await expect(map).toHaveAttribute("viewBox", "0 0 2 2");
  await expect(page.getByRole("button", { name: "Save active editor" })).toBeDisabled();
  expect(await storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(fixture.source)));
  await height.focus();
  await command("Grow artwork canvas");
  await expect(map).toHaveAttribute("viewBox", "0 0 4 3");
  await expect(whole).toHaveAttribute("x", "0");
  await expect(whole).toHaveAttribute("y", "0");
  await expect(whole).toHaveAttribute("width", "2");
  await expect(whole).toHaveAttribute("height", "2");
  await expect(whole).toHaveAttribute("aria-pressed", "true");
  await command("Undo");
  await expect(map).toHaveAttribute("viewBox", "0 0 2 2");
  await expect(width).toHaveValue("2");
  await expect(height).toHaveValue("2");
  await command("Redo");
  await expect(map).toHaveAttribute("viewBox", "0 0 4 3");
  await expect(width).toHaveValue("4");
  await expect(height).toHaveValue("3");

  await width.fill("1");
  await canvasSize.getByRole("button", { name: "Grow canvas", exact: true }).click();
  await expect(editor.getByRole("status").filter({ hasText: "without shrinking either dimension" })).toBeVisible();
  await expect(map).toHaveAttribute("viewBox", "0 0 4 3");
  await expect(width).toHaveValue("1");
  expect(await storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(fixture.source)));
  const crop = editor.getByRole("group", { name: "whole crop" }).first();
  await crop.getByLabel("Width").fill("1");
  await canvasSize.getByRole("button", { name: "Discard canvas changes", exact: true }).click();
  await expect(width).toHaveValue("4");
  await expect(height).toHaveValue("3");
  await expect(crop.getByLabel("Width")).toHaveValue("1");
  await expect(whole).toHaveAttribute("width", "2");
  await expect(page.getByRole("button", { name: "Save active editor" })).toBeDisabled();
  await editor.getByRole("button", { name: "Discard unapplied changes", exact: true }).click();
  await expect(crop.getByLabel("Width")).toHaveValue("2");
  await width.focus();
  await command("Save Active Document");
  const saved = fixture.source.replace("canvas: [2, 2]", "canvas: [4, 3]");
  await expect.poll(() => storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(saved)));
  expect(await payloadNames()).toEqual(expectedPayloadNames);
  for (const [path, bytes] of fixture.payloads) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  await page.screenshot({ path: testInfo.outputPath("native-canvas-growth-wide.png") });
  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  await openFile(page, fixture.path);
  await expect(width).toHaveValue("4");
  await expect(height).toHaveValue("3");
  await expect(map).toHaveAttribute("viewBox", "0 0 4 3");
  await expect(whole).toHaveAttribute("width", "2");
  await expect(whole).toHaveAttribute("height", "2");
  expect(await storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(saved)));
  expect(await payloadNames()).toEqual(expectedPayloadNames);
  for (const [path, bytes] of fixture.payloads) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  await page.setViewportSize({ width: 560, height: 1000 });
  await canvasSize.scrollIntoViewIfNeeded();
  await expect(width).toBeVisible();
  await expect(height).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("native-canvas-growth.png") });
});

test("browser native artwork close protects unapplied crop drafts", async ({ page }) => {
  const fixture = artworkCheckpointFixture();
  const folder = await installProject(page, fixture.files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const crop = editor.getByRole("group", { name: "whole crop" }).first();
  await crop.getByLabel("Width").fill("1");
  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  const question = page.getByRole("dialog").filter({ hasText: `Save the changes to ${fixture.path} before closing it?` });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(crop.getByLabel("Width")).toHaveValue("1");
  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  await question.getByRole("button", { name: "Don't save", exact: true }).click();
  await expect(page.getByRole("tab", { name: fixture.path, exact: true })).toHaveCount(0);
  await openFile(page, fixture.path);
  await expect(crop.getByLabel("Width")).toHaveValue("2");
  await expect.poll(() => storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(fixture.source)));
});

test("browser native artwork refuses Save As and close Save while crop drafts remain", async ({ page }) => {
  const fixture = artworkCheckpointFixture();
  const folder = await installProject(page, fixture.files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const firstLayer = editor.getByRole("region", { name: "Artwork layers" }).getByRole("listitem").first();
  await firstLayer.getByLabel("Name").fill("Accepted but unsaved");
  await firstLayer.getByLabel("Name").locator("..").getByRole("button", { name: "Apply", exact: true }).click();
  await expect(editor.getByText(/Unapplied field changes will not be saved/)).toHaveCount(0);
  const crop = editor.getByRole("group", { name: "whole crop" }).first();
  await crop.getByLabel("Width").fill("1");
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Save Active Document As/i }).click();
  await expect(page.locator("#host-status")).toContainText("Apply or discard the unapplied artwork fields");
  await expect(page.getByRole("dialog", { name: `Save ${fixture.path} as` })).toHaveCount(0);
  await expect(crop.getByLabel("Width")).toHaveValue("1");
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes`, exact: true })).toBeVisible();

  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  const question = page.getByRole("dialog").filter({ hasText: `Save the changes to ${fixture.path} before closing it?` });
  await question.getByRole("button", { name: "Save", exact: true }).click();
  await expect(question).toBeHidden();
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes`, exact: true })).toBeVisible();
  await expect(crop.getByLabel("Width")).toHaveValue("1");
  await expect.poll(() => storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(fixture.source)));

  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Revert Active Document/i }).click();
  const revert = page.getByRole("dialog").filter({ hasText: `Revert ${fixture.path} to the version on disk?` });
  await revert.getByRole("button", { name: "Revert", exact: true }).click();
  await expect(crop.getByLabel("Width")).toHaveValue("2");
  await expect(firstLayer.getByLabel("Name")).toHaveValue("Ink");
  await expect(editor.getByText(/Unapplied field changes will not be saved/)).toHaveCount(0);
});

test("browser artwork save refuses visibly when the saved-revision checkpoint cannot be written", async ({ page }) => {
  const fixture = artworkCheckpointFixture();
  const folder = await installProject(page, [
    ...fixture.files,
    { path: ".tkr-history", bytes: [110, 111, 116, 32, 97, 32, 102, 111, 108, 100, 101, 114] },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const originalBytes = Array.from(new TextEncoder().encode(fixture.source));
  const firstLayer = editor.getByRole("region", { name: "Artwork layers" }).getByRole("listitem").first();
  await firstLayer.getByLabel("Name").fill("Unsaved revision");
  await firstLayer.getByLabel("Name").locator("..").getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("button", { name: "Save active editor" }).click();
  await expect(editor.getByRole("status").filter({ hasText: /^Could not save / })).toContainText("nothing was written");
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes` })).toBeVisible();
  expect(await storedBytes(page, folder, fixture.path)).toEqual(originalBytes);
});

// Permanent fast-test exception (#3971): real browser commands and saved/reopened filesystem
// bytes cannot be proved by mounted unit tests. This integration journey is bounded to 30 seconds.
test("browser native artwork keeps same-ID layer, frame and region name drafts independent", async ({ page }, testInfo) => {
  test.setTimeout(30_000);
  page.setDefaultTimeout(10_000);
  const fixture = artworkCheckpointFixture();
  const sharedId = "shared";
  const source = fixture.source
    .replace("  - {id: ink, name: Ink,", `  - {id: ${sharedId}, name: Ink,`)
    .replace("  - {id: whole, name: Whole}", `  - {id: ${sharedId}, name: Bank}`)
    .replace("  - id: still", `  - id: ${sharedId}`)
    .replaceAll("{layer: ink,", `{layer: ${sharedId},`)
    .replaceAll("{region: whole, rect:", `{region: ${sharedId}, rect:`);
  const sourceBytes = Array.from(new TextEncoder().encode(source));
  const files = fixture.files.map((file) => file.path === fixture.path ? { ...file, bytes: sourceBytes } : file);
  const folder = await installProject(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const layers = editor.getByRole("region", { name: "Artwork layers" });
  const frames = editor.getByRole("region", { name: "Artwork frames" });
  const regions = editor.getByRole("region", { name: "Artwork regions" });
  const layerName = layers.getByRole("listitem").first().getByLabel("Name");
  const frameName = frames.getByRole("listitem").first().getByLabel("Name");
  const regionName = regions.getByRole("listitem").first().getByLabel("Name");
  const apply = async (input: Locator): Promise<void> => {
    await input.locator("..").getByRole("button", { name: "Apply", exact: true }).click();
  };
  const originalBytes = sourceBytes;
  await expect(layerName).toHaveValue("Ink");
  await expect(frameName).toHaveValue("Still");
  await expect(regionName).toHaveValue("Bank");
  await layerName.fill("Layer draft");
  await frameName.fill("Frame draft");
  await regionName.fill("Region draft");
  await expect(layerName).toHaveValue("Layer draft");
  await expect(frameName).toHaveValue("Frame draft");
  await expect(regionName).toHaveValue("Region draft");
  await page.screenshot({ path: testInfo.outputPath("native-artwork-same-id-name-drafts.png") });
  await apply(layerName);
  await expect(layers.getByRole("listitem").first().locator("legend")).toHaveText("Layer draft (shared)");
  await expect(frameName).toHaveValue("Frame draft");
  await expect(regionName).toHaveValue("Region draft");
  await expect(editor.getByText(/Unapplied field changes will not be saved/)).toBeVisible();
  const save = page.getByRole("button", { name: "Save active editor", exact: true });
  await expect(save).toBeDisabled();
  expect(await storedBytes(page, folder, fixture.path)).toEqual(originalBytes);
  await editor.getByRole("button", { name: "Discard unapplied changes", exact: true }).click();
  await expect(frameName).toHaveValue("Still");
  await expect(regionName).toHaveValue("Bank");
  await expect(layers.getByRole("listitem").first().getByLabel("Name")).toHaveValue("Layer draft");
  const command = async (label: string): Promise<void> => {
    await page.keyboard.press("Control+Shift+P");
    const search = page.getByRole("combobox", { name: "Search commands and files" });
    await search.fill(label);
    await page.getByRole("option").filter({ has: page.getByText(label, { exact: true }) }).click();
    await expect(search).toBeHidden();
  };
  await command("Undo");
  await expect(layers.getByRole("listitem").first().getByLabel("Name")).toHaveValue("Ink");
  await command("Redo");
  await expect(layers.getByRole("listitem").first().getByLabel("Name")).toHaveValue("Layer draft");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  const saved = source.replace("name: Ink", 'name: "Layer draft"');
  await expect(editor.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
  await expect.poll(() => storedBytes(page, folder, fixture.path))
    .toEqual(Array.from(new TextEncoder().encode(saved)));
  for (const [path, bytes] of fixture.payloads) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  await expect(page.getByRole("tab", { name: fixture.path, exact: true })).toHaveCount(0);
  await openFile(page, fixture.path);
  const reopened = page.getByRole("main", { name: "Native artwork source" });
  await expect(reopened.getByRole("region", { name: "Artwork layers" }).getByRole("listitem").first().getByLabel("Name")).toHaveValue("Layer draft");
  await expect(reopened.getByRole("region", { name: "Artwork frames" }).getByRole("listitem").first().getByLabel("Name")).toHaveValue("Still");
  await expect(reopened.getByRole("region", { name: "Artwork regions" }).getByRole("listitem").first().getByLabel("Name")).toHaveValue("Bank");
  await expect.poll(() => storedBytes(page, folder, fixture.path))
    .toEqual(Array.from(new TextEncoder().encode(saved)));
  for (const [path, bytes] of fixture.payloads) expect(await storedBytes(page, folder, path)).toEqual(bytes);
});

const SOURCE_SHAPE = { sizeX: 2, sizeY: 2, coordType: 0 };

/** A pixel of the board's own engine picture, read from the real canvas at the board coordinate. */
async function boardPixel(canvas: Locator, x: number, y: number): Promise<number[]> {
  // The view is as large as the box the editor gives the board, so its size is read from the canvas.
  const view = await canvas.evaluate((element) => ({ width: (element as HTMLCanvasElement).width, height: (element as HTMLCanvasElement).height }));
  const sourceViewport: Viewport = clampViewport(SOURCE_SHAPE, { x: 0, y: 0, zoomIndex: 2, ...view });
  const screen = boardToScreen(sourceViewport, x, y);
  return canvas.evaluate((element, point) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error("The board preview is not a canvas");
    const context = element.getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("The board canvas has no 2D context");
    return Array.from(context.getImageData(Math.floor(point.x), Math.floor(point.y), 1, 1).data);
  }, screen);
}

async function toggleSecondView(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: "View", exact: true }).hover();
  await page.getByRole("menuitem", { name: "Toggle Split Second View" }).click();
}

/** The stored bytes differ in exactly one tile's one pixel; every other stored byte, tile and residue is untouched. */
function expectOneStoredPixelChanged(before: readonly number[], after: readonly number[], tileIndex: number, x: number, y: number, rgba: readonly number[]): void {
  const left = readTileset(new Uint8Array(before));
  const right = readTileset(new Uint8Array(after));
  expect(left.ok && right.ok, "both versions decode as TST").toBe(true);
  if (!left.ok || !right.ok) return;
  expect(right.value.version).toBe(left.value.version);
  expect(right.value.detail.code).toBe(left.value.detail.code);
  expect(right.value.tiles.length).toBe(left.value.tiles.length);
  const { size, bytesPerPixel } = left.value.detail;
  for (let index = 0; index < left.value.tiles.length; index += 1) {
    const beforeTile = left.value.tiles[index]!.pixels;
    const afterTile = right.value.tiles[index]!.pixels;
    expect(afterTile.length, `tile ${index + 1} keeps its size`).toBe(beforeTile.length);
    for (let at = 0; at < beforeTile.length; at += bytesPerPixel) {
      const pixel = at / bytesPerPixel;
      // Stored TST pixels are column-major: index = x * size + y.
      const changedPixel = index === tileIndex && Math.floor(pixel / size) === x && pixel % size === y;
      const wanted = changedPixel ? (rgba[3] === 0 ? [0, 1, 2] : rgba.slice(0, 3)) : Array.from(beforeTile.slice(at, at + bytesPerPixel));
      expect(Array.from(afterTile.slice(at, at + bytesPerPixel)), `tile ${index + 1} pixel ${pixel}`).toEqual(wanted);
    }
  }
  expect(Array.from(right.value.residue)).toEqual(Array.from(left.value.residue));
}

test("a board's browser opens the chosen .tst tile, its asymmetric pixel saves, and painting after the old artwork was previewed shows it", async ({ page }, testInfo) => {
  // The board is the document that owns the working context: its own browser opens the source, the artwork saves through
  // the shared document, and the composed board shows the saved pixel only after the author paints.
  const errors = observeErrors(page);
  const boardBytes = sourceBoard();
  const folder = await installProject(page, [
    { path: "Main/example.gam", bytes: mainBytes },
    { path: "Tiles/art.tst", bytes: artBytes },
    { path: "Tiles/other.tst", bytes: otherBytes },
    { path: "Boards/source.brd", bytes: boardBytes },
    { path: "Boards/other.brd", bytes: boardBytes },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, "Boards/source.brd");

  const boardCanvas = page.locator("canvas.tkr-board-canvas");
  await expect(boardCanvas).toBeVisible();
  await expect(page.locator(".tkr-board-state")).toHaveText("All changes saved");
  const original = tilePixel(artBytes, 1, 3, 7);
  // The composed picture must have replaced the editor's empty background (#1e1e1e) before reference pixels are read.
  await expect.poll(() => boardPixel(boardCanvas, 5, 7)).not.toEqual([30, 30, 30, 255]);
  expect(await boardPixel(boardCanvas, 3, 7)).not.toEqual(blue);
  // A pixel of the same tile that is never painted: its composed colour must not move.
  const unaffected = await boardPixel(boardCanvas, 5, 7);

  // The board's own browser: a non-first row, opened from More actions with the keyboard.
  const browser = page.locator(".tkr-board-browser");
  await browser.locator(".tkr-tileset-browser select").selectOption("Tiles/art.tst");
  const row = browser.locator('[data-browser-reference="art.tst2"]');
  await expect(row).toBeVisible();
  await row.locator(".tkr-tileset-browser-source").focus(); // The tile in the board's sheet takes Shift+F10 since #2978.
  await page.keyboard.press("Shift+F10");
  await page.getByRole("button", { name: "Edit tile artwork", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Tiles/art.tst", exact: true })).toHaveAttribute("aria-selected", "true");
  const main = primary(page);
  await expect(main.getByRole("note").filter({ hasText: "Shared tileset" }))
    .toHaveText(/Saving updates boards.*Other uses possible/);
  await expect(main.getByLabel("Tile", { exact: true })).toHaveValue("1");
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(artBytes);

  await toggleSecondView(page);
  const mirrorRoot = page.locator("#mirror");
  const mirror = surface(mirrorRoot);
  await expect(mirror).toBeVisible();
  await openExactValues(mirrorRoot);
  await mirrorRoot.getByLabel("Tile", { exact: true }).selectOption({ label: "2" });
  const canvas = surface(main);
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("aria-disabled", "false");
  const editorColumns = main.locator(".tkr-browser-editor-columns");
  const drawer = tilesetDrawer(page);
  await expect(drawer).toBeVisible();
  const editorBox = (await editorColumns.boundingBox())!;
  const drawerBox = (await drawer.boundingBox())!;
  expect(drawerBox.y).toBeGreaterThanOrEqual(editorBox.y + editorBox.height);
  await main.getByLabel("Brush color").fill("#20b0e0");

  // One asymmetric pixel, undone and redone through the shared document history both views read.
  const tile2Before = tilePixel(artBytes, 1, 2, 7);
  expect(tile2Before).not.toEqual(blue);
  expect(original).not.toEqual(blue);
  await beginStroke(page, canvas, 3, 7);
  await expect(canvas).toBeFocused();
  await page.mouse.up();
  for (const view of [canvas, mirror]) {
    await expectPixel(page, view, 3, 7, blue);
    await expectPixel(page, view, 2, 7, tile2Before);
  }
  await page.keyboard.press("ControlOrMeta+z");
  for (const view of [canvas, mirror]) await expectPixel(page, view, 3, 7, original);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  for (const view of [canvas, mirror]) await expectPixel(page, view, 3, 7, blue);
  await saveArtwork(page);
  const savedArt = changed(artBytes, [{ x: 3, y: 7, rgba: blue }], 1);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(savedArt);
  expectOneStoredPixelChanged(artBytes, savedArt, 1, 3, 7, blue);
  await toggleSecondView(page);
  await expect(mirrorRoot.getByRole("img", { name: "Pixel canvas" })).toHaveCount(0);

  // Back to the same board: its bytes are untouched by the visit and its picture already shows the saved pixel because
  // that artwork had been previewed before the edit.
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Boards/source.brd", exact: true })).toHaveAttribute("aria-selected", "true");
  expect(await storedBytes(page, folder, "Boards/source.brd")).toEqual(boardBytes);
  await expect.poll(() => boardPixel(boardCanvas, 3, 7)).toEqual(blue);

  // Choosing the editor brush is still not a board edit.
  await browser.locator('[data-browser-reference="art.tst2"] .tkr-tileset-browser-source').click();
  await expect(page.locator(".tkr-board-brush")).toHaveText("Paint art.tst tile 2 here");
  expect(await storedBytes(page, folder, "Boards/source.brd")).toEqual(boardBytes);

  // Paint the empty cell and save: the intended cell shows the new pixel in the composed picture, and nothing else moved.
  await (await moveBoardCursor(page.getByRole("region", { name: "Board", exact: true }), 2, 1)).press("Enter");
  await page.locator(".tkr-board-brush").click();
  await expect(page.locator(".tkr-board-state")).toHaveText("Unsaved changes");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(page.locator(".tkr-board-state")).toHaveText("All changes saved");
  const paintedBoard = await storedBytes(page, folder, "Boards/source.brd");
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(savedArt);
  expect(await storedBytes(page, folder, "Tiles/other.tst")).toEqual(otherBytes);
  expect(await storedBytes(page, folder, "Main/example.gam")).toEqual(mainBytes);
  expect(await storedBytes(page, folder, "Boards/other.brd")).toEqual(boardBytes);
  const boardAfter = readBoard(new BinaryReader(new Uint8Array(paintedBoard), "Boards/source.brd"));
  expect(boardAfter.ok).toBe(true);
  if (!boardAfter.ok) throw boardAfter.error;
  expect(boardAfter.value.tileMatrix).toEqual([1, 1, 1, 1]);
  expect(boardAfter.value.lut).toEqual(["", "art.tst2"]);
  expect(boardAfter.value.sizeX).toBe(SOURCE_SHAPE.sizeX);
  expect(boardAfter.value.sizeY).toBe(SOURCE_SHAPE.sizeY);
  expect(boardAfter.value.sizeL).toBe(1);
  await expect.poll(() => boardPixel(boardCanvas, 5, 7)).toEqual(unaffected);
  await expect.poll(() => boardPixel(boardCanvas, 32 + 3, 7)).toEqual(blue);
  await expect.poll(() => boardPixel(boardCanvas, 3, 7)).toEqual(blue);

  const visitTile2 = async (): Promise<void> => {
    await row.locator(".tkr-tileset-browser-source").focus(); // The tile in the board's sheet takes Shift+F10 since #2978.
    await page.keyboard.press("Shift+F10");
    await page.getByRole("button", { name: "Edit tile artwork", exact: true }).click();
    await expect(page.getByRole("tab", { name: /^Tiles\/art\.tst(?:, unsaved changes)?$/ })).toHaveAttribute("aria-selected", "true");
    await expect(main.getByLabel("Tile", { exact: true })).toHaveValue("1");
  };

  // Reopen: the clean artwork is closed, and the next visit loads the saved tile from disk at that tile.
  await page.getByRole("button", { name: "Close Tiles/art.tst", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Tiles/art.tst", exact: true })).toHaveCount(0);
  await visitTile2();
  await expectPixel(page, canvas, 3, 7, blue);

  // Already open with an unsaved draft on another tile: a visit selects tile 2 and leaves the draft and its history alone.
  const pink: Rgba = [224, 32, 160, 255];
  const tile1Saved = tilePixel(savedArt, 0, 5, 9);
  expect(tile1Saved).not.toEqual(pink);
  await openExactValues(main);
  await main.getByLabel("Tile", { exact: true }).selectOption({ label: "1" });
  await main.getByLabel("Brush color").fill("#e020a0");
  await beginStroke(page, canvas, 5, 9);
  await page.mouse.up();
  await expectPixel(page, canvas, 5, 9, pink);
  await page.getByRole("tab", { name: "Boards/source.brd", exact: true }).click();
  await visitTile2();
  await expectPixel(page, canvas, 3, 7, blue);
  await openExactValues(main);
  await main.getByLabel("Tile", { exact: true }).selectOption({ label: "1" });
  await expectPixel(page, canvas, 5, 9, pink);
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(page, canvas, 5, 9, tile1Saved);
  expect(await storedBytes(page, folder, "Tiles/art.tst")).toEqual(savedArt);
  await assertCleanSurface(page, errors, testInfo);
});

test("a cross-cell sheet stroke undoes once and renders through saved references on two boards", async ({ page }, testInfo) => {
  const errors = observeErrors(page);
  const bitmapPath = "Bitmap/roof.tbm";
  const tilePath = "Tiles/art.tst";
  const transparent = [0, 1, 2, 0] as const;
  const tiles = [0, 1, 2].map(() => {
    const pixels = new Uint8Array(32 * 32 * 3);
    for (let i = 0; i < pixels.length; i += 3) pixels.set([0, 1, 2], i);
    return { pixels };
  });
  tiles[0]!.pixels.set(pink.slice(0, 3), (29 * 32 + 7) * 3);
  tiles[1]!.pixels.set(green.slice(0, 3), (2 * 32 + 8) * 3);
  tiles[2]!.pixels.set(pink.slice(0, 3), (11 * 32 + 9) * 3);
  const tst = writeTileset({ version: 20, detail: tilesetDetail(1)!, tiles, residue: new Uint8Array() });
  const tbm = writeTileBitmap({
    magic: TILE_BITMAP_MAGIC, major: 3, minor: 0, width: 3, height: 1, residue: new Uint8Array(),
    cells: ["art.tst1", "", "art.tst2", "", "art.tst3", "", "", ""].map((tile) => ({ tile, r: 0, g: 0, b: 0 })),
  });
  const board = writeBoard({
    ...createEmptyBoard(), sizeX: 4, sizeY: 2, sizeL: 1, layerTitles: ["", ""], lut: [""],
    tileMatrix: Array<number>(8).fill(0), tileRuns: [{ lutIndex: 0, count: 8, marker: true }],
  });
  if (!tst.ok || !tbm.ok || !board.ok) throw new Error("Could not encode the authored sheet fixture");
  const before = Array.from(tst.value);
  const boards = ["Boards/roof-a.brd", "Boards/roof-b.brd"] as const;
  const folder = await installProject(page, [
    { path: "Main/example.gam", bytes: mainBytes },
    { path: tilePath, bytes: before },
    { path: bitmapPath, bytes: Array.from(tbm.value) },
    ...boards.map((path) => ({ path, bytes: Array.from(board.value) })),
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, tilePath);
  const main = primary(page);
  const drawer = tilesetDrawer(page);
  const tileSeams = drawer.getByRole("region", { name: "Repeat and neighbor preview" });
  const overview = main.getByRole("img", { name: /^Sheet overview/ });
  await expect.poll(async () => (await overview.boundingBox())!.width).toBe(192);
  await expectPixel(page, tileSeams.locator("canvas"), 87, 21, pink, [288, 288]);
  await tileSeams.getByRole("button", { name: "Source neighbors", exact: true }).click();
  await expectPixel(page, tileSeams.locator("canvas"), 87, 21, [0, 0, 0, 0], [288, 288]);
  await expectPixel(page, tileSeams.locator("canvas"), 183, 117, pink, [288, 288]);
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await openExactValues(main);
  await main.getByRole("combobox", { name: "Tile", exact: true }).selectOption({ value: "1" });
  await tileSeams.getByRole("button", { name: "Repeat", exact: true }).click();
  await expectPixel(page, tileSeams.locator("canvas"), 6, 24, green, [288, 288]);
  await expectPixel(page, tileSeams.locator("canvas"), 87, 21, [0, 0, 0, 0], [288, 288]);
  await openExactValues(main);
  await main.getByRole("combobox", { name: "Tile", exact: true }).selectOption({ value: "0" });
  const showSheet = async () => {
    await main.getByRole("button", { name: "Sheet", exact: true }).click();
    await drawer.getByRole("combobox", { name: "Sheet layout", exact: true }).selectOption(bitmapPath, { timeout: 5000 });
    const canvas = main.getByRole("img", { name: "Sheet pixel canvas" });
    await expect(canvas).toBeVisible();
    return canvas;
  };
  const canvas = await showSheet();
  await main.getByRole("button", { name: "Pencil", exact: true }).click(); // The sheet opens ready to select.
  const sheetSeams = drawer.getByRole("region", { name: "Repeat and neighbor preview" });
  const seamCanvas = sheetSeams.locator("canvas");
  await expectPixel(page, seamCanvas, 87, 21, pink, [288, 288]);
  await sheetSeams.getByRole("button", { name: "Source neighbors", exact: true }).click();
  await expectPixel(page, seamCanvas, 198, 120, green, [288, 288]);
  await sheetSeams.getByRole("button", { name: "Repeat", exact: true }).click();
  await openExactValues(drawer);
  await drawer.getByLabel("Sheet pixel column", { exact: true }).fill("35");
  await expectPixel(page, seamCanvas, 6, 24, green, [288, 288]);
  await sheetSeams.getByRole("button", { name: "Source neighbors", exact: true }).click();
  await expectPixel(page, seamCanvas, 87, 117, pink, [288, 288]);
  await expectPixel(page, seamCanvas, 102, 120, green, [288, 288]);
  await openExactValues(drawer);
  await drawer.getByLabel("Sheet pixel column", { exact: true }).fill("1");
  await sheetSeams.getByRole("button", { name: "Repeat", exact: true }).click();
  const cellGrid = main.getByRole("button", { name: "Cell grid", exact: true });
  await expect(cellGrid).toHaveAttribute("aria-pressed", "true");
  const defaultWidth = (await canvas.boundingBox())!.width;
  expect(defaultWidth).toBe(192);
  await cellGrid.click();
  await expect(cellGrid).toHaveAttribute("aria-pressed", "false");
  await main.getByRole("button", { name: "Zoom sheet in", exact: true }).click();
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBe(defaultWidth * 2);
  await main.getByRole("button", { name: "Zoom sheet out", exact: true }).click();
  await cellGrid.click();
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const visiblePixel = (x: number, y: number): Promise<number[]> => canvas.evaluate((element, at) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error("Missing sheet canvas");
    return Array.from(element.getContext("2d")!.getImageData(at.x, at.y, 1, 1).data);
  }, { x, y });
  const expectStroke = async (rgba: readonly number[]) => {
    // Canvas reads transparent pixels with zero RGB; the file oracle keeps the legacy key bytes.
    const expected = rgba[3] === 0 ? [0, 0, 0, 0] : rgba;
    await expect.poll(async () => [await visiblePixel(31, 6), await visiblePixel(32, 6)]).toEqual([expected, expected]);
  };
  await main.getByLabel("Brush color").fill("#20b0e0");
  await main.getByRole("button", { name: "Line", exact: true }).click();
  await canvas.press("Enter");
  await canvas.press("ArrowRight");
  await canvas.press("ArrowRight");
  await expect.poll(() => visiblePixel(2, 0)).toEqual(blue);
  await expectPixel(page, seamCanvas, 6, 0, [0, 0, 0, 0], [288, 288]);
  await canvas.press("Enter");
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  expect(await visiblePixel(0, 0)).toEqual(blue);
  await expectPixel(page, seamCanvas, 6, 0, blue, [288, 288]);
  await canvas.press("Enter");
  await canvas.press("ArrowRight");
  await canvas.press("ArrowRight");
  await expect.poll(() => visiblePixel(4, 0)).toEqual(blue);
  await canvas.press("ControlOrMeta+z");
  await expect.poll(() => visiblePixel(2, 0)).toEqual([0, 0, 0, 0]);
  expect(await visiblePixel(0, 0)).toEqual([0, 0, 0, 0]);
  await sheetSeams.getByRole("button", { name: "Source neighbors", exact: true }).click();
  await sheetSeams.getByRole("button", { name: "Repeat", exact: true }).click();
  await canvas.press("ControlOrMeta+Shift+z");
  await expectPixel(page, seamCanvas, 6, 0, blue, [288, 288]);
  await canvas.press("ControlOrMeta+z");
  await expectPixel(page, seamCanvas, 6, 0, [0, 0, 0, 0], [288, 288]);
  await canvas.press("Enter");
  await canvas.press("ArrowRight");
  await expect.poll(() => visiblePixel(5, 0)).toEqual(blue);
  await canvas.press("p");
  await expect(main.getByRole("button", { name: "Pencil", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => visiblePixel(5, 0)).toEqual([0, 0, 0, 0]);
  await canvas.press("ArrowRight");
  await canvas.press("Enter");
  await expect.poll(() => visiblePixel(6, 0)).toEqual(blue);
  expect(await visiblePixel(4, 0)).toEqual([0, 0, 0, 0]);
  await canvas.press("ControlOrMeta+z");
  await expect.poll(() => visiblePixel(6, 0)).toEqual([0, 0, 0, 0]);
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  const point = (x: number, y: number) => [box.x + (x + 0.5) * box.width / 96, box.y + (y + 0.5) * box.height / 32] as const;
  await page.mouse.move(...point(28, 6));
  await page.mouse.down();
  await page.mouse.move(...point(35, 6));
  await expectStroke(blue);
  const previewPixel = () => drawer.getByRole("img", { name: "Selected sheet artwork", exact: true }).evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error("Missing committed artwork preview");
    return Array.from(element.getContext("2d")!.getImageData(0, 6, 1, 1).data);
  });
  expect(await previewPixel()).toEqual([0, 0, 0, 0]);
  await page.keyboard.press("Escape");
  await expectStroke(transparent);
  expect(await previewPixel()).toEqual([0, 0, 0, 0]);
  await page.mouse.up();
  await expect(main.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await page.mouse.move(...point(28, 6));
  await page.mouse.down();
  await page.mouse.move(...point(35, 6));
  await page.mouse.up();
  await expectStroke(blue);
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectStroke(transparent);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expectStroke(blue);
  await saveArtwork(page);
  const written = changed(changed(before, [28, 29, 30, 31].map((x) => ({ x, y: 6, rgba: blue })), 0),
    [0, 1, 2, 3].map((x) => ({ x, y: 6, rgba: blue })), 1);
  await expect.poll(() => savedArtwork(page, folder)).toEqual(written);
  await page.screenshot({ path: testInfo.outputPath("connected-sheet.png"), animations: "disabled" });
  await main.getByRole("button", { name: "Tile", exact: true }).click();
  const tileCanvas = main.getByRole("img", { name: "Pixel canvas", exact: true });
  await expect.poll(() => tileCanvas.evaluate((element) => {
    if (!(element instanceof HTMLCanvasElement)) throw new Error("Missing Tile canvas");
    return Array.from(element.getContext("2d")!.getImageData(
      Math.floor(2.5 * element.width / 32), Math.floor(8.5 * element.height / 32), 1, 1,
    ).data);
  })).toEqual(green); // The stroke ended in the second tile, so Tile opens on that one.
  await page.getByRole("button", { name: "Close Tiles/art.tst", exact: true }).click();
  await openFile(page, tilePath);
  await showSheet();
  await expectStroke(blue);
  expect(await visiblePixel(29, 7)).toEqual(pink);
  expect(await visiblePixel(34, 8)).toEqual(green);

  await main.getByRole("button", { name: "Select cells", exact: true }).click();
  await canvas.scrollIntoViewIfNeeded();
  const offOrigin = (await canvas.boundingBox())!;
  await page.mouse.move(offOrigin.x + offOrigin.width / 2, offOrigin.y + offOrigin.height / 2);
  await page.mouse.down();
  await page.mouse.move(offOrigin.x + offOrigin.width * 5 / 6, offOrigin.y + offOrigin.height / 2);
  await page.mouse.up();
  await expect.poll(() => seamCanvas.evaluate(element => {
    const preview = element as HTMLCanvasElement;
    return [preview.width, preview.height];
  })).toEqual([288, 144]);
  await expectPixel(page, seamCanvas, 3, 12, green, [288, 144]);
  await expectPixel(page, seamCanvas, 64, 14, pink, [288, 144]);
  await expectPixel(page, seamCanvas, 44, 11, [0, 0, 0, 0], [288, 144]);
  await main.getByRole("button", { name: "Select cells", exact: true }).click();
  await canvas.scrollIntoViewIfNeeded();
  const selectionBox = (await canvas.boundingBox())!;
  const selectionY = selectionBox.y + selectionBox.height / 2;
  await page.mouse.move(selectionBox.x + selectionBox.width / 6, selectionY);
  await page.mouse.down();
  await page.mouse.move(selectionBox.x + selectionBox.width / 2, selectionY);
  await page.mouse.up();
  await expect.poll(() => seamCanvas.evaluate(element => {
    const preview = element as HTMLCanvasElement;
    return [preview.width, preview.height];
  })).toEqual([288, 144]);
  await expectPixel(page, seamCanvas, 44, 11, pink, [288, 144]);
  await expectPixel(page, seamCanvas, 51, 12, green, [288, 144]);
  await main.getByRole("button", { name: "Replace Color", exact: true }).click();
  await main.getByLabel("Brush color").fill("#20b0e0");
  const paintPosition = await canvas.evaluate((element) => ({ x: 34.5 * element.clientWidth / 96, y: 8.5 * element.clientHeight / 32 }));
  await canvas.click({ position: paintPosition });
  await expect.poll(() => visiblePixel(34, 8)).toEqual(blue);
  expect(await visiblePixel(2, 8)).toEqual([0, 0, 0, 0]);
  expect(await visiblePixel(29, 7)).toEqual(pink);
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => visiblePixel(34, 8)).toEqual(green);
  await main.getByRole("button", { name: "Mirror selected cells", exact: true }).click();
  await expect.poll(() => visiblePixel(34, 7)).toEqual(pink);
  await expect.poll(() => visiblePixel(29, 8)).toEqual(green);
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => visiblePixel(29, 7)).toEqual(pink);
  // The canvas does the same by hand: dragging the selection moves it one cell, and so does Alt with an arrow key.
  await main.getByRole("button", { name: "Select cells", exact: true }).click();
  await canvas.scrollIntoViewIfNeeded();
  const carryBox = (await canvas.boundingBox())!;
  const carryY = carryBox.y + carryBox.height / 2;
  const carryFrom = [carryBox.x + carryBox.width / 6, carryY] as const;
  await page.mouse.move(...carryFrom);
  await page.mouse.down();
  await page.mouse.move(carryFrom[0] + carryBox.width / 3, carryY, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => visiblePixel(61, 7)).toEqual(pink);
  await expect.poll(() => visiblePixel(29, 7)).toEqual([0, 0, 0, 0]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => visiblePixel(29, 7)).toEqual(pink);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(() => visiblePixel(29, 7)).toEqual([0, 0, 0, 0]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => visiblePixel(29, 7)).toEqual(pink);
  await page.keyboard.press("Shift+ArrowRight");
  await openExactValues(drawer);
  await drawer.getByRole("button", { name: "Move selected cells", exact: true }).click();
  await expect.poll(() => visiblePixel(61, 7)).toEqual(pink);
  await expect.poll(() => visiblePixel(29, 7)).toEqual([0, 0, 0, 0]);
  await canvas.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => visiblePixel(29, 7)).toEqual(pink);
  await expect.poll(() => visiblePixel(75, 9)).toEqual(pink);
  // The selection moved with the pixels, so select the first two cells again, by keys.
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowRight");
  await drawer.getByLabel("Brush file name", { exact: true }).fill("ridge");
  await drawer.getByRole("button", { name: "Save selection as brush", exact: true }).click();
  for (const [index, path] of boards.entries()) {
    await openFile(page, path);
    const activeBoard = page.locator(`.tkr-board[data-board-path="${path}"]`);
    await expect(activeBoard.locator(".tkr-board-brush-state")).toHaveText("Stamp: ridge.tbm, 2 × 1 cells");
    await activeBoard.getByRole("button", { name: "Draw", exact: true }).click({ timeout: 5000 });
    await (await moveBoardCursor(activeBoard, index + 1, index + 1)).press("Space", { timeout: 5000 });
    await expect(activeBoard.locator(".tkr-board-state")).toHaveText("Unsaved changes");
    await page.getByRole("button", { name: "Save active editor", exact: true }).click();
    const read = async () => readBoard(new BinaryReader(new Uint8Array(await storedBytes(page, folder, path)), path));
    const expectedRefs = Array<string>(8).fill("");
    expectedRefs[index * 4 + index] = "art.tst1";
    expectedRefs[index * 4 + index + 1] = "art.tst2";
    await expect.poll(async () => {
      const result = await read();
      if (!result.ok) throw result.error;
      return result.value.tileMatrix.map((ref) => result.value.lut[ref]);
    }).toEqual(expectedRefs);
  }
  const savedBoards = await Promise.all(boards.map((path) => storedBytes(page, folder, path)));
  const brushBytes = await storedBytes(page, folder, "Bitmap/ridge.tbm");
  const brush = readTileBitmap(new BinaryReader(new Uint8Array(brushBytes)));
  if (!brush.ok) throw brush.error;
  expect([brush.value.width, brush.value.height]).toEqual([2, 1]);
  expect(brush.value.cells.map(({ tile }) => tile)).toEqual(["art.tst1", "", "art.tst2", "", "", ""]);
  await openFile(page, tilePath);
  await showSheet();
  await drawer.locator("summary", { hasText: "Grow layout" }).click();
  await drawer.getByLabel("Sheet columns", { exact: true }).fill("4");
  await drawer.getByRole("button", { name: "Grow sheet", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(main.getByText("Grew roof.tbm to 4 × 1; both legacy files were written.", { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const result = readTileBitmap(new BinaryReader(new Uint8Array(await storedBytes(page, folder, bitmapPath))));
    if (!result.ok) throw result.error;
    return [result.value.width, ...[0, 2, 4, 6].map((i) => result.value.cells[i]!.tile)];
  }).toEqual([4, "art.tst1", "art.tst2", "art.tst3", "art.tst4"]);
  await expect(canvas).toHaveAttribute("width", "128");
  expect(await storedBytes(page, folder, "Bitmap/ridge.tbm")).toEqual(brushBytes);
  const grownArt = new Uint8Array(await storedBytes(page, folder, tilePath));
  const parsed = readTileset(grownArt, tilePath);
  if (!parsed.ok) throw parsed.error;
  expect(parsed.value.tiles).toHaveLength(4);
  for (const [index, path] of boards.entries()) {
    const saved = await storedBytes(page, folder, path);
    expect(saved).toEqual(savedBoards[index]);
    const frame = runTracerScene({
      schema: 1, name: `Saved roof ${index + 1}`, boardFiles: [path, tilePath], ambient: [0, 0, 0],
      tick: 0, view: { viewport: [128, 64], camera: [0, 0], include: { shading: false, images: false, sprites: false } },
    }, new Map([[path, new Uint8Array(saved)], [tilePath, grownArt]]));
    expect(frame.error).toBeNull();
    const pixel = (x: number, y: number) => Array.from(frame.pixels.subarray((y * 128 + x) * 4, (y * 128 + x) * 4 + 4));
    const base = index * 32;
    expect(pixel(base + 31, base + 6)).toEqual(blue);
    expect(pixel(base + 32, base + 6)).toEqual(blue);
    expect(pixel(base + 29, base + 7)).toEqual(pink);
    expect(pixel(base + 34, base + 8)).toEqual(green);
  }
  await assertCleanSurface(page, errors, testInfo);
});

function artworkRoofFixture() {
  const fixture = artworkCheckpointFixture();
  const originalBase = [...fixture.payloads.keys()][0]!;
  const roof = proofPng(64, 48, (x, y) => {
    if (x === 0 && y === 0) return [240, 20, 30, 255];
    if (y >= 8 && y < 27 && Math.abs(x - 32) <= 6 + (y - 8) * 1.25) {
      return y % 5 === 0 || (x + Math.floor(y / 5) % 2 * 6) % 12 === 0
        ? [89, 42, 35, 255] : [165, 77, 52, 255];
    }
    if (y >= 27 && y < 44 && x >= 16 && x < 49) {
      if (x >= 28 && x < 36 && y >= 33) return [83, 58, 38, 255];
      return y % 6 === 0 ? [132, 107, 72, 255] : [214, 185, 124, 255];
    }
    return y >= 44 ? [71, 108, 59, 255] : [0, 0, 0, 0];
  });
  const roofPath = `.tkr-artwork-pixels/${createHash("sha256").update(new Uint8Array(roof)).digest("hex")}.png`;
  const source = fixture.source.replace("canvas: [2, 2]", "canvas: [64, 48]")
    .replaceAll("[0, 0, 2, 2]", "[0, 0, 64, 48]").replaceAll(originalBase, roofPath);
  const files = fixture.files.filter((file) => file.path !== fixture.path);
  files.push({ path: fixture.path, bytes: Array.from(new TextEncoder().encode(source)) }, { path: roofPath, bytes: roof });
  return { fixture, source, files, roofPath, roof };
}

test("browser native artwork previews accepted unsaved pixels and clears failed refreshes without publishing art", async ({ page }, testInfo) => {
  // Permanent fast-test exception: real OPFS streaming, accepted-source edits, canvas pixels and save/reopen
  // must cross the browser boundary; mocked unit tests cannot prove that lifecycle. Bound this journey to 20s.
  test.setTimeout(20_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors = observeErrors(page);
  const { fixture, source, files, roofPath, roof } = artworkRoofFixture();
  const folder = await installProject(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  const canvas = editor.locator("[data-artwork-pixels]");
  const status = editor.locator("[data-artwork-preview-status]");
  const pixel = (x: number, y: number) => canvas.evaluate((element, point) => {
    const context = (element as HTMLCanvasElement).getContext("2d");
    if (context === null) throw new Error("Native artwork did not create a real canvas.");
    return Array.from(context.getImageData(point.x, point.y, 1, 1).data);
  }, { x, y });
  await expect(canvas).toBeVisible();
  await expect.poll(() => pixel(0, 0)).toEqual([82, 186, 38, 255]);
  await expect.poll(() => pixel(32, 14)).toEqual([165, 77, 52, 255]);
  await expect.poll(() => pixel(63, 0)).toEqual([0, 0, 0, 0]);
  expect(await savedCheckpointGroups(page, folder)).toEqual([]);
  await testInfo.attach("native-preview-wide", { body: await page.screenshot({ path: testInfo.outputPath("native-preview-wide.png") }), contentType: "image/png" });
  await page.setViewportSize({ width: 560, height: 1000 });
  await canvas.scrollIntoViewIfNeeded();
  await expect(canvas).toBeVisible();
  await testInfo.attach("native-preview-compact", { body: await page.screenshot({ path: testInfo.outputPath("native-preview-compact.png") }), contentType: "image/png" });
  await page.setViewportSize({ width: 1600, height: 1000 });

  const frame = editor.getByRole("combobox", { name: "Artwork frame" });
  await frame.selectOption("flash");
  await expect.poll(() => pixel(0, 0)).toEqual([170, 80, 90, 255]);
  await frame.selectOption("still");
  await expect.poll(() => pixel(0, 0)).toEqual([82, 186, 38, 255]);
  const layer = editor.getByRole("region", { name: "Artwork layers" });
  const light = layer.getByRole("listitem").nth(1).getByLabel("Opacity");
  await light.fill("0");
  expect(await pixel(0, 0), "an unapplied opacity draft must not repaint").toEqual([82, 186, 38, 255]);
  await light.locator("..").getByRole("button", { name: "Apply", exact: true }).click();
  await expect.poll(() => pixel(0, 0)).toEqual([240, 20, 30, 255]);
  const ink = layer.getByRole("listitem").first().getByLabel("Opacity");
  await ink.fill("0");
  await ink.locator("..").getByRole("button", { name: "Apply", exact: true }).click();
  await expect.poll(() => pixel(0, 0), { message: "the managed recipe remains beneath both zero-opacity layers" }).toEqual([70, 180, 190, 255]);
  expect(await storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(source)));
  expect(await savedCheckpointGroups(page, folder)).toEqual([]);
  await page.getByRole("button", { name: "Save active editor" }).click();
  const saved = source.replace("opacity: 255}", "opacity: 0}").replace("opacity: 192}", "opacity: 0}");
  await expect.poll(() => storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(saved)));
  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  await expect(page.getByRole("tab", { name: fixture.path, exact: true })).toHaveCount(0);
  await expect(editor).toHaveCount(0);
  await openFile(page, fixture.path);
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  await expect.poll(() => pixel(0, 0)).toEqual([70, 180, 190, 255]);
  for (const [path, bytes] of fixture.payloads) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  expect(await storedBytes(page, folder, roofPath)).toEqual(roof);
  const beforeRefresh = await savedCheckpointGroups(page, folder);
  const damaged = [...fixture.payloads.entries()][4]!;
  await writeProjectFile(page, folder, damaged[0], [1, 2, 3]);
  await editor.getByRole("button", { name: "Refresh artwork preview", exact: true }).click();
  await expect(status).toContainText("Artwork preview unavailable:");
  await expect(canvas).toHaveCount(0);
  await writeProjectFile(page, folder, damaged[0], damaged[1]);
  await editor.getByRole("button", { name: "Refresh artwork preview", exact: true }).click();
  await expect.poll(() => pixel(0, 0)).toEqual([70, 180, 190, 255]);
  expect(await savedCheckpointGroups(page, folder)).toEqual(beforeRefresh);
  expect(await storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(saved)));
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native artwork draws moves and resizes stable regions without publishing pixels", async ({ page }, testInfo) => {
  // Permanent fast-test exception: native pointer capture, real canvas geometry and source save/reopen
  // require one browser lifecycle rather than unit mocks. Keep the entire journey bounded to 30s.
  test.setTimeout(30_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors = observeErrors(page);
  const { fixture, source, files, roofPath, roof } = artworkRoofFixture();
  const folder = await installProject(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const map = editor.locator('svg[aria-label="Region map"]');
  const created = map.locator('[data-artwork-map-region^="region-"]');
  const provisional = map.locator("[data-artwork-region-gesture]");
  const geometry = (shape: Locator) => shape.evaluate((element) =>
    ["x", "y", "width", "height"].map((axis) => Number(element.getAttribute(axis))));
  const point = (x: number, y: number) => map.evaluate((element, position) => {
    const matrix = (element as SVGSVGElement).getScreenCTM();
    if (matrix === null) throw new Error("The artwork map has no screen transform.");
    const result = new DOMPoint(position.x, position.y).matrixTransform(matrix);
    return { x: result.x, y: result.y };
  }, { x, y });
  const drag = async (from: readonly [number, number], to: readonly [number, number], cancel = false): Promise<void> => {
    await map.scrollIntoViewIfNeeded();
    const start = await point(...from);
    const end = await point(...to);
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 3 });
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  };
  const command = async (label: string): Promise<void> => {
    await page.keyboard.press("Control+Shift+P");
    const search = page.getByRole("combobox", { name: "Search commands and files" });
    await search.fill(label);
    await page.getByRole("option").filter({ has: page.getByText(label, { exact: true }) }).click();
    await expect(search).toBeHidden();
  };
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  await expect(editor.locator("[data-artwork-pixels]")).toBeVisible();
  const layerName = editor.getByRole("region", { name: "Artwork layers" }).getByLabel("Name").first();
  await layerName.fill("Unapplied layer label");
  await editor.getByRole("button", { name: "Draw new region", exact: true }).click();
  await map.scrollIntoViewIfNeeded();
  const start = await point(18.25, 8.25);
  const end = await point(46.25, 26.25);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 3 });
  await expect(provisional).toBeVisible();
  await expect.poll(() => geometry(provisional)).toEqual([18, 8, 29, 19]);
  await expect(created).toHaveCount(0);
  expect(await storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(source)));
  await page.mouse.up();
  await expect(created).toHaveCount(1);
  const regionId = await created.getAttribute("data-artwork-map-region");
  if (regionId === null) throw new Error("Creation did not publish its stable region ID.");
  expect(regionId).toMatch(/^region-[a-f0-9-]{36}$/);
  const shape = map.locator(`[data-artwork-map-region="${regionId}"]`);
  await expect.poll(() => geometry(shape)).toEqual([18, 8, 29, 19]);
  await expect(provisional).toHaveCount(0);
  await expect(layerName).toHaveValue("Unapplied layer label");
  await editor.getByRole("button", { name: "Discard unapplied changes", exact: true }).click();
  await expect(layerName).toHaveValue("Ink");
  await drag([30.25, 17.25], [32.25, 20.25]);
  await expect.poll(() => geometry(shape)).toEqual([20, 11, 29, 19]);
  const southeast = map.locator('[data-artwork-region-handle="se"]');
  await expect(southeast).toBeVisible();
  await southeast.hover();
  const handleBounds = await southeast.boundingBox();
  if (handleBounds === null) throw new Error("The selected region's resize handle has no visible bounds.");
  const screenOrigin = await point(0, 0);
  const screenDelta = await point(5, 4);
  await page.mouse.down();
  await page.mouse.move(
    handleBounds.x + handleBounds.width / 2 + screenDelta.x - screenOrigin.x,
    handleBounds.y + handleBounds.height / 2 + screenDelta.y - screenOrigin.y,
    { steps: 3 },
  );
  await page.mouse.up();
  await expect.poll(() => geometry(shape)).toEqual([20, 11, 34, 23]);
  await southeast.click();
  await command("Undo");
  await expect.poll(() => geometry(shape)).toEqual([20, 11, 29, 19]);
  await command("Undo");
  await expect.poll(() => geometry(shape)).toEqual([18, 8, 29, 19]);
  await command("Redo");
  await expect.poll(() => geometry(shape)).toEqual([20, 11, 29, 19]);
  await command("Redo");
  await expect.poll(() => geometry(shape)).toEqual([20, 11, 34, 23]);
  await drag([30.25, 20.25], [36.25, 24.25], true);
  await expect(provisional).toHaveCount(0);
  await expect.poll(() => geometry(shape)).toEqual([20, 11, 34, 23]);
  await drag([30.25, 20.25], [30.25, 20.25]);
  await command("Undo");
  await expect.poll(() => geometry(shape)).toEqual([20, 11, 29, 19]);
  await command("Redo");
  await expect.poll(() => geometry(shape)).toEqual([20, 11, 34, 23]);
  await command("Create whole-canvas region");
  await expect(created).toHaveCount(2);
  const firstWhole = map.locator(`[data-artwork-map-region^="region-"]:not([data-artwork-map-region="${regionId}"])`);
  const undoneId = await firstWhole.getAttribute("data-artwork-map-region");
  await expect.poll(() => geometry(firstWhole)).toEqual([0, 0, 64, 48]);
  await command("Undo");
  await expect(created).toHaveCount(1);
  await command("Create whole-canvas region");
  await expect(created).toHaveCount(2);
  const whole = map.locator(`[data-artwork-map-region^="region-"]:not([data-artwork-map-region="${regionId}"])`);
  const wholeId = await whole.getAttribute("data-artwork-map-region");
  expect(wholeId).not.toBe(undoneId);
  await expect.poll(() => geometry(whole)).toEqual([0, 0, 64, 48]);
  expect(await storedBytes(page, folder, fixture.path)).toEqual(Array.from(new TextEncoder().encode(source)));
  await page.getByRole("button", { name: "Save active editor" }).click();
  await expect(editor.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
  const saved = await storedBytes(page, folder, fixture.path);
  const before = artworkSourceCodec.read(new TextEncoder().encode(source), fixture.path);
  const after = artworkSourceCodec.read(new Uint8Array(saved), fixture.path);
  if (!before.ok || !after.ok) throw new Error("The saved native source must remain valid.");
  const addedIds = new Set([regionId, wholeId]);
  expect({
    ...after.value.artwork,
    regions: after.value.artwork.regions.filter((region) => !addedIds.has(region.id)),
    frames: after.value.artwork.frames.map((frame) => ({
      ...frame, regions: frame.regions.filter((region) => !addedIds.has(region.region)),
    })),
  }).toEqual(before.value.artwork);
  expect(after.value.artwork.frames.find((frame) => frame.id === "still")?.regions.find((region) => region.region === regionId)?.rect)
    .toEqual([20, 11, 34, 23]);
  for (const [path, bytes] of fixture.payloads) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  expect(await storedBytes(page, folder, roofPath)).toEqual(roof);
  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  await expect(editor).toHaveCount(0);
  await openFile(page, fixture.path);
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  await expect.poll(() => geometry(shape)).toEqual([20, 11, 34, 23]);
  await expect.poll(() => geometry(whole)).toEqual([0, 0, 64, 48]);
  expect(await storedBytes(page, folder, fixture.path)).toEqual(saved);
  await editor.getByRole("button", { name: "Draw new region", exact: true }).click();
  await map.scrollIntoViewIfNeeded();
  const dotPoint = await point(5.25, 5.25);
  await page.mouse.click(dotPoint.x, dotPoint.y);
  const dot = map.locator(`[data-artwork-map-region^="region-"]:not([data-artwork-map-region="${regionId}"]):not([data-artwork-map-region="${wholeId}"])`);
  await expect.poll(() => geometry(dot)).toEqual([5, 5, 1, 1]);
  await expect(dot).toHaveAttribute("aria-pressed", "true");
  await editor.getByRole("button", { name: "Focus selected region", exact: true }).click();
  await expect(map).toHaveAttribute("viewBox", "5 5 1 1");
  const cornerBounds = await map.locator("[data-artwork-region-handle]").evaluateAll((handles) => handles.map((handle) => {
    const bounds = handle.getBoundingClientRect();
    return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height };
  }));
  expect(new Set(cornerBounds.map(({ x, y }) => `${x.toFixed(3)},${y.toFixed(3)}`)).size).toBe(4);
  const mapBounds = await map.boundingBox();
  if (mapBounds === null) throw new Error("The focused one-pixel map is not visible.");
  for (const bounds of cornerBounds) {
    expect(bounds.width).toBeGreaterThan(2);
    expect(bounds.width).toBeLessThan(mapBounds.width / 4);
    expect(bounds.height).toBeGreaterThan(2);
    expect(bounds.height).toBeLessThan(mapBounds.height / 4);
  }
  for (const corner of ["nw", "ne", "sw", "se"]) await map.locator(`[data-artwork-region-handle="${corner}"]`).hover();
  await command("Undo");
  await expect(dot).toHaveCount(0);
  await expect(created).toHaveCount(2);
  const authoredRegion = after.value.artwork.regions.find((region) => region.id === regionId)!;
  await editor.getByRole("button", { name: `Select ${authoredRegion.name} (${regionId})`, exact: true }).click();
  await editor.getByRole("button", { name: "Whole canvas", exact: true }).click();
  await map.scrollIntoViewIfNeeded();
  await testInfo.attach("native-regions-wide", { body: await page.screenshot({ path: testInfo.outputPath("native-regions-wide.png") }), contentType: "image/png" });
  await page.setViewportSize({ width: 560, height: 1000 });
  await map.scrollIntoViewIfNeeded();
  await expect(shape).toBeVisible();
  await testInfo.attach("native-regions-compact", { body: await page.screenshot({ path: testInfo.outputPath("native-regions-compact.png") }), contentType: "image/png" });
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native managed tile previews the named crop and refreshes its real bounds without publishing pixels", async ({ page }, testInfo) => {
  // Permanent fast-test exception: actual OPFS reads, canvas pixels, linked-view reactivation and saved
  // geometry must cross the browser boundary; unit tests cannot prove that lifecycle. Bound it to 20s.
  test.setTimeout(20_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors = observeErrors(page);
  const roof = artworkRoofFixture();
  const source = roof.source.replace("[1, 1, 1, 1]", "[12, 8, 40, 36]")
    .replace("retired: {layers: [], frames: [], regions: []}", `  - id: later
    name: Later
    durationMs: 100
    cels:
      - {layer: ink, png: ${roof.roofPath}, offset: [0, 8]}
    regions:
      - {region: edge, rect: [4, 2, 24, 30]}
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}`);
  const tilePath = "Tiles/managed-roof.tkrtle";
  const sample = `sample: {source: ${roof.fixture.path}, frame: still, region: edge}`;
  const tile = `# Keep the shared artwork reference.\ncontract: tile\nversion: 1.0.0-pre.1\nname: Managed roof\nprojection: 2d\nrole: wall\nvisual: {transparent: {mode: alpha}, ${sample}}\n`;
  const keyedTilePath = "Tiles/keyed-roof.tkrtle";
  const keyedTile = tile.replace("name: Managed roof", "name: Keyed roof").replace("{mode: alpha}", "{mode: colorKey, color: [165, 77, 52]}");
  const laterTilePath = "Tiles/later-managed-roof.tkrtle";
  const laterSample = `sample: {source: ${roof.fixture.path}, frame: later, region: edge}`;
  const laterTile = tile.replaceAll(sample, laterSample).replace("name: Managed roof", "name: Later managed roof");
  const files = roof.files.map((file) => file.path === roof.fixture.path
    ? { path: file.path, bytes: Array.from(new TextEncoder().encode(source)) } : file);
  files.push({ path: tilePath, bytes: Array.from(new TextEncoder().encode(tile)) });
  files.push({ path: keyedTilePath, bytes: Array.from(new TextEncoder().encode(keyedTile)) });
  files.push({ path: laterTilePath, bytes: Array.from(new TextEncoder().encode(laterTile)) });
  const folder = await installProject(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, tilePath);
  const geometry = page.getByRole("region", { name: "Collision and walk-behind", exact: true });
  const pictureFrame = geometry.locator("svg rect").filter({ hasText: /^Picture frame$/ });
  const pixel = (x: number, y: number) => geometry.evaluate((element, point) => {
    const canvas = element.querySelector<HTMLCanvasElement>(".tkr-geometry-picture canvas");
    const drawing = element.querySelector<SVGSVGElement>("[data-tkr-geometry-canvas]");
    const context = canvas?.getContext("2d");
    if (canvas === null || drawing === null || context === undefined || context === null) throw new Error("The native tile did not paint a real preview.");
    const box = drawing.viewBox.baseVal;
    return Array.from(context.getImageData(
      Math.floor((point.x - box.x + 0.5) * canvas.width / box.width),
      Math.floor((point.y - box.y + 0.5) * canvas.height / box.height), 1, 1,
    ).data);
  }, { x, y });
  await expect(pictureFrame).toHaveAttribute("x", "0");
  await expect(pictureFrame).toHaveAttribute("y", "0");
  await expect(pictureFrame).toHaveAttribute("width", "40");
  await expect(pictureFrame).toHaveAttribute("height", "36");
  await expect.poll(() => pixel(20, 6)).toEqual([165, 77, 52, 255]);
  await expect.poll(() => pixel(0, 0)).toEqual([0, 0, 0, 0]);
  await drawNativeShape(page, expect, "solid", "Managed rail", [[0, 12], [40, 12]]);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect.poll(async () => new TextDecoder().decode(new Uint8Array(await storedBytes(page, folder, tilePath)))).toContain("Managed rail");
  const savedTile = await storedBytes(page, folder, tilePath);
  expect(new TextDecoder().decode(new Uint8Array(savedTile))).toContain(sample);
  expect(new TextDecoder().decode(new Uint8Array(savedTile))).toContain("# Keep the shared artwork reference.");
  expect(await storedBytes(page, folder, roof.fixture.path)).toEqual(Array.from(new TextEncoder().encode(source)));
  await testInfo.attach("managed-tile-wide", { body: await page.screenshot({ path: testInfo.outputPath("managed-tile-wide.png") }), contentType: "image/png" });
  await page.setViewportSize({ width: 560, height: 1000 });
  await geometry.locator(".tkr-geometry-picture").scrollIntoViewIfNeeded();
  await expect(pictureFrame).toBeVisible();
  await testInfo.attach("managed-tile-compact", { body: await page.screenshot({ path: testInfo.outputPath("managed-tile-compact.png") }), contentType: "image/png" });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await openFile(page, keyedTilePath);
  await expect(pictureFrame).toHaveAttribute("width", "40");
  await expect.poll(() => pixel(20, 6)).toEqual([0, 0, 0, 0]);
  await expect.poll(() => pixel(16, 28)).toEqual([83, 58, 38, 255]);
  expect(await storedBytes(page, folder, keyedTilePath)).toEqual(Array.from(new TextEncoder().encode(keyedTile)));
  await page.getByRole("tab", { name: tilePath, exact: true }).click();
  await expect.poll(() => pixel(20, 6)).toEqual([165, 77, 52, 255]);
  await openFile(page, laterTilePath);
  const laterGeometry = page.getByRole("region", { name: "Collision and walk-behind", exact: true });
  const laterFrame = laterGeometry.locator("svg rect").filter({ hasText: /^Picture frame$/ });
  await expect(laterFrame).toHaveAttribute("width", "24");
  await expect(laterFrame).toHaveAttribute("height", "30");
  await expect.poll(() => pixel(20, 8)).toEqual([0, 0, 0, 0]);
  await expect.poll(() => pixel(20, 18)).toEqual([89, 42, 35, 255]);

  await openFile(page, tilePath);
  await expect(pictureFrame).toHaveAttribute("width", "40");


  // Edit the source through its real UI; returning to the retained tile view must invalidate the crop.
  await openFile(page, roof.fixture.path);
  const artwork = page.getByRole("main", { name: "Native artwork source" });
  await artwork.getByRole("button", { name: "Named regions", exact: true }).click();
  const crop = artwork.getByRole("region", { name: "Artwork frames" }).getByRole("group", { name: /\(still\)$/ })
    .getByRole("group", { name: "edge crop", exact: true });
  await crop.getByLabel("Width", { exact: true }).fill("38");
  await crop.getByRole("button", { name: "Apply crop", exact: true }).click();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect.poll(async () => new TextDecoder().decode(new Uint8Array(await storedBytes(page, folder, roof.fixture.path))))
    .toContain("rect: [12, 8, 38, 36]");
  await page.getByRole("tab", { name: tilePath, exact: true }).click();
  await expect(pictureFrame).toHaveAttribute("width", "38");
  await expect(pictureFrame).toHaveAttribute("height", "36");
  await expect.poll(() => pixel(20, 6)).toEqual([165, 77, 52, 255]);
  await expect(geometry.locator('[data-tkr-shape="solid:0"]')).toContainText("Managed rail");

  const checkpoints = await savedCheckpointGroups(page, folder);
  const damaged = [...roof.fixture.payloads.entries()][4]!;
  await page.getByRole("tab", { name: roof.fixture.path, exact: true }).click();
  await writeProjectFile(page, folder, damaged[0], [1, 2, 3]);
  await page.getByRole("tab", { name: tilePath, exact: true }).click();
  await expect(geometry).toContainText(/preview unavailable/i);
  await expect(pictureFrame).toHaveCount(0);
  await expect(geometry).toContainText(/picture.*unknown/i);
  await expect.poll(() => geometry.evaluate((element) => {
    const canvas = element.querySelector<HTMLCanvasElement>(".tkr-geometry-picture canvas");
    if (canvas === null) return false;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("The native geometry canvas has no context.");
    return context.getImageData(0, 0, canvas.width, canvas.height).data.some((value, index) => index % 4 === 3 && value !== 0);
  })).toBe(false);
  await expect(geometry.getByRole("button", { name: "New solid barrier", exact: true })).toBeEnabled();
  await writeProjectFile(page, folder, damaged[0], damaged[1]);
  await page.getByRole("tab", { name: roof.fixture.path, exact: true }).click();
  await page.getByRole("tab", { name: tilePath, exact: true }).click();
  await expect(pictureFrame).toHaveAttribute("width", "38");
  await expect.poll(() => pixel(20, 6)).toEqual([165, 77, 52, 255]);
  expect(await storedBytes(page, folder, tilePath)).toEqual(savedTile);
  for (const [path, bytes] of roof.fixture.payloads) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  expect(await storedBytes(page, folder, roof.roofPath)).toEqual(roof.roof);
  expect(await savedCheckpointGroups(page, folder)).toEqual(checkpoints);
  await assertCleanSurface(page, errors, testInfo);
});

// Fast-test exception (#5076): this proof needs Chromium canvas pixels, the editor undo stack and
// real browser file handles after Save/reopen. Bound this cross-layer proof to 20 seconds.
test("browser previews and cancels a clean kitbash draft before one undoable Apply", async ({ page }) => {
  test.setTimeout(20_000);
  const path = "Art/variant.tkrart";
  const image = proofPng(2, 1, (x) => x === 0 ? pink : blue);
  const imageName = `${createHash("sha256").update(new Uint8Array(image)).digest("hex")}.png`;
  const imagePath = `.tkr-artwork-pixels/${imageName}`;
  const input = { sample: { file: imagePath, rect: [0, 0, 2, 1] }, offset: [0, 0],
    transform: { flipX: false, quarterTurns: 0 }, recolour: null };
  const original = Array.from(new TextEncoder().encode(`contract: artwork-source
version: 1.0.0-pre.2
canvas: [2, 1]
layers: []
regions: []
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: []
    regions: []
    recipe: ${JSON.stringify({ inputs: [input] })}
    overrides: []
retired: {layers: [], frames: [], regions: []}
`));
  const folder = await installProject(page, [
    { path: "Main/example.gam", bytes: mainBytes }, { path, bytes: original }, { path: imagePath, bytes: image },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const frame = editor.getByRole("group", { name: "Still (still)" });
  const recipe = frame.getByLabel("Reusable recipe (JSON)");
  const overrides = frame.getByLabel("Local overrides (JSON)");
  const tab = page.getByRole("tab", { name: path, exact: true });
  const dirtyTab = page.getByRole("tab", { name: `${path}, unsaved changes`, exact: true });
  const canvas = editor.locator(".tkr-artwork-pixel-canvas");
  const baselineRecipe = await recipe.inputValue();
  const baselineOverrides = await overrides.inputValue();
  const nextRecipe = { inputs: [{ ...input, transform: { ...input.transform, flipX: true } }] };
  const nextOverrides = [{ rect: [0, 0, 1, 1], recolour: [{ from: blue.slice(0, 3), to: green.slice(0, 3) }] }];
  const fill = async () => {
    await recipe.fill(JSON.stringify(nextRecipe));
    await overrides.fill(JSON.stringify(nextOverrides));
  };
  const pixels = async (left: Rgba, right: Rgba) => {
    await expectPixel(page, canvas, 0, 0, left, [2, 1]);
    await expectPixel(page, canvas, 1, 0, right, [2, 1]);
  };
  await pixels(pink, blue);
  await fill();
  await pixels(pink, blue);
  // The palette and button must expose the same command. Preview applies neither field to the working copy.
  await recipe.focus();
  await runWorkbenchCommand(page, "Preview recipe draft");
  await pixels(green, pink);
  await expect(tab).toBeVisible();
  expect(await storedBytes(page, folder, path)).toEqual(original);
  expect(await savedCheckpointGroups(page, folder)).toEqual([]);
  await editor.getByRole("button", { name: "Discard unapplied changes", exact: true }).click();
  await expect(recipe).toHaveValue(baselineRecipe);
  await expect(overrides).toHaveValue(baselineOverrides);
  await pixels(pink, blue);
  await expect(tab).toBeVisible();
  expect(await storedBytes(page, folder, path)).toEqual(original);
  expect(await savedCheckpointGroups(page, folder)).toEqual([]);

  await fill();
  await recipe.focus();
  await runWorkbenchCommand(page, "Preview recipe draft");
  await pixels(green, pink);

  await frame.getByRole("button", { name: "Cancel recipe draft", exact: true }).click();
  await expect(recipe).toHaveValue(baselineRecipe);
  await expect(overrides).toHaveValue(baselineOverrides);
  await pixels(pink, blue);
  await expect(tab).toBeVisible();
  expect(await storedBytes(page, folder, path)).toEqual(original);

  await fill();
  await frame.getByRole("button", { name: "Apply recipe draft", exact: true }).click();
  await expect(dirtyTab).toBeVisible();
  await pixels(green, pink);
  await runWorkbenchCommand(page, "Undo");
  await expect(tab).toBeVisible();
  await expect(recipe).toHaveValue(baselineRecipe);
  await expect(overrides).toHaveValue(baselineOverrides);
  await pixels(pink, blue);
  await runWorkbenchCommand(page, "Redo");
  await expect(dirtyTab).toBeVisible();
  await pixels(green, pink);

  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(tab).toBeVisible();
  await expect.poll(() => storedBytes(page, folder, path)).not.toEqual(original);
  const saved = await storedBytes(page, folder, path);
  await page.getByRole("button", { name: `Close ${path}`, exact: true }).click();
  await expect(tab).toHaveCount(0);
  await openFile(page, path);
  expect(JSON.parse(await recipe.inputValue())).toEqual(nextRecipe);
  expect(JSON.parse(await overrides.inputValue())).toEqual(nextOverrides);
  expect(await storedBytes(page, folder, path)).toEqual(saved);
  expect(await storedBytes(page, folder, imagePath)).toEqual(image);
  expect(await page.evaluate(async (name) => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    const pixels = await project.getDirectoryHandle(".tkr-artwork-pixels");
    const files = [];
    for await (const entry of pixels.values()) files.push(entry.name);
    return files;
  }, folder)).toEqual([imageName]);
});

// Permanent fast-test exception (#2322): real managed-source resolution, invalid Play refusal, saved-output ownership
// and repair cross the browser boundary; the scene compiler's mounted tests cannot prove those host interactions. Bound
// this focused integrity journey to 60 seconds.
test("browser managed scene builds preserve tile slots and refresh transitive artwork provenance before Play", async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors = observeErrors(page);
  const scenePath = "Boards/managed.tkrscn";
  const sourcePath = "Art/outer.tkrart";
  const nestedPath = "Art/inner.tkrart";
  const color = {
    red: [220, 30, 40, 255] as Rgba,
    green: [30, 210, 60, 255] as Rgba,
    blue: [40, 60, 220, 255] as Rgba,
    purple: [180, 70, 190, 255] as Rgba,
    yellow: [255, 255, 0, 255] as Rgba,
  };
  const stillPng = proofPng(64, 32, (x) => x < 32 ? color.red : color.green);
  const laterPng = proofPng(64, 32, (x) => x < 32 ? color.blue : color.purple);
  const payloadPath = (bytes: readonly number[]) =>
    `.tkr-artwork-pixels/${createHash("sha256").update(new Uint8Array(bytes)).digest("hex")}.png`;
  const stillPath = payloadPath(stillPng);
  const laterPath = payloadPath(laterPng);
  const nested = `contract: artwork-source
version: 1.0.0-pre.2
canvas: [64, 32]
layers: []
regions:
  - {id: left, name: Left}
  - {id: right, name: Right}
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: []
    regions:
      - {region: left, rect: [0, 0, 32, 32]}
      - {region: right, rect: [32, 0, 32, 32]}
    recipe:
      inputs:
        - {sample: {file: ${stillPath}, rect: [0, 0, 64, 32]}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: [{from: [220, 30, 40], to: [40, 60, 220]}]}
    overrides: []
  - id: later
    name: Later
    durationMs: 100
    cels: []
    regions:
      - {region: left, rect: [0, 0, 32, 32]}
      - {region: right, rect: [32, 0, 32, 32]}
    recipe:
      inputs:
        - {sample: {file: ${laterPath}, rect: [0, 0, 64, 32]}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: null}
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const source = `contract: artwork-source
version: 1.0.0-pre.2
canvas: [64, 32]
layers: []
regions:
  - {id: left, name: Left}
  - {id: right, name: Right}
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: []
    regions:
      - {region: left, rect: [0, 0, 32, 32]}
      - {region: right, rect: [32, 0, 32, 32]}
    recipe:
      inputs:
        - {sample: {source: ${nestedPath}, frame: still, region: left}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: null}
        - {sample: {source: ${nestedPath}, frame: still, region: right}, offset: [32, 0], transform: {flipX: false, quarterTurns: 0}, recolour: null}
    overrides:
      - {rect: [0, 0, 32, 32], recolour: [{from: [40, 60, 220], to: [180, 70, 190]}]}
  - id: later
    name: Later
    durationMs: 100
    cels: []
    regions:
      - {region: left, rect: [0, 0, 32, 32]}
      - {region: right, rect: [32, 0, 32, 32]}
    recipe:
      inputs:
        - {sample: {source: ${nestedPath}, frame: later, region: left}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: null}
        - {sample: {source: ${nestedPath}, frame: later, region: right}, offset: [32, 0], transform: {flipX: false, quarterTurns: 0}, recolour: null}
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const tilePath = (name: string) => `Tiles/${name}.tkrtle`;
  const tile = (name: string, frame: string, region: string) => `contract: tile
version: 1.0.0-pre.1
name: ${name}
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {source: ${sourcePath}, frame: ${frame}, region: ${region}}}
`;
  const leftPath = tilePath("managed-left");
  const rightPath = tilePath("managed-right");
  const laterPathTile = tilePath("managed-later");
  const tilesetPath = "Tiles/managed.tkrtst";
  const tileset = `contract: tileset
version: 1.0.0-pre.2
name: Managed scene proof
expects: {projection: 2d, cellSize: [32,32]}
tiles: [{tile: ${leftPath}}, {tile: ${rightPath}}, {tile: ${laterPathTile}}]
outputBinding:
  target: Tiles/managed.tst
  detail: 1
  slots:
    - {slot: 1, tile: ${leftPath}}
    - {slot: 2, reserved: true}
    - {slot: 3, tile: ${rightPath}}
    - {slot: 4, reserved: true}
    - {slot: 5, tile: ${laterPathTile}}
    - {slot: 6, reserved: true}
    - {slot: 7, reserved: true}
`;
  const scene = `contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: 2, height: 2}
floors:
  - id: ground
    tiles: [[1, 1], [1, 2], [1, 3], [1, 0]]
tilePalette: [{}, {tile: ${leftPath}}, {tile: ${rightPath}}, {tile: ${laterPathTile}}]
start: {x: 16, y: 31, floor: ground}
`;
  const main = writeMainFile({
    ...newProjectMainFile(),
    gameTitle: "Managed scene proof",
    startupPrg: "",
    initBoard: "managed.brd",
    initChar: "hero.tem",
  });
  expect(main.ok).toBe(true);
  if (!main.ok) throw new Error("Could not encode the browser scene fixture's main file.");
  const character = writeCharacter({
    ...createEmptyCharacter(),
    minor: 5,
    name: "Hero",
    movementAnimations: Array(8).fill(""),
    battleStances: Array(6).fill(""),
  });
  expect(character.ok).toBe(true);
  if (!character.ok) throw new Error("Could not encode the browser scene fixture's character.");
  const text = (value: string): number[] => Array.from(new TextEncoder().encode(value));
  const files: InputFile[] = [
    { path: "Main/test.gam", bytes: Array.from(main.value) },
    { path: "Chrs/hero.tem", bytes: Array.from(character.value) },
    { path: scenePath, bytes: text(scene) },
    { path: sourcePath, bytes: text(source) },
    { path: nestedPath, bytes: text(nested) },
    { path: stillPath, bytes: stillPng },
    { path: laterPath, bytes: laterPng },
    { path: leftPath, bytes: text(tile("Managed left", "still", "left")) },
    { path: rightPath, bytes: text(tile("Managed right", "still", "right")) },
    { path: laterPathTile, bytes: text(tile("Managed later", "later", "left")) },
    { path: tilesetPath, bytes: text(tileset) },
  ];
  const transitiveInputPaths = [tilesetPath, leftPath, rightPath, laterPathTile, sourcePath, nestedPath, stillPath, laterPath];
  const assertManifest = async (
    bytes: readonly number[],
    paths: readonly string[],
    replacements: ReadonlyMap<string, readonly number[]> = new Map(),
  ): Promise<void> => {
    const manifest = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes))) as {
      inputs: readonly { path: string; sha256: string; byteLength: number }[];
    };
    const expected = paths.map((path) => {
      const input = replacements.get(path) ?? files.find((file) => file.path === path)?.bytes;
      if (input === undefined) throw new Error(`No fixture bytes are available for manifest input ${path}.`);
      return {
        path,
        sha256: createHash("sha256").update(new Uint8Array(input)).digest("hex"),
        byteLength: input.length,
      };
    }).sort((left, right) => {
      const foldedLeft = left.path.toLowerCase();
      const foldedRight = right.path.toLowerCase();
      return foldedLeft < foldedRight ? -1 : foldedLeft > foldedRight ? 1 : left.path < right.path ? -1 : left.path > right.path ? 1 : 0;
    });
    expect(manifest.inputs).toEqual(expected);
  };
  const folder = await installProject(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, scenePath);
  const editor = page.getByRole("region", { name: "Scene terrain editor" });
  const canvas = editor.getByRole("img", { name: "Compiled scene preview" });
  const play = editor.getByRole("button", { name: "Play", exact: true });
  const save = page.getByRole("button", { name: "Save active editor", exact: true });
  await save.click();
  await expect(page.getByText("Scene saved and board built.", { exact: true })).toBeVisible();
  const boardPath = "Boards/managed.brd";
  const outputPath = "Tiles/managed.tst";
  const savedBoard = await storedBytes(page, folder, boardPath);
  expect(savedBoard.length).toBeGreaterThan(0);
  const builtBoardResult = readBoard(new BinaryReader(new Uint8Array(savedBoard), boardPath));
  expect(builtBoardResult.ok).toBe(true);
  if (!builtBoardResult.ok) throw new Error("The saved managed scene board did not decode.");
  expect(builtBoardResult.value.tileMatrix.slice(0, 3).map((slot) => builtBoardResult.value.lut[slot])).toEqual([
    "managed.tst1", "managed.tst3", "managed.tst5",
  ]);
  const firstOutput = await storedBytes(page, folder, outputPath);
  const decodeOutput = (bytes: readonly number[]) => {
    const decoded = readTileset(new Uint8Array(bytes), outputPath);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) throw new Error("The saved managed tileset did not decode.");
    return decoded.value;
  };
  const firstTileset = decodeOutput(firstOutput);
  for (const [slot, expected] of [[0, color.purple], [2, color.green], [4, color.blue]] as const) {
    const rgba = expandTileToRgba(firstTileset, slot);
    expect(rgba.ok).toBe(true);
    if (!rgba.ok) throw new Error(`Managed output slot ${slot} did not decode.`);
    const expectedRgba = new Uint8Array(32 * 32 * 4);
    for (let offset = 0; offset < expectedRgba.length; offset += 4) expectedRgba.set(expected, offset);
    expect(rgba.value).toEqual(expectedRgba);
  }
  await editor.getByRole("button", { name: "Preview build", exact: true }).click();
  await expect(canvas).toBeVisible();
  for (const [x, y, expected] of [[0, 0, color.purple], [1, 0, color.green], [0, 1, color.blue]] as const) {
    await expect.poll(() => canvas.evaluate((element, cell) => {
      const context = (element as HTMLCanvasElement).getContext("2d", { willReadFrequently: true });
      if (context === null) throw new Error("The compiled scene preview has no 2D context.");
      return Array.from(context.getImageData(cell.x * 32 + 16, cell.y * 32 + 16, 1, 1).data);
    }, { x, y })).toEqual(expected);
  }
  const wideShot = await page.screenshot({ path: testInfo.outputPath("managed-scene-wide.png") });
  await testInfo.attach("managed-scene-wide", { body: wideShot, contentType: "image/png" });
  await page.setViewportSize({ width: 560, height: 1000 });
  await canvas.scrollIntoViewIfNeeded();
  await expect(canvas).toBeVisible();
  const compactShot = await page.screenshot({ path: testInfo.outputPath("managed-scene-compact.png") });
  await testInfo.attach("managed-scene-compact", { body: compactShot, contentType: "image/png" });
  await page.setViewportSize({ width: 1600, height: 1000 });

  const recordPath = (output: string) =>
    `.tkr-history/scene-build/${createHash("sha256").update(output.toLowerCase()).digest("hex")}.json`;
  const firstReceiptBytes = await storedBytes(page, folder, recordPath(outputPath));
  const firstReceipt = JSON.parse(new TextDecoder().decode(new Uint8Array(firstReceiptBytes))) as { version: number; provenanceHash: string | null };
  const firstBoardReceiptBytes = await storedBytes(page, folder, recordPath(boardPath));
  const firstBoardReceipt = JSON.parse(new TextDecoder().decode(new Uint8Array(firstBoardReceiptBytes))) as { version: number; provenanceHash: string | null };
  expect(firstReceipt.version).toBe(3);
  expect(firstBoardReceipt.version).toBe(3);
  if (firstReceipt.provenanceHash === null || firstBoardReceipt.provenanceHash === null) throw new Error("Initial managed receipts did not include provenance.");
  const firstManifest = await storedBytes(page, folder, `.tkr-history/scene-build/inputs/${firstReceipt.provenanceHash}.json`);
  const firstBoardManifest = await storedBytes(page, folder, `.tkr-history/scene-build/inputs/${firstBoardReceipt.provenanceHash}.json`);
  await assertManifest(firstManifest, transitiveInputPaths);
  await assertManifest(firstBoardManifest, [scenePath, ...transitiveInputPaths]);
  const originalTileset = await storedBytes(page, folder, tilesetPath);
  const originalScene = await storedBytes(page, folder, scenePath);
  const originalStill = await storedBytes(page, folder, stillPath);
  const originalLater = await storedBytes(page, folder, laterPath);
  for (const path of [leftPath, rightPath, laterPathTile]) expect(await storedBytes(page, folder, path)).toEqual(files.find((file) => file.path === path)!.bytes);

  const assertInvalidPlayIsReadOnly = async (diagnostic: string): Promise<void> => {
    await play.click();
    await expect(page.getByRole("status").filter({ hasText: diagnostic })).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
    expect(await storedBytes(page, folder, outputPath)).toEqual(firstOutput);
    expect(await storedBytes(page, folder, boardPath)).toEqual(savedBoard);
    expect(await storedBytes(page, folder, recordPath(outputPath))).toEqual(firstReceiptBytes);
    expect(await storedBytes(page, folder, recordPath(boardPath))).toEqual(firstBoardReceiptBytes);
    expect(await storedBytes(page, folder, `.tkr-history/scene-build/inputs/${firstReceipt.provenanceHash}.json`)).toEqual(firstManifest);
    expect(await storedBytes(page, folder, `.tkr-history/scene-build/inputs/${firstBoardReceipt.provenanceHash}.json`)).toEqual(firstBoardManifest);
    expect(await storedBytes(page, folder, scenePath)).toEqual(originalScene);
  };
  const missingPath = "Art/missing.png";
  await writeProjectFile(page, folder, nestedPath, text(nested.replace(stillPath, missingPath)));
  await assertInvalidPlayIsReadOnly(missingPath);
  const cycleNeedle = `sample: {file: ${stillPath}, rect: [0, 0, 64, 32]}`;
  if (!nested.includes(cycleNeedle)) throw new Error("The nested fixture has no still-frame sample to make cyclic.");
  const cyclicNested = nested.replace(cycleNeedle, `sample: {source: ${sourcePath}, frame: still, region: left}`);
  await writeProjectFile(page, folder, nestedPath, text(cyclicNested));
  await assertInvalidPlayIsReadOnly("cycle");
  await writeProjectFile(page, folder, nestedPath, text(nested));
  await writeProjectFile(page, folder, stillPath, stillPng.slice(0, 12));
  await assertInvalidPlayIsReadOnly("has no supported image dimensions");
  await writeProjectFile(page, folder, stillPath, stillPng);

  await openFile(page, nestedPath);
  const sharedEditor = page.getByRole("main", { name: "Native artwork source" });
  const recipeField = sharedEditor.getByRole("group", { name: "Still (still)" }).getByLabel("Reusable recipe (JSON)");
  const revisedRecipe = JSON.parse(await recipeField.inputValue()) as { inputs: { recolour: { from: number[]; to: number[] }[] | null }[] };
  expect(revisedRecipe.inputs[0]!.recolour).toEqual([{ from: [220, 30, 40], to: [40, 60, 220] }]);
  revisedRecipe.inputs[0]!.recolour = [{ from: [220, 30, 40], to: [255, 255, 255] }];
  await recipeField.fill(JSON.stringify(revisedRecipe));
  await expect(sharedEditor.getByRole("status").filter({ hasText: "Unapplied field changes will not be saved." })).toBeVisible();
  await sharedEditor.getByRole("group", { name: "Still (still)" }).getByRole("button", { name: "Preview recipe draft", exact: true }).click();
  await expect(sharedEditor.getByRole("status").filter({ hasText: "Recipe and override draft previewed." })).toBeVisible();
  await sharedEditor.getByRole("group", { name: "Still (still)" }).getByRole("button", { name: "Apply recipe draft", exact: true }).click();
  await expect(sharedEditor.getByRole("status").filter({ hasText: "Recipe and overrides applied as one undoable source edit." })).toBeVisible();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(page.getByText("Artwork source saved.", { exact: true })).toBeVisible();
  expect(await storedBytes(page, folder, outputPath)).toEqual(firstOutput);
  expect(await storedBytes(page, folder, boardPath)).toEqual(savedBoard);
  await page.getByRole("button", { name: `Close ${nestedPath}`, exact: true }).click();

  await openFile(page, sourcePath);
  const variantEditor = page.getByRole("main", { name: "Native artwork source" });
  const overridesField = variantEditor.getByRole("group", { name: "Still (still)" }).getByLabel("Local overrides (JSON)");
  const revisedOverrides = JSON.parse(await overridesField.inputValue()) as { rect: number[]; recolour: { from: number[]; to: number[] }[] }[];
  revisedOverrides[0]!.recolour = [{ from: [255, 255, 255], to: [255, 255, 0] }];
  await overridesField.fill(JSON.stringify(revisedOverrides));
  await expect(variantEditor.getByRole("status").filter({ hasText: "Unapplied field changes will not be saved." })).toBeVisible();
  await variantEditor.getByRole("group", { name: "Still (still)" }).getByRole("button", { name: "Preview recipe draft", exact: true }).click();
  await expect(variantEditor.getByRole("status").filter({ hasText: "Recipe and override draft previewed." })).toBeVisible();
  await variantEditor.getByRole("group", { name: "Still (still)" }).getByRole("button", { name: "Apply recipe draft", exact: true }).click();
  await expect(variantEditor.getByRole("status").filter({ hasText: "Recipe and overrides applied as one undoable source edit." })).toBeVisible();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(page.getByText("Artwork source saved.", { exact: true })).toBeVisible();
  expect(await storedBytes(page, folder, outputPath)).toEqual(firstOutput);
  expect(await storedBytes(page, folder, boardPath)).toEqual(savedBoard);
  const savedSource = await storedBytes(page, folder, sourcePath);
  const savedNested = await storedBytes(page, folder, nestedPath);

  await page.getByRole("button", { name: `Close ${sourcePath}`, exact: true }).click();
  await openFile(page, nestedPath);
  expect(JSON.parse(await page.getByRole("main", { name: "Native artwork source" }).getByRole("group", { name: "Still (still)" }).getByLabel("Reusable recipe (JSON)").inputValue())).toEqual(revisedRecipe);
  await page.getByRole("button", { name: `Close ${nestedPath}`, exact: true }).click();
  await openFile(page, sourcePath);
  expect(JSON.parse(await page.getByRole("main", { name: "Native artwork source" }).getByRole("group", { name: "Still (still)" }).getByLabel("Local overrides (JSON)").inputValue())).toEqual(revisedOverrides);
  await page.getByRole("button", { name: `Close ${sourcePath}`, exact: true }).click();

  await page.getByRole("tab", { name: scenePath, exact: true }).click();
  const review = page.getByRole("dialog");
  await play.click();
  await expect(review).toContainText("Generated outputs need review before regeneration.");
  const detail = await review.locator("p").nth(1).textContent();
  if (detail === null) throw new Error("The output review did not include its detail.");
  const reviewRow = /([^ ]+): (create|replace and claim ownership|replace|claim ownership|refresh receipt|reuse)(?: \(([^)]+)\))?; planned ([0-9a-f]{64}); on disk ([0-9a-f]{64}|absent)\./g;
  const reviewed = [...detail.matchAll(reviewRow)];
  expect(detail.replace(reviewRow, "").trim()).toBe("");
  expect(reviewed.map((entry) => entry[1]).sort()).toEqual([boardPath, outputPath].sort());
  const tileReview = reviewed.find((entry) => entry[1] === outputPath);
  const boardReview = reviewed.find((entry) => entry[1] === boardPath);
  if (tileReview === undefined || boardReview === undefined) throw new Error(`The affected-output review was incomplete: ${detail}`);
  expect(tileReview[3]).toBe("stale");
  expect(boardReview[3]).toBe("stale");
  expect(tileReview[2]).toBe(tileReview[4] === tileReview[5] ? "refresh receipt" : "replace");
  expect(boardReview[2]).toBe(boardReview[4] === boardReview[5] ? "refresh receipt" : "replace");
  expect(tileReview[5]).toBe(createHash("sha256").update(new Uint8Array(firstOutput)).digest("hex"));
  expect(boardReview[5]).toBe(createHash("sha256").update(new Uint8Array(savedBoard)).digest("hex"));
  const plannedOutputHash = tileReview[4]!;
  const plannedBoardHash = boardReview[4]!;
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(review).toBeHidden();
  expect(await storedBytes(page, folder, outputPath)).toEqual(firstOutput);
  expect(await storedBytes(page, folder, boardPath)).toEqual(savedBoard);
  expect(await storedBytes(page, folder, recordPath(outputPath))).toEqual(firstReceiptBytes);
  expect(await storedBytes(page, folder, recordPath(boardPath))).toEqual(firstBoardReceiptBytes);
  expect(await storedBytes(page, folder, `.tkr-history/scene-build/inputs/${firstReceipt.provenanceHash}.json`)).toEqual(firstManifest);
  expect(await storedBytes(page, folder, `.tkr-history/scene-build/inputs/${firstBoardReceipt.provenanceHash}.json`)).toEqual(firstBoardManifest);
  expect(await storedBytes(page, folder, scenePath)).toEqual(originalScene);
  expect(await storedBytes(page, folder, sourcePath)).toEqual(savedSource);
  expect(await storedBytes(page, folder, nestedPath)).toEqual(savedNested);

  await play.click();
  await expect(review).toContainText("Generated outputs need review before regeneration.");
  expect(await review.locator("p").nth(1).textContent()).toBe(detail);
  await review.getByRole("button", { name: "Authorize listed outputs", exact: true }).click();
  // Play opens the game's tab as soon as the scene is saved, so the message may already be behind it (#5320).
  await expect(page.locator('[role="status"]').filter({ hasText: "Scene saved and board built." })).toHaveCount(1);
  await expect.poll(async () => {
    const bytes = await storedBytesOrNull(page, folder, recordPath(outputPath));
    if (bytes === null) return null; // Not written yet: keep polling rather than throwing (#4872).
    const receipt = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes))) as { provenanceHash: string | null };
    return receipt.provenanceHash;
  }).not.toBe(firstReceipt.provenanceHash);
  const refreshedReceipt = JSON.parse(new TextDecoder().decode(new Uint8Array(await storedBytes(page, folder, recordPath(outputPath))))) as { version: number; provenanceHash: string | null };
  const refreshedBoardReceipt = JSON.parse(new TextDecoder().decode(new Uint8Array(await storedBytes(page, folder, recordPath(boardPath))))) as { version: number; provenanceHash: string | null };
  expect(refreshedReceipt.version).toBe(3);
  expect(refreshedReceipt.provenanceHash).not.toBe(firstReceipt.provenanceHash);
  expect(refreshedBoardReceipt.version).toBe(3);
  expect(refreshedBoardReceipt.provenanceHash).not.toBe(firstBoardReceipt.provenanceHash);
  const refreshedManifest = await storedBytes(page, folder, `.tkr-history/scene-build/inputs/${refreshedReceipt.provenanceHash}.json`);
  const refreshedBoardManifest = await storedBytes(page, folder, `.tkr-history/scene-build/inputs/${refreshedBoardReceipt.provenanceHash}.json`);
  const revisedInputBytes = new Map<string, readonly number[]>([[sourcePath, savedSource], [nestedPath, savedNested]]);
  await assertManifest(refreshedManifest, transitiveInputPaths, revisedInputBytes);
  await assertManifest(refreshedBoardManifest, [scenePath, ...transitiveInputPaths], revisedInputBytes);
  const regeneratedOutput = await storedBytes(page, folder, outputPath);
  expect(regeneratedOutput).not.toEqual(firstOutput);
  expect(createHash("sha256").update(new Uint8Array(regeneratedOutput)).digest("hex")).toBe(plannedOutputHash);
  const regeneratedBoard = await storedBytes(page, folder, boardPath);
  expect(createHash("sha256").update(new Uint8Array(regeneratedBoard)).digest("hex")).toBe(plannedBoardHash);
  const regeneratedTileset = decodeOutput(regeneratedOutput);
  for (const [slot, expected] of [[0, color.yellow], [2, color.green], [4, color.blue]] as const) {
    const rgba = expandTileToRgba(regeneratedTileset, slot);
    expect(rgba.ok).toBe(true);
    if (!rgba.ok) throw new Error(`Regenerated managed output slot ${slot} did not decode.`);
    const expectedRgba = new Uint8Array(32 * 32 * 4);
    for (let offset = 0; offset < expectedRgba.length; offset += 4) expectedRgba.set(expected, offset);
    expect(rgba.value).toEqual(expectedRgba);
  }
  expect(await storedBytes(page, folder, boardPath)).toEqual(savedBoard);
  expect(await storedBytes(page, folder, tilesetPath)).toEqual(originalTileset);
  expect(await storedBytes(page, folder, scenePath)).toEqual(originalScene);
  expect(await storedBytes(page, folder, sourcePath)).toEqual(savedSource);
  expect(await storedBytes(page, folder, nestedPath)).toEqual(savedNested);
  expect(await storedBytes(page, folder, stillPath)).toEqual(originalStill);
  expect(await storedBytes(page, folder, laterPath)).toEqual(originalLater);
  for (const path of [leftPath, rightPath, laterPathTile]) expect(await storedBytes(page, folder, path)).toEqual(files.find((file) => file.path === path)!.bytes);
  const player = page.frameLocator('iframe[title="Running game"]');
  await expect(player.locator("#screen")).toBeVisible();
  await expect(page.locator(".tkr-run-current .tkr-run-snapshot")).toContainText(`Board test at ${boardPath}`);
  await expect.poll(async () => player.locator("#screen").evaluate(() => {
    const session = Reflect.get(window, "__session") as { engine?: { drawList(): { commands: readonly { kind: string; source?: { asset?: string; tile?: number } }[] } } } | undefined;
    return session?.engine?.drawList().commands.flatMap(({ kind, source }) =>
      kind === "blit" && source?.asset?.endsWith("/managed.tst") && typeof source.tile === "number" ? [source.tile] : []);
  }), { timeout: 10_000 }).toEqual(expect.arrayContaining([1, 3, 5]));
  await page.getByLabel("Current run").getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
  for (const undoEdit of [true, false]) {
    await test.step(undoEdit ? "Reject an edit then undo during player readiness" : "Reject a late scene edit", async () => {
      let observed!: () => void;
      let release!: () => void;
      let pendingRoute: Promise<void> | null = null;
      const requested = new Promise<void>((resolve) => { observed = resolve; });
      const gate = new Promise<void>((resolve) => { release = resolve; });
      const playerRoute = "**/packages/runner-web/app/index.html?editor=1";
      await page.route(playerRoute, (route) => {
        pendingRoute = gate.then(() => route.continue());
        observed();
        return pendingRoute;
      });
      try {
        await page.getByRole("tab", { name: scenePath, exact: true }).click();
        await editor.getByRole("button", { name: "Play", exact: true }).click();
        await requested;
        await page.getByRole("tab", { name: scenePath, exact: true }).click();
        await editor.getByRole("combobox", { name: "Manual tile", exact: true }).selectOption({ label: rightPath });
        await editor.getByRole("radio", { name: "Manual tile", exact: true }).check();
        await editor.getByRole("button", { name: "Cell 0, 0: base", exact: true }).click();
        await expect(editor.getByRole("button", { name: `Cell 0, 0: tile ${rightPath}`, exact: true })).toHaveText("T");
        if (undoEdit) {
          await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
          await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
          await page.getByRole("menuitem", { name: /^Undo(?:\b|$)/ }).click();
          await expect(editor.getByRole("button", { name: "Cell 0, 0: base", exact: true })).toBeVisible();
          await expect(page.getByRole("tab", { name: scenePath, exact: true })).toHaveAttribute("aria-selected", "true");
        }
        release();
        await expect(page.getByLabel("Current run")).toContainText("The scene changed while Play was preparing. Play again.");
        await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
        expect(await storedBytes(page, folder, scenePath)).toEqual(originalScene);
      } finally {
        release();
        if (pendingRoute !== null) await pendingRoute;
        await page.unroute(playerRoute);
      }
    });
  }
  await assertCleanSurface(page, errors, testInfo);
});

// Permanent fast-test exception: real managed-source crops, canvas pixels, SVG-mapped pointer input and OPFS saves cross
// the browser boundary; this Chromium proof is bounded to 20 seconds.

test("browser native managed geometry includes wide crops and aligns letterboxed authored clicks", async ({ page }, testInfo) => {
  test.setTimeout(20_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors = observeErrors(page);
  const roof = artworkRoofFixture();
  const pixels = proofPng(64, 33, () => [89, 42, 35, 255]);
  const pixelPath = `.tkr-artwork-pixels/${createHash("sha256").update(new Uint8Array(pixels)).digest("hex")}.png`;
  const sourcePath = "Art/large-geometry.tkrart";
  const source = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [8192, 48]
layers:
  - {id: ink, name: Ink, visible: true, opacity: 255}
  - {id: edge, name: Edge marker, visible: true, opacity: 255}
regions:
  - {id: wide, name: Wide crop}
  - {id: tall, name: Tall crop}
frames:
  - id: still
    name: Still
    durationMs: 100
    cels:
      - {layer: ink, png: ${pixelPath}, offset: [0, 0]}
      - {layer: edge, png: ${pixelPath}, offset: [8128, 0]}
    regions:
      - {region: wide, rect: [0, 0, 8192, 48]}
      - {region: tall, rect: [0, 0, 4096, 33]}
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const managedTile = (name: string, region: string) => `contract: tile
version: 1.0.0-pre.1
name: ${name}
projection: 2d
role: wall
visual: {transparent: {mode: alpha}, sample: {source: ${sourcePath}, frame: still, region: ${region}}}
`;
  const widePath = "Tiles/wide-managed.tkrtle";
  const tallPath = "Tiles/tall-managed.tkrtle";
  const files = [...roof.files, { path: pixelPath, bytes: pixels }, { path: sourcePath, bytes: Array.from(new TextEncoder().encode(source)) },
    { path: widePath, bytes: Array.from(new TextEncoder().encode(managedTile("Wide managed", "wide"))) },
    { path: tallPath, bytes: Array.from(new TextEncoder().encode(managedTile("Tall managed", "tall"))) }];
  const folder = await installProject(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, widePath);
  const wide = page.getByRole("region", { name: "Collision and walk-behind", exact: true });
  const wideFrame = wide.locator("svg rect").filter({ hasText: /^Picture frame$/ });
  const picturePixel = (surface: typeof wide, x: number, y: number) => surface.evaluate((element, point) => {
    const svg = element.querySelector<SVGSVGElement>("[data-tkr-geometry-canvas]");
    const canvas = element.querySelector<HTMLCanvasElement>(".tkr-geometry-picture canvas");
    const context = canvas?.getContext("2d");
    const matrix = svg?.getScreenCTM();
    if (svg === null || svg === undefined || canvas === null || canvas === undefined || context === null || context === undefined || matrix === null || matrix === undefined) {
      throw new Error("The managed crop did not render aligned canvas and SVG surfaces.");
    }
    const screen = new DOMPoint(point.x, point.y).matrixTransform(matrix);
    const bounds = canvas.getBoundingClientRect();
    return Array.from(context.getImageData(
      Math.floor((screen.x - bounds.left) * canvas.width / bounds.width),
      Math.floor((screen.y - bounds.top) * canvas.height / bounds.height), 1, 1,
    ).data);
  }, { x, y });
  await expect(wideFrame).toHaveAttribute("x", "0");
  await expect(wideFrame).toHaveAttribute("y", "0");
  await expect(wideFrame).toHaveAttribute("width", "8192");
  await expect(wideFrame).toHaveAttribute("height", "48");
  await expect.poll(() => picturePixel(wide, 8160, 16)).toEqual([89, 42, 35, 255]);
  await expect.poll(() => wide.locator("[data-tkr-geometry-canvas]").evaluate((element) => {
    const view = (element as SVGSVGElement).viewBox.baseVal;
    return [view.x <= 0, view.y <= 0, view.x + view.width >= 8192, view.y + view.height >= 48].every(Boolean);
  })).toBe(true);
  await wide.getByRole("button", { name: "New solid barrier", exact: true }).click();
  await wide.getByLabel("Shape label", { exact: true }).fill("Beyond limit");
  await wide.getByRole("button", { name: "Add point", exact: true }).click();
  await wide.getByLabel("Point 1 X", { exact: true }).fill("5000");
  await wide.getByLabel("Point 1 Y", { exact: true }).fill("1");
  await wide.getByRole("button", { name: "Add point", exact: true }).click();
  await wide.getByLabel("Point 2 X", { exact: true }).fill("5001");
  await wide.getByLabel("Point 2 Y", { exact: true }).fill("3");
  await wide.getByRole("button", { name: "Apply shape", exact: true }).click();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect.poll(async () => new TextDecoder().decode(new Uint8Array(await storedBytes(page, folder, widePath))))
    .toContain("points: [[5000, 1], [5001, 3]]");

  await openFile(page, tallPath);
  const tall = page.getByRole("region", { name: "Collision and walk-behind", exact: true });
  const tallSvg = tall.locator("[data-tkr-geometry-canvas]");
  const tallFrame = tall.locator("svg rect").filter({ hasText: /^Picture frame$/ });
  await expect(tallFrame).toHaveAttribute("width", "4096");
  await expect(tallFrame).toHaveAttribute("height", "33");
  await expect.poll(() => picturePixel(tall, 32, 32)).toEqual([89, 42, 35, 255]);
  await tall.getByRole("button", { name: "New solid barrier", exact: true }).click();
  await tall.getByLabel("Shape label", { exact: true }).fill("Letterboxed clicks");
  const clickAuthored = async (x: number, y: number) => {
    const point = await tallSvg.evaluate((element, authored) => {
      const svg = element as SVGSVGElement;
      const matrix = svg.getScreenCTM();
      if (matrix === null) throw new Error("The geometry SVG has no screen transform.");
      const screen = new DOMPoint(authored.x, authored.y).matrixTransform(matrix);
      const bounds = svg.getBoundingClientRect();
      const inverse = matrix.inverse();
      const view = svg.viewBox.baseVal;
      let selected: { x: number; y: number; expectedX: number; expectedY: number } | null = null;
      // Choose an integer mouse position that actually distinguishes SVG meet from a stretched viewport.
      for (let y = Math.ceil(bounds.top); y < bounds.bottom; y += 1) {
        const click = new DOMPoint(Math.floor(screen.x), y);
        const expected = click.matrixTransform(inverse);
        const expectedY = Math.round(expected.y);
        if (expectedY === Math.round(view.y + (y - bounds.top) * view.height / bounds.height)) continue;
        if (selected === null || Math.abs(y - screen.y) < Math.abs(selected.y - screen.y)) {
          selected = { x: click.x, y, expectedX: Math.round(expected.x), expectedY };
        }
      }
      if (selected === null) throw new Error("The fixture has no integer click that distinguishes letterboxing from stretching.");
      return selected;
    }, { x, y });
    await page.mouse.click(point.x, point.y);
    return point;
  };
  const first = await clickAuthored(8, 10);
  await expect(tall.getByLabel("Point 1 X", { exact: true })).toHaveValue(String(first.expectedX));
  await expect(tall.getByLabel("Point 1 Y", { exact: true })).toHaveValue(String(first.expectedY));
  const second = await clickAuthored(24, 30);
  await expect(tall.getByLabel("Point 2 X", { exact: true })).toHaveValue(String(second.expectedX));
  await expect(tall.getByLabel("Point 2 Y", { exact: true })).toHaveValue(String(second.expectedY));
  await tall.getByRole("button", { name: "Apply shape", exact: true }).click();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect.poll(async () => new TextDecoder().decode(new Uint8Array(await storedBytes(page, folder, tallPath))))
    .toContain(`points: [[${first.expectedX}, ${first.expectedY}], [${second.expectedX}, ${second.expectedY}]]`);
  await assertCleanSurface(page, errors, testInfo);
});

// Fast-test exception (#2322): real source creation, cross-editor selection, one-step Undo and reopened native
// references cross browser filesystem and workbench boundaries. Unit tests cannot prove that wiring; bound to 30 s.
// Issue #4295: the reopened source enters Named regions before its native brush rail is used.
test("browser native region brush creates references, stamps once and follows saved artwork after reopen", async ({ page }, testInfo) => {
  test.setTimeout(30_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors = observeErrors(page);
  const sourcePath = "Art/roof.tkrart";
  const scenePath = "Boards/brush.tkrscn";
  const secondScenePath = "Boards/brush-second.tkrscn";
  const tilesetPath = "Tiles/Roof.tkrtst";
  const derivedPath = "Tiles/Roof/source.tkrart";
  const pixels = proofPng(96, 32, (x) => x < 32 ? pink : x < 64 ? [0, 0, 0, 0] : blue);
  const pngPath = `.tkr-artwork-pixels/${createHash("sha256").update(new Uint8Array(pixels)).digest("hex")}.png`;
  const source = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [96, 32]
layers: [{id: ink, name: Roof pixels, visible: true, opacity: 255}]
regions: [{id: roof, name: Roof}]
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: [{layer: ink, png: ${pngPath}, offset: [0, 0]}]
    regions: [{region: roof, rect: [0, 0, 64, 32]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const scene = `# Keep this board note.
contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: 4, height: 2}
floors:
  - id: ground
    tiles: [[8, 0]]
tilePalette: [{}]
start: {x: 16, y: 31, floor: ground}
`;
  const text = (value: string) => Array.from(new TextEncoder().encode(value));
  const main = writeMainFile({ ...newProjectMainFile(), gameTitle: "Native brush proof", startupPrg: "", initBoard: "brush.brd", initChar: "hero.tem" });
  const character = writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: Array(8).fill(""), battleStances: Array(6).fill("") });
  if (!main.ok || !character.ok) throw new Error("Could not encode the native brush runner fixture.");
  const folder = await installProject(page, [
    { path: "Main/test.gam", bytes: Array.from(main.value) },
    { path: "Chrs/hero.tem", bytes: Array.from(character.value) },
    { path: sourcePath, bytes: text(source) },
    { path: pngPath, bytes: pixels },
    { path: scenePath, bytes: text(scene) },
    { path: secondScenePath, bytes: text(scene) },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, sourcePath);
  const artwork = page.getByRole("main", { name: "Native artwork source" });
  await artwork.getByRole("button", { name: "Named regions", exact: true }).click();
  await artwork.getByRole("button", { name: "Select Roof (roof)", exact: true }).click();
  const rail = artwork.getByRole("region", { name: "Native region brush", exact: true });
  const cropPreview = artwork.getByRole("img", { name: "Selected crop Roof, 64 by 32 pixels" });
  await expect(cropPreview).toBeVisible();
  await expect.poll(() => cropPreview.evaluate((element) => {
    const context = (element as HTMLCanvasElement).getContext("2d");
    if (context === null) throw new Error("The selected crop has no pixel surface.");
    return [16, 48].map((x) => Array.from(context.getImageData(x, 16, 1, 1).data));
  })).toEqual([pink, [0, 0, 0, 0]]);
  await expect(rail).toContainText("Single-user, non-atomic");
  await rail.getByLabel("Tileset file name (required)").fill("Roof");
  const plan = rail.getByRole("note", { name: "Planned native brush files", exact: true });
  await expect(plan).toContainText("2 × 1 cells");
  await expect(plan).toContainText("4 native files");
  await expect(plan).toContainText("32 × 32");
  await expect(plan).toContainText("Tiles/Roof.tst");
  for (const path of [derivedPath, "Tiles/Roof/cell-1-1.tkrtle", "Tiles/Roof/cell-2-1.tkrtle", tilesetPath]) {
    await expect(plan).toContainText(path);
    await expect(storedBytes(page, folder, path)).rejects.toThrow();
  }
  await rail.getByRole("button", { name: "Create brush", exact: true }).press("Enter");
  await expect(rail.getByRole("button", { name: "Use on board", exact: true })).toBeEnabled();
  await expect(storedBytes(page, folder, "Tiles/Roof.tst")).rejects.toThrow();
  const savedTileset = await storedBytes(page, folder, tilesetPath);
  const savedDerived = await storedBytes(page, folder, derivedPath);
  expect(new TextDecoder().decode(new Uint8Array(savedDerived))).toContain(sourcePath);
  expect(await storedBytes(page, folder, sourcePath)).toEqual(text(source));
  expect(await storedBytes(page, folder, pngPath)).toEqual(pixels);
  for (const [name, width] of [["native-brush-source-wide", 1600], ["native-brush-source-compact", 560]] as const) {
    if (width === 560) {
      await page.getByRole("button", { name: "Collapse left sidebar", exact: true }).click();
    }
    await page.setViewportSize({ width, height: 1000 });
    await rail.scrollIntoViewIfNeeded();
    if (width === 560) {
      const sizes = await rail.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return {
          rail: bounds.width, navigation: element.closest("nav")!.getBoundingClientRect().width,
          scroll: element.scrollWidth, client: element.clientWidth,
          left: bounds.left, right: bounds.right, viewport: window.innerWidth,
        };
      });
      expect(sizes.rail).toBeGreaterThanOrEqual(sizes.navigation - 1);
      expect(sizes.rail).toBeLessThanOrEqual(sizes.navigation + 1);
      expect(sizes.scroll).toBeLessThanOrEqual(sizes.client + 1);
      expect(sizes.left).toBeGreaterThanOrEqual(-1);
      expect(sizes.right).toBeLessThanOrEqual(sizes.viewport + 1);
      await rail.getByRole("button", { name: "Use on board", exact: true }).scrollIntoViewIfNeeded();
      await expect(rail.getByRole("button", { name: "Use on board", exact: true })).toBeInViewport();
      await cropPreview.scrollIntoViewIfNeeded();
      await expect(cropPreview).toBeInViewport();
      await rail.scrollIntoViewIfNeeded();
    }
    await testInfo.attach(name, { body: await page.screenshot({ path: testInfo.outputPath(`${name}.png`) }), contentType: "image/png" });
  }
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.getByRole("button", { name: "Expand left sidebar", exact: true }).click();
  await rail.getByRole("button", { name: "Use on board", exact: true }).press("Enter");
  await expect(rail).toContainText("selected in the shared project browser");
  expect(await storedBytes(page, folder, scenePath)).toEqual(text(scene));
  await openFile(page, scenePath);
  const editor = page.getByRole("region", { name: "Scene terrain editor" });
  const chooser = editor.getByRole("combobox", { name: "Saved native tileset", exact: true });
  const assertRunnerPixels = async (nativeScene: string, target: string, anchor: readonly [number, number], colors: readonly [Rgba, Rgba]): Promise<void> => {
    const board = nativeScene.replace(/\.tkrscn$/, ".brd");
    const boardBytes = new Uint8Array(await storedBytes(page, folder, board));
    const decoded = readBoard(new BinaryReader(boardBytes, board));
    if (!decoded.ok) throw new Error(`The saved board ${board} must decode.`);
    const firstCell = anchor[1] * decoded.value.sizeX + anchor[0];
    const targetName = target.slice(target.lastIndexOf("/") + 1);
    expect(decoded.value.tileMatrix.slice(firstCell, firstCell + 2).map((slot) => decoded.value.lut[slot]))
      .toEqual([`${targetName}1`, `${targetName}2`]);
    const frame = runTracerScene({
      schema: 1, name: "Native brush references", boardFiles: [board, target], ambient: [0, 0, 0],
      tick: 0, view: { viewport: [128, 64], camera: [0, 0], include: { shading: false, images: false, sprites: false } },
    }, new Map([
      [board, boardBytes],
      [target, new Uint8Array(await storedBytes(page, folder, target))],
    ]));
    expect(frame.error).toBeNull();
    const actual = new Uint8Array(64 * 32 * 4);
    const expected = new Uint8Array(actual.length);
    for (let y = 0; y < 32; y += 1) {
      const offset = ((anchor[1] * 32 + y) * 128 + anchor[0] * 32) * 4;
      actual.set(frame.pixels.subarray(offset, offset + 64 * 4), y * 64 * 4);
      for (let x = 0; x < 64; x += 1) expected.set(colors[x < 32 ? 0 : 1], (y * 64 + x) * 4);
    }
    expect(actual, `every runner pixel in ${nativeScene}'s stamped footprint`).toEqual(expected);
  };
  const emptyPixel: Rgba = [0, 0, 0, 255];
  await expect(chooser).toHaveValue(tilesetPath);
  await editor.getByRole("button", { name: "Select brush", exact: true }).click();
  const footprint = editor.getByRole("img", { name: "Native region brush footprint 2 by 1", exact: true });
  await expect(footprint).toBeVisible();
  const brushPixel = (x: number) => footprint.evaluate((element, px) => {
    const context = (element as HTMLCanvasElement).getContext("2d");
    if (context === null) throw new Error("Native brush preview has no context.");
    return Array.from(context.getImageData(px, 16, 1, 1).data);
  }, x);
  await expect.poll(() => brushPixel(16)).toEqual(pink);
  await expect.poll(() => brushPixel(48)).toEqual([0, 0, 0, 0]);
  expect(await storedBytes(page, folder, scenePath)).toEqual(text(scene));
  await editor.getByRole("radio", { name: "Native region brush", exact: true }).check();
  await editor.getByRole("button", { name: "Cell 1, 0: base", exact: true }).click();
  await editor.getByRole("button", { name: "Stamp brush", exact: true }).press("Enter");
  await expect(editor.getByRole("button", { name: "Cell 1, 0: tile Tiles/Roof/cell-1-1.tkrtle", exact: true })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Cell 2, 0: tile Tiles/Roof/cell-2-1.tkrtle", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Undo(?:\b|$)/ }).click();
  await expect(editor.getByRole("button", { name: "Cell 1, 0: base", exact: true })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Cell 2, 0: base", exact: true })).toBeVisible();
  expect(await storedBytes(page, folder, tilesetPath)).toEqual(savedTileset);
  expect(await storedBytes(page, folder, derivedPath)).toEqual(savedDerived);
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Redo(?:\b|$)/ }).click();
  await expect(editor.getByRole("button", { name: "Cell 2, 0: tile Tiles/Roof/cell-2-1.tkrtle", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Scene saved and board built\.$/ })).toBeVisible();
  expect(new TextDecoder().decode(new Uint8Array(await storedBytes(page, folder, scenePath)))).toContain("# Keep this board note.");
  await assertRunnerPixels(scenePath, "Tiles/Roof.tst", [1, 0], [pink, emptyPixel]);
  const firstSavedScene = await storedBytes(page, folder, scenePath);
  const firstSavedBoard = await storedBytes(page, folder, "Boards/brush.brd");
  const authorizeStaleBoardOutput = async (boardPath: string, previousBytes: readonly number[]): Promise<void> => {
    const outputReview = page.getByRole("dialog");
    await expect(outputReview).toContainText("Generated outputs need review before regeneration.");
    const outputDetail = await outputReview.locator("p").nth(1).textContent();
    if (outputDetail === null) throw new Error("The generated-board review did not include its detail.");
    const outputRow = /([^ ]+): (create|replace and claim ownership|replace|claim ownership|refresh receipt|reuse)(?: \(([^)]+)\))?; planned ([0-9a-f]{64}); on disk ([0-9a-f]{64}|absent)\./g;
    const reviewedOutputs = [...outputDetail.matchAll(outputRow)];
    expect(outputDetail.replace(outputRow, "").trim()).toBe("");
    const generatedTileset = "Tiles/Roof-remapped.tst";
    expect(reviewedOutputs.map((entry) => entry[1]).sort()).toEqual([boardPath, generatedTileset].sort());
    const reviewedBoard = reviewedOutputs.find((entry) => entry[1] === boardPath);
    const reviewedTileset = reviewedOutputs.find((entry) => entry[1] === generatedTileset);
    if (reviewedBoard === undefined || reviewedTileset === undefined) throw new Error(`The output review omitted a planned destination: ${outputDetail}`);
    expect(reviewedBoard[3]).toBe("stale");
    expect(reviewedBoard[2]).toBe(reviewedBoard[4] === reviewedBoard[5] ? "refresh receipt" : "replace");
    expect(reviewedBoard[5]).toBe(createHash("sha256").update(new Uint8Array(previousBytes)).digest("hex"));
    // While the review is open the tileset may legitimately be absent; read once rather than wait out absence.
    const priorTileset = await readStoredFile(() => page.evaluate(storedReadAttempt, { folderName: folder, path: generatedTileset }), { missingAttempts: 1 });
    expect(reviewedTileset[2]).toBe(priorTileset === null ? "create" : "reuse");
    expect(reviewedTileset[3]).toBeUndefined();
    expect(reviewedTileset[5]).toBe(priorTileset === null ? "absent" : createHash("sha256").update(new Uint8Array(priorTileset)).digest("hex"));
    await outputReview.getByRole("button", { name: "Authorize listed outputs", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Scene saved and board built\.$/ })).toBeVisible();
  };
  await editor.getByRole("button", { name: "Open artwork", exact: true }).click();
  await expect(page.getByRole("tab", { name: derivedPath, exact: true })).toHaveAttribute("aria-selected", "true");
  await openFile(page, secondScenePath);
  await chooser.selectOption(tilesetPath);
  await editor.getByRole("button", { name: "Select brush", exact: true }).press("Enter");
  await expect.poll(() => brushPixel(16)).toEqual(pink);
  await editor.getByRole("radio", { name: "Native region brush", exact: true }).check();
  await editor.getByRole("button", { name: "Cell 0, 1: base", exact: true }).click();
  await editor.getByRole("button", { name: "Stamp brush", exact: true }).press("Enter");
  await expect(editor.getByRole("button", { name: "Cell 1, 1: tile Tiles/Roof/cell-2-1.tkrtle", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /^Scene saved and board built\.$/ })).toBeVisible();
  await assertRunnerPixels(secondScenePath, "Tiles/Roof.tst", [0, 1], [pink, emptyPixel]);
  const secondSavedScene = await storedBytes(page, folder, secondScenePath);
  const secondSavedBoard = await storedBytes(page, folder, "Boards/brush-second.brd");
  await openFile(page, sourcePath);
  await artwork.getByRole("button", { name: "Named regions", exact: true }).click();
  await artwork.getByRole("button", { name: "Select Roof (roof)", exact: true }).click();
  await artwork.getByRole("button", { name: "Edit selected crop", exact: true }).click();
  const crop = artwork.getByRole("group", { name: "roof crop", exact: true }).first();
  await crop.getByLabel("X", { exact: true }).fill("32");
  await crop.getByRole("button", { name: "Apply crop", exact: true }).click();
  const canvasSize = artwork.getByRole("group", { name: "Canvas size", exact: true });
  await canvasSize.getByRole("spinbutton", { name: "Canvas width", exact: true }).fill("128");
  await canvasSize.getByRole("spinbutton", { name: "Canvas height", exact: true }).fill("64");
  await canvasSize.getByRole("button", { name: "Grow canvas", exact: true }).press("Enter");
  await expect(artwork.locator('svg[aria-label="Region map"]')).toHaveAttribute("viewBox", "0 0 128 64");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(page.getByRole("tab", { name: sourcePath, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(artwork.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
  const grownSource = await storedBytes(page, folder, sourcePath);
  const grown = artworkSourceCodec.read(new Uint8Array(grownSource), sourcePath);
  if (!grown.ok) throw new Error("The saved grown artwork source must decode.");
  expect(grown.value.artwork.canvas).toEqual([128, 64]);
  expect(grown.value.artwork.frames.find((frame) => frame.id === "still")?.regions.find((region) => region.region === "roof")?.rect).toEqual([32, 0, 64, 32]);
  const originalPalette = readNativeTileset(new TextDecoder().decode(new Uint8Array(savedTileset)));
  if (!originalPalette.ok) throw new Error("Created native brush palette did not decode.");
  const reboundPalette = writeNativeTileset({
    ...originalPalette.tileset,
    tiles: [...originalPalette.tileset.tiles].reverse(),
    outputBinding: { ...originalPalette.tileset.outputBinding, target: "Tiles/Roof-remapped.tst" },
  });
  if (!reboundPalette.ok) throw new Error("Could not encode the reordered native brush palette.");
  await writeProjectFile(page, folder, tilesetPath, text(reboundPalette.text));
  await page.reload();
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, sourcePath);
  await artwork.getByRole("button", { name: "Named regions", exact: true }).click();
  await artwork.getByRole("button", { name: "Select Roof (roof)", exact: true }).click();
  await expect(artwork.locator('svg[aria-label="Region map"]')).toHaveAttribute("viewBox", "0 0 128 64");
  expect(await storedBytes(page, folder, sourcePath)).toEqual(grownSource);
  await expect.poll(() => cropPreview.evaluate((element) => {
    const context = (element as HTMLCanvasElement).getContext("2d");
    if (context === null) throw new Error("The reopened crop has no pixel surface.");
    return [16, 48].map((x) => Array.from(context.getImageData(x, 16, 1, 1).data));
  })).toEqual([[0, 0, 0, 0], blue]);
  await openFile(page, scenePath);
  await chooser.selectOption(tilesetPath);
  await editor.getByRole("button", { name: "Select brush", exact: true }).click();
  await expect.poll(() => brushPixel(16)).toEqual([0, 0, 0, 0]);
  await expect.poll(() => brushPixel(48)).toEqual(blue);
  await expect(editor.getByRole("button", { name: "Cell 2, 0: tile Tiles/Roof/cell-2-1.tkrtle", exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "Preview build", exact: true }).click();
  const compiled = editor.getByRole("img", { name: "Compiled scene preview", exact: true });
  await expect.poll(() => compiled.evaluate((element) => {
    const context = (element as HTMLCanvasElement).getContext("2d", { willReadFrequently: true });
    if (context === null) throw new Error("The stamped scene preview has no context.");
    return Array.from(context.getImageData(80, 16, 1, 1).data);
  })).toEqual(blue);
  expect(await storedBytes(page, folder, tilesetPath)).toEqual(text(reboundPalette.text));
  expect(await storedBytes(page, folder, derivedPath)).toEqual(savedDerived);
  expect(await storedBytes(page, folder, pngPath)).toEqual(pixels);
  await testInfo.attach("native-brush-scene-reopened", { body: await page.screenshot({ path: testInfo.outputPath("native-brush-scene-reopened.png") }), contentType: "image/png" });
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await authorizeStaleBoardOutput("Boards/brush.brd", firstSavedBoard);
  await assertRunnerPixels(scenePath, "Tiles/Roof-remapped.tst", [1, 0], [emptyPixel, blue]);
  expect(await storedBytes(page, folder, scenePath)).toEqual(firstSavedScene);
  const beforeNewStamp = await storedBytes(page, folder, "Boards/brush.brd");
  await editor.getByRole("radio", { name: "Native region brush", exact: true }).check();
  await editor.getByRole("button", { name: "Cell 0, 1: base", exact: true }).click();
  await editor.getByRole("button", { name: "Stamp brush", exact: true }).press("Enter");
  await expect(editor.getByRole("button", { name: "Cell 0, 1: tile Tiles/Roof/cell-1-1.tkrtle", exact: true })).toBeVisible();
  await expect(editor.getByRole("button", { name: "Cell 1, 1: tile Tiles/Roof/cell-2-1.tkrtle", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await authorizeStaleBoardOutput("Boards/brush.brd", beforeNewStamp);
  await expect.poll(() => storedBytes(page, folder, "Boards/brush.brd")).not.toEqual(beforeNewStamp);
  const newlyStamped = readNativeScene(new TextDecoder().decode(new Uint8Array(await storedBytes(page, folder, scenePath))));
  if (!newlyStamped.ok) throw new Error("The freshly stamped native scene must decode.");
  expect(newlyStamped.scene.tileOverrides?.filter(({ cell }) => cell[1] === 1).map(({ cell, tile }) => ({ cell, tile: tile.tile }))).toEqual([
    { cell: [0, 1], tile: "Tiles/Roof/cell-1-1.tkrtle" }, { cell: [1, 1], tile: "Tiles/Roof/cell-2-1.tkrtle" },
  ]);
  await assertRunnerPixels(scenePath, "Tiles/Roof-remapped.tst", [0, 1], [emptyPixel, blue]);
  await openFile(page, secondScenePath);
  await chooser.selectOption(tilesetPath);
  await editor.getByRole("button", { name: "Select brush", exact: true }).press("Enter");
  await expect.poll(() => brushPixel(48)).toEqual(blue);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await authorizeStaleBoardOutput("Boards/brush-second.brd", secondSavedBoard);
  await assertRunnerPixels(secondScenePath, "Tiles/Roof-remapped.tst", [0, 1], [emptyPixel, blue]);
  expect(await storedBytes(page, folder, secondScenePath)).toEqual(secondSavedScene);
  await editor.getByRole("button", { name: "Play", exact: true }).press("Enter");
  const player = page.frameLocator('iframe[title="Running game"]');
  await expect(player.locator("#screen")).toBeVisible();
  await expect.poll(() => player.locator("#screen").evaluate(() => {
    const session = Reflect.get(window, "__session") as { boardKey(): string | null; engine?: { drawList(): { commands: readonly { kind: string; source?: { asset?: string; tile?: number } }[] } } } | undefined;
    return {
      board: session?.boardKey(),
      slots: session?.engine?.drawList().commands.flatMap(({ kind, source: sample }) =>
        kind === "blit" && sample?.asset?.endsWith("/roof-remapped.tst") && typeof sample.tile === "number" ? [sample.tile] : []),
    };
  }), { timeout: 10_000 }).toEqual({ board: "boards/brush-second.brd", slots: expect.arrayContaining([1, 2]) });
  await page.getByLabel("Current run").getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
  await assertCleanSurface(page, errors, testInfo);
});

interface NativePixelFixtureOptions {
  readonly path?: string;
  readonly width?: number;
  readonly height?: number;
  readonly region?: readonly [number, number, number, number];
  readonly ink?: (x: number, y: number) => Rgba;
}
function nativePixelFixture(options: NativePixelFixtureOptions = {}): { readonly files: InputFile[]; readonly path: string; readonly pixels: ReadonlyMap<string, number[]> } {
  const path = options.path ?? "Art/pixels.tkrart";
  const width = options.width ?? 4;
  const height = options.height ?? 4;
  const region = options.region ?? [1, 1, 2, 2];
  const pixels = new Map<string, number[]>();
  const payload = (paint: (x: number, y: number) => Rgba): string => {
    const bytes = proofPng(width, height, paint);
    const key = `.tkr-artwork-pixels/${createHash("sha256").update(new Uint8Array(bytes)).digest("hex")}.png`;
    pixels.set(key, bytes);
    return key;
  };
  const ink = payload(options.ink ?? (() => [240, 20, 30, 255]));
  const light = payload(() => [49, 192, 152, 255]);
  const source = [
    "contract: artwork-source", "version: 1.0.0-pre.1", `canvas: [${width}, ${height}]`,
    "layers:", "  - {id: ink, name: Ink, visible: true, opacity: 255}", "  - {id: light, name: Light, visible: true, opacity: 0}",
    "regions:", "  - {id: context, name: Context}", "frames:", "  - id: still", "    name: Still", "    durationMs: 120",
    "    cels:", `      - {layer: ink, png: ${ink}, offset: [0, 0]}`, `      - {layer: light, png: ${light}, offset: [0, 0]}`,
    "    regions:", `      - {region: context, rect: [${region.join(", ")}]}`, "    recipe: null", "    overrides: []", "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  return {
    path, pixels,
    files: [
      { path: "Main/example.gam", bytes: mainBytes },
      { path, bytes: Array.from(new TextEncoder().encode(source)) },
      ...[...pixels].map(([path, bytes]) => ({ path, bytes })),
    ],
  };
}

function nativePixelTwoFrameFixture(): { readonly files: InputFile[]; readonly path: string } {
  const path = "Art/pixels-two.tkrart";
  const payload = (rgba: Rgba): { readonly key: string; readonly bytes: number[] } => {
    const bytes = proofPng(4, 4, () => rgba);
    return { key: `.tkr-artwork-pixels/${createHash("sha256").update(new Uint8Array(bytes)).digest("hex")}.png`, bytes };
  };
  const red = payload([240, 20, 30, 255]);
  const green = payload([49, 192, 152, 255]);
  const source = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [4, 4]",
    "layers:", "  - {id: ink, name: Ink, visible: true, opacity: 255}",
    "regions:", "  - {id: context, name: Context}", "frames:",
    "  - id: still", "    name: Still", "    durationMs: 120", "    cels:",
    `      - {layer: ink, png: ${red.key}, offset: [0, 0]}`,
    "    regions:", "      - {region: context, rect: [1, 1, 2, 2]}", "    recipe: null", "    overrides: []",
    "  - id: later", "    name: Later", "    durationMs: 120", "    cels:",
    `      - {layer: ink, png: ${green.key}, offset: [0, 0]}`,
    "    regions:", "      - {region: context, rect: [0, 0, 3, 1]}", "    recipe: null", "    overrides: []",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  return {
    path,
    files: [
      { path: "Main/example.gam", bytes: mainBytes },
      { path, bytes: Array.from(new TextEncoder().encode(source)) },
      { path: red.key, bytes: red.bytes },
      { path: green.key, bytes: green.bytes },
    ],
  };
}
async function installDigestGate(page: Page): Promise<void> {
  await page.evaluate(() => {
    type Gate = { armed: boolean; entered: boolean; release: () => void };
    const gate: Gate = { armed: false, entered: false, release: () => undefined };
    const subtle = crypto.subtle;
    const original = subtle.digest.bind(subtle);
    Object.defineProperty(window, "__nativeArtworkDigestGate", { configurable: true, value: gate });
    Object.defineProperty(subtle, "digest", {
      configurable: true,
      value: (algorithm: AlgorithmIdentifier, data: BufferSource): Promise<ArrayBuffer> => {
        if (!gate.armed || gate.entered) return original(algorithm, data);
        gate.entered = true;
        let resolve!: (value: ArrayBuffer) => void;
        let reject!: (reason: unknown) => void;
        const promise = new Promise<ArrayBuffer>((done, fail) => { resolve = done; reject = fail; });
        gate.release = () => {
          gate.armed = false;
          original(algorithm, data).then(resolve, reject);
        };
        return promise;
      },
    });
  });
}
async function armDigestGate(page: Page): Promise<void> {
  await page.evaluate(() => {
    const gate = (window as Window & { __nativeArtworkDigestGate?: { armed: boolean } }).__nativeArtworkDigestGate;
    if (gate === undefined) throw new Error("The test digest gate was not installed.");
    gate.armed = true;
  });
}
async function digestGateEntered(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as Window & { __nativeArtworkDigestGate?: { entered: boolean } }).__nativeArtworkDigestGate?.entered ?? false);
}
async function releaseDigestGate(page: Page): Promise<void> {
  await page.evaluate(() => (window as Window & { __nativeArtworkDigestGate?: { release: () => void } }).__nativeArtworkDigestGate?.release());
}

async function pixelPosition(page: Page, canvas: Locator, x: number, y: number, size: PixelSize = 4, shift = false): Promise<void> {
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("The native pixel canvas has no bounds");
  const [columns, rows] = typeof size === "number" ? [size, size] : size;
  if (shift) await page.keyboard.down("Shift");
  try {
    await page.mouse.click(box.x + (x + 0.5) * box.width / columns, box.y + (y + 0.5) * box.height / rows);
  } finally {
    if (shift) await page.keyboard.up("Shift");
  }
}

async function pixelStroke(page: Page, canvas: Locator, start: readonly [number, number], end: readonly [number, number], size = 4): Promise<void> {
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("The native pixel canvas has no bounds");
  const point = ([x, y]: readonly [number, number]) => [box.x + (x + 0.5) * box.width / size, box.y + (y + 0.5) * box.height / size] as const;
  const [x, y] = point(start);
  const [endX, endY] = point(end);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(endX, endY);
  await page.mouse.up();
}

test("browser pixel acceptance survives a mode switch during real PNG dependency hashing", async ({ page }, testInfo) => {
  // Permanent fast-test exception (#2322): hold the real browser PNG digest through a mode switch and Save refusal.
  // The browser crypto, document history and OPFS boundaries require this integration journey; bound it to 20s.
  page.setDefaultTimeout(10_000);
  test.setTimeout(20_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  const folder = await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await expect(canvas).toBeVisible();
  await expect(pixels.locator(".tkr-artwork-pixel-region-context")).toHaveCount(1);
  await pixels.getByRole("combobox", { name: "Layer", exact: true }).selectOption("ink");
  await pixels.getByLabel("Color").fill("#31c098");
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  await installDigestGate(page);
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("The native pixel canvas has no bounds");
  await page.mouse.move(box.x + box.width / 8, box.y + box.height / 8);
  await page.mouse.down();
  await armDigestGate(page);
  await page.mouse.up();
  try {
    await expect.poll(() => digestGateEntered(page)).toBe(true);
    await editor.getByRole("button", { name: "Named regions", exact: true }).click();
    await expect(pixels).toHaveCount(1);
    await expect(pixels).toBeHidden();
    await expect(editor.locator(".tkr-artwork-region-map")).toHaveAttribute("data-preview", "loading");
    await page.screenshot({ path: testInfo.outputPath("native-pixel-ack-held-while-regions.png") });
  } finally {
    await releaseDigestGate(page);
  }
  const mapCanvas = editor.locator("[data-artwork-pixels]");
  await expect.poll(() => canvasPixel(page, mapCanvas, 0, 0)).toEqual([49, 192, 152, 255]);
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeDisabled();
  await expect(editor.getByRole("status").filter({ hasText: "Native pixel edits cannot be saved" })).toBeVisible();
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes`, exact: true })).toBeVisible();
  expect(await storedBytes(page, folder, fixture.path)).toEqual(fixture.files.find(file => file.path === fixture.path)?.bytes);
  await editor.getByRole("button", { name: "Pixels", exact: true }).click();
  const refreshedCanvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await expectPixel(page, refreshedCanvas, 0, 0, [49, 192, 152, 255], 4);
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill("Undo");
  await page.getByRole("option").filter({ has: page.getByText("Undo", { exact: true }) }).click();
  await expectPixel(page, refreshedCanvas, 0, 0, [240, 20, 30, 255], 4);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel authoring accepts, refuses, scopes, clears and undoes real cel edits", async ({ page }, testInfo) => {
  // Permanent fast-test exception (#2322): accepted pixels, shared Undo and byte-preserving Save refusal must agree
  // across the rendered canvas, document history and OPFS. Bound the journey to 30s.
  test.setTimeout(30_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  const folder = await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  const effectPreview = pixels.locator(".tkr-artwork-pixel-effect-preview");
  const controls = pixels.locator(".tkr-artwork-pixel-controls").first();
  await expect(canvas).toBeVisible();
  await expect(page.getByRole("region", { name: "Tileset browser", exact: true })).toHaveCount(0);
  await expect(editor.getByRole("button", { name: "Named regions", exact: true })).toHaveAttribute("aria-pressed", "false");
  const regionOutline = pixels.locator(".tkr-artwork-pixel-region-context");
  await expect(regionOutline).toHaveCount(1);
  await expect(regionOutline).toHaveAttribute("x", "1");
  await expect(regionOutline).toHaveAttribute("y", "1");
  await expect(regionOutline).toHaveAttribute("width", "2");
  await expect(regionOutline).toHaveAttribute("height", "2");
  const canvasBounds = await canvas.boundingBox();
  const overlayBounds = await pixels.locator(".tkr-artwork-pixel-overlay").boundingBox();
  expect(canvasBounds).not.toBeNull();
  expect(overlayBounds).not.toBeNull();
  expect(overlayBounds!.x).toBeCloseTo(canvasBounds!.x, 1);
  expect(overlayBounds!.y).toBeCloseTo(canvasBounds!.y, 1);
  expect(overlayBounds!.width).toBeCloseTo(canvasBounds!.width, 1);
  expect(overlayBounds!.height).toBeCloseTo(canvasBounds!.height, 1);
  await editor.getByRole("button", { name: "Pixels", exact: true }).focus();
  await expect(editor.getByRole("button", { name: "Pixels", exact: true })).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("native-pixel-wide.png") });

  const layer = pixels.getByRole("combobox", { name: "Layer", exact: true });
  const projection = pixels.getByRole("combobox", { name: "Projection", exact: true });
  await layer.selectOption("light");
  await projection.selectOption("composite");
  await expectPixel(page, canvas, 0, 0, [240, 20, 30, 255], 4);
  await pixels.getByRole("button", { name: "Sample", exact: true }).click();
  await pixelPosition(page, canvas, 0, 0);
  await expect(pixels.getByLabel("Color")).toHaveValue("#31c098");

  await layer.selectOption("ink");
  await projection.selectOption("cel");
  await pixels.getByLabel("Color").fill("#31c098");
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  await pixelStroke(page, canvas, [0, 0], [1, 0]);
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeDisabled();
  await expect(editor.locator(".tkr-artwork-region-map")).toHaveAttribute("data-preview", "ready");
  await editor.getByRole("button", { name: "Pixels", exact: true }).click();
  await expectPixel(page, canvas, 0, 0, [49, 192, 152, 255], 4);
  await expectPixel(page, canvas, 1, 0, [49, 192, 152, 255], 4);
  await expectPixel(page, canvas, 2, 0, [240, 20, 30, 255], 4);

  await controls.getByLabel("Width").fill("0");
  await pixels.getByRole("button", { name: "Clear scope", exact: true }).click();
  await expect(pixels.locator(".tkr-artwork-pixel-status")).toContainText(/scope.*invalid/);
  await expectPixel(page, canvas, 0, 0, [49, 192, 152, 255], 4);

  await controls.getByLabel("Width").fill("4");
  await controls.getByLabel("Scope").selectOption("cells");
  await pixelPosition(page, canvas, 0, 0, 4, true);
  await pixelPosition(page, canvas, 3, 3, 4, true);
  await expect(pixels.locator(".tkr-artwork-pixel-selection")).toHaveCount(2);
  await expectPixel(page, canvas, 3, 3, [240, 20, 30, 255], 4);
  await pixels.getByRole("button", { name: "Clear scope", exact: true }).click();
  await expectPixel(page, canvas, 0, 0, [0, 0, 0, 0], 4);
  await expectPixel(page, canvas, 3, 3, [0, 0, 0, 0], 4);
  await expectPixel(page, canvas, 1, 0, [49, 192, 152, 255], 4);

  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill("Undo");
  await page.getByRole("option").filter({ has: page.getByText("Undo", { exact: true }) }).click();
  await expect(search).toBeHidden();
  await expectPixel(page, canvas, 0, 0, [49, 192, 152, 255], 4);
  await expectPixel(page, canvas, 3, 3, [240, 20, 30, 255], 4);
  await pixelPosition(page, canvas, 0, 0, 4, true);
  await pixelPosition(page, canvas, 3, 3, 4, true);
  await expect(pixels.locator(".tkr-artwork-pixel-selection")).toHaveCount(0);
  await pixels.getByRole("button", { name: "Clear scope", exact: true }).click();
  await expect(pixels.locator(".tkr-artwork-pixel-status")).not.toHaveText("");
  await expectPixel(page, canvas, 0, 0, [49, 192, 152, 255], 4);
  await expectPixel(page, canvas, 3, 3, [240, 20, 30, 255], 4);

  await controls.getByLabel("Scope").selectOption("rectangle");
  await controls.getByLabel("Width").fill("2");
  await controls.getByLabel("Height").fill("2");
  await controls.getByLabel("Color").fill("#31c098");
  await pixelPosition(page, canvas, 0, 0);
  await controls.getByLabel("Color").fill("#20b0e0");
  await pixelPosition(page, canvas, 1, 0);
  await pixels.locator(".tkr-artwork-pixel-advanced").filter({ has: page.getByText("Transforms and scrolling", { exact: true }) }).locator("summary").click();
  await pixels.getByRole("button", { name: "Mirror Horizontally", exact: true }).click();
  await expectPixel(page, canvas, 0, 0, [32, 176, 224, 255], 4);
  await expectPixel(page, canvas, 1, 0, [49, 192, 152, 255], 4);
  await expectPixel(page, canvas, 2, 0, [240, 20, 30, 255], 4);
  const beforeQuarterTurn = await canvasPixel(page, canvas, 0, 0, 4);
  await pixels.getByRole("button", { name: "Rotate 90° Clockwise", exact: true }).click();
  await expect(pixels.locator(".tkr-artwork-pixel-transform-destination")).toBeVisible();
  await expect(pixels.getByRole("button", { name: "Apply quarter-turn", exact: true })).toBeEnabled();
  expect(await canvasPixel(page, canvas, 0, 0, 4)).toEqual(beforeQuarterTurn);
  await pixels.getByRole("button", { name: "Apply quarter-turn", exact: true }).click();
  await expect.poll(() => canvasPixel(page, canvas, 0, 0, 4)).not.toEqual(beforeQuarterTurn);

  await pixels.locator(".tkr-artwork-pixel-advanced").filter({ has: page.getByText("Effects", { exact: true }) }).locator("summary").click();
  await pixels.getByRole("combobox", { name: "Effect", exact: true }).selectOption("grayscale");
  const beforeEffect = await canvasPixel(page, canvas, 0, 0, 4);
  await pixels.getByRole("button", { name: "Preview Effect", exact: true }).click();
  await expect(effectPreview).toBeVisible();
  await expectPixel(page, canvas, 2, 0, [240, 20, 30, 255], 4);
  expect(await canvasPixel(page, canvas, 0, 0, 4)).toEqual(beforeEffect);
  await pixels.getByRole("button", { name: "Cancel Effect Preview", exact: true }).click();
  await expect(effectPreview).toHaveCount(0);
  await expectPixel(page, canvas, 2, 0, [240, 20, 30, 255], 4);
  expect(await canvasPixel(page, canvas, 0, 0, 4)).toEqual(beforeEffect);
  await pixels.getByRole("button", { name: "Preview Effect", exact: true }).click();
  await expect(effectPreview).toBeVisible();
  await pixels.getByRole("button", { name: "Apply Effect", exact: true }).click();
  await expect.poll(() => canvasPixel(page, canvas, 0, 0, 4)).not.toEqual(beforeEffect);
  const gray = await canvasPixel(page, canvas, 0, 0, 4);
  expect(gray[0]).toBe(gray[1]);
  expect(gray[1]).toBe(gray[2]);
  expect(gray[3]).toBe(255);
  await expectPixel(page, canvas, 2, 0, [240, 20, 30, 255], 4);
  await expect(layer.locator("option").filter({ hasText: "Effect original" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeDisabled();
  await expect(editor.getByRole("status").filter({ hasText: "Native pixel edits cannot be saved" })).toBeVisible();
  const savedSource = await storedBytes(page, folder, fixture.path);
  expect(savedSource).toEqual(fixture.files.find(file => file.path === fixture.path)?.bytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel editor keeps the canvas first at 560px and registers keyboard commands", async ({ page }, testInfo) => {
  // Permanent fast-test exception (#2322): real keyboard commands and responsive canvas geometry require a browser.
  // Bound the wide-to-560px journey to 20s; pure pixel semantics are covered by sub-second model tests.
  test.setTimeout(20_000);
  // Issue #4292: the numeric gesture honors the entered endpoint and leaves the next pixel untouched.
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  await page.setViewportSize({ width: 1280, height: 900 });
  await editor.getByRole("button", { name: "Pencil", exact: true }).focus();
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill("Eraser");
  await page.getByRole("option").filter({ has: page.getByText("Eraser", { exact: true }) }).click();
  await expect(search).toBeHidden();
  await expect(editor.getByRole("button", { name: "Eraser", exact: true })).toHaveAttribute("aria-pressed", "true");
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await expectPixel(page, canvas, 0, 0, [240, 20, 30, 255], 4);
  const applyAtOrigin = pixels.getByRole("button", { name: "Use selected tool at scope origin", exact: true });
  await applyAtOrigin.focus();
  await page.keyboard.press("Enter");
  await expectPixel(page, canvas, 0, 0, [0, 0, 0, 0], 4);
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  await pixels.getByLabel("Color").fill("#112233");
  await pixels.getByText("Keyboard gesture", { exact: true }).click();
  await pixels.getByLabel("Endpoint X").fill("2");
  await pixels.getByLabel("Endpoint Y").fill("2");
  await pixels.getByRole("button", { name: "Begin Numeric Gesture", exact: true }).click();
  await pixels.getByRole("button", { name: "Update Numeric Gesture", exact: true }).click();
  await pixels.getByRole("button", { name: "Finish Numeric Gesture", exact: true }).click();
  await expectPixel(page, canvas, 2, 2, [17, 34, 51, 255], 4);
  // Begin honored the entered endpoint, so the next diagonal pixel stays untouched.
  await expectPixel(page, canvas, 3, 3, [240, 20, 30, 255], 4);
  await page.getByRole("button", { name: "Collapse left sidebar", exact: true }).click();
  await page.setViewportSize({ width: 560, height: 900 });
  const canvasBox = await pixels.locator(".tkr-artwork-pixel-canvas-wrap").boundingBox();
  const controlsBox = await pixels.locator(".tkr-artwork-pixel-controls").first().boundingBox();
  if (canvasBox === null || controlsBox === null) throw new Error("The compact native pixel stage and controls must render.");
  expect(controlsBox.y).toBeGreaterThanOrEqual(canvasBox.y + canvasBox.height);
  await expect.poll(() => pixels.evaluate(element => element.clientWidth <= 560 && element.scrollWidth <= element.clientWidth)).toBe(true);
  await editor.getByRole("heading", { name: "Native artwork source", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("native-pixel-560.png"), fullPage: true });
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel pencil crosses the x31/x32 seam as one edit and one Undo", async ({ page }, testInfo) => {
  // Native seam proof (#2322): a 64x2 source stores distinct pixels on each side of the legacy 32-pixel boundary.
  // Permanent fast-test exception: the real scaled canvas and accepted edit share one browser life. Bound to 15s.
  test.setTimeout(15_000);
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture({
    path: "Art/seam.tkrart", width: 64, height: 2, region: [0, 0, 64, 2],
    ink: (x) => x < 32 ? pink : blue,
  });
  await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  await pixels.getByRole("combobox", { name: "Layer", exact: true }).selectOption("ink");
  await pixels.getByLabel("Color").fill("#31c098");
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("The native pixel canvas has no bounds");
  const at = (x: number, y: number) => ({ x: box.x + (x + 0.5) * box.width / 64, y: box.y + (y + 0.5) * box.height / 2 });
  const left = at(31, 0);
  const right = at(32, 0);
  await page.mouse.move(left.x, left.y);
  await page.mouse.down();
  await page.mouse.move(right.x, right.y);
  await page.mouse.up();
  await expectPixel(page, canvas, 31, 0, [49, 192, 152, 255], [64, 2]);
  await expectPixel(page, canvas, 32, 0, [49, 192, 152, 255], [64, 2]);
  await expectPixel(page, canvas, 30, 0, pink, [64, 2]);
  await expectPixel(page, canvas, 33, 0, blue, [64, 2]);
  await expectPixel(page, canvas, 31, 1, pink, [64, 2]);
  await expectPixel(page, canvas, 32, 1, blue, [64, 2]);
  await runWorkbenchCommand(page, "Undo");
  await expectPixel(page, canvas, 31, 0, pink, [64, 2]);
  await expectPixel(page, canvas, 32, 0, blue, [64, 2]);
  await runWorkbenchCommand(page, "Redo");
  await expectPixel(page, canvas, 31, 0, [49, 192, 152, 255], [64, 2]);
  await expectPixel(page, canvas, 32, 0, [49, 192, 152, 255], [64, 2]);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser artwork seam preview repeats exact pixels and preserves clean dirty and redo state", async ({ page }, testInfo) => {
  // Permanent fast-test exception (#2322): verifies real canvas pixels, command focus and document history.
  // A component-only test cannot prove the host preserves Redo. Bound to 20s.
  test.setTimeout(20_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture({ ink: x => x < 2 ? pink : blue });
  const files = fixture.files.map(file => file.path !== fixture.path ? file : {
    ...file,
    bytes: Array.from(new TextEncoder().encode(new TextDecoder().decode(new Uint8Array(file.bytes))
      .replace("  - {id: context, name: Context}", "  - {id: context, name: Context}\n  - {id: edge, name: Edge}")
      .replace("      - {region: context, rect: [1, 1, 2, 2]}", "      - {region: context, rect: [1, 1, 2, 2]}\n      - {region: edge, rect: [2, 0, 1, 3]}"))),
  });
  const folder = await installProject(page, files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const pixels = page.locator(".tkr-artwork-pixel-editor");
  const controls = pixels.locator(".tkr-artwork-pixel-controls").first();
  await controls.getByLabel("X", { exact: true }).fill("0");
  await controls.getByLabel("Y", { exact: true }).fill("0");
  await controls.getByLabel("Width", { exact: true }).fill("2");
  await controls.getByLabel("Height", { exact: true }).fill("2");
  const seam = pixels.getByRole("region", { name: "Repeat and neighbor preview" });
  const repeated = seam.locator("canvas");
  await expectPixel(page, repeated, 0, 0, pink, [18, 18]);
  await expectPixel(page, repeated, 12, 6, pink, [18, 18]);
  await seam.getByRole("button", { name: "Source neighbors", exact: true }).click();
  await expectPixel(page, repeated, 0, 0, [0, 0, 0, 0], [18, 18]);
  await expectPixel(page, repeated, 6, 6, pink, [18, 18]);
  await expectPixel(page, repeated, 12, 6, blue, [18, 18]);
  await expect(page.getByRole("tab", { name: fixture.path, exact: true })).toBeVisible();
  await pixels.getByRole("combobox", { name: "Layer", exact: true }).selectOption("ink");
  await pixels.getByLabel("Color").fill("#31c098");
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await canvas.scrollIntoViewIfNeeded();
  await pixelPosition(page, canvas, 0, 0);
  await expectPixel(page, repeated, 6, 6, [49, 192, 152, 255], [18, 18]);
  await seam.getByRole("button", { name: "Repeat", exact: true }).click();
  await expectPixel(page, repeated, 0, 0, [49, 192, 152, 255], [18, 18]);
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes`, exact: true })).toBeVisible();
  await runWorkbenchCommand(page, "Undo");
  await expectPixel(page, repeated, 0, 0, pink, [18, 18]);
  await seam.getByRole("button", { name: "Source neighbors", exact: true }).click();
  await seam.getByRole("button", { name: "Repeat", exact: true }).click();
  await runWorkbenchCommand(page, "Redo");
  await expectPixel(page, repeated, 0, 0, [49, 192, 152, 255], [18, 18]);
  await controls.getByLabel("X", { exact: true }).fill("1");
  await controls.getByLabel("Y", { exact: true }).fill("1");
  await expectPixel(page, repeated, 0, 0, pink, [18, 18]);
  await expectPixel(page, repeated, 3, 0, blue, [18, 18]);
  await runWorkbenchCommand(page, "Source neighbors");
  await expectPixel(page, repeated, 0, 6, [0, 0, 0, 0], [18, 18]);
  await expectPixel(page, repeated, 3, 6, pink, [18, 18]);
  await expectPixel(page, repeated, 12, 6, blue, [18, 18]);
  await runWorkbenchCommand(page, "Repeat");
  await expectPixel(page, repeated, 0, 0, pink, [18, 18]);
  expect(await storedBytes(page, folder, fixture.path)).toEqual(files.find(file => file.path === fixture.path)?.bytes);
  await seam.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("artwork-repeat-wide.png"), fullPage: true });
  await page.setViewportSize({ width: 560, height: 1000 });
  await seam.scrollIntoViewIfNeeded();
  await expect.poll(() => seam.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("artwork-repeat-compact.png"), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
  const editor = page.getByRole("main", { name: "Native artwork source" });
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  const regionSeam = editor.locator(".tkr-artwork-region-map").getByRole("region", { name: "Repeat and neighbor preview" });
  const regionPixels = regionSeam.locator("canvas");
  await expectPixel(page, regionPixels, 0, 0, pink, [18, 18]);
  await expectPixel(page, regionPixels, 3, 0, blue, [18, 18]);
  await runWorkbenchCommand(page, "Source neighbors");
  await expectPixel(page, regionPixels, 0, 0, [0, 0, 0, 0], [18, 18]);
  await expectPixel(page, regionPixels, 3, 3, [49, 192, 152, 255], [18, 18]);
  await expectPixel(page, regionPixels, 6, 6, pink, [18, 18]);
  await runWorkbenchCommand(page, "Repeat");
  await expectPixel(page, regionPixels, 0, 0, pink, [18, 18]);
  await editor.getByRole("button", { name: "Select Edge (edge)", exact: true }).click();
  await expect.poll(() => regionPixels.evaluate(element => {
    const preview = element as HTMLCanvasElement;
    return [preview.width, preview.height];
  })).toEqual([9, 27]);
  await expectPixel(page, regionPixels, 0, 0, blue, [9, 27]);
  await runWorkbenchCommand(page, "Source neighbors");
  await expectPixel(page, regionPixels, 0, 0, [0, 0, 0, 0], [9, 27]);
  await expectPixel(page, regionPixels, 0, 9, pink, [9, 27]);
  await expectPixel(page, regionPixels, 3, 9, blue, [9, 27]);
  await editor.getByRole("button", { name: "Select Context (context)", exact: true }).click();
  await runWorkbenchCommand(page, "Repeat");
  await expectPixel(page, regionPixels, 0, 0, pink, [18, 18]);
  await regionSeam.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("artwork-region-repeat-wide.png"), fullPage: true });
  await page.setViewportSize({ width: 560, height: 1000 });
  await regionSeam.scrollIntoViewIfNeeded();
  await expect.poll(() => regionSeam.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("artwork-region-repeat-compact.png"), fullPage: true });
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel split panes share one accepted edit and its Undo and Redo", async ({ page }, testInfo) => {
  // Issue #4296: the real workbench split opens a native artwork document and both views share its history.
  // Permanent fast-test exception (#2322): the real workbench split, two mounted native views and the shared
  // document history cross browser and workbench boundaries. Bound this journey to 20s.
  test.setTimeout(20_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const primary = page.locator(".tkr-editor-slot-primary");
  const split = page.locator(".tkr-editor-slot-split");
  await expect(primary.locator(".tkr-artwork-pixel-editor")).toBeVisible();
  await page.locator('[data-command="browser.splitView"]').click();
  await expect(split.locator(".tkr-artwork-pixel-editor")).toBeVisible();
  const first = primary.locator(".tkr-artwork-pixel-editor");
  const second = split.locator(".tkr-artwork-pixel-editor");
  const firstCanvas = first.locator(".tkr-artwork-pixel-canvas");
  const secondCanvas = second.locator(".tkr-artwork-pixel-canvas");
  await expect(firstCanvas).toBeVisible();
  await expect(secondCanvas).toBeVisible();
  await first.getByRole("combobox", { name: "Layer", exact: true }).selectOption("ink");
  await first.getByLabel("Color").fill("#31c098");
  await first.getByRole("button", { name: "Pencil", exact: true }).click();
  const controls = first.locator(".tkr-artwork-pixel-controls").first();
  await controls.getByLabel("X", { exact: true }).fill("2");
  await controls.getByLabel("Y", { exact: true }).fill("2");
  await controls.getByLabel("Width", { exact: true }).fill("1");
  await controls.getByLabel("Height", { exact: true }).fill("1");
  await pixelPosition(page, firstCanvas, 2, 2);
  await expectPixel(page, firstCanvas, 2, 2, [49, 192, 152, 255], 4);
  await expectPixel(page, secondCanvas, 2, 2, [49, 192, 152, 255], 4);
  await expectPixel(page, firstCanvas, 0, 0, [240, 20, 30, 255], 4);
  await expectPixel(page, secondCanvas, 0, 0, [240, 20, 30, 255], 4);
  // The second view edits nothing: a command run while it owns focus targets the same shared document.
  await secondCanvas.focus();
  await expect(split).toHaveAttribute("data-active-editor-pane", "true");
  await runWorkbenchCommand(page, "Undo");
  await expectPixel(page, firstCanvas, 2, 2, [240, 20, 30, 255], 4);
  await expectPixel(page, secondCanvas, 2, 2, [240, 20, 30, 255], 4);
  await firstCanvas.focus();
  await expect(primary).toHaveAttribute("data-active-editor-pane", "true");
  await runWorkbenchCommand(page, "Redo");
  await expectPixel(page, firstCanvas, 2, 2, [49, 192, 152, 255], 4);
  await expectPixel(page, secondCanvas, 2, 2, [49, 192, 152, 255], 4);
  await expectPixel(page, secondCanvas, 3, 3, [240, 20, 30, 255], 4);
  // Closing the second view is a real unmount; reopening it mounts a fresh view over the same accepted edit.
  await page.locator('[data-command="browser.closeSplitView"]').click();
  await expect(split.locator(".tkr-artwork-pixel-editor")).toHaveCount(0);
  await expectPixel(page, firstCanvas, 2, 2, [49, 192, 152, 255], 4);
  await page.locator('[data-command="browser.splitView"]').click();
  await expect(split.locator(".tkr-artwork-pixel-editor")).toBeVisible();
  const remountedCanvas = split.locator(".tkr-artwork-pixel-canvas");
  await expectPixel(page, remountedCanvas, 2, 2, [49, 192, 152, 255], 4);
  // The picker and palette can target non-board documents, not merely split the active native source.
  await openFile(page, "Main/example.gam");
  const picker = page.getByRole("combobox", { name: "Document in second pane", exact: true });
  await picker.selectOption({ label: "Main/example.gam" });
  await expect(remountedCanvas).toHaveCount(0);
  await picker.selectOption({ label: fixture.path });
  await expectPixel(page, remountedCanvas, 2, 2, [49, 192, 152, 255], 4);
  await runWorkbenchCommand(page, "Show Main/example.gam in second pane");
  await expect(remountedCanvas).toHaveCount(0);
  await runWorkbenchCommand(page, `Show ${fixture.path} in second pane`);
  await expectPixel(page, remountedCanvas, 2, 2, [49, 192, 152, 255], 4);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel close waits for a held stroke then Save refuses and keeps the edit", async ({ page }, testInfo) => {
  // Issue #4299: closing the last tab waits for the submitted stroke, then Save refuses without losing it.
  // Permanent fast-test exception (#2322): a real digest interruption during close needs the browser crypto boundary. Bound to 20s.
  test.setTimeout(20_000);
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  const folder = await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  await pixels.getByRole("combobox", { name: "Layer", exact: true }).selectOption("ink");
  await pixels.getByLabel("Color").fill("#31c098");
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await installDigestGate(page);
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("The native pixel canvas has no bounds");
  await page.mouse.move(box.x + box.width / 8, box.y + box.height / 8);
  await page.mouse.down();
  await armDigestGate(page);
  await page.mouse.up();
  await expect.poll(() => digestGateEntered(page)).toBe(true);
  const question = page.getByRole("dialog").filter({ hasText: `Save the changes to ${fixture.path} before closing it?` });
  await page.getByRole("button", { name: `Close ${fixture.path}`, exact: true }).click();
  await expect(question).toHaveCount(0);
  await releaseDigestGate(page);
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Save", exact: true }).click();
  await expect(question).toBeHidden();
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes`, exact: true })).toBeVisible();
  await expect(page.locator(".tkr-tabs-notice")).toContainText(/pixel edits.*cannot be saved.*native PNG publication is not available/);
  await expectPixel(page, canvas, 0, 0, [49, 192, 152, 255], 4);
  expect(await storedBytes(page, folder, fixture.path)).toEqual(fixture.files.find(file => file.path === fixture.path)?.bytes);
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeDisabled();
  await runWorkbenchCommand(page, "Undo");
  await expectPixel(page, canvas, 0, 0, [240, 20, 30, 255], 4);
  await runWorkbenchCommand(page, "Redo");
  await expectPixel(page, canvas, 0, 0, [49, 192, 152, 255], 4);
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes`, exact: true })).toBeVisible();
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel quarter-turn previews the exact nonsquare footprint and refuses an out-of-bounds destination", async ({ page }, testInfo) => {
  // Issue #4300: a nonsquare scope swaps dimensions in the overlay and gates an out-of-bounds Apply.
  // Permanent fast-test exception (#2322): the staged overlay and button gate are real rendered state. Bound to 15s.
  test.setTimeout(15_000);
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  const folder = await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  await pixels.getByRole("combobox", { name: "Layer", exact: true }).selectOption("ink");
  const controls = pixels.locator(".tkr-artwork-pixel-controls").first();
  await controls.getByLabel("X", { exact: true }).fill("1");
  await controls.getByLabel("Y", { exact: true }).fill("0");
  await controls.getByLabel("Width", { exact: true }).fill("3");
  await controls.getByLabel("Height", { exact: true }).fill("2");
  const advanced = pixels.locator(".tkr-artwork-pixel-advanced").filter({ hasText: "Transforms and scrolling" });
  await advanced.locator("summary").click();
  await pixels.getByRole("button", { name: "Rotate 90° Clockwise", exact: true }).click();
  const destination = pixels.locator(".tkr-artwork-pixel-transform-destination");
  await expect(destination).toHaveAttribute("x", "1");
  await expect(destination).toHaveAttribute("y", "0");
  await expect(destination).toHaveAttribute("width", "2");
  await expect(destination).toHaveAttribute("height", "3");
  await expect(pixels.getByRole("button", { name: "Apply quarter-turn", exact: true })).toBeEnabled();
  // The original 1x3 footprint fits, but its swapped quarter-turn footprint runs three pixels past the canvas edge.
  await controls.getByLabel("X", { exact: true }).fill("3");
  await controls.getByLabel("Y", { exact: true }).fill("0");
  await controls.getByLabel("Width", { exact: true }).fill("1");
  await controls.getByLabel("Height", { exact: true }).fill("3");
  await pixels.getByRole("button", { name: "Rotate 90° Clockwise", exact: true }).click();
  await expect(destination).toHaveAttribute("x", "3");
  await expect(destination).toHaveAttribute("y", "0");
  await expect(destination).toHaveAttribute("width", "3");
  await expect(destination).toHaveAttribute("height", "1");
  await expect(pixels.getByRole("button", { name: "Apply quarter-turn", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save active editor", exact: true })).toBeEnabled();
  expect(await storedBytes(page, folder, fixture.path)).toEqual(fixture.files.find(file => file.path === fixture.path)?.bytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser duplicates a native artwork frame and saves isolated frame edits", async ({ page }, testInfo) => {
  // Fast-test exception (#2324): registered commands and persisted manifest/payload bytes require a real browser. Bound to 20s.
  test.setTimeout(20_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  const folder = await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const frames = editor.getByRole("region", { name: "Artwork frames" });
  const picker = editor.locator(".tkr-artwork-pixel-editor").getByRole("combobox", { name: "Frame", exact: true });
  await editor.getByRole("button", { name: "Duplicate frame", exact: true }).click();
  const copied = picker.getByRole("option", { name: "Still copy", exact: true });
  await expect(copied).toHaveCount(1);
  const copyId = await copied.getAttribute("value");
  expect(copyId).toMatch(/^frame-/);
  await expect(picker).toHaveValue(copyId!);
  await runWorkbenchCommand(page, "Undo");
  await expect(copied).toHaveCount(0);
  await runWorkbenchCommand(page, "Redo");
  await expect(copied).toHaveAttribute("value", copyId!);
  const copy = frames.getByRole("group", { name: `Still copy (${copyId})`, exact: true });
  await copy.getByRole("textbox", { name: /^Duration \(ms\)/ }).fill("250");
  await copy.getByRole("button", { name: "Apply", exact: true }).nth(1).click();
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  const crop = copy.locator('[data-artwork-region="context"]');
  await crop.getByLabel("X", { exact: true }).fill("0");
  await crop.getByRole("button", { name: "Apply crop", exact: true }).click();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(editor.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
  const saved = artworkSourceCodec.read(new Uint8Array(await storedBytes(page, folder, fixture.path)), fixture.path);
  const originalBytes = fixture.files.find(file => file.path === fixture.path)!.bytes;
  const original = artworkSourceCodec.read(new Uint8Array(originalBytes), fixture.path);
  if (!saved.ok || !original.ok) throw new Error("Both artwork revisions must decode.");
  const originalFrame = original.value.artwork.frames[0]!;
  expect(saved.value.artwork.frames).toEqual([
    originalFrame,
    {
      ...originalFrame, id: copyId, name: "Still copy", durationMs: 250,
      regions: [{ region: "context", rect: [0, 1, 2, 2] }],
    },
  ]);
  for (const [path, bytes] of fixture.pixels) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel New Paint Layer selects a transparent cel and saves manifest-only", async ({ page }, testInfo) => {
  // Issue #4301: the accepted paint layer stays selected across Undo/Redo and saves as manifest text only.
  // Permanent fast-test exception (#2322): the accepted layer identity, transparent cel and manifest-only save cross
  // the real browser document and filesystem. Bound to 30s; the accepted option waits 10s (assertions do not use
  // page.setDefaultTimeout) so a loaded editor is not mistaken for a missing layer (issue #4783).
  test.setTimeout(30_000);
  page.setDefaultTimeout(10_000);
  const optionTimeout = { timeout: 10_000 };
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  const folder = await installProject(page, fixture.files);
  const originalBytes = fixture.files.find(file => file.path === fixture.path)?.bytes;
  if (originalBytes === undefined) throw new Error("The fixture must contain its artwork source.");
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  const layer = pixels.getByRole("combobox", { name: "Layer", exact: true });
  await layer.selectOption("ink");
  await pixels.getByRole("button", { name: "New Paint Layer", exact: true }).click();
  const paintOption = layer.locator("option").filter({ hasText: "Paint layer" });
  await expect(paintOption).toHaveCount(1, optionTimeout);
  const paintId = await paintOption.getAttribute("value");
  if (paintId === null) throw new Error("The new paint layer must expose a stable option value.");
  await expect(layer).toHaveValue(paintId, optionTimeout);
  await pixels.getByRole("combobox", { name: "Projection", exact: true }).selectOption("cel");
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await expectPixel(page, canvas, 0, 0, [0, 0, 0, 0], 4);
  await runWorkbenchCommand(page, "Undo");
  await expect(paintOption).toHaveCount(0, optionTimeout);
  await runWorkbenchCommand(page, "Redo");
  await expect(paintOption).toHaveCount(1, optionTimeout);
  await expect(paintOption).toHaveAttribute("value", paintId, optionTimeout);
  await expect(layer).toHaveValue(paintId, optionTimeout);
  await expectPixel(page, canvas, 0, 0, [0, 0, 0, 0], 4);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(editor.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
  const savedBytes = await storedBytes(page, folder, fixture.path);
  const saved = artworkSourceCodec.read(new Uint8Array(savedBytes), fixture.path);
  const original = artworkSourceCodec.read(new Uint8Array(originalBytes), fixture.path);
  if (!saved.ok || !original.ok) throw new Error("Both artwork revisions must decode.");
  expect(saved.value.artwork.layers.find(entry => entry.id === paintId))
    .toEqual({ id: paintId, name: "Paint layer", visible: true, opacity: 255 });
  expect({ ...saved.value.artwork, layers: saved.value.artwork.layers.filter(entry => entry.id !== paintId) })
    .toEqual(original.value.artwork);
  for (const [path, bytes] of fixture.pixels) expect(await storedBytes(page, folder, path)).toEqual(bytes);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel view-only zoom grid and rail collapse leave the source clean and keep pixel mapping", async ({ page }, testInfo) => {
  // Permanent fast-test exception (#2322): real scaled canvas geometry and OPFS bytes share one browser life. Bound to 15s.
  test.setTimeout(15_000);
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  const folder = await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await pixels.getByRole("combobox", { name: "Layer", exact: true }).selectOption("ink");
  const controls = pixels.locator(".tkr-artwork-pixel-controls").first();
  await controls.getByLabel("X", { exact: true }).fill("2");
  await controls.getByLabel("Y", { exact: true }).fill("1");
  await controls.getByLabel("Width", { exact: true }).fill("1");
  await controls.getByLabel("Height", { exact: true }).fill("1");
  await pixels.getByLabel("Color").fill("#20b0e0");
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  const before = await storedBytes(page, folder, fixture.path);
  const save = page.getByRole("button", { name: "Save active editor", exact: true });
  await expect(save).toBeEnabled();
  const zoomOutput = pixels.locator(".tkr-artwork-pixel-view-tools output");
  await expect(zoomOutput).toHaveText("Fit");
  await pixels.getByRole("button", { name: "Zoom In", exact: true }).click();
  await pixels.getByRole("button", { name: "Zoom In", exact: true }).click();
  await expect(zoomOutput).not.toHaveText("Fit");
  const grid = pixels.getByRole("button", { name: "Toggle Pixel Grid", exact: true });
  await grid.click();
  await expect(pixels.locator(".tkr-artwork-pixel-grid")).toHaveCount(1);
  await grid.click();
  await expect(pixels.locator(".tkr-artwork-pixel-grid")).toHaveCount(0);
  await grid.click();
  const rail = pixels.getByRole("button", { name: "Selection and view", exact: true });
  await rail.click();
  await expect(rail).toHaveAttribute("aria-expanded", "false");
  await expect(pixels.locator(".tkr-artwork-pixel-rail-content")).toBeHidden();
  await expect(save).toBeEnabled();
  await expect(page.getByRole("tab", { name: fixture.path, exact: true })).toBeVisible();
  expect(await storedBytes(page, folder, fixture.path)).toEqual(before);
  // The enlarged, gridded canvas still maps a click to the same stored pixel.
  await pixelPosition(page, canvas, 2, 1);
  await expectPixel(page, canvas, 2, 1, [32, 176, 224, 255], 4);
  await expectPixel(page, canvas, 1, 1, [240, 20, 30, 255], 4);
  await expectPixel(page, canvas, 3, 1, [240, 20, 30, 255], 4);
  await expect(page.getByRole("tab", { name: `${fixture.path}, unsaved changes`, exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel selected cells toggle and edit a non-origin cell without touching unselected pixels", async ({ page }, testInfo) => {
  // Issues #4303 and #4304: a non-origin cell is toggled by command, then pencil and numeric fill anchor at it.
  // Permanent fast-test exception (#2322): registered commands, exact overlay scope and accepted pixels share one real
  // browser document and canvas. Bound to 20s.
  test.setTimeout(20_000);
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  await pixels.getByRole("combobox", { name: "Layer", exact: true }).selectOption("ink");
  const controls = pixels.locator(".tkr-artwork-pixel-controls").first();
  await controls.getByLabel("Scope").selectOption("cells");
  await controls.getByLabel("Cell X", { exact: true }).fill("2");
  await controls.getByLabel("Cell Y", { exact: true }).fill("1");
  await runWorkbenchCommand(page, "Toggle Selected Cell");
  const selection = pixels.locator(".tkr-artwork-pixel-selection");
  await expect(selection).toHaveCount(1);
  await expect(selection).toHaveAttribute("x", "2");
  await expect(selection).toHaveAttribute("y", "1");
  await expect(selection).toHaveAttribute("width", "1");
  await expect(selection).toHaveAttribute("height", "1");
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await pixels.getByLabel("Color").fill("#31c098");
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  await pixels.getByRole("button", { name: "Use selected tool at scope origin", exact: true }).click();
  await expectPixel(page, canvas, 2, 1, [49, 192, 152, 255], 4);
  await expectPixel(page, canvas, 0, 0, [240, 20, 30, 255], 4);
  await expectPixel(page, canvas, 1, 1, [240, 20, 30, 255], 4);
  await controls.getByLabel("Cell X", { exact: true }).fill("3");
  await controls.getByLabel("Cell Y", { exact: true }).fill("2");
  await runWorkbenchCommand(page, "Toggle Selected Cell");
  await expect(selection).toHaveCount(2);
  await pixels.getByLabel("Color").fill("#20b0e0");
  await pixels.getByRole("button", { name: "Fill", exact: true }).click();
  await pixels.getByText("Keyboard gesture", { exact: true }).click();
  await pixels.getByRole("button", { name: "Begin Numeric Gesture", exact: true }).click();
  await pixels.getByRole("button", { name: "Update Numeric Gesture", exact: true }).click();
  await pixels.getByRole("button", { name: "Finish Numeric Gesture", exact: true }).click();
  // The fill seeds the first selected cell, so only its matching pixel changes; the second selected cell and every
  // unselected pixel keep their stored colors.
  await expectPixel(page, canvas, 2, 1, [32, 176, 224, 255], 4);
  await expectPixel(page, canvas, 3, 2, [240, 20, 30, 255], 4);
  await expectPixel(page, canvas, 1, 1, [240, 20, 30, 255], 4);
  await expectPixel(page, canvas, 3, 3, [240, 20, 30, 255], 4);
  await runWorkbenchCommand(page, "Undo");
  await expectPixel(page, canvas, 2, 1, [49, 192, 152, 255], 4);
  await runWorkbenchCommand(page, "Redo");
  await expectPixel(page, canvas, 2, 1, [32, 176, 224, 255], 4);
  await controls.getByLabel("Cell X", { exact: true }).fill("2");
  await controls.getByLabel("Cell Y", { exact: true }).fill("1");
  await runWorkbenchCommand(page, "Toggle Selected Cell");
  await expect(selection).toHaveCount(1);
  await expect(selection).toHaveAttribute("x", "3");
  await expect(selection).toHaveAttribute("y", "2");
  await controls.getByLabel("Cell X", { exact: true }).fill("3");
  await controls.getByLabel("Cell Y", { exact: true }).fill("2");
  await runWorkbenchCommand(page, "Toggle Selected Cell");
  await expect(selection).toHaveCount(0);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel frame switch clears the stale picture and an outside release ends the stroke", async ({ page }, testInfo) => {
  // Issues #4289 and #4290: a delayed frame read shows no stale picture, and an outside release finishes the stroke.
  // Permanent fast-test exception (#2322): a delayed real PNG digest, frame labels and pointer capture share one
  // browser session. Bound to 20s.
  test.setTimeout(20_000);
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const fixture = nativePixelTwoFrameFixture();
  await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const editor = page.getByRole("main", { name: "Native artwork source" });
  const pixels = editor.locator(".tkr-artwork-pixel-editor");
  const frame = pixels.getByRole("combobox", { name: "Frame", exact: true });
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await expect(frame).toHaveValue("still");
  await expectPixel(page, canvas, 0, 0, [240, 20, 30, 255], 4);
  await expect(pixels.locator(".tkr-artwork-pixel-region-context")).toHaveAttribute("x", "1");
  await installDigestGate(page);
  await armDigestGate(page);
  await frame.selectOption("later");
  await expect.poll(() => digestGateEntered(page)).toBe(true);
  // The new frame's label is already shown while its pixels are still being verified: no old picture may remain.
  await expect(frame).toHaveValue("later");
  await expect(canvas).toHaveCount(0);
  await expect(pixels.getByText("Pixel preview unavailable.", { exact: true })).toBeVisible();
  await releaseDigestGate(page);
  await expectPixel(page, canvas, 0, 0, [49, 192, 152, 255], 4);
  await expect(pixels.locator(".tkr-artwork-pixel-region-context")).toHaveAttribute("x", "0");
  await expect(pixels.locator(".tkr-artwork-pixel-region-context")).toHaveAttribute("width", "3");
  await expect(pixels.locator(".tkr-artwork-pixel-region-context")).toHaveAttribute("height", "1");
  // The selected frame is one value shared by Pixels and Named regions, in both directions.
  await editor.getByRole("button", { name: "Named regions", exact: true }).click();
  await expect(editor.getByRole("combobox", { name: "Artwork frame", exact: true })).toHaveValue("later");
  await editor.getByRole("combobox", { name: "Artwork frame", exact: true }).selectOption("still");
  await editor.getByRole("button", { name: "Pixels", exact: true }).click();
  await expect(frame).toHaveValue("still");
  await frame.selectOption("later");
  await expectPixel(page, canvas, 0, 0, [49, 192, 152, 255], 4);
  // A drag released outside the canvas ends at the last in-canvas point and leaves no provisional gesture behind.
  await pixels.getByLabel("Color").fill("#20b0e0");
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  const box = await canvas.boundingBox();
  if (box === null) throw new Error("The native pixel canvas has no bounds");
  const point = (x: number, y: number) => ({ x: box.x + (x + 0.5) * box.width / 4, y: box.y + (y + 0.5) * box.height / 4 });
  const start = point(0, 0);
  const inside = point(1, 1);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(inside.x, inside.y);
  await expect(pixels.locator(".tkr-artwork-pixel-gesture")).toHaveCount(1);
  const inspector = await editor.getByRole("complementary", { name: "Source inspector" }).boundingBox();
  if (inspector === null) throw new Error("The source inspector has no bounds");
  await page.mouse.move(inspector.x + inspector.width / 2, inspector.y + 10);
  await page.mouse.up();
  await expect(pixels.locator(".tkr-artwork-pixel-gesture")).toHaveCount(0);
  await expectPixel(page, canvas, 0, 0, [32, 176, 224, 255], 4);
  await expectPixel(page, canvas, 1, 1, [32, 176, 224, 255], 4);
  const later = point(2, 2);
  await page.mouse.move(later.x, later.y);
  await expectPixel(page, canvas, 2, 2, [49, 192, 152, 255], 4);
  await assertCleanSurface(page, errors, testInfo);
});

test("browser native pixel shadow uses selection-local blockers and Select cannot submit a drawing edit", async ({ page }, testInfo) => {
  // Issues #4314 and #4315: off-origin effect output and selection-only command availability use the real UI.
  // Permanent fast-test exception (#2322): preview, Apply and Undo cross the browser canvas and document. Bound to 20s.
  test.setTimeout(20_000);
  page.setDefaultTimeout(10_000);
  const errors = observeErrors(page);
  const fixture = nativePixelFixture();
  await installProject(page, fixture.files);
  await openArtworkEditorOffline(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await openFile(page, fixture.path);
  const pixels = page.getByRole("main", { name: "Native artwork source" }).locator(".tkr-artwork-pixel-editor");
  const canvas = pixels.locator(".tkr-artwork-pixel-canvas");
  await pixels.getByRole("button", { name: "Select Pixels", exact: true }).click();
  await expect(pixels.getByRole("button", { name: "Use selected tool at scope origin", exact: true })).toBeDisabled();
  await pixels.getByRole("button", { name: "Pencil", exact: true }).click();
  await expect(pixels.getByRole("button", { name: "Use selected tool at scope origin", exact: true })).toBeEnabled();
  const controls = pixels.locator(".tkr-artwork-pixel-controls").first();
  await controls.getByLabel("X", { exact: true }).fill("1");
  await controls.getByLabel("Y", { exact: true }).fill("1");
  await controls.getByLabel("Width", { exact: true }).fill("2");
  await controls.getByLabel("Height", { exact: true }).fill("2");
  await pixels.locator(".tkr-artwork-pixel-advanced").filter({ hasText: "Effects" }).locator("summary").click();
  await pixels.getByRole("combobox", { name: "Effect", exact: true }).selectOption("shadow");
  const addBlocker = pixels.getByRole("button", { name: "Add Shadow Blocker", exact: true });
  await pixels.getByLabel("Blocker local X").fill("2");
  await expect(addBlocker).toBeDisabled();
  await pixels.getByLabel("Blocker local X").fill("0");
  await addBlocker.click();
  await pixels.getByLabel("strength", { exact: true }).fill("50");
  await pixels.getByRole("button", { name: "Preview Effect", exact: true }).click();
  const preview = pixels.locator(".tkr-artwork-pixel-effect-preview");
  await expectPixel(page, preview, 1, 1, [240, 20, 30, 255], 4);
  await expectPixel(page, preview, 2, 1, [120, 10, 15, 255], 4);
  await expectPixel(page, preview, 0, 1, [240, 20, 30, 255], 4);
  await expectPixel(page, canvas, 2, 1, [240, 20, 30, 255], 4);
  await pixels.getByRole("button", { name: "Apply Effect", exact: true }).click();
  await expectPixel(page, canvas, 2, 1, [120, 10, 15, 255], 4);
  await expectPixel(page, canvas, 1, 1, [240, 20, 30, 255], 4);
  await expectPixel(page, canvas, 0, 1, [240, 20, 30, 255], 4);
  await runWorkbenchCommand(page, "Undo");
  await expectPixel(page, canvas, 2, 1, [240, 20, 30, 255], 4);
  await controls.getByLabel("Cell X", { exact: true }).fill("2");
  await controls.getByLabel("Cell Y", { exact: true }).fill("1");
  await pixels.getByRole("button", { name: "Toggle Selected Cell", exact: true }).click();
  await controls.getByLabel("Cell X", { exact: true }).fill("0");
  await controls.getByLabel("Cell Y", { exact: true }).fill("3");
  await pixels.getByRole("button", { name: "Toggle Selected Cell", exact: true }).click();
  await pixels.getByLabel("Blocker local X").fill("1");
  await expect(addBlocker).toBeDisabled();
  await expect(pixels.getByLabel("Blocker local X")).toHaveAttribute("max", "0");
  await expect(pixels.getByLabel("Blocker local Y")).toHaveAttribute("max", "0");
  await assertCleanSurface(page, errors, testInfo);
});
test("browser native region brush recovery retries missing outputs and protects uncertain writes", async ({ page }, testInfo) => {
  test.setTimeout(30_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const errors = observeErrors(page);
  const sourcePath = "Art/roof.tkrart";
  const pixels = proofPng(96, 32, (x) => x < 32 ? pink : x < 64 ? [0, 0, 0, 0] : blue);
  const pngPath = `.tkr-artwork-pixels/${createHash("sha256").update(new Uint8Array(pixels)).digest("hex")}.png`;
  const source = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [96, 32]
layers: [{id: ink, name: Roof pixels, visible: true, opacity: 255}]
regions: [{id: roof, name: Roof}]
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: [{layer: ink, png: ${pngPath}, offset: [0, 0]}]
    regions: [{region: roof, rect: [0, 0, 64, 32]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const text = (value: string) => Array.from(new TextEncoder().encode(value));
  const sourceBytes = text(source);
  const main = writeMainFile({ ...newProjectMainFile(), gameTitle: "Native brush recovery proof", startupPrg: "", initBoard: "", initChar: "" });
  const character = writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Hero", movementAnimations: Array(8).fill(""), battleStances: Array(6).fill("") });
  if (!main.ok || !character.ok) throw new Error("Could not encode the native brush recovery fixture.");
  const folder = await installProject(page, [
    { path: "Main/test.gam", bytes: Array.from(main.value) },
    { path: "Chrs/hero.tem", bytes: Array.from(character.value) },
    { path: sourcePath, bytes: sourceBytes },
    { path: pngPath, bytes: pixels },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrArtProjectReady)).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();

  await openFile(page, sourcePath);
  const artwork = page.getByRole("main", { name: "Native artwork source" });
  await artwork.getByRole("button", { name: "Named regions", exact: true }).click();
  await artwork.getByRole("button", { name: "Select Roof (roof)", exact: true }).click();
  const rail = artwork.getByRole("region", { name: "Native region brush", exact: true });
  // A failure before getFileHandle creates the target is safely retryable through the real recovery UI.
  await page.evaluate(() => {
    const original = FileSystemDirectoryHandle.prototype.getFileHandle;
    FileSystemDirectoryHandle.prototype.getFileHandle = function (name, options) {
      if (this.name === "RetryRoof" && name === "cell-1-1.tkrtle" && options?.create) {
        FileSystemDirectoryHandle.prototype.getFileHandle = original;
        throw new DOMException("Injected absent native brush target", "NotAllowedError");
      }
      return original.call(this, name, options);
    };
  });
  await rail.getByLabel("Tileset file name (required)").fill("RetryRoof");
  await rail.getByRole("button", { name: "Create brush", exact: true }).press("Enter");
  await expect(rail).toContainText("Tiles/RetryRoof/cell-1-1.tkrtle: failed");
  const retryDerived = await storedBytes(page, folder, "Tiles/RetryRoof/source.tkrart");
  for (const path of ["Tiles/RetryRoof/cell-1-1.tkrtle", "Tiles/RetryRoof/cell-2-1.tkrtle", "Tiles/RetryRoof.tkrtst"]) {
    await expect(storedBytes(page, folder, path)).rejects.toThrow();
  }
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Project Recovery…", exact: true }).click();
  const recovery = page.getByRole("dialog");
  const retryGroup = recovery.getByRole("article").filter({ hasText: "Tiles/RetryRoof/source.tkrart" });
  await retryGroup.getByRole("button", { name: "Retry remaining", exact: true }).press("Enter");
  await expect(retryGroup.getByRole("button", { name: "Retry remaining", exact: true })).toBeDisabled();
  for (const path of ["Tiles/RetryRoof/source.tkrart", "Tiles/RetryRoof/cell-1-1.tkrtle", "Tiles/RetryRoof/cell-2-1.tkrtle", "Tiles/RetryRoof.tkrtst"]) {
    await expect(retryGroup).toContainText(`${path}: written`);
    expect((await storedBytes(page, folder, path)).length).toBeGreaterThan(0);
  }
  expect(await storedBytes(page, folder, "Tiles/RetryRoof/source.tkrart")).toEqual(retryDerived);
  expect(await storedBytes(page, folder, sourcePath)).toEqual(sourceBytes);
  expect(await storedBytes(page, folder, pngPath)).toEqual(pixels);
  await recovery.getByRole("button", { name: "Close recovery", exact: true }).last().click();
  // A provider can create an empty destination before its write fails. The real host must pass the
  // durable partial receipt through, rather than hiding the written/uncertain/unattempted outcomes.
  await page.evaluate(() => {
    const original = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (options) {
      if (this.name === "cell-1-1.tkrtle") {
        FileSystemFileHandle.prototype.createWritable = original;
        throw new DOMException("Injected native brush write refusal", "NotAllowedError");
      }
      return original.call(this, options);
    };
  });
  await rail.getByLabel("Tileset file name (required)").fill("PartialRoof");
  await rail.getByRole("button", { name: "Create brush", exact: true }).click();
  await expect(rail).toContainText("Tiles/PartialRoof/source.tkrart: written");
  await expect(rail).toContainText("Tiles/PartialRoof/cell-1-1.tkrtle: writing (uncertain)");
  await expect(rail).toContainText("Tiles/PartialRoof/cell-2-1.tkrtle: pending (unattempted)");
  await expect(rail.getByRole("button", { name: "Use on board", exact: true })).toBeDisabled();
  expect(await storedBytes(page, folder, "Tiles/PartialRoof/cell-1-1.tkrtle")).toEqual([]);
  const partialDerived = await storedBytes(page, folder, "Tiles/PartialRoof/source.tkrart");
  expect(partialDerived.length).toBeGreaterThan(0);
  await expect(storedBytes(page, folder, "Tiles/PartialRoof/cell-2-1.tkrtle")).rejects.toThrow();
  await expect(storedBytes(page, folder, "Tiles/PartialRoof.tkrtst")).rejects.toThrow();
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Project Recovery…", exact: true }).click();
  const uncertainGroup = recovery.getByRole("article").filter({ hasText: "Tiles/PartialRoof/source.tkrart" });
  await uncertainGroup.getByRole("button", { name: "Retry remaining", exact: true }).click();
  const uncertainFile = uncertainGroup.getByRole("listitem").filter({ hasText: "Tiles/PartialRoof/cell-1-1.tkrtle" });
  await expect(uncertainFile).toContainText("Tiles/PartialRoof/cell-1-1.tkrtle: writing");
  await expect(uncertainFile).toContainText("Creation-only destination already exists: Tiles/PartialRoof/cell-1-1.tkrtle");
  expect(await storedBytes(page, folder, "Tiles/PartialRoof/cell-1-1.tkrtle")).toEqual([]);
  expect(await storedBytes(page, folder, "Tiles/PartialRoof/source.tkrart")).toEqual(partialDerived);
  for (const path of ["Tiles/PartialRoof/cell-2-1.tkrtle", "Tiles/PartialRoof.tkrtst"]) await expect(storedBytes(page, folder, path)).rejects.toThrow();
  await recovery.getByRole("button", { name: "Close recovery", exact: true }).last().click();
  await assertCleanSurface(page, errors, testInfo);
});

