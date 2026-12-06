// Epic 33 scenery is compiled from released packs into serialized boards, then booted by the real engine.
// The proof uses supplied pack sources and Hero art; it never reads the workbench image generator or output.
// docs/spec/formats/native-asset-pack.md#fields, docs/spec/formats/board.md#programs-triggers,
// docs/spec/engine/movement-and-collision.md#r-63 and docs/spec/formats/board.md#under-vector-redraw
import { deepEqual, equal, ok } from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { TextDecoder, TextEncoder } from "node:util";

import {
  assetKey,
  BinaryReader,
  createEmptyCharacter,
  createEmptyMainFile,
  readBoard,
  writeAnimation,
  writeBoard,
  writeCharacter,
  writeMainFile,
  type AssetKey,
  type Result,
} from "@tk-reawakened/core";
import { createDocumentWorkspace, createSceneBuildOwnership, createSceneBuildOwnershipStorage, prepareTerrainSceneProject } from "@tk-reawakened/editor-model";
import { readAssetPack, writeScene, type AssetPack, type Scene } from "@tk-reawakened/native-data";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { decodeAssetTexture } from "@tk-reawakened/runner-harness";
import { runSceneryLaunch } from "../scenery-runtime.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..");
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const LIBRARIES = ["buildings/files", "nature-plants/files", "terrain-outdoor/files"] as const;
const BUILDINGS_PACK = "Bitmap/library/packs/scenery-buildings.tkrpack";
const PARTS_PACK = "Bitmap/library/packs/scenery-building-parts.tkrpack";
const NATURE_PACK = "Bitmap/library/packs/scenery-nature.tkrpack";
const FLOOR_TILE = "Tiles/library/scenery/terrain-outdoor/grass-1.tkrtle";
const HERO_IMAGE = "hero.png";

function projectFiles(): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  for (const library of LIBRARIES) {
    const root = join(repo, "content/library", library);
    const visit = (directory: string): void => {
      for (const name of readdirSync(directory)) {
        const absolute = join(directory, name);
        try {
          files[absolute.slice(root.length + 1).replace(/\\/g, "/")] = readFileSync(absolute);
        } catch (error) {
          if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "EISDIR") throw error;
          visit(absolute);
        }
      }
    };
    visit(root);
  }
  return files;
}

