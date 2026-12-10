import { defineCommands } from "./command-definitions.ts";

/**
 * The character editor's field-level actions (story 29.4, #2965; ADR 0038). The profile pickers and the level-up
 * program picker used to be view-owned buttons; they now run here so the palette and any shortcut reach the same action.
 *
 * The view binds these to its current state. Everything they write goes through the document's ordinary edit command,
 * so Undo, Save and reopen behave exactly as before.
 */

export interface CharacterAuthoringCommandContext {
  readonly disabled: boolean;
  readonly pickerAvailable: boolean;
  chooseProfileBitmap(): void | Promise<void>;
  chooseProfileTile(): void | Promise<void>;
  chooseLevelUpProgram(): void | Promise<void>;
}

function allow(enabled: boolean, reason: string): true | string {
  return enabled || reason;
}

export const CHARACTER_AUTHORING_COMMANDS = defineCommands<CharacterAuthoringCommandContext>([
  {
    id: "character.chooseProfileBitmap",
    label: "Choose the profile bitmap…",
    description: "Opens the project's bitmap picker and sets the character's profile picture to the chosen image. Cancelling changes nothing.",
    category: "Edit",
    enabled: (context) => allow(!context.disabled && context.pickerAvailable, context.disabled ? "The document is read-only or has an external change." : "This host cannot choose a project file."),
    run: (context) => context.chooseProfileBitmap(),
  },
  {
    id: "character.chooseProfileTile",
    label: "Choose the profile tile…",
    description: "Opens the project's tile picker and sets the character's profile picture to the chosen tile. Cancelling changes nothing.",
    category: "Edit",
    enabled: (context) => allow(!context.disabled && context.pickerAvailable, context.disabled ? "The document is read-only or has an external change." : "This host cannot choose a project file."),
    run: (context) => context.chooseProfileTile(),
  },
  {
    id: "character.chooseLevelUpProgram",
    label: "Choose the level-up program…",
    description: "Opens the project's program picker and sets the level-up program reference. The program still runs only when a level is gained; cancelling changes nothing.",
    category: "Edit",
    enabled: (context) => allow(!context.disabled && context.pickerAvailable, context.disabled ? "The document is read-only or has an external change." : "This host cannot choose a project file."),
    run: (context) => context.chooseLevelUpProgram(),
  },
]);
