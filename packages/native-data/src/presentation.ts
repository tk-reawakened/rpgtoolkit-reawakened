/**
 * The `presentation` mapping a native document, or an element inside one, carries
 * (docs/spec/formats/native-presentation.md): a friendly name and a short description, both
 * optional. This module checks the shape, puts an input into the form a writer stores, and edits
 * the mapping in place so every other byte of the document stays as written.
 *
 * Pure text in, text out: no file is touched (G2).
 */

import { isMap, isScalar, parseDocument, Scalar, visit, type Node, type Pair, type YAMLMap } from "yaml";
import type { ClipPath } from "./clip.ts";
import { rangeOf, scalarText, type Splice } from "./splice.ts";

export type Presentation = { readonly friendlyName?: string; readonly description?: string };

export const PRESENTATION_KEYS = ["friendlyName", "description"] as const;

type Problem = { readonly path: ClipPath; readonly message: string };

/** The closed shape: only the two keys, each non-empty text. */
export function presentationProblems(value: unknown, path: ClipPath): readonly Problem[] {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return [{ path, message: "must be a mapping with `friendlyName` and `description`, both optional" }];
  const out: Problem[] = [];
  for (const [key, entry] of Object.entries(value)) {
    if (!(PRESENTATION_KEYS as readonly string[]).includes(key)) out.push({ path: [...path, key], message: `\`${key}\` is not a key here; \`presentation\` holds only \`friendlyName\` and \`description\`` });
    else if (typeof entry !== "string" || entry === "") out.push({ path: [...path, key], message: "must be non-empty text; leave the key out when there is none" });
  }
  return out;
}

/**
 * The form a writer stores: trimmed, the name on one line, and an empty value left out. `null`
 * when nothing is left, which means the `presentation` key itself goes.
 */
export function normalizePresentation(input: Presentation | null | undefined): Presentation | null {
  const friendlyName = input?.friendlyName?.replace(/\s*[\r\n]+\s*/g, " ").trim() ?? "";
  const description = input?.description?.replace(/\r\n?/g, "\n").trim() ?? "";
  if (friendlyName === "" && description === "") return null;
  return { ...(friendlyName === "" ? {} : { friendlyName }), ...(description === "" ? {} : { description }) };
}

/** One value inside a flow mapping, double-quoted when plain text would split or break the line. */
function flowValue(value: string, like: Scalar | null): string {
  const quoted = like !== null && (like.type === "QUOTE_DOUBLE" || like.type === "QUOTE_SINGLE");
  // JSON is valid YAML double-quoted text, and unlike the YAML printer it never folds onto a second line.
  if (/[\r\n]/.test(value) || (!quoted && /[,[\]{}]/.test(value))) return JSON.stringify(value);
  const written = scalarText(value, like);
  return written.includes("\n") ? JSON.stringify(value) : written;
}

/** `presentation: {friendlyName: …, description: …}`, always on one line. */
export function presentationEntry(value: Presentation): string {
  const parts = PRESENTATION_KEYS.flatMap((key) => (value[key] === undefined ? [] : [`${key}: ${flowValue(value[key], null)}`]));
  return `presentation: {${parts.join(", ")}}`;
}

export type PairRange = { readonly start: number; readonly end: number };

export function pairOf(map: YAMLMap, key: string): Pair | undefined {
  return map.items.find((pair) => isScalar(pair.key) && pair.key.value === key);
}

/** The text a pair covers: from its key to the end of its value, without the line break that follows. */
export function pairRange(text: string, pair: Pair): PairRange {
  const start = rangeOf(pair.key as Node)[0];
  let end = rangeOf(pair.value as Node)[1];
  while (end > start && (text[end - 1] === "\n" || text[end - 1] === "\r" || text[end - 1] === " ")) end -= 1;
  return { start, end };
}

/**
 * Whether replacing or removing the pair would lose a comment, or an anchor another place shares.
 * A comment needs a line break after it, so a pair written on one line holds none: one that
 * trails it lies outside the pair and stays.
 */
export function holdsCommentOrAnchor(text: string, pair: Pair): boolean {
  const { start, end } = pairRange(text, pair);
  const oneLine = !text.slice(start, end).includes("\n");
  let found = false;
  const look = (entry: unknown): void => {
    if (typeof entry !== "object" || entry === null) return;
    const marked = entry as { anchor?: unknown; comment?: unknown; commentBefore?: unknown };
    if (marked.anchor != null || (!oneLine && (marked.comment != null || marked.commentBefore != null))) found = true;
  };
  look(pair.value);
  visit(pair.value as Node, (_key, entry) => look(entry));
  return found;
}

/** Whether the value of a pair, or anything inside it, is anchored for another place to share. */
function holdsAnchor(value: unknown): boolean {
  let found = (value as { anchor?: unknown }).anchor != null;
  visit(value as Node, (_key, entry) => {
    if ((entry as { anchor?: unknown }).anchor != null) found = true;
  });
  return found;
}

/**
 * Remove one pair of a mapping, taking its own line, or its comma in a flow mapping. `null` when
 * the removal would have to take a comment or the only key of a list line with it.
 */
