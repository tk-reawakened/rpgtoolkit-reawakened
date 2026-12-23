import { deepEqual, equal } from "node:assert/strict";
import { test } from "node:test";
import { applyUiEffect, assetKey, createAssetIndex, createEmptyBoard, createEmptyMainFile, createEngine, createGameState, hydrateBoard, initCameraForBoard, PACKAGE_ROOT, rasterizePresentation, snapshotGameSave, writeBoard, writeMainFile, type GameState, type InputRecord, type NormalizedHostFeatures } from "@tk-reawakened/core";
import { createObservedHostGeometry, createSafeAreaProbe, focusAfter, loadReplyInputs, measureHostDisplay, observeHostState, readHostFeatures, reconcileObservedHostFeaturesAfterAdvance, stampPendingInputs, waitForHostDisplay, type HostStateObserver, type PendingInput } from "../src/host-state.ts";
import { pointerEventToLogical } from "../src/pointer.ts";

const viewSize = { width: 640, height: 480 };

function installGlobals(values: Readonly<Record<string, unknown>>): () => void {
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor === undefined) Reflect.deleteProperty(globalThis, key);
      else Object.defineProperty(globalThis, key, descriptor);
    }
  };
}

function makeBrowserEnvironment(
  getGamepads: () => readonly (Gamepad | null)[],
  keyboard?: { getLayoutMap(): Promise<unknown> },
  insets = { top: 0, right: 0, bottom: 0, left: 0 },
) {
  const windowTarget = new EventTarget() as EventTarget & { matchMedia: (query: string) => MediaQueryList };
  windowTarget.matchMedia = (query) => ({
    matches: query === "(pointer: coarse)",
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => true,
  }) as MediaQueryList;
  class TestResizeObserver {
    constructor(_callback: ResizeObserverCallback) {}
    observe() {}
    disconnect() {}
  }
  let removed = false;
  const probe = { style: { cssText: "" }, setAttribute() {}, remove() { removed = true; } };
  return {
    windowTarget,
    probe,
    wasRemoved: () => removed,
    globals: {
      window: windowTarget,
      navigator: { maxTouchPoints: 1, getGamepads, ...(keyboard === undefined ? {} : { keyboard }) },
      screen: { orientation: { type: "portrait-primary" } },
      ResizeObserver: TestResizeObserver,
      document: { createElement: () => probe, documentElement: { append() {} } },
      getComputedStyle: () => ({
        paddingTop: `${insets.top}px`,
        paddingRight: `${insets.right}px`,
        paddingBottom: `${insets.bottom}px`,
        paddingLeft: `${insets.left}px`,
      }),
    },
  };
}

function makeHost(width: number, height: number): { readonly canvas: HTMLCanvasElement; readonly viewport: HTMLElement } {
  const style = { width: "", height: "" };
  const canvas = {
    style,
    getBoundingClientRect() {
      return { left: (width - Number.parseFloat(style.width)) / 2, top: (height - Number.parseFloat(style.height)) / 2, width: Number.parseFloat(style.width), height: Number.parseFloat(style.height) };
    },
  } as unknown as HTMLCanvasElement;
  return {
    canvas,
    viewport: { getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) } as unknown as HTMLElement,
  };
}

test("deferred host records are stamped at the consuming advance boundary", () => {
  const event: InputRecord["event"] = { kind: "host.features", features: { touch: true, pointer: "coarse", keyboard: false, gamepad: false, haptics: false, orientation: "portrait" } };
  const pending: PendingInput[] = [{ tick: null, event, pointerGeometry: null }, { tick: 4, event, pointerGeometry: null }];
  deepEqual(stampPendingInputs(pending, 19), [{ tick: 19, event }, { tick: 4, event }]);
});

