import { after, before, test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createLayoutModel, type ApplyResult, type Scene, type TerrainSceneTileset } from "@tk-reawakened/editor-model";
import { beginBrowserSelectionIntent, type BrowserSelection, type BrowserSession, type BrowserState } from "../src/brush.ts";
import { createBrowserSession } from "../dist/brush.js";
import { commandScopeRegistry } from "../dist/command-scope.js";
import type { NativeRegionBrushSelection, NativeSceneBrushPort } from "../src/native-region-brush-port.ts";
import type { PlatformResult } from "@tk-reawakened/platform-services";
import { createTerrainSceneAssets } from "../src/terrain-assets.ts";

let mountTerrainScene: typeof import("@tk-reawakened/editor-ui").mountTerrainScene;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  // The view module reads browser globals during module initialization, so load it only after registering the DOM.
  ({ mountTerrainScene } = await import("@tk-reawakened/editor-ui"));
});
after(() => GlobalRegistrator.unregister());

const scene = { contract: "scene", version: "1.0.0-pre.2", name: "Pond", projection: "2d", size: { width: 4, height: 3 }, floors: [{ id: "ground" }, { id: "upper" }] } as unknown as Scene;
const path = "Tiles/Marsh.tkrtst";
const tilesets: readonly TerrainSceneTileset[] = [{ path, revision: "r1", terrains: [] }];
const selection = (): NativeRegionBrushSelection => ({ token: "prepared-token", brush: {
  tilesetPath: path, sourcePath: "Artwork/marsh.tkrart", width: 2, height: 1,
  picture: { w: 64, h: 32, rgba: new Uint8Array(64 * 32 * 4) },
} } as NativeRegionBrushSelection);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}
const turn = async (): Promise<void> => { await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); }); };

test("shared browser selection intents are ordered and ordinary updates invalidate older work", () => {
  const session = createBrowserSession();
  const choice = (path: string): BrowserSelection => ({ kind: "tiles", path, reference: path, label: path, boardTile: null, stamp: { width: 1, height: 1 } });
  const first = beginBrowserSelectionIntent(session);
  const latest = beginBrowserSelectionIntent(session);
  equal(first.publish(choice("Tiles/Old.tkrtst")), false);
  equal(session.getSnapshot().selection, null, "a superseded preparation cannot publish");
  equal(latest.publish(choice("Tiles/Latest.tkrtst")), true);
  equal(session.getSnapshot().selection?.path, "Tiles/Latest.tkrtst");
  const metadataIntent = beginBrowserSelectionIntent(session);
  session.update({ selection: { ...choice("Tiles/Latest.tkrtst"), autotileTileCount: 12 } }, "selection-metadata");
  equal(metadataIntent.isCurrent(), true, "metadata hydration does not advance explicit-selection intent");
  session.update({ selection: choice("Tiles/Other.tkrtst") });
  session.update({ selection: choice("Tiles/Latest.tkrtst") });
  equal(metadataIntent.isCurrent(), false, "explicit selection ABA still supersedes older intent");

  const intent = beginBrowserSelectionIntent(session);
  session.update({ selection: choice("Tiles/Other.tkrtst") });
  session.update({ selection: choice("Tiles/Latest.tkrtst") });
  equal(intent.isCurrent(), false, "changing selection away and back is still a newer intent");
  equal(intent.publish(choice("Tiles/Old.tkrtst")), false);
  equal(session.getSnapshot().selection?.path, "Tiles/Latest.tkrtst");
});

