/**
 * The workbench layout of the browser host and the desktop host (T-01, T-02, ADR 0022 D7): which panels there are, which
 * are shown, where they dock and how big they are, and the tabs of the open documents. It is plain data and commands, so
 * a keyboard and a pointer reach the same actions, and no document, history or unsaved edit is ever held here (D7.1): a
 * layout names panels and tabs by identifier only, so closing or hiding one disposes a view and nothing else.
 *
 * No docking library is chosen yet (ADR 0028 is proposed); this is the part every candidate needs and none of them owns.
 * VS Code uses its own editor groups and views and does not use this.
 */

export type DockSide = "left" | "right" | "bottom";

export interface PanelDefinition {
  /** A stable identifier; saved layouts name panels by it. */
  readonly id: string;
  /** A name for the panel's tab and its show/hide menu. */
  readonly title: string;
  readonly side: DockSide;
  readonly visible: boolean;
  /**
   * Size in pixels along the dock's own axis (width for left and right, height for bottom), in whole `PANEL_SIZE_STEP`s:
   * a size is shown by a class (`tkr-size-<size / 16>`), never a style attribute, which the strict policy forbids
   * (ADR 0025 decision 6). A size that is not a multiple is rounded to the nearest one.
   */
  readonly size: number;
  readonly minSize: number;
  readonly maxSize: number;
  /**
   * Panels with the same group share one place in the dock, like tabs: at most one of them is shown, and they share a
   * side and a size. Showing one hides the others; the identifiers stay separate, so saved layouts and commands still name
   * each panel (story 11.30: the Game / Files navigator).
   */
  readonly group?: string;
}

/** The unit every panel size is a multiple of, in pixels. */
export const PANEL_SIZE_STEP = 16;

/**
 * Default panel definitions for the shared IDE workbench (#2703):
 * - Left dock: the navigator, which shows `Game` or `Files` (one group, Game first), and `Tests` (saved tests)
 * - Right dock: `Tileset` inspector browser
 * - Bottom dock: one panel with the tabs `Problems`, `Output`, `Bookmarks` and `History`, like VS Code's panel (one
 *   group, hidden until opened; docs/spec/engine/rpgcode-tooling.md#tool-13-panel)
 *
 * Running is a header button, not a dock (ADR 0022 D8.7): a run shows in its own editor tab.
 */
export const DEFAULT_WORKBENCH_PANELS: readonly PanelDefinition[] = [
  { id: "game", title: "Game", side: "left", visible: true, size: 240, minSize: 128, maxSize: 480, group: "navigator" },
  { id: "files", title: "Files", side: "left", visible: false, size: 240, minSize: 128, maxSize: 480, group: "navigator" },
  { id: "tests", title: "Tests", side: "left", visible: true, size: 240, minSize: 128, maxSize: 480 },
  { id: "tileset", title: "Tileset", side: "right", visible: false, size: 288, minSize: 192, maxSize: 480 },
  { id: "problems", title: "Problems", side: "bottom", visible: false, size: 320, minSize: 160, maxSize: 640, group: "panel" },
  { id: "output", title: "Output", side: "bottom", visible: false, size: 320, minSize: 160, maxSize: 640, group: "panel" },
  { id: "bookmarks", title: "Bookmarks", side: "bottom", visible: false, size: 320, minSize: 160, maxSize: 640, group: "panel" },
  { id: "history", title: "History", side: "bottom", visible: false, size: 320, minSize: 160, maxSize: 640, group: "panel" },
];

export interface PanelState {
  readonly id: string;
  readonly title: string;
  readonly side: DockSide;
  readonly visible: boolean;
  readonly size: number;
  readonly minSize: number;
  readonly maxSize: number;
  readonly group?: string;
}

/** What a saved layout holds: panel state and which visibility values were chosen, rather than inherited from defaults. */
export interface SavedLayout {
  readonly panels: readonly { readonly id: string; readonly side: DockSide; readonly visible: boolean; readonly size: number }[];
  /** Panels whose visibility came from a user choice rather than the default. */
  readonly visibilityExplicit: readonly string[];
}

export interface LayoutModel {
  getPanels(): readonly PanelState[];
  subscribe(listener: () => void): () => void;
  isVisibilityExplicit(id: string): boolean;
  show(id: string): void;
  hide(id: string): void;
  toggle(id: string): void;
  /** Change the size by `delta`, clamped to the panel's own limits. */
  resize(id: string, delta: number): void;
  /** Dock the panel at `side`. */
  move(id: string, side: DockSide): void;
  /** The layout as panel identifiers, numbers and explicit visibility choices. */
  save(): SavedLayout;
  /**
   * Apply a saved layout. A panel the saved layout does not know keeps its default; a saved panel that is not defined now
   * is ignored (a layout from a build with other panels still restores), and a bad value is clamped or ignored.
   */
  restore(saved: unknown): void;
}

const SIDES: readonly DockSide[] = ["left", "right", "bottom"];

function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** The nearest multiple of the size step. */
function snap(value: number): number {
  return Math.round(value / PANEL_SIZE_STEP) * PANEL_SIZE_STEP;
}

/**
 * Keep each group to at most one shown panel, sharing one side and size. `preferred` wins when it is shown; otherwise the
 * first shown panel in definition order does. The group's side and size follow the panel that stays shown (or the first).
 */
