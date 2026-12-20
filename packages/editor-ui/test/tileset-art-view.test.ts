import { createHash } from "node:crypto";
import { connectEditorCommands } from "../dist/editor-commands.js";
import { createCommandRegistry } from "@tk-reawakened/editor-model";
import { readTileset, tilesetDetail, writeTileset } from "@tk-reawakened/core";
// Component fault-injection regression for #2578, not actual-host admission evidence. The real shared model and TST codec
// own edits and conflict resolution; only the view's save I/O port is decorated to reject.
import { after, before, test } from "node:test";
import { deepEqual, equal, notDeepEqual, ok } from "node:assert/strict";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { convertTilesetArtToIso, createDocumentIdentity, createPendingEdits, createTileDestinationService, createTilesetArtDocument, encodeScenePng, type TileDestinationRequest, type TileDestinationService, type TilesetArtCommand, type TilesetArtDocument } from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { mount as mountEditor, TilesetArtViewDocument, ViewHandle } from "../src/mount.ts";
import { exampleTileset } from "./fixtures.ts";

const PATH = "Tiles/art.tst";
const identity = createDocumentIdentity("memory-project", PATH);
const transportMessage = "Named transport rejection: backing store unavailable";
let act: (callback: () => void | Promise<void>) => Promise<void> | void;
let mount: typeof mountEditor;

before(async () => {
  GlobalRegistrator.register();
  // This test's DOM must exist before initializing the renderer module, so loading is deliberately deferred past registration.
  ({ act } = await import("preact/test-utils"));
  ({ mount } = await import("@tk-reawakened/editor-ui"));
});
after(() => GlobalRegistrator.unregister());

function realViewDocument(
  doc: TilesetArtDocument,
  save: TilesetArtViewDocument["save"],
  apply: TilesetArtViewDocument["apply"] = (command, options) => doc.apply(command, options),
  getSnapshot: TilesetArtViewDocument["getSnapshot"] = () => doc.getSnapshot(),
): TilesetArtViewDocument {
  // Explicit forwarding is intentional: spreading a private-field model instance breaks its methods' receiver.
  return {
    kind: doc.kind,
    identity: doc.identity,
    getSnapshot,
    subscribe: (listener) => doc.subscribe(listener),
    apply,
    save,
    resolveConflict: (choice) => doc.resolveConflict(choice),
  };
}

const paint = (doc: TilesetArtDocument, red: number) => doc.apply({
  type: "paint-tileset-pixels",
  tile: 0,
  changes: [{ x: 0, y: 0, rgba: [red, 255 - red, 0, 255] }],
});

function installTestCanvas(): () => void {
  const contextDescriptor = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, "getContext");
  const imageDataDescriptor = Object.getOwnPropertyDescriptor(globalThis, "ImageData");
  const context = {
    clearRect: () => undefined,
    drawImage: () => undefined,
    putImageData: () => undefined,
    fillRect: () => undefined,
    createImageData: (width: number, height: number) => new ImageData(width, height),
    strokeRect: () => undefined,
    beginPath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    stroke: () => undefined,
  } as unknown as CanvasRenderingContext2D;
  Object.defineProperty(HTMLCanvasElement.prototype, "getContext", {
    configurable: true,
    writable: true,
    value: () => context,
  });
  if (typeof globalThis.ImageData === "undefined") {
    Object.defineProperty(globalThis, "ImageData", {
      configurable: true,
      writable: true,
      value: class {
        readonly data: Uint8ClampedArray;
        readonly width: number;
        readonly height: number;
        constructor(width: number, height: number) {
          this.width = width;
          this.height = height;
          this.data = new Uint8ClampedArray(width * height * 4);
        }
      },
    });
  }
  return () => {
    if (contextDescriptor === undefined) Reflect.deleteProperty(HTMLCanvasElement.prototype, "getContext");
    else Object.defineProperty(HTMLCanvasElement.prototype, "getContext", contextDescriptor);
    if (imageDataDescriptor === undefined) Reflect.deleteProperty(globalThis, "ImageData");
    else Object.defineProperty(globalThis, "ImageData", imageDataDescriptor);
  };
}

test("an empty tileset does not present a nonexistent tile seam preview", async () => {
  const detail = tilesetDetail(2);
  ok(detail);
  const bytes = writeTileset({ version: 20, detail, tiles: [], residue: new Uint8Array() });
  ok(bytes.ok);
  const host = createMemoryPlatformServices({ files: { [PATH]: bytes.value } });
  const opened = createTilesetArtDocument(host.fs, identity, bytes.value);
  ok(opened.ok);
  const root = document.createElement("div");
  document.body.append(root);
  let handle: ViewHandle | undefined;
  try {
    await act(() => { handle = mount(root, { nativeRegionBrushAuthoring: null, document: opened.document, services: host }); });
    equal(root.querySelector(".tkr-artwork-seam-preview"), null);
    equal(root.textContent?.includes("Tile 0"), false);
  } finally {
    await act(() => handle?.dispose());
    root.remove();
  }
});

