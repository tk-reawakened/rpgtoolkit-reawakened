import { decodeTexture, foldPath, inspectCanonicalArtworkPng, imageDimensions, utf8Decode, utf8Encode, type DecodedTexture } from "@tk-reawakened/core";
import { readArtworkSourceWithMetrics, type ArtworkFrame, type ArtworkSource, type ArtworkSourceReadWithMetricsResult, type NativeTileSample } from "@tk-reawakened/native-data";
import type { DirectoryEntry, FileSystemService, ReadSignal } from "@tk-reawakened/platform-services";
import { sha256Hex } from "./document-history.ts";
import { createArtworkSourcePreviewBudget } from "./artwork-source-preview-budget.ts";

const MAX_YAML_BYTES = 4 * 1024 * 1024;
const MAX_CORE_NODES = 32_768;
const MAX_DIMENSION = 8_192;
const MAX_IMAGE_PIXELS = 16_777_216;
const MAX_ENCODED_BYTES = 512 * 1024 * 1024;
const MAX_FILE_BYTES = 128 * 1024 * 1024;
const MAX_RASTER_PIXELS = 16_777_216;
const MAX_CANVAS_PIXELS = 16_777_216;
const MAX_VISITS = 67_108_864;
const MAX_LIVE_RGBA_BYTES = 256 * 1024 * 1024;
type PreviewFs = Pick<FileSystemService, "listProject" | "readProjectBounded">;
type PreviewIoOptions = { readonly projectId: string; readonly fs: PreviewFs; readonly signal: ReadSignal };
export interface ArtworkSourcePreviewOptions extends PreviewIoOptions {
  readonly sourcePath: string;
  readonly sourceText: string;
  readonly frameId: string;
}
export type ArtworkSourcePreviewResult =
  | { readonly ok: true; readonly picture: DecodedTexture }
  | { readonly ok: false; readonly message: string };
export type ManagedArtworkSample = Extract<NativeTileSample, { readonly source: string }>;
export interface ManagedArtworkSamplePreviewOptions extends PreviewIoOptions {
  readonly sample: ManagedArtworkSample;
}
export type ManagedArtworkSamplePreviewResult =
  | { readonly ok: true; readonly picture: DecodedTexture; readonly rect: readonly [number, number, number, number] }
  | { readonly ok: false; readonly message: string };
export interface ArtworkSourceInput { readonly sha256: string; readonly byteLength: number }
export type ArtworkSourceFramesResult =
  | { readonly ok: false; readonly message: string }
  | { readonly ok: true; readonly frames: ReadonlyMap<string, DecodedTexture> };
export type ArtworkSourceRegionResult =
  | { readonly ok: false; readonly message: string }
  | { readonly ok: true; readonly rect: readonly [number, number, number, number] };
export type PreparedManagedArtworkSourceResult =
  | { readonly ok: false; readonly message: string }
  | {
      readonly ok: true;
      readonly sourcePath: string;
      readonly artwork: ArtworkSource;
      readonly inputs: ReadonlyMap<string, ArtworkSourceInput>;
      readonly compositionVisits: number;
      readonly resolveRegion: (frameId: string, regionId: string) => ArtworkSourceRegionResult;
      readonly compose: () => ArtworkSourceFramesResult;
    };
export interface PrepareManagedArtworkSourceOptions extends PreviewIoOptions { readonly sourcePath: string }
type ParsedArtworkSource = Extract<ArtworkSourceReadWithMetricsResult, { readonly ok: true }>;
type CompositionOptions = PreviewIoOptions & { readonly sourcePath: string; readonly frameId?: string };
type ResolvedPath = { readonly path: string; readonly key: string };
type LoadedSource = { readonly path: ResolvedPath; readonly artwork: ArtworkSource };
type PreparedRoot = { readonly path: ResolvedPath; readonly listings: Map<string, readonly DirectoryEntry[]> };
type ImageRecord = { readonly path: ResolvedPath; managed: boolean; bytes?: Uint8Array; digest?: string; decoded?: DecodedTexture; width?: number; height?: number };
type FrameNode = { readonly key: string; readonly source: LoadedSource; readonly frame: ArtworkFrame; readonly dependencies: FrameNode[] };
type CompositionPreparation = PreparedManagedArtworkSourceResult;
const abortError = (): Error => new Error("Artwork preview was cancelled.");
const isAborted = (signal: ReadSignal): boolean => signal.aborted;
function assertLive(signal: ReadSignal): void { if (isAborted(signal)) throw abortError(); }
function folded(value: string): string { return foldPath(value); }
function safeSegments(path: string): string[] | null {
  if (!path || path.startsWith("/") || path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)) return null;
  const parts = path.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.length === 0 || parts.includes("..") || /^[A-Za-z][A-Za-z\d+.-]*:/.test(parts[0]!)) return null;
  return parts;
}
function normalizedPath(path: string): string | null { const parts = safeSegments(path); return parts === null ? null : parts.join("/"); }
function isFileEntry(entry: DirectoryEntry): boolean { return entry.kind === "file"; }

