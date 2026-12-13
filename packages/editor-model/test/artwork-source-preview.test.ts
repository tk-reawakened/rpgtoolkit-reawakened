import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { createDocumentIdentity, openArtworkSourceDocument, previewArtworkSource, previewManagedArtworkSample, type ArtworkSourcePreviewResult, type ManagedArtworkSamplePreviewResult } from "../src/index.ts";
import { prepareManagedArtworkSource, previewArtworkSourceCel } from "../src/artwork-source-preview.ts";
import type { DirectoryEntry, ReadSignal } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";

const crc32 = (bytes: Uint8Array): number => {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
};
function chunk(type: string, data: Uint8Array): Uint8Array {
  const result = new Uint8Array(12 + data.length);
  const view = new DataView(result.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) result[4 + i] = type.charCodeAt(i);
  result.set(data, 8);
  view.setUint32(8 + data.length, crc32(result.subarray(4, 8 + data.length)), false);
  return result;
}
function png(pixels: readonly (readonly [number, number, number, number])[]): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, pixels.length, false);
  view.setUint32(4, 1, false);
  header[8] = 8; header[9] = 6;
  const scanline = new Uint8Array(1 + pixels.length * 4);
  for (let i = 0; i < pixels.length; i++) scanline.set(pixels[i]!, 1 + i * 4);
  const chunks = [chunk("IHDR", header), chunk("IDAT", new Uint8Array(deflateSync(scanline))), chunk("IEND", new Uint8Array())];
  const output = new Uint8Array(8 + chunks.reduce((sum, part) => sum + part.length, 0));
  output.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let offset = 8;
  for (const part of chunks) { output.set(part, offset); offset += part.length; }
  return output;
}
const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const signal = (): ReadSignal => ({ aborted: false, addEventListener() {}, removeEventListener() {} });
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
function source(base: string, top: string, patch: string): string {
  return [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [2, 1]", "layers:",
    "  - {id: base, name: Base, visible: true, opacity: 255}",
    "  - {id: top, name: Top, visible: true, opacity: 255}",
    "regions: []", "frames:", "  - id: still", "    name: Still", "    durationMs: 100", "    cels:",
    `      - {layer: top, png: .tkr-artwork-pixels/${top}.png, offset: [0, 0]}`,
    `      - {layer: base, png: .tkr-artwork-pixels/${base}.png, offset: [0, 0]}`,
    "    regions: []", "    recipe: null",
    `    overrides: [{png: .tkr-artwork-pixels/${patch}.png, offset: [1, 0]}]`,
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
}
function managedManifest(payloadDigest: string, options: { readonly region?: boolean; readonly frameRegion?: boolean; readonly retiredRegion?: boolean; readonly retiredFrame?: boolean; readonly otherFrameMissing?: boolean } = {}): string {
  return [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [4, 3]",
    "layers: [{id: ink, name: Ink, visible: true, opacity: 255}]",
    options.region === false || options.retiredRegion ? "regions: []" : "regions: [{id: crop, name: Crop}]",
    "frames:",
    `  - {id: still, name: Still, durationMs: 100, cels: [{layer: ink, png: .tkr-artwork-pixels/${payloadDigest}.png, offset: [1, 1]}],`,
    `     regions: ${options.region === false || options.frameRegion === false || options.retiredRegion ? "[]" : "[{region: crop, rect: [1, 1, 2, 1]}]"}, recipe: null, overrides: []}`,
    ...(options.otherFrameMissing ? [`  - {id: other, name: Other, durationMs: 100, cels: [{layer: ink, png: .tkr-artwork-pixels/${"f".repeat(64)}.png, offset: [1, 1]}], regions: [], recipe: null, overrides: []}`] : []),
    `retired: {layers: [], frames: ${options.retiredFrame ? "[old]" : "[]"}, regions: ${options.retiredRegion ? "[crop, old]" : "[]"}}`,
    "",
  ].join("\n");
}


function assertManagedSuccess(result: ManagedArtworkSamplePreviewResult): asserts result is Extract<ManagedArtworkSamplePreviewResult, { readonly ok: true }> {
  if (!result.ok) throw new Error(`expected managed artwork preview success: ${result.message}`);
}
function storage(files: Readonly<Record<string, Uint8Array>>, reads: string[] = []) {
  const entries = new Map<string, DirectoryEntry[]>();
  for (const path of Object.keys(files)) {
    const parts = path.split("/");
    let parent = "";
    for (let i = 0; i < parts.length; i++) {
      const name = parts[i]!;
      const children = entries.get(parent) ?? [];
      if (!children.some((entry) => entry.name === name)) children.push({ name, kind: i === parts.length - 1 ? "file" : "directory" });
      entries.set(parent, children);
      parent = parent ? `${parent}/${name}` : name;
    }
  }
  return {
    listProject: async (_projectId: string, path: string) => ({ ok: true as const, value: entries.get(path) ?? [] }),
    readProjectBounded: async (_projectId: string, path: string, maxBytes: number, readSignal: ReadSignal) => {
      reads.push(path);
      if (readSignal.aborted) return { ok: false as const, error: { code: "io-error" as const, message: "cancelled" } };
      const bytes = files[path];
      if (bytes === undefined) return { ok: false as const, error: { code: "not-found" as const, message: path } };
      if (bytes.length > maxBytes) return { ok: false as const, error: { code: "io-error" as const, message: "too large" } };
      return { ok: true as const, value: bytes };
    },
  };
}
function assertSuccess(result: ArtworkSourcePreviewResult): asserts result is Extract<ArtworkSourcePreviewResult, { readonly ok: true }> {
  if (!result.ok) throw new Error(`expected artwork preview success: ${result.message}`);
}
function assertCondition(value: boolean): asserts value { if (!value) throw new Error("expected condition to hold"); }
test("native reader limits cap encoded reads, selected frames, and aggregate live memory", async () => {
  const payload = png([[1, 2, 3, 255]]);
  const manifest = managedManifest(digest(payload));
  const unrelatedFrameManifest = managedManifest(digest(payload), { otherFrameMissing: true });
  const missingPayloadPath = `.tkr-artwork-pixels/${"f".repeat(64)}.png`;
  const reads: string[] = [];
  const readLimits: number[] = [];
  const baseFs = storage({
    "Art/root.tkrart": new TextEncoder().encode(unrelatedFrameManifest),
    [`.tkr-artwork-pixels/${digest(payload)}.png`]: payload,
  }, reads);
  const fs = {
    ...baseFs,
    readProjectBounded: async (projectId: string, path: string, maxBytes: number, readSignal: ReadSignal) => {
      readLimits.push(maxBytes);
      return baseFs.readProjectBounded(projectId, path, maxBytes, readSignal);
    },
  };
  const prepared = await prepareManagedArtworkSource({
    projectId: "project", sourcePath: "Art/root.tkrart", sourceText: manifest, fs, signal: signal(),
  }, { encodedBytes: 1, liveRgbaBytes: 1_024 });
  equal(prepared.ok, false);
  equal(readLimits.at(-1), 1, "the custom encoded budget reaches readProjectBounded before image bytes are read");

  const selected = await previewArtworkSource({
    projectId: "project", sourcePath: "Art/root.tkrart", sourceText: unrelatedFrameManifest, frameId: "still", fs, signal: signal(),
  }, { encodedBytes: 1_024, liveRgbaBytes: 1_024 });
  equal(selected.ok, true, "an unrelated frame's missing PNG does not block the selected saved-pixel frame");
  equal(reads.includes(missingPayloadPath), false);
  const completeClosure = await prepareManagedArtworkSource({
    projectId: "project", sourcePath: "Art/root.tkrart", sourceText: unrelatedFrameManifest, fs, signal: signal(),
  });
  equal(completeClosure.ok, false, "structural preparation still validates every frame's complete payload closure");
  equal(completeClosure.message.includes(missingPayloadPath), true);

  const preview = await previewArtworkSource({
    projectId: "project", sourcePath: "Art/root.tkrart", sourceText: unrelatedFrameManifest, frameId: "still", fs, signal: signal(),
    workingCels: new Map([["still\u0000ink", { picture: { w: 1, h: 1, rgba: Uint8Array.of(7, 8, 9, 255) }, offset: [1, 1] as const }]]),
  }, { encodedBytes: 1_024, liveRgbaBytes: 55 });
  equal(preview.ok, false, "decoded input (4), canvas (48), and working cel (4) exceed 55 bytes before composition");

  const cel = await previewArtworkSourceCel({
    projectId: "project", sourcePath: "Art/root.tkrart", sourceText: manifest, frameId: "still", layerId: "ink", fs, signal: signal(),
  }, { encodedBytes: 1_024, liveRgbaBytes: 3 });
  equal(cel.ok, false, "one decoded RGBA pixel is refused before decode under a three-byte live limit");
});


test("native artwork preview composes low-alpha cels exactly and transparent patches erase", async () => {
  const base = png([[20, 40, 60, 255], [90, 80, 70, 255]]);
  const top = png([[220, 180, 140, 1], [2, 3, 4, 255]]);
  const patch = png([[200, 100, 50, 0]]);
  const names = [base, top, patch].map(digest);
  const reads: string[] = [];
  const fs = storage({
    "Art/root.tkrart": new Uint8Array(),
    [`.tkr-artwork-pixels/${names[0]}.png`]: base,
    [`.tkr-artwork-pixels/${names[1]}.png`]: top,
    [`.tkr-artwork-pixels/${names[2]}.png`]: patch,
  }, reads);
  const result = await previewArtworkSource({
    projectId: "p", sourcePath: "Art/root.tkrart", sourceText: source(names[0]!, names[1]!, names[2]!), frameId: "still", fs, signal: signal(),
  });
  assertSuccess(result);
  equal(result.picture.w, 2);
  equal(result.picture.h, 1);
  deepEqual([...result.picture.rgba], [21, 41, 60, 255, 0, 0, 0, 0]);
  equal(reads.length, 3, "each distinct payload is read once");
});
test("a pending cel absent from the manifest composes at layer opacity beneath a transparent final patch", async () => {
  const base = png([[20, 40, 60, 255], [20, 40, 60, 255]]);
  const patch = png([[200, 100, 50, 0]]);
  const baseName = digest(base);
  const patchName = digest(patch);
  const text = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [2, 1]", "layers:",
    "  - {id: base, name: Base, visible: true, opacity: 255}",
    "  - {id: top, name: Top, visible: true, opacity: 128}",
    "regions: []", "frames:", "  - id: still", "    name: Still", "    durationMs: 100", "    cels:",
    `      - {layer: base, png: .tkr-artwork-pixels/${baseName}.png, offset: [0, 0]}`,
    "    regions: []", "    recipe: null",
    `    overrides: [{png: .tkr-artwork-pixels/${patchName}.png, offset: [1, 0]}]`,
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const reads: string[] = [];
  const fs = storage({
    "Art/root.tkrart": new Uint8Array(),
    [`.tkr-artwork-pixels/${baseName}.png`]: base,
    [`.tkr-artwork-pixels/${patchName}.png`]: patch,
  }, reads);
  const pending = new Map([
    ["still\u0000top", { picture: { w: 2, h: 1, rgba: Uint8Array.of(200, 100, 50, 255, 200, 100, 50, 255) }, offset: [0, 0] as const }],
  ]);
  const result = await previewArtworkSource({
    projectId: "p", sourcePath: "Art/root.tkrart", sourceText: text, frameId: "still", fs, signal: signal(), workingCels: pending,
  });
  assertSuccess(result);
  deepEqual([...result.picture.rgba], [110, 70, 55, 255, 0, 0, 0, 0]);
  equal(reads.length, 2, "the pending top cel needs no saved payload");
});
test("raster recipe crops clip at a signed negative offset", async () => {
  const raster = png([[7, 8, 9, 255], [10, 11, 12, 255], [13, 14, 15, 255]]);
  const text = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [2, 1]", "layers: []", "regions: []", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: {inputs: [{sample: {file: Art/raster.png, rect: [0, 0, 3, 1]}, offset: [-1, 0]}]}, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const fs = storage({ "Art/root.tkrart": new Uint8Array(), "Art/raster.png": raster });
  const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: text, frameId: "still", fs, signal: signal() });
  assertSuccess(result);
  deepEqual([...result.picture.rgba], [10, 11, 12, 255, 13, 14, 15, 255]);
});
test("pre.2 recipe transforms and ordered recolours compose before local overrides", async () => {
  const raster = png([[255, 0, 0, 255], [0, 255, 0, 0], [0, 0, 255, 255]]);
  const text = [
    "contract: artwork-source", "version: 1.0.0-pre.2", "canvas: [1, 3]", "layers: []", "regions: []", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [],",
    "     recipe: {inputs: [{sample: {file: Art/palette.png, rect: [0, 0, 3, 1]}, offset: [0, 0], transform: {flipX: true, quarterTurns: 1}, recolour: [{from: [0, 0, 255], to: [255, 255, 0]}, {from: [255, 0, 0], to: [0, 255, 255]}]}]},",
    "     overrides: [{rect: [0, 0, 1, 3], recolour: [{from: [255, 255, 0], to: [255, 0, 255]}, {from: [0, 255, 255], to: [255, 255, 255]}]}]}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const fs = storage({ "Art/root.tkrart": new Uint8Array(), "Art/palette.png": raster });
  const result = await previewArtworkSource({
    projectId: "project", sourcePath: "Art/root.tkrart", sourceText: text, frameId: "still", fs, signal: signal(),
  });
  assertSuccess(result);
  equal(result.picture.w, 1);
  equal(result.picture.h, 3);
  deepEqual([...result.picture.rgba], [255, 0, 255, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
});

test("saved shared recipe and local override regenerate exact pixels after independent revision and reopen", async () => {
  const root = "Art/variant.tkrart";
  const shared = "Art/shared.tkrart";
  const palettePath = "Art/palette.png";
  const palette = png([[255, 0, 0, 255], [0, 0, 255, 255]]);
  const sharedText = [
    "contract: artwork-source", "version: 1.0.0-pre.2", "canvas: [2, 1]", "layers: []",
    "regions: [{id: crop, name: Crop}]", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [{region: crop, rect: [0, 0, 2, 1]}],",
    "     recipe: {inputs: [{sample: {file: Art/palette.png, rect: [0, 0, 2, 1]}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: [{from: [255, 0, 0], to: [0, 255, 0]}]}]}, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const variantText = [
    "contract: artwork-source", "version: 1.0.0-pre.2", "canvas: [2, 1]", "layers: []", "regions: []", "frames:",
    `  - {id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: {inputs: [{sample: {source: Art/shared.tkrart, frame: still, region: crop}, offset: [0, 0], transform: {flipX: false, quarterTurns: 0}, recolour: null}]},`,
    "     overrides: [{rect: [0, 0, 2, 1], recolour: [{from: [0, 255, 0], to: [255, 255, 0]}]}]}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const host = createMemoryPlatformServices({ files: {
    [shared]: new TextEncoder().encode(sharedText),
    [root]: new TextEncoder().encode(variantText),
    [palettePath]: palette,
  } });
  const sharedIdentity = createDocumentIdentity("memory-project", shared);
  const sharedOpen = await openArtworkSourceDocument(host.fs, sharedIdentity);
  ok(sharedOpen.ok);
  const sharedDocument = sharedOpen.document;
  const variantIdentity = createDocumentIdentity("memory-project", root);
  let failNextVariantWrite = false;
  const variantFs = {
    ...host.fs,
    writeProject(projectId: string, path: string, bytes: Uint8Array) {
      if (failNextVariantWrite && path === root) {
        failNextVariantWrite = false;
        return Promise.resolve({ ok: false as const, error: { code: "io-error" as const, message: "simulated unavailable destination" } });
      }
      return host.fs.writeProject(projectId, path, bytes);
    },
  };
  const variantOpen = await openArtworkSourceDocument(variantFs, variantIdentity);
  ok(variantOpen.ok);
  const variantDocument = variantOpen.document;
  const expectedBaseRecipe = sharedDocument.getSnapshot().artwork.frames[0]!.recipe!;
  const variantRecipe = variantDocument.getSnapshot().artwork.frames[0]!.recipe!;
  const initial = await previewArtworkSource({ projectId: "memory-project", sourcePath: root, sourceText: variantDocument.getSnapshot().sourceText, frameId: "still", fs: host.fs, signal: signal() });
  assertSuccess(initial);
  deepEqual([...initial.picture.rgba], [255, 255, 0, 255, 0, 0, 255, 255]);

  const revisedShared = {
    inputs: expectedBaseRecipe.inputs.map((input) => ({
      ...input,
      recolour: [{ from: [255, 0, 0] as const, to: [255, 255, 255] as const }],
    })),
  };
  const sharedEdit = sharedDocument.apply({ type: "set-artwork-source-recipe", frameId: "still", recipe: revisedShared });
  ok(sharedEdit.ok);
  ok((await sharedDocument.save()).ok);
  const sharedReopened = await openArtworkSourceDocument(host.fs, sharedIdentity);
  ok(sharedReopened.ok);
  const afterSharedRevision = await previewArtworkSource({
    projectId: "memory-project", sourcePath: root, sourceText: variantDocument.getSnapshot().sourceText, frameId: "still", fs: host.fs, signal: signal(),
  });
  assertSuccess(afterSharedRevision);
  deepEqual([...afterSharedRevision.picture.rgba], [255, 255, 255, 255, 0, 0, 255, 255]);

  const revisedOverride = [{ rect: [0, 0, 2, 1] as const, recolour: [{ from: [255, 255, 255] as const, to: [255, 0, 255] as const }] }];
  const overrideEdit = variantDocument.apply({ type: "set-artwork-source-overrides", frameId: "still", overrides: revisedOverride });
  ok(overrideEdit.ok);
  failNextVariantWrite = true;
  const failedSave = await variantDocument.save();
  equal(failedSave.ok, false);
  equal(variantDocument.getSnapshot().dirty, true, "a failed manifest write keeps the accepted recipe revision recoverable");
  const savedOverride = variantDocument.getSnapshot().artwork.frames[0]?.overrides[0];
  ok(savedOverride !== undefined && "recolour" in savedOverride);
  equal(savedOverride.recolour[0]?.to.toString(), "255,0,255");
  ok((await variantDocument.save()).ok);
  const variantReopened = await openArtworkSourceDocument(host.fs, variantIdentity);
  ok(variantReopened.ok);
  const regenerated = await previewArtworkSource({
    projectId: "memory-project", sourcePath: root, sourceText: variantReopened.document.getSnapshot().sourceText, frameId: "still", fs: host.fs, signal: signal(),
  });
  assertSuccess(regenerated);
  deepEqual([...regenerated.picture.rgba], [255, 0, 255, 255, 0, 0, 255, 255]);
  deepEqual(host.bytesOf(palettePath), palette, "source pixels remain untouched across recipe and override revisions");
  equal((await host.fs.readProject("memory-project", ".tkr-artwork-pixels/generated.png")).ok, false, "manifest Save does not publish or create a generated PNG");
  deepEqual(variantReopened.document.getSnapshot().artwork.frames[0]?.recipe, variantRecipe, "variant retains the shared recipe identity");
  const savedInput = sharedReopened.document.getSnapshot().artwork.frames[0]?.recipe?.inputs[0];
  ok(savedInput !== undefined && "recolour" in savedInput);
  deepEqual(savedInput.recolour, [{ from: [255, 0, 0], to: [255, 255, 255] }]);
});

test("managed recipe regions compose from the accepted dependency source", async () => {
  const pixels = png([[33, 66, 99, 255]]);
  const name = digest(pixels);
  const child = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: [{id: ink, name: Ink, visible: true, opacity: 255}]",
    "regions: [{id: bank, name: Bank}]", "frames:",
    `  - {id: still, name: Still, durationMs: 100, cels: [{layer: ink, png: .tkr-artwork-pixels/${name}.png, offset: [0, 0]}], regions: [{region: bank, rect: [0, 0, 1, 1]}], recipe: null, overrides: []}`,
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const root = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []", "regions: []", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: {inputs: [{sample: {source: Art/child.tkrart, frame: still, region: bank}, offset: [0, 0]}]}, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const fs = storage({ "Art/root.tkrart": new Uint8Array(), "Art/child.tkrart": new TextEncoder().encode(child), [`.tkr-artwork-pixels/${name}.png`]: pixels });
  const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: root, frameId: "still", fs, signal: signal() });
  assertSuccess(result);
  deepEqual([...result.picture.rgba], [33, 66, 99, 255]);
});
test("one canonical payload shared by managed and raster roles is verified and read once", async () => {
  const pixels = png([[33, 66, 99, 255]]);
  const name = digest(pixels);
  const imagePath = `.tkr-artwork-pixels/${name}.png`;
  const child = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: [{id: ink, name: Ink, visible: true, opacity: 255}]",
    "regions: [{id: bank, name: Bank}]", "frames:",
    `  - {id: still, name: Still, durationMs: 100, cels: [{layer: ink, png: ${imagePath}, offset: [0, 0]}], regions: [{region: bank, rect: [0, 0, 1, 1]}], recipe: null, overrides: []}`,
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const root = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []", "regions: []", "frames:",
    `  - {id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: {inputs: [{sample: {source: Art/child.tkrart, frame: still, region: bank}, offset: [0, 0]}, {sample: {file: ${imagePath}, rect: [0, 0, 1, 1]}, offset: [0, 0]}]}, overrides: []}`,
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const reads: string[] = [];
  const fs = storage({
    "Art/root.tkrart": new Uint8Array(),
    "Art/child.tkrart": new TextEncoder().encode(child),
    [imagePath]: pixels,
  }, reads);
  const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: root, frameId: "still", fs, signal: signal() });
  assertSuccess(result);
  deepEqual([...result.picture.rgba], [33, 66, 99, 255]);
  equal(reads.filter((path) => path === imagePath).length, 1);
});


