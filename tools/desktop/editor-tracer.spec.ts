import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { BinaryReader, newProjectMainFile, readBoard, readMainFile, writeMainFile, type MainFile } from "@tk-reawakened/core";
import { boardJourneyFiles, JOURNEY_BOARD } from "@tk-reawakened/editor-vscode-test/board-journey-fixture";

import { finishEditor, launchEditor } from "./editor-app.ts";
import { expectSaved, expectUnsaved } from "../browser/tests/support/document-state.ts";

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

test("creator Help opens an offline article and sends its spec link to the system browser", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-help-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  writeFileSync(join(project, "Main/game.gam"), mainBytes({ ...newProjectMainFile(), gameTitle: "Help" }));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await expect(page.getByLabel("Game title")).toHaveValue("Help");
    await app.evaluate(({ shell }) => {
      const opened: string[] = [];
      Reflect.set(globalThis, "openedHelpLinks", opened);
      shell.openExternal = async (url) => {
        opened.push(url);
        if (opened.length === 3) throw new Error("Browser unavailable");
      };
    });
    const palette = page.getByRole("button", { name: "Command palette", exact: true });
    const search = page.getByLabel("Search commands and files");
    const opened: string[] = [];
    const checkHandoff = async (url: string) => {
      opened.push(url);
      await expect.poll(() => app.evaluate(() => Reflect.get(globalThis, "openedHelpLinks")), {
        intervals: [100, 250, 500, 1000],
      }).toEqual(opened);
    };
    const openArticle = async (name: string, firstLink: string, destination: string) => {
      await palette.press("Enter");
      await expect(search).toBeFocused();
      await search.fill(`>${name}`);
      // Enter runs the selected result, not necessarily the button a locator moves focus to.
      const matches = page.getByRole("listbox", { name: "Matching commands and files" });
      await expect(matches.getByRole("option", { selected: true })).toHaveAccessibleName(`Help ${name}`);
      await page.keyboard.press("Enter");
      const article = page.getByRole("dialog", { name, exact: true });
      await expect(article.getByRole("button", { name: "Close help" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(article.getByRole("link", { name: firstLink })).toBeFocused();
      await page.keyboard.press("Enter");
      await checkHandoff(destination);
      expect(app.windows()).toHaveLength(1);
      return article;
    };
    const article = await openArticle("Paint a board", "Board dimensions and tile storage",
      "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/formats/board.md#dimensions-and-tiles");
    await expect(article).toContainText("starter.tst tile 1");
    await page.keyboard.press("Escape");
    await expect(article).toBeHidden();
    await expect(palette).toBeFocused();
    const limitation = "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2207";
    const saving = await openArticle("Saving and external file changes", "known save limitation", limitation);
    await saving.getByRole("link", { name: "known save limitation" }).click();
    await checkHandoff(limitation);
    await expect(page.locator("#host-status")).toHaveText("The Help link could not be opened.");
    await expect(saving.getByRole("alert")).toHaveText("The Help link could not be opened.");
    await page.keyboard.press("Escape");
    await expect(saving).toBeHidden();
    await expect(palette).toBeFocused();
    await expect(page.getByLabel("Game title")).toHaveValue("Help");
  } finally {
    await finishEditor(running, base);
  }
});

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
    const first = await launchEditor(project, userData);
    running = first.app;
    const page = first.page;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const title = page.getByLabel("Game title");
    await expect(title).toHaveValue("Before");

    await title.fill("After");
    await page.getByLabel("Game title").press("Tab");
    await page.locator(".tkr-workbench-save").click();
    await expectSaved(page);
    expect(new Uint8Array(readFileSync(gam))).toEqual(retitled(original, "After"));
    expect(readFileSync(join(project, "notes.txt"), "utf8")).toBe("untouched");

    // The shared workbench Save is connected: the keyboard saves the same document as the form's button.
    await title.fill("Keyboard");
    await page.getByLabel("Game title").press("Tab");
    await expect(page.locator(".tkr-workbench-save")).toBeEnabled();
    await page.keyboard.press(process.platform === "darwin" ? "Meta+s" : "Control+s");
    await expectSaved(page);
    expect(new Uint8Array(readFileSync(gam))).toEqual(retitled(original, "Keyboard"));
    await title.fill("After");
    await page.getByLabel("Game title").press("Tab");
    await page.locator(".tkr-workbench-save").click();
    await expectSaved(page);
    await page.screenshot({ path: join(root, "test-results", "editor-tracer.png") });

    // The page has no Node, and cannot reach outside the chosen folder or into another project.
    const reached = await page.evaluate(async () => {
      const bridge = (globalThis as unknown as { tkrEditor: { initialProject(): Promise<{ value: { project: { id: string } } }>; fs(request: object): Promise<{ ok: boolean; error?: { code: string } }> } }).tkrEditor;
      const projectId = (await bridge.initialProject()).value.project.id;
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

    const second = await launchEditor(project, userData);
    running = second.app;
    const reopened = second.page;
    await expect(reopened.getByLabel("Game title")).toHaveValue("After");

    chmodSync(gam, 0o444);
    const saved = new Uint8Array(readFileSync(gam));
    await reopened.getByLabel("Game title").fill("Refused");
    await reopened.getByLabel("Game title").press("Tab");
    await reopened.locator(".tkr-workbench-save").click();
    await expect(reopened.getByRole("alert")).toContainText("refused");
    await expectUnsaved(reopened);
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
    try {
      chmodSync(gam, 0o644);
    } catch {
      // The file may not exist if the test failed early.
    }
    await finishEditor(running, base);
  }
});

