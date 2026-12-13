import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type { ArtworkPixelAuthoring, ArtworkPixelBasis, ArtworkPixelPreviewResult, ArtworkSourceSnapshot } from "@tk-reawakened/editor-model";
import type { render as Render, createElement as CreateElement } from "preact";
import type { act as Act } from "preact/test-utils";
import type { ArtworkPixelEditor as PixelEditor } from "../src/artwork-pixel-editor.tsx";
import type { commandScopeRegistry as CommandScopeRegistry } from "../src/command-scope.tsx";

type Artwork = ArtworkSourceSnapshot["artwork"];
let render: typeof Render;
let h: typeof CreateElement;
let act: typeof Act;
let ArtworkPixelEditor: typeof PixelEditor;
let commandScopeRegistry: typeof CommandScopeRegistry;

before(async () => {
  // happy-dom must register its globals before any UI module reads browser state, so these imports cannot be static.
  GlobalRegistrator.register();
  ({ render, createElement: h } = await import("preact"));
  ({ act } = await import("preact/test-utils"));
  ({ ArtworkPixelEditor } = await import("../dist/artwork-pixel-editor.js"));
  ({ commandScopeRegistry } = await import("../dist/command-scope.js"));
});
after(() => GlobalRegistrator.unregister());

const artwork: Artwork = {
  canvas: [4, 4],
  layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
  regions: [],
  frames: [
    { id: "one", name: "One", durationMs: 100, cels: [], regions: [], recipe: null, overrides: [] },
    { id: "two", name: "Two", durationMs: 100, cels: [], regions: [], recipe: null, overrides: [] },
  ],
  retired: { layers: [], frames: [], regions: [] },
};
const basis = Object.freeze({}) as ArtworkPixelBasis;
const picture = { w: 4, h: 4, rgba: new Uint8Array(64) };

function fakePort() {
  const applied: Parameters<ArtworkPixelAuthoring["apply"]>[0][] = [];
  const effects: Parameters<ArtworkPixelAuthoring["prepareEffect"]>[0][] = [];
  const held = new Map<string, (result: ArtworkPixelPreviewResult) => void>();
  const previews: string[] = [];
  const authoring: ArtworkPixelAuthoring = {
    preview: ({ frameId }) => {
      previews.push(frameId);
      const hold = held.get(frameId);
      if (hold === undefined) return Promise.resolve({ ok: true, picture, basis });
      // The test tsconfig's lib predates Promise.withResolvers.
      return new Promise<ArtworkPixelPreviewResult>((resolve) => held.set(frameId, resolve));
    },
    previewDraft: async () => ({ ok: true, picture, basis: null }),
    sample: async () => ({ ok: true, rgba: [0, 0, 0, 0] }),
    apply: async (options) => { applied.push(options); return { ok: false, rejection: { message: "recorded" } } as never; },
    addLayer: async () => ({ ok: false, rejection: { message: "unused" } }) as never,
    prepareEffect: async (options) => { effects.push(options); return { ok: false, message: "recorded" }; },
    applyEffect: async () => ({ ok: false, rejection: { message: "unused" } }) as never,
    cancelEffect: () => undefined,
    dispose: () => undefined,
  };
  return { authoring, applied, effects, held, previews };
}

async function setup(port = fakePort(), visible = true,
  recipePreview: { readonly frameId: string; readonly revision: number; readonly assetRevision: number; readonly result: ArtworkPixelPreviewResult } | null = null) {
  const root = document.createElement("div");
  document.body.append(root);
  let revision = 1;
  let assetRevision = 0;
  const submitted: string[] = [];
  const accepted: string[] = [];
  // The artwork view owns the frame, so this host applies a requested frame change and re-renders.
  let selectedFrame = artwork.frames[0]!.id;
  let shown = visible;
  const paint = (): void => {
    render(h(ArtworkPixelEditor, {
      artwork, revision, assetRevision, disabled: false, visible: shown, authoring: port.authoring, frameId: selectedFrame, recipePreview,
      onFrameChange: (next: string) => { selectedFrame = next; paint(); },
      submit: (run: () => Promise<never>, label: string) => { submitted.push(label); return run(); },
      onAccepted: (_editId: string, label: string) => accepted.push(label), onMessage: () => undefined,
    } as never), root);
  };
  const mount = async (next: boolean) => {
    shown = next;
    await act(() => paint());
  };
  await mount(visible);
  await act(async () => { await Promise.resolve(); });
  const scope = root.querySelector<HTMLElement>("[data-tkr-command-scope]");
  ok(scope);
  const registry = commandScopeRegistry(scope);
  ok(registry);
  const field = (label: string): HTMLInputElement => {
    const input = [...root.querySelectorAll("label")].find(item => item.textContent?.startsWith(label))?.querySelector("input");
    ok(input, `missing ${label}`);
    return input;
  };
  const type = async (label: string, value: string) => { const input = field(label); await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); }); };
  const run = async (id: string) => { let ran = false; await act(() => { ran = registry.execute(id); }); await act(async () => { await Promise.resolve(); }); return ran; };
  const setRevision = async (next: number) => { revision = next; await act(() => paint()); await act(async () => { await Promise.resolve(); }); };
  const setAssetRevision = async (next: number) => {
    assetRevision = next;
    await act(() => paint());
    await act(async () => { await Promise.resolve(); });
  };
  const dispose = async () => { await act(() => render(null, root)); root.remove(); };
  return { root, port, registry, field, type, run, mount, setRevision, setAssetRevision, submitted, accepted, dispose };
}

