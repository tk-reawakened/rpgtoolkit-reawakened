import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";
import { readStoredBytes } from "./support/stored-file.ts";

// Story 11.7 (#1705), the browser host: a real `.prg` edited in Monaco under the accepted CSP of ADR 0029, with the
// language server in a worker, over the real standalone page and a project folder. The VS Code half of the proof is
// `tools/vscode-web` (the native text editor with the same language server).

interface ProofWindow extends Window {
  __tkrCspViolations?: { readonly directive: string; readonly blocked: string }[];
  __tkrTestFolder?: FileSystemDirectoryHandle;
}
interface PickerInput {
  readonly path: string;
  readonly bytes: readonly number[];
}

const PAGE = "/tools/browser/editor-web/index.html";
const PROGRAM = "Prg/intro.prg";
const main = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
/** CRLF endings, a Windows-1252 byte (0xE9) in a string, a label, a function, comments of three forms and no final newline. */
const SOURCE = '// Intro scene\r\nfunction greet(name) {\r\n    mwin("Hello, caf\u00e9")\r\n}\r\n:retry\r\n** Wrap up\r\nx = 1 // trailing';
const programBytes = Array.from(Buffer.from(SOURCE, "latin1"));

/** Monaco's "go to the end of the text": Command+Down on a Mac, Control+End elsewhere. */
const END_OF_TEXT = process.platform === "darwin" ? "Meta+ArrowDown" : "Control+End";
async function focusMenuItem(page: Page, item: Locator): Promise<void> {
  await page.keyboard.press("Home");
  const focused = (): Promise<boolean> => item.evaluate((element) => element.matches(":focus"));
  for (let steps = 0; steps < 32; steps += 1) {
    if (await focused()) return;
    await page.keyboard.press("ArrowDown");
  }
  if (await focused()) return;
  throw new Error(`Monaco did not focus menu item "${await item.innerText()}" within 32 ArrowDown presses`);
}

test.use({ trace: "retain-on-failure" });

async function installProject(page: Page, files: readonly PickerInput[]): Promise<void> {
  const folderName = `TkrProgram-${randomUUID()}`;
  await page.addInitScript(async ({ inputs, name }: { readonly inputs: readonly PickerInput[]; readonly name: string }) => {
    window.addEventListener("securitypolicyviolation", (event) => {
      ((window as ProofWindow).__tkrCspViolations ??= []).push({ directive: event.effectiveDirective, blocked: event.blockedURI });
    });
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const input of inputs) {
      const parts = input.path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
      if ((await file.getFile()).size > 0) continue;
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    (window as ProofWindow).__tkrTestFolder = root;
  }, { inputs: files, name: folderName });
}

async function openProgram(page: Page): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Prg, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^intro\.prg, program editor/ }).dblclick();
  await expect(page.getByRole("tab", { name: PROGRAM, exact: true })).toBeVisible();
  await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();
}
test("BASIC DEMO command reference inserts once and dismisses by keyboard", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => { Reflect.deleteProperty(window, "showDirectoryPicker"); });
  await page.goto(PAGE);
  await page.getByRole("button", { name: "New project…" }).press("Enter");
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Brookvale");
  await wizard.getByLabel("BASIC DEMO! adventure").check();
  await wizard.getByRole("button", { name: "Create project" }).press("Enter");
  // Copying the whole demo game into browser storage took over 20 s on a busy CI runner.
  await expect(page.getByLabel("Game title")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Prg, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^shopkeeper\.prg, program editor/i }).dblclick();
  await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();

  const toggle = page.getByRole("button", { name: "Command reference", exact: true });
  const drawer = page.getByRole("complementary", { name: "RPGCode quick reference" });
  if (await drawer.isVisible()) await drawer.getByRole("button", { name: "Close reference" }).click();
  await toggle.press("Enter");
  const search = drawer.getByLabel("Find a command");
  await expect(search).toBeFocused();
  await search.fill("mwin");
  const result = drawer.getByRole("button", { name: /^mwin\(/i });
  await expect(result).not.toHaveAttribute("title", /.+/);
  await result.press("Enter");
  const signature = await result.innerText();
  await expect(drawer.locator(".tkr-program-reference-detail code").first()).toHaveText(signature);
  await result.focus();
  await page.keyboard.press("F1");
  const paletteSearch = page.getByLabel("Search commands and files");
  await expect(paletteSearch).toBeFocused();
  await paletteSearch.fill(">Command help");
  await expect(page.locator(".tkr-command-palette-option").filter({ hasText: "Command help" })).toBeVisible();
  // From the palette, Help is for the selected command, and closing it returns to where the palette was opened (#5273).
  await paletteSearch.press("Enter");
  const help = page.getByRole("dialog", { name: "mwin", exact: true });
  await expect(help).toBeVisible();
  await help.getByRole("button", { name: "Close help" }).press("Enter");
  await expect(help).toBeHidden();
  await expect(result).toBeFocused();
  const helpButton = drawer.getByRole("button", { name: "Command help", exact: true });
  await helpButton.press("Enter");
  await expect(help).toBeVisible();
  await expect(help.locator("code").first()).toHaveText(signature);
  await expect(help.getByText("Show the message window.", { exact: true })).toBeVisible();
  await expect(help).toContainText(/message window/i);
  await expect(help).toContainText(/600 by 100 logical pixels.*the call does not wait/);
  await help.getByRole("button", { name: "Close help" }).press("Enter");
  await expect(help).toBeHidden();
  await expect(helpButton).toBeFocused();
  // Distraction-free mode covers the drawer, so the palette must not insert from it; opening the reference shows it again (#5285).
  await page.getByRole("button", { name: "Distraction-free" }).press("Enter");
  await expect(page.locator(".tkr-program--focus")).toBeVisible();
  await page.keyboard.press("F1");
  await paletteSearch.fill(">Insert command");
  await expect(page.locator(".tkr-command-palette-option").filter({ hasText: "Insert command" })).toContainText("Open command reference");
  await paletteSearch.fill(">Command reference");
  await paletteSearch.press("Enter");
  await expect(page.locator(".tkr-program--focus")).toHaveCount(0);
  await expect(helpButton).toBeVisible();
  for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: testInfo.outputPath(`reference-${width}.png`) });
  }
  await focusEnd(page);
  const before = await editorText(page);
  await drawer.getByRole("button", { name: "Insert mwin", exact: true }).press("Enter");
  await expect.poll(() => editorText(page)).toBe(`${before}${signature}`);
  await expect(page.locator(".monaco-editor").evaluate((editor) => editor.contains(document.activeElement))).resolves.toBe(true);

  await search.fill("no such command");
  await expect(drawer.locator(".tkr-program-reference-detail")).toHaveCount(0);
  await search.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(toggle).toBeFocused();
  expect(await editorText(page)).toBe(`${before}${signature}`);
});

