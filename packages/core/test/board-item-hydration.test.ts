// Authored-board item hydration, program precedence and item-owned multitask thread (E-45).
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { TextDecoder, TextEncoder } from "node:util";
import {
  ANIMATION_MAGIC,
  assetKey,
  createAssetIndex,
  createEmptyBoard,
  createEmptyCharacter,
  createEmptyItem,
  createEmptyMainFile,
  createEngine,
  createSpriteRuntime,
  fileProgramRef,
  IR_VERSION,
  inputPhaseRegistration,
  movementPhaseRegistration,
  PACKAGE_ROOT,
  projectGameLedger,
  resolveProgram,
  restoreRecoveryCandidate,
  startProgram,
  triggerPhaseRegistration,
  writeAnimation,
  writeBoard,
  writeCharacter,
  writeItem,
  writeMainFile,
  type AssetKey,
  type Engine,
  type GameState,
  type InputRecord,
  type SurfaceId,
  type SurfacePixels,
} from "../src/index.ts";
import { encodePng } from "./battle-ui-rig.ts";

const encoder = new TextEncoder();
const tokenPixels = new Uint8Array(32 * 32 * 4);
for (let i = 0; i < tokenPixels.length; i += 4) tokenPixels.set([20, 180, 40, 255], i);
const tokenAnimation = writeAnimation({
  magic: ANIMATION_MAGIC,
  major: 2,
  minor: 3,
  width: 32,
  height: 32,
  frames: [{ image: "token.png", transparent: { r: 255, g: 255, b: 255 }, sound: "" }],
  delay: 0,
  residue: new Uint8Array(),
});
if (!tokenAnimation.ok) throw new Error(tokenAnimation.error.message);
const item = {
  ...createEmptyItem(),
  major: 2,
  minor: 7,
  speed: 0.05,
  idleTime: 3,
  customStances: [],
  name: "Authored token",
  // The entry spot is occupied. The activation zone reaches an adjacent tile;
  // its collision base, like the demo pickups', covers only the token's feet.
  vectorBases: [
    { points: [{ x: -15, y: -15 }, { x: 15, y: -15 }, { x: 15, y: 0 }, { x: -15, y: 0 }] },
    { points: [{ x: -36, y: -36 }, { x: 36, y: -36 }, { x: 36, y: 28 }, { x: -36, y: 28 }] },
  ],
  activationProgram: "item-activation.prg",
  multitaskProgram: "item-multitask.prg",
  movementAnimations: Array(8).fill("token.anm"),
  idleAnimations: Array(8).fill("token.anm"),
};
function placement(overrides = true) {
  return {
    itemFile: "token.itm",
    activationPrg: overrides ? "board-activation.prg" : "",
    multitaskPrg: overrides ? "board-multitask.prg" : "",
    initialVar: "",
    initialValue: "",
    finalVar: "",
    finalValue: "",
    loadingVar: "",
    loadingValue: "",
    activate: 0,
    activationType: 1,
    x: 48,
    y: 63,
    layer: 1,
    reserved: -1,
  };
}

function authoredBoard(overrides = true, separatePlayer = false) {
  return {
    ...createEmptyBoard(),
    sizeX: 10,
    sizeY: 10,
    sizeL: 1,
    tileMatrix: Array(100).fill(0),
    tileRuns: [{ lutIndex: 0, count: 100, marker: true }],
    sprites: [placement(overrides)],
    layerTitles: ["", ""],
    properties: { ...createEmptyBoard().properties, start: { x: separatePlayer ? 200 : 48, y: 63, layer: 0 } },
  };
}

