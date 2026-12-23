import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { BinaryReader, readBoard, writeBoard } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import {
  BOARD_GUIDE_GROUPS, boardObjectGuide, boardObjectLabel, boardToScreen, buildNewBoard,
  createBoardDocument, createBoardEditor, createDocumentIdentity, DEFAULT_EDITOR_PREFERENCES, lockedBoardGuideEdit,
  type BoardCoordSystem, type BoardObjectKind, type Modifiers, type Pixel,
} from "../src/index.ts";
import { defaultBoardObject } from "../src/board-object-tools.ts";

function rig(
  coordSystem: BoardCoordSystem = "2d",
  initialBytes?: Uint8Array,
  objectBounds?: (kind: BoardObjectKind, index: number) => { readonly left: number; readonly top: number; readonly width: number; readonly height: number } | null,
  withClipboard = false,
) {
  const built = initialBytes === undefined
    ? buildNewBoard({ name: "objects", coordSystem, pixelCoordinates: false, width: 8, height: 8, layers: 2, backgroundImage: "", template: null })
    : { ok: true as const, bytes: initialBytes };
  ok(built.ok);
  const host = createMemoryPlatformServices({ files: { "Boards/objects.brd": built.bytes }, capabilities: withClipboard ? ["clipboard"] : [] });
  const opened = createBoardDocument(host.fs, createDocumentIdentity("memory-project", "Boards/objects.brd"), built.bytes);
  ok(opened.ok);
  const doc = opened.document;
  const editor = createBoardEditor({ board: () => doc.getSnapshot(), apply: (command) => doc.apply(command),
    brush: () => null, pickTile: () => false, preferences: () => DEFAULT_EDITOR_PREFERENCES,
    ...(objectBounds === undefined ? {} : { objectBounds }),
    ...(withClipboard ? { clipboard: host.clipboard! } : {}) });
  const screen = (point: Pixel) => boardToScreen(editor.getState().viewport, point.x, point.y);
  const click = async (point: Pixel, modifiers: Modifiers = {}) => {
    editor.pointerDown(screen(point), modifiers);
    await editor.pointerUp(screen(point), modifiers);
  };
  return { doc, editor, screen, click, bytes: built.bytes, host };
}


test("a polygon is one edit only on finish, and Undo restores the original bytes", async () => {
  const { doc, editor, click, bytes } = rig();
  editor.setMode("vectors");
  await click({ x: 32, y: 32 });
  await click({ x: 96, y: 32 });
  await click({ x: 96, y: 96 });
  deepEqual(doc.serialize(), bytes);
  equal(doc.getSnapshot().dirty, false);
  ok(await editor.finishObjectPath(false));
  deepEqual(doc.getSnapshot().vectors[0]!.points, [{ x: 32, y: 32 }, { x: 96, y: 32 }, { x: 96, y: 96 }]);
  equal(doc.getSnapshot().vectors[0]!.closed, -1);
  equal(doc.getSnapshot().vectors[0]!.type, 1);
  equal(doc.getSnapshot().edits.length, 1);
  ok(doc.undo(doc.getSnapshot().edits[0]!.editId).ok);
  editor.sync();
  deepEqual(doc.serialize(), bytes);
  equal(editor.getState().objectSelection, null);
});

