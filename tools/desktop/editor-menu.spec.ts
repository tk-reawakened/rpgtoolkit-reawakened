import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { BinaryReader, newProjectMainFile, readMainFile, writeMainFile } from "@tk-reawakened/core";
import { buildNewBoard, createBoardDocument, createDocumentIdentity } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";

import { finishEditor, launchEditor } from "./editor-app.ts";
import { expectSaved } from "../browser/tests/support/document-state.ts";

function bytes(gameTitle = "Menu proof", projectPath = ""): Uint8Array {
  const written = writeMainFile({ ...newProjectMainFile(), gameTitle, projectPath });
  if (!written.ok) throw new Error("the fixture main file did not serialize");
  return written.value;
}
async function clickNativeMenuItem(app: ElectronApplication, itemId: string): Promise<void> {
  await app.evaluate(({ BrowserWindow, Menu }, id) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(id);
    const window = BrowserWindow.getFocusedWindow();
    if (item?.click === undefined || window === null) throw new Error(`The native menu item ${id} is not installed`);
    item.click(item, window, { preventDefault() {} });
  }, itemId);
}
async function clickNativeCommand(app: ElectronApplication, id: string): Promise<void> {
  await clickNativeMenuItem(app, `tkr:command:${id}`);
}
async function pressLinuxNativeKey(app: ElectronApplication, key: string): Promise<void> {
  if (process.platform !== "linux") throw new Error("X11 native key injection is available only on Linux.");
  const windowId = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getFocusedWindow();
    if (window === null) throw new Error("The editor window is not focused before native key injection.");
    window.focus();
    return window.getNativeWindowHandle().readUInt32LE(0).toString(10);
  });
  execFileSync("xdotool", ["windowfocus", "--sync", windowId]);
  execFileSync("xdotool", ["key", "--clearmodifiers", key]);
}
async function clickNativeCommandAndRecordRevision(
  app: ElectronApplication,
  id: string,
): Promise<{ readonly enabled: boolean; readonly revision: number | null }> {
  return app.evaluate(({ BrowserWindow, Menu }, commandId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(`tkr:command:${commandId}`);
    const window = BrowserWindow.getFocusedWindow();
    if (item?.click === undefined || window === null) throw new Error(`The native menu item ${commandId} is not installed.`);
    const originalSend = window.webContents.send;
    let revision: number | null = null;
    window.webContents.send = function (channel, ...args) {
      if (channel === "tkr-native-menu:command" && typeof args[0] === "object" && args[0] !== null) {
        const invocation = args[0] as { readonly revision?: unknown };
        if (typeof invocation.revision === "number") revision = invocation.revision;
      }
      return originalSend.call(this, channel, ...args);
    };
    try {
      item.click(item, window, { preventDefault() {} });
      return { enabled: item.enabled, revision };
    } finally {
      window.webContents.send = originalSend;
    }
  }, id);
}

// Holds the renderer's menu publications in the main process, so the visible menu stays on an older revision while
// the renderer has already published a newer one. A click in that window is what a person makes when the menu is
// rebuilt just after they open it (#5073).
async function holdNativeMenuPublications(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const channel = "tkr-native-menu:publish";
    const state = globalThis as typeof globalThis & {
      heldMenuListeners?: ((...args: unknown[]) => void)[];
      heldMenuPublications?: unknown[][];
      heldMenuListener?: (...args: unknown[]) => void;
    };
    if (state.heldMenuListener !== undefined) throw new Error("Native menu publications are already held.");
    const listeners = ipcMain.listeners(channel) as ((...args: unknown[]) => void)[];
    state.heldMenuListeners = listeners;
    state.heldMenuPublications = [];
    for (const listener of listeners) ipcMain.removeListener(channel, listener);
    state.heldMenuListener = (...args: unknown[]) => { state.heldMenuPublications?.push(args); };
    ipcMain.on(channel, state.heldMenuListener);
  });
}
async function heldNativeMenuPublicationCount(app: ElectronApplication): Promise<number> {
  return app.evaluate(() => (globalThis as typeof globalThis & { heldMenuPublications?: unknown[][] }).heldMenuPublications?.length ?? 0);
}
async function releaseNativeMenuPublications(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ ipcMain }) => {
    const channel = "tkr-native-menu:publish";
    const state = globalThis as typeof globalThis & {
      heldMenuListeners?: ((...args: unknown[]) => void)[];
      heldMenuPublications?: unknown[][];
      heldMenuListener?: (...args: unknown[]) => void;
    };
    if (state.heldMenuListener === undefined) return;
    ipcMain.removeListener(channel, state.heldMenuListener);
    const listeners = state.heldMenuListeners ?? [];
    for (const listener of listeners) ipcMain.on(channel, listener);
    for (const args of state.heldMenuPublications ?? []) for (const listener of listeners) listener(...args);
    delete state.heldMenuListener;
    delete state.heldMenuListeners;
    delete state.heldMenuPublications;
  });
}

test("Electron test cleanup preserves the assertion failure and still reports cleanup-only failures", async () => {
  const primary = new Error("the product assertion failed");
  const cleanup = new Error("temporary directory could not be removed");
  const log: string[] = [];
  const originalError = console.error;
  console.error = (...values: unknown[]) => { log.push(values.map(String).join(" ")); };
  let observed: unknown;
  try {
    try {
      throw primary;
    } finally {
      await finishEditor(null, "unused-cleanup-path", primary, () => { throw cleanup; });
    }
  } catch (error) {
    observed = error;
  } finally {
    console.error = originalError;
  }
  assert.equal(observed, primary, "a teardown error must not replace the assertion");
  assert.ok(log.some((line) => line.includes("Secondary cleanup failure") && line.includes("cleanup did not complete")));

  let cleanupOnlyFailure: unknown;
  try {
    await finishEditor(null, "unused-cleanup-path", undefined, () => { throw cleanup; });
  } catch (error) {
    cleanupOnlyFailure = error;
  }
  assert.ok(cleanupOnlyFailure instanceof Error);
  assert.equal(cleanupOnlyFailure.message, "Electron cleanup did not complete normally (failed).");
  assert.equal(cleanupOnlyFailure.cause, cleanup);
});

