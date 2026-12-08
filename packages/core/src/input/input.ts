/** Deterministic input owner for keyboard, pointer and normalized gamepad data. */
import type { InputEvent, GamepadInput, KeyInput, PointerInput } from "../ports/input.ts";
import { INPUT_SCHEMA_VERSION, type InputActionOverride, type InputBindings, type InputButton, type InputButtonSlot, type InputGameBinding, type InputGamepad, type InputKeyState, type InputSection, type RegisteredAction } from "../save/sections/input.ts";
import type { MainFileInputSettings } from "../formats/main-file/model.ts";

import type { MainFileMovementSettings } from "./movement-settings.ts";
import { canon } from "../canon/canon.ts";
import type { PlainData } from "../ports/plain-data.ts";
export type InputKey = InputKeyState;
export type InputAction = string;
export type InputView = InputSection;
export type InputConfig = {
  readonly bindings?: InputBindings;
  readonly allowDiagonals?: boolean;
  readonly buttons?: readonly InputButton[];
  readonly playerId?: string | null;
  readonly pathMode?: 1 | 2 | 3;
  readonly pointerPlane?: { readonly width: number; readonly height: number };
};

const ENGINE_ACTIONS = new Set(["up", "down", "left", "right", "confirm", "cancel", "menu"]);
const ENGINE_DEFAULT_CONTROLS: Readonly<Record<string, readonly string[]>> = {
  up: ["key:ArrowUp", "pad:12", "pad:axis1-"],
  down: ["key:ArrowDown", "pad:13", "pad:axis1+"],
  left: ["key:ArrowLeft", "pad:14", "pad:axis0-"],
  right: ["key:ArrowRight", "pad:15", "pad:axis0+"],
  confirm: ["key:Enter", "key:Space", "pad:0"],
  cancel: ["key:Escape", "pad:1"],
  menu: ["key:Enter", "pad:9"],
};
const CONTROL_ID_RE = /^(?:key:[A-Za-z][A-Za-z0-9]*|pad:(?:[0-9]|1[0-6])|pad:axis[01][+-])$/;
const ENGINE_PAD_ACTIONS: Readonly<Record<number, string>> = {
  0: "confirm", 1: "cancel", 9: "menu", 12: "up", 13: "down", 14: "left", 15: "right",
  17: "left", 18: "right", 19: "up", 20: "down",
};
const ENGINE_PAD_MASKS: Readonly<Record<string, number>> = {
  confirm: 1 << 0, cancel: 1 << 1, menu: 1 << 9,
  up: (1 << 12) | (1 << 19), down: (1 << 13) | (1 << 20),
  left: (1 << 14) | (1 << 17), right: (1 << 15) | (1 << 18),
};
const LEGACY_ACTION_ALIASES: Readonly<Record<string, string>> = { ENTER: "menu", ESC: "cancel", " ": "confirm", SPACE: "confirm" };
const DEFAULT_KEY_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  ArrowUp: ["up"], ArrowDown: ["down"], ArrowLeft: ["left"], ArrowRight: ["right"],
  Enter: ["confirm", "menu"], Space: ["confirm"], Escape: ["cancel"],
};
// Game configuration is derived from the active main file. Only held state and press order are saved.
const movementSettings = new WeakMap<InputSection, MainFileMovementSettings>();
const CARDINAL_DIRECTIONS = ["up", "down", "left", "right"] as const;
const MOVEMENT_ORDER = [...CARDINAL_DIRECTIONS, "southeast", "southwest", "northwest", "northeast"] as const;
const DIRECTION_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  right: ["right"], southeast: ["down", "right"], down: ["down"], southwest: ["down", "left"],
  left: ["left"], northwest: ["up", "left"], up: ["up"], northeast: ["up", "right"],
};

export function configureMainFileMovement(state: InputSection, settings: MainFileMovementSettings): void {
  movementSettings.set(state, settings);
  if (!settings.controllerEnabled) {
    const pads = state.gamepads;
    state.gamepads = {};
    state.pendingGamepads = [];
    for (const pad of Object.values(pads)) updatePadActions(state, pad.mask, 0, false, "gamepad");
  }
  updateMovementOrder(state);
}

export function movementAllowsPointer(state: InputSection): boolean {
  return movementSettings.get(state)?.pointerEnabled ?? true;
}

export function movementAllowsDiagonals(state: InputSection): boolean {
  return movementSettings.get(state)?.diagonalsEnabled ?? state.allowDiagonals;
}

export function movementDirections(state: InputSection): ReadonlySet<string> {
  const settings = movementSettings.get(state);
  const held = new Set<string>();
  if (settings === undefined) {
    for (const action of CARDINAL_DIRECTIONS) if (state.actions[action] === true) held.add(action);
    return held;
  }
  for (const action of CARDINAL_DIRECTIONS) {
    const keyboard = settings.keyboardEnabled && Object.keys(state.keyboardActionSources[action] ?? {}).some((control) => {
      const code = control.slice(4);
      return state.controlActions[control]?.includes(action) === true
        || (state.bindings.keys[code] === action && !(DEFAULT_KEY_ACTIONS[code] ?? []).includes(action));
    });
    if (keyboard || actionHeldFromPads(state, action) || Object.keys(state.semanticActionSources[action] ?? {}).length > 0) held.add(action);
  }
  if (settings.keyboardEnabled) {
    for (const [code, directions] of settings.keys) {
      if (state.held[code] === true) for (const direction of directions) held.add(direction);
    }
  }
  return held;
}

function updateMovementOrder(state: InputSection): void {
  if (!movementSettings.has(state)) return;
  const held = movementDirections(state);
  const order = state.directionOrder.filter((direction) => held.has(direction));
  // One record can introduce several directions. Apply the engine action order, then the dedicated diagonal slots.
  for (const direction of MOVEMENT_ORDER) {
    if (held.has(direction) && !order.includes(direction)) order.push(direction);
  }
  state.directionOrder = order;
}