test("pointer geometry keeps the newest queued host display through an advance boundary", () => {
  const initial = {
    content: { width: 640, height: 480 },
    game: { x: 0, y: 0, width: 640, height: 480 },
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  const resized = {
    content: { width: 800, height: 600 },
    game: { x: 80, y: 60, width: 640, height: 480 },
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  const observed = createObservedHostGeometry(initial);
  const pending: InputRecord["event"][] = [];
  const event: InputRecord["event"] = { kind: "host.display", geometry: resized };
  observed.observe(event);
  pending.push(event);
  const host = { getBoundingClientRect: () => ({ left: 0, top: 0 } as DOMRect) } as HTMLElement;
  const pointer = { clientX: 200, clientY: 100 } as PointerEvent;
  deepEqual(pointerEventToLogical(pointer, host, viewSize, observed.current()), { x: 120, y: 40 });
  pending.length = 0; // The event has been handed to advance; the engine may not have consumed it yet.
  deepEqual(observed.current(), resized);
  deepEqual(pointerEventToLogical(pointer, host, viewSize, observed.current()), { x: 120, y: 40 });
});
test("stalled successful load discards old margin taps and preserves geometry for fresh taps", () => {
  const initial = {
    content: { width: 4, height: 2 },
    game: { x: 1, y: 0, width: 2, height: 2 },
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  const resized = {
    content: { width: 6, height: 2 },
    game: { x: 2, y: 0, width: 2, height: 2 },
    safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
  };
  const board = writeBoard(createEmptyBoard());
  if (!board.ok) throw new Error(board.error.message);
  const main = writeMainFile({
    ...createEmptyMainFile(),
    major: 2,
    minor: 9,
    startupPrg: "start.prg",
    initBoard: "start.brd",
  });
  if (!main.ok) throw new Error(main.error.message);
  const files = new Map([
    [assetKey("main.gam"), main.value],
    [assetKey("boards/start.brd"), board.value],
    [assetKey("prg/start.prg"), new TextEncoder().encode('Load("slot")\nend()\n')],
  ]);
  const assetIndex = createAssetIndex(["main.gam", "Boards/start.brd", "Prg/start.prg"]);
  const hydratedBoard = hydrateBoard(assetKey("boards/start.brd"), board.value, assetIndex, PACKAGE_ROOT, files);
  if (hydratedBoard.value === null) throw new Error("expected saved board to hydrate");
  const savedState = createGameState({ seed: 7, width: 2, height: 2, displayGeometry: initial });
  Object.assign(savedState.world, { board: hydratedBoard.value.board });
  Object.assign(savedState, { camera: initCameraForBoard(savedState.camera, hydratedBoard.value.board, null) });
  applyUiEffect(savedState, "uiBegin", [7, "touch", "surface", -2, 0, 1, 2, 1]);
  savedState.camera.target = { kind: "point", point: { x: 0, y: 0 } };
  applyUiEffect(savedState, "uiItem", [7, "Go", "margin-go", null, 1, null, "confirm", null, 1]);
  applyUiEffect(savedState, "uiEnd", [7]);
  savedState.input.focused = true;
  Object.assign(savedState.time, { tick: 50 });
  const legacySave = JSON.parse(snapshotGameSave(savedState)) as { features?: unknown; schema: Record<string, unknown> };
  delete legacySave.features;
  delete legacySave.schema.features;
  const saved = new TextEncoder().encode(JSON.stringify(legacySave));
  const liveFeatures: NormalizedHostFeatures = {
    touch: true, pointer: "coarse", keyboard: false, gamepad: true, haptics: false, orientation: "portrait",
  };
  let activatedItem: string | null = null;
  let engineState: GameState | null = null;
  const engine = createEngine({
    seed: 7,
    assetIndex,
    assetRoot: PACKAGE_ROOT,
    mainFile: "main.gam",
    gameIdentity: "host-state-geometry-restore-test",
    width: 2,
    height: 2,
    maxTicks: 100,
    features: liveFeatures,
    phaseRegistrations: [{
      phase: "animation",
      run(state) {
        engineState = state;
        activatedItem = state.ui.surfaceActivated?.itemId ?? null;
      },
    }],
    startup: {
      presence: { hasPlayer: () => true },
      savedGame: { load: () => ({ kind: "missing" }), restored: () => false },
    },
  });
  let loadReport = engine.advance(0, []);
  let loadRequest = loadReport.requests.find((request) => request.kind === "loadBlob");
  for (let step = 0; step < 8 && loadRequest?.kind !== "loadBlob"; step += 1) {
    const events = loadReport.requests.flatMap((request) => request.kind === "asset"
      ? [{ tick: loadReport.tickAfter, event: { kind: "asset" as const, reqId: request.reqId, bytes: files.get(request.key) ?? null } }]
      : []);
    loadReport = engine.advance(1, events);
    loadRequest = loadReport.requests.find((request) => request.kind === "loadBlob");
  }
  if (loadRequest?.kind !== "loadBlob") throw new Error("expected RPGCode load request");

  // A pointer arrives while Load is waiting for bytes and is normalized using the latest observed Plane 3 geometry.
  const observed = createObservedHostGeometry(resized);
  const pending: PendingInput[] = [];
  const pad = { index: 0, connected: true, mapping: "standard", axes: [0, 0], buttons: [] } as unknown as Gamepad;
  const browser = makeBrowserEnvironment(() => [pad]);
  const restoreGlobals = installGlobals(browser.globals);
  let hostObserver: HostStateObserver | null = null;
  let restoreEvents: readonly InputRecord["event"][] = [];
  try {
    hostObserver = observeHostState(makeHost(4, 2), { width: 2, height: 2 }, (event) => {
      pending.push({ tick: null, event, pointerGeometry: null });
    });
    pending.length = 0; // The observed resize was already consumed before the stalled Load.
    const host = { getBoundingClientRect: () => ({ left: 0, top: 0 } as DOMRect) } as HTMLElement;
    const logical = pointerEventToLogical({ clientX: 0, clientY: 0 } as PointerEvent, host, { width: 2, height: 2 }, observed.current());
    deepEqual(logical, { x: -2, y: 0 });
    pending.push(
      { tick: loadReport.tickAfter, event: { kind: "key", name: "A", code: "KeyA", char: "a", down: true }, pointerGeometry: null },
      { tick: loadReport.tickAfter, event: { kind: "pointer", ...logical, buttons: 1 }, pointerGeometry: resized },
      { tick: loadReport.tickAfter, event: { kind: "pointer", ...logical, buttons: 0 }, pointerGeometry: resized },
    );
    const snapshot = hostObserver.snapshotForRestore(pending);
    deepEqual(snapshot.pending.map(({ kind }) => kind), ["key", "host.display", "pointer", "pointer"]);
    deepEqual(snapshot.observations.map(({ kind }) => kind), ["host.features", "host.display", "host.gamepads"]);
    restoreEvents = [...snapshot.pending, ...snapshot.observations];
    deepEqual(restoreEvents.map(({ kind }) => kind), [
      "key", "host.display", "pointer", "pointer", "host.features", "host.display", "host.gamepads",
    ], "the reply snapshot restores pointer geometry before the first margin record, not after the tap");
    deepEqual(restoreEvents[1], { kind: "host.display", geometry: resized });
    deepEqual(restoreEvents[5], { kind: "host.display", geometry: initial });
    deepEqual(pending, [], "snapshotForRestore drains records only after preserving pointer geometry");
  } finally {
    hostObserver?.dispose();
    restoreGlobals();
  }
  // Pending inputs precede the load boundary in the live request pump (#1564).
  const restored = engine.advance(1, [
    ...restoreEvents.slice(0, 4).map((event) => ({ tick: loadReport.tickAfter, event })),
    { tick: loadReport.tickAfter, event: { kind: "blob.loaded", reqId: loadRequest.reqId, bytes: saved } },
    ...restoreEvents.slice(4).map((event) => ({ tick: loadReport.tickAfter, event })),
  ]);
  const consumed = [...restored.consumed];
  let readyReport = restored;
  for (let step = 0; step < 8; step += 1) {
    const assetReplies = readyReport.requests.flatMap((request) => request.kind === "asset"
      ? [{ tick: readyReport.tickAfter, event: { kind: "asset" as const, reqId: request.reqId, bytes: files.get(request.key) ?? null } }]
      : []);
    if (assetReplies.length === 0) break;
    readyReport = engine.advance(1, assetReplies);
    consumed.push(...readyReport.consumed);
  }
  equal(readyReport.ticksRun, 1, "the focused loaded game completes its resumed tick");
  equal(activatedItem, null, "a tap observed before successful replacement cannot activate the loaded surface");
  const consumedKinds = consumed.map(({ event }) => event.kind);
  const pointerAt = consumedKinds.indexOf("pointer");
  const replyAt = consumedKinds.indexOf("blob.loaded");
  equal(pointerAt >= 0 && replyAt > pointerAt + 1, true, "both old pointer edges are consumed before the load boundary");
  deepEqual(consumedKinds.slice(pointerAt, pointerAt + 2), ["pointer", "pointer"]);
  equal(consumedKinds.filter((kind) => kind === "key").length, 1, "the unrelated key is preserved");
  deepEqual(engine.hostFeatures(), liveFeatures);
  deepEqual(engine.hostDisplayGeometry(), initial, "the current host geometry wins after replacement");
  const firstFrame = rasterizePresentation(engine.drawList(), engine.hostDisplayGeometry(), new Map());
  equal(firstFrame.error, null);
  equal(firstFrame.width, 4);
  equal(firstFrame.height, 2);
  const loadedState = engineState as GameState | null;
  if (loadedState === null) throw new Error("expected the engine animation phase to expose loaded state");
  equal(loadedState.input.held.A, true, "the unrelated key remains held in the restored state");
  equal(loadedState.input.keys.some((key) => key.name === "A" && key.code === "KeyA"), true, "the unrelated key reaches the restored script queue");
  applyUiEffect(loadedState, "uiBegin", [7, "touch", "surface", -2, 0, 1, 2, 1]);
  applyUiEffect(loadedState, "uiItem", [7, "Go", "margin-go", null, 1, null, "confirm", null, 1]);
  applyUiEffect(loadedState, "uiEnd", [7]);
  loadedState.ui.surfaceActivated = null;
  loadedState.ui.surfacePointerClaim = null;
  activatedItem = null;
  const pausedRecords: InputRecord[] = [
    { tick: readyReport.tickAfter, event: { kind: "focus", state: "lost" } },
    { tick: readyReport.tickAfter, event: { kind: "host.display", geometry: resized } },
    { tick: readyReport.tickAfter, event: { kind: "pointer", x: -2, y: 0, buttons: 1 } },
    { tick: readyReport.tickAfter, event: { kind: "pointer", x: -2, y: 0, buttons: 0 } },
    { tick: readyReport.tickAfter, event: { kind: "host.display", geometry: initial } },
  ];
  const paused = engine.advance(0, pausedRecords);
  equal(paused.ticksRun, 0);
  deepEqual(paused.consumed.map(({ event }) => event.kind), ["focus"], "unfocused pre-tick processing keeps both display boundaries with the pending pointer");
  deepEqual(engine.hostDisplayGeometry(), initial, "paused geometry remains unchanged until the ordered input batch resumes");
  const focused = engine.advance(0, [{
    tick: readyReport.tickAfter,
    event: { kind: "focus", state: "gained" },
  }]);
  deepEqual(focused.consumed.map(({ event }) => event.kind), ["focus"]);
  const resumedPointerTick = engine.advance(1, []);
  equal(resumedPointerTick.ticksRun, 1);
  deepEqual(resumedPointerTick.consumed.map(({ event }) => event.kind), [
    "host.display", "pointer", "pointer", "host.display",
  ]);
  equal(activatedItem, "margin-go", "the paused pointer activates using geometry A before final geometry B");

});

test("a game that loses focus while its save loads runs no tick until focus returns (#5330)", () => {
  const board = writeBoard(createEmptyBoard());
  const main = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, startupPrg: "start.prg", initBoard: "start.brd" });
  if (!board.ok || !main.ok) throw new Error("fixture");
  const files = new Map([
    [assetKey("main.gam"), main.value],
    [assetKey("boards/start.brd"), board.value],
    [assetKey("prg/start.prg"), new TextEncoder().encode('Save("slot")\nwait()\nLoad("slot")\nend()\n')],
  ]);
  const engine = createEngine({
    seed: 7, assetIndex: createAssetIndex(["main.gam", "Boards/start.brd", "Prg/start.prg"]), assetRoot: PACKAGE_ROOT,
    mainFile: "main.gam", gameIdentity: "focus-during-load-test", width: 2, height: 2, maxTicks: 100,
    startup: { presence: { hasPlayer: () => true }, savedGame: { load: () => ({ kind: "missing" }), restored: () => false } },
  });
  let saved: Uint8Array | null = null;
  let report = engine.advance(0, []);
  const waiting = () => report.requests.find((request) => request.kind === "loadBlob");
  for (let step = 0; step < 20 && waiting() === undefined; step += 1) {
    const replies: InputRecord[] = [];
    for (const request of report.requests) {
      if (request.kind === "asset") replies.push({ tick: report.tickAfter, event: { kind: "asset", reqId: request.reqId, bytes: files.get(request.key) ?? null } });
      if (request.kind === "saveBlob") {
        saved = request.bytes;
        replies.push({ tick: report.tickAfter, event: { kind: "blob.saved", reqId: request.reqId, ok: true } });
      }
    }
    if (saved !== null && replies.length === 0) replies.push({ tick: report.tickAfter, event: { kind: "key", name: "A", code: "KeyA", char: "a", down: true } });
    report = engine.advance(1, replies);
  }
  const request = waiting();
  if (request === undefined || saved === null) throw new Error("the game did not reach its load");
  const reply: InputRecord = { tick: report.tickAfter, event: { kind: "blob.loaded", reqId: request.reqId, bytes: saved } };
  const pending = [{ kind: "focus", state: "lost" }] as const;
  const snapshot = { pending, observations: [{ kind: "host.gamepads", devices: [] }] } as const;

  const inputs = loadReplyInputs(reply, snapshot, focusAfter(pending, "gained"));
  deepEqual(inputs.map(({ event }) => event.kind), ["focus", "blob.loaded", "host.gamepads", "focus"]);
  report = engine.advance(10, inputs);
  equal(report.consumed.some(({ event }) => event.kind === "blob.loaded"), true);
  equal(report.ticksRun, 0, "the loaded game is still out of focus");
  equal(engine.advance(10, []).ticksRun, 0);
  equal(engine.advance(1, [{ tick: report.tickAfter, event: { kind: "focus", state: "gained" } }]).ticksRun, 1);
});

test("a load repeats the last focus the host reported, and none when it reported none (#5330)", () => {
  equal(focusAfter([], null), null);
  equal(focusAfter([], "lost"), "lost");
  equal(focusAfter([{ kind: "focus", state: "lost" }, { kind: "focus", state: "gained" }], null), "gained");
  const reply: InputRecord = { tick: 3, event: { kind: "blob.loaded", reqId: 1, bytes: null } };
  deepEqual(loadReplyInputs(reply, { pending: [], observations: [] }, null), [reply]);
});

test("zero-sized host surfaces defer geometry instead of fitting or publishing invalid dimensions", () => {
  const zeroSize = makeHost(0, 0);
  equal(measureHostDisplay(zeroSize, viewSize, { top: 0, right: 0, bottom: 0, left: 0 }), null);
  const host = makeHost(800, 600);
  const geometry = measureHostDisplay(host, viewSize, { top: 0, right: 0, bottom: 0, left: 0 });
  deepEqual(geometry?.content, { width: 800, height: 600 });
  deepEqual(geometry?.game, { x: 80, y: 60, width: 640, height: 480 });
});

test("safe-area probe reads all env insets and removes its hidden probe element", () => {
  const insets = { top: 12, right: 4, bottom: 8, left: 6 };
  const browser = makeBrowserEnvironment(() => [], undefined, insets);
  const restore = installGlobals(browser.globals);
  try {
    const safeArea = createSafeAreaProbe();
    deepEqual(safeArea.read(), insets);
    equal(browser.probe.style.cssText.includes("env(safe-area-inset-top)"), true);
    equal(browser.probe.style.cssText.includes("env(safe-area-inset-left)"), true);
    safeArea.dispose();
    equal(browser.wasRemoved(), true);
  } finally {
    restore();
  }
});

test("keyboard capability is based on observation, not the browser layout API", () => {
  const browser = makeBrowserEnvironment(() => [], { getLayoutMap: async () => ({}) });
  const restore = installGlobals(browser.globals);
  try {
    equal(readHostFeatures().touch, true);
    equal(readHostFeatures().keyboard, false);
    equal(readHostFeatures(true).keyboard, true);
  } finally {
    restore();
  }
});

test("live gamepad polling records normalized physical state changes and disconnects once", () => {
  const axes = [0, 0];
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false }));
  const gamepad = { index: 0, connected: true, mapping: "standard", axes, buttons } as unknown as Gamepad;
  let connected = true;
  const browser = makeBrowserEnvironment(() => connected ? [gamepad] : []);
  const restore = installGlobals(browser.globals);
  const host = makeHost(640, 480);
  const inputs: InputRecord[] = [];
  let observer: HostStateObserver | null = null;
  try {
    observer = observeHostState(host, viewSize, (event) => inputs.push({ tick: 0, event }));
    const records = (): Extract<InputRecord["event"], { kind: "gamepad" }>[] =>
      inputs.flatMap(({ event }) => event.kind === "gamepad" ? [event] : []);
    deepEqual(records(), [{ kind: "gamepad", device: 0, connected: true, axes: { x: 0, y: 0 }, buttons: 0 }]);
    axes[0] = 0.8;
    buttons[0]!.pressed = true;
    observer.poll();
    observer.poll();
    deepEqual(records(), [
      { kind: "gamepad", device: 0, connected: true, axes: { x: 0, y: 0 }, buttons: 0 },
      { kind: "gamepad", device: 0, connected: true, axes: { x: 800, y: 0 }, buttons: 1 },
    ]);
    axes[0] = -0.2499;
    observer.poll();
    axes[0] = 0.25;
    observer.poll();
    axes[0] = 2;
    observer.poll();
    deepEqual(records().slice(-3).map(({ axes: value }) => value.x), [-249, 250, 1000], "axis samples truncate toward zero and clamp to the W3C integer range");
    axes[0] = 0;
    buttons[0]!.pressed = false;
    observer.poll();
    connected = false;
    const disconnected = new Event("gamepaddisconnected");
    Object.defineProperty(disconnected, "gamepad", { value: gamepad });
    browser.windowTarget.dispatchEvent(disconnected);
    deepEqual(records(), [
      { kind: "gamepad", device: 0, connected: true, axes: { x: 0, y: 0 }, buttons: 0 },
      { kind: "gamepad", device: 0, connected: true, axes: { x: 800, y: 0 }, buttons: 1 },
      { kind: "gamepad", device: 0, connected: true, axes: { x: -249, y: 0 }, buttons: 1 },
      { kind: "gamepad", device: 0, connected: true, axes: { x: 250, y: 0 }, buttons: 1 },
      { kind: "gamepad", device: 0, connected: true, axes: { x: 1000, y: 0 }, buttons: 1 },
      { kind: "gamepad", device: 0, connected: true, axes: { x: 0, y: 0 }, buttons: 0 },
      { kind: "gamepad", device: 0, connected: false, axes: { x: 0, y: 0 }, buttons: 0 },
    ]);
  } finally {
    observer?.dispose();
    restore();
  }
});

