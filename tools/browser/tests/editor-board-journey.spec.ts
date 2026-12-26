import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Frame, type Locator, type Page } from "@playwright/test";
import { openObjectStorage } from "@tk-reawakened/editor-vscode-test/board-objects-proof";
import { BinaryReader, readBoard, readItem } from "@tk-reawakened/core";
import { boardToScreen, clampViewport, DEFAULT_ZOOM_INDEX, type BoardShape } from "@tk-reawakened/editor-model";
import { readStoredBytes } from "./support/stored-file.ts";
import {
  JOURNEY_BOARD,
  JOURNEY_DESTINATION,
  JOURNEY_EXIT_SOURCE,
  JOURNEY_ITEM,
  JOURNEY_PROGRAM,
  boardJourneyFiles,
} from "@tk-reawakened/editor-vscode-test/board-journey-fixture";
import { expectSaved, expectUnsaved } from "./support/document-state.ts";

// Story 30.7 (#2984): one creator journey through the connected board surface in the shipped browser workbench
// (ADR 0049). The individual steps have their own focused proofs (30.2-30.6); this spec chains them on one board,
// inspects the saved bytes, and runs the real board test. Clauses the product cannot reach in this host are named in
// the comments and in the plan's clause table, never faked here.

const EDITOR = "/tools/browser/editor-web/index.html";
const EXAMPLE_GAME = fileURLToPath(new URL("../../../docs/spec/examples/game", import.meta.url));
const SHAPE: BoardShape = { sizeX: 8, sizeY: 8, coordType: 0 };
const VILLAGE = "Game/Example/Boards/village.brd";
const PARTY = "Game/Example/Chrs/ada.tem";

interface ProofWindow extends Window {
  __tkrTestFolder?: FileSystemDirectoryHandle;
  __tkrFailSaveName?: string;
  __tkrSeedStarted?: boolean;
  __tkrReleaseSeed?: () => void;
  __tkrEarlyFolderPicker?: boolean;
  __tkrSeedBarrierCheckStarted?: boolean;
  __tkrReadyAtOpen?: boolean;
}

interface InstallProjectOptions {
  readonly deferSeed?: boolean;
}

type Input = { readonly path: string; readonly bytes: readonly number[] };

function exampleGameFiles(): Input[] {
  const files: Input[] = [];
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else files.push({ path: relative(EXAMPLE_GAME, path).replaceAll("\\", "/"), bytes: Array.from(readFileSync(path)) });
    }
  };
  walk(EXAMPLE_GAME);
  return files;
}

async function installProject(page: Page, options: InstallProjectOptions = {}): Promise<void> {
  const files = [...exampleGameFiles(), ...boardJourneyFiles().map((file) => ({ path: file.path, bytes: Array.from(file.bytes) }))];
  await page.addInitScript(async ({ inputs, name, deferSeed }: { readonly inputs: Input[]; readonly name: string; readonly deferSeed: boolean }) => {
    // Init scripts also run in the run's same-origin player frame; only the editor owns the fixture folder.
    if (window.top !== window) return;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    let seeded = false;
    Object.defineProperty(window, "showDirectoryPicker", {
      configurable: true,
      value: async () => {
        if (!seeded) {
          (window as ProofWindow).__tkrEarlyFolderPicker = true;
          throw new Error("The project folder was opened before its fixtures were seeded");
        }
        return root;
      },
    });
    if (deferSeed) {
      (window as ProofWindow).__tkrSeedStarted = true;
      await new Promise<void>((resolve) => { (window as ProofWindow).__tkrReleaseSeed = resolve; });
    }
    for (const input of inputs) {
      const parts = input.path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    seeded = true;
    (window as ProofWindow).__tkrTestFolder = root;
  }, { inputs: files, name: `TkrJourney-${randomUUID()}`, deferSeed: options.deferSeed ?? false });
  // A controllable write failure at the browser's own file API, for ADR 0022 D8.2's named save failure.
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const original = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (this: FileSystemFileHandle, options?: FileSystemCreateWritableOptions) {
      if (Reflect.get(window, "__tkrFailSaveName") === this.name) {
        return Promise.reject(new DOMException("Test write failure", "NotAllowedError"));
      }
      return original.call(this, options);
    };
  });
  await page.goto(EDITOR);
  // The init script sets this only after every fixture write is closed; do not open a partially seeded project.
  await page.waitForFunction(() => {
    const proof = window as ProofWindow;
    proof.__tkrSeedBarrierCheckStarted = true;
    return proof.__tkrTestFolder !== undefined;
  });
  await page.evaluate(() => {
    const proof = window as ProofWindow;
    proof.__tkrReadyAtOpen = proof.__tkrTestFolder !== undefined;
  });
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
}

async function read(page: Page, path: string): Promise<Uint8Array> {
  const bytes = await readStoredBytes(page, { rootKey: "__tkrTestFolder", path }, { missingAttempts: 10 });
  if (bytes === null) throw new Error(`The journey file ${path} is missing after 10 attempts`);
  return bytes;
}

function isBoard(bytes: Uint8Array) {
  const parsed = readBoard(new BinaryReader(bytes));
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
}