test("keep-local reports a rejected auto-save after the real conflict clears", async () => {
  const initialBytes = exampleTileset();
  const host = createMemoryPlatformServices({
    files: { [PATH]: initialBytes },
    capabilities: ["conflictAutoSave", "conflictReload", "fileWatch"],
  });
  const local = createTilesetArtDocument(host.fs, identity, initialBytes);
  ok(local.ok, "the authored TST opens as a real tileset document");
  ok(paint(local.document, 255).ok, "the local pixel command is accepted");
  const external = createTilesetArtDocument(host.fs, identity, initialBytes);
  ok(external.ok);
  ok(paint(external.document, 0).ok, "the external revision has a distinct, model-encoded pixel edit");
  const externalBytes = external.document.serialize();
  ok((await host.fs.writeProject(identity.projectId, PATH, externalBytes)).ok, "external bytes replace the backing TST");
  const checked = await local.document.checkExternal();
  equal(checked, "conflict", "the dirty local model recognizes the changed backing file");

  // The ES2022 test contract has no Promise.withResolvers; this Promise API requires its synchronous executor form.
  let notifySaveStarted!: () => void;
  const saveStarted = new Promise<void>((resolve) => { notifySaveStarted = resolve; });
  const decorated = realViewDocument(local.document, () => {
    notifySaveStarted();
    return Promise.reject(new Error(transportMessage));
  });
  const el = document.createElement("div");
  document.body.append(el);
  
  let handle: ViewHandle | undefined;
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: decorated, services: host }); });
  const keepLocal = [...el.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Save my version");
  ok(keepLocal, "the actual conflict control offers Save my version");
  await act(async () => {
    keepLocal.click();
    await saveStarted;
  });

  equal(local.document.getSnapshot().conflict, null, "keep-local resolves the shared model's actual conflict");
  equal(el.querySelector('[role="group"][aria-label="Changed on disk"]'), null, "the conflict UI clears after resolution");
  ok([...el.querySelectorAll('[role="alert"]')].some((node) => node.textContent?.includes(transportMessage)), "the rejected auto-save is visible outside the cleared conflict UI");
  ok(local.document.getSnapshot().dirty, "the accepted local edit remains dirty after the failed auto-save");
  deepEqual(local.document.getSnapshot().tiles[0]?.pixels.slice(0, 4), [255, 0, 0, 255], "the local accepted pixel remains in the consumer-visible snapshot");
  deepEqual(local.document.serialize(), paintEncoded(initialBytes, 255), "serialization still contains the accepted local edit");
  deepEqual(host.bytesOf(PATH), externalBytes, "the rejected write leaves the external backing bytes unchanged");
  
  await act(() => handle?.dispose());
  el.remove();
});

function paintEncoded(bytes: Uint8Array, red: number): Uint8Array {
  const doc = createTilesetArtDocument(createMemoryPlatformServices({ files: { [PATH]: bytes } }).fs, identity, bytes);
  if (!doc.ok || !paint(doc.document, red).ok) throw new Error("could not encode expected TST pixel edit");
  return doc.document.serialize();
}


test("real tileset view exposes the shared Save action and saves pixel edits", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const el = document.createElement("div"); el.className = "tkr-editor-slot"; document.body.append(el);
  let handle: ViewHandle | undefined;
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: doc, services: host }); });
  const commands = createCommandRegistry();
  const disconnect = connectEditorCommands(el, commands);
  try {
    await act(() => { ok(paint(doc, 220).ok); });
    await new Promise<void>((resolve) => setImmediate(resolve));
    const save = commands.getCommands().find((command) => command.id === "file.save");
    ok(save); equal(save.disabled, false);
    await act(async () => { commands.execute("file.save"); await new Promise<void>((resolve) => setImmediate(resolve)); });
    equal(doc.getSnapshot().dirty, false);
    deepEqual(host.bytesOf(PATH), doc.serialize());
  } finally { disconnect(); await act(() => handle?.dispose()); el.remove(); }
});
test("ISO export waits for submitted edits and uses the acknowledged document snapshot", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const pendingEdits = createPendingEdits();
  let busy = true;
  let releaseIdle!: () => void;
  let signalIdle!: () => void;
  const idleStarted = new Promise<void>((resolve) => { signalIdle = resolve; });
  const idleGate = new Promise<void>((resolve) => { releaseIdle = resolve; });
  const unregister = pendingEdits.register({
    busy: () => busy,
    idle: () => { signalIdle(); return idleGate; },
  });
  let exportedName: string | undefined;
  let exportedBytes: Uint8Array | undefined;
  let signalExport!: () => void;
  const exportStarted = new Promise<void>((resolve) => { signalExport = resolve; });
  const services = {
    ...host,
    imageExport: {
      actionLabel: "Save ISO",
      completion: "saved" as const,
      async saveFile(fileName: string, bytes: Uint8Array) {
        exportedName = fileName;
        exportedBytes = bytes.slice();
        signalExport();
        return { ok: true as const, value: true };
      },
    },
  };
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  try {
    await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: doc, services, pendingEdits }); });
    const before = convertTilesetArtToIso(doc.getSnapshot());
    const exportButton = [...el.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Export Tileset as .iso");
    ok(exportButton);
    await act(async () => {
      exportButton.click();
      await idleStarted;
    });
    equal(exportedBytes, undefined, "the host is not called while submitted edits are unsettled");
    ok((await doc.apply({
      type: "paint-tileset-pixels",
      tile: 0,
      changes: [{ x: 0, y: 0, rgba: [210, 35, 91, 255] }],
    })).ok, "the acknowledged edit updates the current document");
    busy = false;
    releaseIdle();
    await act(async () => { await exportStarted; });
    equal(exportedName, "art.iso");
    ok(exportedBytes);
    deepEqual(exportedBytes, convertTilesetArtToIso(doc.getSnapshot()));
    notDeepEqual(exportedBytes, before, "the converted output contains the accepted edit");
    ok(el.textContent?.includes("Saved ISO export."), "success text does not claim the suggested basename was the chosen destination");
  } finally {
    unregister();
    await act(() => handle?.dispose());
    el.remove();
  }
});
test("a pending ISO export stops if its tileset view unmounts before settlement", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const pendingEdits = createPendingEdits();
  let busy = true;
  let releaseIdle!: () => void;
  let signalIdle!: () => void;
  const idleStarted = new Promise<void>((resolve) => { signalIdle = resolve; });
  const idleGate = new Promise<void>((resolve) => { releaseIdle = resolve; });
  const unregisterPending = pendingEdits.register({
    busy: () => busy,
    idle: () => { signalIdle(); return idleGate; },
  });
  let saveCalls = 0;
  const services = {
    ...host,
    imageExport: {
      actionLabel: "Save ISO",
      completion: "saved" as const,
      async saveFile() {
        saveCalls += 1;
        return { ok: true as const, value: true };
      },
    },
  };
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  try {
    await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: opened.document, services, pendingEdits }); });
    const exportButton = [...el.querySelectorAll("button")].find((button) => button.textContent?.trim() === "Export Tileset as .iso");
    ok(exportButton);
    await act(async () => {
      exportButton.click();
      await idleStarted;
    });
    await act(() => handle?.dispose());
    busy = false;
    releaseIdle();
    await new Promise<void>((resolve) => setImmediate(resolve));
    equal(saveCalls, 0, "an unmounted view does not initiate a stale ISO export");
  } finally {
    busy = false;
    releaseIdle();
    unregisterPending();
    await act(() => handle?.dispose());
    el.remove();
  }
});