/** Report all shared controls without altering ACT-4 dispatch. */
export function movementBindingCollisions(state: InputSection): { code: string; actions: string[] }[] {
  const settings = movementSettings.get(state);
  if (settings === undefined) return [];
  const collisions: { code: string; actions: string[] }[] = [];
  for (const [code, directions] of settings.keys) {
    const legacyActions = directions.flatMap((direction) => DIRECTION_ACTIONS[direction] ?? []);
    const mapped = state.bindings.keys[code];
    const other = [
      ...(DEFAULT_KEY_ACTIONS[code] ?? []),
      ...(state.controlActions[`key:${code}`] ?? []),
      ...(mapped === undefined ? [] : [LEGACY_ACTION_ALIASES[mapped] ?? mapped]),
    ].filter((action) => Object.hasOwn(state.actionRegistry, action) && !legacyActions.includes(action));
    if (directions.length > 1 || other.length > 0) collisions.push({ code, actions: [...new Set([...directions, ...other])] });
  }
  return collisions;
}

const DIRECTIONS: Readonly<Record<string, true>> = { up: true, down: true, left: true, right: true };

// Reverse index for physical keyboard claims. It is derived from saved action→source
// claims and deliberately stays out of canonical state; ordinary key-up dispatch reads
// only the actions claimed by that one control, never every action held in the game.
const keyboardClaimsByControl = new WeakMap<InputSection, Map<string, Set<string>>>();

const PHYSICAL_KEY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  Equal: ["=", "+"],
  Minus: ["-", "_"],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  Backquote: ["`", "~"],
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
  Digit0: ["0", ")"],
  Digit1: ["1", "!"],
  Digit2: ["2", "@"],
  Digit3: ["3", "#"],
  Digit4: ["4", "$"],
  Digit5: ["5", "%"],
  Digit6: ["6", "^"],
  Digit7: ["7", "&"],
  Digit8: ["8", "*"],
  Digit9: ["9", "("],
  Numpad0: ["0"],
  Numpad1: ["1"],
  Numpad2: ["2"],
  Numpad3: ["3"],
  Numpad4: ["4"],
  Numpad5: ["5"],
  Numpad6: ["6"],
  Numpad7: ["7"],
  Numpad8: ["8"],
  Numpad9: ["9"],
  NumpadAdd: ["+"],
  NumpadSubtract: ["-"],
  NumpadMultiply: ["*"],
  NumpadDivide: ["/"],
  NumpadDecimal: [".", ","],
  NumpadEqual: ["="],
  Space: [" ", "SPACE"],
  Enter: ["ENTER"],
  Escape: ["ESC", "ESCAPE"],
  ArrowUp: ["UP"],
  ArrowDown: ["DOWN"],
  ArrowLeft: ["LEFT"],
  ArrowRight: ["RIGHT"],
};

function isPhysicalKeyboardCode(code: string): boolean {
  return /^Key[A-Z]$/.test(code)
    || /^(?:Digit|Numpad)[0-9]$/.test(code)
    || /^(?:Arrow(?:Up|Down|Left|Right)|Enter|Escape|Space|Tab|Backspace|Delete|Insert|Home|End|PageUp|PageDown|CapsLock|NumLock|ScrollLock|Pause|ContextMenu|PrintScreen|(?:Shift|Control|Alt|Meta)(?:Left|Right)|F(?:[1-9]|1[0-2])|Numpad(?:Add|Subtract|Multiply|Divide|Decimal|Enter|Equal|Comma|ParenLeft|ParenRight|Backspace)|Intl(?:Backslash|Ro|Yen)|Lang[1-5]|Equal|Minus|BracketLeft|BracketRight|Backquote|Semicolon|Quote|Comma|Period|Slash|Backslash)$/.test(code);
}

function aliasesForPhysicalCode(code: string, bindings?: Record<string, string>): readonly string[] {
  const aliases: string[] = [code];
  if (/^Key[A-Z]$/.test(code)) {
    const ch = code.slice(3);
    aliases.push(ch, ch.toLowerCase());
  } else if (Object.hasOwn(PHYSICAL_KEY_ALIASES, code)) {
    aliases.push(...PHYSICAL_KEY_ALIASES[code]!);
  }
  if (bindings !== undefined && typeof bindings[code] === "string") {
    aliases.push(bindings[code]!);
  }
  return aliases;
}

type HeldClaimsIndex = {
  readonly byControl: Map<string, Set<string>>;
  readonly byName: Map<string, Set<string>>;
};

const keyboardHeldClaims = new WeakMap<InputSection, HeldClaimsIndex>();

export function rebuildKeyboardKeyClaimIndex(state: InputSection): void {
  const byControl = new Map<string, Set<string>>();
  const byName = new Map<string, Set<string>>();

  const addClaim = (control: string, name: string) => {
    let names = byControl.get(control);
    if (names === undefined) byControl.set(control, names = new Set());
    names.add(name);

    let controls = byName.get(name);
    if (controls === undefined) byName.set(name, controls = new Set());
    controls.add(control);
  };

  const heldEntries = Object.keys(state.held).filter((key) => state.held[key] === true);
  const physicalCodes = heldEntries.filter(isPhysicalKeyboardCode);

  for (const code of physicalCodes) {
    addClaim(code, code);
    const aliases = aliasesForPhysicalCode(code, state.bindings?.keys);
    for (const alias of aliases) {
      if (state.held[alias] === true) {
        addClaim(code, alias);
      }
    }
  }

  for (const name of heldEntries) {
    if (!byName.has(name) || byName.get(name)!.size === 0) {
      if (physicalCodes.length === 1) {
        addClaim(physicalCodes[0]!, name);
      } else {
        addClaim(name, name);
      }
    }
  }

  keyboardHeldClaims.set(state, { byControl, byName });
}

function keyboardHeldClaimsIndex(state: InputSection): HeldClaimsIndex {
  let index = keyboardHeldClaims.get(state);
  if (index === undefined) {
    rebuildKeyboardKeyClaimIndex(state);
    index = keyboardHeldClaims.get(state)!;
  }
  return index;
}