test("the shared workbench shows its panels, draws a board, and guards unsaved work when the project changes", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-panels-")));
  const project = join(base, "demo");
  const other = join(base, "other");
  for (const pack of ["title", "opening"]) cpSync(join(root, "content/basic-demo", pack, "files"), project, { recursive: true });
  mkdirSync(join(project, "Main"));
  mkdirSync(join(other, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "demo.gam"), mainBytes({ ...newProjectMainFile(), gameTitle: "demo" }));
  writeFileSync(join(other, "Main", "other.gam"), mainBytes({ ...newProjectMainFile(), gameTitle: "other" }));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
    const title = page.getByLabel("Game title");
    // An open that fails leaves its reason in the status line. Without it this failure says only that the field is missing (#5265).
    await expect(title).toHaveValue("demo").catch(async (error: Error) => {
      // Bounded and forgiving: a page that never loaded has no status line, and the original failure must survive.
      const status = await page.locator("#host-status").textContent({ timeout: 1000 }).catch(() => null);
      error.message += `\nHost status: ${status}\nPage errors: ${problems.join("; ")}`;
      throw error;
    });

    // Both side panels are the browser editor's own.
    await expect(page.getByRole("complementary", { name: "Game", exact: true })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Tileset" })).toBeVisible();
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await expect(page.getByRole("treeitem", { name: /Boards/ })).toBeVisible();
    await page.getByRole("button", { name: "Game", exact: true }).click();

    // A board opens from the palette, with its inspector, its tileset and a drawn picture.
    await runFromPalette(page, "home.brd");
    await expect(page.getByRole("tab", { name: "Boards/home.brd" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByText("20 × 15 cells · 2 layers")).toBeVisible();
    const source = page.getByRole("combobox", { name: "Source" });
    await expect(source).toHaveValue(/\.tst$/);
    await source.selectOption("Tiles/home-interior.tst");
    await expect(source).toHaveValue(/home-interior/);
    await expect(page.locator(".tkr-editor-slot canvas").first()).toBeVisible();
    const boardInspector = page.getByRole("complementary", { name: "Board inspector", exact: true });
    await expect(boardInspector).toBeVisible();
    const hideInspector = boardInspector.getByRole("button", { name: "Hide Board Inspector", exact: true });
    await expect(hideInspector).toBeVisible();
    await hideInspector.click();
    await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
    await page.locator(".tkr-board-open-inspector").click();
    await expect(boardInspector).toBeVisible();
    await page.screenshot({ path: join(root, "test-results", "editor-workbench.png") });
    expect(problems).toEqual([]);

    // Save As moves the tab to the copy, so later edits belong to a document that Save All and the close guard see.
    const command = (name: string): Promise<void> => runFromPalette(page, name);
    await page.getByRole("tab", { name: "Main/demo.gam" }).click();
    // The destination comes from the system's save window.
    await app.evaluate(({ dialog }, chosen) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: chosen })) as typeof dialog.showSaveDialog;
    }, join(project, "Main", "copy.gam"));
    await command("Save As");
    await expect(page.getByRole("tab", { name: "Main/copy.gam" })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "Main/demo.gam" })).toHaveCount(0);
    await title.fill("copied");
    await page.getByLabel("Game title").press("Tab");
    await command("Save All");
    await expect(page.locator("#host-status")).toHaveText("Saved 1 file.");
    expect(readMainFile(new BinaryReader(new Uint8Array(readFileSync(join(project, "Main", "copy.gam"))), "copy.gam"))).toMatchObject({ ok: true, value: { gameTitle: "copied" } });

    // The page may use the clipboard, as the board's copy and paste do.
    expect(await page.evaluate(async () => { await navigator.clipboard.writeText("tkr"); return navigator.clipboard.readText(); })).toBe("tkr");

    // Opening another project asks first while there is unsaved work.
    await title.fill("unsaved");
    await page.getByLabel("Game title").press("Tab");
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, other);
    const openOther = (): Promise<void> => command("Open Project");
    await openOther();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(title).toHaveValue("unsaved");
    await openOther();
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(title).toHaveValue("other");
    // Count the document tabs only: the game settings sections are tabs too.
    await expect(page.getByRole("tab", { name: /\.gam$/ })).toHaveCount(1);
  } finally {
    await finishEditor(running, base);
  }
});