const libraryFiles = projectFiles();
function pack(path: string): AssetPack {
  const bytes = libraryFiles[path];
  ok(bytes !== undefined, `released pack exists: ${path}`);
  const parsed = readAssetPack(decoder.decode(bytes));
  ok(parsed.ok, parsed.ok ? "" : parsed.problems.map(({ path: problemPath, message }) => `${problemPath}: ${message}`).join("; "));
  return parsed.assetPack;
}
function entrance(packPath: string, assetId: string): readonly (readonly [number, number])[] {
  const assetPack = pack(packPath);
  ok(assetPack.assets.some(({ id }) => id === assetId), `released pack asset exists: ${assetId}`);
  const metadata = assetPack.metadata?.["entrances"];
  ok(metadata !== undefined && typeof metadata === "object" && metadata !== null && !Array.isArray(metadata));
  const points = (metadata as Record<string, unknown>)[assetId];
  ok(Array.isArray(points) && points.length >= 3, `released pack records entrance ${assetId}`);
  for (const point of points) ok(Array.isArray(point) && point.length === 2 && point.every(Number.isSafeInteger));
  return points as readonly (readonly [number, number])[];
}
function unwrap<T>(value: Result<T>): T {
  if (!value.ok) throw new Error(value.error.message);
  return value.value;
}
function baseScene(options: {
  readonly start: { readonly x: number; readonly y: number };
  readonly packs: readonly NonNullable<Scene["placedPacks"]>[number][];
  readonly triggers?: NonNullable<Scene["triggers"]>;
  readonly canopyLayer?: boolean;
  readonly startFloor?: string;
}): Scene {
  return {
    contract: "scene",
    version: "1.0.0-pre.2",
    projection: "2d",
    size: { width: 12, height: 12 },
    floors: options.canopyLayer
      ? [{ id: "ground", tiles: [[144, 1]] }, { id: "canopy" }]
      : [{ id: "ground", tiles: [[144, 1]] }],
    tilePalette: [{}, { tile: FLOOR_TILE }],
    start: { ...options.start, floor: options.startFloor ?? "ground" },
    placedPacks: options.packs,
    ...(options.triggers === undefined ? {} : { triggers: options.triggers }),
  };
}
function entranceTrigger(id: string, program: string, entrancePoints: readonly (readonly [number, number])[], anchorX: number, anchorY: number) {
  return {
    id,
    program,
    floor: "ground",
    points: entrancePoints.map(([x, y]) => [anchorX + x, anchorY + y] as const),
    closed: true,
  } as const;
}
async function compile(scenePath: string, scene: Scene) {
  const serialized = writeScene(scene);
  ok(serialized.ok, serialized.ok ? "" : serialized.problems.map(({ path, message }) => `${path}: ${message}`).join("; "));
  const services = createMemoryPlatformServices({ files: { ...libraryFiles, [scenePath]: encoder.encode(serialized.text) } });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services });
  try {
    const ownership = createSceneBuildOwnership({
      fs: services.fs,
      history: workspace.history,
      storage: createSceneBuildOwnershipStorage(services.fs),
    });
    const result = await prepareTerrainSceneProject({
      projectId: "memory-project",
      signal: { aborted: false, addEventListener: () => undefined, removeEventListener: () => undefined },
      checkInputState: null,
      fs: services.fs,
      scenePath,
      ownership,
    });
    ok(result.ok, result.ok ? "" : result.problems.map(({ path, message }) => `${path}: ${message}`).join("; "));
    return result.built.outputs;
  } finally {
    workspace.dispose();
  }
}
function boardBytes(outputs: readonly { readonly path: string; readonly bytes: Uint8Array }[], scenePath: string): Uint8Array {
  const boardPath = `${scenePath.slice(0, -7)}.brd`;
  const output = outputs.find(({ path }) => path === boardPath);
  ok(output !== undefined, `compiler emitted ${boardPath}`);
  return output.bytes;
}
function decodedBoard(bytes: Uint8Array, path: string) {
  const decoded = readBoard(new BinaryReader(bytes, path));
  ok(decoded.ok, decoded.ok ? "" : decoded.error.message);
  return decoded.value;
}
function gameFiles(options: {
  readonly outputs: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  readonly programs?: Readonly<Record<string, string>>;
  readonly initBoard?: string;
}): ReadonlyMap<AssetKey, Uint8Array> {
  const main = unwrap(writeMainFile({
    ...createEmptyMainFile(),
    major: 2,
    minor: 9,
    initBoard: options.initBoard ?? "start.brd",
    initChar: "hero.tem",
    movementControls: 1,
    movementScanCodes: [0xcd, 0, 0xd0, 0, 0xcb, 0, 0xc8, 0],
  }));
  const hero = unwrap(writeCharacter({
    ...createEmptyCharacter(),
    minor: 5,
    name: "Supplied Hero",
    movementAnimations: Array(8).fill("hero.anm"),
    battleStances: Array(6).fill(""),
  }));
  const animation = unwrap(writeAnimation({
    magic: "RPGTLKIT ANIM",
    major: 2,
    minor: 3,
    width: 32,
    height: 64,
    frames: [{ image: HERO_IMAGE, transparent: { r: 255, g: 0, b: 255 }, sound: "" }],
    delay: 1 / 60,
    residue: new Uint8Array(),
  }));
  const files = new Map<AssetKey, Uint8Array>([
    [assetKey("main.gam"), main],
    [assetKey("chrs/hero.tem"), hero],
    [assetKey("misc/hero.anm"), animation],
    [assetKey(`bitmap/${HERO_IMAGE}`), readFileSync(join(repo, "media/basic-demo/Bitmap/characters/hero/south-02.png"))],
  ]);
  for (const output of options.outputs) files.set(assetKey(output.path), output.bytes);
  for (const [path, source] of Object.entries(options.programs ?? {})) files.set(assetKey(`prg/${path}`), encoder.encode(source));
  return files;
}
function outputsFor(...groups: readonly (readonly { readonly path: string; readonly bytes: Uint8Array }[])[]) {
  return groups.flat();
}
function pointInPolygon(x: number, y: number, points: readonly { readonly x: number; readonly y: number }[]): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const a = points[i]!;
    const b = points[j]!;
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function rgbaAt(rgba: Uint8Array, width: number, x: number, y: number): readonly [number, number, number, number] {
  const offset = (y * width + x) * 4;
  return [rgba[offset]!, rgba[offset + 1]!, rgba[offset + 2]!, rgba[offset + 3]!];
}
function equalsRgba(actual: readonly number[], expected: readonly number[]): boolean {
  return actual.length === expected.length && actual.every((value, index) => value === expected[index]);
}

