import { expect, test } from "@playwright/test";

test("an open game file is not renamed or deleted, and Game settings says when the file is gone (#5206)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Mover");
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const row = page.getByRole("treeitem", { name: /^Mover\.gam, main editor/ });
  await page.getByRole("treeitem", { name: /^Main, folder/ }).press("ArrowRight");
  await expect(row).toBeVisible();
  const askToDelete = async (): Promise<void> => {
    await row.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete Selected File…" }).press("Enter");
  };

  // Open: the file stays, and the person is told why.
  await row.press("F2");
  const rename = page.getByRole("group", { name: "Rename Main/Mover.gam" });
  await rename.getByRole("textbox").fill("moved.gam");
  await rename.getByRole("textbox").press("Enter");
  await expect(page.getByRole("alert")).toContainText("Close it before renaming Main/Mover.gam");
  await rename.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await askToDelete();
  await expect(page.getByRole("alert")).toContainText("Close it before deleting Main/Mover.gam");
  await expect(row).toBeVisible();

  // Closed: it can be deleted, and Game settings then says so instead of doing nothing.
  await page.getByRole("button", { name: /^Close .*Mover\.gam/ }).first().click();
  await expect(page.getByLabel("Game title")).toHaveCount(0);
  await askToDelete();
  await page.getByRole("dialog", { name: /^Delete Main\/Mover\.gam\?/ }).getByRole("button", { name: "Delete", exact: true }).click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Game", exact: true }).click();
  await page.getByRole("button", { name: "Game settings", exact: true }).click();
  const told = page.getByRole("dialog", { name: /^Could not open Main\/Mover\.gam/ });
  await expect(told).toBeVisible();
  await told.getByRole("button").first().click();
  await expect(told).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Game settings", exact: true })).toBeVisible();
});

test("deleting files one after another keeps the keyboard in Files (#5357)", async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Tidy");
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const rows = page.getByRole("tree", { name: "Project files" }).getByRole("treeitem");
  await rows.first().focus();
  const names = (): Promise<(string | null)[]> => rows.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
  const remove = async (): Promise<void> => {
    await page.keyboard.press("Delete");
    await page.getByRole("dialog", { name: /^Delete / }).getByRole("button", { name: "Delete", exact: true }).press("Enter");
  };
  const listed = await names();
  expect(listed.length).toBeGreaterThan(4);
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await remove();
  await expect(rows).toHaveCount(listed.length - 1);
  await expect(rows.nth(1)).toHaveAttribute("aria-label", listed[2]!);
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("End");
  await remove();
  await expect(rows).toHaveCount(listed.length - 2);
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(rows.nth(listed.length - 4)).toBeFocused();
});