async function resolveProjectPath(options: PreviewIoOptions, path: string, listingCache: Map<string, readonly DirectoryEntry[]>): Promise<ResolvedPath> {
  const normalized = normalizedPath(path);
  if (normalized === null) throw new Error(`Unsafe project path: ${path}`);
  const parts = normalized.split("/");
  let parent = "";
  const actual: string[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    assertLive(options.signal);
    let entries = listingCache.get(parent);
    if (entries === undefined) {
      const listed = await options.fs.listProject(options.projectId, parent);
      assertLive(options.signal);
      if (!listed.ok) throw new Error(`Cannot list project path ${parent || "."}: ${listed.error.message}`);
      entries = listed.value;
      listingCache.set(parent, entries);
    }
    const foldedName = folded(parts[index]!);
    const matches = entries.filter((entry) => folded(entry.name) === foldedName);
    if (matches.length > 1) throw new Error(`Project path ${normalized} is ambiguous: ${matches.map((entry) => entry.name).join(", ")} fold to the same name.`);
    const match = matches[0];
    if (match === undefined) throw new Error(`Project path ${normalized} does not exist.`);
    if (match.kind === "link") throw new Error(`Project path ${normalized} crosses a link, which artwork previews do not follow.`);
    const last = index === parts.length - 1;
    if (last ? !isFileEntry(match) : match.kind !== "directory") throw new Error(`Project path ${normalized} contains an entry of the wrong kind.`);
    actual.push(match.name);
    parent = actual.join("/");
  }
  const resolved = actual.join("/");
  return { path: resolved, key: folded(resolved) };
}

function frameById(source: LoadedSource, id: string): ArtworkFrame {
  const frame = source.artwork.frames.find((candidate) => candidate.id === id);
  if (frame === undefined) throw new Error(`Artwork source ${source.path.path} has no frame named ${id}.`);
  return frame;
}
function regionRect(source: LoadedSource, frame: ArtworkFrame, id: string): readonly [number, number, number, number] {
  if (!source.artwork.regions.some((region) => region.id === id)) throw new Error(`Artwork source ${source.path.path} has no region named ${id}.`);
  const rect = frame.regions.find((candidate) => candidate.region === id)?.rect;
  if (rect === undefined) throw new Error(`Frame ${frame.id} in ${source.path.path} has no rectangle for region ${id}.`);
  return rect;
}
function createRootRegionResolver(sourcePath: string, artwork: ArtworkSource, signal: ReadSignal): (frameId: string, regionId: string) => ArtworkSourceRegionResult {
  const source: LoadedSource = { path: { path: sourcePath, key: folded(sourcePath) }, artwork };
  return (frameId, regionId) => {
    try {
      assertLive(signal);
      const rect = regionRect(source, frameById(source, frameId), regionId);
      assertLive(signal);
      return { ok: true, rect };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "The artwork region could not be resolved." };
    }
  };
}
function frameKey(source: LoadedSource, frameId: string): string { return `${source.path.key}\u0000${frameId}`; }
function addRectVisit(total: number, targetWidth: number, targetHeight: number, sourceWidth: number, sourceHeight: number, x: number, y: number): number {
  const left = Math.max(0, x);
  const top = Math.max(0, y);
  const right = Math.min(targetWidth, x + sourceWidth);
  const bottom = Math.min(targetHeight, y + sourceHeight);
  return total + Math.max(0, right - left) * Math.max(0, bottom - top);
}
function rangeValid(rect: readonly [number, number, number, number], width: number, height: number): boolean {
  return rect[0] >= 0 && rect[1] >= 0 && rect[2] > 0 && rect[3] > 0 && rect[0] + rect[2] <= width && rect[1] + rect[3] <= height;
}
function canonicalFold(path: string): string { return folded(path); }

