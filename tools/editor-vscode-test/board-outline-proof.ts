import { expectDocument, type ExpectDocument } from "./document-state-proof.ts";
import { BinaryReader, readBoard, writeBoard } from "@tk-reawakened/core";
import { boardToScreen, buildNewBoard, clampViewport, DEFAULT_ZOOM_INDEX, type BoardShape } from "@tk-reawakened/editor-model";
import type { expect as playwrightExpect, Locator, Page } from "@playwright/test";
import { boardObjectsProofFiles, OBJECTS_BOARD } from "./board-objects-proof.ts";

export const OUTLINE_BOARD = "Game/Example/Boards/outline-proof.brd";
export const OUTLINE_PROGRAM = "Game/Example/Prg/outline-interaction.prg";
const ISOMETRIC_LAYOUTS = ["iso-stacked", "iso-rotated"] as const;
const isometricBoard = (layout: typeof ISOMETRIC_LAYOUTS[number]) => `Game/Example/Boards/outline-${layout}.brd`;
const OUTLINE_ITEM = "Game/Example/Item/objects-chest.itm";
const OUTLINE_ANIMATION = "Game/Example/Misc/objects-rest.anm";
const OUTLINE_BITMAP = "Game/Example/Bitmap/objects.bmp";

/** Authored overlap and guide fixture; shared object assets are copied as bytes, never edited in place. */
export function boardOutlineProofFiles(): readonly { readonly path: string; readonly bytes: Uint8Array }[] {
  const authored = boardObjectsProofFiles();
  const sourceBoard = authored.find((file) => file.path === OBJECTS_BOARD);
  const sourceItem = authored.find((file) => file.path === OUTLINE_ITEM);
  const sourceAnimation = authored.find((file) => file.path === OUTLINE_ANIMATION);
  const sourceBitmap = authored.find((file) => file.path === OUTLINE_BITMAP);
  if (sourceBoard === undefined || sourceItem === undefined || sourceAnimation === undefined || sourceBitmap === undefined) {
    throw new Error("The authored board-object fixture is incomplete");
  }
  const parsed = readBoard(new BinaryReader(sourceBoard.bytes));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const wall = parsed.value.vectors[1];
  const image = parsed.value.images[1];
  const sprite = parsed.value.sprites[1];
  const interaction = parsed.value.programs[1];
  if (wall === undefined || image === undefined || sprite === undefined || interaction === undefined) {
    throw new Error("The authored board-object fixture has no reusable object slots");
  }
  const points = [{ x: 64, y: 64 }, { x: 128, y: 64 }, { x: 128, y: 128 }, { x: 64, y: 128 }];
  const written = writeBoard({
    ...parsed.value,
    vectors: [
      { ...wall, points: [], type: 4, closed: 1, handle: "unused guide slot" },
      { ...wall, points: [{ x: 32, y: 80 }, { x: 160, y: 80 }], layer: 2, type: 1, closed: 0, handle: "wall guide" },
      { ...wall, points: [{ x: 32, y: 128 }, { x: 96, y: 128 }, { x: 96, y: 160 }, { x: 32, y: 160 }], layer: 1, type: 2, closed: -1, handle: "walk-behind guide" },
    ],
    programs: [
      { ...interaction, program: "", points: [] },
      { ...interaction, program: "outline-interaction.prg", points, layer: 1, closed: -1, handle: "overlapping interaction" },
    ],
    sprites: [
      { ...sprite, itemFile: "", x: 16, y: 31 },
      { ...sprite, itemFile: "objects-chest.itm", x: 64, y: 96, layer: 1 },
    ],
    images: [
      { ...image, file: "", left: 0, top: 0 },
      { ...image, file: "objects.bmp", left: 64, top: 64, layer: 1 },
    ],
  });
  if (!written.ok) throw new Error(written.error.message);
  const isometric = ISOMETRIC_LAYOUTS.map((coordSystem) => {
    const built = buildNewBoard({ name: `outline-${coordSystem}`, coordSystem, pixelCoordinates: true, width: 8, height: 8, layers: 1, backgroundImage: "", template: null });
    if (!built.ok) throw new Error(built.message);
    const iso = readBoard(new BinaryReader(built.bytes));
    if (!iso.ok) throw new Error(iso.error.message);
    const saved = writeBoard({ ...iso.value, vectors: [
      { ...wall, layer: 1, closed: 0, points: [{ x: 112, y: 68 }, { x: 168, y: 92 }, { x: 192, y: 88 }] },
    ] });
    if (!saved.ok) throw new Error(saved.error.message);
    return { path: isometricBoard(coordSystem), bytes: saved.value };
  });
  return [
    { path: OUTLINE_BOARD, bytes: written.value },
    ...isometric,
    { path: OUTLINE_ITEM, bytes: sourceItem.bytes.slice() },
    { path: OUTLINE_ANIMATION, bytes: sourceAnimation.bytes.slice() },
    { path: OUTLINE_BITMAP, bytes: sourceBitmap.bytes.slice() },
    { path: OUTLINE_PROGRAM, bytes: new TextEncoder().encode('// authored outline interaction\nend()\n') },
  ];
}