test("ISO export reports the colliding tile and leaves the destination and source untouched", async () => {
  const detail = tilesetDetail(1);
  ok(detail);
  const first = new Uint8Array(32 * 32 * 3).fill(80);
  const second = first.slice();
  second.set([0, 0, 1], 0); // (0,0) and its right-hand companion produce opaque (0,1,2).
  second.set([0, 1, 2], 3); // The lower diagonal at (31,0) is transparent.
  second.set([0, 8, 9], 32 * 3);
  const initial = writeTileset({
    version: 20, detail, tiles: [{ pixels: first }, { pixels: second }], residue: new Uint8Array(),
  });
  ok(initial.ok);
  const host = createMemoryPlatformServices({ files: { [PATH]: initial.value } });
  const opened = createTilesetArtDocument(host.fs, identity, initial.value);
  ok(opened.ok);
  let writes = 0;
  const services = {
    ...host,
    imageExport: {
      actionLabel: "Save ISO",
      completion: "saved" as const,
      async saveFile() {
        writes += 1;
        return { ok: true as const, value: true };
      },
    },
  };
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  try {
    await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: opened.document, services }); });
    const button = [...el.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === "Export Tileset as .iso");
    ok(button);
    await act(async () => {
      button.click();
      // Settle the explicit export's queued microtasks before inspecting the rendered receipt.
      await new Promise<void>((resolve) => setImmediate(resolve));
    });
    const alerts = [...el.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent).join("\n");
    ok(alerts.includes("Tile 2 has an opaque ISO pixel matching the (0,1,2) transparency key"), alerts);
    equal(writes, 0);
    equal(opened.document.getSnapshot().dirty, false);
    deepEqual(opened.document.serialize(), initial.value);
    const stored = await host.fs.readProject(identity.projectId, PATH);
    ok(stored.ok);
    deepEqual(stored.value, initial.value);
  } finally {
    await act(() => handle?.dispose());
    el.remove();
  }
});

test("a source visit selects its one-based tile in the view only, leaving pixels, drafts and history alone", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: doc, services: host }); });
  try {
    ok(paint(doc, 180).ok, "an unrelated draft pixel is already in the document");
    const edits = doc.getSnapshot().edits.length;
    await act(() => { el.querySelector<HTMLButtonElement>('[data-command="tilesetSurface.openSheet"]')?.click(); });
    ok(el.querySelector('[aria-label="Tileset sheet"]') !== null);
    await act(() => handle?.revealTile?.(2, {
      boardPath: "Boards/village.brd",
      layer: 1,
      tileLabel: "village.tst2",
      focus: { x: 3, y: 2 },
      selection: { x0: 2, y0: 1, x1: 3, y1: 2 },
      neighbours: [{ x: 4, y: 2, reference: "village.tst1", selected: false }],
      knownPlacements: {
        count: 123,
        entries: [
          { x: 3, y: 2, layer: 1, selected: true },
          ...Array.from({ length: 99 }, (_, index) => ({
            x: index % 10,
            y: 4 + Math.floor(index / 10),
            layer: 0,
            selected: false,
          })),
        ],
      },
    }));
    await new Promise<void>((resolve) => setImmediate(resolve));
    equal(el.querySelector('[aria-label="Tileset sheet"]'), null, "a linked tile visit leaves Sheet view");
    const placement = el.querySelector<HTMLElement>('[aria-label="Board placement context"]');
    ok(placement);
    ok(placement.textContent?.includes("Boards/village.brd · layer 2 · village.tst2"));
    ok(placement.textContent?.includes("Selected cells: columns 3–4, rows 2–3"));
    ok(placement.textContent?.includes("Artwork focus: column 4, row 3"));
    ok(placement.textContent?.includes("Column 5, row 3: village.tst1"));
    ok(placement.textContent?.includes("Matching placements on this board"));
    ok(placement.textContent?.includes("123 matching placements in this board."));
    ok(placement.textContent?.includes("Showing the first 100 of 123 matching placements."));
    ok(placement.textContent?.includes("Layer 2, column 4, row 3 (selected)"));
    ok(placement.textContent?.includes("RPGCode may construct asset names dynamically"));
    const select = [...el.querySelectorAll<HTMLSelectElement>("select")].find((candidate) => candidate.getAttribute("aria-label") === "Tile");
    ok(select !== undefined);
    equal(select.value, "1", "tile 2 is displayed by its zero-based option value");
    equal(doc.getSnapshot().edits.length, edits, "selecting a tile records no edit");
    equal(doc.getSnapshot().dirty, true, "the draft is still unsaved");
    await act(() => handle?.revealTile?.(1, null));
    equal(select.value, "0", "a later visit selects tile 1");
    equal(el.querySelector('[aria-label="Board placement context"]'), null, "a source without board context clears the previous placement");
    await act(() => handle?.revealTile?.(999, null));
    equal(select.value, "1", "a tile past the set selects its last tile");
  } finally { await act(() => handle?.dispose()); el.remove(); }
});

test("the sheet shows every tile without a saved layout and shares its tile with Tile view", async () => {
  const identity = createDocumentIdentity("memory-project", PATH);
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: opened.document, services: host }); });
  const command = (id: string): HTMLButtonElement => el.querySelector<HTMLButtonElement>(`[data-command="${id}"]`)!;
  const tile = (): string | undefined => el.querySelector<HTMLSelectElement>('select[aria-label="Tile"]')?.value;
  try {
    await act(() => handle?.revealTile?.(2, null));
    await act(() => command("tilesetSurface.openSheet").click());
    equal(el.querySelector<HTMLInputElement>('input[max="64"]')?.value, "33", "the sheet starts at the tile Tile view showed");
    equal(command("tilesetSheet.selectCells").getAttribute("aria-pressed"), "true", "the sheet starts ready to select");
    const column = el.querySelector<HTMLInputElement>('input[max="64"]')!;
    await act(() => { column.value = "1"; column.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => command("tilesetSurface.openTile").click());
    equal(tile(), "0", "Tile view opens on the tile the sheet's cursor reached");

    // A quick stroke leaves a tile and comes back before the first move's effects have run: outside act, a few
    // microtasks render each move and leave its effects pending. Tile view must still open on the last tile reached.
    await act(() => handle?.revealTile?.(2, null));
    await act(() => command("tilesetSurface.openSheet").click());
    const quick = el.querySelector<HTMLInputElement>('input[max="64"]')!;
    for (const value of ["1", "33"]) {
      quick.value = value;
      quick.dispatchEvent(new Event("input", { bubbles: true }));
      for (let turn = 0; turn < 5; turn += 1) await Promise.resolve();
    }
    await act(() => undefined);
    await act(() => command("tilesetSurface.openTile").click());
    equal(tile(), "1", "the tile follows a move that overtakes the one before it");
    equal(opened.document.getSnapshot().edits.length, 0, "switching views edits nothing");
  } finally { await act(() => handle?.dispose()); el.remove(); }
});