test("hidden and zero-opacity layers do not paint and layers follow layer order", async () => {
  const rasters = [png([[200, 0, 0, 255]]), png([[0, 200, 0, 255]]), png([[200, 200, 0, 255]]), png([[200, 0, 0, 255]]), png([[0, 0, 200, 255]])];
  const names = rasters.map(digest);
  const text = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers:",
    "  - {id: back, name: Back, visible: true, opacity: 255}",
    "  - {id: hidden, name: Hidden, visible: false, opacity: 255}",
    "  - {id: zero, name: Zero, visible: true, opacity: 0}",
    "  - {id: front, name: Front, visible: true, opacity: 128}",
    "regions: []", "frames:",
    `  - {id: still, name: Still, durationMs: 100, cels: [{layer: front, png: .tkr-artwork-pixels/${names[3]}.png, offset: [0, 0]}, {layer: back, png: .tkr-artwork-pixels/${names[4]}.png, offset: [0, 0]}, {layer: hidden, png: .tkr-artwork-pixels/${names[1]}.png, offset: [0, 0]}, {layer: zero, png: .tkr-artwork-pixels/${names[2]}.png, offset: [0, 0]}], regions: [], recipe: null, overrides: []}`,
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const files: Record<string, Uint8Array> = { "Art/root.tkrart": new Uint8Array() };
  for (let index = 0; index < rasters.length; index += 1) files[`.tkr-artwork-pixels/${names[index]!}.png`] = rasters[index]!;
  const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: text, frameId: "still", fs: storage(files), signal: signal() });
  assertSuccess(result);
  deepEqual([...result.picture.rgba], [100, 0, 100, 255]);
});