test("a claimed controller button never reaches the game, and one held from before still reports its release (#5325)", () => {
  const axes = [0, 0];
  const buttons = Array.from({ length: 17 }, () => ({ pressed: false }));
  const gamepad = { index: 0, connected: true, mapping: "standard", axes, buttons } as unknown as Gamepad;
  let connected = true;
  const browser = makeBrowserEnvironment(() => connected ? [gamepad] : []);
  const restore = installGlobals(browser.globals);
  const inputs: InputRecord["event"][] = [];
  let observer: HostStateObserver | null = null;
  const seen = (): (readonly [boolean, number, number])[] =>
    inputs.splice(0).flatMap((event) => event.kind === "gamepad" ? [[event.connected, event.axes.x, event.buttons] as const] : []);
  const set = (...pressed: number[]): void => { buttons.forEach((button, index) => { button.pressed = pressed.includes(index); }); };
  try {
    observer = observeHostState(makeHost(640, 480), viewSize, (event) => inputs.push(event));
    let active = false;
    const pressed: number[] = [];
    observer.claimGamepadButtons({ active: () => active, press: (button) => pressed.push(button) });
    set(3);
    observer.poll();
    deepEqual(seen(), [[true, 0, 0], [true, 0, 1 << 3]], "nothing is claimed yet");

    active = true;
    set(3, 0);
    axes[0] = 1;
    observer.poll();
    observer.poll();
    deepEqual(pressed, [0], "a press is told once, and a button already held is not a press");
    deepEqual(seen(), [[true, 1000, 1 << 3]], "the stick still reports; the claimed button does not");
    set(0);
    observer.poll();
    deepEqual(seen(), [[true, 1000, 0]], "the earlier button's release is reported");

    active = false;
    observer.poll();
    const snapshot = observer.snapshotForRestore().observations.at(-1);
    deepEqual(snapshot, { kind: "host.gamepads", devices: [{ device: 0, axes: { x: 1000, y: 0 }, buttons: 0 }] }, "still held after the claim ends: still kept back");
    set();
    observer.poll();
    set(0);
    observer.poll();
    deepEqual(seen(), [[true, 1000, 1]], "pressed again, it is the game's");
    deepEqual(pressed, [0]);

    active = true;
    connected = false;
    observer.poll();
    connected = true;
    observer.poll();
    deepEqual(pressed, [0, 0], "a controller whose first report is a press counts as pressing it");
    deepEqual(seen(), [[false, 0, 0], [true, 1000, 0]]);
  } finally {
    observer?.dispose();
    restore();
  }
});

