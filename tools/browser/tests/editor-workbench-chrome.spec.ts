import { expectSaved, expectUnsaved } from "./support/document-state.ts";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createEmptyMainFile, writeMainFile } from "@tk-reawakened/core";

const example = (path: string): number[] => Array.from(readFileSync(new URL(`../../../docs/spec/examples/game/${path}`, import.meta.url)));

interface ProofWindow extends Window {
  __tkrChromeTestFolder?: FileSystemDirectoryHandle;
  __tkrHoldBLoad?: boolean;
  __tkrBReadStarted?: number;
  __tkrReleaseBReads?: Array<() => void>;
}
test("cross-game split shelf binds its layout and brush session to the focused game", async ({ page }, testInfo) => {
  const mainA = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  const mainB = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "B" });
  if (!mainA.ok || !mainB.ok) throw new Error("The proof main files must serialize");
  const files = Object.fromEntries(Object.entries({
    "Main/A.gam": mainA.value,
    "Main/B.gam": mainB.value,
    "Game/A/Boards/village.brd": example("Game/Example/Boards/village.brd"),
    "Game/A/Tiles/shared.tst": example("Game/Example/Tiles/village.tst"),
    "Game/B/Tiles/shared.tst": example("Game/Example/Tiles/village.tst"),
  }).map(([path, bytes]) => [path, Buffer.from(bytes).toString("base64")]));
  const folder = `WorkbenchGameOwner-${randomUUID()}`;
  await page.addInitScript(({ encodedFiles, folderName }) => {
    const proof = window as ProofWindow;
    const nativeGetFile = FileSystemFileHandle.prototype.getFile;
    Object.defineProperty(FileSystemFileHandle.prototype, "getFile", {
      configurable: true,
      value: function (this: FileSystemFileHandle): Promise<File> {
        if (this.name !== "shared.tst" || proof.__tkrHoldBLoad !== true) return nativeGetFile.call(this);
        proof.__tkrBReadStarted = (proof.__tkrBReadStarted ?? 0) + 1;
        const { promise, resolve, reject } = Promise.withResolvers<File>();
        const release = () => { void nativeGetFile.call(this).then(resolve, reject); };
        (proof.__tkrReleaseBReads ??= []).push(release);
        return promise;
      },
    });
    const setup = (async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folderName, { create: true });
      for (const [path, encoded] of Object.entries(encodedFiles)) {
        const parts = path.split("/");
        const name = parts.pop()!;
        let parent = root;
        for (const part of parts) parent = await parent.getDirectoryHandle(part, { create: true });
        const bytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
        const writable = await (await parent.getFileHandle(name, { create: true })).createWritable();
        await writable.write(bytes);
        await writable.close();
      }
      Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
      proof.__tkrChromeTestFolder = root;
    })();
    return setup;
  }, { encodedFiles: files, folderName: folder });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrChromeTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game in project")).toHaveValue("Main/A.gam");
  await page.getByRole("button", { name: "Open selected game", exact: true }).click();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const mainFolder = page.getByRole("treeitem", { name: /^Main, folder/ });
  if (await mainFolder.getAttribute("aria-expanded") !== "true") await mainFolder.dblclick();
  const aTab = page.getByRole("tab", { name: "Main/A.gam", exact: true });
  await expect(aTab).toBeVisible();
  await aTab.click();
  await expect(page.locator("#tkr-panel-tileset")).toBeHidden();
  const rightToggle = page.getByRole("button", { name: "Expand right inspector", exact: true });
  await expect(rightToggle).toBeVisible();
  await rightToggle.click();
  await expect(page.locator("#tkr-panel-tileset")).toBeVisible();
  const browser = page.getByRole("complementary", { name: "Tileset", exact: true }).locator(".tkr-tileset-browser");
  const aSource = browser.getByRole("combobox", { name: "Source", exact: true });
  await expect(aSource).toHaveValue("Game/A/Tiles/shared.tst");
  const aTile = browser.locator('[data-browser-reference]').filter({ hasText: "shared.tst tile 1" }).first();
  await expect(aTile).toBeVisible();
  await aTile.locator(".tkr-tileset-browser-select-brush").click();
  await expect(aTile.locator(".tkr-tileset-browser-source")).toHaveAttribute("aria-pressed", "true");
  const staleAction = await aTile.locator(".tkr-tileset-browser-select-brush").elementHandle();
  expect(staleAction).not.toBeNull();

  await page.evaluate(() => { (window as ProofWindow).__tkrHoldBLoad = true; });
  const bMainFile = page.getByRole("treeitem", { name: /^B\.gam,/ });
  await bMainFile.dblclick();
  const bMainTab = page.getByRole("tab", { name: "Main/B.gam", exact: true });
  await expect(bMainTab).toBeVisible();
  await bMainTab.click();
  await expect(bMainTab).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrBReadStarted ?? 0)).toBeGreaterThan(0);

  const bSource = browser.getByRole("combobox", { name: "Source", exact: true });
  await expect(bSource).toHaveValue("Game/B/Tiles/shared.tst");
  const bList = browser.getByRole("list", { name: "Tiles and assets", exact: true });
  await expect(bList.getByRole("listitem")).toHaveCount(0);
  expect(await staleAction!.evaluate((element) => element.isConnected)).toBe(false);
  await staleAction!.dispatchEvent("click");
  await page.evaluate(() => {
    const proof = window as ProofWindow;
    for (const release of [...(proof.__tkrReleaseBReads ?? [])]) release();
    proof.__tkrReleaseBReads = [];
    proof.__tkrHoldBLoad = false;
  });
  const bTile = browser.locator('[data-browser-reference]').filter({ hasText: "shared.tst tile 1" }).first();
  await expect(bTile).toBeVisible();
  await expect(bTile.locator(".tkr-tileset-browser-source")).toHaveAttribute("aria-pressed", "false");

  await aTab.click();
  const aTileAgain = browser.locator('[data-browser-reference]').filter({ hasText: "shared.tst tile 1" }).first();
  await expect(aTileAgain.locator(".tkr-tileset-browser-source")).toHaveAttribute("aria-pressed", "true");
  const splitStaleAction = await aTileAgain.locator(".tkr-tileset-browser-select-brush").elementHandle();
  expect(splitStaleAction).not.toBeNull();

  const bReadsBeforeSettings = await page.evaluate(() => (window as ProofWindow).__tkrBReadStarted ?? 0);
  await page.evaluate(() => { (window as ProofWindow).__tkrHoldBLoad = true; });
  const expandFolder = async (name: RegExp): Promise<void> => {
    const item = page.getByRole("treeitem", { name });
    if (await item.getAttribute("aria-expanded") !== "true") await item.press("ArrowRight");
    await expect(item).toHaveAttribute("aria-expanded", "true");
  };
  // Game B's settings: explicit drawer choices keep following the focused game's layout and brush session.
  await expandFolder(/^Main, folder/);
  await page.getByRole("treeitem", { name: /^B\.gam,/ }).dblclick();
  const bSettingsTab = page.getByRole("tab", { name: /B\.gam/ }).first();
  await expect(bSettingsTab).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrBReadStarted ?? 0)).toBeGreaterThan(bReadsBeforeSettings);

  await expandFolder(/^Game, folder/);

  await expandFolder(/^A, folder/);
  await expandFolder(/^Boards, folder/);
  await page.getByRole("treeitem", { name: /^village\.brd,/ }).dblclick();
  const aBoardTab = page.getByRole("tab", { name: /village\.brd/ }).first();
  await expect(aBoardTab).toBeVisible();
  await aBoardTab.click();
  const primaryPane = page.locator(".tkr-editor-slot-primary");
  await expect(primaryPane.locator(".tkr-board")).toBeVisible();
  await page.locator('[data-command="browser.splitView"]').click();
  const splitPicker = page.getByRole("combobox", { name: "Document in second pane", exact: true });
  await expect(splitPicker).toBeVisible();
  const bReadsBeforeSplitFocus = await page.evaluate(() => (window as ProofWindow).__tkrBReadStarted ?? 0);
  await splitPicker.selectOption({ label: "Main/B.gam" });
  const splitPane = page.locator(".tkr-editor-slot-split");
  await splitPane.focus();
  await expect(splitPane).toHaveAttribute("data-active-editor-pane", "true");
  await expect(primaryPane.locator(".tkr-board")).toBeVisible();
  await expect(splitPane.locator(".tkr-settings-header")).toBeVisible();
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrBReadStarted ?? 0)).toBeGreaterThan(bReadsBeforeSplitFocus);
  await expect(bSource).toHaveValue("Game/B/Tiles/shared.tst");
  await expect(bList.getByRole("listitem")).toHaveCount(0);
  expect(await splitStaleAction!.evaluate((element) => element.isConnected)).toBe(false);
  await splitStaleAction!.dispatchEvent("click");

  await page.evaluate(() => {
    const proof = window as ProofWindow;
    for (const release of [...(proof.__tkrReleaseBReads ?? [])]) release();
    proof.__tkrReleaseBReads = [];
    proof.__tkrHoldBLoad = false;
  });
  await expect(bTile).toBeVisible();
  await expect(bTile.locator(".tkr-tileset-browser-source")).toHaveAttribute("aria-pressed", "false");
  const bTileTwo = browser.locator('[data-browser-reference]').filter({ hasText: "shared.tst tile 2" }).first();
  const bBrush = bTileTwo.locator(".tkr-tileset-browser-source");
  await expect(bBrush).toHaveAttribute("aria-pressed", "false");
  await bTileTwo.locator(".tkr-tileset-browser-select-brush").click();
  await expect(bBrush).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath("browser-workbench-cross-game-context.png"), fullPage: true });

  await aTab.click();
  await expect(aTab).toHaveAttribute("aria-selected", "true");
  await expect(splitPane.locator(".tkr-settings-header")).toBeVisible();
  await expect(aSource).toHaveValue("Game/A/Tiles/shared.tst");
  await expect(aTileAgain.locator(".tkr-tileset-browser-source")).toHaveAttribute("aria-pressed", "true");
  const aTileTwo = browser.locator('[data-browser-reference]').filter({ hasText: "shared.tst tile 2" }).first();
  await expect(aTileTwo.locator(".tkr-tileset-browser-source")).toHaveAttribute("aria-pressed", "false");
});

