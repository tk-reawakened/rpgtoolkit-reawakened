import { expect, test, _electron as electron, type ElectronApplication, type Page } from "@playwright/test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { BinaryReader, newProjectMainFile, readMainFile, writeMainFile, type MainFile } from "@tk-reawakened/core";

import { electronBinary } from "./electron-binary.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

function mainBytes(model: MainFile): Uint8Array {
  const written = writeMainFile(model);
  if (!written.ok) throw new Error("the fixture main file did not serialize");
  return written.value;
}

/** What the editor must write when only the title changes: the same file, byte for byte, with the new title. */
function retitled(original: Uint8Array, gameTitle: string): Uint8Array {
  const read = readMainFile(new BinaryReader(original, "game.gam"));
  if (!read.ok) throw new Error("the fixture main file did not read back");
  return mainBytes({ ...read.value, gameTitle });
}

async function launch(project: string, userData: string): Promise<{ app: ElectronApplication; page: Page }> {
  const app = await electron.launch({
    executablePath: electronBinary(),
    args: [join(root, "packages/host-desktop/dist"), "--project", project, "--user-data-dir", userData],
    env: { ...process.env, ...(process.platform === "linux" ? { ELECTRON_DISABLE_SANDBOX: "1" } : {}) },
  });
  const page = await app.firstWindow();
  return { app, page };
}

test("edit the title, save, restart, and keep work when the save is refused", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-tracer-")));
  const project = join(base, "project");
  const userData = join(base, "user-data");
  mkdirSync(join(project, "Main"), { recursive: true });
  const gam = join(project, "Main", "game.gam");
  const original = mainBytes({ ...newProjectMainFile(), gameTitle: "Before" });
  writeFileSync(gam, original);
  writeFileSync(join(project, "notes.txt"), "untouched");
  let running: ElectronApplication | null = null;
  try {
    const first = await launch(project, userData);
    running = first.app;
    const page = first.page;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const title = page.getByLabel("Game title");
    await expect(title).toHaveValue("Before");

    await title.fill("After");
    await page.getByRole("button", { name: "Apply changes" }).click();
    await page.locator(".tkr-workbench-save").click();
    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
    expect(new Uint8Array(readFileSync(gam))).toEqual(retitled(original, "After"));
    expect(readFileSync(join(project, "notes.txt"), "utf8")).toBe("untouched");

    // The shared workbench Save is connected: the keyboard saves the same document as the form's button.
    await title.fill("Keyboard");
    await page.getByRole("button", { name: "Apply changes" }).click();
    await expect(page.locator(".tkr-workbench-save")).toBeEnabled();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
    expect(new Uint8Array(readFileSync(gam))).toEqual(retitled(original, "Keyboard"));
    await title.fill("After");
    await page.getByRole("button", { name: "Apply changes" }).click();
    await page.locator(".tkr-workbench-save").click();
    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
    await page.screenshot({ path: join(root, "test-results", "editor-tracer.png") });

    // The page has no Node, and cannot reach outside the chosen folder or into another project.
    const reached = await page.evaluate(async () => {
      const bridge = (globalThis as unknown as { tkrEditor: { initialProject(): Promise<{ value: { id: string } }>; fs(request: object): Promise<{ ok: boolean; error?: { code: string } }> } }).tkrEditor;
      const projectId = (await bridge.initialProject()).value.id;
      return {
        node: typeof (globalThis as { require?: unknown }).require,
        escape: (await bridge.fs({ op: "read", projectId, path: "../user-data/anything" })).error?.code,
        other: (await bridge.fs({ op: "read", projectId: "desktop:other", path: "notes.txt" })).error?.code,
      };
    });
    expect(reached).toEqual({ node: "undefined", escape: "invalid-path", other: "unavailable" });
    expect(errors).toEqual([]);
    await first.app.close();
    running = null;

    const second = await launch(project, userData);
    running = second.app;
    const reopened = second.page;
    await expect(reopened.getByLabel("Game title")).toHaveValue("After");

    chmodSync(gam, 0o444);
    const saved = new Uint8Array(readFileSync(gam));
    await reopened.getByLabel("Game title").fill("Refused");
    await reopened.getByRole("button", { name: "Apply changes" }).click();
    await reopened.locator(".tkr-workbench-save").click();
    await expect(reopened.getByRole("alert")).toContainText("refused");
    await expect(reopened.locator(".tkr-settings-state")).toHaveText("Unsaved changes");
    await expect(reopened.getByLabel("Game title")).toHaveValue("Refused");
    expect(new Uint8Array(readFileSync(gam))).toEqual(saved);

    // Closing the window with that work still unsaved asks first; "Keep editing" keeps the window.
    await second.app.evaluate(({ BrowserWindow, dialog }) => {
      const state = globalThis as { asked?: number };
      state.asked = 0;
      dialog.showMessageBoxSync = () => {
        state.asked = (state.asked ?? 0) + 1;
        return 0;
      };
      BrowserWindow.getAllWindows()[0]!.close();
    });
    await expect.poll(() => second.app.evaluate(() => (globalThis as { asked?: number }).asked)).toBe(1);
    await expect(reopened.getByLabel("Game title")).toHaveValue("Refused");
  } finally {
    running?.process().kill("SIGKILL");
    try {
      chmodSync(gam, 0o644);
    } catch {
      // The file may not exist if the test failed early.
    }
    rmSync(base, { recursive: true, force: true });
  }
});

test("closing a tab and switching games never drop work unseen", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-tabs-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  for (const name of ["a", "b"]) writeFileSync(join(project, "Main", `${name}.gam`), mainBytes({ ...newProjectMainFile(), gameTitle: name }));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launch(project, join(base, "user-data"));
    running = app;
    const title = page.getByLabel("Game title");
    const game = page.getByLabel("Game in project");
    await expect(title).toHaveValue("a");

    // An applied edit stays with its game while another is shown.
    await title.fill("edited a");
    await page.getByRole("button", { name: "Apply changes" }).click();
    await game.selectOption("Main/b.gam");
    await expect(title).toHaveValue("b");
    await game.selectOption("Main/a.gam");
    await expect(title).toHaveValue("edited a");

    // Typed but unapplied text asks; keeping it leaves the selector on the game on screen.
    await title.fill("typed only");
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = (async () => ({ response: 0, checkboxChecked: false })) as typeof dialog.showMessageBox;
    });
    await game.selectOption("Main/b.gam");
    await expect(game).toHaveValue("Main/a.gam");
    await expect(title).toHaveValue("typed only");
    await page.getByRole("button", { name: "Cancel changes" }).click();

    // Closing a saved tab takes its view off the screen, so nothing can be typed into a released document.
    await page.locator(".tkr-workbench-save").click();
    await expect(page.locator(".tkr-settings-state")).toHaveText("All changes saved");
    await page.keyboard.press(process.platform === "darwin" ? "Meta+Shift+p" : "Control+Shift+p");
    await page.keyboard.type("Close Active Tab");
    await page.keyboard.press("Enter");
    await expect(title).toHaveValue("b");
  } finally {
    running?.process().kill("SIGKILL");
    rmSync(base, { recursive: true, force: true });
  }
});