async function openSecondView(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: "View", exact: true }).click();
  await page.getByRole("menuitem", { name: "Toggle Split Second View", exact: true }).click();
}

async function formatDocumentFromContextMenu(page: Page, editorInput: Locator): Promise<void> {
  await editorInput.focus();
  await expect(editorInput).toBeFocused();
  await page.keyboard.press("Shift+F10");
  const item = page.getByRole("menuitem", { name: /^Format Document/ });
  await expect(item).toBeVisible();
  await focusMenuItem(page, item);
  await page.keyboard.press("Enter");
  const languageNotes = await page.locator(".tkr-program-language-note").allTextContents();
  expect(languageNotes.join(" ")).not.toContain("RPGCode did not format");
}


/** The file as the host stores it, as Latin-1 text, once it satisfies `accept` (a save is asynchronous). */
const savedText = async (page: Page, path: string, accept: (text: string) => boolean): Promise<string> => {
  let text = "";
  await expect.poll(async () => {
    const stored = await readStoredBytes(page, { rootKey: "__tkrTestFolder", path }, { missingAttempts: 1 });
    if (stored === null) return false;
    text = Buffer.from(stored).toString("latin1");
    return accept(text);
  }).toBe(true);
  return text;
};
const violations = (page: Page): Promise<readonly { readonly directive: string; readonly blocked: string }[]> =>
  page.evaluate(() => (window as ProofWindow).__tkrCspViolations ?? []);

/** The innermost spans of the visible lines: the ones Monaco gives a colour class. */
const leaf = (page: Page) => page.locator(".monaco-editor .view-line span:not(:has(span))");

/** Click into the text and go to its end: the editor's input element is Monaco's own, so the test reaches it as a person does. */
async function focusEnd(page: Page): Promise<void> {
  await page.locator(".monaco-editor .view-line").first().click();
  await page.keyboard.press(END_OF_TEXT);
}

/** The visible text in line order: Monaco recycles line elements, so their order in the page is not the order of the lines. */
const editorText = (page: Page): Promise<string> =>
  page.locator("#settings .monaco-editor .view-lines").evaluate((node) =>
    [...node.querySelectorAll<HTMLElement>(".view-line")]
      .sort((left, right) => parseFloat(left.style.top) - parseFloat(right.style.top))
      .map((line) => line.innerText.replace(/\u00a0/g, " "))
      .join("\n"));

test("saved-file polling reacquires invalidated snapshots and propagates permission errors (#2784)", async ({ page }) => {
  await page.goto(PAGE);
  const install = async (failures: string[]): Promise<void> => {
    await page.evaluate((names) => {
      let reads = 0;
      const root = {
        getFileHandle: async () => ({
          getFile: async () => {
            reads += 1;
            // Each fresh snapshot owns its failure; retrying the same File cannot recover.
            const failure = names.shift();
            return {
              arrayBuffer: async () => {
                if (failure) throw new DOMException("controlled read failure", failure);
                return new Uint8Array([111, 107]).buffer;
              },
            };
          },
        }),
      };
      (window as ProofWindow).__tkrTestFolder = root as unknown as FileSystemDirectoryHandle;
      Object.defineProperty(window, "__snapshotReads", { configurable: true, get: () => reads });
    }, failures);
  };
  await install(["NotFoundError", "NotReadableError"]);
  expect(await savedText(page, "probe.prg", (text) => text === "ok")).toBe("ok");
  expect(await page.evaluate(() => Reflect.get(window, "__snapshotReads"))).toBe(3);
  await install(["NotAllowedError"]);
  await expect(savedText(page, "probe.prg", () => true)).rejects.toThrow(/NotAllowedError/);
  expect(await page.evaluate(() => Reflect.get(window, "__snapshotReads"))).toBe(1);
});