test("case-fold-colliding payload directories are refused before reading payloads", async () => {
  const pixels = png([[1, 2, 3, 255]]);
  const name = digest(pixels);
  const reads: string[] = [];
  const base = storage({
    "Art/root.tkrart": new Uint8Array(),
    [`.tkr-artwork-pixels/${name}.png`]: pixels,
  }, reads);
  const fs = {
    ...base,
    listProject: async (projectId: string, path: string) => {
      const listed = await base.listProject(projectId, path);
      if (!listed.ok || path !== "") return listed;
      return { ok: true as const, value: [...listed.value, { name: ".TKR-ARTWORK-PIXELS", kind: "directory" as const }] };
    },
  };
  const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: source(name, name, name), frameId: "still", fs, signal: signal() });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("ambiguous"));
  deepEqual(reads, []);
});

test("both artwork preview entrypoints reject unsafe paths and confusable extensions before listing", async () => {
  let listings = 0;
  let reads = 0;
  const fs = {
    listProject: async () => { listings += 1; return { ok: true as const, value: [] }; },
    readProjectBounded: async () => { reads += 1; return { ok: false as const, error: { code: "not-found" as const, message: "unexpected read" } }; },
  };
  const sourceText = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []", "regions: []",
    "frames: [{id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}]",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  for (const sourcePath of ["https://art/root.tkrart", "./c:/art.tkrart", "Art/root.tKrart"]) {
    const accepted = await previewArtworkSource({ projectId: "p", sourcePath, sourceText, frameId: "still", fs, signal: signal() });
    equal(accepted.ok, false);
    const managed = await previewManagedArtworkSample({
      projectId: "p", sample: { source: sourcePath, frame: "still", region: "pixel" }, fs, signal: signal(),
    });
    equal(managed.ok, false);
  }
  const uppercase = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.TKRART", sourceText, frameId: "still", fs, signal: signal() });
  equal(uppercase.ok, true, "ASCII extension case remains accepted");
  equal(listings, 0);
  equal(reads, 0);
});