function updateHeldClaims(state: InputSection, control: string, name: string, down: boolean): void {
  const index = keyboardHeldClaimsIndex(state);
  if (down) {
    let names = index.byControl.get(control);
    if (names === undefined) index.byControl.set(control, names = new Set());
    names.add(name);
    names.add(control);

    let controlsForName = index.byName.get(name);
    if (controlsForName === undefined) index.byName.set(name, controlsForName = new Set());
    controlsForName.add(control);

    let controlsForCode = index.byName.get(control);
    if (controlsForCode === undefined) index.byName.set(control, controlsForCode = new Set());
    controlsForCode.add(control);

    state.held[name] = true;
    if (control !== name) state.held[control] = true;
    return;
  }

  const claimed = new Set<string>(index.byControl.get(control) ?? []);
  claimed.add(name);
  claimed.add(control);
  index.byControl.delete(control);

  for (const claimedName of claimed) {
    const controls = index.byName.get(claimedName);
    if (controls !== undefined) {
      controls.delete(control);
      if (controls.size === 0) {
        index.byName.delete(claimedName);
        state.held[claimedName] = false;
      }
    } else {
      state.held[claimedName] = false;
    }
  }
}

/** Rebuild the derived per-control claim index after a snapshot restore. */
export function rebuildKeyboardActionClaimIndex(state: InputSection): void {
  const byControl = new Map<string, Set<string>>();
  for (const [action, sources] of Object.entries(state.keyboardActionSources)) {
    for (const [control, held] of Object.entries(sources)) {
      if (held !== true) continue;
      let actions = byControl.get(control);
      if (actions === undefined) byControl.set(control, actions = new Set());
      actions.add(action);
    }
  }
  keyboardClaimsByControl.set(state, byControl);
  rebuildKeyboardKeyClaimIndex(state);
}

function keyboardClaimIndex(state: InputSection): Map<string, Set<string>> {
  let byControl = keyboardClaimsByControl.get(state);
  if (byControl === undefined) {
    rebuildKeyboardActionClaimIndex(state);
    byControl = keyboardClaimsByControl.get(state)!;
  }
  return byControl;
}

function updateKeyboardClaimIndex(state: InputSection, action: string, control: string, down: boolean): void {
  const byControl = keyboardClaimIndex(state);
  if (down) {
    let actions = byControl.get(control);
    if (actions === undefined) byControl.set(control, actions = new Set());
    actions.add(action);
    return;
  }
  const actions = byControl.get(control);
  actions?.delete(action);
  if (actions?.size === 0) byControl.delete(control);
}

export function createInputSection(config: InputConfig = {}): InputSection {
  const state: InputSection = {
    version: INPUT_SCHEMA_VERSION,
    nextSeq: 1,
    keys: [],
    pendingKeySequences: [],
    held: {},
    pointer: { x: 0, y: 0, buttons: 0, downs: 0, ups: 0, downX: 0, downY: 0, button: 0 },
    focused: true,
    buttons: [],
    pressedButtonSlot: null,
    bindings: { keys: {} },
    allowDiagonals: config.allowDiagonals ?? false,
    camera: { x: 0, y: 0 },
    playerId: config.playerId ?? null,
    pathMode: config.pathMode ?? 1,
    gamepads: {},
    keyboardActions: {},
    actions: {},
    registeredActions: [],
    actionRegistry: Object.fromEntries([...ENGINE_ACTIONS].map((action) => [action, true])),
    actionOrder: Object.fromEntries([...ENGINE_ACTIONS].map((action, index) => [action, index])),
    controlActions: {},
    actionPadMasks: {},
    keyboardActionSources: {},
    semanticActionSources: {},
    directionOrder: [],
    modalActions: [],
    pendingActions: [],
    pendingClicks: [],
    pointerMovementSuppressed: false,
    primaryPointerSuppressedUntilRelease: false,
    pointerPlane: config.pointerPlane === undefined ? null : { ...config.pointerPlane },
    nextPointerGestureId: 1,
    pointerGestureId: null,
    pendingPointerUps: [],
    pendingGamepads: [],
  };
  configureInput(state, config);
  rebuildKeyboardActionClaimIndex(state);
  return state;
}

export function configureInput(state: InputSection, config: InputConfig): void {
  if (config.bindings !== undefined) state.bindings = { keys: { ...config.bindings.keys } };
  if (config.allowDiagonals !== undefined) state.allowDiagonals = config.allowDiagonals;
  if (config.buttons !== undefined) {
    state.buttons = config.buttons.map((button) => ({ ...button }));
    if (state.pressedButtonSlot !== null) {
      const slot = slotAt(state, state.pointer.x, state.pointer.y);
      if (slot?.id !== state.pressedButtonSlot || !slot.enabled) state.pressedButtonSlot = null;
    }
  }
  if (config.playerId !== undefined) state.playerId = config.playerId;
  if (config.pathMode !== undefined) state.pathMode = config.pathMode;
  if (config.pointerPlane !== undefined) state.pointerPlane = { ...config.pointerPlane };
}
/** Set whether an active semantic surface owns the current pointer gesture. */
export function setPointerMovementSuppressed(state: InputSection, suppressed: boolean): void {
  state.pointerMovementSuppressed = suppressed;
  if (suppressed) {
    state.pendingClicks = [];
    state.pendingPointerUps = [];
  }
}

export function inputView(state: InputSection): InputView {
  return state;
}


const GAME_ACTION_NAME = /^game\.[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)*$/;

/** Validate canonical `ControlId` syntax (`key:<code>`, `pad:<0..16>`, `pad:axis<0|1><+|->`). */
export function isValidControlId(control: string): boolean {
  return CONTROL_ID_RE.test(control);
}

function padBitForControl(control: string): number | null {
  if (!control.startsWith("pad:")) return null;
  if (control === "pad:axis0-") return 17;
  if (control === "pad:axis0+") return 18;
  if (control === "pad:axis1-") return 19;
  if (control === "pad:axis1+") return 20;
  const bit = Number(control.slice(4));
  return Number.isInteger(bit) && bit >= 0 && bit <= 16 ? bit : null;
}