async function openBoard(page: Page): Promise<void> {
  const files = [
    { path: "Main/example.gam", bytes: example("Main/example.gam") },
    { path: "Boards/village.brd", bytes: example("Game/Example/Boards/village.brd") },
    { path: "Tiles/village.tst", bytes: example("Game/Example/Tiles/village.tst") },
    { path: "Tiles/water.tan", bytes: example("Game/Example/Tiles/water.tan") },
  ];
  await page.addInitScript(async ({ inputs, name }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const input of inputs) {
      let parent = root;
      const parts = input.path.split("/");
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
      if ((await file.getFile()).size > 0) continue;
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    (window as ProofWindow).__tkrChromeTestFolder = root;
  }, { inputs: files, name: `TkrWorkbenchChrome-${randomUUID()}` });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrChromeTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: /^Boards, folder/ }).dblclick();
  await page.getByRole("treeitem", { name: /^village\.brd,/ }).dblclick();
}

test("split editor is disabled with no open editor", async ({ page }) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Close Boards/village.brd", exact: true }).click();
  await page.getByRole("button", { name: "Close Main/example.gam", exact: true }).click();
  const split = page.getByRole("button", { name: "Split editor", exact: true });
  await expect(split).toBeVisible();
  await expect(split).toHaveAccessibleName("Split editor");
  await expect(split).toBeDisabled();
  await expect(page.getByRole("combobox", { name: "Document in second pane", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Command palette", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox", { name: "Search commands and files" }).fill(">split editor");
  const option = palette.getByRole("option", { name: /Split editor/ });
  await expect(option).toHaveAttribute("aria-disabled", "true");
  await expect(option).toHaveAccessibleDescription(/.+/);
});

test("the palette keeps old search terms and returns focus to its header and menu invokers", async ({ page }) => {
  await openBoard(page);
  const trigger = page.getByRole("button", { name: "Command palette", exact: true });
  const menu = page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true });
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await expect(trigger).toContainText("Command Palette");
  await trigger.press("Enter");
  await expect(search).toHaveAccessibleDescription(/> Commands only/);
  await search.fill(">view: toggle game accordion");
  const game = page.getByRole("option").filter({ hasText: "Toggle Game" });
  await expect(game.getByText("Toggle Game", { exact: true })).toBeVisible();
  await search.press("Escape");
  await expect(trigger).toBeFocused();

  await menu.click();
  await page.getByRole("menuitem", { name: "Go", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Go to File\b/ }).click();
  await expect(search).toBeFocused();
  await search.press("Escape");
  await expect(menu).toBeFocused();

  // Ctrl+P reaches the same search, also from the board (#5266).
  const board = page.getByRole("img", { name: "The board as the engine draws it" });
  await board.press("Control+p");
  await expect(search).toBeFocused();
  await search.fill("village.tst");
  await expect(page.getByRole("option").filter({ hasText: "Tiles/village.tst" })).toBeVisible();
  await search.press("Escape");
  await expect(board).toBeFocused();

  await menu.press("Control+Shift+p");
  await expect(search).toBeFocused();
  await search.fill("village.brd");
  await expect(page.getByRole("option").filter({ hasText: "Boards/village.brd" })).toBeVisible();
  await search.press("Escape");
  await expect(menu).toBeFocused();
});