test("several Main games are a choice, and an unreadable one says why", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-games-")));
  const project = join(base, "project");
  mkdirSync(join(project, "Main"), { recursive: true });
  writeFileSync(join(project, "Main", "bad.gam"), "not a game main");
  writeFileSync(join(project, "Main", "demo.gam"), mainBytes({ ...newProjectMainFile(), gameTitle: "demo" }));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    await expect(page.locator("#host-status")).toContainText("Choose one to open");
    await page.locator("#project-game").selectOption("Main/bad.gam");
    await page.getByRole("button", { name: "Open selected game" }).click();
    await expect(page.locator("#host-status")).toContainText("Main/bad.gam is not a readable game main.");
    await expect(page.getByRole("tab")).toHaveCount(0);
  } finally {
    await finishEditor(running, base);
  }
});

test("a warm second-instance request preserves a field draft when the user keeps editing", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-warm-entry-")));
  const project = join(base, "project");
  const candidate = join(base, "candidate");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(candidate, "Main"), { recursive: true });
  const currentMain = join(project, "Main", "current.gam");
  const candidateMain = join(candidate, "Main", "candidate.gam");
  writeFileSync(currentMain, mainBytes({ ...newProjectMainFile(), gameTitle: "current" }));
  writeFileSync(candidateMain, mainBytes({ ...newProjectMainFile(), gameTitle: "candidate" }));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const title = page.getByLabel("Game title");
    await title.fill("Draft held in field");
    await app.evaluate(({ app }, path) => {
      app.emit("second-instance", {}, ["tk-reawakened-editor", path]);
    }, candidateMain);
    await expect(page.getByRole("button", { name: "Keep editing" })).toBeVisible();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(title).toHaveValue("Draft held in field");
    await title.press("Tab");
    await page.locator(".tkr-workbench-save").click();
    await expectSaved(page);
    const saved = readMainFile(new BinaryReader(new Uint8Array(readFileSync(currentMain)), "current.gam"));
    expect(saved).toMatchObject({ ok: true, value: { gameTitle: "Draft held in field" } });
  } finally {
    await finishEditor(running, base);
  }
});

test("a candidate removed during the dirty-work confirmation leaves the current project active", async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-entry-disappears-")));
  const project = join(base, "project");
  const candidate = join(base, "candidate");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(candidate, "Main"), { recursive: true });
  const currentMain = join(project, "Main", "current.gam");
  const candidateMain = join(candidate, "Main", "candidate.gam");
  writeFileSync(currentMain, mainBytes({ ...newProjectMainFile(), gameTitle: "current" }));
  writeFileSync(candidateMain, mainBytes({ ...newProjectMainFile(), gameTitle: "candidate" }));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const title = page.getByLabel("Game title");
    await title.fill("Draft held in field");
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, candidate);
    await runFromPalette(page, "Open Project");
    await expect(page.getByRole("button", { name: "Discard changes" })).toBeVisible();
    rmSync(candidateMain);
    await page.getByRole("button", { name: "Discard changes" }).click();
    await expect(page.locator("#host-status")).toContainText("Main/candidate.gam does not exist.");
    await expect(title).toHaveValue("Draft held in field");
    await title.press("Tab");
    await page.locator(".tkr-workbench-save").click();
    await expectSaved(page);
    const saved = readMainFile(new BinaryReader(new Uint8Array(readFileSync(currentMain)), "current.gam"));
    expect(saved).toMatchObject({ ok: true, value: { gameTitle: "Draft held in field" } });
  } finally {
    await finishEditor(running, base);
  }
});