test("player is stopped by the released pack's compiled solid footprint", async () => {
  const scenePath = "Boards/start.tkrscn";
  const cottage = pack(BUILDINGS_PACK);
  const placement = { instanceId: "cottage", pack: BUILDINGS_PACK, asset: "timber-cottage", floor: "ground", x: 320, y: 320 };
  const outputs = await compile(scenePath, baseScene({ start: { x: 160, y: 272 }, packs: [placement] }));
  const board = decodedBoard(boardBytes(outputs, scenePath), "Boards/start.brd");
  const expectedFootprint = cottage.assets.find(({ id }) => id === placement.asset)!.solid![0]!.points.map(([x, y]) => ({ x: placement.x + x, y: placement.y + y }));
  ok(board.vectors.some((vector) => deepEqual(vector.points, expectedFootprint) === undefined && vector.points.length === expectedFootprint.length && vector.points.every((point, index) => point.x === expectedFootprint[index]!.x && point.y === expectedFootprint[index]!.y)), "compiled board contains the pack-derived solid footprint");

  const files = gameFiles({
    outputs,
    programs: { "collision.prg": "wait()\nend()\n" },
  });
  const run = runSceneryLaunch({
    captureScreen: false,
    files,
    mainFile: "main.gam",
    gameIdentity: "epic33-collision",
    width: 384,
    height: 384,
    ticks: 45,
    inputs: [
      { tick: 1, event: { kind: "key", name: "RIGHT", code: "ArrowRight", char: null, down: true } },
      { tick: 35, event: { kind: "key", name: "RIGHT", code: "ArrowRight", char: null, down: false } },
    ],
  });
  const player = run.state.sprites.players[0];
  ok(player !== undefined, "the real compiled board booted its player");
  ok(run.diagnostics.length === 0, JSON.stringify(run.diagnostics));
  ok(player.x > 160 && player.x < 320, `player moved into the collision test at x=${player.x}`);
  ok(player.collisionBase.points.every((point) => !expectedFootprint.some((a, index) => {
    const b = expectedFootprint[(index + 1) % expectedFootprint.length]!;
    const px = player.x + point.x;
    const py = player.y + point.y;
    return pointInPolygon(px, py, expectedFootprint) || (px >= Math.min(a.x, b.x) && px <= Math.max(a.x, b.x) && py >= Math.min(a.y, b.y) && py <= Math.max(a.y, b.y));
  })), "the player's collision base never enters the compiled pack footprint");
  equal(player.x, 192, "movement stops at the first safe location before the pack-derived footprint");
});

