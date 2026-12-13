import { setArtworkSourceOverrides, setArtworkSourceRecipe, type ArtworkOverride, type ArtworkRecipe } from "@tk-reawakened/native-data";
import type { DecodedTexture } from "@tk-reawakened/core";
import type { ReadSignal } from "@tk-reawakened/platform-services";
import { insertArtworkSourceLayer, readArtworkSource, type ArtworkLayer, type ArtworkSource } from "@tk-reawakened/native-data";
import type { ApplyResult } from "./binary-document.ts";
import { readBinaryDocumentModel } from "./binary-document-internal.ts";
import type { ArtworkSourceSnapshot } from "./artwork-source-document.ts";
import { artworkPixelCelKey, captureArtworkPixelCommand, type ArtworkPixelCelState, type ArtworkPixelDelta } from "./artwork-source-pixel-model.ts";
import {
  applyPixelEffect,
  createEmptyPixelRaster,
  drawPixelOperation,
  pixelRasterCanvasView,
  pixelRasterCrop,
  pixelRasterToDecoded,
  rasterFromDecoded,
  samplePixelRaster,
  type PixelRaster,
} from "./artwork-source-pixel-raster.ts";
import { previewArtworkSource, previewArtworkSourceCel, prepareManagedArtworkSource, validateEffectiveArtworkCelBounds, type WorkingArtworkCel } from "./artwork-source-preview.ts";
import type {
  ArtworkPixelAuthoring,
  ArtworkPixelBasis,
  ArtworkPixelEffectHandle,
  ArtworkPixelRect,
  ArtworkPixelScope,
  ArtworkPixelTarget,
  CreateArtworkPixelAuthoring,
  ArtworkPixelEffect,
  ArtworkPixelOperation,
} from "./artwork-source-pixel-types.ts";
import { changedPixelSpans } from "./artwork-source-pixel-model.ts";
import { ARTWORK_PIXEL_MAX_EFFECT_PIXELS, ARTWORK_PIXEL_MAX_RGBA_BYTES, ARTWORK_PIXEL_MAX_SPANS } from "./artwork-source-pixel-raster.ts";
import { attachArtworkPixelPreparation, type ArtworkPixelPreparationLease } from "./artwork-source-pixel-preparation.ts";

const MAX_CANVAS_DIMENSION = 8192;
const PIXEL_READER_LIMITS = Object.freeze({
  encodedBytes: ARTWORK_PIXEL_MAX_RGBA_BYTES,
  liveRgbaBytes: 2 * ARTWORK_PIXEL_MAX_RGBA_BYTES,
});
const READER_WORK_BYTES = PIXEL_READER_LIMITS.encodedBytes + PIXEL_READER_LIMITS.liveRgbaBytes;
type BasisData = { readonly revision: number; readonly target: ArtworkPixelTarget; readonly key: string };
type PreparedEffect = { readonly basis: ArtworkPixelBasis; readonly revision: number; readonly delta: ArtworkPixelDelta; readonly lease: ArtworkPixelPreparationLease };