test("native application menu follows the command registry and saves through the shared workbench", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-menu-")));
  const project = join(base, "project");
  const openedProject = join(base, "menu-opened-project");
  const choiceProject = join(base, "menu-game-choice-project");
  const userData = join(base, "user-data");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(openedProject, "Main"), { recursive: true });
  mkdirSync(join(choiceProject, "Main"), { recursive: true });
  mkdirSync(join(choiceProject, "Extra", "Main"), { recursive: true });
  const gamePath = join(project, "Main", "game.gam");
  writeFileSync(gamePath, bytes());
  writeFileSync(join(openedProject, "Main", "game.gam"), bytes("Opened from native menu", "Game/Example"));
  mkdirSync(join(openedProject, "Game", "Example", "Boards"), { recursive: true });
  const board = buildNewBoard({ name: "selection", coordSystem: "2d", pixelCoordinates: false, width: 2, height: 2, layers: 1, backgroundImage: "", template: null });
  if (!board.ok) throw new Error(board.message);
  const boardPath = "Game/Example/Boards/selection.brd";
  const memoryPlatform = createMemoryPlatformServices({ files: { [boardPath]: board.bytes } });
  const openedBoard = createBoardDocument(memoryPlatform.fs, createDocumentIdentity("native-menu-test", boardPath), board.bytes);
  if (!openedBoard.ok) throw new Error(JSON.stringify(openedBoard.error));
  const seeded = await openedBoard.document.apply({
    type: "set-tiles",
    gesture: "draw",
    cells: [{ layer: 0, x: 0, y: 0, tile: "village.tst1" }],
  });
  if (!seeded.ok) throw new Error(JSON.stringify(seeded.rejection));
  writeFileSync(join(openedProject, boardPath), openedBoard.document.serialize());
  writeFileSync(join(choiceProject, "Main", "game.gam"), bytes("First game choice"));
  writeFileSync(join(choiceProject, "Extra", "Main", "game.gam"), bytes("Second game choice"));
  let running: ElectronApplication | null = null;
  let primaryFailure: unknown;
  try {
    const launched = await launchEditor(null, userData);
    running = launched.app;
    const { app, page } = launched;
    const title = page.getByLabel("Game title");

    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.openProject")?.enabled ?? false)).toBe(true);
    const startupMenuIds = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.items.flatMap((item) => item.submenu?.items.map((child) => child.id) ?? []) ?? []);
    expect(startupMenuIds).toContain("tkr:command:file.openProject");
    expect(startupMenuIds).not.toContain("tkr:command:file.save");
    if (process.platform === "darwin") {
      expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById("tkr:app:settings")?.enabled ?? false)).toBe(false);
    }
    await app.evaluate(({ dialog }, folder) => {
      const state = globalThis as {
        menuStartupOpenOriginal?: typeof dialog.showOpenDialog;
        menuStartupOpenCalls?: number;
        menuStartupOpenResolve?: (result: Awaited<ReturnType<typeof dialog.showOpenDialog>>) => void;
      };
      state.menuStartupOpenCalls = 0;
      state.menuStartupOpenOriginal = dialog.showOpenDialog;
      dialog.showOpenDialog = () => new Promise((resolve) => {
        state.menuStartupOpenCalls = (state.menuStartupOpenCalls ?? 0) + 1;
        state.menuStartupOpenResolve = resolve;
      });
    }, project);
    await page.evaluate(() => {
      const api = (window as Window & {
        tkrNativeMenu?: { onCommand(listener: (command: { readonly id: string; readonly revision: number }) => void): () => void };
      }).tkrNativeMenu;
      if (api === undefined) throw new Error("The native menu bridge was not exposed in the editor page.");
      const state = globalThis as typeof globalThis & { menuStartupCommands?: { id: string; revision: number }[] };
      state.menuStartupCommands = [];
      api.onCommand((command) => state.menuStartupCommands?.push(command));
    });
    try {
      await clickNativeCommand(app, "file.openProject");
      await expect.poll(() => page.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuStartupCommands?: { id: string; revision: number }[] };
        return state.menuStartupCommands ?? [];
      })).toEqual([{ id: "file.openProject", revision: 0 }]);
      await expect.poll(() => app.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuStartupOpenCalls?: number };
        return state.menuStartupOpenCalls ?? 0;
      })).toBe(1);
      await app.evaluate(({ dialog }, folder) => {
        const state = globalThis as typeof globalThis & {
          menuStartupOpenResolve?: (result: Awaited<ReturnType<typeof dialog.showOpenDialog>>) => void;
        };
        const resolve = state.menuStartupOpenResolve;
        delete state.menuStartupOpenResolve;
        resolve?.({ canceled: false, filePaths: [folder] });
      }, project);
      await expect(title).toHaveValue("Menu proof");
      await expect.poll(() => app.evaluate(({ Menu }) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById("tkr:command:game.openSelected");
        return item === undefined || item === null ? null : item.enabled;
      })).toBe(false);
    } finally {
      await app.evaluate(({ dialog }) => {
        const state = globalThis as typeof globalThis & {
          menuStartupOpenOriginal?: typeof dialog.showOpenDialog;
          menuStartupOpenResolve?: (result: Awaited<ReturnType<typeof dialog.showOpenDialog>>) => void;
        };
        state.menuStartupOpenResolve?.({ canceled: true, filePaths: [] });
        if (state.menuStartupOpenOriginal !== undefined) dialog.showOpenDialog = state.menuStartupOpenOriginal;
        delete state.menuStartupOpenOriginal;
        delete state.menuStartupOpenResolve;
      });
    }

    await expect(page.locator(".tkr-app-menu-button")).toHaveCount(0);
    await expect.poll(() => app.evaluate(({ Menu }) => {
      const menu = Menu.getApplicationMenu();
      const file = menu?.items.find((item) => item.label === "File");
      const ids = menu?.items.flatMap((item) => item.submenu?.items.map((child) => child.id) ?? []) ?? [];
      return {
        categories: menu?.items.map((item) => item.label) ?? [],
        file: file?.submenu?.items.map((item) => item.label) ?? [],
        commandIds: ids,
      };
    })).toMatchObject({
      categories: expect.arrayContaining(["File", "Edit", "Selection", "View", "Go", "Run", "Help"]),
      file: expect.arrayContaining(["Open Project Folder…", "Save (Ctrl+S)", "Close Tab (Ctrl+W)"]),
      commandIds: expect.arrayContaining(["tkr:command:file.openProject", "tkr:command:file.save"]),
    });
    const commands = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.flatMap((item) => item.submenu?.items.map((child) => child.id) ?? []) ?? []);
    expect(commands).not.toContain("tkr:command:file.associationGuide");
    expect(commands).not.toContain("tkr:command:file.cancelProjectOpen");
    const openProjectAccelerator = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.openProject")?.accelerator ?? null);
    expect(openProjectAccelerator).toBe("CommandOrControl+O");

    const platformChrome = await app.evaluate(({ Menu }) => {
      const items = Menu.getApplicationMenu()?.items ?? [];
      const all = items.flatMap((item) => item.submenu?.items ?? []);
      const application = items.find((item) => item.submenu?.items.some((child) => child.label === "Settings…"));
      const settings = application?.submenu?.items.find((item) => item.label === "Settings…");
      const window = items.find((item) => item.label === "Window");
      const edit = items.find((item) => item.label === "Edit");
      return {
        settings: settings?.label ?? null,
        settingsAccelerator: settings?.accelerator ?? null,
        windowLabels: window?.submenu?.items.map((item) => item.label) ?? [],
        fileLabels: items.find((item) => item.label === "File")?.submenu?.items.map((item) => item.label) ?? [],
        editLabels: edit?.submenu?.items.map((item) => item.label) ?? [],
        reload: all.some((item) => /reload/i.test(item.label)),
        closeWindow: all.some((item) => item.role === "close" || item.accelerator === "CommandOrControl+W"),
      };
    });
    expect(platformChrome.editLabels).toEqual(expect.arrayContaining(["Cut", "Copy", "Paste", "Select All"]));
    expect(platformChrome.reload).toBe(false);
    expect(platformChrome.closeWindow).toBe(false);
    const quitAccelerator = await app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.items.flatMap((menu) => menu.submenu?.items ?? []).find((item) => item.id === "tkr:command:app.quit")?.accelerator ?? null);
    expect(quitAccelerator).toBe("CommandOrControl+Q");
    if (process.platform !== "darwin") expect(platformChrome.fileLabels).toContain("Quit");

    await title.fill("Unsaved before quit");
    await title.press("Tab");
    await app.evaluate(({ dialog }) => {
      const state = globalThis as {
        menuQuitPrompts?: number;
        menuQuitDialogOriginal?: typeof dialog.showMessageBoxSync;
      };
      state.menuQuitPrompts = 0;
      state.menuQuitDialogOriginal = dialog.showMessageBoxSync;
      dialog.showMessageBoxSync = () => {
        state.menuQuitPrompts = (state.menuQuitPrompts ?? 0) + 1;
        return 0;
      };
    });
    await clickNativeMenuItem(app, "tkr:command:app.quit");
    await expect.poll(() => app.evaluate(() => {
      const state = globalThis as typeof globalThis & { menuQuitPrompts?: number };
      return state.menuQuitPrompts;
    })).toBe(1);
    await expect(title).toHaveValue("Unsaved before quit");
    await app.evaluate(({ dialog }) => {
      const state = globalThis as { menuQuitDialogOriginal?: typeof dialog.showMessageBoxSync };
      if (state.menuQuitDialogOriginal !== undefined) dialog.showMessageBoxSync = state.menuQuitDialogOriginal;
      delete state.menuQuitDialogOriginal;
    });

    if (process.platform === "darwin") {
      expect(platformChrome.settings).toBe("Settings…");
      expect(platformChrome.settingsAccelerator).toBe("Command+,");
      expect(platformChrome.windowLabels).toEqual(expect.arrayContaining(["Minimize", "Zoom", "Bring All to Front"]));
    }

    const previousClipboard = await app.evaluate(({ clipboard }) => clipboard.readText());

    try {
      await title.fill("Clipboard round trip");
      await title.selectText();
      await clickNativeMenuItem(app, "tkr:text:copy");
      await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe("Clipboard round trip");
      await title.fill("");
      await clickNativeMenuItem(app, "tkr:text:paste");
      await expect(title).toHaveValue("Clipboard round trip");
    } finally {
      await app.evaluate(({ clipboard }, text) => clipboard.writeText(text), previousClipboard);
    }

    await title.fill("Saved from native menu");

    await page.getByLabel("Game title").press("Tab");
    await expect(page.locator(".tkr-workbench-save")).toBeEnabled();
    await expect.poll(() => app.evaluate(({ Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.save");
      return item?.enabled ?? false;
    })).toBe(true);
    // An unrelated control changes while the menu the person sees is still the published one: Save must still save.
    await holdNativeMenuPublications(app);
    try {
      await page.evaluate(() => {
        const editor = document.querySelector<HTMLElement>(".tkr-editor-slot[data-active-editor-pane='true'] [data-tkr-editor]");
        // The game editor's "About this file" disclosure is adapted to an editor command from its accessible name.
        const control = Array.from(editor?.querySelectorAll<HTMLElement>("summary:not([data-command])") ?? [])
          .find((summary) => summary.offsetParent !== null);
        if (control === undefined) throw new Error("The game editor shows no adapted disclosure to rename.");
        control.setAttribute("aria-label", `${control.getAttribute("aria-label") ?? control.textContent ?? ""} (renamed for #5073)`);
      });
      await expect.poll(() => heldNativeMenuPublicationCount(app)).toBeGreaterThan(0);
      await clickNativeCommand(app, "file.save");
      await expectSaved(page);
    } finally {
      await releaseNativeMenuPublications(app);
    }
    const readback = readMainFile(new BinaryReader(new Uint8Array(readFileSync(gamePath)), gamePath));
    assert.equal(readback.ok, true);
    if (readback.ok) expect(readback.value.gameTitle).toBe("Saved from native menu");
    await page.reload();

    await expect(title).toHaveValue("Saved from native menu");
    await title.fill("Saved after renderer reload");
    await title.press("Tab");
    await expect(page.locator(".tkr-workbench-save")).toBeEnabled();
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.save")?.enabled ?? false)).toBe(true);
    await expect(page.locator(".tkr-settings-save[data-editor-save]")).toHaveCount(1);
    // The registered file.save action calls this real control's click(); count those calls before reading the saved bytes.
    await page.evaluate(() => {
      const state = window as Window & {
        __tkrSaveShortcutClicks?: number;
        __tkrSaveShortcutOriginalClick?: typeof HTMLElement.prototype.click;
        __tkrSaveShortcutPatchedClick?: typeof HTMLElement.prototype.click;
      };
      const originalClick = HTMLElement.prototype.click;
      const patchedClick: typeof HTMLElement.prototype.click = function (this: HTMLElement): void {
        if (this.matches(".tkr-settings-save[data-editor-save]")) {
          state.__tkrSaveShortcutClicks = (state.__tkrSaveShortcutClicks ?? 0) + 1;
        }
        originalClick.call(this);
      };
      state.__tkrSaveShortcutClicks = 0;
      state.__tkrSaveShortcutOriginalClick = originalClick;
      state.__tkrSaveShortcutPatchedClick = patchedClick;
      HTMLElement.prototype.click = patchedClick;
    });
    try {
      await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
      await expectSaved(page);
      const saveClicks = await page.evaluate(() => (window as Window & { __tkrSaveShortcutClicks?: number }).__tkrSaveShortcutClicks ?? 0);
      expect(saveClicks).toBe(1);
    } finally {
      await page.evaluate(() => {
        const state = window as Window & {
          __tkrSaveShortcutClicks?: number;
          __tkrSaveShortcutOriginalClick?: typeof HTMLElement.prototype.click;
          __tkrSaveShortcutPatchedClick?: typeof HTMLElement.prototype.click;
        };
        if (state.__tkrSaveShortcutOriginalClick !== undefined) {
          HTMLElement.prototype.click = state.__tkrSaveShortcutOriginalClick;
        }
        delete state.__tkrSaveShortcutOriginalClick;
        delete state.__tkrSaveShortcutPatchedClick;
        delete state.__tkrSaveShortcutClicks;
      });
    }
    const shortcutReadback = readMainFile(new BinaryReader(new Uint8Array(readFileSync(gamePath)), gamePath));
    assert.equal(shortcutReadback.ok, true);
    if (shortcutReadback.ok) expect(shortcutReadback.value.gameTitle).toBe("Saved after renderer reload");
    await expect(page.locator(".tkr-app-menu-button")).toHaveCount(0);

    await clickNativeCommand(app, "browser.splitView");
    const editorPanes = page.locator(".tkr-editor-pane:not(.tkr-run-pane)");
    const primarySlot = page.locator(".tkr-editor-slot-primary");
    const splitSlot = page.locator(".tkr-editor-slot-split");
    const primaryPane = primarySlot.locator(".tkr-editor-pane:not(.tkr-run-pane)");
    const splitPane = splitSlot.locator(".tkr-editor-pane:not(.tkr-run-pane)");
    const primaryTitle = primarySlot.getByLabel("Game title");
    const splitTitle = splitSlot.getByLabel("Game title");
    const splitRegion = page.getByRole("region", { name: "Second editor pane" });
    await expect(editorPanes).toHaveCount(2);
    await expect(primaryPane).toHaveCount(1);
    await expect(splitPane).toHaveCount(1);
    await expect(primaryTitle).toHaveCount(1);
    await expect(splitTitle).toHaveCount(1);
    const originalPrimaryTitle = await primaryTitle.inputValue();
    await primaryTitle.focus();
    await expect(primaryTitle).toBeFocused();
    await app.evaluate(({ BrowserWindow, Menu }) => {
      const item = Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.close");
      const window = BrowserWindow.getFocusedWindow();
      if (item?.click === undefined || window === null) throw new Error("The native Close item is not installed.");
      const click = item.click;
      const state = globalThis as typeof globalThis & {
        menuDelayedClose?: () => void;
        menuDelayedCloseCallback?: typeof click;
      };
      state.menuDelayedCloseCallback = click;
      state.menuDelayedClose = () => click(item, window, { preventDefault() {} });
    });
    await splitTitle.focus();
    await expect(splitTitle).toBeFocused();
    await expect.poll(() => app.evaluate(({ Menu }) => {
      const state = globalThis as typeof globalThis & { menuDelayedCloseCallback?: unknown };
      const current = Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.close")?.click;
      return current !== undefined && current !== state.menuDelayedCloseCallback;
    })).toBe(true);

    await page.evaluate(() => {
      const api = (window as Window & {
        tkrNativeMenu?: { onCommand(listener: (command: { readonly id: string; readonly revision: number }) => void): () => void };
      }).tkrNativeMenu;
      if (api === undefined) throw new Error("The native menu bridge was not exposed.");
      const state = globalThis as typeof globalThis & {
        menuDelayedCommandCounts?: { close: number; openProject: number };
        menuDelayedCommandUnsubscribe?: () => void;
      };
      state.menuDelayedCommandCounts = { close: 0, openProject: 0 };
      state.menuDelayedCommandUnsubscribe = api.onCommand(({ id }) => {
        if (id === "file.close") state.menuDelayedCommandCounts!.close += 1;
        if (id === "file.openProject") state.menuDelayedCommandCounts!.openProject += 1;
      });
    });
    await app.evaluate(({ dialog }) => {
      const state = globalThis as typeof globalThis & {
        menuDelayedOpenOriginal?: typeof dialog.showOpenDialog;
        menuDelayedOpenCalls?: number;
      };
      state.menuDelayedOpenCalls = 0;
      state.menuDelayedOpenOriginal = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        state.menuDelayedOpenCalls = (state.menuDelayedOpenCalls ?? 0) + 1;
        return { canceled: true, filePaths: [] };
      };
    });
    try {
      await app.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuDelayedClose?: () => void };
        const close = state.menuDelayedClose;
        if (close === undefined) throw new Error("The delayed native Close callback was not captured.");
        close();
      });
      await clickNativeCommand(app, "file.openProject");
      await expect.poll(() => page.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuDelayedCommandCounts?: { close: number; openProject: number } };
        return state.menuDelayedCommandCounts?.openProject ?? 0;
      })).toBe(1);
      await expect.poll(() => app.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuDelayedOpenCalls?: number };
        return state.menuDelayedOpenCalls ?? 0;
      })).toBe(1);
      expect(await page.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuDelayedCommandCounts?: { close: number; openProject: number } };
        return state.menuDelayedCommandCounts ?? null;
      })).toEqual({ close: 0, openProject: 1 });
      await expect(editorPanes).toHaveCount(2);
      await splitTitle.focus();
      await expect(splitTitle).toBeFocused();
      await clickNativeCommand(app, "file.close");
      await expect.poll(() => page.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuDelayedCommandCounts?: { close: number; openProject: number } };
        return state.menuDelayedCommandCounts?.close ?? 0;
      })).toBe(1);
      await expect(primaryPane).toHaveCount(1);
      await expect(primaryTitle).toHaveValue(originalPrimaryTitle);
      await expect(splitRegion).toHaveCount(0);
      await expect(splitSlot).toHaveCount(0);
      await expect(splitPane).toHaveCount(0);
    } finally {
      await page.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuDelayedCommandUnsubscribe?: () => void };
        state.menuDelayedCommandUnsubscribe?.();
        delete state.menuDelayedCommandUnsubscribe;
      });
      await app.evaluate(({ dialog }) => {
        const state = globalThis as typeof globalThis & { menuDelayedOpenOriginal?: typeof dialog.showOpenDialog };
        if (state.menuDelayedOpenOriginal !== undefined) dialog.showOpenDialog = state.menuDelayedOpenOriginal;
        delete state.menuDelayedOpenOriginal;
      });
    }

    await title.fill("Unsaved before project switch");

    await title.press("Tab");
    await app.evaluate(({ dialog }, folder) => {
      const state = globalThis as {
        menuSwitchOpenCalls?: number;
        menuSwitchOpenDialogOriginal?: typeof dialog.showOpenDialog;
      };
      state.menuSwitchOpenCalls = 0;
      state.menuSwitchOpenDialogOriginal = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        state.menuSwitchOpenCalls = (state.menuSwitchOpenCalls ?? 0) + 1;
        return state.menuSwitchOpenCalls === 1
          ? { canceled: false, filePaths: [folder] }
          : { canceled: true, filePaths: [] };
      };
    }, openedProject);
    const switchDialog = page.getByRole("dialog");
    let switchOpenCalls = 0;
    await page.evaluate(() => {
      const api = (window as Window & {
        tkrNativeMenu?: { onCommand(listener: (command: { readonly id: string; readonly revision: number }) => void): () => void };
      }).tkrNativeMenu;
      if (api === undefined) throw new Error("The native menu bridge was not exposed after renderer reload.");
      const state = globalThis as typeof globalThis & {
        menuSwitchOpenCommands?: number;
        menuSwitchOpenUnsubscribe?: () => void;
      };
      state.menuSwitchOpenCommands = 0;
      state.menuSwitchOpenUnsubscribe = api.onCommand(({ id }) => {
        if (id === "file.openProject") state.menuSwitchOpenCommands = (state.menuSwitchOpenCommands ?? 0) + 1;
      });
    });
    try {
      await clickNativeCommand(app, "file.openProject");
      await expect(switchDialog).toContainText("Discard unsaved changes?");
      await clickNativeCommand(app, "file.openProject");
      await expect.poll(() => page.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuSwitchOpenCommands?: number };
        return state.menuSwitchOpenCommands ?? 0;
      })).toBe(2);
      switchOpenCalls = await app.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuSwitchOpenCalls?: number };
        return state.menuSwitchOpenCalls ?? 0;
      });
    } finally {
      if (await switchDialog.isVisible().catch(() => false)) {
        await switchDialog.getByRole("button", { name: "Keep editing" }).click();
      }
      await page.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuSwitchOpenUnsubscribe?: () => void };
        state.menuSwitchOpenUnsubscribe?.();
        delete state.menuSwitchOpenUnsubscribe;
      });
      await app.evaluate(({ dialog }) => {
        const state = globalThis as { menuSwitchOpenDialogOriginal?: typeof dialog.showOpenDialog };
        if (state.menuSwitchOpenDialogOriginal !== undefined) dialog.showOpenDialog = state.menuSwitchOpenDialogOriginal;
        delete state.menuSwitchOpenDialogOriginal;
      });
    }
    expect(switchOpenCalls).toBe(1);
    await expect(title).toHaveValue("Unsaved before project switch");
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.save")?.enabled ?? false)).toBe(true);
    await clickNativeCommand(app, "file.save");
    await expectSaved(page);
    const projectSwitchReadback = readMainFile(new BinaryReader(new Uint8Array(readFileSync(gamePath)), gamePath));
    assert.equal(projectSwitchReadback.ok, true);
    if (projectSwitchReadback.ok) expect(projectSwitchReadback.value.gameTitle).toBe("Unsaved before project switch");
    await expect(readFileSync(join(openedProject, "Main", "game.gam"))).not.toEqual(readFileSync(gamePath));

    await title.fill("Unsaved before close");
    await title.press("Tab");
    await clickNativeCommand(app, "file.close");
    let closeDialog = page.getByRole("dialog");
    await expect(closeDialog).toHaveCount(1);
    await expect(closeDialog).toContainText("Save the changes to");
    await app.evaluate(({ dialog }) => {
      const state = globalThis as {
        menuModalOpenCalls?: number;
        menuModalOpenOriginal?: typeof dialog.showOpenDialog;
      };
      state.menuModalOpenCalls = 0;
      state.menuModalOpenOriginal = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        state.menuModalOpenCalls = (state.menuModalOpenCalls ?? 0) + 1;
        return { canceled: true, filePaths: [] };
      };
    });
    try {
      await clickNativeCommand(app, "file.openProject");
      await expect.poll(() => app.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuModalOpenCalls?: number };
        return state.menuModalOpenCalls ?? 0;
      })).toBe(0);
    } finally {
      await app.evaluate(({ dialog }) => {
        const state = globalThis as { menuModalOpenOriginal?: typeof dialog.showOpenDialog };
        if (state.menuModalOpenOriginal !== undefined) dialog.showOpenDialog = state.menuModalOpenOriginal;
        delete state.menuModalOpenOriginal;
      });
    }
    await closeDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(title).toHaveValue("Unsaved before close");
    await title.focus();
    await title.fill("Unsaved draft before close");
    await page.keyboard.press(process.platform === "darwin" ? "Meta+w" : "Control+w");
    closeDialog = page.getByRole("dialog");
    await expect(closeDialog).toHaveCount(1);
    await expect(closeDialog).toContainText("Save the changes to");
    await closeDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(title).toHaveValue("Unsaved draft before close");
    await clickNativeCommand(app, "file.save");
    await expectSaved(page);

    await clickNativeCommand(app, "view.commandPalette");

    await expect(page.locator(".tkr-command-palette-overlay")).toBeVisible();
    await app.evaluate(({ dialog }) => {
      const state = globalThis as {
        menuPaletteOpenCalls?: number;
        menuPaletteOpenOriginal?: typeof dialog.showOpenDialog;
      };
      state.menuPaletteOpenCalls = 0;
      state.menuPaletteOpenOriginal = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        state.menuPaletteOpenCalls = (state.menuPaletteOpenCalls ?? 0) + 1;
        return { canceled: true, filePaths: [] };
      };
    });
    try {
      const openButton = page.locator("#open-project");
      await openButton.focus();
      await expect(openButton).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.locator(".tkr-command-palette-overlay")).toBeVisible();
      // This read-only invoke is ordered after prior renderer IPC, so the main-process count observes any picker request.
      await page.evaluate(async () => {
        const bridge = (window as unknown as { tkrEditor: { associationGuidance: () => Promise<unknown> } }).tkrEditor;
        await bridge.associationGuidance();
      });
      await expect.poll(() => app.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuPaletteOpenCalls?: number };
        return state.menuPaletteOpenCalls ?? 0;
      })).toBe(0);
    } finally {
      await app.evaluate(({ dialog }) => {
        const state = globalThis as {
          menuPaletteOpenOriginal?: typeof dialog.showOpenDialog;
          menuPaletteOpenCalls?: number;
        };
        if (state.menuPaletteOpenOriginal !== undefined) dialog.showOpenDialog = state.menuPaletteOpenOriginal;
        delete state.menuPaletteOpenOriginal;
        delete state.menuPaletteOpenCalls;
      });
    }
    // Return focus to the overlay so its Escape handler receives the key.
    await page.locator(".tkr-command-palette-input").focus();
    await page.keyboard.press("Escape");
    await expect(page.locator(".tkr-command-palette-overlay")).toHaveCount(0);
    const paletteShortcut = process.platform === "darwin" ? "Meta+Shift+P" : "Control+Shift+P";
    await page.keyboard.press(paletteShortcut);
    await expect(page.locator(".tkr-command-palette-overlay")).toBeVisible();
    await page.keyboard.press(paletteShortcut);
    await expect(page.locator(".tkr-command-palette-overlay")).toHaveCount(0);

    await clickNativeMenuItem(app, process.platform === "darwin" ? "tkr:app:settings" : "tkr:command:edit.preferences");
    await expect(page.locator(".tkr-preferences")).toBeVisible();
    await page.getByRole("dialog", { name: "Editor preferences" }).getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".tkr-preferences")).toHaveCount(0);

    await page.getByRole("button", { name: "New run setup" }).focus();
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:runControl.editSetup")?.enabled ?? false)).toBe(true);
    await clickNativeCommand(app, "runControl.editSetup");
    const runSetup = page.getByRole("region", { name: "Run setup" });
    await expect(runSetup).toBeVisible();
    await runSetup.getByRole("button", { name: "Cancel" }).click();
    await expect(runSetup).toHaveCount(0);

    await page.evaluate(() => {
      const api = (window as Window & {
        tkrNativeMenu?: { onCommand(listener: (command: { readonly id: string; readonly revision: number }) => void): () => void };
      }).tkrNativeMenu;
      if (api === undefined) throw new Error("The native menu bridge was not exposed.");
      const state = globalThis as typeof globalThis & {
        menuCloseCommandReceipt?: { id: string; revision: number } | null;
        menuCloseCommandUnsubscribe?: () => void;
      };
      state.menuCloseCommandUnsubscribe?.();
      state.menuCloseCommandReceipt = null;
      state.menuCloseCommandUnsubscribe = api.onCommand((command) => {
        if (command.id === "file.close") state.menuCloseCommandReceipt = command;
      });
    });
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.close")?.enabled ?? false)).toBe(true);
    const closeClick = await clickNativeCommandAndRecordRevision(app, "file.close");
    expect(closeClick.enabled).toBe(true);
    expect(closeClick.revision).not.toBeNull();
    await expect.poll(() => page.evaluate(() => {
      const state = globalThis as typeof globalThis & { menuCloseCommandReceipt?: { id: string; revision: number } | null };
      return state.menuCloseCommandReceipt ?? null;
    })).not.toBeNull();
    const closeReceipt = await page.evaluate(() => {
      const state = globalThis as typeof globalThis & {
        menuCloseCommandReceipt?: { id: string; revision: number } | null;
        menuCloseCommandUnsubscribe?: () => void;
      };
      const receipt = state.menuCloseCommandReceipt ?? null;
      state.menuCloseCommandUnsubscribe?.();
      delete state.menuCloseCommandUnsubscribe;
      return receipt;
    });
    expect(closeReceipt).toEqual({ id: "file.close", revision: closeClick.revision });
    await expect(page.getByLabel("Game title")).toHaveCount(0);
    await expect.poll(() => app.evaluate(({ Menu }) => {
      const menu = Menu.getApplicationMenu();
      return ["file.close", "file.revert", "file.saveAs"].map((id) => {
        const item = menu?.getMenuItemById(`tkr:command:${id}`);
        return { id, present: item !== null && item !== undefined, enabled: item?.enabled ?? null };
      });
    })).toEqual([
      { id: "file.close", present: true, enabled: false },
      { id: "file.revert", present: true, enabled: false },
      { id: "file.saveAs", present: true, enabled: false },
    ]);

    await app.evaluate(({ dialog }, folder) => {
      const state = globalThis as { menuOpenDialogOriginal?: typeof dialog.showOpenDialog };
      state.menuOpenDialogOriginal = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, openedProject);
    try {
      await clickNativeCommand(app, "file.openProject");
      await expect(page.getByLabel("Game title")).toHaveValue("Opened from native menu");
    } finally {
      await app.evaluate(({ dialog }) => {
        const state = globalThis as { menuOpenDialogOriginal?: typeof dialog.showOpenDialog };
        if (state.menuOpenDialogOriginal !== undefined) dialog.showOpenDialog = state.menuOpenDialogOriginal;
        delete state.menuOpenDialogOriginal;
      });
    }

    await page.getByRole("button", { name: "Command palette" }).click();
    await page.keyboard.type("selection.brd");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { name: "Boards/selection.brd" })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("gridcell", { name: /Column 1, row 1:/ }).focus();
    await page.evaluate(() => {
      const api = (window as Window & {
        tkrNativeMenu?: { onCommand(listener: (command: { readonly id: string }) => void): () => void };
      }).tkrNativeMenu;
      if (api === undefined) throw new Error("The native menu bridge was not exposed.");
      const state = globalThis as typeof globalThis & { selectionCommandCounts?: Record<string, number> };
      state.selectionCommandCounts = {};
      api.onCommand(({ id }) => {
        if (id === "board.selectAll" || id === "board.clearSelection") {
          state.selectionCommandCounts![id] = (state.selectionCommandCounts![id] ?? 0) + 1;
        }
      });
    });
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:board.selectAll")?.enabled ?? false)).toBe(true);
    await clickNativeCommand(app, "board.selectAll");
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:board.clearSelection")?.enabled ?? false)).toBe(true);
    await clickNativeCommand(app, "board.clearSelection");
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:board.clearSelection")?.enabled ?? true)).toBe(false);
    await expect.poll(() => page.evaluate(() => {
      const state = globalThis as typeof globalThis & { selectionCommandCounts?: Record<string, number> };
      return state.selectionCommandCounts ?? {};
    })).toEqual({ "board.selectAll": 1, "board.clearSelection": 1 });

    await app.evaluate(({ dialog }, folder) => {
      const state = globalThis as { menuGameChoiceDialogOriginal?: typeof dialog.showOpenDialog };
      state.menuGameChoiceDialogOriginal = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    }, choiceProject);
    try {
      await clickNativeCommand(app, "file.openProject");
      await expect(page.getByLabel("Game in project")).toBeVisible();
      await expect.poll(() => app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu()?.getMenuItemById("tkr:command:game.openSelected")?.enabled ?? false)).toBe(true);
      await clickNativeCommand(app, "game.openSelected");
      await expect(page.getByLabel("Game in project")).toBeHidden();
      await expect(title).toHaveValue(/^(First|Second) game choice$/);
      await expect.poll(() => app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu()?.getMenuItemById("tkr:command:game.openSelected")?.enabled ?? true)).toBe(false);
    } finally {
      await app.evaluate(({ dialog }) => {
        const state = globalThis as { menuGameChoiceDialogOriginal?: typeof dialog.showOpenDialog };
        if (state.menuGameChoiceDialogOriginal !== undefined) dialog.showOpenDialog = state.menuGameChoiceDialogOriginal;
        delete state.menuGameChoiceDialogOriginal;
      });
    }

    await app.evaluate(({ app }) => {
      const state = globalThis as typeof globalThis & {
        menuWindowCloseErrors?: string[];
        menuBeforeQuitCount?: number;
        menuKeepAlive?: (event: Electron.Event) => void;
      };
      state.menuWindowCloseErrors = [];
      state.menuBeforeQuitCount = 0;
      process.on("uncaughtExceptionMonitor", (error) => {
        state.menuWindowCloseErrors?.push(error instanceof Error ? error.message : String(error));
      });
      state.menuKeepAlive = (event: Electron.Event) => {
        state.menuBeforeQuitCount = (state.menuBeforeQuitCount ?? 0) + 1;
        event.preventDefault();
      };
      app.on("before-quit", state.menuKeepAlive);
    });
    const beforeWindowCloseQuitCount = await app.evaluate(() => {
      const state = globalThis as typeof globalThis & { menuBeforeQuitCount?: number };
      return state.menuBeforeQuitCount ?? 0;
    });
    try {
      await app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getFocusedWindow();
        if (window === null) throw new Error("The editor window was not focused before close.");
        window.close();
      });
      await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(0);
      expect(await app.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuWindowCloseErrors?: string[] };
        return state.menuWindowCloseErrors ?? [];
      })).toEqual([]);
      if (process.platform === "darwin") {
        expect(await app.evaluate(() => {
          const state = globalThis as typeof globalThis & { menuBeforeQuitCount?: number };
          return state.menuBeforeQuitCount ?? 0;
        })).toBe(beforeWindowCloseQuitCount);
        await expect.poll(() => app.evaluate(({ Menu }) => {
          const menu = Menu.getApplicationMenu();
          return {
            aboutRole: menu?.getMenuItemById("tkr:app:about")?.role ?? null,
            aboutEnabled: menu?.getMenuItemById("tkr:app:about")?.enabled ?? false,
            helpAboutEnabled: menu?.getMenuItemById("tkr:command:help.about")?.enabled ?? true,
          };
        })).toEqual({ aboutRole: "about", aboutEnabled: true, helpAboutEnabled: false });
      }
    } finally {
      await app.evaluate(({ app }) => {
        const state = globalThis as typeof globalThis & { menuKeepAlive?: (event: Electron.Event) => void };
        if (state.menuKeepAlive !== undefined) app.removeListener("before-quit", state.menuKeepAlive);
        delete state.menuKeepAlive;
      });
    }
  } catch (error) {
    primaryFailure = error;
    throw error;
  } finally {
    await finishEditor(running, base, primaryFailure);
  }
});
test("the Linux Open Project accelerator invokes the host picker exactly once", async () => {
  test.skip(process.platform !== "linux", "The OS-level accelerator proof runs under Linux/Xvfb.");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-menu-open-project-accelerator-")));
  const project = join(base, "project");
  const userData = join(base, "user-data");
  mkdirSync(join(project, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "game.gam"), bytes("Open Project accelerator"));
  let running: ElectronApplication | null = null;
  let primaryFailure: unknown;
  try {
    const launched = await launchEditor(project, userData);
    running = launched.app;
    const { app, page } = launched;
    await expect(page.getByLabel("Game title")).toHaveValue("Open Project accelerator");
    await app.evaluate(({ dialog }) => {
      const state = globalThis as typeof globalThis & {
        openProjectDialogCount?: number;
      };
      state.openProjectDialogCount = 0;
      dialog.showOpenDialog = async () => {
        state.openProjectDialogCount = (state.openProjectDialogCount ?? 0) + 1;
        return { canceled: true, filePaths: [] };
      };
    });
    await page.evaluate(() => {
      const bridge = (window as Window & {
        tkrNativeMenu?: { onCommand(listener: (command: { readonly id: string }) => void): () => void };
      }).tkrNativeMenu;
      if (bridge === undefined) throw new Error("The native menu bridge was not exposed in the editor page.");
      const state = globalThis as typeof globalThis & { openProjectCommandCount?: number };
      state.openProjectCommandCount = 0;
      bridge.onCommand(({ id }) => {
        if (id === "file.openProject") state.openProjectCommandCount = (state.openProjectCommandCount ?? 0) + 1;
      });
    });
    await pressLinuxNativeKey(app, "ctrl+o");
    await expect.poll(() => page.evaluate(() => {
      const state = globalThis as typeof globalThis & { openProjectCommandCount?: number };
      return state.openProjectCommandCount ?? 0;
    })).toBe(1);
    await expect.poll(() => app.evaluate(() => {
      const state = globalThis as typeof globalThis & { openProjectDialogCount?: number };
      return state.openProjectDialogCount ?? 0;
    })).toBe(1);
    await expect(page.getByLabel("Game title")).toHaveValue("Open Project accelerator");
  } catch (error) {
    primaryFailure = error;
    throw error;
  } finally {
    await finishEditor(running, base, primaryFailure);
  }
});

