import { expect, test } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { moveBoardCursor } from "./board-keyboard.js";

/** How far everything around the canvas is scrolled. */
const scrolled = async (canvas: Locator): Promise<number> => canvas.evaluate((element) => {
  let total = 0;
  for (let at = element.parentElement; at !== null; at = at.parentElement) total += at.scrollTop;
  return total;
});

test("a cell's tile field opens on request, whole and in view, and closes back to the canvas (#5024)", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Cells");
  await wizard.getByLabel("BASIC DEMO! adventure").check();
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  // Copying the whole demo game into browser storage took over 20 s on a busy CI runner.
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Command palette", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("town.brd");
  await palette.getByRole("option", { name: /town\.brd/ }).first().click();

  const board = page.getByRole("region", { name: "Board", exact: true });
  const canvas = await moveBoardCursor(board, 3, 4);
  const row = board.locator(".tkr-board-cell-row");
  const field = board.getByRole("textbox", { name: "Tile for column 3, row 4", exact: true });
  await expect(row).toBeHidden();

  // This board's scene outline is far taller than the window, which used to push the row out of sight.
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
    await page.setViewportSize(viewport);
    const before = await scrolled(canvas);
    await canvas.press("Enter");
    await expect(field).toBeFocused();
    expect(await scrolled(canvas), "opening the field does not scroll the board away").toEqual(before);
    const whole = await field.evaluate((input: HTMLInputElement) => {
      const box = input.getBoundingClientRect();
      const reached = [box.top + 2, box.bottom - 2].every((y) => document.elementFromPoint(box.left + box.width / 2, y) === input);
      return { reached, nameFits: input.value !== "" && input.scrollWidth <= input.clientWidth };
    });
    expect(whole, `${viewport.width} × ${viewport.height}`).toEqual({ reached: true, nameFits: true });
    await page.screenshot({ path: testInfo.outputPath(`tile-entry-${viewport.width}.png`) });
    // Escape drops what was typed; leaving the field any other way would paint it.
    await page.keyboard.type("x");
    await page.keyboard.press("Escape");
    await expect(row).toBeHidden();
    await expect(canvas).toBeFocused();
    await expect(board.locator(".tkr-board-state")).toHaveText("All changes saved");
  }

  // Enter paints once and closes; opened again, the field holds the new tile, and Enter then changes nothing (one undo).
  const first = await board.locator(".tkr-board-cell-selected").getAttribute("aria-label");
  await canvas.press("Enter");
  await field.fill("demo-exteriors.tst2");
  await field.press("Enter");
  await expect(row).toBeHidden();
  await expect(canvas).toBeFocused();
  const painted = board.getByRole("button", { name: "Column 3, row 4: demo-exteriors.tst2", exact: true });
  await expect(painted).toBeVisible();
  await canvas.press("Enter");
  await expect(field).toHaveValue("demo-exteriors.tst2");
  await field.press("Enter");
  await expect(row).toBeHidden();
  await expect(painted).toBeVisible();
  await canvas.press("Control+z");
  await expect(board.locator(".tkr-board-cell-selected")).toHaveAttribute("aria-label", first!);
  await expect(board.locator(".tkr-board-state")).toHaveText("All changes saved");

  // The same controls are in the board's menu, for the mouse.
  await board.getByRole("button", { name: "More board actions" }).click();
  await page.getByRole("menuitem", { name: "Edit Cell Tile" }).click();
  await expect(field).toBeFocused();
  await expect(row.getByRole("button", { name: "Edit Tile Artwork" })).toBeVisible();
  await row.getByLabel("Help: Painting from the keyboard").click();
  const help = row.locator(".tkr-help-tip-body");
  await expect(help).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("tile-entry-help.png") });
  expect(await help.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.left + box.width / 2, box.bottom - 3));
  }), "nothing covers the help").toBe(true);
});
