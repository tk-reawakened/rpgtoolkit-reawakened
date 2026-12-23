import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { BinaryReader, readBoard } from "@tk-reawakened/core";
import { boardObjectsProofFiles, OBJECTS_BOARD, OBJECTS_ITEM, OBJECTS_PROGRAM, openObjectStorage } from "@tk-reawakened/editor-vscode-test/board-objects-proof";
import { evaluateStoredRead } from "./support/stored-file.ts";

// Story 30.4 (#2980): a board placement names its shared item, Open shows it in its own tab and Return keeps the
// board's selection and viewport, and New… makes a program through the host's New path and attaches only that file
// through one named board edit.

test.use({ screenshot: "only-on-failure" });
interface ProofWindow extends Window { __linkedFolder?: FileSystemDirectoryHandle }

const CREATED = "Game/Example/Prg/created-board-link.prg";

async function read(page: Page, path: string): Promise<Uint8Array> {
  return new Uint8Array(await evaluateStoredRead(page, async (path) => {
    let directory = (window as ProofWindow).__linkedFolder;
    if (directory === undefined) throw new Error("The authored folder is not open");
    const parts = path.split("/");
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
    return [...new Uint8Array(await (await (await directory.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer())];
  }, path));
}

async function exists(page: Page, path: string): Promise<boolean> {
  return page.evaluate(async (path) => {
    try {
      let directory = (window as ProofWindow).__linkedFolder;
      const parts = path.split("/");
      for (const part of parts.slice(0, -1)) directory = await directory!.getDirectoryHandle(part);
      await (await directory!.getFileHandle(parts.at(-1)!)).getFile();
      return true;
    } catch {
      return false;
    }
  }, path);
}

async function openFile(page: Page, path: string): Promise<void> {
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
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

async function openBoardFixture(page: Page): Promise<void> {
  const files = [
    { path: "Main/example.gam", bytes: [...readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url))] },
    ...boardObjectsProofFiles().map((file) => ({ path: file.path, bytes: [...file.bytes] })),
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
    (window as ProofWindow).__linkedFolder = root;
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
  }, { files, name: `TkrLinked-${randomUUID()}` });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
}

test("a board placement opens its shared item and creates a linked program that survives save and reopen", async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openBoardFixture(page);

  const pane = () => page.locator(".tkr-editor-pane:not([hidden])");
  const board = () => pane().locator(".tkr-board");
  const inspector = () => page.locator(".tkr-board-inspector:visible");
  const mode = async (name: "programs" | "sprites"): Promise<void> => {
    await board().locator(".tkr-board-mode-menu > button").click();
    await board().locator(`[role="menuitemradio"][data-board-mode="${name}"]`).click();
  };

  await openFile(page, OBJECTS_BOARD);
  await expect(board()).toBeVisible();
  await mode("sprites");
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  const itemRow = inspector().locator('[data-reference-kind="item"]');
  await expect(itemRow).toContainText("Item definition · objects-chest");
  await expect(inspector().getByRole("heading", { name: "Shared definition" })).toBeVisible();
  await expect(inspector().getByRole("heading", { name: "Placement on this board" })).toBeVisible();
  await board().locator(".tkr-board-zoom-in").click();
  const zoom = await board().locator(".tkr-board-zoom").innerText();

  // Open the shared item in its own tab, edit the definition, and return to the same board selection and zoom.
  await inspector().getByRole("button", { name: "Open item", exact: true }).click();
  await expect(page.getByRole("tab", { name: new RegExp(`^${OBJECTS_ITEM.replaceAll(".", "\\.")}`) })).toHaveAttribute("aria-selected", "true");
  const item = page.locator('.tkr-definition-workspace[aria-label="Item editor"]:visible');
  await expect(item).toBeVisible();
  await item.getByRole("tab", { name: "Overview", exact: true }).click();
  await item.getByLabel("Item name", { exact: true }).fill("Linked definition item");
  await item.getByLabel("Item name", { exact: true }).blur();
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(board()).toBeVisible();
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await expect(board().locator(".tkr-board-zoom")).toHaveText(zoom);

  // Make a program from the placement through the host's own New Program path; only that file is attached.
  await mode("programs");
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  await expect(inspector().locator('[data-reference-kind="program"]')).toContainText("Program · objects-link");
  await inspector().getByRole("button", { name: "New program", exact: true }).click();
  const warning = page.getByRole("dialog", { name: /New program checks for an existing path/ });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "OK", exact: true }).click();
  const saveDialog = page.getByRole("dialog", { name: "Save the new program as" });
  await expect(saveDialog).toBeVisible();
  await saveDialog.getByLabel("Save the new program as").fill(CREATED);
  await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(saveDialog).toHaveCount(0);
  await expect(page.getByRole("tab", { name: CREATED })).toHaveAttribute("aria-selected", "true");
  expect(await exists(page, CREATED), "the new program was written through the host's New Program path").toBe(true);

  await openFile(page, OBJECTS_BOARD);
  await expect(inspector().getByLabel("Program file", { exact: true })).toHaveValue("created-board-link.prg");
  await expect(inspector().locator('[data-reference-kind="program"]')).toContainText("Program · created-board-link");
  // One Undo removes the attachment, and redo restores it, without touching the created file.
  await board().locator(".tkr-board-undo").click();
  await expect(inspector().getByLabel("Program file", { exact: true })).toHaveValue("objects-link.prg");
  await board().locator(".tkr-board-redo").click();
  await expect(inspector().getByLabel("Program file", { exact: true })).toHaveValue("created-board-link.prg");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(board().locator(".tkr-board-state")).toHaveText("All changes saved");
  const saved = readBoard(new BinaryReader(await read(page, OBJECTS_BOARD)));
  if (!saved.ok) throw new Error(saved.error.message);
  expect(saved.value.programs[1]?.program, "the saved board stores the created program's reference").toBe("created-board-link.prg");

  // Reopen the board: the reference is the shared file, and the item still names the definition edited above.
  await page.getByRole("button", { name: `Close ${OBJECTS_BOARD}`, exact: true }).click();
  await openFile(page, OBJECTS_BOARD);
  await mode("programs");
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  await expect(inspector().getByLabel("Program file", { exact: true })).toHaveValue("created-board-link.prg");
  await mode("sprites");
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  await expect(inspector().getByLabel("Item definition", { exact: true })).toHaveValue("objects-chest.itm");
  expect(errors).toEqual([]);
  // The existing program is untouched by the creation.
  expect(await read(page, OBJECTS_PROGRAM)).toEqual(boardObjectsProofFiles().find((file) => file.path === OBJECTS_PROGRAM)!.bytes);
});
