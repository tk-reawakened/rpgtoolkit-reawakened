import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ArtworkSourceSnapshot } from "@tk-reawakened/editor-model";
import type { render as Render, createElement as CreateElement } from "preact";
import type { act as Act } from "preact/test-utils";
import type { ArtworkRegionMap as RegionMap } from "../src/artwork-region-map.tsx";
import type { ArtworkFramePreview } from "../src/artwork-pixel-preview.tsx";
import type { commandScopeRegistry as CommandScopeRegistry } from "../src/command-scope.tsx";

type Artwork = ArtworkSourceSnapshot["artwork"];
let render: typeof Render;
let h: typeof CreateElement;
let act: typeof Act;
let ArtworkRegionMap: typeof RegionMap;
let commandScopeRegistry: typeof CommandScopeRegistry;

before(async () => {
  // Register DOM globals before loading UI modules, which read browser state during initialization.
  GlobalRegistrator.register();
  Object.defineProperty(SVGSVGElement.prototype, "getScreenCTM", {
    configurable: true, value: () => ({ a: 1, b: 0, c: 0, d: 1 }),
  });
  ({ render, createElement: h } = await import("preact"));
  ({ act } = await import("preact/test-utils"));
  ({ ArtworkRegionMap } = await import("../dist/artwork-region-map.js"));
  ({ commandScopeRegistry } = await import("../dist/command-scope.js"));
});
after(() => GlobalRegistrator.unregister());

function source(): Artwork {
  return {
    canvas: [32, 24],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: [{ id: "bank", name: "Bank" }, { id: "overlap", name: "Overlap" }],
    frames: [
      { id: "still", name: "Still", durationMs: 100, cels: [], regions: [{ region: "bank", rect: [0, 0, 16, 16] }], recipe: null, overrides: [] },
      { id: "flash", name: "Flash", durationMs: 100, cels: [], regions: [{ region: "bank", rect: [8, 4, 4, 8] }, { region: "overlap", rect: [8, 4, 4, 8] }], recipe: null, overrides: [] },
      { id: "blank", name: "Blank", durationMs: 100, cels: [], regions: [], recipe: null, overrides: [] },
    ],
    retired: { layers: [], frames: [], regions: [] },
  };
}

