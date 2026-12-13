import { deepEqual, equal, match, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { utf8Encode } from "@tk-reawakened/core";
import type { ReadSignal } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createDocumentIdentity } from "../src/identity.ts";
import { openArtworkSourceDocument, type ArtworkSourceDocument } from "../src/artwork-source-document.ts";
import { createArtworkPixelAuthoring } from "../src/artwork-source-pixel-authoring.ts";
import { attachArtworkPixelPreparation, artworkPixelPreparationUsage } from "../src/artwork-source-pixel-preparation.ts";
import { ARTWORK_PIXEL_SPAN_BYTES, rasterFromDecoded } from "../src/artwork-source-pixel-raster.ts";
import type { ArtworkPixelAuthoring, ArtworkPixelEffect, ArtworkPixelFs, ArtworkPixelTarget } from "../src/artwork-source-pixel-types.ts";

const PATH = "Art/pixels.tkrart";
const TARGET = { frameId: "still", layerId: "ink" };
const SIGNAL: ReadSignal = { aborted: false, addEventListener() {}, removeEventListener() {} };
const FULL = { kind: "rectangle" as const, rect: [0, 0, 4, 2] as const };
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
function png(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const value = Buffer.alloc(data.length + 12);
    value.writeUInt32BE(data.length, 0); value.write(type, 4, 4, "ascii"); value.set(data, 8);
    value.writeUInt32BE(crc32(value.subarray(4, -4)), value.length - 4);
    return value;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array())]);
}
const payloadPath = (bytes: Uint8Array): string => `.tkr-artwork-pixels/${createHash("sha256").update(bytes).digest("hex")}.png`;
type Cel = { readonly layer: string; readonly png: string; readonly offset: readonly [number, number] };
function source(cels: readonly Cel[] = [], canvas: readonly [number, number] = [4, 2], otherFramePayload: string | null = null): string {
  const frames = [{ id: "still", name: "Still", durationMs: 100, cels, regions: [], recipe: null, overrides: [] }];
  if (otherFramePayload !== null) frames.push({ id: "elsewhere", name: "Elsewhere", durationMs: 100, cels: [{ layer: "source", png: otherFramePayload, offset: [0, 0] }], regions: [], recipe: null, overrides: [] });
  return JSON.stringify({
    contract: "artwork-source", version: "1.0.0-pre.1", canvas,
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }, { id: "source", name: "Source", visible: false, opacity: 255 }],
    regions: [], frames, retired: { layers: [], frames: [], regions: [] },
  });
}
async function fixture(text = source(), files: Readonly<Record<string, Uint8Array>> = {}) {
  const host = createMemoryPlatformServices({ files: { ...files, [PATH]: utf8Encode(text) } });
  const opened = await openArtworkSourceDocument(host.fs, createDocumentIdentity("memory-project", PATH));
  ok(opened.ok, JSON.stringify(opened));
  return { host, document: opened.document };
}
async function basis(port: ArtworkPixelAuthoring, document: ArtworkSourceDocument, target: ArtworkPixelTarget = TARGET) {
  const result = await port.preview({ revision: document.editRevision, ...target, projection: "cel" }, SIGNAL);
  ok(result.ok, JSON.stringify(result));
  ok(result.basis !== null);
  return { picture: result.picture, basis: result.basis };
}
async function paint(port: ArtworkPixelAuthoring, document: ArtworkSourceDocument, point: readonly [number, number] = [0, 0]) {
  const preview = await basis(port, document);
  const result = await port.apply({ basis: preview.basis, target: TARGET, scope: FULL,
    operation: { type: "stroke", tool: "pencil", points: [point], rgba: [10, 20, 30, 255] } }, SIGNAL);
  ok(result.ok, JSON.stringify(result));
  return result;
}
async function sample(port: ArtworkPixelAuthoring, document: ArtworkSourceDocument, point: readonly [number, number], target: ArtworkPixelTarget = TARGET) {
  const preview = await basis(port, document, target);
  const result = await port.sample({ basis: preview.basis, target, point }, SIGNAL);
  ok(result.ok, JSON.stringify(result));
  return result.rgba;
}
function gate(fs: ArtworkPixelFs, readPath: string | null) {
  const entered = deferred();
  const release = deferred();
  let armed = false;
  const hold = async (): Promise<void> => {
    armed = false;
    entered.resolve();
    await release.promise;
  };
  return {
    entered: entered.promise, release: release.resolve, arm() { armed = true; },
    fs: {
      listProject: async (...args: Parameters<ArtworkPixelFs["listProject"]>) => {
        if (armed && readPath === null) await hold();
        return fs.listProject(...args);
      },
      readProjectBounded: async (...args: Parameters<ArtworkPixelFs["readProjectBounded"]>) => {
        if (armed && args[1] === readPath) await hold();
        return fs.readProjectBounded(...args);
      },
    } satisfies ArtworkPixelFs,
  };
}

