import { expect, type Locator } from "@playwright/test";

/** Move the actual canvas cursor without painting; coordinates are one-based, like the status readout. */
export async function moveBoardCursor(board: Locator, column: number, row: number): Promise<Locator> {
  const canvas = board.getByRole("img", { name: "The board as the engine draws it", exact: true });
  const status = board.locator(".tkr-board-status-cell");
  const current = /^Column (\d+), row (\d+)$/.exec(await status.innerText());
  if (current === null) throw new Error("The board has no cell cursor");
  const dx = column - Number(current[1]);
  const dy = row - Number(current[2]);
  await canvas.focus();
  for (let i = 0; i < Math.abs(dx); i++) await canvas.press(dx < 0 ? "ArrowLeft" : "ArrowRight");
  for (let i = 0; i < Math.abs(dy); i++) await canvas.press(dy < 0 ? "ArrowUp" : "ArrowDown");
  await expect(status).toHaveText(`Column ${column}, row ${row}`);
  return canvas;
}
