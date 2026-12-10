import type { Enemy } from "@tk-reawakened/core";
import { defineCommands } from "./command-definitions.ts";
import {
  ENEMY_AI_LEVELS,
  ENEMY_LIST_LABELS,
  enemyAiLevelCommandId,
  type EnemyAiLevelValue,
  type EnemyAuthoringFields,
  type EnemyListField,
} from "./enemy-authoring.ts";

/**
 * The enemy editor's sections and commands (story 29.8, #1734;
 * docs/design/definition-authoring-workspace.md#enemy-sections-story-298-1734). A section is a view of the one open
 * `.ene` document. Choosing a level, switching a flag, adding or removing a list row and opening a linked file are
 * commands, so the palette reaches the same behaviour as the section's controls (ADR 0038).
 */

export const ENEMY_SECTIONS = [
  { id: "overview", label: "Overview", command: "enemy.showOverview" },
  { id: "appearance", label: "Appearance", command: "enemy.showAppearance" },
  { id: "moves", label: "Moves", command: "enemy.showMoves" },
  { id: "tactics", label: "Tactics", command: "enemy.showTactics" },
  { id: "rewards", label: "Rewards", command: "enemy.showRewards" },
] as const;

export type EnemySection = (typeof ENEMY_SECTIONS)[number]["id"];

/** The enemy stores these references; a host can pick or open each one. */
export type EnemyReferenceField = "aiProgram" | "defeatProgram" | "runAwayProgram" | EnemyListField;

/** One reference: a single field, or one row of a stored list. */
export interface EnemyReferenceTarget {
  readonly field: EnemyReferenceField;
  readonly index?: number;
}

/** The project folder each reference belongs to. */
export const ENEMY_REFERENCE_FOLDERS: Readonly<Record<EnemyReferenceField, "programs" | "specialMoves">> = {
  aiProgram: "programs",
  defeatProgram: "programs",
  runAwayProgram: "programs",
  specialMoves: "specialMoves",
  weaknesses: "specialMoves",
  strengths: "specialMoves",
};

export interface EnemyWorkspaceCommandContext {
  readonly section: EnemySection;
  readonly show: (section: EnemySection) => void;
  readonly enemy: EnemyAuthoringFields | null;
  /** Why the enemy cannot be edited now (read-only file, conflict, saving), or null. */
  readonly readOnlyReason: string | null;
  readonly activeReference: EnemyReferenceTarget | null;
  readonly choose: (target: EnemyReferenceTarget) => void;
  readonly openReference: (target: EnemyReferenceTarget) => void;
  readonly addEntry: (list: EnemyListField) => void;
  readonly removeEntry: (list: EnemyListField) => void;
  readonly setAiLevel: (level: EnemyAiLevelValue) => void;
  readonly toggleCustomAi: () => void;
  readonly toggleCanRun: () => void;
  readonly addToGame: () => void;
  /** Whether this host can open the owning main game file. */
  readonly canAddToGame: boolean;
  readonly canOpen: boolean;
  readonly pickerAvailable: boolean;
}

/** The section an enemy opens on: always Overview, which leads with its combat stats, tactics and rewards. */
export function defaultEnemySection(_enemy: Pick<Enemy, "name"> | null): EnemySection {
  return "overview";
}

function editable(context: EnemyWorkspaceCommandContext): true | string {
  if (context.enemy === null) return "Open an enemy to edit it.";
  return context.readOnlyReason ?? true;
}

function referenceCommand(
  id: string,
  label: string,
  target: EnemyReferenceTarget,
  purpose: string,
): {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly category: "Edit";
  enabled: (context: EnemyWorkspaceCommandContext) => true | string;
  run: (context: EnemyWorkspaceCommandContext) => void;
} {
  return {
    id,
    label,
    description: `Choose ${purpose} from the project. A cancelled picker changes nothing; a failure keeps the current reference and shows why.`,
    category: "Edit",
    enabled: (context) => {
      if (context.enemy === null) return "Open an enemy to choose its references.";
      return context.readOnlyReason ?? (context.pickerAvailable ? true : "This host has no asset picker; type the reference instead.");
    },
    run: (context) => context.choose(target),
  };
}

