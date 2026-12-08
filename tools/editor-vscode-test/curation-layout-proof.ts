import type { expect as playwrightExpect, Locator } from "@playwright/test";

/** Check the rendered caption, not just the button's accessible name. */
export async function assertReadableCurationTile(panel: Locator, expect: typeof playwrightExpect): Promise<void> {
  const tile = panel.getByRole("region", { name: "Left tileset", exact: true }).getByRole("button", { name: "Tile 1", exact: true });
  await expect.poll(() => tile.evaluate((button) => {
    const image = button.querySelector("canvas");
    const caption = button.querySelector(":scope > span");
    if (image === null || caption === null) return false;
    const bounds = button.getBoundingClientRect();
    const picture = image.getBoundingClientRect();
    const text = caption.getBoundingClientRect();
    return text.width > 0 && text.height > 0 && text.top >= picture.bottom
      && text.left >= bounds.left && text.right <= bounds.right && text.bottom <= bounds.bottom;
  }), { timeout: 5_000, intervals: [100, 250, 500] }).toBe(true);
}
