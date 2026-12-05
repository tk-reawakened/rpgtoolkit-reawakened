import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { ellipsePixels, utf8Encode, type DecodedTexture } from "@tk-reawakened/core";
import { readArtworkSource } from "@tk-reawakened/native-data";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createDocumentIdentity, openArtworkSourceDocument } from "../src/index.ts";
import { createArtworkPixelAuthoring } from "../src/artwork-source-pixel-authoring.ts";
import { applyPixelEffect, capturePixelCoverage, createEmptyPixelRaster, drawPixelOperation, pixelRasterToDecoded, pixelSpanAllocation, rasterFromDecoded, samplePixelRaster, type PixelRaster } from "../src/artwork-source-pixel-raster.ts";
import { applyArtworkPixelCommand, captureArtworkPixelCommand, changedPixelSpans, initialArtworkPixelDocumentState, pixelCommandResources } from "../src/artwork-source-pixel-model.ts";
import { validateEffectiveArtworkCelBounds, validateEffectiveArtworkCels } from "../src/artwork-source-preview.ts";
const PATH = "Art/pixels.tkrart";
const IDENTITY = createDocumentIdentity("memory-project", PATH);
const SOURCE = [
  "contract: artwork-source",
  "version: 1.0.0-pre.1",
  "metadata: {source: original} # preserve this comment",
  "canvas: [4, 2]",
  "layers:",
  "  - {id: paint, name: Paint, visible: true, opacity: 255} # keep layer",
  "regions: []",
  "frames:",
  "  - id: rest",
  "    name: Rest",
  "    durationMs: 100",
  "    cels: []",
  "    regions: []",
  "    recipe: null",
  "    overrides: []",
  "retired: {layers: [], frames: [], regions: []}",
  "pluginData: {com.example.tool: {version: 1, data: [future, values]}} # preserve plugin bytes",
  "",
].join("\n");
const signal = { aborted: false, addEventListener() {}, removeEventListener() {} };
const decoded = (w: number, h: number, rgba: readonly number[]): DecodedTexture => ({ w, h, rgba: Uint8Array.from(rgba) });
const scope = (rect: readonly [number, number, number, number]) => ({ kind: "rectangle" as const, rect });

function raster(picture: DecodedTexture, offset: readonly [number, number] = [0, 0]): PixelRaster {
  const result = rasterFromDecoded(picture, offset);
  ok(result.ok);
  return result.raster;
}

test("native fixed spans clone only touched chunks and preserve 257-pixel padding/overhang", () => {
  const source = raster(decoded(257, 1, Array.from({ length: 257 }, (_, x) => [x & 255, 7, 9, 255]).flat()), [-1, 0]);
  equal(source.spans.size, 2);
  const captured = capturePixelCoverage(source, [[256, 0, 1, 1]]);
  ok(captured.ok);
  equal(captured.raster.spans.get("0:0"), source.spans.get("0:0"), "untouched fixed span is shared");
  equal(captured.raster.spans.get("0:1") === source.spans.get("0:1"), false, "touched fixed span is privately cloned");
  const drawn = drawPixelOperation(source, scope([256, 0, 1, 1]), { type: "stroke", tool: "pencil", points: [[256, 0]], rgba: [200, 201, 202, 255] }, 257, 1);
  ok(drawn.ok);
  deepEqual(samplePixelRaster(drawn.raster, 256, 0), [200, 201, 202, 255]);
  equal(drawn.raster.spans.get("0:0"), source.spans.get("0:0"));
  equal(samplePixelRaster(source, 256, 0)[0], 0, "the accepted source capture remains unchanged");
});
test("a single pencil change on a large selection allocates only its actual changed span", () => {
  const empty = createEmptyPixelRaster();
  const drawn = drawPixelOperation(empty, scope([0, 0, 8_192, 1]), {
    type: "stroke", tool: "pencil", points: [[4_096, 0]], rgba: [30, 40, 50, 255],
  }, 8_192, 1);
  ok(drawn.ok);
  equal(empty.spans.size, 0, "copy-on-write leaves the captured source root untouched");
  equal(drawn.raster.spans.size, 1, "a sparse one-pixel stroke does not clone every span in its selection");
  const changed = drawn.raster.spans.get("0:16")!;
  deepEqual(pixelSpanAllocation(changed), { identity: changed.buffer, byteLength: 1_024, kind: "changed" });
});