test("New Paint Layer is disabled while the preview loads and adds the layer once it settles", async () => {
  const port = fakePort();
  port.held.set(artwork.frames[0]!.id, () => undefined);
  const ui = await setup(port);
  try {
    equal(ui.registry.getCommand("artworkPixels.addLayer")?.disabled, true, "a load in flight disables New Paint Layer");
    const release = port.held.get(artwork.frames[0]!.id);
    ok(release, "the test owns the held preview");
    await act(() => release({ ok: true, picture, basis }));
    await act(async () => { await Promise.resolve(); });
    ok(ui.registry.getCommand("artworkPixels.addLayer")?.disabled !== true, "the command re-enables after the preview");
    let added = 0;
    port.authoring.addLayer = async () => {
      added += 1;
      return { ok: false, rejection: { message: "recorded" } } as never;
    };
    equal(await ui.run("artworkPixels.addLayer"), true);
    equal(added, 1, "the layer edit runs once, not a busy refusal");
  } finally { await ui.dispose(); }
});

test("Toggle Selected Cell selects an exact non-origin cell and Apply at scope origin edits only that cell", async () => {
  const ui = await setup();
  try {
    await ui.type("Cell X", "2");
    await ui.type("Cell Y", "1");
    equal(await ui.run("artworkPixels.toggleCell"), true);
    const selections = [...ui.root.querySelectorAll(".tkr-artwork-pixel-selection")];
    equal(selections.length, 1);
    deepEqual(["x", "y", "width", "height"].map(name => Number(selections[0]!.getAttribute(name))), [2, 1, 1, 1]);
    equal(await ui.run("artworkPixels.applyAtScopeOrigin"), true);
    equal(ui.port.applied.length, 1);
    deepEqual(ui.port.applied[0]!.scope, { kind: "cells", rects: [[2, 1, 1, 1]] });
    deepEqual(ui.port.applied[0]!.operation, { type: "stroke", tool: "pencil", points: [[2, 1]], rgba: [255, 255, 255, 255] });
    await ui.run("artworkPixels.toggleCell");
    equal(ui.root.querySelectorAll(".tkr-artwork-pixel-selection").length, 0);
    equal(ui.registry.getCommand("artworkPixels.applyAtScopeOrigin")?.disabled, true);
  } finally { await ui.dispose(); }
});

test("Apply Move or Copy is refused until the Move or Copy tool is chosen", async () => {
  const ui = await setup();
  try {
    equal(ui.registry.getCommand("artworkPixels.moveCopy")?.disabled, true);
    equal(await ui.run("artworkPixels.moveCopy"), false);
    equal(ui.port.applied.length, 0);
    await ui.run("artworkPixels.copy");
    equal(ui.registry.getCommand("artworkPixels.moveCopy")?.disabled === true, false);
    await ui.run("artworkPixels.moveCopy");
    equal(ui.port.applied.length, 1);
    equal(ui.port.applied[0]!.operation.type, "copy");
  } finally { await ui.dispose(); }
});