async function show(options: { readonly session?: BrowserSession; readonly initialSelection?: boolean; readonly scene?: Scene; readonly prepare?: NativeSceneBrushPort["prepare"]; readonly stamp?: NativeSceneBrushPort["stamp"]; readonly preview?: boolean } = {}) {
  const initial: BrowserState | undefined = options.initialSelection ? {
    path: "", scrollTop: 0, autotileMarks: [],
    selection: { kind: "tiles", path, reference: path, label: path, boardTile: null, stamp: { width: 2, height: 1 } },
  } : undefined;
  const session = options.session ?? createBrowserSession(initial);
  const prepareCalls: string[] = [];
  const stampCalls: unknown[] = [];
  const stampSignals: AbortSignal[] = [];
  const revision = 1;
  let currentScene = options.scene ?? scene;
  const sceneHistory: Scene[] = [];
  const sceneListeners = new Set<() => void>();
  const sceneChanges: Scene[] = [];
  const port: NativeSceneBrushPort = {
    session,
    revision: () => revision,
    prepare: async (tilesetPath, signal) => {
      prepareCalls.push(`${tilesetPath}:${signal.aborted}`);
      return options.prepare?.(tilesetPath, signal) ?? ({ ok: true, value: selection() } satisfies PlatformResult<NativeRegionBrushSelection>);
    },
    stamp: async (request, signal) => {
      stampCalls.push(request);
      stampSignals.push(signal as AbortSignal);
      return options.stamp?.(request, signal) ?? ({ ok: true } as ApplyResult);
    },
  };
  const publishScene = (): void => { for (const listener of sceneListeners) listener(); };
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ReturnType<typeof mountTerrainScene> | undefined;
  await act(() => { handle = mountTerrainScene(el, {
    document: {
      getSnapshot: () => ({ scene: currentScene }),
      subscribe: (listener: () => void) => { sceneListeners.add(listener); return () => { sceneListeners.delete(listener); }; },
    },
    assets: createTerrainSceneAssets({ tilesets, assetTiles: [], packs: [] }).source,
    nativeBrushes: port,
    onChange: (next: Scene) => { sceneHistory.push(currentScene); currentScene = next; sceneChanges.push(next); publishScene(); },
    ...(options.preview ? { onPreview: async () => ({ ok: false as const, message: "preview unavailable" }) } : {}),
  } as never); });
  return {
    el, port, session, prepareCalls, stampCalls, stampSignals, sceneChanges,
    dispose: () => { handle?.dispose(); el.remove(); },
    undoScene: () => { const previous = sceneHistory.pop(); if (previous !== undefined) { currentScene = previous; publishScene(); } },
  };
}

const chooser = (el: HTMLElement): HTMLSelectElement => el.querySelector('[aria-label="Native region brush"] select')!;
const tool = (el: HTMLElement): HTMLInputElement => el.querySelector('[data-tkr-tool="native-brush"]')!;
const cell = (el: HTMLElement, x: number, y: number): HTMLButtonElement => el.querySelector(`button[aria-label^="Cell ${x}, ${y}:"]`)!;
const action = (el: HTMLElement, label: string): HTMLButtonElement => [...el.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.trim() === label)!;
const focusCell = async (el: HTMLElement, x: number, y: number): Promise<void> => {
  await act(() => cell(el, x, y).focus());
};