test("native span roots persist across edits and pixel history mints immutable resource descriptors", () => {
  const before = raster(decoded(4, 1, [1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255]));
  const changed = drawPixelOperation(before, scope([0, 0, 4, 1]), {
    type: "stroke", tool: "pencil", points: [[1, 0]], rgba: [20, 30, 40, 255],
  }, 4, 1);
  ok(changed.ok);
  equal(changed.raster.spans instanceof Map, false, "a stroke keeps the persistent bounded-key index");
  const spans = changedPixelSpans(before, changed.raster);
  const raw = {
    type: "artwork-source-pixel-delta" as const,
    delta: {
      frameId: "rest", layerId: "paint",
      left: changed.raster.left, top: changed.raster.top, right: changed.raster.right, bottom: changed.raster.bottom,
      base: before, spans, backup: { frameId: "rest", layerId: "hidden", raster: changed.raster }, insertion: null,
    },
  };
  const state = initialArtworkPixelDocumentState();
  equal(applyArtworkPixelCommand(state, raw), state, "raw pixel commands cannot enter model replay");
  const captured = captureArtworkPixelCommand(raw);
  ok(captured?.type === "artwork-source-pixel-delta");
  equal(captured.delta.spans[0]!.rgba, spans[0]!.rgba, "capture freezes descriptors without duplicating private backing buffers");
  equal(Object.isFrozen(captured.delta.spans), true);
  equal(Object.isFrozen(captured.delta.spans[0]), true);
  equal(Reflect.set(captured.delta.spans[0]!, "y", 1), false);
  const inventory = [...pixelCommandResources(captured)];
  const base = before.spans.get("0:0")!;
  const changedBuffer = spans[0]!.rgba.buffer;
  deepEqual(inventory.find((resource) => resource.identity === base.buffer)?.charge, [base.buffer.byteLength, 0, 0, 0]);
  deepEqual(inventory.find((resource) => resource.identity === changedBuffer)?.charge, [0, changedBuffer.byteLength, 0, 0]);
});


test("effective cel bounds include hidden layers, new cel counts, and signed overhang without RGBA materialization", () => {
  const text = SOURCE.replace(
    "  - {id: paint, name: Paint, visible: true, opacity: 255} # keep layer",
    "  - {id: paint, name: Paint, visible: true, opacity: 255} # keep layer\n  - {id: hidden, name: Hidden, visible: false, opacity: 255}",
  );
  const parsed = readArtworkSource(text);
  ok(parsed.ok);
  const geometry = [
    { frameId: "rest", layerId: "paint", w: 1, h: 1, offset: [-8192, 0] as const },
    { frameId: "rest", layerId: "hidden", w: 1, h: 1, offset: [4, 0] as const },
  ];
  const bounds = validateEffectiveArtworkCelBounds(parsed.artwork, geometry);
  ok(bounds.ok);
  equal(bounds.additionalCels, 2);
  equal(bounds.rgbaBytes, 0);
  equal(validateEffectiveArtworkCelBounds(parsed.artwork, [{ ...geometry[0]!, offset: [-8193, 0] }]).ok, false);
  equal(validateEffectiveArtworkCelBounds(parsed.artwork, [...geometry, geometry[0]!]).ok, false);
  const pixels = validateEffectiveArtworkCels(parsed.artwork, new Map([
    ["rest\u0000hidden", { picture: decoded(1, 1, [1, 2, 3, 4]), offset: [4, 0] as const }],
  ]));
  ok(pixels.ok);
  equal(pixels.additionalCels, 1);
  equal(pixels.rgbaBytes, 4);
});

