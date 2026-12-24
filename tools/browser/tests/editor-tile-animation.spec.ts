import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createEmptyMainFile, writeMainFile, writeTileAnimation } from "@tk-reawakened/core";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectSaved } from "./support/document-state.ts";

// Story 13.6 (T-39) in the real browser host, through the shipped editor page: make an animated tile, fill it from the
// shared tileset browser, play it, save it and read the bytes back from the project folder.

const tileset = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail1.tst", import.meta.url)));
const validMain = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));

function animation(speed: number, frames: readonly string[]): number[] {
  const written = writeTileAnimation({ magic: "RPGTLKIT TILEANIM", major: 2, minor: 0, speed, frameCount: frames.length, frames });
  if (!written.ok) throw new Error(written.error.message);
  return [...written.value];
}

interface ProofWindow extends Window { __tkrTestFolder?: FileSystemDirectoryHandle }

/**
 * The shipped editor page (`tools/browser/editor-web/index.html`) over a seeded origin-private project folder, opened the
 * way a person does it: "Open project folder". Returns once the project's workbench is showing.
 */
interface SeededFile { readonly path: string; readonly bytes: readonly number[] }
interface WorkbenchSetup {
  readonly primaryMain?: SeededFile;
  readonly otherGame?: SeededFile;
  readonly additionalFiles?: readonly SeededFile[];
}

async function openWorkbench(page: Page, setup: WorkbenchSetup = {}): Promise<void> {
  const files: SeededFile[] = [
    setup.primaryMain ?? { path: "Main/example.gam", bytes: validMain },
    { path: "Tiles/village.tst", bytes: [...tileset] },
  ];
  if (setup.otherGame !== undefined) {
    files.push({ path: "Game/Quest/seed.txt", bytes: [] });
    files.push(setup.otherGame);
  }
  files.push(...(setup.additionalFiles ?? []));
  const folderName = `TkrTileAnimation-${randomUUID()}`;
  await page.addInitScript(async ({ inputs, name }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const input of inputs) {
      let parent = root;
      const parts = input.path.split("/");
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
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  const mainFiles = files.filter(({ path }) => /\.gam$/i.test(path));
  if (mainFiles.length > 1) {
    const selectedMain = setup.primaryMain?.path ?? "Main/example.gam";
    await page.getByLabel("Game in project").selectOption(selectedMain);
    await page.getByRole("button", { name: "Open selected game" }).click();
  }
  await expect(page.getByLabel("Game title")).toBeVisible();
}

/**
 * Reads a project file out of the browser's project folder. The editor commits a save asynchronously, so a read can
 * arrive while the entry is still being written or replaced. Those misses are transient and are retried a bounded
 * number of times with backoff: an escaping `NotFoundError` aborts the `expect.poll` that awaits this, because a poll
 * only retries assertion failures.
 */
async function readProjectFile(page: Page, path: string): Promise<number[]> {
  return await page.evaluate(async (file) => {
    const parts = file.split("/");
    for (let attempt = 0; ; attempt += 1) {
      try {
        let handle = (window as ProofWindow).__tkrTestFolder!;
        for (const part of parts.slice(0, -1)) handle = await handle.getDirectoryHandle(part);
        const opened = await handle.getFileHandle(parts.at(-1)!);
        return Array.from(new Uint8Array(await (await opened.getFile()).arrayBuffer()));
      } catch (error) {
        const transient = error instanceof DOMException && (error.name === "NotFoundError" || error.name === "InvalidStateError");
        if (!transient || attempt >= 20) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  }, path);
}

test("New Animated Tile makes a file that takes tiles from the browser, plays them and saves them", async ({ page }) => {
  await openWorkbench(page);
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Animated Tile…" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("the write may replace that file");
  await dialog.getByRole("button", { name: "OK", exact: true }).click();
  await dialog.getByRole("textbox").fill("Tiles/flow.tan");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();

  const editor = page.locator(".tkr-tan");
  await expect(editor).toContainText("No frames yet");
  // The editor brings its own tileset browser, so the workbench dock must not draw a second one.
  await expect(page.locator(".tkr-tileset-browser")).toHaveCount(1);
  expect(await readProjectFile(page, "Tiles/flow.tan")).toEqual(animation(5, []));
  const browser = editor.getByRole("region", { name: "Tileset browser" });
  await browser.getByRole("combobox", { name: "Source" }).selectOption("Tiles/village.tst");
  await expect(browser.locator('[data-browser-reference="village.tst1"] .tkr-tileset-browser-source')).toBeVisible();
  const pick = (reference: string) => editor.locator(`[data-browser-reference="${reference}"] .tkr-tileset-browser-source`).click();
  const act = (name: string) => editor.getByRole("button", { name, exact: true }).click();
  await pick("village.tst1");
  await act("Add frame");
  await act("Add empty frame");
  await pick("village.tst2");
  await act("Add frame");
  await expect(editor.locator(".tkr-tan-frame")).toHaveCount(3);

  // The preview draws a frame's pixels, and playing moves it through all three frames.
  const preview = editor.locator("canvas.tkr-tan-canvas");
  await expect.poll(() => preview.evaluate((element) => (element as HTMLCanvasElement).width)).toBe(32);
  await act("Play");
  const seen = new Set<string>();
  await expect.poll(async () => {
    seen.add((await preview.getAttribute("aria-label")) ?? "");
    return seen.size;
  }, { intervals: [50], timeout: 10_000 }).toBe(3);
  await act("Pause");

  // A trailing empty frame is not saved yet is still on screen: every picture must keep a whole cell and its own pixels.
  const alphaSum = (canvas: Locator) => canvas.evaluate((element) => {
    const target = element as HTMLCanvasElement;
    const data = target.getContext("2d")!.getImageData(0, 0, target.width, target.height).data;
    let sum = 0;
    for (let offset = 3; offset < data.length; offset += 4) sum += data[offset]!;
    return `${target.width}:${sum > 0 ? "drawn" : "blank"}`;
  });
  const cells = async () => Promise.all((await editor.locator(".tkr-tan-frame canvas").all()).map(alphaSum));
  for (let added = 0; added < 2; added += 1) await act("Add empty frame");
  await expect.poll(cells).toEqual(["32:drawn", "32:blank", "32:drawn", "32:blank", "32:blank"]);
  await expect.poll(() => alphaSum(preview)).toBe("32:blank");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await expect(editor.locator(".tkr-tan-frame")).toHaveCount(3);

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expectSaved(page);
  await expect.poll(() => readProjectFile(page, "Tiles/flow.tan")).toEqual(animation(5, ["village.tst1", "", "village.tst2"]));
});

for (const { label, folder, file, editor, header } of [
  { label: "New Animated Tile…", folder: "Tiles", file: "new-animation.tan", editor: ".tkr-tan", header: "RPGTLKIT TILEANIM" },
  { label: "New Font…", folder: "Font", file: "new-font.fnt", editor: ".tkr-font", header: "RPGTLKIT FONT" },
]) {
  test(`${label} writes into the game owning the active tab`, async ({ page }) => {
    const main = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "Quest" });
    if (!main.ok) throw new Error(main.error.message);
    await openWorkbench(page, { otherGame: { path: "Main/Quest.gam", bytes: [...main.value] } });
    const files = page.getByRole("button", { name: "Files", exact: true });
    await files.click();
    await page.getByRole("treeitem", { name: "Main, folder, closed", exact: true }).press("ArrowRight");
    await page.getByRole("treeitem", { name: /^Quest\.gam,/i }).dblclick();
    await expect(page.getByRole("tab", { name: "Main/Quest.gam", exact: true })).toHaveAttribute("aria-selected", "true");

    await files.click();
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: "OK", exact: true }).click();
    const destination = `Game/Quest/${folder}/${file}`;
    await expect(dialog.getByRole("textbox")).toHaveValue(destination);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();

    await expect(page.locator(editor)).toBeVisible();
    const bytes = await readProjectFile(page, destination);
    expect(new TextDecoder().decode(Uint8Array.from(bytes.slice(0, header.length)))).toBe(header);
  });
}

