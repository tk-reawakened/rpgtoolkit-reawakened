import assert from "node:assert/strict";
import { expect, test, type ElectronApplication } from "@playwright/test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { BinaryReader, newProjectMainFile, readMainFile, writeMainFile } from "@tk-reawakened/core";

import { finishEditor, launchEditor } from "./editor-app.ts";

function bytes(): Uint8Array {
  const written = writeMainFile({ ...newProjectMainFile(), gameTitle: "Menu proof" });
  if (!written.ok) throw new Error("the fixture main file did not serialize");
  return written.value;
}
async function clickNativeCommand(app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate(({ BrowserWindow, Menu }, commandId) => {
    const item = Menu.getApplicationMenu()?.getMenuItemById(`tkr:command:${commandId}`);
    const window = BrowserWindow.getFocusedWindow();
    if (item?.click === undefined || window === null) throw new Error(`The native command ${commandId} is not installed`);
    item.click(item, window, { preventDefault() {} });
  }, id);
}

test("native application menu follows the command registry and saves through the shared workbench", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-menu-")));
  const project = join(base, "project");
  const userData = join(base, "user-data");
  mkdirSync(join(project, "Main"), { recursive: true });
  const gamePath = join(project, "Main", "game.gam");
  writeFileSync(gamePath, bytes());
  let running: ElectronApplication | null = null;
  try {
    const launched = await launchEditor(project, userData);
    running = launched.app;
    const { app, page } = launched;

    await expect(page.getByLabel("Game title")).toHaveValue("Menu proof");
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
      file: expect.arrayContaining(["Open Project Folder…", "Save Active Document"]),
      commandIds: expect.arrayContaining(["tkr:command:file.openProject", "tkr:command:file.save"]),
    });
    const commands = await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.flatMap((item) => item.submenu?.items.map((child) => child.id) ?? []) ?? []);
    expect(commands).not.toContain("tkr:command:file.associationGuide");
    expect(commands).not.toContain("tkr:command:file.cancelProjectOpen");
    const title = page.getByLabel("Game title");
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
    if (process.platform !== "darwin") {
      expect(platformChrome.fileLabels).toContain("Quit");
      const quitAccelerator = await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu()?.items.find((menu) => menu.label === "File")?.submenu?.items.find((item) => item.role === "quit")?.accelerator ?? null);
      expect(quitAccelerator).toBe("CommandOrControl+Q");
    }
    if (process.platform === "darwin") {
      expect(platformChrome.settings).toBe("Settings…");
      expect(platformChrome.settingsAccelerator).toBe("Command+,");
      expect(platformChrome.windowLabels).toEqual(expect.arrayContaining(["Minimize", "Zoom", "Bring All to Front"]));
      const quitAccelerator = await app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu()?.items.flatMap((menu) => menu.submenu?.items ?? []).find((item) => item.label.startsWith("Quit"))?.accelerator ?? null);
      expect(quitAccelerator).toBe("CommandOrControl+Q");
      await title.fill("Unsaved before quit");
      await title.press("Tab");
      await app.evaluate(({ dialog }) => {
        const state = globalThis as { menuQuitPrompts?: number };
        state.menuQuitPrompts = 0;
        dialog.showMessageBoxSync = () => {
          state.menuQuitPrompts = (state.menuQuitPrompts ?? 0) + 1;
          return 0;
        };
      });
      await app.evaluate(({ app }) => app.quit());
      await expect.poll(() => app.evaluate(() => {
        const state = globalThis as typeof globalThis & { menuQuitPrompts?: number };
        return state.menuQuitPrompts;
      })).toBe(1);
      await expect(title).toHaveValue("Unsaved before quit");
    }

    const previousClipboard = await app.evaluate(({ clipboard }) => clipboard.readText());
    try {
      await title.fill("Clipboard round trip");
      await title.selectText();
      await page.keyboard.press(process.platform === "darwin" ? "Meta+c" : "Control+c");
      await expect.poll(() => app.evaluate(({ clipboard }) => clipboard.readText())).toBe("Clipboard round trip");
      await title.fill("");
      await page.keyboard.press(process.platform === "darwin" ? "Meta+v" : "Control+v");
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
    await clickNativeCommand(app, "file.save");

    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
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
    await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
    await expect(page.locator(".tkr-app-menu-button")).toHaveCount(0);

    await clickNativeCommand(app, "view.commandPalette");
    await expect(page.locator(".tkr-command-palette-overlay")).toBeVisible();
    await page.keyboard.press("Escape");

    await clickNativeCommand(app, "go.file");
    await expect(page.locator(".tkr-command-palette-overlay")).toBeVisible();
    await expect(page.locator(".tkr-command-palette-input")).toHaveValue("");
    await page.keyboard.press("Escape");

    await clickNativeCommand(app, "help.shortcuts");
    await expect(page.locator(".tkr-command-palette-overlay")).toBeVisible();
    await expect(page.locator(".tkr-command-palette-input")).toHaveValue(">");
    await page.keyboard.press("Escape");

    await clickNativeCommand(app, "edit.preferences");
    await expect(page.locator(".tkr-preferences")).toBeVisible();
    if (process.platform === "darwin") {
      await app.evaluate(({ Menu, BrowserWindow }) => {
        const item = Menu.getApplicationMenu()?.items.flatMap((menu) => menu.submenu?.items ?? []).find((entry) => entry.label === "Settings…");
        const window = BrowserWindow.getFocusedWindow();
        if (item?.click === undefined || window === null) throw new Error("the macOS Settings menu item was not installed");
        item.click(item, window, { preventDefault() {} });
      });
      await expect(page.locator(".tkr-preferences")).toBeVisible();
    }
  } finally {
    await finishEditor(running, base);
  }
});
