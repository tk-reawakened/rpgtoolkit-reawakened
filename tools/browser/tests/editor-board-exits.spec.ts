import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { BinaryReader, readBoard, writeBoard } from "@tk-reawakened/core";
import { buildNewBoard } from "@tk-reawakened/editor-model";
import { boardObjectsProofFiles, OBJECTS_BOARD, openObjectStorage } from "@tk-reawakened/editor-vscode-test/board-objects-proof";
import { evaluateStoredRead } from "./support/stored-file.ts";

// Story 30.5 (#2982): the interaction inspector groups Name/When/Then/Only if/Placement, shows one recognised inline
// send(...) board exit as fields, and picks an arrival on the destination board. Apply writes the originating board
// only; Cancel and Escape change nothing; the destination's player start and bytes are untouched.

test.use({ screenshot: "only-on-failure" });
interface ProofWindow extends Window { __exitsFolder?: FileSystemDirectoryHandle }

const DESTINATION = "Game/Example/Boards/exits-destination.brd";

async function read(page: Page, path: string): Promise<Uint8Array> {
  return new Uint8Array(await evaluateStoredRead(page, async (path) => {
    let directory = (window as ProofWindow).__exitsFolder;
    if (directory === undefined) throw new Error("The authored folder is not open");
    const parts = path.split("/");
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
    return [...new Uint8Array(await (await (await directory.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer())];
  }, path));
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

function fixtureFiles(): readonly { readonly path: string; readonly bytes: Uint8Array }[] {
  const parsed = readBoard(new BinaryReader(boardObjectsProofFiles().find((file) => file.path === OBJECTS_BOARD)!.bytes));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const origin = writeBoard({
    ...parsed.value,
    programs: parsed.value.programs.map((program, index) => index === 1 ? { ...program, program: 'send("exits-destination.brd", 1, 1)' } : program),
  });
  if (!origin.ok) throw new Error(origin.error.message);
  const destination = buildNewBoard({ name: "exits-destination", coordSystem: "2d", pixelCoordinates: false, width: 8, height: 6, layers: 2, backgroundImage: "", template: null });
  if (!destination.ok) throw new Error(destination.message);
  return [
    ...boardObjectsProofFiles().filter((file) => file.path !== OBJECTS_BOARD),
    { path: OBJECTS_BOARD, bytes: origin.value },
    { path: DESTINATION, bytes: destination.bytes },
  ];
}

async function openFixture(page: Page): Promise<void> {
  const files = [
    { path: "Main/example.gam", bytes: [...readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url))] },
    ...fixtureFiles().map((file) => ({ path: file.path, bytes: [...file.bytes] })),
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
    (window as ProofWindow).__exitsFolder = root;
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
  }, { files, name: `TkrExits-${randomUUID()}` });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
}