function gameDefaultControls(state: InputSection, action: string): readonly string[] {
  const mainBinding = state.gameBindings?.[action];
  if (mainBinding !== undefined) return mainBinding.controls;
  if (ENGINE_ACTIONS.has(action)) return ENGINE_DEFAULT_CONTROLS[action] ?? [];
  const registered = state.registeredActions.find((entry) => entry.name === action);
  return registered?.controls ?? [];
}

/** Whether an action is locked by TRKINP or its RegisteredAction definition. */
export function isActionLocked(state: InputSection, action: string): boolean {
  if (state.gameBindings?.[action]?.locked === true) return true;
  const registered = state.registeredActions.find((entry) => entry.name === action);
  return registered?.locked === true;
}

/** Effective controls in binding order: `(game controls − removed) + added`, deduplicated (ACT-3). */
export function effectiveActionControls(state: InputSection, action: string): string[] {
  if (!Object.hasOwn(state.actionRegistry, action)) return [];
  const defaults = gameDefaultControls(state, action);
  const override = state.playerOverrides?.[action];
  const removed = new Set(override?.removed ?? []);
  const added = override?.added ?? [];
  const effective: string[] = [];
  for (const control of defaults) {
    if (!removed.has(control) && !effective.includes(control)) effective.push(control);
  }
  for (const control of added) {
    if (!effective.includes(control)) effective.push(control);
  }
  return effective;
}

function hasCustomBinding(state: InputSection, action: string): boolean {
  return state.gameBindings?.[action] !== undefined || state.playerOverrides?.[action] !== undefined;
}

/** Rebuild `controlActions` and `actionPadMasks` from effective bindings while leaving default engine actions sparse. */
export function rebuildEffectiveBindings(state: InputSection): void {
  const controlActions: { [control: string]: string[] } = {};
  const actionPadMasks: { [action: string]: number } = {};
  const indexed = new Set<string>();
  const indexAction = (action: string, controls: readonly string[]) => {
    if (indexed.has(action)) return;
    indexed.add(action);
    for (const control of controls) {
      if (!isValidControlId(control)) continue;
      const list = controlActions[control] ?? (controlActions[control] = []);
      if (!list.includes(action)) list.push(action);
      const bit = padBitForControl(control);
      if (bit !== null) actionPadMasks[action] = (actionPadMasks[action] ?? 0) | (1 << bit);
    }
  };
  if (state.gameBindings !== undefined) {
    for (const action of Object.keys(state.gameBindings)) {
      if (Object.hasOwn(state.actionRegistry, action)) indexAction(action, effectiveActionControls(state, action));
    }
  }
  if (state.playerOverrides !== undefined) {
    for (const action of Object.keys(state.playerOverrides)) {
      if (Object.hasOwn(state.actionRegistry, action) && ENGINE_ACTIONS.has(action)) {
        indexAction(action, effectiveActionControls(state, action));
      }
    }
  }
  for (const action of state.registeredActions) {
    if (Object.hasOwn(state.actionRegistry, action.name)) indexAction(action.name, effectiveActionControls(state, action.name));
  }
  state.controlActions = controlActions;
  state.actionPadMasks = actionPadMasks;
}

/** Apply `TRKINP` main-file action bindings onto `state` (omitting `gameBindings` when absent). */
export function applyMainFileInputBindings(state: InputSection, settings: MainFileInputSettings | null): void {
  if (settings === null) {
    delete state.gameBindings;
    rebuildEffectiveBindings(state);
    return;
  }
  const bindings: { [action: string]: InputGameBinding } = {};
  for (const [action, entry] of Object.entries(settings.actions)) {
    bindings[action] = {
      controls: entry.controls.filter(isValidControlId),
      locked: entry.locked,
    };
  }
  state.gameBindings = bindings;
  rebuildEffectiveBindings(state);
}

function mappedAction(state: InputSection, event: KeyInput): string | undefined {
  return state.bindings.keys[event.code] ?? state.bindings.keys[event.name];
}

function cloneActionDefinition(action: RegisteredAction): RegisteredAction | null {
  if (typeof action.name !== "string" || !GAME_ACTION_NAME.test(action.name) || typeof action.label !== "string" || action.label.trim().length === 0
    || (action.icon !== null && typeof action.icon !== "string")
    || (action.group !== null && typeof action.group !== "string")
    || !Array.isArray(action.controls) || !action.controls.every((control) => typeof control === "string" && isValidControlId(control))
    || typeof action.locked !== "boolean" || typeof action.hidden !== "boolean") return null;
  try {
    return JSON.parse(canon(action as unknown as PlainData)) as RegisteredAction;
  } catch {
    return null;
  }
}

/** Register an action definition and index its canonical controls for constant-time event resolution. */
export function registerGameAction(state: InputSection, action: RegisteredAction): boolean {
  if (Object.hasOwn(state.actionRegistry, action.name)) return false;
  const definition = cloneActionDefinition(action);
  if (definition === null) return false;
  state.registeredActions.push(definition);
  state.actionOrder[action.name] = ENGINE_ACTIONS.size + state.registeredActions.length - 1;
  state.actionRegistry[action.name] = true;
  rebuildEffectiveBindings(state);
  return true;
}

/**
 * Register a new `game.*` action or update an existing action's metadata (`registerAction` built-in; ACT-2).
 * Repeated registration updates metadata/defaults without changing `locked` (refused if `locked` differs).
 */
export function upsertGameAction(state: InputSection, action: RegisteredAction): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const definition = cloneActionDefinition(action);
  if (definition === null) return { ok: false, reason: "registerAction: invalid action name or definition" };
  const existingIndex = state.registeredActions.findIndex((entry) => entry.name === definition.name);
  if (existingIndex < 0) {
    if (Object.hasOwn(state.actionRegistry, definition.name)) {
      return { ok: false, reason: `registerAction: "${definition.name}" is already reserved` };
    }
    state.registeredActions.push(definition);
    state.actionOrder[definition.name] = ENGINE_ACTIONS.size + state.registeredActions.length - 1;
    state.actionRegistry[definition.name] = true;
    rebuildEffectiveBindings(state);
    return { ok: true };
  }
  const existing = state.registeredActions[existingIndex]!;
  if (definition.locked !== existing.locked) {
    return { ok: false, reason: `registerAction: cannot change locked flag on "${definition.name}"` };
  }
  state.registeredActions[existingIndex] = definition;
  rebuildEffectiveBindings(state);
  return { ok: true };
}

