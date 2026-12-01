import {
  createSpriteRuntime,
  inputPhaseRegistration,
  inputResetRegistration,
  markInternalPhaseRegistration,
  markInternalResetRegistration,
  movementPhaseRegistration,
  triggerPhaseRegistration,
  type EnginePhaseRegistration,
  type EngineResetRegistration,
  type GameState,
  type SpriteRuntime,
  type TriggerProgramResolver,
} from "@tk-reawakened/core";

/** Interactive player bindings; Space keeps its literal key name for wait/get and cursor maps. */
export const INTERACTIVE_INPUT_BINDINGS = {
  keys: {
    Enter: "ENTER",
    Escape: "ESC",
    ArrowUp: "up",
    ArrowDown: "down",
    ArrowLeft: "left",
    ArrowRight: "right",
    Space: " ",
  },
};

/** Keep ordinary script key names while identifying the configured physical menu key. */
export function interactiveMenuBinding(menuKey: number): {
  readonly bindings: typeof INTERACTIVE_INPUT_BINDINGS;
  readonly menuKey: { readonly action: string; readonly code: string };
} {
  const key = menuKey === 0 ? 13 : menuKey;
  const character = String.fromCharCode(key).toUpperCase();
  const code = key === 13 ? "Enter" : key === 27 ? "Escape" : key === 32 ? "Space" :
    /^[A-Z]$/.test(character) ? `Key${character}` : character;
  const action = INTERACTIVE_INPUT_BINDINGS.keys[code as keyof typeof INTERACTIVE_INPUT_BINDINGS.keys] ?? character;
  return { bindings: { keys: { ...INTERACTIVE_INPUT_BINDINGS.keys, [code]: action } }, menuKey: { action, code } };
}

/** Mark the exact runner-owned interactive callbacks as safe for deferred presentation state. */
function markInteractivePhaseRegistrations<T extends readonly EnginePhaseRegistration[]>(registrations: T): T {
  for (const registration of registrations) markInternalPhaseRegistration(registration);
  return registrations;
}

/** Mark the exact runner-owned interactive input reset callback as safe for deferred presentation state. */
function markInteractiveResetRegistrations<T extends readonly EngineResetRegistration[]>(registrations: T): T {
  for (const registration of registrations) markInternalResetRegistration(registration);
  return registrations;
}

export type InteractiveRuntime = {
  readonly input: { readonly bindings: typeof INTERACTIVE_INPUT_BINDINGS };
  readonly startup: {
    readonly presence: { readonly hasPlayer: () => boolean };
    readonly savedGame: { readonly load: () => { readonly kind: "missing" }; readonly restored: () => false };
  };
  readonly spriteRuntime: SpriteRuntime;
  readonly phaseRegistrations: readonly EnginePhaseRegistration[];
  readonly resetRegistrations: readonly EngineResetRegistration[];
  readonly cameraTarget: {
    readonly getPlayerPosition: () => { readonly x: number; readonly y: number } | null;
    readonly getEntityPosition: () => null;
  };
  readonly observed: () => GameState | null;
};

/**
 * Build the deterministic interactive-engine profile shared by live players and headless parity runners.
 * The caller remains responsible for platform I/O, rendering, and audio cue delivery.
 */
export function createInteractiveRuntime(options: {
  readonly menuKey: number;
  readonly pixelMovement: number;
  readonly programRef: TriggerProgramResolver;
  readonly audioRun?: EnginePhaseRegistration["run"];
}): InteractiveRuntime {
  const input = interactiveMenuBinding(options.menuKey);
  const spriteRuntime = createSpriteRuntime();
  let latest: GameState | null = null;
  const phaseRegistrations = markInteractivePhaseRegistrations([
    inputPhaseRegistration({ menuKey: input.menuKey, pixelMovement: options.pixelMovement }),
    movementPhaseRegistration({ pixelMovement: options.pixelMovement }),
    triggerPhaseRegistration({ programRef: options.programRef }),
    {
      phase: "audio" as const,
      rank: 0,
      run(state, postEffect, context): void {
        latest = state;
        options.audioRun?.(state, postEffect, context);
      },
    },
  ]);
  return {
    input: { bindings: input.bindings },
    startup: {
      presence: { hasPlayer: () => spriteRuntime.hasPlayer() },
      savedGame: { load: () => ({ kind: "missing" }), restored: () => false },
    },
    spriteRuntime,
    phaseRegistrations,
    resetRegistrations: markInteractiveResetRegistrations([inputResetRegistration()]),
    cameraTarget: {
      getPlayerPosition: () => {
        const state = latest;
        if (state === null) return null;
        const actor = state.sprites.players.find((player) => player.id === state.sprites.selectedPlayer)
          ?? state.sprites.players.find((player) => player.controlled);
        return actor === undefined ? null : { x: actor.x, y: actor.y };
      },
      getEntityPosition: () => null,
    },
    observed: () => latest,
  };
}
