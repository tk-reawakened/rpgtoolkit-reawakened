import { after, before, test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createDocumentIdentity, createPendingEdits, openArtworkSourceDocument, type ApplyResult, type ArtworkPixelAuthoring, type ArtworkPixelBasis, type ArtworkPixelPreviewResult, type ArtworkSourceCommand, type ArtworkSourceDocument, type ArtworkSourceSnapshot, type NativeRegionBrushCreation, type PendingEdits } from "@tk-reawakened/editor-model";
import { platformOk, type Capability, type PlatformResult, type ReadSignal } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { NativeRegionBrushAuthoring } from "../src/native-region-brush-port.ts";
import type { ArtworkSourceViewDocument } from "../src/artwork-source-view.tsx";
import type { mount as mountEditor, ViewHandle } from "../src/index.ts";

const PATH = "Art/race.tkrart";
const SOURCE = [
  "contract: artwork-source",
  "version: 1.0.0-pre.1",
  "canvas: [4, 4]",
  "layers:",
  "  - {id: ink, name: Ink, visible: true, opacity: 255}",
  "regions:",
  "  - {id: bank, name: Bank}",
  "frames:",
  "  - id: still",
  "    name: Still",
  "    durationMs: 200",
  "    cels:",
  "      - {layer: ink, png: .tkr-artwork-pixels/1111111111111111111111111111111111111111111111111111111111111111.png, offset: [0, 0]}",
  "    regions:",
  "      - {region: bank, rect: [0, 0, 4, 4]}",
  "    recipe: null",
  "    overrides: []",
  "retired: {layers: [], frames: [], regions: []}",
  "",
].join("\n");
const MULTIFRAME_SOURCE = SOURCE.replace("retired: {layers: [], frames: [], regions: []}", [
  "  - id: flash",
  "    name: Flash",
  "    durationMs: 200",
  "    cels: []",
  "    regions:",
  "      - {region: bank, rect: [0, 0, 2, 2]}",
  "    recipe: null",
  "    overrides: []",
  "retired: {layers: [], frames: [], regions: []}",
].join("\n"));
const CREATED_UUID = "123e4567-e89b-42d3-a456-426614174000";
const CREATED_REGION_ID = `region-${CREATED_UUID}`;
const SHARED_ID_SOURCE = SOURCE.replace(/\b(id|layer|region): (?:ink|bank|still)\b/g, "$1: shared");
const SCALAR_NAMES = { layers: "Ink", frames: "Still", regions: "Bank" } as const;
const SCALAR_COLLECTIONS = ["layers", "frames", "regions"] as const;

let mount: typeof mountEditor;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  // The UI reads browser globals at module initialization, so register the DOM before loading it.
  GlobalRegistrator.register();
  Object.defineProperty(SVGSVGElement.prototype, "getScreenCTM", {
    configurable: true, value: () => ({ a: 1, b: 0, c: 0, d: 1 }),
  });
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
});

after(() => GlobalRegistrator.unregister());

interface Gate {
  delayed: boolean;
  afterApply: boolean;
  release: (() => void) | undefined;
}

interface Setup {
  readonly model: ArtworkSourceDocument;
  readonly root: HTMLElement;
  readonly handle: ViewHandle;
  readonly gate: Gate;
  readonly name: HTMLInputElement;
  readonly save: HTMLButtonElement;
  readonly view: ArtworkSourceViewDocument;
  readonly services: MemoryPlatformServices;
  readonly pending: PendingEdits;
}

async function setup(blocked: Pick<ArtworkSourceSnapshot, "readOnly" | "conflict" | "saving"> | null = null, source = SOURCE,
  nativeRegionBrushAuthoring: NativeRegionBrushAuthoring | null = null, nativeArtworkPixelAuthoring: ArtworkPixelAuthoring | null = null,
  capabilities?: readonly Capability[]): Promise<Setup> {
  const host = createMemoryPlatformServices({
    files: { [PATH]: new TextEncoder().encode(source) },
    ...(capabilities === undefined ? {} : { capabilities }),
  });
  const opened = await openArtworkSourceDocument(host.fs, createDocumentIdentity("memory-project", PATH));
  ok(opened.ok);
  const model = opened.document;
  const gate: Gate = { delayed: true, afterApply: false, release: undefined };
  const blockedSnapshot = blocked === null ? null : { ...model.getSnapshot(), ...blocked };
  const view: ArtworkSourceViewDocument = {
    kind: model.kind, identity: model.identity,
    getSnapshot: () => blockedSnapshot ?? model.getSnapshot(), subscribe: (listener) => model.subscribe(listener),
    apply: async (command: ArtworkSourceCommand) => {
      if (gate.delayed) {
        gate.delayed = false;
        const result = gate.afterApply ? model.apply(command) : null;
        await new Promise<void>((resolve) => { gate.release = resolve; });
        return result ?? model.apply(command);
      }
      return model.apply(command);
    },
    save: () => model.save(), resolveConflict: (choice) => model.resolveConflict(choice),
  };
  const root = document.createElement("div");
  document.body.append(root);
  const pending = createPendingEdits();
  let handle: ViewHandle | undefined;
  await act(() => { handle = mount(root, { document: view, services: host, pendingEdits: pending, nativeRegionBrushAuthoring, nativeArtworkPixelAuthoring }); });
  if (handle === undefined) throw new Error("mount returned nothing");
  const layers = root.querySelector<HTMLElement>('section[aria-label="Artwork layers"]');
  ok(layers !== null);
  const name = layers.querySelector<HTMLInputElement>("input");
  ok(name !== null);
  const save = root.querySelector<HTMLButtonElement>('button[data-editor-save="true"]');
  ok(save !== null);
  return { model, root, handle, gate, name, save, view, services: host, pending };
}

test("recipe and override fields are available only to browser-capable artwork hosts", async () => {
  const restricted = await setup();
  try {
    const frames = restricted.root.querySelector<HTMLElement>('section[aria-label="Artwork frames"]');
    ok(frames !== null);
    const labels = [...frames.querySelectorAll("label")].map((label) => label.textContent ?? "");
    equal(labels.some((label) => label.includes("Reusable recipe")), false);
    equal(labels.some((label) => label.includes("Local overrides")), false);
  } finally {
    restricted.handle.dispose();
    restricted.root.remove();
  }

  const browser = await setup(null, SOURCE, null, null, [
    "folderWrite", "fileWatch", "stableProjectHandle", "conflictReload", "conflictAutoSave", "artworkSourceRecipeEditing",
  ]);
  try {
    const frames = browser.root.querySelector<HTMLElement>('section[aria-label="Artwork frames"]');
    ok(frames !== null);
    const labels = [...frames.querySelectorAll("label")].map((label) => label.textContent ?? "");
    ok(labels.some((label) => label.includes("Reusable recipe")));
    ok(labels.some((label) => label.includes("Local overrides")));
  } finally {
    browser.handle.dispose();
    browser.root.remove();
  }
});

async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(() => { input.focus(); input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
}
/** Leave a field as Tab does: a browser reports the change, then moves focus. */
async function leave(input: HTMLInputElement): Promise<void> {
  await act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); input.blur(); });
}

async function settleUntil(done: () => boolean, message = "the artwork source editor did not settle"): Promise<void> {
  for (let turn = 0; turn < 100 && !done(); turn += 1) {
    await act(async () => { await Promise.resolve(); });
  }
  ok(done(), message);
}

