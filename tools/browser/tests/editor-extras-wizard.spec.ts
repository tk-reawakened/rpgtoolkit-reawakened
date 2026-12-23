// This drives the real web host in Chromium. The folder picker is replaced by an OPFS directory handle, so it proves the
// wizard surface and the app's writes, but NOT the browser-native picker's permission prompt or grant.
// Real-browser integration test, about 3-4 s locally rather than an ordinary unit test: it stops before the 373-file
// extras install because the fast model test installs and hashes that whole manifest independently.
import { randomUUID } from "node:crypto";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

interface ProofWindow extends Window {
  __tkrTestFolder?: FileSystemDirectoryHandle;
}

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

/** Every name in the chosen folder, or in the whole of browser storage: history, hidden files and empty folders too. */
async function everyEntry(page: Page, where: "folder" | "storage"): Promise<string[]> {
  return page.evaluate(async (from) => {
    const root = from === "folder" ? (window as ProofWindow).__tkrTestFolder : await navigator.storage.getDirectory();
    if (root === undefined) throw new Error("test folder missing");
    const found: string[] = [];
    const walk = async (directory: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      for await (const [name, handle] of directory.entries()) {
        found.push(`${prefix}${name}${handle.kind === "directory" ? "/" : ""}`);
        if (handle.kind === "directory") await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`);
      }
    };
    await walk(root, "");
    return found.sort();
  }, where);
}

/** The names in the editor's list of remembered projects, read from its database without creating it. */
async function rememberedProjects(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    if (!(await indexedDB.databases()).some(({ name }) => name === "tkr-editor-projects")) return [];
    return new Promise<string[]>((resolve, reject) => {
      const opening = indexedDB.open("tkr-editor-projects");
      opening.onerror = () => { reject(opening.error); };
      opening.onsuccess = () => {
        const database = opening.result;
        const all = database.transaction("projects").objectStore("projects").getAll();
        all.onerror = () => { database.close(); reject(all.error); };
        all.onsuccess = () => { database.close(); resolve((all.result as { name: string }[]).map(({ name }) => name)); };
      };
    });
  });
}

async function proof(wizard: Locator, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(name);
  await wizard.screenshot({ path });
  if (process.env.TKR_RECORD_PROOFS === "1") copyFileSync(path, join("media/basic-demo/workbench/people-creatures/proof", name));
}

/**
 * Create the project in the wizard and wait until the host has opened it. The demo starter writes its media and the
 * wizard's history checkpoint before the editor mounts, which outlasts the 5 s default expectation when this spec runs
 * beside the lane's heavy artwork specs. The wizard's dialog is removed when creation ends, and the host marks its open
 * controls busy until the project is open, so wait on those settled states instead of re-trying the final assertion.
 */
async function createProject(page: Page, wizard: Locator): Promise<void> {
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  await expect(wizard).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByRole("group", { name: "Open a project" })).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
}

async function openWizard(page: Page): Promise<Locator> {
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => Reflect.get(window, "__tkrPickerReady") === true);
  await page.getByRole("button", { name: "New project…" }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await expect(wizard).toBeVisible();
  await wizard.getByLabel("Game name").fill("Quest");
  await wizard.getByRole("button", { name: "Choose folder…" }).click();
  await expect(wizard.getByRole("status").filter({ hasText: /^TkrExtras-/ })).toBeVisible();
  return wizard;
}

test("keyboard cancellation returns focus to New project without writing files", async ({ page }) => {
  await installPicker(page);
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => Reflect.get(window, "__tkrPickerReady") === true);
  const opener = page.getByRole("button", { name: "New project…" });
  const wizard = page.getByRole("dialog", { name: "New project" });
  const name = wizard.getByLabel("Game name");

  await opener.press("Enter");
  await expect(name).toBeFocused();
  await name.fill("Cancelled");
  await wizard.getByRole("button", { name: "Choose folder…" }).press("Enter");
  await expect(wizard.getByRole("status").filter({ hasText: /^TkrExtras-/ })).toBeVisible();
  await name.press("Escape");
  await expect(wizard).toBeHidden();
  await expect(opener).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("");
  await wizard.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(wizard).toBeHidden();
  await expect(opener).toBeFocused();
  expect(await everyEntry(page, "folder")).toEqual([]);
  expect(await rememberedProjects(page)).toEqual([]);
});

test("cancelling without a folder picker leaves nothing in browser storage or the recent list (#5268)", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: undefined }); });
  await page.goto("/tools/browser/editor-web/index.html");
  const opener = page.getByRole("button", { name: "New project…" });
  const wizard = page.getByRole("dialog", { name: "New project" });
  const name = wizard.getByLabel("Game name");
  const before = await everyEntry(page, "storage");
  for (const leave of [() => name.press("Escape"), () => wizard.getByRole("button", { name: "Cancel", exact: true }).press("Enter")]) {
    await opener.press("Enter");
    await expect(wizard.getByText("Browser storage", { exact: true })).toBeVisible();
    await name.fill("Cancelled");
    await leave();
    await expect(wizard).toBeHidden();
    await expect(opener).toBeFocused();
  }
  expect(await everyEntry(page, "storage")).toEqual(before);
  expect(await rememberedProjects(page)).toEqual([]);

  // The same readers do see a project that is made, so an empty answer above means that nothing was written.
  await opener.press("Enter");
  await name.fill("Kept");
  await createProject(page, wizard);
  expect(await rememberedProjects(page)).toEqual(["Kept"]);
  const after = await everyEntry(page, "storage");
  expect(after.filter((path) => path.endsWith("/Main/Kept.gam"))).toHaveLength(1);
  // Only that one project folder: a write that a cancel had left running would show here too.
  expect(after.filter((path) => /^[^/]+\/([^/]+\/)?$/u.test(path))).toEqual(["tkr-editor-browser-projects/", expect.stringMatching(/^tkr-editor-browser-projects\/[^/]+\/$/u)]);
});

test("real browser wizard keeps extras unchecked and independent of Blank and Demo", async ({ browser }, testInfo) => {
  const blankPage = await browser.newPage();
  await installPicker(blankPage);
  const blankWizard = await openWizard(blankPage);
  await expect(blankWizard.getByLabel("People and creatures extras")).not.toBeChecked();
  await proof(blankWizard, testInfo, "wizard-extras-unchecked.png");
  await createProject(blankPage, blankWizard);
  await expect(blankPage.getByLabel("Game title")).toHaveValue("Quest");
  expect(await listProjectFiles(blankPage)).toEqual(["Main/Quest.gam"]);
  await blankPage.close();

  const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
  await installPicker(page);
  const wizard = await openWizard(page);
  await expect(wizard.getByLabel("System programs")).toBeDisabled();
  await wizard.getByLabel("Start-up program").check();
  await expect(wizard.getByLabel("BASIC DEMO! adventure")).toBeDisabled();
  await wizard.getByLabel("Start-up program").uncheck();
  await wizard.getByLabel("People and creatures extras").check();
  const details = wizard.locator(".tkr-new-project-starter").filter({ has: page.getByRole("checkbox", { name: "People and creatures extras" }) }).getByText("Details", { exact: true });
  await expect(details).toBeVisible();
  const inventory = wizard.getByText("Writes: 373 files (1.0 MB) in Bitmap (372), Notices (1).", { exact: false });
  await expect(inventory).toBeHidden();
  await details.press("Enter");
  await expect(inventory).toBeVisible();
  await proof(wizard, testInfo, "wizard-extras-selected.png");
  await details.press("Enter");
  await expect(inventory).toBeHidden();
  await wizard.getByLabel("People and creatures extras").uncheck();
  await expect(wizard.getByLabel("People and creatures extras")).not.toBeChecked();
  await wizard.getByLabel("BASIC DEMO! adventure").check();
  await expect(wizard.getByLabel("People and creatures extras")).not.toBeChecked();
  await proof(wizard, testInfo, "wizard-demo-no-extras.png");
  await expect(wizard.getByRole("button", { name: "Create project" })).toBeInViewport();
  await createProject(page, wizard);
  await expect(page.getByLabel("Game title")).toHaveValue("Quest");
  const files = await listProjectFiles(page);
  expect(files).toContain("Boards/home.brd");
  expect(files.some((path) => path.startsWith("Bitmap/") && path.includes("extra-"))).toBe(false);
  expect(files).not.toContain("Notices/people-creatures-extras.md");
  await page.close();
});