const unavailablePreview = async () => ({ ok: false as const, message: "No pixel inputs in this geometry fixture." });
async function setup(artwork: Artwork, preview: ArtworkFramePreview = unavailablePreview) {
  const root = document.createElement("div");
  document.body.append(root);
  const inspected: [string, string][] = [];
  const created: [string, readonly [number, number, number, number]][] = [];
  const edited: [string, string, readonly number[], readonly number[]][] = [];
  // The artwork view owns the frame, so this host stands in for it: a requested change is applied and the map re-rendered.
  let selectedFrame = artwork.frames[0]?.id ?? "";
  let shown: { artwork: Artwork; inspectEnabled: boolean; mutationsEnabled: boolean; cropDraftRegions: ReadonlySet<string> } | null = null;
  const paint = (): void => {
    ok(shown);
    render(h(ArtworkRegionMap, {
      ...shown, preview, children: null, frameId: selectedFrame,
      onFrameChange: (next: string) => { selectedFrame = next; paint(); },
      onInspect: (frameId, regionId) => inspected.push([frameId, regionId]),
      onCreateRegion: async (frameId, rect) => { created.push([frameId, rect]); return null; },
      onEditRegion: (frameId, regionId, previousRect, rect) => edited.push([frameId, regionId, previousRect, rect]),
    }), root);
  };
  const update = async (next: Artwork, inspectEnabled = true, mutationsEnabled = true, cropDraftRegions = new Set<string>()) => {
    shown = { artwork: next, inspectEnabled, mutationsEnabled, cropDraftRegions };
    await act(() => paint());
  };
  await update(artwork);
  const command = async (id: string) => {
    const button = root.querySelector<HTMLButtonElement>(`button[data-command="artworkRegionMap.${id}"]`);
    ok(button);
    await act(() => button.click());
  };
  const region = async (id: string) => {
    const button = [...root.querySelectorAll<HTMLButtonElement>(".tkr-artwork-region-list button")]
      .find((candidate) => candidate.textContent?.includes(id));
    ok(button);
    await act(() => button.click());
  };
  const frame = async (id: string) => {
    const select = root.querySelector<HTMLSelectElement>("select");
    ok(select);
    await act(() => { select.value = id; select.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  const rect = (attribute: string, id: string) => {
    const element = root.querySelector(`[${attribute}="${id}"]`);
    ok(element);
    return ["x", "y", "width", "height"].map((name) => Number(element.getAttribute(name)));
  };
  const viewBox = () => root.querySelector('svg[aria-label="Region map"]')?.getAttribute("viewBox");
  const pointer = async (type: string, target: Element, x: number, y: number, pointerId = 1) => {
    const event = new PointerEvent(type, { bubbles: true, button: 0, clientX: x, clientY: y });
    Object.defineProperty(event, "pointerId", { value: pointerId });
    await act(() => { target.dispatchEvent(event); });
  };
  const preparePointerMap = (project: (x: number, y: number) => readonly [number, number] = (x, y) => [x, y]) => {
    const map = root.querySelector<SVGSVGElement>('svg[aria-label="Region map"]');
    ok(map);
    Object.defineProperty(map, "getScreenCTM", { configurable: true, value: () => ({ a: 1, b: 0, c: 0, d: 1, inverse: () => ({}) }) });
    Object.defineProperty(map, "createSVGPoint", { configurable: true, value: () => ({
      x: 0, y: 0, matrixTransform(this: { x: number; y: number }) {
        const [x, y] = project(this.x, this.y);
        return { x, y };
      },
    }) });
    Object.defineProperty(map, "setPointerCapture", { configurable: true, value: () => undefined });
    return map;
  };
  const registry = () => {
    const scope = root.querySelector("[data-tkr-command-scope]");
    ok(scope);
    const current = commandScopeRegistry(scope);
    ok(current);
    return current;
  };
  const registered = async (id: string) => {
    let executed = false;
    await act(() => { executed = registry().execute(`artworkRegionMap.${id}`); });
    return executed;
  };
  const enabled = (id: string) => registry().getCommand(`artworkRegionMap.${id}`)?.disabled !== true;
  const dispose = async () => { await act(() => render(null, root)); root.remove(); };
  return { root, inspected, created, edited, update, command, registered, enabled, frame, region, rect, viewBox, pointer, preparePointerMap, dispose };
}


test("named-region repeat preview follows the selected frame crop and clears when source pixels are unavailable", async () => {
  const artwork = source();
  const originalContext = HTMLCanvasElement.prototype.getContext;
  const originalImageData = Object.getOwnPropertyDescriptor(globalThis, "ImageData");
  HTMLCanvasElement.prototype.getContext = (() => ({ putImageData() {}, clearRect() {}, drawImage() {} })) as unknown as typeof originalContext;
  Object.defineProperty(globalThis, "ImageData", { configurable: true, value: class {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
    constructor(data: Uint8ClampedArray, width: number, height: number) { this.data = data; this.width = width; this.height = height; }
  } });
  const loaded = await setup(artwork, async () => ({ ok: true, picture: { w: 32, h: 24, rgba: new Uint8Array(32 * 24 * 4) } }));
  try {
    await act(async () => { await Promise.resolve(); });
    equal(loaded.root.querySelector(".tkr-artwork-seam-preview p")?.textContent,
      "Selected named region Bank. Read-only source context; no board placements are shown.");
    const seam = loaded.root.querySelector<HTMLElement>(".tkr-artwork-seam-preview");
    ok(seam);
    const registry = commandScopeRegistry(seam);
    ok(registry);
    await act(() => { equal(registry.execute("artworkSeams.neighbors"), true); });
    await loaded.frame("flash");
    await act(async () => { await Promise.resolve(); });
    equal(loaded.root.querySelector(".tkr-artwork-seam-preview p")?.textContent,
      "Selected named region Bank. Read-only source context; no board placements are shown.");
    equal(loaded.root.querySelector<HTMLCanvasElement>(".tkr-artwork-region-selected-preview canvas")?.width, 4);
    await loaded.region("overlap");
    equal(loaded.root.querySelector(".tkr-artwork-seam-preview p")?.textContent,
      "Selected named region Overlap. Read-only source context; no board placements are shown.");
    await act(() => { equal(registry.execute("artworkSeams.repeat"), true); });
    equal(loaded.edited.length, 0);
    equal(loaded.created.length, 0);
    await loaded.frame("blank");
    equal(loaded.root.querySelector(".tkr-artwork-seam-preview canvas"), null);
  } finally {
    await loaded.dispose();
    HTMLCanvasElement.prototype.getContext = originalContext;
    if (originalImageData === undefined) Reflect.deleteProperty(globalThis, "ImageData");
    else Object.defineProperty(globalThis, "ImageData", originalImageData);
  }
});
test("region selection uses each frame's authored geometry and leaves the artwork unchanged", async () => {
  const artwork = source();
  const original = structuredClone(artwork);
  const ui = await setup(artwork);
  try {
    deepEqual(ui.rect("data-artwork-map-region", "bank"), [0, 0, 16, 16]);
    await ui.frame("flash");
    deepEqual(ui.rect("data-artwork-map-region", "bank"), [8, 4, 4, 8]);
    await ui.region("overlap");
    deepEqual(ui.rect("data-artwork-overview-region", "overlap"), [8, 4, 4, 8]);
    await ui.command("focusRegion");
    equal(ui.viewBox(), "8 4 4 8");
    await ui.command("inspectRegion");
    deepEqual(ui.inspected, [["flash", "overlap"]]);
    await ui.command("wholeCanvas");
    equal(ui.viewBox(), "0 0 32 24");
    const bank = ui.root.querySelector('[data-artwork-map-region="bank"]');
    ok(bank);
    await act(() => { bank.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true })); });
    deepEqual(ui.rect("data-artwork-overview-region", "bank"), [8, 4, 4, 8]);
    deepEqual(artwork, original);
  } finally { await ui.dispose(); }
});

