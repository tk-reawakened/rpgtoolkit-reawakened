// Actual VS Code custom-editor conformance for the owned art experiment (#1726), not library admission.
// File oracle: docs/spec/formats/tiles.md#tile-data. Lifecycle: ADR0022 D1–D3 and ADR0026.
import { BinaryReader, expandTileToRgba, readBoard, readTileBitmap, readTileset, writeTileset } from "@tk-reawakened/core";
import { boardToScreen, clampViewport } from "@tk-reawakened/editor-model";
import type { expect as playwrightExpect, Frame, Locator, Page } from "@playwright/test";
import { openNativeQuickOpenFile } from "./native-quick-open.ts";

type Expect = typeof playwrightExpect;
type Rgba = readonly [number, number, number, number];
interface PointColor { readonly x: number; readonly y: number; readonly rgba: Rgba }
interface NativeArtHost {
  readonly artPath: string;
  readonly otherArtPath: string;
  /** A 2 × 2 board naming tile 2 of `artPath` in its first cell and leaving its last cell empty. */
  readonly artBoardPath: string;
  readBacking(path: string): Promise<Uint8Array>;
  writeBacking(path: string, bytes: Uint8Array): Promise<void>;
  withBackingWriteRefused(path: string, check: () => Promise<void>): Promise<void>;
  restart(page: Page): Promise<Page>;
}
interface NativeArtActions {
  focusWorkbench(): Promise<void>;
  command(title: string): Promise<void>;
  closeEditor(): Promise<void>;
  backupStored(bytes: Uint8Array): Promise<boolean>;
  instrument(frame: Frame): Promise<void>;
}

const pink: Rgba = [210, 52, 165, 255];
const green: Rgba = [49, 192, 152, 255];
const blue: Rgba = [32, 176, 224, 255];