test("Return from a linked board goes to the pane it was opened from, in the split pane too (#5302)", async ({ page }) => {
  page.setDefaultTimeout(8_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openFixture(page);
  await openFile(page, OBJECTS_BOARD);
  await page.locator('[data-command="browser.splitView"]').click();
  const inspector = page.locator(".tkr-board-inspector:visible");
  const back = page.getByRole("button", { name: "Return to board", exact: true });
  for (const side of ["split", "primary"]) {
    const slot = page.locator(`.tkr-editor-slot-${side}`);
    // Returning in the split pane leaves the primary pane on the destination.
    if (side === "primary") await page.getByRole("tab", { name: OBJECTS_BOARD, exact: true }).click();
    const board = slot.locator(".tkr-editor-pane:not([hidden]) .tkr-board, :scope > .tkr-board").first();
    await board.locator(".tkr-board-mode-menu > button").click();
    await board.locator('[role="menuitemradio"][data-board-mode="programs"]').click();
    await openObjectStorage(inspector);
    await inspector.getByLabel("Stored slot", { exact: true }).selectOption("1");
    await inspector.getByRole("button", { name: "Open destination", exact: true }).press("Enter");
    await expect(page.getByRole("tab", { name: DESTINATION, exact: true })).toHaveAttribute("aria-selected", "true");
    await back.press("Enter");
    await expect(back).toHaveCount(0);
    await expect(slot, side).toBeFocused();
    await expect(slot).toHaveAttribute("data-active-editor-pane", "true");
  }
});

test("a recognised interaction exit is edited as fields and its picked arrival applies to the origin only", async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(10_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openFixture(page);

  const pane = () => page.locator(".tkr-editor-pane:not([hidden])");
  const board = () => pane().locator(".tkr-board");
  const inspector = () => page.locator(".tkr-board-inspector:visible");
  const mode = async (name: "programs"): Promise<void> => {
    await board().locator(".tkr-board-mode-menu > button").click();
    await board().locator(`[role="menuitemradio"][data-board-mode="${name}"]`).click();
  };
  const openInteraction = async (): Promise<void> => {
    await mode("programs");
    await openObjectStorage(inspector());
    await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
    await expect(inspector().locator('[data-board-exit="recognised"]')).toBeVisible();
  };

  await openFile(page, OBJECTS_BOARD);
  await openInteraction();

  // The accepted order, and the recognised call's own values.
  const order = await inspector().locator("[data-inspector-section]").evaluateAll((sections) =>
    sections.map((section) => section.getAttribute("data-inspector-section")));
  expect(order).toEqual(["name", "when", "then", "only-if", "placement"]);
  await expect(inspector().getByLabel("Exit destination", { exact: true })).toHaveValue("exits-destination.brd");
  await expect(inspector().getByLabel("Exit X", { exact: true })).toHaveValue("1");
  await expect(inspector().getByLabel("Exit Y", { exact: true })).toHaveValue("1");
  const destinationBefore = await read(page, DESTINATION);

  // Open destination uses its own board tab; the origin tab returns unchanged.
  await inspector().getByRole("button", { name: "Open destination", exact: true }).click();
  await expect(page.getByRole("tab", { name: DESTINATION, exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: new RegExp(`^${OBJECTS_BOARD.replaceAll(".", "\\.")}`) }).click();

  // Picking returns to the interaction with an unapplied draft; the destination bytes stay as they were.
  await openInteraction();
  await inspector().getByRole("button", { name: "Pick arrival", exact: true }).click();
  await expect(page.getByRole("tab", { name: DESTINATION, exact: true })).toHaveAttribute("aria-selected", "true");
  const canvas = () => page.locator(".tkr-editor-pane:not([hidden]) canvas.tkr-board-canvas");
  // Only the active tab's pane is left un-hidden; wait for the old pane to be hidden before giving a cell.
  await expect(canvas()).toHaveCount(1);
  const box = await canvas().boundingBox();
  if (box === null) throw new Error("The destination canvas is not visible");
  // The board is centred in the picture area, so its middle is always over a board cell. A raw mouse click avoids
  // Playwright's stability retry while the tab swap settles.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole("tab", { name: new RegExp(`^${OBJECTS_BOARD.replaceAll(".", "\\.")}`) })).toHaveAttribute("aria-selected", "true");
  await expect(inspector().locator('[data-arrival-picked="true"]')).toBeVisible();
  expect(await read(page, DESTINATION)).toEqual(destinationBefore);

  const pickedX = await inspector().getByLabel("Exit X", { exact: true }).inputValue();
  const pickedY = await inspector().getByLabel("Exit Y", { exact: true }).inputValue();
  await inspector().getByRole("button", { name: "Apply picked arrival", exact: true }).click();
  await expect(inspector().locator('[data-arrival-picked="true"]')).toHaveCount(0);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(pane().locator(".tkr-board-state")).toHaveText("All changes saved");
  const saved = readBoard(new BinaryReader(await read(page, OBJECTS_BOARD)));
  if (!saved.ok) throw new Error(saved.error.message);
  expect(saved.value.programs[1]!.program).toBe(`send("exits-destination.brd", ${pickedX}, ${pickedY}, 1)`);
  expect(await read(page, DESTINATION), "the destination board and its player start are untouched").toEqual(destinationBefore);

  // The saved source survives a real close and reopen.
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: /Close Active Tab/i }).click();
  await openFile(page, OBJECTS_BOARD);
  await openInteraction();
  await expect(inspector().getByLabel("Exit X", { exact: true })).toHaveValue(pickedX);
  await expect(inspector().getByLabel("Exit Y", { exact: true })).toHaveValue(pickedY);

  // Cancelling a pick changes nothing.
  const beforeCancel = await read(page, OBJECTS_BOARD);
  await inspector().getByRole("button", { name: "Pick arrival", exact: true }).click();
  await expect(canvas()).toHaveCount(1);
  await page.waitForTimeout(600);
  const secondBox = await canvas().boundingBox();
  if (secondBox === null) throw new Error("The destination canvas is not visible");
  await canvas().click({ force: true, position: { x: secondBox.width / 2, y: secondBox.height / 2 } });
  await expect(inspector().locator('[data-arrival-picked="true"]')).toBeVisible();
  await inspector().getByRole("button", { name: "Cancel picked arrival", exact: true }).click();
  await expect(inspector().locator('[data-arrival-picked]')).toHaveCount(0);
  expect(await read(page, OBJECTS_BOARD)).toEqual(beforeCancel);
  expect(errors).toEqual([]);
});
