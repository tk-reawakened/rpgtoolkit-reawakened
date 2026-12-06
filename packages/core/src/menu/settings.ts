/**
 * Presentation-independent Settings model and action owner over `GameState.ui.preferences`
 * (docs/spec/engine/accessibility.md#shared-settings-surface, #1104).
 */

import type { GameState } from "../save/state.ts";
import {
  createUiPreferences,
  DEFAULT_UI_PREFERENCES,
  type UiContrast,
  type UiFocusScale,
  type UiPreferences,
} from "../save/sections/ui.ts";
import {
  readonlySection,
  validateActionFields,
  type DeepReadonly,
  type StateIssue,
} from "./model.ts";

export type SettingId = "reduceMotion" | "musicVolume" | "largeCursor" | "focusScale" | "contrast";
export type SettingValue = boolean | number | UiFocusScale | UiContrast;
export type SettingsEntryKind = "toggle" | "range" | "choice";

export type SettingsEntry = {
  readonly id: SettingId;
  readonly label: string;
  readonly kind: SettingsEntryKind;
  readonly value: SettingValue;
  readonly displayValue: string;
  readonly min: number | null;
  readonly max: number | null;
  readonly step: number | null;
  readonly choices: readonly string[] | null;
};

export type SettingsModel = {
  readonly preferences: UiPreferences;
  readonly entries: readonly SettingsEntry[];
};

export type SettingsAction =
  | { readonly type: "set"; readonly id: SettingId; readonly value: SettingValue }
  | { readonly type: "toggle"; readonly id: SettingId }
  | { readonly type: "adjust"; readonly id: SettingId; readonly delta: number }
  | { readonly type: "cycle"; readonly id: SettingId; readonly direction?: 1 | -1 }
  | { readonly type: "reset"; readonly id?: SettingId };

export type SettingsActionResult = {
  readonly ok: boolean;
  readonly id: SettingId | null;
  readonly value: SettingValue | null;
  readonly displayValue: string | null;
  readonly preferences: UiPreferences;
  readonly error: StateIssue | null;
};

export type SettingsOwnerPort = {
  read(): DeepReadonly<SettingsModel>;
  get(id: SettingId): SettingValue;
  apply(action: SettingsAction): SettingsActionResult;
  set(id: SettingId, value: SettingValue): SettingsActionResult;
  toggle(id: SettingId): SettingsActionResult;
  adjust(id: SettingId, delta: number): SettingsActionResult;
  cycle(id: SettingId, direction?: 1 | -1): SettingsActionResult;
  reset(id?: SettingId): SettingsActionResult;
};

export type SettingDefinition = {
  readonly id: SettingId;
  readonly label: string;
  readonly kind: SettingsEntryKind;
  readonly min: number | null;
  readonly max: number | null;
  readonly step: number | null;
  readonly choices: readonly string[] | null;
};

export const SETTINGS_DEFINITIONS: readonly SettingDefinition[] = Object.freeze([
  Object.freeze({
    id: "reduceMotion",
    label: "Reduce Motion",
    kind: "toggle",
    min: null,
    max: null,
    step: null,
    choices: null,
  }),
  Object.freeze({
    id: "musicVolume",
    label: "Music Volume",
    kind: "range",
    min: 0,
    max: 100,
    step: 10,
    choices: null,
  }),
  Object.freeze({
    id: "largeCursor",
    label: "Large Cursor",
    kind: "toggle",
    min: null,
    max: null,
    step: null,
    choices: null,
  }),
  Object.freeze({
    id: "focusScale",
    label: "Focus Scale",
    kind: "choice",
    min: null,
    max: null,
    step: null,
    choices: Object.freeze(["1x", "1.5x", "2x"]),
  }),
  Object.freeze({
    id: "contrast",
    label: "Contrast",
    kind: "choice",
    min: null,
    max: null,
    step: null,
    choices: Object.freeze(["default", "high"]),
  }),
]);

const DEFINITION_BY_ID = new Map<string, SettingDefinition>(
  SETTINGS_DEFINITIONS.map((definition) => [definition.id, definition]),
);

const SETTING_ID_BY_LOWER = new Map<string, SettingId>(
  SETTINGS_DEFINITIONS.map((definition) => [definition.id.toLowerCase(), definition.id]),
);

export function resolveSettingId(id: string): SettingId | null {
  return SETTING_ID_BY_LOWER.get(id.toLowerCase()) ?? null;
}

