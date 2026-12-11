import type { BoardImage, BoardProgram, BoardSprite, BoardVector } from "@tk-reawakened/core";
import type { BoardDocumentSnapshot, SetBoardFieldsCommand } from "./board-document.ts";
import { extensionOf } from "./kinds.ts";

/**
 * The kinds of file a board's inspector can point at (story 30.4, #2980). A board placement references shared files;
 * this module is the one place that says which file kinds a reference may name and what an Open action would show.
 * It reads paths and plain board snapshots only: no host, no I/O and no DOM, so every host reaches the same verdict.
 */
export type BoardReferenceRole = "program" | "item" | "image" | "board" | "thread";

/** A reference that may be opened, with the words the inspector shows beside it. */
export interface BoardReferenceDescriptor {
  readonly ok: true;
  readonly role: BoardReferenceRole;
  /** A short kind name for the row, such as "Item definition". */
  readonly kindLabel: string;
  /** The file's display name: its last path part without the extension. */
  readonly name: string;
  /** The project-relative reference as stored, trimmed. */
  readonly path: string;
  readonly extension: string;
}

/** Why a reference is not openable. All three are sentences safe to show to the author. */
export interface BoardReferenceRefusal {
  readonly ok: false;
  readonly reason: "empty" | "wrong-kind";
  readonly message: string;
}

export type BoardReferenceDescription = BoardReferenceDescriptor | BoardReferenceRefusal;

interface RoleRule {
  readonly kindLabel: string;
  readonly extension: string;
  /**
   * Other extensions this role legitimately names, with the kind label each one shows. A board's directional link
   * stores either a board or a program (T-27), so `.prg` belongs here rather than in `elsewhere`.
   */
  readonly alternate?: Readonly<Record<string, string>>;
  /** Extensions that deserve their own explanation instead of the general wrong-kind sentence. */
  readonly elsewhere?: Readonly<Record<string, string>>;
  readonly expected: string;
}

const RULES: Readonly<Record<BoardReferenceRole, RoleRule>> = {
  program: {
    kindLabel: "Program",
    extension: ".prg",
    expected: "an RPGCode program file (.prg). Inline RPGCode has no file to open.",
  },
  item: {
    kindLabel: "Item definition",
    extension: ".itm",
    elsewhere: {
      ".tem": "This is a character definition. Open it from the Characters editor; a board placement cannot use a character file as its item.",
      ".ene": "This is an enemy definition. Open it from the Enemies editor; a board placement cannot use an enemy file as its item.",
    },
    expected: "an item definition (.itm).",
  },
  image: {
    kindLabel: "Tile bitmap",
    extension: ".tbm",
    expected: "a tile bitmap (.tbm). Other pictures can be replaced with Choose image but have no tile-bitmap editor.",
  },
  board: {
    kindLabel: "Board",
    extension: ".brd",
    alternate: { ".prg": "Program" },
    expected: "a board (.brd) or a program (.prg).",
  },
  thread: {
    kindLabel: "Board thread program",
    extension: ".prg",
    expected: "an RPGCode program file (.prg).",
  },
};

/** The short kind name for a role, for a row with no usable reference yet. */
export function boardReferenceKindLabel(role: BoardReferenceRole): string {
  return RULES[role].kindLabel;
}

/** The last path part without its extension, or the reference itself when it has no usable name. */
export function boardReferenceName(reference: string): string {
  const trimmed = reference.trim();
  const part = trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1);
  const extension = extensionOf(part);
  const name = extension === "" ? part : part.slice(0, -extension.length);
  return name === "" ? trimmed : name;
}

/**
 * Decide whether a stored reference is a real, openable board reference. The check is by the file's extension, never by
 * whether the picker listed it, so a typed or imported reference gets the same answer as a chosen one.
 */
export function boardReferenceDescriptor(role: BoardReferenceRole, reference: string): BoardReferenceDescription {
  const path = reference.trim();
  if (path === "") {
    return { ok: false, reason: "empty", message: `This ${RULES[role].kindLabel.toLowerCase()} reference is empty.` };
  }
  const extension = extensionOf(path);
  const rule = RULES[role];
  const name = boardReferenceName(path);
  const alternate = rule.alternate?.[extension];
  if (alternate !== undefined) return { ok: true, role, kindLabel: alternate, name, path, extension };
  const elsewhere = rule.elsewhere?.[extension];
  if (elsewhere !== undefined) return { ok: false, reason: "wrong-kind", message: elsewhere };
  if (extension !== rule.extension) {
    return { ok: false, reason: "wrong-kind", message: `A ${rule.kindLabel.toLowerCase()} reference names ${rule.expected}` };
  }
  return { ok: true, role, kindLabel: rule.kindLabel, name, path, extension };
}

/** The board object families a reference edit can change, and the record fields each one may set. */
export type BoardReferenceObjectMode = "programs" | "sprites" | "images";
export type BoardReferenceObjectField = "program" | "itemFile" | "activationPrg" | "multitaskPrg" | "file";

const EDITABLE_FIELDS: Readonly<Record<BoardReferenceObjectMode, readonly BoardReferenceObjectField[]>> = {
  programs: ["program"],
  sprites: ["itemFile", "activationPrg", "multitaskPrg"],
  images: ["file"],
};

export type BoardReferenceEditResult =
  | { readonly ok: true; readonly command: SetBoardFieldsCommand }
  | { readonly ok: false; readonly message: string };

/**
 * One board edit that stores `reference` on the placement captured at `mode`/`index`. The command carries the captured
 * object array as its precondition, so the document itself refuses an attachment prepared for a board or slot that has
 * changed. `label` names the edit in the board's history, so a created file's attachment is not an anonymous property
 * edit. Creating a file stays the host's job; this only attaches a reference the host returned.
 */
export function boardReferenceEdit(
  snapshot: BoardDocumentSnapshot,
  mode: BoardReferenceObjectMode,
  index: number,
  field: BoardReferenceObjectField,
  reference: string,
  label: string,
): BoardReferenceEditResult {
  if (!EDITABLE_FIELDS[mode].includes(field)) {
    return { ok: false, message: `${field} is not a ${mode} reference on a board placement.` };
  }
  const records = snapshot[mode];
  if (!Number.isInteger(index) || index < 0 || index >= records.length) {
    return { ok: false, message: "That board placement is no longer there, so nothing was attached." };
  }
  const path = reference.trim();
  if (path === "") return { ok: false, message: "The new reference is empty, so nothing was attached." };
  const next = records.map((record: BoardVector | BoardProgram | BoardSprite | BoardImage, position: number) => position === index ? { ...record, [field]: path } : record);
  return {
    ok: true,
    command: {
      type: "set-board-fields",
      precondition: { [mode]: records },
      fields: { [mode]: next } as SetBoardFieldsCommand["fields"],
      label,
    },
  };
}

/** The history label for attaching a created or chosen file to one placement. */
export function boardReferenceAttachLabel(descriptor: BoardReferenceDescriptor): string {
  return `Attach ${descriptor.kindLabel.toLowerCase()} “${descriptor.name}” to the placement`;
}
