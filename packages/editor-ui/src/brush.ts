export type BrowserAssetKind = "tiles" | "bitmaps";

/** The size in tiles of a tile bitmap chosen as a whole stamp brush (T-24). */
export interface BrowserStamp {
  readonly width: number;
  readonly height: number;
}

/** One explicitly chosen source, retained while panels and board tabs change. */
export interface BrowserSelection {
  readonly kind: BrowserAssetKind;
  readonly path: string;
  readonly reference: string;
  readonly label: string;
  /** A complete tile reference can be placed in a board cell; other sources remain browse-only until their editor/tool exists. */
  readonly boardTile: string | null;
  /** A tile bitmap is a whole stamp brush: its size in tiles. `null` for a source that is not a stamp. `path` names the `.tbm`, which a placing tool reads. */
  readonly stamp: BrowserStamp | null;
  /** Loaded source tile count, used to identify unassigned legacy shape slots. */
  readonly autotileTileCount?: number;
}

export interface BrowserState {
  readonly selection: BrowserSelection | null;
  readonly path: string | null;
  readonly scrollTop: number;
  /** Explicit tile-source references for non-conventional legacy autotile sets. */
  readonly autotileMarks: readonly string[];
}

export type BrowserStateChange =
  | { readonly field: "selection"; readonly value: BrowserSelection | null }
  | { readonly field: "path"; readonly value: string | null }
  | { readonly field: "scrollTop"; readonly value: number }
  | { readonly field: "autotileMarks"; readonly value: readonly string[] };
export type BrowserStatePatch = readonly BrowserStateChange[];

export interface BrowserSession {
  getSnapshot(): BrowserState;
  subscribe(listener: (patch: BrowserStatePatch, origin?: "selection-metadata") => void): () => void;
  update(update: Partial<BrowserState>, origin?: "selection-metadata"): void;
}

const selectionIntentStates = new WeakMap<BrowserSession, { generation: number; publishing: boolean }>();

/**
 * Starts an explicit shared-browser selection intent. Any later explicit selection
 * update (including a value changed back to its previous value) invalidates this intent.
 */
export interface BrowserSelectionIntent {
  isCurrent(): boolean;
  publish(selection: BrowserSelection | null): boolean;
}
export function beginBrowserSelectionIntent(session: BrowserSession): BrowserSelectionIntent {
  let state = selectionIntentStates.get(session);
  if (state === undefined) {
    state = { generation: 0, publishing: false };
    selectionIntentStates.set(session, state);
    session.subscribe((patch, origin) => {
      if (origin !== "selection-metadata" && !state!.publishing && patch.some((change) => change.field === "selection")) state!.generation += 1;
    });
  }
  const generation = ++state.generation;
  return {
    isCurrent: () => state!.generation === generation,
    publish: (selection) => {
      if (state!.generation !== generation) return false;
      state!.publishing = true;
      try {
        session.update({ selection });
      } finally {
        state!.publishing = false;
      }
      return true;
    },
  };
}

/** A host-owned session is shared only by views in the same project/workspace. */
export function createBrowserSession(initial: BrowserState = { selection: null, path: null, scrollTop: 0, autotileMarks: [] }): BrowserSession {
  let snapshot = initial;
  const listeners = new Set<Parameters<BrowserSession["subscribe"]>[0]>();
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    update(update, origin) {
      snapshot = { ...snapshot, ...update };
      const patch: BrowserStateChange[] = [];
      if (update.selection !== undefined) patch.push({ field: "selection", value: update.selection });
      if (update.path !== undefined) patch.push({ field: "path", value: update.path });
      if (update.scrollTop !== undefined) patch.push({ field: "scrollTop", value: update.scrollTop });
      if (update.autotileMarks !== undefined) patch.push({ field: "autotileMarks", value: update.autotileMarks });
      for (const listener of listeners) listener(patch, origin);
    },
  };
}