function listReferenceCommand(list: EnemyListField): {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly category: "Edit";
  enabled: (context: EnemyWorkspaceCommandContext) => true | string;
  run: (context: EnemyWorkspaceCommandContext) => void;
} {
  const label = ENEMY_LIST_LABELS[list];
  return {
    id: `enemy.choose${list[0]?.toUpperCase() ?? ""}${list.slice(1)}`,
    label: `Choose ${label.replace(/s$/, "")} File`,
    description: `Chooses the special-move file for the ${label.toLowerCase()} row you last focused. A cancelled picker changes nothing; the row keeps its stored reference.`,
    category: "Edit",
    enabled: (context) => {
      if (context.enemy === null) return "Open an enemy to choose its references.";
      if (context.readOnlyReason !== null) return context.readOnlyReason;
      if ((context.enemy[list] ?? []).length === 0) return `Add a ${label.toLowerCase()} row first.`;
      return context.pickerAvailable ? true : "This host has no asset picker; type the reference instead.";
    },
    run: (context) => context.choose({ field: list }),
  };
}

function addCommand(list: EnemyListField): {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly category: "Edit";
  enabled: (context: EnemyWorkspaceCommandContext) => true | string;
  run: (context: EnemyWorkspaceCommandContext) => void;
} {
  const label = ENEMY_LIST_LABELS[list];
  return {
    id: `enemy.add${list[0]?.toUpperCase() ?? ""}${list.slice(1)}`,
    label: `Add ${label.replace(/s$/, "")} Row`,
    description: `Adds one empty ${label.toLowerCase()} row at the end of the stored list and keeps every existing row where it is. The file is unsaved until you save the enemy.`,
    category: "Edit",
    enabled: editable,
    run: (context) => context.addEntry(list),
  };
}

function removeCommand(list: EnemyListField): {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly category: "Edit";
  enabled: (context: EnemyWorkspaceCommandContext) => true | string;
  run: (context: EnemyWorkspaceCommandContext) => void;
} {
  const label = ENEMY_LIST_LABELS[list];
  return {
    id: `enemy.remove${list[0]?.toUpperCase() ?? ""}${list.slice(1)}`,
    label: `Remove ${label.replace(/s$/, "")} Row`,
    description: `Removes the ${label.toLowerCase()} row you last focused. Later rows move down one slot, so save and review the list after removing an entry in the middle.`,
    category: "Edit",
    enabled: (context) => {
      if (context.enemy === null) return "Open an enemy to edit its lists.";
      if (context.readOnlyReason !== null) return context.readOnlyReason;
      if ((context.enemy[list] ?? []).length === 0) return `There is no ${label.toLowerCase()} row to remove.`;
      return true;
    },
    run: (context) => context.removeEntry(list),
  };
}

const AI_LEVEL_COMMANDS = ENEMY_AI_LEVELS.map((level) => ({
  id: enemyAiLevelCommandId(level.value),
  label: `Use ${level.label} Enemy AI`,
  description: `Chooses the built-in ${level.label.toLowerCase()} AI level. ${level.behaviour} This changes only the stored AI level; a custom AI program keeps its reference.`,
  category: "Edit" as const,
  enabled: (context: EnemyWorkspaceCommandContext): true | string =>
    context.enemy === null ? "Open an enemy to choose its AI."
      : context.readOnlyReason ?? (context.enemy.aiLevel === level.value ? `The ${level.label.toLowerCase()} AI level is already chosen.` : true),
  run: (context: EnemyWorkspaceCommandContext) => context.setAiLevel(level.value),
}));

