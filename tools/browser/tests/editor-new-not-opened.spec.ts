import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

/** From now on this file can be written and checked, but the workbench's own opening of it fails to read it. */
async function refuseOpening(page: Page, name: string): Promise<void> {
  await page.evaluate((fileName) => {
    Error.stackTraceLimit = 100;
    const original = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = function (this: FileSystemFileHandle) {
      if (this.name === fileName && /\bopenPath\b/.test(new Error().stack ?? "")) return Promise.reject(new DOMException("The folder went away.", "NotReadableError"));
      return original.call(this);
    };
    Reflect.set(window, "allowOpening", () => { FileSystemFileHandle.prototype.getFile = original; });
  }, name);
}

/** The person is told that the file was saved, and can open it from Files once reading works again. */
async function saidAndOpensLater(page: Page, path: string): Promise<void> {
  const told = page.getByRole("dialog", { name: `${path} saved · Not opened` });
  await expect(told).toContainText("Open it from Files.");
  await expect(told).not.toContainText("Nothing else was changed");
  await told.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("tab", { name: path })).toHaveCount(0);
  await page.evaluate(() => { (Reflect.get(window, "allowOpening") as () => void)(); });

  await page.locator(".tkr-dock-left").getByRole("button", { name: "Files", exact: true }).click();
  const [folder, name] = path.split("/") as [string, string];
  await page.getByRole("treeitem", { name: new RegExp(`^${folder}, folder`) }).press("ArrowRight");
  await page.getByRole("treeitem", { name: new RegExp(`^${name.replace(".", "\\.")}, `) }).press("Enter");
  await expect(page.getByRole("tab", { name: path })).toHaveAttribute("aria-selected", "true");
}

test("New says when a file was saved but not opened, and Files still opens it (#5208)", async ({ page }) => {
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Unopened");
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 20_000 });

  await refuseOpening(page, "meadow.brd");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Board…" }).click();
  const board = page.getByRole("dialog", { name: "New board" });
  await board.getByLabel("Name", { exact: true }).fill("meadow");
  await board.getByLabel("Name", { exact: true }).press("Enter");
  await saidAndOpensLater(page, "Boards/meadow.brd");

  await refuseOpening(page, "greeting.prg");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Program…" }).click();
  await page.getByRole("dialog", { name: /New program checks for an existing path/ }).getByRole("button", { name: "OK", exact: true }).click();
  const save = page.getByRole("dialog", { name: "Save the new program as" });
  await save.getByLabel("Save the new program as").fill("Prg/greeting.prg");
  await save.getByRole("button", { name: "Save", exact: true }).click();
  await saidAndOpensLater(page, "Prg/greeting.prg");
});
