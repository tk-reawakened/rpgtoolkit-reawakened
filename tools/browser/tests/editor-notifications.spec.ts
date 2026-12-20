import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

interface NotificationWindow extends Window {
  __notificationFolder?: FileSystemDirectoryHandle;
  __notificationReleasePendingFocus?: () => void;
}

const mainGame = [...readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url))];

test("notifications and Output clear independently; bell and View commands are reachable", async ({ page }) => {
  page.setDefaultTimeout(10_000);
  const folderName = `TkrNotifications-${randomUUID()}`;
  await page.route("**/tools/browser/editor-web/index.html", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const slot = '<span id="build-badge" class="tkr-web-build"></span>';
    const populatedBadge = '<span id="build-badge" class="tkr-web-build"><button type="button" class="tkr-canary-badge">canary test</button></span>';
    await route.fulfill({ response, body: html.replace(slot, populatedBadge) });
  });
  await page.addInitScript(async ({ bytes, name }: { readonly bytes: readonly number[]; readonly name: string }) => {
    const storage = await navigator.storage.getDirectory();
    const root = await storage.getDirectoryHandle(name, { create: true });
    const main = await root.getDirectoryHandle("Main", { create: true });
    const file = await main.getFileHandle("example.gam", { create: true });
    const writable = await file.createWritable();
    await writable.write(new Uint8Array(bytes));
    await writable.close();
    const secondProject = await storage.getDirectoryHandle(`${name}-second`, { create: true });
    const secondMain = await secondProject.getDirectoryHandle("Main", { create: true });
    const secondFile = await secondMain.getFileHandle("example.gam", { create: true });
    const secondWritable = await secondFile.createWritable();
    await secondWritable.write(new Uint8Array(bytes));
    await secondWritable.close();
    const emptyProject = await storage.getDirectoryHandle(`${name}-empty`, { create: true });
    const choices = [root, emptyProject, emptyProject, secondProject];
    let pickerCalls = 0;
    (window as NotificationWindow).__notificationFolder = root;
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => choices[pickerCalls++] ?? emptyProject,
    });
  }, { bytes: mainGame, name: folderName });

  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as NotificationWindow).__notificationFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.locator("#host-status")).toContainText("Opened Main/example.gam.");
  const title = page.getByLabel("Game title");
  await expect(title).toBeVisible();
  const originalTitle = await title.inputValue();

  const bell = page.locator(".tkr-notifications-bell");
  const badge = page.locator(".tkr-notifications-badge");
  const popover = page.locator(".tkr-notifications-popover");
  const entries = popover.locator(".tkr-notifications-list li");
  const output = page.locator("#settings > section:visible").getByLabel("Output messages");
  const paletteTrigger = page.getByRole("button", { name: "Command palette", exact: true });
  await expect(bell).toBeVisible();
  const canaryBadge = page.locator("#build-badge .tkr-canary-badge");
  await expect(canaryBadge).toBeVisible();
  const badgeBounds = await canaryBadge.boundingBox();
  const bellBounds = await bell.boundingBox();
  if (badgeBounds === null || bellBounds === null) throw new Error("The canary badge and notification bell need visible bounds.");
  expect(badgeBounds.x + badgeBounds.width).toBeLessThan(bellBounds.x);

  const openCommand = async (query: string) => {
    await paletteTrigger.click();
    const palette = page.getByRole("dialog", { name: "Command palette" });
    const search = palette.getByRole("combobox", { name: "Search commands and files" });
    await search.fill(`>${query}`);
    await expect(palette.getByRole("button", { name: new RegExp(query, "i") }).first()).toBeVisible();
    await search.press("Enter");
  };
  const openInvalidFolder = async () => {
    await openCommand("Open Project Folder");
    await expect(page.locator("#host-status")).toContainText("The selected folder has no .gam files.");
    await expect(title).toHaveValue(originalTitle);
  };

  // This is a real host warning: opening an empty folder through the project picker leaves the current workbench intact.
  await openInvalidFolder();
  await expect(badge).toHaveText("1");
  await bell.focus();
  await page.keyboard.press("Enter");
  await expect(popover).toBeVisible();
  await expect(entries).toHaveCount(1);
  const firstMessage = await entries.first().locator("p").innerText();
  await expect(entries.first()).toContainText("The selected folder has no .gam files.");
  const clearNotifications = popover.getByRole("button", { name: "Clear notifications", exact: true });
  await expect(clearNotifications).toBeFocused();

  await bell.focus();
  await page.keyboard.press("Enter");
  await expect(popover).toBeVisible();
  await expect(clearNotifications).toBeFocused();

  await popover.getByRole("button", { name: "Open Output", exact: true }).click();
  await expect(popover).toBeHidden();
  await expect(output).toBeVisible();
  await expect(output).toContainText(firstMessage);
  await expect(output).toBeFocused();
  await page.getByRole("button", { name: "Clear output", exact: true }).click();
  await expect(output).not.toContainText(firstMessage);
  await bell.focus();
  await page.keyboard.press("Enter");
  await expect(entries).toHaveCount(1);
  await expect(entries.first().locator("p")).toHaveText(firstMessage);
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(bell).toBeFocused();

  await openInvalidFolder();
  await expect(badge).toHaveText("1");
  await bell.focus();
  await page.keyboard.press("Enter");
  await expect(popover).toBeVisible();
  await expect(entries).toHaveCount(2);
  const secondMessage = (await entries.allInnerTexts()).find((message) => message.includes("The selected folder has no .gam files."));
  expect(secondMessage).toBeDefined();
  await popover.getByRole("button", { name: "Clear notifications", exact: true }).click();
  await expect(popover.locator(".tkr-notifications-empty")).toBeVisible();
  await expect(output).toContainText("The selected folder has no .gam files.");
  await expect(badge).toHaveCount(0);

  await page.screenshot({ path: "/tmp/tkr-editor-notifications-5115.png", fullPage: false });
  await page.getByRole("button", { name: "Clear output", exact: true }).click();
  await expect(output).not.toContainText("The selected folder has no .gam files.");
  await expect(popover).toBeHidden();

  await openCommand("Show notifications");
  await expect(popover).toBeVisible();
  await expect(popover.locator(".tkr-notifications-empty")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popover).toBeHidden();
  await expect(paletteTrigger).toBeFocused();

  await paletteTrigger.click();
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const search = palette.getByRole("combobox", { name: "Search commands and files" });
  await search.fill(">Open Output");
  await expect(palette.getByRole("button", { name: /Open Output/i }).first()).toBeVisible();
  await page.evaluate(() => {
    const target = window as NotificationWindow;
    const originalRequestAnimationFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      window.requestAnimationFrame = originalRequestAnimationFrame;
      target.__notificationReleasePendingFocus = () => callback(performance.now());
      return 1;
    }) as typeof window.requestAnimationFrame;
  });
  await search.press("Enter");
  const pendingFocusWasQueued = await page.evaluate(() =>
    (window as NotificationWindow).__notificationReleasePendingFocus !== undefined);
  expect(pendingFocusWasQueued).toBe(true);

  await openCommand("Open Project Folder");
  await expect(page.locator("#project-name")).toHaveText(`${folderName}-second`);
  const activeOutput = page.locator("#settings > section:visible .tkr-output");
  await expect(activeOutput).toHaveCount(1);
  await page.evaluate(() => (window as NotificationWindow).__notificationReleasePendingFocus?.());
  await expect(activeOutput).not.toBeFocused();
});
