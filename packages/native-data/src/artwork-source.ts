/** Native editable artwork source contract (docs/spec/formats/native-artwork-source.md). */
import { isAlias, isMap, isScalar, isSeq, LineCounter, parseDocument, type Document, type Node, type Pair, type Scalar, type YAMLMap, type YAMLSeq } from "yaml";
import { validatePluginData, type PluginBlockProblem } from "./plugin-data.ts";
import { applySplices, scalarText, type Splice } from "./splice.ts";

export const ARTWORK_SOURCE_CONTRACT = "artwork-source";
export const ARTWORK_SOURCE_VERSION = "1.0.0-pre.1";
const ROOT_KEYS = ["contract", "version", "tags", "metadata", "canvas", "layers", "regions", "frames", "retired", "pluginData"] as const;
const ID = /^[a-z][a-z0-9-]{0,63}$/;
const PAYLOAD = /^\.tkr-artwork-pixels\/[a-f0-9]{64}\.png$/;
const SUPPORTED_VERSION = /^1\.0\.0-pre\.1(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const MAX_YAML_BYTES = 4 * 1024 * 1024;
const MAX_CORE_NODES = 32_768;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export type ArtworkPath = readonly (string | number)[];
export type ArtworkProblem = { readonly kind: "shape" | "reference" | "payload" | "edit"; readonly path: string; readonly message: string; readonly line: number | null };
export type ArtworkCel = { readonly layer: string; readonly png: string; readonly offset: readonly [number, number] };
export type ArtworkRegionRect = { readonly region: string; readonly rect: readonly [number, number, number, number] };
export type ArtworkSample = { readonly source: string; readonly frame: string; readonly region: string } | { readonly file: string; readonly rect: readonly [number, number, number, number] };
export type ArtworkRecipe = { readonly inputs: readonly { readonly sample: ArtworkSample; readonly offset: readonly [number, number] }[] };
export type ArtworkPatch = { readonly png: string; readonly offset: readonly [number, number] };
export type ArtworkLayer = { readonly id: string; readonly name: string; readonly visible: boolean; readonly opacity: number };
export type ArtworkRegion = { readonly id: string; readonly name: string };
export type ArtworkFrame = { readonly id: string; readonly name: string; readonly durationMs: number; readonly cels: readonly ArtworkCel[]; readonly regions: readonly ArtworkRegionRect[]; readonly recipe: ArtworkRecipe | null; readonly overrides: readonly ArtworkPatch[] };
export type ArtworkSource = { readonly canvas: readonly [number, number]; readonly layers: readonly ArtworkLayer[]; readonly regions: readonly ArtworkRegion[]; readonly frames: readonly ArtworkFrame[]; readonly retired: { readonly layers: readonly string[]; readonly frames: readonly string[]; readonly regions: readonly string[] }; readonly tags?: readonly string[]; readonly metadata?: unknown; readonly pluginData?: unknown };
export type ArtworkSourceReadResult = { readonly ok: true; readonly artwork: ArtworkSource; readonly source: string; readonly pluginProblems: readonly PluginBlockProblem[] } | { readonly ok: false; readonly problems: readonly ArtworkProblem[] };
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
      inputs.forEach((input, ii) => { const q: ArtworkPath = [...p, "recipe", "inputs", ii]; if (!record(input, ["sample", "offset"], q, out)) return; tuple(input.offset, 2, -8192, 8192, [...q, "offset"], out); validateSample(input.sample, [...q, "sample"], out); });
    }
    const patches = sequence(v.overrides, [...p, "overrides"], out) ?? []; counts.patches += patches.length;
    patches.forEach((patch, pi) => { const q: ArtworkPath = [...p,"overrides",pi]; if (!record(patch,["png","offset"],q,out)) return; cleanPath(patch.png,[...q,"png"],out,true); tuple(patch.offset,2,-8192,8192,[...q,"offset"],out); });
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
        if (keyNode !== null && keyNode !== undefined) pending.push(keyNode as Node);
        if (pair.value !== null && pair.value !== undefined) pending.push(pair.value as Node);
      }
    } else if (isSeq(node)) {
      for (const item of node.items) if (item !== null && item !== undefined) pending.push(item as Node);
    }
  }
  return unsupportedYaml;
}