test("native pixels survive a second view, remount, metadata, growth and Undo/Redo without unrelated-frame I/O", async (t) => {
  const { host, document } = await fixture(source([], [4, 2], `.tkr-artwork-pixels/${"0".repeat(64)}.png`));
  const noIo: ArtworkPixelFs = {
    listProject: async () => { throw new Error("An input-free selected frame must not list files."); },
    readProjectBounded: async () => { throw new Error("An input-free selected frame must not read files."); },
  };
  const first = createArtworkPixelAuthoring(document, { fs: noIo });
  const second = createArtworkPixelAuthoring(document, { fs: noIo });
  t.after(() => { first.dispose(); second.dispose(); });
  const oldBasis = await basis(second, document);
  oldBasis.picture.rgba.fill(255);
  deepEqual(await second.sample({ basis: oldBasis.basis, target: TARGET, point: [1, 1] }, SIGNAL), { ok: true, rgba: [0, 0, 0, 0] });
  const painted = await paint(first, document, [1, 1]);
  equal((await second.sample({ basis: oldBasis.basis, target: TARGET, point: [1, 1] }, SIGNAL)).ok, false);
  deepEqual(await sample(second, document, [1, 1]), [10, 20, 30, 255]);
  first.dispose();
  const remounted = createArtworkPixelAuthoring(document, { fs: noIo });
  t.after(() => remounted.dispose());
  const composite = await remounted.preview({ revision: document.editRevision, ...TARGET, projection: "composite" }, SIGNAL);
  ok(composite.ok, JSON.stringify(composite));
  deepEqual([...composite.picture.rgba.subarray((1 * 4 + 1) * 4, (1 * 4 + 2) * 4)], [10, 20, 30, 255]);
  const grown = document.apply({ type: "grow-artwork-source-canvas", previousCanvas: [4, 2], canvas: [5, 3] });
  ok(grown.ok);
  const renamed = document.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "still", property: "name", value: "Renamed" });
  ok(renamed.ok);
  deepEqual(await sample(remounted, document, [1, 1]), [10, 20, 30, 255]);
  deepEqual(await sample(remounted, document, [4, 2]), [0, 0, 0, 0]);
  ok(document.undo(renamed.editId).ok);
  ok(document.undo(grown.editId).ok);
  ok(document.undo(painted.editId).ok);
  deepEqual(await sample(second, document, [1, 1]), [0, 0, 0, 0]);
  ok(document.redo(painted.editId).ok);
  deepEqual(await sample(remounted, document, [1, 1]), [10, 20, 30, 255]);
  const closurePort = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => closurePort.dispose());
  const beforeClosure = document.editRevision;
  const layer = await closurePort.addLayer({ revision: beforeClosure, layerId: "new-layer", name: "New layer" }, SIGNAL);
  ok(!layer.ok);
  const effectBasis = await basis(closurePort, document);
  const effect = await closurePort.prepareEffect({ basis: effectBasis.basis, target: TARGET, scope: FULL,
    effect: { kind: "shade", red: 1, green: 0, blue: 0 }, projection: "composite", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
  equal(effect.ok, false);
  equal(document.editRevision, beforeClosure);
  equal(document.getSnapshot().artwork.layers.some((item) => item.id === "new-layer" || item.id === "original"), false);
  deepEqual(await sample(remounted, document, [1, 1]), [10, 20, 30, 255]);
  deepEqual(host.bytesOf(PATH), utf8Encode(source([], [4, 2], `.tkr-artwork-pixels/${"0".repeat(64)}.png`)));
});

