/** Native editable artwork source contract (docs/spec/formats/native-artwork-source.md). */
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument, type Document, type Node, type Pair } from "yaml";
import { validatePluginData, type PluginBlockProblem } from "./plugin-data.ts";
import { appendSourceSequenceItem, applySplices, type Splice } from "./splice.ts";

export const ARTWORK_SOURCE_CONTRACT = "artwork-source";
export const ARTWORK_SOURCE_VERSION = "1.0.0-pre.1";
export const ARTWORK_SOURCE_VERSION_PRE2 = "1.0.0-pre.2";
const ROOT_KEYS = ["contract", "version", "tags", "metadata", "canvas", "layers", "regions", "frames", "retired", "pluginData"] as const;
const ID = /^[a-z][a-z0-9-]{0,63}$/;
const PAYLOAD = /^\.tkr-artwork-pixels\/[a-f0-9]{64}\.png$/;
const SUPPORTED_VERSION = /^1\.0\.0-pre\.[12](?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const MAX_YAML_BYTES = 4 * 1024 * 1024;
const MAX_CORE_NODES = 32_768;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export type ArtworkPath = readonly (string | number)[];
export type ArtworkProblem = { readonly kind: "shape" | "reference" | "payload" | "edit"; readonly path: string; readonly message: string; readonly line: number | null };
export type ArtworkCel = { readonly layer: string; readonly png: string; readonly offset: readonly [number, number] };
export type ArtworkRegionRect = { readonly region: string; readonly rect: readonly [number, number, number, number] };
export type ArtworkSample = { readonly source: string; readonly frame: string; readonly region: string } | { readonly file: string; readonly rect: readonly [number, number, number, number] };
export type ArtworkRecipeTransform = { readonly flipX: boolean; readonly quarterTurns: 0 | 1 | 2 | 3 };
export type ArtworkRecolour = readonly { readonly from: readonly [number, number, number]; readonly to: readonly [number, number, number] }[];
export type ArtworkRecipe = { readonly inputs: readonly (
  | { readonly sample: ArtworkSample; readonly offset: readonly [number, number] }
  | { readonly sample: ArtworkSample; readonly offset: readonly [number, number]; readonly transform: ArtworkRecipeTransform; readonly recolour: ArtworkRecolour | null }
)[] };
export type ArtworkPatch = { readonly png: string; readonly offset: readonly [number, number] };
export type ArtworkLocalRecolour = { readonly rect: readonly [number, number, number, number]; readonly recolour: ArtworkRecolour };
export type ArtworkOverride = ArtworkPatch | ArtworkLocalRecolour;
export type ArtworkLayer = { readonly id: string; readonly name: string; readonly visible: boolean; readonly opacity: number };
export type ArtworkRegion = { readonly id: string; readonly name: string };
export type ArtworkFrame = { readonly id: string; readonly name: string; readonly durationMs: number; readonly cels: readonly ArtworkCel[]; readonly regions: readonly ArtworkRegionRect[]; readonly recipe: ArtworkRecipe | null; readonly overrides: readonly ArtworkOverride[] };
export type ArtworkSource = { readonly contract?: typeof ARTWORK_SOURCE_CONTRACT; readonly version?: string; readonly canvas: readonly [number, number]; readonly layers: readonly ArtworkLayer[]; readonly regions: readonly ArtworkRegion[]; readonly frames: readonly ArtworkFrame[]; readonly retired: { readonly layers: readonly string[]; readonly frames: readonly string[]; readonly regions: readonly string[] }; readonly tags?: readonly string[]; readonly metadata?: unknown; readonly pluginData?: unknown };
export type ArtworkSourceMetrics = { readonly utf8Bytes: number; readonly coreNodes: number; readonly layers: number; readonly regions: number; readonly frames: number; readonly cels: number; readonly regionRects: number; readonly recipeInputs: number; readonly patches: number; readonly frameCanvasPixels: number };
export type ArtworkSourceReadResult = { readonly ok: true; readonly artwork: ArtworkSource; readonly source: string; readonly pluginProblems: readonly PluginBlockProblem[] } | { readonly ok: false; readonly problems: readonly ArtworkProblem[] };
export type ArtworkSourceReadWithMetricsResult = { readonly ok: true; readonly artwork: ArtworkSource; readonly source: string; readonly pluginProblems: readonly PluginBlockProblem[]; readonly metrics: ArtworkSourceMetrics } | { readonly ok: false; readonly problems: readonly ArtworkProblem[] };
export type ArtworkSourceWriteResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly problems: readonly ArtworkProblem[] };
export type ArtworkSourceEditResult = ArtworkSourceWriteResult;

const pathText = (path: ArtworkPath): string => path.reduce<string>((s, part) => typeof part === "number" ? `${s}[${part}]` : s === "" ? part : `${s}.${part}`, "");
const report = (path: ArtworkPath, message: string, line: number | null = null): ArtworkProblem => ({ kind: "shape", path: pathText(path), message, line });
const describe = (value: unknown): string => value === null ? "null" : Array.isArray(value) ? "a sequence" : typeof value === "object" ? "a mapping" : `${typeof value} ${JSON.stringify(value)}`;
const checkOrder = (value: Record<string, unknown>, keys: readonly string[], path: ArtworkPath, out: ArtworkProblem[]): void => {
  let last = -1;
  for (const key of Object.keys(value)) {
    const index = keys.indexOf(key);
    if (index < 0) continue;
    if (index < last) out.push(report([...path, key], "core fields are out of contract order"));
    last = index;
  }
};
const record = (v: unknown, keys: readonly string[], path: ArtworkPath, out: ArtworkProblem[]): v is Record<string, unknown> => {
  if (!isObject(v)) { out.push(report(path, `expected a mapping, found ${describe(v)}`)); return false; }
  for (const key of Object.keys(v)) if (!keys.includes(key)) out.push(report([...path, key], "unknown field"));
  for (const key of keys) if (!(key in v)) out.push(report([...path, key], "required field is missing"));
  checkOrder(v, keys, path, out);
  return true;
};
const integer = (v: unknown, min: number, max: number, path: ArtworkPath, out: ArtworkProblem[]): v is number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) { out.push(report(path, `expected an integer from ${min} through ${max}, found ${describe(v)}`)); return false; }
  return true;
};
const text = (v: unknown, path: ArtworkPath, out: ArtworkProblem[], nonEmpty = true): v is string => {
  if (typeof v !== "string" || (nonEmpty && v.trim() === "")) { out.push(report(path, `expected ${nonEmpty ? "non-empty " : ""}text, found ${describe(v)}`)); return false; }
  return true;
};
const tuple = (v: unknown, count: number, min: number, max: number, path: ArtworkPath, out: ArtworkProblem[]): v is number[] => {
  if (!Array.isArray(v) || v.length !== count) { out.push(report(path, `expected ${count} integer coordinates`)); return false; }
  let valid = true;
  v.forEach((n, i) => { if (!integer(n, min, max, [...path, i], out)) valid = false; });
  return valid;
};
const sequence = (v: unknown, path: ArtworkPath, out: ArtworkProblem[]): readonly unknown[] | null => {
  if (!Array.isArray(v)) { out.push(report(path, `expected a sequence, found ${describe(v)}`)); return null; }
  return v;
};
const cleanPath = (v: unknown, path: ArtworkPath, out: ArtworkProblem[], payload = false): v is string => {
  if (!text(v, path, out)) return false;
  const invalid = payload
    ? !PAYLOAD.test(v)
    : v.startsWith("/") || /[\\\u0000-\u001f:]/.test(v) || v.split("/").some((part) => part === "..")
      || v.split("/").every((part) => part === "" || part === ".");
  if (invalid) {
    out.push(report(path, payload
      ? "expected a content-addressed native PNG path"
      : "path must be project-relative, normalize to a non-empty path, and may not contain '..', backslashes, control characters or URI/drive syntax"));
    return false;
  }
  return true;
};

