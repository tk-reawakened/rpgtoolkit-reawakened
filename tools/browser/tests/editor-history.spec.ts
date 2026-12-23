// The History panel in a real browser (story 11.14, ADR 0022 D12.6/D12.10; #2849): every save is kept in the project's
// .tkr-history folder, and a creator browses, previews, restores and takes the restore back through the page's own controls
// and its real File System Access handles.
import { readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { evaluateStoredRead } from "./support/stored-file.ts";

const validMain = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));

async function commitTitle(page: Page, text: string): Promise<void> {
  const title = page.getByLabel("Game title");
  await title.click();
  await title.press("ControlOrMeta+a");
  await page.keyboard.type(text);
  await page.getByLabel("Game title").press("Tab"); // leaving the field commits it (no Apply step)
}
async function saveAllThroughApplicationMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: "Save All Open Documents" }).click();
  await expect(page.getByRole("status").filter({ hasText: "All changes saved" })).toBeVisible();
}

/**
 * The History panel lives in the optional bottom drawer, which a saved layout may leave collapsed. The header's toggle
 * brings the drawer back, and the assertion waits for the panel to be on screen (#2849).
 */
async function showHistory(page: Page): Promise<void> {
  const region = page.getByRole("region", { name: "Document history" });
  const show = page.getByRole("button", { name: "Expand bottom panel", exact: true });
  if (await show.isVisible()) await show.click();
  // The drawer is one tabbed panel (TOOL-13); History is its own tab.
  await page.locator(".tkr-panel-group-tab[data-command='view.show.history']").click();
  await expect(region).toBeVisible();
}
async function readStoredHistory(page: Page, folderName: string): Promise<readonly { path: string; reason: string; savedAt: number; sha256: string; bytes: number[] }[]> {
  return evaluateStoredRead(page, async (name) => {
    const storage = await navigator.storage.getDirectory();
    const project = await storage.getDirectoryHandle(name);
    const history = await project.getDirectoryHandle(".tkr-history");
    const entries = await history.getDirectoryHandle("entries");
    const blobs = await history.getDirectoryHandle("blobs");
    const stored: { path: string; reason: string; savedAt: number; sha256: string; bytes: number[] }[] = [];
    for await (const handle of entries.values()) {
      if (handle.kind !== "file") throw new Error("The history entries directory unexpectedly contains a folder");
      const file = await handle.getFile();
      const entry = JSON.parse(await file.text()) as { path: string; reason: string; savedAt: number; sha256: string };
      const blob = await blobs.getFileHandle(entry.sha256);
      stored.push({
        ...entry,
        bytes: Array.from(new Uint8Array(await (await blob.getFile()).arrayBuffer())),
      });
    }
    return stored;
  }, folderName);
}

async function projectHash(page: Page, folderName: string): Promise<string> {
  const bytes = await evaluateStoredRead(page, async (name) => {
    const storage = await navigator.storage.getDirectory();
    const project = await storage.getDirectoryHandle(name);
    const directory = await project.getDirectoryHandle("Main");
    const file = await (await directory.getFileHandle("one.gam")).getFile();
    return Array.from(new Uint8Array(await file.arrayBuffer()));
  }, folderName);
  return createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
}

