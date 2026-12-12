import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { newProjectMainFile, writeMainFile } from "@tk-reawakened/core";

import { finishEditor, launchEditor } from "./editor-app.ts";

function mainBytes(gameTitle: string): Uint8Array {
  const written = writeMainFile({ ...newProjectMainFile(), gameTitle });
  if (!written.ok) throw new Error("the fixture main file did not serialize");
  return written.value;
}

/** Answer the next save windows with `path` (`null` cancels), and count the windows asked for and the refusals shown. */
async function chooseInSaveWindow(app: ElectronApplication, path: string | null): Promise<void> {
  await app.evaluate(({ dialog }, chosen) => {
    const log = globalThis as unknown as { asked?: number; refusals?: number };
    log.asked ??= 0;
    log.refusals ??= 0;
    dialog.showSaveDialog = (async () => {
      log.asked = (log.asked ?? 0) + 1;
      return { canceled: chosen === null, filePath: chosen ?? "" };
    }) as typeof dialog.showSaveDialog;
    dialog.showMessageBox = (async () => {
      log.refusals = (log.refusals ?? 0) + 1;
      return { response: 0, checkboxChecked: false };
    }) as typeof dialog.showMessageBox;
  }, path);
}

async function saveAs(page: Page): Promise<void> {
  await page.keyboard.press("Control+Shift+P");
  await page.keyboard.type("Save Active Document As");
  await page.keyboard.press("Enter");
}

test("outside changes are seen at once, and Save As stays inside the project", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-lifecycle-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  const gam = join(project, "Main", "game.gam");
  writeFileSync(gam, mainBytes("Before"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const title = page.getByLabel("Game title");
    await expect(title).toHaveValue("Before");

    // A document with nothing unsaved follows the file.
    writeFileSync(gam, mainBytes("Moved on"));
    await expect(title).toHaveValue("Moved on");
    await expect(page.locator(".tkr-settings-conflict")).toHaveCount(0);

    // Unsaved work is kept, the other version stays on disk, and the choice is offered.
    await title.fill("Mine");
    await page.getByLabel("Game title").press("Tab");
    writeFileSync(gam, mainBytes("Theirs"));
    await expect(page.locator(".tkr-settings-conflict")).toBeVisible();
    await expect(title).toHaveValue("Mine");
    expect(new Uint8Array(readFileSync(gam))).toEqual(mainBytes("Theirs"));

    // A cancelled save window writes nothing; a place outside the project is refused.
    await chooseInSaveWindow(app, null);
    await saveAs(page);
    // The next answer is set only once this window has been asked for, so each Save As gets its own.
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { asked: number }).asked)).toBe(1);
    expect(new Uint8Array(readFileSync(gam))).toEqual(mainBytes("Theirs"));
    const outside = join(base, "outside.gam");
    await chooseInSaveWindow(app, outside);
    await saveAs(page);
    await expect.poll(() => app.evaluate(() => (globalThis as unknown as { refusals: number }).refusals)).toBe(1);
    expect(existsSync(outside)).toBe(false);
    await expect(title).toHaveValue("Mine");

    // Inside the project the copy holds the unsaved work and the other program's file is left alone.
    const copy = join(project, "Main", "copy.gam");
    await chooseInSaveWindow(app, copy);
    await saveAs(page);
    await expect.poll(() => existsSync(copy)).toBe(true);
    await expect.poll(() => new Uint8Array(readFileSync(copy))).toEqual(mainBytes("Mine"));
    expect(new Uint8Array(readFileSync(gam))).toEqual(mainBytes("Theirs"));
    expect(errors).toEqual([]);
  } finally {
    await finishEditor(running, base);
  }
});
test("launching a .gam path opens its containing project without an OS association", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-game-launch-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  const gam = join(project, "Main", "game.gam");
  writeFileSync(gam, mainBytes("Opened from file"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"), gam);
    running = app;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(page.getByLabel("Game title")).toHaveValue("Opened from file");
    expect(errors).toEqual([]);
  } finally {
    await finishEditor(running, base);
  }
});