test("a program edits and saves in Monaco with colouring, bookmarks, call tips, command and header insertion and distraction-free mode, under the strict CSP", async ({ page, baseURL }) => {
  const consoleProblems: string[] = [];
  const outside: string[] = [];
  const workerUrls: string[] = [];
  page.on("worker", (worker) => workerUrls.push(worker.url()));
  page.on("console", (message) => {
    if (/web worker|Falling back|trusted ?types/i.test(message.text())) consoleProblems.push(message.text());
  });
  // Nothing is fetched from another origin: every asset and worker is the page's own (the "offline" claim).
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(baseURL!).origin || url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    outside.push(route.request().url());
    return route.abort();
  });
  await installProject(page, [{ path: "Main/example.gam", bytes: main }, { path: PROGRAM, bytes: programBytes }]);
  await openProgram(page);

  const referenceToggle = page.getByRole("button", { name: "Command reference", exact: true });
  const referencePanel = page.getByRole("complementary", { name: "RPGCode quick reference" });
  await expect(referenceToggle).toHaveAttribute("aria-pressed", "true");
  await expect(referencePanel).toBeVisible();
  await referenceToggle.click();
  await expect(referenceToggle).toHaveAttribute("aria-pressed", "false");
  await expect(referencePanel).toBeHidden();
  await referenceToggle.click();
  await expect(referenceToggle).toHaveAttribute("aria-pressed", "true");
  await expect(referencePanel).toBeVisible();

  // The selected view must have its own paint, not merely a focus outline.
  const bookmarksToggle = page.getByRole("button", { name: "Bookmarks", exact: true });
  await expect(bookmarksToggle).toHaveAttribute("aria-pressed", "true");
  await bookmarksToggle.focus();
  const togglePaint = () => bookmarksToggle.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, foreground: style.color, border: style.borderColor, borderWidth: style.borderWidth };
  });
  const selectedPaint = await togglePaint();
  await bookmarksToggle.press("Space");
  await expect(bookmarksToggle).toHaveAttribute("aria-pressed", "false");
  await expect.poll(togglePaint).not.toEqual(selectedPaint);
  await bookmarksToggle.press("Space");
  await expect(bookmarksToggle).toHaveAttribute("aria-pressed", "true");
  await expect.poll(togglePaint).toEqual(selectedPaint);

  // The page's policy is the one ADR 0029 accepted: strict scripts, inline styles and own fonts for Monaco, nothing else.
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute("content");
  expect(policy).toContain("script-src 'self'");
  expect(policy).toContain("'wasm-unsafe-eval'");
  expect(policy).toContain("style-src 'self' 'unsafe-inline'");
  expect(policy).toContain("font-src 'self'");
  expect(policy).not.toMatch(/(?:^|[;\s])'unsafe-eval'(?:[;\s]|$)/);
  expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/);

  // Live colouring: the comment, the keyword and the string take the preference colours once the server's tokens arrive.
  const intro = leaf(page).filter({ hasText: "// Intro scene" }).first();
  await expect(intro).toHaveCSS("color", "rgb(0, 128, 0)");
  await expect(leaf(page).filter({ hasText: /^function$/ }).first()).toHaveCSS("color", "rgb(0, 0, 255)");
  await expect(leaf(page).filter({ hasText: /^"Hello,\s*caf\u00e9"$/ }).first()).toHaveCSS("color", "rgb(163, 21, 21)");
  // A built-in command is a keyword colour too (docs/spec/engine/rpgcode-tooling.md#tool-10).
  await expect(leaf(page).filter({ hasText: /^mwin$/ }).first()).toHaveCSS("color", "rgb(0, 0, 255)");

  // Bookmarks: functions, labels and the comments that start a line, in source order; choosing one moves the cursor there.
  const bookmarks = page.getByRole("navigation", { name: /Bookmarks/ }).getByRole("button");
  await expect(bookmarks).toHaveText([/Comment\s+Intro scene/, /Function\s+greet/, /Label\s+:?retry/, /Comment\s+Wrap up/]);
  await bookmarks.nth(1).click();
  await page.keyboard.press("Home");
  await page.keyboard.type("// ");
  await expect.poll(() => editorText(page)).toContain("// function greet(name) {");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => editorText(page)).not.toContain("// function greet");

  // Call tips: typing the opening bracket of a built-in shows its signature from the language server.
  await page.keyboard.press(END_OF_TEXT);
  await page.keyboard.press("Enter");
  await page.keyboard.type("mwin(");
  await expect(page.locator(".parameter-hints-widget")).toContainText(/mwin\(/i);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // Command reference insertion: double-click a row, and it is written at the cursor as one undoable edit.
  await page.getByLabel("Find a command").fill("castint");
  const row = page.locator(".tkr-program-reference-list button").first();
  await expect(row).toContainText("castint(val, [&dest])");
  await row.dblclick();
  await expect.poll(() => editorText(page)).toContain("castint(val)");

  // Repository help and release notes are available without leaving the active program; native dialog close returns focus.
  await page.keyboard.press("F1");
  await expect(page.getByLabel("Search commands and files")).toBeFocused();
  await page.keyboard.type("Open RPGCode authoring guide");
  await expect(page.locator(".tkr-command-palette-option").first()).toContainText("Open RPGCode authoring guide");
  await page.keyboard.press("Enter");
  const authoringDialog = page.getByRole("dialog", { name: "RPGCode program authoring" });
  await expect(authoringDialog).toBeVisible();
  await expect(authoringDialog).toContainText("same catalogue as hover");
  await page.keyboard.press("Escape");
  await expect(page.locator(".monaco-editor").evaluate((editor) => editor.contains(document.activeElement))).resolves.toBe(true);

  await page.keyboard.press("F1");
  await expect(page.getByLabel("Search commands and files")).toBeFocused();
  await page.keyboard.type("What's New");
  await expect(page.locator(".tkr-command-palette-option").first()).toContainText("What's New");
  await page.keyboard.press("Enter");
  const releaseNotes = page.getByRole("dialog", { name: "What's New" });
  await expect(releaseNotes).toBeVisible();
  const changelogLink = releaseNotes.getByRole("link", { name: "Read the full changelog" });
  await expect(changelogLink).toHaveAttribute("rel", "noopener noreferrer");
  await expect(changelogLink).toHaveAttribute("href", "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/CHANGELOG.md");
  await page.keyboard.press("Escape");
  await expect(page.locator(".monaco-editor").evaluate((editor) => editor.contains(document.activeElement))).resolves.toBe(true);
  // The app-menu action opens the host's real preferences overlay; its close control keeps focus until dismissal.
  const appMenu = page.getByRole("button", { name: "Application menu" });
  await appMenu.click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: "Editor Preferences…", exact: true }).click();
  const preferences = page.getByRole("dialog", { name: "Editor preferences" });
  await expect(preferences).toBeVisible();
  await expect(preferences.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preferences).toHaveCount(0);
  await expect(appMenu).toBeFocused();
  // The command-palette route must preserve the host dialog's focus just like the application-menu route.
  await focusEnd(page);
  await page.keyboard.press("F1");
  const paletteSearch = page.getByLabel("Search commands and files");
  await expect(paletteSearch).toBeFocused();
  await page.keyboard.type("Editor Preferences");
  await expect(page.locator(".tkr-command-palette-option").first()).toContainText("Editor Preferences…");
  await page.keyboard.press("Enter");
  await expect(preferences).toBeVisible();
  await expect(preferences.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(preferences).toHaveCount(0);
  await expect(page.locator(".monaco-editor").evaluate((editor) => editor.contains(document.activeElement))).resolves.toBe(true);


  // F1 exposes the generated reference from the workspace; search, select, and insert using only the keyboard.
  await focusEnd(page);
  await page.keyboard.press("F1");
  await expect(page.getByLabel("Search commands and files")).toBeFocused();
  await page.keyboard.type("Open RPGCode Quick Reference");
  await expect(page.locator(".tkr-command-palette-option").first()).toContainText("Open RPGCode Quick Reference");
  await page.keyboard.press("Enter");
  const referenceSearch = page.getByLabel("Find a command");
  await expect(referenceSearch).toBeFocused();
  await referenceSearch.fill("castint");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Insert castint" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await editorText(page)).match(/castint\(val\)/g)?.length ?? 0).toBe(2);
  await expect(page.locator(".monaco-editor").evaluate((editor) => editor.contains(document.activeElement))).resolves.toBe(true);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await editorText(page)).match(/castint\(val\)/g)?.length ?? 0).toBe(1);
  // Distraction-free mode has no toolbar; the Help command still opens the reference, and ends that mode (#5313).
  await page.getByRole("button", { name: "Distraction-free", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Exit distraction-free/ })).toBeVisible();
  await focusEnd(page);
  await page.keyboard.press("F1");
  await page.keyboard.type("Open RPGCode Quick Reference");
  await expect(page.locator(".tkr-command-palette-option").first()).toContainText("Open RPGCode Quick Reference");
  await page.keyboard.press("Enter");
  await expect(referenceSearch).toBeFocused();
  await expect(page.getByRole("button", { name: /^Exit distraction-free/ })).toHaveCount(0);
  await focusEnd(page);
  // Header insertion changes the document without a Monaco edit; both context-menu actions must still use document history.
  await page.getByRole("button", { name: "Insert header" }).click();
  await expect.poll(() => editorText(page)).toMatch(/^\/\/ intro\.prg\s/);
  await expect.poll(() => editorText(page)).toContain("castint(val)");
  await page.locator(".monaco-editor .view-line").filter({ hasText: "// intro.prg" }).first().click();
  await page.keyboard.press("Shift+F10");
  const undo = page.getByRole("menuitem", { name: "Undo", exact: true });
  await focusMenuItem(page, undo);
  await page.keyboard.press("Enter");
  await expect.poll(() => editorText(page)).toMatch(/^\/\/ Intro scene/);
  await page.locator(".monaco-editor .view-line").filter({ hasText: "// Intro scene" }).first().click();
  await page.keyboard.press("Shift+F10");
  const redo = page.getByRole("menuitem", { name: "Redo", exact: true });
  await focusMenuItem(page, redo);
  await page.keyboard.press("Enter");
  await expect.poll(() => editorText(page)).toMatch(/^\/\/ intro\.prg\s/);
  await expect.poll(() => editorText(page)).toContain("castint(val)");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => editorText(page)).toMatch(/^\/\/ Intro scene/);

  // The host toolbar and Monaco use the same program history in both directions.
  await page.getByRole("button", { name: "Insert header" }).click();
  await expect.poll(() => editorText(page)).toMatch(/^\/\/ intro\.prg\s/);
  await page.locator("#undo").dispatchEvent("click");
  await expect.poll(() => editorText(page)).toMatch(/^\/\/ Intro scene/);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => editorText(page)).not.toContain("castint(val)");
  await page.locator("#redo").dispatchEvent("click");
  await expect.poll(() => editorText(page)).toContain("castint(val)");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => editorText(page)).toMatch(/^\/\/ intro\.prg\s/);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => editorText(page)).toMatch(/^\/\/ Intro scene/);

  // Distraction-free mode: only the text and a way out; Escape brings the tools back; nothing changed in the document.
  await page.getByRole("button", { name: "Distraction-free" }).click();
  await expect(page.getByRole("toolbar", { name: "Program tools" })).toHaveCount(0);
  await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+Shift+p");
  await page.getByRole("combobox", { name: "Search commands and files" }).fill("Program: Exit distraction-free");
  const exitCommand = page.locator(".tkr-command-palette-option").filter({ hasText: "Program: Exit distraction-free" });
  await expect(exitCommand).toHaveCount(1);
  expect(await exitCommand.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  })).toBe(true);
  await exitCommand.click();
  await expect(page.getByRole("toolbar", { name: "Program tools" })).toBeVisible();

  // Save: the typed text, the CRLF endings, the Windows-1252 byte and the missing final newline all reach the file.
  await focusEnd(page);
  await page.keyboard.type("\n   y = 2");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // Format Document remains available in Monaco's editor context menu while F1 opens the workbench help palette.
  await formatDocumentFromContextMenu(page, page.getByRole("textbox", { name: /^Program text/ }).first());
  await expect.poll(() => editorText(page)).toContain("\ny = 2");
  await page.keyboard.press("ControlOrMeta+s");
  const saved = await savedText(page, PROGRAM, (text) => text.endsWith("y = 2"));
  await expect(page.locator(".tkr-program-state")).toContainText("All changes saved");
  expect(saved.slice(0, '// Intro scene\r\nfunction greet(name) {\r\n    mwin("Hello, caf\u00e9")\r\n}\r\n:retry\r\n** Wrap up\r\nx = 1 // trailing'.length)).toBe('// Intro scene\r\nfunction greet(name) {\r\n    mwin("Hello, caf\u00e9")\r\n}\r\n:retry\r\n** Wrap up\r\nx = 1 // trailing');
  expect(saved).toContain("mwin(");
  expect(saved.endsWith("\r\ny = 2")).toBe(true);
  expect(saved.replace(/\r\n/g, "").includes("\n")).toBe(false);


  // Reopen: the saved program reads back as the same text.
  await page.locator("#close").dispatchEvent("click");
  await expect(page.getByRole("tab", { name: PROGRAM, exact: true })).toHaveCount(0);
  await page.getByRole("treeitem", { name: /^intro\.prg, program editor/ }).dblclick();
  await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();
  await expect.poll(() => editorText(page)).toContain("y = 2");

  // The two workers are the page's own classic scripts and nothing needed another origin or a blob.
  const workers = workerUrls.map((url) => new URL(url).pathname);
  expect(workers).toEqual(expect.arrayContaining([expect.stringMatching(/monaco-editor\.worker\.js$/), expect.stringMatching(/language-worker\.js$/)]));
  expect(workerUrls.every((url) => !url.startsWith("blob:"))).toBe(true);
  expect(outside).toEqual([]);
  expect(consoleProblems).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
