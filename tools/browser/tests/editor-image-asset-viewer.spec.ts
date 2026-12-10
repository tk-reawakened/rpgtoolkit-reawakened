import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { decodeGif, decodeTexture } from "@tk-reawakened/core";

// Story 14.18 (T-83) in the real browser workbench: a BMP, PNG, GIF and JPEG are opened from Files in the shipped editor
// page and drawn with the engine's shared decoder. The canvas pixels are read back and compared with `decodeTexture` for
// the same bytes; zoom, the colour-key view setting, the GIF clock, a refused file and unchanged bytes are proved through
// the page's own controls (docs/editor-features.md T-83, docs/spec/formats/images.md#the-shared-decode-contract).

const validMain = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));

/** A 2 × 2 straight-RGBA PNG: red, green / blue, transparent. */
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAE0lEQVR42mP4z8DwHwyBNIhgAAA/0gX7f+ZqKwAAAABJRU5ErkJggg==", "base64"));
/** A 1 × 1 baseline JPEG. */
const JPEG = Uint8Array.from(Buffer.from("/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==", "base64"));
const BMP = new Uint8Array(readFileSync(new URL("../../../packages/core/test/fixtures/authored/bmp-rgb24.bmp", import.meta.url)));
const GIF = new Uint8Array(readFileSync(new URL("../../../packages/core/test/fixtures/authored/gif-anim89a.gif", import.meta.url)));
const BMP_BROKEN = BMP.slice(0, 20);

interface ProofWindow extends Window {
  __imageFolder?: FileSystemDirectoryHandle;
  showDirectoryPicker?: unknown;
}

async function openWorkbench(page: Page): Promise<string> {
  const folderName = `TkrImages-${randomUUID()}`;
  const inputs = [
    { path: "Main/example.gam", bytes: validMain },
    { path: "Bitmap/sample.png", bytes: [...PNG] },
    { path: "Bitmap/sample.bmp", bytes: [...BMP] },
    { path: "Bitmap/sample.jpg", bytes: [...JPEG] },
    { path: "Bitmap/anim.gif", bytes: [...GIF] },
    { path: "Bitmap/broken.bmp", bytes: [...BMP_BROKEN] },
  ];
  await page.addInitScript(async ({ files, name }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const file of files) {
      let directory = root;
      const parts = file.path.split("/");
      for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part, { create: true });
      const handle = await directory.getFileHandle(parts.at(-1)!, { create: true });
      const stream = await handle.createWritable();
      await stream.write(new Uint8Array(file.bytes));
      await stream.close();
    }
    (window as ProofWindow).__imageFolder = root;
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
  }, { files: inputs, name: folderName });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  return folderName;
}

async function openImage(page: Page, path: string): Promise<void> {
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const folder = page.getByRole("treeitem", { name: /^Bitmap, folder/ });
  await expect(folder).toBeVisible();
  if ((await folder.getAttribute("aria-expanded")) !== "true") await folder.dblclick();
  const row = page.getByRole("treeitem", { name: new RegExp(`^${path.split("/").at(-1)!.replaceAll(".", "\\.")},`) });
  await expect(row).toHaveAttribute("aria-label", /read-only image viewer/);
  await row.dblclick();
  await expect(page.getByRole("tab", { name: new RegExp(`^${path.replaceAll(".", "\\.")}$`) })).toHaveAttribute("aria-selected", "true");
  await expect(editor(page)).toBeVisible();
}

const editor = (page: Page) => page.locator(".tkr-image-asset:visible");

/** The RGBA bytes the viewer's canvas actually holds, at `x, y` and `w × h` pages. */
async function canvasBytes(page: Page, x: number, y: number, w: number, h: number): Promise<number[]> {
  return editor(page).locator("canvas").evaluate((canvas, region) => {
    const context = (canvas as HTMLCanvasElement).getContext("2d");
    if (context === null) throw new Error("The viewer canvas has no 2d context");
    return Array.from(context.getImageData(region.x, region.y, region.w, region.h).data);
  }, { x, y, w, h });
}

