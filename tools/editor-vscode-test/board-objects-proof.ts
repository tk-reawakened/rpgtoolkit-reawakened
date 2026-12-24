import { expectDocument, type ExpectDocument } from "./document-state-proof.ts";
import { readFileSync } from "node:fs";
import { BinaryReader, readAnimation, readBoard, readItem, writeAnimation, writeBoard, writeItem } from "@tk-reawakened/core";
import { boardToScreen, buildNewBoard, clampViewport } from "@tk-reawakened/editor-model";
import type { expect as playwrightExpect, Locator, Page } from "@playwright/test";

export const OBJECTS_BOARD = "Game/Example/Boards/objects-proof.brd";
export const OBJECTS_PROGRAM = "Game/Example/Prg/objects-link.prg";
export const OBJECTS_ITEM = "Game/Example/Item/objects-chest.itm";
export const OBJECTS_ITEM_NAME = "Object proof item";
const RED = [200, 10, 20] as const;

export async function openObjectStorage(inspector: Locator): Promise<void> {
  const summary = inspector.getByText("Object storage", { exact: true });
  if (!await summary.evaluate((element) => element.closest("details")?.open === true)) await summary.click();
}

/** Small authored fixtures; no game or legacy source is copied. */
export function boardObjectsProofFiles(): readonly { readonly path: string; readonly bytes: Uint8Array }[] {
  const built = buildNewBoard({ name: "objects-proof", coordSystem: "2d", pixelCoordinates: false, width: 8, height: 8, layers: 2, backgroundImage: "", template: null });
  if (!built.ok) throw new Error(built.message);
  const parsed = readBoard(new BinaryReader(built.bytes));
  const item = readItem(new BinaryReader(new Uint8Array(readFileSync(new URL("../../docs/spec/examples/versions/item/item_minor7.itm", import.meta.url)))));
  const animation = readAnimation(new BinaryReader(new Uint8Array(readFileSync(new URL("../../docs/spec/examples/versions/animation/animation_minor3.anm", import.meta.url)))));
  if (!parsed.ok || !item.ok || !animation.ok) throw new Error("The authored format examples could not be read");
  const points = [{ x: 64, y: 64 }, { x: 128, y: 64 }, { x: 128, y: 128 }, { x: 64, y: 128 }];
  const condition = { initialVar: "", initialValue: "", finalVar: "", finalValue: "", activate: 0, activationType: 0 };
  const vector = { points, attributes: 8, closed: -1, layer: 1, type: 1, handle: "object-vector" };
  const program = { ...condition, program: "objects-link.prg", graphic: "reserved-graphic", repeatDistance: 0, layer: 1, points, closed: -1, handle: "object-program" };
  const sprite = { ...condition, itemFile: "objects-chest.itm", activationPrg: "", multitaskPrg: "", loadingVar: "", loadingValue: "", x: 176, y: 191, layer: 1, reserved: -1 };
  const image = { file: "objects.bmp", left: 32, top: 160, layer: 1, drawType: 0, transparent: { r: 255, g: 0, b: 255 }, reserved: 75 };
  const board = writeBoard({ ...parsed.value,
    vectors: [{ ...vector, points: [], type: 4, closed: 1, handle: "unused legacy slot" }, vector, {
      ...vector, points: [{ x: 160, y: 64 }, { x: 224, y: 64 }], type: 0, closed: 0, handle: "untyped",
    }],
    programs: [{ ...program, program: "", points: [] }, program],
    sprites: [{ ...sprite, itemFile: "", x: 16, y: 31 }, sprite],
    properties: { ...parsed.value.properties, start: { x: 208, y: 47, layer: 1 } },
    images: [{ ...image, file: "", left: 0, top: 0 }, image], residue: new Uint8Array([231, 19, 87]),
  });
  const writtenItem = writeItem({ ...item.value, name: OBJECTS_ITEM_NAME, idleAnimations: ["objects-rest.anm", ...Array(7).fill("")] });
  const writtenAnimation = writeAnimation({ ...animation.value, width: 96, height: 32, frames: animation.value.frames.map((frame, index) => ({ ...frame, image: index === 0 ? "objects.bmp" : "", transparent: image.transparent })) });
  if (!board.ok || !writtenItem.ok || !writtenAnimation.ok) throw new Error("The authored object fixtures could not be written");
  const pixels = new Uint8Array(32 * 32 * 3);
  for (let at = 0; at < pixels.length; at += 3) pixels.set([RED[2], RED[1], RED[0]], at);
  const picture = new Uint8Array(54 + pixels.length);
  const header = new DataView(picture.buffer);
  picture.set([0x42, 0x4d]); header.setUint32(2, picture.length, true); header.setUint32(10, 54, true); header.setUint32(14, 40, true);
  header.setInt32(18, 32, true); header.setInt32(22, 32, true); header.setUint16(26, 1, true); header.setUint16(28, 24, true); header.setUint32(34, pixels.length, true);
  picture.set(pixels, 54);
  return [
    { path: OBJECTS_BOARD, bytes: board.value }, { path: OBJECTS_ITEM, bytes: writtenItem.value },
    { path: "Game/Example/Misc/objects-rest.anm", bytes: writtenAnimation.value },
    { path: "Game/Example/Bitmap/objects.bmp", bytes: picture },
    { path: OBJECTS_PROGRAM, bytes: new TextEncoder().encode('// OBJECT REGION SOURCE\nend()\n') },
  ];
}