test("undoing an append does not select a different tile later appended to the freed slot", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const el = document.createElement("div");
  document.body.append(el);
  const restore = installTestCanvas();
  let handle: ViewHandle | undefined;
  try {
    await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: doc, services: host }); });
    const count = doc.getSnapshot().tiles.length;
    const size = doc.getSnapshot().tileSize;
    const rgba = new Array<number>(size * size * 4).fill(0);
    let removeAppend: () => void = () => { throw new Error("The append was not accepted"); };
    await act(() => {
      const appended = doc.apply({ type: "append-tileset-tile", size, rgba });
      ok(appended.ok);
      removeAppend = () => { ok(doc.undo(appended.editId).ok); };
    });
    await act(() => handle?.revealTile?.(count + 1, null));
    const select = el.querySelector<HTMLSelectElement>('select[aria-label="Tile"]');
    ok(select);
    equal(select.value, String(count));
    await act(removeAppend);
    equal(select.value, String(count - 1));
    rgba.splice(0, 4, 255, 0, 0, 255);
    await act(() => { ok(doc.apply({ type: "append-tileset-tile", size, rgba }).ok); });
    equal(select.value, String(count - 1));
  } finally {
    await act(() => handle?.dispose());
    el.remove();
    restore();
  }
});

test("the drawing and transform actions are shared with the workbench", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const el = document.createElement("div");
  el.className = "tkr-editor-slot";
  const view = document.createElement("div");
  el.append(view);
  document.body.append(el);
  let handle: ViewHandle | undefined;
  await act(() => { handle = mount(view, { nativeRegionBrushAuthoring: null, document: doc, services: host }); });
  const commands = createCommandRegistry();
  const disconnect = connectEditorCommands(el, commands);
  try {
    ok(view.querySelector('[data-command="tilesetArt.rotateClockwise"]') !== null);
    const ids = commands.getCommands().map(({ id }) => id);
    for (const id of ["tilesetArt.selectPencil", "tilesetArt.selectFill", "tilesetArt.selectLine", "tilesetArt.rotateClockwise", "tilesetArt.scrollEast", "tilesetArt.clear"]) {
      ok(ids.includes(id), `${id} is registered in the shared workbench`);
    }
  } finally { disconnect(); await act(() => handle?.dispose()); el.remove(); }

});