function parseSource(source: string, keepSourceTokens = false): { document: Document.Parsed; value: unknown; problems: ArtworkProblem[]; pluginProblems: readonly PluginBlockProblem[]; lines: LineCounter } {
  const lines = new LineCounter();
  if (utf8Length(source) > MAX_YAML_BYTES) {
    return {
      document: parseDocument("", { version: "1.2", schema: "core", lineCounter: lines, uniqueKeys: false }),
      value: null,
      problems: [report([], `source exceeds ${MAX_YAML_BYTES} UTF-8 bytes`)],
      pluginProblems: [],
      lines,
    };
  }
  const document = parseDocument(source, { version: "1.2", schema: "core", lineCounter: lines, uniqueKeys: false, keepSourceTokens });
  const problems: ArtworkProblem[] = [];
  for (const error of document.errors) problems.push({ kind:"shape", path:"", message:error.message, line:error.linePos?.[0]?.line ?? null });
  if (!document.contents || !isMap(document.contents)) problems.push(report([], "expected one YAML mapping"));
  if (document.contents && isMap(document.contents)) {
    const count = countCoreNodes(document.contents as Node);
    if (count > MAX_CORE_NODES) {
      problems.push(report([], `source exceeds ${MAX_CORE_NODES} core nodes`));
      return { document, value: null, problems, pluginProblems: [], lines };
    }
  }
  const unsupportedYaml = document.contents && isMap(document.contents) ? scanYaml(document.contents as Node, lines, problems) : false;
  const value = document.contents && isMap(document.contents) && !unsupportedYaml && problems.length === 0 ? document.toJS() : null;
  const pluginProblems: readonly PluginBlockProblem[] = isObject(value) && value.pluginData !== undefined
    ? validatePluginData(document, source, lines, ROOT_KEYS)
    : [];
  if (isObject(value)) problems.push(...validateSource(value));
  return { document, value, problems, pluginProblems, lines };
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
  const ordered = { contract: ARTWORK_SOURCE_CONTRACT, version: ARTWORK_SOURCE_VERSION, ...(artwork.tags === undefined ? {} : {tags:artwork.tags}), ...(artwork.metadata === undefined ? {} : {metadata:artwork.metadata}), canvas: artwork.canvas, layers: artwork.layers, regions: artwork.regions, frames: artwork.frames, retired: artwork.retired, ...(artwork.pluginData === undefined ? {} : {pluginData:artwork.pluginData}) };
  const text = `${JSON.stringify(ordered,null,2)}\n`;
  const written = readArtworkSource(text);
  return written.ok ? {ok:true,text} : {ok:false,problems:written.problems};
}

function editablePropertyPath(path: ArtworkPath): boolean {
  if (path.length !== 3 || typeof path[1] !== "number" || !Number.isInteger(path[1]) || path[1] < 0) return false;
  return path[0] === "layers" && (path[2] === "name" || path[2] === "visible" || path[2] === "opacity")
    || path[0] === "regions" && path[2] === "name"
    || path[0] === "frames" && (path[2] === "name" || path[2] === "durationMs");
}

/** Change one existing scalar leaf in place; arrays and mappings are not regenerated. */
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

function editRefusal(path: ArtworkPath, message: string): ArtworkSourceEditResult {
  return { ok: false, problems: [{ kind: "edit", path: pathText(path), message, line: null }] };
}

function originalLayerId(artwork: ArtworkSource, layerId: string): string {
  const taken = new Set(artwork.retired.layers);
  for (const layer of artwork.layers) taken.add(layer.id);
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? "-original" : `-original-${i}`;
    const id = `${layerId.slice(0, 64 - suffix.length)}${suffix}`;
    if (!taken.has(id)) return id;
  }
}

/** A block scalar's header can carry a comment. Replace just the path on its content line. */
function replacePayloadScalar(source: string, node: Scalar, oldPng: string, png: string): Splice | null {
  if (node.range == null) return null;
  const [start, end] = node.range;
  if (node.type !== "BLOCK_LITERAL" && node.type !== "BLOCK_FOLDED") {
    return { start, end, text: scalarText(png, node) };
  }
  const headerEnd = source.indexOf("\n", start);
  const at = headerEnd < 0 ? -1 : source.indexOf(oldPng, headerEnd + 1);
  return at >= 0 && at + oldPng.length <= end ? { start: at, end: at + oldPng.length, text: png } : null;
}