export const ENEMY_WORKSPACE_COMMANDS = defineCommands<EnemyWorkspaceCommandContext>([
  {
    id: "enemy.showOverview",
    label: "Show Enemy Overview",
    description: "Shows the enemy's name, health, special-move power, fighting power, defence and both critical chances. Changes only what the editor shows; nothing in the enemy file changes.",
    category: "View",
    run: (context) => context.show("overview"),
  },
  {
    id: "enemy.showAppearance",
    label: "Show Enemy Appearance",
    description: "Shows the enemy's battle stances (Rest, Attack, Defend, Special Move, Die) and custom stances, with the shared animation preview. Enemies store no walk, idle, movement timing or collision polygons. Changes only what the editor shows.",
    category: "View",
    run: (context) => context.show("appearance"),
  },
  {
    id: "enemy.showMoves",
    label: "Show Enemy Moves",
    description: "Shows the special moves the enemy can use, the moves it is weak to and the moves it resists. Each row is one stored reference. Changes only what the editor shows.",
    category: "View",
    run: (context) => context.show("moves"),
  },
  {
    id: "enemy.showTactics",
    label: "Show Enemy Tactics",
    description: "Shows whether the player may run, the run-away program, the built-in AI level and the custom AI program. Changes only what the editor shows.",
    category: "View",
    run: (context) => context.show("tactics"),
  },
  {
    id: "enemy.showRewards",
    label: "Show Enemy Rewards",
    description: "Shows the experience and gold awarded for defeating the enemy and the program that runs then. Changes only what the editor shows.",
    category: "View",
    run: (context) => context.show("rewards"),
  },
  ...AI_LEVEL_COMMANDS,
  {
    id: "enemy.toggleCustomAi",
    label: "Toggle the Custom AI Program",
    description: "Chooses whether the battle uses the enemy's AI program instead of the built-in level. It changes only the stored custom-AI flag; the program reference and the AI level keep their values.",
    category: "Edit",
    enabled: editable,
    run: (context) => context.toggleCustomAi(),
  },
  {
    id: "enemy.toggleCanRun",
    label: "Toggle Whether the Player May Run",
    description: "Chooses whether the player may run from this enemy. It changes only the stored can-run flag; the run-away program keeps its value and still runs whenever the engine allows escape.",
    category: "Edit",
    enabled: editable,
    run: (context) => context.toggleCanRun(),
  },
  referenceCommand("enemy.chooseAiProgram", "Choose AI Program", { field: "aiProgram" }, "the program that replaces the built-in enemy AI"),
  referenceCommand("enemy.chooseDefeatProgram", "Choose Defeat Program", { field: "defeatProgram" }, "the program that runs when the enemy is defeated"),
  referenceCommand("enemy.chooseRunAwayProgram", "Choose Run-Away Program", { field: "runAwayProgram" }, "the program that runs when the player runs away"),
  ...(["specialMoves", "weaknesses", "strengths"] as const).map(listReferenceCommand),
  ...(["specialMoves", "weaknesses", "strengths"] as const).map(addCommand),
  ...(["specialMoves", "weaknesses", "strengths"] as const).map(removeCommand),
  {
    id: "enemy.openReference",
    label: "Open Focused Enemy Reference",
    description: "Opens the reference in the field or list row you last focused, in its own editor. A cancelled visit changes nothing; a host that cannot open it says why. Type a reference or choose one first.",
    category: "Edit",
    enabled: (context) => {
      if (context.enemy === null) return "Open an enemy to open its references.";
      if (context.activeReference === null) return "Focus a reference field or list row first.";
      return context.canOpen ? true : "This host cannot open that reference.";
    },
    run: (context) => {
      if (context.activeReference !== null) context.openReference(context.activeReference);
    },
  },
  {
    id: "enemy.addToGame",
    label: "Add Enemy to Game Encounters",
    description: "Opens the game's main file, where the random-encounter pool lists this enemy with a skill level. The enemy definition is not changed; the main file is saved separately.",
    category: "Edit",
    enabled: (context) => context.enemy === null ? "Open an enemy first." : context.canAddToGame ? true : "This host has no owning main game file to open.",
    run: (context) => context.addToGame(),
  },
]);