test("accepted geometry and disappearing selections never leave stale map or inspector targets", async () => {
  const artwork = source();
  const ui = await setup(artwork);
  try {
    await ui.frame("flash");
    await ui.region("overlap");
    await ui.command("focusRegion");
    const revised = { ...artwork, frames: artwork.frames.map((frame) => frame.id === "flash"
      ? { ...frame, regions: [{ region: "bank", rect: [10, 6, 3, 5] as const }] }
      : frame) };
    await ui.update(revised);
    equal(ui.root.querySelector('[data-artwork-map-region="overlap"]') === null, true);
    deepEqual(ui.rect("data-artwork-overview-region", "bank"), [10, 6, 3, 5]);
    equal(ui.viewBox(), "10 6 3 5");
    await ui.command("inspectRegion");
    deepEqual(ui.inspected, [["flash", "bank"]]);
    await ui.update({ ...revised, frames: revised.frames.filter((frame) => frame.id !== "flash") });
    equal(ui.root.querySelector<HTMLSelectElement>("select")?.value, "still");
    deepEqual(ui.rect("data-artwork-map-region", "bank"), [0, 0, 16, 16]);
    await ui.command("inspectRegion");
    deepEqual(ui.inspected.at(-1), ["still", "bank"]);
  } finally { await ui.dispose(); }
});

test("an empty frame has no stale geometry or enabled crop action", async () => {
  const ui = await setup(source());
  try {
    await ui.command("focusRegion");
    await ui.frame("blank");
    equal(ui.root.querySelector("[data-artwork-map-region]") === null, true);
    equal(ui.root.querySelector("[data-artwork-overview-region]") === null, true);
    equal(ui.viewBox(), "0 0 32 24");
    ok(ui.root.textContent?.includes("This frame has no named regions."));
    for (const id of ["focusRegion", "inspectRegion"]) {
      equal(ui.root.querySelector<HTMLButtonElement>(`[data-command="artworkRegionMap.${id}"]`)?.disabled, true);
      await ui.command(id);
    }
    deepEqual(ui.inspected, []);
  } finally { await ui.dispose(); }
});