test("managed input-free selection still preflights cycles in other saved frames", async () => {
  const root = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []",
    "regions: [{id: pixel, name: Pixel}]", "frames:",
    "  - {id: empty, name: Empty, durationMs: 100, cels: [], regions: [{region: pixel, rect: [0, 0, 1, 1]}], recipe: null, overrides: []}",
    "  - {id: loop, name: Loop, durationMs: 100, cels: [], regions: [{region: pixel, rect: [0, 0, 1, 1]}], recipe: {inputs: [{sample: {source: Art/root.tkrart, frame: loop, region: pixel}, offset: [0, 0]}]}, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const reads: string[] = [];
  const fs = storage({ "Art/root.tkrart": new TextEncoder().encode(root) }, reads);
  const result = await previewManagedArtworkSample({
    projectId: "p", sample: { source: "Art/root.tkrart", frame: "empty", region: "pixel" }, fs, signal: signal(),
  });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("cycle"));
  deepEqual(reads, ["Art/root.tkrart"]);
});

test("linked payload paths are rejected before reading payloads", async () => {
  const pixels = png([[1, 2, 3, 255]]);
  const name = digest(pixels);
  const reads: string[] = [];
  const base = storage({
    "Art/root.tkrart": new Uint8Array(),
    [`.tkr-artwork-pixels/${name}.png`]: pixels,
  }, reads);
  const linkFs = {
    ...base,
    listProject: async (projectId: string, path: string) => {
      const listed = await base.listProject(projectId, path);
      if (!listed.ok || path !== "") return listed;
      return {
        ok: true as const,
        value: [...listed.value.filter((entry) => entry.name !== ".tkr-artwork-pixels"), { name: ".tkr-artwork-pixels", kind: "link" as const }],
      };
    },
  };
  const linked = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: source(name, name, name), frameId: "still", fs: linkFs, signal: signal() });
  equal(linked.ok, false);
  if (!linked.ok) assertCondition(linked.message.includes("crosses a link"));
  deepEqual(reads, []);
});


test("full managed preparation checks unreferenced frames of dependency sources", async () => {
  const header = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []",
    "regions: [{id: pixel, name: Pixel}]", "frames:",
  ];
  const root = [...header,
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [{region: pixel, rect: [0, 0, 1, 1]}], recipe: {inputs: [{sample: {source: Art/child.tkrart, frame: empty, region: pixel}, offset: [0, 0]}]}, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const child = [...header,
    "  - {id: empty, name: Empty, durationMs: 100, cels: [], regions: [{region: pixel, rect: [0, 0, 1, 1]}], recipe: null, overrides: []}",
    "  - {id: loop, name: Loop, durationMs: 100, cels: [], regions: [{region: pixel, rect: [0, 0, 1, 1]}], recipe: {inputs: [{sample: {source: Art/child.tkrart, frame: loop, region: pixel}, offset: [0, 0]}]}, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const fs = storage({ "Art/root.tkrart": new TextEncoder().encode(root), "Art/child.tkrart": new TextEncoder().encode(child) });
  const preview = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: root, frameId: "still", fs, signal: signal() });
  equal(preview.ok, true);
  const prepared = await prepareManagedArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: root, fs, signal: signal() });
  equal(prepared.ok, false);
  assertCondition(prepared.message.includes("cycle"));
});

