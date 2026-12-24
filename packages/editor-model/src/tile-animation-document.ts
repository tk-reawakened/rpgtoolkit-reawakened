import {
  BinaryReader,
  TILE_ANIMATION_MAGIC,
  TILE_ANIMATION_MAJOR,
  TILE_ANIMATION_MAX_SPEED,
  TILE_ANIMATION_MIN_SPEED,
  TILE_ANIMATION_MINOR,
  readTileAnimation,
  writeTileAnimation,
  type TileAnimation,
} from "@tk-reawakened/core";
import {
  createBinaryDocument,
  firstDifference,
  openBinaryDocument,
  type DocumentCodec,
  type DocumentSnapshot,
  type DocumentStorage,
  type EditorDocument,
  type OpenResult as GenericOpenResult,
  type ReadOnlyReason,
  type Rejection,
} from "./binary-document.ts";
import type { DocumentIdentity } from "./identity.ts";

/**
 * The animated tile document (`docs/spec/formats/tiles.md#animated-tile-tan`, T-39, story 13.6): a `.tan` file as an
 * ordered list of tile references and a speed. Version and bytes after the last frame are kept (AD-18).
 *
 * The format's editor rule is that frames are written up to and including the last non-empty one. A file is written
 * exactly as read until its frames are edited, so opening a file with trailing empty frames never changes it; after a
 * frame edit those trailing empties are not written. Empty frames in the middle are always kept.
 */

/** The most frames the editor will hold. The format has no such limit; a longer file opens and keeps its frames. */
export const TILE_ANIMATION_FRAME_LIMIT = 256;

export type TileAnimationCommand =
  | { readonly type: "set-tile-animation-speed"; readonly speed: number }
  /** Put one tile reference on a frame; `""` makes the frame empty (it draws nothing while shown). */
  | { readonly type: "set-tile-animation-frame"; readonly index: number; readonly tile: string }
  /** Add a frame before position `index`; `index` equal to the frame count adds it at the end. */
  | { readonly type: "insert-tile-animation-frame"; readonly index: number; readonly tile: string }
  | { readonly type: "remove-tile-animation-frame"; readonly index: number }
  | { readonly type: "move-tile-animation-frame"; readonly from: number; readonly to: number };

export interface TileAnimationDocumentFields {
  readonly major: number;
  readonly minor: number;
  readonly speed: number;
  readonly frames: readonly string[];
  /** How many empty frames at the end will not be written by the next save. */
  readonly unsavedTrailingFrames: number;
}

export type TileAnimationDocumentSnapshot = DocumentSnapshot<TileAnimationCommand> & TileAnimationDocumentFields;
export type TileAnimationDocument = EditorDocument<TileAnimationDocumentSnapshot, TileAnimationCommand>;
export type TileAnimationOpenResult = GenericOpenResult<TileAnimationDocument>;

interface Model {
  readonly file: TileAnimation;
  readonly framesEdited: boolean;
}

/** The frames a save writes: all of them until one is edited, then up to the last non-empty one. */
function writtenFrames({ file, framesEdited }: Model): readonly string[] {
  if (!framesEdited) return file.frames;
  let end = file.frames.length;
  while (end > 0 && file.frames[end - 1] === "") end -= 1;
  return file.frames.slice(0, end);
}

function write(model: Model) {
  const frames = writtenFrames(model);
  return writeTileAnimation({ ...model.file, frames, frameCount: frames.length });
}

function withFrames(model: Model, frames: readonly string[]): Model {
  return { framesEdited: true, file: { ...model.file, frames, frameCount: frames.length } };
}

const isIndex = (value: number, count: number): boolean => Number.isInteger(value) && value >= 0 && value < count;

function apply(model: Model, command: TileAnimationCommand): Model {
  const { frames } = model.file;
  switch (command.type) {
    case "set-tile-animation-speed":
      return model.file.speed === command.speed ? model : { ...model, file: { ...model.file, speed: command.speed } };
    case "set-tile-animation-frame":
      return isIndex(command.index, frames.length) && frames[command.index] !== command.tile
        ? withFrames(model, frames.map((frame, index) => (index === command.index ? command.tile : frame)))
        : model;
    case "insert-tile-animation-frame":
      return isIndex(command.index, frames.length + 1) && frames.length < TILE_ANIMATION_FRAME_LIMIT
        ? withFrames(model, [...frames.slice(0, command.index), command.tile, ...frames.slice(command.index)])
        : model;
    case "remove-tile-animation-frame":
      return isIndex(command.index, frames.length) ? withFrames(model, frames.filter((_, index) => index !== command.index)) : model;
    case "move-tile-animation-frame": {
      const { from, to } = command;
      if (!isIndex(from, frames.length) || !isIndex(to, frames.length) || frames[from] === undefined) return model;
      const next = frames.filter((_, index) => index !== from);
      next.splice(to, 0, frames[from]);
      return next.every((frame, index) => frame === frames[index]) ? model : withFrames(model, next);
    }
  }
}