function normalizeGroups(panels: readonly PanelState[], preferred?: string): readonly PanelState[] {
  let next = panels;
  const groups = new Set(panels.map((panel) => panel.group).filter((group): group is string => group !== undefined));
  for (const group of groups) {
    const members = next.filter((panel) => panel.group === group);
    const shown = members.filter((panel) => panel.visible);
    const keep = shown.find((panel) => panel.id === preferred) ?? shown[0] ?? null;
    const lead = keep ?? members[0]!;
    next = next.map((panel) => panel.group !== group ? panel : {
      ...panel,
      visible: keep !== null && panel.id === keep.id,
      side: lead.side,
      size: clamp(lead.size, panel.minSize, panel.maxSize),
    });
  }
  return next;
}

export function createLayoutModel(definitions: readonly PanelDefinition[]): LayoutModel {
  const listeners = new Set<() => void>();
  const explicitVisibility = new Set<string>();
  let panels: readonly PanelState[] = normalizeGroups(definitions.map((definition) => {
    const minSize = Math.ceil(definition.minSize / PANEL_SIZE_STEP) * PANEL_SIZE_STEP;
    const maxSize = Math.max(minSize, Math.floor(definition.maxSize / PANEL_SIZE_STEP) * PANEL_SIZE_STEP);
    return { ...definition, minSize, maxSize, size: clamp(snap(definition.size), minSize, maxSize) };
  }));
  const publish = (next: readonly PanelState[]): void => {
    panels = next;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A view that cannot update is that view's fault; the layout it missed is still current.
      }
    }
  };
  const change = (id: string, edit: (panel: PanelState) => PanelState): void => {
    const index = panels.findIndex((panel) => panel.id === id);
    if (index === -1) return;
    const before = panels[index]!;
    const next = edit(before);
    if (next === before) return;
    let updated: readonly PanelState[] = panels.map((panel, at) => (at === index ? next : panel));
    // A grouped panel shares its place: showing it hides the others, and a move or resize applies to the whole group.
    if (next.group !== undefined) {
      updated = updated.map((panel) => panel.group !== next.group || panel.id === next.id ? panel
        : { ...panel, side: next.side, size: clamp(next.size, panel.minSize, panel.maxSize), visible: next.visible && !before.visible ? false : panel.visible });
      updated = normalizeGroups(updated, next.visible ? next.id : undefined);
    }
    publish(updated);
  };
  const setVisibility = (id: string, visible: boolean): void => {
    const panel = panels.find((entry) => entry.id === id);
    if (panel === undefined) return;
    const newlyExplicit = !explicitVisibility.has(id);
    explicitVisibility.add(id);
    if (panel.visible === visible) {
      if (newlyExplicit) publish([...panels]);
      return;
    }
    change(id, (current) => ({ ...current, visible }));
  };
  return {
    getPanels: () => panels,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    isVisibilityExplicit: (id) => explicitVisibility.has(id),
    show: (id) => setVisibility(id, true),
    hide: (id) => setVisibility(id, false),
    toggle: (id) => {
      const panel = panels.find((entry) => entry.id === id);
      if (panel !== undefined) setVisibility(id, !panel.visible);
    },
    resize: (id, delta) =>
      change(id, (panel) => {
        const size = clamp(snap(panel.size + delta), panel.minSize, panel.maxSize);
        return size === panel.size ? panel : { ...panel, size };
      }),
    move: (id, side) => change(id, (panel) => (panel.side === side || !SIDES.includes(side) ? panel : { ...panel, side })),
    save: () => ({
      panels: panels.map((panel) => ({ id: panel.id, side: panel.side, visible: panel.visible, size: panel.size })),
      visibilityExplicit: [...explicitVisibility].sort(),
    }),
    restore(saved) {
      if (typeof saved !== "object" || saved === null || !("panels" in saved) || !Array.isArray(saved.panels)) return;
      let next = panels;
      for (const entry of saved.panels as unknown[]) {
        if (typeof entry !== "object" || entry === null || !("id" in entry) || typeof entry.id !== "string") continue;
        const at = next.findIndex((panel) => panel.id === entry.id);
        if (at === -1) continue;
        const current = next[at]!;
        const side = "side" in entry && typeof entry.side === "string" && (SIDES as readonly string[]).includes(entry.side) ? (entry.side as DockSide) : current.side;
        const visible = "visible" in entry && typeof entry.visible === "boolean" ? entry.visible : current.visible;
        const size = "size" in entry && typeof entry.size === "number" && Number.isFinite(entry.size) ? clamp(snap(entry.size), current.minSize, current.maxSize) : current.size;
        next = next.map((panel, index) => (index === at ? { ...panel, side, visible, size } : panel));
      }
      const knownIds = new Set(panels.map((panel) => panel.id));
      const explicit = "visibilityExplicit" in saved && Array.isArray(saved.visibilityExplicit)
        ? saved.visibilityExplicit.filter((id): id is string => typeof id === "string" && knownIds.has(id))
        : (saved.panels as unknown[]).flatMap((entry) =>
          typeof entry === "object" && entry !== null && "id" in entry && typeof entry.id === "string"
            && "visible" in entry && typeof entry.visible === "boolean" && knownIds.has(entry.id) ? [entry.id] : []);
      explicitVisibility.clear();
      for (const id of explicit) explicitVisibility.add(id);
      // A layout saved before panels were grouped may show several; the first in definition order stays shown.
      publish(normalizeGroups(next));
    },
  };
}