test("a new frame never shows the previous frame's picture while it loads", async () => {
  const port = fakePort();
  const ui = await setup(port);
  try {
    ok(ui.root.querySelector(".tkr-artwork-pixel-canvas"));
    port.held.set("two", () => undefined);
    const frame = ui.root.querySelector<HTMLSelectElement>("select");
    ok(frame);
    await act(() => { frame.value = "two"; frame.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    equal(ui.root.querySelector(".tkr-artwork-pixel-canvas") === null, true, "the previous frame's canvas stayed mounted");
    equal(ui.registry.getCommand("artworkPixels.applyAtScopeOrigin")?.disabled, true);
  } finally { await ui.dispose(); }
});

test("a hidden editor keeps its frame choice and does no preview I/O until shown again", async () => {
  const port = fakePort();
  const ui = await setup(port);
  try {
    const frame = ui.root.querySelector<HTMLSelectElement>("select");
    ok(frame);
    await act(() => { frame.value = "two"; frame.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { await Promise.resolve(); });
    const before = port.previews.length;
    await ui.mount(false);
    await act(async () => { await Promise.resolve(); });
    equal(port.previews.length, before);
    equal(ui.root.querySelector(".tkr-artwork-pixel-editor")?.hasAttribute("hidden"), true);
    await ui.mount(true);
    await act(async () => { await Promise.resolve(); });
    equal(ui.root.querySelector<HTMLSelectElement>("select")?.value, "two");
    equal(port.previews.at(-1), "two");
  } finally { await ui.dispose(); }
});

test("repeat and neighbor modes only present the accepted rectangle and preserve source revision/history", async () => {
  const port = fakePort();
  const ui = await setup(port);
  try {
    const preview = ui.root.querySelector<HTMLElement>(".tkr-artwork-seam-preview");
    ok(preview);
    const registry = commandScopeRegistry(preview);
    ok(registry);
    equal(ui.root.querySelector(".tkr-artwork-seam-preview p")?.textContent, "Selected rectangle 4 by 4 pixels. Read-only source context; no board placements are shown.");
    await act(() => { equal(registry.execute("artworkSeams.neighbors"), true); });
    equal(registry.getCommand("artworkSeams.neighbors")?.label, "Source neighbors");
    equal(port.previews.length, 1);
    equal(port.applied.length, 0);
    equal(ui.root.querySelector('[aria-label="Artwork with source neighbors"]') !== null, true);
    await ui.setRevision(1);
    equal(port.previews.length, 1, "a clean revision is unchanged by preview controls");
    await ui.setRevision(2);
    equal(port.previews.length, 2, "an accepted edit revision refreshes the source pixels");
    await act(() => { equal(registry.execute("artworkSeams.repeat"), true); });
    equal(ui.root.querySelector('[aria-label="Artwork repeated three by three"]') !== null, true);
    equal(port.previews.length, 2, "switching presentation mode does not recompute the source model");
    await ui.setRevision(1);
    equal(port.previews.length, 3, "Undo's accepted revision refreshes the source pixels");
    await act(() => { equal(registry.execute("artworkSeams.neighbors"), true); });
    equal(port.previews.length, 3, "preview switches do not disturb the undone revision");
    await ui.setRevision(2);
    equal(port.previews.length, 4, "Redo's accepted revision refreshes the source pixels");
    equal(ui.submitted.length, 0, "preview changes never enter the edit submission path");
    equal(ui.accepted.length, 0, "preview changes never create history acceptance receipts");
  } finally { await ui.dispose(); }
});

test("selected-cell preview labels and bounds the selection without changing the editing scope", async () => {
  const ui = await setup();
  try {
    const scope = [...ui.root.querySelectorAll("label")].find(label => label.textContent?.startsWith("Scope"))?.querySelector("select");
    ok(scope);
    await act(() => { scope.value = "cells"; scope.dispatchEvent(new Event("change", { bubbles: true })); });
    await ui.type("Cell X", "1");
    await ui.type("Cell Y", "1");
    await ui.run("artworkPixels.toggleCell");
    await ui.type("Cell X", "3");
    await ui.type("Cell Y", "2");
    await ui.run("artworkPixels.toggleCell");
    equal(ui.root.querySelector(".tkr-artwork-seam-preview p")?.textContent,
      "Bounding rectangle of 2 selected cells; gaps are not selected. Read-only source context; no board placements are shown.");
    const canvas = ui.root.querySelector<HTMLCanvasElement>(".tkr-artwork-seam-preview canvas");
    ok(canvas);
    deepEqual([canvas.width, canvas.height], [27, 18]);
    await ui.run("artworkPixels.applyAtScopeOrigin");
    deepEqual(ui.port.applied[0]?.scope, { kind: "cells", rects: [[1, 1, 1, 1], [3, 2, 1, 1]] });
  } finally { await ui.dispose(); }
});

test("Overlay sends one source rectangle matching equal-sized selected cells and the active projection", async () => {
  const ui = await setup();
  try {
    await ui.type("Cell X", "0");
    await ui.type("Cell Y", "0");
    await ui.run("artworkPixels.toggleCell");
    await ui.type("Cell X", "3");
    await ui.type("Cell Y", "2");
    await ui.run("artworkPixels.toggleCell");
    // The Effect picker's options carry their name only as text.
    const effect = [...ui.root.querySelectorAll("select")].find(select => [...select.options].some(option => option.textContent === "overlay"));
    ok(effect);
    await act(() => { effect.value = "overlay"; effect.dispatchEvent(new Event("change", { bubbles: true })); });
    await ui.run("artworkPixels.projectionCel");
    await ui.run("artworkPixels.previewEffect");
    equal(ui.port.effects.length, 1);
    const sent = ui.port.effects[0]!;
    equal(sent.projection, "cel");
    deepEqual(sent.scope, { kind: "cells", rects: [[0, 0, 1, 1], [3, 2, 1, 1]] });
    ok(sent.effect.kind === "overlay");
    deepEqual(sent.effect.source.scope, { kind: "rectangle", rect: [0, 0, 1, 1] });
  } finally { await ui.dispose(); }
});

test("Begin Numeric Gesture keeps an entered endpoint and finishes exactly there", async () => {
  const ui = await setup();
  try {
    await ui.type("Endpoint X", "2");
    await ui.type("Endpoint Y", "2");
    await ui.run("artworkPixels.beginNumericGesture");
    equal(ui.field("Endpoint X").value, "2");
    equal(ui.field("Endpoint Y").value, "2");
    await ui.run("artworkPixels.updateNumericGesture");
    await ui.run("artworkPixels.finishNumericGesture");
    equal(ui.port.applied.length, 1);
    const operation = ui.port.applied[0]!.operation;
    ok(operation.type === "stroke");
    deepEqual(operation.points.at(-1), [2, 2]);
    equal(operation.points.some(point => point[0] === 3 && point[1] === 3), false);
  } finally { await ui.dispose(); }
});

test("Select Pixels cannot submit a drawing operation at scope origin", async () => {
  const ui = await setup();
  try {
    await ui.run("artworkPixels.select");
    equal(ui.registry.getCommand("artworkPixels.applyAtScopeOrigin")?.disabled, true);
    equal(await ui.run("artworkPixels.applyAtScopeOrigin"), false);
    equal(ui.port.applied.length, 0);
    await ui.run("artworkPixels.pencil");
    equal(await ui.run("artworkPixels.applyAtScopeOrigin"), true);
    equal(ui.port.applied[0]?.operation.type, "stroke");
  } finally { await ui.dispose(); }
});

test("shadow blocker controls use local bounds for off-origin rectangles and sparse cells", async () => {
  const ui = await setup();
  try {
    await ui.type("X", "2");
    await ui.type("Y", "1");
    await ui.type("Width", "2");
    await ui.type("Height", "3");
    const effect = [...ui.root.querySelectorAll("select")].find(select => [...select.options].some(option => option.textContent === "shadow"));
    ok(effect);
    await act(() => { effect.value = "shadow"; effect.dispatchEvent(new Event("change", { bubbles: true })); });
    equal(ui.field("Blocker local X").max, "1");
    equal(ui.field("Blocker local Y").max, "2");
    await ui.type("Blocker local X", "2");
    equal(await ui.run("artworkPixels.addShadowBlocker"), false);
    await ui.type("Blocker local X", "1");
    await ui.type("Blocker local Y", "2");
    equal(await ui.run("artworkPixels.addShadowBlocker"), true);
    await ui.run("artworkPixels.previewEffect");
    deepEqual(ui.port.effects[0]?.scope, { kind: "rectangle", rect: [2, 1, 2, 3] });
    deepEqual(ui.port.effects[0]?.effect, { kind: "shadow", angle: 0, length: 1, strength: 100, blockers: [[1, 2]] });
    await ui.run("artworkPixels.removeShadowBlocker");
    await ui.type("Cell X", "2");
    await ui.type("Cell Y", "1");
    await ui.run("artworkPixels.toggleCell");
    await ui.type("Cell X", "0");
    await ui.type("Cell Y", "3");
    await ui.run("artworkPixels.toggleCell");
    equal(ui.field("Blocker local X").max, "0");
    equal(ui.field("Blocker local Y").max, "0");
    await ui.type("Blocker local Y", "0");
    equal(await ui.run("artworkPixels.addShadowBlocker"), false);
    await ui.type("Blocker local X", "0");
    equal(await ui.run("artworkPixels.addShadowBlocker"), true);
  } finally { await ui.dispose(); }
});
test("asset refresh invalidates and reloads accepted pixels without a document edit", async () => {
  const port = fakePort();
  const ui = await setup(port);
  try {
    const previewCount = port.previews.length;
    const previous = port.authoring.preview;
    port.authoring.preview = async (options, signal) => {
      const result = await previous(options, signal);
      return result.ok ? { ...result, picture: { w: 2, h: 3, rgba: new Uint8Array(24) } } : result;
    };
    await ui.setAssetRevision(1);
    equal(port.previews.length, previewCount + 1);
    const canvas = ui.root.querySelector<HTMLCanvasElement>(".tkr-artwork-pixel-canvas");
    ok(canvas);
    equal(canvas.width, 2, "the refreshed accepted raster replaces the old cached pixels");
    equal(canvas.height, 3);
  } finally {
    await ui.dispose();
  }
});

test("recipe draft previews only replace the composite projection", async () => {
  const port = fakePort();
  let releaseCelPreview: ((result: ArtworkPixelPreviewResult) => void) | undefined;
  const acceptedPreview = port.authoring.preview;
  port.authoring.preview = async (options, signal) => options.projection === "cel"
    ? new Promise((resolve) => { releaseCelPreview = resolve; })
    : acceptedPreview(options, signal);
  const ui = await setup(port, true, {
    frameId: "one", revision: 1, assetRevision: 0,
    result: { ok: true, picture: { w: 2, h: 3, rgba: new Uint8Array(24) }, basis: null },
  });
  try {
    const canvas = ui.root.querySelector<HTMLCanvasElement>(".tkr-artwork-pixel-canvas");
    ok(canvas);
    equal(canvas.width, 2);
    equal(canvas.height, 3);
    const projection = [...ui.root.querySelectorAll<HTMLSelectElement>("select")].find((select) => [...select.options].some((option) => option.value === "cel"));
    ok(projection);
    await act(() => {
      projection.value = "cel";
      projection.dispatchEvent(new Event("change", { bubbles: true }));
    });
    ok(releaseCelPreview, "selecting the cel projection requests its accepted picture");
    await act(() => releaseCelPreview!({ ok: true, picture, basis }));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const celCanvas = ui.root.querySelector<HTMLCanvasElement>(".tkr-artwork-pixel-canvas");
    ok(celCanvas);
    equal(celCanvas.width, 4, "cel projection shows the accepted cel preview rather than the draft composite");
    equal(celCanvas.height, 4);
    await act(() => {
      projection.value = "composite";
      projection.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const compositeCanvas = ui.root.querySelector<HTMLCanvasElement>(".tkr-artwork-pixel-canvas");
    ok(compositeCanvas);
    equal(compositeCanvas.width, 2, "switching back to composite restores the exact draft preview");
    equal(compositeCanvas.height, 3);
  } finally { await ui.dispose(); }
});

test("asset refresh invalidates staged effects and quarter-turn previews", async () => {
  const port = fakePort();
  port.authoring.prepareEffect = async () => ({ ok: true, handle: {} as never, picture }) as never;
  const ui = await setup(port);
  try {
    equal(await ui.run("artworkPixels.previewEffect"), true);
    ok(ui.root.querySelector(".tkr-artwork-pixel-effect-preview"));
    await ui.setAssetRevision(1);
    equal(ui.root.querySelector(".tkr-artwork-pixel-effect-preview") !== null, false);
    equal(await ui.run("artworkPixels.applyEffect"), false, "a refreshed source cannot apply a stale effect handle");

    equal(await ui.run("artworkPixels.rotateClockwise"), true);
    ok([...ui.root.querySelectorAll("button")].some((button) => button.textContent === "Apply quarter-turn"));
    await ui.setAssetRevision(2);
    equal([...ui.root.querySelectorAll("button")].some((button) => button.textContent === "Apply quarter-turn"), false);
  } finally {
    await ui.dispose();
  }
    equal([...ui.root.querySelectorAll("button")].some((button) => button.textContent === "Apply quarter-turn"), false);
  } finally {
    await ui.dispose();
  }
});

}); 