import { expect, test, type ElectronApplication } from "@playwright/test";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newProjectMainFile, writeMainFile } from "@tk-reawakened/core";
import { finishEditor, launchEditor } from "./editor-app.ts";

for (const dirty of [true, false]) {
  test(`native Close with a newer menu publication in flight (${dirty ? "dirty" : "clean"})`, async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-native-close-race-")));
    let running: ElectronApplication | null = null;
    try {
      const project = join(base, "project");
      mkdirSync(join(project, "Main"), { recursive: true });
      const game = writeMainFile({ ...newProjectMainFile(), gameTitle: "Close race probe" });
      if (!game.ok) throw new Error("Could not create project fixture");
      writeFileSync(join(project, "Main", "game.gam"), game.value);
      const { app, page } = await launchEditor(project, join(base, "user-data"));
      running = app;
      const title = page.getByLabel("Game title");
      const settings = page.locator(".tkr-settings-state");
      await expect(title).toHaveValue("Close race probe");
      await title.focus();
      await expect(settings).toHaveText("All changes saved");
      await expect.poll(() => app.evaluate(({ Menu }) =>
        Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.close")?.enabled ?? false)).toBe(true);
      await page.evaluate(() => {
        type Invocation = { readonly id: string; readonly revision: number };
        const state = window as unknown as Window & {
          tkrNativeMenu: { onCommand(listener: (value: Invocation) => void): () => void };
          receivedClose?: Invocation;
        };
        state.tkrNativeMenu.onCommand((value) => { if (value.id === "file.close") state.receivedClose = value; });
      });
      await app.evaluate(({ ipcMain }) => {
        const channel = "tkr-native-menu:publish";
        const state = globalThis as typeof globalThis & { heldMenuPublications?: number };
        state.heldMenuPublications = 0;
        // This is a dedicated, disposable Electron process. Freeze its installed menu while the real renderer
        // continues publishing; no restore is needed after it exits at the end of the test.
        ipcMain.removeAllListeners(channel);
        ipcMain.on(channel, () => { state.heldMenuPublications!++; });
      });
      if (dirty) {
        await title.fill("Unsaved before close");
        await title.press("Tab");
        await expect(settings).toHaveText("Unsaved changes");
      } else {
        const setupButton = page.getByRole("button", { name: "New run setup" });
        await setupButton.click();
        const setup = page.getByRole("region", { name: "Run setup" });
        await expect(setup).toBeVisible();
        await setup.getByRole("button", { name: "Cancel" }).click();
        await expect(setup).toHaveCount(0);
        await expect(settings).toHaveText("All changes saved");
      }
      await expect.poll(() => app.evaluate(() =>
        (globalThis as typeof globalThis & { heldMenuPublications?: number }).heldMenuPublications ?? 0)).toBeGreaterThan(0);
      await expect(page.locator('[role="dialog"][aria-modal="true"], dialog[open]')).toHaveCount(0);
      await app.evaluate(({ BrowserWindow, Menu }, pageUrl) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById("tkr:command:file.close");
        const window = BrowserWindow.getAllWindows().find((candidate) => candidate.webContents.getURL() === pageUrl);
        if (!item?.enabled || window === undefined) throw new Error("Native Close is not enabled for the launched page");
        item.click(item, window, { preventDefault() {} });
      }, page.url());
      await expect.poll(() => page.evaluate(() => (window as Window & { receivedClose?: { readonly id: string } }).receivedClose?.id ?? null)).toBe("file.close");
      if (dirty) {
        const confirmation = page.getByRole("dialog");
        await expect(confirmation).toHaveCount(1);
        await expect(confirmation).toContainText("Save the changes to");
        await confirmation.getByRole("button", { name: "Cancel" }).click();
        await expect(confirmation).toHaveCount(0);
        await expect(title).toHaveValue("Unsaved before close");
      } else {
        await expect(title).toHaveCount(0);
      }
    } finally {
      await finishEditor(running, base);
    }
  });
}