test("visual events edit, save, and run the same program in the real player", async ({ page }) => {
  const root = fileURLToPath(new URL("../../../docs/spec/examples/game", import.meta.url));
  const files: PickerInput[] = [];
  const collect = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) collect(path);
      else files.push({ path: relative(root, path).replaceAll("\\", "/"), bytes: Array.from(readFileSync(path)) });
    }
  };
  collect(root);
  const programPath = "Game/Example/Prg/start.prg";
  const programIndex = files.findIndex((file) => file.path === programPath);
  expect(programIndex).toBeGreaterThanOrEqual(0);
  const original = '// creator note\r\nx = 1\r\n';
  files[programIndex] = { path: programPath, bytes: Array.from(Buffer.from(original, "utf8")) };
  await installProject(page, files);
  await page.goto(PAGE);
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  for (const folder of ["Game", "Example", "Prg"]) {
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const row = page.getByRole("treeitem", { name: `${folder}, folder, closed`, exact: true });
    await expect(row).toBeVisible();
    await row.press("ArrowRight");
  }
  await page.getByRole("treeitem", { name: /^start\.prg, program editor/ }).dblclick();
  await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();
  const editor = page.locator("#settings .monaco-editor");
  const paneToggle = page.getByRole("button", { name: "Visual events", exact: true });
  await expect(paneToggle).toHaveAttribute("aria-expanded", "false");
  await expect(editor).toBeVisible();
  await paneToggle.click();
  const pane = page.getByRole("region", { name: "Visual events" });
  await expect(pane).toBeVisible();
  await expect(editor).toBeVisible();
  await pane.getByRole("button", { name: "Add Show message", exact: true }).click();
  const message = pane.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("Tracer browser proof");
  await message.press("Enter");
  await expect.poll(() => editorText(page)).toContain('mwin("Tracer browser proof")\nwait()\nmwincls()');
  await pane.getByRole("button", { name: "Open in editor", exact: true }).click();
  const programInput = page.getByRole("textbox", { name: /^Program text/ }).first();
  await expect(programInput).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => editorText(page)).toContain('mwin("Welcome to the village.")');
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await editorText(page)).trimEnd()).toBe(original.replaceAll("\r\n", "\n").trimEnd());
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => editorText(page)).toContain('mwin("Welcome to the village.")');
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(() => editorText(page)).toContain('mwin("Tracer browser proof")');
  // A real error and its disappearance distinguish clean diagnostics from a disconnected language worker.
  const state = page.locator(".tkr-program-state");
  await page.keyboard.press(END_OF_TEXT);
  await page.keyboard.type("@");
  await expect(state).toContainText("1 problem");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(state).not.toContainText("problem");
  await page.keyboard.press("ControlOrMeta+s");
  const saved = await savedText(page, programPath, (text) => text.includes('mwin("Tracer browser proof")'));
  await expect(message).toHaveValue("Tracer browser proof");
  await expect(state).toHaveText("All changes saved");
  expect(saved).toBe(`${original}mwin("Tracer browser proof")\r\nwait()\r\nmwincls()\r\n`);
  await page.getByRole("button", { name: "New run setup" }).click();
  const form = page.getByRole("dialog", { name: "New run setup" });
  await form.getByRole("tab", { name: "Test program" }).click();
  await form.getByRole("combobox", { name: "Program", exact: true }).selectOption(programPath);
  await form.getByRole("combobox", { name: "Start board" }).selectOption("Game/Example/Boards/village.brd");
  await form.getByRole("listbox", { name: "Party", exact: true }).selectOption("Game/Example/Chrs/ada.tem");
  await form.getByRole("button", { name: "Test program", exact: true }).click();
  await expect(form).toHaveCount(0);
  const frame = page.frameLocator('iframe[title="Running game"]');
  const scene = async () => frame.locator("#screen").evaluate(() => {
    const session = Reflect.get(window, "__session") as { engine: { drawList(): { commands: Array<{ kind: string; text?: string }> } } } | undefined;
    return session?.engine.drawList().commands.filter((command) => command.kind === "text").map((command) => command.text) ?? [];
  });
  await expect.poll(async () => (await scene()).join(" "), { timeout: 30_000 }).toContain("Tracer browser proof");
  await frame.locator("#screen").press("Enter");
  await expect.poll(async () => (await scene()).join(" "), { timeout: 30_000 }).not.toContain("Tracer browser proof");
  await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true }).click();
});

