import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

async function openFile(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Command palette", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill(name);
  await palette.getByRole("option", { name: new RegExp(name.replace(".", "\\.")) }).first().click();
}

test("the left drawer folds its Game list, marks the open file, uses its full width and keeps its size (#5001, #5002, #5007)", async ({ page }, testInfo) => {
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
