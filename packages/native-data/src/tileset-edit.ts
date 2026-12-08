/** Source-preserving curation edits for native tilesets (docs/spec/editor/tileset-curation.md#native-identity-and-ownership). */
import { isMap, isScalar, isSeq, parseDocument, type Node, type Pair, type YAMLMap, type YAMLSeq } from "yaml";
import { foldId } from "./fold.ts";
import { applySplices, appendSourceSequenceItem, type Splice } from "./splice.ts";
import { readTileset, type Tileset, type TilesetSlot } from "./tileset.ts";

export type TilesetCurationEdit = {
  /** Complete final presentation order. Existing members may only disappear when listed for retirement. */
  readonly members: readonly string[];
  /** New allocation rows; these must append consecutively after the current high-water mark. */
  readonly appendSlots: readonly TilesetSlot[];
  /** Members removed by a reviewed inverse; their output rows become reserved and are never truncated. */
  readonly retireTilePaths: readonly string[];
};
export type TilesetEditProblem = { readonly path: string; readonly message: string; readonly line: number | null };
export type TilesetEditResult =
  | { readonly ok: true; readonly text: string; readonly tileset: Tileset; readonly splices: readonly Splice[] }
  | { readonly ok: false; readonly problems: readonly TilesetEditProblem[] };

const identity = (path: string): string => foldId(path.split("/").filter((part) => part !== "" && part !== ".").join("/"));
const fail = (path: string, message: string): TilesetEditResult => ({ ok: false, problems: [{ path, message, line: null }] });