test("a direct top-frame publication reaches the native menu, while an unregistered command has no effect", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-menu-top-frame-")));
  const project = join(base, "project");
  const userData = join(base, "user-data");
  mkdirSync(join(project, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "game.gam"), bytes("Top-frame publication"));
  let running: ElectronApplication | null = null;
  let primaryFailure: unknown;
  try {
    const launched = await launchEditor(project, userData);
    running = launched.app;
    const { app, page } = launched;
    await expect(page.getByLabel("Game title")).toHaveValue("Top-frame publication");
    await page.evaluate(() => {
      const api = (window as Window & {
        tkrNativeMenu?: {
          publish(snapshot: {
            readonly revision: number;
            readonly commands: readonly {
              readonly id: string;
              readonly category: "File";
              readonly label: string;
              readonly enabled: boolean;
              readonly shortcut: null;
              readonly keys: null;
            }[];
          }): void;
          onCommand(listener: (command: { readonly id: string; readonly revision: number }) => void): () => void;
        };
      }).tkrNativeMenu;
      if (api === undefined) throw new Error("The native menu bridge was not exposed in the editor page.");
      const state = globalThis as typeof globalThis & {
        directTopFrameCommands?: { id: string; revision: number }[];
      };
      state.directTopFrameCommands = [];
      api.onCommand((command) => state.directTopFrameCommands?.push(command));
      api.publish({
        revision: 1_000_000,
        commands: [{
          id: "test.topFramePublication",
          category: "File",
          label: "Top-frame publication proof",
          enabled: true,
          shortcut: null,
          keys: null,
        }],
      });
    });
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:test.topFramePublication")?.enabled ?? false)).toBe(true);
    await clickNativeCommand(app, "test.topFramePublication");
    await expect.poll(() => page.evaluate(() => {
      const state = globalThis as typeof globalThis & { directTopFrameCommands?: { id: string; revision: number }[] };
      return state.directTopFrameCommands ?? [];
    })).toEqual([{ id: "test.topFramePublication", revision: 1_000_000 }]);
    await expect(page.getByLabel("Game title")).toHaveValue("Top-frame publication");
    await page.reload();
    await expect(page.getByLabel("Game title")).toHaveValue("Top-frame publication");
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:test.topFramePublication")?.enabled ?? false)).toBe(false);
  } catch (error) {
    primaryFailure = error;
    throw error;
  } finally {
    await finishEditor(running, base, primaryFailure);
  }
});