export interface BoardOutlineProofHost {
  readonly page: Page;
  openBoard(path: string): Promise<Locator>;
  inspector(): Locator;
  read(path: string): Promise<Uint8Array>;
  expectProgram(path: string): Promise<void>;
  returnToBoard(): Promise<Locator>;
  save(editor: Locator): Promise<void>;
  /** Where this host says whether the document is saved; without it, the board's own status line does. */
  readonly expectDocument?: ExpectDocument;
  undo(editor: Locator): Promise<void>;
  redo(editor: Locator): Promise<void>;
  reopenBoard(path: string): Promise<Locator>;
  settle(): Promise<void>;
}

/** Exercise the scene outline, shared selection and view-only guides through a real editor host. */
export async function runBoardOutlineProof(host: BoardOutlineProofHost, expect: typeof playwrightExpect): Promise<void> {
  let editor = await host.openBoard(OUTLINE_BOARD);
  let shape: BoardShape = { sizeX: 8, sizeY: 8, coordType: 0 };
  const canvas = () => editor.locator("canvas.tkr-board-canvas");
  const outline = () => editor.locator("details.tkr-board-outline");
  const showOutline = async () => {
    const summary = outline().getByText("Scene outline", { exact: true });
    if (!await outline().evaluate((element) => (element as HTMLDetailsElement).open)) await summary.click();
  };
  const row = (label: string) => outline().getByRole("button", { name: label, exact: true });
  const groupControl = (label: string, action: "Lock") => outline().getByRole("button", { name: `${action} ${label} edits`, exact: true });
  // Guides are switched from the board's Overlays menu since #2978; the item's checked state is the guide's.
  const guideItem = async (label: string) => {
    const opener = editor.locator(".tkr-board-overlays > button");
    if (await opener.getAttribute("aria-expanded") !== "true") await opener.click();
    return editor.getByRole("menuitemcheckbox", { name: label, exact: true });
  };
  const inspector = () => host.inspector().locator(".tkr-board-objects:visible");
  const layer = () => editor.getByLabel("Layer", { exact: true });
  const zoom = () => editor.locator(".tkr-board-zoom");
  const saved = await host.read(OUTLINE_BOARD);
  const viewport = async () => {
    const dimensions = await canvas().evaluate((element) => ({ width: (element as HTMLCanvasElement).width, height: (element as HTMLCanvasElement).height }));
    return clampViewport(shape, { x: 0, y: 0, zoomIndex: DEFAULT_ZOOM_INDEX, ...dimensions });
  };
  const point = async (x: number, y: number) => {
    await canvas().scrollIntoViewIfNeeded();
    const view = await viewport();
    const bounds = await canvas().boundingBox();
    if (bounds === null) throw new Error("The board canvas is not visible");
    const screen = boardToScreen(view, x, y);
    return { x: bounds.x + screen.x * bounds.width / view.width, y: bounds.y + screen.y * bounds.height / view.height };
  };
  const pixel = async (x: number, y: number) => canvas().evaluate((element, point) => {
    const surface = element as HTMLCanvasElement;
    return [...surface.getContext("2d")!.getImageData(point.x, point.y, 1, 1).data];
  }, boardToScreen(await viewport(), x, y));
  const selectedInk = [0, 183, 255, 255];
  const openOverlap = async () => {
    const location = await point(80, 80);
    await host.page.mouse.click(location.x, location.y);
    const dialog = editor.getByRole("dialog", { name: "Choose an object", exact: true });
    await expect(dialog).toBeVisible();
    return dialog;
  };
  const imageLabel = "objects.bmp";
  const spriteLabel = "objects-chest.itm";
  const interactionLabel = "outline-interaction.prg";
  const wallLabel = "Wall 2";
  const walkBehindLabel = "Walk-behind 3";

  await expect(outline()).toBeVisible();
  await showOutline();
  expect(await outline().getByRole("heading").allTextContents()).toEqual(["Walls", "Walk-behind", "Other geometry", "Interactions", "People and items", "Images"]);
  await expect(layer()).toHaveValue("0");
  await editor.locator(".tkr-board-layers-disclosure").getByRole("checkbox", { name: /^Layer 2\b/ }).uncheck();
  await row(wallLabel).click();
  await host.settle();
  await expect(row(wallLabel)).toHaveAttribute("aria-current", "true");
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await expect(layer()).toHaveValue("0");
  await expect(row(wallLabel)).toHaveAccessibleDescription(/Hidden layer/);
  const reveal = outline().getByRole("button", { name: "Reveal selected layer", exact: true });
  await reveal.press("Enter");
  await expect(layer()).toHaveValue("1");
  await expect(row(wallLabel)).toBeFocused();
  await groupControl("Walk-behind", "Lock").click();
  await host.settle();
  await inspector().getByLabel("Type", { exact: true }).selectOption("2");
  await expect(inspector().getByText(/This change would edit a locked guide/)).toBeVisible();
  await expectDocument(host, editor, "All changes saved", expect);
  await inspector().getByRole("button", { name: "Discard unapplied text", exact: true }).click();
  await expect(inspector().getByLabel("Type", { exact: true })).toHaveValue("1");
  await groupControl("Walk-behind", "Lock").click();
  await expect(row(wallLabel)).not.toHaveAccessibleDescription(/Hidden layer/);
  await layer().selectOption("0");
  await row(walkBehindLabel).click();
  await host.settle();
  await expect(row(walkBehindLabel)).toHaveAttribute("aria-current", "true");
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("2");
  await expect(layer()).toHaveValue("0");

  await row(imageLabel).click();
  await host.settle();
  await expect(row(imageLabel)).toHaveAttribute("aria-current", "true");
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await expect(layer()).toHaveValue("0");
  expect(await host.read(OUTLINE_BOARD)).toEqual(saved);

  const cancelled = await openOverlap();
  await expect(cancelled.getByRole("button", { name: imageLabel, exact: true })).toBeVisible();
  await expect(cancelled.getByRole("button", { name: spriteLabel, exact: true })).toBeVisible();
  await expect(cancelled.getByRole("button", { name: wallLabel, exact: true })).toHaveCount(0);
  await expect(cancelled.getByRole("button", { name: interactionLabel, exact: true })).toBeVisible();
  await cancelled.press("Escape");
  await expect(cancelled).toBeHidden();
  await expect(row(imageLabel)).toHaveAttribute("aria-current", "true");

  const choose = await openOverlap();
  await expect(choose.getByRole("button", { name: interactionLabel, exact: true })).toBeFocused();
  await host.page.keyboard.press("Tab");
  await expect(choose.getByRole("button", { name: imageLabel, exact: true })).toBeFocused();
  await host.page.keyboard.press("Tab");
  await expect(choose.getByRole("button", { name: spriteLabel, exact: true })).toBeFocused();
  await host.page.keyboard.press("Enter");
  await expect(choose).toBeHidden();
  await expect(row(spriteLabel)).toHaveAttribute("aria-current", "true");
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await expect(layer()).toHaveValue("0");
  expect(await host.read(OUTLINE_BOARD)).toEqual(saved);

  await groupControl("Interactions", "Lock").click();
  await host.settle();
  await expect(groupControl("Interactions", "Lock")).toHaveAttribute("aria-pressed", "true");
  await expect(await guideItem("Interactions")).toHaveAttribute("aria-checked", "true");
  await host.page.keyboard.press("Escape");
  await expect(row(interactionLabel)).toBeVisible();
  await row(interactionLabel).click();
  await host.settle();
  await expect(row(interactionLabel)).toHaveAttribute("aria-current", "true");
  await expect(inspector().locator("input").first()).toBeDisabled();
  await expect(inspector().locator("input:enabled")).toHaveCount(0);
  await editor.locator('[data-tool="select"]').click();
  const lockedPoint = await point(112, 112);
  await expect.poll(() => pixel(112, 64)).toEqual(selectedInk);
  await host.page.mouse.move(lockedPoint.x, lockedPoint.y);
  await host.page.mouse.down();
  await host.page.mouse.move(lockedPoint.x + 24, lockedPoint.y + 24, { steps: 2 });
  await host.page.mouse.up();
  await host.settle();
  await expect(groupControl("Interactions", "Lock")).toHaveAttribute("aria-pressed", "true");
  await expectDocument(host, editor, "All changes saved", expect);
  await expect.poll(() => pixel(112, 64)).toEqual(selectedInk);
  expect(await host.read(OUTLINE_BOARD)).toEqual(saved);

  await groupControl("Interactions", "Lock").click();
  await host.settle();
  await (await guideItem("Interactions")).click();
  await host.settle();
  await expect(await guideItem("Interactions")).toHaveAttribute("aria-checked", "false");
  await host.page.keyboard.press("Escape");
  await expect(row(interactionLabel)).toBeVisible();
  const hiddenCandidates = await openOverlap();
  await expect(hiddenCandidates.getByRole("button", { name: imageLabel, exact: true })).toBeVisible();
  await expect(hiddenCandidates.getByRole("button", { name: spriteLabel, exact: true })).toBeVisible();
  await expect(hiddenCandidates.getByRole("button", { name: interactionLabel, exact: true })).toHaveCount(0);
  await hiddenCandidates.press("Escape");
  await expect(hiddenCandidates).toBeHidden();
  expect(await host.read(OUTLINE_BOARD)).toEqual(saved);

  await groupControl("Interactions", "Lock").click();
  await host.settle();
  await row(interactionLabel).click();
  await host.settle();
  await layer().selectOption({ value: "1" });
  await expect(layer()).toHaveValue("1");
  await expect(row(interactionLabel)).toHaveAccessibleDescription(/Other layer/);
  const originalZoom = await zoom().innerText();
  await editor.locator(".tkr-board-zoom-in").click();
  await host.settle();
  await expect.poll(() => zoom().innerText()).not.toBe(originalZoom);
  const selectedZoom = await zoom().innerText();
  await inspector().getByRole("button", { name: "Open program", exact: true }).click();
  await host.expectProgram(OUTLINE_PROGRAM);
  editor = await host.returnToBoard();
  await host.settle();
  await showOutline();
  await expect(row(interactionLabel)).toHaveAttribute("aria-current", "true");
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await expect(layer()).toHaveValue("1");
  await expect(zoom()).toHaveText(selectedZoom);
  await expect(groupControl("Interactions", "Lock")).toHaveAttribute("aria-pressed", "true");
  await expect(await guideItem("Interactions")).toHaveAttribute("aria-checked", "false");
  await host.page.keyboard.press("Escape");
  await expectDocument(host, editor, "All changes saved", expect);
  expect(await host.read(OUTLINE_BOARD)).toEqual(saved);

  // Prove the same exact inspector edit, canvas redraw and persisted record on both shape/layout combinations.
  const vertexRoundTrip = async (path: string, label: string, slot: number, newX: number) => {
    const before = await host.read(path);
    const original = readBoard(new BinaryReader(before));
    if (!original.ok) throw new Error(original.error.message);
    const vector = original.value.vectors[slot];
    const vertex = vector?.points[0];
    if (vector === undefined || vertex === undefined) throw new Error(`The authored ${label} is missing`);
    shape = original.value;
    const text = () => inspector().getByLabel("Point 1 X", { exact: true });
    const showVertices = async () => {
      const summary = inspector().getByText("Vertices (board pixels)", { exact: true });
      if (!await summary.evaluate((element) => element.closest("details")?.open === true)) await summary.click();
    };
    const selectShape = async () => {
      await showOutline();
      await row(label).click();
      await host.settle();
      await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue(String(slot));
    };
    const oldPixel = () => pixel(vertex.x - 2, vertex.y + 2);
    const newPixel = () => pixel(newX - 2, vertex.y + 2);
    await selectShape();
    await expect.poll(oldPixel).toEqual(selectedInk);
    await showVertices();
    await text().fill(String(newX));
    await text().press("Tab");
    await expectDocument(host, editor, "Unsaved changes", expect);
    await expect.poll(newPixel).toEqual(selectedInk);
    await expect.poll(oldPixel).not.toEqual(selectedInk);
    await host.save(editor);
    const updated = await host.read(path);
    const decoded = readBoard(new BinaryReader(updated));
    if (!decoded.ok) throw new Error(decoded.error.message);
    expect(decoded.value.vectors).toEqual(original.value.vectors.map((record, index) => slot === index
      ? { ...record, points: record.points.map((point, at) => at === 0 ? { x: newX, y: point.y } : point) }
      : record));
    expect(decoded.value.programs).toEqual(original.value.programs);
    await host.undo(editor);
    await expect.poll(oldPixel).toEqual(selectedInk);
    await host.save(editor);
    await expect.poll(() => host.read(path)).toEqual(before);
    await host.redo(editor);
    await expect.poll(newPixel).toEqual(selectedInk);
    await host.save(editor);
    await expect.poll(() => host.read(path)).toEqual(updated);
    editor = await host.reopenBoard(path);
    await selectShape();
    await showVertices();
    await expect(text()).toHaveValue(String(newX));
    await expect.poll(newPixel).toEqual(selectedInk);
  };
  await layer().selectOption({ value: "0" });
  await editor.locator(".tkr-board-zoom-out").click();
  await expect(zoom()).toHaveText(originalZoom);
  await vertexRoundTrip(OUTLINE_BOARD, walkBehindLabel, 2, 38);
  for (const layout of ISOMETRIC_LAYOUTS) {
    const path = isometricBoard(layout);
    editor = await host.openBoard(path);
    await vertexRoundTrip(path, "Wall 1", 0, 118);
  }
  await host.openBoard(OUTLINE_BOARD);
}