test("hyphenated native IDs retain distinct frame and region command targets", async () => {
  const base = source();
  const artwork: Artwork = {
    ...base,
    regions: [{ id: "bank-west", name: "West bank" }, { id: "bankwest", name: "Other bank" }],
    frames: [
      { ...base.frames[0]!, id: "still-frame", regions: [{ region: "bank-west", rect: [0, 0, 4, 4] }, { region: "bankwest", rect: [4, 0, 4, 4] }] },
      { ...base.frames[1]!, id: "flash-frame", regions: [{ region: "bank-west", rect: [8, 4, 4, 8] }] },
    ],
  };
  const original = structuredClone(artwork);
  const ui = await setup(artwork);
  try {
    await ui.region("bankwest");
    await ui.command("inspectRegion");
    deepEqual(ui.inspected, [["still-frame", "bankwest"]]);
    await ui.frame("flash-frame");
    deepEqual(ui.rect("data-artwork-map-region", "bank-west"), [8, 4, 4, 8]);
    await ui.command("inspectRegion");
    deepEqual(ui.inspected.at(-1), ["flash-frame", "bank-west"]);
    await ui.frame("still-frame");
    await ui.region("bank-west");
    await ui.command("inspectRegion");
    deepEqual(ui.inspected.at(-1), ["still-frame", "bank-west"]);
    deepEqual(artwork, original);
  } finally { await ui.dispose(); }
});

test("a blocked inspector leaves map navigation available without a misleading edit action", async () => {
  const artwork = source();
  const ui = await setup(artwork);
  try {
    await ui.update(artwork, false);
    equal(ui.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.inspectRegion"]')?.disabled, true);
    await ui.frame("flash");
    await ui.region("overlap");
    await ui.command("focusRegion");
    equal(ui.viewBox(), "8 4 4 8");
    await ui.command("inspectRegion");
    deepEqual(ui.inspected, []);
    await ui.update(artwork, true);
    await ui.command("inspectRegion");
    deepEqual(ui.inspected, [["flash", "overlap"]]);
  } finally { await ui.dispose(); }
});
test("registered drawing gestures include both endpoints in every direction and a click is one pixel", async () => {
  const ui = await setup(source());
  try {
    const map = ui.preparePointerMap();
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 10.8, 10.2);
    ok(ui.root.querySelector("[data-artwork-region-gesture]"));
    equal(ui.root.querySelector('[data-artwork-map-region="bank"]') !== null, true);
    await ui.pointer("pointermove", map, 7.1, 5.9);
    await ui.pointer("pointerup", map, 7.1, 5.9);
    deepEqual(ui.created, [["still", [7, 5, 4, 6]]]);
    equal(ui.root.querySelector("[data-artwork-region-gesture]"), null);
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 7.1, 5.9, 2);
    await ui.pointer("pointerup", map, 10.8, 10.2, 2);
    deepEqual(ui.created.at(-1), ["still", [7, 5, 4, 6]]);
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 10.8, 10.2, 3);
    await ui.pointer("pointerup", map, 7.1, 10.2, 3);
    deepEqual(ui.created.at(-1), ["still", [7, 10, 4, 1]]);
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 7.1, 5.9, 4);
    await ui.pointer("pointerup", map, 7.1, 10.2, 4);
    deepEqual(ui.created.at(-1), ["still", [7, 5, 1, 6]]);
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 4.4, 3.7, 5);
    await ui.pointer("pointerup", map, 4.4, 3.7, 5);
    deepEqual(ui.created.at(-1), ["still", [4, 3, 1, 1]]);
  } finally { await ui.dispose(); }
});

test("move preserves size, rounds captured displacement, commits once, and ignores lost capture after release", async () => {
  const ui = await setup(source());
  try {
    const map = ui.preparePointerMap();
    const selected = ui.root.querySelector('[data-artwork-map-region="bank"]');
    ok(selected);
    await ui.pointer("pointerdown", selected, 2.25, 3.25);
    await ui.pointer("pointermove", map, 4.25, 6.25);
    deepEqual(ui.rect("data-artwork-region-gesture", ""), [2, 3, 16, 16]);
    await ui.pointer("pointerup", map, 4.25, 6.25);
    await ui.pointer("lostpointercapture", map, 4.25, 6.25);
    deepEqual(ui.edited, [["still", "bank", [0, 0, 16, 16], [2, 3, 16, 16]]]);
    equal(ui.root.querySelector('[data-artwork-map-region="bank"]')?.getAttribute("x"), "0");
    await ui.pointer("pointerdown", selected, 2.25, 3.25, 2);
    await ui.pointer("pointerup", map, 2.25, 3.25, 2);
    deepEqual(ui.edited, [["still", "bank", [0, 0, 16, 16], [2, 3, 16, 16]]]);
  } finally { await ui.dispose(); }
});