test("visual events preserve near-misses, edit only the message, and remove only its sequence", async ({ page }) => {
  const source = '// before\n/*\nmwin("comment")\nwait()\nmwincls()\n*/\nmwin("lonely")\nwait(0)\nx = y\nmwin("Original")\nwait()\nmwincls()\n// after';
  await installProject(page, [
    { path: "Main/example.gam", bytes: main },
    { path: PROGRAM, bytes: Array.from(Buffer.from(source, "utf8")) },
  ]);
  await openProgram(page);
  await page.getByRole("button", { name: "Visual events", exact: true }).click();
  const pane = page.getByRole("region", { name: "Visual events" });
  const cards = pane.getByRole("group", { name: "Show message", exact: true });
  await expect(cards).toHaveCount(1);
  const opaque = pane.getByRole("group", { name: "Code the builder does not edit", exact: true });
  await expect(opaque).toHaveCount(2);
  await expect(opaque.first()).toContainText('// before');
  await expect(opaque.first()).toContainText('mwin("comment")');
  await expect(opaque.first()).toContainText('mwin("lonely")');
  await expect(opaque.first()).toContainText("x = y");
  const editor = page.locator("#settings .monaco-editor");
  const programInput = editor.getByRole("textbox", { name: /^Program text/ });
  const oldBlock = opaque.filter({ hasText: "// after" });
  const openOpaque = oldBlock.getByRole("button", { name: "Open in editor", exact: true });
  await expect(openOpaque).toHaveAttribute("data-editor-command-id", "program.visual.openSource.13");
  await programInput.focus();
  await page.keyboard.press(END_OF_TEXT);
  await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowLeft" : "Home");
  await openOpaque.scrollIntoViewIfNeeded();
  const box = await openOpaque.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  const prefix = '// inserted\nmwin("Inserted")\nwait()\nmwincls()\n';
  await page.keyboard.insertText(prefix);
  // Press while the button still shows the original source. Real Monaco blur commits the pending edit.
  expect(await openOpaque.getAttribute("data-editor-command-id")).toBe("program.visual.openSource.13");
  await page.mouse.down();
  const reused = opaque.filter({ hasText: "// inserted" }).getByRole("button", { name: "Open in editor", exact: true });
  await expect(reused).toBeFocused();
  await expect(reused).toHaveAttribute("data-editor-command-id", "program.visual.openSource.13");
  await expect(openOpaque).toHaveAttribute("data-editor-command-id", "program.visual.openSource.17");
  await page.mouse.up();
  await expect(programInput).toBeFocused();
  const target = editor.locator(".view-line").filter({ hasText: "// after" });
  await expect.poll(async () => {
    const [line, firstToken, cursor] = await Promise.all([
      target.boundingBox(),
      target.locator("span:not(:has(span))").first().boundingBox(),
      editor.locator(".cursors-layer .cursor").boundingBox(),
    ]);
    return line === null || firstToken === null || cursor === null ? Infinity
      : Math.max(Math.abs(line.y - cursor.y), Math.abs(firstToken.x - cursor.x));
  }).toBeLessThan(2);
  await expect.poll(() => editorText(page)).toBe(source.replace("// after", prefix + "// after"));
  expect(await savedText(page, PROGRAM, (text) => text === source)).toBe(source);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => editorText(page)).toBe(source);
  await expect(page.locator(".tkr-program-state")).toHaveText("All changes saved");

  const message = pane.getByRole("textbox", { name: "Message", exact: true });
  await message.fill("Updated");
  await message.press("Enter");
  const save = () => page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => editorText(page)).toContain('mwin("Updated")');
  await save();
  const edited = source.replace('mwin("Original")', 'mwin("Updated")');
  expect(await savedText(page, PROGRAM, (text) => text === edited)).toBe(edited);

  await openProgram(page);
  await page.getByRole("button", { name: "Visual events", exact: true }).click();
  await expect(message).toHaveValue("Updated");
  await message.fill("Never applied");
  await pane.getByRole("button", { name: "Remove Show message", exact: true }).click();
  await expect(cards).toHaveCount(0);
  await save();
  const removed = edited.replace('mwin("Updated")\nwait()\nmwincls()\n', "");
  expect(await savedText(page, PROGRAM, (text) => text === removed)).toBe(removed);
  await pane.getByRole("button", { name: "Open in editor", exact: true }).click();
  await expect(programInput).toBeFocused();
  await expect(page.locator(".tkr-program-state")).toHaveText("All changes saved");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(message).toHaveValue("Updated");
});
test("structured visual events: every category, pointer, keyboard and numeric placement, ordering, one shared undo, save, and the real player", async ({ page }) => {
  const root = fileURLToPath(new URL("../../../docs/spec/examples/game", import.meta.url));
  const files: PickerInput[] = [];
  const collect = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) collect(path);
      else files.push({ path: relative(root, path).replaceAll("\\", "/"), bytes: Array.from(readFileSync(path)) });
    }
  };
  collect(root);
  const programPath = "Game/Example/Prg/start.prg";
  const original = "// creator note\r\nvisits = visits + 1\r\n";
  files[files.findIndex((file) => file.path === programPath)] = { path: programPath, bytes: Array.from(Buffer.from(original, "utf8")) };
  await installProject(page, files);
  await page.goto(PAGE);
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  for (const folder of ["Game", "Example", "Prg"]) {
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const row = page.getByRole("treeitem", { name: `${folder}, folder, closed`, exact: true });
    await expect(row).toBeVisible();
    await row.press("ArrowRight");
  }
  await page.getByRole("treeitem", { name: /^start\.prg, program editor/ }).dblclick();
  await expect(page.locator(".monaco-editor .view-lines")).toBeVisible();
  await page.getByRole("button", { name: "Visual events", exact: true }).click();
  const pane = page.getByRole("region", { name: "Visual events" });
  await expect(pane).toBeVisible();
  const text = () => editorText(page).then((value) => value.trimEnd());
  const add = async (category: string, template: string): Promise<void> => {
    await pane.getByLabel("Category", { exact: true }).selectOption(category);
    await pane.getByLabel("Command", { exact: true }).selectOption(template);
    await pane.getByRole("button", { name: "Add command", exact: true }).click();
  };
  const card = (name: string) => pane.getByRole("group", { name, exact: true });
  const programInput = page.getByRole("textbox", { name: /^Program text/ }).first();

  // Text: a font size and a placed line of text.
  await add("Text", "font-size");
  await expect.poll(text).toBe("// creator note\nvisits = visits + 1\nfontsize(16)");
  await add("Text", "text");
  await card("Draw text").getByRole("textbox", { name: "Text", exact: true }).fill("Canvas proof");
  await card("Draw text").getByRole("button", { name: "Apply Draw text" }).click();
  await expect.poll(text).toBe('// creator note\nvisits = visits + 1\nfontsize(16)\ntext(1, 1, "Canvas proof")');

  // Pointer placement: the canvas item follows the pointer in whole cells and the card's own X and Y change.
  const canvas = pane.getByRole("group", { name: /^Layout canvas/ });
  const item = canvas.getByRole("button", { name: /^Draw text "Canvas proof"/ });
  await item.scrollIntoViewIfNeeded();
  const surface = (await canvas.boundingBox())!;
  const start = (await item.boundingBox())!;
  const cell = (16 / 640) * surface.width;
  await page.mouse.move(start.x + 2, start.y + 2);
  await page.mouse.down();
  await page.mouse.move(start.x + 2 + cell * 1.5, start.y + 2 + cell, { steps: 4 });
  await page.mouse.move(start.x + 2 + cell * 3, start.y + 2 + cell * 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(text).toContain('text(4, 3, "Canvas proof")');

  // Keyboard placement: one unit with an arrow, ten with Shift.
  await item.focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(text).toContain('text(5, 3, "Canvas proof")');
  await page.keyboard.press("Shift+ArrowDown");
  await expect.poll(text).toContain('text(5, 13, "Canvas proof")');

  // Numeric placement, with a refusal that names the unit and range and leaves the program alone.
  await pane.getByLabel("Placed X").fill("0");
  await pane.getByRole("button", { name: "Apply placement" }).click();
  await expect(pane.getByRole("alert")).toContainText(/X must be at least 1/);
  await expect.poll(text).toContain('text(5, 13, "Canvas proof")');
  await pane.getByLabel("Placed X").fill("2");
  await expect(pane.getByLabel("Placed X"), "text not applied yet keeps the browser's own Undo (#5020)").toHaveAttribute("data-tkr-held-text", "");
  await pane.getByLabel("Placed Y").fill("2");
  await pane.getByRole("button", { name: "Apply placement" }).click();
  await expect.poll(text).toContain('text(2, 2, "Canvas proof")');

  // One shared undo: the numeric placement is one step; redo restores it.
  await programInput.focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(text).toContain('text(5, 13, "Canvas proof")');
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect.poll(text).toContain('text(2, 2, "Canvas proof")');

  // Every category adds a typed card with its generated code on show.
  for (const [category, template, legend] of [
    ["Display", "bitmap", "Draw bitmap"], ["Player", "player-stance", "Play player stance"], ["Fight", "fight", "Start a skill fight"],
    ["Control", "condition", "If condition"], ["Items", "give-item", "Give item"], ["Variables", "set-variable", "Set variable"],
    ["Input", "delay", "Delay"], ["Info", "get-gold", "Read gold"],
  ] as const) {
    await add(category, template);
    await expect(card(legend)).toBeVisible();
    await expect(card(legend).getByLabel("Generated code")).not.toBeEmpty();
  }
  // A typed asset input offers the shared picker; the chosen link is stored with its folder-relative path.
  await card("Draw bitmap").getByRole("button", { name: "Choose bitmap file" }).click();
  const picker = page.getByRole("dialog").last();
  await picker.getByRole("option", { name: "forest.tbm", exact: true }).click();
  await picker.getByRole("button", { name: "Use forest.tbm…", exact: true }).click();
  await page.getByRole("button", { name: "Use it", exact: true }).click();
  await card("Draw bitmap").getByRole("button", { name: "Apply Draw bitmap" }).click();
  await expect.poll(text).toContain('bitmap("forest.tbm")');
  for (const legend of ["Draw bitmap", "Play player stance", "Start a skill fight", "Give item"]) {
    await card(legend).getByRole("button", { name: `Remove ${legend}` }).click();
    await expect(card(legend)).toHaveCount(0);
  }
  await card("Set variable").getByRole("spinbutton", { name: "Number" }).fill("25");
  await card("Set variable").getByRole("button", { name: "Apply Set variable" }).click();
  await card("Delay").getByRole("spinbutton", { name: "Seconds" }).fill("0");
  await card("Delay").getByRole("button", { name: "Apply Delay" }).click();
  await expect.poll(text).toBe('// creator note\nvisits = visits + 1\nfontsize(16)\ntext(2, 2, "Canvas proof")\nif (gold > 10) {\n}\ngold = 25\ndelay(0)\ngetgp(gold)');
  await pane.getByRole("button", { name: "Move Read gold up" }).click();
  await expect.poll(text).toBe('// creator note\nvisits = visits + 1\nfontsize(16)\ntext(2, 2, "Canvas proof")\nif (gold > 10) {\n}\ngold = 25\ngetgp(gold)\ndelay(0)');

  // Insert a pixel-placed line before a chosen card, then the message that the player will wait on.
  await pane.getByRole("button", { name: "Add Show message", exact: true }).click();
  await pane.getByRole("textbox", { name: "Message", exact: true }).fill("Structured proof");
  await pane.getByRole("textbox", { name: "Message", exact: true }).press("Enter");
  await pane.getByLabel("Insert", { exact: true }).selectOption({ label: "Before line 10: Show message" });
  await add("Text", "pixel-text");
  await card("Draw text at pixels").getByRole("textbox", { name: "Text", exact: true }).fill("Pixel proof");
  await card("Draw text at pixels").getByRole("button", { name: "Apply Draw text at pixels" }).click();
  await pane.getByRole("option", { name: /Pixel proof/ }).click();
  await pane.getByLabel("Placed X").fill("100");
  await pane.getByLabel("Placed Y").fill("200");
  await pane.getByRole("button", { name: "Apply placement" }).click();
  const program = '// creator note\nvisits = visits + 1\nfontsize(16)\ntext(2, 2, "Canvas proof")\nif (gold > 10) {\n}\ngold = 25\ngetgp(gold)\ndelay(0)\npixeltext(100, 200, "Pixel proof")\nmwin("Structured proof")\nwait()\nmwincls()';
  await expect.poll(text).toBe(program);

  // The opaque handwritten line is untouched and the saved bytes keep the file's own CRLF endings.
  await page.keyboard.press("ControlOrMeta+s");
  const saved = await savedText(page, programPath, (value) => value.includes("Structured proof"));
  expect(saved).toBe(`${program.replaceAll("\n", "\r\n")}\r\n`);
  await expect(pane.getByRole("group", { name: "Code the builder does not edit", exact: true })).toContainText("// creator note");
  await expect(page.locator(".tkr-program-state")).toHaveText("All changes saved");

  // The saved program runs in the real player and draws where the cards say.
  await page.getByRole("button", { name: "New run setup" }).click();
  const form = page.getByRole("dialog", { name: "New run setup" });
  await form.getByRole("tab", { name: "Test program" }).click();
  await form.getByRole("combobox", { name: "Program", exact: true }).selectOption(programPath);
  await form.getByRole("combobox", { name: "Start board" }).selectOption("Game/Example/Boards/village.brd");
  await form.getByRole("listbox", { name: "Party", exact: true }).selectOption("Game/Example/Chrs/ada.tem");
  await form.getByRole("button", { name: "Test program", exact: true }).click();
  await expect(form).toHaveCount(0);
  const frame = page.frameLocator('iframe[title="Running game"]');
  const drawn = async () => frame.locator("#screen").evaluate(() => {
    const session = Reflect.get(window, "__session") as { engine: { drawList(): { commands: Array<{ kind: string; text?: string; x?: number; y?: number }> } } } | undefined;
    return session?.engine.drawList().commands.filter((command) => command.kind === "text").map((command) => ({ text: command.text, x: command.x, y: command.y })) ?? [];
  });
  await expect.poll(drawn, { timeout: 30_000 }).toEqual(expect.arrayContaining([
    expect.objectContaining({ text: "Canvas proof", x: 16, y: 16 }),
    expect.objectContaining({ text: "Pixel proof", x: 100, y: 200 }),
    expect.objectContaining({ text: "Structured proof" }),
  ]));
  await frame.locator("#screen").press("Enter");
  await expect.poll(async () => (await drawn()).map((entry) => entry.text).join(" "), { timeout: 30_000 }).not.toContain("Structured proof");
  await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true }).click();
  expect(await violations(page)).toEqual([]);
});

