import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { BinaryReader, readItem } from "@tk-reawakened/core";
import { evaluateStoredRead } from "./support/stored-file.ts";

// Issue #4972: an item reference row offers New… when the host can make that kind of file, the new program is written
// through the host's own New Program path, and the reference is stored, saved and still there after reopening the item.

const EDITOR = "/tools/browser/editor-web/index.html";
const ITEM = "Item/chest.itm";
const PROGRAM = "Prg/from-picker.prg";
const item = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/item/item_minor7.itm", import.meta.url)));

async function installEmptyDestination(page: Page, folder: string): Promise<void> {
  await page.addInitScript(async (name: string) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    Reflect.set(window, "__tkrPickerReady", true);
  }, folder);
}

async function readProjectFile(page: Page, folder: string, path: string): Promise<number[] | null> {
  return evaluateStoredRead(page, async ({ name, file }: { readonly name: string; readonly file: string }) => {
    try {
      let directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
      const parts = file.split("/");
      for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
      const found = await (await directory.getFileHandle(parts.at(-1)!)).getFile();
      return Array.from(new Uint8Array(await found.arrayBuffer()));
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return null;
      throw error;
    }
  }, { name: folder, file: path });
}

async function writeProjectFile(page: Page, folder: string, path: string, bytes: readonly number[]): Promise<void> {
  await page.evaluate(async ({ name, file, data }: { readonly name: string; readonly file: string; readonly data: readonly number[] }) => {
    let directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    const parts = file.split("/");
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part, { create: true });
    const writable = await (await directory.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
    await writable.write(new Uint8Array(data));
    await writable.close();
  }, { name: folder, file: path, data: bytes });
}

async function openFile(page: Page, path: string): Promise<void> {
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const tab = page.getByRole("tab", { name: new RegExp(`^${path.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  if (await tab.count()) {
    await tab.click();
  } else {
    for (const name of path.split("/").slice(0, -1)) {
      const folderRow = page.getByRole("treeitem", { name: new RegExp(`^${name}, folder`) });
      if (await folderRow.getAttribute("aria-expanded") !== "true") await folderRow.dblclick();
    }
    const name = path.split("/").at(-1)!;
    await page.getByRole("treeitem", { name: new RegExp(`^${name.replaceAll(".", "\\.")},`) }).dblclick();
  }
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

test.use({ actionTimeout: 15_000, screenshot: "only-on-failure" });

test("an item reference creates a new program from its row, saves it and reopens with the reference (#4972)", async ({ page }) => {
  test.setTimeout(240_000);
  const folder = `TkrCreateRef-${randomUUID()}`;
  await installEmptyDestination(page, folder);
  await page.goto(EDITOR);
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);

  await page.getByRole("button", { name: "New project…" }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await expect(wizard).toBeVisible();
  await wizard.getByLabel("Game name").fill("Create Ref Quest");
  await wizard.getByRole("button", { name: "Choose folder…" }).click();
  await expect(wizard.getByRole("status").filter({ hasText: /^TkrCreateRef-/ })).toBeVisible();
  await wizard.getByRole("button", { name: "Create project" }).click();
  await expect(wizard).toHaveCount(0);

  // The item is a documented fixture; every reference below is authored through the real editor.
  await writeProjectFile(page, folder, ITEM, item);
  await page.getByRole("button", { name: "Refresh Project Files", exact: true }).click();
  await openFile(page, ITEM);
  const itemEditor = page.locator('.tkr-definition-workspace[aria-label="Item editor"]:visible');
  await expect(itemEditor).toBeVisible();
  // This fixture is a board NPC, so it opens on Appearance; the capabilities are on Overview.
  await itemEditor.getByRole("tab", { name: "Overview", exact: true }).click();
  await itemEditor.getByRole("button", { name: "Equipable", exact: true }).click();
  await expect(itemEditor.getByRole("button", { name: "Equipable", exact: true })).toHaveAttribute("aria-pressed", "true");
  await itemEditor.getByRole("tab", { name: "Equipment", exact: true }).click();

  // The row's New… asks the host's own New Program path for a path, then stores the created file's reference.
  const equip = itemEditor.getByLabel("Equip program", { exact: true });
  await equip.focus();
  await itemEditor.getByRole("button", { name: "New equip program", exact: true }).click();
  // The host's New Program path warns about its existing-path check before asking for a name.
  const warning = page.getByRole("dialog", { name: /New program checks for an existing path/ });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "OK", exact: true }).click();
  const saveDialog = page.getByRole("dialog", { name: "Save the new program as" });
  await expect(saveDialog).toBeVisible();
  await saveDialog.getByLabel("Save the new program as").fill(PROGRAM);
  await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(saveDialog).toHaveCount(0);
  // The host opens the new program once it has written it; reading before that tab appears would race the write.
  const programTab = page.getByRole("tab", { name: PROGRAM });
  await expect(programTab).toHaveAttribute("aria-selected", "true");
  expect(await readProjectFile(page, folder, PROGRAM), "the new program was written through the host's New Program path").not.toBeNull();

  // Come back to the item to see and save the reference the create route stored.
  await openFile(page, ITEM);
  const itemTab = page.getByRole("tab", { name: /^Item\/chest\.itm(?:, unsaved changes)?$/ });
  await expect(itemEditor.getByLabel("Equip program", { exact: true })).toHaveValue("from-picker.prg");
  await expect(itemTab).toHaveAttribute("aria-label", `${ITEM}, unsaved changes`);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(itemTab).toHaveAttribute("aria-label", ITEM);

  const saved = readItem(new BinaryReader(Uint8Array.from(await readProjectFile(page, folder, ITEM) ?? [])));
  if (!saved.ok) throw new Error(saved.error.message);
  expect(saved.value.onEquipProgram, "the saved item stores the created program's reference").toBe("from-picker.prg");

  await page.getByRole("button", { name: `Close ${ITEM}`, exact: true }).click();
  await openFile(page, ITEM);
  await itemEditor.getByRole("tab", { name: "Equipment", exact: true }).click();
  await expect(itemEditor.getByLabel("Equip program", { exact: true })).toHaveValue("from-picker.prg");
});
