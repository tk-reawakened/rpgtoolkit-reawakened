import { defineCommands } from "./command-definitions.ts";
import type { SettingsCategory } from "./game-settings.ts";

/**
 * The game settings editor's sections, laid out like the character editor's (UX review 2026-12; the connected-editor
 * mockup is the visual reference). A section is a view of the one open main file, not a document of its own: choosing
 * one never changes the file.
 */
export const GAME_SETTINGS_SECTIONS = [
  { id: "project", label: "Project", command: "gameSettings.showProject" },
  { id: "startup", label: "Startup", command: "gameSettings.showStartup" },
  { id: "fighting", label: "Fighting", command: "gameSettings.showFighting" },
  { id: "graphics", label: "Graphics", command: "gameSettings.showGraphics" },
  { id: "plugins", label: "Plugins", command: "gameSettings.showPlugins" },
] as const satisfies readonly { readonly id: SettingsCategory; readonly label: string; readonly command: string }[];

/** The section the game settings open on. */
export const DEFAULT_GAME_SETTINGS_SECTION: SettingsCategory = "project";

/** What the game settings section commands read and call. */
export interface GameSettingsWorkspaceCommandContext {
  readonly section: SettingsCategory;
  readonly show: (section: SettingsCategory) => void;
}

export const GAME_SETTINGS_WORKSPACE_COMMANDS = defineCommands<GameSettingsWorkspaceCommandContext>([
  {
    id: "gameSettings.showProject",
    label: "Show Game Settings: Project",
    description: "Shows the game's title, its project folder, the menu cursor sounds, how the player walks and which keys move them, and the default SoundFont. Changes only what the editor shows; nothing in the main file changes.",
    category: "View",
    run: (context) => context.show("project"),
  },
  {
    id: "gameSettings.showStartup",
    label: "Show Game Settings: Startup",
    description: "Shows what the game starts with and how it runs: the first board and character, the start, game-over and run-time programs, the menu, activation and run-time keys, movement style, game speed, the mouse cursor and default path-finding. Changes only what the editor shows; nothing in the main file changes.",
    category: "View",
    run: (context) => context.show("startup"),
  },
  {
    id: "gameSettings.showFighting",
    label: "Show Game Settings: Fighting",
    description: "Shows the game's battle settings: whether random battles happen, which enemies can appear, how often encounters come, and an optional custom battle program. Changes only what the editor shows; nothing in the main file changes.",
    category: "View",
    run: (context) => context.show("fighting"),
  },
  {
    id: "gameSettings.showGraphics",
    label: "Show Game Settings: Graphics",
    description: "Shows how the game is displayed: colour depth, full screen, resolution, the frame-rate readout and debug drawing. Changes only what the editor shows; nothing in the main file changes.",
    category: "View",
    run: (context) => context.show("graphics"),
  },
  {
    id: "gameSettings.showPlugins",
    label: "Show Game Settings: Plugins",
    description: "Shows the menu and battle plugins, the RPGCode command plugins and the packages the game loads, in the order it loads them. Changes only what the editor shows; nothing in the main file changes.",
    category: "View",
    run: (context) => context.show("plugins"),
  },
]);
