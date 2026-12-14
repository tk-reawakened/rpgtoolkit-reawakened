/**
 * Performance budget for the presented screen (docs/adr/0036-performance-budgets.md). A player that only shows frames
 * must not also draw each one on the CPU: the pixels of surface 0 are computed when something reads them
 * (docs/spec/engine/runners.md#surface-read-and-state-hash). The budget counts replayed draw lists, never time.
 */

import { deepEqual, equal, ok } from "node:assert/strict";
import test from "node:test";
import { TextEncoder } from "node:util";
import {
  assetKey, createAssetIndex, createEmptyBoard, createEmptyMainFile, createEngine, PACKAGE_ROOT, rasterize, writeBoard, writeMainFile,
  type InputRecord, type SurfaceId,
} from "../src/index.ts";
import { drawListsRasterizedForDiagnostics } from "../src/raster/raster.ts";
import { SCRIPT_SCREEN } from "../src/raster/surfaces.ts";

/** Frames shown without anything reading the screen replay no draw list on the CPU. */
const UNREAD_FRAME_RASTER_BUDGET = 0;
const SCREEN = 0 as SurfaceId;

/** A live-player engine on an empty board, with a debug marker the test moves to change the frame. The camera starts at 32, 32. */
function movingScene() {
  const board = writeBoard({ ...createEmptyBoard(), sizeX: 2, sizeY: 2 });
  if (!board.ok) throw new Error(board.error.message);
  const marker = { destination: { x: 48, y: 48 }, pathColor: { r: 200, g: 100, b: 50 } };
  const engine = createEngine({
    seed: 1, assetIndex: createAssetIndex(["Boards/start.brd"]), assetRoot: PACKAGE_ROOT, initialBoard: "start.brd", width: 32, height: 32, maxTicks: 100,
    include: { shading: true, images: true, sprites: true }, stateHashInReports: "on-request", debug: { drawVectorsFlags: 8, ...marker },
  });
  const first = engine.advance(1, []);
  engine.advance(1, first.requests.flatMap((request) => request.kind === "asset"
    ? [{ tick: first.tickAfter, event: { kind: "asset" as const, reqId: request.reqId, bytes: request.key === assetKey("boards/start.brd") ? new Uint8Array(board.value) : null } }]
    : []));
  let rev = 0;
  for (let at = 0; at < 64; at += 1) if (engine.surfacePixels(SCREEN, at) !== null) rev = at;
  return { engine, marker, rev };
}

test("budget: frames nothing reads replay no draw list, and still get their own revision", () => {
  const { engine, marker, rev } = movingScene();
  const before = drawListsRasterizedForDiagnostics();
  for (let step = 1; step <= 20; step += 1) {
    marker.destination.x = 44 + (step % 10);
    engine.advance(1, []);
  }
  const rasterized = drawListsRasterizedForDiagnostics() - before;
  ok(rasterized <= UNREAD_FRAME_RASTER_BUDGET, `20 unread frames replayed ${rasterized} draw lists; budget ${UNREAD_FRAME_RASTER_BUDGET}`);
  ok(engine.surfacePixels(SCREEN, rev + 20) !== null, "each changed frame is committed as a new revision");
  equal(engine.surfacePixels(SCREEN, rev + 19), null, "an older revision is gone");
  engine.surfacePixels(SCREEN, rev + 20);
  equal(drawListsRasterizedForDiagnostics() - before, 1, "reading the screen twice computes its pixels once");
});

test("a frame read late has the pixels of the moment it was committed", () => {
  const { engine, marker, rev } = movingScene();
  marker.destination.x = 52;
  engine.advance(1, []);
  const expected = rasterize(engine.drawList(0, { shading: true, images: true, sprites: true }), new Map());
  equal(expected.error, null);
  ok(expected.rgba.includes(200), "the marker is on the screen");
  // The composed command holds this colour object itself, so an uncopied draw list would change with it.
  marker.pathColor.r = 1;
  marker.destination.x = 40;
  deepEqual(engine.surfacePixels(SCREEN, rev + 1)?.rgba, expected.rgba);
});

/** A 32x32 project whose board program widens a bar on the script screen every few ticks, so each frame blits a persistent surface. */
function scriptDrawnScene() {
  const empty = createEmptyBoard();
  const board = writeBoard({ ...empty, sizeX: 2, sizeY: 2, properties: { ...empty.properties, enterPrg: "enter.prg" } });
  const main = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, initBoard: "start.brd" });
  if (!board.ok || !main.ok) throw new Error("the fixture did not encode");
  const files = new Map([
    [assetKey("main.gam"), main.value],
    [assetKey("boards/start.brd"), new Uint8Array(board.value)],
    [assetKey("prg/enter.prg"), new TextEncoder().encode("colorrgb(200, 100, 50)\nx! = 0\nwhile (x! < 30)\n{\nx! = x! + 1\nfillrect(0, 0, x!, 3)\ndelay(0.02)\n}\n")],
  ]);
  const engine = createEngine({
    seed: 1, assetIndex: createAssetIndex(["main.gam", "Boards/start.brd", "Prg/enter.prg"]), assetRoot: PACKAGE_ROOT, mainFile: "main.gam", gameIdentity: "script-frame",
    width: 32, height: 32, maxTicks: 100, include: { shading: true, images: true, sprites: true }, stateHashInReports: "on-request",
    startup: { presence: { hasPlayer: () => true }, savedGame: { load: () => ({ kind: "missing" }), restored: () => false } },
  });
  let inputs: InputRecord[] = [];
  const advance = () => {
    const report = engine.advance(1, inputs);
    inputs = report.requests.flatMap((request) => request.kind === "asset"
      ? [{ tick: report.tickAfter, event: { kind: "asset" as const, reqId: request.reqId, bytes: files.get(request.key) ?? null } }]
      : []);
  };
  const surfaceBlit = () => engine.drawList(0).commands.find((command) => command.kind === "blit" && "surface" in command.source && command.source.surface === SCRIPT_SCREEN);
  // Until the program first draws, its frames are made from the previous screen, which does read that screen's pixels.
  for (let tick = 0; tick < 30 && surfaceBlit() === undefined; tick += 1) advance();
  ok(surfaceBlit() !== undefined, "the frame draws from a persistent surface");
  return { advance, surfaceBlit };
}

