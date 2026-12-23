import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function openFile(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Command palette", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill(name);
  await palette.getByRole("option", { name: new RegExp(name.replace(".", "\\.")) }).first().click();
}

async function collapseFromPalette(page: Page): Promise<void> {
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("dialog", { name: "Command palette" }).getByRole("combobox");
  await search.fill("Collapse All");
  await search.press("Enter");
}

test("the left drawer folds its Game list, marks the open file, uses its full width and keeps its size and the keyboard (#5001, #5002, #5007, #5338)", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Drawer");
  await wizard.getByLabel("BASIC DEMO! adventure").check();
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  // Copying the whole demo game into browser storage took over 20 s on a busy CI runner.
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 60_000 });

  const drawer = page.locator(".tkr-dock-left");
  const game = drawer.getByRole("region", { name: "Game", exact: true });
  const marked = game.locator('[aria-current="true"]');
  await expect(game.getByRole("group", { name: "Boards", exact: true })).toBeVisible();
  await expect(marked, "no file is marked while none from the list is open").toHaveCount(0);
  await openFile(page, "town.brd");
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveAccessibleName(/town\.brd$/);

  // Rows run from edge to edge, straight under the navigator's own bar.
  const body = (await drawer.locator(".tkr-panel-group").boundingBox())!;
  const bar = (await drawer.locator(".tkr-panel-group-header").boundingBox())!;
  const row = (await marked.boundingBox())!;
  const settings = (await game.getByRole("button", { name: "Game settings" }).boundingBox())!;
  const handleEdge = (await drawer.getByRole("separator").first().boundingBox())!.x;
  expect(row.x - body.x).toBeLessThanOrEqual(1);
  expect(Math.abs(handleEdge - (row.x + row.width)), "rows end where the resize handle starts").toBeLessThanOrEqual(1);
  expect(settings.y - (bar.y + bar.height)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("game.png") });

  const groups = game.locator(".tkr-game-group-toggle");
  const open = game.locator('.tkr-game-group-toggle[aria-expanded="true"]');
  expect(await open.count()).toBeGreaterThan(3);
  await drawer.getByRole("button", { name: "Collapse All", exact: true }).click();
  await expect(open).toHaveCount(0);
  await expect(groups.first()).toBeVisible();
  await groups.first().click();
  await expect(open).toHaveCount(1);
  await drawer.getByRole("button", { name: "Files", exact: true }).click();
  const files = drawer.getByRole("tree", { name: "Project files" });
  await files.getByRole("treeitem", { name: /^Boards, folder/ }).dblclick();
  await expect(files.getByRole("treeitem", { name: /^town\.brd,/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("files.png") });
  await drawer.getByRole("button", { name: "Collapse All", exact: true }).click();
  await expect(files.getByRole("treeitem", { name: /^town\.brd,/ })).toHaveCount(0);

  // The palette's Collapse All leaves the keyboard in the list, not on the page (#5338).
  await files.getByRole("treeitem", { name: /^Boards, folder/ }).dblclick();
  await files.getByRole("treeitem", { name: /^town\.brd,/ }).click();
  await collapseFromPalette(page);
  await expect(files.getByRole("treeitem", { name: /^town\.brd,/ })).toHaveCount(0);
  await expect(files.locator('[role="treeitem"]:focus')).toHaveCount(1);
  await drawer.getByRole("button", { name: "Game", exact: true }).click();
  await groups.first().focus();
  if (await groups.first().getAttribute("aria-expanded") === "false") await groups.first().click();
  await game.locator(".tkr-game-row button").first().focus();
  await collapseFromPalette(page);
  await expect(open).toHaveCount(0);
  await expect(groups.first()).toBeFocused();

  // In forced colours the ring on the open file stands out from the row's own highlight, and rows touch.
  await page.emulateMedia({ forcedColors: "active" });
  await openFile(page, "town.brd");
  await game.getByRole("group", { name: "Boards", exact: true }).locator(".tkr-game-group-toggle").press("Enter");
  await marked.focus();
  await expect(marked).toBeFocused();
  const ring = await marked.evaluate((node) => { const style = getComputedStyle(node); return { ring: style.outlineColor, text: style.color, row: style.backgroundColor, drawn: style.outlineStyle }; });
  expect(ring.drawn).toBe("solid");
  expect(ring.ring).toBe(ring.text);
  expect(ring.ring).not.toBe(ring.row);
  await page.emulateMedia({ forcedColors: null });
  const session = await page.context().newCDPSession(page);
  for (const scale of [1, 2]) {
    await session.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: scale, mobile: false });
    await expect.poll(() => page.evaluate(() => devicePixelRatio)).toBe(scale);
    const rows = await game.locator(".tkr-game-row:visible").evaluateAll((nodes) => nodes.map((node) => { const box = node.getBoundingClientRect(); return [box.top, box.bottom]; }));
    expect(rows.length).toBeGreaterThan(1);
    for (const [index, box] of rows.slice(1).entries()) expect(Math.abs(box[0]! - rows[index]![1]!), `no gap between rows at ${scale}x`).toBeLessThanOrEqual(1);
  }
  await session.send("Emulation.clearDeviceMetricsOverride");
  await page.setViewportSize({ width: 1440, height: 900 });

  // A sound opens in a player whose tab is not called by its path; the list still marks it (#5338).
  await openFile(page, "demo-town.mid");
  await expect(page.getByRole("tab", { name: "Audio: demo-town.mid" })).toBeVisible();
  await expect(marked).toHaveCount(1);
  await expect(marked, "marked even while its group is folded").toHaveAttribute("aria-label", /demo-town\.mid$/);
  await page.screenshot({ path: testInfo.outputPath("sound.png") });

  const width = async (): Promise<number> => (await drawer.boundingBox())!.width;
  const drag = async (by: number): Promise<void> => {
    const handle = (await drawer.getByRole("separator").first().boundingBox())!;
    const x = handle.x + handle.width / 2;
    await page.mouse.move(x, 400);
    await page.mouse.down();
    await page.mouse.move(x + by, 400, { steps: 5 });
    await page.mouse.up();
  };
  await drag(900);
  expect(await width(), "the widest size").toBe(480);
  await drag(-900);
  expect(await width(), "the narrowest size").toBe(128);
  await drag(200);
  const kept = await width();
  expect(kept).toBeGreaterThan(300);
  expect(kept).toBeLessThan(350);
  await page.reload();
  await page.getByRole("button", { name: "Reopen project" }).click();
  await expect(page.locator(".tkr-dock-left .tkr-panel-group")).toBeVisible({ timeout: 20_000 });
  await expect.poll(width, { message: "the size is kept after a reload" }).toBe(kept);
});