test("each resize handle keeps its opposite corner fixed and clamps to a one-pixel minimum", async () => {
  const corners = [
    ["nw", [0, 0], [15, 15], [15, 15, 1, 1]],
    ["ne", [16, 0], [40, -20], [0, 0, 32, 16]],
    ["sw", [0, 16], [-20, 40], [0, 0, 16, 24]],
    ["se", [16, 16], [40, 40], [0, 0, 32, 24]],
  ] as const;
  for (const [corner, start, end, expected] of corners) {
    const ui = await setup(source());
    try {
      const map = ui.preparePointerMap();
      const handle = ui.root.querySelector(`[data-artwork-region-handle="${corner}"]`);
      ok(handle);
      await ui.pointer("pointerdown", handle, start[0], start[1]);
      await ui.pointer("pointerup", map, end[0], end[1]);
      deepEqual(ui.edited.at(-1)?.[3], expected);
    } finally { await ui.dispose(); }
  }
});
test("resize rounds captured off-center displacement and preserves no-op geometry under fractional screen mapping", async () => {
  const ui = await setup(source());
  try {
    const map = ui.preparePointerMap((x, y) => [x / 3 + 0.2, y / 3 + 0.2]);
    const handle = ui.root.querySelector('[data-artwork-region-handle="se"]');
    ok(handle);
    await ui.pointer("pointerdown", handle, 45.75, 44.1);
    await ui.pointer("pointerup", map, 45.75, 44.1);
    deepEqual(ui.edited, []);
    await ui.pointer("pointerdown", handle, 45.75, 44.1, 2);
    await ui.pointer("pointerup", map, 60.75, 56.1, 2);
    deepEqual(ui.edited, [["still", "bank", [0, 0, 16, 16], [0, 0, 21, 20]]]);
  } finally { await ui.dispose(); }
});

test("registered gesture cancellation needs no queued pointer action and cannot commit on later release", async () => {
  const ui = await setup(source());
  try {
    const map = ui.preparePointerMap();
    equal(await ui.registered("gestureCancel"), false);
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 2, 2);
    await ui.pointer("pointermove", map, 8, 8);
    ok(ui.root.querySelector("[data-artwork-region-gesture]"));
    equal(await ui.registered("gestureCancel"), true);
    equal(ui.root.querySelector("[data-artwork-region-gesture]"), null);
    await ui.pointer("pointerup", map, 8, 8);
    deepEqual(ui.created, []);
    equal(await ui.registered("gestureCancel"), false);
  } finally { await ui.dispose(); }
});

