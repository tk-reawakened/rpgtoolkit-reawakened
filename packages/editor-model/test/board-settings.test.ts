// Board settings, images and atmosphere (story 30.6, docs/spec/editor/board-settings.md): the version gate, the picture
// kinds a background image may name, the value ranges, the same-version round trip and the preview-only draft.
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { BinaryReader, createEmptyBoard, readBoard, writeBoard, type Board, type BoardProperties } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { boardPictureKind, boardSettingsEditable, createBoardDocument, createDocumentIdentity, previewBoard, validateBoardSettings } from "../src/index.ts";

const PATH = "Boards/settings.brd";
const properties = (overrides: Partial<BoardProperties> = {}): BoardProperties => ({ ...createEmptyBoard().properties, ...overrides });

test("a minor-4 or later board may edit its settings; a pre-vector board says to upgrade first", () => {
  equal(boardSettingsEditable(4), true);
  equal(boardSettingsEditable(5), true);
  equal(boardSettingsEditable(6), true);
  ok(typeof boardSettingsEditable(3) === "string");
  ok(typeof boardSettingsEditable(2) === "string");
  ok(typeof boardSettingsEditable(2.5) === "string");
});

test("a background image is a picture, empty means none, and a tile bitmap is not a picture", () => {
  equal(boardPictureKind(""), "empty");
  equal(boardPictureKind("  "), "empty");
  equal(boardPictureKind("backdrop.png"), "picture");
  equal(boardPictureKind("Scenes\\Far.JPG"), "picture");
  equal(boardPictureKind("backdrop.gif"), "picture");
  equal(boardPictureKind("backdrop.tbm"), "tile-bitmap");
  equal(boardPictureKind("backdrop.prg"), "wrong-kind");
  equal(boardPictureKind("no-extension"), "wrong-kind");
});

test("valid settings and an existing picture have no problems", () => {
  const checked = validateBoardSettings(properties({
    backgroundImage: "backdrop.png",
    backgroundDrawType: 2,
    backgroundColour: { r: 255, g: 0, b: 17 },
    ambient: { r: -255, g: 0, b: 255 },
    battleSkill: 7,
  }), { minor: 4, imageExists: () => true });
  deepEqual(checked, []);
});

test("a tile bitmap or another project file is refused as the wrong image kind", () => {
  for (const image of ["backdrop.tbm", "backdrop.prg", "backdrop.mp3"]) {
    const problems = validateBoardSettings(properties({ backgroundImage: image }), { minor: 4 });
    equal(problems.length, 1, image);
    equal(problems[0]?.field, "backgroundImage");
    equal(problems[0]?.code, "wrong-image-kind");
  }
  ok(validateBoardSettings(properties({ backgroundImage: "backdrop.tbm" }), { minor: 4 })[0]?.message.includes(".tbm"));
});

test("a picture the project does not hold is refused only when the host can look", () => {
  const missing = validateBoardSettings(properties({ backgroundImage: "backdrop.png" }), { minor: 4, imageExists: () => false });
  equal(missing.length, 1);
  equal(missing[0]?.code, "missing-image");
  deepEqual(validateBoardSettings(properties({ backgroundImage: "backdrop.png" }), { minor: 4 }), []);
});

test("the image type is 0, 1 or 2; colour and ambient channels are whole numbers in their ranges", () => {
  const type = (value: number) => validateBoardSettings(properties({ backgroundDrawType: value }), { minor: 4 }).map((problem) => problem.field);
  deepEqual(type(0), []);
  deepEqual(type(1), []);
  deepEqual(type(2), []);
  deepEqual(type(3), ["backgroundDrawType"]);
  deepEqual(type(-1), ["backgroundDrawType"]);
  deepEqual(type(1.5), ["backgroundDrawType"]);

  const ambient = (value: number) => validateBoardSettings(properties({ ambient: { r: value, g: 0, b: 0 } }), { minor: 4 });
  deepEqual(ambient(-255), []);
  deepEqual(ambient(255), []);
  equal(ambient(-256)[0]?.code, "out-of-range");
  equal(ambient(256)[0]?.code, "out-of-range");
  equal(ambient(0.5)[0]?.code, "not-a-whole-number");

  const colour = (value: number) => validateBoardSettings(properties({ backgroundColour: { r: value, g: 0, b: 0 } }), { minor: 4 });
  deepEqual(colour(0), []);
  deepEqual(colour(255), []);
  equal(colour(256)[0]?.field, "backgroundColour");
  equal(colour(256)[0]?.code, "out-of-range");
});