/** The same shared revision reaches both panes, but their local outlines and reference return stay independent. */
export async function runSplitBoardOutlineProof(host: {
  readonly first: Locator;
  readonly second: Locator;
  focus(view: Locator): Promise<Locator>;
  save(view: Locator): Promise<void>;
  readonly expectDocument?: ExpectDocument;
  read(path: string): Promise<Uint8Array>;
  expectProgram(path: string): Promise<void>;
  returnToSecond(): Promise<readonly [Locator, Locator]>;
  revealFromPalette?(button: Locator): Promise<void>;
}, expect: typeof playwrightExpect): Promise<void> {
  const show = async (view: Locator) => {
    const outline = view.locator("details.tkr-board-outline");
    if (!await outline.evaluate((element) => (element as HTMLDetailsElement).open)) {
      await outline.getByText("Scene outline", { exact: true }).click();
    }
    return outline;
  };
  const first = await show(host.first);
  const second = await show(host.second);
  const locks = (outline: Locator) => outline.getByRole("button", { name: "Lock Walls edits", exact: true });
  // Guides are switched from the board's Overlays menu since #2978; the menu shows each kind's state.
  const guides = async (outline: Locator): Promise<Locator> => {
    const board = outline.locator("xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' tkr-board ')][1]");
    const opener = board.locator(".tkr-board-overlays > button");
    if (await opener.getAttribute("aria-expanded") !== "true") await opener.click();
    return board.getByRole("menuitemcheckbox", { name: "Interactions", exact: true });
  };
  const program = (outline: Locator) => outline.getByRole("button", { name: "outline-interaction.prg", exact: true });
  if (await locks(second).getAttribute("aria-pressed") === "false") await locks(second).click();
  await (await guides(second)).click();
  await second.page().keyboard.press("Escape");
  await program(second).click();
  await expect(locks(first)).toHaveAttribute("aria-pressed", "false");
  await expect(await guides(first)).toHaveAttribute("aria-checked", "true");
  await first.page().keyboard.press("Escape");

  const wall = first.getByRole("button", { name: "Wall 2", exact: true });
  await wall.click();
  if (host.revealFromPalette !== undefined) {
    await host.revealFromPalette(first.getByRole("button", { name: "Reveal selected layer", exact: true }));
    await expect(wall).toBeFocused();
  }
  const leftShelf = await host.focus(host.first);
  await expect(leftShelf.getByLabel("Type", { exact: true })).toHaveValue("1");
  const changed = "edited from the unlocked sibling";
  await leftShelf.getByLabel("Handle", { exact: true }).fill(changed);
  await leftShelf.getByLabel("Handle", { exact: true }).press("Tab");
  await expectDocument(host, host.second, "Unsaved changes", expect);
  await host.save(host.first);
  await expect.poll(async () => {
    const board = readBoard(new BinaryReader(await host.read(OUTLINE_BOARD)));
    return board.ok ? board.value.vectors[1]?.handle : null;
  }).toBe(changed);
  const saved = await host.read(OUTLINE_BOARD);
  await expect(program(second)).toHaveAttribute("aria-current", "true");
  await expect(locks(second)).toHaveAttribute("aria-pressed", "true");
  const rightShelf = await host.focus(host.second);
  await rightShelf.getByRole("button", { name: "Open program", exact: true }).click();
  await host.expectProgram(OUTLINE_PROGRAM);
  const [left, right] = await host.returnToSecond();
  const restoredLeft = await show(left), restoredRight = await show(right);
  await expect(program(restoredRight)).toHaveAttribute("aria-current", "true");
  await expect(locks(restoredRight)).toHaveAttribute("aria-pressed", "true");
  await expect(await guides(restoredRight)).toHaveAttribute("aria-checked", "false");
  await restoredRight.page().keyboard.press("Escape");
  await expect(locks(restoredLeft)).toHaveAttribute("aria-pressed", "false");
  await expect(await guides(restoredLeft)).toHaveAttribute("aria-checked", "true");
  await restoredLeft.page().keyboard.press("Escape");
  expect(await host.read(OUTLINE_BOARD)).toEqual(saved);
}