test("two views keep different view state and clear an inspected slot invalidated by the other view", async () => {
  const { doc, editor: left } = rig();
  const right = createBoardEditor({ board: () => doc.getSnapshot(), apply: (command) => doc.apply(command),
    brush: () => null, pickTile: () => false, preferences: () => DEFAULT_EDITOR_PREFERENCES });
  left.setMode("vectors");
  ok(await left.createObject());
  left.setCursor({ x: 3, y: 2 });
  ok(await left.createObject());
  left.setCursor({ x: 5, y: 4 });
  ok(await left.createObject());
  const before = doc.serialize();
  const beforeVectors = doc.getSnapshot().vectors;
  left.selectObject(0);
  left.zoomIn();
  right.setMode("vectors");
  right.selectObject(1);
  equal(left.getState().objectSelection?.index, 0);
  equal(right.getState().objectSelection?.index, 1);
  equal(left.getState().viewport.zoomIndex, right.getState().viewport.zoomIndex + 1);

  ok(await left.removeObject());
  right.sync();
  equal(right.getState().objectSelection, null, "slot 1 now belongs to the former slot 2");
  deepEqual(doc.getSnapshot().vectors, beforeVectors.slice(1));
  ok(doc.undo().ok);
  left.sync();
  right.sync();
  deepEqual(doc.serialize(), before);
  equal(right.getState().objectSelection, null, "Undo must not resurrect a stale slot selection");
  right.selectObject(0);
  left.selectObject(2);
  ok(await left.reorderObject(0));
  right.sync();
  equal(right.getState().objectSelection, null);
  equal(left.getState().objectSelection?.index, 0, "the view that performed the move tracks its own object");
  deepEqual(doc.getSnapshot().vectors, [beforeVectors[2], beforeVectors[0], beforeVectors[1]]);
});

test("remove and reorder preserve raw slots, residue, undo bytes, and saved order", async () => {
  const built = buildNewBoard({ name: "objects", coordSystem: "2d", pixelCoordinates: false, width: 8, height: 8, layers: 2, backgroundImage: "", template: null });
  ok(built.ok);
  const decoded = readBoard(new BinaryReader(built.bytes));
  ok(decoded.ok);
  const points = [{ x: 32, y: 32 }, { x: 64, y: 32 }];
  const source = {
    ...decoded.value,
    vectors: [32, 96, 160].map((x, index) => ({
      ...defaultBoardObject("vectors", 1, { x, y: 32 }, points), handle: `slot-${index}`, attributes: index + 10,
    })),
    programs: [
      { ...defaultBoardObject("programs", 1, { x: 0, y: 0 }, []), graphic: "reserved.gph", handle: "empty slot" },
      { ...defaultBoardObject("programs", 1, { x: 0, y: 0 }, points), program: "kept.prg", activationType: 64 },
    ],
    residue: Uint8Array.of(17, 39, 205, 0),
  };
  const encoded = writeBoard(source);
  ok(encoded.ok);
  const { doc, editor, host } = rig("2d", encoded.value);
  editor.setMode("vectors");
  const original = [...doc.getSnapshot().vectors];
  const originalBytes = doc.serialize();
  editor.selectObject(1);
  ok(await editor.removeObject());
  deepEqual(doc.getSnapshot().vectors, [original[0], original[2]]);
  equal(editor.getState().objectSelection, null);
  deepEqual(doc.getSnapshot().programs, source.programs);
  const removalId = doc.getSnapshot().edits.at(-1)!.editId;
  ok(doc.undo(removalId).ok);
  editor.sync();
  deepEqual(doc.serialize(), originalBytes);
  editor.selectObject(0);
  ok(await editor.reorderObject(2));
  deepEqual(doc.getSnapshot().vectors, [original[1], original[2], original[0]]);
  equal(editor.getState().objectSelection?.index, 2);
  deepEqual(doc.getSnapshot().programs, source.programs);
  const reorderedBytes = doc.serialize();
  const reorderId = doc.getSnapshot().edits.at(-1)!.editId;
  ok(doc.undo(reorderId).ok);
  editor.sync();
  deepEqual(doc.serialize(), originalBytes);
  ok(doc.redo(reorderId).ok);
  editor.sync();
  deepEqual(doc.serialize(), reorderedBytes);
  ok((await doc.save()).ok);
  const saved = await host.fs.readProject("memory-project", "Boards/objects.brd");
  ok(saved.ok);
  const reopened = createBoardDocument(host.fs, createDocumentIdentity("memory-project", "Boards/objects.brd"), saved.value);
  ok(reopened.ok);
  deepEqual(reopened.document.getSnapshot().vectors, [original[1], original[2], original[0]]);
  deepEqual(reopened.document.getSnapshot().programs, source.programs);
  deepEqual(reopened.document.serialize().slice(-4), Uint8Array.of(17, 39, 205, 0));
});

