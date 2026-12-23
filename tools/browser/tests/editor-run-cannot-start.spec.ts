import { expect, test } from "@playwright/test";

test("a game with no first character is reported as failed, not as Running (#5331)", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Nobody");
  await expect(wizard.getByLabel("Empty first character")).not.toBeChecked();
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Run", exact: true }).click();

  const state = page.getByLabel("Current run").locator(".tkr-run-state");
  await expect(state).toHaveText("Failed: an initial character must be defined · main/nobody.gam (tick 0)", { timeout: 30_000 });
  await expect(page.getByLabel("Current run")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("failed.png") });
  // The status is final: a later report must not turn it back into Running.
  await page.getByRole("tab", { name: /nobody\.gam$/i }).click();
  await expect(state).toHaveText(/^Failed: /);
});