test("waits for the deferred fixture seed before opening the project", async ({ page }) => {
  page.setDefaultTimeout(12_000);
  const installation = installProject(page, { deferSeed: true }).then(
    () => ({ ok: true as const }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  try {
    await page.waitForFunction(() => (window as ProofWindow).__tkrSeedStarted === true);
    await page.waitForFunction(() => {
      const proof = window as ProofWindow;
      return proof.__tkrSeedBarrierCheckStarted === true || proof.__tkrEarlyFolderPicker === true;
    });
    expect(await page.evaluate(() => (window as ProofWindow).__tkrEarlyFolderPicker ?? false)).toBe(false);
    expect(await page.evaluate(() => (window as ProofWindow).__tkrTestFolder)).toBeUndefined();
  } finally {
    await page.evaluate(() => (window as ProofWindow).__tkrReleaseSeed?.());
  }
  const result = await installation;
  expect(result.ok).toBe(true);
  expect(await page.evaluate(() => (window as ProofWindow).__tkrReadyAtOpen)).toBe(true);
  expect(await page.evaluate(() => (window as ProofWindow).__tkrEarlyFolderPicker ?? false)).toBe(false);
});

test.use({ actionTimeout: 15_000, screenshot: "only-on-failure" });

test("the connected board journey paints, shapes, places, visits, edits an exit and atmosphere, saves, reopens and shows review captures", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(12_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await installProject(page);

  const pane = () => page.locator(".tkr-editor-pane:not([hidden])");
  const board = () => pane().locator(".tkr-board");
  const inspector = () => page.locator(".tkr-board-inspector:visible");
  const canvas = () => pane().locator("canvas.tkr-board-canvas");
  const state = () => board().locator(".tkr-board-state");
  const documentTabs = () => page.getByRole("tablist", { name: "Open documents" });
  const documentTab = (path: string) => documentTabs().getByRole("tab", {
    name: new RegExp(`^${path.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:, unsaved changes)?$`),
  });
  const openFile = async (path: string): Promise<void> => {
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const tab = documentTab(path);
    if (await tab.count()) {
      await tab.first().click();
    } else {
      for (const folder of path.split("/").slice(0, -1)) {
        const row = page.getByRole("treeitem", { name: new RegExp(`^${folder}, folder`) });
        if (await row.getAttribute("aria-expanded") !== "true") await row.dblclick();
      }
      await page.getByRole("treeitem", { name: new RegExp(`^${path.split("/").at(-1)!.replaceAll(".", "\\.")},`) }).dblclick();
    }
    await expect(documentTab(path)).toHaveAttribute("aria-selected", "true");
  };
  const mode = async (name: "tiles" | "vectors" | "programs" | "sprites" | "images"): Promise<void> => {
    await board().locator(".tkr-board-mode-menu > button").click();
    await board().locator(`[role="menuitemradio"][data-board-mode="${name}"]`).click();
    await expect(board().locator(".tkr-board-mode-current")).toHaveAttribute("data-board-mode-current", name);
  };
  const showOutline = async (): Promise<Locator> => {
    const outline = board().locator("details.tkr-board-outline");
    const summary = outline.getByText("Scene outline", { exact: true });
    if (!await outline.evaluate((element) => (element as HTMLDetailsElement).open)) await summary.click();
    return outline;
  };
  const outlineRow = async (label: string): Promise<Locator> => (await showOutline()).getByRole("button", { name: label, exact: true });
  const save = async (): Promise<void> => {
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expectSaved(page);
  };
  const viewport = async () => {
    const size = await canvas().evaluate((element) => ({ width: (element as HTMLCanvasElement).width, height: (element as HTMLCanvasElement).height }));
    return clampViewport(SHAPE, { x: 0, y: 0, zoomIndex: DEFAULT_ZOOM_INDEX, ...size });
  };
  const point = async (x: number, y: number) => {
    await canvas().scrollIntoViewIfNeeded();
    const view = await viewport();
    const bounds = await canvas().boundingBox();
    if (bounds === null) throw new Error("The board canvas is not visible");
    const at = boardToScreen(view, x, y);
    return { x: bounds.x + at.x * bounds.width / view.width, y: bounds.y + at.y * bounds.height / view.height };
  };
  const canvasHash = async (): Promise<number> => canvas().evaluate((element) => {
    const data = (element as HTMLCanvasElement).getContext("2d")!.getImageData(0, 0, (element as HTMLCanvasElement).width, (element as HTMLCanvasElement).height).data;
    let hash = 2166136261;
    for (let at = 0; at < data.length; at += 16) hash = Math.imul(hash ^ data[at]!, 16777619);
    return hash >>> 0;
  });
  const status = () => inspector().getByRole("status");

  await openFile(JOURNEY_BOARD);
  await expect(board()).toBeVisible();
  await expect(inspector().locator(".tkr-board-inspector-header p")).toHaveAttribute("title", JOURNEY_BOARD);

  // C1: paint a room from the shared sheet on the real canvas. The sheet lists the project's sources; choosing a
  // source first and applying it afterwards keeps selecting a brush from editing the board.
  const source = page.getByLabel("Source", { exact: true });
  await source.selectOption("Game/Example/Tiles/village.tst");
  const tile = page.locator('[data-browser-reference="village.tst1"] .tkr-tileset-browser-source');
  await expect(tile).toBeVisible();
  await tile.click();
  await expect(tile).toHaveAttribute("aria-pressed", "true");
  await expectSaved(page);
  const from = await point(16, 15);
  const to = await point(112, 79);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expectUnsaved(page);
  await expect(page.locator('.tkr-board-cell[aria-label$=": village.tst1"]')).not.toHaveCount(0);
  await save();
  const painted = isBoard(await read(page, JOURNEY_BOARD));
  expect(painted.lut[painted.tileMatrix[0]!], "the first cell stores the chosen tile").toBe("village.tst1");

  // C2: shape a wall and a walk-behind area on the same board. Adding an object is a real edit; its exact vertices
  // and type are then changed in the inspector, which refuses nothing and renumbers nothing.
  await mode("vectors");
  const showVertices = async (): Promise<void> => {
    const vertices = inspector().locator("summary", { hasText: "Vertices (board pixels)" });
    if (!await vertices.evaluate((element) => (element.parentElement as HTMLDetailsElement).open)) await vertices.click();
  };
  await inspector().getByRole("button", { name: "Add vector", exact: true }).click();
  await showVertices();
  for (const [label, value] of [["Point 1 X", "32"], ["Point 1 Y", "32"], ["Point 2 X", "96"], ["Point 2 Y", "32"], ["Point 3 X", "96"], ["Point 3 Y", "96"], ["Point 4 X", "32"], ["Point 4 Y", "96"]] as const) {
    await inspector().getByLabel(label, { exact: true }).fill(value);
  }
  // An error in the folded section shows on its heading, and Apply from the keyboard goes to the field (#5275).
  const firstX = inspector().getByLabel("Point 1 X", { exact: true });
  await firstX.fill("");
  const heading = inspector().locator("summary", { hasText: "Vertices (board pixels)" });
  await heading.press("Enter");
  await expect(firstX).toBeHidden();
  await expect(heading.getByText("Fix point 1 · Number missing", { exact: true })).toBeVisible();
  // Only the point to fix is in the error colour, not the rest of the form.
  const colour = (locator: Locator) => locator.evaluate((element) => getComputedStyle(element).color);
  expect(await colour(heading.getByText("Fix point 1 · Number missing", { exact: true }))).not.toBe(await colour(heading));
  expect(await colour(inspector().locator(".tkr-board-object-form"))).toBe(await colour(inspector().locator(".tkr-board-objects")));
  await page.screenshot({ path: testInfo.outputPath("folded-vertices-error.png") });
  // Save refuses while the board cannot store the point, and Discard is in reach although the section is folded.
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Not saved" }).first()).toBeVisible();
  await expect(inspector().getByRole("button", { name: "Discard unapplied text", exact: true })).toBeVisible();
  await heading.press("Enter");
  await expect(firstX).toBeInViewport();
  await firstX.fill("32");
  await expect(heading.getByText("Fix point 1")).toHaveCount(0);
  // A negative coordinate can be typed over the old one, sign first (#5286).
  for (const [typed, stored] of [["-5", "-5"], ["32", "32"]] as const) {
    await firstX.selectText();
    await firstX.pressSequentially(typed);
    await expect(firstX).toHaveValue(stored);
    await firstX.press("Tab");
    await expect(firstX).toHaveValue(stored);
  }
  await inspector().getByLabel("Type", { exact: true }).selectOption("1");
  await inspector().getByRole("button", { name: "Add vector", exact: true }).click();
  await showVertices();
  for (const [label, value] of [["Point 1 X", "0"], ["Point 1 Y", "0"], ["Point 2 X", "128"], ["Point 2 Y", "0"], ["Point 3 X", "128"], ["Point 3 Y", "64"], ["Point 4 X", "0"], ["Point 4 Y", "64"]] as const) {
    await inspector().getByLabel(label, { exact: true }).fill(value);
  }
  await inspector().getByLabel("Type", { exact: true }).selectOption("2");
  await save();
  const shaped = isBoard(await read(page, JOURNEY_BOARD));
  const wall = shaped.vectors.find((vector) => vector.type === 1 && vector.points[0]?.x === 32 && vector.points[0]?.y === 32);
  expect(wall?.points.map(({ x, y }) => [x, y])).toEqual([[32, 32], [96, 32], [96, 96], [32, 96]]);
  const under = shaped.vectors.find((vector) => vector.type === 2 && vector.points[0]?.x === 0 && vector.points[0]?.y === 0);
  expect(under?.points.map(({ x, y }) => [x, y])).toEqual([[0, 0], [128, 0], [128, 64], [0, 64]]);

  // C4: place an item-backed person through the inspector's own item picker and set its placement.
  await mode("sprites");
  await inspector().getByRole("button", { name: "Add sprite", exact: true }).click();
  await inspector().getByRole("button", { name: "Choose item", exact: true }).click();
  const picker = page.getByRole("dialog", { name: /Choose item/i }).last();
  await expect(picker).toBeVisible();
  await picker.getByRole("option", { name: "objects-chest.itm", exact: true }).click();
  await picker.getByRole("button", { name: "Use objects-chest.itm…", exact: true }).click();
  await page.getByRole("button", { name: "Use it", exact: true }).click();
  await expect(picker).toBeHidden();
  // A tile position refuses a half-typed number and keeps the old one; the sign being typed stays (#5286).
  await inspector().getByLabel("Position units", { exact: true }).selectOption("tiles");
  const tileX = inspector().getByLabel("X tile", { exact: true });
  await tileX.selectText();
  await tileX.pressSequentially("-2");
  await tileX.blur();
  await expect(tileX).toHaveValue("-2");
  await inspector().getByLabel("Position units", { exact: true }).selectOption("pixels");
  await inspector().getByLabel("X pixel (bottom-centre)", { exact: true }).fill("32");
  await inspector().getByLabel("Y pixel (bottom-centre)", { exact: true }).fill("64");
  await page.keyboard.press("Tab");
  await save();
  const placed = isBoard(await read(page, JOURNEY_BOARD));
  expect(placed.sprites.some((sprite) => sprite.itemFile === "objects-chest.itm" && sprite.x === 32 && sprite.y === 64)).toBe(true);

  // C3: one point exposes the image, the item-backed person and the interaction; choosing the person on the canvas
  // and the same person in the inspector agree, with nothing renumbered. The Select tool is chosen first: a pointer
  // press with the drawing tool would start a new object instead of choosing among the existing ones.
  await board().locator('[data-tool="select"]').click();
  const overlapAt = await point(80, 80);
  await page.mouse.click(overlapAt.x, overlapAt.y);
  const overlap = board().getByRole("dialog", { name: "Choose an object", exact: true });
  await expect(overlap).toBeVisible();
  await expect(overlap.getByRole("button", { name: "objects.bmp", exact: true })).toBeVisible();
  const chest = overlap.getByRole("button", { name: "objects-chest.itm", description: "Item slot 1; Layer 1" });
  await expect(chest).toBeVisible();
  await expect(overlap.getByRole("button", { name: JOURNEY_PROGRAM.split("/").at(-1)!, exact: true })).toBeVisible();
  await chest.click();
  await expect(overlap).toBeHidden();
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await expect(inspector().getByLabel("Item definition", { exact: true })).toHaveValue("objects-chest.itm");

  // C5: follow the shared item, edit it in its own tab, and return to the same board selection and viewport.
  await board().locator(".tkr-board-zoom-in").click();
  const zoom = await board().locator(".tkr-board-zoom").innerText();
  await inspector().getByRole("button", { name: "Open item", exact: true }).click();
  await expect(documentTab(JOURNEY_ITEM)).toHaveAttribute("aria-selected", "true");
  const itemEditor = page.locator('.tkr-definition-workspace[aria-label="Item editor"]:visible');
  await expect(itemEditor).toBeVisible();
  await itemEditor.getByRole("tab", { name: "Overview", exact: true }).click();
  await itemEditor.getByLabel("Item name", { exact: true }).fill("Journey chest");
  await itemEditor.getByLabel("Item name", { exact: true }).blur();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => {
    const bytes = await read(page, JOURNEY_ITEM);
    const result = readItem(new BinaryReader(bytes));
    return result.ok ? result.value.name : result.error.message;
  }, { message: "the item save should reach the project folder before returning to the board" }).toBe("Journey chest");
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(board()).toBeVisible();
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await expect(board().locator(".tkr-board-zoom")).toHaveText(zoom);
  const savedItem = readItem(new BinaryReader(await read(page, JOURNEY_ITEM)));
  if (!savedItem.ok) throw new Error(savedItem.error.message);
  expect(savedItem.value.name).toBe("Journey chest");

  // The same journey follows a real program source and returns to the board.
  await outlineRow(JOURNEY_PROGRAM.split("/").at(-1)!).then((row) => row.click());
  await expect(inspector().getByLabel("Program file", { exact: true })).toHaveValue("objects-link.prg");
  await inspector().getByRole("button", { name: "Open program", exact: true }).click();
  await expect(documentTab(JOURNEY_PROGRAM)).toHaveAttribute("aria-selected", "true");
  await expect(pane().locator(".monaco-editor")).toBeVisible();
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(board()).toBeVisible();
  await expect(inspector().getByLabel("Program file", { exact: true })).toHaveValue("objects-link.prg");

  // N1, wrong-kind reference: a character file is refused as an item definition before any host call, and the
  // accepted value is kept. The sentence is the resolver's own, not a test string.
  await mode("sprites");
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  const itemField = inspector().getByLabel("Item definition", { exact: true });
  await itemField.fill("ada.tem");
  await expect(inspector().locator('[data-reference-kind="item"]')).toContainText("This is a character definition");
  await expect(inspector().getByRole("button", { name: "Open item", exact: true })).toBeDisabled();
  await itemField.fill("objects-chest.itm");
  await itemField.press("Tab");

  // C6: the inline send(...) exit is shown as its fields. The destination and the arrival are checked against the
  // destination board's own stored shape (N4), and a pick applies to the origin only.
  await outlineRow("Inline program 3").then((row) => row.click());
  await expect(inspector().locator('[data-board-exit="recognised"]')).toBeVisible();
  await expect(inspector().getByLabel("Exit destination", { exact: true })).toHaveValue("journey-hall.brd");
  const destinationBefore = await read(page, JOURNEY_DESTINATION);

  // N4a, wrong-kind/unresolvable destination: a program disables Open with the command's own reason, and a .brd
  // that is not in the project is refused by the host, not opened or guessed.
  const openDestination = inspector().getByRole("button", { name: "Open destination", exact: true });
  await inspector().getByLabel("Exit destination", { exact: true }).fill("village.prg");
  await expect(openDestination).toBeDisabled();
  expect(await openDestination.getAttribute("title")).toContain("not one inline send(...) board exit with a .brd destination");
  await inspector().getByLabel("Exit destination", { exact: true }).fill("missing.brd");
  await openDestination.click();
  await expect(status().filter({ hasText: "missing.brd" }).last()).toBeVisible();
  await inspector().getByLabel("Exit destination", { exact: true }).fill("journey-hall.brd");

  // N4b, out-of-board arrival: leaving the field refuses 999 with the destination's own range, and no edit is made.
  await inspector().getByLabel("Exit X", { exact: true }).fill("999");
  const beforeRefusedApply = await read(page, JOURNEY_BOARD);
  await inspector().getByLabel("Exit X", { exact: true }).press("Tab");
  await expect(inspector().getByText(/must be between 1 and 8 across/)).toBeVisible();
  expect(await read(page, JOURNEY_BOARD)).toEqual(beforeRefusedApply);
  await inspector().getByRole("button", { name: "Discard unapplied text", exact: true }).click();
  await outlineRow("Inline program 3").then((row) => row.click());

  // N3, closed origin: a pick whose origin board is closed cannot apply to another board. The destination bytes and
  // the origin file stay exactly as they were.
  await inspector().getByRole("button", { name: "Pick arrival", exact: true }).click();
  await expect(documentTab(JOURNEY_DESTINATION)).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: `Close ${JOURNEY_BOARD}`, exact: true }).click();
  const hallCanvas = page.locator(".tkr-editor-pane:not([hidden]) canvas.tkr-board-canvas");
  await expect(hallCanvas).toHaveCount(1);
  const hallBox = await hallCanvas.boundingBox();
  if (hallBox === null) throw new Error("The destination canvas is not visible");
  await page.mouse.click(hallBox.x + hallBox.width / 2, hallBox.y + hallBox.height / 2);
  await page.waitForTimeout(500);
  expect(await read(page, JOURNEY_BOARD)).toEqual(beforeRefusedApply);
  expect(await read(page, JOURNEY_DESTINATION)).toEqual(destinationBefore);
  await page.getByRole("button", { name: `Close ${JOURNEY_DESTINATION}`, exact: true }).click();
  await openFile(JOURNEY_BOARD);
  await outlineRow("Inline program 3").then((row) => row.click());

  // A successful pick returns to the origin with the arrival waiting beside the fields; its Apply is one originating edit.
  await inspector().getByRole("button", { name: "Pick arrival", exact: true }).click();
  await expect(documentTab(JOURNEY_DESTINATION)).toHaveAttribute("aria-selected", "true");
  await expect(hallCanvas).toHaveCount(1);
  const pickBox = await hallCanvas.boundingBox();
  if (pickBox === null) throw new Error("The destination canvas is not visible");
  await page.mouse.click(pickBox.x + pickBox.width / 2, pickBox.y + pickBox.height / 2);
  await expect(documentTab(JOURNEY_BOARD)).toHaveAttribute("aria-selected", "true");
  await expect(inspector().locator('[data-arrival-picked="true"]')).toBeVisible();
  expect(await read(page, JOURNEY_DESTINATION), "picking never writes the destination").toEqual(destinationBefore);
  await inspector().getByRole("button", { name: "Apply picked arrival", exact: true }).click();
  await expect(inspector().locator('[data-arrival-picked="true"]')).toHaveCount(0);
  const pickedX = await inspector().getByLabel("Exit X", { exact: true }).inputValue();
  const pickedY = await inspector().getByLabel("Exit Y", { exact: true }).inputValue();
  await save();
  const exitBoard = isBoard(await read(page, JOURNEY_BOARD));
  expect(exitBoard.programs[2]!.program).toBe(`send("journey-hall.brd", ${pickedX}, ${pickedY}, 1)`);
  expect(await read(page, JOURNEY_DESTINATION)).toEqual(destinationBefore);

  // C7: atmosphere previews on the canvas while the board stays visible, then Save persists it.
  const settings = inspector().locator("summary", { hasText: "Board settings" });
  await settings.click();
  await expect(inspector().getByText("Appearance", { exact: true })).toBeVisible();
  const beforeAppearance = await canvasHash();
  await inspector().getByLabel("Background colour Red", { exact: true }).fill("200");
  await expect.poll(() => canvasHash()).not.toBe(beforeAppearance);
  await expect(canvas()).toBeVisible();
  // The capture precedes the image edits: the preview is composed asynchronously, so one taken after them can
  // already hold the new picture and "it changed" could then never become true.
  const withAppearance = await canvasHash();
  await inspector().getByLabel("Background image", { exact: true }).fill("objects.bmp");
  await inspector().getByLabel("Background image type", { exact: true }).selectOption("2");
  await inspector().getByLabel("Ambient RGB Red", { exact: true }).fill("40");
  await expect.poll(() => canvasHash()).not.toBe(withAppearance);
  await save();
  const atmosphere = isBoard(await read(page, JOURNEY_BOARD));
  expect(atmosphere.properties.backgroundImage).toBe("objects.bmp");
  expect(atmosphere.properties.backgroundDrawType).toBe(2);
  expect(atmosphere.properties.backgroundColour.r).toBe(200);
  expect(atmosphere.properties.ambient.r).toBe(40);

  // C8: the saved board closes and reopens with the exit, atmosphere, painted tile and objects intact.
  const savedBytes = await read(page, JOURNEY_BOARD);
  await page.getByRole("button", { name: `Close ${JOURNEY_BOARD}`, exact: true }).click();
  await expect(documentTab(JOURNEY_BOARD)).toHaveCount(0);
  await openFile(JOURNEY_BOARD);
  await expect(board()).toBeVisible();
  expect(await read(page, JOURNEY_BOARD)).toEqual(savedBytes);
  await inspector().locator("summary", { hasText: "Board settings" }).click();
  await expect(inspector().getByLabel("Background image", { exact: true })).toHaveValue("objects.bmp");
  await expect(inspector().getByLabel("Background image type", { exact: true })).toHaveValue("2");
  await expect(inspector().getByLabel("Background colour Red", { exact: true })).toHaveValue("200");
  await expect(inspector().getByLabel("Ambient RGB Red", { exact: true })).toHaveValue("40");

  // Keyboard reach: the mode shortcut and the shared command palette both reach the board surface without a pointer.
  await canvas().focus();
  await page.keyboard.press("2");
  await expect(board().locator(".tkr-board-mode-current")).toHaveAttribute("data-board-mode-current", "vectors");
  await page.keyboard.press("Control+Shift+P");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox", { name: "Search commands and files" }).fill("View: Vectors Mode");
  await palette.getByRole("combobox", { name: "Search commands and files" }).press("Enter");
  await expect(board().locator(".tkr-board-mode-current")).toHaveAttribute("data-board-mode-current", "vectors");

  // Review captures: normal light/dark, forced colours and a narrow pane, all on the saved board's inspector.
  // Selecting the row in the scene outline leaves the settings section and targets exactly the fixture's slot 1.
  await (await showOutline()).getByRole("button", { name: "objects-chest.itm · Slot 1", exact: true }).click();
  await expect(inspector().getByLabel("Item definition", { exact: true })).toHaveValue("objects-chest.itm");
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(canvas()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("journey-board-1280x720-light.png"), fullPage: true, animations: "disabled" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: testInfo.outputPath("journey-board-1280x720-dark.png"), fullPage: true, animations: "disabled" });
  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await page.screenshot({ path: testInfo.outputPath("journey-board-forced-colors-1280x720.png"), fullPage: true, animations: "disabled" });
  await page.emulateMedia({ forcedColors: "none" });
  await page.setViewportSize({ width: 640, height: 850 });
  await expect(canvas()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("journey-board-narrow-640.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 1440, height: 900 });

  expect(errors).toEqual([]);
});