test("a second program view uses the running project's language context", async ({ page }) => {
  const source = "function greet(name) {\n   mwin(name)\n}\n";
  await installProject(page, [
    { path: "Main/example.gam", bytes: main },
    { path: PROGRAM, bytes: Array.from(Buffer.from(source, "latin1")) },
  ]);
  await openProgram(page);
  await openSecondView(page);
  const mirror = page.locator("#mirror");
  await expect(mirror.locator(".monaco-editor .view-lines")).toBeVisible();
  const editorInput = mirror.getByRole("textbox", { name: /^Program text/ });
  await editorInput.focus();
  await expect(editorInput).toBeFocused();
  await formatDocumentFromContextMenu(page, editorInput);
  await expect.poll(() => editorText(page)).toContain("\n    mwin(name)");
  await expect(mirror).not.toContainText(/unassessed|failed/i);
});

test("F1 quick reference inserts into the invoking mirrored program view", async ({ page }) => {
  const source = "first\nsecond\n";
  await installProject(page, [
    { path: "Main/example.gam", bytes: main },
    { path: PROGRAM, bytes: Array.from(Buffer.from(source, "latin1")) },
  ]);
  await openProgram(page);
  await openSecondView(page);
  const mirror = page.locator("#mirror");
  await expect(mirror.locator(".monaco-editor .view-lines")).toBeVisible();
  const primaryInput = page.getByRole("textbox", { name: /^Program text/ }).first();
  const mirrorInput = mirror.getByRole("textbox", { name: /^Program text/ });
  await primaryInput.focus();
  await page.keyboard.press("ControlOrMeta+Home");
  await mirrorInput.focus();
  await page.keyboard.press(END_OF_TEXT);
  await page.keyboard.press("F1");
  await page.keyboard.type("Open RPGCode Quick Reference");
  await expect(page.locator(".tkr-command-palette-option").first()).toContainText("Open RPGCode Quick Reference");
  await page.keyboard.press("Enter");
  const referenceSearch = mirror.getByLabel("Find a command");
  await expect(referenceSearch).toBeFocused();
  await referenceSearch.fill("castint");
  const row = mirror.locator(".tkr-program-reference-list button").first();
  await expect(row).toContainText("castint(val, [&dest])");
  await row.dblclick();
  await expect.poll(() => mirror.locator(".monaco-editor .view-lines").innerText()).toMatch(/^first\s+second\s+castint\(/);
});

test("Application menu and palette trigger quick reference inserts at the last focused mirrored caret", async ({ page }) => {
  const source = "first\nsecond\n";
  await installProject(page, [
    { path: "Main/example.gam", bytes: main },
    { path: PROGRAM, bytes: Array.from(Buffer.from(source, "latin1")) },
  ]);
  await openProgram(page);
  await openSecondView(page);
  const mirror = page.locator("#mirror");
  await expect(mirror.locator(".monaco-editor .view-lines")).toBeVisible();
  const primaryInput = page.getByRole("textbox", { name: /^Program text/ }).first();
  const mirrorInput = mirror.getByRole("textbox", { name: /^Program text/ });
  await primaryInput.focus();
  await page.keyboard.press("ControlOrMeta+Home");
  await mirrorInput.focus();
  await page.keyboard.press(END_OF_TEXT);
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: "Help", exact: true }).click();
  await page.getByRole("menuitem", { name: "Open RPGCode Quick Reference", exact: true }).click();
  const referenceSearch = mirror.getByLabel("Find a command");
  await expect(referenceSearch).toBeFocused();
  await referenceSearch.fill("castint");
  const row = mirror.locator(".tkr-program-reference-list button").first();
  await expect(row).toContainText("castint(val, [&dest])");
  await row.dblclick();
  await expect.poll(() => mirror.locator(".monaco-editor .view-lines").innerText()).toMatch(/^first\s+second\s+castint\(/);
  await mirrorInput.focus();
  await page.keyboard.press(END_OF_TEXT);
  await page.getByRole("button", { name: "Command palette" }).click();
  const paletteSearch = page.getByLabel("Search commands and files");
  await expect(paletteSearch).toBeFocused();
  await paletteSearch.fill("Open RPGCode Quick Reference");
  await expect(page.locator(".tkr-command-palette-option").first()).toContainText("Open RPGCode Quick Reference");
  await page.keyboard.press("Enter");
  await expect(referenceSearch).toBeFocused();
  await referenceSearch.fill("castint");
  await expect(row).toContainText("castint(val, [&dest])");
  await row.dblclick();
  await expect.poll(() => mirror.locator(".monaco-editor .view-lines").innerText()).toMatch(/^first\s+second\s+castint\(/);
  await expect.poll(() => mirror.locator(".monaco-editor .view-lines").innerText()).toMatch(/castint\([^)]*\)[\s\S]*castint\(/);
});

test("the probe can fail: under the strict policy of the other editor pages Monaco is blocked, and the violations are reported", async ({ page }) => {
  await installProject(page, [{ path: "Main/example.gam", bytes: main }, { path: PROGRAM, bytes: programBytes }]);
  await page.route((url) => url.pathname === PAGE, async (route) => {
    const response = await route.fetch();
    const html = (await response.text()).replace("style-src 'self' 'unsafe-inline'; font-src 'self'; worker-src 'self'", "style-src 'self'");
    await route.fulfill({ response, body: html, headers: { ...response.headers(), "content-security-policy": "frame-ancestors 'none'" } });
  });
  await openProgram(page);
  await expect.poll(async () => (await violations(page)).map((violation) => violation.directive)).toEqual(expect.arrayContaining(["style-src-attr"]));
});

test.describe("language server unavailable", () => {
  // The installed editor caches the worker; block service workers so the network refusal below is real.
  test.use({ serviceWorkers: "block" });
  test("a language server that cannot load leaves the program editable, saveable and reopenable, and says so", async ({ page }) => {
    await installProject(page, [{ path: "Main/example.gam", bytes: main }, { path: PROGRAM, bytes: programBytes }]);
    await page.route("**/language-worker.js", (route) => route.abort());
    await openProgram(page);
    await expect(page.locator(".tkr-program-language-note")).toContainText(/Language features (are unavailable|stopped)/);
    await focusEnd(page);
    await page.keyboard.type("\nz = 3");
    await page.keyboard.press("ControlOrMeta+s");
    const unserved = await savedText(page, PROGRAM, (text) => text.endsWith("z = 3"));
    expect(unserved.endsWith("x = 1 // trailing\r\nz = 3")).toBe(true);
    await expect(page.locator(".tkr-program-state")).toContainText("All changes saved");
    // Header and command insertion do not use the server.
    await page.getByRole("button", { name: "Insert header" }).click();
    await expect.poll(() => editorText(page)).toMatch(/^\/\/ intro\.prg/);
  });
});

test("an edit the document cannot store is refused whole, said in an alert, and the editor goes back to the document's text", async ({ page }) => {
  await installProject(page, [{ path: "Main/example.gam", bytes: main }, { path: PROGRAM, bytes: programBytes }]);
  await openProgram(page);
  await focusEnd(page);
  await page.keyboard.insertText("\u2603");
  await expect(page.getByRole("alert").filter({ hasText: "U+2603" })).toBeVisible();
  await expect.poll(() => editorText(page)).not.toContain("\u2603");
});

test("Problems lists a program that is not open and opens it at the problem; Bookmarks lists its tasks (TOOL-13, #5216)", async ({ page }) => {
  await installProject(page, [
    { path: "Main/example.gam", bytes: main },
    { path: "Prg/broken.prg", bytes: Array.from(Buffer.from('mwin("ok")\n// TODO: finish the shop\nnope()\n', "latin1")) },
  ]);
  await page.goto(PAGE);
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Prg/broken.prg", exact: true })).toHaveCount(0);

  await page.keyboard.press("F1");
  await page.keyboard.type("Show Problems");
  await page.keyboard.press("Enter");
  const problems = page.locator("#tkr-panel-problems");
  await expect(problems).toBeVisible();
  const row = problems.getByRole("button", { name: /\(lint\/unknown-command\), Prg\/broken\.prg line 3, column 1$/ });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".tkr-problems-counts")).toBeVisible();

  await row.click();
  await expect(page.getByRole("tab", { name: "Prg/broken.prg", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".monaco-editor .line-numbers.active-line-number")).toHaveText("3");

  await page.locator(".tkr-panel-group-tab[data-command='view.show.bookmarks']").click();
  const bookmarks = page.locator("#tkr-panel-bookmarks");
  await expect(bookmarks.getByRole("button", { name: "TODO task: TODO: finish the shop, Prg/broken.prg line 2" })).toBeVisible();
  await expect(problems).toBeHidden();
});