test("history is kept in the project, previews a saved version read-only, restores it and takes the restore back", async ({ page }, testInfo) => {
  const folder = `TkrHistory-${randomUUID()}`;
  await page.addInitScript(async ({ bytes, folderName }: { readonly bytes: readonly number[]; readonly folderName: string }) => {
    const storage = await navigator.storage.getDirectory();
    const root = await storage.getDirectoryHandle(folderName, { create: true });
    const main = await root.getDirectoryHandle("Main", { create: true });
    const file = await main.getFileHandle("one.gam", { create: true });
    const writable = await file.createWritable();
    await writable.write(new Uint8Array(bytes));
    await writable.close();
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
  }, { bytes: validMain, folderName: folder });

  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "Open project folder" }).click();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const mainFolder = page.getByRole("treeitem", { name: /^Main,/ });
  await mainFolder.dblclick();
  const gameFile = page.getByRole("treeitem", { name: /^one\.gam/ });
  await expect(gameFile).toBeVisible();
  await gameFile.dblclick();
  const sourceEditor = page.locator(".tkr-editor-area > .tkr-editor");
  const title = sourceEditor.getByLabel("Game title");
  const sourceStatus = sourceEditor.locator(".tkr-settings-state");
  const original = await title.inputValue();

  await commitTitle(page, "First saved");
  await saveAllThroughApplicationMenu(page);
  await commitTitle(page, "Second saved");
  await saveAllThroughApplicationMenu(page);

  await showHistory(page);
  const panel = page.getByRole("region", { name: "Document history" });
  const storage = panel.getByText("Storage details", { exact: true });
  const location = panel.locator("[data-history-location]");
  await expect(location).toBeHidden();
  await storage.press("Enter");
  await expect(location).toBeVisible();
  await expect(location).toHaveText(/\.tkr-history folder/);
  await storage.press("Enter");
  await expect(location).toBeHidden();
  const rows = panel.locator("ol[aria-label='History entries'] button");
  await expect(rows.filter({ hasText: "checkpoint" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "saved" })).toHaveCount(2);
  const stored = await readStoredHistory(page, folder);
  expect(stored).toHaveLength(3);
  expect(stored.map((entry) => entry.reason).sort()).toEqual(["checkpoint", "manual", "manual"]);
  for (const entry of stored) {
    expect(entry.path).toBe("Main/one.gam");
    expect(createHash("sha256").update(new Uint8Array(entry.bytes)).digest("hex")).toBe(entry.sha256);
  }
  const checkpoint = stored.find((entry) => entry.reason === "checkpoint");
  const latestSave = stored.filter((entry) => entry.reason === "manual").sort((a, b) => a.savedAt - b.savedAt).at(-1);
  expect(checkpoint).toBeDefined();
  expect(latestSave).toBeDefined();
  expect(await projectHash(page, folder)).toBe(latestSave!.sha256);


  // A saved version opens in the same editor, read-only, and previewing writes nothing.
  await rows.filter({ hasText: "checkpoint" }).click();
  const preview = panel.locator(".tkr-history-preview-editor");
  await expect(preview.getByLabel("Game title")).toHaveValue(original);
  await expect(preview.getByLabel("Game title")).toBeDisabled();
  for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: testInfo.outputPath(`history-${width}.png`) });
  }
  await expect(sourceStatus).toHaveText("All changes saved");
  expect(await projectHash(page, folder)).toBe(latestSave!.sha256);

  // Restore asks first; confirming puts the original back, and the restore itself can be undone.
  await panel.getByRole("button", { name: "Restore this version" }).press("Enter");
  await panel.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(panel.getByRole("button", { name: "Confirm restore" })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Restore this version" })).toBeFocused();
  expect(await projectHash(page, folder)).toBe(latestSave!.sha256);
  await panel.getByRole("button", { name: "Restore this version" }).click();
  await panel.getByRole("button", { name: "Confirm restore" }).click();
  await expect(page.locator(".tkr-history > p[role='status']")).toHaveText(/Restore finished/);
  await expect(title).toHaveValue(original);
  await expect(sourceStatus).toHaveText("All changes saved");
  expect(await projectHash(page, folder)).toBe(checkpoint!.sha256);
  await panel.getByRole("button", { name: "Undo this restore" }).click();
  await expect(title).toHaveValue("Second saved");
  await expect(sourceStatus).toHaveText("All changes saved");
  expect(await projectHash(page, folder)).toBe(latestSave!.sha256);

  // The panel's actions are declared commands (story 11.31, ADR 0038 amendment): while the panel has focus, the palette
  // lists them by their own names, says why one is unavailable, and runs them.
  await panel.getByRole("button", { name: "Document", exact: true }).focus();
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill(">Cancel History Restore");
  const cancel = page.locator(".tkr-command-palette-option").filter({ hasText: "Cancel History Restore or Delete" });
  await expect(cancel).toBeDisabled();
  await expect(cancel.locator(".tkr-command-palette-reason")).toHaveText("Nothing is waiting for confirmation");
  await search.fill(">Show Project History");
  await search.press("Enter");
  await expect(panel.getByRole("button", { name: "Project", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(rows.filter({ hasText: "Main/one.gam" }).first()).toBeVisible();
});

test("the History panel shows its empty state, and a damaged history record, in dark mode (#5284)", async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  const folderName = `TkrHistoryStates-${randomUUID()}`;
  await page.addInitScript(async ({ bytes, folderName }: { readonly bytes: readonly number[]; readonly folderName: string }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folderName, { create: true });
    const main = await (await root.getDirectoryHandle("Main", { create: true })).getFileHandle("one.gam", { create: true });
    const writable = await main.createWritable();
    await writable.write(new Uint8Array(bytes));
    await writable.close();
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
  }, { bytes: validMain, folderName });
  const open = async (): Promise<void> => {
    await page.goto("/tools/browser/editor-web/index.html");
    await page.getByRole("button", { name: "Open project folder" }).click();
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await page.getByRole("treeitem", { name: /^Main,/ }).dblclick();
    await page.getByRole("treeitem", { name: /^one\.gam/ }).dblclick();
    await expect(page.getByLabel("Game title")).toBeVisible();
    await showHistory(page);
  };
  const panel = page.getByRole("region", { name: "Document history" });
  const capture = async (state: string): Promise<void> => {
    for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), `${state} at ${width}: nothing is cut off`).toBe(false);
      await page.screenshot({ path: testInfo.outputPath(`history-${state}-${width}.png`) });
    }
  };
  await open();
  await panel.getByRole("button", { name: "Project", exact: true }).click();
  await panel.getByRole("button", { name: "Checkpoints", exact: true }).click();
  await expect(panel.getByText("No versions yet", { exact: true })).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await capture("empty");

  await page.evaluate(async (name) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    const entries = await (await root.getDirectoryHandle(".tkr-history", { create: true })).getDirectoryHandle("entries", { create: true });
    const writable = await (await entries.getFileHandle("00000000-damaged.json", { create: true })).createWritable();
    await writable.write("{ not json");
    await writable.close();
  }, folderName);
  await open();
  await expect(panel.getByRole("alert", { name: "History problems" })).toContainText("damaged");
  await expect(panel.getByText("No versions yet", { exact: true })).toHaveCount(0);
  await capture("error");
});