test("released pack-record entrances round-trip through compiled boards and RPGCode", async () => {
  const buildingPack = pack(BUILDINGS_PACK);
  const partsPack = pack(PARTS_PACK);
  const cottageDoor = entrance(BUILDINGS_PACK, "timber-cottage");
  const plankDoor = entrance(PARTS_PACK, "door-plank");
  const cottage = { instanceId: "cottage", pack: BUILDINGS_PACK, asset: "timber-cottage", floor: "ground", x: 192, y: 240 };
  const plank = { instanceId: "plank-door", pack: PARTS_PACK, asset: "door-plank", floor: "ground", x: 192, y: 160 };
  ok(buildingPack.assets.some(({ id }) => id === cottage.asset));
  ok(partsPack.assets.some(({ id }) => id === plank.asset));

  const startPath = "Boards/start.tkrscn";
  const insidePath = "Boards/inside.tkrscn";
  const [outsideOutputs, insideOutputs] = await Promise.all([
    compile(startPath, baseScene({
      start: { x: 192, y: 288 },
      packs: [cottage],
      triggers: [entranceTrigger("cottage-door", "enter.prg", cottageDoor, cottage.x, cottage.y)],
    })),
    compile(insidePath, baseScene({
      start: { x: 192, y: 200 },
      packs: [plank],
      triggers: [entranceTrigger("plank-door", "leave.prg", plankDoor, plank.x, plank.y)],
    })),
  ]);
  const outsideBoard = decodedBoard(boardBytes(outsideOutputs, startPath), "Boards/start.brd");
  const insideBoard = decodedBoard(boardBytes(insideOutputs, insidePath), "Boards/inside.brd");
  const expectedCottageEntrance = cottageDoor.map(([x, y]) => ({ x: cottage.x + x, y: cottage.y + y }));
  const expectedPlankEntrance = plankDoor.map(([x, y]) => ({ x: plank.x + x, y: plank.y + y }));
  ok(outsideBoard.programs.some((trigger) => trigger.program === "enter.prg" && trigger.points.length === expectedCottageEntrance.length && trigger.points.every((point, index) => point.x === expectedCottageEntrance[index]!.x && point.y === expectedCottageEntrance[index]!.y)), "the compiled outside trigger uses the cottage pack entrance coordinates");
  ok(insideBoard.programs.some((trigger) => trigger.program === "leave.prg" && trigger.points.length === expectedPlankEntrance.length && trigger.points.every((point, index) => point.x === expectedPlankEntrance[index]!.x && point.y === expectedPlankEntrance[index]!.y)), "the compiled return trigger uses the plank-door pack entrance coordinates");

  const files = gameFiles({
    outputs: outputsFor(outsideOutputs, insideOutputs),
    programs: {
      "enter.prg": "if (returned == 0) {\n  entered = 1\n  send(\"inside.brd\", 6, 6, 1)\n}\n",
      "leave.prg": "returned = 1\nsend(\"start.brd\", 6, 10, 1)\n",
    },
  });
  const run = runSceneryLaunch({
    captureScreen: false,
    files,
    mainFile: "main.gam",
    gameIdentity: "epic33-door",
    width: 384,
    height: 384,
    ticks: 120,
    inputs: [
      { tick: 1, event: { kind: "key", name: "UP", code: "ArrowUp", char: null, down: true } },
      { tick: 110, event: { kind: "key", name: "UP", code: "ArrowUp", char: null, down: false } },
    ],
  });
  equal(run.state.vm.globals.entered, 1, "the player contacted the cottage entrance and ran its entry script");
  equal(run.state.vm.globals.returned, 1, `the player contacted the plank door and ran its return script: ${JSON.stringify({ entered: run.state.vm.globals.entered, returned: run.state.vm.globals.returned, player: run.state.sprites.players.map(({ x, y, state }) => ({ x, y, state })), board: run.state.world.board?.key, triggers: run.state.triggers, tick: run.state.time.tick, diagnostics: run.diagnostics })}`);
  equal(run.state.world.board?.key, assetKey("boards/start.brd"), "the RPGCode send returned to the source board");
  ok(run.diagnostics.length === 0, JSON.stringify(run.diagnostics));
});
test("a released cottage entrance does not activate when the Hero walks elsewhere", async () => {
  const cottageDoor = entrance(BUILDINGS_PACK, "timber-cottage");
  const cottage = { instanceId: "cottage", pack: BUILDINGS_PACK, asset: "timber-cottage", floor: "ground", x: 192, y: 240 };
  const scenePath = "Boards/start.tkrscn";
  const outputs = await compile(scenePath, baseScene({
    start: { x: 32, y: 320 },
    packs: [cottage],
    triggers: [entranceTrigger("cottage-door", "enter.prg", cottageDoor, cottage.x, cottage.y)],
  }));
  const run = runSceneryLaunch({
    captureScreen: false,
    files: gameFiles({
      outputs,
      programs: { "enter.prg": "entered = 1\nsend(\"inside.brd\", 6, 6, 1)\n" },
    }),
    mainFile: "main.gam",
    gameIdentity: "epic33-off-door",
    width: 384,
    height: 384,
    ticks: 90,
    inputs: [
      { tick: 1, event: { kind: "key", name: "UP", code: "ArrowUp", char: null, down: true } },
      { tick: 80, event: { kind: "key", name: "UP", code: "ArrowUp", char: null, down: false } },
    ],
  });
  const player = run.state.sprites.players[0];
  ok(player !== undefined);
  ok(player.y < 320, `the Hero actually walked off the door path to y=${player.y}`);
  equal(run.state.vm.globals.entered, undefined, "walking well outside the pack-record entrance does not run its program");
  equal(run.state.world.board?.key, assetKey("boards/start.brd"), "off-door movement keeps the Hero on the source board");
  ok(run.diagnostics.length === 0, JSON.stringify(run.diagnostics));
});
test("the released cottage entrance sends the Hero to the inside board arrival", async () => {
  const cottageDoor = entrance(BUILDINGS_PACK, "timber-cottage");
  const plankDoor = entrance(PARTS_PACK, "door-plank");
  const cottage = { instanceId: "cottage", pack: BUILDINGS_PACK, asset: "timber-cottage", floor: "ground", x: 192, y: 240 };
  const plank = { instanceId: "plank-door", pack: PARTS_PACK, asset: "door-plank", floor: "ground", x: 192, y: 160 };
  const startPath = "Boards/start.tkrscn";
  const insidePath = "Boards/inside.tkrscn";
  const [outsideOutputs, insideOutputs] = await Promise.all([
    compile(startPath, baseScene({
      start: { x: 192, y: 256 },
      packs: [cottage],
      triggers: [entranceTrigger("cottage-door", "enter.prg", cottageDoor, cottage.x, cottage.y)],
    })),
    compile(insidePath, baseScene({
      start: { x: 192, y: 200 },
      packs: [plank],
      triggers: [entranceTrigger("plank-door", "leave.prg", plankDoor, plank.x, plank.y)],
    })),
  ]);
  const run = runSceneryLaunch({
    captureScreen: false,
    files: gameFiles({
      outputs: outputsFor(outsideOutputs, insideOutputs),
      programs: {
        "enter.prg": "entered = 1\nsend(\"inside.brd\", 6, 6, 1)\n",
        "leave.prg": "end()\n",
      },
    }),
    mainFile: "main.gam",
    gameIdentity: "epic33-door-entry",
    width: 384,
    height: 384,
    ticks: 26,
    inputs: [
      { tick: 1, event: { kind: "key", name: "UP", code: "ArrowUp", char: null, down: true } },
      { tick: 23, event: { kind: "key", name: "UP", code: "ArrowUp", char: null, down: false } },
    ],
  });
  equal(run.state.vm.globals.entered, 1, `the cottage entrance program runs: ${JSON.stringify({ player: run.state.sprites.players.map(({ x, y, movement }) => ({ x, y, movement })), board: run.state.world.board?.key, triggers: run.state.triggers, tick: run.state.time.tick, diagnostics: run.diagnostics })}`);
  equal(run.state.world.board?.key, assetKey("boards/inside.brd"), "the cottage sends the Hero to the compiled interior board");
  const player = run.state.sprites.players[0];
  ok(player !== undefined);
  equal(player.x, 176, "the entry script's tile destination becomes the compiled interior arrival");
  equal(player.y, 191, "the entry script's tile destination is visible after its final held-input pixel");
  ok(run.diagnostics.length === 0, JSON.stringify(run.diagnostics));
});