test("focus follows the active board, auxiliary controls keep the target, and two views share data without sharing view state", async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(12_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await installProject(page);
  const inspector = () => page.locator(".tkr-board-inspector:visible");
  const header = () => inspector().locator(".tkr-board-inspector-header p");
  const documentTabs = () => page.getByRole("tablist", { name: "Open documents" });
  const documentTab = (path: string) => documentTabs().getByRole("tab", {
    name: new RegExp(`^${path.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:, unsaved changes)?$`),
  });
  const openFile = async (path: string): Promise<void> => {
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const tab = documentTab(path);
    if (await tab.count()) await tab.first().click();
    else {
      for (const folder of path.split("/").slice(0, -1)) {
        const row = page.getByRole("treeitem", { name: new RegExp(`^${folder}, folder`) });
        if (await row.getAttribute("aria-expanded") !== "true") await row.dblclick();
      }
      await page.getByRole("treeitem", { name: new RegExp(`^${path.split("/").at(-1)!.replaceAll(".", "\\.")},`) }).dblclick();
    }
    await expect(documentTab(path)).toHaveAttribute("aria-selected", "true");
  };
  const focusView = async (view: Locator): Promise<void> => {
    // The board's own mode menu is inside the view, so activating it focuses that authoring view without editing.
    await view.locator(".tkr-board-mode-menu > button").click();
    await view.locator('[role="menuitemradio"][data-board-mode="sprites"]').click();
    await expect.poll(() => view.evaluate((element) => element.closest('[data-active-editor-pane="true"]') !== null)).toBe(true);
  };

  await openFile(JOURNEY_BOARD);
  // Open the second board as a tab, return to the journey board, then split the journey board itself.
  await openFile(VILLAGE);
  await openFile(JOURNEY_BOARD);
  await page.locator('[data-command="browser.splitView"]').click();
  await page.waitForTimeout(120);
  await expect(page.locator(".tkr-editor-pane:not([hidden]) .tkr-board")).toHaveCount(2);
  await page.getByRole("combobox", { name: "Document in second pane", exact: true }).selectOption({ label: VILLAGE });
  await page.waitForTimeout(120);

  const first = page.locator(".tkr-editor-slot-primary .tkr-editor-pane:not([hidden]) .tkr-board");
  const second = page.locator(".tkr-editor-slot-split .tkr-board");
  await focusView(first);
  await expect(header()).toHaveAttribute("title", JOURNEY_BOARD);
  await focusView(second);
  await expect(header()).toHaveAttribute("title", VILLAGE);

  // Auxiliary focus: the scene outline is part of the board's own controls and does not become a new document target.
  const outline = second.locator("details.tkr-board-outline");
  const outlineSummary = outline.getByText("Scene outline", { exact: true });
  if (!await outline.evaluate((element) => (element as HTMLDetailsElement).open)) await outlineSummary.click();
  const firstRow = outline.getByRole("button").filter({ hasNotText: "Scene outline" }).first();
  await firstRow.focus();
  await page.keyboard.press("Enter");
  await expect(header()).toHaveAttribute("title", VILLAGE);

  // Two views of one board: the split shows the same file, but zoom is view state, and an edit in one view is one
  // shared undo in the other.
  await page.getByRole("combobox", { name: "Document in second pane", exact: true }).selectOption({ label: JOURNEY_BOARD });
  await page.waitForTimeout(120);
  await expect(second).toHaveAttribute("data-board-path", JOURNEY_BOARD);
  await focusView(first);
  await first.locator(".tkr-board-mode-menu > button").click();
  await first.locator('[role="menuitemradio"][data-board-mode="sprites"]').click();
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  await first.locator(".tkr-board-zoom-in").click();
  const firstZoom = await first.locator(".tkr-board-zoom").innerText();
  await focusView(second);
  const secondZoom = await second.locator(".tkr-board-zoom").innerText();
  expect(secondZoom).not.toBe(firstZoom);
  await second.locator(".tkr-board-mode-menu > button").click();
  await second.locator('[role="menuitemradio"][data-board-mode="sprites"]').click();
  await openObjectStorage(inspector());
  await inspector().getByLabel("Stored slot", { exact: true }).selectOption("1");
  const originalBytes = await read(page, JOURNEY_BOARD);
  const originalX = await inspector().getByLabel("X pixel (bottom-centre)", { exact: true }).inputValue();
  await focusView(first);
  await inspector().getByLabel("X pixel (bottom-centre)", { exact: true }).fill("208");
  await page.keyboard.press("Tab");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => isBoard(await read(page, JOURNEY_BOARD)).sprites[1]?.x).toBe(208);
  await focusView(second);
  await second.locator(".tkr-board-undo").click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => isBoard(await read(page, JOURNEY_BOARD)).sprites[1]?.x).toBe(Number(originalX));
  expect(await read(page, JOURNEY_BOARD)).toEqual(originalBytes);

  // Text the board cannot store belongs to the board and slot it was typed for. Focusing the other board does not move
  // it, and nothing is written to the inactive board. The delayed picker/creation race itself is a component proof in
  // packages/editor-ui/test/board-objects-view.test.ts, because this host's picker is modal and cannot change focus.
  await focusView(second);
  await inspector().getByLabel("X pixel (bottom-centre)", { exact: true }).fill("2.5");
  await focusView(first);
  await expect(header()).toHaveAttribute("title", JOURNEY_BOARD);
  expect(await read(page, JOURNEY_BOARD)).toEqual(originalBytes);
  await focusView(second);
  await expect(inspector().getByLabel("X pixel (bottom-centre)", { exact: true })).toHaveValue("2.5");
  await inspector().getByRole("button", { name: "Discard unapplied text", exact: true }).click();
  await page.locator('[data-command="browser.closeSplitView"]').click();
  await expect(page.locator(".tkr-editor-pane:not([hidden]) .tkr-board")).toHaveCount(1);

  // N2, version-gated settings: the core reader refuses the pre-vector minor 2/3 layout before any editor opens, so
  // this host cannot show the gate. The gate and its refusal sentence are proved in
  // packages/editor-model/test/board-settings.test.ts and packages/editor-ui/test/board-properties-view.test.ts.
  expect(errors).toEqual([]);
});