test("navigator disclosures and editable Game settings", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openBoard(page);
  await page.getByRole("button", { name: "Game", exact: true }).click();

  const game = page.getByRole("region", { name: "Game", exact: true });
  const boards = game.getByRole("group", { name: "Boards", exact: true });
  const boardToggle = boards.locator(".tkr-game-group-toggle");
  const gameChevronMarkup = await boardToggle.locator(".tkr-nav-chevron svg").evaluate((svg) => svg.innerHTML);
  const gameBoardIconMarkup = await game.getByRole("button", { name: "Boards/village.brd", exact: true }).locator("svg").evaluate((svg) => svg.innerHTML);
  await expect(boardToggle).toHaveAttribute("aria-expanded", "true");
  await expect(boardToggle.locator(".tkr-nav-chevron svg")).toHaveCSS("transform", /matrix/);
  await boardToggle.focus();
  await boardToggle.press("Enter");
  await expect(boardToggle).toHaveAttribute("aria-expanded", "false");
  await expect(boards.getByRole("list")).toBeHidden();
  await expect(boardToggle.locator(".tkr-nav-chevron svg")).toHaveCSS("transform", "none");
  await boardToggle.press("Enter");
  await expect(boards.getByRole("list")).toBeVisible();

  const settings = page.getByRole("button", { name: "Game settings", exact: true });
  await expect(settings).toBeVisible();
  await expect(settings).toBeEnabled();
  // Game settings is one ordinary row (#5232): it does not stretch down the panel and push the file groups away.
  const fileRow = game.getByRole("button", { name: "Boards/village.brd", exact: true });
  const [settingsBox, fileBox, groupsBox] = await Promise.all([settings, fileRow, game.locator(".tkr-game-groups")].map((row) => row.boundingBox()));
  expect(Math.abs(settingsBox!.height - fileBox!.height)).toBeLessThanOrEqual(1);
  expect(groupsBox!.y - (settingsBox!.y + settingsBox!.height)).toBeLessThan(fileBox!.height);
  await page.screenshot({ path: testInfo.outputPath("game-settings-row.png") });
  await page.emulateMedia({ colorScheme: "dark" });
  await settings.evaluate((element) => {
    const root = element.ownerDocument.documentElement;
    root.style.setProperty("--vscode-editorWidget-background", "#151e31");
    root.style.setProperty("--vscode-foreground", "#414754");
    root.style.setProperty("--vscode-editor-foreground", "#f2eee4");
  });
  await expect(settings).toHaveCSS("opacity", "1");
  await settings.hover();
  const contrast = await settings.evaluate((element) => {
    const luminance = (color: string): number => {
      const channels = color.match(/[\d.]+/g)!.slice(0, 3).map((value) => Number(value) / 255);
      const linear = channels.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
      return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722;
    };
    const style = getComputedStyle(element);
    const foreground = luminance(style.color);
    const background = luminance(style.backgroundColor);
    return {
      ratio: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05),
      className: element.className,
      color: style.color,
      backgroundColor: style.backgroundColor,
      bgToken: style.getPropertyValue("--tkr-bg-panel"),
      fgToken: style.getPropertyValue("--tkr-fg-primary"),
    };
  });
  expect(contrast.ratio, JSON.stringify(contrast)).toBeGreaterThanOrEqual(4.5);
  await page.getByRole("button", { name: "Close Main/example.gam", exact: true }).click();
  await settings.click();
  const title = page.getByLabel("Game title");
  await expect(title).toBeVisible();
  await title.fill("Navigator Proof");
  await title.press("Tab");
  await expectUnsaved(page);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expectSaved(page);

  await page.getByRole("button", { name: "Close Main/example.gam", exact: true }).click();
  await settings.click();
  await expect(page.getByLabel("Game title")).toHaveValue("Navigator Proof");
  await expect(page.getByRole("tab", { name: "Main/example.gam", exact: true })).toHaveCount(1);
  await page.setViewportSize({ width: 320, height: 900 });
  const group = await boards.boundingBox();
  expect(group?.x).toBeGreaterThanOrEqual(0);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: testInfo.outputPath("navigator-disclosures-dark-narrow.png") });
  await page.emulateMedia({ forcedColors: "active" });
  await expect(boardToggle).toBeVisible();

  await page.getByRole("button", { name: "Files", exact: true }).click();
  const boardsFolder = page.getByRole("treeitem", { name: /^Boards, folder/ });
  await boardsFolder.focus();
  await boardsFolder.press("ArrowRight");
  await expect(boardsFolder).toHaveAttribute("aria-expanded", "true");
  const filesChevron = boardsFolder.locator(".tkr-nav-chevron svg");
  await expect(filesChevron).toHaveCSS("transform", /matrix/);
  expect(await filesChevron.evaluate((svg) => svg.innerHTML)).toBe(gameChevronMarkup);
  const filesBoardIconMarkup = await page.getByRole("treeitem", { name: /^village\.brd,/ }).locator("svg").evaluate((svg) => svg.innerHTML);
  expect(filesBoardIconMarkup).toBe(gameBoardIconMarkup);
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "none" });
  await page.screenshot({ path: testInfo.outputPath("navigator-files-expanded-dark-narrow.png") });
  await boardsFolder.press("ArrowLeft");
  await expect(boardsFolder).toHaveAttribute("aria-expanded", "false");
  await expect(filesChevron).toHaveCSS("transform", "none");
});

