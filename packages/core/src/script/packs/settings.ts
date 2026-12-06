/**
 * The shared Settings host object and internal action commands (#1104;
 * docs/spec/engine/accessibility.md#shared-settings-surface).
 *
 * Both standalone authored scripts (`settings.*`) and menu providers (`context.settings.*`)
 * hydrate from `GameState.ui.preferences` and apply changes only through the `ui` effect bus,
 * never creating a second preference store.
 */

import { objectValue } from "../../audio/script.ts";
import {
  buildSettingsModel,
  evaluateSettingsAction,
  readSettingValue,
  resolveSettingId,
} from "../../menu/settings.ts";
import type { PlainData } from "../../ports/plain-data.ts";
import type { Value } from "../../ports/value.ts";
import { createUiPreferences } from "../../save/sections/ui.ts";
import type { Arg, BuiltinDoc, BuiltinSpec, ParamSpec } from "../builtins.ts";
import type { HostObjectType } from "../host.ts";
import { createObject, writeMember } from "../objects.ts";
import type { CommandEffect, CommandResult, CommandView } from "../plugin.ts";
import type { VmState } from "../state.ts";

const SETTINGS_GROUP = "message-window-text-fonts-30";

/** The hydrated host object exposed globally as `settings` and on menu contexts as `context.settings`. */
export const SETTINGS_HOST_TYPE_NAME = "settings";

const SETTINGS_GET_COMMAND = "__settings_get";
const SETTINGS_SET_COMMAND = "__settings_set";
const SETTINGS_TOGGLE_COMMAND = "__settings_toggle";
const SETTINGS_ADJUST_COMMAND = "__settings_adjust";
const SETTINGS_CYCLE_COMMAND = "__settings_cycle";
const SETTINGS_RESET_COMMAND = "__settings_reset";

const NO_WAIT: NonNullable<BuiltinDoc["waits"]> = { kind: "never", summary: "Does not wait." };

function parameter(name: string, optional = false): ParamSpec {
  return { name, optional, byRef: false, variadic: false };
}

function internalDoc(summary: string, behaviour: string): BuiltinDoc {
  return {
    summary,
    behaviour,
    groups: [SETTINGS_GROUP],
    waits: NO_WAIT,
    access: "internal",
  };
}

function record(vm: VmState, fields: Readonly<Record<string, Value>>): Value {
  const object = createObject(vm, null);
  for (const [key, value] of Object.entries(fields)) writeMember(object, key, value);
  return objectValue(object);
}

function arrayObject(vm: VmState, items: readonly Value[]): Value {
  const object = createObject(vm, null);
  items.forEach((item, index) => writeMember(object, String(index), item));
  writeMember(object, "length", items.length);
  return objectValue(object);
}

function toScriptValue(value: boolean | number | string | null): Value {
  if (typeof value === "boolean") return value ? 1 : 0;
  return value;
}

function scriptResult(
  vm: VmState,
  result: ReturnType<typeof evaluateSettingsAction>["result"],
): Value {
  return record(vm, {
    ok: result.ok ? 1 : 0,
    id: result.id,
    value: toScriptValue(result.value),
    displayvalue: result.displayValue,
    error: result.error === null ? null : record(vm, {
      path: result.error.path,
      message: result.error.message,
    }),
  });
}

function normalizeId(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  return resolveSettingId(raw) ?? raw;
}

function normalizeSetValue(id: unknown, raw: unknown): unknown {
  if (id === "reduceMotion" || id === "largeCursor") {
    if (raw === 1 || raw === true) return true;
    if (raw === 0 || raw === false) return false;
  }
  return raw;
}

function applyActionCommand(view: CommandView, action: Record<string, unknown>): CommandResult {
  if (view.state === undefined) return { value: null };
  const current = view.state.ui.preferences ?? createUiPreferences();
  const evaluated = evaluateSettingsAction(current, action);
  const value = scriptResult(view.state.vm, evaluated.result);
  if (!evaluated.result.ok) {
    return { value };
  }
  const effects: readonly CommandEffect[] = [
    { kind: "state-write", section: "ui", args: [{ type: "settings.apply", action: action as PlainData }] },
  ];
  return { value, effects };
}

const SETTINGS_GET: BuiltinSpec = {
  name: SETTINGS_GET_COMMAND,
  aliases: [],
  params: [parameter("self"), parameter("id")],
  doc: internalDoc(
    "Read one setting value from the shared UI preference owner.",
    "Returns the current setting value (`1`/`0` for toggles, integer for `musicVolume`, string for choices) or `null` when `id` is unknown.",
  ),
  call: (view, args) => {
    if (view.state === undefined) return { value: null };
    const rawId = args[1]?.value;
    if (typeof rawId !== "string") return { value: null };
    const current = view.state.ui.preferences ?? createUiPreferences();
    return { value: toScriptValue(readSettingValue(current, rawId)) };
  },
};

const SETTINGS_SET: BuiltinSpec = {
  name: SETTINGS_SET_COMMAND,
  aliases: [],
  params: [parameter("self"), parameter("id"), parameter("value")],
  doc: internalDoc(
    "Set one preference on the shared UI preference owner.",
    "Validates `id` and `value` atomically against the `ui` preference owner, dispatches `settings.apply`, and returns `{ ok, id, value, displayvalue, error }`.",
  ),
  call: (view, args) => {
    const id = normalizeId(args[1]?.value);
    const value = normalizeSetValue(id, args[2]?.value);
    return applyActionCommand(view, { type: "set", id, value });
  },
};