function refuse(next: Model, command: TileAnimationCommand, previous: Model): Rejection | null {
  const invalid = (message: string): Rejection => ({ reason: "invalid", message });
  const count = previous.file.frames.length;
  if (command.type === "set-tile-animation-speed") {
    if (!Number.isInteger(command.speed) || command.speed < TILE_ANIMATION_MIN_SPEED || command.speed > TILE_ANIMATION_MAX_SPEED) {
      return invalid(`The speed is a whole number from ${TILE_ANIMATION_MIN_SPEED} to ${TILE_ANIMATION_MAX_SPEED}.`);
    }
    return next === previous ? invalid("The animated tile already has that speed.") : null;
  }
  if (command.type === "insert-tile-animation-frame") {
    if (count >= TILE_ANIMATION_FRAME_LIMIT) return invalid(`The editor holds at most ${TILE_ANIMATION_FRAME_LIMIT} frames.`);
    if (!isIndex(command.index, count + 1)) return invalid("There is no such position for a new frame.");
  } else if (command.type === "move-tile-animation-frame") {
    if (!isIndex(command.from, count) || !isIndex(command.to, count)) return invalid("A frame cannot move past either end.");
  } else if (!isIndex(command.index, count)) {
    return invalid("There is no such frame.");
  }
  if (next === previous) return invalid("The frames are already like that.");
  if (command.type === "set-tile-animation-frame" || command.type === "insert-tile-animation-frame") {
    // A frame is a tile, not another animation: the engine does not expand one animation inside another.
    if (/\.tan$/i.test(command.tile)) return invalid("A frame cannot be another animated tile.");
    const encoded = writeTileAnimation({ ...next.file, frames: [command.tile], frameCount: 1 });
    if (!encoded.ok) return invalid(encoded.error.message);
    const checked = readTileAnimation(new BinaryReader(encoded.value));
    if (!checked.ok || checked.value.frames[0] !== command.tile) return invalid("That tile reference cannot be stored in the file exactly as typed.");
  }
  return null;
}

function readOnlyReason(model: Model, bytes: Uint8Array): ReadOnlyReason | null {
  const written = write(model);
  if (!written.ok) {
    return { code: "no-same-version-writer", message: `This animated tile has no writer that keeps its version: ${written.error.message}` };
  }
  const first = firstDifference(written.value, bytes);
  if (first === null) return null;
  return { code: "no-same-version-writer", message: `The writer does not reproduce this animated tile byte for byte; the first difference is at offset ${first}.` };
}

function isTileAnimationCommand(value: unknown): value is TileAnimationCommand {
  if (typeof value !== "object" || value === null || !("type" in value)) return false;
  const record = value as Record<string, unknown>;
  const number = (name: string): boolean => typeof record[name] === "number";
  switch (record.type) {
    case "set-tile-animation-speed": return number("speed");
    case "set-tile-animation-frame":
    case "insert-tile-animation-frame": return number("index") && typeof record.tile === "string";
    case "remove-tile-animation-frame": return number("index");
    case "move-tile-animation-frame": return number("from") && number("to");
    default: return false;
  }
}

function label(command: TileAnimationCommand): string {
  switch (command.type) {
    case "set-tile-animation-speed": return `Set the animation speed to ${command.speed}`;
    case "set-tile-animation-frame": return command.tile === "" ? `Empty frame ${command.index + 1}` : `Draw "${command.tile}" on frame ${command.index + 1}`;
    case "insert-tile-animation-frame": return `Add frame ${command.index + 1}`;
    case "remove-tile-animation-frame": return `Remove frame ${command.index + 1}`;
    case "move-tile-animation-frame": return `Move frame ${command.from + 1} to ${command.to + 1}`;
  }
}

export const tileAnimationCodec: DocumentCodec<Model, TileAnimationCommand, TileAnimationDocumentFields> = {
  kind: "tile-animation",
  read: (bytes, path) => {
    const read = readTileAnimation(new BinaryReader(bytes, path));
    return read.ok ? { ...read, value: { file: read.value, framesEdited: false } } : read;
  },
  write,
  readOnlyReason,
  formatVersion: (model) => `${model.file.major}.${model.file.minor}`,
  isCommand: isTileAnimationCommand,
  apply,
  label,
  refuse,
  summary: (model) => `Animated tile: ${model.file.frames.length} frame${model.file.frames.length === 1 ? "" : "s"}`,
  fields: (model) => ({
    major: model.file.major,
    minor: model.file.minor,
    speed: model.file.speed,
    frames: model.file.frames,
    unsavedTrailingFrames: model.file.frames.length - writtenFrames(model).length,
  }),
};

export function openTileAnimationDocument(storage: DocumentStorage, identity: DocumentIdentity): Promise<TileAnimationOpenResult> {
  return openBinaryDocument(tileAnimationCodec, storage, identity);
}

export function createTileAnimationDocument(storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array): TileAnimationOpenResult {
  return createBinaryDocument(tileAnimationCodec, storage, identity, bytes);
}

/** The bytes of a new animated tile: no frames yet, at 5 frames a second. */
export function newTileAnimationBytes(): Uint8Array {
  const written = writeTileAnimation({ magic: TILE_ANIMATION_MAGIC, major: TILE_ANIMATION_MAJOR, minor: TILE_ANIMATION_MINOR, speed: 5, frameCount: 0, frames: [] });
  if (!written.ok) throw new Error(written.error.message);
  return written.value;
}
