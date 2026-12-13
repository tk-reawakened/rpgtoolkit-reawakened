import { assertReadableCurationTile } from "./curation-layout-proof.ts";
import { isJournalDescendant, type JournalEdge } from "./journal-lineage.ts";
import { createHash } from "node:crypto";
import { expandSingleTileToRgba, expandTileToRgba, readSingleTile, readTileset, type Tileset } from "@tk-reawakened/core";
import { boardToScreen, clampViewport } from "@tk-reawakened/editor-model";
import type { expect as playwrightExpect, Frame, Locator, Page } from "@playwright/test";
import { beginNativeQuickOpenFile, openNativeQuickOpenFile } from "./native-quick-open.ts";
import { runNativeCurationCopyProof } from "./native-curation-journey.ts";
import {
  CURATION_A, CURATION_B, CURATION_ISO, CURATION_NATIVE_BRUSH, CURATION_NATIVE_BRUSH_LEFT, CURATION_NATIVE_OUTPUT,
  CURATION_NATIVE_BRUSH_OUTPUT, CURATION_NATIVE_SCENE, CURATION_REFERENCE_BOARD, CURATION_SQUARE_16, CURATION_SQUARE_32, type CurationFixtureFile,
} from "./curation-fixture.ts";

export interface CurationProofHost {
  readonly readBacking: (path: string) => Promise<Uint8Array>;
  readonly writeBacking: (path: string, bytes: Uint8Array) => Promise<void>;
  readonly readCheckpointGroups: () => Promise<readonly unknown[]>;
  readonly readBackupEvents: () => readonly { readonly kind: string; readonly value: string }[];
  readonly readWriteFailures: () => readonly { readonly kind: string; readonly path: string; readonly code: string | null; readonly message: string }[];
  readonly readWriteOperations: () => readonly { readonly kind: string; readonly path: string }[];
  readonly readReadOperations: () => readonly { readonly id: number; readonly op: string; readonly kind: string; readonly path: string }[];
  readonly readCheckpointProgress: () => Promise<readonly unknown[]>;
  readonly removeNextWorkbenchBackup: () => void;
  readonly screenshotDirectory: string;
  readonly failWritesUnder: (pathPrefix: string) => void;
  readonly allowWrites: () => void;
  readonly withBackingWriteRefused: (path: string, check: () => Promise<void>) => Promise<void>;
  readonly withBackingWritePersistedThenRefused: (path: string, check: () => Promise<void>) => Promise<void>;
  readonly readPersistedWriteAttempt: (path: string) => Promise<Uint8Array | null>;
  readonly restart: (page: Page) => Promise<void>;
  readonly openJournalOnlyWindow: (page: Page) => Promise<Page>;
  readonly installNativeFixture: () => Promise<void>;
  readonly installManagedFixture: () => Promise<readonly CurationFixtureFile[]>;
}
type Expect = typeof playwrightExpect;