function parseRoot(text: string): YAMLMap | null {
  const document = parseDocument(text, { version: "1.2", schema: "core", keepSourceTokens: true });
  return document.errors.length === 0 && isMap(document.contents) ? document.contents : null;
}
function listNode(text: string, key: "tiles" | "slots"): YAMLSeq | null {
  const root = parseRoot(text);
  if (root === null) return null;
  const node = root.get(key === "tiles" ? "tiles" : "outputBinding", true);
  if (key === "tiles") return isSeq(node) ? node : null;
  if (!isMap(node)) return null;
  const slots = node.get("slots", true);
  return isSeq(slots) ? slots : null;
}
function itemLineStart(text: string, offset: number): number {
  return text.lastIndexOf("\n", Math.max(0, offset - 1)) + 1;
}
function itemLineEnd(text: string, offset: number): number {
  if (offset > 0 && text[offset - 1] === "\n") return offset;
  let end = offset;
  while (end < text.length && text[end] !== "\n") end += 1;
  return end < text.length ? end + 1 : end;
}
type SequenceItemSource = {
  readonly start: readonly { readonly type: string; readonly offset: number }[];
  readonly value?: unknown;
};
function sourceItemFor(sequence: YAMLSeq, item: Node): SequenceItemSource | null {
  const source = sequence.srcToken;
  if (source === undefined || (source.type !== "block-seq" && source.type !== "flow-collection")) return null;
  return source.items.find((candidate) => candidate.value === item.srcToken) ?? null;
}
function sequenceItemSpan(text: string, sequence: YAMLSeq, item: Node): readonly [number, number] | null {
  if (!item.range) return null;
  const sourceItem = sourceItemFor(sequence, item);
  if (sourceItem === null) return null;
  if (sequence.flow === true) {
    const attached = sourceItem.start.find(({ type }) => type === "anchor" || type === "tag" || type === "comment");
    return [attached?.offset ?? item.range[0], item.range[2]];
  }
  const dash = sourceItem.start.find(({ type }) => type === "seq-item-ind");
  if (dash === undefined) return null;
  return [dash.offset, itemLineEnd(text, item.range[2])];
}
function recordTerminator(text: string, [start, end]: readonly [number, number]): string {
  if (end <= start || text[end - 1] !== "\n") return "";
  return end - start > 1 && text[end - 2] === "\r" ? "\r\n" : "\n";
}
function appendTileSourceItem(text: string, sequence: YAMLSeq, record: unknown): Splice | null {
  if (sequence.flow === true) return appendSourceSequenceItem(text, sequence, record);
  const first = sequence.items[0] as Node | undefined;
  const firstSource = first === undefined ? null : sourceItemFor(sequence, first);
  const dash = firstSource?.start.find(({ type }) => type === "seq-item-ind");
  const last = sequence.items.at(-1) as Node | undefined;
  if (dash === undefined || last?.range === undefined || last.range === null) return null;
  const lineStart = itemLineStart(text, dash.offset);
  const indent = text.slice(lineStart, dash.offset);
  const at = itemLineEnd(text, last.range[2]);
  const newline = lineEnding(text);
  const prefix = at === text.length && (at === 0 || text[at - 1] !== "\n") ? newline : "";
  return { start: at, end: at, text: `${prefix}${indent}- ${JSON.stringify(record)}${newline}` };
}
function reorderMembers(text: string, ordered: readonly string[]): { readonly text: string; readonly splice: Splice | null } | null {
  const sequence = listNode(text, "tiles");
  if (!isSeq(sequence) || sequence.items.length !== ordered.length) return null;
  const current = sequence.items.map((item) => {
    if (!isMap(item)) return null;
    const tile = item.get("tile", true);
    return isScalar(tile) && typeof tile.value === "string" ? tile.value : null;
  });
  if (current.some((path) => path === null)) return null;
  const indexes = new Map(current.map((path, index) => [identity(path!), index] as const));
  const order = ordered.map((path) => indexes.get(identity(path)));
  if (order.some((index) => index === undefined) || new Set(order).size !== current.length) return null;
  if (order.every((index, target) => index === target)) return { text, splice: null };
  const spans = sequence.items.map((item) => sequenceItemSpan(text, sequence, item as Node));
  if (spans.some((span) => span === null)) return null;
  const actual = spans as readonly (readonly [number, number])[];
  for (let index = 1; index < actual.length; index += 1) if (actual[index - 1]![1] > actual[index]![0]) return null;
  const pieces: string[] = [];
  for (let index = 0; index < actual.length; index += 1) {
    const sourceIndex = order[index]!;
    const span = actual[sourceIndex]!;
    const sourceEnd = span[1] - recordTerminator(text, span).length;
    pieces.push(text.slice(span[0], sourceEnd), recordTerminator(text, actual[index]!));
    if (index < actual.length - 1) pieces.push(text.slice(actual[index]![1], actual[index + 1]![0]));
  }
  const splice: Splice = { start: actual[0]![0], end: actual.at(-1)![1], text: pieces.join("") };
  return { text: applySplices(text, [splice]), splice };
}
/** Find the separator between flow values without mistaking a comma in a comment for one. */
function flowComma(text: string, start: number, end: number): number {
  for (let at = start; at < end; at += 1) {
    if (text[at] === ",") return at;
    if (text[at] === "#") {
      at = text.indexOf("\n", at + 1);
      if (at < 0) break;
    }
  }
  return -1;
}
function removeRetiredMembers(text: string, retired: ReadonlySet<string>): { readonly text: string; readonly splices: readonly Splice[] } | null {
  if (retired.size === 0) return { text, splices: [] };
  const sequence = listNode(text, "tiles");
  if (sequence === null) return null;
  const paths = sequence.items.map((item) => {
    if (!isMap(item)) return null;
    return scalarPath(pairFor(item, "tile"));
  });
  if (paths.some((path) => path === null)) return null;
  const remove = paths.map((path) => retired.has(identity(path!)));
  if (!remove.some(Boolean)) return null;
  if (remove.every(Boolean)) return null;
  const splices: Splice[] = [];
  if (sequence.flow === true) {
    const ranges = sequence.items.map((item) => rangeOf(item));
    if (ranges.some((range) => range === null)) return null;
    const actual = ranges as readonly (readonly [number, number, number])[];
    const lastKept = remove.lastIndexOf(false);
    for (let index = 0; index < remove.length; index += 1) {
      if (!remove[index]) continue;
      const [start, end] = actual[index]!;
      // Use following separators up to the last survivor, then preceding ones. Keep all
      // trivia outside the mapping, including comments on either side of the separator.
      const comma = index < lastKept
        ? flowComma(text, end, actual[index + 1]![0])
        : flowComma(text, actual[index - 1]![1], start);
      if (comma < 0) return null;
      if (comma === end) splices.push({ start, end: end + 1, text: "" });
      else if (comma === start - 1) splices.push({ start: comma, end, text: "" });
      else splices.push({ start, end, text: "" }, { start: comma, end: comma + 1, text: "" });
    }
  } else {
    for (const [index, item] of sequence.items.entries()) {
      if (!remove[index]) continue;
      const range = rangeOf(item);
      if (range === null) return null;
      const start = itemLineStart(text, range[0]);
      const end = itemLineEnd(text, range[2]);
      const valueLineEnd = itemLineEnd(text, range[1]);
      const suffix = text.slice(range[1], valueLineEnd);
      const commentAt = suffix.indexOf("#");
      const comment = commentAt < 0 ? "" : suffix.slice(commentAt).replace(/\r?\n$/, "");
      const newline = text.slice(start, end).endsWith("\n") ? lineEnding(text) : "";
      const indent = /^[ \t]*/.exec(text.slice(start, range[0]))?.[0] ?? "";
      splices.push({ start, end, text: comment === "" ? "" : `${indent}${comment}${newline}` });
    }
  }
  return { text: applySplices(text, splices), splices };
}