/** Read and validate a complete managed artwork closure without decoding or composing pixels. */
export async function prepareManagedArtworkSource(options: PrepareManagedArtworkSourceOptions): Promise<PreparedManagedArtworkSourceResult> {
  const projectId = options.projectId;
  const sourcePathText = options.sourcePath;
  const fs = options.fs;
  const signal = options.signal;
  try {
    assertLive(signal);
    const sourcePath = normalizedPath(sourcePathText);
    if (sourcePath === null) throw new Error(`Unsafe project path: ${sourcePathText}`);
    if (!folded(sourcePath).endsWith(".tkrart")) throw new Error("The artwork source path must end in .tkrart.");
    const listings = new Map<string, readonly DirectoryEntry[]>();
    const io: PreviewIoOptions = { projectId, fs, signal };
    const rootPath = await resolveProjectPath(io, sourcePath, listings);
    const read = await fs.readProjectBounded(projectId, rootPath.path, MAX_YAML_BYTES, signal);
    assertLive(signal);
    if (!read.ok) throw new Error(`Cannot read artwork source ${rootPath.path}: ${read.error.message}`);
    if (read.value.length > MAX_YAML_BYTES) throw new Error(`Artwork source ${rootPath.path} exceeded its 4 MiB bounded read limit.`);
    let text: string;
    try { text = utf8Decode(read.value); } catch { throw new Error(`Artwork source ${rootPath.path} is not valid UTF-8.`); }
    const parsed = readArtworkSourceWithMetrics(text);
    if (!parsed.ok) throw new Error(`Artwork source ${rootPath.path} is invalid: ${parsed.problems.map((problem) => problem.message).join("; ")}`);
    const prepared = await composeArtworkSource({ projectId, sourcePath: rootPath.path, fs, signal }, parsed, { path: rootPath, listings }, read.value);
    assertLive(signal);
    return prepared;
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "The managed artwork source could not be prepared." };
  }
}

/** Resolve and compose one accepted native-artwork frame without modifying project files. */
export async function previewArtworkSource(options: ArtworkSourcePreviewOptions): Promise<ArtworkSourcePreviewResult> {
  const signal = options.signal;
  const projectId = options.projectId;
  const sourcePathText = options.sourcePath;
  const sourceText = options.sourceText;
  const frameId = options.frameId;
  const fs = options.fs;
  try {
    assertLive(signal);
    const rootPathText = normalizedPath(sourcePathText);
    if (rootPathText === null) throw new Error(`Unsafe project path: ${sourcePathText}`);
    if (!folded(rootPathText).endsWith(".tkrart")) throw new Error("The artwork source path must end in .tkrart.");
    const rootParsed = readArtworkSourceWithMetrics(sourceText);
    if (!rootParsed.ok) throw new Error(rootParsed.problems.map((problem) => problem.message).join("; "));
    const selected = rootParsed.artwork.frames.find((frame) => frame.id === frameId);
    if (selected === undefined) return { ok: false, message: `Artwork source has no frame named ${frameId}.` };
    if (selected.cels.length === 0 && selected.overrides.length === 0 && (selected.recipe?.inputs.length ?? 0) === 0) {
      // Preserve the public cancellation handoff without inspecting unrelated saved inputs.
      await Promise.resolve();
      assertLive(signal);
      const [width, height] = rootParsed.artwork.canvas;
      return { ok: true, picture: { w: width, h: height, rgba: new Uint8Array(width * height * 4) } };
    }
    const composed = await composeArtworkSource({ projectId, sourcePath: rootPathText, frameId, fs, signal }, rootParsed, null, utf8Encode(sourceText));
    assertLive(signal);
    if (!composed.ok) return composed;
    const frames = composed.compose();
    assertLive(signal);
    if (!frames.ok) return frames;
    const picture = frames.frames.get(frameId);
    if (picture === undefined) return { ok: false, message: `Artwork source has no frame named ${frameId}.` };
    return { ok: true, picture };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "The artwork preview could not be prepared." };
  }
}