function setPlayerOverride(state: InputSection, action: string, override: InputActionOverride): void {
  if (override.added.length === 0 && override.removed.length === 0) {
    if (state.playerOverrides !== undefined) {
      delete state.playerOverrides[action];
      if (Object.keys(state.playerOverrides).length === 0) delete state.playerOverrides;
    }
    return;
  }
  const map = state.playerOverrides ?? (state.playerOverrides = {});
  map[action] = override;
}

/**
 * Add player-override controls to `action` without deleting game defaults (ACT-6 rule 3).
 * Refuses unknown/locked actions, invalid control IDs, or duplicates within the engine set.
 */
export function rebindActionControls(
  state: InputSection,
  action: string,
  controls: readonly string[],
  mutate = true,
): { readonly ok: boolean; readonly unknownAction?: boolean } {
  if (!Object.hasOwn(state.actionRegistry, action)) return { ok: false, unknownAction: true };
  if (isActionLocked(state, action)) return { ok: false };
  if (controls.length === 0 || !controls.every(isValidControlId)) return { ok: false };
  if (ENGINE_ACTIONS.has(action)) {
    for (const control of controls) {
      for (const candidate of ENGINE_ACTIONS) {
        if (candidate === action) continue;
        if (effectiveActionControls(state, candidate).includes(control)) return { ok: false };
      }
    }
  }
  if (!mutate) return { ok: true };
  const defaults = gameDefaultControls(state, action);
  const current = state.playerOverrides?.[action];
  const added = [...(current?.added ?? [])];
  let removed = [...(current?.removed ?? [])];
  for (const control of controls) {
    removed = removed.filter((entry) => entry !== control);
    if (!defaults.includes(control) && !added.includes(control)) added.push(control);
  }
  setPlayerOverride(state, action, { added, removed });
  rebuildEffectiveBindings(state);
  return { ok: true };
}

/**
 * Remove one effective control from `action` (ACT-6 rule 3).
 * Refuses unknown/locked actions, invalid control IDs, or controls not currently bound to `action`.
 */
export function unbindActionControl(
  state: InputSection,
  action: string,
  control: string,
  mutate = true,
): { readonly ok: boolean; readonly unknownAction?: boolean } {
  if (!Object.hasOwn(state.actionRegistry, action)) return { ok: false, unknownAction: true };
  if (isActionLocked(state, action)) return { ok: false };
  if (!isValidControlId(control)) return { ok: false };
  if (!effectiveActionControls(state, action).includes(control)) return { ok: false };
  if (!mutate) return { ok: true };
  const defaults = gameDefaultControls(state, action);
  const current = state.playerOverrides?.[action];
  const added = (current?.added ?? []).filter((entry) => entry !== control);
  const removed = [...(current?.removed ?? [])];
  if (defaults.includes(control) && !removed.includes(control)) removed.push(control);
  setPlayerOverride(state, action, { added, removed });
  rebuildEffectiveBindings(state);
  return { ok: true };
}

/** Discard all player overrides and return to game defaults (ACT-6 rule 6). */
export function resetPlayerBindings(state: InputSection): void {
  delete state.playerOverrides;
  rebuildEffectiveBindings(state);
}

/** Return a fresh membership set while preserving registration order in the owning section. */
export function registeredActionNames(state: InputSection): ReadonlySet<string> {
  return new Set(Object.keys(state.actionRegistry));
}

/** Apply a source-scoped semantic edge and emit compatibility behavior only on an aggregate press edge. */
export function applySemanticActionEdge(
  state: InputSection,
  action: string,
  down: boolean,
  source: string,
  registeredActions?: ReadonlySet<string>,
  target?: string,
): boolean {
  const registered = Object.hasOwn(state.actionRegistry, action) &&
    (registeredActions === undefined || registeredActions.has(action));
  if (!registered || source.length === 0) return false;
  let claims = state.semanticActionSources[action];
  const priorClaim = claims !== undefined && Object.hasOwn(claims, source) && claims[source] === true;
  if (priorClaim === down) return true;
  if (claims === undefined) claims = state.semanticActionSources[action] = {};
  const wasHeld = state.actions[action] === true;
  if (down) Object.defineProperty(claims, source, { value: true, enumerable: true, configurable: true, writable: true });
  else {
    delete claims[source];
    if (Object.keys(claims).length === 0) delete state.semanticActionSources[action];
  }
  const isHeld = Object.keys(claims).length > 0 || state.keyboardActions[action] === true || actionHeldFromPads(state, action);
  state.actions[action] = isHeld;
  updateMovementOrder(state);
  if (isHeld !== wasHeld) {
    setDirectionOrder(state, action, isHeld);
    if (isHeld) {
      appendKey(state, action, source, null, action, [action], target ?? null);
      state.pendingActions.push(action);
    }
  }
  return true;
}


function appendKey(
  state: InputSection,
  name: string,
  code: string,
  char: string | null,
  action: string | null,
  resolvedActions: readonly string[],
  target: string | null = null,
  pendingKeySequence = true,
): void {
  const seq = state.nextSeq;
  state.nextSeq += 1;
  state.keys.push({ seq, name, code, char, action, resolvedActions: [...resolvedActions], ...(target === null ? {} : { target }) });
  if (pendingKeySequence) state.pendingKeySequences.push(seq);
}

function boundActions(state: InputSection): Set<string> {
  return new Set(Object.values(state.bindings.keys));
}

function controlForPadBit(bit: number): string {
  if (bit < 17) return `pad:${bit}`;
  return bit === 17 ? "pad:axis0-" : bit === 18 ? "pad:axis0+" : bit === 19 ? "pad:axis1-" : "pad:axis1+";
}