test("the real board test saves first, names a refused save, launches a fixed snapshot and keeps normal Run distinct", async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(12_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await installProject(page);

  const pane = () => page.locator(".tkr-editor-pane:not([hidden])");
  const board = () => pane().locator(".tkr-board");
  const inspector = () => page.locator(".tkr-board-inspector:visible");
  const documentTabs = () => page.getByRole("tablist", { name: "Open documents" });
  const documentTab = (path: string) => documentTabs().getByRole("tab", {
    name: new RegExp(`^${path.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:, unsaved changes)?$`),
  });
  const openFile = async (path: string): Promise<void> => {
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const tab = documentTab(path);
    if (await tab.count()) await tab.first().click();
    else {
      for (const folder of path.split("/").slice(0, -1)) {
        const row = page.getByRole("treeitem", { name: new RegExp(`^${folder}, folder`) });
        if (await row.getAttribute("aria-expanded") !== "true") await row.dblclick();
      }
      await page.getByRole("treeitem", { name: new RegExp(`^${path.split("/").at(-1)!.replaceAll(".", "\\.")},`) }).dblclick();
    }
    await expect(documentTab(path)).toHaveAttribute("aria-selected", "true");
  };
  const run = () => page.getByRole("group", { name: "Run", exact: true });
  const snapshot = () => page.locator(".tkr-run-current .tkr-run-snapshot");
  const player = async (): Promise<Frame> => {
    let found: Frame | undefined;
    await expect.poll(async () => {
      for (const frame of page.frames()) {
        if (await frame.locator("#screen").count().catch(() => 0) > 0
          && await frame.evaluate(() => Reflect.get(window, "__session") !== undefined).catch(() => false)) {
          found = frame;
          return true;
        }
      }
      return false;
    }, { timeout: 30_000 }).toBe(true);
    if (found === undefined) throw new Error("The board test player frame was not found");
    return found;
  };
  const describe = async () => snapshot().evaluate((element) => {
    const field = (label: string): Element => {
      const value = [...element.querySelectorAll("dt")].find((entry) => entry.textContent === label)?.nextElementSibling;
      if (value?.tagName !== "DD") throw new Error(`The displayed run snapshot has no ${label} field`);
      return value;
    };
    const optionalField = (label: string): string =>
      [...element.querySelectorAll("dt")].find((entry) => entry.textContent === label)?.nextElementSibling?.textContent ?? "";
    const targets = [...element.querySelectorAll("dt")].filter((entry) => entry.textContent?.includes("journey.brd"))
      .map((entry) => (entry.nextElementSibling as HTMLElement | null)?.getAttribute("title") ?? "");
    return {
      launch: field("Launch").textContent ?? "",
      boardHash: targets[0] ?? "",
      manifest: field("Other files").getAttribute("title") ?? "",
      party: optionalField("Party"),
      seed: optionalField("Seed"),
    };
  });

  // Stop, and require the player to go. CI has seen it stay (#5416), so that failure says what the click reached and
  // what the page shows. The listeners only record.
  const stopRun = async (): Promise<void> => {
    await page.evaluate(() => {
      const events: string[] = [];
      Reflect.set(window, "__tkrStopEvents", events);
      const record = (event: Event): void => {
        const hit = event.target instanceof Element ? event.target.closest("button, select, [role=tab]") ?? event.target : null;
        const name = hit?.getAttribute("data-command") ?? hit?.getAttribute("aria-label") ?? hit?.className;
        const { clientX, clientY } = event as MouseEvent;
        events.push(`${event.type} ${hit?.tagName}[${String(name)}] @${clientX},${clientY}`);
      };
      for (const type of ["pointerdown", "mouseup", "click"]) document.addEventListener(type, record, true);
    });
    await run().getByRole("button", { name: "Stop", exact: true }).click();
    try {
      await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
    } catch (error) {
      const seen = await page.evaluate(() => ({
        events: Reflect.get(window, "__tkrStopEvents") as string[],
        runControl: [...document.querySelectorAll(".tkr-run-control > :not(.tkr-picker-overlay)")].map((part) => part.textContent),
        stopBox: document.querySelector(".tkr-run-control .tkr-run-stop")?.getBoundingClientRect().toJSON() ?? null,
        dialogs: [...document.querySelectorAll('[role="dialog"]')].map((dialog) => dialog.getAttribute("aria-label") ?? dialog.className),
        runStatus: document.querySelector(".tkr-run-pane-status")?.textContent?.slice(0, 300) ?? null,
      })).catch((failure: unknown) => ({ unavailable: String(failure) }));
      throw new Error(`The player stayed after Stop: ${JSON.stringify({ ...seen, pageErrors: errors })}\n${String(error)}`);
    }
  };

  await openFile(JOURNEY_BOARD);
  await expect(board()).toBeVisible();

  // D8.1/D8.3: an explicit valid party, start position and seed are recorded in the snapshot.
  await run().getByRole("button", { name: "New run setup", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New run setup", exact: true });
  await form.getByRole("tab", { name: "Test board", exact: true }).click();
  await form.getByRole("combobox", { name: "Board", exact: true }).selectOption(JOURNEY_BOARD);
  await form.getByRole("listbox", { name: "Party", exact: true }).selectOption(PARTY);
  await form.getByRole("spinbutton", { name: "Column", exact: true }).fill("2");
  await form.getByRole("spinbutton", { name: "Row", exact: true }).fill("3");
  await form.getByRole("spinbutton", { name: "Layer", exact: true }).fill("1");
  await form.getByRole("spinbutton", { name: "Seed", exact: true }).fill("23");
  await form.getByRole("textbox", { name: "Setup name", exact: true }).fill("Journey board test");
  await form.getByRole("button", { name: "Save and run", exact: true }).click();
  await expect(form).toHaveCount(0);
  const session = await player();
  await expect(session.locator("#screen")).toBeVisible();
  const first = await describe();
  expect(first.launch).toBe(`Board test at ${JOURNEY_BOARD} (2, 3, layer 1)`);
  expect(first.party).toContain(PARTY);
  expect(first.seed).toBe("23");
  expect(first.boardHash).toMatch(/^[0-9a-f]{64}$/);
  // The chosen run position is not written into the board's own start marker.
  expect(isBoard(await read(page, JOURNEY_BOARD)).properties.start).toEqual({ x: 2, y: 2, layer: 1 });
  // The real player advances its public tick.
  const firstTick = await session.locator("#screen").evaluate(() => (Reflect.get(window, "__session") as { tick?: () => number } | undefined)?.tick?.() ?? null);
  expect(firstTick).not.toBeNull();
  await expect.poll(() => session.locator("#screen").evaluate(() => {
    const live = Reflect.get(window, "__session") as { tick?: () => number } | undefined;
    return live?.tick?.() ?? null;
  }), { timeout: 15_000 }).toBeGreaterThan(firstTick!);

  // D8.4: authoring changes while the run is live do not mutate its recorded snapshot; a new run is a new snapshot.
  await documentTab(JOURNEY_BOARD).click();
  await inspector().locator("summary", { hasText: "Board settings" }).click();
  await inspector().getByLabel("Ambient RGB Red", { exact: true }).fill("41");
  await page.keyboard.press("Tab");
  await expectUnsaved(page);
  expect(await describe()).toEqual(first);
  await stopRun();

  // D8.2: a refused save stops the new run and names the document; the failed launch attaches no player.
  await page.evaluate(() => Reflect.set(window, "__tkrFailSaveName", "journey.brd"));
  await run().getByRole("combobox", { name: "Run setup", exact: true }).selectOption({ label: "Journey board test" });
  await run().getByRole("button", { name: "Run", exact: true }).click();
  await expect(run().getByRole("alert")).toContainText(`${JOURNEY_BOARD} could not be saved`);
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
  await page.evaluate(() => Reflect.deleteProperty(window, "__tkrFailSaveName"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expectSaved(page);

  // The next run saves first and records the changed bytes as a new snapshot.
  await run().getByRole("button", { name: "Run", exact: true }).click();
  await player();
  const second = await describe();
  expect(second.boardHash).not.toBe(first.boardHash);
  expect(second.manifest).not.toBe(first.manifest);
  expect(second.launch).toBe(first.launch);

  // The three launches stay distinct: normal Run still starts the game from its start-up, not the board test position.
  await stopRun();
  await run().getByRole("combobox", { name: "Run setup", exact: true }).selectOption({ label: "Game start-up" });
  await run().getByRole("button", { name: "Run", exact: true }).click();
  await player();
  expect((await describe()).launch).toBe("Game from its start-up");
  await stopRun();

  expect(errors).toEqual([]);
});

// G7 note: the fixture uses the shipped example game plus authored files only; no legacy source was opened.
void JOURNEY_EXIT_SOURCE;
