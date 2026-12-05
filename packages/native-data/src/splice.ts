/**
 * The in-place text edit shared by the clip editor and the rename planner: a change to a document
 * is a list of splices into its original text, so every byte outside the spliced ranges, every
 * comment and the spacing before a trailing comment stay as written. Nothing regenerates a
 * document from a parsed tree: `Document.toString()` does not print an unedited document back
 * byte for byte (the spacing before a trailing comment collapses, flow padding changes).
 *
 * Pure text in, text out: no file is touched (G2).
 */

import { Document, Scalar, isSeq, type Node } from "yaml";

/** Replace `text.slice(start, end)` with `text`. Offsets are into the original text. */
export type Splice = { readonly start: number; readonly end: number; readonly text: string };

/** The `[start, valueEnd, nodeEnd]` offsets the YAML parser gives every parsed node. */
export function rangeOf(node: Node): readonly [number, number, number] {
  return node.range as readonly [number, number, number];
}

/**
 * One scalar written as YAML on one line, quoted only when plain text would read back as
 * something else. A replaced quoted scalar (`like`) keeps its quote style.
 */
export function scalarText(value: string | number, like: Scalar | null): string {
  const scalar = new Scalar(value);
  if (like !== null && typeof value === "string" && (like.type === "QUOTE_DOUBLE" || like.type === "QUOTE_SINGLE")) scalar.type = like.type;
  return new Document(scalar).toString({ lineWidth: 0 }).replace(/\n$/, "");
}

/** Apply splices to the text they were planned against. They must not overlap. */
export function applySplices(text: string, splices: readonly Splice[]): string {
  let edited = text;
  for (const splice of [...splices].sort((left, right) => right.start - left.start)) {
    edited = edited.slice(0, splice.start) + splice.text + edited.slice(splice.end);
  }
  return edited;
}

/** Append one record while preserving the sequence's flow/block style and surrounding text. */
export function appendSourceSequenceItem(source: string, node: Node, record: unknown): Splice | null {
  if (!isSeq(node) || !node.range) return null;
  const textRecord = JSON.stringify(record);
  const last = node.items.at(-1) as Node | undefined;
  if (node.flow === true) {
    const close = node.range[1] - 1;
    if (source[close] !== "]") return null;
    if (last === undefined) return { start: close, end: close, text: textRecord };
    if (!last.range) return null;
    const suffix = source.slice(last.range[2], close);
    let hasTrailingComma = false;
    for (let index = 0; index < suffix.length;) {
      const character = suffix[index]!;
      if (character === " " || character === "\t" || character === "\r" || character === "\n") { index += 1; continue; }
      if (character === "#") {
        while (index < suffix.length && suffix[index] !== "\n") index += 1;
        continue;
      }
      hasTrailingComma = character === ",";
      break;
    }
    if (hasTrailingComma) return { start: close, end: close, text: textRecord };
    return { start: last.range[2], end: last.range[2], text: `, ${textRecord}` };
  }
  if (last === undefined || !last.range) return null;
  const first = node.items[0] as Node | undefined;
  if (!first?.range) return null;
  const firstLine = source.lastIndexOf("\n", first.range[0]) + 1;
  const firstIndent = /^[ \t]*/.exec(source.slice(firstLine))?.[0] ?? "";
  let at = last.range[2];
  if (at === 0 || source[at - 1] !== "\n") {
    while (at < source.length && source[at] !== "\n") at += 1;
    if (at < source.length) at += 1;
  }
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const prefix = at === source.length && (at === 0 || source[at - 1] !== "\n") ? newline : "";
  return { start: at, end: at, text: `${prefix}${firstIndent}- ${textRecord}${newline}` };
}
