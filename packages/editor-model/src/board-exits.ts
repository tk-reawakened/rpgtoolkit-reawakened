import { boardPixelSize, coordLayout, tileToPixel, usesPixelCoordinates } from "@tk-reawakened/core";
import type { BoardProgram } from "@tk-reawakened/core";
import type { BoardDocumentSnapshot, SetBoardFieldsCommand } from "./board-document.ts";
import { extensionOf } from "./kinds.ts";

/**
 * The one common board action the inspector may show as structured fields: a board exit written as an inline
 * `send(...)` call (story 30.5, #2982; docs/spec/editor/interaction-exits.md). Everything else stays source.
 *
 * This module reads and rewrites plain text and board metadata only: no host, no I/O, no DOM.
 */

export interface BoardExitValues {
  /** The destination as written inside the quotes, without them. */
  readonly destination: string;
  /** A board pixel or a one-based tile column, following the destination's own coordinate mode. */
  readonly x: number;
  /** A board pixel or a one-based tile row, following the destination's own coordinate mode. */
  readonly y: number;
  /** The one-based layer, or `null` when the source omitted it (which means layer 1). */
  readonly layer: number | null;
}

interface TextSpan {
  readonly start: number;
  readonly end: number;
}

export interface ParsedBoardExit extends BoardExitValues {
  readonly ok: true;
  readonly source: string;
  /** Where each argument sits in `source`, so a change rewrites only that argument. */
  readonly spans: {
    readonly destination: TextSpan;
    readonly x: TextSpan;
    readonly y: TextSpan;
    readonly layer: TextSpan | null;
  };
  /** Where the close `)` is, with preceding spaces skipped, for adding an omitted layer. */
  readonly close: number;
}

export type BoardExitParse =
  | ParsedBoardExit
  | { readonly ok: false; readonly reason: "unrecognized"; readonly message: string };

/** The destination metadata validation needs; the host reads it from the destination board. */
export interface BoardExitTarget {
  readonly path: string;
  readonly coordType: number;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly layers: number;
}

export type BoardExitValidation =
  | { readonly ok: true }
  | {
    readonly ok: false;
    readonly reason: "missing-destination" | "wrong-kind" | "not-whole" | "outside-board" | "outside-layers";
    readonly message: string;
  };

const UNRECOGNIZED = "This text is not the single send(...) board exit this inspector can show as fields. It stays as source.";

// One statement, on one line: an optional Toolkit 2 `#`, `send`, a double-quoted destination, two integers and an
// optional third, followed by an optional `;` and spaces. A trailing comment, a second statement or a newline is opaque.
const EXIT_PATTERN = /^([ \t]*#[ \t]*)?[sS][eE][nN][dD][ \t]*\([ \t]*"([^"\\\r\n]*)"[ \t]*,[ \t]*([+-]?[0-9]+)[ \t]*,[ \t]*([+-]?[0-9]+)([ \t]*,[ \t]*([+-]?[0-9]+))?[ \t]*\)[ \t]*;?[ \t]*$/;

/** Recognise the one inline board exit the inspector may show as fields, with the spans a lossless rewrite needs. */
export function parseBoardExit(source: string): BoardExitParse {
  const match = EXIT_PATTERN.exec(source);
  if (match === null) return { ok: false, reason: "unrecognized", message: UNRECOGNIZED };
  const destination = match[2]!;
  const xText = match[3]!;
  const yText = match[4]!;
  const layerText = match[6];
  const locate = (text: string, from: number): TextSpan => {
    const start = source.indexOf(text, from);
    if (start < 0) throw new Error("board exit spans disagreed with the recognised source");
    return { start, end: start + text.length };
  };
  const quote = source.indexOf('"', match[1]?.length ?? 0);
  const destinationSpan = locate(destination, quote + 1);
  const xSpan = locate(xText, destinationSpan.end + 1);
  const ySpan = locate(yText, xSpan.end + 1);
  const layerSpan = layerText === undefined ? null : locate(layerText, ySpan.end + 1);
  let close = source.lastIndexOf(")");
  while (close > 0 && (source[close - 1] === " " || source[close - 1] === "\t")) close -= 1;
  return {
    ok: true,
    source,
    destination,
    x: Number(xText),
    y: Number(yText),
    layer: layerText === undefined ? null : Number(layerText),
    spans: { destination: destinationSpan, x: xSpan, y: ySpan, layer: layerSpan },
    close,
  };
}

export type BoardExitRewrite =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly message: string };

/**
 * Rewrite only the named arguments. The leading `#`, the spacing between tokens, the quote characters, an omitted
 * layer, a trailing `;` and every other character stay exactly as they were.
 */
