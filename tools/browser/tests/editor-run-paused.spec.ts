import { expect, test } from "@playwright/test";

test("a run says Paused while the game is out of focus, even with its tab hidden, and Running again after (#5159)", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Paused");
  for (const starter of ["Start-up program", "Empty start board", "Empty first character"]) await wizard.getByLabel(starter).check();
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Run", exact: true }).click();

  const state = page.getByLabel("Current run").locator(".tkr-run-state");
  const game = page.frameLocator('iframe[title="Running game"]').locator("#screen");
  const tick = (): Promise<number> => game.evaluate(() => (Reflect.get(window, "__session") as { tick(): number }).tick());
  /** Two readings a second apart, so a halted game is told from a slow one. */
  const ticksInASecond = async (): Promise<number> => {
    const before = await tick();
    await page.waitForTimeout(1_000);
    return await tick() - before;
  };

  await game.click();
  await expect(state).toHaveText(/^Running \(tick/, { timeout: 30_000 });
  await expect.poll(ticksInASecond).toBeGreaterThan(0);

  // Out of focus with the game still on screen.
  await page.getByLabel("Current run").locator("summary, button").first().focus();
  await expect(state).toHaveText(/^Paused · Click the game \(tick/);
  expect(await ticksInASecond()).toBe(0);

  await game.click();
  await expect(state).toHaveText(/^Running \(tick/);
  await expect.poll(ticksInASecond).toBeGreaterThan(0);

  // Out of focus because another tab covers the game. A browser may stop a hidden page's frames at once, so hold them.
  await game.evaluate(() => {
    const request = window.requestAnimationFrame.bind(window);
    const held: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (callback) => held.push(callback);
    Reflect.set(window, "__releaseFrames", () => { window.requestAnimationFrame = request; for (const callback of held) request(callback); });
  });
  await page.waitForTimeout(500);
  await page.getByRole("tab", { name: /paused\.gam$/i }).click();
  await expect(page.locator('iframe[title="Running game"]')).toBeHidden();
  await expect(state).toHaveText(/^Paused · Click the game \(tick/);
  expect(await ticksInASecond()).toBe(0);

  await game.evaluate(() => { (Reflect.get(window, "__releaseFrames") as () => void)(); });
  await page.getByRole("tab", { name: "Running game" }).click();
  await game.click();
  await expect(state).toHaveText(/^Running \(tick/);
  await expect.poll(ticksInASecond).toBeGreaterThan(0);
});
