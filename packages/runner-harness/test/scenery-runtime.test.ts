// Epic 33 scenery is exercised through the serialized board, authored RPGCode and the real engine loop.
// Pack geometry is read from its generated source manifest; these proofs do not use the scenery image generator.
// docs/spec/formats/native-asset-pack.md#fields, docs/spec/formats/board.md#programs-triggers,
// docs/spec/engine/movement-and-collision.md#r-63 and docs/spec/formats/board.md#under-vector-redraw
import { deepEqual, equal, ok } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { TextEncoder } from "node:util";
import { fileURLToPath } from "node:url";
import {
  assetKey,
  createEmptyBoard,
  createEmptyCharacter,
  createEmptyMainFile,
  writeAnimation,
  writeBoard,
  writeCharacter,
  writeMainFile,
  type AssetKey,
  type BoardProgram,
  type BoardVector,
  type Result,
} from "@tk-reawakened/core";
import { encodeRgbaPng } from "../src/png.ts";
import { runSceneryLaunch } from "../src/scenery-runtime.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..");
const sourceManifest = JSON.parse(readFileSync(join(repo, "media/basic-demo/workbench/scenery/library.json"), "utf8")) as Record<string, readonly PackRecord[]>;
const encoder = new TextEncoder();

type PackRecord = {
  readonly id: string;
  readonly anchor: readonly [number, number];
  readonly door: readonly (readonly [number, number])[] | null;
  readonly solid: readonly (readonly (readonly [number, number])[])[];
  readonly under: readonly (readonly (readonly [number, number])[])[];
  readonly size: readonly [number, number];
};
function record(group: string, id: string): PackRecord {
  const found = sourceManifest[group]?.find((entry) => entry.id === id);
  if (found === undefined) throw new Error(`pack source has no ${group}/${id} record`);
  return found;
}
function unwrap<T>(value: Result<T>): T {
  if (!value.ok) throw new Error(value.error.message);
  return value.value;
}
function polygon(points: readonly (readonly [number, number])[], anchorX: number, anchorY: number): BoardVector {
  return { points: points.map(([x, y]) => ({ x: anchorX + x, y: anchorY + y })), attributes: 0, closed: 1, layer: 1, type: 1, handle: "" };
}
function trigger(program: string, points: readonly (readonly [number, number])[], anchorX: number, anchorY: number): BoardProgram {
  return { program, graphic: "", initialVar: "", initialValue: "", finalVar: "", finalValue: "", activate: 0, activationType: 0, repeatDistance: 0, layer: 1, points: points.map(([x, y]) => ({ x: anchorX + x, y: anchorY + y })), closed: 1, handle: "" };
}
function boardFile(options: {
  readonly start: { readonly x: number; readonly y: number };
  readonly vectors?: readonly BoardVector[];
  readonly programs?: readonly BoardProgram[];
  readonly images?: readonly { readonly file: string; readonly left: number; readonly top: number; readonly layer: number; readonly drawType: number; readonly transparent: { readonly r: number; readonly g: number; readonly b: number }; readonly reserved: number }[];
  readonly enterPrg?: string;
}): Uint8Array {
  const empty = createEmptyBoard();
  const layers = options.images === undefined ? 1 : 2;
  const cells = 144 * layers;
  return unwrap(writeBoard({
    ...empty,
    sizeX: 12,
    sizeY: 12,
    sizeL: layers,
    coordType: 4,
    tileMatrix: Array.from({ length: cells }, () => 0),
    tileRuns: [{ lutIndex: 0, count: cells, marker: true }],
    layerTitles: layers === 1 ? ["", "Ground"] : ["", "Ground", "Canopy"],
    vectors: [...(options.vectors ?? [])],
    programs: [...(options.programs ?? [])],
    images: [...(options.images ?? [])],
    properties: { ...empty.properties, start: { ...options.start, layer: 1 }, enterPrg: options.enterPrg ?? "" },
  }));
}
function gameFiles(options: {
  readonly start: Uint8Array;
  readonly inside?: Uint8Array;
  readonly character?: Uint8Array;
  readonly animation?: Uint8Array;
  readonly images?: Readonly<Record<string, Uint8Array>>;
  readonly programs?: Readonly<Record<string, string>>;
}): ReadonlyMap<AssetKey, Uint8Array> {
  const main = unwrap(writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, initBoard: "start.brd", initChar: "hero.tem", movementControls: 1, movementScanCodes: [0, 0, 0xd0, 0, 0, 0, 0, 0] }));
  const files = new Map<AssetKey, Uint8Array>([
    [assetKey("main.gam"), main],
    [assetKey("boards/start.brd"), options.start],
    [assetKey("chrs/hero.tem"), options.character ?? unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Proof actor", movementAnimations: Array(8).fill(""), battleStances: Array(6).fill("") }))],
  ]);
  if (options.inside !== undefined) files.set(assetKey("boards/inside.brd"), options.inside);
  for (const [path, source] of Object.entries(options.programs ?? {})) files.set(assetKey(`prg/${path}`), encoder.encode(source));
  if (options.animation !== undefined) files.set(assetKey("misc/hero.anm"), options.animation);
  for (const [path, bytes] of Object.entries(options.images ?? {})) files.set(assetKey(`bitmap/${path}`), bytes);
  return files;
}