test("the released plank entrance sends the Hero back to the exterior arrival", async () => {
  const cottageDoor = entrance(BUILDINGS_PACK, "timber-cottage");
  const plankDoor = entrance(PARTS_PACK, "door-plank");
  const cottage = { instanceId: "cottage", pack: BUILDINGS_PACK, asset: "timber-cottage", floor: "ground", x: 192, y: 240 };
  const plank = { instanceId: "plank-door", pack: PARTS_PACK, asset: "door-plank", floor: "ground", x: 192, y: 160 };
  const startPath = "Boards/start.tkrscn";
  const insidePath = "Boards/inside.tkrscn";
  const [outsideOutputs, insideOutputs] = await Promise.all([
    compile(startPath, baseScene({
      start: { x: 192, y: 320 },
      packs: [cottage],
      triggers: [entranceTrigger("cottage-door", "enter.prg", cottageDoor, cottage.x, cottage.y)],
    })),
    compile(insidePath, baseScene({
      start: { x: 192, y: 192 },
      packs: [plank],
      triggers: [entranceTrigger("plank-door", "leave.prg", plankDoor, plank.x, plank.y)],
    })),
  ]);
  const run = runSceneryLaunch({
    captureScreen: false,
    files: gameFiles({
      outputs: outputsFor(outsideOutputs, insideOutputs),
      programs: {
        "enter.prg": "end()\n",
        "leave.prg": "returned = 1\nsend(\"start.brd\", 6, 10, 1)\n",
      },
      initBoard: "inside.brd",
    }),
    mainFile: "main.gam",
    gameIdentity: "epic33-door-return",
    width: 384,
    height: 384,
    ticks: 26,
    inputs: [
      { tick: 1, event: { kind: "key", name: "UP", code: "ArrowUp", char: null, down: true } },
      { tick: 23, event: { kind: "key", name: "UP", code: "ArrowUp", char: null, down: false } },
    ],
  });
  equal(run.state.vm.globals.returned, 1, `the plank-door return program runs: ${JSON.stringify({ board: run.state.world.board?.key, player: run.state.sprites.players.map(({ x, y, movement }) => ({ x, y, movement })), triggers: run.state.triggers, tick: run.state.time.tick, diagnostics: run.diagnostics })}`);
  equal(run.state.world.board?.key, assetKey("boards/start.brd"), "the plank door sends the Hero to the compiled exterior board");
  const player = run.state.sprites.players[0];
  ok(player !== undefined);
  equal(player.x, 176, "the return script's tile destination becomes the compiled exterior arrival");
  equal(player.y, 319, "the return script's tile destination is visible after its final held-input pixel");
  ok(run.diagnostics.length === 0, JSON.stringify(run.diagnostics));
});