test("recipe draft preview composes accepted unsaved pixel cels against the draft source", async (t) => {
  const tile = png(1, 1, Uint8Array.of(90, 80, 70, 255));
  const { host, document } = await fixture(source(), { "Art/tile.png": tile });
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  await paint(port, document, [0, 0]);
  const recipe = JSON.stringify({
    inputs: [{ sample: { file: "Art/tile.png", rect: [0, 0, 1, 1] }, offset: [1, 0], transform: { flipX: false, quarterTurns: 0 }, recolour: null }],
  });
  const draftText = document.getSnapshot().sourceText
    .replace('"version":"1.0.0-pre.1"', '"version":"1.0.0-pre.2"')
    .replace('"recipe":null', `"recipe":${recipe}`);
  const preview = await port.preview({
    revision: document.editRevision, frameId: "still", layerId: null, projection: "composite", sourceText: draftText,
  }, SIGNAL);
  ok(preview.ok, JSON.stringify(preview));
  deepEqual([...preview.picture.rgba.slice(0, 4)], [10, 20, 30, 255]);
  deepEqual([...preview.picture.rgba.slice(4, 8)], [90, 80, 70, 255]);
  equal(document.getSnapshot().sourceText.includes('"version":"1.0.0-pre.1"'), true);
});

function invalidPng(): Uint8Array {
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const value = Buffer.alloc(data.length + 12);
    value.writeUInt32BE(data.length, 0); value.write(type, 4, 4, "ascii"); value.set(data, 8);
    value.writeUInt32BE(crc32(value.subarray(4, -4)), value.length - 4);
    return value;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", Uint8Array.of(0xff, 0xfe)), chunk("IEND", new Uint8Array())]);
}

test("New Paint Layer is one successful history edit that keeps manifest-only save open", async (t) => {
  const { host, document } = await fixture();
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  const before = document.getSnapshot().edits.length;
  const added = await port.addLayer({ revision: document.editRevision, layerId: "paint-two", name: "Paint two" }, SIGNAL);
  ok(added.ok, JSON.stringify(added));
  equal(document.getSnapshot().edits.length, before + 1);
  const layer = document.getSnapshot().artwork.layers.find((item) => item.id === "paint-two");
  ok(layer !== undefined);
  equal(layer.visible, true);
  equal(layer.opacity, 255);
  deepEqual(await sample(port, document, [0, 0], { frameId: "still", layerId: "paint-two" }), [0, 0, 0, 0]);
  ok(document.undo(added.editId).ok);
  equal(document.getSnapshot().artwork.layers.some((item) => item.id === "paint-two"), false);
  equal(document.getSnapshot().edits.length, before);
  ok(document.redo(added.editId).ok);
  equal(document.getSnapshot().artwork.layers.find((item) => item.id === "paint-two")?.id, "paint-two");
  const saved = await document.save();
  ok(saved.ok, JSON.stringify(saved));
  equal(new TextDecoder().decode(host.bytesOf(PATH)).includes("paint-two"), true);
});