test("gamepad polling accepts only the standard mapping and emits devices in ascending order", () => {
  const pad = (index: number, mapping: string, pressed = false) => ({
    index, connected: true, mapping, axes: [0, 0],
    buttons: Array.from({ length: 17 }, (_, button) => ({ pressed: pressed && button === 16 })),
  }) as unknown as Gamepad;
  const pads = [pad(2, "standard"), pad(1, "xinput"), pad(0, "standard", true)];
  const browser = makeBrowserEnvironment(() => pads);
  const restore = installGlobals(browser.globals);
  const host = makeHost(640, 480);
  const inputs: InputRecord[] = [];
  const pending: PendingInput[] = [];
  let observer: HostStateObserver | null = null;
  try {
    observer = observeHostState(host, viewSize, (event) => {
      inputs.push({ tick: 0, event });
      pending.push({ tick: null, event, pointerGeometry: null });
    });
    deepEqual(inputs.flatMap(({ event }) => event.kind === "gamepad"
      ? [{ device: event.device, buttons: event.buttons }]
      : []), [
      { device: 0, buttons: 1 << 16 },
      { device: 2, buttons: 0 },
    ]);
    deepEqual(observer.snapshotForRestore().observations, [
      { kind: "host.features", features: { touch: true, pointer: "coarse", keyboard: false, gamepad: true, haptics: false, orientation: "portrait" } },
      { kind: "host.display", geometry: { content: { width: 640, height: 480 }, game: { x: 0, y: 0, width: 640, height: 480 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 } } },
      { kind: "host.gamepads", devices: [
        { device: 0, axes: { x: 0, y: 0 }, buttons: 1 << 16 },
        { device: 2, axes: { x: 0, y: 0 }, buttons: 0 },
      ] },
    ]);
    pending.length = 0;
    pads.length = 0;
    observer.poll();
    pending.length = 0;
    pads.push({ ...pad(0, "standard"), axes: [1, 0] } as unknown as Gamepad);
    observer.poll();
    pending.push(
      { tick: null, event: { kind: "key", name: "ENTER", code: "Enter", char: null, down: true }, pointerGeometry: null },
      { tick: null, event: { kind: "action", action: "confirm", down: true, source: "runner.fallback", modalId: null }, pointerGeometry: null },
      { tick: null, event: { kind: "focus", state: "lost" }, pointerGeometry: null },
    );
    pads.length = 0;
    observer.poll();
    const snapshot = observer.snapshotForRestore(pending);
    const sourceEdges = snapshot.pending.filter(({ kind }) => kind === "gamepad" || kind === "key" || kind === "action" || kind === "focus");
    deepEqual(sourceEdges.map(({ kind }) => kind), ["gamepad", "key", "action", "focus", "gamepad"], "all pending source edges precede the full restore snapshot in original order");
    deepEqual(sourceEdges[0], { kind: "gamepad", device: 0, connected: true, axes: { x: 1000, y: 0 }, buttons: 0 });
    deepEqual(sourceEdges[4], { kind: "gamepad", device: 0, connected: false, axes: { x: 0, y: 0 }, buttons: 0 });
    deepEqual(pending, [], "all pending input records moved into the blob reply");
    deepEqual(snapshot.observations[snapshot.observations.length - 1], { kind: "host.gamepads", devices: [] }, "the snapshot follows all causal edges");
  } finally {
    observer?.dispose();
    restore();
  }
});

