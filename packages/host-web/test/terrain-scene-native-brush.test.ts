import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { equal, match, ok } from "node:assert/strict";
import { after, before, test, type TestContext } from "node:test";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { asTerrainSceneDocument, createDocumentIdentity, DOCUMENT_KINDS, projectLayoutOwnerForDocumentPath, type TerrainSceneDocument } from "@tk-reawakened/editor-model";
import { createBrowserSession } from "@tk-reawakened/editor-ui/browser-session";
import type { WebProject } from "../src/index.ts";

const textEncoder = new TextEncoder();
const utf8Encode = (value: string): Uint8Array => textEncoder.encode(value);

let mountWebTerrainScene: typeof import("../src/terrain-scene.ts").mountWebTerrainScene;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
  GlobalRegistrator.register();
  ({ act } = await import("preact/test-utils"));
  ({ mountWebTerrainScene } = await import("../src/terrain-scene.ts"));
});
after(async () => {
  const { GlobalRegistrator } = await import("@happy-dom/global-registrator");
  GlobalRegistrator.unregister();
});

function png(): Uint8Array {
  const rgba = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.set([40, 90, 140, 255], i);
  const crc = (bytes: Uint8Array): number => {
    let value = 0xffffffff;
    for (const byte of bytes) {
      value ^= byte;
      for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
    }
    return (value ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const result = Buffer.alloc(data.length + 12);
    result.writeUInt32BE(data.length, 0); result.write(type, 4, 4, "ascii"); result.set(data, 8);
    result.writeUInt32BE(crc(result.subarray(4, -4)), result.length - 4);
    return result;
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(32, 0); header.writeUInt32BE(32, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc(32 * 129);
  for (let y = 0; y < 32; y += 1) rows.set(rgba.subarray(y * 128, (y + 1) * 128), y * 129 + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array())]);
}

const scenePath = "Scenes/brush.tkrscn";
const tilesetPath = "Tiles/brush.tkrtst";
const image = png();
const imagePath = `.tkr-artwork-pixels/${createHash("sha256").update(image).digest("hex")}.png`;
const files: Record<string, Uint8Array> = {
  "game.gam": new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/main/main_minor4.gam", import.meta.url))),
  [scenePath]: utf8Encode("contract: scene\nversion: 1.0.0-pre.2\nname: Brush target\nprojection: 2d\nsize: {width: 4, height: 3}\nfloors: [{id: ground}]\nterrainRegions: []\n"),
  [tilesetPath]: utf8Encode(JSON.stringify({
    contract: "tileset", version: "1.0.0-pre.2", name: "Brush", expects: { projection: "2d", cellSize: [32, 32] },
    tiles: [{ tile: "Tiles/tile.tkrtle" }], outputBinding: { target: "Tiles/brush.tst", detail: 1, slots: [{ slot: 1, tile: "Tiles/tile.tkrtle" }] },
  })),
  "Tiles/tile.tkrtle": utf8Encode(JSON.stringify({
    contract: "tile", version: "1.0.0-pre.1", name: "Brush tile", projection: "2d", role: "floor",
    visual: { transparent: { mode: "alpha" }, sample: { source: "Art/sheet.tkrart", frame: "still", region: "crop" } },
  })),
  "Art/sheet.tkrart": utf8Encode(JSON.stringify({
    contract: "artwork-source", version: "1.0.0-pre.1", canvas: [32, 32],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }], regions: [{ id: "crop", name: "Crop" }],
    frames: [{ id: "still", name: "Still", durationMs: 100, cels: [{ layer: "ink", png: imagePath, offset: [0, 0] }], regions: [{ region: "crop", rect: [0, 0, 32, 32] }], recipe: null, overrides: [] }],
    retired: { layers: [], frames: [], regions: [] },
  })),
  [imagePath]: image,
};

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 12; turn += 1) await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); });
};
async function waitForDom(t: TestContext, ready: () => boolean): Promise<void> {
  while (!ready()) {
    t.signal.throwIfAborted();
    await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); });
  }
}
async function waitForObservedDom(t: TestContext, root: HTMLElement, ready: () => boolean): Promise<void> {
  if (ready()) return;
  await new Promise<void>((resolve, reject) => {
    let observer: MutationObserver;
    const cleanup = () => {
      observer.disconnect();
      t.signal.removeEventListener("abort", abort);
    };
    const check = () => {
      if (!ready()) return;
      cleanup();
      resolve();
    };
    const abort = () => {
      cleanup();
      reject(t.signal.reason);
    };
    observer = new MutationObserver(check);
    observer.observe(root, { childList: true, subtree: true });
    t.signal.addEventListener("abort", abort, { once: true });
    check();
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

test("web host reuses a prepared brush across accepted stamps and Undo, checking each current revision", { timeout: 2_000 }, async (t) => {
  const host = createMemoryPlatformServices({ files });
  const identity = createDocumentIdentity("memory-project", scenePath);
  const createSceneDocument = DOCUMENT_KINDS.find((kind) => kind.id === "terrain-scene")?.create;
  if (createSceneDocument === undefined) throw new Error("terrain-scene document kind is unavailable");
  const opened = createSceneDocument(host.fs, identity, files[scenePath]!);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const sceneDocument = asTerrainSceneDocument(opened.document);
  const session = createBrowserSession();
  let prepareTokens = 0;
  t.mock.method(globalThis.crypto, "randomUUID", () => `prepared-${++prepareTokens}`);
  const project = {
    services: host,
    project: { id: "memory-project" },
    sessionCopy: false,
    workspace: { documents: () => [], pendingEdits: () => ({ busy: () => false, holdsDraft: () => false }) },
    browserSession: session,
    browserSessionForGame: () => session,
    codeEditor: null,
    setRunPresenter: () => undefined,
    deactivate: () => undefined,
  } as unknown as WebProject;
  const container = globalThis.document.createElement("div");
  globalThis.document.body.append(container);
  const mainPath = "game.gam";
  const mounted = mountWebTerrainScene(container, project, sceneDocument, mainPath, "", { mainPath, layout: { projectFolder: "" } }, async () => ({ mainPath, layout: { projectFolder: "" } }));
  t.after(() => { mounted.dispose(); container.remove(); });
  await waitForDom(t, () => container.querySelector('[aria-label="Native region brush"] select') !== null);
  const chooser = container.querySelector<HTMLSelectElement>('[aria-label="Native region brush"] select');
  ok(chooser !== null, "native tileset inventory loaded");
  await act(() => { chooser.value = tilesetPath; chooser.dispatchEvent(new Event("change", { bubbles: true })); });
  await waitForDom(t, () => (container.textContent ?? "").includes("Prepared 1 × 1 native region brush"));
  equal(prepareTokens, 1, `one selection prepared the brush once: ${container.textContent}`);
  const tool = container.querySelector<HTMLInputElement>('[data-tkr-tool="native-brush"]')!;
  const stampButton = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.trim() === "Stamp brush")!;
  const cell = (): HTMLButtonElement => container.querySelector<HTMLButtonElement>('[aria-label^="Cell 0, 0:"]')!;
  const cellAt = (column: number, row: number): HTMLButtonElement => container.querySelector<HTMLButtonElement>(`[aria-label^="Cell ${column}, ${row}:"]`)!;
  const acceptStamp = async (): Promise<void> => {
    const applied = deferred<void>();
    const unsubscribe = sceneDocument.subscribe(() => {
      if (sceneDocument.getSnapshot().scene.tileOverrides?.length === 1) applied.resolve();
    });
    try {
      await act(() => stampButton.click());
      await applied.promise;
      await waitForDom(t, () => (container.textContent ?? "").includes("Native region brush stamped."));
    } finally {
      unsubscribe();
    }
  };
  await act(() => tool.click());
  await act(() => cell().click());
  await acceptStamp();
  equal(sceneDocument.getSnapshot().scene.tileOverrides?.length, 1, `first stamp was accepted: ${container.textContent}`);
  equal(prepareTokens, 1);

  ok(sceneDocument.undo().ok, "Undo of the first stamp was accepted");
  await settle();
  equal(sceneDocument.getSnapshot().scene.tileOverrides?.length ?? 0, 0);
  await act(() => cell().click());
  await acceptStamp();
  equal(sceneDocument.getSnapshot().scene.tileOverrides?.length, 1, "the same prepared brush stamps after Undo at the new document revision");
  match(container.textContent ?? "", /Native region brush stamped\./, "the stamp's own revision receipt remains visible");
  equal(prepareTokens, 1, "accepted stamps and Undo do not prepare or decode the brush again");
  const readGate = deferred<void>();
  const readStarted = deferred<void>();
  const fs = host.fs as unknown as { readProjectBounded: typeof host.fs.readProjectBounded };
  const readProjectBounded = fs.readProjectBounded.bind(host.fs);
  let blockNextRead = true;
  fs.readProjectBounded = async (...args) => {
    if (blockNextRead) {
      blockNextRead = false;
      readStarted.resolve();
      await readGate.promise;
    }
    return readProjectBounded(...args);
  };
  await act(() => cellAt(2, 0).click());
  await act(() => stampButton.click());
  await readStarted.promise;
  await act(() => {
    const edited = sceneDocument.apply({
      type: "stamp-native-region-brush",
      floor: "ground",
      x: 3,
      y: 2,
      width: 1,
      height: 1,
      cells: [{ x: 0, y: 0, tilePath: "Tiles/intervening.tkrtle" }],
    }, { expectedRevision: sceneDocument.editRevision });
    ok(edited.ok, "a real terrain-scene document edit advances the revision");
  });
  match(container.textContent ?? "", /Stamp cancelled because the scene changed\./, "the real document edit synchronously settles the pending stamp");
  ok(sceneDocument.undo().ok, "Undo of the intervening edit is accepted");
  match(container.textContent ?? "", /Stamp cancelled because the scene changed\./, "Undo is a document revision and leaves the cancellation settled");
  equal(prepareTokens, 1, "edit and Undo during validation do not prepare again");
  readGate.resolve();
  await settle();
  equal(sceneDocument.getSnapshot().scene.tileOverrides?.length, 1, "the empty-cell edit is undone and the stale stamp is not applied");
  ok(!(container.textContent ?? "").includes("while validating"), "a late refusal cannot replace the cancellation status");
});
test("a loose web scene has no operational native brush port", { timeout: 2_000 }, async (t) => {
  const looseFiles = { ...files };
  delete looseFiles["game.gam"];
  const host = createMemoryPlatformServices({ files: looseFiles });
  const identity = createDocumentIdentity("memory-project", scenePath);
  const createSceneDocument = DOCUMENT_KINDS.find((kind) => kind.id === "terrain-scene")?.create;
  if (createSceneDocument === undefined) throw new Error("terrain-scene document kind is unavailable");
  const opened = createSceneDocument(host.fs, identity, files[scenePath]!);
  if (!opened.ok) throw new Error(JSON.stringify(opened.error));
  const project = {
    services: host,
    project: { id: "memory-project" },
    sessionCopy: false,
    workspace: { documents: () => [], pendingEdits: () => ({ busy: () => false, holdsDraft: () => false }) },
    browserSession: createBrowserSession(),
    browserSessionForGame: () => createBrowserSession(),
    codeEditor: null,
    setRunPresenter: () => undefined,
    deactivate: () => undefined,
  } as unknown as WebProject;
  const container = globalThis.document.createElement("div");
  globalThis.document.body.append(container);
  const { declaredProjectLayouts } = await import("../src/workbench.ts");
  const resolveOwner = async (path: string) =>
    projectLayoutOwnerForDocumentPath(path, await declaredProjectLayouts(project, null, "declared"));
  const owner = await resolveOwner(scenePath);
  equal(owner, null, "the real workbench resolver finds no declared game");
  const mounted = mountWebTerrainScene(container, project, asTerrainSceneDocument(opened.document), null, "", owner, resolveOwner);
  t.after(() => { mounted.dispose(); container.remove(); });
  await waitForObservedDom(t, container, () => container.querySelector('[aria-label="Scene terrain editor"] [data-tkr-tool="empty"]') !== null);
  ok(container.querySelector('[aria-label="Native region brush"] select') === null, "native brush chooser is absent without an operational port");
  ok(container.querySelector('[data-tkr-tool="empty"]'), "ordinary terrain tools remain available without a game owner");
  const preview = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Preview build");
  ok(preview);
  equal(preview.disabled, false, "ordinary scene preview remains available");
});
