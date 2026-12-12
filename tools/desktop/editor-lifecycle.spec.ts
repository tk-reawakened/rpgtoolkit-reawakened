import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { newProjectMainFile, writeMainFile } from "@tk-reawakened/core";

import { finishEditor, launchEditor } from "./editor-app.ts";

function mainBytes(gameTitle: string, projectPath = ""): Uint8Array {
  const written = writeMainFile({ ...newProjectMainFile(), gameTitle, projectPath });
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
// CDP DragData.files produces trusted Chromium file-drop events with real local paths; synthetic DOM drops are ignored.
async function dropPaths(page: Page, paths: readonly string[]): Promise<void> {
  await page.locator("#open-project").scrollIntoViewIfNeeded();
  const target = await page.locator("#open-project").boundingBox();
  if (target === null) throw new Error("Open Project drop target is not visible.");

  const cdp = await page.context().newCDPSession(page);
  try {
    const data = { items: [], files: [...paths], dragOperationsMask: 1 };
    const x = target.x + target.width / 2;
    const y = target.y + target.height / 2;
    for (const type of ["dragEnter", "dragOver", "drop"] as const) {
      await cdp.send("Input.dispatchDragEvent", { type, x, y, data });
    }
  } finally {
    await cdp.detach();
  }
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
  writeFileSync(join(project, "Main", "sibling.gam"), mainBytes("Wrong sibling"));
  const unreadable = join(project, "Assets", "unreadable");
  mkdirSync(unreadable, { recursive: true });
  writeFileSync(join(unreadable, "file.bin"), "not a project main");
  if (process.platform === "linux") chmodSync(unreadable, 0);
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"), gam);
    running = app;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(page.getByLabel("Game title")).toHaveValue("Opened from file");
    expect(errors).toEqual([]);
  } finally {
    try { chmodSync(unreadable, 0o755); } catch { /* The folder may not exist if setup failed. */ }
    await finishEditor(running, base);
  }
});

test("launching a .gam path validates its declared Toolkit project folder", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-toolkit-launch-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(project, "Game", "demo", "Boards"), { recursive: true });
  const gam = join(project, "Main", "start.gam");
  writeFileSync(gam, mainBytes("Toolkit layout", "demo"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"), gam);
    running = app;
    await expect(page.getByLabel("Game title")).toHaveValue("Toolkit layout");
  } finally {
    await finishEditor(running, base);
  }
});

test("trusted folder drops let the creator choose a game", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-folder-drop-")));
  const folder = join(base, "folder");
  mkdirSync(join(folder, "Main"), { recursive: true });
  writeFileSync(join(folder, "Main", "one.gam"), mainBytes("Folder first"));
  writeFileSync(join(folder, "Main", "two.gam"), mainBytes("Folder choice"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(null, join(base, "user-data"));
    running = app;
    await dropPaths(page, [folder]);
    await expect(page.getByRole("button", { name: "Open selected game" })).toBeVisible();
    await page.locator("#project-game").selectOption("Main/two.gam");
    await page.getByRole("button", { name: "Open selected game" }).click();
    await expect(page.getByLabel("Game title")).toHaveValue("Folder choice");
  } finally {
    await finishEditor(running, base);
  }
});

test("trusted .gam drops open the exact game and reject multiple paths", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-game-drop-")));
  const direct = join(base, "direct");
  mkdirSync(join(direct, "Main"), { recursive: true });
  const selectedMain = join(direct, "Main", "selected.gam");
  const siblingMain = join(direct, "Main", "sibling.gam");
  writeFileSync(selectedMain, mainBytes("Dropped exact game"));
  writeFileSync(siblingMain, mainBytes("Wrong sibling"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(null, join(base, "user-data"));
    running = app;
    await dropPaths(page, [selectedMain, siblingMain]);
    await expect(page.locator("#host-status")).toContainText("Drop exactly one project folder or one .gam file.");
    await dropPaths(page, [selectedMain]);
    await expect(page.getByLabel("Game title")).toHaveValue("Dropped exact game");
  } finally {
    await finishEditor(running, base);
  }
});

test("Finder open-file recreates a window that was closed while the app stayed open", async () => {
  test.skip(process.platform !== "darwin", "macOS keeps the app running after its last window closes.");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-open-file-")));
  const project = join(base, "project");
  const candidate = join(base, "candidate");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(candidate, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "current.gam"), mainBytes("current"));
  const candidateMain = join(candidate, "Main", "candidate.gam");
  writeFileSync(candidateMain, mainBytes("opened from Finder"));
  let running: ElectronApplication | null = null;
  try {
    const { app } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    await expect.poll(() => app.windows().length).toBe(0);
    await app.evaluate(({ app }, path) => {
      app.emit("open-file", { preventDefault: () => {} }, path);
    }, candidateMain);
    await expect.poll(() => app.windows().length).toBe(1);
    const reopened = app.windows()[0]!;
    await expect(reopened.getByLabel("Game title")).toHaveValue("opened from Finder");
  } finally {
    await finishEditor(running, base);
  }
});

test("a linked project root is rejected without losing the current project's file authority", async () => {
  test.skip(process.platform === "win32", "Windows symlink creation is not guaranteed in CI.");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-linked-entry-")));
  const project = join(base, "project");
  const linked = join(base, "linked-project");
  mkdirSync(join(project, "Main"), { recursive: true });
  const currentMain = join(project, "Main", "current.gam");
  writeFileSync(currentMain, mainBytes("current"));
  symlinkSync(project, linked, "dir");
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const title = page.getByLabel("Game title");
    await title.fill("still here");
    await title.press("Tab");
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, linked);
    await page.keyboard.press("Control+Shift+P");
    await page.keyboard.type("Open Project Folder");
    await page.keyboard.press("Enter");
    await expect(page.locator("#host-status")).toContainText("link");
    await expect(title).toHaveValue("still here");
    await page.locator(".tkr-workbench-save").click();
    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
    expect(new Uint8Array(readFileSync(currentMain))).toEqual(mainBytes("still here"));
  } finally {
    await finishEditor(running, base);
  }
});
test("picker and game-choice cancellation preserve an unapplied field draft", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-entry-cancel-")));
  const project = join(base, "project");
  const candidate = join(base, "candidate");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(candidate, "Main"), { recursive: true });
  const currentMain = join(project, "Main", "current.gam");
  writeFileSync(currentMain, mainBytes("current"));
  writeFileSync(join(candidate, "Main", "one.gam"), mainBytes("one"));
  writeFileSync(join(candidate, "Main", "two.gam"), mainBytes("two"));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const title = page.getByLabel("Game title");
    await title.fill("Draft kept");
    const openProject = async (): Promise<void> => {
      await page.getByRole("button", { name: "Command palette" }).click();
      await page.keyboard.type("Open Project");
      await page.keyboard.press("Enter");
    };

    await app.evaluate(({ dialog }) => {
      dialog.showOpenDialog = (async () => ({ canceled: true, filePaths: [] })) as typeof dialog.showOpenDialog;
    });
    await openProject();
    await expect(title).toHaveValue("Draft kept");

    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, candidate);
    await openProject();
    await expect(page.locator("#project-game")).toBeVisible();
    await page.locator("#cancel-game-choice").click();
    await expect(page.locator("#host-status")).toContainText("cancelled");
    await expect(title).toHaveValue("Draft kept");

    await title.press("Tab");
    await page.locator(".tkr-workbench-save").click();
    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
    expect(new Uint8Array(readFileSync(currentMain))).toEqual(mainBytes("Draft kept"));
  } finally {
    await finishEditor(running, base);
  }
});