test("pixel shapes, exact masked fill, copy/move, and rectangular transforms use bounded raster spans", () => {
  const empty = raster(decoded(7, 5, new Array(7 * 5 * 4).fill(0)));
  const ellipse = drawPixelOperation(empty, scope([1, 0, 5, 5]), { type: "shape", tool: "ellipse-filled", start: [1, 0], end: [5, 4], rgba: [9, 8, 7, 255] }, 7, 5);
  ok(ellipse.ok);
  const expected = new Set(ellipsePixels({ x: 1, y: 0, w: 5, h: 5 }, true).map(([x, y]) => `${x}:${y}`));
  for (let y = 0; y < 5; y += 1) for (let x = 0; x < 7; x += 1) equal(samplePixelRaster(ellipse.raster, x, y)[3] === 255, expected.has(`${x}:${y}`));

  const cells = raster(decoded(4, 2, [1, 0, 0, 255, 1, 0, 0, 255, 0, 0, 0, 0, 1, 0, 0, 255, 1, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  const filled = drawPixelOperation(cells, { kind: "cells", rects: [[0, 0, 2, 1], [3, 0, 1, 1]] }, { type: "fill", seed: [0, 0], rgba: [4, 5, 6, 255] }, 4, 2);
  ok(filled.ok);
  deepEqual(samplePixelRaster(filled.raster, 0, 0), [4, 5, 6, 255]);
  deepEqual(samplePixelRaster(filled.raster, 1, 0), [4, 5, 6, 255]);
  deepEqual(samplePixelRaster(filled.raster, 3, 0), [1, 0, 0, 255], "fill cannot jump a hole in the exact cell scope");

  const source = raster(decoded(2, 3, [1, 0, 0, 255, 2, 0, 0, 255, 3, 0, 0, 255, 4, 0, 0, 255, 5, 0, 0, 255, 6, 0, 0, 255]));
  const mirrored = drawPixelOperation(source, scope([0, 0, 2, 3]), { type: "transform", operation: { type: "transform", transform: "mirror-horizontal" } }, 2, 3);
  ok(mirrored.ok);
  deepEqual([samplePixelRaster(mirrored.raster, 0, 0)[0], samplePixelRaster(mirrored.raster, 1, 0)[0]], [2, 1]);
  const rotated = drawPixelOperation(source, scope([0, 0, 2, 3]), { type: "transform", operation: { type: "transform", transform: "rotate-90-clockwise" } }, 3, 3);
  ok(rotated.ok);
  deepEqual([rotated.raster.right, rotated.raster.bottom], [3, 3], "rotation retains the selected source extent plus its overhanging destination");
  deepEqual([samplePixelRaster(rotated.raster, 2, 0)[0], samplePixelRaster(rotated.raster, 0, 1)[0]], [1, 6]);
  const copied = drawPixelOperation(source, scope([0, 0, 2, 3]), { type: "copy", destination: [1, 0] }, 3, 3);
  ok(copied.ok);
  deepEqual(samplePixelRaster(copied.raster, 1, 2), [5, 0, 0, 255]);
  const moved = drawPixelOperation(source, scope([0, 0, 2, 3]), { type: "move", destination: [1, 0] }, 3, 3);
  ok(moved.ok);
  deepEqual(samplePixelRaster(moved.raster, 0, 0), [1, 0, 0, 0], "move clears alpha but preserves hidden RGB");
  deepEqual(samplePixelRaster(moved.raster, 1, 0), [1, 0, 0, 255]);
});
test("sparse mirror and 180-degree transforms clear source-only cells while preserving hidden RGB", () => {
  const original = raster(decoded(2, 2, [
    1, 11, 21, 255, 2, 12, 22, 255,
    3, 13, 23, 255, 4, 14, 24, 255,
  ]));
  const mirrored = drawPixelOperation(original, { kind: "cells", rects: [[0, 0, 1, 1], [1, 1, 1, 1]] },
    { type: "transform", operation: { type: "transform", transform: "mirror-horizontal" } }, 2, 2);
  ok(mirrored.ok);
  deepEqual(samplePixelRaster(mirrored.raster, 0, 0), [1, 11, 21, 0], "source-only mirror cell is cleared, not left painted");
  deepEqual(samplePixelRaster(mirrored.raster, 1, 1), [4, 14, 24, 0]);
  deepEqual(samplePixelRaster(mirrored.raster, 1, 0), [1, 11, 21, 255]);
  deepEqual(samplePixelRaster(mirrored.raster, 0, 1), [4, 14, 24, 255]);

  const rotated = drawPixelOperation(original, { kind: "cells", rects: [[0, 0, 1, 1], [1, 0, 1, 1], [0, 1, 1, 1]] },
    { type: "transform", operation: { type: "transform", transform: "rotate-180" } }, 2, 2);
  ok(rotated.ok);
  deepEqual(samplePixelRaster(rotated.raster, 0, 0), [1, 11, 21, 0], "source-only 180-degree cell is cleared");
  deepEqual(samplePixelRaster(rotated.raster, 1, 0), [3, 13, 23, 255]);
  deepEqual(samplePixelRaster(rotated.raster, 0, 1), [2, 12, 22, 255]);
  deepEqual(samplePixelRaster(rotated.raster, 1, 1), [1, 11, 21, 255]);
});


test("native effect adapter preserves hidden RGB and merges changed scopes", () => {
  const original = raster(decoded(4, 1, [10, 20, 30, 255, 0, 1, 2, 0, 20, 30, 40, 255, 30, 40, 50, 255]));
  const first = applyPixelEffect(original, [0, 0, 1, 1], { kind: "shade", red: 10, green: 0, blue: 0 });
  ok(first.ok);
  const second = applyPixelEffect(first.raster, [3, 0, 1, 1], { kind: "shade", red: 10, green: 0, blue: 0 });
  ok(second.ok);
  const mergedKeys = new Set([...(first.raster.changedKeys ?? []), ...(second.raster.changedKeys ?? [])]);
  const both = { ...second.raster, changedKeys: mergedKeys };
  const result = pixelRasterToDecoded(both);
  ok(result);
  deepEqual([...result.rgba.subarray(0, 4)], [20, 20, 30, 255]);
  deepEqual([...result.rgba.subarray(4, 8)], [0, 1, 2, 0]);
  deepEqual([...result.rgba.subarray(12, 16)], [40, 40, 50, 255]);
  const patterned = applyPixelEffect(original, [0, 0, 1, 1], { kind: "pattern", coverage: 0 });
  ok(patterned.ok);
  deepEqual(samplePixelRaster(patterned.raster, 0, 0), [10, 20, 30, 0], "effects preserve hidden RGB while changing alpha");
});

test("native public history summary stays immutable across Undo/Redo and refuses pixel serialization", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: utf8Encode(SOURCE) } });
  const opened = await openArtworkSourceDocument(host.fs, IDENTITY);
  ok(opened.ok, JSON.stringify(opened));
  const revisionBeforeForgery = opened.document.editRevision;
  equal(opened.document.apply({
    type: "artwork-source-pixel-delta",
    delta: { frameId: "rest", layerId: "paint", left: 0, top: 0, right: 0, bottom: 0, base: null, spans: [], backup: null, insertion: null },
  } as never).ok, false);
  equal(opened.document.editRevision, revisionBeforeForgery, "raw callers cannot bypass private native capture");
  let reads = 0;
  let listings = 0;
  const fs = {
    ...host.fs,
    listProject: (...args: Parameters<typeof host.fs.listProject>) => { listings += 1; return host.fs.listProject(...args); },
    readProjectBounded: (...args: Parameters<typeof host.fs.readProjectBounded>) => { reads += 1; return host.fs.readProjectBounded(...args); },
  };
  const authoring = createArtworkPixelAuthoring(opened.document, { fs });
  const beforeIo = [reads, listings];
  const preview = await authoring.preview({ projection: "cel", revision: opened.document.editRevision, frameId: "rest", layerId: "paint" }, signal);
  ok(preview.ok);
  deepEqual([reads, listings], beforeIo, "first-stroke capture on an input-free frame performs no filesystem I/O");
  const applied = await authoring.apply({ basis: preview.basis!, target: { frameId: "rest", layerId: "paint" }, scope: scope([0, 0, 4, 1]), operation: { type: "stroke", tool: "pencil", points: [[0, 0], [3, 0]], rgba: [10, 20, 30, 255] } }, signal);
  ok(applied.ok);
  const summary = opened.document.getSnapshot().edits.at(-1)!.command as { readonly type: string; readonly target: { readonly frameId: string; readonly layerId: string } };
  equal(Object.isFrozen(summary), true);
  equal(Object.isFrozen(summary.target), true);
  deepEqual(Object.keys(summary).sort(), ["operation", "target", "type"]);
  equal(Reflect.set(summary.target, "layerId", "redirected"), false);
  equal(opened.document.undo(applied.editId).ok, true);
  equal(opened.document.redo(applied.editId).ok, true);
  deepEqual(summary.target, { frameId: "rest", layerId: "paint" });
  const composite = await authoring.preview({ projection: "composite", revision: opened.document.editRevision, frameId: "rest", layerId: null }, signal);
  ok(composite.ok);
  deepEqual([...composite.picture.rgba.subarray(0, 4)], [10, 20, 30, 255]);
  const saved = await opened.document.save();
  equal(saved.ok, false);
  deepEqual(host.bytesOf(PATH), utf8Encode(SOURCE), "refused pixel save leaves the native source untouched");
  authoring.dispose();
});

