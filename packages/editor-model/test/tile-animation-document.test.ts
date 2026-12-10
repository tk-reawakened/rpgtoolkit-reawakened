// The animated tile document (story 13.6, T-39; docs/spec/formats/tiles.md#animated-tile-tan). Expected frames are written
// by hand from the format's table; the playback case feeds the saved bytes to the engine's own board hydration and drawing.
import { test } from "node:test";
import { deepEqual, equal, match } from "node:assert/strict";
import {
  assetKey,
  BinaryReader,
  composeBoard,
  createAssetIndex,
  createEmptyBoard,
  hydrateBoard,
  PACKAGE_ROOT,
  readTileAnimation,
  writeBoard,
  writeTileAnimation,
} from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createDocumentIdentity, createTileAnimationFile, openTileAnimationDocument, type TileAnimationCommand, type TileAnimationDocument } from "../src/index.ts";

const PATH = "Tiles/flow.tan";

function bytes(speed: number, frames: readonly string[], residue: readonly number[] = []): Uint8Array {
  const written = writeTileAnimation({ magic: "RPGTLKIT TILEANIM", major: 2, minor: 0, speed, frameCount: frames.length, frames, residue: Uint8Array.from(residue) });
  if (!written.ok) throw new Error(written.error.message);
  return written.value;
}

async function open(initial: Uint8Array) {
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = await openTileAnimationDocument(host.fs, createDocumentIdentity("memory-project", PATH));
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  return { host, doc: opened.document };
}

async function applied(doc: TileAnimationDocument, command: TileAnimationCommand): Promise<void> {
  const result = await doc.apply(command);
  equal(result.ok, true, result.ok ? "" : result.rejection.message);
}

const decoded = (data: Uint8Array) => {
  const read = readTileAnimation(new BinaryReader(data));
  if (!read.ok) throw new Error(read.error.message);
  return read.value;
};

test("an untouched file is written as read, trailing empty frames and bytes after them included", async () => {
  const original = bytes(5, ["one.tst1", "", ""], [7, 8]);
  const { doc } = await open(original);
  equal(doc.getSnapshot().readOnly, null);
  deepEqual(doc.serialize(), original);
  await applied(doc, { type: "set-tile-animation-speed", speed: 9 });
  // A speed edit is not a frame edit: the stored frame count stays.
  deepEqual(doc.serialize(), bytes(9, ["one.tst1", "", ""], [7, 8]));
});

test("a frame edit drops trailing empty frames and keeps empty ones in the middle", async () => {
  const { host, doc } = await open(bytes(5, [], [7]));
  await applied(doc, { type: "insert-tile-animation-frame", index: 0, tile: "one.tst1" });
  await applied(doc, { type: "insert-tile-animation-frame", index: 1, tile: "" });
  await applied(doc, { type: "insert-tile-animation-frame", index: 2, tile: "two.tst1" });
  await applied(doc, { type: "insert-tile-animation-frame", index: 3, tile: "" });
  equal(doc.getSnapshot().unsavedTrailingFrames, 1);
  await applied(doc, { type: "set-tile-animation-speed", speed: 20 });
  equal((await doc.save()).ok, true);
  const saved = await host.fs.readProject("memory-project", PATH);
  if (!saved.ok) throw new Error(saved.error.message);
  deepEqual(saved.value, bytes(20, ["one.tst1", "", "two.tst1"], [7]));
  const again = await openTileAnimationDocument(host.fs, createDocumentIdentity("memory-project", PATH));
  if (!again.ok) throw new Error("reopen failed");
  deepEqual(again.document.getSnapshot().frames, ["one.tst1", "", "two.tst1"]);
  equal(again.document.getSnapshot().speed, 20);
});

test("frames move and are removed in order", async () => {
  const { doc } = await open(bytes(5, ["a.tst1", "b.tst1", "c.tst1"]));
  await applied(doc, { type: "move-tile-animation-frame", from: 0, to: 2 });
  deepEqual(doc.getSnapshot().frames, ["b.tst1", "c.tst1", "a.tst1"]);
  await applied(doc, { type: "remove-tile-animation-frame", index: 1 });
  deepEqual(doc.getSnapshot().frames, ["b.tst1", "a.tst1"]);
});