function beforeYamlComments(source: string, start: number): number {
  let at = start;
  while (at > 0) {
    const previous = source.lastIndexOf("\n", at - 2) + 1;
    if (!/^[ \t]*#/.test(source.slice(previous, at))) break;
    at = previous;
  }
  return at;
}
function mappingEntryLine(source: string, pair: Pair, key: Scalar): number {
  const sourceToken = (pair as Pair & { srcToken?: { start?: readonly { type: string; offset: number }[] } }).srcToken;
  const indicator = sourceToken?.start?.find((token) => token.type === "explicit-key-ind");
  const entryStart = indicator?.offset ?? key.range![0];
  return source.lastIndexOf("\n", entryStart - 1) + 1;
}
function appendArtworkRecord(
  source: string, lines: LineCounter, parent: YAMLMap, list: YAMLSeq, entry: string, splices: Splice[],
): boolean {
  const last = list.items.at(-1);
  if (list.range == null || !isMap(last) || last.range == null) return false;
  const [start, end] = list.range;
  if (list.flow === true) {
    const close = end - 1;
    const [, valueEnd, itemEnd] = last.range;
    const comment = source.indexOf("#", valueEnd);
    if (comment < 0 || comment >= close) {
      splices.push({ start: valueEnd, end: valueEnd, text: `, ${entry}` });
      return true;
    }

    // Keep the old item's comment at the end of its own line. In a block parent,
    // `]` may be less indented than a flow item, so a new item needs its own indent.
    const trailingComma = source[itemEnd] === ",";
    if (!trailingComma) splices.push({ start: valueEnd, end: valueEnd, text: "," });
    const lineStart = source.lastIndexOf("\n", close - 1) + 1;
    const prefix = source.slice(lineStart, close);
    const record = trailingComma ? `${entry},` : entry;
    if (/^[ \t]*$/.test(prefix)) {
      const newline = source[lineStart - 2] === "\r" ? "\r\n" : "\n";
      const indent = /^ */.exec(prefix)![0];
      splices.push({ start: lineStart, end: lineStart, text: `${indent}  ${record}${newline}` });
    } else {
      // The original trailing comma is on the same line as the closer.
      splices.push({ start: close, end: close, text: ` ${record}` });
    }
    return true;
  }

  const pairIndex = parent.items.findIndex((pair) => pair.value === list);
  const nextPair = pairIndex < 0 ? undefined : parent.items.slice(pairIndex + 1).find((pair) => isScalar(pair.key));
  const nextKey = nextPair?.key;
  if (parent.flow === true || nextPair === undefined || !isScalar(nextKey) || nextKey.range == null) return false;
  const fieldLine = mappingEntryLine(source, nextPair, nextKey);
  const at = beforeYamlComments(source, fieldLine);
  const newline = source[at - 2] === "\r" ? "\r\n" : "\n";
  const indent = " ".repeat(lines.linePos(start).col - 1);
  splices.push({ start: at, end: at, text: `${indent}- ${entry}${newline}` });
  return true;
}

function yamlQuotedText(value: string): string {
  return JSON.stringify(value).replace(/[\u007f-\u009f\ufffe\uffff]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/** Replace one cel's pixels and preserve its original pixels in a new hidden layer in that frame. */
export function replaceArtworkCelWithEffect(source: string, frameId: string, layerId: string, png: string): ArtworkSourceEditResult {
  const parsed = parseSource(source, true);
  if (parsed.problems.length !== 0) return { ok: false, problems: parsed.problems };
  const root = parsed.document.contents;
  if (!isMap(root) || !isObject(parsed.value)) return editRefusal([], "document is not editable");
  const artwork = parsed.value as unknown as ArtworkSource;

  const frameIndex = artwork.frames.findIndex(({ id }) => id === frameId);
  const frame = artwork.frames[frameIndex];
  if (frame === undefined) return editRefusal(["frames"], `frame ${JSON.stringify(frameId)} is missing`);
  const layer = artwork.layers.find(({ id }) => id === layerId);
  if (layer === undefined) return editRefusal(["layers"], `layer ${JSON.stringify(layerId)} is missing`);
  const celsPath: ArtworkPath = ["frames", frameIndex, "cels"];
  const celIndex = frame.cels.findIndex(({ layer }) => layer === layerId);
  const cel = frame.cels[celIndex];
  if (cel === undefined) return editRefusal(celsPath, `frame has no cel for layer ${JSON.stringify(layerId)}`);
  const pngPath: ArtworkPath = [...celsPath, celIndex, "png"];
  const problems: ArtworkProblem[] = [];
  if (!cleanPath(png, pngPath, problems, true)) return { ok: false, problems };
  if (png === cel.png) return editRefusal(pngPath, "effect leaves the cel PNG unchanged");

  const layers = root.get("layers", true);
  const frames = root.get("frames", true);
  const frameNode = isSeq(frames) ? frames.items[frameIndex] : null;
  const cels = isMap(frameNode) ? frameNode.get("cels", true) : null;
  if (!isSeq(layers) || !isSeq(cels) || !isMap(frameNode)) return editRefusal(celsPath, "cannot locate the layer or cel sequence");
  const celNode = cels.items[celIndex];
  const pngNode = isMap(celNode) ? celNode.get("png", true) : null;
  const replacement = isScalar(pngNode) ? replacePayloadScalar(source, pngNode, cel.png, png) : null;
  if (replacement === null) return editRefusal(pngPath, "cannot locate the existing PNG scalar");

  const id = originalLayerId(artwork, layerId);
  const splices = [replacement];
  const originalLayer = `{id: ${id}, name: ${yamlQuotedText(`${layer.name} (original)`)}, visible: false, opacity: ${layer.opacity}}`;
  if (!appendArtworkRecord(source, parsed.lines, root, layers, originalLayer, splices)) return editRefusal(["layers"], "cannot append the original layer in place");
  const originalCel = `{layer: ${id}, png: ${cel.png}, offset: [${cel.offset[0]}, ${cel.offset[1]}]}`;
  if (!appendArtworkRecord(source, parsed.lines, frameNode, cels, originalCel, splices)) return editRefusal(celsPath, "cannot append the original cel in place");

  const edited = applySplices(source, splices);
  const checked = readArtworkSource(edited);
  return checked.ok ? { ok: true, text: edited } : checked;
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
    frame.overrides.forEach((patch, patchIndex) => references.push({
      path: patch.png, kind: "payload", ownerFrame: frame.id, field: `frames[${frameIndex}].overrides[${patchIndex}].png`,
    }));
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