test("Draw starts a new path on a segment, while Alt subdivides and Ctrl controls snapping", async () => {
  const { doc, editor, screen, click } = rig();
  editor.setMode("vectors");
  await click({ x: 32, y: 32 });
  await click({ x: 96, y: 32 });
  ok(await editor.finishObjectPath(false));
  editor.pointerDown(screen({ x: 64, y: 32 }), {});
  equal(editor.getState().pending?.kind, "object-path");
  equal(doc.getSnapshot().vectors[0]!.points.length, 2);
  editor.cancel();
  editor.selectObject(0);
  await click({ x: 64, y: 32 }, { alt: true });
  deepEqual(doc.getSnapshot().vectors[0]!.points, [{ x: 32, y: 32 }, { x: 64, y: 32 }, { x: 96, y: 32 }]);
  editor.cancel();
  await click({ x: 41, y: 47 });
  await click({ x: 64, y: 96 });
  ok(await editor.finishObjectPath(false));
  deepEqual(doc.getSnapshot().vectors[1]!.points, [{ x: 32, y: 32 }, { x: 64, y: 96 }]);
  editor.cancel();
  await click({ x: 41, y: 47 }, { ctrl: true });
  await click({ x: 80, y: 95 }, { ctrl: true });
  ok(await editor.finishObjectPath(false));
  deepEqual(doc.getSnapshot().vectors[2]!.points, [{ x: 41, y: 47 }, { x: 80, y: 95 }]);
});

for (const ctrl of [false, true]) {
  test(`Alt segment insertion ${ctrl ? "reverses" : "uses"} grid snapping`, async () => {
    const { doc, editor, click } = rig();
    editor.setMode("vectors");
    await click({ x: 32, y: 32 }); await click({ x: 96, y: 96 });
    ok(await editor.finishObjectPath(false));
    await click({ x: 69, y: 70 }, { alt: true, ctrl });
    const inserted = ctrl ? { x: 70, y: 70 } : { x: 64, y: 64 };
    deepEqual(doc.getSnapshot().vectors[0]!.points, [{ x: 32, y: 32 }, inserted, { x: 96, y: 96 }]);
    const editId = doc.getSnapshot().edits.at(-1)!.editId;
    ok(doc.undo(editId).ok);
    deepEqual(doc.getSnapshot().vectors[0]!.points, [{ x: 32, y: 32 }, { x: 96, y: 96 }]);
  });
}

test("Alt resumes a visible region, and hidden geometry is not a Draw target", async () => {
  const { doc, editor, screen, click } = rig();
  editor.setMode("vectors");
  await click({ x: 32, y: 32 });
  await click({ x: 96, y: 32 });
  ok(await editor.finishObjectPath(false));
  editor.selectObject(0);
  editor.pointerDown(screen({ x: 96, y: 96 }), { alt: true });
  equal(editor.getState().pending?.kind, "object-path");
  editor.cancel();
  deepEqual(doc.getSnapshot().vectors[0]!.points, [{ x: 32, y: 32 }, { x: 96, y: 32 }]);
  editor.pointerDown(screen({ x: 96, y: 96 }), { alt: true });
  await click({ x: 128, y: 96 });
  ok(await editor.finishObjectPath(true));
  deepEqual(doc.getSnapshot().vectors[0]!.points, [{ x: 32, y: 32 }, { x: 96, y: 32 }, { x: 96, y: 96 }, { x: 128, y: 96 }]);
  editor.selectObject(0);
  editor.setLayer(1);
  editor.setLayerVisible(0, false);
  editor.pointerDown(screen({ x: 32, y: 32 }), {});
  equal(editor.getState().pending?.kind, "object-path");
  editor.cancel();
  editor.setLayer(0);
  editor.setLayerVisible(0, true);
  editor.setObjectTypeVisible(1, false);
  editor.pointerDown(screen({ x: 32, y: 32 }), {});
  equal(editor.getState().pending?.kind, "object-path");
  editor.cancel();
  deepEqual(doc.getSnapshot().vectors[0]!.points, [{ x: 32, y: 32 }, { x: 96, y: 32 }, { x: 96, y: 96 }, { x: 128, y: 96 }]);
});