test("saved chooser survives first-paint shared-session synchronization; preparation selects but does not paint", async () => {
  const first = await show();
  await act(() => { chooser(first.el).value = path; chooser(first.el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  equal(chooser(first.el).value, path, "initial empty session does not overwrite the just-chosen saved tileset");
  match(first.el.textContent ?? "", /Prepared 2 × 1 native region brush/);
  equal(first.sceneChanges.length, 0, "preparation leaves the scene document unchanged");
  ok(action(first.el, "Stamp brush").disabled, "selection alone cannot stamp");
  equal(first.stampCalls.length, 0);

  const shared = await show({ initialSelection: true });
  equal(chooser(shared.el).value, path, "an existing shared native selection initializes the chooser");
  await turn();
  match(shared.el.textContent ?? "", /Prepared 2 × 1 native region brush/);
  equal(shared.stampCalls.length, 0);

});
test("accepted scene edits and Undo keep a prepared brush without preparing again", async () => {
  const state = await show();
  await act(() => { chooser(state.el).value = path; chooser(state.el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  equal(state.prepareCalls.length, 1);
  await act(() => { state.el.querySelector<HTMLInputElement>('[data-tkr-tool="empty"]')!.click(); });
  await act(() => cell(state.el, 1, 1).click());
  equal(state.sceneChanges.length, 1, "the scene edit reached the document");
  await turn();
  equal(state.prepareCalls.length, 1, "accepted scene edit does not decode the same brush again");
  state.undoScene();
  await turn();
  equal(state.prepareCalls.length, 1, "Undo does not decode the same brush again");
  ok(state.el.querySelector('[aria-label^="Native region brush footprint"]') !== null, "the selected prepared brush remains available");
});

test("late selection-count hydration does not supersede another retained view's brush preparation", async () => {
  const heldPreparation = deferred<PlatformResult<NativeRegionBrushSelection>>();
  const legacy = { kind: "tiles" as const, path: "Tiles/old.tst", reference: "Tiles/old.tst1", label: "Old tile", boardTile: "Tiles/old.tst1", stamp: null };
  const shared = createBrowserSession({ selection: legacy, path: null, scrollTop: 0, autotileMarks: [] });
  const first = await show({ session: shared, prepare: () => heldPreparation.promise });
  const second = await show({ session: shared });
  await act(() => { chooser(first.el).value = path; chooser(first.el).dispatchEvent(new Event("change", { bubbles: true })); });
  equal(first.prepareCalls.length, 1, "native preparation starts and remains held");
  await act(() => shared.update({ selection: { ...legacy, autotileTileCount: 17 } }, "selection-metadata"));
  equal(chooser(first.el).value, path, "metadata hydration cannot reset the native chooser");
  heldPreparation.resolve({ ok: true, value: selection() });
  await turn();
  equal(chooser(first.el).value, path);
  match(first.el.textContent ?? "", /Prepared 2 × 1 native region brush/);
  equal(shared.getSnapshot().selection?.path, path, "native preparation remains the newest explicit choice");
  first.dispose();
  second.dispose();
});

test("a scene cell chooses an anchor and only the explicit stamp action invokes the port", async () => {
  const { el, stampCalls } = await show();
  await act(() => { chooser(el).value = path; chooser(el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  await act(() => tool(el).click());
  await focusCell(el, 2, 1);
  await act(() => cell(el, 2, 1).click());
  match(el.textContent ?? "", /Stamp anchor: 2, 1/);
  equal(stampCalls.length, 0, "choosing a cell does not paint");
  ok(!action(el, "Stamp brush").disabled, "explicit stamp affordance becomes available");
  await act(() => action(el, "Stamp brush").click());
  equal(stampCalls.length, 1);
  deepEqual(stampCalls[0], { token: "prepared-token", tilesetPath: path, floor: "ground", x: 2, y: 1, expectedRevision: 1 });
});

test("a completed native stamp retains success when its anchor resets under normal rendering", async () => {
  const pending = deferred<ApplyResult>();
  const state = await show({ stamp: () => pending.promise });
  try {
    await act(() => { chooser(state.el).value = path; chooser(state.el).dispatchEvent(new Event("change", { bubbles: true })); });
    await turn();
    await act(() => tool(state.el).click());
    await act(() => cell(state.el, 1, 0).click());
    await act(() => action(state.el, "Stamp brush").click());
    equal(state.stampCalls.length, 1);
    // act would batch away the browser's layout-effect / Promise.finally ordering.
    pending.resolve({ ok: true } as ApplyResult);
    await new Promise<void>((resolve) => setImmediate(resolve));
    equal(state.el.querySelector('[aria-label="Native region brush"] [role="status"]')?.textContent, "Native region brush stamped.");
    equal(state.stampSignals[0]?.aborted, false, "the completed stamp is not cancelled by its own anchor reset");
    ok(action(state.el, "Stamp brush").disabled, "the completed stamp clears its anchor");
  } finally {
    state.dispose();
  }
});

test("focused keyboard cell is a truthful registered palette anchor target", async () => {
  const { el, stampCalls } = await show();
  await act(() => { chooser(el).value = path; chooser(el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  await act(() => tool(el).click());
  await act(() => cell(el, 2, 1).focus());
  const registry = commandScopeRegistry(el.querySelector("[data-tkr-command-scope]")!);
  ok(registry);
  const anchorCommand = registry.getCommand("terrain.nativeBrushChooseAnchor");
  ok(anchorCommand);
  equal(anchorCommand.disabled !== true, true, "focused cell enables the anchor palette command");
  await act(() => { ok(registry.execute("terrain.nativeBrushChooseAnchor")); });
  match(el.textContent ?? "", /Stamp anchor: 2, 1/);
  equal(stampCalls.length, 0, "choosing an anchor does not stamp");
  await act(() => { ok(registry.execute("terrain.nativeBrushStamp")); });
  equal(stampCalls.length, 1);
});

test("late preparation for a changed brush is ignored and an unsupported projection refusal is visible", async () => {
  const first = deferred<PlatformResult<NativeRegionBrushSelection>>();
  const second = deferred<PlatformResult<NativeRegionBrushSelection>>();
  const otherPath = "Tiles/Reed.tkrtst";
  const assets = createTerrainSceneAssets({ tilesets: [...tilesets, { ...tilesets[0]!, path: otherPath }], assetTiles: [], packs: [] });
  const session = createBrowserSession();
  const port: NativeSceneBrushPort = {
    session, revision: () => 1,
    prepare: (chosen) => chosen === path ? first.promise : second.promise,
    stamp: async () => ({ ok: true } as ApplyResult),
  };
  const el = document.createElement("div"); document.body.append(el);
  await act(() => { mountTerrainScene(el, { document: { getSnapshot: () => ({ scene }), subscribe: () => () => undefined }, assets: assets.source, nativeBrushes: port, onChange: () => undefined } as never); });
  await act(() => { chooser(el).value = path; chooser(el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  await act(() => { chooser(el).value = otherPath; chooser(el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  await act(async () => { first.resolve({ ok: true, value: selection() }); await new Promise<void>((resolve) => setImmediate(resolve)); });
  ok(el.querySelector('[aria-label^="Native region brush footprint"]') === null, "old brush preparation cannot appear under the new chooser value");
  equal(el.querySelector('[aria-label="Native region brush"] [role="status"]')?.textContent, "Preparing native region brush…", "a stale success cannot replace the current brush's preparation status");
  second.resolve({ ok: false, error: { code: "invalid-request", message: "Unsupported projection: iso-stacked." } });
  await turn();
  match(el.textContent ?? "", /Unsupported projection: iso-stacked/);
});

test("floor changes synchronously abort an invoked stamp and settle its status", async () => {
  const pending = deferred<ApplyResult>();
  let stampSignal: AbortSignal | undefined;
  const state = await show({ stamp: (_request, signal) => { stampSignal = signal as AbortSignal; return pending.promise; } });
  const { el, stampCalls } = state;
  await act(() => { chooser(el).value = path; chooser(el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  await act(() => tool(el).click());
  await focusCell(el, 1, 0);
  await act(() => cell(el, 1, 0).click());
  await act(() => action(el, "Stamp brush").click());
  equal(stampCalls.length, 1, "floor change test must reach the stamp port before invalidation");
  ok(stampSignal !== undefined && !stampSignal.aborted, "stamp port receives a live cancellation signal");
  const floor = [...el.querySelectorAll<HTMLLabelElement>("label")].find((label) => label.textContent?.trim().startsWith("Floor"))!.querySelector("select")!;
  ok([...floor.options].some((option) => option.value === "upper"), "the real upper-floor option is present");
  await act(() => {
    floor.value = "upper";
    equal(floor.value, "upper", "a valid floor was selected");
    floor.dispatchEvent(new Event("change", { bubbles: true }));
    equal(stampSignal?.aborted, true, "the floor callback aborts synchronously before effects");
  });
  match(el.textContent ?? "", /Stamp cancelled because the floor changed/);
  pending.resolve({ ok: false, rejection: { message: "stale refusal" } } as never);
  await turn();
  ok(!(el.textContent ?? "").includes("stale refusal"), "late result cannot overwrite current status");
  ok(action(el, "Stamp brush").disabled, "floor change clears the anchor");
  await focusCell(el, 2, 0);
  await act(() => cell(el, 2, 0).click());
  await act(() => action(el, "Stamp brush").click());
  equal(stampCalls.length, 2);
  const upperRequest = stampCalls[1];
  ok(typeof upperRequest === "object" && upperRequest !== null && "floor" in upperRequest);
  equal(upperRequest.floor, "upper", "the next request targets the selected floor");
});
test("shared brush A to B to A synchronously cancels a held stamp before effects", async () => {
  const heldStamp = deferred<ApplyResult>();
  const shared = createBrowserSession();
  const first = await show({ session: shared, stamp: () => heldStamp.promise });
  const second = await show({ session: shared });
  await act(() => { chooser(first.el).value = path; chooser(first.el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  await act(() => tool(first.el).click());
  await focusCell(first.el, 1, 0);
  await act(() => cell(first.el, 1, 0).click());
  await act(() => action(first.el, "Stamp brush").click());
  equal(first.stampCalls.length, 1, "the retained scene view reaches its real stamp port");
  const stampSignal = first.stampSignals[0];
  ok(stampSignal !== undefined && !stampSignal.aborted);
  const other = { kind: "tiles" as const, path: "Tiles/Other.tkrtst", reference: "Tiles/Other.tkrtst", label: "Other", boardTile: null, stamp: { width: 1, height: 1 } };
  const back = { kind: "tiles" as const, path, reference: path, label: path, boardTile: null, stamp: { width: 2, height: 1 } };
  await act(() => {
    shared.update({ selection: other });
    shared.update({ selection: back });
    equal(stampSignal.aborted, true, "the retained-session listener aborts before React effects run");
  });
  match(first.el.textContent ?? "", /Stamp cancelled because the brush changed/);
  heldStamp.resolve({ ok: false, rejection: { message: "stale brush refusal" } } as never);
  await turn();
  ok(!(first.el.textContent ?? "").includes("stale brush refusal"));
  first.dispose();
  second.dispose();
});

test("an out-of-bounds refusal remains visible instead of pretending the brush stamped", async () => {
  const { el } = await show({ stamp: async () => ({ ok: false, rejection: { message: "Stamp exceeds the scene bounds." } } as never) });
  await act(() => { chooser(el).value = path; chooser(el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  await act(() => tool(el).click());
  await focusCell(el, 3, 2);
  await act(() => cell(el, 3, 2).click());
  await act(() => action(el, "Stamp brush").click());
  await turn();
  match(el.textContent ?? "", /Stamp exceeds the scene bounds/);
});
test("palette anchors the restored cell invoker and disables the command for a non-cell invoker", async () => {
  const state = await show({ preview: true });
  await act(() => { chooser(state.el).value = path; chooser(state.el).dispatchEvent(new Event("change", { bubbles: true })); });
  await turn();
  await act(() => tool(state.el).click());
  const workbench = document.createElement("div");
  workbench.className = "tkr-workbench";
  const slot = document.createElement("div");
  slot.className = "tkr-editor-slot";
  slot.append(state.el);
  workbench.append(slot);
  const paletteRoot = document.createElement("div");
  workbench.append(paletteRoot);
  document.body.append(workbench);
  // Load the DOM-dependent palette only after the registered DOM shim is active.
  const { createElement, render } = await import("preact");
  const { createMemoryPlatformServices } = await import("@tk-reawakened/platform-services/testing");
  const { WorkbenchCommandBar } = await import("@tk-reawakened/editor-ui");
  const host = createMemoryPlatformServices({ files: {} });
  await act(() => render(createElement(WorkbenchCommandBar, {
    layout: createLayoutModel([]), fs: host.fs, projectLayout: { projectFolder: "" }, onOpenPath: () => undefined,
  }), paletteRoot));
  const openPalette = async (invoker: HTMLElement): Promise<void> => {
    await act(() => { invoker.dispatchEvent(new KeyboardEvent("keydown", {
      key: "p", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true,
    })); });
    const input = workbench.querySelector<HTMLInputElement>('[aria-label="Search commands and files"]')!;
    await act(() => {
      input.value = "Choose native brush stamp anchor";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const option = (): HTMLButtonElement => [...workbench.querySelectorAll<HTMLButtonElement>('[role="option"] button')]
    .find((button) => button.textContent?.includes("Choose native brush stamp anchor"))!;
  await focusCell(state.el, 2, 1);
  await openPalette(cell(state.el, 2, 1));
  ok(option() !== undefined && !option().disabled, "the actual cell invoker keeps the anchor command enabled");
  await act(() => option().click());
  match(state.el.textContent ?? "", /Stamp anchor: 2, 1/);

  const preview = [...state.el.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.trim() === "Preview build")!;
  await act(() => preview.focus());
  await openPalette(preview);
  ok(option().disabled, "the actual non-cell invoker cannot reuse the previously focused cell");
  await act(() => {
    render(null, paletteRoot);
    workbench.remove();
    state.dispose();
  });
});