function setup(overrides = true, multitask = "boardMultitask = boardMultitask + 1\nend()\n", separatePlayer = false, specialLoading = false, recoveryCandidate?: Uint8Array, startupProgram?: string): { engine: Engine; files: Map<AssetKey, Uint8Array>; state: () => GameState } {
  const initialBoard = authoredBoard(overrides, separatePlayer);
  const board = specialLoading ? { ...initialBoard, sprites: [{ ...initialBoard.sprites[0]!, loadingVar: "__proto__", loadingValue: "5" }] } : initialBoard;
  const files = new Map<AssetKey, Uint8Array>();
  const mainKey = assetKey("main.gam");
  const boardKey = assetKey("Boards/start.brd");
  const itemKey = assetKey("Item/token.itm");
  const main = {
    ...createEmptyMainFile(), major: 2, minor: 9, initBoard: "start.brd", initChar: "hero.tem",
    movementControls: 1, movementScanCodes: [0xcd, 0, 0xd0, 0, 0xcb, 0, 0xc8, 0],
    startupPrg: specialLoading || startupProgram !== undefined ? "startup.prg" : "",
  };
  const characterBytes = writeCharacter({
    ...createEmptyCharacter(),
    minor: 7,
    name: "Hero",
    movementAnimations: Array(8).fill(""),
    battleStances: Array(6).fill(""),
    idleAnimations: Array(8).fill(""),
    idleTime: 0,
    speed: 0.05,
  });
  const boardBytes = writeBoard(board);
  const itemBytes = writeItem(item);
  const mainBytes = writeMainFile(main);
  if (!boardBytes.ok) throw new Error(boardBytes.error.message);
  if (!itemBytes.ok) throw new Error(itemBytes.error.message);
  if (!mainBytes.ok) throw new Error(mainBytes.error.message);
  if (!characterBytes.ok) throw new Error(characterBytes.error.message);
  if (!tokenAnimation.ok) throw new Error(tokenAnimation.error.message);
  files.set(mainKey, mainBytes.value);
  files.set(boardKey, boardBytes.value);
  files.set(itemKey, itemBytes.value);
  files.set(assetKey("Chrs/hero.tem"), characterBytes.value);
  files.set(assetKey("Misc/token.anm"), tokenAnimation.value);
  files.set(assetKey("Bitmap/token.png"), encodePng(32, 32, tokenPixels));
  for (const [name, source] of Object.entries({
    "board-activation.prg": "boardActivation = 1\nend()\n",
    "item-activation.prg": "itemActivation = 1\nend()\n",
    "board-multitask.prg": multitask,
    "startup.prg": startupProgram ?? "__proto__ = 5\nend()\n",
    "item-multitask.prg": "itemMultitask = itemMultitask + 1\nend()\n",
  })) files.set(assetKey(`Prg/${name}`), encoder.encode(source));
  const index = createAssetIndex([...files.keys()]);
  const loader = { index, root: PACKAGE_ROOT, read: (key: AssetKey) => files.get(key) };
  const spriteRuntime = createSpriteRuntime();
  let latest: GameState | null = null;
  const engine = createEngine({
    seed: 11,
    assetIndex: index,
    assetRoot: PACKAGE_ROOT,
    mainFile: "main.gam",
    gameIdentity: "board-item-hydration-test",
    input: { bindings: { keys: { Enter: "ENTER", ArrowRight: "right", ArrowDown: "down" } } },
    startup: { presence: { hasPlayer: () => spriteRuntime.hasPlayer() }, savedGame: { load: () => ({ kind: "missing" as const }), restored: () => false } },
    width: 320,
    height: 240,
    maxTicks: 600,
    include: { shading: true, images: true, sprites: true },
    ...(recoveryCandidate === undefined ? {} : { recoveryCandidate }),
    spriteRuntime,
    phaseRegistrations: [
      inputPhaseRegistration(),
      movementPhaseRegistration(),
      triggerPhaseRegistration({ programRef: (name) => resolveProgram(loader, name) === undefined ? null : fileProgramRef(loader, name) }),
      { phase: "audio", run: (state) => { latest = state; } },
    ],
  });
  return { engine, files, state: () => { if (latest === null) throw new Error("no tick"); return latest; } };
}