test("Escape, tool and mode changes cancel uncommitted regions without dirtying the board", async () => {
  const { doc, editor, click, bytes } = rig();
  editor.setMode("programs");
  await click({ x: 32, y: 32 });
  await click({ x: 96, y: 32 });
  editor.cancel();
  equal(editor.getState().pending, null);
  deepEqual(doc.serialize(), bytes);
  await click({ x: 32, y: 32 });
  editor.setTool("select");
  equal(editor.getState().pending, null);
  editor.setTool("draw");
  await click({ x: 32, y: 32 });
  editor.setMode("images");
  equal(editor.getState().pending, null);
  deepEqual(doc.serialize(), bytes);
  equal(doc.getSnapshot().dirty, false);
});

test("selected points move in one edit while other vertices and raw metadata survive", async () => {
  const { doc, editor, screen, click } = rig();
  editor.setMode("vectors");
  await click({ x: 32, y: 32 }); await click({ x: 96, y: 32 }); await click({ x: 96, y: 96 });
  ok(await editor.finishObjectPath(false));
  const original = doc.getSnapshot().vectors[0]!;
  editor.setTool("select");
  editor.selectPoints([1]);
  editor.pointerDown(screen({ x: 96, y: 32 }), {});
  editor.pointerMove(screen({ x: 128, y: 64 }), {});
  await editor.pointerUp(screen({ x: 128, y: 64 }), {});
  deepEqual(doc.getSnapshot().vectors[0], { ...original, points: [{ x: 32, y: 32 }, { x: 128, y: 64 }, { x: 96, y: 96 }] });
  equal(doc.getSnapshot().edits.length, 2);
  ok(doc.undo(doc.getSnapshot().edits.at(-1)!.editId).ok);
  deepEqual(doc.getSnapshot().vectors[0], original);
});

for (const layout of ["iso-stacked", "iso-rotated"] as const) {
  test(`${layout} rectangles follow diamond grid axes, not a screen-aligned box`, async () => {
    const { doc, editor, screen } = rig(layout);
    editor.setMode("vectors"); editor.setTool("rectangle");
    editor.pointerDown(screen({ x: 64, y: 32 }), {});
    editor.pointerMove(screen({ x: 192, y: 64 }), {});
    await editor.pointerUp(screen({ x: 192, y: 64 }), {});
    deepEqual(doc.getSnapshot().vectors[0]!.points, [{ x: 64, y: 32 }, { x: 160, y: 80 }, { x: 192, y: 64 }, { x: 96, y: 16 }]);
    equal(doc.getSnapshot().edits.length, 1);
  });
}

test("open program paths, subdivision, resume and point deletion are undoable record edits", async () => {
  const { doc, editor, click } = rig();
  editor.setMode("programs");
  await click({ x: 32, y: 32 }); await click({ x: 96, y: 32 });
  ok(await editor.finishObjectPath(true));
  equal(doc.getSnapshot().programs[0]!.closed, 0);
  ok(await editor.subdivideObject());
  deepEqual(doc.getSnapshot().programs[0]!.points, [{ x: 32, y: 32 }, { x: 64, y: 32 }, { x: 96, y: 32 }]);
  editor.selectPoints([1]);
  ok(await editor.deletePoints());
  deepEqual(doc.getSnapshot().programs[0]!.points, [{ x: 32, y: 32 }, { x: 96, y: 32 }]);
  editor.resumeObjectPath();
  await click({ x: 96, y: 96 });
  ok(await editor.finishObjectPath(false));
  deepEqual(doc.getSnapshot().programs[0]!.points, [{ x: 32, y: 32 }, { x: 96, y: 32 }, { x: 96, y: 96 }]);
  equal(doc.getSnapshot().programs[0]!.closed, -1);
});

