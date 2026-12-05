import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";

interface ProofWindow extends Window {
  __tkrTestFolder?: FileSystemDirectoryHandle;
}
type PickerInput = { readonly path: string; readonly bytes: readonly number[] };

async function installPicker(page: Page): Promise<void> {
  const folderName = `TkrExtras-${randomUUID()}`;
  await page.addInitScript(async (name: string) => {
    const storage = await navigator.storage.getDirectory();
    const root = await storage.getDirectoryHandle(name, { create: true });
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    (window as ProofWindow).__tkrTestFolder = root;
    Reflect.set(window, "__tkrPickerReady", true);
  }, folderName);
}

async function listProjectFiles(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (root === undefined) throw new Error("test folder missing");
    const found: string[] = [];
    const walk = async (directory: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      for await (const [name, handle] of directory.entries()) {
        if (name === ".tkr-history") continue;
        if (handle.kind === "directory") await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`);
        else found.push(`${prefix}${name}`);
      }
    };
    await walk(root, "");
    return found.sort();
  });
}

async function openWizard(page: Page): Promise<void> {
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => Reflect.get(window, "__tkrPickerReady") === true);
  await page.getByRole("button", { name: "New project…" }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await expect(wizard).toBeVisible();
  await wizard.getByLabel("Game name").fill("Quest");
  await wizard.getByRole("button", { name: "Choose folder…" }).click();
  await expect(wizard.getByRole("status").filter({ hasText: /^TkrExtras-/ })).toBeVisible();
}

test("real browser wizard keeps extras unchecked and independent of Blank and Demo", async ({ browser }) => {
  test.setTimeout(300_000);
  // Blank: extras unchecked, nothing else ticked, only the main file written.
  {
    const page = await browser.newPage();
    await installPicker(page);
    await openWizard(page);
    const wizard = page.getByRole("dialog", { name: "New project" });
    await expect(wizard.getByLabel("People and creatures extras")).not.toBeChecked();
    await wizard.screenshot({ path: "media/basic-demo/workbench/people-creatures/proof/wizard-extras-unchecked.png" });
    await wizard.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByLabel("Game title")).toHaveValue("Quest", { timeout: 120_000 });
    const files = await listProjectFiles(page);
    expect(files).toEqual(["Main/Quest.gam"]);
    await page.close();
  }

  // Selected extras: the real wizard installs the extra pack, not Demo content.
  {
    const page = await browser.newPage();
    page.on("console", (message) => console.log("BROWSER", message.type(), message.text()));
    page.on("pageerror", (error) => console.log("PAGEERROR", error.message));
    await installPicker(page);
    await openWizard(page);
    const wizard = page.getByRole("dialog", { name: "New project" });
    await wizard.getByLabel("People and creatures extras").check();
    await wizard.screenshot({ path: "media/basic-demo/workbench/people-creatures/proof/wizard-extras-selected.png" });
    await wizard.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByLabel("Game title")).toHaveValue("Quest", { timeout: 120_000 });
    const files = await listProjectFiles(page);
    expect(files.filter((path) => path.startsWith("Bitmap/")).length).toBeGreaterThan(300);
    expect(files).toContain("Bitmap/characters/extra-amber-bomber-puffs/south-01.png");
    expect(files).toContain("Notices/people-creatures-extras.md");
    expect(files).not.toContain("Boards/home.brd");
    expect(files).not.toContain("Chrs/people/rowan.tem");
    await page.close();
  }

  // Demo: extras stays unchecked and Demo does not copy it.
  {
    const page = await browser.newPage();
    await installPicker(page);
    await openWizard(page);
    const wizard = page.getByRole("dialog", { name: "New project" });
    await expect(wizard.getByLabel("People and creatures extras")).not.toBeChecked();
    await wizard.getByLabel("BASIC DEMO! opening").check();
    await wizard.screenshot({ path: "media/basic-demo/workbench/people-creatures/proof/wizard-demo-no-extras.png" });
    await wizard.getByRole("button", { name: "Create project" }).click();
    await expect(page.getByLabel("Game title")).toHaveValue("Quest", { timeout: 120_000 });
    const files = await listProjectFiles(page);
    expect(files).toContain("Boards/home.brd");
    expect(files.some((path) => path.startsWith("Bitmap/") && path.includes("extra-"))).toBe(false);
    await page.close();
  }
});
