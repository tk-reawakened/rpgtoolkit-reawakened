import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { moveBoardCursor } from "./board-keyboard.ts";

// Story 13.24, first slice, in the shipped editor page: from a board cell to that tile's own artwork and back to the same
// place, using the committed example board, tileset and animated tile.

const example = (path: string): number[] => Array.from(readFileSync(new URL(`../../../docs/spec/examples/game/${path}`, import.meta.url)));

interface ProofWindow extends Window { __tkrTestFolder?: FileSystemDirectoryHandle }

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
    (window as ProofWindow).__tkrTestFolder = root;
  }, { inputs: files, name: `TkrBoardArtwork-${randomUUID()}` });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: /^Boards, folder/ }).dblclick();
  await page.getByRole("treeitem", { name: /^village\.brd,/ }).dblclick();
}

test("Edit Tile Artwork opens the pointed-at tile's own editor and returns to the same board cell", async ({ page }) => {
  await openBoard(page);
  const edit = page.getByRole("button", { name: "Edit Tile Artwork", exact: true });

  const grass = page.getByRole("button", { name: /^Column \d+, row \d+: village\.tst5$/ }).first();
  const board = page.getByRole("region", { name: "Board", exact: true });
  const place = await grass.getAttribute("aria-label");
  const coordinates = /^Column (\d+), row (\d+):/.exec(place ?? "");
  if (coordinates === null) throw new Error("The fixture has no grass cell");
  await expect(edit).toBeHidden(); // The cell's own controls open on request (#5024).
  await (await moveBoardCursor(board, Number(coordinates[1]), Number(coordinates[2]))).press("Enter");
  await edit.click();
  await expect(page.getByRole("tab", { name: "Tiles/village.tst" })).toHaveAttribute("aria-selected", "true");
  // The Tile list counts from zero: village.tst5 is its value 4.
  await expect(page.getByRole("region", { name: "Tileset artwork", exact: true }).getByLabel("Tile", { exact: true })).toHaveValue("4");

  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Boards/village.brd" })).toHaveAttribute("aria-selected", "true");
  const current = page.locator(".tkr-board-cell-selected:visible");
  await expect(current).toHaveAttribute("aria-label", place!);

  // An animated cell goes to the animated tile editor.
  await (await moveBoardCursor(board, 12, 2)).press("Enter");
  await edit.click();
  await expect(page.getByRole("tab", { name: "Tiles/water.tan" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("heading", { name: "Animated tile", exact: true })).toBeVisible();
});