test("player is stopped by the authored solid footprint of a placed scenery stamp", () => {
  const cottage = record("buildings", "timber-cottage");
  const footprint = polygon(cottage.solid[0]!, 320, 320);
  const bytes = boardFile({ start: { x: 160, y: 272 }, enterPrg: "collision.prg", vectors: [footprint] });
  const files = gameFiles({ start: bytes, programs: { "collision.prg": 'push("E,E,E,E,E,E")\n' } });
  const result = runSceneryLaunch({ files, mainFile: "main.gam", gameIdentity: "epic33-collision", width: 384, height: 384, ticks: 600 });
  const player = result.state.sprites.players[0];
  ok(player !== undefined, "the real board booted its player");
  equal(player.x, 192, `movement stopped at the solid footprint; player ${JSON.stringify({ x: player.x, y: player.y, queue: player.queue, state: player.state })}, board ${result.state.world.board?.key}, threads ${JSON.stringify(result.state.vm.threads.map(({ status, kind }) => ({ status, kind })))}, diagnostics ${JSON.stringify(result.diagnostics.map(({ code, message }) => ({ code, message })))}`);
  ok(!player.collisionBase.points.some((point) => point.x + player.x >= 217 && point.x + player.x <= 298 && point.y + player.y >= 220 && point.y + player.y <= 313), "the player's collision base never enters the pack footprint");
  equal(result.diagnostics.length, 0);
});

test("pack-record entrance enters and exits through real board triggers and RPGCode", () => {
  const cottage = record("buildings", "timber-cottage");
  ok(cottage.door !== null, "the pack record supplies an entrance polygon");
  const entrance = cottage.door!;
  const x = 160;
  const y = 224;
  const outside = boardFile({
    start: { x: 160, y: 160 },
    programs: [trigger("enter.prg", entrance, x, y)],
  });
  const inside = boardFile({
    start: { x: 160, y: 160 },
    programs: [trigger("leave.prg", entrance, x, y)],
    enterPrg: "inside-enter.prg",
  });
  const files = gameFiles({
    start: outside,
    inside,
    programs: {
      "enter.prg": 'send("inside.brd", 160, 160, 1)\n',
      "inside-enter.prg": 'push("S,S")\n',
      "leave.prg": 'returned = 1\nsend("start.brd", 160, 160, 1)\n',
    },
  });
  const result = runSceneryLaunch({
    files,
    mainFile: "main.gam",
    gameIdentity: "epic33-door",
    width: 384,
    height: 384,
    ticks: 600,
    inputs: [
      { tick: 8, event: { kind: "key", name: "DOWN", code: "ArrowDown", char: null, down: true } },
      { tick: 120, event: { kind: "key", name: "DOWN", code: "ArrowDown", char: null, down: false } },
    ],
  });
  equal(result.state.world.board?.key, assetKey("boards/start.brd"), "the player returned to the source board after entering the interior");
  equal(result.state.vm.globals.returned, 1, `the leave program ran inside the real VM; tick ${result.state.time.tick}, input ${JSON.stringify({ held: result.state.input.held, keys: result.state.input.keys })}, triggers ${JSON.stringify(result.state.triggers)}, player ${JSON.stringify(result.state.sprites.players.map(({ x, y, speed, queue, movement }) => ({ x, y, speed, queue, movement })))}, globals ${JSON.stringify(result.state.vm.globals)}, diagnostics ${JSON.stringify(result.diagnostics.map(({ code, message }) => ({ code, message })))}`);
});