test("a transitive all-frame managed recipe cycle is rejected before any image body read", async () => {
  const pixels = png([[1, 2, 3, 255]]);
  const name = digest(pixels);
  const root = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: [{id: ink, name: Ink, visible: true, opacity: 255}]",
    "regions: [{id: pixel, name: Pixel}]", "frames:",
    "  - id: still", "    name: Still", "    durationMs: 100",
    `    cels: [{layer: ink, png: .tkr-artwork-pixels/${name}.png, offset: [0, 0]}]`,
    "    regions: [{region: pixel, rect: [0, 0, 1, 1]}]",
    "    recipe: {inputs: [{sample: {source: Art/child.tkrart, frame: still, region: pixel}, offset: [0, 0]}]}",
    "    overrides: []", "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const child = root.replace("source: Art/child.tkrart", "source: Art/root.tkrart");
  const reads: string[] = [];
  const fs = storage({
    "Art/root.tkrart": new Uint8Array(),
    "Art/child.tkrart": new TextEncoder().encode(child),
    [`.tkr-artwork-pixels/${name}.png`]: pixels,
  }, reads);
  const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: root, frameId: "still", fs, signal: signal() });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("cycle"));
  deepEqual(reads, ["Art/child.tkrart"]);
});
test("missing transitive frame or region references and invalid UTF-8 refuse the preview", async () => {
  const root = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []", "regions: []", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: {inputs: [{sample: {source: Art/child.tkrart, frame: still, region: pixel}, offset: [0, 0]}]}, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const child = (frameId: string, includeRegion: boolean): string => [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []",
    includeRegion ? "regions: [{id: pixel, name: Pixel}]" : "regions: []", "frames:",
    `  - {id: ${frameId}, name: Child, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}`,
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  for (const testCase of [
    { bytes: new TextEncoder().encode(child("other", true)), message: "no frame named" },
    { bytes: new TextEncoder().encode(child("still", false)), message: "no region named" },
    { bytes: new Uint8Array([0xff]), message: "not valid UTF-8" },
  ]) {
    const reads: string[] = [];
    const fs = storage({ "Art/root.tkrart": new Uint8Array(), "Art/child.tkrart": testCase.bytes }, reads);
    const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: root, frameId: "still", fs, signal: signal() });
    equal(result.ok, false);
    if (!result.ok) assertCondition(result.message.includes(testCase.message));
    deepEqual(reads, ["Art/child.tkrart"]);
  }
});

test("cancellation after a bounded payload read prevents further work", async () => {
  let aborted = false;
  const canceledSignal: ReadSignal = { get aborted() { return aborted; }, addEventListener() {}, removeEventListener() {} };
  const pixels = [png([[1, 2, 3, 255]]), png([[4, 5, 6, 255]]), png([[7, 8, 9, 255]])];
  const names = pixels.map(digest);
  const reads: string[] = [];
  const files: Record<string, Uint8Array> = { "Art/root.tkrart": new Uint8Array() };
  for (let index = 0; index < pixels.length; index += 1) files[`.tkr-artwork-pixels/${names[index]!}.png`] = pixels[index]!;
  const base = storage(files, reads);
  const fs = {
    listProject: base.listProject,
    readProjectBounded: async (projectId: string, path: string, maxBytes: number, readSignal: ReadSignal) => {
      const result = await base.readProjectBounded(projectId, path, maxBytes, readSignal);
      aborted = true;
      return result;
    },
  };
  const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: source(names[0]!, names[1]!, names[2]!), frameId: "still", fs, signal: canceledSignal });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("cancelled"));
  equal(reads.length, 1);
});


test("transitive canvas aggregate refusal happens before any image payload is read", async () => {
  const child = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [3000, 3000]", "layers: []",
    "regions: [{id: pixel, name: Pixel}]", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [{region: pixel, rect: [0, 0, 1, 1]}], recipe: null, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const root = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [3000, 3000]", "layers: []",
    "regions: []", "frames:",
    "  - {id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: {inputs: [{sample: {source: Art/child.tkrart, frame: still, region: pixel}, offset: [0, 0]}]}, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const reads: string[] = [];
  const fs = storage({ "Art/root.tkrart": new Uint8Array(), "Art/child.tkrart": new TextEncoder().encode(child) }, reads);
  const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: root, frameId: "still", fs, signal: signal() });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("frame-canvas pixels"));
  deepEqual(reads, ["Art/child.tkrart"]);
});

test("selected blank accepted-text preview ignores other frame inputs but saved preparation validates them", async () => {
  const blank = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [2, 1]",
    "layers: []", "regions: []", "frames:",
    "  - {id: empty, name: Empty, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}",
    "  - {id: painted, name: Painted, durationMs: 100, cels: [], regions: [], recipe: {inputs: [{sample: {file: Art/missing.png, rect: [0, 0, 1, 1]}, offset: [0, 0]}]}, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const fs = { listProject: async () => { throw new Error("unexpected filesystem access"); }, readProjectBounded: async () => { throw new Error("unexpected filesystem access"); } };
  const result = await previewArtworkSource({ projectId: "p", sourcePath: "missing.tkrart", sourceText: blank, frameId: "empty", fs, signal: signal() });
  assertSuccess(result);
  deepEqual([...result.picture.rgba], [0, 0, 0, 0, 0, 0, 0, 0]);
  const saved = await prepareManagedArtworkSource({ projectId: "p", sourcePath: "missing.tkrart", fs: storage({ "missing.tkrart": new TextEncoder().encode(blank) }), signal: signal() });
  equal(saved.ok, false);
  if (!saved.ok) assertCondition(saved.message.includes("Art/missing.png"));
});

test("managed root bytes reduce the exact aggregate allowance for transitive manifests", async () => {
  const root = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []",
    "regions: [{id: root-pixel, name: Root Pixel}]",
    "frames: [{id: still, name: Still, durationMs: 100, cels: [], regions: [{region: root-pixel, rect: [0, 0, 1, 1]}], recipe: {inputs: [{sample: {source: Art/child.tkrart, frame: still, region: pixel}, offset: [0, 0]}]}, overrides: []}]",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const rootBytes = new TextEncoder().encode(root);
  const childBase = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []",
    "regions: [{id: pixel, name: Pixel}]",
    "frames: [{id: still, name: Still, durationMs: 100, cels: [], regions: [{region: pixel, rect: [0, 0, 1, 1]}], recipe: null, overrides: []}]",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const allowance = 4 * 1024 * 1024 - rootBytes.length;
  const exactChild = new TextEncoder().encode(`${childBase}#${"x".repeat(allowance - childBase.length - 2)}\n`);
  equal(exactChild.length, allowance);
  const overBudgetChild = new Uint8Array(exactChild.length + 1);
  overBudgetChild.set(exactChild);
  for (const childBytes of [exactChild, overBudgetChild]) {
    const reads: string[] = [];
    const limits = new Map<string, number>();
    const base = storage({ "Art/root.tkrart": rootBytes, "Art/child.tkrart": childBytes }, reads);
    const fs = {
      listProject: base.listProject,
      readProjectBounded: async (projectId: string, path: string, maxBytes: number, readSignal: ReadSignal) => {
        limits.set(path, maxBytes);
        return base.readProjectBounded(projectId, path, maxBytes, readSignal);
      },
    };
    const result = await previewManagedArtworkSample({
      projectId: "p", sample: { source: "Art/root.tkrart", frame: "still", region: "root-pixel" }, fs, signal: signal(),
    });
    equal(limits.get("Art/child.tkrart"), allowance, "dependency limit includes the saved root's bytes");
    deepEqual(reads, ["Art/root.tkrart", "Art/child.tkrart"]);
    if (childBytes === exactChild) assertManagedSuccess(result);
    else {
      equal(result.ok, false);
      if (!result.ok) assertCondition(result.message.includes("too large"));
      equal(reads.some((path) => path.includes(".tkr-artwork-pixels")), false);
    }
  }
});