test("live host capabilities are reconciled after save restore as logged feature inputs", () => {
  const current: NormalizedHostFeatures = {
    touch: true, pointer: "coarse", keyboard: false, gamepad: true, haptics: false, orientation: "portrait",
  };
  const observer: HostStateObserver = {
    poll() {},
    resampleGamepads() {},
    claimGamepadButtons() {},
    currentFeatures: () => ({ ...current }),
    snapshotForRestore: () => ({ pending: [], observations: [] }),
    dispose() {},
  };
  const restored: NormalizedHostFeatures = {
    touch: false, pointer: "none", keyboard: false, gamepad: false, haptics: false, orientation: null,
  };
  const pending: PendingInput[] = [
    { tick: 4, event: { kind: "host.features", features: { ...current, touch: false } }, pointerGeometry: null },
  ];
  equal(reconcileObservedHostFeaturesAfterAdvance(restored, observer, pending), true);
  deepEqual(pending.map(({ tick, event }) => [tick, event.kind, event.kind === "host.features" ? event.features : null]), [
    [4, "host.features", { ...current, touch: false }],
    [null, "host.features", current],
  ]);
  equal(reconcileObservedHostFeaturesAfterAdvance(restored, observer, pending), true);
  equal(pending.filter(({ event }) => event.kind === "host.features").length, 2, "do not duplicate an already queued current host record");
  equal(reconcileObservedHostFeaturesAfterAdvance(current, observer, []), false, "equal live and engine features require no record");
});