test("sparse scroll and skew move exact selected cells and leave untouched holes alone", () => {
  const original = raster(decoded(3, 1, [10, 1, 2, 255, 0, 0, 0, 0, 20, 3, 4, 255]));
  const scrolled = drawPixelOperation(original, { kind: "cells", rects: [[0, 0, 1, 1], [2, 0, 1, 1]] },
    { type: "transform", operation: { type: "scroll", direction: "east", amount: 1 } }, 3, 1);
  ok(scrolled.ok);
  deepEqual(samplePixelRaster(scrolled.raster, 0, 0), [20, 3, 4, 255], "the wrapped cell lands in the untouched hole at x=1");
  deepEqual(samplePixelRaster(scrolled.raster, 1, 0), [10, 1, 2, 255], "x=0 moves east into x=1 instead of being dropped");
  deepEqual(samplePixelRaster(scrolled.raster, 2, 0), [20, 3, 4, 0], "the source-only wrapped cell is cleared but keeps hidden RGB");

  const square = raster(decoded(2, 2, [
    1, 2, 3, 255, 0, 0, 0, 0,
    0, 0, 0, 0, 4, 5, 6, 255,
  ]));
  const skewed = drawPixelOperation(square, { kind: "cells", rects: [[0, 0, 1, 1], [1, 1, 1, 1]] },
    { type: "transform", operation: { type: "transform", transform: "skew-right-wrap" } }, 2, 2);
  ok(skewed.ok);
  deepEqual(samplePixelRaster(skewed.raster, 0, 1), [4, 5, 6, 255], "the wrapped skew destination is not clipped");
  deepEqual(samplePixelRaster(skewed.raster, 1, 1), [4, 5, 6, 0], "the skew source-only cell is cleared");
  deepEqual(samplePixelRaster(skewed.raster, 1, 0), [0, 0, 0, 0], "the unrelated hole stays transparent");
});