export function formatSettingValue(id: SettingId, value: SettingValue): string {
  switch (id) {
    case "reduceMotion":
    case "largeCursor":
      return value === true ? "On" : "Off";
    case "musicVolume":
      return `${String(value)}%`;
    case "focusScale":
      return String(value);
    case "contrast":
      return value === "high" ? "High" : "Default";
  }
}

export function readSettingValue(preferences: UiPreferences, id: string): SettingValue | null {
  const canonical = resolveSettingId(id);
  if (canonical === null) return null;
  return preferences[canonical];
}

export function buildSettingsModel(preferences: UiPreferences): SettingsModel {
  const snapshot: UiPreferences = { ...preferences };
  return {
    preferences: snapshot,
    entries: SETTINGS_DEFINITIONS.map((definition) => {
      const value = snapshot[definition.id];
      return {
        id: definition.id,
        label: definition.label,
        kind: definition.kind,
        value,
        displayValue: formatSettingValue(definition.id, value),
        min: definition.min,
        max: definition.max,
        step: definition.step,
        choices: definition.choices === null ? null : [...definition.choices],
      };
    }),
  };
}

function actionObject(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function refuse(
  current: UiPreferences,
  id: SettingId | null,
  path: string,
  message: string,
): { readonly next: UiPreferences; readonly result: SettingsActionResult; readonly changed: boolean } {
  return {
    next: current,
    changed: false,
    result: {
      ok: false,
      id,
      value: id === null ? null : current[id],
      displayValue: id === null ? null : formatSettingValue(id, current[id]),
      preferences: { ...current },
      error: { path, message },
    },
  };
}

function accept(
  previous: UiPreferences,
  next: UiPreferences,
  id: SettingId | null,
): { readonly next: UiPreferences; readonly result: SettingsActionResult; readonly changed: boolean } {
  const changed = (
    previous.reduceMotion !== next.reduceMotion ||
    previous.musicVolume !== next.musicVolume ||
    previous.largeCursor !== next.largeCursor ||
    previous.focusScale !== next.focusScale ||
    previous.contrast !== next.contrast
  );
  return {
    next,
    changed,
    result: {
      ok: true,
      id,
      value: id === null ? null : next[id],
      displayValue: id === null ? null : formatSettingValue(id, next[id]),
      preferences: { ...next },
      error: null,
    },
  };
}

function requireDefinition(id: unknown, current: UiPreferences): SettingDefinition | ReturnType<typeof refuse> {
  if (typeof id !== "string" || !DEFINITION_BY_ID.has(id)) {
    return refuse(current, null, "settings.action.id", "unknown setting id");
  }
  return DEFINITION_BY_ID.get(id)!;
}

function isDefinition(value: SettingDefinition | ReturnType<typeof refuse>): value is SettingDefinition {
  return "kind" in value;
}

export function evaluateSettingsAction(
  current: UiPreferences,
  action: unknown,
): { readonly next: UiPreferences; readonly result: SettingsActionResult; readonly changed: boolean } {
  const record = actionObject(action);
  if (record === null) {
    return refuse(current, null, "settings.action", "expected an action object");
  }
  switch (record.type) {
    case "set": {
      const shape = validateActionFields(record, ["type", "id", "value"], "settings.action");
      if (shape !== null) return refuse(current, null, shape.path, shape.message);
      const def = requireDefinition(record.id, current);
      if (!isDefinition(def)) return def;
      const value = record.value;
      if (def.kind === "toggle") {
        if (typeof value !== "boolean") {
          return refuse(current, def.id, "settings.action.value", `${def.id} requires a boolean`);
        }
        return accept(current, { ...current, [def.id]: value }, def.id);
      }
      if (def.kind === "range") {
        if (typeof value !== "number" || !Number.isSafeInteger(value) || value < def.min! || value > def.max!) {
          return refuse(
            current,
            def.id,
            "settings.action.value",
            `${def.id} requires an integer from ${String(def.min)} to ${String(def.max)}`,
          );
        }
        return accept(current, { ...current, [def.id]: value }, def.id);
      }
      if (typeof value !== "string" || !def.choices!.includes(value)) {
        return refuse(
          current,
          def.id,
          "settings.action.value",
          `${def.id} requires one of ${def.choices!.join(", ")}`,
        );
      }
      return accept(current, { ...current, [def.id]: value }, def.id);
    }
    case "toggle": {
      const shape = validateActionFields(record, ["type", "id"], "settings.action");
      if (shape !== null) return refuse(current, null, shape.path, shape.message);
      const def = requireDefinition(record.id, current);
      if (!isDefinition(def)) return def;
      if (def.kind !== "toggle") {
        return refuse(current, def.id, "settings.action.type", `${def.id} does not support toggle`);
      }
      return accept(current, { ...current, [def.id]: !current[def.id] }, def.id);
    }
    case "adjust": {
      const shape = validateActionFields(record, ["type", "id", "delta"], "settings.action");
      if (shape !== null) return refuse(current, null, shape.path, shape.message);
      const def = requireDefinition(record.id, current);
      if (!isDefinition(def)) return def;
      if (def.kind !== "range") {
        return refuse(current, def.id, "settings.action.type", `${def.id} does not support adjust`);
      }
      if (typeof record.delta !== "number" || !Number.isSafeInteger(record.delta)) {
        return refuse(current, def.id, "settings.action.delta", "adjust requires a safe integer delta");
      }
      const raw = (current[def.id] as number) + record.delta;
      const clamped = Math.max(def.min!, Math.min(def.max!, raw));
      return accept(current, { ...current, [def.id]: clamped }, def.id);
    }
    case "cycle": {
      const keys = Object.hasOwn(record, "direction") ? ["type", "id", "direction"] : ["type", "id"];
      const shape = validateActionFields(record, keys, "settings.action");
      if (shape !== null) return refuse(current, null, shape.path, shape.message);
      const def = requireDefinition(record.id, current);
      if (!isDefinition(def)) return def;
      const direction = record.direction === undefined ? 1 : record.direction;
      if (direction !== 1 && direction !== -1) {
        return refuse(current, def.id, "settings.action.direction", "direction must be 1 or -1");
      }
      if (def.kind === "toggle") {
        return accept(current, { ...current, [def.id]: !current[def.id] }, def.id);
      }
      if (def.kind === "range") {
        const currentValue = current[def.id] as number;
        const min = def.min!;
        const max = def.max!;
        const step = def.step!;
        const nextValue = direction === 1
          ? (currentValue >= max ? min : Math.min(max, currentValue + step))
          : (currentValue <= min ? max : Math.max(min, currentValue - step));
        return accept(current, { ...current, [def.id]: nextValue }, def.id);
      }
      const choices = def.choices!;
      const index = choices.indexOf(String(current[def.id]));
      const nextIndex = (index < 0 ? 0 : index + direction + choices.length) % choices.length;
      return accept(current, { ...current, [def.id]: choices[nextIndex]! }, def.id);
    }
    case "reset": {
      const keys = Object.hasOwn(record, "id") && record.id !== undefined ? ["type", "id"] : ["type"];
      const shape = validateActionFields(record, keys, "settings.action");
      if (shape !== null) return refuse(current, null, shape.path, shape.message);
      if (keys.length === 1) {
        return accept(current, createUiPreferences(), null);
      }
      const def = requireDefinition(record.id, current);
      if (!isDefinition(def)) return def;
      return accept(current, { ...current, [def.id]: DEFAULT_UI_PREFERENCES[def.id] }, def.id);
    }
    default:
      return refuse(current, null, "settings.action.type", "unknown settings action");
  }
}

export function createSettingsOwnerPort(
  state: Pick<GameState, "ui">,
  onMusicVolumeChange?: (volume: number) => void,
): SettingsOwnerPort {
  const currentPreferences = (): UiPreferences => {
    if (state.ui.preferences === undefined) {
      state.ui.preferences = createUiPreferences();
    }
    return state.ui.preferences;
  };
  const port: SettingsOwnerPort = {
    read: () => readonlySection(buildSettingsModel(currentPreferences())),
    get: (id) => currentPreferences()[id],
    apply(action) {
      const previous = currentPreferences();
      const evaluated = evaluateSettingsAction(previous, action);
      if (evaluated.result.ok) {
        state.ui.preferences = evaluated.next;
        if (evaluated.next.musicVolume !== previous.musicVolume) {
          onMusicVolumeChange?.(evaluated.next.musicVolume);
        }
      }
      return evaluated.result;
    },
    set: (id, value) => port.apply({ type: "set", id, value }),
    toggle: (id) => port.apply({ type: "toggle", id }),
    adjust: (id, delta) => port.apply({ type: "adjust", id, delta }),
    cycle: (id, direction) => port.apply(direction === undefined ? { type: "cycle", id } : { type: "cycle", id, direction }),
    reset: (id) => port.apply(id === undefined ? { type: "reset" } : { type: "reset", id }),
  };
  return port;
}