function maskForGamepad(event: Pick<GamepadInput, "axes" | "buttons">): number {
  let mask = event.buttons & 0x1ffff;
  if (Math.abs(event.axes.x) >= 250) mask |= 1 << (event.axes.x < 0 ? 17 : 18);
  if (Math.abs(event.axes.y) >= 250) mask |= 1 << (event.axes.y < 0 ? 19 : 20);
  return mask;
}
function actionHeldFromPads(state: InputSection, action: string): boolean {
  const mask = hasCustomBinding(state, action)
    ? (state.actionPadMasks[action] ?? 0)
    : (state.actionPadMasks[action] ?? ENGINE_PAD_MASKS[action] ?? 0);
  if (mask === 0) return false;
  for (const pad of Object.values(state.gamepads)) if (pad.connected && (pad.mask & mask) !== 0) return true;
  return false;
}

function setDirectionOrder(state: InputSection, action: string, pressed: boolean): void {
  if (DIRECTIONS[action] !== true || movementSettings.has(state)) return;
  if (pressed) state.directionOrder = [...state.directionOrder.filter((value) => value !== action), action];
  else state.directionOrder = state.directionOrder.filter((value) => value !== action);
}

function updateAction(
  state: InputSection,
  action: string,
  emitEdge: boolean,
  code: string,
  onTransition?: (action: string, down: boolean, firstSeq: number) => void,
): void {
  if (!Object.hasOwn(state.actionRegistry, action)) return;
  const previous = state.actions[action] === true;
  const current = Object.keys(state.keyboardActionSources[action] ?? {}).length > 0
    || actionHeldFromPads(state, action)
    || Object.keys(state.semanticActionSources[action] ?? {}).length > 0;
  state.keyboardActions[action] = Object.keys(state.keyboardActionSources[action] ?? {}).length > 0;
  if (current === previous) return;
  const firstSeq = state.nextSeq;
  state.actions[action] = current;
  setDirectionOrder(state, action, current);
  if (current) {
    if (emitEdge) appendKey(state, action, code, null, action, [action]);
    state.pendingActions.push(action);
  }
  onTransition?.(action, current, firstSeq);
}
function updateAllActions(
  state: InputSection,
  emitEdges: boolean,
  code: string,
  onTransition?: (action: string, down: boolean, firstSeq: number) => void,
): void {
  const actions = new Set<string>([
    ...Object.keys(state.keyboardActionSources),
    ...Object.keys(state.semanticActionSources),
  ]);
  for (const action of ENGINE_ACTIONS) if (actionHeldFromPads(state, action)) actions.add(action);
  for (let bit = 0; bit < 21; bit++) {
    if (Object.values(state.gamepads).some((pad) => pad.connected && (pad.mask & (1 << bit)) !== 0)) {
      for (const action of state.controlActions[controlForPadBit(bit)] ?? []) actions.add(action);
    }
  }
  for (const action of actions) updateAction(state, action, emitEdges, code, onTransition);
}
function updatePadActions(
  state: InputSection,
  previousMask: number,
  currentMask: number,
  emitEdges: boolean,
  code: string,
  onTransition?: (action: string, down: boolean, firstSeq: number) => void,
): void {
  const processed = new Set<string>();
  for (let bit = 0; bit < 21; bit++) {
    if (((previousMask ^ currentMask) & (1 << bit)) === 0) continue;
    const defaultAction = ENGINE_PAD_ACTIONS[bit];
    const actions = [
      defaultAction !== undefined && !hasCustomBinding(state, defaultAction) ? defaultAction : undefined,
      ...(state.controlActions[controlForPadBit(bit)] ?? []),
    ];
    for (const action of actions) {
      if (action === undefined || processed.has(action)) continue;
      processed.add(action);
      updateAction(state, action, emitEdges, code, onTransition);
    }
  }
}

/** E-110: Enter, Escape and the arrows are ENTER, ESC, LEFT...; a letter key is its capital letter; any other key keeps the name the host sent. */
function legacyKeyName(event: KeyInput): string {
  if (event.code === "Enter" || event.code === "Escape" || event.code.startsWith("Arrow")) return PHYSICAL_KEY_ALIASES[event.code]?.[0] ?? event.name;
  if (event.code === "Space") return " ";
  // A letter is the capital of the character typed, so a non-QWERTY layout names the key by its label (E-110: key names).
  if (event.char !== null && /^[A-Za-z]$/.test(event.char)) return event.char.toUpperCase();
  return /^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : event.name;
}

function applyKey(state: InputSection, event: KeyInput, onUnknownAction?: (action: string) => void, onActionTransition?: (action: string, down: boolean, firstSeq: number) => void): void {
  const physicalControl = event.code.length > 0 ? event.code : event.name;
  const priorRaw = state.held[physicalControl] === true;
  if (event.down && event.repeat === true && !priorRaw) return;
  updateHeldClaims(state, physicalControl, event.name, event.down);
  const control = `key:${event.code}`;
  const configured = mappedAction(state, event);
  const defaultActions = (DEFAULT_KEY_ACTIONS[event.code] ?? []).filter((action) => !hasCustomBinding(state, action));
  const mappedCandidate = configured === undefined ? undefined : LEGACY_ACTION_ALIASES[configured] ?? configured;
  const mapped = mappedCandidate !== undefined && !hasCustomBinding(state, mappedCandidate) ? mappedCandidate : undefined;
  const bound = state.controlActions[control] ?? [];
  const settings = movementSettings.get(state);
  const movement = settings?.keys.get(event.code) ?? [];
  const candidates = [...defaultActions, ...bound, ...movement.flatMap((direction) => DIRECTION_ACTIONS[direction] ?? []),
    ...(mapped === undefined ? [] : [mapped])];
  const gameSet = new Set<string>();
  for (const action of [...bound, ...(mapped === undefined ? [] : [mapped])]) {
    if (ENGINE_ACTIONS.has(action) || gameSet.has(action)) continue;
    gameSet.add(action);
  }
  const unknown = [...gameSet].filter((action) => action.startsWith("game.") && !Object.hasOwn(state.actionRegistry, action));
  for (const action of unknown) onUnknownAction?.(action);
  const heldClaims = event.down ? [] : [...(keyboardClaimIndex(state).get(control) ?? [])];
  const ordered = [
    ...[...ENGINE_ACTIONS].filter((action) => candidates.includes(action) || heldClaims.includes(action)),
    ...[...new Set([
      ...[...gameSet].filter((action) => Object.hasOwn(state.actionRegistry, action)),
      ...heldClaims.filter((action) => !ENGINE_ACTIONS.has(action)),
    ])].sort((a, b) => state.actionOrder[a]! - state.actionOrder[b]!),
  ];
  if (event.down) {
    // E-110: the script-facing name is the legacy key name, never the bound action's name (#1091).
    const name = legacyKeyName(event);
    appendKey(state, name, event.code, event.char, configured ?? null, ordered, null, !event.repeat && !priorRaw);
  }
  if (event.down && event.repeat === true) return;
  if (event.down && priorRaw) return;
  for (const action of ordered) {
    let sources = state.keyboardActionSources[action];
    if (sources === undefined) sources = state.keyboardActionSources[action] = {};
    if (event.down) {
      Object.defineProperty(sources, control, { value: true, enumerable: true, configurable: true, writable: true });
      updateKeyboardClaimIndex(state, action, control, true);
    } else {
      delete sources[control];
      delete sources["legacy.keyboard"];
      updateKeyboardClaimIndex(state, action, control, false);
    }
    updateAction(state, action, false, event.code, onActionTransition);
  }
  updateMovementOrder(state);
}