test("sparse transforms count selected-cell work instead of bounding-area times rectangle count", () => {
  const rects: [number, number, number, number][] = Array.from({ length: 64 }, (_, index) => [index * 4, index * 4, 1, 1]);
  let reads = 0;
  const tracked = new Proxy(rects, {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads += 1;
      return Reflect.get(target, key, receiver);
    },
  });
  const pixels = new Uint8Array(256 * 256 * 4);
  for (let index = 0; index < rects.length; index += 1) pixels.set([index + 1, 0, 0, 255], ((index * 4) * 256 + index * 4) * 4);
  const original = raster(decoded(256, 256, [...pixels]));
  const mirrored = drawPixelOperation(original, { kind: "cells", rects: tracked },
    { type: "transform", operation: { type: "transform", transform: "mirror-horizontal" } }, 256, 256);
  ok(mirrored.ok);
  deepEqual(samplePixelRaster(mirrored.raster, 252, 0), [1, 0, 0, 255], "the selected corner is mirrored");
  deepEqual(samplePixelRaster(mirrored.raster, 1, 1), [0, 0, 0, 0], "a hole between selected cells is not treated as coverage");
  ok(reads < 10_000, `sparse transform touched ${reads} selection entries, not selected pixels only`);
});

test("a stroke beside distant retained pixels is sized by changed coordinates, not the selection", () => {
  const original = raster(decoded(1, 1, [8, 7, 6, 255]), [-8191, 0]);
  const drawn = drawPixelOperation(original, scope([0, 0, 4, 1]),
    { type: "stroke", tool: "pencil", points: [[0, 0]], rgba: [1, 2, 3, 255] }, 4, 1);
  ok(drawn.ok);
  deepEqual([drawn.raster.left, drawn.raster.right, drawn.raster.bottom], [-8191, 1, 1]);
  deepEqual(samplePixelRaster(drawn.raster, -8191, 0), [8, 7, 6, 255], "retained signed overhang stays in the cel");
  deepEqual(samplePixelRaster(drawn.raster, 3, 0), [0, 0, 0, 0], "the untouched right edge of the selection is not authored coverage");
});

