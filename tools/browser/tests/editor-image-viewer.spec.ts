import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { encodeScenePng } from "@tk-reawakened/editor-model";
import { evaluateStoredRead } from "./support/stored-file.ts";

// Story 14.18 (T-83) in the real browser host, through the shipped editor page: a BMP, a PNG, a JPEG and an animated GIF
// open read-only in the image viewer and draw the engine's own decode at 1:1 and zoomed. What the canvas shows is read
// back from the canvas itself; the project file is read back from the chosen folder before and after, so "read-only"
// is proved against the bytes rather than promised.

const main = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
const bmp = readFileSync(new URL("../../../packages/core/test/fixtures/authored/bmp-rgb24.bmp", import.meta.url));
const gif = readFileSync(new URL("../../../packages/core/test/fixtures/authored/gif-anim89a.gif", import.meta.url));
const jpeg = readFileSync(new URL("../../../packages/editor-model/test/fixtures/jpeg-2x2.jpg", import.meta.url));

/** The PNG's own pixels, so the canvas can be compared with what the engine decoded rather than with a guess. */
const PNG_RGBA = new Uint8Array([
  255, 0, 255, 255, 10, 20, 30, 255, 40, 50, 60, 255,
  70, 80, 90, 255, 100, 110, 120, 255, 130, 140, 150, 255,
]);
const PNG = encodeScenePng({ w: 3, h: 2, rgba: PNG_RGBA });
/** A file with the PNG signature and nothing behind it: the decoder must report where it stopped, never draw. */
const BROKEN = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0);

interface ProofWindow extends Window {
  __tkrTestFolder?: FileSystemDirectoryHandle;
  showDirectoryPicker?: unknown;
}

/** The shipped editor page over a seeded origin-private project folder, opened as a person opens it. */
async function openWorkbench(page: Page): Promise<string> {
  const folderName = `TkrImage-${randomUUID()}`;
  const files = Object.fromEntries(Object.entries({
    "Main/example.gam": Buffer.from(main),
    "Bitmap/picture.png": Buffer.from(PNG),
    "Bitmap/picture.bmp": bmp,
    "Bitmap/photo.jpg": jpeg,
    "Bitmap/anim.gif": gif,
    "Bitmap/broken.png": Buffer.from(BROKEN),
  }).map(([path, bytes]) => [path, bytes.toString("base64")]));
  await page.addInitScript(async ({ inputs, name }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const [path, encoded] of Object.entries(inputs)) {
      let parent = root;
      const parts = path.split("/");
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
      const writable = await file.createWritable();
      const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
      await writable.write(bytes);
      await writable.close();
    }
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    (window as ProofWindow).__tkrTestFolder = root;
  }, { inputs: files, name: folderName });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  return folderName;
}

async function openBitmapFolder(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const folder = page.getByRole("treeitem", { name: /^Bitmap, folder/ });
  await expect(folder).toBeVisible();
  if ((await folder.getAttribute("aria-expanded")) !== "true") await folder.dblclick();
}