test("discarding drafts aborts an in-flight recipe preview and ignores its late result", async () => {
  const { port } = framePort();
  let draftSignal: ReadSignal | undefined;
  let finishDraft: ((result: ArtworkPixelPreviewResult) => void) | undefined;
  port.previewDraft = async (_options, signal) => new Promise((resolve) => {
    draftSignal = signal;
    finishDraft = resolve;
  });
  const s = await setup(null, SOURCE, null, port, [
    "folderWrite", "fileWatch", "stableProjectHandle", "conflictReload", "conflictAutoSave", "artworkSourceRecipeEditing",
  ]);
  try {
    const frames = s.root.querySelector<HTMLElement>('section[aria-label="Artwork frames"]');
    ok(frames);
    const recipe = frames.querySelector<HTMLTextAreaElement>("textarea");
    ok(recipe);
    await act(() => {
      recipe.value = JSON.stringify({ inputs: [] });
      recipe.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const preview = [...frames.querySelectorAll("button")].find((item) => item.textContent === "Preview recipe draft");
    ok(preview);
    await act(() => preview.click());
    await settleUntil(() => draftSignal !== undefined);
    const discard = [...s.root.querySelectorAll("button")].find((item) => item.textContent === "Cancel recipe draft");
    ok(discard);
    await act(() => discard.click());
    ok(draftSignal);
    equal(draftSignal.aborted, true);
    equal(recipe.value, "null");
    equal(s.save.disabled, false);
    ok(finishDraft);
    await act(async () => {
      finishDraft!({ ok: true, picture: { w: 4, h: 4, rgba: new Uint8Array(64) }, basis: null });
      await Promise.resolve();
    });
    equal(s.root.textContent?.includes("Recipe and override draft previewed."), false);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("asset refresh clears recipe-preview status and reloads accepted pixels", async () => {
  const { port, loads, setAcceptedPicture } = framePort();
  const s = await setup(null, SOURCE, null, port, [
    "folderWrite", "fileWatch", "stableProjectHandle", "conflictReload", "conflictAutoSave", "artworkSourceRecipeEditing",
  ]);
  try {
    const frames = s.root.querySelector<HTMLElement>('section[aria-label="Artwork frames"]');
    ok(frames);
    const recipe = frames.querySelector<HTMLTextAreaElement>("textarea");
    ok(recipe);
    await act(() => {
      recipe.value = JSON.stringify({ inputs: [] });
      recipe.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const preview = [...frames.querySelectorAll("button")].find((item) => item.textContent === "Preview recipe draft");
    ok(preview);
    await act(() => preview.click());
    await settleUntil(() => s.root.textContent?.includes("Recipe and override draft previewed.") === true);
    const regions = [...s.root.querySelectorAll<HTMLButtonElement>(".tkr-artwork-source-modes button")].find((button) => button.textContent === "Named regions");
    ok(regions);
    await act(() => regions.click());
    const loadCount = loads.length;
    setAcceptedPicture({ w: 2, h: 3, rgba: new Uint8Array(24) });
    const refreshAssets = s.handle.refreshAssets;
    ok(refreshAssets);
    await act(() => refreshAssets());
    await settleUntil(() => loads.length > loadCount);
    ok(loads.length > loadCount, "refresh re-reads accepted image dependencies instead of reusing the cached draft bitmap");
    equal(s.root.textContent?.includes("Recipe and override draft previewed."), false);
    await act(() => preview.click());
    await settleUntil(() => s.root.textContent?.includes("Recipe and override draft previewed.") === true);
    await act(() => {
      recipe.value = "{";
      recipe.dispatchEvent(new Event("input", { bubbles: true }));
    });
    equal(s.root.textContent?.includes("Recipe and override draft previewed."), false, "editing a recipe draft invalidates the old preview status");
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

function scalarControls(root: HTMLElement, collection: keyof typeof SCALAR_NAMES) {
  const scope = root.querySelector<HTMLElement>(`section[aria-label="Artwork ${collection}"]`);
  ok(scope);
  const input = scope.querySelector<HTMLInputElement>("input");
  ok(input);
  return { input };
}
test("changing frames cancels a pending draft preview but preserves that frame's JSON draft", async () => {
  const { port } = framePort();
  let signal: ReadSignal | undefined;
  let finishPreview: ((result: ArtworkPixelPreviewResult) => void) | undefined;
  port.previewDraft = async (_options, requestSignal) => new Promise((resolve) => {
    signal = requestSignal;
    finishPreview = resolve;
  });
  const s = await setup(null, MULTIFRAME_SOURCE, null, port, [
    "folderWrite", "fileWatch", "stableProjectHandle", "conflictReload", "conflictAutoSave", "artworkSourceRecipeEditing",
  ]);
  try {
    const still = s.root.querySelector<HTMLElement>('section[aria-label="Artwork frames"] fieldset');
    ok(still);
    const recipe = still.querySelector<HTMLTextAreaElement>("textarea");
    ok(recipe);
    await act(() => {
      recipe.value = '{"inputs":[]}';
      recipe.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const preview = [...still.querySelectorAll("button")].find((button) => button.textContent === "Preview recipe draft");
    ok(preview);
    await act(() => preview.click());
    await settleUntil(() => signal !== undefined);
    const pixelFrame = s.root.querySelector<HTMLSelectElement>(".tkr-artwork-pixel-editor select");
    ok(pixelFrame);
    await act(() => {
      pixelFrame.value = "flash";
      pixelFrame.dispatchEvent(new Event("change", { bubbles: true }));
    });
    ok(signal);
    equal(signal.aborted, true);
    equal(recipe.value, '{"inputs":[]}');
    ok(finishPreview);
    await act(async () => {
      finishPreview!({ ok: true, picture: { w: 4, h: 4, rgba: new Uint8Array(64) }, basis: null });
      await Promise.resolve();
    });
    equal(s.root.textContent?.includes("Recipe and override draft previewed."), false);
    equal(recipe.value, '{"inputs":[]}');
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("cancel prevents an Apply queued behind a pending pixel command", async () => {
  const { port } = framePort();
  let finishAddLayer: ((result: ApplyResult) => void) | undefined;
  port.addLayer = async () => new Promise((resolve) => { finishAddLayer = resolve; });
  const s = await setup(null, SOURCE, null, port, [
    "folderWrite", "fileWatch", "stableProjectHandle", "conflictReload", "conflictAutoSave", "artworkSourceRecipeEditing",
  ]);
  const original = s.model.getSnapshot().sourceText;
  const revision = s.model.editRevision;
  try {
    const frames = s.root.querySelector<HTMLElement>('section[aria-label="Artwork frames"]');
    ok(frames);
    const recipe = frames.querySelector<HTMLTextAreaElement>("textarea");
    ok(recipe);
    await act(() => {
      recipe.value = '{"inputs":[]}';
      recipe.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const addLayer = s.root.querySelector<HTMLButtonElement>('[data-command="artworkPixels.addLayer"]');
    ok(addLayer);
    await settleUntil(() => addLayer.disabled === false);
    await act(() => addLayer.click());
    await settleUntil(() => finishAddLayer !== undefined);
    const apply = [...frames.querySelectorAll("button")].find((button) => button.textContent === "Apply recipe draft");
    const cancel = [...frames.querySelectorAll("button")].find((button) => button.textContent === "Cancel recipe draft");
    ok(apply && cancel);
    await act(() => apply.click());
    await act(() => cancel.click());
    ok(finishAddLayer);
    await act(async () => {
      finishAddLayer!({ ok: false, rejection: { reason: "invalid", message: "The held layer operation was refused." } });
      await Promise.resolve();
      await Promise.resolve();
    });
    await settleUntil(() => !s.pending.busy());
    equal(s.model.getSnapshot().sourceText, original);
    equal(s.model.editRevision, revision);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("non-finite recipe JSON cannot be previewed or applied", async () => {
  const { port } = framePort();
  const s = await setup(null, SOURCE, null, port, [
    "folderWrite", "fileWatch", "stableProjectHandle", "conflictReload", "conflictAutoSave", "artworkSourceRecipeEditing",
  ]);
  const original = s.model.getSnapshot().sourceText;
  try {
    const frames = s.root.querySelector<HTMLElement>('section[aria-label="Artwork frames"]');
    ok(frames);
    const recipe = frames.querySelector<HTMLTextAreaElement>("textarea");
    ok(recipe);
    await act(() => {
      recipe.value = '{"inputs":[{"sample":{"file":"Art/roof.png","rect":[0,0,1,1]},"offset":[1e309,0],"transform":{"flipX":false,"quarterTurns":0},"recolour":null}]}';
      recipe.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const preview = [...frames.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Preview recipe draft");
    const apply = [...frames.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Apply recipe draft");
    ok(preview && apply);
    equal(preview.disabled, true);
    equal(apply.disabled, true);
    equal(s.model.getSnapshot().sourceText, original);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("a host without a pixel port opens on Named regions and keeps Pixels unavailable", async () => {
  const s = await setup();
  try {
    const modes = s.root.querySelector<HTMLElement>(".tkr-artwork-source-modes");
    const pixels = [...(modes?.querySelectorAll("button") ?? [])].find(button => button.textContent === "Pixels");
    const regions = [...(modes?.querySelectorAll("button") ?? [])].find(button => button.textContent === "Named regions");
    const map = s.root.querySelector(".tkr-artwork-region-map");
    ok(pixels && regions && map);
    equal(regions.getAttribute("aria-pressed"), "true");
    equal(pixels.getAttribute("aria-pressed"), "false");
    equal(pixels.disabled, true);
    equal(map.hasAttribute("hidden"), false);
    equal(s.root.querySelector(".tkr-artwork-pixel-editor") === null, true, "a pixel editor rendered without a pixel port");
    ok(s.root.textContent?.includes("native pixel authoring is unavailable"));
    equal(s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createWholeCanvasRegion"]')?.disabled, false);
    await act(() => pixels.click());
    equal(regions.getAttribute("aria-pressed"), "true");
    equal(map.hasAttribute("hidden"), false);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

function framePort(): { readonly port: ArtworkPixelAuthoring; readonly loads: { readonly frameId: string; readonly layerId: string | null }[]; setAcceptedPicture: (picture: { readonly w: number; readonly h: number; readonly rgba: Uint8Array<ArrayBufferLike> }) => void } {
  const loads: { frameId: string; layerId: string | null }[] = [];
  let acceptedPicture: { w: number; h: number; rgba: Uint8Array<ArrayBufferLike> } = { w: 4, h: 4, rgba: new Uint8Array(64) };
  const basis = Object.freeze({}) as ArtworkPixelBasis;
  const refused = async (): Promise<never> => { throw new Error("The frame proof does not edit pixels."); };
  const port: ArtworkPixelAuthoring = {
    preview: async ({ frameId, layerId }) => { loads.push({ frameId, layerId }); return { ok: true, picture: acceptedPicture, basis }; },
    previewDraft: async () => ({ ok: true, picture: { w: 4, h: 4, rgba: new Uint8Array(64) }, basis: null }),
    sample: refused, apply: refused, addLayer: refused, prepareEffect: refused, applyEffect: refused,
    cancelEffect: () => undefined, dispose: () => undefined,
  };
  return { port, loads, setAcceptedPicture: (picture) => { acceptedPicture = picture; } };
}

test("Pixels and Named regions follow one frame selection in both directions without hidden pixel I/O", async () => {
  const { port, loads } = framePort();
  const s = await setup(null, MULTIFRAME_SOURCE, null, port);
  try {
    const pixelsMode = [...s.root.querySelectorAll<HTMLButtonElement>(".tkr-artwork-source-modes button")].find(button => button.textContent === "Pixels");
    const regionsMode = [...s.root.querySelectorAll<HTMLButtonElement>(".tkr-artwork-source-modes button")].find(button => button.textContent === "Named regions");
    const pixelFrame = s.root.querySelector<HTMLSelectElement>(".tkr-artwork-pixel-editor select");
    const regionFrame = s.root.querySelector<HTMLSelectElement>('select[aria-label="Artwork frame"]');
    ok(pixelsMode && regionsMode && pixelFrame && regionFrame);
    const choose = async (select: HTMLSelectElement, value: string) => {
      await act(() => { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); });
      await settleUntil(() => select.value === value);
    };
    const pixelLoads = (frameId: string) => loads.filter(load => load.layerId !== null && load.frameId === frameId).length;
    const mapLoads = (frameId: string) => loads.filter(load => load.layerId === null && load.frameId === frameId).length;

    // Pixels -> Named regions: the map shows the frame chosen in Pixels, and loads it only once it is visible.
    await choose(pixelFrame, "flash");
    equal(mapLoads("flash"), 0);
    await act(() => regionsMode.click());
    await settleUntil(() => mapLoads("flash") > 0, "the map never loaded the frame chosen in Pixels");
    equal(regionFrame.value, "flash");

    // Named regions -> Pixels: the pixel editor shows the map's frame, and reads it only once it is visible.
    await choose(regionFrame, "still");
    const hiddenPixelReads = pixelLoads("still");
    await act(() => pixelsMode.click());
    await settleUntil(() => pixelLoads("still") > hiddenPixelReads, "the pixel editor never loaded the frame chosen in the map");
    equal(pixelFrame.value, "still");
    equal(pixelLoads("still") - hiddenPixelReads, 1);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("crop commands are unavailable in Pixels mode and return in Named regions mode", async () => {
  const { port } = framePort();
  const s = await setup(null, SOURCE, null, port);
  try {
    const create = () => s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createWholeCanvasRegion"]');
    const applyCrop = () => s.root.querySelector<HTMLButtonElement>('[data-command="artworkSource.applyRegionCrop"]');
    equal(create()?.disabled, true);
    equal(applyCrop()?.disabled, true);
    const regionsMode = [...s.root.querySelectorAll<HTMLButtonElement>(".tkr-artwork-source-modes button")].find(button => button.textContent === "Named regions");
    ok(regionsMode);
    await act(() => regionsMode.click());
    equal(create()?.disabled, false);
    equal(applyCrop()?.disabled, false);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("scalar name drafts isolate equal IDs through apply, discard, history and save", async () => {
  const s = await setup(null, SHARED_ID_SOURCE);
  const decoder = new TextDecoder();
  try {
    s.gate.delayed = false;
    const layers = scalarControls(s.root, "layers");
    const frames = scalarControls(s.root, "frames");
    const regions = scalarControls(s.root, "regions");
    await type(frames.input, "Frame typed");
    await leave(frames.input);
    await act(async () => { ok((await s.pending.settle("query")).ok); });
    equal(decoder.decode(s.model.serialize()), SHARED_ID_SOURCE.replace("name: Still", 'name: "Frame typed"'), "only the frame that was typed in changed");
    const frameEdit = s.model.getSnapshot().edits.at(-1);
    ok(frameEdit);
    await act(() => { ok(s.model.undo(frameEdit.editId).ok); });
    equal(frames.input.value, "Still");
    await type(layers.input, "Layer draft");
    equal(decoder.decode(s.model.serialize()), SHARED_ID_SOURCE, "text still being typed is not in the source");
    equal(s.save.disabled, false);
    await act(async () => { ok((await s.pending.settle("explicit")).ok); });
    const expected = SHARED_ID_SOURCE.replace("name: Ink,", 'name: "Layer draft",');
    equal(decoder.decode(s.model.serialize()), expected, "a save takes the text still being typed");
    const edit = s.model.getSnapshot().edits.at(-1);
    ok(edit);
    await act(() => { ok(s.model.undo(edit.editId).ok); });
    equal(decoder.decode(s.model.serialize()), SHARED_ID_SOURCE);
    equal(layers.input.value, "Ink");
    await act(() => { ok(s.model.redo(edit.editId).ok); });
    equal(decoder.decode(s.model.serialize()), expected);
    equal(frames.input.value, "Still");
    equal(regions.input.value, "Bank");
    ok((await s.pending.settle("explicit")).ok);
    await act(async () => { ok((await s.view.save()).ok); });
    equal(decoder.decode(s.services.bytesOf(PATH)), expected);
    const reopened = await openArtworkSourceDocument(s.services.fs, createDocumentIdentity("memory-project", PATH));
    ok(reopened.ok);
    equal(decoder.decode(reopened.document.serialize()), expected);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

for (const afterApply of [false, true]) {
  test(`scalar name acknowledgements preserve independent newer drafts (${afterApply ? "snapshot before response" : "response releases snapshot"})`, async () => {
    const decoder = new TextDecoder();
    for (const target of SCALAR_COLLECTIONS) {
      const s = await setup(null, SHARED_ID_SOURCE);
      try {
        s.gate.afterApply = afterApply;
        const { input } = scalarControls(s.root, target);
        await type(input, `${target} draft`);
        await leave(input);
        await settleUntil(() => s.gate.release !== undefined);
        equal(s.model.getSnapshot().artwork[target][0]?.name, afterApply ? `${target} draft` : SCALAR_NAMES[target]);
        await type(input, `${target} newer`);
        await act(async () => {
          s.gate.release!();
          ok((await s.pending.settle("query")).ok);
        });
        equal(input.value, `${target} newer`, "the older acknowledgement does not clear newer text");
        equal(s.model.getSnapshot().artwork[target][0]?.name, `${target} draft`);
        await leave(input);
        await act(async () => { ok((await s.pending.settle("query")).ok); });
        equal(decoder.decode(s.model.serialize()), SHARED_ID_SOURCE.replace(`name: ${SCALAR_NAMES[target]}`, `name: "${target} newer"`));
        equal(decoder.decode(s.services.bytesOf(PATH)), SHARED_ID_SOURCE);
      } finally {
        await act(async () => {
          s.gate.release?.();
          await s.pending.settle("query");
        });
        s.handle.dispose();
        s.root.remove();
      }
    }
  });
}

function canvasControls(root: HTMLElement) {
  const scope = root.querySelector<HTMLElement>("[data-artwork-canvas-growth]");
  ok(scope);
  const width = scope.querySelector<HTMLInputElement>('input[name="canvas-width"]');
  const height = scope.querySelector<HTMLInputElement>('input[name="canvas-height"]');
  const grow = [...scope.querySelectorAll("button")].find((button) => button.textContent === "Grow canvas");
  ok(width && height && grow);
  return { scope, width, height, grow };
}

test("canvas growth keeps newer same-axis and cross-axis drafts through delayed acknowledgements", async () => {
  const s = await setup();
  try {
    const steps = [
      { axis: "width", value: "6", pending: "height", newer: "7", accepted: "6,4", final: "6,7" },
      { axis: "height", value: "8", pending: "width", newer: "9", accepted: "6,8", final: "9,8" },
      { axis: "width", value: "10", pending: "width", newer: "11", accepted: "10,8", final: "11,8" },
      { axis: "height", value: "10", pending: "height", newer: "11", accepted: "11,10", final: "11,11" },
    ] as const;
    for (const step of steps) {
      const controls = canvasControls(s.root);
      await type(controls[step.axis], step.value);
      const before = s.model.getSnapshot().artwork.canvas.toString();
      s.gate.delayed = true;
      s.gate.release = undefined;
      await act(() => controls.grow.click());
      await settleUntil(() => s.gate.release !== undefined, `Grow ${step.axis}=${step.value} must reach the delayed document apply`);
      await type(controls[step.pending], step.newer);
      equal(s.model.getSnapshot().artwork.canvas.toString(), before);
      await act(() => s.gate.release!());
      await settleUntil(() => s.model.getSnapshot().artwork.canvas.toString() === step.accepted);
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      equal(canvasControls(s.root)[step.pending].value, step.newer);
      equal(s.save.disabled, true, "a newer dimension draft must still block Save");
      await act(() => canvasControls(s.root).grow.click());
      await settleUntil(() => s.model.getSnapshot().artwork.canvas.toString() === step.final);
      await settleUntil(() => !s.save.disabled, "the completed scenario must settle its acknowledgement before the next scenario");
    }
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("stale canvas growth refuses replacement and scoped discard preserves another record's draft", async () => {
  const s = await setup();
  try {
    s.gate.delayed = false;
    const controls = canvasControls(s.root);
    await type(controls.width, "6");
    await type(controls.height, "7");
    await type(s.name, "Keep this layer draft");
    await act(() => { ok(s.model.apply({ type: "grow-artwork-source-canvas", previousCanvas: [4, 4], canvas: [5, 4] }).ok); });
    await act(() => controls.grow.click());
    equal(s.model.getSnapshot().artwork.canvas.toString(), "5,4");
    equal(controls.width.value, "6");
    equal(controls.height.value, "7");
    ok(s.root.textContent?.includes("The canvas changed elsewhere. Your draft is preserved"));
    const discard = [...controls.scope.querySelectorAll("button")].find((button) => button.textContent === "Discard canvas changes");
    ok(discard);
    await act(() => discard.click());
    equal(controls.width.value, "5");
    equal(controls.height.value, "4");
    equal(s.name.value, "Keep this layer draft");
    equal(s.save.disabled, false, "a name still being typed goes in with the save");
    equal(s.model.getSnapshot().artwork.layers[0]?.name, "Ink");
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

for (const geometry of ["canvas", "crop"] as const) {
  test(`${geometry} acknowledgement cannot rebase a fresh draft after its discard`, async () => {
    {
      const s = await setup();
      try {
        s.gate.afterApply = true;
        const scope = s.root.querySelector<HTMLElement>(geometry === "canvas"
          ? "[data-artwork-canvas-growth]" : '[data-artwork-frame="still"][data-artwork-region="bank"]');
        ok(scope);
        const width = scope.querySelector<HTMLInputElement>(geometry === "canvas" ? 'input[name="canvas-width"]' : 'input[name="width"]');
        const apply = [...scope.querySelectorAll("button")].find((button) => button.textContent === (geometry === "canvas" ? "Grow canvas" : "Apply crop"));
        ok(width && apply);
        const first = geometry === "canvas" ? 6 : 3;
        const external = geometry === "canvas" ? 8 : 2;
        const fresh = geometry === "canvas" ? 10 : 1;
        const acceptedWidth = (): number | undefined => geometry === "canvas"
          ? s.model.getSnapshot().artwork.canvas[0]
          : s.model.getSnapshot().artwork.frames[0]?.regions[0]?.rect[2];
        await type(width, String(first));
        await act(() => apply.click());
        await settleUntil(() => s.gate.release !== undefined && acceptedWidth() === first);
        await act(() => {
          ok(s.model.apply(geometry === "canvas"
            ? { type: "grow-artwork-source-canvas", previousCanvas: [first, 4], canvas: [external, 4] }
            : { type: "set-artwork-source-region-rect", frameId: "still", regionId: "bank", previousRect: [0, 0, first, 4], rect: [0, 0, external, 4] }).ok);
        });
        const discardLabel = geometry === "canvas" ? "Discard canvas changes" : "Discard crop changes";
        const discard = [...scope.querySelectorAll("button")].find((button) => button.textContent === discardLabel);
        ok(discard);
        await act(() => discard.click());
        await type(width, String(fresh));
        equal(s.pending.busy(), true);
        await act(async () => { s.gate.release!(); ok((await s.pending.settle("query")).ok); });
        equal(width.value, String(fresh));
        equal(s.save.disabled, true);
        await act(() => apply.click());
        await settleUntil(() => acceptedWidth() === fresh, `${geometry} fresh draft must retain its post-discard baseline`);
        await settleUntil(() => !s.save.disabled);
      } finally {
        s.handle.dispose();
        s.root.remove();
      }
    }
  });
}

test("a number the artwork source cannot store stays in its field, stops the save and can be discarded (#5017)", async () => {
  const s = await setup();
  try {
    s.gate.delayed = false;
    const opacity = s.root.querySelectorAll<HTMLInputElement>('section[aria-label="Artwork layers"] input')[1];
    ok(opacity);
    const before = opacity.value;
    const stops = async (text: string, reason: RegExp): Promise<void> => {
      await type(opacity, text);
      await leave(opacity);
      await act(async () => { await s.pending.settle("query"); });
      equal((await s.pending.settle("explicit")).ok, false);
      const alert = s.root.querySelector('section[aria-label="Artwork layers"] [role="alert"]');
      ok(reason.test(alert?.textContent ?? ""), alert?.textContent ?? "no reason shown");
      const discard = [...s.root.querySelectorAll("button")].find((button) => button.textContent === "Discard unapplied text");
      ok(discard);
      await act(() => discard.click());
      equal(opacity.value, before);
      ok(document.activeElement === opacity, "the keyboard is back in the field");
      ok((await s.pending.settle("explicit")).ok);
    };
    await stops("1.5", /whole number/);
    await stops("", /Enter a number/);
    await stops("999", /./);
    equal(s.model.getSnapshot().dirty, false);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("Duplicate frame takes a name still being typed (#5017)", async () => {
  const s = await setup();
  try {
    s.gate.delayed = false;
    await type(scalarControls(s.root, "frames").input, "Walk");
    const duplicate = [...s.root.querySelectorAll("button")].find((button) => button.textContent === "Duplicate frame");
    ok(duplicate);
    await act(() => duplicate.click());
    await settleUntil(() => s.model.getSnapshot().artwork.frames.length === 2);
    deepEqual(s.model.getSnapshot().artwork.frames.map((frame) => frame.name), ["Walk", "Walk copy"]);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("a crop typed on a frame that an undo took away does not stop the save (#5017)", async () => {
  const s = await setup();
  try {
    s.gate.delayed = false;
    const duplicate = [...s.root.querySelectorAll("button")].find((button) => button.textContent === "Duplicate frame");
    await act(() => duplicate!.click());
    await settleUntil(() => s.model.getSnapshot().artwork.frames.length === 2);
    const copy = s.model.getSnapshot().artwork.frames[1]!;
    const width = s.root.querySelector<HTMLInputElement>(`[data-artwork-frame="${copy.id}"] input[name="width"]`)!;
    await type(width, "1");
    equal((await s.pending.settle("explicit")).ok, false);
    ok(s.root.textContent?.includes(`is not applied yet (${copy.name})`), "the line says which frame holds it");
    const chooser = s.root.querySelector<HTMLSelectElement>(".tkr-artwork-pixel-editor select, .tkr-artwork-region-map select")!;
    await act(() => { chooser.value = s.model.getSnapshot().artwork.frames[0]!.id; chooser.dispatchEvent(new Event("change", { bubbles: true })); });
    const show = (): HTMLButtonElement | undefined => [...s.root.querySelectorAll("button")].find((button) => button.textContent === "Show unapplied change");
    ok(show(), "the frame that holds it can be selected from the line (#5386)");
    await act(() => show()!.click());
    equal(show(), undefined, "it is selected, so its own Apply and Discard are on screen");
    await act(() => { s.model.undo(); });
    equal(s.save.disabled, false);
    equal(s.root.textContent?.includes("is not applied yet"), false);
    ok((await s.pending.settle("explicit")).ok);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("a name the document refuses does not hold another field back (#5017)", async () => {
  const s = await setup();
  try {
    s.gate.delayed = false;
    const apply = s.view.apply.bind(s.view);
    Object.assign(s.view, { apply: (command: ArtworkSourceCommand) => "value" in command && command.value === "Bad"
      ? Promise.resolve({ ok: false, rejection: { reason: "invalid", message: "Bad is taken." } }) : apply(command) });
    // Both are left while a first change is on its way, so they are sent together.
    s.gate.delayed = true;
    const region = scalarControls(s.root, "regions").input;
    await type(region, "First");
    await leave(region);
    await settleUntil(() => s.gate.release !== undefined);
    for (const [input, text] of [[s.name, "Bad"], [scalarControls(s.root, "frames").input, "Good"]] as const) { await type(input, text); await leave(input); }
    await act(async () => { s.gate.release!(); await new Promise<void>((resolve) => setTimeout(resolve, 10)); });
    equal(s.model.getSnapshot().artwork.frames[0]?.name, "Good");
    deepEqual([...s.root.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent), ["Bad is taken."]);
    equal(s.name.value, "Bad");
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

for (const choice of ["Use the version on disk", "Save my version"] as const) {
  test(`${choice}: text typed before the conflict ${choice === "Save my version" ? "is saved too" : "goes with the old version"} (#5017)`, async () => {
    const s = await setup();
    try {
      s.gate.delayed = false;
      const theirs = SOURCE.replace("Ink", "Theirs");
      await act(() => { s.model.apply({ type: "set-artwork-source-property", collection: "regions", recordId: "bank", property: "name", value: "Edited" }); });
      ok((await s.services.fs.writeProject("memory-project", PATH, new TextEncoder().encode(theirs))).ok);
      await type(s.name, "Mine");
      await act(async () => { equal(await s.model.checkExternal(), "conflict"); });
      const button = [...s.root.querySelectorAll("button")].find((candidate) => candidate.textContent === choice);
      ok(button);
      await leave(s.name);
      // Not in `act`, which would hold every redraw back until the end. A reload reaches the view after the document
      // has already changed, as it does from a slower host.
      const answer = s.view.resolveConflict.bind(s.view);
      Object.assign(s.view, { resolveConflict: async (which: "keep-local" | "reload") => {
        const result = await answer(which);
        if (which === "reload") await new Promise<void>((resolve) => setTimeout(resolve, 5));
        return result;
      } });
      button.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
      const { artwork, dirty, conflict } = s.model.getSnapshot();
      deepEqual([artwork.layers[0]?.name, dirty, conflict], [choice === "Save my version" ? "Mine" : "Theirs", false, null]);
      equal(s.name.value, artwork.layers[0]?.name);
    } finally {
      s.handle.dispose();
      s.root.remove();
    }
  });
}

test("registered crop commands preserve every axis draft edited during delayed acceptance", async () => {
  const s = await setup();
  try {
    const cropForStep = (): HTMLElement | undefined => {
      const currentRegions = s.root.querySelector<HTMLElement>('section[aria-label="Artwork frames"]');
      return currentRegions === null ? undefined : [...currentRegions.querySelectorAll("fieldset")].find((field) => field.textContent?.includes("bank crop"));
    };
    const steps = [
      { submittedAxis: "width", submitted: "3", pendingAxis: "x", pending: "1", rect: "0,0,3,4" },
      { submittedAxis: "height", submitted: "3", pendingAxis: "y", pending: "1", rect: "1,0,3,3" },
      { submittedAxis: "width", submitted: "2", pendingAxis: "height", pending: "2", rect: "1,1,2,3" },
      { submittedAxis: "height", submitted: "2", pendingAxis: "width", pending: "1", rect: "1,1,2,2" },
    ] as const;
    for (const step of steps) {
      const currentCrop = cropForStep();
      ok(currentCrop !== undefined);
      const submittedInput = currentCrop.querySelector<HTMLInputElement>(`input[name="${step.submittedAxis.toLowerCase()}"]`);
      const pendingInput = currentCrop.querySelector<HTMLInputElement>(`input[name="${step.pendingAxis.toLowerCase()}"]`);
      const apply = [...currentCrop.querySelectorAll("button")].find((candidate) => candidate.textContent === "Apply crop");
      ok(submittedInput !== null);
      ok(pendingInput !== null);
      ok(apply !== undefined);
      await type(submittedInput, step.submitted);
      const before = s.model.getSnapshot().artwork.frames[0]?.regions[0]?.rect.toString();
      s.gate.delayed = true;
      s.gate.release = undefined;
      await act(() => apply.click());
      await settleUntil(() => s.gate.release !== undefined);
      await type(pendingInput, step.pending);
      equal(s.model.getSnapshot().artwork.frames[0]?.regions[0]?.rect.toString(), before,
        `the ${step.pendingAxis} draft must be entered before acceptance`);
      await act(() => s.gate.release!());
      await settleUntil(() => s.model.getSnapshot().artwork.frames[0]?.regions[0]?.rect.toString() === step.rect);
      await act(async () => { await Promise.resolve(); await Promise.resolve(); });
      equal(cropForStep()?.querySelector<HTMLInputElement>(`input[name="${step.pendingAxis.toLowerCase()}"]`)?.value, step.pending,
        `a newer ${step.pendingAxis} draft must survive the earlier acknowledgment`);
    }
    equal(s.save.disabled, true, "the remaining unapplied axis draft blocks Save");
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("a stale crop draft survives a second view's geometry edit until registered discard", async () => {
  const s = await setup();
  let secondHandle: ViewHandle | undefined;
  const secondRoot = document.createElement("div");
  document.body.append(secondRoot);
  try {
    const firstCrop = [...s.root.querySelectorAll<HTMLElement>('section[aria-label="Artwork frames"] fieldset')]
      .find((field) => field.textContent?.includes("bank crop"));
    ok(firstCrop !== undefined);
    const firstX = firstCrop.querySelector<HTMLInputElement>('input[name="x"]');
    const firstWidth = firstCrop.querySelector<HTMLInputElement>('input[name="width"]');
    const firstApply = [...firstCrop.querySelectorAll("button")].find((candidate) => candidate.textContent === "Apply crop");
    ok(firstX !== null);
    ok(firstWidth !== null);
    ok(firstApply !== undefined);
    await type(firstX, "0");
    await type(firstWidth, "3");

    s.gate.delayed = false;
    await act(() => { secondHandle = mount(secondRoot, { document: s.view, services: s.services, nativeRegionBrushAuthoring: null }); });
    ok(secondHandle !== undefined);
    const secondCrop = [...secondRoot.querySelectorAll<HTMLElement>('section[aria-label="Artwork frames"] fieldset')]
      .find((field) => field.textContent?.includes("bank crop"));
    ok(secondCrop !== undefined);
    const secondX = secondCrop.querySelector<HTMLInputElement>('input[name="x"]');
    const secondWidth = secondCrop.querySelector<HTMLInputElement>('input[name="width"]');
    const secondApply = [...secondCrop.querySelectorAll("button")].find((candidate) => candidate.textContent === "Apply crop");
    ok(secondX !== null);
    ok(secondWidth !== null);
    ok(secondApply !== undefined);
    await type(secondX, "1");
    await type(secondWidth, "3");
    await act(() => secondApply.click());
    await settleUntil(() => s.model.getSnapshot().artwork.frames[0]?.regions[0]?.rect.toString() === "1,0,3,4");

    await act(() => firstApply.click());
    await settleUntil(() => [...s.root.querySelectorAll<HTMLElement>('[role="status"]')].some((status) => /draft is preserved/i.test(status.textContent ?? "")));
    equal(s.model.getSnapshot().artwork.frames[0]?.regions[0]?.rect.toString(), "1,0,3,4");
    equal(firstX.value, "0", "the first view's stale X draft remains available");
    equal(firstWidth.value, "3", "the first view's stale width draft remains available");
    const discard = [...firstCrop.querySelectorAll("button")].find((candidate) => candidate.textContent === "Discard crop changes");
    ok(discard !== undefined);
    await act(() => discard.click());
    equal(firstCrop.querySelector<HTMLInputElement>('input[name="x"]')?.value, "1");
    equal(firstCrop.querySelector<HTMLInputElement>('input[name="width"]')?.value, "3");
    ok([...s.root.querySelectorAll<HTMLElement>('[role="status"]')].some((status) => /crop draft was discarded/i.test(status.textContent ?? "")));
  } finally {
    secondHandle?.dispose();
    secondRoot.remove();
    s.handle.dispose();
    s.root.remove();
  }
});

const blockedStates: readonly [string, Pick<ArtworkSourceSnapshot, "readOnly" | "conflict" | "saving">][] = [
  ["read-only", { readOnly: { code: "history-preview", message: "Earlier saved version" }, conflict: null, saving: false }],
  ["conflict", { readOnly: null, conflict: { document: PATH, kind: "changed", externalTitle: null, message: "The source changed on disk" }, saving: false }],
  ["saving", { readOnly: null, conflict: null, saving: true }],
];
for (const [state, snapshot] of blockedStates) {
  test(`a ${state} artwork document disables crop inspection and canvas growth without disabling its map`, async () => {
    const s = await setup(snapshot);
    try {
      const inspect = [...s.root.querySelectorAll("button")].find((button) => button.textContent === "Edit selected crop");
      const focus = [...s.root.querySelectorAll("button")].find((button) => button.textContent === "Focus selected region");
      const x = s.root.querySelector<HTMLInputElement>('[data-artwork-frame="still"] input[name="x"]');
      ok(inspect && focus && x);
      equal(x.disabled, true);
      equal(inspect.disabled, true);
      equal(focus.disabled, false);
      const canvas = canvasControls(s.root);
      equal(canvas.width.disabled, true);
      equal(canvas.height.disabled, true);
      equal(canvas.grow.disabled, true);
      await act(() => focus.click());
      equal(focus.getAttribute("aria-pressed"), "true");
    } finally {
      s.handle.dispose();
      s.root.remove();
    }
  });
}
for (const afterApply of [false, true]) {
  test(`registered whole-canvas creation preserves later selection around async acknowledgement (${afterApply ? "snapshot first" : "ack first"})`, async () => {
    const s = await setup(null, MULTIFRAME_SOURCE);
    const originalUuid = globalThis.crypto.randomUUID;
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: () => CREATED_UUID });
    try {
      s.gate.afterApply = afterApply;
      const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createWholeCanvasRegion"]');
      ok(create);
      await act(() => create.click());
      await settleUntil(() => s.gate.release !== undefined);
      const frameSelect = s.root.querySelector<HTMLSelectElement>('select[aria-label="Artwork frame"]');
      ok(frameSelect);
      await act(() => { frameSelect.value = "flash"; frameSelect.dispatchEvent(new Event("change", { bubbles: true })); });
      await type(s.name, "newer layer draft");
      await act(async () => {
        s.gate.release!();
        ok((await s.pending.settle("query")).ok);
      });
      const snapshot = s.model.getSnapshot();
      ok(snapshot.artwork.regions.some(({ id, name }) => id === CREATED_REGION_ID && name === "Region 1"));
      deepEqual(snapshot.artwork.frames.find(({ id }) => id === "still")?.regions, [
        { region: "bank", rect: [0, 0, 4, 4] }, { region: CREATED_REGION_ID, rect: [0, 0, 4, 4] },
      ]);
      deepEqual(snapshot.artwork.frames.find(({ id }) => id === "flash")?.regions, [{ region: "bank", rect: [0, 0, 2, 2] }]);
      equal(frameSelect.value, "flash");
      equal(s.root.querySelector(`[data-artwork-map-region="${CREATED_REGION_ID}"]`), null);
      equal(s.root.querySelector('svg[aria-label="Region map"]')?.getAttribute("viewBox"), "0 0 4 4");
      const selectedBank = [...s.root.querySelectorAll<HTMLButtonElement>(".tkr-artwork-region-list button")]
        .find((button) => button.getAttribute("aria-pressed") === "true");
      ok(selectedBank?.textContent?.includes("Bank"));
      equal(s.name.value, "newer layer draft");
      equal(s.model.getSnapshot().artwork.layers[0]?.name, "Ink");
    } finally {
      await act(async () => {
        s.gate.release?.();
        await s.pending.settle("query");
      });
      Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: originalUuid });
      s.handle.dispose();
      s.root.remove();
    }
  });
}
for (const afterApply of [false, true]) {
  test(`accepted region creation selects and focuses only after its authoritative snapshot (${afterApply ? "snapshot first" : "ack first"})`, async () => {
    const s = await setup(null, MULTIFRAME_SOURCE);
    const originalUuid = globalThis.crypto.randomUUID;
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: () => CREATED_UUID });
    try {
      s.gate.afterApply = afterApply;
      const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createWholeCanvasRegion"]');
      ok(create);
      await act(() => create.click());
      await settleUntil(() => s.gate.release !== undefined);
      await act(async () => {
        s.gate.release!();
        ok((await s.pending.settle("query")).ok);
      });
      const cropX = s.root.querySelector<HTMLInputElement>(`[data-artwork-frame="still"][data-artwork-region="${CREATED_REGION_ID}"] input[name="x"]`);
      ok(cropX);
      await settleUntil(() => s.root.querySelector(`[data-artwork-map-region="${CREATED_REGION_ID}"]`)?.getAttribute("aria-pressed") === "true"
        && document.activeElement === cropX);
      equal(s.model.getSnapshot().artwork.frames[0]?.regions.at(-1)?.region, CREATED_REGION_ID);
      equal(s.model.getSnapshot().artwork.regions.at(-1)?.name, "Region 1");
    } finally {
      await act(async () => {
        s.gate.release?.();
        await s.pending.settle("query");
      });
      Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: originalUuid });
      s.handle.dispose();
      s.root.remove();
    }
  });
}

test("a creation after Undo uses a fresh UUID instead of reusing the retired creation's identity", async () => {
  const s = await setup();
  const uuids = [CREATED_UUID, "123e4567-e89b-42d3-a456-426614174001"];
  const originalUuid = globalThis.crypto.randomUUID;
  Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: () => {
    const next = uuids.shift();
    if (next === undefined) throw new Error("unexpected extra region UUID request");
    return next;
  } });
  try {
    s.gate.delayed = false;
    const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createWholeCanvasRegion"]');
    ok(create);
    await act(() => create.click());
    await settleUntil(() => s.model.getSnapshot().artwork.regions.some(({ id }) => id === CREATED_REGION_ID));
    const editId = s.model.getSnapshot().edits.at(-1)?.editId;
    ok(editId);
    equal(s.model.undo(editId).ok, true);
    equal(s.model.getSnapshot().artwork.regions.some(({ id }) => id === CREATED_REGION_ID), false);
    const secondId = `region-${uuids[0]}`;
    await act(() => create.click());
    await settleUntil(() => s.model.getSnapshot().artwork.regions.some(({ id }) => id === secondId));
    equal(s.model.getSnapshot().artwork.regions.some(({ id }) => id === CREATED_REGION_ID), false);
    equal(s.model.getSnapshot().artwork.frames[0]?.regions.some(({ region }) => region === secondId), true);
  } finally {
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: originalUuid });
    s.handle.dispose();
    s.root.remove();
  }
});

test("region UUID generation skips active, retired, and concurrently reserved IDs", async () => {
  const activeUuid = "123e4567-e89b-42d3-a456-426614174010";
  const retiredUuid = "123e4567-e89b-42d3-a456-426614174011";
  const firstUuid = "123e4567-e89b-42d3-a456-426614174012";
  const secondUuid = "123e4567-e89b-42d3-a456-426614174013";
  const activeId = `region-${activeUuid}`;
  const retiredId = `region-${retiredUuid}`;
  const source = SOURCE
    .replace("  - {id: bank, name: Bank}", `  - {id: bank, name: Bank}\n  - {id: ${activeId}, name: Reserved}`)
    .replace("retired: {layers: [], frames: [], regions: []}", `retired: {layers: [], frames: [], regions: [${retiredId}]}`);
  const s = await setup(null, source);
  const uuids = [activeUuid, retiredUuid, firstUuid, firstUuid, secondUuid];
  const originalUuid = globalThis.crypto.randomUUID;
  Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: () => {
    const next = uuids.shift();
    if (next === undefined) throw new Error("unexpected extra region UUID request");
    return next;
  } });
  try {
    const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createWholeCanvasRegion"]');
    ok(create);
    await act(() => create.click());
    await settleUntil(() => s.gate.release !== undefined);
    await act(() => create.click());
    await act(async () => {
      s.gate.release!();
      ok((await s.pending.settle("query")).ok);
    });
    const ids = s.model.getSnapshot().artwork.regions.map(({ id }) => id);
    ok(ids.includes(`region-${firstUuid}`));
    ok(ids.includes(`region-${secondUuid}`));
    equal(ids.includes(activeId), true);
    equal(ids.includes(retiredId), false);
    equal(uuids.length, 0);
  } finally {
    await act(async () => {
      s.gate.release?.();
      await s.pending.settle("query");
    });
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: originalUuid });
    s.handle.dispose();
    s.root.remove();
  }
});
test("native brush creation aborts when its selected frame changes", async () => {
  let signal: AbortSignal | undefined;
  const authoring: NativeRegionBrushAuthoring = {
    revision: () => 4,
    create: (_request, readSignal) => {
      signal = readSignal as AbortSignal;
      return new Promise<never>(() => undefined);
    },
    select: async () => platformOk(undefined),
  };
  const s = await setup(null, MULTIFRAME_SOURCE, authoring);
  try {
    const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createNativeBrush"]');
    ok(create);
    await act(() => create.click());
    ok(signal);
    const frame = s.root.querySelector<HTMLSelectElement>('select[aria-label="Artwork frame"]');
    ok(frame);
    await act(() => {
      frame.value = "flash";
      frame.dispatchEvent(new Event("change", { bubbles: true }));
    });
    equal(signal.aborted, true);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("partial native brush creation reports checkpoint state and cannot be selected", async () => {
  const authoring: NativeRegionBrushAuthoring = {
    revision: () => 8,
    create: async () => platformOk({
      tilesetPath: "Tiles/Bank.tkrtst", artworkPath: "Art/Bank.tkrart", width: 1, height: 1,
      checkpoint: {
        schema: 3, writeMode: "create-only", id: "partial", reason: "named", time: "", name: "brush",
        restores: null, uncovered: [],
        files: [{ path: "Tiles/Bank.tkrtst", before: null, after: null, status: "writing", message: "pending receipt" }],
      },
    } as never),
    select: async () => platformOk(undefined),
  };
  const s = await setup(null, SOURCE, authoring);
  try {
    const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createNativeBrush"]');
    ok(create);
    await act(() => create.click());
    await settleUntil(() => s.root.textContent?.includes("creation is incomplete") === true);
    const use = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.useNativeBrush"]');
    ok(use);
    equal(use.disabled, true);
    ok(s.root.textContent?.includes("writing"));
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("an acknowledged native brush selection stays truthful when source change aborts before its reply", async () => {
  let selected = "";
  let revision = 12;
  let signal: AbortSignal | undefined;
  let finishSelection: (() => void) | undefined;
  const authoring: NativeRegionBrushAuthoring = {
    revision: () => revision,
    create: async () => platformOk({
      tilesetPath: "Tiles/Bank.tkrtst", artworkPath: "Art/Bank.tkrart", width: 1, height: 1,
      checkpoint: {
        schema: 3, writeMode: "create-only", id: "complete", reason: "named", time: "", name: "brush",
        restores: null, uncovered: [],
        files: [
          { path: "Tiles/Bank.tkrtst", before: null, after: null, status: "written", message: null },
          { path: "Art/Bank.tkrart", before: null, after: null, status: "written", message: null },
        ],
      },
    } as never),
    select: (path, readSignal) => {
      selected = path;
      revision += 1;
      signal = readSignal as AbortSignal;
      return new Promise((resolve) => { finishSelection = () => resolve(platformOk(undefined)); });
    },
  };
  const s = await setup(null, SOURCE, authoring);
  try {
    const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createNativeBrush"]');
    ok(create);
    await act(() => create.click());
    await settleUntil(() => s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.useNativeBrush"]')?.disabled === false);
    const use = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.useNativeBrush"]');
    ok(use);
    await act(() => use.click());

    equal(selected, "Tiles/Bank.tkrtst");
    ok(signal);
    await act(() => { ok(s.model.apply({ type: "grow-artwork-source-canvas", previousCanvas: [4, 4], canvas: [5, 4] }).ok); });
    equal(signal.aborted, true, "source change requested cancellation before the selection receipt");
    await act(() => finishSelection?.());
    await settleUntil(() => s.root.textContent?.includes("No scene cells were stamped.") === true);
    ok(s.root.textContent?.includes("Tiles/Bank.tkrtst selected in the shared project browser"));
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});
test("native brush creation aborts when the artwork source changes", async () => {
  let signal: AbortSignal | undefined;
  const authoring: NativeRegionBrushAuthoring = {
    revision: () => 5,
    create: (_request, readSignal) => {
      signal = readSignal as AbortSignal;
      return new Promise<never>(() => undefined);
    },
    select: async () => platformOk(undefined),
  };
  const s = await setup(null, SOURCE, authoring);
  try {
    const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createNativeBrush"]');
    ok(create);
    await act(() => create.click());
    ok(signal);
    await act(() => { ok(s.model.apply({ type: "grow-artwork-source-canvas", previousCanvas: [4, 4], canvas: [5, 4] }).ok); });
    equal(signal.aborted, true);
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});
test("a pending crop edit in the shared edit registry blocks native brush creation", async () => {
  let createCalls = 0;
  const authoring: NativeRegionBrushAuthoring = {
    revision: () => 5,
    create: async () => {
      createCalls += 1;
      return new Promise<never>(() => undefined);
    },
    select: async () => platformOk(undefined),
  };
  const s = await setup(null, SOURCE, authoring);
  let stopPendingCropEdit = s.pending.register({
    busy: () => false,
    holdsDraft: () => true,
    idle: async () => undefined,
  });
  const name = s.root.querySelector<HTMLInputElement>('input[name="native-brush-file-name"]');
  ok(name);
  await type(name, "pending-crop");
  try {
    const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createNativeBrush"]');
    ok(create);
    equal(create.disabled, true, "a registered crop draft disables creation");
    await act(() => create.click());
    equal(createCalls, 0, "creation is not dispatched while a crop draft is held");
    stopPendingCropEdit();

    const cropX = s.root.querySelector<HTMLInputElement>('[data-artwork-frame="still"][data-artwork-region="bank"] input[name="x"]');
    ok(cropX);
    await type(cropX, "1");
    equal(create.disabled, true, "an unapplied crop edit disables creation");
    await act(() => create.click());
    equal(createCalls, 0, "an unapplied crop edit cannot dispatch creation");
  } finally {
    stopPendingCropEdit();
    s.handle.dispose();
    s.root.remove();
  }
});

test("native brush creation captures the accepted source revision and cancels when it advances", async () => {
  let revision = 5;
  let request: Parameters<NativeRegionBrushAuthoring["create"]>[0] | undefined;
  let signal: AbortSignal | undefined;
  const authoring: NativeRegionBrushAuthoring = {
    revision: () => revision,
    create: (received, readSignal) => {
      request = received;
      signal = readSignal as AbortSignal;
      return new Promise<never>(() => undefined);
    },
    select: async () => platformOk(undefined),
  };
  const s = await setup(null, SOURCE, authoring);
  try {
    const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createNativeBrush"]');
    ok(create);
    await act(() => create.click());
    equal(request?.expectedRevision, 5, "the dispatched request captures the currently accepted source revision");
    ok(signal && !signal.aborted);

    await act(() => {
      ok(s.model.apply({ type: "grow-artwork-source-canvas", previousCanvas: [4, 4], canvas: [5, 4] }).ok);
      revision = 6;
    });
    equal(revision, 6);
    equal(request?.expectedRevision, 5, "the in-flight request remains bound to its older accepted revision");
    equal(signal.aborted, true, "advancing the accepted source revision cancels that request");
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("a completed host receipt stays visible when source change precedes its acknowledgement", async () => {
  let signal: AbortSignal | undefined;
  let acknowledge!: () => void;
  const acknowledgement = new Promise<void>((resolve) => { acknowledge = resolve; });
  const authoring: NativeRegionBrushAuthoring = {
    revision: () => 5,
    create: async (_request, readSignal) => {
      signal = readSignal as AbortSignal;
      const completed = platformOk<NativeRegionBrushCreation>({
        tilesetPath: "Tiles/region-brush.tkrtst", artworkPath: "Tiles/region-brush/source.tkrart", width: 1, height: 1,
        checkpoint: {
          schema: 3, writeMode: "create-only", creationPolicy: "native-region-brush", curationOwner: null, curationPurpose: null, id: "late-complete", reason: "named", time: "2026-12-04T00:00:00Z", name: "brush",
          restores: null, uncovered: [],
          files: [
            { path: "Tiles/region-brush/source.tkrart", before: null, after: "a".repeat(64), status: "written", writeReceipt: true, message: null },
            { path: "Tiles/region-brush/cell-1-1.tkrtle", before: null, after: "b".repeat(64), status: "written", writeReceipt: true, message: null },
            { path: "Tiles/region-brush.tkrtst", before: null, after: "c".repeat(64), status: "written", writeReceipt: true, message: null },
          ],
        },
      });
      // Publication has completed; only delivery of its receipt is held.
      await acknowledgement;
      return completed;
    },
    select: async () => platformOk(undefined),
  };
  const s = await setup(null, SOURCE, authoring);
  try {
    const create = s.root.querySelector<HTMLButtonElement>('[data-command="artworkRegionMap.createNativeBrush"]');
    ok(create);
    await act(() => create.click());
    ok(signal && !signal.aborted);
    await act(() => { ok(s.model.apply({ type: "grow-artwork-source-canvas", previousCanvas: [4, 4], canvas: [5, 4] }).ok); });
    equal(signal.aborted, true, "source change requests cancellation before receipt delivery");
    await act(async () => { acknowledge(); await Promise.resolve(); });
    await settleUntil(() => s.root.textContent?.includes("Cancellation was requested, but the creation result completed.") === true);
    ok(s.root.textContent?.includes("Created 1 × 1 native brush at Tiles/region-brush.tkrtst."));
    ok(s.root.textContent?.includes("All 3 native files were written"));
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});

test("native brush plan discloses padded cells, replacement race, and separate build target", async () => {
  const nonalignedSource = SOURCE.replace("canvas: [4, 4]", "canvas: [40, 40]").replace("rect: [0, 0, 4, 4]", "rect: [0, 0, 35, 33]");
  const authoring: NativeRegionBrushAuthoring = {
    revision: () => 1,
    create: async () => platformOk({} as never),
    select: async () => platformOk(undefined),
  };
  const s = await setup(null, nonalignedSource, authoring);
  try {
    const plan = s.root.querySelector('[aria-label="Planned native brush files"]');
    ok(plan);
    ok(plan.textContent?.includes("Selected crop: 35 × 33 px"));
    ok(plan.textContent?.includes("2 × 2 cells at 32 × 32 px each (64 × 64 px)"));
    ok(plan.textContent?.includes("transparent padding on the right or bottom"));
    ok(s.root.querySelector(".tkr-artwork-native-brush-warning")?.textContent?.includes("A file created after the check but before its write may be replaced"));
    const plannedFiles = [...plan.querySelectorAll("li")].map((item) => item.textContent);
    ok(plannedFiles.includes("Tiles/region-brush.tkrtst"), "the native tileset is a planned creation");
    ok(!plannedFiles.includes("Tiles/region-brush.tst"), "the generated target is not created with the brush");
    const laterOutput = [...plan.querySelectorAll("p")].find((paragraph) => paragraph.textContent?.includes("separate later scene-build output target"));
    ok(laterOutput?.textContent?.includes("Tiles/region-brush.tst"), "the generated target is disclosed separately");
  } finally {
    s.handle.dispose();
    s.root.remove();
  }
});