test("a tile-image preview cannot be cancelled after submission until the host rejects it", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const pendingEdits = createPendingEdits();
  let rejectApply!: (result: Awaited<ReturnType<TilesetArtViewDocument["apply"]>>) => void;
  const reply = new Promise<Awaited<ReturnType<TilesetArtViewDocument["apply"]>>>((resolve) => { rejectApply = resolve; });
  const decorated = realViewDocument(doc, () => doc.save(), () => reply);
  const rgba = new Uint8Array(32 * 32 * 4);
  rgba.set([47, 12, 199, 255]);
  const png = encodeScenePng({ w: 32, h: 32, rgba });
  const el = document.createElement("div");
  document.body.append(el);
  const restoreCanvas = installTestCanvas();
  let handle: ViewHandle | undefined;
  try {
    await act(() => {
      handle = mount(el, { nativeRegionBrushAuthoring: null, document: decorated, services: host, pendingEdits,
        pickTileImage: async () => ({ ok: true, value: { name: "art.png", bytes: png } }) });
    });
    const launch = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.importImage"]');
    ok(launch && !launch.disabled);
    await act(async () => {
      launch.click();
      await Promise.resolve();
    });
    const apply = el.querySelector<HTMLButtonElement>('[data-command="tilesetImport.apply"]');
    const cancel = el.querySelector<HTMLButtonElement>('[data-command="tilesetImport.cancel"]');
    const cropX = el.querySelector<HTMLInputElement>('input[id$="-crop-x"]');
    ok(apply && cancel && cropX && !apply.disabled && !cancel.disabled);
    await act(() => { apply.click(); });
    equal(cancel.disabled, true);
    await act(() => {
      cancel.click();
      cropX.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    ok(el.querySelector('[aria-label="Tile image import"]'));
    ok(el.textContent?.includes("Applying the crop"));
    await act(async () => {
      rejectApply({ ok: false, rejection: { reason: "invalid", message: transportMessage } });
      await pendingEdits.settle("explicit");
    });
    equal(cancel.disabled, false);
    ok(el.textContent?.includes(transportMessage));
    await act(() => { cancel.click(); });
    equal(el.querySelector('[aria-label="Tile image import"]'), null);
    deepEqual(doc.serialize(), initial);
  } finally {
    rejectApply({ ok: false, rejection: { reason: "invalid", message: transportMessage } });
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});
test("another-tileset image crops require explicit destination review before saving", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const requests: TileDestinationRequest[] = [];
  let acceptSave!: () => void;
  const tileDestination: TileDestinationService = async (request) => {
    requests.push(request);
    if (request.action === "review") return { ok: true, value: { path: "Tiles/other.tst", revision: "a".repeat(64), tileCount: 32767, reviewId: "review-1" } };
    if (request.action !== "save") throw new Error("Unexpected batch destination request in single-tile test.");
    return new Promise((resolve) => { acceptSave = () => resolve({ ok: true, value: request.review }); });
  };
  const rgba = new Uint8Array(32 * 32 * 4);
  rgba.set([47, 12, 199, 255]);
  const png = encodeScenePng({ w: 32, h: 32, rgba });
  const el = document.createElement("div");
  document.body.append(el);
  const restoreCanvas = installTestCanvas();
  let handle: ViewHandle | undefined;
  try {
    await act(() => {
      handle = mount(el, { nativeRegionBrushAuthoring: null, document: realViewDocument(doc, () => doc.save()), services: host,
        pickTileImage: async () => ({ ok: true, value: { name: "art.png", bytes: png } }), tileDestination });
    });
    const directDestination = el.querySelector<HTMLButtonElement>('[data-command="tilesetDestination.open"]');
    ok(directDestination && directDestination.textContent?.includes("Save Tile to Tileset"));
    await act(() => directDestination.click());
    ok(el.querySelector('[aria-label="Another tileset destination"]'));
    const destinationCancel = el.querySelector<HTMLButtonElement>('[data-command="tilesetDestination.cancel"]');
    ok(destinationCancel);
    await act(() => destinationCancel.click());
    const launch = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.importImage"]');
    ok(launch && !launch.disabled);
    await act(async () => { launch.click(); await Promise.resolve(); });
    const destination = el.querySelector<HTMLSelectElement>('select[id$="-destination"]');
    ok(destination);
    await act(() => {
      destination.value = "another";
      destination.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const crop = el.querySelector<HTMLCanvasElement>('canvas[aria-label="Tile image crop"]');
    const filename = el.querySelector<HTMLInputElement>('input[name="tilesetFilename"]');
    const reviewButton = el.querySelector<HTMLButtonElement>('[data-command="tilesetDestination.review"]');
    ok(crop && filename && reviewButton && reviewButton.disabled);
    equal(el.querySelector('[data-command="tilesetDestination.save"]'), null);
    await act(() => {
      filename.value = "OTHER.TST";
      filename.dispatchEvent(new Event("input", { bubbles: true }));
    });
    equal(reviewButton.disabled, false);
    await act(async () => { reviewButton.click(); await new Promise<void>((resolve) => setImmediate(resolve)); });
    deepEqual(requests[0], { action: "review", fileName: "OTHER.TST", sourceRevision: doc.getSnapshot().revision, sourceTile: 0 });
    const slot = el.querySelector<HTMLInputElement>('input[name="destinationTile"]');
    const save = el.querySelector<HTMLButtonElement>('[data-command="tilesetDestination.save"]');
    ok(slot && save && save.disabled);
    equal(slot.value, "", "a full tileset must not preselect a tile to overwrite");
    equal(slot.max, "32767");
    await act(() => {
      slot.value = "42";
      slot.dispatchEvent(new Event("input", { bubbles: true }));
    });
    equal(save.disabled, false);
    equal(el.querySelectorAll('select[id$="-destination"] option').length, 3);
    await act(async () => { save.click(); await new Promise<void>((resolve) => setImmediate(resolve)); });
    equal(requests.length, 2);
    const submitted = requests[1];
    ok(submitted?.action === "save");
    equal(submitted.slot, 42);
    equal(submitted.rgba.length, 32 * 32 * 4);
    equal(submitted.rgba[0], 47);
    await act(() => { ok(paint(doc, 217).ok); });
    await act(async () => { acceptSave(); await new Promise<void>((resolve) => setImmediate(resolve)); });
    ok(el.textContent?.includes("Saved tile 42 to Tiles/other.tst."), "a later source edit does not hide an already durable result");
    equal(el.querySelector('[aria-label="Tile image import"]'), null);
  } finally {
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});

test("tileset transforms stay pending through acknowledgements and respect the host save lock", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const pendingEdits = createPendingEdits();
  let release!: () => void;
  const acknowledgment = new Promise<void>((resolve) => { release = resolve; });
  const decorated = realViewDocument(doc, () => doc.save(), async (command: TilesetArtCommand) => {
    await acknowledgment;
    return doc.apply(command);
  });
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  const restoreCanvas = installTestCanvas();
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: decorated, services: host, pendingEdits }); });
  try {
    const rotate = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.rotateClockwise"]');
    const mirror = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.mirrorHorizontal"]');
    ok(rotate && mirror && !rotate.disabled && !mirror.disabled, "canvas supports editing in this host");
    await act(() => {
      rotate.click();
      mirror.click();
    });
    const settled = pendingEdits.settle("explicit");
    let didSettle = false;
    void settled.then(() => { didSettle = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    equal(didSettle, false, "host settlement waits for queued commands to reach the document");
    await act(() => { pendingEdits.lock(true); });
    ok(rotate.disabled && mirror.disabled, "the host save lock blocks new artwork actions");
    release();
    const outcome = await settled;
    ok(outcome.ok);
    equal(doc.getSnapshot().edits.length, 2, "both already accepted transforms reach the document while locked");
  } finally {
    pendingEdits.lock(false);
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});
test("tileset view inherits a save lock already held by the host", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const pendingEdits = createPendingEdits();
  pendingEdits.lock(true);
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  const restoreCanvas = installTestCanvas();
  try {
    await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: opened.document, services: host, pendingEdits }); });
    const rotate = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.rotateClockwise"]');
    ok(rotate?.disabled, "a newly mounted view receives the host's active save lock before use");
  } finally {
    pendingEdits.lock(false);
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});

test("queued artwork commands refuse after an external conflict arrives", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const external = createTilesetArtDocument(host.fs, identity, initial);
  ok(external.ok);
  ok(paint(external.document, 0).ok);
  const pendingEdits = createPendingEdits();
  let release!: () => void;
  const acknowledgment = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  const decorated = realViewDocument(doc, () => doc.save(), async (command: TilesetArtCommand) => {
    const result = doc.apply(command);
    if (first) {
      first = false;
      await acknowledgment;
    }
    return result;
  });
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  const restoreCanvas = installTestCanvas();
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: decorated, services: host, pendingEdits }); });
  try {
    const rotate = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.rotateClockwise"]');
    const mirror = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.mirrorHorizontal"]');
    const scrollEast = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.scrollEast"]');
    ok(rotate && mirror && scrollEast);
    await act(() => { rotate.click(); mirror.click(); scrollEast.click(); });
    ok((await host.fs.writeProject(identity.projectId, PATH, external.document.serialize())).ok);
    equal(await doc.checkExternal(), "conflict");
    const settlement = pendingEdits.settle("explicit");
    release();
    const outcome = await settlement;
    ok(outcome.ok);
    equal(doc.getSnapshot().edits.length, 1, "the queued operation is not applied over the new conflict");
    ok([...el.querySelectorAll('[role="alert"]')].some((node) => node.textContent?.includes("queued artwork command was not applied")), "the refused queued operation is visible");
  } finally {
    release();
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});