async function composeArtworkSource(options: CompositionOptions, rootParsed: ParsedArtworkSource, preparedRoot: PreparedRoot | null, rootBytes: Uint8Array): Promise<CompositionPreparation> {
  try {
    assertLive(options.signal);
    const listings = preparedRoot?.listings ?? new Map<string, readonly DirectoryEntry[]>();
    const rootResolved = preparedRoot?.path ?? await resolveProjectPath(options, options.sourcePath, listings);
    const rootSource: LoadedSource = { path: rootResolved, artwork: rootParsed.artwork };
    const sources = new Map<string, LoadedSource>([[rootResolved.key, rootSource]]);
    const inputs = new Map<string, ArtworkSourceInput>();
    inputs.set(rootResolved.path, { sha256: await sha256Hex(rootBytes), byteLength: rootBytes.length });
    assertLive(options.signal);

    const payloadPaths = new Map<string, ResolvedPath>();
    const nodes = new Map<string, FrameNode>();
    let yamlBytes = rootBytes.length;
    let coreNodes = rootParsed.metrics.coreNodes;
    let layers = rootParsed.metrics.layers;
    let regions = rootParsed.metrics.regions;
    let frames = rootParsed.metrics.frames;
    let cels = rootParsed.metrics.cels;
    let regionRects = rootParsed.metrics.regionRects;
    let recipeInputs = rootParsed.metrics.recipeInputs;
    let patches = rootParsed.metrics.patches;
    let canvasPixels = rootParsed.metrics.frameCanvasPixels;
    const aggregate = () => {
      if (yamlBytes > MAX_YAML_BYTES) throw new Error("Artwork dependency closure exceeds 4 MiB of UTF-8 YAML.");
      if (coreNodes > MAX_CORE_NODES) throw new Error("Artwork dependency closure exceeds 32,768 core nodes.");
      if (layers > 128 || regions > 4_096 || frames > 1_024 || cels > 4_096 || regionRects > 8_192 || recipeInputs > 4_096 || patches > 4_096) throw new Error("Artwork dependency closure exceeds an aggregate record limit.");
      if (canvasPixels > MAX_CANVAS_PIXELS) throw new Error("Artwork dependency closure exceeds 16,777,216 frame-canvas pixels.");
    };
    aggregate();

    const getSource = async (sourcePath: string): Promise<LoadedSource> => {
      const resolved = await resolveProjectPath(options, sourcePath, listings);
      if (!folded(resolved.path).endsWith(".tkrart")) throw new Error(`Managed artwork source ${resolved.path} must end in .tkrart.`);
      const cached = sources.get(resolved.key);
      if (cached !== undefined) return cached;
      const remaining = MAX_YAML_BYTES - yamlBytes;
      if (remaining <= 0) throw new Error("Artwork dependency closure exceeds 4 MiB of UTF-8 YAML.");
      const read = await options.fs.readProjectBounded(options.projectId, resolved.path, remaining, options.signal);
      assertLive(options.signal);
      if (!read.ok) throw new Error(`Cannot read artwork source ${resolved.path}: ${read.error.message}`);
      if (read.value.length > remaining) throw new Error(`Artwork source ${resolved.path} exceeded its bounded read limit.`);
      let text: string;
      try { text = utf8Decode(read.value); } catch { throw new Error(`Artwork source ${resolved.path} is not valid UTF-8.`); }
      const digest = await sha256Hex(read.value);
      inputs.set(resolved.path, { sha256: digest, byteLength: read.value.length });
      assertLive(options.signal);
      const parsed = readArtworkSourceWithMetrics(text);
      if (!parsed.ok) throw new Error(`Artwork source ${resolved.path} is invalid: ${parsed.problems.map((problem) => problem.message).join("; ")}`);
      yamlBytes += read.value.length;
      coreNodes += parsed.metrics.coreNodes;
      layers += parsed.metrics.layers;
      regions += parsed.metrics.regions;
      frames += parsed.metrics.frames;
      cels += parsed.metrics.cels;
      regionRects += parsed.metrics.regionRects;
      recipeInputs += parsed.metrics.recipeInputs;
      patches += parsed.metrics.patches;
      canvasPixels += parsed.metrics.frameCanvasPixels;
      aggregate();
      const source: LoadedSource = { path: resolved, artwork: parsed.artwork };
      sources.set(resolved.key, source);
      return source;
    };
    const resolvePayload = async (path: string): Promise<ResolvedPath> => {
      const resolved = await resolveProjectPath(options, path, listings);
      const canonical = canonicalFold(resolved.path);
      const previous = payloadPaths.get(canonical);
      if (previous !== undefined && previous.path !== resolved.path) throw new Error(`Artwork payload path collision between ${previous.path} and ${resolved.path}.`);
      payloadPaths.set(canonical, resolved);
      return resolved;
    };

    // Build the entire source/frame graph before resolving or reading image bodies.
    const queue: LoadedSource[] = [rootSource];
    const scannedSources = new Set<string>();
    while (queue.length > 0) {
      assertLive(options.signal);
      const source = queue.pop()!;
      if (scannedSources.has(source.path.key)) continue;
      scannedSources.add(source.path.key);
      for (const frame of source.artwork.frames) {
        const key = frameKey(source, frame.id);
        if (!nodes.has(key)) nodes.set(key, { key, source, frame, dependencies: [] });
      }
      for (const frame of source.artwork.frames) {
        for (const input of frame.recipe?.inputs ?? []) {
          const sample = input.sample;
          if ("source" in sample) {
            const dependency = await getSource(sample.source);
            const dependencyFrame = frameById(dependency, sample.frame);
            regionRect(dependency, dependencyFrame, sample.region);
            const depNode = nodes.get(frameKey(dependency, dependencyFrame.id)) ?? { key: frameKey(dependency, dependencyFrame.id), source: dependency, frame: dependencyFrame, dependencies: [] };
            nodes.set(depNode.key, depNode);
            nodes.get(frameKey(source, frame.id))!.dependencies.push(depNode);
            if (!scannedSources.has(dependency.path.key)) queue.push(dependency);
          } else {
            const path = await resolvePayload(sample.file);
            payloadPaths.set(path.key, path);
          }
        }
        for (const cel of frame.cels) await resolvePayload(cel.png);
        for (const patch of frame.overrides) await resolvePayload(patch.png);
      }
    }
    aggregate();

    // Iterative three-colour traversal detects cycles without recursion or repeated transitive walks.
    const colors = new Map<string, 1 | 2>();
    const topological: FrameNode[] = [];
    for (const node of nodes.values()) {
      if (colors.has(node.key)) continue;
      colors.set(node.key, 1);
      const stack: { readonly node: FrameNode; index: number }[] = [{ node, index: 0 }];
      while (stack.length > 0) {
        assertLive(options.signal);
        const current = stack[stack.length - 1]!;
        if (current.index < current.node.dependencies.length) {
          const dep = current.node.dependencies[current.index++]!;
          const color = colors.get(dep.key);
          if (color === 1) throw new Error(`Artwork recipe dependency cycle reaches ${dep.source.path.path} frame ${dep.frame.id}.`);
          if (color !== 2) {
            colors.set(dep.key, 1);
            stack.push({ node: dep, index: 0 });
          }
        } else {
          stack.pop();
          colors.set(current.node.key, 2);
          topological.push(current.node);
        }
      }
    }
    if (options.frameId !== undefined && !nodes.has(frameKey(rootSource, options.frameId))) throw new Error(`Artwork source has no frame named ${options.frameId}.`);

    const images = new Map<string, ImageRecord>();
    const imageFor = async (resolved: ResolvedPath, managed: boolean): Promise<ImageRecord> => {
      const key = resolved.key;
      const cached = images.get(key);
      if (cached !== undefined) {
        cached.managed ||= managed;
        return cached;
      }
      const record: ImageRecord = { path: resolved, managed };
      images.set(key, record);
      return record;
    };
    for (const source of sources.values()) {
      for (const frame of source.artwork.frames) {
        for (const cel of frame.cels) await imageFor(await resolvePayload(cel.png), true);
        for (const patch of frame.overrides) await imageFor(await resolvePayload(patch.png), true);
        for (const input of frame.recipe?.inputs ?? []) if (!("source" in input.sample)) await imageFor(await resolvePayload(input.sample.file), false);
      }
    }

    const encodedBudget = createArtworkSourcePreviewBudget(MAX_ENCODED_BYTES, MAX_FILE_BYTES);
    let decodedPixels = 0;
    for (const image of images.values()) {
      assertLive(options.signal);
      const remaining = encodedBudget.nextReadLimit;
      if (remaining <= 0) throw encodedBudget.totalLimitError();
      const read = await options.fs.readProjectBounded(options.projectId, image.path.path, remaining, options.signal);
      assertLive(options.signal);
      if (!read.ok) {
        if (read.error.code === "invalid-request" || read.error.message.includes("bounded read limit")) throw encodedBudget.boundedReadError(image.path.path);
        throw new Error(`Cannot read artwork image ${image.path.path}: ${read.error.message}`);
      }
      if (read.value.length > remaining) throw encodedBudget.boundedReadError(image.path.path);
      encodedBudget.record(image.path.key, image.path.path, read.value.length);
      image.bytes = read.value;
      image.digest = await sha256Hex(read.value);
      inputs.set(image.path.path, { sha256: image.digest, byteLength: read.value.length });
      assertLive(options.signal);
      if (image.managed) {
        const match = /^\.tkr-artwork-pixels\/([a-f0-9]{64})\.png$/i.exec(image.path.path);
        if (match === null) throw new Error(`Managed artwork payload path ${image.path.path} is invalid.`);
        if (image.digest !== match[1]!.toLowerCase()) throw new Error(`Managed artwork payload ${image.path.path} does not match its SHA-256 filename.`);
        assertLive(options.signal);
        const canonical = inspectCanonicalArtworkPng(read.value);
        if ("issue" in canonical) throw new Error(`Managed artwork payload ${image.path.path} is invalid: ${canonical.issue}.`);
        image.width = canonical.width;
        image.height = canonical.height;
      } else {
        const dimensions = imageDimensions(read.value);
        if (dimensions === null) throw new Error(`Raster artwork input ${image.path.path} has no supported image dimensions.`);
        image.width = dimensions.width;
        image.height = dimensions.height;
      }
      const width = image.width!;
      const height = image.height!;
      if (width < 1 || height < 1 || width > MAX_DIMENSION || height > MAX_DIMENSION || width * height > MAX_IMAGE_PIXELS) throw new Error(`Artwork image ${image.path.path} exceeds the raster bounds.`);
      decodedPixels += width * height;
      if (decodedPixels > MAX_RASTER_PIXELS) throw new Error("Artwork image inputs exceed 16,777,216 unique decoded pixels (64 MiB RGBA).");
    }

    // Check every authored crop and the exact clipped pixel-work budget before decoding or allocating a raster.
    let visits = 0;
    for (const node of nodes.values()) {
      const [targetWidth, targetHeight] = node.source.artwork.canvas;
      for (const input of node.frame.recipe?.inputs ?? []) {
        let width: number; let height: number;
        if ("source" in input.sample) {
          const dependency = await getSource(input.sample.source);
          const depFrame = frameById(dependency, input.sample.frame);
          const rect = regionRect(dependency, depFrame, input.sample.region);
          if (!rangeValid(rect, dependency.artwork.canvas[0], dependency.artwork.canvas[1])) throw new Error(`Managed crop ${input.sample.region} in ${dependency.path.path} is outside its canvas.`);
          width = rect[2]; height = rect[3];
        } else {
          const image = images.get(folded(normalizedPath(input.sample.file)!));
          if (image === undefined || image.width === undefined || image.height === undefined) throw new Error(`Raster input ${input.sample.file} was not preflighted.`);
          if (!rangeValid(input.sample.rect, image.width, image.height)) throw new Error(`Raster crop in ${image.path.path} is outside the image.`);
          width = input.sample.rect[2]; height = input.sample.rect[3];
        }
        visits = addRectVisit(visits, targetWidth, targetHeight, width, height, input.offset[0], input.offset[1]);
      }
      for (const cel of node.frame.cels) {
        const image = images.get(folded(normalizedPath(cel.png)!))!;
        visits = addRectVisit(visits, targetWidth, targetHeight, image.width!, image.height!, cel.offset[0], cel.offset[1]);
      }
      for (const patch of node.frame.overrides) {
        const image = images.get(folded(normalizedPath(patch.png)!))!;
        visits = addRectVisit(visits, targetWidth, targetHeight, image.width!, image.height!, patch.offset[0], patch.offset[1]);
      }
    }
    if (visits > MAX_VISITS) throw new Error("Artwork composition exceeds 67,108,864 clipped pixel visits.");
    const canvasBytes = canvasPixels * 4;
    if (canvasBytes > MAX_LIVE_RGBA_BYTES) throw new Error("Artwork composition exceeds the 256 MiB live RGBA limit.");

    let cachedFrames: ReadonlyMap<string, DecodedTexture> | undefined;
    const compose = (): ArtworkSourceFramesResult => {
      if (options.signal.aborted) return { ok: false, message: abortError().message };
      if (cachedFrames !== undefined) return { ok: true, frames: cachedFrames };
      try {
        for (const image of images.values()) {
          assertLive(options.signal);
          const decoded = decodeTexture(image.bytes!, image.path.path);
          if (!decoded.ok) throw new Error(`Artwork image ${image.path.path} cannot be decoded: ${decoded.error.message}`);
          if (decoded.value.w !== image.width || decoded.value.h !== image.height) throw new Error(`Artwork image ${image.path.path} changed dimensions while being checked.`);
          image.decoded = decoded.value;
        }
        const composed = new Map<string, DecodedTexture>();
        let performedVisits = 0;
        const checkWork = () => {
          performedVisits += 1;
          if ((performedVisits & 0x3fff) === 0) assertLive(options.signal);
        };
        const clipped = (target: Uint8Array, targetWidth: number, targetHeight: number, source: Uint8Array, sourceWidth: number, sourceHeight: number, offsetX: number, offsetY: number, opacity: number | null, crop?: readonly [number, number, number, number]): void => {
          const cropX = crop?.[0] ?? 0; const cropY = crop?.[1] ?? 0;
          const drawWidth = crop?.[2] ?? sourceWidth; const drawHeight = crop?.[3] ?? sourceHeight;
          const x0 = Math.max(0, offsetX); const y0 = Math.max(0, offsetY);
          const x1 = Math.min(targetWidth, offsetX + drawWidth); const y1 = Math.min(targetHeight, offsetY + drawHeight);
          for (let y = y0; y < y1; y++) {
            const sourceY = cropY + y - offsetY;
            for (let x = x0; x < x1; x++) {
              checkWork();
              const sourceIndex = (sourceY * sourceWidth + cropX + x - offsetX) * 4;
              const targetIndex = (y * targetWidth + x) * 4;
              if (opacity === null) {
                const alpha = source[sourceIndex + 3]!;
                if (alpha === 0) target[targetIndex] = target[targetIndex + 1] = target[targetIndex + 2] = 0;
                else { target[targetIndex] = source[sourceIndex]!; target[targetIndex + 1] = source[sourceIndex + 1]!; target[targetIndex + 2] = source[sourceIndex + 2]!; }
                target[targetIndex + 3] = alpha;
                continue;
              }
              const sourceAlpha = source[sourceIndex + 3]!;
              const alpha = Math.floor((sourceAlpha * opacity + 127) / 255);
              const destAlpha = target[targetIndex + 3]!;
              const numerator = alpha * 255 + destAlpha * (255 - alpha);
              if (numerator === 0) {
                target[targetIndex] = target[targetIndex + 1] = target[targetIndex + 2] = target[targetIndex + 3] = 0;
                continue;
              }
              const outAlpha = Math.floor((numerator + 127) / 255);
              for (let channel = 0; channel < 3; channel++) {
                target[targetIndex + channel] = Math.floor((source[sourceIndex + channel]! * alpha * 255 + target[targetIndex + channel]! * destAlpha * (255 - alpha) + Math.floor(numerator / 2)) / numerator);
              }
              target[targetIndex + 3] = outAlpha;
            }
          }
        };
        for (const node of topological) {
          assertLive(options.signal);
          const width = node.source.artwork.canvas[0]; const height = node.source.artwork.canvas[1];
          const rgba = new Uint8Array(width * height * 4);
          for (const input of node.frame.recipe?.inputs ?? []) {
            let pixels: Uint8Array; let sourceWidth: number; let sourceHeight: number;
            let crop: readonly [number, number, number, number];
            if ("source" in input.sample) {
              const dependency = sources.get(folded(normalizedPath(input.sample.source)!));
              if (dependency === undefined) throw new Error(`Managed recipe source ${input.sample.source} was not resolved.`);
              const depFrame = frameById(dependency, input.sample.frame);
              crop = regionRect(dependency, depFrame, input.sample.region);
              const picture = composed.get(frameKey(dependency, depFrame.id));
              if (picture === undefined) throw new Error(`Managed recipe frame ${depFrame.id} could not be composed.`);
              pixels = picture.rgba; sourceWidth = picture.w; sourceHeight = picture.h;
            } else {
              const image = images.get(folded(normalizedPath(input.sample.file)!))!;
              crop = input.sample.rect;
              pixels = image.decoded!.rgba; sourceWidth = image.decoded!.w; sourceHeight = image.decoded!.h;
            }
            clipped(rgba, width, height, pixels, sourceWidth, sourceHeight, input.offset[0], input.offset[1], 255, crop);
          }
          const celByLayer = new Map(node.frame.cels.map((cel) => [cel.layer, cel] as const));
          for (const layer of node.source.artwork.layers) {
            const cel = celByLayer.get(layer.id);
            if (cel === undefined || !layer.visible || layer.opacity === 0) continue;
            const image = images.get(folded(normalizedPath(cel.png)!))!;
            clipped(rgba, width, height, image.decoded!.rgba, image.decoded!.w, image.decoded!.h, cel.offset[0], cel.offset[1], layer.opacity);
          }
          for (const patch of node.frame.overrides) {
            const image = images.get(folded(normalizedPath(patch.png)!))!;
            clipped(rgba, width, height, image.decoded!.rgba, image.decoded!.w, image.decoded!.h, patch.offset[0], patch.offset[1], null);
          }
          composed.set(node.key, { w: width, h: height, rgba });
        }
        assertLive(options.signal);
        const rootFrames = new Map<string, DecodedTexture>();
        for (const frame of rootParsed.artwork.frames) {
          const picture = composed.get(frameKey(rootSource, frame.id));
          if (picture === undefined) throw new Error(`The requested artwork frame ${frame.id} was not composed.`);
          rootFrames.set(frame.id, picture);
        }
        cachedFrames = rootFrames;
        return { ok: true, frames: cachedFrames };
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "The artwork preview could not be prepared." };
      }
    };
    const resolveRegion = createRootRegionResolver(rootResolved.path, rootParsed.artwork, options.signal);
    return { ok: true, sourcePath: rootResolved.path, artwork: rootParsed.artwork, inputs, compositionVisits: visits, resolveRegion, compose };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "The artwork preview could not be prepared." };
  }
}
/** Preview a managed sample from its saved source manifest and return the exact named crop. */
export async function previewManagedArtworkSample(options: ManagedArtworkSamplePreviewOptions): Promise<ManagedArtworkSamplePreviewResult> {
  const projectId = options.projectId;
  const fs = options.fs;
  const readSignal = options.signal;
  const sample = options.sample;
  const sourceText = sample.source;
  const frameId = sample.frame;
  const regionId = sample.region;
  try {
    assertLive(readSignal);
    const sourcePath = normalizedPath(sourceText);
    if (sourcePath === null) throw new Error(`Unsafe project path: ${sourceText}`);
    if (!folded(sourcePath).endsWith(".tkrart")) throw new Error("The artwork source path must end in .tkrart.");

    const listings = new Map<string, readonly DirectoryEntry[]>();
    const previewOptions: PreviewIoOptions = { projectId, fs, signal: readSignal };
    const rootPath = await resolveProjectPath(previewOptions, sourcePath, listings);
    const read = await fs.readProjectBounded(projectId, rootPath.path, MAX_YAML_BYTES, readSignal);
    assertLive(readSignal);
    if (!read.ok) throw new Error(`Cannot read artwork source ${rootPath.path}: ${read.error.message}`);
    if (read.value.length > MAX_YAML_BYTES) throw new Error(`Artwork source ${rootPath.path} exceeded its 4 MiB bounded read limit.`);
    let text: string;
    try { text = utf8Decode(read.value); } catch { throw new Error(`Artwork source ${rootPath.path} is not valid UTF-8.`); }
    const rootParsed = readArtworkSourceWithMetrics(text);
    if (!rootParsed.ok) throw new Error(`Artwork source ${rootPath.path} is invalid: ${rootParsed.problems.map((problem) => problem.message).join("; ")}`);
    const rectResult = createRootRegionResolver(rootPath.path, rootParsed.artwork, readSignal)(frameId, regionId);
    if (!rectResult.ok) return rectResult;

    const compositionOptions: CompositionOptions = {
      projectId,
      sourcePath: rootPath.path,
      frameId,
      fs,
      signal: readSignal,
    };
    const composed = await composeArtworkSource(compositionOptions, rootParsed, { path: rootPath, listings }, read.value);
    assertLive(readSignal);
    if (!composed.ok) return composed;
    const frames = composed.compose();
    assertLive(readSignal);
    if (!frames.ok) return frames;
    const picture = frames.frames.get(frameId);
    if (picture === undefined) return { ok: false, message: `Artwork source has no frame named ${frameId}.` };
    return { ok: true, picture, rect: rectResult.rect };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "The managed artwork preview could not be prepared." };
  }
}