test("the compiled supplied tree renders its actual canopy gap and opaque leaves over the supplied Hero", async () => {
  const scenePath = "Boards/start.tkrscn";
  const tree = pack(NATURE_PACK);
  const treeAsset = tree.assets.find(({ id }) => id === "archive-deciduous-tree");
  ok(treeAsset !== undefined);
  const anchorX = 136;
  const anchorY = 160;
  const placement = { instanceId: "tree", pack: NATURE_PACK, asset: treeAsset.id, floor: "canopy", x: anchorX, y: anchorY };
  const underPoints = treeAsset.under![0]!.points.map(([x, y]) => ({ x: anchorX + x, y: anchorY + y }));
  const outputs = await compile(scenePath, baseScene({ start: { x: anchorX - 16, y: anchorY - 16 }, packs: [placement], canopyLayer: true }));
  const board = decodedBoard(boardBytes(outputs, scenePath), "Boards/start.brd");
  const treeImage = board.images[0];
  ok(treeImage !== undefined);
  const underVector = board.vectors.find(({ attributes, points }) => attributes === treeAsset.under![0]!.attributes && points.length === underPoints.length && points.every((point, index) => point.x === underPoints[index]!.x && point.y === underPoints[index]!.y));
  ok(underVector !== undefined, "compiled board contains the exact released canopy vector");
  equal(treeImage.layer, 2, "the released tree canopy is compiled on the upper board layer");
  equal(underVector.layer, treeImage.layer, "the canopy and under vector are compiled on the same upper layer");

  const outputsAndFiles = gameFiles({ outputs });
  const runtime = runSceneryLaunch({ files: outputsAndFiles, mainFile: "main.gam", gameIdentity: "epic33-canopy", width: 384, height: 384, ticks: 4, captureScreen: true });
  const player = runtime.state.sprites.players[0];
  ok(player !== undefined);
  const drawList = runtime.engine.drawList(0, { shading: true, images: true, sprites: true });
  const heroBlit = drawList.commands.find((command) => command.kind === "blit" && "asset" in command.source && command.source.asset === assetKey(`bitmap/${HERO_IMAGE}`));
  ok(heroBlit?.kind === "blit" && "asset" in heroBlit.source, "the real draw list contains the Hero's supplied animation frame");
  const treeBlit = drawList.commands.find((command) => command.kind === "blit" && "asset" in command.source && command.source.asset === assetKey(`bitmap/${treeImage.file}`));
  ok(treeBlit?.kind === "blit" && "asset" in treeBlit.source, "the real draw list contains the compiled tree image");
  ok(player.layer < treeImage.layer, "the Hero is on the lower ground layer and the released canopy is above it");
  const treeBytes = outputsAndFiles.get(assetKey(`bitmap/${treeImage.file}`));
  ok(treeBytes !== undefined, `the compiled board's generated tree crop is in the runtime package: ${treeImage.file}`);
  const treeTexture = decodeAssetTexture(assetKey(`bitmap/${treeImage.file}`), treeBytes);
  ok(treeTexture !== null && treeTexture.w === 96 && treeTexture.h === 96, "the renderer receives the released 96x96 tree crop");
  const heroBytes = outputsAndFiles.get(assetKey(`bitmap/${HERO_IMAGE}`));
  ok(heroBytes !== undefined);
  const heroTexture = decodeAssetTexture(assetKey(`bitmap/${HERO_IMAGE}`), heroBytes);
  ok(heroTexture !== null && heroTexture.w === 32 && heroTexture.h === 64, "the renderer receives the supplied Hero frame");
  const treeRgba = treeTexture.rgba;
  const heroRgba = heroTexture.rgba;
  const actorLeft = heroBlit.dst.x;
  const actorTop = heroBlit.dst.y;
  const actorWidth = heroBlit.dst.w;
  const actorHeight = heroBlit.dst.h;
  const treeLeft = treeBlit.dst.x;
  const treeTop = treeBlit.dst.y;
  const treeWidth = treeBlit.dst.w;
  const treeHeight = treeBlit.dst.h;
  const screenUnderPoints = underPoints.map(({ x, y }) => ({ x: x + treeLeft - treeImage.left, y: y + treeTop - treeImage.top }));
  const treeKey = [treeImage.transparent.r, treeImage.transparent.g, treeImage.transparent.b];
  let selectedGap: { x: number; y: number; actor: readonly number[] } | undefined;
  let underSamples = 0;
  let actorSamples = 0;
  let transparentSamples = 0;
  let opaqueSamples = 0;
  let selectedLeaf: { x: number; y: number; actor: readonly number[]; leaf: readonly number[] } | undefined;
  for (let y = Math.max(actorTop, treeTop); y < Math.min(actorTop + actorHeight, treeTop + treeHeight); y += 1) {
    let rowGap: { x: number; actor: readonly number[] } | undefined;
    let rowLeaf: { x: number; actor: readonly number[]; leaf: readonly number[] } | undefined;
    for (let x = Math.max(actorLeft, treeLeft); x < Math.min(actorLeft + actorWidth, treeLeft + treeWidth); x += 1) {
      if (!pointInPolygon(x + 0.5, y + 0.5, screenUnderPoints)) continue;
      underSamples += 1;
      const actorX = heroBlit.src.x + Math.floor((x - actorLeft) * heroBlit.src.w / actorWidth);
      const actorY = heroBlit.src.y + Math.floor((y - actorTop) * heroBlit.src.h / actorHeight);
      const treeX = treeBlit.src.x + Math.floor((x - treeLeft) * treeBlit.src.w / treeWidth);
      const treeY = treeBlit.src.y + Math.floor((y - treeTop) * treeBlit.src.h / treeHeight);
      if (actorX < 0 || actorX >= heroTexture.w || actorY < 0 || actorY >= heroTexture.h) continue;
      if (treeX < 0 || treeX >= treeTexture.w || treeY < 0 || treeY >= treeTexture.h) continue;
      const actorPixel = rgbaAt(heroRgba, heroTexture.w, actorX, actorY);
      if (actorPixel[3] === 0 || equalsRgba(actorPixel.slice(0, 3), [255, 0, 255])) continue;
      actorSamples += 1;
      const treePixel = rgbaAt(treeRgba, treeTexture.w, treeX, treeY);
      if (treePixel[3] === 0 || equalsRgba(treePixel.slice(0, 3), treeKey)) {
        transparentSamples += 1;
        rowGap ??= { x, actor: actorPixel };
      } else {
        opaqueSamples += 1;
        rowLeaf ??= { x, actor: actorPixel, leaf: treePixel };
      }
      if (rowGap !== undefined && rowLeaf !== undefined && Math.abs(rowGap.x - rowLeaf.x) <= 8) {
        selectedGap = { ...rowGap, y };
        selectedLeaf = { ...rowLeaf, y };
        break;
      }
    }
    if (selectedLeaf !== undefined) break;
  }
  ok(selectedGap !== undefined && selectedLeaf !== undefined, `the supplied tree has an actor-overlapped transparent gap adjacent to opaque canopy inside its walk-behind polygon: ${JSON.stringify({ actor: { x: player.x, y: player.y, dst: heroBlit.dst, src: heroBlit.src }, tree: { dst: treeBlit.dst, src: treeBlit.src, rect: treeImage, under: screenUnderPoints }, samples: { underSamples, actorSamples, transparentSamples, opaqueSamples } })}`);
  const screenPixel = (x: number, y: number) => rgbaAt(runtime.screen.rgba, runtime.screen.width, x, y);
  const groundPlacement = { ...placement, floor: "ground" };
  const groundOutputs = await compile(scenePath, baseScene({ start: { x: anchorX - 16, y: anchorY - 16 }, packs: [groundPlacement] }));
  const groundOnlyOutputs = await compile(scenePath, baseScene({ start: { x: 32, y: 32 }, packs: [groundPlacement] }));
  const groundOnly = runSceneryLaunch({
    files: gameFiles({ outputs: groundOnlyOutputs }),
    mainFile: "main.gam",
    gameIdentity: "epic33-canopy-ground-only",
    width: 384,
    height: 384,
    ticks: 4,
    captureScreen: true,
  });
  const groundBoard = decodedBoard(boardBytes(groundOutputs, scenePath), "Boards/start.brd");
  const groundVector = groundBoard.vectors.find(({ attributes, points }) => attributes === treeAsset.under![0]!.attributes && points.length === underPoints.length && points.every((point, index) => point.x === underPoints[index]!.x && point.y === underPoints[index]!.y));
  ok(groundVector !== undefined, "the same-floor board contains the exact released under vector");
  equal(groundVector.layer, 1, "the same-floor under vector is on Hero's ground layer");
  const boardPath = `${scenePath.slice(0, -7)}.brd`;
  const withoutUnderBytes = unwrap(writeBoard({ ...groundBoard, vectors: groundBoard.vectors.filter((vector) => vector !== groundVector) }));
  const withoutUnderOutputs = groundOutputs.map((output) => output.path === boardPath ? { ...output, bytes: withoutUnderBytes } : output);
  const withoutUnder = runSceneryLaunch({
    files: gameFiles({ outputs: withoutUnderOutputs }),
    mainFile: "main.gam",
    gameIdentity: "epic33-canopy-without-under",
    width: 384,
    height: 384,
    ticks: 4,
    captureScreen: true,
  });
  const actorAtGap = rgbaAt(withoutUnder.screen.rgba, withoutUnder.screen.width, selectedGap.x, selectedGap.y);
  const actorAtLeaf = rgbaAt(withoutUnder.screen.rgba, withoutUnder.screen.width, selectedLeaf.x, selectedLeaf.y);
  deepEqual(screenPixel(selectedGap.x, selectedGap.y), actorAtGap, "higher-layer canopy gaps preserve the Hero pixel from the same-position control");
  equal(selectedLeaf.leaf[3], 255, "the selected supplied leaf pixel is fully opaque");
  const expectedPromotedPixel = selectedLeaf.leaf.map((leaf, channel) => channel === 3
    ? 255
    : Math.floor((actorAtLeaf[channel]! * 50 + leaf * 50 + 50) / 100));
  deepEqual(screenPixel(selectedLeaf.x, selectedLeaf.y), expectedPromotedPixel, "E-31 translucently redraws the opaque higher-layer leaf over the Hero");

  const sameFloor = runSceneryLaunch({
    files: gameFiles({ outputs: groundOutputs }),
    mainFile: "main.gam",
    gameIdentity: "epic33-canopy-same-floor",
    width: 384,
    height: 384,
    ticks: 4,
    captureScreen: true,
  });
  const sameFloorDrawList = sameFloor.engine.drawList(0, { shading: true, images: true, sprites: true });
  const sameFloorTreeImage = groundBoard.images.find(({ file }) => file === treeImage.file);
  ok(sameFloorTreeImage !== undefined);
  const sameFloorTreeBlit = sameFloorDrawList.commands.find((command) => command.kind === "blit" && "asset" in command.source && command.source.asset === assetKey(`bitmap/${sameFloorTreeImage.file}`));
  const sameFloorHeroBlit = sameFloorDrawList.commands.find((command) => command.kind === "blit" && "asset" in command.source && command.source.asset === assetKey(`bitmap/${HERO_IMAGE}`));
  ok(sameFloorTreeBlit?.kind === "blit" && "asset" in sameFloorTreeBlit.source);
  ok(sameFloorHeroBlit?.kind === "blit" && "asset" in sameFloorHeroBlit.source);
  const sameFloorUnderPoints = underPoints.map(({ x, y }) => ({ x: x + sameFloorTreeBlit.dst.x - sameFloorTreeImage.left, y: y + sameFloorTreeBlit.dst.y - sameFloorTreeImage.top }));
  let sameFloorGap: { x: number; y: number; actor: readonly number[] } | undefined;
  let sameFloorLeaf: { x: number; y: number; actor: readonly number[]; leaf: readonly number[] } | undefined;
  for (let y = Math.max(sameFloorHeroBlit.dst.y, sameFloorTreeBlit.dst.y); y < Math.min(sameFloorHeroBlit.dst.y + sameFloorHeroBlit.dst.h, sameFloorTreeBlit.dst.y + sameFloorTreeBlit.dst.h); y += 1) {
    let rowGap: { x: number; actor: readonly number[] } | undefined;
    let rowLeaf: { x: number; actor: readonly number[]; leaf: readonly number[] } | undefined;
    for (let x = Math.max(sameFloorHeroBlit.dst.x, sameFloorTreeBlit.dst.x); x < Math.min(sameFloorHeroBlit.dst.x + sameFloorHeroBlit.dst.w, sameFloorTreeBlit.dst.x + sameFloorTreeBlit.dst.w); x += 1) {
      if (!pointInPolygon(x + 0.5, y + 0.5, sameFloorUnderPoints)) continue;
      const actorX = sameFloorHeroBlit.src.x + Math.floor((x - sameFloorHeroBlit.dst.x) * sameFloorHeroBlit.src.w / sameFloorHeroBlit.dst.w);
      const actorY = sameFloorHeroBlit.src.y + Math.floor((y - sameFloorHeroBlit.dst.y) * sameFloorHeroBlit.src.h / sameFloorHeroBlit.dst.h);
      const treeX = sameFloorTreeBlit.src.x + Math.floor((x - sameFloorTreeBlit.dst.x) * sameFloorTreeBlit.src.w / sameFloorTreeBlit.dst.w);
      const treeY = sameFloorTreeBlit.src.y + Math.floor((y - sameFloorTreeBlit.dst.y) * sameFloorTreeBlit.src.h / sameFloorTreeBlit.dst.h);
      const actor = rgbaAt(heroRgba, heroTexture.w, actorX, actorY);
      if (actor[3] === 0 || equalsRgba(actor.slice(0, 3), [255, 0, 255])) continue;
      const leaf = rgbaAt(treeRgba, treeTexture.w, treeX, treeY);
      if (leaf[3] === 0 || equalsRgba(leaf.slice(0, 3), treeKey)) rowGap ??= { x, actor };
      else rowLeaf ??= { x, actor, leaf };
      if (rowGap !== undefined && rowLeaf !== undefined && Math.abs(rowGap.x - rowLeaf.x) <= 8) {
        sameFloorGap = { ...rowGap, y };
        sameFloorLeaf = { ...rowLeaf, y };
        break;
      }
    }
    if (sameFloorLeaf !== undefined) break;
  }
  ok(sameFloorGap !== undefined && sameFloorLeaf !== undefined, `same-floor supplied canopy has a transparent gap adjacent to an opaque leaf under its vector: ${JSON.stringify({ tree: sameFloorTreeImage, points: sameFloorUnderPoints })}`);
  const sameFloorNoVectorGap = rgbaAt(withoutUnder.screen.rgba, withoutUnder.screen.width, sameFloorGap.x, sameFloorGap.y);
  const sameFloorNoVectorLeaf = rgbaAt(withoutUnder.screen.rgba, withoutUnder.screen.width, sameFloorLeaf.x, sameFloorLeaf.y);
  const sameFloorGapPixel = rgbaAt(sameFloor.screen.rgba, sameFloor.screen.width, sameFloorGap.x, sameFloorGap.y);
  const sameFloorLeafPixel = rgbaAt(sameFloor.screen.rgba, sameFloor.screen.width, sameFloorLeaf.x, sameFloorLeaf.y);
  const groundAtGap = rgbaAt(groundOnly.screen.rgba, groundOnly.screen.width, sameFloorGap.x, sameFloorGap.y);
  const groundAtLeaf = rgbaAt(groundOnly.screen.rgba, groundOnly.screen.width, sameFloorLeaf.x, sameFloorLeaf.y);
  deepEqual(sameFloorGapPixel, sameFloorGap.actor.map((actor, channel) => channel === 3
    ? 255
    : Math.floor((actor * 50 + groundAtGap[channel]! * 50 + 50) / 100)), "the Hero remains visible at 50% through the transparent gap over the promoted ground tile");
  deepEqual(sameFloorLeafPixel, sameFloorLeaf.actor.map((actor, channel) => channel === 3
    ? 255
    : Math.floor((actor * 50 + groundAtLeaf[channel]! * 50 + 50) / 100)), "the released same-floor under vector translucently redraws the opaque leaf");
  ok(!equalsRgba(sameFloorLeafPixel, sameFloorNoVectorLeaf), "removing only the released under vector changes the same-floor leaf pixel");
});