/**
 * Focus loss releases every held keyboard key (docs/spec/engine/display-input-audio.md#reawakened-held-direction-movement
 * rule 4; issue #1120). A host delivers a key-up only to the focused window, so a key released while
 * unfocused is never reported. Each held key takes exactly the state change its key-up would make — the raw
 * flag, the keyboard half of its action, the action and the direction order — and queues no press edge.
 * Actions a connected gamepad holds stay held: that is device state and follows the device's own records.
 * The held mouse buttons are released the same way (issue #1169): the button-up is likewise never reported to an
 * unfocused window, and a stale held button would otherwise walk the player towards the cursor after refocus.
 */
function releaseHeld(state: InputSection): void {
  for (const name of Object.keys(state.held)) if (state.held[name] === true) state.held[name] = false;
  keyboardHeldClaims.delete(state);
  for (const action of Object.keys(state.keyboardActions)) if (state.keyboardActions[action] === true) state.keyboardActions[action] = false;
  for (const sources of Object.values(state.keyboardActionSources)) for (const source of Object.keys(sources)) delete sources[source];
  rebuildKeyboardActionClaimIndex(state);
  updateAllActions(state, false, "focus");
  updateMovementOrder(state);
  state.pointer = { ...state.pointer, buttons: 0 };
  state.pressedButtonSlot = null;
  state.pointerMovementSuppressed = false;
  state.pendingPointerUps = [];
  state.pointerGestureId = null;
  state.pendingClicks = [];
}

function slotAt(state: InputSection, x: number, y: number): InputButtonSlot | undefined {
  return state.buttons.find((button): button is InputButtonSlot => "id" in button && x >= button.x && x < button.x + button.w && y >= button.y && y < button.y + button.h);
}

/**
 * The board point the held left button points at, or `null` when it is up or over an on-screen button slot
 * (docs/spec/engine/display-input-audio.md#reawakened-click-movement-freeze). Core polls this on the idle input
 * phase; it adds no state, because the pointer record already holds the last position and buttons.
 */
export function heldPointerGoal(state: InputSection, camera: { readonly x: number; readonly y: number } = state.camera): { x: number; y: number } | null {
  const { x, y, buttons } = state.pointer;
  if (state.pointerMovementSuppressed || (buttons & 1) === 0 || slotAt(state, x, y) !== undefined) return null;
  const plane = state.pointerPlane;
  if (plane !== null && (x < 0 || y < 0 || x >= plane.width || y >= plane.height)) return null;
  return { x: x + camera.x, y: y + camera.y };
}

/** The pointer record after one `pointer` event: position and buttons, then one edge per changed button bit, lowest bit first. */
function pointerAfter(previous: InputSection["pointer"], event: PointerInput, buttons: number): InputSection["pointer"] {
  const next = { ...previous, x: event.x, y: event.y, buttons };
  for (let bit = 1; bit <= 4; bit *= 2) {
    const was = (previous.buttons & bit) !== 0;
    const now = (buttons & bit) !== 0;
    if (!was && now) {
      next.downs += 1;
      next.downX = event.x;
      next.downY = event.y;
      next.button = bit;
    } else if (was && !now) {
      next.ups += 1;
      next.button = bit;
    }
  }
  return next;
}

function applyPointer(state: InputSection, event: PointerInput): void {
  const buttons = state.primaryPointerSuppressedUntilRelease ? event.buttons & ~1 : event.buttons;
  if ((event.buttons & 1) === 0) state.primaryPointerSuppressedUntilRelease = false;
  const previous = state.pointer;
  const wasDown = (previous.buttons & 1) !== 0;
  const isDown = (buttons & 1) !== 0;
  const pressSlot = state.pressedButtonSlot;
  const slot = slotAt(state, event.x, event.y);
  if (!wasDown && isDown) {
    state.pointerGestureId = state.nextPointerGestureId;
    state.nextPointerGestureId += 1;
  }
  const gestureId = state.pointerGestureId;
  state.pointer = pointerAfter(previous, event, buttons);
  if (!wasDown && isDown) {
    state.pressedButtonSlot = slot?.enabled === true ? slot.id : null;
  } else if (wasDown && state.pressedButtonSlot !== null) {
    if (slot?.id !== state.pressedButtonSlot || !slot.enabled) {
      state.pressedButtonSlot = null;
    } else if (!isDown) {
      appendKey(state, slot.action, `button:${slot.id}`, null, `slot:${slot.id}`, [slot.action]);
      state.pendingActions.push(slot.action);
      state.pressedButtonSlot = null;
    }
  }
  const plane = state.pointerPlane;
  const insidePlane = plane === null || (event.x >= 0 && event.y >= 0 && event.x < plane.width && event.y < plane.height);
  const startedInsidePlane = plane === null ||
    (previous.downX >= 0 && previous.downY >= 0 && previous.downX < plane.width && previous.downY < plane.height);
  if (wasDown && !isDown && gestureId !== null && pressSlot === null && insidePlane && startedInsidePlane
    && !state.pointerMovementSuppressed && slot === undefined && slotAt(state, previous.downX, previous.downY) === undefined) {
    state.pendingPointerUps.push({ gestureId, x: event.x + state.camera.x, y: event.y + state.camera.y });
  } else if (wasDown && !isDown && gestureId !== null && slot !== undefined) {
    state.pendingClicks = state.pendingClicks.filter((click) => click.gestureId !== gestureId);
  }
  if (isDown && gestureId !== null && slot === undefined && !state.pointerMovementSuppressed && insidePlane) {
    state.pendingClicks.push({ gestureId, x: event.x + state.camera.x, y: event.y + state.camera.y });
  }
  if (wasDown && !isDown) state.pointerGestureId = null;
}