function slotNode(text: string): YAMLSeq | null { return listNode(text, "slots"); }
function scalarPath(pair: Pair | undefined): string | null {
  const value = pair?.value;
  return isScalar(value) && typeof value.value === "string" ? value.value : null;
}
function pairFor(map: YAMLMap, key: string): Pair | undefined {
  return map.items.find((item) => isScalar(item.key) && item.key.value === key);
}
function lineEnding(text: string): string { return text.includes("\r\n") ? "\r\n" : "\n"; }
function rangeOf(node: unknown): readonly [number, number, number] | null {
  if (typeof node !== "object" || node === null || !("range" in node)) return null;
  const range = node.range;
  return Array.isArray(range) && range.length === 3 && range.every(Number.isSafeInteger)
    ? range as unknown as readonly [number, number, number]
    : null;
}
function retireRows(text: string, retired: ReadonlySet<string>): { readonly text: string; readonly splices: readonly Splice[] } | null {
  if (retired.size === 0) return { text, splices: [] };
  const slots = slotNode(text);
  if (slots === null) return null;
  const splices: Splice[] = [];
  for (const item of slots.items) {
    if (!isMap(item)) return null;
    const tilePair = pairFor(item, "tile");
    const path = scalarPath(tilePair);
    if (path === null || !retired.has(identity(path))) continue;
    const keyRange = rangeOf(tilePair?.key);
    const valueRange = rangeOf(tilePair?.value);
    if (keyRange === null || valueRange === null || pairFor(item, "reserved") !== undefined) return null;
    const sourceKey = text.slice(keyRange[0], keyRange[1]);
    const reservedKey = sourceKey.startsWith('"') ? '"reserved"' : sourceKey.startsWith("'") ? "'reserved'" : "reserved";
    splices.push({ start: keyRange[0], end: keyRange[1], text: reservedKey });
    splices.push({ start: valueRange[0], end: valueRange[1], text: "true" });
    const celPair = pairFor(item, "cel");
    if (celPair === undefined) continue;
    const celKeyRange = rangeOf(celPair.key);
    const celValueRange = rangeOf(celPair.value);
    if (celKeyRange === null || celValueRange === null) return null;
    const index = item.items.indexOf(celPair);
    if (item.flow === true) {
      const previousRange = rangeOf(item.items[index - 1]?.value);
      const nextRange = rangeOf(item.items[index + 1]?.key);
      if (previousRange !== null) {
        const comma = flowComma(text, previousRange[2], celKeyRange[0]);
        if (comma < 0) return null;
        splices.push({ start: comma, end: comma + 1, text: "" });
        splices.push({ start: celKeyRange[0], end: celValueRange[2], text: "" });
      } else if (nextRange !== null) {
        const comma = flowComma(text, celValueRange[2], nextRange[0]);
        if (comma < 0) return null;
        splices.push({ start: celKeyRange[0], end: celValueRange[2], text: "" });
        splices.push({ start: comma, end: comma + 1, text: "" });
      } else return null;
    } else {
      const start = itemLineStart(text, celKeyRange[0]);
      const end = itemLineEnd(text, celValueRange[2]);
      const line = text.slice(start, end);
      if (index === 0) {
        splices.push({ start, end, text: `${text.slice(start, celKeyRange[0])}${text.slice(celValueRange[1], end)}` });
      } else {
        const commentAt = line.indexOf("#");
        const retainedComment = commentAt < 0 ? "" : `${line.slice(0, line.search(/\S|$/))}${line.slice(commentAt).replace(/\r?\n$/, "")}${line.endsWith("\n") ? lineEnding(text) : ""}`;
        splices.push({ start, end, text: retainedComment });
      }
    }
  }
  return { text: applySplices(text, splices), splices };
}
function validateAppendRows(existing: readonly TilesetSlot[], added: readonly TilesetSlot[], newMembers: ReadonlySet<string>): string | null {
  const highWater = existing.reduce((max, row) => Math.max(max, row.slot), 0);
  if (highWater + added.length > 32767) return "Appending these allocations would exceed the signed output-slot limit of 32767.";
  for (const [index, row] of added.entries()) {
    if (row.slot !== highWater + index + 1) return `New slot rows must append consecutively after slot ${highWater}.`;
    if ("reserved" in row || !newMembers.has(identity(row.tile))) return "New allocation rows must name a newly inserted member.";
  }
  return null;
}