test("a nonempty effect original keeps its exact pixels and the same history identity through Undo and Redo", async (t) => {
  const { host, document } = await fixture();
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  ok((await paint(port, document, [1, 1])).ok);
  const preview = await basis(port, document);
  const prepared = await port.prepareEffect({ basis: preview.basis, target: TARGET, scope: FULL,
    effect: { kind: "shade", red: 1, green: 0, blue: 0 }, projection: "cel", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
  ok(prepared.ok, JSON.stringify(prepared));
  ok(prepared.handle !== null);
  deepEqual([...prepared.picture.rgba.subarray((1 * 4 + 1) * 4, (1 * 4 + 2) * 4)], [11, 20, 30, 255], "cel projection shows the staged effect");
  const beforeApply = document.getSnapshot().edits.length;
  const applied = await port.applyEffect(prepared.handle, SIGNAL);
  ok(applied.ok, JSON.stringify(applied));
  equal(document.getSnapshot().edits.length, beforeApply + 1, "the effect and its hidden original are one edit");
  const hidden = document.getSnapshot().artwork.layers.find((item) => item.id === "original");
  ok(hidden !== undefined);
  equal(hidden.visible, false);
  deepEqual(await sample(port, document, [1, 1], { frameId: "still", layerId: "original" }), [10, 20, 30, 255]);
  deepEqual(await sample(port, document, [1, 1]), [11, 20, 30, 255]);
  const backupBasis = await basis(port, document, { frameId: "still", layerId: "original" });
  const editable = await port.apply({ basis: backupBasis.basis, target: { frameId: "still", layerId: "original" }, scope: FULL,
    operation: { type: "stroke", tool: "pencil", points: [[0, 0]], rgba: [1, 2, 3, 255] } }, SIGNAL);
  ok(editable.ok, JSON.stringify(editable));
  ok(document.undo(editable.editId).ok);
  deepEqual(await sample(port, document, [1, 1], { frameId: "still", layerId: "original" }), [10, 20, 30, 255]);
  ok(document.undo(applied.editId).ok);
  equal(document.getSnapshot().artwork.layers.some((item) => item.id === "original"), false);
  ok(document.redo(applied.editId).ok);
  equal(document.getSnapshot().artwork.layers.find((item) => item.id === "original")?.id, "original");
  deepEqual(await sample(port, document, [1, 1], { frameId: "still", layerId: "original" }), [10, 20, 30, 255]);
});

test("effect previews follow Cel and Composite projections for a hidden selected layer", async (t) => {
  const image = png(1, 1, Uint8Array.of(200, 30, 20, 255));
  const path = payloadPath(image);
  const { host, document } = await fixture(source([{ layer: "source", png: path, offset: [0, 0] }]), { [path]: image });
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  const hiddenTarget = { frameId: "still", layerId: "source" };
  const preview = await basis(port, document, hiddenTarget);
  const cel = await port.prepareEffect({ basis: preview.basis, target: hiddenTarget, scope: { kind: "rectangle", rect: [0, 0, 1, 1] },
    effect: { kind: "grayscale" }, projection: "cel", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
  ok(cel.ok, JSON.stringify(cel));
  deepEqual([...cel.picture.rgba.subarray(0, 4)], [80, 80, 80, 255], "Cel projection shows the staged hidden cel");
  const composite = await port.prepareEffect({ basis: preview.basis, target: hiddenTarget, scope: { kind: "rectangle", rect: [0, 0, 1, 1] },
    effect: { kind: "grayscale" }, projection: "composite", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
  ok(composite.ok, JSON.stringify(composite));
  deepEqual([...composite.picture.rgba.subarray(0, 4)], [0, 0, 0, 0], "Composite projection still omits the hidden layer");
});

test("Overlay accepts one source rectangle for sparse destination cells and refuses a cell-list source", async (t) => {
  const image = png(1, 1, Uint8Array.of(200, 30, 20, 255));
  const path = payloadPath(image);
  const { host, document } = await fixture(source([{ layer: "source", png: path, offset: [0, 0] }]), { [path]: image });
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  const preview = await basis(port, document);
  const destination = { kind: "cells" as const, rects: [[0, 0, 1, 1], [2, 0, 1, 1]] as const };
  const prepared = await port.prepareEffect({ basis: preview.basis, target: TARGET, scope: destination,
    effect: { kind: "overlay", opacity: 100, source: { target: { frameId: "still", layerId: "source" }, scope: { kind: "rectangle", rect: [0, 0, 1, 1] } } },
    projection: "composite", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
  ok(prepared.ok, JSON.stringify(prepared));
  ok(prepared.handle !== null);
  const applied = await port.applyEffect(prepared.handle, SIGNAL);
  ok(applied.ok, JSON.stringify(applied));
  deepEqual(await sample(port, document, [0, 0]), [200, 30, 20, 255]);
  deepEqual(await sample(port, document, [2, 0]), [200, 30, 20, 255]);
  deepEqual(await sample(port, document, [1, 0]), [0, 0, 0, 0], "the untouched hole between destination cells is not widened");
  const refused = await port.prepareEffect({ basis: (await basis(port, document)).basis, target: TARGET, scope: destination,
    effect: { kind: "overlay", opacity: 100, source: { target: { frameId: "still", layerId: "source" }, scope: { kind: "cells", rects: [[0, 0, 1, 1], [2, 0, 1, 1]] } } },
    projection: "composite", backupLayerId: "other", backupLayerName: "Other" }, SIGNAL);
  equal(refused.ok, false);
  match(refused.message, /source rectangle/);
  const revision = document.editRevision;
  for (const malformedScope of [undefined, null, "rectangle", {}]) {
    const invalidEffect = { kind: "overlay", opacity: 100, source: {
      target: { frameId: "still", layerId: "source" }, scope: malformedScope,
    } } as unknown as ArtworkPixelEffect;
    const invalid = await port.prepareEffect({ basis: (await basis(port, document)).basis, target: TARGET, scope: destination,
      effect: invalidEffect, projection: "composite", backupLayerId: "invalid", backupLayerName: "Invalid" }, SIGNAL);
    equal(invalid.ok, false);
    match(invalid.message, /source rectangle/);
    equal(document.editRevision, revision);
  }
  deepEqual(await sample(port, document, [0, 0]), [200, 30, 20, 255]);
  deepEqual(await sample(port, document, [2, 0]), [200, 30, 20, 255]);
});

test("pending edits in another frame of the same source feed recipe previews and Undo", async (t) => {
  const text = JSON.stringify({
    contract: "artwork-source", version: "1.0.0-pre.1", canvas: [2, 1],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: [{ id: "bank", name: "Bank" }],
    frames: [
      { id: "a", name: "A", durationMs: 100, cels: [], regions: [{ region: "bank", rect: [0, 0, 1, 1] }], recipe: null, overrides: [] },
      { id: "b", name: "B", durationMs: 100, cels: [], regions: [], recipe: { inputs: [{ sample: { source: PATH, frame: "a", region: "bank" }, offset: [0, 0] }] }, overrides: [] },
    ],
    retired: { layers: [], frames: [], regions: [] },
  });
  const { host, document } = await fixture(text);
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  const targetA = { frameId: "a", layerId: "ink" };
  const preview = await basis(port, document, targetA);
  const painted = await port.apply({ basis: preview.basis, target: targetA, scope: { kind: "rectangle", rect: [0, 0, 1, 1] },
    operation: { type: "stroke", tool: "pencil", points: [[0, 0]], rgba: [10, 20, 30, 255] } }, SIGNAL);
  ok(painted.ok, JSON.stringify(painted));
  const showB = async () => {
    const result = await port.preview({ revision: document.editRevision, frameId: "b", layerId: null, projection: "composite" }, SIGNAL);
    ok(result.ok, JSON.stringify(result));
    return [...result.picture.rgba.subarray(0, 4)];
  };
  deepEqual(await showB(), [10, 20, 30, 255], "frame B samples frame A's accepted pending pixel");
  ok(document.undo(painted.editId).ok);
  deepEqual(await showB(), [0, 0, 0, 0]);
  ok(document.redo(painted.editId).ok);
  deepEqual(await showB(), [10, 20, 30, 255]);
});

test("layer and effect acceptance decode the complete managed closure and leave no partial edit", async (t) => {
  const good = png(1, 1, Uint8Array.of(5, 6, 7, 255));
  const bad = invalidPng();
  const goodPath = payloadPath(good);
  const badPath = payloadPath(bad);
  const { host, document } = await fixture(source([{ layer: "ink", png: goodPath, offset: [0, 0] }], [4, 2], badPath), { [goodPath]: good, [badPath]: bad });
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  const revision = document.editRevision;
  const layer = await port.addLayer({ revision, layerId: "new-layer", name: "New layer" }, SIGNAL);
  ok(!layer.ok);
  match(layer.rejection.message, /decode|cannot be decoded|invalid/i);
  equal(document.editRevision, revision);
  equal(document.getSnapshot().artwork.layers.some((item) => item.id === "new-layer"), false);
  const preview = await basis(port, document);
  const effect = await port.prepareEffect({ basis: preview.basis, target: TARGET, scope: FULL,
    effect: { kind: "shade", red: 1, green: 0, blue: 0 }, projection: "composite", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
  equal(effect.ok, false);
  if (!effect.ok) match(effect.message, /decode|cannot be decoded|invalid/i);
  equal(document.editRevision, revision);
  equal(document.getSnapshot().artwork.layers.some((item) => item.id === "original"), false);
});

test("read-only projections cannot invalidate concurrent editing previews, bases or prepared effects", async (t) => {
  const { host, document } = await fixture();
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  const readOnly = () => port.preview({ revision: document.editRevision, frameId: TARGET.frameId, layerId: null, projection: "composite" }, SIGNAL);
  const [editable, projection] = await Promise.all([basis(port, document), readOnly()]);
  ok(projection.ok, JSON.stringify(projection));
  const painted = await port.apply({ basis: editable.basis, target: TARGET, scope: FULL,
    operation: { type: "stroke", tool: "pencil", points: [[0, 0]], rgba: [10, 20, 30, 255] } }, SIGNAL);
  ok(painted.ok, JSON.stringify(painted));
  const next = await basis(port, document);
  const effect = await port.prepareEffect({ basis: next.basis, target: TARGET, scope: FULL,
    effect: { kind: "shade", red: 1, green: 0, blue: 0 }, projection: "composite", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
  ok(effect.ok, JSON.stringify(effect));
  ok(effect.handle !== null);
  const queuedProjection = readOnly();
  const accepted = await port.applyEffect(effect.handle, SIGNAL);
  ok(accepted.ok, JSON.stringify(accepted));
  equal((await queuedProjection).ok, false, "The queued projection observes its now-stale revision after the effect releases its lease.");
  deepEqual(await sample(port, document, [0, 0]), [11, 20, 30, 255]);
});

test("empty scope, no-op and nonsquare cut refusals preserve the native redo branch", async (t) => {
  const { host, document } = await fixture();
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  let preview = await basis(port, document);
  const clear = await port.apply({ basis: preview.basis, target: TARGET, scope: FULL, operation: { type: "clear" } }, SIGNAL);
  ok(!clear.ok && clear.rejection.unchanged === true);
  const painted = await paint(port, document);
  ok(document.undo(painted.editId).ok);
  preview = await basis(port, document);
  const revision = document.editRevision;
  const empty = await port.apply({ basis: preview.basis, target: TARGET, scope: { kind: "cells", rects: [] }, operation: { type: "fill", seed: [0, 0], rgba: [1, 2, 3, 255] } }, SIGNAL);
  equal(empty.ok, false);
  const nonsquare = await port.apply({ basis: preview.basis, target: TARGET, scope: { kind: "rectangle", rect: [0, 0, 3, 1] }, operation: { type: "transform", operation: { type: "transform", transform: "cut-upper-left" } } }, SIGNAL);
  equal(nonsquare.ok, false);
  equal(document.editRevision, revision);
  ok(document.redo(painted.editId).ok);
  deepEqual(await sample(port, document, [0, 0]), [10, 20, 30, 255]);
});

test("a borrowed effect capture stays charged through Revert and disposal until held I/O settles", { timeout: 1000 }, async (t) => {
  const { host, document } = await fixture();
  const held = gate(host.fs, null);
  const first = createArtworkPixelAuthoring(document, { fs: held.fs });
  const second = createArtworkPixelAuthoring(document, { fs: held.fs });
  t.after(() => { held.release(); first.dispose(); second.dispose(); });
  await paint(first, document);
  const preview = await basis(first, document);
  held.arm();
  const preparing = first.prepareEffect({ basis: preview.basis, target: TARGET, scope: FULL,
    effect: { kind: "shade", red: 1, green: 0, blue: 0 }, projection: "composite", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
  await Promise.race([held.entered, preparing.then(result => { throw new Error(`Effect settled before the I/O gate: ${JSON.stringify(result)}`); })]);
  equal(artworkPixelPreparationUsage(document).active, true);
  equal(artworkPixelPreparationUsage(document).borrowedBytes, ARTWORK_PIXEL_SPAN_BYTES);
  ok((await document.revert()).ok);
  equal(artworkPixelPreparationUsage(document).cachedBytes, 0);
  first.dispose();
  equal(artworkPixelPreparationUsage(document).borrowedBytes, ARTWORK_PIXEL_SPAN_BYTES);
  const blocked = await second.addLayer({ revision: document.editRevision, layerId: "other", name: "Other" }, SIGNAL);
  ok(!blocked.ok);
  match(blocked.rejection.message, /busy/);
  held.release();
  equal((await preparing).ok, false);
  equal(artworkPixelPreparationUsage(document).active, false);
  equal(artworkPixelPreparationUsage(document).borrowedBytes, 0);
  deepEqual(await sample(second, document, [0, 0]), [0, 0, 0, 0]);
});

test("effect input capture precedes awaited overlay I/O and public preview pixels cannot alter Apply", { timeout: 1000 }, async (t) => {
  const image = png(1, 1, Uint8Array.of(200, 30, 20, 255));
  const path = payloadPath(image);
  const { host, document } = await fixture(source([{ layer: "source", png: path, offset: [0, 0] }]), { [path]: image });
  const held = gate(host.fs, path);
  const port = createArtworkPixelAuthoring(document, { fs: held.fs });
  t.after(() => { held.release(); port.dispose(); });
  const preview = await basis(port, document);
  const target = { ...TARGET };
  const rect: [number, number, number, number] = [0, 0, 1, 1];
  const sourceRect: [number, number, number, number] = [0, 0, 1, 1];
  const effect = { kind: "overlay" as const, opacity: 100, source: { target: { frameId: "still", layerId: "source" }, scope: { kind: "rectangle" as const, rect: sourceRect } } };
  held.arm();
  const preparing = port.prepareEffect({ basis: preview.basis, target, scope: { kind: "rectangle", rect }, effect, projection: "composite", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
  await held.entered;
  effect.opacity = 0;
  effect.source.target.layerId = "ink";
  sourceRect[2] = 2;
  rect[2] = 2;
  target.layerId = "source";
  held.release();
  const prepared = await preparing;
  ok(prepared.ok, JSON.stringify(prepared));
  ok(prepared.handle !== null);
  equal(document.getSnapshot().artwork.layers.some((layer) => layer.id === "original"), false);
  prepared.picture.rgba.fill(0);
  const applied = await port.applyEffect(prepared.handle, SIGNAL);
  ok(applied.ok, JSON.stringify(applied));
  deepEqual(await sample(port, document, [0, 0]), [200, 30, 20, 255]);
  deepEqual(await sample(port, document, [0, 0], { frameId: "still", layerId: "original" }), [0, 0, 0, 0]);
  equal(document.getSnapshot().artwork.layers.find((layer) => layer.id === "original")?.visible, false);
  ok(document.undo(applied.editId).ok);
  equal(document.getSnapshot().artwork.layers.some((layer) => layer.id === "original"), false);
  deepEqual(await sample(port, document, [0, 0]), [0, 0, 0, 0]);
});

test("cancelled and edit-then-Undo effect handles never create a hidden original", async (t) => {
  const { host, document } = await fixture();
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  await paint(port, document);
  const prepare = async () => {
    const preview = await basis(port, document);
    const result = await port.prepareEffect({ basis: preview.basis, target: TARGET, scope: FULL,
      effect: { kind: "shade", red: 1, green: 0, blue: 0 }, projection: "composite", backupLayerId: "original", backupLayerName: "Original" }, SIGNAL);
    ok(result.ok, JSON.stringify(result));
    ok(result.handle !== null);
    return result.handle;
  };
  const cancelled = await prepare();
  equal(artworkPixelPreparationUsage(document).active, true);
  port.cancelEffect(cancelled);
  equal(artworkPixelPreparationUsage(document).active, false);
  equal((await port.applyEffect(cancelled, SIGNAL)).ok, false);
  const stale = await prepare();
  const metadata = document.apply({ type: "set-artwork-source-property", collection: "layers", recordId: "ink", property: "name", value: "Other name" });
  ok(metadata.ok);
  ok(document.undo(metadata.editId).ok);
  equal((await port.applyEffect(stale, SIGNAL)).ok, false);
  equal(artworkPixelPreparationUsage(document).active, false);
  equal(document.getSnapshot().artwork.layers.some((layer) => layer.id === "original"), false);
  deepEqual(await sample(port, document, [0, 0]), [10, 20, 30, 255]);
});

test("native 3-by-1 rotation stages one edit, clears source-only alpha, and keeps hidden RGB", async (t) => {
  const image = png(3, 1, Uint8Array.of(1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255));
  const path = payloadPath(image);
  const { host, document } = await fixture(source([{ layer: "ink", png: path, offset: [0, 0] }], [3, 3]), { [path]: image });
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  const preview = await basis(port, document);
  const rotated = await port.apply({ basis: preview.basis, target: TARGET, scope: { kind: "rectangle", rect: [0, 0, 3, 1] },
    operation: { type: "transform", operation: { type: "transform", transform: "rotate-90-clockwise" } } }, SIGNAL);
  ok(rotated.ok, JSON.stringify(rotated));
  deepEqual(await sample(port, document, [0, 0]), [1, 0, 0, 255]);
  deepEqual(await sample(port, document, [0, 1]), [2, 0, 0, 255]);
  deepEqual(await sample(port, document, [0, 2]), [3, 0, 0, 255]);
  deepEqual(await sample(port, document, [2, 0]), [3, 0, 0, 0]);
  ok(document.undo(rotated.editId).ok);
  deepEqual(await sample(port, document, [2, 0]), [3, 0, 0, 255]);
  deepEqual(await sample(port, document, [0, 2]), [0, 0, 0, 0]);
  const again = await basis(port, document);
  const revision = document.editRevision;
  const outside = await port.apply({ basis: again.basis, target: TARGET, scope: { kind: "rectangle", rect: [0, 1, 3, 1] },
    operation: { type: "transform", operation: { type: "transform", transform: "rotate-90-clockwise" } } }, SIGNAL);
  equal(outside.ok, false);
  equal(document.editRevision, revision);
  ok(document.redo(rotated.editId).ok);
  deepEqual(await sample(port, document, [0, 2]), [3, 0, 0, 255]);
});

test("257-pixel canvas padding preserves hidden overhang when canvas growth reveals it", async (t) => {
  const pixels = new Uint8Array(258 * 4);
  pixels.set([8, 7, 6, 0], 257 * 4);
  const image = png(258, 1, pixels);
  const path = payloadPath(image);
  const { host, document } = await fixture(source([{ layer: "ink", png: path, offset: [0, 0] }], [257, 1]), { [path]: image });
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  const preview = await basis(port, document);
  const painted = await port.apply({ basis: preview.basis, target: TARGET, scope: { kind: "rectangle", rect: [0, 0, 257, 1] },
    operation: { type: "stroke", tool: "pencil", points: [[256, 0]], rgba: [1, 2, 3, 255] } }, SIGNAL);
  ok(painted.ok, JSON.stringify(painted));
  ok(document.apply({ type: "grow-artwork-source-canvas", previousCanvas: [257, 1], canvas: [258, 1] }).ok);
  deepEqual(await sample(port, document, [256, 0]), [1, 2, 3, 255]);
  deepEqual(await sample(port, document, [257, 0]), [8, 7, 6, 0]);
});

test("a visible stroke that would expand signed storage to 8193 pixels is refused whole", async (t) => {
  const image = png(1, 1, Uint8Array.of(8, 7, 6, 255));
  const path = payloadPath(image);
  const { host, document } = await fixture(source([{ layer: "ink", png: path, offset: [-8192, 0] }], [1, 1]), { [path]: image });
  const port = createArtworkPixelAuthoring(document, { fs: host.fs });
  t.after(() => port.dispose());
  const preview = await basis(port, document);
  const revision = document.editRevision;
  const result = await port.apply({ basis: preview.basis, target: TARGET, scope: { kind: "rectangle", rect: [0, 0, 1, 1] },
    operation: { type: "stroke", tool: "pencil", points: [[0, 0]], rgba: [1, 2, 3, 255] } }, SIGNAL);
  ok(!result.ok);
  match(result.rejection.message, /extent|bound|8192/i);
  equal(document.editRevision, revision);
  equal(document.getSnapshot().dirty, false);
});

test("shared preparation quotas deduplicate backing allocations and survive view disposal", async () => {
  const { document } = await fixture();
  const limits = { cachedBytes: ARTWORK_PIXEL_SPAN_BYTES, borrowedBytes: ARTWORK_PIXEL_SPAN_BYTES, workingBytes: 16 };
  const first = attachArtworkPixelPreparation(document, limits);
  const second = attachArtworkPixelPreparation(document, limits);
  const a = rasterFromDecoded({ w: 1, h: 1, rgba: Uint8Array.of(1, 2, 3, 255) }, [0, 0]);
  const b = rasterFromDecoded({ w: 1, h: 1, rgba: Uint8Array.of(4, 5, 6, 255) }, [0, 0]);
  ok(a.ok && b.ok);
  ok(first.retain("ink", a.raster));
  ok(second.retain("ink", a.raster));
  first.release("ink");
  equal(artworkPixelPreparationUsage(document).cachedBytes, ARTWORK_PIXEL_SPAN_BYTES);
  equal(first.retain("other", b.raster), false);
  const lease = first.tryAcquire();
  ok(lease !== null);
  ok(lease.reserveWorking(16));
  equal(lease.reserveWorking(17), false);
  ok(lease.borrow([a.raster]));
  equal(lease.borrow([a.raster, b.raster]), false);
  equal(second.tryAcquire(), null);
  first.close();
  ok(document.apply({ type: "set-artwork-source-property", collection: "layers", recordId: "ink", property: "name", value: "Changed" }).ok);
  equal(artworkPixelPreparationUsage(document).cachedBytes, 0);
  equal(artworkPixelPreparationUsage(document).borrowedBytes, ARTWORK_PIXEL_SPAN_BYTES);
  second.close();
  equal(artworkPixelPreparationUsage(document).active, true);
  lease.release();
  deepEqual(artworkPixelPreparationUsage(document), { active: false, cachedBytes: 0, borrowedBytes: 0, workingBytes: 0 });
});