test("sprite dragging uses stored tile bases and clearing selection makes no edit", async () => {
  const { doc, editor, screen } = rig();
  editor.setMode("sprites");
  ok(await editor.createObject());
  equal(doc.getSnapshot().sprites[0]!.x, 16);
  equal(doc.getSnapshot().sprites[0]!.y, 31);
  editor.setTool("select");
  editor.pointerDown(screen({ x: 16, y: 15 }), {});
  editor.pointerMove(screen({ x: 47, y: 45 }), {});
  await editor.pointerUp(screen({ x: 47, y: 45 }), {});
  equal(doc.getSnapshot().sprites[0]!.x, 48);
  equal(doc.getSnapshot().sprites[0]!.y, 63);
  const before = doc.serialize();
  editor.cancel();
  deepEqual(doc.serialize(), before);
});

function outlineFixture(): Uint8Array {
  const built = buildNewBoard({ name: "outline", coordSystem: "2d", pixelCoordinates: false, width: 8, height: 8, layers: 2, backgroundImage: "", template: null });
  ok(built.ok);
  const decoded = readBoard(new BinaryReader(built.bytes));
  ok(decoded.ok);
  const points = [{ x: 32, y: 32 }, { x: 96, y: 32 }, { x: 64, y: 96 }];
  const vector = (x: number, y: number, type: number, handle = "") => {
    const shiftedPoints = points.map((point) => ({ x: point.x + x - 32, y: point.y + y - 32 }));
    return { ...defaultBoardObject("vectors", 1, { x, y }, shiftedPoints), type, handle };
  };
  const source = {
    ...decoded.value,
    vectors: [vector(32, 32, 1), vector(160, 32, 2)],
    programs: [{ ...defaultBoardObject("programs", 1, { x: 32, y: 32 }, points), program: "Talk to guard.prg" }],
    sprites: [
      { ...defaultBoardObject("sprites", 1, { x: 64, y: 80 }, []), itemFile: "guard.itm" },
      { ...defaultBoardObject("sprites", 2, { x: 64, y: 80 }, []), itemFile: "upper-layer.itm" },
    ],
    images: [{ ...defaultBoardObject("images", 1, { x: 32, y: 32 }, []), file: "room.png", left: 32, top: 32 }],
  };
  const encoded = writeBoard(source);
  ok(encoded.ok);
  return encoded.value;
}

test("guide groups and labels use stored categories, filenames, handles, and numeric fallbacks", () => {
  deepEqual(BOARD_GUIDE_GROUPS, [
    { id: "walls", label: "Walls" },
    { id: "walk-behind", label: "Walk-behind" },
    { id: "other-geometry", label: "Other geometry" },
    { id: "interactions", label: "Interactions" },
    { id: "people", label: "People and items" },
    { id: "images", label: "Images" },
  ]);
  equal(boardObjectGuide("vectors", { type: 1 }), "walls");
  equal(boardObjectGuide("vectors", { type: 2 }), "walk-behind");
  equal(boardObjectGuide("vectors", { type: 16 }), "other-geometry");
  equal(boardObjectLabel("vectors", 0, { type: 1, handle: "unused" }), "Wall 1");
  equal(boardObjectLabel("vectors", 1, { type: 2 }), "Walk-behind 2");
  equal(boardObjectLabel("vectors", 2, { type: 16, handle: "West exit" }), "West exit");
  equal(boardObjectLabel("vectors", 3, { type: 16, handle: "" }), "Vector 4");
  equal(boardObjectLabel("programs", 0, { program: "Talk to guard.prg" }), "Talk to guard.prg");
  equal(boardObjectLabel("programs", 1, { program: "show_message('hello')" }), "Inline program 2");
  equal(boardObjectLabel("programs", 2, { program: "" }), "Program 3");
  equal(boardObjectLabel("sprites", 0, { itemFile: "guard.itm" }), "guard.itm");
  equal(boardObjectLabel("sprites", 1, { itemFile: "" }), "Item 2");
  equal(boardObjectLabel("images", 0, { file: "room.png" }), "room.png");
  equal(boardObjectLabel("images", 1, { file: "" }), "Image 2");
  const wall = defaultBoardObject("vectors", 1, { x: 0, y: 0 }, [{ x: 0, y: 0 }, { x: 32, y: 0 }]);
  equal(lockedBoardGuideEdit("vectors", [wall], [{ ...wall, type: 0 }], ["walls"]), "walls", "changing out of a locked group is refused");
  equal(lockedBoardGuideEdit("vectors", [], [wall], ["walls"]), "walls", "additions into a locked group are refused");
  equal(lockedBoardGuideEdit("vectors", [wall], [], ["walls"]), "walls", "removing a locked record is refused");
  equal(lockedBoardGuideEdit("vectors", [wall], [{ ...wall, handle: "changed" }], ["other-geometry"]), null);
});