test("the menu follows its window's publications while that window has no focus", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-menu-unfocused-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "game.gam"), bytes("Unfocused publication"));
  let running: ElectronApplication | null = null;
  let primaryFailure: unknown;
  try {
    const launched = await launchEditor(project, join(base, "user-data"));
    running = launched.app;
    const { app, page } = launched;
    await expect(page.getByLabel("Game title")).toHaveValue("Unfocused publication");
    await app.evaluate(({ BrowserWindow }) => {
      // Real focus belongs to whatever else the machine is doing, so answer for it: the window reports none.
      BrowserWindow.getAllWindows()[0]!.isFocused = () => false;
    });
    await page.evaluate(() => {
      const api = (window as Window & { tkrNativeMenu?: { publish(snapshot: object): void } }).tkrNativeMenu;
      if (api === undefined) throw new Error("The native menu bridge was not exposed in the editor page.");
      api.publish({
        revision: 1_000_000,
        commands: [{ id: "test.unfocusedPublication", category: "File", label: "Unfocused publication proof", enabled: true, shortcut: null, keys: null }],
      });
    });
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:test.unfocusedPublication")?.enabled ?? false)).toBe(true);
  } catch (error) {
    primaryFailure = error;
    throw error;
  } finally {
    await finishEditor(running, base, primaryFailure);
  }
});