test("transform completion does not steal focus after the user moves away", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const pendingEdits = createPendingEdits();
  let release!: () => void;
  const acknowledgment = new Promise<void>((resolve) => { release = resolve; });
  const decorated = realViewDocument(opened.document, () => opened.document.save(), async (command: TilesetArtCommand) => {
    await acknowledgment;
    return opened.document.apply(command);
  });
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  const restoreCanvas = installTestCanvas();
  const other = document.createElement("button");
  other.type = "button";
  other.textContent = "Host action";
  document.body.append(other);
  const originalBodyTabIndex = document.body.getAttribute("tabindex");
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: decorated, services: host, pendingEdits }); });
  try {
    const rotate = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.rotateClockwise"]');
    ok(rotate);
    rotate.focus();
    await act(() => rotate.click());
    other.focus();
    equal(document.activeElement, other, "the other control receives focus while the transform is pending");
    document.body.tabIndex = -1;
    document.body.focus();
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    release();
    const settled = await pendingEdits.settle("explicit");
    ok(settled.ok);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    equal(document.activeElement, document.body, "the completed transform leaves focus where the user moved it");
  } finally {
    release();
    if (originalBodyTabIndex === null) document.body.removeAttribute("tabindex");
    else document.body.setAttribute("tabindex", originalBodyTabIndex);
    other.remove();
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});
test("pending focus stops waiting after a document conflict disables the action", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const pendingEdits = createPendingEdits();
  const external = createTilesetArtDocument(host.fs, identity, initial);
  ok(external.ok);
  ok(paint(external.document, 0).ok);
  let release!: () => void;
  const acknowledgment = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  const decorated = realViewDocument(opened.document, () => opened.document.save(), async (command: TilesetArtCommand) => {
    const result = opened.document.apply(command);
    if (first) {
      first = false;
      await acknowledgment;
    }
    return result;
  });
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  const restoreCanvas = installTestCanvas();
  const originalRequestAnimationFrame = globalThis.requestAnimationFrame;
  let scheduled = 0;
  globalThis.requestAnimationFrame = (callback) => {
    scheduled += 1;
    return originalRequestAnimationFrame(callback);
  };
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: decorated, services: host, pendingEdits }); });
  try {
    const clear = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.clear"]');
    ok(clear);
    clear.focus();
    await act(() => clear.click());
    ok((await host.fs.writeProject(identity.projectId, PATH, external.document.serialize())).ok);
    equal(await opened.document.checkExternal(), "conflict");
    release();
    ok((await pendingEdits.settle("explicit")).ok);
    const waitForFrames = (): Promise<void> => new Promise((resolve) => originalRequestAnimationFrame(() => originalRequestAnimationFrame(() => resolve())));
    await waitForFrames();
    const afterRestore = scheduled;
    await waitForFrames();
    equal(scheduled, afterRestore, "a permanently disabled focus target does not schedule another animation frame");
  } finally {
    release();
    globalThis.requestAnimationFrame = originalRequestAnimationFrame;
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});
test("queued transform refuses a clean reload after an unchanged transform", async () => {
  const detail = tilesetDetail(2);
  ok(detail);
  const blank = writeTileset({
    version: 20,
    detail,
    tiles: [{ pixels: new Uint8Array(detail.size * detail.size * detail.bytesPerPixel) }],
    residue: new Uint8Array(),
  });
  ok(blank.ok);
  const host = createMemoryPlatformServices({ files: { [PATH]: blank.value } });
  const opened = createTilesetArtDocument(host.fs, identity, blank.value);
  ok(opened.ok);
  const doc = opened.document;
  const pendingEdits = createPendingEdits();
  let visibleSnapshot = doc.getSnapshot();
  let release!: () => void;
  const acknowledgment = new Promise<void>((resolve) => { release = resolve; });
  let first = true;
  const decorated = realViewDocument(doc, () => doc.save(), async (command: TilesetArtCommand, options) => {
    const result = doc.apply(command, options);
    if (first) {
      first = false;
      visibleSnapshot = doc.getSnapshot();
      await acknowledgment;
    }
    return result;
  }, () => visibleSnapshot);
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  const restoreCanvas = installTestCanvas();
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: decorated, services: host, pendingEdits }); });
  try {
    const rotate = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.rotateClockwise"]');
    const mirror = el.querySelector<HTMLButtonElement>('[data-command="tilesetArt.mirrorHorizontal"]');
    ok(rotate && mirror);
    await act(() => { rotate.click(); mirror.click(); });
    ok((await host.fs.writeProject(identity.projectId, PATH, exampleTileset())).ok);
    equal(await doc.checkExternal(), "reloaded", "the unchanged first transform leaves the document clean");
    ok(visibleSnapshot.revision !== doc.getSnapshot().revision, "the webview still holds its pre-reload snapshot");
    release();
    ok((await pendingEdits.settle("explicit")).ok);
    equal(doc.getSnapshot().dirty, false);
    deepEqual(doc.serialize(), exampleTileset(), "the queued transform does not overwrite the replacement tileset");
    ok([...el.querySelectorAll('[role="alert"]')].some((node) => node.textContent?.includes("changed while this edit was open")), "the authoritative model rejects the stale remote revision");
  } finally {
    release();
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});
test("save preserves accepted pixels while an active stroke preview stays private", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  ok(paint(doc, 255).ok);
  const acceptedBytes = doc.serialize();
  const pendingEdits = createPendingEdits();
  let resolveSave!: () => void;
  let saves = 0;
  const decorated = realViewDocument(doc, async () => {
    saves += 1;
    const result = await doc.save();
    resolveSave();
    return result;
  });
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  const restoreCanvas = installTestCanvas();
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: decorated, services: host, pendingEdits }); });
  try {
    const canvas = el.querySelector<HTMLCanvasElement>('canvas[aria-label="Pixel canvas"]');
    const save = el.querySelector<HTMLButtonElement>('button[data-editor-save="true"]');
    ok(canvas && save && !save.disabled);
    Object.defineProperties(canvas, {
      getBoundingClientRect: { value: () => new DOMRect(0, 0, 32, 32) },
      setPointerCapture: { value: () => undefined },
      hasPointerCapture: { value: () => true },
      releasePointerCapture: { value: () => undefined },
    });
    await act(() => {
      canvas.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, button: 0, clientX: 0, clientY: 0, bubbles: true }));
    });
    const firstSaveFinished = new Promise<void>((resolve) => { resolveSave = resolve; });
    await act(async () => {
      save.click();
      await firstSaveFinished;
    });
    equal(saves, 1, "save completes without waiting for the active pointer");
    equal(doc.getSnapshot().dirty, false);
    deepEqual(doc.serialize(), acceptedBytes, "the private stroke is not applied to the document by save");
    const savedWhileHeld = await host.fs.readProject(identity.projectId, PATH);
    ok(savedWhileHeld.ok);
    deepEqual(savedWhileHeld.value, acceptedBytes, "save writes only previously accepted pixels");

    await act(async () => {
      canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, button: 0, clientX: 0, clientY: 0, bubbles: true }));
      ok((await pendingEdits.settle("explicit")).ok);
    });
    equal(doc.getSnapshot().dirty, true, "pointerup commits the stroke separately");
    deepEqual(doc.getSnapshot().tiles[0]?.pixels.slice(0, 4), [0, 0, 0, 255]);
    const savedBeforeSecondSave = await host.fs.readProject(identity.projectId, PATH);
    ok(savedBeforeSecondSave.ok);
    deepEqual(savedBeforeSecondSave.value, acceptedBytes, "the separately committed stroke remains unsaved");

    const committedBytes = doc.serialize();
    const secondSaveFinished = new Promise<void>((resolve) => { resolveSave = resolve; });
    await act(async () => {
      save.click();
      await secondSaveFinished;
    });
    equal(saves, 2);
    equal(doc.getSnapshot().dirty, false);
    const savedAfterPointerUp = await host.fs.readProject(identity.projectId, PATH);
    ok(savedAfterPointerUp.ok);
    deepEqual(savedAfterPointerUp.value, committedBytes, "a later save persists the pointerup-committed stroke");
  } finally {
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});
test("the focused pixel canvas keeps Space and the arrows, with or without Shift, so they never scroll the editor pane", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  const restoreCanvas = installTestCanvas();
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: realViewDocument(opened.document, () => opened.document.save()), services: host, pendingEdits: createPendingEdits() }); });
  try {
    const canvas = el.querySelector<HTMLCanvasElement>('canvas[aria-label="Pixel canvas"]');
    ok(canvas);
    for (const key of [" ", "ArrowDown", "ArrowRight"]) {
      for (const shiftKey of [false, true]) {
        const event = new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true });
        await act(() => { canvas.dispatchEvent(event); });
        equal(event.defaultPrevented, true, `${shiftKey ? "Shift+" : ""}${key === " " ? "Space" : key} stays with the canvas`);
      }
    }
    const shortcut = new KeyboardEvent("keydown", { key: " ", ctrlKey: true, bubbles: true, cancelable: true });
    await act(() => { canvas.dispatchEvent(shortcut); });
    equal(shortcut.defaultPrevented, false, "a Ctrl chord is left to the workbench");
  } finally {
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});

