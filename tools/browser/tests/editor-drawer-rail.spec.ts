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
  const leftRail = page.getByRole("group", { name: "Collapsed left sidebar" });
  const rightRail = page.getByRole("group", { name: "Collapsed right inspector" });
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

async function openRailProject(page: Page): Promise<Locator> {
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Rail");
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Collapse left sidebar" }).press("Enter");
  const rail = page.getByRole("group", { name: "Collapsed left sidebar" });
  await expect(rail).toBeVisible();
  return rail;
}

test("the New menu opens below its button while there is room, above it when there is not, and scrolls in a very low window (#5316)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const rail = await openRailProject(page);
  const button = rail.getByRole("button", { name: "New", exact: true });
  const menu = page.getByRole("menu", { name: "New", exact: true });
  await button.click();
  const size = (await menu.boundingBox())!.height;
  await page.keyboard.press("Escape");
  const at = (await button.boundingBox())!;
  const bottom = at.y + at.height;
  expect(bottom, "the button is in the lower half of the next window").toBeGreaterThan((bottom + size + 12) / 2);
  await page.setViewportSize({ width: 1440, height: Math.ceil(bottom + size + 12) });
  await button.click();
  expect((await menu.boundingBox())!.y, "there is room below").toBeGreaterThanOrEqual(bottom - 1);
  await menuIsWhole(page);
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 1440, height: Math.ceil(bottom + size / 2) });
  await button.click();
  await menuIsWhole(page);
  await page.keyboard.press("Escape");

  // The open drawer's button is near the top, so in a low window there is no room below it or above it.
  await page.getByRole("button", { name: "Expand left sidebar" }).press("Enter");
  const high = page.locator(".tkr-dock-left").getByRole("button", { name: "New", exact: true });
  const place = (await high.boundingBox())!;
  expect(place.y, "no room above").toBeLessThan(size);
  const low = Math.ceil(place.y + place.height + size - 40);
  await page.setViewportSize({ width: 1440, height: low });
  await high.press("Enter");
  const inside = (await menu.boundingBox())!;
  expect(inside.x, "it opens beside the button").toBeGreaterThanOrEqual(place.x + place.width - 1);
  expect(inside.y >= 0 && inside.y + inside.height <= low, `the menu stays in the window: ${JSON.stringify({ inside, low, size, place })}`).toBe(true);
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem").last()).toBeFocused();
  expect(await drawnWhole(menu.getByRole("menuitem").last()), "its last item can be reached").toBe(true);
});

test("a browser without anchored menus draws the New menu whole over the drawer's edge (#5316)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS) as (...query: string[]) => boolean;
    CSS.supports = ((...query: string[]) => query[0] === "anchor-name" ? false : supports(...query)) as typeof CSS.supports;
  });
  const rail = await openRailProject(page);
  await rail.getByRole("button", { name: "New", exact: true }).click();
  await expect(page.locator(".tkr-command-menu[popover]")).toHaveCount(0);
  await menuIsWhole(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Expand left sidebar" }).click();
  await page.locator(".tkr-dock-left").getByRole("button", { name: "New", exact: true }).click();
  await menuIsWhole(page);
  expect((await page.locator(".tkr-command-menu").boundingBox())!.width, "its items are not squeezed").toBeGreaterThan(180);
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 800, height: 1000 } });
  test("the collapsed drawer lies flat with whole, finger-sized buttons (#5316)", async ({ page }) => {
    const rail = await openRailProject(page);
    for (const width of [800, 1100]) {
      await page.setViewportSize({ width, height: 1000 });
      const boxes = [];
      for (const button of await rail.getByRole("button").all()) {
        const box = (await button.boundingBox())!;
        expect(Math.min(box.width, box.height), `${await button.getAttribute("aria-label")} at ${width}`).toBeGreaterThanOrEqual(43.5);
        expect(await drawnWhole(button)).toBe(true);
        boxes.push(box);
      }
      const flat = new Set(boxes.map((box) => Math.round(box.y))).size === 1;
      expect(flat, `${width} px`).toBe(width <= 860);
      await rail.getByRole("button", { name: "New", exact: true }).tap();
      await menuIsWhole(page);
      await page.keyboard.press("Escape");
    }
  });
});