test("a speed outside 1 to 200, a nested animation and a missing frame are refused", async () => {
  const start = bytes(5, ["a.tst1"]);
  const { doc } = await open(start);
  for (const command of [
    { type: "set-tile-animation-speed", speed: 0 },
    { type: "set-tile-animation-speed", speed: 201 },
    { type: "set-tile-animation-speed", speed: 1.5 },
    { type: "set-tile-animation-frame", index: 0, tile: "other.tan" },
    { type: "set-tile-animation-frame", index: 1, tile: "b.tst1" },
    { type: "move-tile-animation-frame", from: 0, to: 1 },
  ] as const) {
    equal((await doc.apply(command)).ok, false, JSON.stringify(command));
  }
  deepEqual(doc.serialize(), start);
});

test("a new animated tile is made with no frames in the game's Tiles folder and never over a file", async () => {
  const host = createMemoryPlatformServices({ files: { "Tiles/Water.tan": bytes(5, ["a.tst1"]) } });
  const made = await createTileAnimationFile(host.fs, "Tiles/lava.tan", { projectFolder: "" });
  deepEqual(made, { ok: true, path: "Tiles/lava.tan" });
  const data = await host.fs.readProject("memory-project", "Tiles/lava.tan");
  if (!data.ok) throw new Error(data.error.message);
  deepEqual(decoded(data.value).frames, []);
  const taken = await createTileAnimationFile(host.fs, "Tiles/water.tan", { projectFolder: "" });
  equal(taken.ok, false);
  const elsewhere = await createTileAnimationFile(host.fs, "Boards/lava.tan", { projectFolder: "" });
  match(elsewhere.ok ? "" : elsewhere.message, /Tiles folder/);
});

test("a saved sequence with an empty middle frame plays on a board in the engine", async () => {
  const { doc } = await open(bytes(5, []));
  for (const [index, tile] of ["one.tst1", "", "two.tst1"].entries()) {
    await applied(doc, { type: "insert-tile-animation-frame", index, tile });
  }
  const board = writeBoard({ ...createEmptyBoard(), sizeX: 1, sizeY: 1, sizeL: 1, layerTitles: ["", ""], lut: ["", "flow.tan"], tileMatrix: [1], tileRuns: [{ lutIndex: 1, count: 1, marker: true }] });
  if (!board.ok) throw new Error(board.error.message);
  const tileset = new Uint8Array(6 + 3072);
  tileset.set([20, 0, 1, 0, 1, 0]);
  const loaded = hydrateBoard(
    assetKey("boards/test.brd"),
    board.value,
    createAssetIndex(["Boards/test.brd", "Tiles/flow.tan", "Tiles/one.tst", "Tiles/two.tst"]),
    PACKAGE_ROOT,
    new Map([[assetKey("tiles/flow.tan"), doc.serialize()], [assetKey("tiles/one.tst"), tileset], [assetKey("tiles/two.tst"), tileset]]),
  );
  const world = loaded.value?.board;
  if (world === undefined) throw new Error(loaded.error?.message ?? "no board");
  const drawnAt = (tick: number): string[] => composeBoard({ board: world, tick, camera: { x: 0, y: 0 }, viewport: { width: 32, height: 32 }, alpha: 0, include: { shading: false, images: false, sprites: false } })
    .commands.flatMap((command) => (command.kind === "blit" && "asset" in command.source ? [String(command.source.asset)] : []));
  // Speed 5 is 12 ticks a frame at 60 Hz.
  deepEqual(drawnAt(0), ["tiles/one.tst"]);
  deepEqual(drawnAt(12), []);
  deepEqual(drawnAt(24), ["tiles/two.tst"]);
  deepEqual(drawnAt(36), ["tiles/one.tst"]);
});