function advance(engine: Engine, files: Map<AssetKey, Uint8Array>, ticks: number, inputs: readonly InputRecord[] = []): void {
  let replies = [...inputs];
  for (let guard = 0; guard < 100; guard += 1) {
    const report = engine.advance(ticks, replies);
    replies = report.requests.flatMap((request) => request.kind === "asset"
      ? [{ tick: report.tickAfter, event: { kind: "asset" as const, reqId: request.reqId, bytes: files.get(request.key) ?? null } }]
      : []);
    if (!report.loading) return;
  }
  throw new Error("asset loading did not settle");
}
function assertTokenPresented(engine: Engine): void {
  const commands = engine.drawList(0, { shading: true, images: true, sprites: true }).commands;
  const picture = commands.find((command) => command.kind === "blit"
    && "asset" in command.source && command.source.asset === assetKey("Bitmap/token.png"));
  ok(picture && picture.kind === "blit", "authored item animation presents its PNG frame");
  let screen: SurfacePixels | null = null;
  for (let revision = 0; revision < 64 && screen === null; revision += 1) screen = engine.surfacePixels(0 as SurfaceId, revision);
  ok(screen, "presented screen pixels are available");
  const pixelIndex = ((picture.dst.y + 4) * screen.w + picture.dst.x + 4) * 4;
  deepEqual(Array.from(screen.rgba.slice(pixelIndex, pixelIndex + 4)), [20, 180, 40, 255]);
}

function activate(engine: Engine, files: Map<AssetKey, Uint8Array>, state: GameState): void {
  advance(engine, files, 1, [{
    tick: state.time.tick,
    event: { kind: "key", name: "ENTER", code: "Enter", char: null, down: true },
  }]);
  advance(engine, files, 2);
}

test("board entry hydrates authored item appearance and board-level programs override item fallbacks", () => {
  const { engine, files, state: latest } = setup();
  advance(engine, files, 2);
  const state = latest();
  equal(state.sprites.items.length, 1);
  const sprite = state.sprites.items[0];
  ok(sprite);
  equal(sprite.source, "token.itm");
  equal(sprite.x, 48);
  equal(sprite.y, 63);
  equal(sprite.visible, true);
  const player = state.sprites.players[0]!;
  deepEqual([player.x, player.y], [48, 31], "boot places the player north of the occupied start; the token remains usable");
  deepEqual(sprite.visual.movement, item.movementAnimations);
  const placement = state.world.board?.items?.[0];
  ok(placement);
  equal(placement.activationPrg, "board-activation.prg");
  equal(placement.multitaskPrg, "board-multitask.prg");
  equal(sprite.multitaskProgram, "board-multitask.prg");
  ok(sprite.multitaskThread !== null, "board multitask program starts an item-owned thread on entry");
  equal(state.vm.globals.boardmultitask, 1);
  equal(state.vm.globals.itemmultitask, undefined);
  equal(state.vm.globals.boardactivation, undefined);
  equal(state.vm.globals.itemactivation, undefined);
  assertTokenPresented(engine);
  activate(engine, files, state);
  equal(latest().vm.globals.boardactivation, 1, "Enter runs the board activation override");
  equal(latest().vm.globals.itemactivation, undefined, "the item activation fallback is not run when overridden");
});
test("empty board program overrides fall back to the authored item multitask program", () => {
  const { engine, files, state: latest } = setup(false);
  advance(engine, files, 2);
  const state = latest();
  const sprite = state.sprites.items[0];
  ok(sprite);
  const boardPlacement = state.world.board?.items?.[0];
  ok(boardPlacement);
  equal(boardPlacement.activationPrg, "item-activation.prg");
  equal(sprite.multitaskProgram, "item-multitask.prg");
  ok(sprite.multitaskThread !== null);
  equal(state.vm.globals.itemmultitask, 1);
  equal(state.vm.globals.boardmultitask, undefined);
  assertTokenPresented(engine);
  activate(engine, files, state);
  equal(latest().vm.globals.itemactivation, 1, "Enter runs the item activation fallback");
  equal(latest().vm.globals.boardactivation, undefined);
});
test("a trigger can paint over the starting HUD and destroy its canvas without losing the captured background", () => {
  const { engine, files, state } = setup(true, undefined, false, false, undefined,
    "rendernow(1)\ncolorrgb(255,0,0)\nfillrect(0,0,20,20,cnvrendernow)\nend()\n");
  files.set(assetKey("Prg/board-activation.prg"), encoder.encode("killcanvas(cnvrendernow)\ncolorrgb(0,0,255)\nfillrect(0,0,4,4)\nwait()\n"));
  advance(engine, files, 6);
  const canvas = state().surfaces.renderNow;
  ok(canvas !== undefined);
  activate(engine, files, state());
  const commands = engine.drawList().commands;
  const overlay = commands.find((cmd) => cmd.kind === "blit" && "surface" in cmd.source && cmd.source.surface === canvas);
  ok(overlay?.kind === "blit" && "surface" in overlay.source);
  const paint = commands.find((cmd) => cmd.kind === "blit" && "surface" in cmd.source && cmd.source.surface !== canvas);
  ok(paint?.kind === "blit" && "surface" in paint.source);
  ok(commands.indexOf(paint) > commands.indexOf(overlay));
  equal(state().surfaces.entries[String(canvas)], undefined);
  const red = engine.surfacePixels(canvas, overlay.source.rev);
  const blue = engine.surfacePixels(paint.source.surface, paint.source.rev);
  ok(red && blue);
  deepEqual([...red.rgba.subarray(0, 4)], [255, 0, 0, 255]);
  deepEqual([...blue.rgba.subarray(0, 4)], [0, 0, 255, 255]);
});

