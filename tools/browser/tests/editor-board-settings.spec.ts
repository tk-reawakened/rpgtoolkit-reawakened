import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { BinaryReader, readBoard, type Board, type Result } from "@tk-reawakened/core";
import { evaluateStoredRead } from "./support/stored-file.ts";

// Story 30.6 in the shipped browser editor: board settings stay in the shelf while the real canvas stays visible, an
// appearance draft previews on that canvas, and the background image, image type, colour and ambient survive Save and
// reopen. The folder is the browser's own origin-private file system.

const backdrop = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail1.png", import.meta.url)));
const validMain = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
const EDITOR_URL = "/tools/browser/editor-web/index.html";
const BOARD = "Boards/settings.brd";

async function installFolder(page: Page): Promise<string> {
  const folder = `TkrSettings-${randomUUID()}`;
  const inputs = [{ path: "Game/example.gam", bytes: validMain }, { path: "Bitmap/backdrop.png", bytes: backdrop }];
  await page.addInitScript(async ({ files, name }) => {
    const storage = await navigator.storage.getDirectory();
    const root = await storage.getDirectoryHandle(name, { create: true });
    for (const input of files) {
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
  }, { files: inputs, name: folder });
  return folder;
}

async function readBoardFile(page: Page, folder: string): Promise<Result<Board>> {
  const bytes = await evaluateStoredRead(page, async ({ name, path }) => {
    const parts = path.split("/");
    let handle = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    for (const part of parts.slice(0, -1)) handle = await handle.getDirectoryHandle(part);
    const found = await (await handle.getFileHandle(parts.at(-1)!)).getFile();
    return Array.from(new Uint8Array(await found.arrayBuffer()));
  }, { name: folder, path: BOARD });
  return readBoard(new BinaryReader(Uint8Array.from(bytes)));
}

/**
 * A cheap fingerprint of the canvas pixels, enough to prove the picture changed. It is worked out in the page: copying
 * every pixel value to the test for each poll took longer than the poll's own timeout on a busy CI machine (#5276).
 */
async function canvasHash(canvas: Locator): Promise<number> {
  return canvas.evaluate((element) => {
    const { width, height } = element as HTMLCanvasElement;
    const data = (element as HTMLCanvasElement).getContext("2d")?.getImageData(0, 0, width, height).data ?? [];
    let hash = 2166136261;
    for (let at = 0; at < data.length; at += 16) hash = Math.imul(hash ^ data[at]!, 16777619);
    return hash >>> 0;
  });
}

async function hasColour(canvas: Locator, rgb: readonly [number, number, number]): Promise<boolean> {
  return canvas.evaluate((element, wanted) => {
    const context = (element as HTMLCanvasElement).getContext("2d");
    if (context === null) return false;
    const { data } = context.getImageData(0, 0, (element as HTMLCanvasElement).width, (element as HTMLCanvasElement).height);
    for (let at = 0; at < data.length; at += 4) {
      if (data[at] === wanted[0] && data[at + 1] === wanted[1] && data[at + 2] === wanted[2] && data[at + 3] === 255) return true;
    }
    return false;
  }, [...rgb]);
}

test("board settings preview and persist a background image and atmosphere on the real canvas", async ({ page }) => {
  // A paced integration proof: OPFS, the real workbench, the real canvas and a save/reopen cannot be a unit case.
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  const folder = await installFolder(page);
  await page.goto(EDITOR_URL);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Board…" }).click();
  const dialog = page.getByRole("dialog", { name: "New board" });
  await dialog.getByLabel("Name", { exact: true }).fill("settings");
  await dialog.getByLabel("Layout").selectOption("2d");
  await dialog.getByLabel("Width in tiles").fill("8");
  await dialog.getByLabel("Height in tiles").fill("8");
  await dialog.getByLabel("Layers").fill("2");
  await dialog.getByRole("button", { name: "Create board" }).click();
  await expect(page.getByRole("heading", { name: "Board", exact: true })).toBeVisible();

  const canvas = page.locator(".tkr-editor-pane:not([hidden]) canvas.tkr-board-canvas");
  await expect(canvas).toBeVisible();
  const shelf = page.locator(".tkr-board-inspector:visible");
  await expect(shelf).toBeVisible();
  await shelf.locator("summary", { hasText: "Board settings" }).click();
  await expect(shelf.getByText("Appearance", { exact: true })).toBeVisible();

  // The background colour previews on the canvas before Apply, and the canvas stays visible throughout.
  const before = await canvasHash(canvas);
  await shelf.getByLabel("Background colour Red", { exact: true }).fill("200");
  await expect.poll(() => hasColour(canvas, [200, 0, 0])).toBe(true);
  await expect(canvas).toBeVisible();
  await expect.poll(() => canvasHash(canvas)).not.toBe(before);

  // A background image changes the picture again; its type is 2 (stretch) and ambient red is 40. The capture comes
  // before those edits: the preview is composed asynchronously, so a capture taken after them can already hold the new
  // picture and “it changed” could then never become true.
  const withColour = await canvasHash(canvas);
  await shelf.getByLabel("Background image", { exact: true }).fill("backdrop.png");
  await shelf.getByLabel("Background image type", { exact: true }).selectOption("2");
  await shelf.getByLabel("Ambient RGB Red", { exact: true }).fill("40");
  // The stretched image covers the background colour, so its absence is the draft's own composition being on the
  // canvas. Waiting for it settles the picture Apply and Save then see, instead of guessing at a delay.
  await expect.poll(() => hasColour(canvas, [200, 0, 0])).toBe(false);
  await expect.poll(() => canvasHash(canvas)).not.toBe(withColour);
  await expect(canvas).toBeVisible();

  await shelf.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.locator(".tkr-board-state")).toHaveText("Unsaved changes");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(page.locator(".tkr-board-state")).toHaveText("All changes saved");

  const stored = await readBoardFile(page, folder);
  expect(stored.ok).toBe(true);
  if (stored.ok) {
    expect(stored.value.properties.backgroundImage).toBe("backdrop.png");
    expect(stored.value.properties.backgroundDrawType).toBe(2);
    expect(stored.value.properties.backgroundColour.r).toBe(200);
    expect(stored.value.properties.ambient.r).toBe(40);
  }
  const saved = await canvasHash(canvas);

  // Reopen the board: the settings and the picture are the ones that were saved.
  await page.getByRole("button", { name: `Close ${BOARD}`, exact: true }).click();
  await expect(page.getByRole("tab", { name: BOARD, exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const boards = page.getByRole("treeitem", { name: /^Boards, folder/ });
  if (await boards.getAttribute("aria-expanded") !== "true") await boards.dblclick();
  await page.getByRole("treeitem", { name: /^settings\.brd/ }).dblclick();
  await expect(canvas).toBeVisible();
  const reopened = page.locator(".tkr-board-inspector:visible");
  await reopened.locator("summary", { hasText: "Board settings" }).click();
  await expect(reopened.getByLabel("Background image", { exact: true })).toHaveValue("backdrop.png");
  await expect(reopened.getByLabel("Background image type", { exact: true })).toHaveValue("2");
  await expect(reopened.getByLabel("Background colour Red", { exact: true })).toHaveValue("200");
  await expect(reopened.getByLabel("Ambient RGB Red", { exact: true })).toHaveValue("40");
  await expect.poll(() => canvasHash(canvas)).toBe(saved);
});
