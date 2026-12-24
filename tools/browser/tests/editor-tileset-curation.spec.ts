import { assertReadableCurationTile } from "@tk-reawakened/editor-vscode-test/curation-layout-proof";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { BinaryReader, expandSingleTileToRgba, expandTileToRgba, readBoard, readSingleTile, readTileset } from "@tk-reawakened/core";
import { boardToScreen, clampViewport } from "@tk-reawakened/editor-model";
import { CURATION_A, CURATION_B, CURATION_DEDUPE, CURATION_DEDUPE_BOARD, CURATION_GPH_16, CURATION_GPH_16_B, CURATION_GPH_32, CURATION_ISO, CURATION_NATIVE_ANIMATION, CURATION_NATIVE_BRUSH_OUTPUT, CURATION_NATIVE_COPY, CURATION_NATIVE_DUPLICATE, CURATION_NATIVE_OUTPUT, CURATION_REFERENCE_BOARD, CURATION_SQUARE_16, CURATION_SQUARE_32, curationFixtureFiles, nativeCurationFixtureFiles, type CurationFixtureFile } from "@tk-reawakened/editor-vscode-test/curation-fixture";
import { runManagedCurationBrushProof, runNativeCurationCopyProof } from "@tk-reawakened/editor-vscode-test/native-curation-journey";
import { evaluateStoredRead } from "./support/stored-file.ts";

interface PickerWindow extends Window {
  __tkrPickerReady?: true;
  __tkrCurationFolder?: FileSystemDirectoryHandle;
}

type PickerFile = { readonly path: string; readonly bytes: readonly number[] };

function animationOutputPath(outputStem: string, tilePath: string): string {
  const tileHash = createHash("sha256").update(tilePath.toLowerCase(), "utf8").digest("hex");
  return `Tiles/${outputStem}.tile-${tileHash}.tan`;
}

async function installFolderPicker(page: Page, files: readonly PickerFile[]): Promise<void> {
  const folderName = `TkrCuration-${randomUUID()}`;
  await page.addInitScript(async ({ files: inputs, folderName: name }: { readonly files: readonly PickerFile[]; readonly folderName: string }) => {
    if (window.top !== window) return;
    const root = await navigator.storage.getDirectory().then((storage) => storage.getDirectoryHandle(name, { create: true }));
    for (const input of inputs) {
      const parts = input.path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const handle = await parent.getFileHandle(parts.at(-1)!, { create: true });
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    Reflect.set(window, "__tkrPickerReady", true);
    (window as PickerWindow).__tkrCurationFolder = root;
  }, { files, folderName });
}
async function installPickedFiles(page: Page, files: readonly CurationFixtureFile[]): Promise<void> {
  await page.evaluate(async (inputs) => {
    const root = (window as PickerWindow).__tkrCurationFolder!;
    for (const input of inputs) {
      const parts = input.path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const handle = await parent.getFileHandle(parts.at(-1)!, { create: true });
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
  }, files.map(({ path, bytes }) => ({ path, bytes: [...bytes] })));
}

async function pickedFileExists(page: Page, path: string): Promise<boolean> {
  return page.evaluate(async (relativePath) => {
    let folder = (window as PickerWindow).__tkrCurationFolder!;
    try {
      const parts = relativePath.split("/");
      for (const name of parts.slice(0, -1)) folder = await folder.getDirectoryHandle(name);
      await folder.getFileHandle(parts.at(-1)!);
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return false;
      throw error;
    }
  }, path);
}

async function readPickedFile(page: Page, path: string): Promise<Uint8Array> {
  return new Uint8Array(await evaluateStoredRead(page, async (relativePath) => {
    let folder = (window as PickerWindow).__tkrCurationFolder!;
    for (const name of relativePath.split("/").slice(0, -1)) folder = await folder.getDirectoryHandle(name);
    return [...new Uint8Array(await (await (await folder.getFileHandle(relativePath.split("/").at(-1)!)).getFile()).arrayBuffer())];
  }, path));
}

async function readCurationHistory(page: Page): Promise<readonly string[]> {
  return await evaluateStoredRead(page, async () => {
    const root = (window as PickerWindow).__tkrCurationFolder!;
    const rows: string[] = [];
    let history: FileSystemDirectoryHandle;
    try { history = await root.getDirectoryHandle(".tkr-history"); }
    catch (error) { if (error instanceof DOMException && error.name === "NotFoundError") return rows; throw error; }
    const walk = async (directory: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      for await (const [name, entry] of directory.entries()) {
        const path = prefix === "" ? name : `${prefix}/${name}`;
        if (entry.kind === "directory") await walk(entry, path);
        else rows.push(`${path}:${Array.from(new Uint8Array(await (await entry.getFile()).arrayBuffer())).join(",")}`);
      }
    };
    await walk(history, "");
    return rows.sort();
  });
}

async function readPreviewPixel(image: Locator, x: number, y: number): Promise<number[]> {
  return image.evaluate((element, point) => {
    const context = (element as HTMLCanvasElement).getContext("2d");
    if (context === null) throw new Error("Could not read the insertion preview canvas.");
    return [...context.getImageData(point.x, point.y, 1, 1).data];
  }, { x, y });
}
async function readBoardPixel(canvas: Locator, x: number, y: number): Promise<number[]> {
  const size = await canvas.evaluate((element) => ({ width: (element as HTMLCanvasElement).width, height: (element as HTMLCanvasElement).height }));
  const viewport = clampViewport({ sizeX: 2, sizeY: 2, coordType: 0 }, { x: 0, y: 0, zoomIndex: 2, ...size });
  const point = boardToScreen(viewport, x, y);
  return readPreviewPixel(canvas, Math.floor(point.x), Math.floor(point.y));
}
async function confirmSaved(panel: Locator): Promise<void> {
  await panel.getByRole("button", { name: "Confirm this review", exact: true }).click();
  await expect.poll(
    () => panel.getByRole("status").filter({ hasText: /^Curation saved\./ }).isVisible(),
    { timeout: 30_000, intervals: [100, 250, 500] },
  ).toBe(true);
}
async function setupCurationWorkspace(page: Page): Promise<{
  readonly browser: Locator;
  readonly boardCanvas: Locator;
  readonly openBoard: (boardFile?: string) => Promise<void>;
}> {
  const gameRoot = fileURLToPath(new URL("../../../docs/spec/examples/game", import.meta.url));
  const files: PickerFile[] = [];
  const collect = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) collect(path);
      else files.push({ path: relative(gameRoot, path).replaceAll("\\", "/"), bytes: [...readFileSync(path)] });
    }
  };
  collect(gameRoot);
  for (const fixture of curationFixtureFiles()) files.push({ path: `Game/Example/${fixture.path}`, bytes: [...fixture.bytes] });
  await installFolderPicker(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();

  const openBoard = async (boardFile = "curation-reference.brd"): Promise<void> => {
    for (const folder of ["Game", "Example", "Boards"]) {
      await page.getByRole("button", { name: "Files", exact: true }).click();
      const row = page.getByRole("treeitem", { name: new RegExp(`^${folder}, folder`) });
      if (await row.getAttribute("aria-expanded") !== "true") await row.dblclick();
    }
    await page.getByRole("treeitem", { name: new RegExp(`^${boardFile},`) }).dblclick();
    const board = page.locator(".tkr-board:visible");
    await expect(board).toBeVisible();
    if (!await page.getByRole("region", { name: "Tileset browser", exact: true }).isVisible()) {
      await board.click({ position: { x: 12, y: 12 } });
      await page.keyboard.press("l");
    }
  };

  await openBoard();
  const browser = page.getByRole("region", { name: "Tileset browser", exact: true });
  await expect(browser).toBeVisible();
  return { browser, boardCanvas: page.locator("canvas.tkr-board-canvas:visible"), openBoard };
}
test.use({ actionTimeout: 10_000, trace: "retain-on-failure" });

