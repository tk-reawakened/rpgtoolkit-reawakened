import { assertReadableCurationTile } from "./curation-layout-proof.ts";
import { expandSingleTileToRgba, expandTileToRgba, readSingleTile, readTileset, type Tileset } from "@tk-reawakened/core";
import { boardToScreen, clampViewport } from "@tk-reawakened/editor-model";
import type { expect as playwrightExpect, Frame, Locator, Page } from "@playwright/test";
import { openNativeQuickOpenFile } from "./native-quick-open.ts";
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
  readonly readRecoveryEvents: () => readonly { readonly kind: string; readonly value: string }[];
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
  await expect(panel.getByRole("status").filter({ hasText: /^Curation saved\./ })).toBeVisible();
}


/** Real packaged VS Code webview journey. Every published result is read back from the proof filesystem. */
export async function runVscodeCurationProof(
  page: Page,
  expect: Expect,
  workbenchUrl: string,
  host: CurationProofHost,
): Promise<void> {
  const recoveryTraceStart = host.readRecoveryEvents().length;
  const discardBackupTraceStart = host.readBackupEvents().length;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible();
  const openLegacyTileset = async (path: string | null = `Game/Example/${CURATION_A}`, targetPage: Page = page) => {
    const backupStart = host.readBackupEvents().length;
    const recoveryStart = host.readRecoveryEvents().length;
    const pageErrors: string[] = [];
    const capturePageError = (error: Error): void => {
      if (pageErrors.length < 20) pageErrors.push(error.stack ?? error.message);
    };
    targetPage.on("pageerror", capturePageError);
    let frame: Frame | undefined;
    try {
      if (path !== null) await openNativeQuickOpenFile(targetPage, expect, path);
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
      if (frame === undefined) throw new Error("Legacy TST custom editor did not open");
      return { root: frame.getByRole("region", { name: "Tileset artwork", exact: true }), frame };
    } catch (error) {
      const summarize = (events: readonly { readonly kind: string; readonly value: string }[]) => events.map(({ kind, value }) => {
        if (value.length > 4096) return { kind, valueLength: value.length, preview: value.slice(0, 256) };
        try {
          const parsed: unknown = JSON.parse(value);
          if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
            const record = parsed as Record<string, unknown>;
            return {
              kind,
              ...Object.fromEntries(["resource", "backupId", "path", "phase", "error", "reason", "byteLength", "historyId", "projectId", "groupId"]
                .filter((key) => key in record)
                .map((key) => [key, record[key]])),
            };
          }
        } catch { /* Preserve a short non-JSON trace value below. */ }
        return { kind, value: value.slice(0, 256) };
      });
      const [tabs, frames] = await Promise.all([
        targetPage.getByRole("tab").allTextContents().catch(() => [] as string[]),
        Promise.resolve(targetPage.frames().map((candidate) => candidate.url())),
      ]);
      throw new Error(`Legacy TST custom editor did not open for ${path ?? "(current editor)"}: ${error instanceof Error ? error.message : String(error)}; `
        + `diagnostics=${JSON.stringify({
          tabs,
          frames,
          pageErrors,
          backupEvents: summarize(host.readBackupEvents().slice(backupStart)),
          recoveryEvents: summarize(host.readRecoveryEvents().slice(recoveryStart)),
        })}`, { cause: error });
    } finally {
      targetPage.off("pageerror", capturePageError);
    }
  };
  const runWorkbenchRevert = async (targetPage: Page = page): Promise<void> => {
    await targetPage.bringToFront();
    await targetPage.keyboard.press("ControlOrMeta+Shift+P");
    const input = targetPage.locator(".quick-input-widget input:visible");
    await expect(input).toHaveCount(1);
    await input.fill(">File: Revert File");
    await expect(input).toHaveValue(">File: Revert File");
    const command = targetPage.getByRole("option", { name: /^File: Revert File(?:,|$)/ }).first();
    await expect(command).toBeVisible();
    // Quick Access can replace its option node after the first result arrives; Enter selects the
    // focused result without racing a stale option locator.
    await input.press("Enter");
    await expect(targetPage.locator(".quick-input-widget")).toBeHidden({ timeout: 10_000 });
  };
  const legacyTileset = (await openLegacyTileset()).root;
  await expect(legacyTileset.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const openBoard = async () => {
    await openNativeQuickOpenFile(page, expect, `Game/Example/${CURATION_REFERENCE_BOARD}`);
    let frame: Frame | undefined;
    await expect.poll(async () => {
      for (const candidate of page.frames()) {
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
      await page.keyboard.press("l");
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
  host.failWritesUnder("/Game/Example/Tiles/curation-partial-export.gph");
  try {
    await publishPanel.getByRole("button", { name: "Confirm this review", exact: true }).click();
    await expect(publishPanel.getByRole("status").filter({ hasText: /fail|could not|write/i }).first()).toBeVisible();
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
  await sourceRow.getByRole("button", { name: "More actions", exact: true }).focus();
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
  await host.withBackingWritePersistedThenRefused(tstPath, async () => {
    await publishPanel.getByRole("button", { name: "Confirm this review", exact: true }).click();
    await expect(publishPanel.getByRole("status").filter({ hasText: /fail|could not|write/i }).first()).toBeVisible();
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
  const hotExit = await openLegacyTileset();
  const hotExitTst = hotExit.root;
  const backupOpensForTst = () => host.readBackupEvents().slice(backupTraceStart)
    .filter(({ kind }) => kind === "backup-open")
    .map(({ value }) => JSON.parse(value) as { readonly resource: string; readonly backupId: string | null })
    .filter(({ resource }) => resource.includes(tstPath));
  await expect.poll(() => backupOpensForTst().length).toBeGreaterThan(0);
  const backupOpen = backupOpensForTst().at(-1);
  expect(backupOpen?.backupId).toEqual(expect.any(String));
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
  const journalOnly = await openLegacyTileset(tstPath, journalOnlyPage);
  const journalBackupOpens = () => host.readBackupEvents().slice(journalTraceStart)
    .filter(({ kind }) => kind === "backup-open")
    .map(({ value }) => JSON.parse(value) as { readonly resource: string; readonly backupId: string | null })
    .filter(({ resource }) => resource.includes(tstPath));
  await expect.poll(() => journalBackupOpens().length).toBeGreaterThan(0);
  expect(journalBackupOpens().at(-1)?.backupId).toBeNull();
  const journalTab = journalOnlyPage.getByRole("tab").filter({ hasText: CURATION_A.split("/").at(-1)! }).first();
  await expect(journalTab).toHaveClass(/dirty/);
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
  const deduplicatedTst = decodedTiles(await host.readBacking(`Game/Example/${CURATION_A}`), CURATION_A);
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
  const reopenedDeduplicated = (await openLegacyTileset()).root;
  await expect(reopenedDeduplicated.getByLabel("Tile", { exact: true }).locator("option")).toHaveCount(3);
  await expect(reopenedDeduplicated.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  // The journal-only second window is an independent earlier recovery branch. Once the first view
  // has saved newer bytes, explicitly Revert that second view through the real workbench UI.
  await journalTab.click();
  await runWorkbenchRevert(journalOnlyPage);
  await expect(journalOnly.root.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  await expect(journalTab).not.toHaveClass(/dirty/);
  await journalOnlyPage.close({ runBeforeUnload: false });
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
  const targetResourceSuffix = `/Game/Example/${CURATION_A}`;
  const isTargetResource = (resource: unknown): boolean => typeof resource === "string" && resource.endsWith(targetResourceSuffix);
  const recoveryDiagnostics = host.readRecoveryEvents().slice(recoveryTraceStart)
    .map(({ kind, value }) => ({ kind, ...JSON.parse(value) })).filter(({ resource }) => isTargetResource(resource));
  const discardBackupDiagnostics = host.readBackupEvents().slice(discardBackupTraceStart)
    .map(({ kind, value }) => ({ kind, ...JSON.parse(value) })).filter(({ resource }) => isTargetResource(resource));
  for (const event of recoveryDiagnostics) console.log(`[curation recovery event] ${JSON.stringify(event)}`);
  for (const event of discardBackupDiagnostics) console.log(`[curation backup event] ${JSON.stringify(event)}`);
  await expect(cleanDiscardReload.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  expect(await host.readBacking(`Game/Example/${CURATION_A}`)).toEqual(beforeDiscardRefusal);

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