function validateTransform(value: unknown, path: ArtworkPath, out: ArtworkProblem[]): void {
  if (!record(value, ["flipX", "quarterTurns"], path, out)) return;
  if (typeof value.flipX !== "boolean") out.push(report([...path, "flipX"], "expected a boolean"));
  integer(value.quarterTurns, 0, 3, [...path, "quarterTurns"], out);
}

function validateRecolour(value: unknown, path: ArtworkPath, out: ArtworkProblem[]): void {
  const entries = sequence(value, path, out) ?? [];
  if (entries.length < 1 || entries.length > 32) out.push(report(path, "recolour must contain 1 to 32 entries"));
  const sources = new Set<string>();
  entries.forEach((entry, index) => {
    const at = [...path, index];
    if (!record(entry, ["from", "to"], at, out)) return;
    if (tuple(entry.from, 3, 0, 255, [...at, "from"], out) && tuple(entry.to, 3, 0, 255, [...at, "to"], out)) {
      const source = (entry.from as number[]).join(",");
      if (sources.has(source)) out.push(report([...at, "from"], "source RGB colours must be unique"));
      sources.add(source);
    }
  });
}

/** One closed, mutually exclusive recipe sample: managed `{source, frame, region}` or raster `{file, rect}`. */
function validateSample(sample: unknown, path: ArtworkPath, out: ArtworkProblem[]): void {
  if (!isObject(sample)) { out.push(report(path, `expected a managed or raster reference mapping, found ${describe(sample)}`)); return; }
  const raster = Object.hasOwn(sample, "file");
  if (raster === Object.hasOwn(sample, "source")) {
    out.push(report(path, "sample must be exactly one managed {source, frame, region} or raster {file, rect} reference; managed and raster are alternatives, not wrapper fields"));
    return;
  }
  if (raster) {
    if (!record(sample, ["file", "rect"], path, out)) return;
    const { file, rect } = sample;
    cleanPath(file, [...path, "file"], out);
    if (tuple(rect, 4, 0, 8192, [...path, "rect"], out)) { const width = rect[2]!; const height = rect[3]!; if (width < 1 || height < 1) out.push(report([...path, "rect"], "crop dimensions must be positive")); }
    return;
  }
  if (!record(sample, ["source", "frame", "region"], path, out)) return;
  const { source, frame, region } = sample;
  if (cleanPath(source, [...path, "source"], out) && !/\.tkrart$/i.test(source)) out.push(report([...path, "source"], "managed source must be a .tkrart artwork source"));
  if (text(frame, [...path, "frame"], out) && !ID.test(frame)) out.push(report([...path, "frame"], "ID must match [a-z][a-z0-9-]{0,63}"));
  if (text(region, [...path, "region"], out) && !ID.test(region)) out.push(report([...path, "region"], "ID must match [a-z][a-z0-9-]{0,63}"));
}