function fail(message: string) { return { ok: false as const, message }; }
function validRgba(value: unknown): value is readonly number[] {
  return Array.isArray(value) && value.length === 4 && value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255);
}
function safeId(id: string): boolean { return typeof id === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(id); }
function sameTarget(a: ArtworkPixelTarget, b: ArtworkPixelTarget): boolean { return a.frameId === b.frameId && a.layerId === b.layerId; }
function validRect(rect: ArtworkPixelRect, width: number, height: number): boolean {
  return Array.isArray(rect) && rect.length === 4 && rect.every(Number.isSafeInteger) && rect[0]! >= 0 && rect[1]! >= 0 && rect[2]! > 0 && rect[3]! > 0
    && rect[0]! + rect[2]! <= width && rect[1]! + rect[3]! <= height;
}
function scopeRects(scope: ArtworkPixelScope, width: number, height: number): readonly ArtworkPixelRect[] | null {
  if (typeof scope !== "object" || scope === null) return null;
  const rects = scope.kind === "rectangle" ? [scope.rect] : scope.kind === "cells" ? scope.rects : null;
  if (!Array.isArray(rects) || rects.length === 0 || rects.length > ARTWORK_PIXEL_MAX_SPANS
    || rects.some((rect) => !validRect(rect, width, height))) return null;
  const pixels = rects.reduce((sum, [, , w, h]) => sum + w * h, 0);
  if (!Number.isSafeInteger(pixels) || pixels * 4 > ARTWORK_PIXEL_MAX_RGBA_BYTES) return null;
  return Object.freeze(rects.map((rect) => Object.freeze([rect[0], rect[1], rect[2], rect[3]] as const)));
}
function freezeScope(scope: ArtworkPixelScope): ArtworkPixelScope {
  if (scope.kind === "rectangle") return Object.freeze({ kind: "rectangle", rect: Object.freeze([...scope.rect] as [number, number, number, number]) });
  return Object.freeze({ kind: "cells", rects: Object.freeze(scope.rects.map((rect) => Object.freeze([...rect] as [number, number, number, number]))) });
}
function freezeEffect(effect: ArtworkPixelEffect): ArtworkPixelEffect {
  if (effect.kind === "overlay") return Object.freeze({
    ...effect,
    source: Object.freeze({ target: Object.freeze({ frameId: effect.source.target.frameId, layerId: effect.source.target.layerId }), scope: freezeScope(effect.source.scope) }),
  });
  if (effect.kind === "shadow") return Object.freeze({ ...effect, blockers: Object.freeze(effect.blockers.map((point) => Object.freeze([point[0], point[1]] as const))) });
  return Object.freeze({ ...effect });
}
function validEffect(effect: ArtworkPixelEffect): boolean {
  if (typeof effect !== "object" || effect === null) return false;
  const integerRange = (value: number, min: number, max: number): boolean => Number.isInteger(value) && value >= min && value <= max;
  switch (effect.kind) {
    case "overlay": return Number.isFinite(effect.opacity) && effect.opacity >= 0 && effect.opacity <= 100
      && typeof effect.source === "object" && effect.source !== null && typeof effect.source.target === "object" && effect.source.target !== null
      && typeof effect.source.target.frameId === "string" && typeof effect.source.target.layerId === "string";
    case "shade": return [effect.red, effect.green, effect.blue].every((value) => Number.isFinite(value) && Number.isInteger(value) && value >= -255 && value <= 255);
    case "grayscale": return true;
    case "blur": return integerRange(effect.radius, 1, 8);
    case "motion-blur": return Number.isFinite(effect.angle) && integerRange(effect.length, 1, 32);
    case "shadow": return Number.isFinite(effect.angle) && integerRange(effect.length, 1, 32)
      && Number.isFinite(effect.strength) && effect.strength >= 0 && effect.strength <= 100
      && Array.isArray(effect.blockers) && effect.blockers.length <= ARTWORK_PIXEL_MAX_SPANS
      && effect.blockers.every((point) => Array.isArray(point) && point.length === 2 && point.every(Number.isSafeInteger) && point[0] >= 0 && point[1] >= 0);
    case "texture": return integerRange(effect.seed, 0, 0xffff_ffff) && integerRange(effect.amount, 0, 255);
    case "pattern": return Number.isFinite(effect.coverage) && effect.coverage >= 0 && effect.coverage <= 100;
  }
}
function clonePicture(raster: PixelRaster): DecodedTexture | null { return pixelRasterToDecoded(raster); }
function outputExtentFits(raster: PixelRaster): boolean {
  const width = raster.right - raster.left;
  const height = raster.bottom - raster.top;
  return raster.left >= -MAX_CANVAS_DIMENSION && raster.left <= MAX_CANVAS_DIMENSION
    && raster.top >= -MAX_CANVAS_DIMENSION && raster.top <= MAX_CANVAS_DIMENSION
    && width <= MAX_CANVAS_DIMENSION && height <= MAX_CANVAS_DIMENSION
    && width * height <= ARTWORK_PIXEL_MAX_RGBA_BYTES / 4;
}
function deltaFor(
  frameId: string,
  layerId: string,
  before: PixelRaster,
  after: PixelRaster,
  existing: boolean,
  backup: ArtworkPixelCelState | null = null,
  insertion: ArtworkPixelDelta["insertion"] = null,
): ArtworkPixelDelta | null {
  const spans = changedPixelSpans(before, after);
  if (spans.length === 0) return null;
  if (spans.length > ARTWORK_PIXEL_MAX_SPANS || spans.length * 1024 > ARTWORK_PIXEL_MAX_RGBA_BYTES) return null;
  return {
    frameId,
    layerId,
    left: after.left,
    top: after.top,
    right: after.right,
    bottom: after.bottom,
    base: existing ? null : before,
    spans,
    backup,
    insertion,
  };
}