test("browser host curates real legacy tilesets through review, cancel and saved reopen", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const { browser, boardCanvas, openBoard } = await setupCurationWorkspace(page);
  const boardBefore = await readPickedFile(page, `Game/Example/${CURATION_REFERENCE_BOARD}`);
  await expect.poll(() => readBoardPixel(boardCanvas, 8, 8)).toEqual([23, 71, 199, 255]);
  await browser.getByLabel("Source").selectOption(`Game/Example/${CURATION_A}`);
  await browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const panel = page.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS("display", "grid");
  const historyBefore = await readCurationHistory(page);
  const before = await readPickedFile(page, `Game/Example/${CURATION_A}`);
  const donor = await readPickedFile(page, `Game/Example/${CURATION_B}`);
  const decodedDonor = readTileset(donor, CURATION_B);
  if (!decodedDonor.ok) throw new Error(decodedDonor.error.message);
  const expected = expandTileToRgba(decodedDonor.value, 0);
  if (!expected.ok) throw new Error(expected.error.message);
  const left = panel.getByRole("region", { name: "Left tileset", exact: true });
  const right = panel.getByRole("region", { name: "Right tileset", exact: true });
  await panel.getByLabel("Choose right tileset").selectOption(`Game/Example/${CURATION_B}`);
  await right.getByRole("button", { name: "Tile 1", exact: true }).click();
  await left.getByRole("button", { name: "Tile 1", exact: true }).click();
  await panel.getByLabel("Insert position").fill("2");
  await panel.getByRole("button", { name: "Insert from other set", exact: true }).click();
  expect(await readPickedFile(page, `Game/Example/${CURATION_A}`)).toEqual(before);
  expect(await readPickedFile(page, `Game/Example/${CURATION_B}`)).toEqual(donor);
  await expect(left.getByRole("button", { name: "Tile 4", exact: true })).toBeVisible();
  await expect.poll(() => readPreviewPixel(left.getByRole("button", { name: "Tile 2", exact: true }).locator("canvas"), 0, 0)).toEqual([31, 177, 83, 255]);
  await panel.getByRole("button", { name: "Undo curation", exact: true }).click();
  await panel.getByRole("button", { name: "Redo curation", exact: true }).click();
  expect(await readPickedFile(page, `Game/Example/${CURATION_B}`)).toEqual(donor);
  expect(await readCurationHistory(page)).toEqual(historyBefore);
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(browser).toBeVisible();
  await expect(browser.getByLabel("Source")).toHaveValue(`Game/Example/${CURATION_A}`);
  expect(await readPickedFile(page, `Game/Example/${CURATION_A}`)).toEqual(before);
  expect(await readCurationHistory(page)).toEqual(historyBefore);

  await browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const publish = page.getByRole("region", { name: "Curate tilesets", exact: true });
  await publish.getByLabel("Choose right tileset").selectOption(`Game/Example/${CURATION_B}`);
  await publish.getByRole("region", { name: "Right tileset", exact: true }).getByRole("button", { name: "Tile 1", exact: true }).click();
  await publish.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 1", exact: true }).click();
  await publish.getByLabel("Insert position").fill("2");
  await publish.getByRole("button", { name: "Insert from other set", exact: true }).click();
  await page.setViewportSize({ width: 640, height: 900 });
  const dedupeButton = publish.getByRole("button", { name: "Deduplicate", exact: true });
  let reachedDedupe = false;
  for (let tab = 0; tab < 80 && !reachedDedupe; tab += 1) {
    await page.keyboard.press("Tab");
    reachedDedupe = await dedupeButton.evaluate((element) => element === element.ownerDocument.activeElement);
  }
  expect(reachedDedupe).toBe(true);
  await expect(dedupeButton).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(publish.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 4", exact: true })).toHaveCount(0);
  await publish.getByRole("button", { name: "Undo curation", exact: true }).click();
  await expect(publish.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 4", exact: true })).toBeVisible();
  await publish.getByRole("button", { name: "Review", exact: true }).click();
  const review = publish.getByRole("region", { name: "Review changes", exact: true });
  await expect(review).toContainText("Known uses");
  await expect(review).toContainText("Game/Example/Boards/curation-reference.brd");
  await expect(review).toContainText("Uncertain or unexamined uses");
  await expect(review.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.")).toBeVisible();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await publish.getByRole("heading", { name: "Curate tilesets", exact: true }).scrollIntoViewIfNeeded();
  await expect.poll(async () => {
    const a = await publish.getByRole("region", { name: "Left tileset", exact: true }).boundingBox();
    const b = await publish.getByRole("region", { name: "Right tileset", exact: true }).boundingBox();
    return a !== null && b !== null && b.x > a.x && Math.abs(a.y - b.y) <= 1;
  }).toBe(true);
  await assertReadableCurationTile(publish, expect);
  await page.screenshot({ path: testInfo.outputPath("tileset-curation-wide.png"), fullPage: true });
  await page.setViewportSize({ width: 640, height: 900 });
  await publish.getByRole("heading", { name: "Curate tilesets", exact: true }).scrollIntoViewIfNeeded();
  await expect.poll(async () => {
    const a = await publish.getByRole("region", { name: "Left tileset", exact: true }).boundingBox();
    const b = await publish.getByRole("region", { name: "Right tileset", exact: true }).boundingBox();
    return a !== null && b !== null && b.y >= a.y + a.height;
  }).toBe(true);
  await expect.poll(() => publish.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await assertReadableCurationTile(publish, expect);
  await page.screenshot({ path: testInfo.outputPath("tileset-curation-compact.png"), fullPage: true });
  await publish.getByLabel("Thumbnail columns").focus();
  await expect(publish.getByLabel("Thumbnail columns")).toBeFocused();
  await expect(publish.getByLabel("Thumbnail columns")).toBeInViewport();
  await review.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.").check();
  await confirmSaved(publish);

  const saved = readTileset(await readPickedFile(page, `Game/Example/${CURATION_A}`), CURATION_A);
  if (!saved.ok) throw new Error(saved.error.message);
  expect(saved.value.tiles).toHaveLength(4);
  expect(saved.value.residue).toEqual(new Uint8Array([0x43, 0x55, 0x52]));
  expect([...saved.value.tiles[1]!.pixels.slice(0, 3)]).toEqual([31, 177, 83]);
  expect(await readPickedFile(page, `Game/Example/${CURATION_B}`)).toEqual(donor);
  await publish.getByRole("button", { name: "Cancel", exact: true }).click();
  await browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const dedupePanel = page.getByRole("region", { name: "Curate tilesets", exact: true });
  const dedupeLeft = dedupePanel.getByRole("region", { name: "Left tileset", exact: true });
  await dedupePanel.getByRole("button", { name: "Deduplicate", exact: true }).click();
  await expect(dedupeLeft.getByRole("button", { name: "Tile 4", exact: true })).toHaveCount(0);
  await dedupePanel.getByRole("button", { name: "Review", exact: true }).click();
  const dedupeReview = dedupePanel.getByRole("region", { name: "Review changes", exact: true });
  await expect(dedupeReview).toContainText("Game/Example/Boards/curation-reference.brd");
  await dedupeReview.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.").check();
  await confirmSaved(dedupePanel);
  const deduped = readTileset(await readPickedFile(page, `Game/Example/${CURATION_A}`), CURATION_A);
  if (!deduped.ok) throw new Error(deduped.error.message);
  expect(deduped.value.tiles).toHaveLength(3);
  expect(deduped.value.residue).toEqual(new Uint8Array([0x43, 0x55, 0x52]));
  expect([...deduped.value.tiles[2]!.pixels.slice(0, 3)]).toEqual([23, 71, 199]);
  expect(await readPickedFile(page, `Game/Example/${CURATION_B}`)).toEqual(donor);
  expect(await readPickedFile(page, `Game/Example/${CURATION_REFERENCE_BOARD}`)).toEqual(boardBefore);
  await dedupePanel.getByRole("button", { name: "Cancel", exact: true }).click();
  await browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const reopenedDedupePanel = page.getByRole("region", { name: "Curate tilesets", exact: true });
  const reopenedDedupeLeft = reopenedDedupePanel.getByRole("region", { name: "Left tileset", exact: true });
  await expect(reopenedDedupeLeft.getByRole("button", { name: "Tile 3", exact: true })).toBeVisible();
  await expect(reopenedDedupeLeft.getByRole("button", { name: "Tile 4", exact: true })).toHaveCount(0);
  expect(await readPreviewPixel(reopenedDedupeLeft.getByRole("button", { name: "Tile 3", exact: true }).locator("canvas"), 0, 0)).toEqual([23, 71, 199, 255]);
  await reopenedDedupePanel.getByRole("button", { name: "Cancel", exact: true }).click();
  expect([...expected.value.slice(0, 4)]).toEqual([31, 177, 83, 255]);
  await openBoard();
  await expect(browser).toBeVisible();
  await expect(browser.getByLabel("Source")).toHaveValue(`Game/Example/${CURATION_A}`);
  await expect.poll(() => readBoardPixel(boardCanvas, 8, 8)).toEqual([31, 177, 83, 255]);
  const sourceRow = browser.locator('[data-browser-reference="curation-a.tst2"]');
  await sourceRow.locator(".tkr-tileset-browser-source").focus(); // The tile in the board's sheet takes Shift+F10 since #2978.
  await page.keyboard.press("Shift+F10");
  await page.getByRole("button", { name: "Edit tile artwork", exact: true }).click();
  const artwork = page.getByRole("region", { name: "Tileset artwork", exact: true });
  await expect(artwork.getByLabel("Tile", { exact: true })).toHaveValue("1");
  await expect(artwork.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const artworkCanvas = artwork.getByRole("img", { name: "Pixel canvas", exact: true });
  await expect.poll(() => artworkCanvas.evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    return [...canvas.getContext("2d")!.getImageData(Math.floor(canvas.width / 64), Math.floor(canvas.height / 64), 1, 1).data];
  })).toEqual([31, 177, 83, 255]);
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(browser.getByLabel("Source")).toHaveValue(`Game/Example/${CURATION_A}`);
  await expect.poll(() => readBoardPixel(boardCanvas, 8, 8)).toEqual([31, 177, 83, 255]);
  expect(await readPickedFile(page, `Game/Example/${CURATION_REFERENCE_BOARD}`)).toEqual(boardBefore);
});
test("browser host exports and imports GPH tilesets and converts isometric inserts", async ({ page }) => {
  test.setTimeout(90_000);
  const { browser } = await setupCurationWorkspace(page);
  await browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const reopenedPanel = page.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(reopenedPanel).toBeVisible();
  await reopenedPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_SQUARE_16}`);
  await reopenedPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 1", exact: true }).click();
  const export16Path = "Game/Example/Tiles/curation-export-16.gph";
  await reopenedPanel.getByLabel("Export path").fill(export16Path);
  await reopenedPanel.getByRole("button", { name: "Export GPH", exact: true }).click();
  await reopenedPanel.getByRole("button", { name: "Review", exact: true }).click();
  await reopenedPanel.getByRole("region", { name: "Review changes", exact: true }).getByLabel("I understand an external file created at this path during creation can be overwritten.").check();
  await confirmSaved(reopenedPanel);
  const exported16 = readSingleTile(await readPickedFile(page, export16Path), export16Path);
  if (!exported16.ok) throw new Error(exported16.error.message);
  expect([exported16.value.width, exported16.value.height, exported16.value.detail]).toEqual([16, 16, 2]);
  const export16Pixels = expandSingleTileToRgba(exported16.value);
  if (!export16Pixels.ok) throw new Error(export16Pixels.error.message);
  expect([...export16Pixels.value.slice(0, 4)]).toEqual([17, 33, 65, 255]);
  expect([...export16Pixels.value.slice((1 * 16 + 2) * 4, (1 * 16 + 2) * 4 + 4)]).toEqual([0, 0, 0, 0]);
  const import16Path = "import-16-*.gph";
  const import16Before = await readPickedFile(page, `Game/Example/${CURATION_SQUARE_16}`);
  const historyBeforeImport16 = await readCurationHistory(page);
  await reopenedPanel.getByLabel("GPH wildcard").fill(import16Path);
  await reopenedPanel.getByLabel("Insert position").fill("2");
  await reopenedPanel.getByRole("button", { name: "Import GPH", exact: true }).click();
  const preview16 = reopenedPanel.getByRole("region", { name: "Insertion preview", exact: true });
  const preview16Rows = preview16.getByRole("list", { name: "Insertion preview tiles", exact: true }).getByRole("listitem");
  await expect(preview16Rows).toHaveCount(2);
  const preview16RowA = preview16Rows.nth(0);
  await expect(preview16RowA).toContainText("Position 2");
  await expect(preview16RowA).toContainText("Source:");
  await expect(preview16RowA).toContainText(CURATION_GPH_16);
  const preview16ImageA = preview16RowA.getByRole("img", { name: /insertion position 2$/i });
  await expect(preview16ImageA).toBeVisible();
  expect(await readPreviewPixel(preview16ImageA, 0, 0)).toEqual([87, 143, 219, 255]);
  const preview16RowB = preview16Rows.nth(1);
  await expect(preview16RowB).toContainText("Position 3");
  await expect(preview16RowB).toContainText(CURATION_GPH_16_B);
  const preview16ImageB = preview16RowB.getByRole("img", { name: /insertion position 3$/i });
  await expect(preview16ImageB).toBeVisible();
  expect(await readPreviewPixel(preview16ImageB, 0, 0)).toEqual([147, 53, 229, 255]);
  await expect(reopenedPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 2", exact: true })).toHaveCount(0);
  expect(await readPickedFile(page, `Game/Example/${CURATION_SQUARE_16}`)).toEqual(import16Before);
  expect(await readCurationHistory(page)).toEqual(historyBeforeImport16);
  await reopenedPanel.getByRole("button", { name: "Cancel preview", exact: true }).click();
  expect(await readPickedFile(page, `Game/Example/${CURATION_SQUARE_16}`)).toEqual(import16Before);
  await expect(reopenedPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 2", exact: true })).toHaveCount(0);
  expect(await readCurationHistory(page)).toEqual(historyBeforeImport16);
  await reopenedPanel.getByRole("button", { name: "Import GPH", exact: true }).click();
  await reopenedPanel.getByRole("button", { name: "Insert previewed tiles", exact: true }).click();
  await expect(reopenedPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 3", exact: true })).toBeVisible();
  await reopenedPanel.getByRole("button", { name: "Review", exact: true }).click();
  await confirmSaved(reopenedPanel);
  const imported16 = readTileset(await readPickedFile(page, `Game/Example/${CURATION_SQUARE_16}`), CURATION_SQUARE_16);
  if (!imported16.ok) throw new Error(imported16.error.message);
  expect(imported16.value.tiles).toHaveLength(3);
  expect([...imported16.value.tiles[1]!.pixels.slice(0, 3)]).toEqual([87, 143, 219]);
  expect([...imported16.value.tiles[2]!.pixels.slice(0, 3)]).toEqual([147, 53, 229]);
  await reopenedPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_SQUARE_32}`);
  await reopenedPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 1", exact: true }).click();
  const export32Path = "Game/Example/Tiles/curation-export-32.gph";
  await reopenedPanel.getByLabel("Export path").fill(export32Path);
  await reopenedPanel.getByRole("button", { name: "Export GPH", exact: true }).click();
  await reopenedPanel.getByRole("button", { name: "Review", exact: true }).click();
  await reopenedPanel.getByRole("region", { name: "Review changes", exact: true }).getByLabel("I understand an external file created at this path during creation can be overwritten.").check();
  await confirmSaved(reopenedPanel);
  const exported32 = readSingleTile(await readPickedFile(page, export32Path), export32Path);
  if (!exported32.ok) throw new Error(exported32.error.message);
  expect([exported32.value.width, exported32.value.height, exported32.value.detail]).toEqual([32, 32, 1]);
  const export32Pixels = expandSingleTileToRgba(exported32.value);
  if (!export32Pixels.ok) throw new Error(export32Pixels.error.message);
  expect([...export32Pixels.value.slice(0, 4)]).toEqual([211, 19, 97, 255]);
  expect([...export32Pixels.value.slice((1 * 32 + 2) * 4, (1 * 32 + 2) * 4 + 4)]).toEqual([0, 0, 0, 0]);
  const import32Path = "import-32.gph";
  const import32Before = await readPickedFile(page, `Game/Example/${CURATION_SQUARE_32}`);
  await reopenedPanel.getByLabel("GPH wildcard").fill(import32Path);
  await reopenedPanel.getByLabel("Insert position").fill("2");
  await reopenedPanel.getByRole("button", { name: "Import GPH", exact: true }).click();
  const preview32 = reopenedPanel.getByRole("region", { name: "Insertion preview", exact: true });
  await expect(preview32).toContainText(`Game/Example/${CURATION_GPH_32}`);
  const preview32Row = preview32.getByRole("list", { name: "Insertion preview tiles", exact: true }).getByRole("listitem").first();
  await expect(preview32Row).toContainText("Position 2");
  await expect(preview32Row).toContainText("Source:");
  await expect(preview32Row).toContainText(CURATION_GPH_32);
  const preview32Image = preview32Row.getByRole("img", { name: /insertion position 2$/i });
  await expect(preview32Image).toBeVisible();
  expect(await readPreviewPixel(preview32Image, 0, 0)).toEqual([191, 73, 151, 255]);
  await expect(reopenedPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 2", exact: true })).toHaveCount(0);
  await reopenedPanel.getByRole("button", { name: "Insert previewed tiles", exact: true }).click();
  await expect(reopenedPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 2", exact: true })).toBeVisible();
  await reopenedPanel.getByRole("button", { name: "Review", exact: true }).click();
  await confirmSaved(reopenedPanel);
  const imported32 = readTileset(await readPickedFile(page, `Game/Example/${CURATION_SQUARE_32}`), CURATION_SQUARE_32);
  if (!imported32.ok) throw new Error(imported32.error.message);
  expect(imported32.value.tiles).toHaveLength(2);
  await reopenedPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_ISO}`);
  await reopenedPanel.getByLabel("Choose right tileset").selectOption(`Game/Example/${CURATION_A}`);
  const isoLeft = reopenedPanel.getByRole("region", { name: "Left tileset", exact: true });
  const isoRight = reopenedPanel.getByRole("region", { name: "Right tileset", exact: true });
  const isoBefore = await readPickedFile(page, `Game/Example/${CURATION_ISO}`);
  await isoRight.getByRole("button", { name: "Tile 1", exact: true }).click();
  await isoLeft.getByRole("button", { name: "Tile 1", exact: true }).click();
  await reopenedPanel.getByLabel("Insert position").fill("2");
  await reopenedPanel.getByRole("button", { name: "Insert from other set", exact: true }).click();
  const isoPreview = reopenedPanel.getByRole("region", { name: "Insertion preview", exact: true });
  await expect(isoPreview).toContainText(CURATION_A);
  await expect(isoPreview).toContainText(CURATION_ISO);
  const isoPreviewRow = isoPreview.getByRole("list", { name: "Insertion preview tiles", exact: true }).getByRole("listitem").first();
  await expect(isoPreviewRow).toContainText("Position 2");
  await expect(isoPreviewRow).toContainText("Source:");
  await expect(isoPreviewRow).toContainText(CURATION_A);
  const isoPreviewImage = isoPreviewRow.getByRole("img", { name: /insertion position 2$/i });
  await expect(isoPreviewImage).toBeVisible();
  expect(await readPreviewPixel(isoPreviewImage, 31, 0)).toEqual([211, 37, 51, 255]);
  // The specified paired diagonals mix source (1, 2) into diamond cell (30, 1).
  expect(await readPreviewPixel(isoPreviewImage, 30, 1)).toEqual([186, 142, 147, 255]);
  expect(await readPreviewPixel(isoPreviewImage, 0, 0)).toEqual([0, 0, 0, 0]);
  await expect(isoLeft.getByRole("button", { name: "Tile 2", exact: true })).toHaveCount(0);
  expect(await readPickedFile(page, `Game/Example/${CURATION_ISO}`)).toEqual(isoBefore);
  await reopenedPanel.getByRole("button", { name: "Insert previewed tiles", exact: true }).click();
  await expect(isoLeft.getByRole("button", { name: "Tile 2", exact: true })).toBeVisible();
  await reopenedPanel.getByRole("button", { name: "Review", exact: true }).click();
  await confirmSaved(reopenedPanel);
  const convertedIso = readTileset(await readPickedFile(page, `Game/Example/${CURATION_ISO}`), CURATION_ISO);
  if (!convertedIso.ok) throw new Error(convertedIso.error.message);
  expect(convertedIso.value.detail.isometric).toBe(true);
  expect(convertedIso.value.tiles).toHaveLength(2);
  const convertedIsoPixels = expandTileToRgba(convertedIso.value, 1);
  if (!convertedIsoPixels.ok) throw new Error(convertedIsoPixels.error.message);
  expect([...convertedIsoPixels.value.slice((31 * 32) * 4, (31 * 32) * 4 + 4)]).toEqual([211, 37, 51, 255]);
  expect([...convertedIsoPixels.value.slice(0, 4)]).toEqual([0, 0, 0, 0]);
  expect([...convertedIsoPixels.value.slice((30 * 32 + 1) * 4, (30 * 32 + 1) * 4 + 4)]).toEqual([186, 142, 147, 255]);
  expect([...imported32.value.tiles[1]!.pixels.slice(0, 3)]).toEqual([191, 73, 151]);
});
test("browser host reviews recovery and preserves references through deduplication", async ({ page }) => {
  test.setTimeout(90_000);
  const { browser, openBoard } = await setupCurationWorkspace(page);
  await browser.getByLabel("Source").selectOption(`Game/Example/${CURATION_A}`);
  await browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const reopenedPanel = page.getByRole("region", { name: "Curate tilesets", exact: true });
  const seedLeft = reopenedPanel.getByRole("region", { name: "Left tileset", exact: true });
  const seedRight = reopenedPanel.getByRole("region", { name: "Right tileset", exact: true });
  await reopenedPanel.getByLabel("Choose right tileset").selectOption(`Game/Example/${CURATION_B}`);
  await seedRight.getByRole("button", { name: "Tile 1", exact: true }).click();
  await seedLeft.getByRole("button", { name: "Tile 1", exact: true }).click();
  await reopenedPanel.getByLabel("Insert position").fill("2");
  await reopenedPanel.getByRole("button", { name: "Insert from other set", exact: true }).click();
  await reopenedPanel.getByRole("button", { name: "Review", exact: true }).click();
  const seedReview = reopenedPanel.getByRole("region", { name: "Review changes", exact: true });
  await seedReview.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.").check();
  await confirmSaved(reopenedPanel);
  await reopenedPanel.getByRole("button", { name: "Cancel", exact: true }).click();
  const beforeRecoveryReview = await readPickedFile(page, `Game/Example/${CURATION_A}`);
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).hover();
  await page.getByRole("menuitem", { name: "Project Recovery…", exact: true }).click();
  const recoveryDialog = page.getByRole("dialog", { name: "Project recovery", exact: true });
  const sourceGroup = recoveryDialog.locator("article").filter({ hasText: `Game/Example/${CURATION_A}` }).first();
  await sourceGroup.getByRole("button", { name: "Review restore", exact: true }).click();
  const recoverySheet = page.getByRole("dialog", { name: "Tileset recovery review", exact: true });
  await expect(recoverySheet.getByRole("region", { name: "Review changes", exact: true })).toContainText(CURATION_A);
  expect(await readPickedFile(page, `Game/Example/${CURATION_A}`)).toEqual(beforeRecoveryReview);
  await recoverySheet.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(recoverySheet).toHaveCount(0);
  expect(await readPickedFile(page, `Game/Example/${CURATION_A}`)).toEqual(beforeRecoveryReview);
  await recoveryDialog.getByRole("button", { name: "Close recovery", exact: true }).last().click();
  await expect(recoveryDialog).toHaveCount(0);
  await openBoard("curation-dedupe-reference.brd");
  const dedupeBoardBefore = await readPickedFile(page, `Game/Example/${CURATION_DEDUPE_BOARD}`);
  const placedBoardBefore = readBoard(new BinaryReader(dedupeBoardBefore, CURATION_DEDUPE_BOARD));
  if (!placedBoardBefore.ok) throw new Error(placedBoardBefore.error.message);
  expect(placedBoardBefore.value.tileMatrix).toEqual([1]);
  expect(placedBoardBefore.value.lut[1]).toBe("curation-dedupe.tst3");
  const placedBrowser = page.getByRole("region", { name: "Tileset browser", exact: true });
  await placedBrowser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const placedPanel = page.getByRole("region", { name: "Curate tilesets", exact: true });
  await placedPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_DEDUPE}`);
  const placedLeft = placedPanel.getByRole("region", { name: "Left tileset", exact: true });
  await placedPanel.getByRole("button", { name: "Deduplicate", exact: true }).click();
  await expect(placedLeft.getByRole("button", { name: "Tile 3", exact: true })).toHaveCount(0);
  await expect(placedLeft.getByRole("button", { name: "Tile 2", exact: true })).toBeVisible();
  await placedPanel.getByRole("button", { name: "Review", exact: true }).click();
  const placedReview = placedPanel.getByRole("region", { name: "Review changes", exact: true });
  await expect(placedReview).toContainText(`Game/Example/${CURATION_DEDUPE_BOARD}`);
  await expect(placedReview).toContainText("curation-dedupe.tst3");
  await placedReview.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.").check();
  await confirmSaved(placedPanel);
  const placedDedupe = readTileset(await readPickedFile(page, `Game/Example/${CURATION_DEDUPE}`), CURATION_DEDUPE);
  if (!placedDedupe.ok) throw new Error(placedDedupe.error.message);
  expect(placedDedupe.value.tiles).toHaveLength(2);
  expect(placedDedupe.value.residue).toEqual(new Uint8Array([0x44, 0x45, 0x44]));
  expect([...placedDedupe.value.tiles[0]!.pixels.slice(0, 3)]).toEqual([211, 37, 51]);
  expect([...placedDedupe.value.tiles[1]!.pixels.slice(0, 3)]).toEqual([23, 71, 199]);
  expect(await readPickedFile(page, `Game/Example/${CURATION_DEDUPE_BOARD}`)).toEqual(dedupeBoardBefore);
  const placedBoardAfter = readBoard(new BinaryReader(await readPickedFile(page, `Game/Example/${CURATION_DEDUPE_BOARD}`), CURATION_DEDUPE_BOARD));
  if (!placedBoardAfter.ok) throw new Error(placedBoardAfter.error.message);
  expect(placedBoardAfter.value.tileMatrix).toEqual([1]);
  expect(placedBoardAfter.value.lut[1]).toBe("curation-dedupe.tst3");
  await placedPanel.getByRole("button", { name: "Cancel", exact: true }).click();
  await placedBrowser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const reopenedPlacedPanel = page.getByRole("region", { name: "Curate tilesets", exact: true });
  await reopenedPlacedPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_DEDUPE}`);
  const reopenedPlacedLeft = reopenedPlacedPanel.getByRole("region", { name: "Left tileset", exact: true });
  await expect(reopenedPlacedLeft.getByRole("button", { name: "Tile 2", exact: true })).toBeVisible();
  await expect(reopenedPlacedLeft.getByRole("button", { name: "Tile 3", exact: true })).toHaveCount(0);
  expect(await readPreviewPixel(reopenedPlacedLeft.getByRole("button", { name: "Tile 2", exact: true }).locator("canvas"), 0, 0)).toEqual([23, 71, 199, 255]);
  await reopenedPlacedPanel.getByRole("button", { name: "Cancel", exact: true }).click();
});

test("browser native curation preserves animated copies and freshly stamps the saved managed brush", async ({ page }) => {
  // Real FSA publication and provider stamping cannot be proved by a mocked receiving host.
  test.setTimeout(120_000);
  const fixtures = nativeCurationFixtureFiles();
  await installFolderPicker(page, fixtures.ordinary.map(({ path, bytes }) => ({ path, bytes: [...bytes] })));
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const boards = page.getByRole("treeitem", { name: /^Boards, folder/ });
  if (await boards.getAttribute("aria-expanded") !== "true") await boards.dblclick();
  await page.getByRole("treeitem", { name: /^curation-native\.tkrscn,/ }).dblclick();
  const scope = page.locator("body");
  const saveScene = async (): Promise<void> => { await page.getByRole("button", { name: "Save active editor", exact: true }).click(); };
  await runNativeCurationCopyProof(scope, expect, (path) => readPickedFile(page, path), saveScene, async (path) => {
    expect(await pickedFileExists(page, path)).toBe(false);
  });
  const previousBoard = await readPickedFile(page, "Boards/curation-native.brd");
  const reusedBefore = new Map<string, Uint8Array>();
  const plannedHashes = new Map<string, string>();
  const saveSceneWithReview = async (): Promise<void> => {
    await page.getByRole("button", { name: "Save active editor", exact: true }).click();
    const review = page.getByRole("dialog");
    await expect(review).toContainText("Generated outputs need review before regeneration.");
    const detail = await review.locator("p").nth(1).textContent();
    if (detail === null) throw new Error("The managed-brush build review did not include its detail.");
    const rowPattern = /([^ ]+): (create|replace and claim ownership|replace|claim ownership|refresh receipt|reuse)(?: \(([^)]+)\))?; planned ([0-9a-f]{64}); on disk ([0-9a-f]{64}|absent)\./g;
    const rows = [...detail.matchAll(rowPattern)];
    expect(detail.replace(rowPattern, "").trim()).toBe("");
    const reusedPaths = [
      CURATION_NATIVE_OUTPUT,
      "Tiles/curation-animated-output.tst",
      animationOutputPath("curation-animated-output", CURATION_NATIVE_ANIMATION),
      animationOutputPath("curation-native-output", CURATION_NATIVE_COPY),
      animationOutputPath("curation-native-output", CURATION_NATIVE_DUPLICATE),
    ];
    const expectedPaths = ["Boards/curation-native.brd", CURATION_NATIVE_BRUSH_OUTPUT, ...reusedPaths].sort();
    expect(rows.map((row) => row[1]).sort()).toEqual(expectedPaths);
    const boardReview = rows.find((row) => row[1] === "Boards/curation-native.brd");
    const brushOutput = rows.find((row) => row[1] === CURATION_NATIVE_BRUSH_OUTPUT);
    if (boardReview === undefined || brushOutput === undefined) throw new Error(`The managed-brush review omitted a planned destination: ${detail}`);
    expect(boardReview[3]).toBe("stale");
    expect(boardReview[2]).toBe("replace");
    expect(boardReview[5]).toBe(createHash("sha256").update(previousBoard).digest("hex"));
    expect(boardReview[4]).not.toBe(boardReview[5]);
    expect(brushOutput[2]).toBe("create");
    expect(brushOutput[3]).toBeUndefined();
    expect(brushOutput[5]).toBe("absent");
    plannedHashes.set("Boards/curation-native.brd", boardReview[4]!);
    plannedHashes.set(CURATION_NATIVE_BRUSH_OUTPUT, brushOutput[4]!);
    for (const path of reusedPaths) {
      const reused = rows.find((row) => row[1] === path);
      if (reused === undefined) throw new Error(`The managed-brush review omitted reused output ${path}: ${detail}`);
      expect(reused[2]).toBe("reuse");
      expect(reused[3]).toBeUndefined();
      const bytes = await readPickedFile(page, path);
      const hash = createHash("sha256").update(bytes).digest("hex");
      expect(reused[4]).toBe(hash);
      expect(reused[5]).toBe(hash);
      reusedBefore.set(path, bytes);
      plannedHashes.set(path, reused[4]!);
    }
    await review.getByRole("button", { name: "Authorize listed outputs", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: /^Scene saved and board built\.$/ })).toBeVisible();
  };
  await installPickedFiles(page, fixtures.managed);
  await runManagedCurationBrushProof(scope, expect, (path) => readPickedFile(page, path), saveSceneWithReview);
  for (const [path, bytes] of reusedBefore) expect(await readPickedFile(page, path)).toEqual(bytes);
  for (const path of ["Boards/curation-native.brd", CURATION_NATIVE_BRUSH_OUTPUT]) {
    const bytes = await readPickedFile(page, path);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe(plannedHashes.get(path));
  }
});