function validateSource(value: unknown): ArtworkProblem[] {
  const out: ArtworkProblem[] = [];
  if (!isObject(value)) { out.push(report([], "expected a mapping")); return out; }
  for (const key of Object.keys(value)) if (!ROOT_KEYS.includes(key as typeof ROOT_KEYS[number])) out.push(report([key], "unknown field"));
  for (const key of ["contract", "version", "canvas", "layers", "regions", "frames", "retired"] as const) if (!(key in value)) out.push(report([key], "required field is missing"));
  checkOrder(value, ROOT_KEYS, [], out);
  if (value.contract !== ARTWORK_SOURCE_CONTRACT) out.push(report(["contract"], `expected ${ARTWORK_SOURCE_CONTRACT}`));
  if (typeof value.version !== "string" || !SUPPORTED_VERSION.test(value.version)) out.push(report(["version"], `unsupported artwork-source version ${describe(value.version)}`));
  const version2 = typeof value.version === "string" && /^1\.0\.0-pre\.2(?:\+|$)/.test(value.version);
  const counts = { cels: 0, rects: 0, inputs: 0, patches: 0 };
  if (tuple(value.canvas, 2, 1, 8192, ["canvas"], out)) {
    const [w, h] = value.canvas as number[];
    if (Number(w) * Number(h) > 16_777_216) out.push(report(["canvas"], "canvas exceeds 16,777,216 pixels"));
  }
  const layers = sequence(value.layers, ["layers"], out) ?? [];
  const regions = sequence(value.regions, ["regions"], out) ?? [];
  const frames = sequence(value.frames, ["frames"], out) ?? [];
  const layerIds = new Set<string>(), regionIds = new Set<string>(), frameIds = new Set<string>();
  const retired = isObject(value.retired) ? value.retired : {};
  record(value.retired, ["layers", "frames", "regions"], ["retired"], out);
  const retiredIds: Record<string, Set<string>> = { layers: new Set(), frames: new Set(), regions: new Set() };
  for (const kind of ["layers", "frames", "regions"] as const) {
    const ids = sequence(retired[kind], ["retired", kind], out) ?? [];
    for (let i = 0; i < ids.length; i++) { const id = ids[i]; if (!text(id, ["retired", kind, i], out)) continue; if (!ID.test(id)) out.push(report(["retired", kind, i], "ID must match [a-z][a-z0-9-]{0,63}")); if (retiredIds[kind]!.has(id)) out.push(report(["retired", kind, i], `duplicate retired ID ${id}`)); retiredIds[kind]!.add(id); }
  }
  const readId = (v: unknown, at: ArtworkPath, set: Set<string>, retiredSet: Set<string>): void => {
    if (!text(v, at, out)) return;
    if (!ID.test(v)) out.push(report(at, "ID must match [a-z][a-z0-9-]{0,63}"));
    if (set.has(v)) out.push(report(at, `duplicate ID ${v}`));
    if (retiredSet.has(v)) out.push(report(at, `ID ${v} is both active and retired`));
    set.add(v);
  };
  if (layers.length > 128) out.push(report(["layers"], "at most 128 layers are allowed"));
  if (regions.length > 4096) out.push(report(["regions"], "at most 4,096 regions are allowed"));
  if (frames.length < 1 || frames.length > 1024) out.push(report(["frames"], "at least one and at most 1,024 frames are required"));
  layers.forEach((v, i) => { const p: ArtworkPath = ["layers", i]; if (!record(v, ["id", "name", "visible", "opacity"], p, out)) return; readId(v.id, [...p, "id"], layerIds, retiredIds.layers!); text(v.name, [...p, "name"], out); if (typeof v.visible !== "boolean") out.push(report([...p, "visible"], "expected a boolean")); integer(v.opacity, 0, 255, [...p, "opacity"], out); });
  regions.forEach((v, i) => { const p: ArtworkPath = ["regions", i]; if (!record(v, ["id", "name"], p, out)) return; readId(v.id, [...p, "id"], regionIds, retiredIds.regions!); text(v.name, [...p, "name"], out); });
  let frameCanvasPixels = 0;
  frames.forEach((v, i) => {
    const p: ArtworkPath = ["frames", i]; if (!record(v, ["id", "name", "durationMs", "cels", "regions", "recipe", "overrides"], p, out)) return;
    readId(v.id, [...p, "id"], frameIds, retiredIds.frames!); text(v.name, [...p, "name"], out); integer(v.durationMs, 1, 2_147_483_647, [...p, "durationMs"], out);
    frameCanvasPixels += (Array.isArray(value.canvas) ? Number(value.canvas[0]) * Number(value.canvas[1]) : 0);
    const celLayers = new Set<string>(); const cels = sequence(v.cels, [...p, "cels"], out) ?? []; counts.cels += cels.length;
    cels.forEach((cel, ci) => { const q: ArtworkPath = [...p, "cels", ci]; if (!record(cel, ["layer", "png", "offset"], q, out)) return; if (text(cel.layer, [...q, "layer"], out)) { if (!layerIds.has(cel.layer)) out.push(report([...q, "layer"], `missing layer ${cel.layer}`)); if (celLayers.has(cel.layer)) out.push(report([...q, "layer"], `duplicate cel for layer ${cel.layer}`)); celLayers.add(cel.layer); } cleanPath(cel.png, [...q, "png"], out, true); tuple(cel.offset, 2, -8192, 8192, [...q, "offset"], out); });
    const frameRegions = new Set<string>(); const rects = sequence(v.regions, [...p, "regions"], out) ?? []; counts.rects += rects.length;
    rects.forEach((rr, ri) => { const q: ArtworkPath = [...p, "regions", ri]; if (!record(rr, ["region", "rect"], q, out)) return; if (text(rr.region, [...q, "region"], out)) { if (!regionIds.has(rr.region)) out.push(report([...q, "region"], `missing region ${rr.region}`)); if (frameRegions.has(rr.region)) out.push(report([...q, "region"], `duplicate region rectangle ${rr.region}`)); frameRegions.add(rr.region); } if (tuple(rr.rect, 4, 0, 8192, [...q, "rect"], out)) { const [x,y,w,h] = rr.rect as number[]; const [cw,ch] = Array.isArray(value.canvas) ? value.canvas : [0,0]; if (Number(w) < 1 || Number(h) < 1 || Number(x) + Number(w) > Number(cw) || Number(y) + Number(h) > Number(ch)) out.push(report([...q, "rect"], "rectangle must have positive size and lie within the canvas")); } });
    if (v.recipe !== null) {
      if (!record(v.recipe, ["inputs"], [...p, "recipe"], out)) return;
      const inputs = sequence(v.recipe.inputs, [...p, "recipe", "inputs"], out) ?? []; counts.inputs += inputs.length;
      if (inputs.length < 1 || inputs.length > 4096) out.push(report([...p, "recipe", "inputs"], "recipe must contain 1 to 4,096 inputs"));
      inputs.forEach((input, ii) => {
        const q: ArtworkPath = [...p, "recipe", "inputs", ii];
        if (version2) {
          if (!record(input, ["sample", "offset", "transform", "recolour"], q, out)) return;
          tuple(input.offset, 2, -8192, 8192, [...q, "offset"], out);
          validateSample(input.sample, [...q, "sample"], out);
          validateTransform(input.transform, [...q, "transform"], out);
          if (input.recolour !== null) validateRecolour(input.recolour, [...q, "recolour"], out);
        } else {
          if (!record(input, ["sample", "offset"], q, out)) return;
          tuple(input.offset, 2, -8192, 8192, [...q, "offset"], out);
          validateSample(input.sample, [...q, "sample"], out);
        }
      });
    }
    const patches = sequence(v.overrides, [...p, "overrides"], out) ?? []; counts.patches += patches.length;
    patches.forEach((patch, pi) => {
      const q: ArtworkPath = [...p, "overrides", pi];
      if (version2 && isObject(patch) && Object.hasOwn(patch, "rect")) {
        if (!record(patch, ["rect", "recolour"], q, out)) return;
        if (tuple(patch.rect, 4, 0, 8192, [...q, "rect"], out)) {
          const [x, y, width, height] = patch.rect as [number, number, number, number];
          const [canvasWidth, canvasHeight] = Array.isArray(value.canvas) ? value.canvas : [0, 0];
          if (width < 1 || height < 1 || x + width > Number(canvasWidth) || y + height > Number(canvasHeight)) out.push(report([...q, "rect"], "rectangle must have positive size and lie wholly within the canvas"));
        }
        validateRecolour(patch.recolour, [...q, "recolour"], out);
      } else {
        if (!record(patch, ["png", "offset"], q, out)) return;
        cleanPath(patch.png, [...q, "png"], out, true);
        tuple(patch.offset, 2, -8192, 8192, [...q, "offset"], out);
      }
    });
  });
  if (counts.cels > 4096) out.push(report(["frames"], "at most 4,096 cels are allowed"));
  if (counts.rects > 8192) out.push(report(["frames"], "at most 8,192 region rectangles are allowed"));
  if (counts.inputs > 4096) out.push(report(["frames"], "at most 4,096 recipe inputs are allowed"));
  if (counts.patches > 4096) out.push(report(["frames"], "at most 4,096 patches are allowed"));
  if (frameCanvasPixels > 16_777_216) out.push(report(["frames"], "sum of frame canvases exceeds 16,777,216 pixels"));
  if (value.tags !== undefined && (!Array.isArray(value.tags) || value.tags.some((tag) => typeof tag !== "string"))) out.push(report(["tags"], "tags must be a sequence of text values"));
  if (value.pluginData !== undefined && !isObject(value.pluginData)) out.push(report(["pluginData"], "expected a plugin-data mapping"));
  return out;
}

function utf8Length(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x80) bytes++;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}

function countCoreNodes(root: Node): number {
  let count = 0;
  const pending: { readonly node: Node; readonly root: boolean }[] = [{ node: root, root: true }];
  while (pending.length > 0 && count <= MAX_CORE_NODES) {
    const current = pending.pop()!;
    count++;
    if (isMap(current.node)) {
      for (const item of current.node.items as Pair[]) {
        if (item.key !== null && item.key !== undefined) pending.push({ node: item.key as Node, root: false });
        const key = item.key !== null && item.key !== undefined && isScalar(item.key) ? String(item.key.value) : "";
        if (current.root && (key === "metadata" || key === "pluginData")) continue;
        if (item.value !== null && item.value !== undefined) pending.push({ node: item.value as Node, root: false });
      }
    } else if (isSeq(current.node)) {
      for (const item of current.node.items) if (item !== null && item !== undefined) pending.push({ node: item as Node, root: false });
    }
  }
  return count;
}
function metrics(artwork: ArtworkSource, utf8Bytes: number, coreNodes: number): ArtworkSourceMetrics {
  let cels = 0;
  let regionRects = 0;
  let recipeInputs = 0;
  let patches = 0;
  for (const frame of artwork.frames) {
    cels += frame.cels.length;
    regionRects += frame.regions.length;
    recipeInputs += frame.recipe?.inputs.length ?? 0;
    patches += frame.overrides.length;
  }
  return {
    utf8Bytes,
    coreNodes,
    layers: artwork.layers.length,
    regions: artwork.regions.length,
    frames: artwork.frames.length,
    cels,
    regionRects,
    recipeInputs,
    patches,
    frameCanvasPixels: artwork.canvas[0] * artwork.canvas[1] * artwork.frames.length,
  };
}

