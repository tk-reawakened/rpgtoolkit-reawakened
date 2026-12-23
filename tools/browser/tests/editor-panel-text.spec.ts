import { expect, test } from "@playwright/test";
import type { Locator } from "@playwright/test";

/** Every sentence a panel shows before anything in it is opened. */
async function shownText(panel: Locator): Promise<readonly string[]> {
  return panel.locator("p, figcaption, li").evaluateAll((elements) => elements
    .filter((element) => element.checkVisibility() && element.closest(".tkr-visually-hidden, details:not([open]) > :not(summary)") === null)
    .map((element) => (element as HTMLElement).innerText.trim().replace(/\s+/g, " "))
    .filter((text) => text !== ""));
}
/** A position is values, not prose. */
const POSITION = /^Player start marker: column \d+, row \d+, layer \d+$/;
const isShort = (text: string): boolean => POSITION.test(text) || text.split(" · ").every((phrase) => phrase.split(" ").length <= 5);

test("Game settings, Board settings and Tests show short lines and keep explanations behind help (#4999)", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Words");
  await wizard.getByLabel("BASIC DEMO! adventure").check();
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  // Copying the whole demo game into browser storage took over 20 s on a busy CI runner.
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 60_000 });

  const settings = page.locator('[aria-label="All game settings"]');
  for (const section of ["Project", "Startup", "Graphics", "Plugins"]) {
    await settings.getByRole("tab", { name: new RegExp(`^${section}`) }).click();
    expect((await shownText(settings)).filter((text) => !isShort(text)), `Game settings, ${section}`).toEqual([]);
  }

  const drawer = page.locator(".tkr-dock-left");
  await drawer.getByRole("button", { name: /tests/i }).first().click();
  const tests = drawer.getByRole("region", { name: "Saved RPGCode tests" });
  await expect(tests).toBeVisible();
  expect((await shownText(tests)).filter((text) => !isShort(text)), "Tests").toEqual([]);
  await tests.getByLabel("Help: Saved tests").click();
  await expect(tests.getByText(/a failed or racing save starts nothing/)).toBeVisible();
  const help = (await tests.locator(".tkr-help-tip-body").boundingBox())!;
  const edge = (await drawer.boundingBox())!;
  expect(help.x >= edge.x && help.x + help.width <= edge.x + edge.width, "the drawer does not cut the help off").toBe(true);
  await page.screenshot({ path: testInfo.outputPath("tests.png") });

  await page.getByRole("button", { name: "Command palette", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("town.brd");
  await palette.getByRole("option", { name: /town\.brd/ }).first().click();
  const inspector = page.getByRole("complementary", { name: "Board inspector", exact: true });
  await inspector.getByText("Board settings", { exact: true }).click();
  await expect(inspector.getByText("Board size fixed", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("board.png") });
  expect((await shownText(inspector)).filter((text) => !isShort(text)), "Board settings").toEqual([]);
  await inspector.getByLabel("Help: Board size").click();
  await expect(inspector.getByText(/create a new board at the wanted size/)).toBeVisible();
});