test("active selected-region drag focuses the map so Escape cancels from a prior control focus", async () => {
  const ui = await setup(source());

  try {
    const input = document.createElement("input");
    ui.root.append(input);
    input.focus();
    const map = ui.preparePointerMap();
    const selected = ui.root.querySelector('[data-artwork-map-region="bank"]');
    ok(selected);
    await ui.pointer("pointerdown", selected, 2, 2);
    equal(document.activeElement, map);
    await act(() => { map.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await ui.pointer("pointerup", map, 8, 8);
    deepEqual(ui.edited, []);
  } finally { await ui.dispose(); }
});
test("registered begin, update, and finish commands have real queued or keyboard work", async () => {
  const ui = await setup(source());
  try {
    equal(await ui.registered("gestureBegin"), true);
    equal(ui.enabled("gestureUpdate"), false);
    equal(ui.enabled("gestureFinish"), true);
    deepEqual(ui.rect("data-artwork-region-gesture", ""), [0, 0, 16, 16]);
    const map = ui.root.querySelector<SVGSVGElement>('svg[aria-label="Region map"]');
    ok(map);
    await act(() => { map.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    equal(ui.enabled("gestureUpdate"), false);
    equal(ui.enabled("gestureFinish"), true);
    await ui.registered("gestureFinish");
    deepEqual(ui.edited, [["still", "bank", [0, 0, 16, 16], [1, 0, 16, 16]]]);
    equal(ui.enabled("gestureFinish"), false);
  } finally { await ui.dispose(); }
});

test("cancel and target crop drafts prevent direct manipulation without blocking another region", async () => {
  const artwork = source();
  const ui = await setup(artwork);
  try {
    const map = ui.preparePointerMap();
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 2, 2);
    await ui.pointer("pointermove", map, 8, 8);
    await ui.pointer("pointercancel", map, 8, 8);
    await ui.pointer("pointerup", map, 8, 8);
    deepEqual(ui.created, []);
    await ui.update(artwork, true, true, new Set(["still:bank"]));
    equal(ui.root.querySelector('[data-artwork-region-handle="nw"]'), null);
    const selected = ui.root.querySelector('[data-artwork-map-region="bank"]');
    ok(selected);
    await ui.pointer("pointerdown", selected, 2, 2, 2);
    await ui.pointer("pointerup", map, 5, 5, 2);
    deepEqual(ui.edited, []);
    await ui.frame("flash");
    await ui.region("overlap");
    ok(ui.root.querySelector('[data-artwork-region-handle="nw"]'));
  } finally { await ui.dispose(); }
});

test("read-only map state disables creation commands and cannot accept a direct pointer gesture", async () => {
  const artwork = source();
  const ui = await setup(artwork);
  try {
    await ui.update(artwork, true, false);
    equal(ui.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.drawNewRegion"]')?.disabled, true);
    equal(ui.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createWholeCanvasRegion"]')?.disabled, true);
    const map = ui.preparePointerMap();
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 2, 2);
    await ui.pointer("pointerup", map, 8, 8);
    const selected = ui.root.querySelector('[data-artwork-map-region="bank"]');
    ok(selected);
    await ui.pointer("pointerdown", selected, 2, 2, 2);
    await ui.pointer("pointerup", map, 8, 8, 2);
    deepEqual(ui.created, []);
    deepEqual(ui.edited, []);
  } finally { await ui.dispose(); }
});
test("registered whole-canvas and keyboard gesture commands use provisional state until release", async () => {
  const ui = await setup(source());
  try {
    await ui.command("createWholeCanvasRegion");
    deepEqual(ui.created, [["still", [0, 0, 32, 24]]]);
    ui.created.length = 0;
    const map = ui.preparePointerMap();
    await ui.command("drawNewRegion");
    await act(() => { map.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    ok(ui.root.querySelector("[data-artwork-region-gesture]"));
    await act(() => { map.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    await act(() => { map.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await act(() => { map.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
    deepEqual(ui.created, [["still", [0, 0, 2, 2]]]);
  } finally { await ui.dispose(); }
});

test("Escape, frame change, and lost capture cancel active gestures without a later release commit", async () => {
  const artwork = source();
  const ui = await setup(artwork);
  try {
    const map = ui.preparePointerMap();
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 2, 2);
    await ui.pointer("pointermove", map, 6, 6);
    await act(() => { map.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await ui.pointer("pointerup", map, 6, 6);
    equal(ui.root.querySelector("[data-artwork-region-gesture]"), null);
    deepEqual(ui.created, []);
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 2, 2, 2);
    await ui.frame("flash");
    await ui.pointer("pointerup", map, 6, 6, 2);
    deepEqual(ui.created, []);
    await ui.command("drawNewRegion");
    const activeMap = ui.root.querySelector('svg[aria-label="Region map"]');
    ok(activeMap);
    await ui.pointer("pointerdown", activeMap, 2, 2, 3);
    await ui.pointer("lostpointercapture", activeMap, 6, 6, 3);
    await ui.pointer("pointerup", activeMap, 6, 6, 3);
    deepEqual(ui.created, []);
  } finally { await ui.dispose(); }
});
test("unmount during a captured gesture cannot commit from a later pointer release", async () => {
  const ui = await setup(source());
  const map = ui.preparePointerMap();
  try {
    await ui.command("drawNewRegion");
    await ui.pointer("pointerdown", map, 2, 2);
    await ui.pointer("pointermove", map, 6, 6);
    await ui.dispose();
    await ui.pointer("pointerup", map, 6, 6);
    await ui.pointer("lostpointercapture", map, 6, 6);
    deepEqual(ui.created, []);
  } finally { await ui.dispose(); }
});