test("wrap-scroll amount clamps to the reloaded tile dimensions", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({ files: { [PATH]: initial } });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const el = document.createElement("div");
  document.body.append(el);
  let handle: ViewHandle | undefined;
  await act(() => { handle = mount(el, { nativeRegionBrushAuthoring: null, document: doc, services: host }); });
  try {
    const label = Array.from(el.querySelectorAll("label")).find((entry) => entry.textContent === "Wrap-scroll pixels");
    ok(label);
    const amount = el.querySelector<HTMLInputElement>(`#${label.htmlFor}`);
    ok(amount);
    await act(() => {
      amount.value = "17";
      amount.dispatchEvent(new Event("input", { bubbles: true }));
    });
    equal(amount.value, "17");

    const detail = tilesetDetail(2);
    ok(detail);
    const encoded = writeTileset({
      version: 20,
      detail,
      tiles: [{ pixels: new Uint8Array(detail.size * detail.size * detail.bytesPerPixel) }],
      residue: new Uint8Array(),
    });
    ok(encoded.ok);
    ok((await host.fs.writeProject(identity.projectId, PATH, encoded.value)).ok);
    await act(async () => { equal(await doc.checkExternal(), "reloaded"); });

    equal(doc.getSnapshot().tiles[0]?.width, 16);
    equal(amount.max, "16");
    equal(amount.value, "16");
  } finally {
    await act(() => handle?.dispose());
    el.remove();
  }
});

