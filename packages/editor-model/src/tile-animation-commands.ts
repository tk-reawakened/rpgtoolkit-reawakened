import { defineCommands } from "./command-definitions.ts";

/** The animated tile editor's commands (ADR 0038): its buttons and keys run these and hold no action of their own. */
export interface TileAnimationCommandContext {
  readonly frameCount: number;
  readonly selected: number;
  readonly readOnly: boolean;
  /** Whether the tileset browser's choice is one tile a frame can show. */
  readonly hasTile: boolean;
  readonly full: boolean;
  readonly playing: boolean;
  readonly setFrame: () => void;
  readonly addFrame: () => void;
  readonly addEmptyFrame: () => void;
  readonly clearFrame: () => void;
  readonly removeFrame: () => void;
  readonly moveFrame: (by: -1 | 1) => void;
  readonly selectFrame: (by: -1 | 1) => void;
  readonly togglePlayback: () => void;
  readonly canSave: boolean;
  readonly hasConflict: boolean;
  /** Whether the host can reload the changed file in place. */
  readonly canReload: boolean;
  readonly save: () => void;
  readonly resolveConflict: (choice: "keep-local" | "reload") => void;
}

const editable = (context: TileAnimationCommandContext): true | string => !context.readOnly || "This file is read only";
const onFrame = (context: TileAnimationCommandContext): true | string =>
  context.readOnly ? "This file is read only" : context.frameCount > 0 || "Add a frame first";
const room = (context: TileAnimationCommandContext): true | string =>
  context.readOnly ? "This file is read only" : !context.full || "The editor holds no more frames";

export const TILE_ANIMATION_COMMANDS = defineCommands<TileAnimationCommandContext>([
  { id: "tileAnimation.save", label: "Save", category: "File",
    description: "Writes this animated tile to its file.",
    enabled: (context) => context.canSave || "There are no animated tile changes to save", run: (context) => context.save() },
  { id: "tileAnimation.keepLocal", label: "Keep my version", category: "File",
    description: "After the file changed on disk, keeps the frames and speed shown here. A host that saves automatically writes them at once.",
    enabled: (context) => !context.hasConflict ? "The file has not changed on disk" : !context.readOnly || "This file is read only",
    run: (context) => context.resolveConflict("keep-local") },
  { id: "tileAnimation.useDisk", label: "Use the version on disk", category: "File",
    description: "After the file changed on disk, drops the changes shown here and reads the file again.",
    enabled: (context) => !context.hasConflict ? "The file has not changed on disk" : context.canReload || "This editor cannot reload the file",
    run: (context) => context.resolveConflict("reload") },
  { id: "tileAnimation.setFrame", label: "Use chosen tile", category: "Edit",
    description: "Shows the tile chosen in the tileset browser on the selected frame. Replaces that frame's tile reference.",
    enabled: (context) => onFrame(context) !== true ? onFrame(context) : context.hasTile || "Choose one tile in the tileset browser first",
    run: (context) => context.setFrame() },
  { id: "tileAnimation.addFrame", label: "Add frame", category: "Edit",
    description: "Adds the tile chosen in the tileset browser as a new frame after the selected one, and selects it.",
    enabled: (context) => room(context) !== true ? room(context) : context.hasTile || "Choose one tile in the tileset browser first",
    run: (context) => context.addFrame() },
  { id: "tileAnimation.addEmptyFrame", label: "Add empty frame", category: "Edit",
    description: "Adds a frame that draws nothing after the selected one. Empty frames after the last tile are not saved.",
    enabled: room, run: (context) => context.addEmptyFrame() },
  { id: "tileAnimation.clearFrame", label: "Empty frame", category: "Edit",
    description: "Removes the tile from the selected frame but keeps the frame, so it draws nothing for one frame's time.",
    enabled: onFrame, run: (context) => context.clearFrame() },
  { id: "tileAnimation.removeFrame", label: "Remove frame", category: "Edit", keys: "Delete",
    description: "Removes the selected frame. Later frames move one place earlier.",
    enabled: onFrame, run: (context) => context.removeFrame() },
  { id: "tileAnimation.moveEarlier", label: "Move frame earlier", category: "Edit", keys: "Alt+ArrowLeft",
    description: "Swaps the selected frame with the one before it.",
    enabled: (context) => editable(context) !== true ? editable(context) : context.selected > 0 || "This is the first frame",
    run: (context) => context.moveFrame(-1) },
  { id: "tileAnimation.moveLater", label: "Move frame later", category: "Edit", keys: "Alt+ArrowRight",
    description: "Swaps the selected frame with the one after it.",
    enabled: (context) => editable(context) !== true ? editable(context) : context.selected < context.frameCount - 1 || "This is the last frame",
    run: (context) => context.moveFrame(1) },
  { id: "tileAnimation.previousFrame", label: "Previous frame", category: "Go", keys: "ArrowLeft",
    description: "Selects the frame before the selected one.",
    enabled: (context) => context.selected > 0 || "This is the first frame", run: (context) => context.selectFrame(-1) },
  { id: "tileAnimation.nextFrame", label: "Next frame", category: "Go", keys: "ArrowRight",
    description: "Selects the frame after the selected one.",
    enabled: (context) => context.selected < context.frameCount - 1 || "This is the last frame", run: (context) => context.selectFrame(1) },
  { id: "tileAnimation.togglePlayback", label: "Play or pause", category: "View",
    description: "Starts or stops the preview. It shows each frame for the same number of 60 Hz ticks a board does.",
    enabled: (context) => context.frameCount > 1 || "Two or more frames are needed", run: (context) => context.togglePlayback() },
]);