test("overlap selection is front-to-back, cancels without changing selection, and rejects stale candidates", async () => {
  const bytes = outlineFixture();
  const imageBounds = (kind: BoardObjectKind) => kind === "images" ? { left: 32, top: 32, width: 64, height: 64 } : null;
  const { doc, editor, click } = rig("2d", bytes, imageBounds);
  editor.setMode("vectors");
  editor.selectObject(0);
  editor.setTool("select");
  await click({ x: 64, y: 48 });
  deepEqual(editor.getState().overlap, [
    { kind: "programs", index: 0 },
    { kind: "vectors", index: 0 },
    { kind: "images", index: 0 },
    { kind: "sprites", index: 0 },
  ]);
  deepEqual(editor.getState().objectSelection, { kind: "vectors", index: 0 });
  editor.cancel();
  equal(editor.getState().overlap.length, 0);
  deepEqual(editor.getState().objectSelection, { kind: "vectors", index: 0 });
  deepEqual(doc.serialize(), bytes);

  await click({ x: 64, y: 48 });
  editor.chooseOverlap({ kind: "programs", index: 0 });
  deepEqual(editor.getState().objectSelection, { kind: "programs", index: 0 });
  equal(editor.getState().tool, "select");
  deepEqual(doc.serialize(), bytes);

  const art = rig("2d", bytes, (kind) => kind === "images" ? { left: 160, top: 160, width: 64, height: 64 } : null);
  art.editor.setMode("images");
  art.editor.setTool("select");
  await art.click({ x: 208, y: 208 });
  deepEqual(art.editor.getState().objectSelection, { kind: "images", index: 0 }, "actual art bounds extend beyond the 32×32 placeholder");

  editor.setMode("vectors");
  editor.selectObject(0);
  await click({ x: 64, y: 48 });
  ok(editor.getState().overlap.length > 1);
  const changed = doc.apply({
    type: "set-board-fields",
    fields: { programs: [{ ...doc.getSnapshot().programs[0]!, program: "changed.prg" }] },
  });
  ok(changed.ok);
  editor.sync();
  equal(editor.getState().overlap.length, 0, "a document change invalidates the open browse list");
  editor.chooseOverlap({ kind: "programs", index: 0 });
  deepEqual(editor.getState().objectSelection, { kind: "vectors", index: 0 });
});

test("Shift vertex selection remains mode-local when other families overlap", async () => {
  const { editor, screen } = rig("2d", outlineFixture());
  editor.setMode("vectors");
  editor.selectObject(0);
  editor.setTool("select");
  editor.selectPoints([0]);
  editor.pointerDown(screen({ x: 32, y: 32 }), { shift: true });
  deepEqual(editor.getState().pointSelection, []);
  equal(editor.getState().overlap.length, 0);
  equal(editor.getState().pending, null);
  await editor.pointerUp(screen({ x: 32, y: 32 }), { shift: true });
  equal(editor.getState().overlap.length, 0);
});