test("Tile Grabber selects cells in the real view and saves a reopened TST batch", async () => {
  const initial = exampleTileset();
  const host = createMemoryPlatformServices({
    project: { id: identity.projectId, name: "Tile Grabber UI test" },
    files: { [PATH]: initial },
  });
  const opened = createTilesetArtDocument(host.fs, identity, initial);
  ok(opened.ok);
  const doc = opened.document;
  const rgba = new Uint8Array(64 * 32 * 4);
  for (let y = 0; y < 32; y += 1) {
    for (let x = 0; x < 64; x += 1) {
      rgba.set(x < 32 ? [24, 68, 112, 255] : [184, 72, 16, 255], (y * 64 + x) * 4);
    }
  }
  const png = encodeScenePng({ w: 64, h: 32, rgba });
  let nextId = 0;
  const destination = createTileDestinationService({
    checkpoint: {
      fs: host.fs,
      projectId: identity.projectId,
      hash: async (bytes) => createHash("sha256").update(bytes).digest("hex"),
      newId: () => `grabber-${++nextId}`,
      time: () => "2026-12-01T00:00:00.000Z",
      guard: async () => null,
      consent: async () => true,
    },
    layout: { projectFolder: "" },
    source: doc,
  });
  const operations: Promise<unknown>[] = [];
  const requests: TileDestinationRequest[] = [];
  let releaseReview!: () => void;
  const reviewGate = new Promise<void>((resolve) => { releaseReview = resolve; });
  const tileDestination: TileDestinationService = (request) => {
    requests.push(request);
    const operation = request.action === "review-batch" && requests.length === 1
      ? reviewGate.then(() => destination(request))
      : destination(request);
    operations.push(operation);
    return operation;
  };
  const el = document.createElement("div");
  document.body.append(el);
  const restoreCanvas = installTestCanvas();
  let handle: ViewHandle | undefined;
  try {
    await act(() => {
      handle = mount(el, { nativeRegionBrushAuthoring: null,
        document: realViewDocument(doc, () => doc.save()),
        services: host,
        pickTileImage: async () => ({ ok: true, value: { name: "odd-sheet.png", bytes: png } }),
        tileDestination,
      });
    });
    const launch = el.querySelector<HTMLButtonElement>('[data-command="tilesetGrabber.open"]');
    ok(launch && !launch.disabled);
    await act(async () => { launch.click(); await Promise.resolve(); await Promise.resolve(); });
    ok(el.querySelector('canvas[role="grid"][aria-label^="Source image extraction grid;"]'));
    const tilePicker = el.querySelector<HTMLSelectElement>('select[aria-label="Tile"]');
    ok(tilePicker && tilePicker.options.length > 1);
    await act(() => {
      tilePicker.value = "1";
      tilePicker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const initialExtract = [...el.querySelectorAll("button")].find((button) => button.textContent === "Review extraction");
    ok(initialExtract && !initialExtract.disabled, "changing the selected editor tile does not stale an independent grabber draft");
    await act(async () => {
      const edited = await doc.apply({ type: "paint-tileset-pixels", tile: 0, changes: [{ x: 0, y: 0, rgba: [92, 101, 110, 255] }] });
      ok(edited.ok);
    });
    const reviewedRevision = doc.getSnapshot().revision;
    ok(reviewedRevision > 0, "the source edit advances the revision while the grabber draft stays open");
    const extract = [...el.querySelectorAll("button")].find((button) => button.textContent === "Review extraction");
    ok(extract);
    await act(() => extract.click());
    const filename = el.querySelector<HTMLInputElement>('input[name="tilesetFilename"]');
    ok(filename);
    await act(() => {
      filename.value = "grabbed.tst";
      filename.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const startSlot = el.querySelector<HTMLInputElement>('input[name="startSlot"]');
    ok(startSlot);
    await act(() => {
      startSlot.value = "1";
      startSlot.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const review = el.querySelector<HTMLButtonElement>('[data-command="tilesetBatchDestination.review"]');
    ok(review && !review.disabled);
    await act(async () => { review.click(); await Promise.resolve(); });
    const sheet = el.querySelector<HTMLButtonElement>('[data-command="tilesetSurface.openSheet"]');
    ok(sheet);
    await act(() => sheet.click());
    ok(el.querySelector('input[name="tilesetFilename"]'), "a pending destination review keeps its inspector on Tile");
    equal(el.querySelector('[aria-label="Tileset sheet"]'), null);
    await act(async () => { releaseReview(); await operations.at(-1); await new Promise<void>((resolve) => setImmediate(resolve)); });
    equal(requests[0]?.action, "review-batch");
    ok(requests[0]?.action === "review-batch" && requests[0].items.length === 2);
    equal(requests[0]?.sourceRevision, reviewedRevision);
    await act(async () => {
      const edited = await doc.apply({ type: "paint-tileset-pixels", tile: 0, changes: [{ x: 1, y: 0, rgba: [92, 101, 110, 255] }] });
      ok(edited.ok);
    });
    const currentRevision = doc.getSnapshot().revision;
    const staleReview = el.querySelector<HTMLButtonElement>('[data-command="tilesetBatchDestination.review"]');
    ok(staleReview?.disabled, "a revision change disables the stale destination review");
    const back = el.querySelector<HTMLButtonElement>('[data-command="tilesetBatchDestination.back"]');
    ok(back);
    await act(() => back.click());
    const retainedGrid = el.querySelector('canvas[role="grid"][aria-label^="Source image extraction grid;"]');
    ok(retainedGrid, "Back retains the extraction draft");
    const reviewAgain = [...el.querySelectorAll("button")].find((button) => button.textContent === "Review extraction");
    ok(reviewAgain);
    await act(() => reviewAgain.click());
    const filenameAgain = el.querySelector<HTMLInputElement>('input[name="tilesetFilename"]');
    const startSlotAgain = el.querySelector<HTMLInputElement>('input[name="startSlot"]');
    ok(filenameAgain && startSlotAgain);
    await act(() => {
      filenameAgain.value = "grabbed.tst";
      filenameAgain.dispatchEvent(new Event("input", { bubbles: true }));
      startSlotAgain.value = "1";
      startSlotAgain.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const reviewCurrent = el.querySelector<HTMLButtonElement>('[data-command="tilesetBatchDestination.review"]');
    ok(reviewCurrent && !reviewCurrent.disabled);
    await act(async () => { reviewCurrent.click(); await Promise.resolve(); await operations.at(-1); await new Promise<void>((resolve) => setImmediate(resolve)); });
    equal(requests.length, 2);
    equal(requests[1]?.action, "review-batch");
    equal(requests[1]?.sourceRevision, currentRevision);
    const save = el.querySelector<HTMLButtonElement>('[data-command="tilesetBatchDestination.save"]');
    ok(save && !save.disabled);
    await act(async () => { save.click(); await Promise.resolve(); await operations.at(-1); });
    equal(operations.length, 3);
    equal(requests.length, 3);
    equal(requests[2]?.action, "save-batch");
    const stored = await host.fs.read("Tiles/grabbed.tst");
    ok(stored.ok);
    const reopened = readTileset(stored.value);
    ok(reopened.ok);
    equal(reopened.value.tiles.length, 2);
    deepEqual(reopened.value.tiles[0]!.pixels.slice(0, 3), new Uint8Array([24, 68, 112]));
    deepEqual(reopened.value.tiles[1]!.pixels.slice(0, 3), new Uint8Array([184, 72, 16]));
    equal(el.querySelector('canvas[role="grid"]'), null);
    ok(el.textContent?.includes("Saved 2 tiles"));
  } finally {
    await act(() => handle?.dispose());
    el.remove();
    restoreCanvas();
  }
});