export function rewriteBoardExit(parsed: ParsedBoardExit, change: Partial<BoardExitValues>): BoardExitRewrite {
  const destination = change.destination ?? parsed.destination;
  if (/["\\\r\n]/.test(destination)) {
    return { ok: false, message: "A destination board name cannot contain a quote, a backslash or a line break." };
  }
  const x = change.x ?? parsed.x;
  const y = change.y ?? parsed.y;
  if (!Number.isInteger(x)) return { ok: false, message: "The exit's X position must be a whole number." };
  if (!Number.isInteger(y)) return { ok: false, message: "The exit's Y position must be a whole number." };
  const layer = change.layer === undefined ? parsed.layer : change.layer;
  if (layer !== null && !Number.isInteger(layer)) return { ok: false, message: "The exit's layer must be a whole number." };

  // Apply from the end so earlier spans keep their offsets.
  type Edit = { readonly start: number; readonly end: number; readonly text: string };
  const edits: Edit[] = [];
  if (destination !== parsed.destination) edits.push({ ...parsed.spans.destination, text: destination });
  if (x !== parsed.x) edits.push({ ...parsed.spans.x, text: String(x) });
  if (y !== parsed.y) edits.push({ ...parsed.spans.y, text: String(y) });
  if (layer !== parsed.layer) {
    if (parsed.spans.layer === null) {
      if (layer !== null) edits.push({ start: parsed.close, end: parsed.close, text: `, ${layer}` });
    } else if (layer === null) {
      // Deleting the layer also deletes the comma that introduced it; the spaces around it stay as written.
      let start = parsed.spans.layer.start;
      while (start > 0 && (parsed.source[start - 1] === " " || parsed.source[start - 1] === "\t")) start -= 1;
      if (parsed.source[start - 1] === ",") {
        start -= 1;
        while (start > 0 && (parsed.source[start - 1] === " " || parsed.source[start - 1] === "\t")) start -= 1;
      }
      edits.push({ start, end: parsed.spans.layer.end, text: "" });
    } else {
      edits.push({ ...parsed.spans.layer, text: String(layer) });
    }
  }
  if (edits.length === 0) return { ok: true, text: parsed.source };
  edits.sort((a, b) => b.start - a.start);
  let text = parsed.source;
  for (const edit of edits) text = text.slice(0, edit.start) + edit.text + text.slice(edit.end);
  return { ok: true, text };
}

/**
 * Check the destination, both positions and the layer against the destination board's own stored shape. The editor
 * refuses in a sentence rather than clamping or guessing.
 */
export function validateBoardExit(values: BoardExitValues, target: BoardExitTarget): BoardExitValidation {
  const destination = values.destination.trim();
  if (destination === "") {
    return { ok: false, reason: "missing-destination", message: "Choose a destination board for this exit." };
  }
  if (extensionOf(destination) !== ".brd") {
    return { ok: false, reason: "wrong-kind", message: `An exit destination must be a board (.brd). “${destination}” is not a board.` };
  }
  if (!Number.isInteger(values.x) || !Number.isInteger(values.y)) {
    return { ok: false, reason: "not-whole", message: "The exit's X and Y positions must be whole numbers." };
  }
  if (values.layer !== null && !Number.isInteger(values.layer)) {
    return { ok: false, reason: "not-whole", message: "The exit's layer must be a whole number." };
  }
  if (usesPixelCoordinates(target.coordType)) {
    const size = boardPixelSize(coordLayout(target.coordType), target.sizeX, target.sizeY);
    if (values.x < 0 || values.x >= size.width || values.y < 0 || values.y >= size.height) {
      return {
        ok: false, reason: "outside-board",
        message: `${target.path} uses board pixels, so the arrival must be between 0 and ${size.width - 1} across and 0 and ${size.height - 1} down.`,
      };
    }
  } else if (values.x < 1 || values.x > target.sizeX || values.y < 1 || values.y > target.sizeY) {
    return {
      ok: false, reason: "outside-board",
      message: `${target.path} uses tile coordinates, so the arrival must be between 1 and ${target.sizeX} across and 1 and ${target.sizeY} down.`,
    };
  }
  const layer = values.layer ?? 1;
  if (layer < 1 || layer > target.layers) {
    return {
      ok: false, reason: "outside-layers",
      message: `${target.path} has ${target.layers} ${target.layers === 1 ? "layer" : "layers"}, so the arrival layer must be between 1 and ${target.layers}.`,
    };
  }
  return { ok: true };
}

/** The point a picked zero-based board cell stores, in the destination's own coordinate mode. */
export function boardExitArrivalPoint(target: Pick<BoardExitTarget, "coordType" | "sizeX">, cell: { readonly x: number; readonly y: number }): { readonly x: number; readonly y: number } {
  if (!usesPixelCoordinates(target.coordType)) return { x: cell.x + 1, y: cell.y + 1 };
  return tileToPixel(coordLayout(target.coordType), target.sizeX, cell.x + 1, cell.y + 1);
}

export type BoardExitEditResult =
  | { readonly ok: true; readonly command: SetBoardFieldsCommand }
  | { readonly ok: false; readonly message: string };

/** One undoable edit that stores the rewritten inline source on the captured program region. */
export function boardExitEdit(snapshot: BoardDocumentSnapshot, index: number, source: string, label = "Rewrite the board exit in the interaction"): BoardExitEditResult {
  const records = snapshot.programs;
  if (!Number.isInteger(index) || index < 0 || index >= records.length) {
    return { ok: false, message: "That interaction is no longer there, so the exit was not changed." };
  }
  const next = records.map((record: BoardProgram, position: number) => position === index ? { ...record, program: source } : record);
  return {
    ok: true,
    command: {
      type: "set-board-fields",
      precondition: { programs: records },
      fields: { programs: next },
      label,
    },
  };
}

/** What the host must open and ask for when the author picks an exit's arrival (story 30.5). */
export interface BoardArrivalPickRequest {
  /** The destination as stored in the interaction, such as `second.brd`. */
  readonly destination: string;
  /** The originating board's project path and document key, so a result can be refused after a project switch. */
  readonly originPath: string;
  readonly originKey: string;
  /** The inline source captured when picking began; the host opens nothing else. */
  readonly source: string;
}

/** The picked point and the destination metadata that made it valid, or a reason nothing was picked. */
export type BoardArrivalPickOutcome =
  | { readonly picked: true; readonly target: BoardExitTarget; readonly x: number; readonly y: number; readonly layer: number }
  | { readonly picked: false; readonly message: string };

/** A host's read of one destination board's shape, for typed exit fields and picked arrivals. */
export type BoardExitDescription =
  | { readonly ok: true; readonly target: BoardExitTarget }
  | { readonly ok: false; readonly message: string };