test("the real renderer shows an actor through a transparent canopy gap and occludes it beneath leaves", () => {
  const tree = record("nature", "archive-deciduous-tree");
  const anchorX = 136;
  const anchorY = 160;
  const left = anchorX - tree.anchor[0];
  const top = anchorY - tree.anchor[1];
  const under = tree.under[0]!;
  const canopy = new Uint8Array(tree.size[0] * tree.size[1] * 4);
  // A blue leaf patch with one transparent gap; both samples lie inside the pack-record walk-behind polygon.
  for (let py = 42; py <= 48; py += 1) for (let px = 48; px <= 56; px += 1) {
    if (px === 48 && py === 45) continue;
    const offset = (py * tree.size[0] + px) * 4;
    canopy.set([20, 80, 230, 255], offset);
  }
  const hero = new Uint8Array(96 * 64 * 4);
  for (let offset = 0; offset < hero.length; offset += 4) hero.set([240, 30, 20, 255], offset);
  const heroPng = encodeRgbaPng({ w: 96, h: 64, rgba: hero });
  const canopyPng = encodeRgbaPng({ w: tree.size[0], h: tree.size[1], rgba: canopy });
  const animation = unwrap(writeAnimation({
    magic: "RPGTLKIT ANIM",
    major: 2,
    minor: 3,
    width: 96,
    height: 64,
    frames: [{ image: "hero.png", transparent: { r: 255, g: 0, b: 255 }, sound: "" }],
    delay: 1 / 60,
    residue: new Uint8Array(),
  }));
  const character = unwrap(writeCharacter({ ...createEmptyCharacter(), minor: 5, name: "Pixel witness", movementAnimations: Array(8).fill("hero.anm"), battleStances: Array(6).fill("") }));
  const image = { file: "canopy.png", left, top, layer: 2, drawType: 0, transparent: { r: 0, g: 0, b: 0 }, reserved: 100 };
  const underVector: BoardVector = {
    points: under.map(([dx, dy]) => ({ x: anchorX + dx, y: anchorY + dy })),
    attributes: 6,
    closed: 1,
    layer: 2,
    type: 2,
    handle: "Canopy",
  };
  const start = boardFile({ start: { x: anchorX, y: anchorY }, vectors: [underVector], images: [image] });
  const files = gameFiles({ start, character, animation, images: { "hero.png": heroPng, "canopy.png": canopyPng } });
  const result = runSceneryLaunch({ files, mainFile: "main.gam", gameIdentity: "epic33-canopy", width: 384, height: 384, ticks: 4 });
  const pixel = (x: number, y: number) => Array.from(result.screen.rgba.subarray((y * result.screen.width + x) * 4, (y * result.screen.width + x) * 4 + 4));
  deepEqual(pixel(left + 48, top + 45), [240, 30, 20, 255], "the actor remains visible through the pack-record canopy gap");
  deepEqual(pixel(left + 50, top + 45), [20, 80, 230, 255], "an adjacent opaque leaf draws over the actor");
});