test("managed sample options are snapshotted before asynchronous project listing", async () => {
  const pixels = png([[11, 22, 33, 255], [44, 55, 66, 255]]);
  const name = digest(pixels);
  const manifest = new TextEncoder().encode(managedManifest(name));
  const listStarted = deferred();
  const waitForList = deferred();
  const reads: string[] = [];
  const originalFs = storage({ "Art/root.tkrart": manifest, [`.tkr-artwork-pixels/${name}.png`]: pixels }, reads);
  const otherFs = storage({}, []);
  const originalSignal = signal();
  const options = {
    projectId: "original",
    sample: { source: "Art/root.tkrart", frame: "still", region: "crop" },
    fs: {
      ...originalFs,
      readProjectBounded: async (projectId: string, path: string, maxBytes: number, readSignal: ReadSignal) => {
        equal(projectId, "original");
        equal(readSignal, originalSignal);
        return originalFs.readProjectBounded(projectId, path, maxBytes, readSignal);
      },
      listProject: async (projectId: string, path: string) => {
        equal(projectId, "original");
        listStarted.resolve();
        await waitForList.promise;
        return originalFs.listProject(projectId, path);
      },
    },
    signal: originalSignal,
  };
  const resultPromise = previewManagedArtworkSample(options);
  await listStarted.promise;
  options.projectId = "changed";
  options.sample.source = "Other/root.tkrart";
  options.sample.frame = "changed";
  options.sample.region = "changed";
  options.fs = otherFs;
  const replacement = new AbortController();
  replacement.abort();
  options.signal = replacement.signal;
  waitForList.resolve();
  const result = await resultPromise;
  assertManagedSuccess(result);
  deepEqual(result.rect, [1, 1, 2, 1]);
  deepEqual(reads, ["Art/root.tkrart", `.tkr-artwork-pixels/${name}.png`]);
});

test("accepted-text preview keeps its original signal when the caller reuses its options", async () => {
  const blank = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []", "regions: []",
    "frames: [{id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}]",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  for (const abortOriginal of [true, false]) {
    const original = new AbortController();
    const replacement = new AbortController();
    const options = { projectId: "p", sourcePath: "Art/root.tkrart", sourceText: blank, frameId: "still", fs: storage({}, []), signal: original.signal };
    queueMicrotask(() => {
      (abortOriginal ? original : replacement).abort();
      options.signal = replacement.signal;
    });
    const result = await previewArtworkSource(options);
    equal(result.ok, !abortOriginal);
    if (result.ok) deepEqual([...result.picture.rgba], [0, 0, 0, 0]);
    else assertCondition(result.message.includes("cancelled"));
  }
});

test("managed payload digests and canonical PNG CRCs are checked before decoding", async () => {
  const valid = png([[1, 2, 3, 255], [4, 5, 6, 255]]);
  const malformedWrongDigest = new Uint8Array([0, 1, 2]);
  for (const testCase of [
    { name: "digest", bytes: malformedWrongDigest, digest: "0".repeat(64), message: "SHA-256" },
    { name: "CRC", bytes: (() => { const bytes = valid.slice(); bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1; return bytes; })(), digest: "", message: "CRC mismatch" },
  ]) {
    const name = testCase.digest || digest(testCase.bytes);
    const reads: string[] = [];
    const fs = storage({
      "Art/root.tkrart": new Uint8Array(),
      [`.tkr-artwork-pixels/${name}.png`]: testCase.bytes,
    }, reads);
    const result = await previewArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", sourceText: source(name, name, name), frameId: "still", fs, signal: signal() });
    equal(result.ok, false, `${testCase.name} must refuse the preview`);
    if (!result.ok) assertCondition(result.message.includes(testCase.message));
    if (!result.ok && testCase.name === "CRC") assertCondition(result.message.includes("Managed artwork payload"));
    equal(reads.length, 1, "aliases of one canonical image read only once");
  }
});

test("managed preview selects the requested later frame and its own region rectangle", async () => {
  const firstPixel = png([[1, 2, 3, 255]]);
  const laterPixel = png([[40, 50, 60, 255]]);
  const firstName = digest(firstPixel);
  const laterName = digest(laterPixel);
  const root = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [4, 3]",
    "layers: [{id: ink, name: Ink, visible: true, opacity: 255}]", "regions: [{id: crop, name: Crop}]",
    "frames:",
    `  - {id: first, name: First, durationMs: 100, cels: [{layer: ink, png: .tkr-artwork-pixels/${firstName}.png, offset: [0, 0]}], regions: [{region: crop, rect: [0, 0, 1, 1]}], recipe: null, overrides: []}`,
    `  - {id: later, name: Later, durationMs: 100, cels: [{layer: ink, png: .tkr-artwork-pixels/${laterName}.png, offset: [2, 1]}], regions: [{region: crop, rect: [2, 1, 1, 1]}], recipe: null, overrides: []}`,
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const reads: string[] = [];
  const fs = storage({
    "Art/root.tkrart": new TextEncoder().encode(root),
    [`.tkr-artwork-pixels/${firstName}.png`]: firstPixel,
    [`.tkr-artwork-pixels/${laterName}.png`]: laterPixel,
  }, reads);
  const result = await previewManagedArtworkSample({
    projectId: "p", sample: { source: "Art/root.tkrart", frame: "later", region: "crop" }, fs, signal: signal(),
  });
  assertManagedSuccess(result);
  deepEqual(result.rect, [2, 1, 1, 1]);
  deepEqual([...result.picture.rgba], [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 40, 50, 60, 255, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ]);
  equal(reads.includes(`.tkr-artwork-pixels/${firstName}.png`), true);
  equal(reads.includes(`.tkr-artwork-pixels/${laterName}.png`), true);
});
test("managed preview returns the full frame and exact non-square offset crop", async () => {
  const pixels = png([[11, 22, 33, 255], [44, 55, 66, 255]]);
  const name = digest(pixels);
  const reads: string[] = [];
  const fs = storage({ "Art/root.tkrart": new TextEncoder().encode(managedManifest(name)), [`.tkr-artwork-pixels/${name}.png`]: pixels }, reads);
  const result = await previewManagedArtworkSample({
    projectId: "p", sample: { source: "art/root.tkrart", frame: "still", region: "crop" }, fs, signal: signal(),
  });
  assertManagedSuccess(result);
  equal(result.picture.w, 4);
  equal(result.picture.h, 3);
  deepEqual([...result.picture.rgba], [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 11, 22, 33, 255, 44, 55, 66, 255, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ]);
  deepEqual(result.rect, [1, 1, 2, 1]);
  deepEqual(reads, ["Art/root.tkrart", `.tkr-artwork-pixels/${name}.png`]);
});