export interface BoardObjectsProofHost {
  readonly page: Page;
  openBoard(path: string): Promise<Locator>;
  reopenBoard(path: string): Promise<Locator>;
  inspector(): Locator;
  save(editor: Locator): Promise<void>;
  readonly expectDocument?: ExpectDocument;
  undo(editor: Locator): Promise<void>;
  redo(editor: Locator): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  chooseAsset(reference: string): Promise<void>;
  expectProgram(path: string, text: string): Promise<void>;
  expectItem(path: string, name: string): Promise<void>;
  returnToBoard(): Promise<Locator>;
  settle(): Promise<void>;
  setGuidePreferences(values: Readonly<Record<string, string | boolean>>): Promise<void>;
}

/** Identical creator actions exercise the browser and packaged native custom editor. */
export async function runBoardObjectsProof(host: BoardObjectsProofHost, expect: typeof playwrightExpect): Promise<void> {
  let editor = await host.openBoard(OBJECTS_BOARD);
  const decode = async () => {
    const parsed = readBoard(new BinaryReader(await host.read(OBJECTS_BOARD)));
    if (!parsed.ok) throw new Error(parsed.error.message);
    return parsed.value;
  };
  const before = await decode();
  const definitionBefore = await host.read(OBJECTS_ITEM);
  const inspector = () => host.inspector().locator(".tkr-board-objects:visible");
  const mode = async (value: string) => {
    await editor.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
    await editor.locator(`[role="menuitemradio"][data-board-mode="${value}"]`).click();
    await host.settle();
  };
  const slot = async (value: number | "") => {
    await openObjectStorage(inspector());
    await inspector().getByLabel("Stored slot", { exact: true }).selectOption(String(value));
    await host.settle();
  };
  /** Leaving a field puts its text on the board, as one undo step for each field. */
  const leave = async () => { await host.page.keyboard.press("Tab"); await host.settle(); };
  const times = async (count: number, step: () => Promise<void>) => { for (let done = 0; done < count; done += 1) { await step(); await host.settle(); } };
  const canvas = () => editor.locator("canvas.tkr-board-canvas");
  // The board view is as large as the box the editor gives it and scrolls when the board is larger. At 100% a scroll
  // position is the board pixel at the view's corner, so the scroll box says which part of the board is shown.
  const canvasViewport = async () => {
    const view = await canvas().evaluate((element) => {
      const target = element as HTMLCanvasElement;
      const box = target.parentElement!;
      return { width: target.width, height: target.height, x: box.scrollLeft, y: box.scrollTop };
    });
    return clampViewport({ sizeX: 8, sizeY: 8, coordType: 0 }, { zoomIndex: 2, ...view });
  };
  /** Where board pixels are on the page; with `reveal`, the view is first scrolled, as a user would, to show that point. */
  const canvasCoordinates = async (reveal?: { readonly x: number; readonly y: number }) => {
    const surface = canvas(); await surface.scrollIntoViewIfNeeded();
    if (reveal !== undefined) {
      await surface.evaluate(async (element, point) => {
        const target = element as HTMLCanvasElement;
        const box = target.parentElement!;
        box.scrollLeft = Math.max(0, point.x - target.width / 2);
        box.scrollTop = Math.max(0, point.y - target.height / 2);
        // The scroll event moves the viewport, and the canvas redraws on the next frames.
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      }, reveal);
      await host.settle();
    }
    const viewport = await canvasViewport();
    const bounds = await surface.boundingBox(); if (bounds === null) throw new Error("The board canvas is not visible");
    const scaleX = bounds.width / viewport.width;
    const scaleY = bounds.height / viewport.height;
    return (x: number, y: number) => {
      const point = boardToScreen(viewport, x, y);
      return { x: bounds.x + point.x * scaleX, y: bounds.y + point.y * scaleY };
    };
  };
  const dragAndUndo = async (kind: "vectors" | "programs" | "sprites" | "images", x: number, y: number, storedDelta: { readonly x: number; readonly y: number }) => {
    const original = await decode();
    const persisted = await host.read(OBJECTS_BOARD);
    const record = original[kind][1]!;
    const moved = "points" in record
      ? { ...record, points: record.points.map((point) => ({ x: point.x + storedDelta.x, y: point.y + storedDelta.y })) }
      : "itemFile" in record ? { ...record, x: record.x + storedDelta.x, y: record.y + storedDelta.y }
        : { ...record, left: record.left + storedDelta.x, top: record.top + storedDelta.y };
    await editor.locator('[data-tool="select"]').click();
    await slot("");
    await host.settle();
    const coordinates = await canvasCoordinates();
    const from = coordinates(x, y), to = coordinates(x + 32, y + 32);
    await host.page.mouse.move(from.x, from.y); await host.page.mouse.down();
    await host.page.mouse.move(to.x, to.y, { steps: 4 }); await host.page.mouse.up(); await host.settle();
    await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
    await host.save(editor);
    await expect.poll(async () => (await decode())[kind]).toEqual(original[kind].map((value, index) => index === 1 ? moved : value));
    await host.undo(editor); await host.settle(); await host.save(editor);
    expect(await host.read(OBJECTS_BOARD)).toEqual(persisted);
  };
  await expect.poll(async () => canvas().evaluate((element) => {
    const surface = element as HTMLCanvasElement;
    const rgba = surface.getContext("2d")!.getImageData(0, 0, surface.width, surface.height).data;
    for (let at = 0; at < rgba.length; at += 4) if (rgba[at] === 200 && rgba[at + 1] === 10 && rgba[at + 2] === 20 && rgba[at + 3] === 255) return true;
    return false;
  }), { timeout: 15_000 }).toBe(true);

  // Watch the live canvas, not the settings controls. Integer-coordinate guide strokes are antialiased, so compare
  // pixels in the edited regions and keep a separate, non-overlapping typed stroke as an invariant.
  const viewport = await canvasViewport();
  const patch = (x: number, y: number, width = 3, height = 3): Promise<number[]> => {
    const screen = boardToScreen(viewport, x, y);
    return canvas().evaluate((element, region) =>
      [...(element as HTMLCanvasElement).getContext("2d")!.getImageData(...region).data], [screen.x, screen.y, width, height] as const);
  };
  await mode("vectors"); await slot("");
  // The region filters are items of the board's Overlays menu since #2978.
  await editor.locator(".tkr-board-overlays > button").click();
  await editor.getByRole("menuitemcheckbox", { name: "Program regions", exact: true }).click();
  await expect(editor.getByRole("menuitemcheckbox", { name: "Program regions", exact: true })).toHaveAttribute("aria-checked", "false");
  await editor.page().keyboard.press("Escape");
  await expect.poll(async () => {
    const [r, g, b] = await patch(91, 63, 1, 1);
    return r! > 150 && r === g && g === b;
  }).toBe(true);
  const oldVector = await patch(186, 63);
  const solid = await patch(91, 63);
  const unnumbered = await patch(166, 47, 9, 13);
  const originalBytes = await host.read(OBJECTS_BOARD);
  await host.setGuidePreferences({
    "board.showVectorPointIndices": true,
    "board.objectColor.vector": "#19d83b",
    "board.objectColor.program": "#b54427",
    "board.objectColor.item": "#dd65a4",
    "board.objectColor.sprite": "#26d9bb",
    "board.startLocationDisplay": "every",
  });
  await expect.poll(() => patch(186, 63)).not.toEqual(oldVector);
  await expect.poll(() => patch(166, 47, 9, 13)).not.toEqual(unnumbered);
  expect(await patch(91, 63)).toEqual(solid);
  const cross = await patch(207, 48, 1, 1);
  expect(cross).toEqual([38, 217, 187, 255]);
  await slot(1);
  expect(await patch(91, 64, 1, 1)).toEqual([0, 183, 255, 255]);
  await mode("programs"); await slot("");
  await editor.locator(".tkr-board-overlays > button").click();
  await editor.getByRole("menuitemcheckbox", { name: "Program regions", exact: true }).click();
  await expect(editor.getByRole("menuitemcheckbox", { name: "Program regions", exact: true })).toHaveAttribute("aria-checked", "true");
  await editor.page().keyboard.press("Escape");
  await expect.poll(async () => {
    const [r, g] = await patch(91, 63, 1, 1);
    return r! > 120 && g! < 150;
  }).toBe(true);
  await mode("sprites"); await slot("");
  await expect.poll(async () => {
    const [r, , b] = await patch(128, 169, 1, 1);
    return r! > 150 && b! > 75;
  }).toBe(true);
  await expectDocument(host, editor, "All changes saved", expect);
  const undo = editor.locator(".tkr-board-undo");
  if (await undo.count() > 0) await expect(undo).toBeDisabled();
  else {
    await host.undo(editor);
    await host.settle();
    await expectDocument(host, editor, "All changes saved", expect);
  }
  expect(await host.read(OBJECTS_BOARD)).toEqual(originalBytes);

  await mode("vectors"); await slot(1);
  await inspector().getByLabel("Handle", { exact: true }).fill("pending vector handle");
  await mode("tiles"); await mode("vectors"); await slot(1);
  await expect(inspector().getByLabel("Handle", { exact: true })).toHaveValue("pending vector handle");
  await inspector().getByText("Vertices (board pixels)", { exact: true }).click();
  await inspector().getByLabel("Point 1 X", { exact: true }).fill("72"); await leave();
  await times(2, () => host.undo(editor));
  await expect(inspector().getByLabel("Handle", { exact: true })).toHaveValue("object-vector");
  await times(2, () => host.redo(editor));
  await expect(inspector().getByLabel("Handle", { exact: true })).toHaveValue("pending vector handle");
  await host.save(editor);
  await expect.poll(async () => (await decode()).vectors[1]?.points[0]?.x).toBe(72);

  const saved = await host.read(OBJECTS_BOARD);
  await openObjectStorage(inspector());
  const removeSlot = inspector().getByRole("button", { name: "Remove slot", exact: true });
  await removeSlot.press("Enter");
  const dialog = host.inspector().getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(removeSlot).toBeFocused();
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  expect(await host.read(OBJECTS_BOARD)).toEqual(saved);
  // The off-grid first vertex 72 moves toward 104, snaps to 96, and translates every vertex by 24.
  await dragAndUndo("vectors", 96, 96, { x: 24, y: 32 });

  await mode("programs"); await slot(1);
  await inspector().getByLabel("Repeat distance (pixels)", { exact: true }).fill("24"); await leave();
  await host.save(editor);
  await dragAndUndo("programs", 96, 96, { x: 32, y: 32 });
  await inspector().getByRole("button", { name: "Open program", exact: true }).click();
  await host.expectProgram(OBJECTS_PROGRAM, "OBJECT REGION SOURCE"); editor = await host.returnToBoard();
  await expect(editor.locator(".tkr-board-mode-current")).toHaveAttribute("data-board-mode-current", "programs");
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await mode("sprites");
  await editor.locator('[data-tool="select"]').click();
  await slot("");
  // The 96px frame extends beyond the generic 32px fallback and its 16px pick tolerance.
  // Picking its visible left edge proves real host bounds and raw slot identity survive the bridge.
  const spritePoint = (await canvasCoordinates())(132, 176);
  await host.page.mouse.click(spritePoint.x, spritePoint.y); await host.settle();
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await dragAndUndo("sprites", 176, 176, { x: 32, y: 32 });
  await inspector().getByLabel("Item definition", { exact: true }).fill("");
  await inspector().getByRole("button", { name: "Choose item", exact: true }).click();
  await host.chooseAsset("objects-chest.itm");
  await expect(inspector().getByLabel("Item definition", { exact: true })).toHaveValue("objects-chest.itm");
  await inspector().getByLabel("Activation program override", { exact: true }).fill("objects-link.prg"); await leave();
  await inspector().getByRole("button", { name: "Open item", exact: true }).click();
  await host.expectItem(OBJECTS_ITEM, OBJECTS_ITEM_NAME); editor = await host.returnToBoard();
  await expect(editor.locator(".tkr-board-mode-current")).toHaveAttribute("data-board-mode-current", "sprites");
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await mode("images"); await slot(1);
  await inspector().getByRole("button", { name: "Pick colour from canvas", exact: true }).click();
  const colourPoint = (await canvasCoordinates())(176, 176);
  await host.page.mouse.click(colourPoint.x, colourPoint.y); await host.settle();
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("1");
  await expect(inspector().getByLabel("R", { exact: true })).toHaveValue("200");
  await expect(inspector().getByLabel("G", { exact: true })).toHaveValue("10");
  await expect(inspector().getByLabel("B", { exact: true })).toHaveValue("20");
  await inspector().getByLabel("Left (pixels)", { exact: true }).fill("48");
  await inspector().getByLabel("R", { exact: true }).fill("17"); await leave();
  // The picked colour, Left and R are three edits.
  await times(3, () => host.undo(editor)); await host.save(editor);
  await expect.poll(async () => (await decode()).images[1]).toEqual(before.images[1]);
  await times(3, () => host.redo(editor)); await host.save(editor);
  await expect.poll(async () => (await decode()).images[1]?.left).toBe(48);
  // The off-grid image origin 48 moves toward the midpoint 80, whose increasing-coordinate tie is 96.
  await dragAndUndo("images", 64, 176, { x: 48, y: 32 });
  let result = await decode();
  expect(result.programs[1]?.repeatDistance).toBe(24);
  expect(result.sprites[1]?.activationPrg).toBe("objects-link.prg");
  expect(result.images[1]?.transparent.r).toBe(17);
  expect(result.vectors[0]).toEqual(before.vectors[0]); expect(result.programs[0]).toEqual(before.programs[0]);
  expect(result.sprites[0]).toEqual(before.sprites[0]); expect(result.images[0]).toEqual(before.images[0]);
  expect(result.residue).toEqual(before.residue);
  editor = await host.reopenBoard(OBJECTS_BOARD);
  await mode("images"); await slot(1);
  await expect(inspector().getByLabel("Left (pixels)", { exact: true })).toHaveValue("48");
  await inspector().getByLabel("Image file", { exact: true }).fill(""); await leave(); await host.save(editor);
  await expect.poll(async () => (await decode()).images[1]?.file).toBe("");
  result = await decode(); expect(result.images).toHaveLength(2); expect(result.images[1]?.reserved).toBe(75);

  await mode("vectors");
  await editor.locator('[data-tool="rectangle"]').click();
  const coordinates = await canvasCoordinates();
  const from = coordinates(32, 32), to = coordinates(96, 64);
  await host.page.mouse.move(from.x, from.y); await host.page.mouse.down();
  await host.page.mouse.move(to.x, to.y, { steps: 4 }); await host.page.mouse.up(); await host.settle();
  await host.save(editor);
  await expect.poll(async () => (await decode()).vectors.length).toBe(before.vectors.length + 1);
  expect((await decode()).vectors.at(-1)?.points).toEqual([{ x: 32, y: 32 }, { x: 96, y: 32 }, { x: 96, y: 64 }, { x: 32, y: 64 }]);

  await mode("programs");
  await editor.locator('[data-tool="draw"]').click();
  const programCoordinates = await canvasCoordinates({ x: 208, y: 32 });
  for (const point of [{ x: 192, y: 32 }, { x: 224, y: 32 }]) {
    const at = programCoordinates(point.x, point.y);
    await host.page.mouse.click(at.x, at.y); await host.settle();
  }
  await canvas().press("Control+Enter"); await host.settle();
  await inspector().getByText("Inline RPGCode source", { exact: true }).click();
  await inspector().getByLabel("Inline RPGCode", { exact: true }).fill("end()"); await leave();
  await mode("sprites");
  const spriteCreation = (await canvasCoordinates())(176, 64);
  await host.page.mouse.click(spriteCreation.x, spriteCreation.y); await host.settle();
  await expect(inspector().getByLabel("X pixel (bottom-centre)", { exact: true })).toHaveValue("176");
  await expect(inspector().getByLabel("Y pixel (bottom-centre)", { exact: true })).toHaveValue("95");
  await inspector().getByLabel("Item definition", { exact: true }).fill("objects-chest.itm"); await leave();
  await mode("images");
  const imageCreation = (await canvasCoordinates())(64, 192);
  await host.page.mouse.click(imageCreation.x, imageCreation.y); await host.settle();
  await expect(inspector().getByLabel("Left (pixels)", { exact: true })).toHaveValue("64");
  await expect(inspector().getByLabel("Top (pixels)", { exact: true })).toHaveValue("192");
  await inspector().getByLabel("Image file", { exact: true }).fill("objects.bmp");
  await inspector().getByLabel("Left (pixels)", { exact: true }).fill("96");
  await inspector().getByLabel("Top (pixels)", { exact: true }).fill("192"); await leave(); await host.save(editor);
  await expect.poll(async () => (await decode()).images[2]?.top).toBe(192);
  result = await decode();
  expect(result.programs[2]?.program).toBe("end()");
  expect(result.programs[2]?.closed).toBe(0);
  expect(result.programs[2]?.points).toEqual([{ x: 192, y: 32 }, { x: 224, y: 32 }]);
  expect(result.sprites[2]?.itemFile).toBe("objects-chest.itm");
  expect(result.images[2]?.file).toBe("objects.bmp"); expect(result.images[2]?.left).toBe(96);
  expect(result.vectors[0]).toEqual(before.vectors[0]); expect(result.programs[0]).toEqual(before.programs[0]);
  expect(result.sprites[0]).toEqual(before.sprites[0]); expect(result.images[0]).toEqual(before.images[0]);
  expect(result.residue).toEqual(before.residue);
  expect(await host.read(OBJECTS_ITEM)).toEqual(definitionBefore);
  await mode("vectors"); await slot(3);
  const beforeReorder = await decode(), reorderBytes = await host.read(OBJECTS_BOARD);
  await openObjectStorage(inspector());
  await inspector().getByRole("button", { name: "Move up", exact: true }).click(); await host.settle(); await host.save(editor);
  await expect(inspector().getByLabel("Stored slot", { exact: true })).toHaveValue("2");
  expect((await decode()).vectors).toEqual([beforeReorder.vectors[0], beforeReorder.vectors[1], beforeReorder.vectors[3], beforeReorder.vectors[2]]);
  await host.undo(editor); await host.settle(); await host.save(editor);
  expect(await host.read(OBJECTS_BOARD)).toEqual(reorderBytes);
  await mode("images"); await slot(0);
  const beforeRemoval = await decode(), removalBytes = await host.read(OBJECTS_BOARD);
  await openObjectStorage(inspector());
  await inspector().getByRole("button", { name: "Remove slot", exact: true }).click();
  await inspector().getByRole("dialog").getByRole("button", { name: "Remove and renumber", exact: true }).click();
  await host.settle(); await host.save(editor);
  expect((await decode()).images).toEqual(beforeRemoval.images.slice(1));
  expect((await decode()).residue).toEqual(beforeRemoval.residue);
  await host.undo(editor); await host.settle(); await host.save(editor);
  expect(await host.read(OBJECTS_BOARD)).toEqual(removalBytes);
  editor = await host.reopenBoard(OBJECTS_BOARD);
  await mode("sprites"); await slot(2);
  await expect(inspector().getByLabel("Item definition", { exact: true })).toHaveValue("objects-chest.itm");
  await mode("programs"); await slot(2);
  await expect(inspector().getByLabel("Inline RPGCode", { exact: true })).toHaveValue("end()");
}