test("renderer loss retires stale native commands without reloading the editor", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-menu-renderer-loss-")));
  const project = join(base, "project");
  const userData = join(base, "user-data");
  mkdirSync(join(project, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "game.gam"), bytes("Renderer loss"));
  let running: ElectronApplication | null = null;
  let primaryFailure: unknown;
  try {
    const launched = await launchEditor(project, userData);
    running = launched.app;
    const { app, page } = launched;
    await expect(page.getByLabel("Game title")).toHaveValue("Renderer loss");
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.close")?.enabled ?? false)).toBe(true);
    await app.evaluate(({ BrowserWindow }) => {
      const state = globalThis as typeof globalThis & { rendererLoss?: { gone: boolean; finishedAfterCrash: number; crashed: boolean } };
      state.rendererLoss = { gone: false, finishedAfterCrash: 0, crashed: false };
      const window = BrowserWindow.getFocusedWindow();
      if (window === null) throw new Error("The editor window was not focused before the renderer-loss proof.");
      window.webContents.on("did-finish-load", () => {
        if (state.rendererLoss?.gone) state.rendererLoss.finishedAfterCrash++;
      });
      window.webContents.once("render-process-gone", () => {
        if (state.rendererLoss !== undefined) state.rendererLoss.gone = true;
      });
      window.webContents.forcefullyCrashRenderer();
    });
    await expect.poll(() => app.evaluate(() => {
      const state = globalThis as typeof globalThis & { rendererLoss?: { gone: boolean } };
      return state.rendererLoss?.gone ?? false;
    })).toBe(true);
    await expect.poll(() => app.evaluate(({ Menu }) =>
      Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.close")?.enabled ?? false)).toBe(false);
    expect(await app.evaluate(() => {
      const state = globalThis as typeof globalThis & {
        rendererLoss?: { finishedAfterCrash: number };
      };
      return state.rendererLoss?.finishedAfterCrash ?? -1;
    })).toBe(0);
  } catch (error) {
    primaryFailure = error;
    throw error;
  } finally {
    await finishEditor(running, base, primaryFailure);
  }
});
test("Ctrl/Cmd+W from a dirty Monaco program keeps the existing guarded-close flow", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-menu-monaco-close-")));
  const project = join(base, "project");
  const userData = join(base, "user-data");
  const programPath = join(project, "Game", "Example", "Prg", "start.prg");
  cpSync(fileURLToPath(new URL("../../docs/spec/examples/game/", import.meta.url)), project, { recursive: true });
  writeFileSync(programPath, 'mwin("Before")\nwait()\n');
  let running: ElectronApplication | null = null;
  let primaryFailure: unknown;
  try {
    const launched = await launchEditor(project, userData);
    running = launched.app;
    const { page } = launched;
    await expect(page.getByLabel("Game title")).toBeVisible();
    await page.getByRole("button", { name: "Command palette" }).click();
    await page.keyboard.type("start.prg");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab", { name: "Game/Example/Prg/start.prg" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();
    const reference = page.getByRole("complementary", { name: "RPGCode quick reference" });
    if (!(await reference.isVisible())) await page.getByRole("button", { name: "Command reference", exact: true }).press("Enter");
    await reference.getByLabel("Find a command").fill("mwin");
    await reference.getByRole("button", { name: /^mwin\(/i }).press("Enter");
    const helpButton = reference.getByRole("button", { name: "Command help", exact: true });
    await helpButton.press("Enter");
    const help = page.getByRole("dialog", { name: "mwin", exact: true });
    await expect(help.getByText("Show the message window.", { exact: true })).toBeVisible();
    await expect(help).toContainText(/message window/i);
    await expect(help).toContainText(/600 by 100 logical pixels.*the call does not wait/);
    await help.getByRole("button", { name: "Close help" }).press("Enter");
    await expect(helpButton).toBeFocused();
    await reference.getByLabel("Find a command").press("Escape");
    await expect(reference).toBeHidden();
    const source = page.getByRole("textbox", { name: /^Program text/ }).first();
    await source.focus();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText('mwin("Unsaved in Monaco")\nwait()\n');
    await expect(page.getByRole("tab", { name: /Game\/Example\/Prg\/start\.prg, unsaved changes/ })).toBeVisible();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+w" : "Control+w");
    const closeDialog = page.getByRole("dialog");
    await expect(closeDialog).toContainText("Save the changes to");
    await closeDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("tab", { name: /Game\/Example\/Prg\/start\.prg, unsaved changes/ })).toBeVisible();
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("Unsaved in Monaco");
  } catch (error) {
    primaryFailure = error;
    throw error;
  } finally {
    await finishEditor(running, base, primaryFailure);
  }
});