async function openImage(page: Page, name: string): Promise<void> {
  const row = page.getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}, read-only image viewer`) });
  await expect(row).toHaveAttribute("aria-label", /read-only image viewer/);
  await row.dblclick();
  await expect(page.locator(".tkr-image-viewer")).toBeVisible();
}

/** The viewer is a tab like any document, so its tab closes it. */
async function closeImage(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: `Close Bitmap/${name}`, exact: true }).click();
  await expect(page.locator(".tkr-image-viewer")).toHaveCount(0);
}

const viewer = (page: Page) => page.locator(".tkr-image-viewer");
const canvas = (page: Page) => viewer(page).locator("canvas.tkr-image-viewer-canvas");

async function canvasPixel(page: Page, x: number, y: number): Promise<number[]> {
  return canvas(page).evaluate((element, point) => {
    const context = (element as HTMLCanvasElement).getContext("2d")!;
    return Array.from(context.getImageData(point.x, point.y, 1, 1).data);
  }, { x, y });
}

async function readProjectFile(page: Page, path: string): Promise<number[]> {
  return evaluateStoredRead(page, async (file) => {
    let handle = (window as ProofWindow).__tkrTestFolder!;
    const parts = file.split("/");
    for (const part of parts.slice(0, -1)) handle = await handle.getDirectoryHandle(part);
    return Array.from(new Uint8Array(await (await (await handle.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer()));
  }, path);
}

test("the viewer draws BMP, PNG, JPEG and GIF at 1:1 and zoomed, keys a colour in the view only, and animates a GIF", async ({ page }) => {
  await openWorkbench(page);
  await openBitmapFolder(page);
  const pngBefore = await readProjectFile(page, "Bitmap/picture.png");

  await openImage(page, "picture.png");
  await expect(viewer(page).locator(".tkr-image-viewer-name")).toHaveText("picture.png");
  // It is a tab, not a dialog: the other documents stay reachable, and opening it again reuses the tab.
  const tab = page.getByRole("tab", { name: "Bitmap/picture.png", exact: true });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await openImage(page, "picture.png");
  await expect(tab).toHaveCount(1);
  await expect(viewer(page).locator(".tkr-image-viewer-dimensions")).toContainText("3 × 2 pixels");
  await expect(viewer(page).locator(".tkr-image-viewer-dimensions")).toContainText("zoom 1:1");
  await expect(canvas(page)).toHaveAttribute("data-zoom", "1");
  expect(await canvasPixel(page, 0, 0)).toEqual([255, 0, 255, 255]);
  expect(await canvasPixel(page, 1, 0)).toEqual([10, 20, 30, 255]);
  expect(await canvas(page).evaluate((element) => (element as HTMLCanvasElement).width)).toBe(3);
  // The stylesheet the viewer's rules live in was actually served: without it the overlay is unstyled and the
  // proof above still passes. The stage scrolls and the art carries the transparency checkerboard.
  const stage = viewer(page).locator(".tkr-image-viewer-stage");
  expect(await stage.evaluate((element) => getComputedStyle(element).overflow)).toBe("auto");
  await expect(canvas(page)).toHaveCSS("background-image", /repeating-conic-gradient/);

  // Zoomed: the canvas keeps the file's pixels and is displayed larger with hard edges.
  await viewer(page).getByRole("button", { name: "Zoom In", exact: true }).click();
  await expect(canvas(page)).toHaveAttribute("data-zoom", "2");
  await expect(viewer(page).locator(".tkr-image-viewer-dimensions")).toContainText("zoom 2:1");
  expect(await canvas(page).evaluate((element) => (element as HTMLCanvasElement).width)).toBe(3);
  expect(await canvasPixel(page, 2, 1)).toEqual([130, 140, 150, 255]);
  await expect.poll(async () => canvas(page).evaluate((element) => (element as HTMLCanvasElement).getBoundingClientRect().width)).toBe(6);

  // Fit picks the largest whole-pixel zoom that fits the measured stage, and never shrinks the picture below 1:1.
  await viewer(page).locator('[data-command="imageViewer.fitToWindow"]').click();
  await expect.poll(async () => Number(await canvas(page).getAttribute("data-zoom"))).toBeGreaterThanOrEqual(1);
  await expect(canvas(page)).toHaveAttribute("data-zoom", "16");
  await viewer(page).locator('[data-command="imageViewer.actualSize"]').click();
  await expect(canvas(page)).toHaveAttribute("data-zoom", "1");

  // A chosen colour key makes those pixels transparent in this view; it is not saved anywhere.
  await viewer(page).locator("#tkr-image-viewer-colour-key").fill("#ff00ff");
  await expect.poll(async () => (await canvasPixel(page, 0, 0))[3]).toBe(0);
  expect(await canvasPixel(page, 1, 0)).toEqual([10, 20, 30, 255]);
  await expect(viewer(page).locator(".tkr-image-viewer-key-note")).toContainText("in this view only");
  await viewer(page).locator('[data-command="imageViewer.clearColourKey"]').click();
  await expect.poll(async () => (await canvasPixel(page, 0, 0))[3]).toBe(255);
  expect(await readProjectFile(page, "Bitmap/picture.png")).toEqual(pngBefore);

  // The other three kinds open the same way.
  await closeImage(page, "picture.png");
  await openImage(page, "picture.bmp");
  await expect(viewer(page).locator(".tkr-image-viewer-dimensions")).toContainText("3 × 2 pixels");
  expect(await canvasPixel(page, 0, 0)).toEqual([100, 110, 120, 255]);
  await closeImage(page, "picture.bmp");

  await openImage(page, "photo.jpg");
  await expect(viewer(page).locator(".tkr-image-viewer-dimensions")).toContainText("2 × 2 pixels");
  await closeImage(page, "photo.jpg");

  // The animated GIF plays on the engine's tick, and its pages can also be stepped by command.
  const gifBefore = await readProjectFile(page, "Bitmap/anim.gif");
  await openImage(page, "anim.gif");
  await expect(canvas(page)).toHaveAttribute("data-kind", "animated");
  await expect(viewer(page).locator(".tkr-image-viewer-dimensions")).toContainText("frame 1 of 3");
  await expect(canvas(page)).toHaveAttribute("data-playing", "true");
  await page.waitForFunction(() => document.querySelector<HTMLCanvasElement>("canvas.tkr-image-viewer-canvas")?.dataset.frame !== "0");
  await viewer(page).locator('[data-command="imageViewer.nextFrame"]').click();
  await expect(canvas(page)).toHaveAttribute("data-playing", "false");
  const stepped = await canvas(page).getAttribute("data-frame");
  await viewer(page).locator('[data-command="imageViewer.previousFrame"]').click();
  await expect.poll(async () => canvas(page).getAttribute("data-frame")).not.toBe(stepped);
  expect(await readProjectFile(page, "Bitmap/anim.gif")).toEqual(gifBefore);
});

test("a file the viewer cannot show reports its name, its size and the decoder's reason, and draws nothing", async ({ page }) => {
  await openWorkbench(page);
  await openBitmapFolder(page);
  await openImage(page, "broken.png");
  const alert = viewer(page).locator('[role="alert"]');
  await expect(alert).toContainText("broken.png (10 bytes) cannot be shown");
  await expect(alert).toContainText("at byte");
  await expect(alert).toContainText("docs/spec/formats/images.md#the-shared-decode-contract");
  await expect(canvas(page)).toHaveCount(0);
});