/**
 * Apply a reviewed palette reorder/copy or inverse retirement to original YAML text. Every existing
 * record is moved as source text; only inserted records and explicitly retired slot rows are edited.
 */
export function editTilesetSource(text: string, edit: TilesetCurationEdit): TilesetEditResult {
  const original = readTileset(text);
  if (!original.ok) return { ok: false, problems: original.problems.map(({ path, message, line }) => ({ path, message, line })) };
  const before = original.tileset;
  const originalMembers = before.tiles.map(({ tile }) => identity(tile));
  const desiredMembers = edit.members.map(identity);
  const retired = new Set(edit.retireTilePaths.map(identity));
  if (new Set(originalMembers).size !== originalMembers.length) return fail("tiles", "Cannot curate a palette with duplicate member identities.");
  if (new Set(desiredMembers).size !== desiredMembers.length) return fail("tiles", "The resulting palette contains duplicate member identities.");
  if (retired.size !== edit.retireTilePaths.length || [...retired].some((path) => !originalMembers.includes(path))) return fail("tiles", "A retired member must identify one existing palette member exactly once.");
  const newMembers = new Set(desiredMembers.filter((path) => !originalMembers.includes(path)));
  if (new Set([...originalMembers.filter((path) => !retired.has(path)), ...newMembers]).size !== desiredMembers.length
    || originalMembers.some((path) => !retired.has(path) && !desiredMembers.includes(path))
    || desiredMembers.some((path) => originalMembers.includes(path) && retired.has(path))) {
    return fail("tiles", "The resulting palette must retain every non-retired member and add only new identities.");
  }
  if (newMembers.size !== 0 && edit.appendSlots.length === 0) return fail("outputBinding.slots", "Every copied member needs newly appended output slots.");
  const appendProblem = validateAppendRows(before.outputBinding.slots, edit.appendSlots, newMembers);
  if (appendProblem !== null) return fail("outputBinding.slots", appendProblem);
  const changedSlotRows = edit.appendSlots;
  let current = text;
  const splices: Splice[] = [];
  const retirement = retireRows(current, retired);
  if (retirement === null) return fail("outputBinding.slots", "The slot table cannot be safely edited while preserving its source structure.");
  current = retirement.text;
  splices.push(...retirement.splices);
  const membership = removeRetiredMembers(current, retired);
  if (membership === null) return fail("tiles", "The palette sequence cannot safely remove retired members while preserving its source structure.");
  current = membership.text;
  splices.push(...membership.splices);
  for (const path of edit.members) {
    if (!newMembers.has(identity(path))) continue;
    const sequence = listNode(current, "tiles");
    if (!isSeq(sequence)) return fail("tiles", "The palette sequence could not be located in source text.");
    const inserted = appendTileSourceItem(current, sequence, { tile: path });
    if (inserted === null) return fail("tiles", "The palette sequence cannot be safely extended in its source style.");
    current = applySplices(current, [inserted]);
    splices.push(inserted);
  }
  const reordered = reorderMembers(current, edit.members);
  if (reordered === null) return fail("tiles", "The palette sequence cannot be safely reordered from its source records.");
  current = reordered.text;
  if (reordered.splice !== null) splices.push(reordered.splice);
  for (const row of changedSlotRows) {
    const slots = listNode(current, "slots");
    if (!isSeq(slots)) return fail("outputBinding.slots", "The output slot sequence could not be located in source text.");
    const appended = appendSourceSequenceItem(current, slots, row);
    if (appended === null) return fail("outputBinding.slots", "The output slot sequence cannot be safely extended in its source style.");
    current = applySplices(current, [appended]);
    splices.push(appended);
  }
  const after = readTileset(current);
  if (!after.ok) return { ok: false, problems: after.problems.map(({ path, message, line }) => ({ path, message, line })) };
  if (after.tileset.tiles.map(({ tile }) => identity(tile)).join("\0") !== desiredMembers.join("\0")) return fail("tiles", "The source-spliced palette does not match the requested member order.");
  if (after.tileset.outputBinding.slots.length !== before.outputBinding.slots.length + changedSlotRows.length) return fail("outputBinding.slots", "The source-spliced allocation table does not match the requested append.");
  if (after.tileset.outputBinding.slots.some((row) => "tile" in row && retired.has(identity(row.tile)))) return fail("outputBinding.slots", "A retired member still has a non-reserved output allocation.");
  return { ok: true, text: current, tileset: after.tileset, splices };
}
