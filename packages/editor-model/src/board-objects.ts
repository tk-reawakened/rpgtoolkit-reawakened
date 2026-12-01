import { sameStoredValue } from "./board-document.ts";
import type { BoardObject } from "./board-object-tools.ts";

/** The stored object families editable in a board document. */
export type BoardObjectKind = "vectors" | "programs" | "sprites" | "images";

/** A selected, zero-based stored slot in one board object family. */
export interface BoardObjectSelection {
  readonly kind: BoardObjectKind;
  readonly index: number;
}

/** View-only guide families; these do not change how the board runs. */
export type BoardGuideGroup = "walls" | "walk-behind" | "other-geometry" | "interactions" | "people" | "images";

export const BOARD_GUIDE_GROUPS: readonly { readonly id: BoardGuideGroup; readonly label: string }[] = [
  { id: "walls", label: "Walls" },
  { id: "walk-behind", label: "Walk-behind" },
  { id: "other-geometry", label: "Other geometry" },
  { id: "interactions", label: "Interactions" },
  { id: "people", label: "People and items" },
  { id: "images", label: "Images" },
];

/** The outline family an object belongs to, based only on its stored board fields. */
export function boardObjectGuide(kind: BoardObjectKind, object: object): BoardGuideGroup {
  if (kind === "vectors") {
    if ("type" in object && typeof object.type === "number" && object.type === 1) return "walls";
    if ("type" in object && typeof object.type === "number" && object.type === 2) return "walk-behind";
    return "other-geometry";
  }
  if (kind === "programs") return "interactions";
  if (kind === "sprites") return "people";
  return "images";
}

/** An honest outline label: use only an explicit stored handle or filename, otherwise the numeric slot. */
export function boardObjectLabel(kind: BoardObjectKind, index: number, object: object): string {
  const number = index + 1;
  const type = "type" in object && typeof object.type === "number" ? object.type : undefined;
  if (kind === "vectors") {
    const handle = "handle" in object && typeof object.handle === "string" ? object.handle : "";
    if (type === 16 && handle.trim()) return handle;
    const group = boardObjectGuide(kind, object);
    return group === "walls" ? `Wall ${number}` : group === "walk-behind" ? `Walk-behind ${number}` : `Vector ${number}`;
  }
  if (kind === "programs") {
    const raw = "program" in object && typeof object.program === "string" ? object.program : "";
    const program = raw.trim();
    if (program && /\.prg$/i.test(program)) return raw;
    return program ? `Inline program ${number}` : `Program ${number}`;
  }
  if (kind === "sprites") {
    const itemFile = "itemFile" in object && typeof object.itemFile === "string" ? object.itemFile : "";
    return itemFile.trim() ? itemFile : `Item ${number}`;
  }
  const file = "file" in object && typeof object.file === "string" ? object.file : "";
  return file.trim() ? file : `Image ${number}`;
}

/** Returns the first locked guide whose stored record changes, ignoring malformed boundary values. */
export function lockedBoardGuideEdit(
  kind: BoardObjectKind,
  before: readonly BoardObject[],
  after: readonly BoardObject[],
  locked: readonly BoardGuideGroup[],
): BoardGuideGroup | null {
  if (locked.length === 0) return null;
  const count = Math.max(before.length, after.length);
  for (let index = 0; index < count; index += 1) {
    const hasPrior = index < before.length;
    const hasNext = index < after.length;
    const prior = hasPrior ? before[index] : undefined;
    const next = hasNext ? after[index] : undefined;
    const oldRecord = validBoardObject(kind, prior) ? prior : undefined;
    const newRecord = validBoardObject(kind, next) ? next : undefined;
    if ((hasPrior && oldRecord === undefined) || (hasNext && newRecord === undefined)) continue;
    if (sameStoredValue(oldRecord, newRecord)) continue;
    if (oldRecord !== undefined) {
      const group = boardObjectGuide(kind, oldRecord);
      if (locked.includes(group)) return group;
    }
    if (newRecord !== undefined) {
      const group = boardObjectGuide(kind, newRecord);
      if (locked.includes(group)) return group;
    }
  }
  return null;
}

function validBoardObject(kind: BoardObjectKind, value: unknown): value is BoardObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  if (kind === "vectors") return "type" in value && typeof value.type === "number" && "points" in value && Array.isArray(value.points);
  if (kind === "programs") return "program" in value && typeof value.program === "string" && "points" in value && Array.isArray(value.points);
  if (kind === "sprites") return "itemFile" in value && typeof value.itemFile === "string" && "layer" in value && typeof value.layer === "number";
  return "file" in value && typeof value.file === "string" && "layer" in value && typeof value.layer === "number";
}