export function removePair(text: string, map: YAMLMap, pair: Pair): Splice | null {
  const { start, end } = pairRange(text, pair);
  const index = map.items.indexOf(pair);
  const next = map.items[index + 1];
  // Only spaces, commas and comments lie between a pair and its neighbours, so a `#` there is a comment.
  const spanning = (from: number, to: number): Splice | null => {
    const between = from < start ? text.slice(from, start) : text.slice(end, to);
    return between.includes("#") ? null : { start: from, end: to, text: "" };
  };
  if (map.flow === true) {
    if (next !== undefined) return spanning(start, rangeOf(next.key as Node)[0]);
    const previous = map.items[index - 1];
    return previous === undefined ? { start, end, text: "" } : spanning(rangeOf(previous.value as Node)[1], end);
  }
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const newline = text.indexOf("\n", end);
  if (text.slice(lineStart, start).trim() !== "") {
    // The pair follows a `- ` on its line, so the next key moves up to take its place.
    return next === undefined ? null : spanning(start, rangeOf(next.key as Node)[0]);
  }
  const tail = text.slice(end, newline < 0 ? text.length : newline);
  if (tail.trim() !== "") return { start, end, text: "" };
  return { start: lineStart, end: newline < 0 ? text.length : newline + 1, text: "" };
}

/** Add an entry to a mapping after the last of `lead` that it has, or before its first key. */
export function insertEntry(text: string, map: YAMLMap, entry: string, lead: readonly string[]): Splice | null {
  const first = map.items[0];
  if (first === undefined) return null;
  const anchor = map.items.filter((pair) => isScalar(pair.key) && lead.includes(String(pair.key.value))).at(-1);
  if (map.flow === true) {
    if (anchor === undefined) {
      const at = rangeOf(first.key as Node)[0];
      return { start: at, end: at, text: `${entry}, ` };
    }
    const at = pairRange(text, anchor).end;
    return { start: at, end: at, text: `, ${entry}` };
  }
  const firstStart = rangeOf(first.key as Node)[0];
  let lineStart = text.lastIndexOf("\n", firstStart - 1) + 1;
  // A byte order mark sits before the first line's first column.
  if (lineStart === 0 && text.charCodeAt(0) === 0xfeff) lineStart = 1;
  const indent = " ".repeat(firstStart - lineStart);
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  if (anchor === undefined) return { start: firstStart, end: firstStart, text: `${entry}${newline}${indent}` };
  const end = pairRange(text, anchor).end;
  const lineBreak = text.indexOf("\n", end);
  const at = lineBreak < 0 ? text.length : text[lineBreak - 1] === "\r" ? lineBreak - 1 : lineBreak;
  return { start: at, end: at, text: `${newline}${indent}${entry}` };
}

export type PresentationEdit =
  | { readonly ok: true; readonly splices: readonly Splice[] }
  | { readonly ok: false; readonly message: string };

/**
 * The splices that make the mapping at `target` (`[]` for the document itself) hold exactly
 * `next`. `lead` names the keys a new `presentation` follows. A comment inside the old mapping is
 * kept by changing only the values; when that cannot be done the edit is refused.
 */
export function planPresentation(text: string, target: ClipPath, next: Presentation | null, lead: readonly string[]): PresentationEdit {
  const document = parseDocument(text, { version: "1.2", schema: "core" });
  const map: unknown = target.length === 0 ? document.contents : document.getIn(target, true);
  if (!isMap(map)) return { ok: false, message: "there is no such element in the document" };
  const value = normalizePresentation(next);
  const pair = pairOf(map, "presentation");
  if (pair === undefined) {
    if (value === null) return { ok: true, splices: [] };
    const splice = insertEntry(text, map, presentationEntry(value), lead);
    return splice === null ? { ok: false, message: "the element has no entries to place `presentation` beside" } : { ok: true, splices: [splice] };
  }
  const old = pair.value;
  if (!isMap(old) || holdsAnchor(old)) return { ok: false, message: "`presentation` is shared or not a mapping here, so it cannot be edited in place" };
  if (value === null) {
    if (holdsCommentOrAnchor(text, pair)) return { ok: false, message: "`presentation` holds a comment or an anchor that clearing it would remove; edit the file as text" };
    const splice = removePair(text, map, pair);
    return splice === null ? { ok: false, message: "`presentation` cannot be removed in place without losing a comment or emptying its list line; edit the file as text" } : { ok: true, splices: [splice] };
  }
  if (!holdsCommentOrAnchor(text, pair)) {
    const { start, end } = pairRange(text, pair);
    return { ok: true, splices: [{ start, end, text: presentationEntry(value) }] };
  }
  const splices: Splice[] = [];
  for (const key of PRESENTATION_KEYS) {
    const entry = pairOf(old, key);
    const wanted = value[key];
    if (entry === undefined && wanted === undefined) continue;
    const scalar = entry?.value;
    if (wanted === undefined || !isScalar(scalar) || scalar.anchor !== undefined || scalar.type === "BLOCK_FOLDED" || scalar.type === "BLOCK_LITERAL") {
      return { ok: false, message: "`presentation` holds a comment that this change would remove; edit the file as text" };
    }
    const [start, end] = rangeOf(scalar);
    if (scalar.value !== wanted) splices.push({ start, end, text: flowValue(wanted, scalar) });
  }
  return { ok: true, splices };
}