test("effects retain signed cel extents without counting untouched selection space", () => {
  const rgba = new Uint8Array(8_110 * 4);
  for (let x = 8_100; x < 8_110; x += 1) rgba.set([5, 6, 7, 255], x * 4);
  const original = raster({ w: 8_110, h: 1, rgba }, [-8_100, 0]);
  const shaded = applyPixelEffect(original, [0, 0, 100, 1], { kind: "shade", red: 1, green: 0, blue: 0 });
  ok(shaded.ok);
  deepEqual([shaded.raster.left, shaded.raster.right, shaded.raster.bottom], [-8_100, 10, 1]);
  deepEqual(samplePixelRaster(shaded.raster, 0, 0), [6, 6, 7, 255]);
  deepEqual(samplePixelRaster(shaded.raster, 9, 0), [6, 6, 7, 255]);
  deepEqual(samplePixelRaster(shaded.raster, 10, 0), [0, 0, 0, 0]);
  deepEqual(samplePixelRaster(original, 0, 0), [5, 6, 7, 255]);

  const distant = raster(decoded(1, 1, [8, 7, 6, 255]), [-8_192, 0]);
  const unchanged = applyPixelEffect(distant, [0, 0, 100, 1], { kind: "shade", red: 1, green: 0, blue: 0 });
  ok(unchanged.ok);
  deepEqual([unchanged.raster.left, unchanged.raster.right], [-8_192, -8_191]);
  deepEqual(changedPixelSpans(distant, unchanged.raster), []);
  const overflow = applyPixelEffect(distant, [0, 0, 1, 1],
    { kind: "overlay", opacity: 100, source: { target: { frameId: "rest", layerId: "paint" }, scope: scope([0, 0, 1, 1]) } },
    { width: 1, height: 1, pixels: Uint8Array.of(1, 2, 3, 255) });
  equal(overflow.ok, false);
  deepEqual(samplePixelRaster(distant, -8_192, 0), [8, 7, 6, 255]);
});

test("fill and replace treat all transparent pixels as matching without rewriting untouched hidden RGB", () => {
  const original = raster(decoded(4, 1, [1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 255, 10, 11, 12, 0]));
  const filled = drawPixelOperation(original, scope([0, 0, 3, 1]), { type: "fill", seed: [0, 0], rgba: [50, 60, 70, 255] }, 4, 1);
  ok(filled.ok);
  deepEqual(samplePixelRaster(filled.raster, 0, 0), [50, 60, 70, 255]);
  deepEqual(samplePixelRaster(filled.raster, 1, 0), [50, 60, 70, 255], "fill continues across differently hidden transparent pixels");
  deepEqual(samplePixelRaster(filled.raster, 2, 0), [7, 8, 9, 255], "fill stops at the visually different opaque pixel");
  deepEqual(samplePixelRaster(filled.raster, 3, 0), [10, 11, 12, 0], "a transparent pixel outside the exact scope keeps its hidden RGB");

  const replaced = drawPixelOperation(original, scope([0, 0, 4, 1]), { type: "replace", seed: [0, 0], rgba: [90, 91, 92, 255] }, 4, 1);
  ok(replaced.ok);
  for (const x of [0, 1, 3]) deepEqual(samplePixelRaster(replaced.raster, x, 0), [90, 91, 92, 255], "replace matches every transparent pixel");
  deepEqual(samplePixelRaster(replaced.raster, 2, 0), [7, 8, 9, 255], "replace keeps the opaque pixel");
});