function decodedTiles(bytes: Uint8Array, path: string): Tileset {
  const result = readTileset(bytes, path);
  if (!result.ok) throw new Error(`Could not decode ${path}: ${result.error.message}`);
  return result.value;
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
async function nativeFrameOnScreen(frame: Frame): Promise<boolean> {
  for (let owner = frame; owner.parentFrame() !== null; owner = owner.parentFrame()!) {
    const element = await owner.frameElement();
    try {
      if (!await element.isVisible()) return false;
    } finally {
      await element.dispose();
    }
  }
  return true;
}
async function confirmSaved(panel: Locator, expect: Expect): Promise<void> {
  await panel.getByRole("button", { name: "Confirm this review", exact: true }).click();
  try { await expect(panel.getByRole("status").filter({ hasText: /^Curation saved\./ })).toBeVisible({ timeout: 30_000 }); }
  catch (error) { throw new Error(`Curation did not report a successful save. Panel text:\n${await panel.innerText()}`, { cause: error }); }
}


/** Real packaged VS Code webview journey. Every published result is read back from the proof filesystem. */
export async function runVscodeCurationProof(
  page: Page,
  expect: Expect,
  workbenchUrl: string,
  host: CurationProofHost,
): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible();
  const openLegacyTileset = async (path: string | null = `Game/Example/${CURATION_A}`, targetPage: Page = page) => {
    if (path !== null) await openNativeQuickOpenFile(targetPage, expect, path);
    let frame: Frame | undefined;
    try {
      await expect.poll(async () => {
        for (const candidate of targetPage.frames()) {
          if (await candidate.getByRole("region", { name: "Tileset artwork", exact: true }).isVisible().catch(() => false)
            && await nativeFrameOnScreen(candidate)) {
            frame = candidate;
            return true;
          }
        }
        return false;
      }, { timeout: 30_000 }).toBe(true);
    } catch (error) {
      const widget = await targetPage.locator(".quick-input-widget").innerText().catch(() => "");
      const notices = await targetPage.locator(".notifications-toasts").innerText().catch(() => "");
      const tabs = await targetPage.getByRole("tab").allInnerTexts().catch(() => []);
      throw new Error(`Tileset artwork did not open. Quick input: ${JSON.stringify(widget)}; notices: ${JSON.stringify(notices)}; tabs: ${JSON.stringify(tabs)}; frames: ${JSON.stringify(targetPage.frames().map((candidate) => candidate.url()))}; backup events: ${JSON.stringify(host.readBackupEvents())}`, { cause: error });
    }
    if (frame === undefined) throw new Error("Legacy TST custom editor did not open");
    return { root: frame.getByRole("region", { name: "Tileset artwork", exact: true }), frame };
  };
  const runWorkbenchRevert = async (): Promise<void> => {
    await page.keyboard.press("ControlOrMeta+Shift+P");
    const input = page.locator(".quick-input-widget input:visible");
    await expect(input).toHaveCount(1);
    await input.fill(">File: Revert File");
    const command = page.getByRole("option", { name: /^File: Revert File(?:,|$)/ }).first();
    await expect(command).toBeVisible();
    await command.click();
    await expect(page.locator(".quick-input-widget")).toBeHidden({ timeout: 10_000 });
  };
  const finishRecoveryPreview = async (targetPage: Page, pixel?: { x: number; y: number; rgba: number[] }): Promise<string> => {
    let preview: Frame | undefined;
    await expect.poll(async () => {
      for (const candidate of targetPage.frames()) {
        if (await candidate.getByRole("heading", { name: "Recovery copy preview", exact: true }).isVisible().catch(() => false)) {
          preview = candidate;
          return true;
        }
      }
      return false;
    }, { timeout: 30_000 }).toBe(true);
    if (preview === undefined) throw new Error("The selected recovery copy did not open its artwork preview.");
    await expect(preview.getByRole("status")).toContainText("Tile 1 of");
    if (pixel !== undefined) await expect.poll(() => readPreviewPixel(preview!.locator("canvas"), pixel.x, pixel.y)).toEqual(pixel.rgba);
    const fingerprint = await preview.locator("#fingerprint").innerText();
    expect(fingerprint).toMatch(/^[0-9a-f]{64}$/);
    await preview.getByRole("button", { name: "Done reviewing", exact: true }).click();
    return fingerprint;
  };
  const legacyTileset = (await openLegacyTileset()).root;
  await expect(legacyTileset.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const openBoard = async (targetPage: Page = page) => {
    await openNativeQuickOpenFile(targetPage, expect, `Game/Example/${CURATION_REFERENCE_BOARD}`);
    let frame: Frame | undefined;
    await expect.poll(async () => {
      for (const candidate of targetPage.frames()) {
        if (await candidate.locator(".tkr-board:visible").isVisible().catch(() => false)
          && await nativeFrameOnScreen(candidate)) {
          frame = candidate;
          return true;
        }
      }
      return false;
    }, { timeout: 30_000, intervals: [100, 250, 500] }).toBe(true);
    if (frame === undefined) throw new Error("The board custom editor did not open");
    const activeCurator = frame.getByRole("region", { name: "Curate tilesets", exact: true });
    if (await activeCurator.isVisible()) await activeCurator.getByRole("button", { name: "Cancel", exact: true }).click();
    const browser = frame.getByRole("region", { name: "Tileset browser", exact: true });
    if (!await browser.isVisible()) {
      await frame.locator(".tkr-board:visible").click({ position: { x: 12, y: 12 } });
      await targetPage.keyboard.press("l");
    }
    await expect(browser).toBeVisible();
    return { frame, browser };
  };
  const initialBoard = await openBoard();
  const boardBefore = await host.readBacking(`Game/Example/${CURATION_REFERENCE_BOARD}`);
  await expect.poll(() => readBoardPixel(initialBoard.frame.locator("canvas.tkr-board-canvas"), 8, 8)).toEqual([23, 71, 199, 255]);
  const browser = initialBoard.browser;
  const selector = browser.getByLabel("Source");
  await selector.selectOption(`Game/Example/${CURATION_A}`);
  await expect(browser.getByRole("button", { name: "Curate tilesets", exact: true })).toBeEnabled();
  await browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const panel = initialBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(panel).toBeVisible();
  await expect(panel).toHaveCSS("display", "grid");
  await expect(panel.getByRole("heading", { name: "Set A", exact: true })).toBeVisible();
  try {
    await panel.getByLabel("Choose right tileset").selectOption(`Game/Example/${CURATION_B}`);
  } catch (error) {
    throw new Error(`Packaged curator donor selection failed.\n${await panel.innerText()}\nOptions: ${JSON.stringify(await panel.getByLabel("Choose right tileset").locator("option").evaluateAll((options) => options.map((option) => ({ value: (option as HTMLOptionElement).value, label: option.textContent }))))}`, { cause: error });
  }
  const leftSet = panel.getByRole("region", { name: "Left tileset", exact: true });
  const rightSet = panel.getByRole("region", { name: "Right tileset", exact: true });
  const sourceBefore = await host.readBacking(`Game/Example/${CURATION_A}`);
  const donorBefore = await host.readBacking(`Game/Example/${CURATION_B}`);
  const checkpointsBefore = await host.readCheckpointGroups();
  await rightSet.getByRole("button", { name: "Tile 1", exact: true }).click();
  await leftSet.getByRole("button", { name: "Tile 1", exact: true }).click();
  await panel.getByLabel("Insert position").fill("2");
  await panel.getByRole("button", { name: "Insert from other set", exact: true }).click();
  await expect(leftSet.getByRole("button", { name: "Tile 4", exact: true })).toBeVisible();
  await expect.poll(() => readPreviewPixel(leftSet.getByRole("button", { name: "Tile 2", exact: true }).locator("canvas"), 0, 0)).toEqual([31, 177, 83, 255]);
  await panel.getByRole("button", { name: "Undo", exact: true }).click();
  await panel.getByRole("button", { name: "Redo", exact: true }).click();
  expect(await host.readBacking(`Game/Example/${CURATION_A}`)).toEqual(sourceBefore);
  expect(await host.readBacking(`Game/Example/${CURATION_B}`)).toEqual(donorBefore);
  expect(await host.readCheckpointGroups()).toEqual(checkpointsBefore);
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(browser).toBeVisible();
  await expect(browser.getByLabel("Source")).toHaveValue(`Game/Example/${CURATION_A}`);
  expect(await host.readCheckpointGroups()).toEqual(checkpointsBefore);
  await browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  let publishPanel = initialBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(publishPanel).toBeVisible();
  await publishPanel.getByLabel("Choose right tileset").selectOption(`Game/Example/${CURATION_B}`);
  await publishPanel.getByRole("region", { name: "Right tileset", exact: true }).getByRole("button", { name: "Tile 1", exact: true }).click();
  await publishPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 1", exact: true }).click();
  await publishPanel.getByLabel("Insert position").fill("2");
  await publishPanel.getByRole("button", { name: "Insert from other set", exact: true }).click();
  await publishPanel.getByLabel("Export path").fill("Game/Example/Tiles/curation-partial-export.gph");
  await publishPanel.getByRole("button", { name: "Export GPH", exact: true }).click();
  await publishPanel.getByRole("button", { name: "Review", exact: true }).click();
  const review = publishPanel.getByRole("region", { name: "Review changes", exact: true });
  await expect(review).toContainText("Known uses");
  await expect(review).toContainText("Game/Example/Boards/curation-reference.brd");
  await expect(review).toContainText("Uncertain or unexamined uses");
  await expect(review).toContainText("curation-partial-export.gph");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await publishPanel.getByRole("heading", { name: "Curate tilesets", exact: true }).scrollIntoViewIfNeeded();
  await expect.poll(async () => {
    const a = await publishPanel.getByRole("region", { name: "Left tileset", exact: true }).boundingBox();
    const b = await publishPanel.getByRole("region", { name: "Right tileset", exact: true }).boundingBox();
    return a !== null && b !== null && b.x > a.x && Math.abs(a.y - b.y) <= 1;
  }).toBe(true);
  await assertReadableCurationTile(publishPanel, expect);
  await page.screenshot({ path: `${host.screenshotDirectory}/tileset-curation-wide.png`, fullPage: true });
  await review.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.").check();
  await review.getByLabel("I understand an external file created at this path during creation can be overwritten.").check();
  await page.setViewportSize({ width: 640, height: 900 });
  await publishPanel.getByRole("heading", { name: "Curate tilesets", exact: true }).scrollIntoViewIfNeeded();
  await expect.poll(async () => {
    const a = await publishPanel.getByRole("region", { name: "Left tileset", exact: true }).boundingBox();
    const b = await publishPanel.getByRole("region", { name: "Right tileset", exact: true }).boundingBox();
    return a !== null && b !== null && b.y >= a.y + a.height;
  }).toBe(true);
  await expect.poll(() => publishPanel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await assertReadableCurationTile(publishPanel, expect);
  await page.screenshot({ path: `${host.screenshotDirectory}/tileset-curation-compact.png`, fullPage: true });
  await publishPanel.getByLabel("Thumbnail columns").focus();
  await expect(publishPanel.getByLabel("Thumbnail columns")).toBeFocused();
  await expect(publishPanel.getByLabel("Thumbnail columns")).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 1000 });
  const partialFailureStart = host.readWriteFailures().length;
  host.failWritesUnder("/Game/Example/Tiles/curation-partial-export.gph");
  try {
    await publishPanel.getByRole("button", { name: "Confirm this review", exact: true }).click();
    try { await expect(publishPanel.getByRole("status").filter({ hasText: /fail|could not|write/i }).first()).toBeVisible({ timeout: 30_000 }); }
    catch (error) {
      throw new Error(`Curation did not report the refused write. Panel text:\n${await publishPanel.innerText()}\nWrite failures: ${JSON.stringify(host.readWriteFailures().slice(partialFailureStart))}\nRecovery groups: ${JSON.stringify(await host.readCheckpointGroups())}`, { cause: error });
    }
    expect(host.readWriteFailures().slice(partialFailureStart).some((failure) => failure.path === "/Game/Example/Tiles/curation-partial-export.gph")).toBe(true);
  } finally {
    host.allowWrites();
  }
  const partialSource = decodedTiles(await host.readBacking(`Game/Example/${CURATION_A}`), CURATION_A);
  expect(partialSource.tiles).toHaveLength(4);
  await expect.poll(async () => await host.readBacking("Game/Example/Tiles/curation-partial-export.gph").then(() => true, () => false)).toBe(false);
  await expect.poll(() => readBoardPixel(initialBoard.frame.locator("canvas.tkr-board-canvas"), 8, 8)).toEqual([31, 177, 83, 255]);
  await host.restart(page);
  const reopenedBoard = await openBoard();
  const recoveryBrowser = reopenedBoard.browser;
  await recoveryBrowser.getByLabel("Source").selectOption(`Game/Example/${CURATION_A}`);
  await recoveryBrowser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const recoveryPanel = reopenedBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  publishPanel = recoveryPanel;
  await recoveryPanel.getByRole("button", { name: "Refresh recovery", exact: true }).click();
  const recovery = recoveryPanel.getByRole("region", { name: "Curation recovery", exact: true });
  const recoveryArticle = recovery.locator("article").first();
  await expect(recoveryArticle).toBeVisible();
  await recoveryArticle.getByLabel(/^Recovery mode/).selectOption("remaining");
  await recoveryArticle.getByRole("button", { name: "Review recovery", exact: true }).click();
  const recoveryReview = recoveryPanel.getByRole("region", { name: "Review changes", exact: true });
  await expect(recoveryReview).toContainText("curation-partial-export.gph");
  await recoveryReview.getByLabel("I understand an external file created at this path during creation can be overwritten.").check();
  await confirmSaved(recoveryPanel, expect);
  const partialExport = readSingleTile(await host.readBacking("Game/Example/Tiles/curation-partial-export.gph"), "Tiles/curation-partial-export.gph");
  if (!partialExport.ok) throw new Error(`Could not reopen recovered partial export: ${partialExport.error.message}`);
  expect([partialExport.value.width, partialExport.value.height]).toEqual([32, 32]);
  const accepted = decodedTiles(await host.readBacking(`Game/Example/${CURATION_A}`), CURATION_A);
  const donorAfter = await host.readBacking(`Game/Example/${CURATION_B}`);
  expect(accepted.tiles).toHaveLength(4);
  expect(accepted.residue).toEqual(new Uint8Array([0x43, 0x55, 0x52]));
  expect([...accepted.tiles[1]!.pixels.slice(0, 3)]).toEqual([31, 177, 83]);
  expect(donorAfter).toEqual(donorBefore);
  expect([...sourceBefore.slice(-3)]).toEqual([0x43, 0x55, 0x52]);
  await publishPanel.getByRole("button", { name: "Cancel", exact: true }).click();
  const savedBoard = await openBoard();
  await expect.poll(() => readBoardPixel(savedBoard.frame.locator("canvas.tkr-board-canvas"), 8, 8)).toEqual([31, 177, 83, 255]);
  const sourceRow = savedBoard.browser.locator('[data-browser-reference="curation-a.tst2"]');
  await sourceRow.locator(".tkr-tileset-browser-source").focus(); // The tile in the board's sheet takes Shift+F10 since #2978.
  await page.keyboard.press("Shift+F10");
  await savedBoard.frame.getByRole("button", { name: "Edit tile artwork", exact: true }).click();
  const savedArtworkView = await openLegacyTileset(null);
  const savedArtwork = savedArtworkView.root;
  await expect(savedArtwork.getByLabel("Tile", { exact: true })).toHaveValue("1");
  await expect(savedArtwork.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await expect.poll(() => savedArtwork.getByRole("img", { name: "Pixel canvas", exact: true }).evaluate((element) => {
    const canvas = element as HTMLCanvasElement;
    return [...canvas.getContext("2d")!.getImageData(Math.floor(canvas.width / 64), Math.floor(canvas.height / 64), 1, 1).data];
  })).toEqual([31, 177, 83, 255]);
  const returnedBoard = await openBoard();
  const returnedCanvas = returnedBoard.frame.locator(".tkr-board:visible canvas.tkr-board-canvas");
  await expect(returnedCanvas).toBeVisible();
  await expect.poll(() => readBoardPixel(returnedCanvas, 8, 8)).toEqual([31, 177, 83, 255]);
  expect(await host.readBacking(`Game/Example/${CURATION_REFERENCE_BOARD}`)).toEqual(boardBefore);
  await returnedBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  publishPanel = returnedBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await publishPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_SQUARE_16}`);
  await publishPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 1", exact: true }).click();
  const exportPath = `Game/Example/Tiles/curation-export-16.gph`;
  await publishPanel.getByLabel("Export path").fill(exportPath);
  await publishPanel.getByRole("button", { name: "Export GPH", exact: true }).click();
  await publishPanel.getByRole("button", { name: "Review", exact: true }).click();
  const exportReview = publishPanel.getByRole("region", { name: "Review changes", exact: true });
  await expect(exportReview).toContainText(exportPath);
  await exportReview.getByLabel("I understand an external file created at this path during creation can be overwritten.").check();
  await confirmSaved(publishPanel, expect);
  const export16 = readSingleTile(await host.readBacking(exportPath), exportPath);
  if (!export16.ok) throw new Error(`Could not reopen exported ${exportPath}: ${export16.error.message}`);
  expect([export16.value.width, export16.value.height, export16.value.detail]).toEqual([16, 16, 2]);
  const visible16 = expandSingleTileToRgba(export16.value);
  if (!visible16.ok) throw new Error(`Could not expand exported ${exportPath}: ${visible16.error.message}`);
  expect([...visible16.value.slice(0, 4)]).toEqual([17, 33, 65, 255]);
  expect([...visible16.value.slice((1 * 16 + 2) * 4, (1 * 16 + 2) * 4 + 4)]).toEqual([0, 0, 0, 0]);
  await publishPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_SQUARE_32}`);
  await publishPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 1", exact: true }).click();
  const export32Path = `Game/Example/Tiles/curation-export-32.gph`;
  await publishPanel.getByLabel("Export path").fill(export32Path);
  await publishPanel.getByRole("button", { name: "Export GPH", exact: true }).click();
  await publishPanel.getByRole("button", { name: "Review", exact: true }).click();
  await expect(publishPanel.getByRole("region", { name: "Review changes", exact: true })).toContainText(export32Path);
  await publishPanel.getByRole("region", { name: "Review changes", exact: true }).getByLabel("I understand an external file created at this path during creation can be overwritten.").check();
  await confirmSaved(publishPanel, expect);
  const export32 = readSingleTile(await host.readBacking(export32Path), export32Path);
  if (!export32.ok) throw new Error(`Could not reopen exported ${export32Path}: ${export32.error.message}`);
  expect([export32.value.width, export32.value.height, export32.value.detail]).toEqual([32, 32, 1]);
  const visible32 = expandSingleTileToRgba(export32.value);
  if (!visible32.ok) throw new Error(`Could not expand exported ${export32Path}: ${visible32.error.message}`);
  expect([...visible32.value.slice(0, 4)]).toEqual([211, 19, 97, 255]);
  expect([...visible32.value.slice((1 * 32 + 2) * 4, (1 * 32 + 2) * 4 + 4)]).toEqual([0, 0, 0, 0]);
  const beforeTstRefusal = await host.readBacking(`Game/Example/${CURATION_A}`);
  await publishPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_A}`);
  const refusalSet = publishPanel.getByRole("region", { name: "Left tileset", exact: true });
  await refusalSet.getByRole("button", { name: "Tile 4", exact: true }).click();
  await publishPanel.getByLabel("Insert position").fill("1");
  await publishPanel.getByRole("button", { name: "Move", exact: true }).click();
  await publishPanel.getByRole("button", { name: "Review", exact: true }).click();
  const refusalReview = publishPanel.getByRole("region", { name: "Review changes", exact: true });
  await expect(refusalReview).toContainText(`Game/Example/${CURATION_A}`);
  await refusalReview.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.").check();
  const groupsBeforeTstFailure = await host.readCheckpointGroups();
  const tstPath = `Game/Example/${CURATION_A}`;
  const tstReadStart = host.readReadOperations().length;
  const tstWriteStart = host.readWriteOperations().length;
  const tstFailureStart = host.readWriteFailures().length;
  await host.withBackingWritePersistedThenRefused(tstPath, async () => {
    await publishPanel.getByRole("button", { name: "Confirm this review", exact: true }).click();
    try { await expect(publishPanel.getByRole("status").filter({ hasText: /fail|could not|write/i }).first()).toBeVisible(); }
    catch (error) {
      const attempted = await host.readPersistedWriteAttempt(tstPath);
      const reads = host.readReadOperations().slice(tstReadStart);
      const writes = host.readWriteOperations().slice(tstWriteStart);
      const pendingReads = reads.filter((read) => read.kind === "read-request" && !reads.some((later) => later.id === read.id && later.kind !== "read-request"));
      throw new Error(`TST refusal did not reach the expected failure status. Panel text:\n${await publishPanel.innerText()}\nPersisted target attempt: ${attempted === null ? "not reached" : `${attempted.byteLength} bytes`}\nPending reads: ${JSON.stringify(pendingReads)}\nRead operations: ${JSON.stringify(reads)}\nWrite operations: ${JSON.stringify(writes)}\nWrite failures: ${JSON.stringify(host.readWriteFailures().slice(tstFailureStart))}\nCheckpoint progress snapshot (non-atomic): ${JSON.stringify(await host.readCheckpointProgress())}`, { cause: error });
    }
  });
  const attemptedTstBytes = await host.readPersistedWriteAttempt(tstPath);
  if (attemptedTstBytes === null) throw new Error("The refusal proof did not capture the persisted TST write attempt");
  expect(await host.readBacking(tstPath)).toEqual(attemptedTstBytes);
  expect(attemptedTstBytes).not.toEqual(beforeTstRefusal);
  const beforeTst = decodedTiles(beforeTstRefusal, CURATION_A);
  const attemptedTst = decodedTiles(attemptedTstBytes, CURATION_A);
  expect(attemptedTst.tiles.map((tile) => [...tile.pixels])).toEqual([
    beforeTst.tiles[3]!, beforeTst.tiles[0]!, beforeTst.tiles[1]!, beforeTst.tiles[2]!,
  ].map((tile) => [...tile.pixels]));
  const groupsAfterTstFailure = await host.readCheckpointGroups();
  const tstGroupIdsBefore = new Set(groupsBeforeTstFailure.flatMap((entry) =>
    typeof entry === "object" && entry !== null && "id" in entry && typeof entry.id === "string" ? [entry.id] : []));
  const newlyFailedTstGroups = groupsAfterTstFailure.filter((entry) =>
    typeof entry === "object" && entry !== null && "id" in entry && typeof entry.id === "string" && !tstGroupIdsBefore.has(entry.id));
  expect(newlyFailedTstGroups).toHaveLength(1);
  const failedTstCheckpoint = newlyFailedTstGroups[0] as { readonly id: string; readonly reason: string; readonly curationOwner: { readonly mainPath: string; readonly projectFolder: string } | null };
  expect(failedTstCheckpoint.reason).toBe("before-curation");
  expect(failedTstCheckpoint.curationOwner).not.toBeNull();
  expect(failedTstCheckpoint.curationOwner!.mainPath).toBeTruthy();
  await expect(publishPanel).toContainText(CURATION_A);
  const failedTst = await openLegacyTileset();
  const failedTstEditor = failedTst.root;
  const failedTstTab = page.getByRole("tab").filter({ hasText: CURATION_A.split("/").at(-1)! }).first();
  await expect(failedTstTab).toHaveClass(/dirty/);
  await expect(failedTstTab).toHaveAttribute("aria-selected", "true");
  await runWorkbenchRevert();
  await expect(page.locator(".notifications-toasts")).toContainText(/durability is not confirmed/i);
  await expect(failedTstTab).toHaveClass(/dirty/);
  await expect(failedTstEditor.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  expect(await host.readBacking(tstPath)).toEqual(attemptedTstBytes);
  await failedTstTab.click({ button: "middle" });
  const dirtyClosePrompt = page.locator(".monaco-dialog-box");
  await expect(dirtyClosePrompt).toBeVisible();
  await expect(dirtyClosePrompt.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await dirtyClosePrompt.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dirtyClosePrompt).toBeHidden();
  await expect(failedTstTab).toHaveClass(/dirty/);
  // Introduce a controlled disk change after direct Revert refusal; retained buffer and guard must survive restart.
  await host.writeBacking(tstPath, beforeTstRefusal);
  expect(await host.readBacking(tstPath)).toEqual(beforeTstRefusal);
  const backupTraceStart = host.readBackupEvents().length;
  await host.restart(page);
  const recoveredChoice = page.getByRole("option", { name: /Open retained recovery copy/ }).first();
  await expect(recoveredChoice).toBeVisible({ timeout: 30_000 });
  await recoveredChoice.click();
  // Choosing the retained copy opens its editor; poll for that webview instead of starting a second
  // quick open, whose option the mounting editor frame intercepts (#4892 follow-up, flaky 4/13).
  const hotExit = await openLegacyTileset(null);
  const hotExitTst = hotExit.root;
  const backupOpensForTst = () => host.readBackupEvents().slice(backupTraceStart)
    .filter(({ kind }) => kind === "backup-open")
    .map(({ value }) => JSON.parse(value) as { readonly resource: string; readonly backupId: string | null })
    .filter(({ resource }) => resource.includes(tstPath));
  await expect.poll(() => backupOpensForTst().length).toBeGreaterThan(0);
  const backupOpen = backupOpensForTst().at(-1);
  expect(backupOpen?.backupId).toEqual(expect.any(String));
  if (backupOpen === undefined) throw new Error("The workbench did not report the recovered tileset backup.");
  const resourceHash = createHash("sha256").update(backupOpen.resource).digest("hex");
  type JournalTrace = { readonly window: string; readonly kind: string; readonly reason?: string; readonly resourceHash?: string; readonly id?: string; readonly parent?: string | null; readonly retired?: boolean; readonly backupSupplied?: boolean; readonly visibleHash?: string; readonly groupHash?: string | null; readonly authorityHash?: string | null; readonly storedVisibleHash?: string; readonly storedGroupHash?: string | null; readonly storedAuthorityHash?: string | null; readonly edges?: readonly JournalEdge[]; readonly branches?: readonly { readonly id: string; readonly visibleHash?: string; readonly groupHash?: string | null; readonly authorityHash?: string | null }[] };
  const journalTrace = (): JournalTrace[] => host.readBackupEvents()
    .filter((event) => event.kind === "backup-journal")
    .map((event) => JSON.parse(event.value) as JournalTrace)
    .filter((event) => event.resourceHash === resourceHash);
  const descendantsOf = (branches: NonNullable<JournalTrace["branches"]>, ancestor: string, edges: readonly JournalEdge[]) => {
    return branches.filter((branch) => isJournalDescendant(branch.id, ancestor, edges));
  };
  await expect.poll(() => journalTrace().some((event) => event.kind === "opened" && event.backupSupplied === true)).toBe(true);
  const primaryOpened = journalTrace().reverse().find((event) => event.kind === "opened" && event.backupSupplied === true);
  if (primaryOpened === undefined) throw new Error("The proof did not trace the primary recovered window.");
  const hotExitBacking = await host.readBacking(tstPath);
  const backupDiagnostics = JSON.stringify(backupOpensForTst());
  const sameBytes = (left: Uint8Array, right: Uint8Array) =>
    left.length === right.length && left.every((byte, index) => byte === right[index]);
  const backingDiagnostics = JSON.stringify({
    byteLength: hotExitBacking.length,
    matchesDiskBaseline: sameBytes(hotExitBacking, beforeTstRefusal),
    matchesAcceptedBuffer: sameBytes(hotExitBacking, attemptedTstBytes),
  });
  await expect(
    hotExitTst.locator(".tkr-tileset-art-state"),
    `After hot exit: frame=${hotExit.frame.url()}, tab=${await failedTstTab.innerText()}, class=${await failedTstTab.getAttribute("class")}, backup-open=${backupDiagnostics}, backing=${backingDiagnostics}`,
  ).toHaveText("Unsaved changes");
  const recoveredTstTab = page.getByRole("tab").filter({ hasText: CURATION_A.split("/").at(-1)! }).first();
  await expect(recoveredTstTab).toHaveClass(/dirty/);
  await recoveredTstTab.click({ button: "middle" });
  const recoveredClosePrompt = page.locator(".monaco-dialog-box");
  await expect(recoveredClosePrompt).toBeVisible();
  await recoveredClosePrompt.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(recoveredClosePrompt).toBeHidden();
  await expect(recoveredTstTab).toHaveClass(/dirty/);
  const hotExitConflict = hotExitTst.getByRole("group", { name: "Changed on disk", exact: true });
  await expect(hotExitConflict).toBeVisible();
  await hotExitTst.getByRole("button", { name: "Keep my version", exact: true }).click();
  await expect(hotExitConflict).toBeHidden();
  await expect(hotExitTst.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  await hotExitTst.getByLabel("Tile", { exact: true }).selectOption("0");
  const recoveredTstCanvas = hotExitTst.getByRole("img", { name: "Pixel canvas", exact: true });
  const recoveredCanvasSize = await recoveredTstCanvas.evaluate((element) => ({
    width: (element as HTMLCanvasElement).width,
    height: (element as HTMLCanvasElement).height,
  }));
  const recoveredPixels = expandTileToRgba(attemptedTst, 0);
  if (!recoveredPixels.ok) throw new Error(`Could not expand the recovered TST tile: ${recoveredPixels.error.message}`);
  const recoveredTileSide = attemptedTst.detail.size;
  const sampleX = Math.floor(recoveredCanvasSize.width * 0.37);
  const sampleY = Math.floor(recoveredCanvasSize.height * 0.37);
  const tileX = Math.floor(sampleX * recoveredTileSide / recoveredCanvasSize.width);
  const tileY = Math.floor(sampleY * recoveredTileSide / recoveredCanvasSize.height);
  const recoveredPixelOffset = (tileX * recoveredTileSide + tileY) * 4;
  await expect.poll(() => readPreviewPixel(recoveredTstCanvas, sampleX, sampleY)).toEqual(
    [...recoveredPixels.value.slice(recoveredPixelOffset, recoveredPixelOffset + 4)],
  );
  const journalOnlyPage = await host.openJournalOnlyWindow(page);
  const journalTraceStart = host.readBackupEvents().length;
  await journalOnlyPage.setViewportSize({ width: 1440, height: 1000 });
  let journalOnly;
  try {
    await beginNativeQuickOpenFile(journalOnlyPage, expect, tstPath);
    const options = journalOnlyPage.getByRole("option").filter({ hasText: "Open retained recovery copy" });
    await expect(options.first()).toBeVisible({ timeout: 30_000 });
    const primaryHead = journalTrace().reverse().find((event) => event.kind === "append" && event.window === primaryOpened.window && event.retired === false)?.id;
    if (primaryHead === undefined) throw new Error("The primary window did not publish a recovery branch.");
    await options.filter({ hasText: primaryHead }).click();
    journalOnly = await openLegacyTileset(null, journalOnlyPage);
  } catch (error) {
    const events = JSON.stringify(host.readBackupEvents().slice(journalTraceStart));
    const titlebar = await journalOnlyPage.locator(".monaco-workbench .part.titlebar").innerText().catch(() => "");
    const explorer = await journalOnlyPage.locator(".monaco-workbench .part.sidebar").innerText().catch(() => "");
    const notices = await journalOnlyPage.locator(".notifications-toasts").innerText().catch(() => "");
    throw new Error(`The journal-only workspace did not open ${tstPath}: ${error instanceof Error ? error.message : String(error)}; url=${journalOnlyPage.url()}; titlebar=${JSON.stringify(titlebar)}; explorer=${JSON.stringify(explorer)}; notifications=${JSON.stringify(notices)}; backupEvents=${events}`);
  }
  const journalBackupOpens = () => host.readBackupEvents().slice(journalTraceStart)
    .filter(({ kind }) => kind === "backup-open")
    .map(({ value }) => JSON.parse(value) as { readonly resource: string; readonly backupId: string | null })
    .filter(({ resource }) => resource.includes(tstPath));
  await expect.poll(() => journalBackupOpens().length).toBeGreaterThan(0);
  expect(journalBackupOpens().at(-1)?.backupId).toBeNull();
  const journalTab = journalOnlyPage.getByRole("tab").filter({ hasText: CURATION_A.split("/").at(-1)! }).first();
  try {
    await expect(journalTab).toHaveClass(/dirty/);
  } catch (error) {
    const trace = host.readBackupEvents().filter((event) => event.kind === "backup-journal");
    throw new Error(`The journal-only tab did not become dirty. Hashed journal trace: ${JSON.stringify(trace)}`, { cause: error });
  }
  await expect(journalOnly.root.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  const journalConflict = journalOnly.root.getByRole("group", { name: "Changed on disk", exact: true });
  await expect(journalConflict).toBeVisible();
  await journalOnly.root.getByRole("button", { name: "Keep my version", exact: true }).click();
  await expect(journalOnly.root.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  await journalOnly.root.getByLabel("Tile", { exact: true }).selectOption("0");
  const journalCanvas = journalOnly.root.getByRole("img", { name: "Pixel canvas", exact: true });
  await expect.poll(() => readPreviewPixel(journalCanvas, sampleX, sampleY)).toEqual(
    [...recoveredPixels.value.slice(recoveredPixelOffset, recoveredPixelOffset + 4)],
  );
  await journalTab.click({ button: "middle" });
  const journalClosePrompt = journalOnlyPage.locator(".monaco-dialog-box");
  await expect(journalClosePrompt).toBeVisible();
  await journalClosePrompt.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(journalClosePrompt).toBeHidden();
  await expect(journalTab).toHaveClass(/dirty/);
  await expect.poll(() => journalTrace().some((event) => event.kind === "opened" && event.window !== primaryOpened.window && event.backupSupplied === false)).toBe(true);
  const popupOpened = journalTrace().reverse().find((event) => event.kind === "opened" && event.window !== primaryOpened.window && event.backupSupplied === false)!;
  const originalBranch = journalTrace().reverse().find((event) => event.kind === "append" && event.window === primaryOpened.window && event.retired === false);
  const popupBranch = journalTrace().reverse().find((event) => event.kind === "append" && event.window === popupOpened.window && event.retired === false);
  if (originalBranch?.id === undefined || popupBranch?.id === undefined) throw new Error("The proof could not identify both independent windows.");

  // A separate writer reviews its recovered curation before editing, then proves the ordinary pixel save reaches disk.
  const writerTraceStart = host.readBackupEvents().length;
  const writer = await host.openJournalOnlyWindow(page);
  let writerEditor: Locator;
  try {
    await beginNativeQuickOpenFile(writer, expect, tstPath);
    const writerOptions = writer.getByRole("option").filter({ hasText: "Open retained recovery copy" });
    await expect(writerOptions.first()).toBeVisible({ timeout: 30_000 });
    const writerDiscovery = journalTrace().reverse().find((event) => event.kind === "list");
    const writerList = writerDiscovery?.branches;
    if (writerDiscovery === undefined || writerList === undefined || writerDiscovery.edges === undefined) throw new Error("The writer did not list recovery branches.");
    await expect.poll(() => descendantsOf(writerList, popupBranch.id!, writerDiscovery.edges!).length, { timeout: 30_000 }).toBe(1);
    const [livePopup] = descendantsOf(writerList, popupBranch.id, writerDiscovery.edges);
    if (livePopup === undefined) throw new Error("The popup's branch has no unique live descendant.");
    expect(livePopup.visibleHash).toBe(popupBranch.visibleHash);
    expect(livePopup.groupHash).toBe(popupBranch.groupHash);
    await expect(writerOptions.filter({ hasText: livePopup.id })).toBeVisible();
    await writerOptions.filter({ hasText: livePopup.id }).click();
    writerEditor = (await openLegacyTileset(null, writer)).root;
  } catch (error) {
    const widget = await writer.locator(".quick-input-widget").innerText().catch(() => "");
    const notices = await writer.locator(".notifications-toasts").innerText().catch(() => "");
    throw new Error(`The independent writer could not open a proven descendant of branch ${popupBranch.id}. Quick input: ${JSON.stringify(widget)}; notices: ${JSON.stringify(notices)}; full journal trace: ${JSON.stringify(journalTrace())}; new backup events: ${JSON.stringify(host.readBackupEvents().slice(writerTraceStart))}`, { cause: error });
  }
  const writerConflict = writerEditor.getByRole("group", { name: "Changed on disk", exact: true });
  try {
    // The accepted buffer differs from the restored disk baseline, so wait for the real conflict before resolving it.
    await expect(writerConflict).toBeVisible({ timeout: 30_000 });
    await writerConflict.getByRole("button", { name: "Keep my version", exact: true }).click();
    await expect(writerConflict).toBeHidden();
  } catch (error) {
    const notices = await writer.locator(".notifications-toasts").innerText().catch(() => "");
    throw new Error(`The independent writer did not resolve its expected disk conflict. Editor text:\n${await writerEditor.innerText()}\nNotices: ${notices}\nJournal trace: ${JSON.stringify(journalTrace())}`, { cause: error });
  }
  // Resolve this window's accepted-but-unsaved copy through the documented fresh-review path before ordinary TST edits.
  const writerBoard = await openBoard(writer);
  await writerBoard.browser.getByLabel("Source").selectOption(`Game/Example/${CURATION_A}`);
  await writerBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const writerCuration = writerBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(writerCuration.getByLabel("Accepted unsaved buffer")).toHaveValue(tstPath);
  await writerCuration.getByRole("button", { name: "Refresh recovery", exact: true }).click();
  const writerRecovery = writerCuration.getByRole("region", { name: "Curation recovery", exact: true })
    .locator("article").filter({ hasText: `${CURATION_A}: failed` });
  await expect(writerRecovery).toHaveCount(1);
  await writerRecovery.getByLabel(/^Recovery mode/).selectOption("remaining");
  await writerRecovery.getByRole("button", { name: "Review recovery", exact: true }).click();
  const writerReview = writerCuration.getByRole("region", { name: "Review changes", exact: true });
  const writerIndexConsent = writerReview.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.");
  await expect(writerReview).toContainText(CURATION_A);
  await expect(writerIndexConsent).toHaveCount(1);
  await writerIndexConsent.check();
  await confirmSaved(writerCuration, expect);
  expect(await host.readBacking(tstPath)).toEqual(attemptedTstBytes);
  const writerTstTab = writer.getByRole("tab").filter({ hasText: CURATION_A.split("/").at(-1)! }).first();
  await writerTstTab.click();
  await expect(writerTstTab).toHaveAttribute("aria-selected", "true");
  await writerEditor.getByLabel("Tile", { exact: true }).selectOption("0");
  const pencil = writerEditor.getByRole("button", { name: "Pencil", exact: true });
  await expect(pencil).toHaveAttribute("aria-pressed", "true");
  const brush = writerEditor.getByLabel("Brush color");
  await brush.fill("#e10baf");
  await expect(brush).toHaveValue("#e10baf");
  const writerCanvas = writerEditor.getByRole("img", { name: "Pixel canvas", exact: true });
  const writerBounds = await writerCanvas.boundingBox();
  if (writerBounds === null) throw new Error("The independent writer canvas is not visible.");
  // The art canvas paints a white cursor outline over the active cell. Sample its center, not the 37% point on that outline.
  const writerCanvasSize = await writerCanvas.evaluate((element) => ({ width: (element as HTMLCanvasElement).width, height: (element as HTMLCanvasElement).height }));
  const writerSampleX = Math.floor((tileX + 0.5) * writerCanvasSize.width / recoveredTileSide);
  const writerSampleY = Math.floor((tileY + 0.5) * writerCanvasSize.height / recoveredTileSide);
  await expect(writerCanvas).toHaveAttribute("aria-disabled", "false");
  // Construct the exact expected persisted TST independently, including every other pixel and the trailing residue.
  expect(attemptedTst.detail.bytesPerPixel).toBe(3);
  expect(originalBranch.visibleHash).toBe(createHash("sha256").update(attemptedTstBytes).digest("hex"));
  const expectedWriterBytes = attemptedTstBytes.slice();
  const changedOffset = 6 + (tileX * recoveredTileSide + tileY) * 3;
  expectedWriterBytes.set([225, 11, 175], changedOffset);
  const expectedWriterModel = decodedTiles(expectedWriterBytes, CURATION_A);
  const expectedWriterPixels = expandTileToRgba(expectedWriterModel, 0);
  if (!expectedWriterPixels.ok) throw new Error("Could not decode the independently constructed edited tile.");
  expect([...expectedWriterPixels.value.slice(recoveredPixelOffset, recoveredPixelOffset + 4)]).toEqual([225, 11, 175, 255]);
  const expectedWriterHash = createHash("sha256").update(expectedWriterBytes).digest("hex");
  const writerPaintTraceStart = journalTrace().length;
  const writerFailureStart = host.readWriteFailures().length;
  await writerCanvas.click({ position: { x: (tileX + 0.5) * writerBounds.width / recoveredTileSide, y: (tileY + 0.5) * writerBounds.height / recoveredTileSide } });
  try {
    await expect.poll(() => readPreviewPixel(writerCanvas, writerSampleX, writerSampleY)).toEqual([225, 11, 175, 255]);
  } catch (error) {
    const diagnostics = {
      tile: await writerEditor.getByLabel("Tile", { exact: true }).inputValue(),
      brush: await brush.inputValue(),
      pencil: await pencil.getAttribute("aria-pressed"),
      canvasDisabled: await writerCanvas.getAttribute("aria-disabled"),
      canvasSize: writerCanvasSize, bounds: writerBounds, tileX, tileY, writerSampleX, writerSampleY, changedOffset, expectedWriterHash,
      writerText: await writerEditor.innerText(),
      notices: await writer.locator(".notifications-toasts").innerText().catch(() => ""),
      journalEvents: journalTrace().slice(writerPaintTraceStart),
    };
    throw new Error(`The independent writer did not show the expected painted pixel: ${JSON.stringify(diagnostics)}`, { cause: error });
  }
  await expect.poll(async () => createHash("sha256").update(await host.readBacking(tstPath)).digest("hex")).toBe(expectedWriterHash);
  expect(await host.readBacking(tstPath)).toEqual(expectedWriterBytes);
  expect(host.readWriteFailures().slice(writerFailureStart).some((failure) => failure.path === `/${tstPath}`)).toBe(false);
  await expect(writerEditor.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await writer.close({ runBeforeUnload: false });
  await host.writeBacking(tstPath, beforeTstRefusal);

  // Preview each exact curation branch, cancel both decisions, and prove both copies remain available.
  const observer = await host.openJournalOnlyWindow(page);
  const observerTraceStart = journalTrace().length;
  await beginNativeQuickOpenFile(observer, expect, tstPath);
  const observerChoices = observer.getByRole("option").filter({ hasText: "Open retained recovery copy" });
  await expect(observerChoices.first()).toBeVisible({ timeout: 30_000 });
  const observerDiscovery = journalTrace().slice(observerTraceStart).reverse().find((event) => event.kind === "list");
  const observerList = observerDiscovery?.branches;
  if (observerDiscovery === undefined || observerList === undefined || observerDiscovery.edges === undefined) throw new Error("The preview observer did not list recovery branches.");
  await expect.poll(() => descendantsOf(observerList, originalBranch.id!, observerDiscovery.edges!).length, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => descendantsOf(observerList, popupBranch.id!, observerDiscovery.edges!).length, { timeout: 30_000 }).toBe(1);
  const [previewOriginal] = descendantsOf(observerList, originalBranch.id, observerDiscovery.edges);
  const [previewPopup] = descendantsOf(observerList, popupBranch.id, observerDiscovery.edges);
  if (previewOriginal === undefined || previewPopup === undefined) throw new Error("The preview copies do not have unique live descendants.");
  expect(previewOriginal.visibleHash).toBe(originalBranch.visibleHash);
  expect(previewOriginal.groupHash).toBe(originalBranch.groupHash);
  expect(previewPopup.visibleHash).toBe(popupBranch.visibleHash);
  expect(previewPopup.groupHash).toBe(popupBranch.groupHash);
  await expect(observerChoices.filter({ hasText: previewOriginal.id })).toBeVisible();
  await expect(observerChoices.filter({ hasText: previewPopup.id })).toBeVisible();
  await observer.getByRole("option").filter({ hasText: "Forget retained recovery copy" }).filter({ hasText: previewOriginal.id }).click();
  await finishRecoveryPreview(observer, { x: tileX, y: tileY, rgba: [...recoveredPixels.value.slice(recoveredPixelOffset, recoveredPixelOffset + 4)] });
  await observer.getByRole("option", { name: "Keep this recovery copy", exact: true }).click();
  await observer.getByRole("option").filter({ hasText: "Forget retained recovery copy" }).filter({ hasText: previewPopup.id }).click();
  const popupFingerprint = await finishRecoveryPreview(observer, { x: tileX, y: tileY, rgba: [...recoveredPixels.value.slice(recoveredPixelOffset, recoveredPixelOffset + 4)] });
  await observer.getByRole("option", { name: "Keep this recovery copy", exact: true }).click();
  await expect(observerChoices.filter({ hasText: previewOriginal.id })).toBeVisible({ timeout: 30_000 });
  await expect(observerChoices.filter({ hasText: previewPopup.id })).toBeVisible({ timeout: 30_000 });
  await expect(observerChoices).toHaveCount(observerList.length);
  await observer.keyboard.press("Escape");
  await expect(observer.locator(".quick-input-widget")).toBeHidden();
  const observerReopenStart = journalTrace().length;
  await beginNativeQuickOpenFile(observer, expect, tstPath);
  await expect(observerChoices.first()).toBeVisible({ timeout: 30_000 });
  const reopenedDiscovery = journalTrace().slice(observerReopenStart).reverse().find((event) => event.kind === "list");
  const reopenedList = reopenedDiscovery?.branches;
  if (reopenedDiscovery === undefined || reopenedList === undefined || reopenedDiscovery.edges === undefined) throw new Error("The preview observer did not relist recovery branches.");
  await expect.poll(() => descendantsOf(reopenedList, previewOriginal.id, reopenedDiscovery.edges!).length, { timeout: 30_000 }).toBe(1);
  await expect.poll(() => descendantsOf(reopenedList, previewPopup.id, reopenedDiscovery.edges!).length, { timeout: 30_000 }).toBe(1);
  const [reopenedOriginal] = descendantsOf(reopenedList, previewOriginal.id, reopenedDiscovery.edges);
  const [reopenedPopup] = descendantsOf(reopenedList, previewPopup.id, reopenedDiscovery.edges);
  if (reopenedOriginal === undefined || reopenedPopup === undefined) throw new Error("The cancelled preview copies were not both retained.");
  expect(reopenedOriginal.visibleHash).toBe(previewOriginal.visibleHash);
  expect(reopenedOriginal.groupHash).toBe(previewOriginal.groupHash);
  expect(reopenedPopup.visibleHash).toBe(previewPopup.visibleHash);
  expect(reopenedPopup.groupHash).toBe(previewPopup.groupHash);
  await expect(observerChoices.filter({ hasText: reopenedOriginal.id })).toBeVisible();
  await expect(observerChoices.filter({ hasText: reopenedPopup.id })).toBeVisible();
  await observer.getByRole("option").filter({ hasText: "Forget retained recovery copy" }).filter({ hasText: reopenedPopup.id }).click();
  expect(await finishRecoveryPreview(observer, { x: tileX, y: tileY, rgba: [...recoveredPixels.value.slice(recoveredPixelOffset, recoveredPixelOffset + 4)] })).toBe(popupFingerprint);
  await observer.getByRole("option", { name: /Permanently forget this recovery copy/ }).click();
  await expect(observerChoices.filter({ hasText: reopenedPopup.id })).toHaveCount(0);
  await expect(observerChoices.filter({ hasText: reopenedOriginal.id })).toBeVisible();
  await observer.keyboard.press("Escape");
  await expect(observer.locator(".quick-input-widget")).toBeHidden();
  await observer.close({ runBeforeUnload: false });

  const originalBoard = await openBoard();
  await originalBoard.browser.getByLabel("Source").selectOption(tstPath);
  await originalBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const originalCurator = originalBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(originalCurator.getByLabel("Accepted unsaved buffer")).toHaveValue(tstPath);
  // This is an independent journal branch, not a disposable view of the first window's buffer. Resolve it in its own
  // curator before closing that window, and prove the original window's pending buffer and disk remain unchanged.
  const journalBoard = await openBoard(journalOnlyPage);
  await journalBoard.browser.getByLabel("Source").selectOption(tstPath);
  await journalBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const journalCurator = journalBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(journalCurator.getByLabel("Accepted unsaved buffer")).toHaveValue(tstPath);
  await expect(recoveredTstTab).toHaveClass(/dirty/);
  expect(await host.readBacking(tstPath)).toEqual(beforeTstRefusal);
  await journalCurator.getByRole("button", { name: "Discard accepted buffer", exact: true }).click();
  await expect(journalCurator.getByLabel("Accepted unsaved buffer")).toHaveCount(0);
  await expect.poll(() => journalTrace().some((event) => event.kind === "append" && event.window === popupOpened.window && event.retired === true)).toBe(true);
  const popupRetirement = journalTrace().reverse().find((event) => event.kind === "append" && event.window === popupOpened.window && event.retired === true)!;
  const primaryHead = journalTrace().reverse().find((event) => event.kind === "append" && event.window === primaryOpened.window && event.retired === false);
  if (primaryHead?.id === undefined || popupRetirement.parent === undefined) throw new Error("The proof could not identify the independent recovery branches.");
  const thirdTraceStart = host.readBackupEvents().length;
  const third = await host.openJournalOnlyWindow(page);
  await beginNativeQuickOpenFile(third, expect, tstPath);
  const retainedOptions = third.getByRole("option").filter({ hasText: "Open retained recovery copy" });
  await expect(retainedOptions.first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => host.readBackupEvents().slice(thirdTraceStart).some((event) => event.kind === "backup-journal" && (JSON.parse(event.value) as JournalTrace).kind === "list")).toBe(true);
  const thirdList = host.readBackupEvents().slice(thirdTraceStart).filter((event) => event.kind === "backup-journal").map((event) => JSON.parse(event.value) as JournalTrace).reverse().find((event) => event.kind === "list" && event.resourceHash === resourceHash);
  if (thirdList?.branches === undefined || thirdList.edges === undefined) throw new Error("The third window did not list the retained recovery copies.");
  await expect.poll(() => descendantsOf(thirdList.branches!, primaryHead.id!, thirdList.edges!).length, { timeout: 30_000 }).toBe(1);
  const [thirdPrimary] = descendantsOf(thirdList.branches, primaryHead.id, thirdList.edges);
  if (thirdPrimary === undefined) throw new Error("The primary window's branch has no unique live descendant.");
  expect(thirdPrimary.visibleHash).toBe(primaryHead.visibleHash);
  expect(thirdPrimary.groupHash).toBe(primaryHead.groupHash);
  expect(thirdList.branches.map((branch) => branch.id)).not.toContain(popupRetirement.parent);
  await expect(retainedOptions.filter({ hasText: thirdPrimary.id })).toBeVisible();
  // Resolve each historical copy, matching its group to the nearest independently captured lineage head.
  const parentById = new Map(thirdList.edges.map(({ id, parent }) => [id, parent]));
  const capturedGroupHashFor = (branchId: string): string => {
    let current: string | null | undefined = branchId;
    const seen = new Set<string>();
    while (current !== null && current !== undefined && !seen.has(current)) {
      if (current === originalBranch.id) {
        if (originalBranch.groupHash === undefined || originalBranch.groupHash === null) throw new Error("The original lineage has no captured group hash.");
        return originalBranch.groupHash;
      }
      if (current === popupBranch.id) {
        if (popupBranch.groupHash === undefined || popupBranch.groupHash === null) throw new Error("The popup lineage has no captured group hash.");
        return popupBranch.groupHash;
      }
      seen.add(current);
      current = parentById.get(current);
    }
    throw new Error(`Retained copy ${branchId} has no captured primary or popup lineage.`);
  };
  for (const branch of thirdList.branches) {
    if (branch.id === thirdPrimary.id) continue;
    expect(branch.visibleHash).toBe(primaryHead.visibleHash);
    expect(branch.groupHash).toBe(capturedGroupHashFor(branch.id));
    await third.getByRole("option").filter({ hasText: "Forget retained recovery copy" }).filter({ hasText: branch.id }).click();
    await finishRecoveryPreview(third, { x: tileX, y: tileY, rgba: [...recoveredPixels.value.slice(recoveredPixelOffset, recoveredPixelOffset + 4)] });
    await expect(third.locator(".quick-input-widget")).toContainText(/another window may rely/i);
    await third.getByRole("option", { name: /Permanently forget this recovery copy/ }).click();
    await expect(third.getByRole("option").filter({ hasText: "Open retained recovery copy" }).filter({ hasText: branch.id })).toHaveCount(0);
    // The confirmation picker closes before the recovery list is rebuilt; do not send Escape to the closing picker.
    await expect(retainedOptions.filter({ hasText: thirdPrimary.id })).toBeVisible({ timeout: 30_000 });
  }
  await expect(retainedOptions.filter({ hasText: thirdPrimary.id })).toBeVisible({ timeout: 30_000 });
  await third.keyboard.press("Escape");
  await expect(third.locator(".quick-input-widget")).toBeHidden();
  // Cancelling this open is a decision to retain the primary copy, not permission to retire it.
  const afterCancelTraceStart = journalTrace().length;
  await beginNativeQuickOpenFile(third, expect, tstPath);
  await expect(retainedOptions.first()).toBeVisible({ timeout: 30_000 });
  const afterCancelDiscovery = journalTrace().slice(afterCancelTraceStart).reverse().find((event) => event.kind === "list");
  const afterCancelList = afterCancelDiscovery?.branches;
  if (afterCancelDiscovery === undefined || afterCancelList === undefined || afterCancelDiscovery.edges === undefined) throw new Error("The third window did not relist recovery copies after cancellation.");
  const [retainedPrimary] = descendantsOf(afterCancelList, thirdPrimary.id, afterCancelDiscovery.edges);
  expect(descendantsOf(afterCancelList, thirdPrimary.id, afterCancelDiscovery.edges)).toHaveLength(1);
  if (retainedPrimary === undefined) throw new Error("Cancelling the picker lost the primary recovery copy.");
  expect(retainedPrimary.visibleHash).toBe(thirdPrimary.visibleHash);
  expect(retainedPrimary.groupHash).toBe(thirdPrimary.groupHash);
  await expect(retainedOptions.filter({ hasText: retainedPrimary.id })).toBeVisible();
  await third.keyboard.press("Escape");
  await expect(third.locator(".quick-input-widget")).toBeHidden();
  await third.close({ runBeforeUnload: false });
  await expect((await openLegacyTileset(tstPath, journalOnlyPage)).root.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await expect(recoveredTstTab).toHaveClass(/dirty/);
  await expect(originalCurator.getByLabel("Accepted unsaved buffer")).toHaveValue(tstPath);
  await originalCurator.getByRole("button", { name: "Cancel", exact: true }).click();
  await openLegacyTileset(tstPath);
  await expect(hotExitTst.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  await expect.poll(() => readPreviewPixel(recoveredTstCanvas, sampleX, sampleY)).toEqual(
    [...recoveredPixels.value.slice(recoveredPixelOffset, recoveredPixelOffset + 4)],
  );
  expect(await host.readBacking(tstPath)).toEqual(beforeTstRefusal);
  await journalOnlyPage.close({ runBeforeUnload: false });
  const newerDonorEditor = (await openLegacyTileset(`Game/Example/${CURATION_B}`)).root;
  await newerDonorEditor.getByLabel("Brush color").fill("#7c2ca7");
  const donorCanvas = newerDonorEditor.getByRole("img", { name: "Pixel canvas", exact: true });
  const donorCanvasBounds = await donorCanvas.boundingBox();
  if (donorCanvasBounds === null) throw new Error("The newer-edit TST canvas has no visible bounds");
  await donorCanvas.click({ position: { x: donorCanvasBounds.width / 64, y: donorCanvasBounds.height / 64 } });
  await expect(newerDonorEditor.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  await newerDonorEditor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(newerDonorEditor.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const newerDonorBytes = await host.readBacking(`Game/Example/${CURATION_B}`);
  const newerDonor = decodedTiles(newerDonorBytes, CURATION_B);
  const originalDonor = decodedTiles(donorBefore, CURATION_B);
  expect([...newerDonor.tiles[0]!.pixels.slice(0, 3)]).toEqual([124, 44, 167]);
  expect(newerDonor.tiles[1]!.pixels).toEqual(originalDonor.tiles[1]!.pixels);
  const retryBoard = await openBoard();
  const retryBrowser = retryBoard.browser;
  await retryBrowser.getByLabel("Source").selectOption(`Game/Example/${CURATION_A}`);
  await retryBrowser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  let retryPanel = retryBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(retryPanel.getByLabel("Accepted unsaved buffer")).toHaveValue(tstPath);
  await retryPanel.getByRole("button", { name: "Refresh recovery", exact: true }).click();
  const retryRecovery = retryPanel.getByRole("region", { name: "Curation recovery", exact: true });
  const tstRecovery = retryRecovery.locator("article").filter({ hasText: `${CURATION_A}: failed` });
  await expect(tstRecovery).toHaveCount(1);
  await expect(tstRecovery).toBeVisible();
  await tstRecovery.getByLabel(/^Recovery mode/).selectOption("remaining");
  await tstRecovery.getByRole("button", { name: "Review recovery", exact: true }).click();
  const tstRecoveryReview = retryPanel.getByRole("region", { name: "Review changes", exact: true });
  const recoveryIndexConsent = tstRecoveryReview.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.");
  await expect(tstRecoveryReview).toContainText(CURATION_A);
  if (await recoveryIndexConsent.count() !== 1) {
    throw new Error(`Expected a reviewed index-change consent for remaining recovery; review snapshot:\n${await tstRecoveryReview.innerText()}`);
  }
  await recoveryIndexConsent.check();
  await confirmSaved(retryPanel, expect);
  const groupsAfterTstRestore = await host.readCheckpointGroups();
  const restoredTstGroup = groupsAfterTstRestore.find((entry) =>
    typeof entry === "object" && entry !== null && "restores" in entry && entry.restores === failedTstCheckpoint.id) as { readonly restores: string; readonly curationOwner: unknown } | undefined;
  expect(restoredTstGroup).toBeDefined();
  expect(restoredTstGroup!.curationOwner).toEqual(failedTstCheckpoint.curationOwner);
  const recoveredTst = decodedTiles(await host.readBacking(`Game/Example/${CURATION_A}`), CURATION_A);
  expect(recoveredTst.tiles.map((tile) => [...tile.pixels.slice(0, 3)])).toEqual(
    attemptedTst.tiles.map((tile) => [...tile.pixels.slice(0, 3)]),
  );
  expect(await host.readBacking(`Game/Example/${CURATION_B}`)).toEqual(newerDonorBytes);
  await retryPanel.getByRole("button", { name: "Deduplicate", exact: true }).click();
  await retryPanel.getByRole("button", { name: "Review", exact: true }).click();
  await retryPanel.getByRole("region", { name: "Review changes", exact: true })
    .getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.").check();
  await confirmSaved(retryPanel, expect);
  const deduplicatedBytes = await host.readBacking(`Game/Example/${CURATION_A}`);
  const deduplicatedTst = decodedTiles(deduplicatedBytes, CURATION_A);
  const deduplicatedVisibleHash = createHash("sha256").update(deduplicatedBytes).digest("hex");
  const deduplicatedPixels = expandTileToRgba(deduplicatedTst, 0);
  if (!deduplicatedPixels.ok) throw new Error(`Could not expand the deduplicated TST tile: ${deduplicatedPixels.error.message}`);
  const deduplicatedPixelOffset = (tileX * deduplicatedTst.detail.size + tileY) * 4;
  expect(deduplicatedTst.tiles.map((tile) => [...tile.pixels.slice(0, 3)])).toEqual([
    [23, 71, 199], [211, 37, 51], [31, 177, 83],
  ]);
  expect(deduplicatedTst.residue).toEqual(new Uint8Array([0x43, 0x55, 0x52]));
  expect(await host.readBacking(`Game/Example/${CURATION_REFERENCE_BOARD}`)).toEqual(boardBefore);
  await retryPanel.getByRole("button", { name: "Cancel", exact: true }).click();
  await openLegacyTileset();
  const deduplicatedTab = page.getByRole("tab", { name: /curation-a\.tst/ });
  await deduplicatedTab.hover();
  await deduplicatedTab.getByRole("button", { name: /^Close/ }).click();
  await expect(deduplicatedTab).toBeHidden();
  // This host does not propagate a retirement between windows: the primary window still lists copies
  // that other windows retired, and a reload keeps the same stale view (#4892). Read the stored journal
  // in a fresh window, which hydrates the authoritative state, then explicitly resolve every copy the
  // primary lists — the safe path the spec requires when a host cannot coordinate recovery copies.
  const finalWindow = await host.openJournalOnlyWindow(page);
  const authoritativeStart = host.readBackupEvents().length;
  await beginNativeQuickOpenFile(finalWindow, expect, tstPath);
  const authoritativeForget = finalWindow.getByRole("option").filter({ hasText: "Forget retained recovery copy" });
  await expect(authoritativeForget).toHaveCount(1, { timeout: 30_000 });
  const authoritativeList = host.readBackupEvents().slice(authoritativeStart)
    .filter((event) => event.kind === "backup-journal")
    .map((event) => JSON.parse(event.value) as JournalTrace)
    .reverse().find((event) => event.kind === "list" && event.resourceHash === resourceHash);
  expect(authoritativeList?.branches).toHaveLength(1);
  const retainedAfterRepair = authoritativeList?.branches?.[0];
  if (retainedAfterRepair === undefined) throw new Error("The post-repair recovery copy was not identified.");
  // The reviewed repair wrote the deduplicated bytes, so the stored copy must be exactly those bytes.
  expect(retainedAfterRepair.visibleHash).toBe(deduplicatedVisibleHash);
  await finalWindow.close({ runBeforeUnload: false });

  const finalDiscoveryStart = host.readBackupEvents().length;
  await beginNativeQuickOpenFile(page, expect, tstPath);
  const finalForget = page.getByRole("option").filter({ hasText: "Forget retained recovery copy" });
  await expect(finalForget.first()).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => host.readBackupEvents().slice(finalDiscoveryStart)
    .some((event) => event.kind === "backup-journal" && (JSON.parse(event.value) as JournalTrace).kind === "list"), { timeout: 30_000 }).toBe(true);
  const finalList = host.readBackupEvents().slice(finalDiscoveryStart)
    .filter((event) => event.kind === "backup-journal")
    .map((event) => JSON.parse(event.value) as JournalTrace)
    .reverse().find((event) => event.kind === "list" && event.resourceHash === resourceHash);
  const listedCopies = finalList?.branches;
  if (listedCopies === undefined || listedCopies.length === 0) throw new Error("The primary window did not list the recovery copies.");
  // The deduplicated repair and any copies another window already retired must all be reviewed and
  // explicitly forgotten before the saved file can open cleanly in this window.
  for (const branch of listedCopies) {
    const option = finalForget.filter({ hasText: branch.id });
    await expect(option).toHaveCount(1, { timeout: 30_000 });
    const rgba = branch.visibleHash === deduplicatedVisibleHash
      ? [...deduplicatedPixels.value.slice(deduplicatedPixelOffset, deduplicatedPixelOffset + 4)]
      : [...recoveredPixels.value.slice(recoveredPixelOffset, recoveredPixelOffset + 4)];
    await option.click();
    await finishRecoveryPreview(page, { x: tileX, y: tileY, rgba });
    await page.getByRole("option", { name: /Permanently forget this recovery copy/ }).click();
    await expect(option).toHaveCount(0, { timeout: 30_000 });
  }
  if (await page.locator(".quick-input-widget").isVisible().catch(() => false)) await page.keyboard.press("Escape");
  await expect(page.locator(".quick-input-widget")).toBeHidden({ timeout: 30_000 });
  const reopenedDeduplicated = (await openLegacyTileset()).root;
  await expect(reopenedDeduplicated.getByLabel("Tile", { exact: true }).locator("option")).toHaveCount(3);
  await expect(reopenedDeduplicated.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const deduplicatedBoard = await openBoard();
  await expect.poll(() => readBoardPixel(deduplicatedBoard.frame.locator("canvas.tkr-board-canvas"), 8, 8))
    .toEqual([211, 37, 51, 255]);
  await deduplicatedBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  retryPanel = deduplicatedBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  const isoSourceBefore = await host.readBacking(`Game/Example/${CURATION_A}`);
  const isoBefore = await host.readBacking(`Game/Example/${CURATION_ISO}`);
  await retryPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_ISO}`);
  await retryPanel.getByLabel("Choose right tileset").selectOption(`Game/Example/${CURATION_A}`);
  const isoLeft = retryPanel.getByRole("region", { name: "Left tileset", exact: true });
  const isoRight = retryPanel.getByRole("region", { name: "Right tileset", exact: true });
  await isoRight.getByRole("button", { name: "Tile 2", exact: true }).click();
  await isoLeft.getByRole("button", { name: "Tile 1", exact: true }).click();
  await retryPanel.getByLabel("Insert position").fill("2");
  await retryPanel.getByRole("button", { name: "Insert from other set", exact: true }).click();
  const isoPreview = retryPanel.getByRole("region", { name: "Insertion preview", exact: true });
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
  expect(await host.readBacking(`Game/Example/${CURATION_A}`)).toEqual(isoSourceBefore);
  expect(await host.readBacking(`Game/Example/${CURATION_ISO}`)).toEqual(isoBefore);
  await retryPanel.getByRole("button", { name: "Insert previewed tiles", exact: true }).click();
  await expect(isoLeft.getByRole("button", { name: "Tile 2", exact: true })).toBeVisible();
  await retryPanel.getByRole("button", { name: "Review", exact: true }).click();
  await confirmSaved(retryPanel, expect);
  const convertedIso = readTileset(await host.readBacking(`Game/Example/${CURATION_ISO}`), CURATION_ISO);
  if (!convertedIso.ok) throw new Error(`Could not reopen converted ISO: ${convertedIso.error.message}`);
  expect(convertedIso.value.detail.isometric).toBe(true);
  expect(convertedIso.value.tiles).toHaveLength(2);
  const convertedIsoPixels = expandTileToRgba(convertedIso.value, 1);
  if (!convertedIsoPixels.ok) throw new Error(`Could not expand converted ISO: ${convertedIsoPixels.error.message}`);
  expect([...convertedIsoPixels.value.slice((31 * 32) * 4, (31 * 32) * 4 + 4)]).toEqual([211, 37, 51, 255]);
  expect([...convertedIsoPixels.value.slice(0, 4)]).toEqual([0, 0, 0, 0]);
  expect([...convertedIsoPixels.value.slice((30 * 32 + 1) * 4, (30 * 32 + 1) * 4 + 4)]).toEqual([186, 142, 147, 255]);
  await expect((await openLegacyTileset()).root.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const discardBoard = await openBoard();
  await discardBoard.browser.getByLabel("Source").selectOption(`Game/Example/${CURATION_A}`);
  await discardBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  retryPanel = discardBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  // Separate curator-Revert coverage: after the refused write below, disk equals the accepted bytes, so discard must refuse.
  const beforeDiscardRefusal = await host.readBacking(`Game/Example/${CURATION_A}`);
  await retryPanel.getByLabel("Choose left tileset").selectOption(`Game/Example/${CURATION_A}`);
  const discardRefusalSet = retryPanel.getByRole("region", { name: "Left tileset", exact: true });
  await discardRefusalSet.getByRole("button", { name: "Tile 3", exact: true }).click();
  await retryPanel.getByLabel("Insert position").fill("1");
  await retryPanel.getByRole("button", { name: "Move", exact: true }).click();
  await retryPanel.getByRole("button", { name: "Review", exact: true }).click();
  const discardReview = retryPanel.getByRole("region", { name: "Review changes", exact: true });
  await discardReview.getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.").check();
  await host.withBackingWritePersistedThenRefused(`Game/Example/${CURATION_A}`, async () => {
    await retryPanel.getByRole("button", { name: "Confirm this review", exact: true }).click();
    await expect(retryPanel.getByRole("status").filter({ hasText: /fail|could not|write/i }).first()).toBeVisible();
  });
  const attemptedDiscardBytes = await host.readPersistedWriteAttempt(`Game/Example/${CURATION_A}`);
  if (attemptedDiscardBytes === null) throw new Error("The curator-discard proof did not capture its persisted accepted write");
  expect(await host.readBacking(`Game/Example/${CURATION_A}`)).toEqual(attemptedDiscardBytes);
  expect(attemptedDiscardBytes).not.toEqual(beforeDiscardRefusal);
  const discardEditor = (await openLegacyTileset(`Game/Example/${CURATION_A}`)).root;
  const discardTab = page.getByRole("tab").filter({ hasText: CURATION_A.split("/").at(-1)! }).first();
  await expect(discardTab).toHaveClass(/dirty/);
  await expect(retryPanel.getByLabel("Accepted unsaved buffer")).toHaveValue(`Game/Example/${CURATION_A}`);
  const activeDiscardBoard = await openBoard();
  await activeDiscardBoard.browser.getByLabel("Source").selectOption(`Game/Example/${CURATION_A}`);
  await activeDiscardBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  retryPanel = activeDiscardBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(retryPanel.getByLabel("Accepted unsaved buffer")).toHaveValue(`Game/Example/${CURATION_A}`);
  await retryPanel.getByRole("button", { name: "Discard accepted buffer", exact: true }).click();
  await expect(page.locator(".notifications-toasts")).toContainText(/durability is not confirmed/i);
  await expect(retryPanel.getByLabel("Accepted unsaved buffer")).toHaveValue(`Game/Example/${CURATION_A}`);
  await expect(discardEditor.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  expect(await host.readBacking(`Game/Example/${CURATION_A}`)).toEqual(attemptedDiscardBytes);

  // A later explicit discard is authorized only after disk differs from the accepted bytes; it must stay clean on reload.
  await host.writeBacking(`Game/Example/${CURATION_A}`, beforeDiscardRefusal);
  const authorizedDiscardBoard = await openBoard();
  await authorizedDiscardBoard.browser.getByLabel("Source").selectOption(`Game/Example/${CURATION_A}`);
  await authorizedDiscardBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  retryPanel = authorizedDiscardBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(retryPanel.getByLabel("Accepted unsaved buffer")).toHaveValue(`Game/Example/${CURATION_A}`);
  await retryPanel.getByRole("button", { name: "Discard accepted buffer", exact: true }).click();
  const postDiscardBoard = await openBoard();
  await postDiscardBoard.browser.getByLabel("Source").selectOption(`Game/Example/${CURATION_A}`);
  await postDiscardBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  retryPanel = postDiscardBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(retryPanel.getByLabel("Accepted unsaved buffer")).toHaveCount(0);
  await expect(retryPanel.getByText(`Accepted but not saved: Game/Example/${CURATION_A}`, { exact: true })).toHaveCount(0);
  await expect(discardEditor.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  expect(await host.readBacking(`Game/Example/${CURATION_A}`)).toEqual(beforeDiscardRefusal);
  await retryPanel.getByRole("button", { name: "Cancel", exact: true }).click();
  await host.restart(page);
  const cleanDiscardReload = (await openLegacyTileset(`Game/Example/${CURATION_A}`)).root;
  try {
    await expect(cleanDiscardReload.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  } catch (error) {
    const trace = host.readBackupEvents().filter((event) => event.kind === "backup-journal");
    throw new Error(`The tileset did not reopen clean after discard. Hashed journal trace: ${JSON.stringify(trace)}`, { cause: error });
  }
  expect(await host.readBacking(`Game/Example/${CURATION_A}`)).toEqual(beforeDiscardRefusal);

  // Exercise an actually missing VS Code backup ID, not a simulated clean-model state. The proof-only host deletes the
  // backup through VS Code's filesystem immediately before the production adapter reads it.
  const missingBefore = await host.readBacking(tstPath);
  expect(missingBefore).toEqual(beforeDiscardRefusal);
  expect(decodedTiles(missingBefore, CURATION_A).tiles).toHaveLength(3);
  const missingBoard = await openBoard();
  await missingBoard.browser.getByLabel("Source").selectOption(tstPath);
  await missingBoard.browser.getByRole("button", { name: "Curate tilesets", exact: true }).click();
  const missingPanel = missingBoard.frame.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(missingPanel.getByLabel("Choose left tileset")).toHaveValue(tstPath);
  const missingLeft = missingPanel.getByRole("region", { name: "Left tileset", exact: true });
  await expect(missingLeft.getByRole("button", { name: "Tile 3", exact: true })).toBeVisible();
  await missingLeft.getByRole("button", { name: "Tile 3", exact: true }).click();
  await missingPanel.getByLabel("Insert position").fill("1");
  await missingPanel.getByRole("button", { name: "Move", exact: true }).click();
  await missingPanel.getByRole("button", { name: "Review", exact: true }).click();
  await missingPanel.getByRole("region", { name: "Review changes", exact: true }).getByLabel("I understand existing numeric references are not rewritten; untouched references may now point to different tiles or become invalid.").check();
  await host.withBackingWritePersistedThenRefused(tstPath, async () => {
    await missingPanel.getByRole("button", { name: "Confirm this review", exact: true }).click();
    await expect(missingPanel.getByRole("status").filter({ hasText: /fail|could not|write/i }).first()).toBeVisible();
  });
  const missingAccepted = await host.readPersistedWriteAttempt(tstPath);
  if (missingAccepted === null) throw new Error("The missing-backup proof did not persist accepted bytes.");
  expect(await host.readBacking(tstPath)).toEqual(missingAccepted);
  expect(missingAccepted).not.toEqual(missingBefore);
  const missingEditor = (await openLegacyTileset()).root;
  await expect(missingEditor.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  const missingJournalStart = journalTrace().length;
  await runWorkbenchRevert();
  await expect(page.locator(".notifications-toasts")).toContainText(/durability is not confirmed/i);
  await expect(missingEditor.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  await expect.poll(() => journalTrace().slice(missingJournalStart)
    .some((event) => event.kind === "append" && event.retired === false && event.id !== undefined)).toBe(true);
  const missingBranchEvent = journalTrace().slice(missingJournalStart).reverse()
    .find((event) => event.kind === "append" && event.retired === false);
  const missingBranch = missingBranchEvent?.id;
  if (missingBranch === undefined) throw new Error("The refused Revert did not publish a recovery branch.");
  await host.writeBacking(tstPath, missingBefore);
  expect(await host.readBacking(tstPath)).toEqual(missingBefore);
  const missingTraceStart = host.readBackupEvents().length;
  const missingOpenJournalStart = journalTrace().length;
  host.removeNextWorkbenchBackup();
  await host.restart(page);
  const forgetLast = page.getByRole("option", { name: /Forget retained recovery copy/ });
  await expect(forgetLast).toHaveCount(1, { timeout: 30_000 });
  const listedAfterMissing = journalTrace().slice(missingOpenJournalStart).reverse().find((event) => event.kind === "list")?.branches;
  expect(listedAfterMissing).toHaveLength(1);
  const lastCopy = listedAfterMissing?.[0];
  const lastBranch = lastCopy?.id;
  if (lastBranch === undefined) throw new Error("The missing-backup open did not discover the retained branch.");
  const edges = journalTrace().slice(missingOpenJournalStart).reverse().find((event) => event.kind === "list")?.edges ?? [];
  try {
    expect(isJournalDescendant(lastBranch, missingBranch, edges)).toBe(true);
    expect(missingBranchEvent?.visibleHash).toBe(createHash("sha256").update(missingAccepted).digest("hex"));
    expect(missingBranchEvent?.storedVisibleHash).toBe(missingBranchEvent?.visibleHash);
    expect(missingBranchEvent?.authorityHash).toMatch(/^[0-9a-f]{64}$/);
    expect(missingBranchEvent?.storedAuthorityHash).toBe(missingBranchEvent?.authorityHash);
    expect(lastCopy?.visibleHash).toBe(missingBranchEvent?.visibleHash);
    expect(lastCopy?.authorityHash).toBe(missingBranchEvent?.authorityHash);
  } catch (error) {
    throw new Error(`The missing-backup copy did not match the refused Revert branch. Hashed journal trace: ${JSON.stringify(journalTrace().slice(missingJournalStart))}`, { cause: error });
  }
  await expect(forgetLast).toContainText(lastBranch);
  await forgetLast.click();
  await finishRecoveryPreview(page);
  await page.getByRole("option", { name: /Permanently forget this recovery copy/ }).click();
  try {
    await expect.poll(() => {
      const events = journalTrace().slice(missingOpenJournalStart);
      return {
        retiredSelectedCopy: events.some((event) => event.kind === "append" && event.retired === true && event.parent === lastBranch),
        noRemainingCopies: events.some((event) => event.kind === "list" && event.branches?.length === 0),
        refusedMissingBackup: events.some((event) => event.kind === "open-refused" && event.reason === "missing-backup-no-copy"),
      };
    }, { timeout: 30_000, message: "The chosen copy must be retired and the missing backup must fail closed." }).toEqual({
      retiredSelectedCopy: true, noRemainingCopies: true, refusedMissingBackup: true,
    });
  } catch (error) {
    throw new Error(`The missing-backup retirement did not finish as expected. Hashed journal trace: ${JSON.stringify(journalTrace().slice(missingOpenJournalStart))}`, { cause: error });
  }
  await expect(page.getByText("The editor could not be opened due to an unexpected error. Please consult the log for more details.")).toBeVisible();
  expect(journalTrace().slice(missingOpenJournalStart).some((event) => event.kind === "opened" && event.backupSupplied === true)).toBe(false);
  await expect.poll(() => host.readBackupEvents().slice(missingTraceStart).some((event) => event.kind === "backup-missing-proof")).toBe(true);
  const missingEvents = host.readBackupEvents().slice(missingTraceStart);
  const deletedId = missingEvents.find((event) => event.kind === "backup-missing-proof")!.value;
  await expect.poll(() => host.readBackupEvents().slice(missingTraceStart)
    .filter((event) => event.kind === "backup-open")
    .map((event) => JSON.parse(event.value) as { resource: string; backupId: string | null })
    .some((event) => event.resource.includes(tstPath) && event.backupId === deletedId)).toBe(true);
  expect(await host.readBacking(tstPath)).toEqual(missingBefore);
  const failedBackupTab = page.getByRole("tab").filter({ hasText: CURATION_A.split("/").at(-1)! }).first();
  if (await failedBackupTab.isVisible()) {
    await failedBackupTab.click({ button: "middle" });
    const closeDialog = page.locator(".monaco-dialog-box:visible");
    if (await closeDialog.isVisible()) await closeDialog.getByRole("button", { name: /don't save/i }).click();
    await expect(failedBackupTab).toHaveCount(0);
  }
  const freshTraceStart = host.readBackupEvents().length;
  const freshAfterMissing = (await openLegacyTileset()).root;
  await expect(freshAfterMissing.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await expect(page.getByRole("tab").filter({ hasText: CURATION_A.split("/").at(-1)! }).first()).not.toHaveClass(/dirty/);
  await expect.poll(() => host.readBackupEvents().slice(freshTraceStart)
    .filter((event) => event.kind === "backup-open")
    .map((event) => JSON.parse(event.value) as { resource: string; backupId: string | null })
    .some((event) => event.resource.includes(tstPath) && event.backupId === null)).toBe(true);
  expect(await host.readBacking(tstPath)).toEqual(missingBefore);

  await host.installNativeFixture();
  await openNativeQuickOpenFile(page, expect, CURATION_NATIVE_SCENE);
  let nativeFrame: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (await frame.getByRole("main", { name: "Native scene" }).isVisible().catch(() => false)) {
        nativeFrame = frame;
        return true;
      }
    }
    return false;
  }, { timeout: 30_000 }).toBe(true);
  if (nativeFrame === undefined) throw new Error("Native scene receiving editor did not open");
  const scope = nativeFrame.locator("body");
  await runNativeCurationCopyProof(scope, expect, host.readBacking, async () => {
    await scope.getByRole("region", { name: "Scene terrain editor", exact: true }).getByRole("button", { name: "Save", exact: true }).click();
  }, async (path) => {
    await expect(host.readBacking(path)).rejects.toMatchObject({ code: "ENOENT" });
  });

  // This host cannot safely read managed dependencies; keep that existing boundary observable.
  const managedFixtures = await host.installManagedFixture();
  const sceneBeforeRefusal = await host.readBacking(CURATION_NATIVE_SCENE);
  const boardBeforeRefusal = await host.readBacking("Boards/curation-native.brd");
  const ordinaryOutputBeforeRefusal = await host.readBacking(CURATION_NATIVE_OUTPUT);
  const historyBeforeRefusal = await host.readCheckpointGroups();
  expect(await host.readBacking(CURATION_NATIVE_BRUSH_OUTPUT).then(() => true, () => false)).toBe(false);
  const sceneView = scope.getByRole("region", { name: "Scene terrain editor", exact: true });
  await sceneView.getByRole("button", { name: "Refresh terrain rules", exact: true }).click();
  await sceneView.getByLabel("Native tileset to curate").selectOption(CURATION_NATIVE_BRUSH);
  await sceneView.getByRole("button", { name: "Curate selected tileset", exact: true }).click();
  const managedPanel = scope.getByRole("region", { name: "Curate tilesets", exact: true });
  await managedPanel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: CURATION_NATIVE_BRUSH_LEFT, exact: true }).click();
  await managedPanel.getByLabel("Insert position").fill("2");
  await managedPanel.getByRole("button", { name: "Move", exact: true }).click();
  await expect(managedPanel.getByRole("status").filter({ hasText: /bounded.*read/i }).first()).toBeVisible();
  await managedPanel.getByRole("button", { name: "Cancel", exact: true }).click();
  const brushInventory = sceneView.getByRole("region", { name: "Native region brush", exact: true });
  await brushInventory.getByLabel("Saved native tileset").selectOption(CURATION_NATIVE_BRUSH);
  await brushInventory.getByRole("button", { name: "Select brush", exact: true }).click();
  await expect(brushInventory.getByRole("status")).toContainText(/bounded.*read/i);
  await expect(brushInventory.getByRole("button", { name: "Stamp brush", exact: true })).toBeDisabled();
  await expect(brushInventory.getByRole("img", { name: "Native region brush footprint 3 by 1", exact: true })).toHaveCount(0);
  for (const file of managedFixtures) expect(await host.readBacking(file.path)).toEqual(file.bytes);
  expect(await host.readBacking(CURATION_NATIVE_SCENE)).toEqual(sceneBeforeRefusal);
  expect(await host.readBacking("Boards/curation-native.brd")).toEqual(boardBeforeRefusal);
  expect(await host.readBacking(CURATION_NATIVE_OUTPUT)).toEqual(ordinaryOutputBeforeRefusal);
  expect(await host.readBacking(CURATION_NATIVE_BRUSH_OUTPUT).then(() => true, () => false)).toBe(false);
  expect(await host.readCheckpointGroups()).toEqual(historyBeforeRefusal);
}