function validOperation(operation: ArtworkPixelOperation, width: number, height: number): boolean {
  if (typeof operation !== "object" || operation === null) return false;
  const point = (value: unknown): boolean => Array.isArray(value) && value.length === 2
    && value.every(Number.isSafeInteger) && value[0] >= 0 && value[0] < width && value[1] >= 0 && value[1] < height;
  switch (operation.type) {
    case "clear": return true;
    case "stroke": return (operation.tool === "pencil" || operation.tool === "eraser") && validRgba(operation.rgba)
      && Array.isArray(operation.points) && operation.points.length <= ARTWORK_PIXEL_MAX_SPANS && operation.points.every(point);
    case "shape": return ["line", "rectangle", "rectangle-filled", "ellipse", "ellipse-filled"].includes(operation.tool)
      && validRgba(operation.rgba) && point(operation.start) && point(operation.end);
    case "fill": case "replace": return validRgba(operation.rgba) && point(operation.seed);
    case "move": case "copy": return point(operation.destination);
    case "transform": {
      const transform = operation.operation;
      if (typeof transform !== "object" || transform === null) return false;
      if (transform.type === "scroll") return ["north", "south", "east", "west"].includes(transform.direction)
        && Number.isSafeInteger(transform.amount) && transform.amount >= 1;
      return transform.type === "transform" && [
        "rotate-90-clockwise", "rotate-180", "rotate-90-counterclockwise", "mirror-horizontal", "flip-vertical",
        "cut-upper-left", "cut-upper-right", "cut-lower-left", "cut-lower-right",
        "skew-right-wrap", "skew-left-wrap", "skew-right-broken", "skew-left-broken",
      ].includes(transform.transform);
    }
  }
}

function scopeSpanBytes(rects: readonly ArtworkPixelRect[]): number {
  let spans = 0;
  for (const [x, , width, height] of rects) {
    spans += (Math.floor((x + width - 1) / 256) - Math.floor(x / 256) + 1) * height;
    if (spans > ARTWORK_PIXEL_MAX_SPANS) return Infinity;
  }
  return spans * 1024;
}