const assetCreatorScenarios = [
  { name: "with no competing main", additionalMains: [], destinationLayout: "Game/Quest" },
  { name: "with an invalid backup main", additionalMains: [{ path: "Main/backup.gam", bytes: [] }], destinationLayout: "Game/Quest" },
  {
    name: "with ambiguous root owners",
    additionalMains: [
      { path: "Main/backup-a.gam", bytes: "root" },
      { path: "Main/backup-b.gam", bytes: "root" },
    ],
    destinationLayout: "",
  },
] as const;

for (const { label, folder, file, editor, header } of [
  { label: "New Animated Tile…", folder: "Tiles", file: "new-animation.tan", editor: ".tkr-tan", header: "RPGTLKIT TILEANIM" },
  { label: "New Font…", folder: "Font", file: "new-font.fnt", editor: ".tkr-font", header: "RPGTLKIT FONT" },
]) {
  for (const scenario of assetCreatorScenarios) {
    test(`${label} uses ${scenario.destinationLayout || "the root"} layout for ${scenario.name}`, async ({ page }) => {
      const main = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "Quest" });
      if (!main.ok) throw new Error(main.error.message);
      const rootMain = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "" });
      if (!rootMain.ok) throw new Error(rootMain.error.message);
      await openWorkbench(page, {
        primaryMain: { path: "Main/Quest.gam", bytes: [...main.value] },
        additionalFiles: [
          { path: "Game/Quest/seed.txt", bytes: [] },
          ...scenario.additionalMains.map(({ path, bytes }) => ({
            path,
            bytes: bytes === "root" ? [...rootMain.value] : bytes,
          })),
          { path: "Prg/scratch.prg", bytes: [120, 61, 49] },
        ],
      });
      const files = page.getByRole("button", { name: "Files", exact: true });
      await files.click();
      await page.getByRole("treeitem", { name: "Prg, folder, closed", exact: true }).press("ArrowRight");
      await page.getByRole("treeitem", { name: /^scratch\.prg, program editor/ }).dblclick();
      const activeTab = page.getByRole("tab", { name: "Prg/scratch.prg", exact: true });
      await expect(activeTab).toHaveAttribute("aria-selected", "true");

      await files.click();
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: label, exact: true }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("button", { name: "OK", exact: true }).click();
      const destination = [scenario.destinationLayout, folder, file].filter(Boolean).join("/");
      await expect(dialog.getByRole("textbox")).toHaveValue(destination);
      await dialog.getByRole("button", { name: "Save", exact: true }).click();

      await expect(page.locator(editor)).toBeVisible();
      const bytes = await readProjectFile(page, destination);
      expect(new TextDecoder().decode(Uint8Array.from(bytes.slice(0, header.length)))).toBe(header);
    });
  }
}
