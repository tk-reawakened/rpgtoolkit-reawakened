import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

/** Every control is drawn whole: nothing on screen covers or clips its corners. */
async function drawnWhole(control: Locator): Promise<boolean> {
  return control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return ([[box.left + 3, box.top + 3], [box.right - 3, box.top + 3], [box.left + 3, box.bottom - 3], [box.right - 3, box.bottom - 3]] as const)
      .every(([x, y]) => { const hit = document.elementFromPoint(x, y); return hit !== null && element.contains(hit); });
  });
}
const NEW_ITEMS = ["New Board…", "New Animation…", "New Program…", "New Font…", "New Animated Tile…"];
async function menuIsWhole(page: Page): Promise<void> {
  const menu = page.getByRole("menu", { name: "New", exact: true });
  await expect(menu).toBeVisible();
  const items = menu.getByRole("menuitem");
  await expect(items).toHaveCount(NEW_ITEMS.length);
  for (const item of await items.all()) expect(await drawnWhole(item), `${await item.textContent()} is drawn whole`).toBe(true);
  const box = (await menu.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x >= 0 && box.y >= 0 && box.x + box.width <= view.width && box.y + box.height <= view.height, "the menu is inside the window").toBe(true);
}

test("a collapsed drawer is a rail of whole icons, and the New menu opens above every pane (#5003, #5004)", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Rail");
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  // Copying the whole demo game into browser storage took over 20 s on a busy CI runner.
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 60_000 });

  const left = page.locator(".tkr-dock-left");
  const leftRail = page.getByRole("toolbar", { name: "Collapsed left sidebar" });
  const rightRail = page.getByRole("toolbar", { name: "Collapsed right inspector" });
  for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
    await page.setViewportSize({ width, height });
    await left.getByRole("button", { name: "New", exact: true }).click();
    await menuIsWhole(page);
    await page.screenshot({ path: testInfo.outputPath(`new-menu-${width}.png`) });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu", { name: "New", exact: true })).toHaveCount(0);
    await expect(left.getByRole("button", { name: "New", exact: true })).toBeFocused();

    await page.getByRole("button", { name: "Collapse left sidebar" }).click();
    await expect(leftRail.getByRole("button")).toHaveCount(5);
    await expect(rightRail.getByRole("button", { name: "Show Tileset panel" })).toBeVisible();
    // The drawer would cut a tooltip off, so the rail draws none over its icons.
    await leftRail.getByRole("button", { name: "Show Game panel" }).hover();
    await expect(leftRail.locator(".tkr-action-tooltip:visible")).toHaveCount(0);
    for (const rail of [leftRail, rightRail]) for (const button of await rail.getByRole("button").all()) {
      await expect(button.locator("svg")).toHaveCount(1);
      expect(await drawnWhole(button), `${await button.getAttribute("aria-label")} is drawn whole`).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath(`rail-${width}.png`) });
    await leftRail.getByRole("button", { name: "New", exact: true }).click();
    await menuIsWhole(page);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Expand left sidebar" }).click();
    await expect(leftRail).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Collapse left sidebar" }).click();
  await leftRail.getByRole("button", { name: "Show Files panel" }).press("Enter");
  await expect(left.getByRole("button", { name: "Files", exact: true })).toHaveAttribute("aria-pressed", "true");
});