async function activateArtTab(page: Page, expect: Expect, path: string): Promise<void> {
  const filename = path.slice(path.lastIndexOf("/") + 1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tab = page.getByRole("tab", { name: new RegExp(`^${filename}(?:,|$)`) });
  await expect(tab).toHaveCount(1);
  await tab.click();
}

/** Needs a real workbench/working-copy provider: a unit model cannot prove native undo, view destruction or hot exit. */
export async function runVscodeArtProof(page: Page, expect: Expect, host: NativeArtHost, actions: NativeArtActions): Promise<Frame> {
  const original = await host.readBacking(host.artPath);
  const otherOriginal = await host.readBacking(host.otherArtPath);
  expect(pixel(original, 5, 7)).not.toEqual(pink);
  let first = await openArt(page, expect, host.artPath, actions);
  const initialBox = await canvas(first).boundingBox();
  expect(initialBox?.width).toBeGreaterThan(32);
  await actions.command("View: Split Editor Right");
  let views = await artFrames(page, expect, 2);
  for (const view of views) await actions.instrument(view);
  first = views[0]!;
  const second = views[1]!;
  await setBrush(second, "#507080");
  await setBrush(first, "#d234a5");

  await beginStroke(page, canvas(first), 4, 7, 8, 7);
  expect(await canvas(first).evaluate((element) => element.ownerDocument.activeElement === element)).toBe(true);
  await expectPixel(canvas(first), expect, 5, 7, pink);
  await expectPixel(canvas(second), expect, 5, 7, displayPixel(original, 5, 7));
  expect(await host.readBacking(host.artPath)).toEqual(original);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expectPixel(canvas(first), expect, 5, 7, displayPixel(original, 5, 7));
  await expect(first.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");

  await beginStroke(page, canvas(first), 4, 7, 8, 7);
  await page.mouse.up();
  await expectPixel(canvas(second), expect, 5, 7, pink);
  await expect(second.getByLabel("Brush color")).toHaveValue("#507080");
  await page.keyboard.press("ControlOrMeta+z");
  for (const view of views) await expectPixel(canvas(view), expect, 5, 7, displayPixel(original, 5, 7));
  await page.keyboard.press("ControlOrMeta+Shift+z");
  for (const view of views) await expectPixel(canvas(view), expect, 5, 7, pink);

  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expectPixel(canvas(second), expect, 9, 7, displayPixel(original, 9, 7));
  await page.keyboard.press("Space");
  await expectPixel(canvas(second), expect, 9, 7, pink);
  await first.getByRole("button", { name: "Transparent eraser" }).click();
  await beginStroke(page, canvas(first), 5, 7, 5, 7);
  await page.mouse.up();
  await expectPixel(canvas(second), expect, 5, 7, [0, 0, 0, 0]);
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(canvas(second), expect, 5, 7, pink);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expectPixel(canvas(second), expect, 5, 7, [0, 0, 0, 0]);

  // Dispose a native view, not its still-owned working copy; a newly split view must retain that history.
  await actions.closeEditor();
  await artFrames(page, expect, 1);
  await activateArtTab(page, expect, host.artPath);
  await actions.command("View: Split Editor Right");
  views = await artFrames(page, expect, 2);
  for (const view of views) await actions.instrument(view);
  first = views[0]!;
  await canvas(first).focus();
  await page.keyboard.press("ControlOrMeta+z");
  for (const view of views) await expectPixel(canvas(view), expect, 5, 7, pink);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  for (const view of views) await expectPixel(canvas(view), expect, 5, 7, [0, 0, 0, 0]);
  const line: PointColor[] = Array.from({ length: 5 }, (_, index) => ({ x: index + 4, y: 7, rgba: index === 1 ? [0, 0, 0, 0] : pink }));
  let saved = changed(original, [...line, { x: 9, y: 7, rgba: pink }]);
  await setBrush(first, "#31c098");
  await beginStroke(page, canvas(first), 14, 15, 14, 15);
  await page.keyboard.press("ControlOrMeta+s");
  for (const view of views) await expect(view.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  expect(await host.readBacking(host.artPath)).toEqual(saved);
  await expectPixel(canvas(first), expect, 14, 15, green);
  const mirror = views.find((view) => view !== first)!;
  await expectPixel(canvas(mirror), expect, 14, 15, displayPixel(original, 14, 15));
  await page.mouse.up();
  await expectPixel(canvas(mirror), expect, 14, 15, green);
  await expect(first.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  saved = changed(saved, [{ x: 14, y: 15, rgba: green }]);
  await first.getByRole("button", { name: "Save", exact: true }).click();
  for (const view of views) await expect(view.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  expect(await host.readBacking(host.artPath)).toEqual(saved);
  expect(await host.readBacking(host.otherArtPath)).toEqual(otherOriginal);
  await proveTileEffects(page, expect, first, () => host.readBacking(host.artPath));
  await actions.closeEditor();
  await artFrames(page, expect, 1);
  await activateArtTab(page, expect, host.artPath);

  let other = await openArt(page, expect, host.otherArtPath, actions);
  await expectPixel(canvas(other), expect, 5, 7, displayPixel(otherOriginal, 5, 7));
  await setBrush(other, "#20b0e0");
  await beginStroke(page, canvas(other), 2, 3, 3, 3);
  await page.mouse.up();
  await other.getByRole("button", { name: "Save", exact: true }).click();
  await expect(other.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const otherSaved = changed(otherOriginal, [{ x: 2, y: 3, rgba: blue }, { x: 3, y: 3, rgba: blue }]);
  expect(await host.readBacking(host.otherArtPath)).toEqual(otherSaved);
  expect(await host.readBacking(host.artPath)).toEqual(saved);
  await actions.closeEditor();
  first = (await artFrames(page, expect, 1))[0]!;
  await activateArtTab(page, expect, host.artPath);
  await actions.instrument(first);
  await expectPixel(canvas(first), expect, 9, 7, pink);

  // This loaded workbench retains an available workspace transport when its page is offline. Test that observed
  // topology honestly; physical write refusal below is independent, and neither case proves cold offline bootstrap.
  await page.context().setOffline(true);
  try {
    await setBrush(first, "#31c098");
    await beginStroke(page, canvas(first), 21, 22, 21, 22);
    await page.mouse.up();
    await expectPixel(canvas(first), expect, 21, 22, green);
    await first.getByRole("button", { name: "Save", exact: true }).click();
    await expect(first.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
    saved = changed(saved, [{ x: 21, y: 22, rgba: green }]);
    expect(await host.readBacking(host.artPath)).toEqual(saved);
  } finally {
    await page.context().setOffline(false);
  }
  await setBrush(first, "#20b0e0");
  await beginStroke(page, canvas(first), 22, 23, 22, 23);
  await page.mouse.up();
  const afterRefusal = changed(saved, [{ x: 22, y: 23, rgba: blue }]);
  await host.withBackingWriteRefused(host.artPath, async () => {
    await first.getByRole("button", { name: "Save", exact: true }).click();
    await expect(first.locator(".tkr-tileset-art-error")).toBeVisible();
    await expect(first.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
    await expectPixel(canvas(first), expect, 22, 23, blue);
    expect(await host.readBacking(host.artPath)).toEqual(saved);
  });
  await actions.command("Notifications: Clear All Notifications");
  await first.getByRole("button", { name: "Save", exact: true }).click();
  await expect(first.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  saved = afterRefusal;
  expect(await host.readBacking(host.artPath)).toEqual(saved);

  await setBrush(first, "#20b0e0");
  await beginStroke(page, canvas(first), 25, 26, 25, 26);
  await page.mouse.up();
  const mine = changed(saved, [{ x: 25, y: 26, rgba: blue }]);
  const external = changed(saved, [{ x: 27, y: 28, rgba: pink }]);
  await host.writeBacking(host.artPath, external);
  await first.getByRole("button", { name: "Save", exact: true }).click();
  const conflict = first.getByRole("group", { name: "Changed on disk" });
  await expect(conflict).toBeVisible();
  await expectPixel(canvas(first), expect, 25, 26, blue);
  expect(await host.readBacking(host.artPath)).toEqual(external);
  await conflict.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await host.readBacking(host.artPath)).toEqual(external);
  await conflict.getByRole("button", { name: "Review conflict" }).click();
  await conflict.getByRole("button", { name: "Keep my version", exact: true }).click();
  await expect(conflict).toBeHidden();
  await expect(first.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  expect(await host.readBacking(host.artPath)).toEqual(external);
  await actions.command("Notifications: Clear All Notifications");
  await first.getByRole("button", { name: "Save", exact: true }).click();
  await expect(first.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  expect(await host.readBacking(host.artPath)).toEqual(mine);

  const recoveryColor: Rgba = [200, 90, 41, 255];
  await setBrush(first, "#c85a29");
  await beginStroke(page, canvas(first), 24, 25, 24, 25);
  await page.mouse.up();
  const recovered = changed(mine, [{ x: 24, y: 25, rgba: recoveryColor }]);
  await expect.poll(() => actions.backupStored(recovered), { timeout: 30_000 }).toBe(true);
  const oldFrame = first;
  page = await host.restart(page);
  await expect.poll(() => oldFrame.isDetached()).toBe(true);
  first = (await artFrames(page, expect, 1))[0]!;
  await actions.instrument(first);
  await expectPixel(canvas(first), expect, 24, 25, recoveryColor);
  await expect(first.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  expect(await host.readBacking(host.artPath)).toEqual(mine);
  // The existing legacy hot-exit format has no original disk baseline: recovery deliberately requires a choice.
  const recoveryConflict = first.getByRole("group", { name: "Changed on disk" });
  await expect(recoveryConflict).toBeVisible();
  await expect(first.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await recoveryConflict.getByRole("button", { name: "Keep my version", exact: true }).click();
  await expect(recoveryConflict).toBeHidden();
  await expect(first.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  expect(await host.readBacking(host.artPath)).toEqual(mine);
  await first.getByRole("button", { name: "Save", exact: true }).click();
  await expect(first.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  expect(await host.readBacking(host.artPath)).toEqual(recovered);
  expect(await host.readBacking(host.otherArtPath)).toEqual(otherSaved);
  await actions.closeEditor();
  first = await openArt(page, expect, host.artPath, actions);
  await expectPixel(canvas(first), expect, 24, 25, recoveryColor);
  await editSourceTileFromBoard(page, expect, host, actions);
  await page.screenshot({ path: "/tmp/tkr-1726-native-art.png" });
  console.log("vscode.dev actual art document: native history, views, stored pixels, loaded-offline editing, physical write refusal, conflict and orderly reload passed");
  return first;
}

function canvas(frame: Frame): Locator { return frame.getByRole("img", { name: "Pixel canvas", exact: true }); }

async function setBrush(frame: Frame, color: string): Promise<void> {
  const erase = frame.getByRole("button", { name: "Transparent eraser" });
  if (await erase.getAttribute("aria-pressed") === "true") {
    await frame.getByRole("button", { name: "Pencil", exact: true }).click();
  }
  await frame.getByLabel("Brush color", { exact: true }).fill(color);
}

async function beginStroke(page: Page, target: Locator, x: number, y: number, toX: number, toY: number, logicalWidth = 32): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const bounds = await target.boundingBox();
  if (bounds === null) throw new Error("The actual art canvas has no visible bounds");
  const point = (px: number, py: number) => ({ x: bounds.x + (px + 0.5) * bounds.width / logicalWidth, y: bounds.y + (py + 0.5) * bounds.height / 32 });
  const start = point(x, y);
  const end = point(toX, toY);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 4 });
}

async function expectPixel(target: Locator, expect: Expect, x: number, y: number, rgba: readonly number[], logicalWidth = 32): Promise<void> {
  await expect.poll(() => target.evaluate((element, point) => {
    const canvas = element as HTMLCanvasElement;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("The actual art canvas has no2D context");
    return Array.from(context.getImageData(Math.floor((point.x + 0.5) * canvas.width / point.logicalWidth), Math.floor((point.y + 0.5) * canvas.height / 32), 1, 1).data);
  }, { x, y, logicalWidth })).toEqual(rgba);
}

async function proveTileEffects(page: Page, expect: Expect, frame: Frame, read: () => Promise<Uint8Array>): Promise<void> {
  const original = await read();
  const stage = canvas(frame);
  const marker: Rgba = [255, 0, 255, 255];
  expect(displayPixel(original, 2, 4)).not.toEqual(marker);
  await setBrush(frame, "#ff00ff");
  await beginStroke(page, stage, 2, 4, 2, 4);
  await page.mouse.up();
  await expectPixel(stage, expect, 2, 4, marker);
  const launch = frame.getByRole("button", { name: "Open Tile Effects", exact: true });
  const kind = frame.getByRole("combobox", { name: "Effect", exact: true });
  const result = frame.getByRole("img", { name: "Effect preview", exact: true });
  const open = async () => {
    await launch.click();
    await expect(kind).toBeFocused();
    await kind.selectOption({ value: "grayscale" });
    await expectPixel(result, expect, 2, 4, [105, 105, 105, 255]);
    await expectPixel(stage, expect, 2, 4, marker);
  };
  await open();
  const state = frame.locator(".tkr-tileset-art-state");
  const save = frame.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(state).toHaveText("All changes saved");
  await expect.poll(read).toEqual(changed(original, [{ x: 2, y: 4, rgba: marker }]));
  await expect(result).toBeVisible();
  await kind.press("Escape");
  await expect(result).toHaveCount(0);
  await expect(launch).toBeFocused();
  await open();
  await frame.getByRole("button", { name: "Apply Tile Effect", exact: true }).press("Enter");
  await expect(result).toHaveCount(0);
  await expectPixel(stage, expect, 2, 4, [105, 105, 105, 255]);
  await stage.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(stage, expect, 2, 4, marker);
  // Restore this existing proof's fixture without an external write or a second document authority.
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(stage, expect, 2, 4, displayPixel(original, 2, 4));
  await save.click();
  await expect(state).toHaveText("All changes saved");
  await expect.poll(read).toEqual(original);
}

export async function runVscodeTileEffectsProof(page: Page, expect: Expect, workbenchUrl: string, path: string,
  read: (path: string) => Promise<Uint8Array>, readIfPresent: (path: string) => Promise<Uint8Array | null>): Promise<void> {
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
  await openNativeQuickOpenFile(page, expect, path);
  const [frame] = await artFrames(page, expect, 1);
  await proveTileEffects(page, expect, frame!, () => read(path));
  await proveTileDestination(page, expect, frame!, path, read, readIfPresent);
}

/** Real VS Code Web sheet-authority proof over authored legacy TST/TBM files, not native TKR artwork. */
export async function runVscodeSheetProof(page: Page, expect: Expect, workbenchUrl: string,
  tilesetPath: string, bitmapPath: string, read: (path: string) => Promise<Uint8Array>,
  runCommand: (title: string, nextPrompt?: string) => Promise<void>): Promise<void> {
  const original = await read(tilesetPath);
  const originalBitmap = await read(bitmapPath);
  const parsed = readTileset(original, tilesetPath);
  if (!parsed.ok) throw new Error(parsed.error.message);
  if (parsed.value.tiles.length !== 2 || parsed.value.detail.code !== 1) {
    throw new Error("The authored sheet proof requires exactly two detail-1 TST slots.");
  }
  const first = expandTileToRgba(parsed.value, 0);
  const second = expandTileToRgba(parsed.value, 1);
  if (!first.ok || !second.ok) throw new Error("Could not decode authored sheet proof tiles.");
  const firstColor = Array.from(first.value.subarray((31 * 32 + 8) * 4, (31 * 32 + 8) * 4 + 4));
  const secondColor = Array.from(second.value.subarray((0 * 32 + 8) * 4, (0 * 32 + 8) * 4 + 4));
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
  await openNativeQuickOpenFile(page, expect, tilesetPath);
  const [frame] = await artFrames(page, expect, 1);
  if (frame === undefined) throw new Error("The tileset artwork editor did not open.");
  await frame.getByRole("button", { name: "Sheet", exact: true }).click();
  const sheet = frame.getByRole("region", { name: "Tileset sheet", exact: true });
  const layout = sheet.getByRole("combobox", { name: "Sheet layout", exact: true });
  await layout.selectOption(bitmapPath, { timeout: 5000 });
  await expect(sheet.getByRole("status").first()).toHaveText(/2 × 1 cells/);
  const stage = sheet.getByRole("img", { name: "Sheet pixel canvas", exact: true });
  await expect(stage).toHaveAttribute("width", "64");
  await expectPixel(stage, expect, 31, 8, firstColor, 64);
  await expectPixel(stage, expect, 32, 8, secondColor, 64);

  await frame.getByRole("button", { name: "Pencil", exact: true }).click(); // The sheet opens ready to select.
  await setBrush(frame, "#d234a5");
  await beginStroke(page, stage, 31, 8, 32, 8, 64);
  await page.mouse.up();
  await expectPixel(stage, expect, 31, 8, pink, 64);
  await expectPixel(stage, expect, 32, 8, pink, 64);
  await stage.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(stage, expect, 31, 8, firstColor, 64);
  await expectPixel(stage, expect, 32, 8, secondColor, 64);
  expect(await read(tilesetPath)).toEqual(original);

  await beginStroke(page, stage, 31, 8, 32, 8, 64);
  await page.mouse.up();
  const firstSaved = changed(original, [{ x: 31, y: 8, rgba: pink }], 0);
  const expectedSaved = changed(firstSaved, [{ x: 0, y: 8, rgba: pink }], 1);
  await frame.getByRole("button", { name: "Save", exact: true }).click();
  await expect(frame.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  expect(await read(tilesetPath)).toEqual(expectedSaved);

  const mountedStage = await stage.elementHandle();
  if (mountedStage === null) throw new Error("The sheet canvas was not mounted before growth.");
  await sheet.locator("summary", { hasText: "Grow layout" }).click();
  await sheet.getByLabel("Sheet columns").fill("3");
  await sheet.getByLabel("Sheet rows").fill("1");
  await sheet.getByRole("button", { name: "Grow sheet", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click({ timeout: 5000 });
  await expect(sheet.getByRole("status").first()).toHaveText(/3 × 1 cells/);
  await expect(stage).toHaveAttribute("width", "96");
  expect(await stage.evaluate((element, originalStage) => element === originalStage, mountedStage)).toBe(true);
  await stage.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(stage).toHaveAttribute("width", "96");
  await expectPixel(stage, expect, 31, 8, pink, 96);
  await expectPixel(stage, expect, 32, 8, pink, 96);
  const grownBytes = await read(tilesetPath);
  const grown = readTileset(grownBytes, tilesetPath);
  if (!grown.ok) throw new Error(grown.error.message);
  expect(grown.value.tiles).toHaveLength(3);
  const bitmap = readTileBitmap(new BinaryReader(await read(bitmapPath), bitmapPath));
  if (!bitmap.ok) throw new Error(bitmap.error.message);
  expect(bitmap.value.width).toBe(3);
  await expect(frame.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const tab = page.getByRole("tab").filter({ hasText: tilesetPath.split("/").at(-1)! });
  await tab.click({ button: "middle" });
  const discardNoOp = page.locator(".monaco-dialog-box").getByRole("button", { name: "Don't Save", exact: true });
  await expect.poll(async () => await tab.count() === 0 || await discardNoOp.isVisible()).toBe(true);
  if (await discardNoOp.isVisible()) {
    // The native workbench can still mark its retired Undo entry dirty (#3899); the model is clean.
    await discardNoOp.click();
  }
  await expect(tab).toHaveCount(0);
  await runCommand("TK Reawakened: Project recovery", "Project recovery");
  const widget = page.locator(".quick-input-widget");
  const growth = widget.getByRole("option").filter({ hasText: "before-wizard:" })
    .filter({ hasText: `${tilesetPath}: written` }).filter({ hasText: `${bitmapPath}: written` });
  await expect(growth).toHaveCount(1);
  await growth.click();
  await widget.getByRole("option", { name: /^Restore group(?:,|$)/ }).click();
  const dialog = page.locator(".monaco-dialog-box");
  await expect(dialog).toContainText(`${bitmapPath}: written`);
  await expect(dialog).toContainText("Kept saved tile slot 3.");
  await dialog.getByRole("button", { name: "OK", exact: true }).click();
  expect(await read(bitmapPath)).toEqual(originalBitmap);
  expect(await read(tilesetPath)).toEqual(grownBytes);
  console.log("VS Code Web legacy sheet: cross-slot Undo, exact saved pixels, in-place growth, and Project recovery passed");
}

async function proveTileDestination(page: Page, expect: Expect, frame: Frame, sourcePath: string,
  read: (path: string) => Promise<Uint8Array>, readIfPresent: (path: string) => Promise<Uint8Array | null>): Promise<void> {
  const source = await read(sourcePath);
  const stage = canvas(frame);
  const marker: Rgba = [255, 0, 255, 255];
  const x = 2, y = 4;
  await setBrush(frame, "#ff00ff");
  await beginStroke(page, stage, x, y, x, y);
  await page.mouse.up();
  await expectPixel(stage, expect, x, y, marker);

  const name = "copied-tile.tst";
  const destination = `${sourcePath.slice(0, sourcePath.lastIndexOf("/") + 1)}${name}`;
  const launcher = frame.getByRole("button", { name: "Copy Tile to Tileset", exact: true });
  const filename = frame.getByRole("textbox", { name: "Tileset filename" });
  const review = frame.getByRole("button", { name: "Review destination" });
  const apply = frame.locator('[data-command="tilesetDestination.save"]');
  const start = async (): Promise<void> => {
    await launcher.click();
    await filename.fill(name);
    await review.press("Enter");
    await expect(apply).toBeEnabled();
    await expect(frame.getByText(destination, { exact: false }).first()).toBeVisible();
  };
  await start();
  await filename.press("Escape");
  await expect(filename).toHaveCount(0);
  expect(await readIfPresent(destination)).toBeNull();

  await start();
  await apply.press("Enter");
  await expect(filename).toHaveCount(0);
  const expected = new Uint8Array(6 + 32 * 32 * 3);
  expected.set([20, 0, 1, 0, 1, 0]);
  expected.set(changed(source, [{ x, y, rgba: marker }]).subarray(6, expected.length), 6);
  await expect.poll(() => readIfPresent(destination)).toEqual(expected);
  expect(await read(sourcePath)).toEqual(source);
  await expect(frame.locator(".tkr-tileset-art-state")).toHaveText("Unsaved changes");
  await stage.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expectPixel(stage, expect, x, y, displayPixel(source, x, y));
}

async function artFrames(page: Page, expect: Expect, count: number): Promise<Frame[]> {
  let found: Frame[] = [];
  await expect.poll(async () => {
    found = [];
    for (const outer of await page.locator("iframe.webview:visible").elementHandles()) {
      const outerFrame = await outer.contentFrame();
      if (outerFrame === null) continue;
      for (const frame of outerFrame.childFrames()) {
        if (frame.isDetached()) continue;
        try {
          if (await frame.locator(".tkr-tileset-art").count() === 1) found.push(frame);
        } catch (error) {
          if (!frame.isDetached()) throw error;
        }
      }
    }
    return found.length;
  }, { timeout: 30_000 }).toBe(count).catch(async (error: unknown) => {
    try {
      console.error("Actual VS Code layout at artwork-frame failure:\n", await page.locator("body").ariaSnapshot());
      await page.screenshot({ path: "/tmp/tkr-1726-native-art-failure.png" });
    } catch (diagnosticError) {
      console.error("Could not capture the native failure surface:", diagnosticError);
    }
    throw error;
  });
  return found;
}

async function openArt(page: Page, expect: Expect, path: string, actions: NativeArtActions): Promise<Frame> {
  await actions.focusWorkbench();
  await openNativeQuickOpenFile(page, expect, path);
  const frame = (await artFrames(page, expect, 1))[0]!;
  await actions.instrument(frame);
  return frame;
}

function changed(bytes: Uint8Array, changes: readonly PointColor[], tileIndex = 0): Uint8Array {
  const read = readTileset(bytes, "authored-art.tst");
  if (!read.ok) throw new Error(read.error.message);
  if (read.value.detail.code !== 1) throw new Error("The authored actual-host control must be a32x32 RGB TST");
  const pixels = read.value.tiles[tileIndex]!.pixels.slice();
  for (const change of changes) {
    // Normative column-major storage, independent of the view's row-major transport.
    const at = (change.x * 32 + change.y) * 3;
    pixels[at] = change.rgba[3] === 0 ? 0 : change.rgba[0];
    pixels[at + 1] = change.rgba[3] === 0 ? 1 : change.rgba[1];
    pixels[at + 2] = change.rgba[3] === 0 ? 2 : change.rgba[2];
  }
  const tiles = read.value.tiles.slice();
  tiles[tileIndex] = { pixels };
  const written = writeTileset({ ...read.value, tiles });
  if (!written.ok) throw new Error(written.error.message);
  return written.value;
}

function pixel(bytes: Uint8Array, x: number, y: number): number[] {
  const read = readTileset(bytes, "authored-art.tst");
  if (!read.ok) throw new Error(read.error.message);
  const expanded = expandTileToRgba(read.value, 0);
  if (!expanded.ok) throw new Error(expanded.error.message);
  const at = (x * 32 + y) * 4;
  return Array.from(expanded.value.subarray(at, at + 4));
}
function displayPixel(bytes: Uint8Array, x: number, y: number): number[] {
  const rgba = pixel(bytes, x, y);
  return rgba[3] === 0 ? [0, 0, 0, 0] : rgba;
}

const SOURCE_SHAPE = { sizeX: 2, sizeY: 2, coordType: 0 };

async function boardFrames(page: Page, expect: Expect, count: number): Promise<Frame[]> {
  let found: Frame[] = [];
  await expect.poll(async () => {
    found = [];
    for (const outer of await page.locator("iframe.webview:visible").elementHandles()) {
      const outerFrame = await outer.contentFrame();
      if (outerFrame === null) continue;
      for (const frame of outerFrame.childFrames()) {
        if (frame.isDetached()) continue;
        try {
          if (await frame.locator("canvas.tkr-board-canvas").count() === 1) found.push(frame);
        } catch (error) {
          if (!frame.isDetached()) throw error;
        }
      }
    }
    return found.length;
  }, { timeout: 30_000 }).toBe(count);
  return found;
}

async function activateBoardTab(page: Page, expect: Expect, path: string): Promise<void> {
  const filename = path.slice(path.lastIndexOf("/") + 1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tab = page.getByRole("tab", { name: new RegExp(`^${filename}(?:,|$)`) });
  await expect(tab).toHaveCount(1);
  await tab.click();
}

/** The board's own browser opens tile 2 of the art file; its saved pixel reaches the composed board only after painting. */
async function editSourceTileFromBoard(page: Page, expect: Expect, host: NativeArtHost, actions: NativeArtActions): Promise<void> {
  const boardBefore = await host.readBacking(host.artBoardPath);
  const artBefore = await host.readBacking(host.artPath);
  await actions.focusWorkbench();
  await openNativeQuickOpenFile(page, expect, host.artBoardPath);
  const board = (await boardFrames(page, expect, 1))[0]!;
  await actions.instrument(board);
  const canvasOf = board.locator("canvas.tkr-board-canvas");
  const boardPixel = async (x: number, y: number): Promise<number[]> => {
    // The board view is as large as the box the editor gives it, so its size is read from the canvas.
    const view = await canvasOf.evaluate((element) => ({ width: (element as HTMLCanvasElement).width, height: (element as HTMLCanvasElement).height }));
    const screen = boardToScreen(clampViewport(SOURCE_SHAPE, { x: 0, y: 0, zoomIndex: 2, ...view }), x, y);
    return canvasOf.evaluate((element, point) => {
      const target = element as HTMLCanvasElement;
      const context = target.getContext("2d");
      if (context === null) throw new Error("The real board preview has no 2D context");
      return Array.from(context.getImageData(Math.floor(point.x), Math.floor(point.y), 1, 1).data);
    }, screen);
  };
  // Capture the reference pixels only once the composed picture has replaced the editor's empty background (#1e1e1e).
  const editorBackground = [30, 30, 30, 255];
  await expect.poll(() => boardPixel(5, 7), { timeout: 15_000 }).not.toEqual(editorBackground);
  await expect(canvasOf).toHaveAttribute("aria-busy", "false");
  expect(await boardPixel(3, 7)).not.toEqual(blue);
  const unaffected = await boardPixel(5, 7);

  await board.getByLabel("Source", { exact: true }).selectOption({ label: "art.tst (tst)" });
  const row = board.locator('[data-browser-reference="art.tst2"]');
  await expect(row).toBeVisible();
  await row.locator(".tkr-tileset-browser-source").focus(); // The tile in the board's sheet takes Shift+F10 since #2978.
  await page.keyboard.press("Shift+F10");
  await board.getByRole("button", { name: "Edit tile artwork", exact: true }).click();
  const view = (await artFrames(page, expect, 1))[0]!;
  await actions.instrument(view);
  await expect(view.getByLabel("Tile", { exact: true })).toHaveValue("1");
  expect(await host.readBacking(host.artPath)).toEqual(artBefore);

  await setBrush(view, "#20b0e0");
  await beginStroke(page, canvas(view), 3, 7, 3, 7);
  await page.mouse.up();
  await expectPixel(canvas(view), expect, 3, 7, blue);
  await view.getByRole("button", { name: "Save", exact: true }).click();
  await expect(view.locator(".tkr-tileset-art-state")).toHaveText("All changes saved");
  const saved = changed(artBefore, [{ x: 3, y: 7, rgba: blue }], 1);
  expect(await host.readBacking(host.artPath)).toEqual(saved);
  expect(await host.readBacking(host.artBoardPath)).toEqual(boardBefore);

  await activateBoardTab(page, expect, host.artBoardPath);
  await expect.poll(() => boardPixel(3, 7)).toEqual(blue);
  await board.getByLabel("Source", { exact: true }).selectOption({ label: "art.tst (tst)" });
  await board.locator('[data-browser-reference="art.tst2"] .tkr-tileset-browser-source').click();
  expect(await host.readBacking(host.artBoardPath)).toEqual(boardBefore);
  await board.getByRole("button", { name: "Column 2, row 1: empty", exact: true }).click();
  await board.locator("canvas.tkr-board-canvas").press("Enter"); // The cell's own controls open on request (#5024).
  await board.getByRole("button", { name: "Paint art.tst tile 2 here", exact: true }).click();
  await expect(board.locator(".tkr-board-state")).toHaveText("Unsaved changes");
  await board.locator(".tkr-board-save").click();
  await expect(board.locator(".tkr-board-state")).toHaveText("All changes saved");
  const painted = await host.readBacking(host.artBoardPath);
  const parsed = readBoard(new BinaryReader(painted, "Boards/art-source.brd"));
  if (!parsed.ok) throw parsed.error;
  expect(parsed.value.tileMatrix).toEqual([1, 1, 1, 1]);
  expect(parsed.value.lut).toEqual(["", "art.tst2"]);
  // The board recomposes its picture after the save; wait for it rather than reading the previous frame.
  await expect.poll(() => boardPixel(32 + 3, 7)).toEqual(blue);
  await expect.poll(() => boardPixel(5, 7)).toEqual(unaffected);
  await expect.poll(() => boardPixel(3, 7)).toEqual(blue);
  expect(await host.readBacking(host.artPath)).toEqual(saved);
  // Leave the workbench as the earlier art scenarios did: only the artwork editor open, so later scenarios see no extra webview.
  await activateBoardTab(page, expect, host.artBoardPath);
  await actions.closeEditor();
  await boardFrames(page, expect, 0);
  await artFrames(page, expect, 1);
}
