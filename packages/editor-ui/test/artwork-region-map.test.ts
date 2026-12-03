import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ArtworkSourceSnapshot } from "@tk-reawakened/editor-model";
import type { render as Render, createElement as CreateElement } from "preact";
import type { act as Act } from "preact/test-utils";
import type { ArtworkRegionMap as RegionMap } from "../src/artwork-region-map.tsx";

type Artwork = ArtworkSourceSnapshot["artwork"];
let render: typeof Render;
let h: typeof CreateElement;
let act: typeof Act;
let ArtworkRegionMap: typeof RegionMap;

before(async () => {
  // Register browser globals before loading UI modules, which read them during initialization.
  GlobalRegistrator.register();
  ({ render, createElement: h } = await import("preact"));
  ({ act } = await import("preact/test-utils"));
  ({ ArtworkRegionMap } = await import("../dist/artwork-region-map.js"));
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
async function setup(artwork: Artwork) {
  const root = document.createElement("div");
  document.body.append(root);
  const inspected: [string, string][] = [];
  const update = async (next: Artwork, inspectEnabled = true) => {
    await act(() => render(h(ArtworkRegionMap, { artwork: next, preview: unavailablePreview, inspectEnabled, children: null, onInspect: (frameId, regionId) => inspected.push([frameId, regionId]) }), root));
  };
  await update(artwork);
  const command = async (id: string) => {
    const button = root.querySelector<HTMLButtonElement>(`button[data-command="artworkRegionMap.${id}"]`);
    ok(button);
    await act(() => button.click());
  };
  const region = async (id: string) => {
    const button = [...root.querySelectorAll<HTMLButtonElement>(".tkr-artwork-region-list button")]
      .find((candidate) => candidate.textContent?.endsWith(`(${id})`));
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
  const dispose = async () => { await act(() => render(null, root)); root.remove(); };
  return { root, inspected, update, command, frame, region, rect, viewBox, dispose };
}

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
