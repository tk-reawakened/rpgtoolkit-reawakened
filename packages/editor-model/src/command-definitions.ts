import { COMMAND_CATEGORIES, type CommandCategory, type WorkbenchCommand } from "./commands.ts";

/**
 * Declared editor commands (ADR 0038 as amended 2026-12-01, decisions 8-10; story 11.31, #3746).
 *
 * An editor defines each of its actions once, here in `editor-model` where the action needs no DOM. Its view binds the
 * set to its current state; the editor's buttons, menu items, shortcuts and the workbench palette all read the bound
 * commands, so no control holds its own copy of an action.
 */
export interface CommandDefinition<Context> {
  /** Stable `<area>.<action>` identifier, for example `history.restoreSelected`. Never reused for another action. */
  readonly id: string;
  /** Short name shown on buttons, menus and in the palette. */
  readonly label: string;
  /** What it does in plain words, then exactly what happens (AGENTS.md help-text rule). Required. */
  readonly description: string;
  readonly category: CommandCategory;
  /** Key binding, for example `Ctrl+Shift+R`, `Delete` or `D`. `Ctrl` also matches Cmd on macOS. */
  readonly keys?: string;
  /** Name of an icon in the editor's icon set; a control without a matching icon shows the label. */
  readonly icon?: string;
  /** `true` when the command can run now, otherwise the reason it cannot, which the palette shows. Absent: always enabled. */
  readonly enabled?: (context: Context) => true | string;
  readonly run: (context: Context) => void | Promise<void>;
}

const COMMAND_SET: unique symbol = Symbol.for("tk-reawakened.commandSet");

/** A validated, frozen list of command definitions. Make one with `defineCommands`. */
export interface CommandSet<Context> {
  readonly [COMMAND_SET]: true;
  readonly definitions: readonly CommandDefinition<Context>[];
}

const ID = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/;

/**
 * Validate and freeze an editor's command definitions. Throws when an identifier is malformed or repeated, a label or
 * description is empty, the category is unknown or a key binding cannot be parsed, so a bad definition fails when its
 * module loads rather than when someone presses a button.
 */
export function defineCommands<Context>(definitions: readonly CommandDefinition<Context>[]): CommandSet<Context> {
  const seen = new Set<string>();
  for (const definition of definitions) {
    if (!ID.test(definition.id)) throw new Error(`Command id "${definition.id}" must look like "area.action" (lower camel case parts joined by dots).`);
    if (seen.has(definition.id)) throw new Error(`Command id "${definition.id}" is defined twice.`);
    seen.add(definition.id);
    if (definition.label.trim() === "") throw new Error(`Command "${definition.id}" has no label.`);
    if (definition.description.trim() === "") throw new Error(`Command "${definition.id}" has no description.`);
    if (!(COMMAND_CATEGORIES as readonly string[]).includes(definition.category)) {
      throw new Error(`Command "${definition.id}" has unknown category "${definition.category}".`);
    }
    if (definition.keys !== undefined) parseKeys(definition.keys);
  }
  return Object.freeze({ [COMMAND_SET]: true as const, definitions: Object.freeze([...definitions]) });
}

/** Whether a value is a set made by `defineCommands`. */
export function isCommandSet(value: unknown): value is CommandSet<unknown> {
  return typeof value === "object" && value !== null && (value as { [COMMAND_SET]?: unknown })[COMMAND_SET] === true;
}

/**
 * Turn a command set into registry commands bound to the editor's context. `enabled` is evaluated now, for the
 * disabled state and reason; `run` evaluates it again first, so a command bound before a change cannot act on a state
 * that no longer allows it. `context` is read at each call.
 */
export function bindCommands<Context>(set: CommandSet<Context>, context: () => Context): readonly WorkbenchCommand[] {
  return set.definitions.map((definition): WorkbenchCommand => {
    const state = definition.enabled?.(context()) ?? true;
    return {
      id: definition.id,
      category: definition.category,
      label: definition.label,
      description: definition.description,
      ...(definition.keys === undefined ? {} : { keys: definition.keys, shortcut: definition.keys }),
      ...(definition.icon === undefined ? {} : { icon: definition.icon }),
      ...(state === true ? {} : { disabled: true, disabledReason: state }),
      run: () => {
        const current = context();
        if ((definition.enabled?.(current) ?? true) !== true) return;
        return definition.run(current);
      },
    };
  });
}

/** A parsed key binding. `ctrl` means Ctrl, or Cmd on macOS. */
export interface KeyChord {
  readonly key: string;
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
}

/** The fields of a keyboard event that a binding reads; a DOM `KeyboardEvent` satisfies it. */
export interface KeyPress {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

const MODIFIERS = new Set(["ctrl", "shift", "alt"]);

/** Parse `Ctrl+Shift+R` style bindings. Throws on an empty key, an unknown modifier or a repeated part. */
export function parseKeys(keys: string): KeyChord {
  const parts = keys.split("+").map((part) => part.trim());
  const key = parts.pop() ?? "";
  if (key === "") throw new Error(`Key binding "${keys}" has no key.`);
  const modifiers = new Set<string>();
  for (const part of parts) {
    const name = part.toLowerCase();
    if (!MODIFIERS.has(name)) throw new Error(`Key binding "${keys}" has unknown modifier "${part}"; use Ctrl, Shift or Alt.`);
    if (modifiers.has(name)) throw new Error(`Key binding "${keys}" repeats "${part}".`);
    modifiers.add(name);
  }
  return { key, ctrl: modifiers.has("ctrl"), shift: modifiers.has("shift"), alt: modifiers.has("alt") };
}

/** Whether a key press matches a binding. Single characters compare without case; named keys (`Delete`, `F2`) exactly. */
export function matchesKeys(keys: string, press: KeyPress): boolean {
  const chord = parseKeys(keys);
  if (chord.ctrl !== (press.ctrlKey || press.metaKey)) return false;
  if (chord.shift !== press.shiftKey || chord.alt !== press.altKey) return false;
  return chord.key.length === 1 ? chord.key.toLowerCase() === press.key.toLowerCase() : chord.key === press.key;
}