function scanYaml(root: Node, lines: LineCounter, problems: ArtworkProblem[]): boolean {
  const pending: Node[] = [root];
  let unsupportedYaml = false;
  while (pending.length > 0) {
    const node = pending.pop()!;
    if (isAlias(node) || node.anchor !== undefined || node.tag !== undefined) {
      unsupportedYaml = true;
      problems.push({ kind: "shape", path: "", message: "YAML aliases, anchors and explicit tags are not supported", line: node.range == null ? null : lines.linePos(node.range[0]).line });
      continue;
    }
    if (isMap(node)) {
      const seen = new Set<string>();
      for (const pair of node.items as Pair[]) {
        const keyNode = pair.key;
        const key = keyNode && isScalar(keyNode) ? String(keyNode.value) : "?";
        const keyRange = keyNode && isScalar(keyNode) ? keyNode.range : null;
        if (key === "<<") {
          unsupportedYaml = true;
          problems.push({ kind: "shape", path: key, message: "YAML merge keys are not supported", line: keyRange == null ? null : lines.linePos(keyRange[0]).line });
        }
        if (seen.has(key)) problems.push({ kind: "shape", path: key, message: `duplicate key ${key}`, line: keyRange == null ? null : lines.linePos(keyRange[0]).line });
        seen.add(key);
        if (pair.value !== null && pair.value !== undefined) pending.push(pair.value as Node);
      }
    } else if (isSeq(node)) {
      for (const item of node.items) if (item !== null && item !== undefined) pending.push(item as Node);
    }
  }
  return unsupportedYaml;
}

function parseSource(source: string): { document: Document.Parsed; value: unknown; problems: ArtworkProblem[]; pluginProblems: readonly PluginBlockProblem[]; lines: LineCounter; coreNodes: number; utf8Bytes: number } {
  const lines = new LineCounter();
  const utf8Bytes = utf8Length(source);
  if (utf8Bytes > MAX_YAML_BYTES) {
    return {
      document: parseDocument("", { version: "1.2", schema: "core", lineCounter: lines, uniqueKeys: false }),
      value: null,
      problems: [report([], `source exceeds ${MAX_YAML_BYTES} UTF-8 bytes`)],
      pluginProblems: [],
      lines,
      coreNodes: 0,
      utf8Bytes,
    };
  }
  const document = parseDocument(source, { version: "1.2", schema: "core", lineCounter: lines, uniqueKeys: false });
  const problems: ArtworkProblem[] = [];
  for (const error of document.errors) problems.push({ kind:"shape", path:"", message:error.message, line:error.linePos?.[0]?.line ?? null });
  if (!document.contents || !isMap(document.contents)) problems.push(report([], "expected one YAML mapping"));
  let coreNodes = 0;
  if (document.contents && isMap(document.contents)) {
    coreNodes = countCoreNodes(document.contents as Node);
    if (coreNodes > MAX_CORE_NODES) {
      problems.push(report([], `source exceeds ${MAX_CORE_NODES} core nodes`));
      return { document, value: null, problems, pluginProblems: [], lines, coreNodes, utf8Bytes };
    }
  }
  const unsupportedYaml = document.contents && isMap(document.contents) ? scanYaml(document.contents as Node, lines, problems) : false;
  const value = document.contents && isMap(document.contents) && !unsupportedYaml && problems.length === 0 ? document.toJS() : null;
  const pluginProblems: readonly PluginBlockProblem[] = isObject(value) && value.pluginData !== undefined
    ? validatePluginData(document, source, lines, ROOT_KEYS)
    : [];
  if (isObject(value)) problems.push(...validateSource(value));
  return { document, value, problems, pluginProblems, lines, coreNodes, utf8Bytes };
}
 
/** Parse and validate an authored artwork source and expose the checker counters for bounded aggregate consumers. */
export function readArtworkSourceWithMetrics(source: string): ArtworkSourceReadWithMetricsResult {
  const parsed = parseSource(source);
  if (parsed.problems.length || !isObject(parsed.value)) return { ok:false, problems:parsed.problems };
  const artwork = parsed.value as unknown as ArtworkSource;
  return { ok:true, artwork, source, pluginProblems:parsed.pluginProblems, metrics:metrics(artwork, parsed.utf8Bytes, parsed.coreNodes) };
}

/** Parse and validate an authored artwork source without normalizing or upgrading its text. */
export function readArtworkSource(source: string): ArtworkSourceReadResult {
  const parsed = parseSource(source);
  if (parsed.problems.length || !isObject(parsed.value)) return { ok:false, problems:parsed.problems };
  return { ok:true, artwork:parsed.value as unknown as ArtworkSource, source, pluginProblems:parsed.pluginProblems };
}

/** Validate the document actually written, including the stamp this writer adds. Existing source is returned verbatim, preserving every unowned byte. */
export function writeArtworkSource(artwork: ArtworkSource, source?: string): ArtworkSourceWriteResult {
  if (!isObject(artwork)) return {ok:false,problems:[report([], `expected an artwork source mapping, found ${describe(artwork)}`)]};
  if (source !== undefined) {
    const existing = readArtworkSource(source);
    if (!existing.ok) return existing;
    if (JSON.stringify(existing.artwork) !== JSON.stringify(artwork)) return {ok:false,problems:[{kind:"edit",path:"",message:"source-backed artwork writes require a source-preserving property edit",line:null}]};
    return {ok:true,text:source};
  }
  const ordered = { contract: ARTWORK_SOURCE_CONTRACT, version: artwork.version ?? ARTWORK_SOURCE_VERSION, ...(artwork.tags === undefined ? {} : {tags:artwork.tags}), ...(artwork.metadata === undefined ? {} : {metadata:artwork.metadata}), canvas: artwork.canvas, layers: artwork.layers, regions: artwork.regions, frames: artwork.frames, retired: artwork.retired, ...(artwork.pluginData === undefined ? {} : {pluginData:artwork.pluginData}) };
  const text = `${JSON.stringify(ordered,null,2)}\n`;
  const written = readArtworkSource(text);
  return written.ok ? {ok:true,text} : {ok:false,problems:written.problems};
}

function editablePropertyPath(path: ArtworkPath): boolean {
  if (path.length !== 3 || typeof path[1] !== "number" || !Number.isInteger(path[1]) || path[1] < 0) return false;
  return path[0] === "layers" && (path[2] === "name" || path[2] === "opacity")
    || path[0] === "regions" && path[2] === "name"
    || path[0] === "frames" && (path[2] === "name" || path[2] === "durationMs");
}

function hasNonFiniteNumber(value: unknown): boolean {
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasNonFiniteNumber);
  if (value !== null && typeof value === "object") return Object.values(value).some(hasNonFiniteNumber);
  return false;
}

function sourceLineStart(source: string, offset: number): number {
  return Math.max(source.lastIndexOf("\n", offset - 1), source.lastIndexOf("\r", offset - 1)) + 1;
}
function sourcePreviousLineStart(source: string, lineStart: number): number {
  const previousLineEnd = source[lineStart - 1] === "\n" && source[lineStart - 2] === "\r"
    ? lineStart - 2
    : lineStart - 1;
  return sourceLineStart(source, previousLineEnd);
}

