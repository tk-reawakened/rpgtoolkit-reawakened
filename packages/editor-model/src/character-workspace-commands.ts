import { defineCommands } from "./command-definitions.ts";

/**
 * The character editor's sections (story 29.1, #2962; docs/design/definition-authoring-workspace.md). A section is a
 * view of the one open character document, not a document of its own: choosing one never changes the file.
 */
export const CHARACTER_SECTIONS = [
  { id: "overview", label: "Overview", command: "character.showOverview" },
  { id: "appearance", label: "Appearance", command: "character.showAppearance" },
  { id: "moves", label: "Moves", command: "character.showMoves" },
  { id: "equipment", label: "Equipment", command: "character.showEquipment" },
  { id: "progression", label: "Progression", command: "character.showProgression" },
  { id: "advanced", label: "Advanced", command: "character.showAdvanced" },
] as const;

export type CharacterSection = (typeof CHARACTER_SECTIONS)[number]["id"];

/** The section a character opens on. */
export const DEFAULT_CHARACTER_SECTION: CharacterSection = "overview";

/** What the character section commands read and call. */
export interface CharacterWorkspaceCommandContext {
  readonly section: CharacterSection;
  readonly show: (section: CharacterSection) => void;
}

export const CHARACTER_WORKSPACE_COMMANDS = defineCommands<CharacterWorkspaceCommandContext>([
  {
    id: "character.showOverview",
    label: "Show Character Overview",
    description: "Shows the character's name, profile picture and starting stats. Changes only what the editor shows; nothing in the character file changes.",
    category: "View",
    run: (context) => context.show("overview"),
  },
  {
    id: "character.showAppearance",
    label: "Show Character Appearance",
    description: "Shows the character's sprite graphics: walk, idle and battle stances, custom stances, movement timing and collision bases. Changes only what the editor shows; nothing in the character file changes.",
    category: "View",
    run: (context) => context.show("appearance"),
  },
  {
    id: "character.showMoves",
    label: "Show Character Moves",
    description: "Shows the character's special-move category and its move slots with their unlock rules. Changes only what the editor shows; nothing in the character file changes.",
    category: "View",
    run: (context) => context.show("moves"),
  },
  {
    id: "character.showEquipment",
    label: "Show Character Equipment",
    description: "Shows which body slots the character has and the names of its accessory slots. Changes only what the editor shows; nothing in the character file changes.",
    category: "View",
    run: (context) => context.show("equipment"),
  },
  {
    id: "character.showProgression",
    label: "Show Character Progression",
    description: "Shows how the character levels up and previews the next levels: experience needed, growth per level, maximum level and the level-up program. Changes only what the editor shows; nothing in the character file changes.",
    category: "View",
    run: (context) => context.show("progression"),
  },
  {
    id: "character.showAdvanced",
    label: "Show Character Advanced Settings",
    description: "Shows the script variables bound to the character's stats. Renaming the character never changes these bindings. Changes only what the editor shows; nothing in the character file changes.",
    category: "View",
    run: (context) => context.show("advanced"),
  },
]);