const SETTINGS_TOGGLE: BuiltinSpec = {
  name: SETTINGS_TOGGLE_COMMAND,
  aliases: [],
  params: [parameter("self"), parameter("id")],
  doc: internalDoc(
    "Toggle a boolean preference on the shared UI preference owner.",
    "Validates `id` as a toggle setting, dispatches `settings.apply`, and returns `{ ok, id, value, displayvalue, error }`.",
  ),
  call: (view, args) => {
    const id = normalizeId(args[1]?.value);
    return applyActionCommand(view, { type: "toggle", id });
  },
};

const SETTINGS_ADJUST: BuiltinSpec = {
  name: SETTINGS_ADJUST_COMMAND,
  aliases: [],
  params: [parameter("self"), parameter("id"), parameter("delta")],
  doc: internalDoc(
    "Adjust a numeric range preference by an integer delta on the shared UI preference owner.",
    "Validates `id` and `delta`, clamps to the setting's bounds, dispatches `settings.apply`, and returns `{ ok, id, value, displayvalue, error }`.",
  ),
  call: (view, args) => {
    const id = normalizeId(args[1]?.value);
    const delta = args[2]?.value;
    return applyActionCommand(view, { type: "adjust", id, delta });
  },
};

const SETTINGS_CYCLE: BuiltinSpec = {
  name: SETTINGS_CYCLE_COMMAND,
  aliases: [],
  params: [parameter("self"), parameter("id"), parameter("direction", true)],
  doc: internalDoc(
    "Cycle a preference forward or backward on the shared UI preference owner.",
    "Steps the named preference in `direction` (`1` default, or `-1`), dispatches `settings.apply`, and returns `{ ok, id, value, displayvalue, error }`.",
  ),
  call: (view, args) => {
    const id = normalizeId(args[1]?.value);
    const hasDirection = args.length >= 3 && args[2]?.value !== undefined;
    const action: Record<string, unknown> = hasDirection
      ? { type: "cycle", id, direction: args[2]?.value }
      : { type: "cycle", id };
    return applyActionCommand(view, action);
  },
};

const SETTINGS_RESET: BuiltinSpec = {
  name: SETTINGS_RESET_COMMAND,
  aliases: [],
  params: [parameter("self"), parameter("id", true)],
  doc: internalDoc(
    "Reset one or all preferences on the shared UI preference owner to defaults.",
    "Resets the named setting (or all shared preferences when `id` is omitted), dispatches `settings.apply`, and returns `{ ok, id, value, displayvalue, error }`.",
  ),
  call: (view, args) => {
    const hasId = args.length >= 2 && args[1]?.value !== undefined;
    const action: Record<string, unknown> = hasId
      ? { type: "reset", id: normalizeId(args[1]?.value) }
      : { type: "reset" };
    return applyActionCommand(view, action);
  },
};

/** The hydrated `settings` / `context.settings` object backed by `GameState.ui.preferences`. */
export const SETTINGS_HOST_TYPE: HostObjectType = {
  name: SETTINGS_HOST_TYPE_NAME,
  methods: {
    get: SETTINGS_GET_COMMAND,
    set: SETTINGS_SET_COMMAND,
    toggle: SETTINGS_TOGGLE_COMMAND,
    adjust: SETTINGS_ADJUST_COMMAND,
    cycle: SETTINGS_CYCLE_COMMAND,
    reset: SETTINGS_RESET_COMMAND,
  },
  readOnlyMembers: ["entries", "reducemotion", "musicvolume", "largecursor", "focusscale", "contrast"],
  read(context, name) {
    const preferences = context.state.ui.preferences ?? createUiPreferences();
    switch (name.toLowerCase()) {
      case "entries": {
        const model = buildSettingsModel(preferences);
        const rows = model.entries.map((entry) => record(context.vm, {
          id: entry.id,
          label: entry.label,
          kind: entry.kind,
          value: toScriptValue(entry.value),
          displayvalue: entry.displayValue,
          min: entry.min,
          max: entry.max,
          step: entry.step,
          choices: entry.choices === null ? null : arrayObject(context.vm, entry.choices),
        }));
        return arrayObject(context.vm, rows);
      }
      case "reducemotion":
        return preferences.reduceMotion ? 1 : 0;
      case "musicvolume":
        return preferences.musicVolume;
      case "largecursor":
        return preferences.largeCursor ? 1 : 0;
      case "focusscale":
        return preferences.focusScale;
      case "contrast":
        return preferences.contrast;
      default:
        return undefined;
    }
  },
  write() {
    return "read-only";
  },
  remove() {
    return "system-owned";
  },
};

export const SETTINGS_COMMANDS: readonly BuiltinSpec[] = [
  SETTINGS_GET,
  SETTINGS_SET,
  SETTINGS_TOGGLE,
  SETTINGS_ADJUST,
  SETTINGS_CYCLE,
  SETTINGS_RESET,
];

export const SETTINGS_COMMAND_NAMES = new Set<string>(
  SETTINGS_COMMANDS.map((command) => command.name),
);