test("the application menu's disabled reasons are short (#5266)", async ({ page }) => {
  await openBoard(page);
  await expect(page.getByRole("img", { name: "The board as the engine draws it" })).toBeVisible();
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  const categories = page.locator(".tkr-app-menu-category");
  const reasons = new Set<string>();
  for (let index = 0; index < await categories.count(); index += 1) {
    await categories.nth(index).click();
    for (const reason of await page.locator(".tkr-app-menu-item .tkr-command-palette-reason").allTextContents()) reasons.add(reason);
  }
  // One of the reasons this change shortened, so an empty or unread menu cannot pass.
  expect(reasons).toContain("No path started");
  // Six words is the longest left here. The three-word goal for every editor is the design language's, not this test's.
  expect([...reasons].filter((reason) => reason.split(/\s+/).length > 6)).toEqual([]);
});

test("keyboard picking, the bottom panel's limit and hiding from a divider (#5232)", async ({ page }) => {
  // A short window, so the stylesheet's limit on the bottom panel is below the size the layout can store.
  await page.setViewportSize({ width: 1280, height: 590 });
  await openBoard(page);
  const canvas = page.getByRole("img", { name: "The board as the engine draws it" });
  await expect(canvas).toBeVisible();
  const controls = page.getByRole("group", { name: "Panel visibility" });
  const inspector = page.getByRole("complementary", { name: "Board inspector", exact: true });

  // Space answers a waiting pick; it does not use the tool behind it. Erase would clear this cell.
  await page.locator('[data-command="board.toolErase"]').first().click();
  const target = page.locator('.tkr-board-cell[aria-label^="Column 2, row 1:"]');
  const before = await target.getAttribute("aria-label");
  expect(before).not.toContain("empty");
  await inspector.getByText("Board settings", { exact: true }).click();
  await inspector.getByRole("button", { name: "Set player start", exact: true }).click();
  const waiting = page.getByText("Choose start cell", { exact: false });
  await expect(waiting).toBeVisible();
  await canvas.focus();
  await canvas.press("ArrowRight");
  await page.keyboard.down("Space");
  await expect(waiting).toBeHidden();
  await page.keyboard.down("Space"); // Held down: a repeat is not a stroke.
  await page.keyboard.up("Space");
  await expect(page.getByRole("tab", { name: /village\.brd, unsaved changes/ })).toBeVisible();
  // The start is the only edit: one Undo leaves nothing to save, however late a stroke would have been drawn.
  await canvas.press("ControlOrMeta+z");
  await expect(page.getByRole("tab", { name: "Boards/village.brd", exact: true })).toBeVisible();
  await expect(target).toHaveAttribute("aria-label", before!);

  // Growing stops at the visible limit, so the first step back is seen at once.
  const bottom = controls.locator('[data-command="workbench.collapseSide.bottom"]');
  if (await bottom.getAttribute("aria-pressed") !== "true") await bottom.click();
  const panel = page.locator(".tkr-dock-bottom > .tkr-panel");
  const bottomHandle = page.locator(".tkr-dock-bottom").getByRole("separator");
  for (let step = 0; step < 6; step += 1) await bottomHandle.press("Shift+ArrowUp");
  const limit = (await panel.boundingBox())!.height;
  expect(limit).toBeLessThan(590);
  await bottomHandle.press("ArrowDown");
  // The limit is 354 px here, 2 px above a whole step: the panel must still move by about a step.
  await expect.poll(async () => (await panel.boundingBox())!.height).toBeLessThan(limit - 8);

  // Just under a whole step the first step back is one step too, not two, and the divider tells the size on screen.
  await page.setViewportSize({ width: 1280, height: 612 });
  for (let step = 0; step < 6; step += 1) await bottomHandle.press("Shift+ArrowUp");
  const high = (await panel.boundingBox())!.height;
  expect(high % 16, `${high} px is just under a whole step`).toBeGreaterThan(13);
  const told = async (): Promise<number[]> => Promise.all(["aria-valuenow", "aria-valuemax"].map(async (name) => Number(await bottomHandle.getAttribute(name))));
  await expect.poll(told).toEqual([Math.ceil(high / 16) * 16, Math.ceil(high / 16) * 16]);
  await bottomHandle.press("ArrowDown");
  await expect.poll(async () => high - (await panel.boundingBox())!.height).toBeGreaterThan(8);
  expect(high - (await panel.boundingBox())!.height).toBeLessThan(24);
  await expect.poll(async () => (await told())[0]).toBe((await panel.boundingBox())!.height);
  expect((await told())[1]).toBeGreaterThan(high);
  // The window can limit it as well.
  await page.setViewportSize({ width: 1280, height: 420 });
  await expect.poll(async () => Math.abs((await told())[0]! - (await panel.boundingBox())!.height)).toBeLessThanOrEqual(8);
  // Lower still, the window leaves less than the panel's least size, and the least size told goes down with it.
  await page.setViewportSize({ width: 1280, height: 230 });
  await expect.poll(async () => (await told())[1]).toBeLessThan(160);
  expect(Number(await bottomHandle.getAttribute("aria-valuemin"))).toBeLessThanOrEqual((await told())[0]!);
  await page.setViewportSize({ width: 1280, height: 590 });

  // Hiding a panel from its divider removes the divider; focus goes to the toggle that shows the panel again.
  await bottomHandle.press("Escape");
  await expect(panel).toBeHidden();
  await expect(bottom).toBeFocused();
  const right = controls.locator('[data-command="workbench.collapseSide.right"]');
  for (const key of ["Escape", "Enter"]) {
    await page.getByRole("separator", { name: "Resize Inspector", exact: true }).press(key);
    await expect(inspector).toBeHidden();
    await expect(right).toBeFocused();
    await right.press("Enter");
    await expect(inspector).toBeVisible();
  }
});