test("a case-conflicting candidate leaves the prior project open and savable", async () => {
  test.skip(process.platform !== "linux", "The fixture requires a case-sensitive filesystem.");
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-case-entry-")));
  const project = join(base, "project");
  const candidate = join(base, "candidate");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(candidate, "Main"), { recursive: true });
  const currentMain = join(project, "Main", "current.gam");
  writeFileSync(currentMain, mainBytes({ ...newProjectMainFile(), gameTitle: "current" }));
  writeFileSync(join(candidate, "Main", "Start.gam"), mainBytes({ ...newProjectMainFile(), gameTitle: "upper" }));
  writeFileSync(join(candidate, "Main", "start.gam"), mainBytes({ ...newProjectMainFile(), gameTitle: "lower" }));
  let running: ElectronApplication | null = null;
  try {
    const { app, page } = await launchEditor(project, join(base, "user-data"));
    running = app;
    const title = page.getByLabel("Game title");
    await expect(title).toHaveValue("current");
    await title.fill("retained");
    await title.press("Tab");
    await app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [folder] })) as typeof dialog.showOpenDialog;
    }, candidate);
    await page.locator("#open-project").evaluate((button: HTMLButtonElement) => button.click());
    await expect(page.locator("#host-status")).toContainText("Choose one to open");
    await page.locator("#project-game").selectOption("Main/start.gam");
    await page.getByRole("button", { name: "Open selected game" }).click();
    await expect(page.locator("#host-status")).toContainText(/case/i);
    await expect(title).toHaveValue("retained");
    await page.locator(".tkr-workbench-save").click();
    await expectSaved(page);
    const saved = readMainFile(new BinaryReader(new Uint8Array(readFileSync(currentMain)), "current.gam"));
    expect(saved).toMatchObject({ ok: true, value: { gameTitle: "retained" } });
  } finally {
    await finishEditor(running, base);
  }
});

/**
 * Story 30.7 (#2984), desktop second host: the same shared connected-board surface opens in the shipped Electron editor,
 * edits a placement through the outline and inspector, and persists it across a restart. The full creator journey is the
 * browser proof (ADR 0049); this test exists so the desktop host is not an assumed copy of that page.
 */