test("managed preview rejects missing, retired and incomplete references before image reads", async () => {
  const pixels = png([[1, 2, 3, 255], [4, 5, 6, 255]]);
  const name = digest(pixels);
  const cases = [
    { source: "Art/missing.tkrart", frame: "still", region: "crop", manifest: managedManifest(name), message: "does not exist", rootRead: false },
    { source: "Art/root.tkrart", frame: "old", region: "crop", manifest: managedManifest(name, { retiredFrame: true }), message: "no frame named", rootRead: true },
    { source: "Art/root.tkrart", frame: "still", region: "old", manifest: managedManifest(name, { retiredRegion: true }), message: "no region named", rootRead: true },
    { source: "Art/root.tkrart", frame: "still", region: "crop", manifest: managedManifest(name, { region: false }), message: "no region named", rootRead: true },
    { source: "Art/root.tkrart", frame: "still", region: "crop", manifest: managedManifest(name, { frameRegion: false }), message: "no rectangle", rootRead: true },
  ];
  for (const testCase of cases) {
    const reads: string[] = [];
    const fs = storage({
      "Art/root.tkrart": new TextEncoder().encode(testCase.manifest),
      [`.tkr-artwork-pixels/${name}.png`]: pixels,
    }, reads);
    const result = await previewManagedArtworkSample({
      projectId: "p", sample: { source: testCase.source, frame: testCase.frame, region: testCase.region }, fs, signal: signal(),
    });
    equal(result.ok, false);
    if (!result.ok) equal(result.message.includes(testCase.message), true, `${testCase.source}#${testCase.frame}/${testCase.region}: ${result.message}`);
    deepEqual(reads, testCase.rootRead ? ["Art/root.tkrart"] : []);
  }
});

test("managed preview reports unsupported bounded root reads without reading pixels", async () => {
  const pixels = png([[1, 2, 3, 255], [4, 5, 6, 255]]);
  const name = digest(pixels);
  const reads: string[] = [];
  const base = storage({ "Art/root.tkrart": new TextEncoder().encode(managedManifest(name)), [`.tkr-artwork-pixels/${name}.png`]: pixels }, reads);
  const fs = {
    listProject: base.listProject,
    readProjectBounded: async (_projectId: string, path: string) => {
      reads.push(path);
      return { ok: false as const, error: { code: "unavailable" as const, message: "bounded reads unavailable" } };
    },
  };
  const result = await previewManagedArtworkSample({
    projectId: "p", sample: { source: "Art/root.tkrart", frame: "still", region: "crop" }, fs, signal: signal(),
  });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("bounded reads unavailable"));
  deepEqual(reads, ["Art/root.tkrart"]);
});

test("managed preview bounds the root manifest before any image read", async () => {
  const pixels = png([[1, 2, 3, 255], [4, 5, 6, 255]]);
  const name = digest(pixels);
  const reads: string[] = [];
  const base = storage({ "Art/root.tkrart": new TextEncoder().encode(managedManifest(name)), [`.tkr-artwork-pixels/${name}.png`]: pixels }, reads);
  let requestedBound = 0;
  const fs = {
    listProject: base.listProject,
    readProjectBounded: async (_projectId: string, path: string, maxBytes: number) => {
      reads.push(path);
      requestedBound = maxBytes;
      return { ok: true as const, value: new Uint8Array(maxBytes + 1) };
    },
  };
  const result = await previewManagedArtworkSample({
    projectId: "p", sample: { source: "Art/root.tkrart", frame: "still", region: "crop" }, fs, signal: signal(),
  });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("4 MiB"));
  equal(requestedBound, 4 * 1024 * 1024);
  deepEqual(reads, ["Art/root.tkrart"]);
});

test("managed preview rejects cancellation after a bounded root read completes late", async () => {
  let aborted = false;
  const cancelled: ReadSignal = { get aborted() { return aborted; }, addEventListener() {}, removeEventListener() {} };
  const pixels = png([[1, 2, 3, 255], [4, 5, 6, 255]]);
  const name = digest(pixels);
  const rootBytes = new TextEncoder().encode(managedManifest(name));
  const reads: string[] = [];
  const base = storage({ "Art/root.tkrart": rootBytes, [`.tkr-artwork-pixels/${name}.png`]: pixels }, reads);
  const fs = {
    listProject: base.listProject,
    readProjectBounded: async (_projectId: string, path: string) => {
      reads.push(path);
      aborted = true;
      return { ok: true as const, value: rootBytes };
    },
  };
  const result = await previewManagedArtworkSample({
    projectId: "p", sample: { source: "Art/root.tkrart", frame: "still", region: "crop" }, fs, signal: cancelled,
  });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("cancelled"));
  deepEqual(reads, ["Art/root.tkrart"]);
});

test("managed preview preserves payload digest preflight", async () => {
  const pixels = png([[1, 2, 3, 255], [4, 5, 6, 255]]);
  const wrongName = "0".repeat(64);
  const reads: string[] = [];
  const fs = storage({
    "Art/root.tkrart": new TextEncoder().encode(managedManifest(wrongName)),
    [`.tkr-artwork-pixels/${wrongName}.png`]: pixels,
  }, reads);
  const result = await previewManagedArtworkSample({
    projectId: "p", sample: { source: "Art/root.tkrart", frame: "still", region: "crop" }, fs, signal: signal(),
  });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("SHA-256"));
  deepEqual(reads, ["Art/root.tkrart", `.tkr-artwork-pixels/${wrongName}.png`]);
});