test("waitForHostDisplay resolves without Promise.withResolvers (#1656)", async () => {
  const originalWithResolvers = (Promise as unknown as { withResolvers?: unknown }).withResolvers;
  try {
    delete (Promise as unknown as { withResolvers?: unknown }).withResolvers;
    let resizeCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resizeCallback = callback;
      }
      observe() {}
      disconnect() {}
    }
    const windowTarget = new EventTarget();
    const restore = installGlobals({
      window: windowTarget,
      ResizeObserver: MockResizeObserver,
    });
    try {
      let width = 0;
      let height = 0;
      const host = {
        canvas: { style: { width: "", height: "" }, getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) } as unknown as HTMLCanvasElement,
        viewport: { getBoundingClientRect: () => ({ left: 0, top: 0, width, height }) } as unknown as HTMLElement,
      };
      const pending = waitForHostDisplay(host, { width: 640, height: 480 }, { top: 0, right: 0, bottom: 0, left: 0 });
      width = 800;
      height = 600;
      resizeCallback!([], {} as unknown as ResizeObserver);
      const geometry = await pending;
      equal(geometry.content.width, 800);
      equal(geometry.content.height, 600);
    } finally {
      restore();
    }
  } finally {
    if (originalWithResolvers !== undefined) {
      (Promise as unknown as { withResolvers?: unknown }).withResolvers = originalWithResolvers;
    }
  }
});