test("Send uses the active PixelMovement walking mode when arriving on an authored item", () => {
  const { engine, files, state: latest } = setup(true, undefined, true);
  advance(engine, files, 3);
  startProgram(latest().vm, { kind: "inline", text: 'pixelmovement(1, 1)\nsend("start.brd", 2, 2, 1)\nend()\n', ir: IR_VERSION });
  advance(engine, files, 4);
  const state = latest();
  equal(state.world.movement.walking, 1, "the command changes walking mode before Send");
  const player = state.sprites.players[0];
  ok(player);
  deepEqual([player.x, player.y], [48, 47], "the active 4-pixel walking grid chooses this escape rather than the stale 32-pixel tile grid");
  equal(state.sprites.items[0]?.x, 48);
  equal(state.sprites.items[0]?.y, 63);
  advance(engine, files, 3, [{ tick: state.time.tick, event: { kind: "key", name: "RIGHT", code: "ArrowRight", char: null, down: true } }]);
  const moved = latest().sprites.players[0]!;
  ok(moved.x > 48 && moved.x < 78, "the first input walks away while still beside the token");
  advance(engine, files, 10, [
    { tick: latest().time.tick, event: { kind: "key", name: "RIGHT", code: "ArrowRight", char: null, down: false } },
    { tick: latest().time.tick, event: { kind: "key", name: "DOWN", code: "ArrowDown", char: null, down: true } },
  ]);
  const after = latest().sprites.players[0]!;
  equal(after.y, 47, "normal movement cannot bypass the authored item's collision base");
  equal(after.movement.lastStepBlocked, true, "the next input reached the blocker, not just an idle frame");
  equal(after.movement.lastStepProvenance.kind, "input");
  deepEqual([latest().sprites.items[0]?.x, latest().sprites.items[0]?.y], [48, 63]);
});

