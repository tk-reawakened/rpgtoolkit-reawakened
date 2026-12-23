import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

interface Edges { readonly top: number; readonly bottom: number; readonly middle: number }
async function edges(page: Page, selector: string): Promise<readonly Edges[]> {
  const found = await page.locator(selector).evaluateAll((elements) => elements
    .map((element) => element.getBoundingClientRect())
    .filter((box) => box.width > 1 && box.height > 1)
    .map((box) => ({ top: box.top, bottom: box.bottom, middle: (box.top + box.bottom) / 2 })));
  expect(found.length, `${selector} is on screen`).toBeGreaterThan(0);
  return found;
}

for (const deviceScaleFactor of [1, 2]) test.describe(`at ${deviceScaleFactor}x`, () => {
  test.use({ deviceScaleFactor, viewport: { width: 1440, height: 900 } });

  test("tabs meet the editor, the split button is as tall as a tab, and each toolbar row shares one centre (#4996, #4997, #5000)", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
    await page.goto("/tools/browser/editor-web/index.html");
    await page.getByRole("button", { name: "New project…" }).press("Enter");
    const wizard = page.getByRole("dialog", { name: "New project" });
    await wizard.getByLabel("Game name").fill("Aligned");
    await wizard.getByLabel("BASIC DEMO! adventure").check();
    await wizard.getByRole("button", { name: "Create project" }).press("Enter");
    // Copying the whole demo game into browser storage took over 20 s on a busy CI runner.
    await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Command palette", exact: true }).click();
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await palette.getByRole("combobox").fill("town.brd");
    await palette.getByRole("option", { name: /town\.brd/ }).first().click();
    await expect(page.locator(".tkr-board-stage")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel("Layer", { exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("shell.png") });

    const [editor] = await edges(page, ".tkr-editor");
    const tabs = await edges(page, ".tkr-tab");
    const [split] = await edges(page, ".tkr-split-commands button");
    // One pixel is the rule between the bar and the editor.
    for (const tab of tabs) expect(Math.abs(editor!.top - 1 - tab.bottom), "a tab reaches the editor").toBeLessThanOrEqual(0.5);
    expect(Math.abs(split!.top - tabs[0]!.top), "the split button starts with the tabs").toBeLessThanOrEqual(0.5);
    expect(Math.abs(split!.bottom - tabs[0]!.bottom), "the split button ends with the tabs").toBeLessThanOrEqual(0.5);

    // The bar hides its overflow, so a focus ring outside these controls would be cut off.
    for (const selector of [".tkr-split-commands button", ".tkr-tab-active"]) {
      await page.locator(selector).focus();
      await page.keyboard.press("Shift");
      const ring = await page.locator(selector).evaluate((element) => {
        const style = getComputedStyle(element);
        return { drawn: style.outlineStyle !== "none", outside: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset) };
      });
      expect(ring, `${selector} draws its whole focus ring`).toEqual({ drawn: true, outside: 0 });
    }

    const controls = await edges(page, ".tkr-board-controls > *");
    const rows: Edges[][] = [];
    for (const control of controls) {
      const row = rows.find((items) => items.some((item) => control.top < item.bottom && item.top < control.bottom));
      if (row === undefined) rows.push([control]); else row.push(control);
    }
    for (const row of rows) for (const control of row) expect(Math.abs(control.middle - row[0]!.middle), "a toolbar row shares one centre").toBeLessThanOrEqual(1);
    const [layer] = await edges(page, ".tkr-board-layer-row select");
    const [zoom] = await edges(page, ".tkr-board-toolbar-view button");
    expect(Math.abs(layer!.middle - zoom!.middle), "Layer is level with the icons beside it").toBeLessThanOrEqual(1);
  });
});