function commentStartBefore(source: string, start: number, indentation?: string): number {
  const itemLineStart = sourceLineStart(source, start);
  const ownerIndentation = indentation ?? (/^[ \t]*$/.test(source.slice(itemLineStart, start))
    ? source.slice(itemLineStart, start)
    : null);
  if (ownerIndentation == null) return start;
  let commentStart = itemLineStart;
  let foundComment = false;
  let lineStart = itemLineStart;
  while (lineStart > 0) {
    const previousStart = sourcePreviousLineStart(source, lineStart);
    const line = source.slice(previousStart, lineStart).replace(/[\r\n]+$/, "");
    const lineIndentation = /^[ \t]*/.exec(line)?.[0] ?? "";
    if (lineIndentation === ownerIndentation && line.slice(lineIndentation.length).startsWith("#")) {
      foundComment = true;
      commentStart = previousStart;
    } else if (!/^[ \t]*$/.test(line)) {
      break;
    }
    lineStart = previousStart;
  }
  return foundComment ? commentStart : start;
}

function standaloneCommentSource(source: string, start: number, end: number): string {
  const lines = source.slice(start, end).match(/[^\r\n]*(?:\r\n|\n|\r|$)/g) ?? [];
  let first = -1;
  let last = -1;
  for (let index = 0; index < lines.length; index += 1) {
    if (/^[ \t]*#/.test(lines[index]!.replace(/[\r\n]+$/, ""))) {
      if (first < 0) first = index;
      last = index;
    }
  }
  return first < 0 ? "" : lines.slice(first, last + 1).join("");
}

function blockSequenceIndentation(source: string, sequence: Node): string | null {
  if (sequence.range == null) return null;
  const start = sourceLineStart(source, sequence.range[0]);
  const end = source.indexOf("\n", start);
  return /^( *)-/.exec(source.slice(start, end < 0 ? undefined : end))?.[1] ?? null;
}

