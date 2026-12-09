import { expect, test } from "@playwright/test";

// A browser without a folder picker uses its own storage (editor-browser-storage.spec.ts); this is the one that cannot.
test("without a folder picker or writable browser storage the editor explains the session-copy limitation", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: undefined });
    delete (FileSystemFileHandle.prototype as { createWritable?: unknown }).createWritable;
  });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.locator("#host-status")).toContainText("Open a .gam session copy instead; folder changes will not be saved.");
});