test("Game settings explains when the active game file disappeared", async ({ page }) => {
  await openBoard(page);
  await page.getByRole("button", { name: "Game", exact: true }).click();
  await page.getByRole("button", { name: "Close Main/example.gam", exact: true }).click();
  await page.evaluate(async () => {
    const root = (window as ProofWindow).__tkrChromeTestFolder!;
    await (await root.getDirectoryHandle("Main")).removeEntry("example.gam");
  });

  await page.getByRole("button", { name: "Game settings", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("example.gam");
});

test("browser workbench chrome keeps the brand, drawer controls and source affordance usable", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openBoard(page);

  const menu = page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true });
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAccessibleName("Reawakened Editor Application menu");
  await expect(page.getByRole("button", { name: "Application menu" })).toHaveCount(1);
  await expect(page.getByText("Reawakened Editor", { exact: true })).toBeVisible();
  await expect(page.locator(".tkr-app-menu-indicator")).toBeVisible();

  const controls = page.getByRole("group", { name: "Panel visibility" });
  await expect(controls).toBeVisible();
  await expect(controls.getByRole("button")).toHaveCount(3);
  const left = controls.locator('[data-command="workbench.collapseSide.left"]');
  const right = controls.locator('[data-command="workbench.collapseSide.right"]');
  const bottom = controls.locator('[data-command="workbench.collapseSide.bottom"]');
  const inspector = page.getByRole("complementary", { name: "Board inspector", exact: true });
  const inspectorId = await inspector.getAttribute("id");
  expect(inspectorId).toBeTruthy();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(right).toHaveAttribute("aria-controls", inspectorId!);
  await expect(inspector.getByRole("button", { name: "Hide Board Inspector", exact: true })).toHaveCount(0);
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await expect(left).toHaveAttribute("aria-pressed", "true");
  await left.click();
  await expect(left).toHaveAttribute("aria-pressed", "false");
  await left.click();
  await expect(left).toHaveAttribute("aria-pressed", "true");
  await expect(bottom).toHaveAttribute("aria-pressed", "false");
  await bottom.click();
  await expect(bottom).toHaveAttribute("aria-pressed", "true");
  const bottomDrawer = page.locator(".tkr-dock-bottom");
  const bottomHandle = bottomDrawer.getByRole("separator");
  const originalHeight = (await bottomDrawer.boundingBox())!.height;
  const bottomBox = (await bottomHandle.boundingBox())!;
  await page.mouse.move(bottomBox.x + bottomBox.width / 2, bottomBox.y + bottomBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(bottomBox.x + bottomBox.width / 2, bottomBox.y + bottomBox.height / 2 - 64, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await bottomDrawer.boundingBox())!.height).toBe(originalHeight + 64);
  await bottomHandle.press("ArrowDown");
  await expect.poll(async () => (await bottomDrawer.boundingBox())!.height).toBe(originalHeight + 48);
  await bottom.click();
  await expect(bottom).toHaveAttribute("aria-pressed", "false");

  const inspectorHandle = page.getByRole("separator", { name: "Resize Inspector", exact: true });
  const inspectorWidth = (await inspector.boundingBox())!.width;
  await inspectorHandle.press("ArrowLeft");
  await expect.poll(async () => (await inspector.boundingBox())!.width).toBe(inspectorWidth + 16);

  await expect(page.getByRole("button", { name: "Split editor", exact: true })).toBeEnabled();
  const source = page.getByRole("combobox", { name: "Source" });
  await expect(source).toBeVisible();
  const sourceInsets = await source.evaluate((element) => {
    const select = element.getBoundingClientRect();
    const arrow = element.parentElement?.querySelector<SVGSVGElement>(".tkr-tileset-source-arrow")?.getBoundingClientRect();
    return {
      left: Number.parseFloat(getComputedStyle(element).paddingInlineStart),
      right: arrow === undefined ? Number.NaN : select.right - arrow.right,
    };
  });
  expect(Number.isFinite(sourceInsets.right)).toBe(true);
  expect(Math.abs(sourceInsets.left - sourceInsets.right)).toBeLessThanOrEqual(1);

  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath("browser-workbench-chrome-desktop.png"), fullPage: true });

  await page.setViewportSize({ width: 320, height: 900 });
  const header = page.locator(".tkr-panel-toggles");
  await expect(header).toBeVisible();
  await expect(page.getByText("Reawakened Editor", { exact: true })).toBeVisible();
  const outsideViewport = await header.evaluate((element) => [...element.querySelectorAll("button, select, input")].flatMap((control) => {
    const rect = control.getBoundingClientRect();
    return rect.width > 0 && (rect.left < -0.5 || rect.right > document.documentElement.clientWidth + 0.5)
      ? [{ label: control.getAttribute("aria-label") ?? control.textContent?.trim() ?? control.tagName, left: rect.left, right: rect.right }]
      : [];
  }));
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath("browser-workbench-chrome-320.png") });
  expect(outsideViewport).toEqual([]);
  await expect(controls.getByRole("button")).toHaveCount(3);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.locator('[data-command="browser.splitView"]').click();
  await expect(page.getByRole("combobox", { name: "Document in second pane", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Split editor", exact: true })).toBeDisabled();
  const mainTab = page.getByRole("tablist", { name: "Open documents" }).getByRole("tab", { name: "Main/example.gam", exact: true });
  await mainTab.click();
  await expect(page.locator('[data-tkr-editor="Game settings"]')).toBeVisible();
  const primaryPane = page.locator(".tkr-editor-slot-primary");
  const tilesetDock = page.locator(".tkr-dock-right");
  await expect(primaryPane).toHaveAttribute("data-active-editor-pane", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await expect(tilesetDock).toBeVisible();
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "true");
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(right).not.toHaveAttribute("aria-controls", inspectorId!);
  await right.click();
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "false");
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await right.click();
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "false");

  const splitBoard = page.locator(".tkr-editor-slot-split .tkr-board");
  await splitBoard.locator(".tkr-board-mode-menu > button").click();
  await splitBoard.locator('[role="menuitemradio"][data-board-mode="sprites"]').click();
  await expect(page.locator(".tkr-editor-slot-split")).toHaveAttribute("data-active-editor-pane", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(right).toHaveAttribute("aria-controls", inspectorId!);
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(page.locator(".tkr-editor-slot-split :focus")).toHaveCount(1);
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(page.locator(".tkr-workbench-inspector :focus")).toHaveCount(1);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: testInfo.outputPath("browser-workbench-chrome-split-board.png"), fullPage: true });

  await primaryPane.focus();
  await expect(primaryPane).toHaveAttribute("data-active-editor-pane", "true");
  await expect(page.locator('[data-tkr-editor="Game settings"]')).toBeVisible();
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await expect(tilesetDock).toBeVisible();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(right).not.toHaveAttribute("aria-controls", inspectorId!);
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "false");
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();
  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  await expect(tilesetDock).toHaveAttribute("data-collapsed", "false");
  await expect(page.locator(".tkr-workbench-inspector")).toBeHidden();

  await page.locator(".tkr-editor-slot-split").focus();
  await expect(page.locator(".tkr-editor-slot-split")).toHaveAttribute("data-active-editor-pane", "true");
  await expect(page.locator(".tkr-workbench-inspector")).toBeVisible();
  await expect(page.locator(".tkr-dock-right")).toHaveCount(0);
  await expect(right).toHaveAttribute("aria-controls", inspectorId!);
});