function blockSequenceItemLineStart(source: string, sequence: Node, item: Node, indentation: string): number | null {
  if (sequence.range == null || item.range == null) return null;
  const sequenceLineStart = sourceLineStart(source, sequence.range[0]);
  let lineStart = sourceLineStart(source, item.range[0]);
  while (lineStart >= sequenceLineStart) {
    const lineEnd = source.indexOf("\n", lineStart);
    const line = source.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).replace(/\r$/, "");
    if (line.startsWith(`${indentation}-`) && /^[ \t]*-(?:[ \t]+|$|#)/.test(line.slice(indentation.length))) return lineStart;

    if (lineStart === sequenceLineStart) break;
    const previous = sourcePreviousLineStart(source, lineStart);
    if (previous >= lineStart) break;
    lineStart = previous;
  }
  return null;
}

function blockSequenceEndBoundary(source: string, sequence: Node): number | null {
  if (sequence.range == null) return null;
  const end = sequence.range[1];
  const lineStart = sourceLineStart(source, end);
  if (/^[ \t]*$/.test(source.slice(lineStart, end))) return lineStart;
  if (source[end] === "\r" && source[end + 1] === "\n") return end + 2;
  if (source[end] === "\n") return end + 1;
  return end;
}

function recipeInputItemBoundary(source: string, document: Document.Parsed, path: readonly (string | number)[]): number | null {
  const inputsIndex = path.indexOf("inputs");
  const candidate = inputsIndex >= 0 ? path[inputsIndex + 1] : null;
  const inputNumber = typeof candidate === "number" ? candidate : null;
  if (inputNumber === null) return null;
  const inputs = document.getIn(path.slice(0, inputsIndex + 1), true) as Node | null;
  if (!isSeq(inputs) || inputs.flow === true) return null;
  const nextItem = inputs.items[inputNumber + 1] as Node | undefined;
  if (nextItem?.range == null) return blockSequenceEndBoundary(source, inputs);
  const indentation = blockSequenceIndentation(source, inputs);
  if (indentation == null) return null;
  const marker = blockSequenceItemLineStart(source, inputs, nextItem, indentation);
  return marker == null ? null : commentStartBefore(source, marker, indentation);
}

function shrinkSequenceSplices(
  source: string,
  sequence: Node,
  removed: ReadonlySet<number>,
  containingItemBoundary: number | null,
): Splice[] | null {
  if (!isSeq(sequence) || sequence.range == null || removed.size === 0 || removed.size === sequence.items.length) return null;
  const indentation = sequence.flow === true ? null : blockSequenceIndentation(source, sequence);
  if (sequence.flow !== true && indentation == null) return null;
  const startOf = (index: number): number | null => {
    const item = sequence.items[index] as Node | undefined;
    if (item?.range == null) return null;
    const physicalStart = sequence.flow === true ? item.range[0] : blockSequenceItemLineStart(source, sequence, item, indentation!);
    return physicalStart == null ? null : commentStartBefore(source, physicalStart, indentation ?? undefined);
  };
  const sequenceEnd = sequence.flow === true
    ? sequence.range[1] - 1
    : blockSequenceEndBoundary(source, sequence);
  if (sequenceEnd == null || sequenceEnd < 0) return null;
  const endOf = containingItemBoundary == null ? sequenceEnd : Math.min(sequenceEnd, containingItemBoundary);
  const splices: Splice[] = [];
  let index = 0;
  while (index < sequence.items.length) {
    if (!removed.has(index)) { index += 1; continue; }
    const first = index;
    while (index + 1 < sequence.items.length && removed.has(index + 1)) index += 1;
    const nextRetained = index + 1 < sequence.items.length ? startOf(index + 1) : endOf;
    const start = startOf(first);
    if (start == null || nextRetained == null || start > nextRetained) return null;
    splices.push({ start, end: nextRetained, text: "" });
    index += 1;
  }
  return splices;
}

function shrinkingSequenceAlignment(before: readonly unknown[], after: readonly unknown[]): readonly number[] | null {
  const beforeLength = before.length;
  const afterLength = after.length;
  if (afterLength > beforeLength || afterLength === 0) return null;
  const beforeJson = before.map((item) => JSON.stringify(item));
  const afterJson = after.map((item) => JSON.stringify(item));
  const lcs = Array.from({ length: beforeLength + 1 }, () => Array<number>(afterLength + 1).fill(0));
  for (let i = beforeLength - 1; i >= 0; i -= 1) {
    for (let j = afterLength - 1; j >= 0; j -= 1) {
      lcs[i]![j] = beforeJson[i] === afterJson[j]
        ? 1 + lcs[i + 1]![j + 1]!
        : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const anchors: [number, number][] = [];
  let beforeIndex = 0;
  let afterIndex = 0;
  while (beforeIndex < beforeLength && afterIndex < afterLength) {
    if (beforeJson[beforeIndex] === afterJson[afterIndex]) {
      anchors.push([beforeIndex, afterIndex]);
      beforeIndex += 1;
      afterIndex += 1;
    } else if (lcs[beforeIndex + 1]![afterIndex]! >= lcs[beforeIndex]![afterIndex + 1]!) {
      beforeIndex += 1;
    } else {
      afterIndex += 1;
    }
  }

  const alignment = Array<number>(afterLength).fill(-1);
  let previousBefore = -1;
  let previousAfter = -1;
  for (const [anchorBefore, anchorAfter] of [...anchors, [beforeLength, afterLength] as [number, number]]) {
    const beforeGapLength = anchorBefore - previousBefore - 1;
    const afterGapLength = anchorAfter - previousAfter - 1;
    if (afterGapLength > beforeGapLength) return null;
    for (let offset = 0; offset < afterGapLength; offset += 1) {
      alignment[previousAfter + 1 + offset] = previousBefore + 1 + offset;
    }
    if (anchorBefore < beforeLength) alignment[anchorAfter] = anchorBefore;
    previousBefore = anchorBefore;
    previousAfter = anchorAfter;
  }
  return alignment.every((index) => index >= 0) ? alignment : null;
}

function replaceSequenceSplice(source: string, sequence: Node, after: readonly unknown[]): Splice | null {
  if (!isSeq(sequence) || sequence.range == null) return null;
  const serialized = JSON.stringify(after);
  if (serialized === undefined) return null;
  if (sequence.flow === true) return { start: sequence.range[0], end: sequence.range[1], text: serialized };
  const indentation = blockSequenceIndentation(source, sequence);
  const end = blockSequenceEndBoundary(source, sequence);
  if (indentation == null || end == null) return null;
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const trailingNewline = end > 0 && source[end - 1] === "\n" ? newline : "";
  return {
    start: sourceLineStart(source, sequence.range[0]),
    end,
    text: `${indentation}${serialized}${trailingNewline}`,
  };
}

/** Plan the smallest source splices for a recipe update, retaining comments on unchanged nodes. */
function preserveRecipeSplices(
  source: string,
  document: Document.Parsed,
  path: (string | number)[],
  before: unknown,
  after: unknown,
): Splice[] | null {
  if (JSON.stringify(before) === JSON.stringify(after)) return [];
  const node = document.getIn(path, true) as Node | null;
  if (node?.range == null) return null;

  if (isMap(node) && isObject(before) && isObject(after)) {
    const keys = Object.keys(before);
    if (keys.length === Object.keys(after).length && keys.every((key) => Object.hasOwn(after, key))) {
      const splices: Splice[] = [];
      for (const key of keys) {
        const child = preserveRecipeSplices(source, document, [...path, key], before[key], after[key]);
        if (child === null) return null;
        splices.push(...child);
      }
      return splices;
    }
  }
  if (isSeq(node) && Array.isArray(before) && Array.isArray(after) && node.items.length === before.length) {
    if (after.length < before.length) {
      if (after.length === 0) return null;
      const alignment = shrinkingSequenceAlignment(before, after);
      if (alignment == null) {
        const replacement = replaceSequenceSplice(source, node, after);
        return replacement == null ? null : [replacement];
      }
      const removed = new Set(before.map((_, index) => index).filter((index) => !alignment.includes(index)));
      const deletions = shrinkSequenceSplices(source, node, removed, recipeInputItemBoundary(source, document, path));
      if (deletions == null) return null;
      const updates: Splice[] = [];
      for (let index = 0; index < after.length; index += 1) {
        const originalIndex = alignment[index]!;
        const child = preserveRecipeSplices(source, document, [...path, originalIndex], before[originalIndex], after[index]);
        if (child === null) return null;
        updates.push(...child);
      }
      return [...updates, ...deletions];
    }

    const splices: Splice[] = [];
    for (let index = 0; index < before.length; index += 1) {
      const child = preserveRecipeSplices(source, document, [...path, index], before[index], after[index]);
      if (child === null) return null;
      splices.push(...child);
    }
    if (before.length === after.length) return splices;

    const newline = source.includes("\r\n") ? "\r\n" : "\n";
    const added: string[] = [];
    for (const item of after.slice(before.length)) {
      const serialized = JSON.stringify(item);
      if (serialized === undefined) return null;
      added.push(serialized);
    }
    if (node.flow === true) {
      const lastItem = node.items.at(-1) as Node | undefined;
      const insertion = lastItem?.range?.[1] ?? node.range[1] - 1;
      splices.push({
        start: insertion,
        end: insertion,
        text: `${lastItem == null ? "" : ", "}${added.join(", ")}`,
      });
    } else {
      const indentation = blockSequenceIndentation(source, node);
      if (indentation == null) return null;
      const text = added.map((item) => `${indentation}- ${item}`).join(newline);
      let insertion = blockSequenceEndBoundary(source, node);
      if (insertion == null) return null;
      const needsLineBreak = insertion > 0 && source[insertion - 1] !== "\n";
      splices.push({
        start: insertion,
        end: insertion,
        text: `${needsLineBreak ? newline : ""}${text}${newline}`,
      });
    }
    return splices;
  }


  const start = node.range[0];
  const nextInputStart = recipeInputItemBoundary(source, document, path);
  let end = node.range[1];
  if (nextInputStart != null && end > nextInputStart) end = nextInputStart;
  if (end < start) return null;
  const lineStart = Math.max(
    source.lastIndexOf("\n", start - 1) + 1,
    source.lastIndexOf("\r", start - 1) + 1,
  );
  const implicitNullNeedsSeparator = before === null && start === end
    && source.slice(lineStart, start).endsWith(":");
  const needsLineBreak = end > 0 && source[end - 1] === "\n";
  const suffixNeedsSpace = start === end && source.slice(end).startsWith("#");
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const comments = standaloneCommentSource(source, start, end);
  return [{
    start,
    end,
    text: `${implicitNullNeedsSeparator ? " " : ""}${JSON.stringify(after)}${suffixNeedsSpace ? " " : ""}${needsLineBreak || comments ? newline : ""}${comments}`,
  }];
}

/** Replace several existing frame fields from one original AST, validating only the final document. */
function replaceFrameSourceFields(source: string, frameId: string, updates: {
  readonly recipe?: ArtworkRecipe | null;
  readonly overrides?: readonly ArtworkOverride[];
}): ArtworkSourceReadResult {
  const parsed = parseSource(source);
  if (parsed.problems.length > 0 || !isObject(parsed.value)) return { ok: false, problems: parsed.problems };
  const artwork = parsed.value as unknown as ArtworkSource;
  const frameIndex = artwork.frames.findIndex((frame) => frame.id === frameId);
  const problem = (field: "recipe" | "overrides", message: string): ArtworkSourceReadResult => ({
    ok: false, problems: [{ kind: "edit", path: `frames.${frameId}.${field}`, message, line: null }],
  });
  if (frameIndex < 0) return problem("recipe", "The selected frame does not exist.");
  const frame = artwork.frames[frameIndex]!;
  const changes: { readonly field: "recipe" | "overrides"; readonly value: unknown }[] = [];
  if (Object.prototype.hasOwnProperty.call(updates, "recipe")) changes.push({ field: "recipe", value: updates.recipe });
  if (Object.prototype.hasOwnProperty.call(updates, "overrides")) changes.push({ field: "overrides", value: updates.overrides });
  const splices: Splice[] = [];
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  for (const { field, value } of changes) {
    if (hasNonFiniteNumber(value)) return problem(field, "The draft contains a non-finite number.");
    if (JSON.stringify(frame[field]) === JSON.stringify(value)) continue;
    const node = parsed.document.getIn(["frames", frameIndex, field], true) as Node | null;
    if (node?.range == null) return problem(field, `The existing ${field} field is not editable.`);
    if (field === "recipe") {
      const recipeSplices = preserveRecipeSplices(source, parsed.document, ["frames", frameIndex, field], frame[field], value);
      if (recipeSplices === null) return problem(field, "The existing recipe field is not editable.");
      splices.push(...recipeSplices);
      continue;
    }
    const following = source.slice(node.range[1]);
    const needsLineBreak = /^[\t ]+[^#\s]/.test(following);
    splices.push({
      start: node.range[0], end: node.range[1],
      text: `${JSON.stringify(value)}${needsLineBreak ? newline : ""}`,
    });
  }
  if (splices.length === 0) return { ok: true, artwork, source, pluginProblems: parsed.pluginProblems };
  return readArtworkSource(applySplices(source, splices));
}

/** Change one existing scalar leaf in place; arrays and mappings are not regenerated. */
function replaceFrameSourceField(source: string, frameId: string, field: "recipe" | "overrides", value: unknown): ArtworkSourceEditResult {
  const updates = field === "recipe"
    ? { recipe: value as ArtworkRecipe | null }
    : { overrides: value as readonly ArtworkOverride[] };
  const result = replaceFrameSourceFields(source, frameId, updates);
  return result.ok ? { ok: true, text: result.source } : result;
}

/** Replace recipe instructions and local overrides atomically; no generated PNG is written. */
export function setArtworkSourceRecipeAndOverrides(source: string, frameId: string, updates: {
  readonly recipe?: ArtworkRecipe | null;
  readonly overrides?: readonly ArtworkOverride[];
}): ArtworkSourceReadResult {
  return replaceFrameSourceFields(source, frameId, updates);
}

/** Replace recipe instructions as one undoable manifest edit; no generated PNG is written. */
export function setArtworkSourceRecipe(source: string, frameId: string, recipe: ArtworkRecipe | null): ArtworkSourceEditResult {
  return replaceFrameSourceField(source, frameId, "recipe", recipe);
}

/** Replace ordered frame overrides as one undoable manifest edit; no generated PNG is written. */
export function setArtworkSourceOverrides(source: string, frameId: string, overrides: readonly ArtworkOverride[]): ArtworkSourceEditResult {
  return replaceFrameSourceField(source, frameId, "overrides", overrides);
}

/** Explicitly upgrade a pre.1 source and give each existing recipe input pre.2 identity defaults. */
export function upgradeArtworkSourceToPre2(source: string): ArtworkSourceEditResult {
  const parsed = parseSource(source);
  if (parsed.problems.length > 0 || !isObject(parsed.value)) return { ok: false, problems: parsed.problems };
  const version = parsed.value.version;
  const problem = (message: string): ArtworkSourceEditResult => ({
    ok: false, problems: [{ kind: "edit", path: "version", message, line: null }],
  });
  if (typeof version !== "string" || !/^1\.0\.0-pre\.1(?:\+|$)/.test(version)) {
    return problem("Only a pre.1 artwork source can be upgraded to pre.2.");
  }
  const versionNode = parsed.document.getIn(["version"], true) as Node | null;
  if (versionNode?.range == null) return problem("The artwork source version is not editable.");
  const splices: Splice[] = [{
    start: versionNode.range[0],
    end: versionNode.range[1],
    text: version.replace(/^1\.0\.0-pre\.1/, ARTWORK_SOURCE_VERSION_PRE2),
  }];
  const frames = sequence(parsed.value.frames, ["frames"], []) ?? [];
  frames.forEach((frame, frameIndex) => {
    if (!isObject(frame) || frame.recipe === null || !isObject(frame.recipe) || !Array.isArray(frame.recipe.inputs)) return;
    frame.recipe.inputs.forEach((input, inputIndex) => {
      if (!isObject(input)) return;
      const node = parsed.document.getIn(["frames", frameIndex, "recipe", "inputs", inputIndex], true) as Node | null;
      if (node?.range == null) return;
      splices.push({
        start: node.range[0],
        end: node.range[1],
        text: JSON.stringify({ ...input, transform: { flipX: false, quarterTurns: 0 }, recolour: null }),
      });
    });
  });
  const text = applySplices(source, splices);
  const checked = readArtworkSource(text);
  return checked.ok ? { ok: true, text } : checked;
}

export function setArtworkSourceProperty(source: string, path: ArtworkPath, value: string | number | boolean): ArtworkSourceEditResult {
  const parsed = parseSource(source);
  if (parsed.problems.length || !isObject(parsed.value) || !parsed.document.contents || !isMap(parsed.document.contents)) return {ok:false,problems:parsed.problems.length ? parsed.problems : [report(path,"document is not editable") ]};
  if (!editablePropertyPath(path)) return {ok:false,problems:[{kind:"edit",path:pathText(path),message:"only layer, region and frame display properties can be edited; IDs and references are preserved",line:null}]};
  let node: Node | null = parsed.document.contents as Node;
  for (const part of path) {
    if (typeof part === "number" && isSeq(node)) node = (node.items[part] as Node | undefined) ?? null;
    else if (typeof part === "string" && isMap(node)) {
      const pair: Pair | undefined = (node.items as Pair[]).find((candidate: Pair) => isScalar(candidate.key) && candidate.key.value === part);
      node = pair?.value as Node | null ?? null;
    }
    else node = null;
  }
  if (!node || !isScalar(node) || node.range == null) return {ok:false,problems:[{kind:"edit",path:pathText(path),message:"only an existing scalar property can be edited",line:null}]};
  const splice: Splice = { start:node.range[0], end:node.range[1], text:typeof value === "string" ? JSON.stringify(value) : String(value) };
  const textResult = applySplices(source,[splice]);
  const checked = readArtworkSource(textResult);
  return checked.ok ? {ok:true,text:textResult} : {ok:false,problems:checked.problems};
}

/** Move or resize one existing frame/region crop without replacing its YAML sequence or its IDs. */
export function setArtworkSourceRegionRect(source: string, frameId: string, regionId: string, rect: ArtworkRegionRect["rect"]): ArtworkSourceEditResult {
  const parsed = parseSource(source);
  if (parsed.problems.length > 0) return { ok: false, problems: parsed.problems };
  const artwork = parsed.value as ArtworkSource;
  const frame = artwork.frames.findIndex((candidate) => candidate.id === frameId);
  const region = artwork.frames[frame]?.regions.findIndex((candidate) => candidate.region === regionId) ?? -1;
  const path = ["frames", frame, "regions", region, "rect"] as const;
  const problem = (message: string): ArtworkSourceEditResult => ({
    ok: false, problems: [{ kind: "edit", path: pathText(path), message, line: null }],
  });
  if (region < 0) return problem("That region has no rectangle in the selected frame.");
  const node = parsed.document.getIn(path, true);
  if (!isSeq(node)) return problem("The existing rectangle is not editable.");
  const splices: Splice[] = [];
  for (const index of [0, 1, 2, 3] as const) {
    const coordinate = node.items[index];
    if (!isScalar(coordinate) || coordinate.range == null) return problem("The existing rectangle is not editable.");
    if (coordinate.value !== rect[index]) splices.push({ start: coordinate.range[0], end: coordinate.range[1], text: String(rect[index]) });
  }
  if (splices.length === 0) return { ok: true, text: source };
  const text = applySplices(source, splices);
  const checked = readArtworkSource(text);
  return checked.ok ? { ok: true, text } : checked;
}
/** Add a globally named region and its crop to one frame without reprinting existing YAML. */
export function addArtworkSourceRegion(source: string, frameId: string, regionId: string, name: string, rect: ArtworkRegionRect["rect"]): ArtworkSourceEditResult {
  const parsed = parseSource(source);
  if (parsed.problems.length > 0) return { ok: false, problems: parsed.problems };
  const artwork = parsed.value as ArtworkSource;
  const problem = (path: ArtworkPath, message: string): ArtworkSourceEditResult => ({
    ok: false, problems: [{ kind: "edit", path: pathText(path), message, line: null }],
  });
  if (typeof regionId !== "string" || !ID.test(regionId)) return problem(["regions"], "Region ID must match [a-z][a-z0-9-]{0,63}.");
  if (artwork.regions.some((region) => region.id === regionId) || artwork.retired.regions.includes(regionId)) return problem(["regions"], `Region ID ${regionId} is active or retired.`);
  if (typeof name !== "string" || name.trim().length === 0) return problem(["regions"], "Region name must not be empty.");
  if (typeof frameId !== "string" || !artwork.frames.some((frame) => frame.id === frameId)) return problem(["frames"], "The selected frame does not exist.");
  if (!Array.isArray(rect) || rect.length !== 4 || ![0, 1, 2, 3].every((i) => Number.isInteger(rect[i]))) return problem(["frames", frameId, "regions"], "Region rectangle must contain four whole-pixel coordinates.");
  const [x, y, width, height] = rect;
  if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > artwork.canvas[0] || y + height > artwork.canvas[1]) return problem(["frames", frameId, "regions"], "Region rectangle must have positive size wholly within the canvas.");
  const root = parsed.document.contents;
  if (!isMap(root)) return problem([], "Document root is not editable.");
  const rootRegions = root.get("regions", true);
  const frameIndex = artwork.frames.findIndex((frame) => frame.id === frameId);
  const frameNode = parsed.document.getIn(["frames", frameIndex], true);
  const frameRegions = isMap(frameNode) ? frameNode.get("regions", true) : null;
  if (!isSeq(rootRegions) || !isSeq(frameRegions)) return problem(["frames", frameId, "regions"], "Region lists are not editable.");
  const globalSplice = appendSourceSequenceItem(source, rootRegions, { id: regionId, name });
  const cropSplice = appendSourceSequenceItem(source, frameRegions, { region: regionId, rect });
  if (!globalSplice || !cropSplice) return problem(["regions"], "Could not locate both region lists for a source-preserving insertion.");
  const text = applySplices(source, [globalSplice, cropSplice]);
  const checked = readArtworkSource(text);
  return checked.ok ? { ok: true, text } : checked;
}

/** Append an independent copy of one frame while preserving all existing source bytes. */
export function duplicateArtworkSourceFrame(source: string, frameId: string, duplicateId: string, name: string): ArtworkSourceEditResult {
  const parsed = parseSource(source);
  if (parsed.problems.length > 0) return { ok: false, problems: parsed.problems };
  const artwork = parsed.value as ArtworkSource;
  const problem = (message: string): ArtworkSourceEditResult => ({
    ok: false, problems: [{ kind: "edit", path: "frames", message, line: null }],
  });
  if (!ID.test(duplicateId)) return problem("Frame ID must match [a-z][a-z0-9-]{0,63}.");
  if (artwork.frames.some((frame) => frame.id === duplicateId) || artwork.retired.frames.includes(duplicateId)) {
    return problem(`Frame ID ${duplicateId} is active or retired.`);
  }
  if (typeof name !== "string" || name.trim().length === 0) return problem("Frame name must not be empty.");
  const frame = artwork.frames.find((candidate) => candidate.id === frameId);
  if (frame === undefined) return problem("The selected frame does not exist.");
  if (artwork.frames.length >= 1024) return problem("An artwork source can contain at most 1,024 frames.");
  const root = parsed.document.contents;
  const framesNode = isMap(root) ? root.get("frames", true) : null;
  if (!isSeq(framesNode)) return problem("The frame list is not editable.");
  const splice = appendSourceSequenceItem(source, framesNode, { ...frame, id: duplicateId, name });
  if (splice === null) return problem("Could not locate the frame list for a source-preserving insertion.");
  const text = applySplices(source, [splice]);
  const checked = readArtworkSource(text);
  return checked.ok ? { ok: true, text } : checked;
}

/** Grow the existing canvas without moving artwork, rewriting other YAML, or creating pixel payloads. */
export function growArtworkSourceCanvas(source: string, canvas: ArtworkSource["canvas"]): ArtworkSourceEditResult {
  const parsed = parseSource(source);
  if (parsed.problems.length > 0) return { ok: false, problems: parsed.problems };
  const previous = (parsed.value as ArtworkSource).canvas;
  const problem = (message: string): ArtworkSourceEditResult => ({
    ok: false, problems: [{ kind: "edit", path: "canvas", message, line: null }],
  });
  if (!Array.isArray(canvas) || canvas.length !== 2 || !Number.isInteger(canvas[0]) || !Number.isInteger(canvas[1])
    || canvas[0] < previous[0] || canvas[1] < previous[1]
    || (canvas[0] === previous[0] && canvas[1] === previous[1])) {
    return problem("Increase at least one whole-pixel canvas dimension without shrinking either dimension.");
  }
  const node = parsed.document.getIn(["canvas"], true);
  if (!isSeq(node)) return problem("The existing canvas dimensions are not editable.");
  const splices: Splice[] = [];
  for (const index of [0, 1] as const) {
    const coordinate = node.items[index];
    if (!isScalar(coordinate) || coordinate.range == null) return problem("The existing canvas dimensions are not editable.");
    if (coordinate.value !== canvas[index]) splices.push({ start: coordinate.range[0], end: coordinate.range[1], text: String(canvas[index]) });
  }
  const text = applySplices(source, splices);
  const checked = readArtworkSource(text);
  return checked.ok ? { ok: true, text } : checked;
}

/** Project-relative references in a valid manifest; missing targets are not rewritten or guessed. */
export type ArtworkSourceReference = {
  readonly path: string;
  readonly kind: "source" | "raster" | "payload";
  readonly field: string;
  readonly ownerFrame: string;
  readonly frame?: string;
  readonly region?: string;
  readonly rect?: readonly [number, number, number, number];
};

export function artworkSourceReferences(source: ArtworkSource): readonly ArtworkSourceReference[] {
  const references: ArtworkSourceReference[] = [];
  source.frames.forEach((frame, frameIndex) => {
    frame.cels.forEach((cel, celIndex) => references.push({
      path: cel.png, kind: "payload", ownerFrame: frame.id, field: `frames[${frameIndex}].cels[${celIndex}].png`,
    }));
    frame.overrides.forEach((patch, patchIndex) => {
      if (!("png" in patch)) return;
      references.push({
        path: patch.png, kind: "payload", ownerFrame: frame.id, field: `frames[${frameIndex}].overrides[${patchIndex}].png`,
      });
    });
    frame.recipe?.inputs.forEach((input, inputIndex) => {
      const field = `frames[${frameIndex}].recipe.inputs[${inputIndex}].sample`;
      if ("source" in input.sample) references.push({
        path: input.sample.source, kind: "source", ownerFrame: frame.id, frame: input.sample.frame,
        region: input.sample.region, field,
      });
      else references.push({
        path: input.sample.file, kind: "raster", ownerFrame: frame.id,
        rect: input.sample.rect, field,
      });
    });
  });
  return references;
}
