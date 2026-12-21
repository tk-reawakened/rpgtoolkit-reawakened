import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { readZip, readZipFolders } from "@tk-reawakened/core";

/** ADR 0048: a browser with no folder picker (Firefox, Safari, Electron panes) keeps projects in its own storage. */
interface ProofWindow extends Window {
  __tkrCspViolations?: string[];
}

test.use({ trace: "retain-on-failure" });

async function openEditor(page: Page): Promise<void> {
  await page.goto("/tools/browser/editor-web/index.html");
  await expect(page.getByRole("button", { name: "Import project ZIP…" })).toBeVisible();
}

const recentNames = (page: Page): Promise<string[]> => page.locator("#recent-project option").allTextContents();

test("without a folder picker a project is created, reopened after a reload, downloaded, imported and deleted", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
    delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker;
    window.addEventListener("securitypolicyviolation", (event) => {
      ((window as ProofWindow).__tkrCspViolations ??= []).push(event.effectiveDirective);
    });
  });
  await openEditor(page);
  await expect(page.getByRole("button", { name: "Open project folder" })).toBeHidden();

  await expect(page.locator("#first-board-tutorial")).toBeHidden();
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await expect(wizard.getByText("Browser storage", { exact: true })).toBeVisible();
  await expect(wizard.getByText("Storage may clear", { exact: true })).toBeVisible();
  await expect(wizard.getByText("Backup: Download ZIP", { exact: true })).toBeVisible();
  await wizard.getByLabel("Game name").fill("Storage Quest");
  await wizard.getByRole("button", { name: "Create project" }).click();
  const title = page.getByLabel("Game title");
  await expect(title).toHaveValue("Storage Quest");
  await title.fill("Kept in the browser");
  await page.getByLabel("Game title").press("Tab"); // leaving the field commits it (no Apply step)
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();

  await page.reload();
  await openEditor(page);
  const tipPanel = page.locator("#first-board-tutorial");
  await page.locator("#welcome-help summary").press("Enter");
  await page.getByRole("button", { name: "Tip of day", exact: true }).press("Enter");
  const tipPreference = tipPanel.getByLabel("Show a tip when the editor opens");
  await expect(tipPreference).not.toBeChecked();
  await tipPreference.press("Space");
  await expect(tipPreference).toBeChecked();
  await page.reload();
  await openEditor(page);
  await expect(tipPanel).toBeVisible();
  await tipPanel.getByRole("button", { name: "Close help" }).press("Enter");
  await expect.poll(() => recentNames(page)).toEqual(["Storage Quest (browser storage)"]);
  await page.getByRole("button", { name: "Reopen project" }).press("Enter");
  await expect(title).toHaveValue("Kept in the browser");
  await expect(page.getByText("Storage may clear", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  const downloading = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Download Project ZIP" }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Storage Quest.zip");
  const archive = readFileSync(await download.path());
  const entries = readZip(new Uint8Array(archive), "Storage Quest.zip");
  if (!entries.ok) throw new Error(entries.error.message);
  expect(entries.value.some((file) => /^Main\/.+\.gam$/i.test(file.path))).toBe(true);
  expect(entries.value.some((file) => file.path.startsWith(".tkr-history/"))).toBe(false);
  const folders = readZipFolders(new Uint8Array(archive), "Storage Quest.zip");
  if (!folders.ok) throw new Error(folders.error.message);
  expect(folders.value, "a blank project's empty type folders are kept").toContain("Boards/");

  await page.reload();
  await openEditor(page);
  await page.locator("#import-project-file").setInputFiles({ name: "Storage Quest.zip", mimeType: "application/zip", buffer: archive });
  await expect(title).toHaveValue("Kept in the browser");

  await page.reload();
  await openEditor(page);
  await expect.poll(async () => (await recentNames(page)).sort()).toEqual(["Storage Quest (2) (browser storage)", "Storage Quest (browser storage)"]);
  await page.locator("#recent-project").selectOption({ label: "Storage Quest (2) (browser storage)" });
  await page.getByRole("button", { name: "Delete browser project…" }).click();
  await page.getByRole("button", { name: "Delete project", exact: true }).click();
  await expect.poll(() => recentNames(page)).toEqual(["Storage Quest (browser storage)"]);

  expect(await page.evaluate(() => (window as ProofWindow).__tkrCspViolations ?? [])).toEqual([]);
});
