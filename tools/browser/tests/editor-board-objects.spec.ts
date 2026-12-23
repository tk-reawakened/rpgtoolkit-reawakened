import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { BinaryReader, readBoard } from "@tk-reawakened/core";
import { boardObjectsProofFiles, OBJECTS_BOARD, OBJECTS_ITEM, openObjectStorage, runBoardObjectsProof } from "@tk-reawakened/editor-vscode-test/board-objects-proof";
import { boardOutlineProofFiles, OUTLINE_BOARD, runBoardOutlineProof, runSplitBoardOutlineProof } from "@tk-reawakened/editor-vscode-test/board-outline-proof";
import { evaluateStoredRead } from "./support/stored-file.ts";

const SECOND_BOARD = "Game/Example/Boards/second-objects-proof.brd";

test.use({ screenshot: "only-on-failure" });
interface ProofWindow extends Window { __objectsFolder?: FileSystemDirectoryHandle }
async function read(page: Page, path: string): Promise<Uint8Array> {
  return new Uint8Array(await evaluateStoredRead(page, async (path) => {
    let directory = (window as ProofWindow).__objectsFolder;
    if (directory === undefined) throw new Error("The authored object folder is not open");
    const parts = path.split("/");
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
    return [...new Uint8Array(await (await (await directory.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer())];
  }, path));
}
async function openFile(page: Page, path: string, inSplit = false): Promise<void> {
  // The file tree is in the navigator's Files view (story 11.30); showing it again changes nothing.
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const tab = page.getByRole("tab", { name: new RegExp(`^${path.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  if (await tab.count()) await tab.click();
  else {
    for (const name of path.split("/").slice(0, -1)) {
      const folder = page.getByRole("treeitem", { name: new RegExp(`^${name}, folder`) });
      if (await folder.getAttribute("aria-expanded") !== "true") await folder.dblclick();
    }
    const name = path.split("/").at(-1)!;
    await page.getByRole("treeitem", { name: new RegExp(`^${name.replaceAll(".", "\\.")},`) }).dblclick();
  }
  if (inSplit) await expect(page.locator(".tkr-editor-slot-split")).toHaveAttribute("data-active-editor-pane", "true");
  else await expect(tab).toHaveAttribute("aria-selected", "true");
}

async function openBoardFixture(page: Page, authored: readonly { readonly path: string; readonly bytes: Uint8Array }[]): Promise<void> {
  const files = [
    { path: "Main/example.gam", bytes: [...readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url))] },
    ...authored.map((file) => ({ path: file.path, bytes: [...file.bytes] })),
  ];
  await page.addInitScript(async ({ files, name }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const file of files) {
      let directory = root;
      const parts = file.path.split("/");
      for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part, { create: true });
      const handle = await directory.getFileHandle(parts.at(-1)!, { create: true });
      const stream = await handle.createWritable(); await stream.write(new Uint8Array(file.bytes)); await stream.close();
    }
    (window as ProofWindow).__objectsFolder = root;
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
  }, { files, name: `TkrObjects-${randomUUID()}` });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
}

test("linked-board return appears only for a visit and restores primary editor focus", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const contents = boardObjectsProofFiles();
  await openBoardFixture(page, [...contents, { path: SECOND_BOARD, bytes: contents.find((file) => file.path === OBJECTS_BOARD)!.bytes }]);
  const inspector = () => page.locator(".tkr-board-inspector:visible");
  await openFile(page, OBJECTS_BOARD);
  await expect(page.getByRole("button", { name: "Return to board", exact: true })).toBeHidden();
  const boardSettings = inspector().locator(".tkr-board-properties");
  if (await boardSettings.getAttribute("open") === null) await boardSettings.locator("summary").first().click();
  await expect(boardSettings.getByRole("button", { name: "Return to board", exact: true })).toHaveCount(0);
  if (await boardSettings.getAttribute("open") !== null) await boardSettings.locator("summary").first().click();

  await page.keyboard.press("ControlOrMeta+Shift+p");
  const noVisitPalette = page.getByRole("dialog", { name: "Command palette", exact: true });
  const noVisitSearch = noVisitPalette.getByRole("combobox", { name: "Search commands and files" });
  await noVisitSearch.fill(">Return to board");
  const unavailableReturn = noVisitPalette.getByRole("button", { name: /Return to board/ });
  await expect(unavailableReturn).toBeVisible();
  await expect(unavailableReturn).toBeDisabled();
  await expect(unavailableReturn).toContainText("No linked visit");
  await page.screenshot({ path: testInfo.outputPath("return-to-board-no-visit.png"), fullPage: true });
  await page.keyboard.press("Escape");
  await expect(noVisitPalette).toBeHidden();

  const originSettings = inspector().locator(".tkr-board-properties");
  if (await originSettings.getAttribute("open") === null) await originSettings.locator("summary").first().click();
  await originSettings.getByLabel("North link", { exact: true }).fill("second-objects-proof.brd");
  const discardDraft = originSettings.getByRole("button", { name: "Discard properties draft", exact: true });
  await expect(discardDraft).toBeVisible();
  await originSettings.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(discardDraft).toBeHidden();
  await originSettings.getByRole("button", { name: "Open North link", exact: true }).click();
  await expect(page.getByRole("tab", { name: SECOND_BOARD, exact: true })).toHaveAttribute("aria-selected", "true");
  const targetSettings = inspector().locator(".tkr-board-properties");
  if (await targetSettings.getAttribute("open") === null) await targetSettings.locator("summary").first().click();
  await expect(targetSettings.getByRole("button", { name: "Return to board", exact: true })).toBeVisible();
  await targetSettings.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(page.getByRole("tab", { name: /Game\/Example\/Boards\/objects-proof\.brd/ })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".tkr-editor-slot-primary") !== null)).toBe(true);
  await expect(page.getByRole("button", { name: "Return to board", exact: true })).toBeHidden();
  await originSettings.getByRole("button", { name: "Open North link", exact: true }).click();
  await expect(page.getByRole("tab", { name: SECOND_BOARD, exact: true })).toHaveAttribute("aria-selected", "true");
  const paletteTargetSettings = inspector().locator(".tkr-board-properties");
  if (await paletteTargetSettings.getAttribute("open") === null) await paletteTargetSettings.locator("summary").first().click();
  await expect(paletteTargetSettings.getByRole("button", { name: "Return to board", exact: true })).toBeVisible();

  await page.keyboard.press("ControlOrMeta+Shift+p");
  const returnPalette = page.getByRole("dialog", { name: "Command palette", exact: true });
  const returnSearch = returnPalette.getByRole("combobox", { name: "Search commands and files" });
  await returnSearch.fill(">Return to board");
  await expect(returnPalette.getByRole("button", { name: /Return to board/ })).toBeEnabled();
  await returnSearch.press("Enter");
  await expect(returnPalette).toBeHidden();
  await expect(page.getByRole("tab", { name: /Game\/Example\/Boards\/objects-proof\.brd/ })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest(".tkr-editor-slot-primary") !== null)).toBe(true);
  await expect(page.getByRole("button", { name: "Return to board", exact: true })).toBeHidden();
  await page.screenshot({ path: testInfo.outputPath("return-to-board-primary.png"), fullPage: true });

  await page.keyboard.press("ControlOrMeta+Shift+p");
  const consumedPalette = page.getByRole("dialog", { name: "Command palette", exact: true });
  const consumedSearch = consumedPalette.getByRole("combobox", { name: "Search commands and files" });
  await consumedSearch.fill(">Return to board");
  await expect(consumedPalette.getByRole("button", { name: /Return to board/ })).toBeDisabled();
  await expect(consumedPalette.getByRole("button", { name: /Return to board/ })).toContainText("No linked visit");
  await page.keyboard.press("Escape");
  await expect(consumedPalette).toBeHidden();
  expect(errors).toEqual([]);
});

test("board objects render, edit, visit definitions and survive browser save and document recreation", async ({ page }, testInfo) => {
  // Paced OPFS, real canvas, Monaco and document recreation prove host behavior that a sub-second unit cannot.
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const contents = boardObjectsProofFiles();
  await openBoardFixture(page, [...contents, { path: SECOND_BOARD, bytes: contents.find((file) => file.path === OBJECTS_BOARD)!.bytes }]);
  const pane = () => page.locator(".tkr-editor-pane:not([hidden])");
  const board = () => pane().locator(".tkr-board");
  const inspector = () => page.locator(".tkr-board-inspector:visible");
  const visibleBoards = () => page.locator(".tkr-editor-pane:not([hidden]) .tkr-board");
  const focusView = async (view: Locator, mode: "tiles" | "sprites" | "vectors"): Promise<void> => {
    await view.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
    await view.locator(`[role="menuitemradio"][data-board-mode="${mode}"]`).click();
    await expect.poll(() => view.evaluate((element) => element.closest('[data-active-editor-pane="true"]') !== null)).toBe(true);
  };
  const settle = () => page.waitForTimeout(80);
  await openFile(page, OBJECTS_BOARD);
  await expect(page.getByRole("button", { name: "Return to board", exact: true })).toBeHidden();
  await expect(inspector().locator(".tkr-board-inspector-header p")).toHaveAttribute("title", OBJECTS_BOARD);


  await openFile(page, SECOND_BOARD);
  await expect(inspector().locator(".tkr-board-inspector-header p")).toHaveAttribute("title", SECOND_BOARD);
  await openFile(page, OBJECTS_BOARD);
  const originalBytes = await read(page, OBJECTS_BOARD);
  await page.locator('[data-command="browser.splitView"]').click();
  await settle();
  await expect(visibleBoards()).toHaveCount(2);
  const firstView = page.locator(".tkr-editor-slot-primary .tkr-editor-pane:not([hidden]) .tkr-board");
  const secondView = page.locator(".tkr-editor-slot-split .tkr-board");
  await focusView(firstView, "tiles");
  await firstView.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
  await firstView.locator('[role="menuitemradio"][data-board-mode="sprites"]').click();
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  await firstView.locator(".tkr-board-zoom-in").click();
  const firstZoom = await firstView.locator(".tkr-board-zoom").innerText();
  await focusView(secondView, "tiles");
  await secondView.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
  await secondView.locator('[role="menuitemradio"][data-board-mode="vectors"]').click();
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  await secondView.locator(".tkr-board-zoom-in").click();
  await secondView.locator(".tkr-board-zoom-in").click();
  const secondZoom = await secondView.locator(".tkr-board-zoom").innerText();
  expect(secondZoom).not.toBe(firstZoom);
  await focusView(firstView, "sprites");
  await expect(inspector().getByLabel("Item definition", { exact: true })).toHaveValue("objects-chest.itm");
  await expect(firstView.locator(".tkr-board-zoom")).toHaveText(firstZoom);
  await focusView(secondView, "vectors");
  await expect(inspector().getByLabel("Type", { exact: true })).toHaveValue("1");
  await expect(secondView.locator(".tkr-board-zoom")).toHaveText(secondZoom);

  // A real edit saved from one view is undone through the other view's shared document history.
  await focusView(firstView, "sprites");
  await inspector().getByLabel("X pixel (bottom-centre)", { exact: true }).fill("208");
  await inspector().getByRole("button", { name: "Apply", exact: true }).click();
  await settle();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await settle();
  await expect(firstView.locator(".tkr-board-state")).toHaveText("All changes saved");
  const editedBytes = await read(page, OBJECTS_BOARD);
  expect(editedBytes).not.toEqual(originalBytes);
  const editedBoard = readBoard(new BinaryReader(editedBytes));
  if (!editedBoard.ok) throw new Error(editedBoard.error.message);
  expect(editedBoard.value.sprites[1]?.x).toBe(208);
  await focusView(secondView, "vectors");
  await secondView.locator(".tkr-board-undo").click();
  await settle();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await settle();
  await expect(secondView.locator(".tkr-board-state")).toHaveText("All changes saved");
  expect(await read(page, OBJECTS_BOARD)).toEqual(originalBytes);
  await expect(inspector().getByLabel("Type", { exact: true })).toHaveValue("1");

  // A linked document opened from a split returns to that exact view, not an existing primary tab for the same file.
  await secondView.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
  await secondView.locator('[role="menuitemradio"][data-board-mode="programs"]').click();
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  await inspector().getByRole("button", { name: "Open program", exact: true }).click();
  await expect(page.getByRole("tab", { name: /objects-link\.prg$/, selected: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Return to board", exact: true })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+p");
  const returnPalette = page.getByRole("dialog", { name: "Command palette", exact: true });
  const returnSearch = returnPalette.getByRole("combobox", { name: "Search commands and files" });
  await returnSearch.fill(">Return to board");
  const availableReturn = returnPalette.getByRole("button", { name: /Return to board/ });
  await expect(availableReturn).toBeEnabled();
  await returnSearch.press("Enter");
  await expect(returnPalette).toBeHidden();
  await expect(page.getByRole("button", { name: "Return to board", exact: true })).toBeHidden();
  await expect(inspector().getByLabel("Program file", { exact: true })).toHaveValue("objects-link.prg");
  await expect(secondView.locator(".tkr-board-zoom")).toHaveText(secondZoom);
  const returnedSettings = inspector().locator(".tkr-board-properties");
  if (await returnedSettings.getAttribute("open") === null) await returnedSettings.locator("summary").first().click();
  await expect(returnedSettings).toHaveAttribute("open", "");
  await expect(returnedSettings.getByRole("button", { name: "Return to board", exact: true })).toHaveCount(0);
  if (await returnedSettings.getAttribute("open") !== null) await returnedSettings.locator("summary").first().click();
  await openFile(page, OBJECTS_BOARD);
  await expect(inspector().getByLabel("Item definition", { exact: true })).toHaveValue("objects-chest.itm");

  // Two different boards stay on screen; keyboard Undo and the header Save target the chosen split, not the tab strip.
  await page.getByRole("combobox", { name: "Document in second pane", exact: true }).selectOption({ label: SECOND_BOARD });
  await expect(visibleBoards()).toHaveCount(2);
  await focusView(secondView, "sprites");
  await expect(inspector().locator(".tkr-board-inspector-header p")).toHaveAttribute("title", SECOND_BOARD);
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  const otherX = inspector().getByLabel("X pixel (bottom-centre)", { exact: true });
  const originalOtherX = await otherX.inputValue();
  const originalOtherBytes = await read(page, SECOND_BOARD);
  await otherX.fill("219");
  await inspector().getByRole("button", { name: "Apply", exact: true }).click();
  await expect(secondView.locator(".tkr-board-state")).not.toHaveText("All changes saved");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect.poll(async () => {
    const parsed = readBoard(new BinaryReader(await read(page, SECOND_BOARD)));
    return parsed.ok ? parsed.value.sprites[1]?.x : null;
  }).toBe(219);
  expect(await read(page, OBJECTS_BOARD)).toEqual(originalBytes);
  await focusView(firstView, "sprites");
  await expect(inspector().locator(".tkr-board-inspector-header p")).toHaveAttribute("title", OBJECTS_BOARD);
  await focusView(secondView, "sprites");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(otherX).toHaveValue(originalOtherX);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect.poll(() => read(page, SECOND_BOARD)).toEqual(originalOtherBytes);

  await page.locator('[data-command="browser.closeSplitView"]').click();
  await settle();
  await expect(visibleBoards()).toHaveCount(1);
  await openFile(page, SECOND_BOARD);
  const secondDocumentBoard = page.locator(".tkr-editor-pane:not([hidden]) .tkr-board");
  await expect(inspector().locator(".tkr-board-inspector-header p")).toHaveAttribute("title", SECOND_BOARD);
  await secondDocumentBoard.locator('[data-command="board.showSettings"]').click();
  await expect(inspector().locator(".tkr-board-properties")).toHaveAttribute("open", "");
  await expect(secondDocumentBoard.locator("canvas.tkr-board-canvas")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("board-inspector-light-normal.png"), fullPage: true, animations: "disabled" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: testInfo.outputPath("board-inspector-dark.png"), fullPage: true, animations: "disabled" });
  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await page.screenshot({ path: testInfo.outputPath("board-inspector-forced-colors.png"), fullPage: true, animations: "disabled" });
  await page.emulateMedia({ forcedColors: "none" });
  await page.getByRole("button", { name: "Collapse right inspector", exact: true }).click();
  await expect(inspector()).toHaveCount(0);
  await expect(secondDocumentBoard.locator("canvas.tkr-board-canvas")).toBeVisible();
  await secondDocumentBoard.getByRole("button", { name: "Show Board Inspector", exact: true }).click();
  await expect(inspector()).toBeVisible();
  await expect(inspector().locator(".tkr-board-properties")).toHaveAttribute("open", "");

  await page.setViewportSize({ width: 800, height: 850 });
  await expect(secondDocumentBoard.locator("canvas.tkr-board-canvas")).toBeVisible();
  await page.getByRole("button", { name: "Collapse right inspector", exact: true }).click();
  await expect(inspector()).toHaveCount(0);
  await expect(secondDocumentBoard.locator("canvas.tkr-board-canvas")).toBeVisible();
  await secondDocumentBoard.getByRole("button", { name: "Show Board Inspector", exact: true }).click();
  await expect(inspector()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("board-inspector-narrow.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole("button", { name: `Close ${SECOND_BOARD}`, exact: true }).click();
  await page.getByRole("button", { name: `Close ${OBJECTS_BOARD}`, exact: true }).click();
  await expect(page.getByRole("tab", { name: SECOND_BOARD, exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: OBJECTS_BOARD, exact: true })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Board inspector", exact: true })).toBeHidden();
  await openFile(page, OBJECTS_BOARD);

  await runBoardObjectsProof({
    inspector,
    page,
    read: (path) => read(page, path),
    openBoard: async (path) => { await openFile(page, path); await expect(board()).toBeVisible(); return board(); },
    setGuidePreferences: async (values) => {
      await page.getByRole("button", { name: "Application menu" }).click();
      await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
      await page.getByRole("menuitem", { name: "Editor Preferences…", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Editor preferences" });
      for (const [key, value] of Object.entries(values)) {
        const field = dialog.locator(`[data-preference="${key}"]`);
        if (typeof value === "boolean") await field.getByRole("checkbox").setChecked(value);
        else if (key === "board.startLocationDisplay") await field.getByRole("combobox").first().selectOption(value);
        else {
          await field.getByRole("textbox").fill(value);
          await field.getByRole("textbox").press("Enter");
        }
        await expect(field.getByText("Using your setting.")).toBeVisible();
      }
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
    },
    chooseAsset: async (reference) => {
      const picker = page.getByRole("dialog", { name: /Choose item/i });
      await expect(picker).toBeVisible();
      await picker.getByRole("option", { name: reference, exact: true }).click();
      await picker.getByRole("button", { name: `Use ${reference}…`, exact: true }).click();
      await page.getByRole("button", { name: "Use it", exact: true }).click();
      await expect(picker).toBeHidden();
      await page.waitForTimeout(100);
    },
    reopenBoard: async (path) => {
      await page.getByRole("button", { name: `Close ${path}`, exact: true }).click();
      await expect(page.getByRole("tab", { name: path, exact: true })).toHaveCount(0);
      await openFile(page, path); await expect(board()).toBeVisible(); return board();
    },
    save: async (editor) => {
      await page.getByRole("button", { name: "Save active editor", exact: true }).click();
      await expect(editor.locator(".tkr-board-state")).toHaveText("All changes saved");
      await page.waitForTimeout(80);
    },
    undo: (editor) => editor.locator(".tkr-board-undo").click(),
    redo: (editor) => editor.locator(".tkr-board-redo").click(),
    expectProgram: async (path, text) => {
      await expect(page.getByRole("tab", { name: path, exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(pane().locator(".monaco-editor")).toContainText(text);
    },
    expectItem: async (path, name) => {
      await expect(page.getByRole("tab", { name: path, exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(pane().getByRole("region", { name: "item sprite graphics", exact: true })).toBeVisible();
      // The item's name is the document header's title, as for characters and enemies.
      await expect(pane().locator(".tkr-definition-header-item h2")).toContainText(name);
    },
    returnToBoard: async () => {
      await page.getByRole("button", { name: "Return to board", exact: true }).click();
      await expect(board()).toBeVisible(); return board();
    },
    settle: () => page.waitForTimeout(80),
  }, expect);
  await page.screenshot({ path: testInfo.outputPath("board-objects.png"), fullPage: true });

  // Closing the primary tab leaves the split as the last editor. Project switching must still settle its unsaved edit.
  await page.locator('[data-command="browser.splitView"]').click();
  await expect(visibleBoards()).toHaveCount(2);
  await page.getByRole("button", { name: `Close ${OBJECTS_BOARD}`, exact: true }).click();
  await expect(page.getByRole("tab", { name: OBJECTS_BOARD, exact: true })).toHaveCount(0);
  const onlySplit = page.locator(".tkr-editor-slot-split .tkr-board");
  await expect(onlySplit.locator("canvas.tkr-board-canvas")).toBeVisible();
  await onlySplit.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
  await onlySplit.locator('[data-command="board.modeSprites"]').click();
  await openFile(page, OBJECTS_BOARD, true);
  await expect(page.getByRole("tab", { name: OBJECTS_BOARD, exact: true })).toHaveCount(0);
  await expect(onlySplit.locator(".tkr-board-mode-current")).toHaveAttribute("data-board-mode-current", "sprites");
  await page.getByRole("tab", { name: OBJECTS_ITEM, exact: true }).click();
  await expect(inspector()).toBeHidden();
  // An item owns the right drawer as the Item inspector, as a character does, instead of the generic Tileset dock.
  await expect(page.getByRole("complementary", { name: "Item inspector", exact: true })).toBeVisible();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await focusView(onlySplit, "sprites");
  await expect(inspector()).toBeVisible();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await onlySplit.locator('[data-command="board.showSettings"]').click();
  await expect(inspector().locator(".tkr-board-properties")).toHaveAttribute("open", "");
  const music = inspector().getByLabel("Background music", { exact: true });
  await music.fill("split-only.mid");
  await inspector().locator(".tkr-board-properties").getByRole("button", { name: "Apply", exact: true }).click();
  const diskBeforeSplitClose = await read(page, OBJECTS_BOARD);
  const nextSession = page.locator("#open-session");
  await nextSession.setInputFiles("docs/spec/examples/versions/main/main_minor4.gam");
  const confirmation = page.getByRole("dialog").filter({ hasText: "Save the changes" });
  await expect(confirmation).toContainText(OBJECTS_BOARD);
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(onlySplit).toBeVisible();
  expect(await read(page, OBJECTS_BOARD)).toEqual(diskBeforeSplitClose);
  await nextSession.setInputFiles("docs/spec/examples/versions/main/main_minor4.gam");
  await expect(confirmation).toContainText(OBJECTS_BOARD);
  await confirmation.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("tab", { name: "main_minor4.gam", exact: true })).toBeVisible();
  const persisted = readBoard(new BinaryReader(await read(page, OBJECTS_BOARD)));
  if (!persisted.ok) throw new Error(persisted.error.message);
  expect(persisted.value.properties.backgroundMusic).toBe("split-only.mid");

  expect(errors).toEqual([]);
});

test("Return to board refuses safely when its origin file is unavailable", async ({ page }) => {
  page.setDefaultTimeout(10_000);
  await openBoardFixture(page, boardObjectsProofFiles());
  await openFile(page, OBJECTS_BOARD);

  const board = page.locator(".tkr-editor-pane:not([hidden]) .tkr-board");
  await board.locator(".tkr-board-mode-menu > button").click();
  await board.locator('[role="menuitemradio"][data-board-mode="programs"]').click();
  const inspector = page.locator(".tkr-board-inspector:visible");
  await openObjectStorage(inspector);
  await inspector.getByLabel("Stored slot", { exact: true }).selectOption("1");
  await inspector.getByRole("button", { name: "Open program", exact: true }).click();
  await expect(page.getByRole("tab", { name: /objects-link\.prg$/, selected: true })).toBeVisible();

  await page.getByRole("button", { name: `Close ${OBJECTS_BOARD}`, exact: true }).click();
  await page.evaluate(async (path) => {
    let directory = (window as ProofWindow).__objectsFolder;
    if (directory === undefined) throw new Error("The authored object folder is not open");
    const parts = path.split("/");
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
    await directory.removeEntry(parts.at(-1)!);
  }, OBJECTS_BOARD);

  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(page.locator(".tkr-visit-message")).toContainText("Nothing was changed.");
  await expect(page.locator(".tkr-visit-message")).toContainText("no longer open");
  await expect(page.getByRole("tab", { name: /objects-link\.prg$/, selected: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Return to board", exact: true })).toBeHidden();
});

test("the board scene outline, canvas and inspector share one keyboard-accessible selection", async ({ page }, testInfo) => {
  // The same byte-checked journey runs against a real canvas and against the packaged VS Code editor.
  test.setTimeout(65_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openBoardFixture(page, boardOutlineProofFiles());
  const board = () => page.locator(".tkr-editor-pane:not([hidden]) .tkr-board");
  const open = async (path: string): Promise<Locator> => {
    await openFile(page, path);
    await expect(board()).toHaveAttribute("data-board-path", path);
    return board();
  };
  await runBoardOutlineProof({
    page,
    read: (path) => read(page, path),
    openBoard: open,
    inspector: () => page.locator(".tkr-board-inspector:visible"),
    expectProgram: async (path) => {
      await expect(page.getByRole("tab", { name: path, exact: true })).toHaveAttribute("aria-selected", "true");
      await expect(page.locator(".tkr-editor-pane:not([hidden]) .monaco-editor")).toBeVisible();
    },
    returnToBoard: async () => {
      await page.getByRole("button", { name: "Return to board", exact: true }).click();
      await expect(board()).toHaveAttribute("data-board-path", OUTLINE_BOARD);
      return board();
    },
    save: async (editor) => {
      await page.getByRole("button", { name: "Save active editor", exact: true }).click();
      await expect(editor.locator(".tkr-board-state")).toHaveText("All changes saved");
    },
    undo: (editor) => editor.locator(".tkr-board-undo").click(),
    redo: (editor) => editor.locator(".tkr-board-redo").click(),
    reopenBoard: async (path) => {
      await page.getByRole("button", { name: `Close ${path}`, exact: true }).click();
      await expect(page.getByRole("tab", { name: path, exact: true })).toHaveCount(0);
      return open(path);
    },
    settle: () => page.waitForTimeout(80),
  }, expect);
  const summary = board().getByText("Scene outline", { exact: true });
  if (!await summary.evaluate((element) => element.closest("details")?.open === true)) await summary.click();
  await summary.scrollIntoViewIfNeeded();
  const stageLayout = () => board().locator(".tkr-board-stage").evaluate((stage) => {
    const outline = stage.querySelector(".tkr-board-outline")!.getBoundingClientRect();
    const picture = stage.querySelector(".tkr-board-picture")!.getBoundingClientRect();
    return { beside: outline.right <= picture.left, stacked: outline.bottom <= picture.top, clipped: stage.scrollWidth > stage.clientWidth + 1 };
  });
  await expect.poll(stageLayout).toEqual({ beside: true, stacked: false, clipped: false });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: testInfo.outputPath("board-outline-wide.png"), animations: "disabled" });
  // Below the stage's 40rem container width the shelf stacks above the canvas (#2978 puts it beside the canvas from 40rem).
  await page.setViewportSize({ width: 600, height: 850 });
  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await page.getByRole("button", { name: "Collapse left sidebar", exact: true }).click();
  await page.getByRole("button", { name: "Collapse right inspector", exact: true }).click();
  await expect(summary).toBeVisible();
  await expect(board().locator("canvas.tkr-board-canvas")).toBeVisible();
  await expect.poll(stageLayout).toEqual({ beside: false, stacked: true, clipped: false });
  await summary.press("Enter");
  await expect(summary).toBeFocused();
  await expect(board().getByRole("button", { name: "Wall 2", exact: true })).toBeHidden();
  await summary.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("board-outline-narrow-contrast.png"), animations: "disabled" });
  await summary.press("Enter");
  await expect(board().getByRole("button", { name: "Wall 2", exact: true })).toBeVisible();
  await board().getByRole("button", { name: "Show Board Inspector", exact: true }).click();
  await page.getByRole("button", { name: "Expand left sidebar", exact: true }).click();

  await page.emulateMedia({ colorScheme: "dark", forcedColors: "none" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator('[data-command="browser.splitView"]').click();
  const primary = page.locator(".tkr-editor-slot-primary .tkr-editor-pane:not([hidden]) .tkr-board");
  const duplicate = page.locator(".tkr-editor-slot-split .tkr-board");
  const walls = (pane: Locator) => pane.getByRole("button", { name: "Lock Walls edits", exact: true });
  await duplicate.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
  await duplicate.locator('[role="menuitemradio"][data-board-mode="vectors"]').click();
  await expect(page.locator(".tkr-editor-slot-split")).toHaveAttribute("data-active-editor-pane", "true");
  const duplicateOutline = duplicate.getByText("Scene outline", { exact: true });
  if (!await duplicateOutline.evaluate((element) => element.closest("details")?.open === true)) await duplicateOutline.click();
  await openObjectStorage(page.locator(".tkr-board-inspector:visible"));
  await page.locator(".tkr-board-inspector:visible").getByLabel("Stored slot", { exact: true }).focus();
  await page.keyboard.press("ControlOrMeta+Shift+p");
  const palette = page.getByRole("dialog", { name: "Command palette", exact: true });
  await palette.getByRole("combobox", { name: "Search commands and files" }).fill(">Lock/Unlock Walls edits");
  await palette.getByRole("button", { name: /Lock\/Unlock Walls edits/ }).click();
  await expect(walls(duplicate)).toHaveAttribute("aria-pressed", "true");
  await expect(walls(primary)).toHaveAttribute("aria-pressed", "false");
  await runSplitBoardOutlineProof({
    first: primary,
    second: duplicate,
    read: (path) => read(page, path),
    focus: async (view) => {
      await view.locator("canvas.tkr-board-canvas").focus();
      return page.locator(".tkr-board-inspector:visible");
    },
    save: async (view) => {
      await page.getByRole("button", { name: "Save active editor", exact: true }).click();
      await expect(view.locator(".tkr-board-state")).toHaveText("All changes saved");
    },
    expectProgram: async (path) => {
      await expect(page.getByRole("tab", { name: path, exact: true })).toHaveAttribute("aria-selected", "true");
    },
    returnToSecond: async () => {
      await page.getByRole("button", { name: "Return to board", exact: true }).click();
      await expect(page.locator(".tkr-editor-slot-split")).toHaveAttribute("data-active-editor-pane", "true");
      if (!await primary.isVisible()) await page.getByRole("tab", { name: OUTLINE_BOARD, exact: true }).click();
      return [primary, duplicate] as const;
    },
    revealFromPalette: async (button) => {
      await button.focus();
      await page.keyboard.press("ControlOrMeta+Shift+p");
      await palette.getByRole("combobox", { name: "Search commands and files" }).fill(">Reveal Selected Layer");
      await palette.getByRole("button", { name: /Reveal Selected Layer/ }).click();
    },
  }, expect);
  expect(errors).toEqual([]);
});