test("in a window too low and too narrow for a board menu, the menu stays in view and scrolls (#5362)", async ({ page }) => {
  await page.setViewportSize({ width: 1260, height: 800 });
  await openBoard(page);
  const button = page.locator(".tkr-board").getByRole("button", { name: "Overlays", exact: true });
  await expect(button).toBeVisible();
  await page.setViewportSize({ width: 260, height: 800 });
  await button.scrollIntoViewIfNeeded();
  await button.press("Enter");
  const menu = page.getByRole("menu", { name: "Overlays", exact: true });
  const items = menu.locator("[role^=menuitem]");
  const whole = (await menu.boundingBox())!;
  await page.keyboard.press("Escape");
  // Lower than the menu itself, so no place shows all of it.
  const height = Math.floor(whole.height * 0.75);
  await page.setViewportSize({ width: 260, height });
  await button.scrollIntoViewIfNeeded();
  const place = (await button.boundingBox())!;
  expect(Math.max(place.x, 260 - place.x - place.width), "no room beside the button").toBeLessThan(whole.width);
  await button.press("Enter");
  await expect(items.first()).toBeFocused();
  const box = (await menu.boundingBox())!;
  expect(box.y >= 0 && box.y + box.height <= height, `the menu stays in the window: ${JSON.stringify({ box, place, height })}`).toBe(true);
  await page.keyboard.press("End");
  const last = (await items.last().boundingBox())!;
  expect(last.y >= box.y - 1 && last.y + last.height <= box.y + box.height + 1, "its last item can be reached").toBe(true);
});