/** Binds bounded native-pixel work to this accepted BinaryDocument instance and its revisions. */
export const createArtworkPixelAuthoring: CreateArtworkPixelAuthoring = (document, { fs }) => {
  const identity = document.identity;
  const preparation = attachArtworkPixelPreparation(document);
  const basisRecords = new WeakMap<ArtworkPixelBasis, BasisData>();
  const effectRecords = new WeakMap<ArtworkPixelEffectHandle, PreparedEffect>();
  let activeBasis: ArtworkPixelBasis | null = null;
  let activeEffect: ArtworkPixelEffectHandle | null = null;
  let applyingEffect: PreparedEffect | null = null;
  let disposed = false;
  let previewRequest = 0;
  const current = (revision: number): boolean => !disposed && document.editRevision === revision;
  const rejection = (message: string): ApplyResult => ({ ok: false, rejection: { reason: "invalid", message } });
  const targetExists = (artwork: ArtworkSource, target: ArtworkPixelTarget): boolean =>
    artwork.frames.some((frame) => frame.id === target.frameId) && artwork.layers.some((layer) => layer.id === target.layerId);
  const dropBasis = (): void => {
    if (activeBasis === null) return;
    const data = basisRecords.get(activeBasis);
    if (data !== undefined) preparation.release(data.key);
    basisRecords.delete(activeBasis);
    activeBasis = null;
  };
  const dropEffect = (): void => {
    if (activeEffect === null) return;
    const record = effectRecords.get(activeEffect);
    effectRecords.delete(activeEffect);
    activeEffect = null;
    if (record !== undefined && record !== applyingEffect) record.lease.release();
  };
  const unsubscribe = document.subscribe(() => {
    if (activeBasis !== null && basisRecords.get(activeBasis)?.revision !== document.editRevision) dropBasis();
    if (activeEffect !== null && effectRecords.get(activeEffect)?.revision !== document.editRevision) dropEffect();
  });
  const rasterFor = async (revision: number, target: ArtworkPixelTarget, signal: ReadSignal): Promise<PixelRaster | null> => {
    if (!current(revision) || signal.aborted) return null;
    const key = artworkPixelCelKey(target.frameId, target.layerId);
    const cached = preparation.cached(key);
    if (cached !== null) return cached;
    const stored = readBinaryDocumentModel(document, revision, (model) => model.pixels.cels.get(key)?.raster ?? null);
    if (!stored.ok) return null;
    if (stored.value !== null) return stored.value;
    const snapshot = document.getSnapshot();
    if (!targetExists(snapshot.artwork, target)) return null;
    const frame = snapshot.artwork.frames.find((item) => item.id === target.frameId)!;
    if (!frame.cels.some((cel) => cel.layer === target.layerId)) return createEmptyPixelRaster();
    const result = await previewArtworkSourceCel({
      projectId: identity.projectId, sourcePath: identity.path, sourceText: snapshot.sourceText,
      frameId: target.frameId, layerId: target.layerId, fs, signal,
    }, PIXEL_READER_LIMITS);
    if (!result.ok || signal.aborted || !current(revision)) return null;
    const captured = rasterFromDecoded(result.picture, result.offset);
    return captured.ok && outputExtentFits(captured.raster) ? captured.raster : null;
  };
  const basisRaster = (basis: ArtworkPixelBasis, target: ArtworkPixelTarget): { readonly data: BasisData; readonly raster: PixelRaster } | null => {
    const data = basisRecords.get(basis);
    if (basis !== activeBasis || data === undefined || !current(data.revision) || !sameTarget(data.target, target)) return null;
    const raster = preparation.cached(data.key);
    return raster === null ? null : { data, raster };
  };
  const effectiveBounds = (revision: number, artwork: ArtworkSource, replacements: readonly ArtworkPixelCelState[]): string | null => {
    const replaced = new Set(replacements.map((cel) => artworkPixelCelKey(cel.frameId, cel.layerId)));
    const checked = readBinaryDocumentModel(document, revision, (model) => {
      function* bounds() {
        for (const [key, cel] of model.pixels.cels) {
          if (replaced.has(key)) continue;
          yield { frameId: cel.frameId, layerId: cel.layerId, w: cel.raster.right - cel.raster.left, h: cel.raster.bottom - cel.raster.top, offset: [cel.raster.left, cel.raster.top] as const };
        }
        for (const cel of replacements) yield { frameId: cel.frameId, layerId: cel.layerId, w: cel.raster.right - cel.raster.left, h: cel.raster.bottom - cel.raster.top, offset: [cel.raster.left, cel.raster.top] as const };
      }
      return validateEffectiveArtworkCelBounds(artwork, bounds());
    });
    return !checked.ok ? "The artwork changed before its effective cels could be checked." : checked.value.ok ? null : checked.value.message;
  };
  const workingMap = (
    revision: number, snapshot: ArtworkSourceSnapshot, frameId: string | null,
    replacements: readonly ArtworkPixelCelState[], includeHidden: boolean, lease: ArtworkPixelPreparationLease, otherBytes: number,
  ): { readonly cels: Map<string, WorkingArtworkCel>; readonly bytes: number } | null => {
    const replaced = new Set(replacements.map((cel) => artworkPixelCelKey(cel.frameId, cel.layerId)));
    const visible = new Set(snapshot.artwork.layers.filter((layer) => layer.visible).map((layer) => layer.id));
    const selected = (cel: ArtworkPixelCelState): boolean => (frameId === null || cel.frameId === frameId) && (includeHidden || visible.has(cel.layerId));
    const result = readBinaryDocumentModel(document, revision, (model) => {
      function* cels() {
        for (const [key, cel] of model.pixels.cels) if (!replaced.has(key) && selected(cel)) yield cel;
        for (const cel of replacements) if (selected(cel)) yield cel;
      }
      let bytes = 0;
      for (const cel of cels()) {
        bytes += (cel.raster.right - cel.raster.left) * (cel.raster.bottom - cel.raster.top) * 4;
        if (!Number.isSafeInteger(bytes) || bytes > ARTWORK_PIXEL_MAX_RGBA_BYTES) return null;
      }
      // The reader's live-RGBA allowance includes these staged cel copies.
      if (!lease.reserveWorking(otherBytes + READER_WORK_BYTES)) return null;
      const staged = new Map<string, WorkingArtworkCel>();
      for (const cel of cels()) {
        const picture = clonePicture(cel.raster);
        if (picture === null) return null;
        staged.set(artworkPixelCelKey(cel.frameId, cel.layerId), { picture, offset: [cel.raster.left, cel.raster.top] });
      }
      return { cels: staged, bytes };
    });
    return result.ok ? result.value : null;
  };
  const previewFrame = (sourceText: string, frameId: string, workingCels: ReadonlyMap<string, WorkingArtworkCel>, signal: ReadSignal) =>
    previewArtworkSource({ projectId: identity.projectId, sourcePath: identity.path, sourceText, frameId, fs, signal, workingCels }, PIXEL_READER_LIMITS);
  const closureProblem = async (sourceText: string, workingCels: ReadonlyMap<string, WorkingArtworkCel>, signal: ReadSignal): Promise<string | null> => {
    const result = await prepareManagedArtworkSource({ projectId: identity.projectId, sourcePath: identity.path, sourceText, fs, signal, workingCels }, PIXEL_READER_LIMITS);
    if (!result.ok) return result.message;
    // Structural preparation validates bytes; acceptance also requires every dependency to decode under the same bounds.
    const composed = result.compose();
    return composed.ok ? null : composed.message;
  };
  const makeApply = (delta: ArtworkPixelDelta): ApplyResult => {
    const captured = captureArtworkPixelCommand({ type: "artwork-source-pixel-delta", delta });
    return captured === null ? rejection("The prepared pixel capture is invalid.") : document.apply(captured);
  };
  const previewDraft = async (revision: number, frameId: string, recipe: ArtworkRecipe | null | undefined,
    overrides: readonly ArtworkOverride[] | undefined, signal: ReadSignal) => {
    const lease = await preparation.acquire(signal);
    if (lease === null) return fail("The recipe draft preview was cancelled.");
    try {
      if (!current(revision) || signal.aborted) return fail("The artwork changed; preview the current recipe draft again.");
      const snapshot = document.getSnapshot();
      const frame = snapshot.artwork.frames.find((candidate) => candidate.id === frameId);
      if (frame === undefined) return fail("The selected artwork frame no longer exists.");
      let sourceText = snapshot.sourceText;
      if (recipe !== undefined && JSON.stringify(frame.recipe) !== JSON.stringify(recipe)) {
        const result = setArtworkSourceRecipe(sourceText, frameId, recipe);
        if (!result.ok) return fail(result.problems.map((item) => item.message).join("\n"));
        sourceText = result.text;
      }
      if (overrides !== undefined && JSON.stringify(frame.overrides) !== JSON.stringify(overrides)) {
        const result = setArtworkSourceOverrides(sourceText, frameId, overrides);
        if (!result.ok) return fail(result.problems.map((item) => item.message).join("\n"));
        sourceText = result.text;
      }
      const staged = workingMap(revision, snapshot, null, [], false, lease, 0);
      if (staged === null) return fail("The staged frame exceeds the bounded preview memory limit.");
      const result = await previewFrame(sourceText, frameId, staged.cels, signal);
      if (!result.ok) return fail(result.message);
      if (signal.aborted || !current(revision)) return fail("The artwork changed while the recipe draft preview was prepared.");
      return { ok: true as const, picture: result.picture, basis: null };
    } finally { lease.release(); }
  };

  const port: ArtworkPixelAuthoring = {
    async preview({ revision, frameId, layerId, projection }, signal) {
      if (layerId !== null) dropEffect();
      const request = layerId === null ? null : ++previewRequest;
      const currentRequest = (): boolean => current(revision) && (request === null || request === previewRequest);
      const lease = await preparation.acquire(signal);
      if (lease === null) return fail("The pixel preview was cancelled.");
      try {
        if (!currentRequest() || !Number.isSafeInteger(revision)) return fail("The artwork changed; refresh the pixel preview.");
        const snapshot = document.getSnapshot();
        if (!snapshot.artwork.frames.some((frame) => frame.id === frameId)) return fail("The selected artwork frame no longer exists.");
        if (layerId !== null && !snapshot.artwork.layers.some((layer) => layer.id === layerId)) return fail("The selected artwork layer no longer exists.");
        if (projection !== "cel" && projection !== "composite") return fail("The artwork projection is invalid.");
        if (projection === "cel" && layerId === null) return fail("Cel projection requires a selected layer.");
        const canvasBytes = snapshot.artwork.canvas[0] * snapshot.artwork.canvas[1] * 4;
        let picture: DecodedTexture | null = null;
        if (projection === "composite") {
          const staged = workingMap(revision, snapshot, null, [], false, lease, 0);
          if (staged === null) return fail("The staged frame exceeds the bounded preview memory limit.");
          const result = await previewFrame(snapshot.sourceText, frameId, staged.cels, signal);
          if (!result.ok) return fail(result.message);
          if (signal.aborted || !currentRequest()) return fail("The artwork changed while the preview was prepared.");
          picture = result.picture;
          if (layerId === null) return { ok: true, picture, basis: null };
        }
        if (!lease.reserveWorking(3 * ARTWORK_PIXEL_MAX_RGBA_BYTES + canvasBytes)) return fail("The cel exceeds the bounded preview preparation budget.");
        const target = Object.freeze({ frameId, layerId: layerId! });
        const raster = await rasterFor(revision, target, signal);
        if (raster === null || signal.aborted || !currentRequest()) return fail("The artwork cel could not be captured at this revision.");
        dropBasis();
        const key = artworkPixelCelKey(frameId, layerId!);
        if (!preparation.retain(key, raster)) return fail("The artwork cel exceeds the shared preview capture budget.");
        const basis = Object.freeze({}) as ArtworkPixelBasis;
        basisRecords.set(basis, { revision, target, key });
        activeBasis = basis;
        picture ??= pixelRasterCanvasView(raster, snapshot.artwork.canvas[0], snapshot.artwork.canvas[1]);
        if (picture === null) { dropBasis(); return fail("The artwork cel exceeds the bounded preview size."); }
        return { ok: true, picture, basis };
      } finally { lease.release(); }
    },
    previewDraft: ({ revision, frameId, recipe, overrides }, signal) => previewDraft(revision, frameId, recipe, overrides, signal),
    async sample({ basis, target, point }, signal) {
      const captured = basisRaster(basis, target);
      if (captured === null || signal.aborted) return fail("The pixel sample basis is stale.");
      const [width, height] = document.getSnapshot().artwork.canvas;
      if (!Number.isSafeInteger(point[0]) || !Number.isSafeInteger(point[1]) || point[0] < 0 || point[1] < 0 || point[0] >= width || point[1] >= height) return fail("The sample point is outside the canvas.");
      return { ok: true, rgba: samplePixelRaster(captured.raster, point[0], point[1]) };
    },
    async apply({ basis, target, scope, operation }, signal) {
      dropEffect();
      const lease = preparation.tryAcquire();
      if (lease === null) return rejection("Pixel authoring is busy or disposed.");
      try {
        const stableTarget = Object.freeze({ frameId: target.frameId, layerId: target.layerId });
        const captured = basisRaster(basis, stableTarget);
        if (captured === null || signal.aborted) return rejection("The pixel edit basis is stale.");
        const { data, raster } = captured;
        const snapshot = document.getSnapshot();
        const [width, height] = snapshot.artwork.canvas;
        const rects = scopeRects(scope, width, height);
        if (rects === null || !validOperation(operation, width, height)) return rejection("The pixel operation or exact selected scope is invalid or exceeds its limit.");
        const fillBytes = operation.type === "fill"
          ? rects.reduce((sum, [, , w, h]) => sum + w * h * 4, 0) + Math.ceil(width * height / 8) : 0;
        if (!lease.borrow([raster]) || !lease.reserveWorking(ARTWORK_PIXEL_MAX_RGBA_BYTES + fillBytes)) return rejection("The pixel edit exceeds the bounded preparation budget.");
        const next = drawPixelOperation(raster, scope, operation, width, height);
        if (!next.ok) return rejection(next.message);
        if (!outputExtentFits(next.raster)) return rejection("The effective cel extent exceeds the bounded native-pixel limits.");
        const key = artworkPixelCelKey(stableTarget.frameId, stableTarget.layerId);
        const existing = readBinaryDocumentModel(document, data.revision, (model) => model.pixels.cels.has(key));
        if (!existing.ok) return rejection("The artwork changed before this pixel edit could be captured.");
        const delta = deltaFor(stableTarget.frameId, stableTarget.layerId, raster, next.raster, existing.value);
        if (delta === null) return { ok: false, rejection: { reason: "invalid", message: "The pixel operation made no change.", unchanged: true } };
        const replacement: ArtworkPixelCelState = { ...stableTarget, raster: next.raster };
        const boundsProblem = effectiveBounds(data.revision, snapshot.artwork, [replacement]);
        if (boundsProblem !== null) return rejection(boundsProblem);
        const staged = workingMap(data.revision, snapshot, null, [replacement], false, lease, delta.spans.length * 1024);
        if (staged === null) return rejection("The effective frame exceeds the bounded pixel-work budget.");
        const preview = await previewFrame(snapshot.sourceText, stableTarget.frameId, staged.cels, signal);
        if (!preview.ok) return rejection(preview.message);
        if (signal.aborted || !current(data.revision)) return rejection("The artwork changed before the pixel edit could be accepted.");
        return makeApply(delta);
      } finally { lease.release(); }
    },
    async addLayer({ revision, layerId, name }, signal) {
      dropEffect();
      const lease = preparation.tryAcquire();
      if (lease === null) return rejection("Pixel authoring is busy or disposed.");
      try {
        if (!current(revision) || signal.aborted) return rejection("The artwork changed before the layer could be added.");
        const snapshot = document.getSnapshot();
        if (!safeId(layerId) || typeof name !== "string" || name.trim() === "" || snapshot.artwork.layers.length >= 128
          || snapshot.artwork.layers.some((layer) => layer.id === layerId) || snapshot.artwork.retired.layers.includes(layerId)) return rejection("The paint layer ID is invalid, active or retired, or the layer limit has been reached.");
        const layer: ArtworkLayer = { id: layerId, name, visible: true, opacity: 255 };
        const inserted = insertArtworkSourceLayer(snapshot.sourceText, layer);
        if (!inserted.ok) return rejection(inserted.problems.map((problem) => problem.message).join("; "));
        const staged = workingMap(revision, snapshot, null, [], true, lease, 0);
        if (staged === null) return rejection("The effective artwork exceeds the bounded closure preparation budget.");
        const problem = await closureProblem(inserted.text, staged.cels, signal);
        if (problem !== null) return rejection(problem);
        if (signal.aborted || !current(revision)) return rejection("The artwork changed before the layer could be added.");
        const command = captureArtworkPixelCommand({ type: "artwork-source-pixel-layer", insertion: { layer } });
        return command === null ? rejection("The prepared layer capture is invalid.") : document.apply(command);
      } finally { lease.release(); }
    },
    async prepareEffect({ basis, target, scope, effect, projection, backupLayerId, backupLayerName }, signal) {
      dropEffect();
      const lease = preparation.tryAcquire();
      if (lease === null) return fail("Pixel authoring is busy or disposed.");
      let retained = false;
      try {
        const stableTarget = Object.freeze({ frameId: target.frameId, layerId: target.layerId });
        const captured = basisRaster(basis, stableTarget);
        if (captured === null || signal.aborted) return fail("The effect basis is stale.");
        const { data, raster } = captured;
        const snapshot = document.getSnapshot();
        const [width, height] = snapshot.artwork.canvas;
        const rects = scopeRects(scope, width, height);
        if (rects === null || !validEffect(effect)) return fail("The effect scope or parameters are invalid or exceed their supported ranges.");
        if (rects.some((rect) => rect[2] * rect[3] > ARTWORK_PIXEL_MAX_EFFECT_PIXELS)) return fail("The effect scope exceeds the bounded scratch-memory budget.");
        if (effect.kind === "shadow" && rects.some((rect) => effect.blockers.some(([x, y]) => x >= rect[2] || y >= rect[3]))) return fail("A shadow blocker is outside the effect scope.");
        if (projection !== "cel" && projection !== "composite") return fail("The effect projection is invalid.");
        const overlayRects = effect.kind === "overlay" ? scopeRects(effect.source.scope, width, height) : null;
        if (effect.kind === "overlay" && (overlayRects === null || effect.source.scope.kind !== "rectangle" || overlayRects.length !== 1 || !targetExists(snapshot.artwork, effect.source.target)
          || overlayRects[0]![2] * overlayRects[0]![3] > ARTWORK_PIXEL_MAX_EFFECT_PIXELS
          || rects.some((rect) => rect[2] !== overlayRects[0]![2] || rect[3] !== overlayRects[0]![3]))) return fail("Overlay requires one explicit source rectangle matching every destination cell.");
        const stableEffect = freezeEffect(effect);
        if (!safeId(backupLayerId) || typeof backupLayerName !== "string" || backupLayerName.trim() === "" || snapshot.artwork.layers.length >= 128
          || snapshot.artwork.layers.some((layer) => layer.id === backupLayerId) || snapshot.artwork.retired.layers.includes(backupLayerId)) return fail("The hidden-original layer ID is invalid, active or retired, or the layer limit has been reached.");
        const changedBytes = scopeSpanBytes(rects);
        const scratchBytes = rects.reduce((maximum, rect) => Math.max(maximum, rect[2] * rect[3] * 32), 0);
        const overlayBytes = overlayRects === null ? 0 : overlayRects[0]![2] * overlayRects[0]![3] * 4;
        const overlayReadBytes = overlayRects === null ? 0 : 3 * ARTWORK_PIXEL_MAX_RGBA_BYTES;
        if (!lease.borrow([raster]) || !lease.reserveWorking(Math.max(changedBytes + scratchBytes, overlayReadBytes) + overlayBytes)) return fail("The effect exceeds the bounded preparation budget.");
        let overlay: { width: number; height: number; pixels: ArrayLike<number> } | null = null;
        if (stableEffect.kind === "overlay") {
          const source = await rasterFor(data.revision, stableEffect.source.target, signal);
          if (source === null || signal.aborted || !current(data.revision)) return fail("The overlay source changed while it was being prepared.");
          if (!lease.borrow([raster, source])) return fail("The borrowed effect cels exceed the preparation budget.");
          const picture = pixelRasterCrop(source, overlayRects![0]!);
          if (picture === null) return fail("The overlay source exceeds the bounded effect limit.");
          overlay = { width: picture.w, height: picture.h, pixels: picture.rgba };
        }
        let effected = raster;
        const changedKeys = new Set<string>();
        for (const rect of rects) {
          const result = applyPixelEffect(effected, rect, stableEffect, overlay);
          if (!result.ok) return fail(result.message);
          effected = result.raster;
          for (const key of result.raster.changedKeys ?? []) changedKeys.add(key);
        }
        overlay = null;
        effected = { ...effected, changedKeys };
        if (!outputExtentFits(effected)) return fail("The effect result exceeds the bounded cel extent.");
        const backup: ArtworkPixelCelState | null = raster.right === raster.left || raster.bottom === raster.top
          ? null : { frameId: stableTarget.frameId, layerId: backupLayerId, raster };
        const replacement: ArtworkPixelCelState = { ...stableTarget, raster: effected };
        const layer: ArtworkLayer = { id: backupLayerId, name: backupLayerName, visible: false, opacity: 255 };
        const existing = readBinaryDocumentModel(document, data.revision, (model) => model.pixels.cels.has(artworkPixelCelKey(stableTarget.frameId, stableTarget.layerId)));
        if (!existing.ok) return fail("The artwork changed before the effect could be captured.");
        const delta = deltaFor(stableTarget.frameId, stableTarget.layerId, raster, effected, existing.value, backup, { layer });
        const inserted = delta === null ? null : insertArtworkSourceLayer(snapshot.sourceText, layer);
        if (inserted !== null && !inserted.ok) return fail(inserted.problems.map((problem) => problem.message).join("; "));
        const sourceText = inserted === null ? snapshot.sourceText : inserted.text;
        const parsed = readArtworkSource(sourceText);
        if (!parsed.ok) return fail("The effect layer could not be represented in the artwork source.");
        const replacements = delta === null ? [] : backup === null ? [replacement] : [replacement, backup];
        const problem = effectiveBounds(data.revision, parsed.artwork, replacements);
        if (problem !== null) return fail(problem);
        let workingCels: ReadonlyMap<string, WorkingArtworkCel> | null = null;
        if (delta !== null || projection === "composite") {
          const staged = workingMap(data.revision, snapshot, null, replacements, delta !== null, lease, changedBytes);
          if (staged === null) return fail("The effective effect artwork exceeds the preparation budget.");
          workingCels = staged.cels;
        }
        if (delta !== null) {
          const closure = await closureProblem(sourceText, workingCels!, signal);
          if (closure !== null) return fail(closure);
          if (signal.aborted || !current(data.revision)) return fail("The artwork changed while the effect closure was checked.");
        }
        let picture: DecodedTexture | null;
        if (projection === "cel") {
          picture = pixelRasterCanvasView(effected, width, height);
          if (picture === null) return fail("The effect result exceeds the bounded preview size.");
        } else {
          const preview = await previewFrame(sourceText, stableTarget.frameId, workingCels!, signal);
          if (!preview.ok) return fail(preview.message);
          picture = preview.picture;
        }
        if (signal.aborted || !current(data.revision)) return fail("The artwork changed while the effect preview was prepared.");
        if (delta === null) return { ok: true, picture, handle: null };
        const handle = Object.freeze({}) as ArtworkPixelEffectHandle;
        effectRecords.set(handle, { basis, revision: data.revision, delta, lease });
        activeEffect = handle;
        retained = true;
        return { ok: true, picture, handle };
      } finally { if (!retained) lease.release(); }
    },
    async applyEffect(handle, signal) {
      const record = effectRecords.get(handle);
      if (disposed || handle !== activeEffect || record === undefined || record.basis !== activeBasis) return rejection("The effect preview is stale or cancelled.");
      applyingEffect = record;
      try {
        if (signal.aborted || !current(record.revision)) return rejection("The artwork changed before the effect could be accepted.");
        return makeApply(record.delta);
      } finally {
        dropEffect();
        applyingEffect = null;
        record.lease.release();
      }
    },
    cancelEffect(handle) { if (handle === activeEffect) dropEffect(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      previewRequest += 1;
      unsubscribe();
      dropEffect();
      dropBasis();
      preparation.close();
    },
  };
  return port;
};