test("Send uses the tile-default walking mode when arriving on an authored item", () => {
  const { engine, files, state: latest } = setup(true, undefined, true);
  advance(engine, files, 3);
  startProgram(latest().vm, { kind: "inline", text: 'send("start.brd", 2, 2, 1)\nend()\n', ir: IR_VERSION });
  advance(engine, files, 4);
  const state = latest();
  equal(state.world.movement.walking, 0);
  const player = state.sprites.players[0];
  ok(player);
  deepEqual([player.x, player.y], [48, 31], "tile-default placement keeps the tile-grid escape");
  equal(state.sprites.items[0]?.y, 63);
});

test("an item-owned script reads and moves its own source sprite (#1253)", () => {
  const { engine, files, state: latest } = setup(true, 'itemlocation("source", startX, startY, startLayer)\nitempath("source", 0, 96, 63)\nthreadSleep(getThreadId(), 120)\nend()\n', true);
  advance(engine, files, 30);
  const state = latest();
  equal(state.vm.globals.startx, 48);
  equal(state.vm.globals.starty, 63);
  const sprite = state.sprites.items[0];
  ok(sprite);
  ok(sprite.x > 48, "the item actually moves along its own path");
});

test("a hydrated item thread uses its source and the runtime push mode together", () => {
  const { engine, files, state: latest } = setup(
    true,
    'pixelmovement(1, 1)\npushitem("source", "E", 1)\nthreadSleep(getThreadId(), 120)\nend()\n',
    true,
  );
  advance(engine, files, 60);
  const state = latest();
  deepEqual(state.world.movement, { walking: 1, pushing: 1 });
  equal(state.sprites.items[0]?.x, 56, "the item-owned source moves one runtime-selected 8-pixel step");
});

test("a hydrated board item survives an actual interruption checkpoint", () => {
  const { engine, files, state: latest } = setup();
  advance(engine, files, 30);
  const state = latest();
  projectGameLedger(state);
  startProgram(state.vm, { kind: "inline", text: "checkpoint()\nend()\n", ir: IR_VERSION });
  advance(engine, files, 1);
  const candidate = engine.recoveryCandidate();
  ok(candidate !== null, "a hydrated item must not invalidate checkpoint capture");
  const restored = restoreRecoveryCandidate(new TextDecoder().decode(candidate.bytes), state.audio);
  equal(restored.state.sprites.items[0]?.source, restored.state.world.board?.rawItems?.[0]?.itemFile);
  const resumed = setup(true, undefined, false, false, candidate.bytes);
  advance(resumed.engine, resumed.files, 30);
  equal(resumed.engine.recoveryStatus(), "paused");
  equal(resumed.engine.resumeRecovery(), true);
  advance(resumed.engine, resumed.files, 1);
  equal(resumed.state().sprites.items[0]?.source, restored.state.sprites.items[0]?.source);
  equal(resumed.state().vm.globals.boardmultitask, 2, "recovered item program executes on resume");
});

test("a hydrated item thread's sourceHandle works as an item and child-program handle", () => {
  const { engine, files, state: latest } = setup(
    true,
    'handle = sourceHandle()\nitemLocation(handle, observedX, observedY, observedLayer)\npushitem(handle, "E", 1)\nexecuteProgram("item-activation.prg", { source: "source" })\nchildReturned = 1\nend()\n',
    true,
  );
  advance(engine, files, 60);
  const state = latest();
  equal(state.vm.globals.observedx, 48);
  ok((state.sprites.items[0]?.x ?? 0) > 48, "the emitted handle selects the item for movement");
  equal(state.vm.globals.itemactivation, 1);
  equal(state.vm.globals.childreturned, 1);
});

test("an item loading condition can name the __proto__ script global", () => {
  const { engine, files, state: latest } = setup(true, "loaded = 1\nend()\n", false, true);
  advance(engine, files, 30);
  equal(latest().vm.globals.__proto__, 5);
  equal(latest().sprites.items[0]?.visible, true);
  equal(latest().vm.globals.loaded, 1);
});
