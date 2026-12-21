import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

// TOOL-14 (#5219): go to definition across programs, references across the project, a built-in's documentation and the
// palette's project symbols, in the browser editor over a real project folder and the language server in its worker.
// TOOL-15 (#5221): sticky scroll and the breadcrumb's enclosing function, over the same project.

interface ProofWindow extends Window {
  __tkrNavigationFolder?: FileSystemDirectoryHandle;
}

const PAGE = "/tools/browser/editor-web/index.html";
const main = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
const text = (source: string): number[] => Array.from(Buffer.from(source, "latin1"));
const FILES = [
  { path: "Main/example.gam", bytes: main },
  { path: "Prg/main.prg", bytes: text('#include "lib.prg"\nx = helper(1)\nmwin("hi")\n') },
  { path: "Prg/lib.prg", bytes: text("// the library\nfunction helper(a) {\n  return a\n}\n") },
  { path: "Prg/other.prg", bytes: text('#include "lib.prg"\ny = helper(2)\n') },
  { path: "Prg/long.prg", bytes: text(`function walk(a)\n{\n${"  x = a\n".repeat(80)}}\n`) },
];
const PALETTE = process.platform === "darwin" ? "Meta+Shift+P" : "Control+Shift+P";
const TOP = process.platform === "darwin" ? "Meta+ArrowUp" : "Control+Home";

async function openProject(page: Page, program = "main.prg"): Promise<void> {
  await page.addInitScript(async ({ inputs, name }: { readonly inputs: typeof FILES; readonly name: string }) => {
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
    (window as ProofWindow).__tkrNavigationFolder = root;
  }, { inputs: FILES, name: `TkrNavigation-${randomUUID()}` });
  await page.goto(PAGE);
  await page.waitForFunction(() => (window as ProofWindow).__tkrNavigationFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Prg, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: new RegExp(`^${program.replace(".", "\\.")}, program editor`) }).dblclick();
  await expect(page.getByRole("tab", { name: `Prg/${program}`, exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".monaco-editor:visible .view-lines")).toBeVisible();
}

/** Put the cursor on zero-based `line`, `column` characters in, in the visible program. */
async function caret(page: Page, line: number, column: number): Promise<void> {
  await page.locator(".monaco-editor:visible .view-lines").click();
  await page.keyboard.press(TOP);
  for (let index = 0; index < line; index += 1) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Home");
  for (let index = 0; index < column; index += 1) await page.keyboard.press("ArrowRight");
}

test("F12 opens another program at the function, Shift+F12 previews calls in other programs, F12 on a built-in shows its reference, and # finds a symbol", async ({ page }) => {
  await openProject(page);

  // The language server starts with the program, so the first F12 is repeated, in bounded slices, until it answers.
  await expect(async () => {
    await caret(page, 2, 2);
    await page.keyboard.press("F12");
    await expect(page.locator(".tkr-program-reference-detail").getByText("mwin(text)", { exact: true })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [250, 500, 1_000] });

  // Hovering a built-in offers its documentation, which opens in the quick reference.
  const search = page.getByRole("searchbox", { name: "Find a command" });
  await search.fill("x");
  const line = page.locator(".monaco-editor:visible .view-line").nth(2);
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 12, box.y + box.height / 2);
  const open = page.locator(".monaco-hover a", { hasText: "Open documentation" });
  await expect(open).toBeVisible();
  await open.click();
  await expect(search).toHaveValue("mwin");

  await caret(page, 1, 6);
  await page.keyboard.press("Shift+F12");
  const peek = page.locator(".reference-zone-widget");
  await expect(peek).toBeVisible();
  await expect(peek).toContainText("other.prg");
  await page.keyboard.press("Escape");
  await expect(peek).toBeHidden();
  // The palette's command reaches the same gesture (ADR 0038).
  await caret(page, 1, 6);
  await page.keyboard.press(PALETTE);
  await page.getByRole("combobox", { name: "Search commands and files" }).fill(">Find All References");
  await page.keyboard.press("Enter");
  await expect(peek).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(peek).toBeHidden();

  await caret(page, 1, 6);
  await page.keyboard.press("F12");
  await expect(page.getByRole("tab", { name: "Prg/lib.prg", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".monaco-editor:visible .line-numbers.active-line-number")).toHaveText("2");
  await expect(page.getByRole("tab", { name: "Prg/main.prg", exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Prg/main.prg", exact: true }).click();
  await page.keyboard.press(PALETTE);
  await page.getByRole("combobox", { name: "Search commands and files" }).fill("#help");
  const symbol = page.getByRole("button", { name: /helper — Prg\/lib\.prg:2/ });
  await expect(symbol).toBeVisible();
  await symbol.click();
  await expect(page.getByRole("tab", { name: "Prg/lib.prg", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("the function's first line stays pinned while its body scrolls, and the breadcrumb names the function the cursor is in", async ({ page }) => {
  await openProject(page, "long.prg");
  const crumb = page.locator(".tkr-program-heading .tkr-program-crumb--symbol");
  // The language server starts with the program, so the cursor is moved again, in bounded slices, until it answers.
  await expect(async () => {
    await caret(page, 5, 2);
    await expect(crumb).toHaveText("walk", { timeout: 1_000 });
  }).toPass({ timeout: 20_000, intervals: [250, 500, 1_000] });

  const editor = page.locator(".monaco-editor:visible");
  const sticky = editor.locator(".sticky-widget");
  await expect(async () => {
    const box = (await editor.locator(".view-lines").boundingBox())!;
    await page.mouse.move(box.x + 40, box.y + 40);
    await page.mouse.wheel(0, 400);
    await expect(sticky).toContainText("function walk(a)", { timeout: 1_000 });
  }).toPass({ timeout: 10_000, intervals: [250, 500] });

  // The palette's command turns it off for the page (ADR 0038).
  await page.keyboard.press(PALETTE);
  await page.getByRole("combobox", { name: "Search commands and files" }).fill(">Toggle Sticky Scroll");
  await page.keyboard.press("Enter");
  await expect(editor.locator(".sticky-widget", { hasText: "function walk(a)" })).toBeHidden();

  // Choosing the function in the breadcrumb lists the program's symbols.
  await crumb.click();
  await expect(page.locator(".quick-input-widget")).toBeVisible();
  await expect(page.getByRole("listbox", { name: "Type to narrow down results." })).toContainText("walk");
});