test("budget: frames that draw from a script's surface, as a menu does, replay no draw list when nothing reads them", () => {
  const { advance, surfaceBlit } = scriptDrawnScene();
  const seen = new Set<string>();
  const before = drawListsRasterizedForDiagnostics();
  for (let step = 0; step < 20; step += 1) {
    advance();
    seen.add(JSON.stringify(surfaceBlit()));
  }
  ok(seen.size >= 5, `the surface kept changing (${seen.size} revisions)`);
  const rasterized = drawListsRasterizedForDiagnostics() - before;
  ok(rasterized <= UNREAD_FRAME_RASTER_BUDGET, `20 unread frames replayed ${rasterized} draw lists; budget ${UNREAD_FRAME_RASTER_BUDGET}`);
});

/**
 * Boot a project whose start-up program draws and ends, and whose board then starts a program that copies the screen.
 * A host phase registration can hold on to the state, so such an engine computes every frame at once: it is the
 * reference for the engine that puts the work off.
 */
function bootedProject(eager: boolean, ticks: number, readAt: number | null) {
  const main = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "start.prg", initBoard: "start.brd" });
  const empty = createEmptyBoard();
  const board = writeBoard({ ...empty, sizeX: 4, sizeY: 4, properties: { ...empty.properties, enterPrg: "enter.prg", backgroundColour: { r: 10, g: 20, b: 30 } } });
  if (!main.ok || !board.ok) throw new Error("the fixture did not encode");
  const text = new TextEncoder();
  const files = new Map([
    [assetKey("main.gam"), main.value],
    [assetKey("boards/start.brd"), new Uint8Array(board.value)],
    [assetKey("prg/start.prg"), text.encode("colorrgb(200, 100, 50)\nfillrect(0, 0, 4, 4)\nend()\n")],
    [assetKey("prg/enter.prg"), text.encode("delay(0.1)\ncnv! = createcanvas(8, 8)\ncanvasgetscreen(cnv!)\ngetpixel(2, 2, seenR, seenG, seenB)\ncolorrgb(9, 8, 7)\nfillrect(1, 1, 3, 3)\nend()\n")],
  ]);
  const engine = createEngine({
    seed: 1, assetIndex: createAssetIndex(["main.gam", "Boards/start.brd", "Prg/start.prg", "Prg/enter.prg"]), assetRoot: PACKAGE_ROOT,
    mainFile: "main.gam", gameIdentity: "deferred-frame", width: 32, height: 32, maxTicks: 100, include: { shading: true, images: true, sprites: true },
    startup: { presence: { hasPlayer: () => true }, savedGame: { load: () => ({ kind: "missing" }), restored: () => false } },
    ...(eager ? { phaseRegistrations: [{ phase: "animation" as const, run() { /* observes only */ } }] } : {}),
  });
  let inputs: InputRecord[] = [];
  const hashes: string[] = [];
  for (let tick = 0; tick < ticks; tick += 1) {
    const report = engine.advance(1, inputs);
    hashes.push(report.stateHash);
    inputs = report.requests.flatMap((request) => request.kind === "asset"
      ? [{ tick: report.tickAfter, event: { kind: "asset" as const, reqId: request.reqId, bytes: files.get(request.key) ?? null } }]
      : []);
    if (tick === readAt) for (let rev = 0; rev < 64; rev += 1) engine.surfacePixels(SCREEN, rev);
  }
  const screens = Array.from({ length: 64 }, (_, rev) => engine.surfacePixels(SCREEN, rev)?.rgba ?? null);
  return { hashes, screens };
}

test("putting the pixels off changes no screen, script capture or state hash across program starts and ends", () => {
  const seen = new Set<string>();
  for (const ticks of [3, 4, 6, 9, 10, 11, 12, 14, 20]) {
    const reference = bootedProject(true, ticks, null);
    deepEqual(bootedProject(false, ticks, null), reference, `unread for ${ticks} ticks`);
    deepEqual(bootedProject(false, ticks, 5), reference, `read once on the way to tick ${ticks}`);
    seen.add(String(reference.screens.find((screen) => screen !== null)?.slice((32 + 2) * 4, (32 + 2) * 4 + 4)));
  }
  ok(seen.size >= 2, `the run passes through different screens (${[...seen].join(" | ")})`);
});