test("keyboard activation opens overlap choices immediately without staging a drag", async () => {
  const { editor } = rig("2d", outlineFixture());
  editor.setMode("vectors");
  editor.selectObject(0);
  editor.setTool("select");
  editor.setCursor({ x: 1, y: 1 });
  await editor.activate({});
  ok(editor.getState().overlap.length > 1);
  deepEqual(editor.getState().objectSelection, { kind: "vectors", index: 0 });
  equal(editor.getState().pending, null);
});

test("guide locks preserve inspection, visibility and copy but refuse changes to stored objects", async () => {
  const bytes = outlineFixture();
  const { doc, editor, screen } = rig("2d", bytes, undefined, true);
  editor.setMode("vectors");
  editor.selectTarget({ kind: "vectors", index: 0 });
  editor.setGuideLocked("walls", true);
  editor.setObjectTypeVisible(1, false);
  editor.setGuideVisible("walls", false);
  deepEqual(editor.getState().hiddenObjectTypes, [1]);
  deepEqual(editor.getState().hiddenGuides, ["walls"]);
  deepEqual(editor.getState().lockedGuides, ["walls"]);
  editor.selectPoints([0]);
  deepEqual(editor.getState().objectSelection, { kind: "vectors", index: 0 }, "a locked object remains inspectable");
  const before = doc.serialize();

  ok(!(await editor.deletePoints()));
  ok(editor.getState().message?.text === "Unlock group first");
  editor.setObjectTypeVisible(1, true);
  editor.setGuideVisible("walls", true);
  editor.pointerDown(screen({ x: 32, y: 32 }), {});
  editor.pointerMove(screen({ x: 64, y: 64 }), {});
  equal(editor.getState().pending, null, "a locked drag never leaves a translated pending preview");
  ok(editor.getState().message?.text === "Unlock group first", "dragging a locked wall is refused");
  await editor.pointerUp(screen({ x: 64, y: 64 }), {});
  editor.setGuideLocked("walls", false);
  editor.pointerDown(screen({ x: 32, y: 32 }), {});
  editor.pointerMove(screen({ x: 64, y: 64 }), {});
  ok(editor.getState().pending !== null, "an unlocked drag can preview normally");
  editor.setGuideLocked("walls", true);
  await editor.pointerUp(screen({ x: 64, y: 64 }), {});
  equal(editor.getState().pending, null, "a refused commit clears its translated preview");
  ok(editor.getState().message?.text === "Unlock group first");
  ok(!(await editor.subdivideObject()));
  ok(!(await editor.removeObject()));
  ok(!(await editor.reorderObject(1)));
  editor.selectPoints([]);
  ok(await editor.copy(), "reading a locked object does not edit the board");
  ok(!(await editor.paste()), "pasting into a locked guide changes its stored records");
  ok(!(await editor.cut(async () => true)));
  ok(!(await editor.createObject()), "a locked guide family cannot be appended to");
  deepEqual(doc.serialize(), before);
});

test("ambiguous current-family drag keeps the existing drag path and applies only after movement begins", async () => {
  const { doc, editor, screen } = rig("2d", outlineFixture());
  editor.setMode("vectors");
  editor.selectObject(0);
  editor.setTool("select");
  const before = doc.serialize();
  editor.pointerDown(screen({ x: 32, y: 32 }), {});
  deepEqual(editor.getState().objectSelection, { kind: "vectors", index: 0 }, "selection is not transiently changed on pointer down");
  editor.pointerMove(screen({ x: 64, y: 64 }), {});
  equal(editor.getState().overlap.length, 0, "a drag does not open the overlap list");
  await editor.pointerUp(screen({ x: 64, y: 64 }), {});
  ok(doc.getSnapshot().vectors[0]!.points.some((point, index) => point.x !== [{ x: 32, y: 32 }, { x: 96, y: 32 }, { x: 64, y: 96 }][index]!.x));
  ok(doc.serialize().some((byte, index) => byte !== before[index]) || doc.serialize().length !== before.length);
});