test("a pre-vector board is refused even when every other field is valid", () => {
  const problems = validateBoardSettings(properties({ backgroundImage: "backdrop.png" }), { minor: 3, imageExists: () => true });
  deepEqual(problems.map((problem) => problem.field), ["minor"]);
  equal(problems[0]?.code, "unsupported-version");
});

test("a settings edit saves at the opened minor and keeps residue and every untouched field", async () => {
  const empty = createEmptyBoard();
  const board: Board = {
    ...empty,
    sizeX: 2,
    sizeY: 2,
    sizeL: 1,
    layerTitles: ["", "Ground"],
    tileMatrix: [0, 0, 0, 0],
    tileRuns: [{ lutIndex: 0, count: 4, marker: true }],
    constants: ["first", "third"],
    residue: new Uint8Array([9, 8, 7]),
  };
  const written = writeBoard(board);
  ok(written.ok);
  const host = createMemoryPlatformServices({ files: { [PATH]: written.value } });
  const opened = createBoardDocument(host.fs, createDocumentIdentity("memory-project", PATH), written.value);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const doc = opened.document;
  const before = doc.getSnapshot();
  const result = doc.apply({
    type: "set-board-fields",
    fields: {
      properties: {
        ...before.properties,
        backgroundImage: "backdrop.png",
        backgroundDrawType: 2,
        backgroundColour: { r: 12, g: 34, b: 56 },
        ambient: { r: 10, g: -20, b: 30 },
      },
    },
  });
  ok(result.ok);
  ok((await doc.save()).ok);
  const reread = readBoard(new BinaryReader(doc.serialize()));
  ok(reread.ok);
  equal(reread.value.minor, 4);
  equal(reread.value.properties.backgroundImage, "backdrop.png");
  equal(reread.value.properties.backgroundDrawType, 2);
  deepEqual(reread.value.properties.backgroundColour, { r: 12, g: 34, b: 56 });
  deepEqual(reread.value.properties.ambient, { r: 10, g: -20, b: 30 });
  deepEqual(reread.value.constants, ["first", "third"]);
  deepEqual(reread.value.layerTitles, ["", "Ground"]);
  deepEqual([...reread.value.residue], [9, 8, 7]);
  deepEqual(doc.getSnapshot().properties.backgroundColour, { r: 12, g: 34, b: 56 });
});

test("a draft's background colour changes the preview picture without touching the board", async () => {
  const empty = createEmptyBoard();
  const board: Board = {
    ...empty,
    sizeX: 1,
    sizeY: 1,
    sizeL: 1,
    layerTitles: ["", ""],
    tileMatrix: [0],
    tileRuns: [{ lutIndex: 0, count: 1, marker: false }],
  };
  const written = writeBoard(board);
  ok(written.ok);
  const host = createMemoryPlatformServices({ files: {} });
  const stored = await previewBoard(host.fs, "memory-project", written.value, { viewport: { width: 32, height: 32 } });
  const draft = await previewBoard(host.fs, "memory-project", written.value, {
    viewport: { width: 32, height: 32 },
    settings: { backgroundColour: { r: 255, g: 0, b: 0 } },
  });
  ok(stored.ok);
  ok(draft.ok);
  if (!stored.ok || !draft.ok) return;
  deepEqual([...stored.rgba.subarray(0, 4)], [0, 0, 0, 255]);
  deepEqual([...draft.rgba.subarray(0, 4)], [255, 0, 0, 255]);
  // The bytes handed to both previews are the same file: the substitution exists only in the picture.
  const reread = readBoard(new BinaryReader(written.value));
  ok(reread.ok);
  deepEqual(reread.value.properties.backgroundColour, { r: 0, g: 0, b: 0 });
});
