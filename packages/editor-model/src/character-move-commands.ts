import { defineCommands } from "./command-definitions.ts";

/**
 * The Moves section's edit actions (story 29.4, #2965; ADR 0038). Applying, removing and choosing the special-move file
 * are commands, so the palette and any shortcut reach the same behaviour as the section's buttons.
 *
 * Selecting a slot in the list or the slot selector is view state, not a command: it changes nothing in the file.
 */

export interface CharacterMoveCommandContext {
  readonly slot: number;
  readonly disabled: boolean;
  readonly pickerAvailable: boolean;
  /** The selected slot holds a stored move file, so it can be removed. */
  readonly configured: boolean;
  /** The selected slot's stored move file, trimmed. */
  readonly moveFile: string;
  /** True when this host has an opener and the stored file names a special move it can open. */
  readonly canOpenMoveFile: boolean;
  chooseMoveFile(): void | Promise<void>;
  applyMove(): void;
  removeMove(): void;
  openMoveFile(): void | Promise<void>;
}

function allow(enabled: boolean, reason: string): true | string {
  return enabled || reason;
}

export const CHARACTER_MOVE_COMMANDS = defineCommands<CharacterMoveCommandContext>([
  {
    id: "character.chooseMoveFile",
    label: "Choose the special-move file…",
    description: "Opens the project's special-move picker for the selected slot and puts the chosen reference in the file field. Cancelling changes nothing; Apply still writes the slot.",
    category: "Edit",
    enabled: (context) => allow(!context.disabled && context.pickerAvailable, context.disabled ? "The document is read-only or has an external change." : "This host cannot choose a project file."),
    run: (context) => context.chooseMoveFile(),
  },
  {
    id: "character.applyMove",
    label: "Apply the special-move slot",
    description: "Writes the selected special-move slot's edited fields in one edit. An empty file slot is added; a slot with a file is updated, and fields the author did not edit keep their stored values.",
    category: "Edit",
    enabled: (context) => allow(!context.disabled, "The document is read-only or has an external change."),
    run: (context) => context.applyMove(),
  },
  {
    id: "character.removeMove",
    label: "Remove the special-move",
    description: "Clears the selected slot's move file in one edit, so the slot is no longer a configured move. Its stored unlock fields are kept for Undo and reuse; no other slot is renumbered.",
    category: "Edit",
    enabled: (context) => allow(!context.disabled && context.configured, context.disabled ? "The document is read-only or has an external change." : "The selected slot has no move file to remove."),
    run: (context) => context.removeMove(),
  },
  {
    id: "character.openMoveFile",
    label: "Open Special-Move File",
    description: "Opens the selected slot's special-move file (.spc) in its own editor and remembers the way back to the character, Moves section and slot. The move is not changed. A missing file, a reference that is not a .spc file, or a host that cannot open special moves says why.",
    category: "Go",
    enabled: (context) => {
      if (context.moveFile === "") return "The selected special-move slot has no file to open.";
      return context.canOpenMoveFile ? true : "This host cannot open that special-move file. Enter a .spc file this editor can open.";
    },
    run: (context) => context.openMoveFile(),
  },
]);