async function fileBytes(page: Page, path: string): Promise<number[]> {
  return page.evaluate(async (file) => {
    let directory = (window as ProofWindow).__imageFolder;
    if (directory === undefined) throw new Error("The test project folder is not open");
    const parts = file.split("/");
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
    const handle = await directory.getFileHandle(parts.at(-1)!);
    return Array.from(new Uint8Array(await (await handle.getFile()).arrayBuffer()));
  }, path);
}

function decoded(bytes: Uint8Array, path: string): Uint8Array {
  const result = decodeTexture(bytes, path);
  if (!result.ok) throw new Error(result.error.message);
  return result.value.rgba;
}

test("a PNG, a BMP and a JPEG draw the decoder's own pixels, zoom and a colour key without changing the file", async ({ page }) => {
  await openWorkbench(page);

  await openImage(page, "Bitmap/sample.png");
  await expect(editor(page).locator(".tkr-image-asset-info")).toContainText("2 × 2 px · PNG · 76 bytes · 1×");
  expect(await canvasBytes(page, 0, 0, 2, 2)).toEqual(Array.from(decoded(PNG, "Bitmap/sample.png")));
  // The stylesheet the viewer needs is actually served: the stage scrolls and the canvas carries the checkerboard.
  expect(await editor(page).locator(".tkr-image-asset-stage").evaluate((element) => getComputedStyle(element).overflow)).toBe("auto");
  expect(await editor(page).locator(".tkr-image-asset-canvas").evaluate((element) => getComputedStyle(element).backgroundImage)).toContain("conic-gradient");

  await editor(page).getByRole("button", { name: "Zoom In" }).click();
  await expect(editor(page).locator(".tkr-image-asset-info")).toContainText("2×");
  expect(await editor(page).locator("canvas").getAttribute("width")).toBe("4");
  expect(await canvasBytes(page, 0, 0, 2, 2)).toEqual([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);

  await editor(page).getByRole("button", { name: "Actual Size" }).click();
  await editor(page).getByLabel("Colour key").evaluate((input) => {
    const control = input as HTMLInputElement;
    control.value = "#00ff00";
    control.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await editor(page).getByRole("button", { name: "Show colour key" }).click();
  await expect(editor(page).getByRole("button", { name: "Hide colour key" })).toBeVisible();
  const keyedGreen = await canvasBytes(page, 1, 0, 1, 1);
  expect(keyedGreen[3]).toBe(0);
  expect(await canvasBytes(page, 0, 0, 1, 1)).toEqual([255, 0, 0, 255]);
  expect(await fileBytes(page, "Bitmap/sample.png")).toEqual(Array.from(PNG));

  // Closing the tab discards the view setting; reopening starts at 1× with the key off.
  await page.getByRole("button", { name: "Close Bitmap/sample.png" }).click();
  await openImage(page, "Bitmap/sample.png");
  await expect(editor(page).locator(".tkr-image-asset-info")).toContainText("1×");
  await expect(editor(page).getByRole("button", { name: "Show colour key" })).toBeVisible();

  await openImage(page, "Bitmap/sample.bmp");
  const bmp = decodeTexture(BMP, "Bitmap/sample.bmp");
  if (!bmp.ok) throw new Error(bmp.error.message);
  expect(await editor(page).locator("canvas").getAttribute("width")).toBe(String(bmp.value.w));
  expect(await canvasBytes(page, 0, 0, bmp.value.w, bmp.value.h)).toEqual(Array.from(bmp.value.rgba));

  await openImage(page, "Bitmap/sample.jpg");
  const jpeg = decodeTexture(JPEG, "Bitmap/sample.jpg");
  if (!jpeg.ok) throw new Error(jpeg.error.message);
  expect(await canvasBytes(page, 0, 0, jpeg.value.w, jpeg.value.h)).toEqual(Array.from(jpeg.value.rgba));
});

test("an animated GIF advances on the first page's delay, pauses, and keeps its bytes", async ({ page }) => {
  await openWorkbench(page);
  const gif = decodeGif(GIF, "Bitmap/anim.gif");
  if (!gif.ok) throw new Error(gif.error.message);
  if (gif.value.frames.length < 2) throw new Error("The authored GIF must have more than one page");

  // Find a pixel that actually changes between the first two pages; every page is the logical screen's size.
  let changing = { x: 0, y: 0 };
  for (let y = 0; y < gif.value.h && changing.x === 0 && changing.y === 0; y += 1) {
    for (let x = 0; x < gif.value.w; x += 1) {
      const at = (y * gif.value.w + x) * 4;
      if (gif.value.frames[0]!.rgba[at] !== gif.value.frames[1]!.rgba[at] || gif.value.frames[0]!.rgba[at + 1] !== gif.value.frames[1]!.rgba[at + 1] || gif.value.frames[0]!.rgba[at + 2] !== gif.value.frames[1]!.rgba[at + 2]) {
        changing = { x, y };
        break;
      }
    }
  }

  await openImage(page, "Bitmap/anim.gif");
  await expect(editor(page).locator(".tkr-image-asset-info")).toContainText(new RegExp(`page \\d+ of ${gif.value.frames.length}`));
  const pause = editor(page).getByRole("button", { name: "Pause animation" });
  if (await pause.count()) await pause.click();
  await expect(editor(page).getByRole("button", { name: "Play animation" })).toBeVisible();
  const first = await canvasBytes(page, changing.x, changing.y, 1, 1);
  await editor(page).getByRole("button", { name: "Play animation" }).click();
  await expect.poll(async () => canvasBytes(page, changing.x, changing.y, 1, 1), { timeout: 5000, intervals: [50, 100, 200] }).not.toEqual(first);

  await editor(page).getByRole("button", { name: "Pause animation" }).click();
  await expect(editor(page).getByRole("button", { name: "Play animation" })).toBeVisible();
  const paused = await canvasBytes(page, changing.x, changing.y, 1, 1);
  await page.waitForTimeout(250);
  expect(await canvasBytes(page, changing.x, changing.y, 1, 1)).toEqual(paused);
  expect(await fileBytes(page, "Bitmap/anim.gif")).toEqual(Array.from(GIF));
});

test("a corrupt file reports its name, size and the decoder's reason and changes nothing", async ({ page }) => {
  await openWorkbench(page);
  await openImage(page, "Bitmap/broken.bmp");
  const failure = editor(page).locator(".tkr-image-asset-status");
  await expect(failure).toContainText("Bitmap/broken.bmp cannot be shown.");
  await expect(failure).toContainText(`The file is ${BMP_BROKEN.length} bytes.`);
  await expect(failure).toContainText("DIB header");
  expect(await editor(page).locator("canvas").count()).toBe(0);
  expect(await fileBytes(page, "Bitmap/broken.bmp")).toEqual(Array.from(BMP_BROKEN));
});

test("the asset picker shows a thumbnail for a selected image", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker;
  });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: /New project/ }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Image Picker Proof");
  await wizard.getByLabel("Empty first character").check();
  await wizard.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();

  // Put one picture in the new browser-storage project before the picker reads the folder.
  await page.evaluate(async (bytes) => {
    const projects = await (await navigator.storage.getDirectory()).getDirectoryHandle("tkr-editor-browser-projects");
    for await (const [, handle] of projects.entries()) {
      if (handle.kind !== "directory") continue;
      const directory = handle as FileSystemDirectoryHandle;
      try {
        await directory.getDirectoryHandle("Chrs");
      } catch {
        continue;
      }
      const pictures = await directory.getDirectoryHandle("Bitmap", { create: true });
      const file = await pictures.getFileHandle("avatar.png", { create: true });
      const stream = await file.createWritable();
      await stream.write(new Uint8Array(bytes));
      await stream.close();
      return;
    }
    throw new Error("The new project folder was not found");
  }, Array.from(PNG));

  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Chrs, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /start\.tem, character editor/ }).dblclick();
  const authoring = page.getByRole("region", { name: "Character authoring" });
  await authoring.getByRole("button", { name: /Choose profile bitmap/ }).click();
  const picker = page.getByRole("dialog", { name: "Choose the character's profile picture" });
  await picker.getByRole("option", { name: "avatar.png" }).click();
  const thumbnail = picker.locator(".tkr-picker-thumbnail");
  await expect(thumbnail).toBeVisible();
  expect(await thumbnail.getAttribute("width")).toBe("2");
  expect(await thumbnail.getAttribute("height")).toBe("2");
});