test("the connected board surface opens and edits a placement in the desktop editor", async () => {
  test.setTimeout(120_000);
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-editor-journey-")));
  const project = join(base, "project");
  const userData = join(base, "user-data");
  cpSync(resolve(root, "docs/spec/examples/game"), project, { recursive: true });
  for (const file of boardJourneyFiles()) {
    const path = join(project, file.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.bytes);
  }
  let running: ElectronApplication | null = null;
  try {
    const first = await launchEditor(project, userData);
    running = first.app;
    const page = first.page;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const openBoard = async (): Promise<void> => {
      await page.getByRole("button", { name: "Files", exact: true }).click();
      for (const folder of JOURNEY_BOARD.split("/").slice(0, -1)) {
        const row = page.getByRole("treeitem", { name: new RegExp(`^${folder}, folder`) });
        if (await row.getAttribute("aria-expanded") !== "true") await row.dblclick();
      }
      await page.getByRole("treeitem", { name: /^journey\.brd,/ }).dblclick();
      await expect(page.getByRole("tab", { name: JOURNEY_BOARD, exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(page.locator(".tkr-board-inspector:visible")).toBeVisible();
    };
    const selectChest = async (): Promise<void> => {
      const outline = page.locator(".tkr-board details.tkr-board-outline");
      const summary = outline.getByText("Scene outline", { exact: true });
      if (!await outline.evaluate((element) => (element as HTMLDetailsElement).open)) await summary.click();
      await outline.getByRole("button", { name: "objects-chest.itm", exact: true }).click();
      await expect(page.locator(".tkr-board-inspector:visible").getByLabel("Item definition", { exact: true })).toHaveValue("objects-chest.itm");
    };
    await openBoard();
    await selectChest();
    const inspector = page.locator(".tkr-board-inspector:visible");
    await inspector.getByLabel("X pixel (bottom-centre)", { exact: true }).fill("208");
    await page.keyboard.press("Tab");
    await page.locator(".tkr-workbench-save").click();
    await expectSaved(page);
    const saved = readBoard(new BinaryReader(new Uint8Array(readFileSync(join(project, JOURNEY_BOARD)))));
    if (!saved.ok) throw new Error(saved.error.message);
    expect(saved.value.sprites[1]?.x, "the desktop editor writes the shared board document").toBe(208);
    expect(errors).toEqual([]);
    await first.app.close();
    running = null;

    const second = await launchEditor(project, userData);
    running = second.app;
    // The helper captures the first page; reopen through the restarted window explicitly.
    const reopened = second.page;
    await reopened.getByRole("button", { name: "Files", exact: true }).click();
    for (const folder of JOURNEY_BOARD.split("/").slice(0, -1)) {
      const row = reopened.getByRole("treeitem", { name: new RegExp(`^${folder}, folder`) });
      if (await row.getAttribute("aria-expanded") !== "true") await row.dblclick();
    }
    await reopened.getByRole("treeitem", { name: /^journey\.brd,/ }).dblclick();
    const outline = reopened.locator(".tkr-board details.tkr-board-outline");
    const summary = outline.getByText("Scene outline", { exact: true });
    if (!await outline.evaluate((element) => (element as HTMLDetailsElement).open)) await summary.click();
    await outline.getByRole("button", { name: "objects-chest.itm", exact: true }).click();
    await expect(reopened.locator(".tkr-board-inspector:visible").getByLabel("X pixel (bottom-centre)", { exact: true })).toHaveValue("208");
  } finally {
    await finishEditor(running, base);
  }
});

/** Search the open palette and run the entry, once it is the listed one that Enter runs: files are listed after the palette opens (#5312). */
async function chooseInPalette(page: Page, name: string): Promise<void> {
  const search = page.getByLabel("Search commands and files");
  await search.fill(name);
  await expect(page.getByRole("listbox", { name: "Matching commands and files" }).locator('[role="option"][aria-selected="true"]:not([aria-disabled="true"])').filter({ hasText: name })).toBeVisible();
  await search.press("Enter");
}

async function runFromPalette(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Command palette" }).click();
  await chooseInPalette(page, name);
}

/**
 * Complete a word that the language server cannot offer, so Monaco's word suggestions must. Monaco asks that worker for words only when the language
 * server has no suggestion, so a prefix that no command starts with needs it however fast the server answers (#5262). Monaco can
 * fall back to the page itself when the worker fails, so callers also check the worker's URL and the fallback warning.
 */
async function completeWordFromMonacoWorker(page: Page): Promise<void> {
  await page.getByRole("textbox", { name: /^Program text/ }).first().focus();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
  await page.keyboard.type("worksp");
  await page.keyboard.press("Control+Space");
  // Found by its row, not its role: Monaco calls a suggestion a list item on Windows and an option elsewhere.
  await expect(page.locator(".suggest-widget .monaco-list-row").filter({ hasText: /^workspace/ })).toBeVisible();
  await page.keyboard.press("Escape");
  // A pause while typing splits the text into several edits, so undo until the program is as it was.
  await expect(async () => {
    await page.keyboard.press("ControlOrMeta+z");
    await expectSaved(page, { timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

test("desktop workspace preferences and language services survive restart and share one program document", async () => {
  test.setTimeout(120_000);
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-desktop-workspace-")));
  const project = join(base, "Game");
  const userData = join(base, "user-data");
  mkdirSync(join(project, "Main"), { recursive: true });
  mkdirSync(join(project, "Prg"), { recursive: true });
  const firstMain = join(project, "Main", "first.gam");
  const secondMain = join(project, "Main", "second.gam");
  const program = join(project, "Prg", "start.prg");
  const firstBytes = mainBytes({ ...newProjectMainFile(), gameTitle: "First game" });
  const secondBytes = mainBytes({ ...newProjectMainFile(), gameTitle: "Second game" });
  const programSource = "// workspace proof\nx = 1\n";
  writeFileSync(firstMain, firstBytes);
  writeFileSync(secondMain, secondBytes);
  writeFileSync(program, programSource);
  let running: ElectronApplication | null = null;
  try {
    const first = await launchEditor(project, userData);
    running = first.app;
    const page = first.page;
    const errors: string[] = [];
    const firstWorkers = new Set<string>();
    const firstWarnings: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
      else if (message.type() === "warning") firstWarnings.push(message.text());
    });
    page.on("worker", (worker) => firstWorkers.add(worker.url()));

    await expect(page.locator("#project-game")).toBeVisible();
    await page.locator("#project-game").selectOption("Main/second.gam");
    await page.locator("#open-selected-game").click();
    await expect(page.getByLabel("Game title")).toHaveValue("Second game");

    const game = page.getByRole("complementary", { name: "Game", exact: true });
    await game.getByRole("button", { name: /start\.prg$/ }).click();
    const programTab = page.getByRole("tab", { name: /start\.prg/ });
    await expect(programTab).toBeVisible();
    await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();
    for (const worker of page.workers()) firstWorkers.add(worker.url());
    const programInput = page.getByRole("textbox", { name: /^Program text/ }).first();
    await programInput.focus();
    await expect(programInput).toBeFocused();
    await page.keyboard.press("Control+Space");
    await expect(page.locator(".suggest-widget")).toBeVisible();
    // The emitted Monaco stylesheet is linked, not merely built: its widget layout and font reach the live editor.
    const styling = await page.evaluate(() => {
      const editor = document.querySelector(".monaco-editor");
      const suggest = document.querySelector(".suggest-widget");
      return {
        sheets: [...document.styleSheets]
          .map((sheet) => sheet.href)
          .filter((href) => href !== null && href.endsWith("/renderer.css")),
        editorFont: editor === null ? null : getComputedStyle(editor).fontFamily,
        suggestLayer: suggest === null ? null : getComputedStyle(suggest).zIndex,
      };
    });
    expect(styling.sheets).toHaveLength(1);
    expect(styling.editorFont).toMatch(/Segoe WPC|Segoe UI|HelveticaNeue/);
    expect(styling.suggestLayer).toBe("40");
    await page.keyboard.press("Escape");

    // The same file opened from Game and Files is one tab and one undo history, not two divergent editors.
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
    await page.keyboard.type("@");
    await expect(page.locator(".tkr-program-state")).toContainText("1 problem");
    // A real error decoration, styled by the same stylesheet: the marker's underline is a generated block only CSS creates.
    await expect.poll(() => page.locator(".monaco-editor .squiggly-error").count()).toBeGreaterThan(0);
    expect(await page.locator(".monaco-editor .squiggly-error").first().evaluate((element) => getComputedStyle(element, "::before").display)).toBe("block");
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const programFolder = page.getByRole("treeitem", { name: "Prg, folder, closed", exact: true });
    await programFolder.press("ArrowRight");
    await page.getByRole("treeitem", { name: /^start\.prg, program editor/ }).dblclick();
    await expect(programTab).toHaveCount(1);
    await expect(page.locator(".tkr-program-state")).toContainText("1 problem");
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator(".tkr-program-state")).not.toContainText("problem");
    await completeWordFromMonacoWorker(page);

    // This setting is user-scoped in the shared settings service; it must outlive the window and never touch game bytes.
    await page.keyboard.press("F1");
    await chooseInPalette(page, "Editor Preferences");
    const preferences = page.getByRole("dialog", { name: "Editor preferences" });
    await expect(preferences).toBeVisible();
    const italicComments = preferences.getByLabel("Italic comments");
    await expect(italicComments).toBeChecked();
    await italicComments.uncheck();
    await expect(italicComments).not.toBeChecked();
    await preferences.getByRole("button", { name: "Close", exact: true }).click();
    await expect.poll(() => [...firstWorkers]).toEqual(expect.arrayContaining([
      expect.stringMatching(/monaco-editor\.worker\.js$/),
      expect.stringMatching(/language-worker\.js$/),
    ]));
    expect(firstWarnings.filter((message) => /could not create web worker|falling back/i.test(message))).toEqual([]);
    await first.app.close();
    running = null;

    expect(new Uint8Array(readFileSync(firstMain))).toEqual(firstBytes);
    expect(new Uint8Array(readFileSync(secondMain))).toEqual(secondBytes);
    expect(readFileSync(program, "utf8")).toBe(programSource);

    const second = await launchEditor(null, userData);
    running = second.app;
    const reopened = second.page;
    const reopenedWorkers = new Set<string>();
    const reopenedWarnings: string[] = [];
    reopened.on("pageerror", (error) => errors.push(error.message));
    reopened.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
      else if (message.type() === "warning") reopenedWarnings.push(message.text());
    });
    reopened.on("worker", (worker) => reopenedWorkers.add(worker.url()));
    await expect(reopened.getByLabel("Game title")).toHaveValue("Second game");
    await reopened.keyboard.press("F1");
    await chooseInPalette(reopened, "Editor Preferences");
    const reopenedPreferences = reopened.getByRole("dialog", { name: "Editor preferences" });
    await expect(reopenedPreferences.getByLabel("Italic comments")).not.toBeChecked();
    await reopenedPreferences.getByRole("button", { name: "Close", exact: true }).click();
    await reopened.getByRole("button", { name: "Files", exact: true }).click();
    const reopenedFolder = reopened.getByRole("treeitem", { name: "Prg, folder, closed", exact: true });
    await reopenedFolder.press("ArrowRight");
    await reopened.getByRole("treeitem", { name: /^start\.prg, program editor/ }).dblclick();
    await expect(reopened.getByRole("tab", { name: /start\.prg/ })).toBeVisible();
    const reopenedInput = reopened.getByRole("textbox", { name: /^Program text/ }).first();
    await reopenedInput.focus();
    await expect(reopenedInput).toBeFocused();
    await reopened.keyboard.press("Control+Space");
    await expect(reopened.locator(".suggest-widget")).toBeVisible();
    await reopened.keyboard.press("Escape");
    await reopened.keyboard.press(process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End");
    await reopened.keyboard.type("@");
    await expect(reopened.locator(".tkr-program-state")).toContainText("1 problem");
    await reopened.keyboard.press("ControlOrMeta+z");
    await expect(reopened.locator(".tkr-program-state")).not.toContainText("problem");
    await completeWordFromMonacoWorker(reopened);
    // The restarted window must start its own workers, not inherit the first window's URLs.
    for (const worker of reopened.workers()) reopenedWorkers.add(worker.url());
    await expect.poll(() => [...reopenedWorkers]).toEqual(expect.arrayContaining([
      expect.stringMatching(/monaco-editor\.worker\.js$/),
      expect.stringMatching(/language-worker\.js$/),
    ]));
    expect(reopenedWarnings.filter((message) => /could not create web worker|falling back/i.test(message))).toEqual([]);
    expect(new Uint8Array(readFileSync(firstMain))).toEqual(firstBytes);
    expect(new Uint8Array(readFileSync(secondMain))).toEqual(secondBytes);
    expect(readFileSync(program, "utf8")).toBe(programSource);
    expect(errors).toEqual([]);
  } finally {
    await finishEditor(running, base);
  }
});

test("desktop recent-project controls reopen another project, protect unsaved work, and refuse a missing folder", async () => {
  test.setTimeout(120_000);
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-desktop-recents-ui-")));
  const userData = join(base, "user-data");
  const alpha = join(base, "Alpha");
  const beta = join(base, "Beta");
  const alphaGame = join(alpha, "Main", "game.gam");
  const betaGame = join(beta, "Main", "game.gam");
  const alphaProgram = join(alpha, "Prg", "start.prg");
  const betaProgram = join(beta, "Prg", "start.prg");
  mkdirSync(dirname(alphaGame), { recursive: true });
  mkdirSync(dirname(betaGame), { recursive: true });
  mkdirSync(dirname(alphaProgram), { recursive: true });
  mkdirSync(dirname(betaProgram), { recursive: true });
  writeFileSync(alphaGame, mainBytes({ ...newProjectMainFile(), gameTitle: "Alpha game" }));
  writeFileSync(betaGame, mainBytes({ ...newProjectMainFile(), gameTitle: "Beta game" }));
  writeFileSync(alphaProgram, "// alpha\n");
  writeFileSync(betaProgram, "// beta\nx = 1\n");
  let running: ElectronApplication | null = null;
  try {
    // Opening each project once records it; the third launch is where the controls, not the startup choice, act.
    const alphaLaunch = await launchEditor(alpha, userData);
    await expect(alphaLaunch.page.getByLabel("Game title")).toHaveValue("Alpha game");
    await alphaLaunch.app.close();
    const betaLaunch = await launchEditor(beta, userData);
    await expect(betaLaunch.page.getByLabel("Game title")).toHaveValue("Beta game");
    await betaLaunch.app.close();

    const { app, page } = await launchEditor(null, userData);
    running = app;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await expect(page.getByLabel("Game title")).toHaveValue("Beta game");
    await expect(page.locator("#recent-project option")).toHaveCount(3);
    const optionFor = async (name: RegExp): Promise<string> => {
      const value = await page.locator("#recent-project option").filter({ hasText: name }).getAttribute("value");
      if (value === null || value === "") throw new Error(`No recent project option matched ${String(name)}.`);
      return value;
    };
    const alphaId = await optionFor(/^Alpha · /);
    const betaId = await optionFor(/^Beta · /);
    expect(alphaId).not.toBe(betaId);

    // Unsaved program work is protected: choosing another recent project asks first, and keeping it stays put.
    await page.getByRole("button", { name: "Game", exact: true }).click();
    await page.getByRole("button", { name: /start\.prg$/ }).click();
    const programInput = page.getByRole("textbox", { name: /^Program text/ }).first();
    await programInput.focus();
    await page.keyboard.type("@");
    await expectUnsaved(page);
    await page.locator("#recent-project").selectOption(alphaId);
    const reopenButton = page.locator("#reopen-project");
    await expect(reopenButton).toBeEnabled();
    await reopenButton.focus();
    await expect(reopenButton).toBeFocused();
    await page.keyboard.press("Enter");
    const switchDialog = page.getByRole("dialog");
    await expect(switchDialog).toContainText("Discard unsaved changes?");
    await switchDialog.getByRole("button", { name: "Keep editing" }).click();
    await expect(page.getByLabel("Game title")).toHaveValue("Beta game");
    await expectUnsaved(page);

    // The same switch through the command Palette proves Reopen is bound with the current selection, not a startup snapshot.
    await page.keyboard.press("F1");
    await page.getByLabel("Search commands and files").fill("Reopen Recent Project");
    const reopenCommand = page.getByRole("option", { name: /Reopen Recent Project/ });
    await expect(reopenCommand).not.toHaveAttribute("aria-disabled", "true");
    await page.keyboard.press("Enter");
    await expect(switchDialog).toContainText("Discard unsaved changes?");
    await switchDialog.getByRole("button", { name: "Discard changes" }).click();
    await expect(page.getByLabel("Game title")).toHaveValue("Alpha game");
    await expect(page.getByRole("tab", { name: /start\.prg/ })).toHaveCount(0);

    // Cross-root: the newly opened project's own program is what the editor shows next.
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await page.getByRole("treeitem", { name: "Prg, folder, closed", exact: true }).press("ArrowRight");
    await page.getByRole("treeitem", { name: /^start\.prg, program editor/ }).dblclick();
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("// alpha");

    // A recorded project whose folder is gone is refused, and the open project is left alone.
    rmSync(beta, { recursive: true, force: true });
    await page.locator("#recent-project").selectOption(betaId);
    await reopenButton.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#host-status")).toContainText("folder was replaced or moved");
    await expect(page.getByLabel("Game title")).toHaveValue("Alpha game");
    expect(errors).toEqual([]);
  } finally {
    await finishEditor(running, base);
  }
});

test("desktop recent-project reopening refuses a replacement folder at the same path", async () => {
  test.setTimeout(120_000);
  const base = realpathSync(mkdtempSync(join(tmpdir(), "tkr-desktop-replaced-root-")));
  const project = join(base, "Game");
  const userData = join(base, "user-data");
  const game = join(project, "Main", "game.gam");
  const bytes = mainBytes({ ...newProjectMainFile(), gameTitle: "Original game" });
  mkdirSync(dirname(game), { recursive: true });
  writeFileSync(game, bytes);
  let running: ElectronApplication | null = null;
  try {
    const first = await launchEditor(project, userData);
    running = first.app;
    await expect(first.page.getByLabel("Game title")).toHaveValue("Original game");
    await first.app.close();
    running = null;

    rmSync(project, { recursive: true });
    mkdirSync(dirname(game), { recursive: true });
    writeFileSync(game, bytes);
    const reopened = await launchEditor(null, userData);
    running = reopened.app;
    await expect(reopened.page.locator("#host-status")).toContainText("folder was replaced or moved");
    await expect(reopened.page.getByLabel("Game title")).toHaveCount(0);
    await expect(reopened.page.locator("#host-status")).not.toContainText(project);
  } finally {
    await finishEditor(running, base);
  }
});