test("both preview wrappers reject cancellation between composition and public return", async () => {
  const blank = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []",
    "regions: [{id: crop, name: Crop}]",
    "frames: [{id: still, name: Still, durationMs: 100, cels: [], regions: [{region: crop, rect: [0, 0, 1, 1]}], recipe: null, overrides: []}]",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const bytes = new TextEncoder().encode(blank);
  for (const managed of [false, true]) {
    const reads: string[] = [];
    const base = storage({ "Art/root.tkrart": bytes }, reads);
    const controller = new AbortController();
    const fs = {
      listProject: base.listProject,
      readProjectBounded: (_projectId: string, path: string) => {
        reads.push(path);
        // The root-read continuation can compose this input-free frame synchronously.
        // Cancel after that continuation, before the public wrapper resumes from composition.
        queueMicrotask(() => queueMicrotask(() => controller.abort()));
        return Promise.resolve({ ok: true as const, value: bytes });
      },
    };
    // Accepted text has no I/O: its composition runs before this already-queued cancellation.
    if (!managed) queueMicrotask(() => controller.abort());
    const result = managed
      ? await previewManagedArtworkSample({
        projectId: "p", sample: { source: "Art/root.tkrart", frame: "still", region: "crop" }, fs, signal: controller.signal,
      })
      : await previewArtworkSource({
        projectId: "p", sourcePath: "Art/root.tkrart", sourceText: blank, frameId: "still", fs, signal: controller.signal,
      });
    equal(result.ok, false);
    if (!result.ok) assertCondition(result.message.includes("cancelled"));
    deepEqual(reads, managed ? ["Art/root.tkrart"] : []);
  }
});
test("managed preparation fingerprints the full closure and lazily caches root frames", async () => {
  const managedPixels = png([[200, 10, 20, 255]]);
  const rasterPixels = png([[5, 180, 30, 255]]);
  const managedDigest = digest(managedPixels);
  const rootText = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [2, 1]", "layers: []",
    "regions: [{id: root-crop, name: Root Crop}]",
    "frames:",
    "  - id: first", "    name: First", "    durationMs: 100", "    cels: []",
    "    regions: [{region: root-crop, rect: [0, 0, 2, 1]}]",
    "    recipe: {inputs: [{sample: {source: Art/child.tkrart, frame: child, region: pixel}, offset: [0, 0]}, {sample: {file: Bitmap/raster.png, rect: [0, 0, 1, 1]}, offset: [1, 0]}]}",
    "    overrides: []",
    "  - {id: second, name: Second, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const childText = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]",
    "layers: [{id: ink, name: Ink, visible: true, opacity: 255}]",
    "regions: [{id: pixel, name: Pixel}]",
    `frames: [{id: child, name: Child, durationMs: 100, cels: [{layer: ink, png: .tkr-artwork-pixels/${managedDigest}.png, offset: [0, 0]}], regions: [{region: pixel, rect: [0, 0, 1, 1]}], recipe: null, overrides: []}]`,
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const rootBytes = new TextEncoder().encode(rootText);
  const childBytes = new TextEncoder().encode(childText);
  const base = storage({
    "Art/Root.tkrart": rootBytes,
    "Art/Child.tkrart": childBytes,
    [`.tkr-artwork-pixels/${managedDigest}.png`]: managedPixels,
    "Bitmap/raster.png": rasterPixels,
  });
  const controller = new AbortController();
  const prepared = await prepareManagedArtworkSource({
    projectId: "p", sourcePath: "art/root.tkrart", fs: base, signal: controller.signal,
  });
  if (!prepared.ok) throw new Error(`expected preparation success: ${prepared.message}`);
  equal(prepared.sourcePath, "Art/Root.tkrart");
  equal(prepared.inputs.size, 4);
  equal(prepared.inputs.get("Art/Root.tkrart")?.sha256, digest(rootBytes));
  equal(prepared.inputs.get("Art/Root.tkrart")?.byteLength, rootBytes.length);
  equal(prepared.inputs.get("Art/Child.tkrart")?.sha256, digest(childBytes));
  equal(prepared.inputs.get("Bitmap/raster.png")?.sha256, digest(rasterPixels));
  equal(prepared.inputs.get(`.tkr-artwork-pixels/${managedDigest}.png`)?.sha256, managedDigest);
  equal(prepared.compositionVisits, 3);
  deepEqual(prepared.resolveRegion("first", "root-crop"), { ok: true, rect: [0, 0, 2, 1] });
  equal(prepared.resolveRegion("missing", "root-crop").ok, false);
  const first = prepared.compose();
  if (!first.ok) throw new Error(`expected composition success: ${first.message}`);
  deepEqual([...first.frames.get("first")!.rgba], [200, 10, 20, 255, 5, 180, 30, 255]);
  deepEqual([...first.frames.get("second")!.rgba], [0, 0, 0, 0, 0, 0, 0, 0]);
  const again = prepared.compose();
  if (!again.ok) throw new Error(`expected cached composition success: ${again.message}`);
  equal(again.frames, first.frames);
  equal(again.frames.get("first"), first.frames.get("first"));
  equal(again.frames.get("first")!.rgba, first.frames.get("first")!.rgba);
  controller.abort();
  equal(prepared.compose().ok, false);
  const changedChildBytes = new TextEncoder().encode(`${childText}# non-pixel source edit\n`);
  const changedInputs = storage({
    "Art/Root.tkrart": rootBytes,
    "Art/Child.tkrart": changedChildBytes,
    [`.tkr-artwork-pixels/${managedDigest}.png`]: managedPixels,
    "Bitmap/raster.png": rasterPixels,
  });
  const changed = await prepareManagedArtworkSource({ projectId: "p", sourcePath: "Art/Root.tkrart", fs: changedInputs, signal: signal() });
  if (!changed.ok) throw new Error(`expected edited closure preparation success: ${changed.message}`);
  assertCondition(changed.inputs.get("Art/Child.tkrart")?.sha256 !== prepared.inputs.get("Art/Child.tkrart")?.sha256);
  equal(changed.inputs.get(`.tkr-artwork-pixels/${managedDigest}.png`)?.sha256, prepared.inputs.get(`.tkr-artwork-pixels/${managedDigest}.png`)?.sha256);
});

test("managed preparation refuses pre-cancelled requests before project I/O", async () => {
  const controller = new AbortController();
  controller.abort();
  const fs = {
    listProject: async () => { throw new Error("unexpected project listing"); },
    readProjectBounded: async () => { throw new Error("unexpected project read"); },
  };
  const result = await prepareManagedArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", fs, signal: controller.signal });
  equal(result.ok, false);
  if (!result.ok) assertCondition(result.message.includes("cancelled"));
});

test("managed preparation validates raster headers but defers pixel decoding", async () => {
  const bytes = png([[1, 2, 3, 255]]).subarray(0, 33);
  const text = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []", "regions: []",
    "frames: [{id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: {inputs: [{sample: {file: Bitmap/truncated.png, rect: [0, 0, 1, 1]}, offset: [0, 0]}]}, overrides: []}]",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const fs = storage({ "Art/root.tkrart": new TextEncoder().encode(text), "Bitmap/truncated.png": bytes });
  const prepared = await prepareManagedArtworkSource({ projectId: "p", sourcePath: "Art/root.tkrart", fs, signal: signal() });
  if (!prepared.ok) throw new Error(`header-only preparation should succeed: ${prepared.message}`);
  equal(prepared.compositionVisits, 1);
  const composed = prepared.compose();
  equal(composed.ok, false);
  if (!composed.ok) assertCondition(composed.message.includes("cannot be decoded"));
});

test("managed preparation snapshots request capabilities and original cancellation signal", async () => {
  const text = [
    "contract: artwork-source", "version: 1.0.0-pre.1", "canvas: [1, 1]", "layers: []", "regions: []",
    "frames: [{id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}]",
    "retired: {layers: [], frames: [], regions: []}", "",
  ].join("\n");
  const rootBytes = new TextEncoder().encode(text);
  const original = storage({ "Art/root.tkrart": rootBytes });
  const gate = deferred();
  const observed: string[] = [];
  const fs = {
    listProject: async (projectId: string, path: string) => {
      observed.push(`list:${projectId}:${path}`);
      if (path === "") await gate.promise;
      return original.listProject(projectId, path);
    },
    readProjectBounded: async (projectId: string, path: string, limit: number, readSignal: ReadSignal) => {
      observed.push(`read:${projectId}:${path}`);
      return original.readProjectBounded(projectId, path, limit, readSignal);
    },
  };
  const originalController = new AbortController();
  const replacementController = new AbortController();
  const originalSignal = originalController.signal;
  const options = { projectId: "original", sourcePath: "Art/root.tkrart", fs, signal: originalSignal };
  const pending = prepareManagedArtworkSource(options);
  options.projectId = "changed";
  options.sourcePath = "changed.tkrart";
  options.fs = { listProject: async () => { throw new Error("replacement capability used"); }, readProjectBounded: async () => { throw new Error("replacement capability used"); } };
  options.signal = replacementController.signal;
  gate.resolve();
  const prepared = await pending;
  if (!prepared.ok) throw new Error(`expected preparation success: ${prepared.message}`);
  equal(prepared.sourcePath, "Art/root.tkrart");
  assertCondition(observed.every((entry) => entry.includes(":original:")));
  originalController.abort();
  equal(prepared.compose().ok, false);
});