/** Apply one raw event. Gamepad events are staged for deterministic device ordering. */
export function applyInputEvent(state: InputSection, event: InputEvent, onUnknownAction?: (action: string) => void, onActionTransition?: (action: string, down: boolean, firstSeq: number) => void): void {
  switch (event.kind) {
    case "key": applyKey(state, event, onUnknownAction, onActionTransition); return;
    case "action":
      if (event.modalId !== null) {
        if (event.action !== "confirm" && event.action !== "cancel") {
          onUnknownAction?.(event.action);
          return;
        }
        if (event.down) state.modalActions.push({ seq: state.nextSeq++, action: event.action, modalId: event.modalId });
        return;
      }
      if (!applySemanticActionEdge(state, event.action, event.down, event.source)) onUnknownAction?.(event.action);
      return;
    case "pointer": applyPointer(state, event); return;
    case "pointer.cancel": {
      const gestureId = state.pointerGestureId;
      state.pointer = { ...state.pointer, buttons: state.pointer.buttons & ~1 };
      state.pressedButtonSlot = null;
      state.pointerMovementSuppressed = false;
      state.pointerGestureId = null;
      if (gestureId !== null) {
        state.pendingClicks = state.pendingClicks.filter((click) => click.gestureId !== gestureId);
        state.pendingPointerUps = state.pendingPointerUps.filter((point) => point.gestureId !== gestureId);
      }
      return;
    }
    case "gamepad": state.pendingGamepads.push(event); return;
    case "focus":
      state.focused = event.state === "gained";
      if (!state.focused) releaseHeld(state);
      return;
    case "asset":
    case "blob.loaded":
    case "blob.saved":
    case "blob.listed":
    case "extension.result":
    case "audio.ended":
    case "video.ended":
    case "host.features":
    case "host.display":
    case "host.gamepads": return;
    default: {
      const neverEvent: never = event;
      return neverEvent;
    }
  }
}

/** Apply staged pads in device order and clear the per-tick staging area. */
export function processGamepadEvents(
  state: InputSection,
  onConnectionTransition?: (event: { readonly device: number; readonly connected: boolean }) => void,
  onActionTransition?: (action: string, down: boolean, firstSeq: number) => void,
): void {
  const events = state.pendingGamepads.map((event, index) => ({ event, index })).sort((left, right) => left.event.device - right.event.device || left.index - right.index);
  state.pendingGamepads = [];
  if (movementSettings.get(state)?.controllerEnabled === false) return;
  for (const { event } of events) {
    if (!Number.isInteger(event.device) || event.device < 0 || event.device > 3) continue;
    if (!event.connected) {
      const prior = state.gamepads[String(event.device)];
      if (prior === undefined || !prior.connected) continue;
      const priorMask = prior.mask;
      prior.connected = false;
      prior.mask = 0;
      onConnectionTransition?.({ device: event.device, connected: false });
      updatePadActions(state, priorMask, 0, true, `gamepad:${event.device}`, onActionTransition);
      updateMovementOrder(state);
      continue;
    }
    if (!Number.isInteger(event.axes.x) || !Number.isInteger(event.axes.y)) continue;
    const prior: InputGamepad = state.gamepads[String(event.device)] ?? { connected: false, mask: 0 };
    const priorMask = prior.connected ? prior.mask : 0;
    const newlyConnected = !prior.connected;
    prior.connected = true;
    prior.mask = maskForGamepad(event);
    state.gamepads[String(event.device)] = prior;
    if (newlyConnected) onConnectionTransition?.({ device: event.device, connected: true });
    updatePadActions(state, priorMask, prior.mask, true, `gamepad:${event.device}`, onActionTransition);
    updateMovementOrder(state);
  }
}

/** Consume pending action edges and click destinations; registration owns movement calls. */
export function takeInputActions(state: InputSection): { actions: string[]; clicks: { x: number; y: number }[] } {
  const result = { actions: state.pendingActions, clicks: state.pendingClicks };
  state.pendingActions = [];
  state.pendingKeySequences = [];
  state.pendingClicks = [];
  return result;
}

/** Add every queued key or scoped modal action older than a waiter's park floor to the shared claim set. */
export function claimInputBefore(state: InputSection, floor: number, claims: number[]): void {
  for (const key of state.keys) {
    if (key.seq < floor && !claims.includes(key.seq)) claims.push(key.seq);
  }
  for (const action of state.modalActions) {
    if (action.seq < floor && !claims.includes(action.seq)) claims.push(action.seq);
  }
}

/** Remove only claims made by the engine; an unclaimed key or scoped action remains for later waiters. */
export function pruneClaimed(state: InputSection, claimed: readonly number[]): void {
  if (claimed.length === 0) return;
  const used = new Set(claimed);
  state.keys = state.keys.filter((key) => !used.has(key.seq));
  state.modalActions = state.modalActions.filter((action) => !used.has(action.seq));
}
/** Recompute derived action state after restoring the physical gamepad sample across a lifecycle reset. */
export function recomputeInputActions(
  state: InputSection,
  onActionTransition?: (action: string, down: boolean, firstSeq: number) => void,
): void {
  updateAllActions(state, true, "gamepad", onActionTransition);
  updateMovementOrder(state);
}
