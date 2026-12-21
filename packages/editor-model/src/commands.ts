import type { LayoutModel } from "./layout.ts";
import type { Tabs } from "./tabs.ts";
import type { DocumentWorkspace } from "./workspace.ts";

/**
 * Top-level IDE menu and command palette categories (#2703).
 */
export const COMMAND_CATEGORIES = [
  "File",
  "Edit",
  "Selection",
  "View",
  "Go",
  "Run",
  "Help",
] as const;

export type CommandCategory = (typeof COMMAND_CATEGORIES)[number];

/**
 * A command registered in the workbench's application menu and command palette.
 */
export interface WorkbenchCommand {
  readonly id: string;
  readonly category: CommandCategory;
  readonly label: string;
  /** Additional terms recognized by the palette without changing the command name. */
  readonly searchTerms?: string;
  /** The shortcut as shown to the user. Display only: only `keys` is dispatched. */
  readonly shortcut?: string;
  readonly disabled?: boolean;
  /** Why the command is disabled, shown in the palette (ADR 0038 decision 4). */
  readonly disabledReason?: string;
  /** What the command does: plain words first, then exact behaviour (AGENTS.md help-text rule). */
  readonly description?: string;
  /** An icon name the editor's icon set may draw; controls fall back to the label when it has none. */
  readonly icon?: string;
  /** A key binding that the command's scope dispatches (ADR 0038 amendment, decision 10). See `parseKeys`. */
  readonly keys?: string;
  readonly run: () => void | Promise<void>;
}

/**
 * A project file entry surfaced in the command palette for quick navigation (`Go to File`).
 */
export interface CommandPaletteFileEntry {
  readonly path: string;
  readonly groupLabel: string;
  readonly openable: boolean;
}

/**
 * Shared, DOM-free command registry for the IDE workbench (#2703).
 * Hosts, shells, and extensions register commands by stable `id`, query them by category or search text,
 * and execute them identically from the Application Menu, Command Palette, or keyboard shortcuts.
 */
export interface CommandRegistry {
  /** Register or replace a command by its `id`; returns an unregister function. */
  register(command: WorkbenchCommand): () => void;
  /** Register or replace multiple commands; returns an unregister function for the batch. */
  registerMany(commands: readonly WorkbenchCommand[]): () => void;
  /** All currently registered commands in registration order. */
  getCommands(): readonly WorkbenchCommand[];
  /** The command registered for `id`, if present. */
  getCommand(id: string): WorkbenchCommand | undefined;
  /** Snapshot alias for `getCommands()` so `useDocumentSnapshot(registry)` binds directly without wrapper objects. */
  getSnapshot(): readonly WorkbenchCommand[];
  /** Commands belonging to a single top-level menu category. */
  byCategory(category: CommandCategory): readonly WorkbenchCommand[];
  /** Execute a command by `id` if present and enabled; returns `true` when invoked. */
  execute(id: string): boolean;
  /**
   * Filter registered commands and optional openable project files against a search query.
   * Queries starting with `>` filter commands only; plain queries include both commands and openable files.
   */
  filter(
    query: string,
    files?: readonly CommandPaletteFileEntry[],
    onOpenPath?: (path: string) => void,
  ): readonly WorkbenchCommand[];
  subscribe(listener: () => void): () => void;
}

export function createCommandRegistry(initial: readonly WorkbenchCommand[] = []): CommandRegistry {
  const listeners = new Set<() => void>();
  let commands: readonly WorkbenchCommand[] = [...initial];
  let index = new Map<string, number>();
  commands.forEach((command, at) => {
    if (!index.has(command.id)) index.set(command.id, at);
  });

  const publish = (next: readonly WorkbenchCommand[], nextIndex?: Map<string, number>): void => {
    commands = next;
    if (nextIndex !== undefined) index = nextIndex;
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch {
        // A subscriber failure does not block other listeners.
      }
    }
  };

  const without = (ids: ReadonlySet<string>): void => {
    if (![...ids].some((id) => index.has(id))) return;
    const next = commands.filter((entry) => !ids.has(entry.id));
    const nextIndex = new Map<string, number>();
    next.forEach((entry, at) => {
      if (!nextIndex.has(entry.id)) nextIndex.set(entry.id, at);
    });
    publish(next, nextIndex);
  };

  return {
    register(command) {
      const id = command.id;
      const at = index.get(id);
      const next = at === undefined ? [...commands, command] : commands.map((entry, position) => position === at ? command : entry);
      const nextIndex = new Map(index);
      if (at === undefined) nextIndex.set(id, next.length - 1);
      publish(next, nextIndex);
      return () => without(new Set([id]));
    },
    registerMany(batch) {
      if (batch.length === 0) {
        publish(commands);
        return () => {};
      }
      const next = [...commands];
      const nextIndex = new Map(index);
      const ids = new Set<string>();
      for (const command of batch) {
        const id = command.id;
        ids.add(id);
        const at = nextIndex.get(id);
        if (at === undefined) {
          nextIndex.set(id, next.length);
          next.push(command);
        } else {
          next[at] = command;
        }
      }
      publish(next, nextIndex);
      return () => without(ids);
    },
    getCommands: () => commands,
    getCommand: (id) => {
      const at = index.get(id);
      return at === undefined ? undefined : commands[at];
    },
    getSnapshot: () => commands,
    byCategory: (category) => commands.filter((command) => command.category === category),
    execute(id) {
      const at = index.get(id);
      const target = at === undefined ? undefined : commands[at];
      if (target === undefined || target.disabled === true) return false;
      void target.run();
      return true;
    },
    filter(query, files = [], onOpenPath) {
      const trimmed = query.trim();
      const commandsOnly = trimmed.startsWith(">");
      const normalized = trimmed.replace(/^>\s*/, "").toLowerCase();
      const fileItems: WorkbenchCommand[] = commandsOnly || onOpenPath === undefined
        ? []
        : files
            .filter((file) => file.openable)
            .map((file) => ({
              id: `open:${file.path}`,
              category: "Go" as const,
              label: `Open ${file.path}`,
              shortcut: file.groupLabel,
              run: () => onOpenPath(file.path),
            }));
      const pool = [...commands, ...fileItems];
      if (normalized === "") return pool;
      return pool.filter((item) =>
        `${item.category}: ${item.label}`.toLowerCase().includes(normalized)
        || (item.shortcut?.toLowerCase().includes(normalized) ?? false)
        || (item.searchTerms !== undefined && `${item.category}: ${item.searchTerms}`.toLowerCase().includes(normalized)),
      );
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}



/**
 * Host and model hooks used to construct the standard workbench command set (#2703).
 */
export interface WorkbenchCommandSourceOptions {
  readonly layout: LayoutModel;
  readonly tabs?: Tabs;
  readonly workspace?: DocumentWorkspace;
  readonly onNewBoard?: () => void;
  readonly onOpenPreferences?: () => void;
  readonly onOpenProject?: () => void;
  readonly onReopenProject?: () => void;
  readonly onSaveAll?: () => void;
  readonly onSaveAs?: () => void;
  readonly onRevert?: () => void;
  readonly onCloseActive?: () => void;
  readonly onUndo?: () => void;
  readonly onRedo?: () => void;
  readonly onSelectBoardTool?: (tool: "draw" | "select") => void;
  readonly onSelectAllBoardCells?: () => void;
  readonly onToggleSecondView?: () => void;
  readonly onToggleTileset?: () => void;
  readonly onOpenPalette?: (initialQuery: string) => void;
}

/**
 * Construct the standard IDE commands for a workbench from its layout, tabs, workspace, and optional host hooks.
 */
export function createWorkbenchCommands(options: WorkbenchCommandSourceOptions): readonly WorkbenchCommand[] {
  const {
    layout,
    tabs,
    workspace,
    onNewBoard,
    onOpenPreferences,
    onOpenProject,
    onReopenProject,
    onSaveAll,
    onSaveAs,
    onRevert,
    onCloseActive,
    onUndo,
    onRedo,
    onSelectBoardTool,
    onSelectAllBoardCells,
    onToggleSecondView,
    onToggleTileset,
    onOpenPalette,
  } = options;

  const activeDocument = () => {
    if (tabs === undefined || workspace === undefined) return null;
    const activeKey = tabs.getSnapshot().active;
    if (activeKey === null) return null;
    return workspace.documents().find((doc) => doc.identity.key === activeKey) ?? null;
  };

  const panels = layout.getPanels();
  const hasPanel = (id: string): boolean => panels.some((panel) => panel.id === id);

  return [
    ...(onNewBoard === undefined ? [] : [{
      id: "file.newBoard",
      category: "File" as const,
      label: "New Board…",
      run: () => onNewBoard(),
    }]),
    ...(onOpenProject === undefined ? [] : [{
      id: "file.openProject",
      category: "File" as const,
      label: "Open Project Folder…",
      run: () => onOpenProject(),
    }]),
    ...(onReopenProject === undefined ? [] : [{
      id: "file.reopenProject",
      category: "File" as const,
      label: "Reopen Recent Project",
      run: () => onReopenProject(),
    }]),
    {
      id: "file.saveAll",
      category: "File",
      label: "Save All Open Documents",
      run: () => {
        if (onSaveAll !== undefined) {
          onSaveAll();
          return;
        }
        if (workspace !== undefined) void workspace.saveAll();
      },
    },
    ...(onSaveAs === undefined && workspace === undefined ? [] : [{
      id: "file.saveAs",
      category: "File" as const,
      label: "Save Active Document As…",
      run: () => {
        if (onSaveAs !== undefined) {
          onSaveAs();
          return;
        }
        const active = activeDocument();
        if (active !== null && workspace !== undefined) void workspace.saveAs(active);
      },
    }]),
    {
      id: "file.revert",
      category: "File",
      label: "Revert Active Document",
      run: () => {
        if (onRevert !== undefined) {
          onRevert();
          return;
        }
        const active = activeDocument();
        if (active !== null && workspace !== undefined) void workspace.revert(active);
      },
    },
    {
      id: "file.close",
      category: "File",
      label: "Close Active Tab",
      run: () => {
        if (onCloseActive !== undefined) {
          onCloseActive();
          return;
        }
        if (tabs !== undefined) {
          const activeKey = tabs.getSnapshot().active;
          if (activeKey !== null) void tabs.close(activeKey);
        }
      },
    },
    {
      id: "edit.undo",
      category: "Edit",
      label: "Undo",
      shortcut: "Ctrl+Z",
      run: () => {
        if (onUndo !== undefined) {
          onUndo();
          return;
        }
        const active = activeDocument();
        if (active !== null && workspace !== undefined) workspace.undo(active);
      },
    },
    {
      id: "edit.redo",
      category: "Edit",
      label: "Redo",
      shortcut: "Ctrl+Y",
      run: () => {
        if (onRedo !== undefined) {
          onRedo();
          return;
        }
        const active = activeDocument();
        if (active !== null && workspace !== undefined) workspace.redo(active);
      },
    },
    ...(onOpenPreferences === undefined ? [] : [{
      id: "edit.preferences",
      category: "Edit" as const,
      label: "Editor Preferences…",
      run: () => onOpenPreferences(),
    }]),
    ...(onSelectBoardTool === undefined ? [] : [
      {
        id: "selection.drawTool",
        category: "Selection" as const,
        label: "Board Tool: Draw",
        shortcut: "D",
        run: () => onSelectBoardTool("draw"),
      },
      {
        id: "selection.selectTool",
        category: "Selection" as const,
        label: "Board Tool: Select Region",
        shortcut: "S",
        run: () => onSelectBoardTool("select"),
      },
    ]),
    ...(onSelectAllBoardCells === undefined ? [] : [{
      id: "selection.selectAll",
      category: "Selection" as const,
      label: "Select All Cells on Board",
      shortcut: "Ctrl+A",
      run: () => onSelectAllBoardCells(),
    }]),
    ...(onOpenPalette === undefined ? [] : [{
      id: "view.commandPalette",
      category: "View" as const,
      label: "Command Palette",
      searchTerms: "run commands",
      shortcut: "Ctrl+Shift+P",
      run: () => onOpenPalette(">"),
    }]),
    ...panels.map((panel): WorkbenchCommand => ({
      id: `view.toggle.${panel.id}`,
      category: "View",
      label:
        panel.id === "files" ? "Toggle Files"
        : panel.id === "game" ? "Toggle Game"
        : panel.id === "tileset" ? "Toggle Tileset"
        : panel.id === "run" ? "Toggle Run Dock"
        : `Toggle ${panel.title}`,
      searchTerms:
        panel.id === "files" ? "Toggle Files Explorer"
        : panel.id === "game" ? "Toggle Game Accordion"
        : panel.id === "tileset" ? "Toggle Tileset Inspector"
        : panel.id === "run" ? "Toggle Run & Diagnostics Dock"
        : `Toggle ${panel.title} Panel`,
      run: () => {
        if (panel.id === "tileset" && onToggleTileset !== undefined) onToggleTileset();
        else layout.toggle(panel.id);
      },
    })),
    ...(onToggleSecondView === undefined ? [] : [{
      id: "view.secondView",
      category: "View" as const,
      label: "Toggle Split Second View",
      run: () => onToggleSecondView(),
    }]),
    ...(onOpenPalette === undefined ? [] : [{
      id: "go.file",
      category: "Go" as const,
      label: "Go to File",
      searchTerms: "Go to File in Project · Search files",
      shortcut: "Ctrl+P",
      run: () => onOpenPalette(""),
    }]),
    ...(hasPanel("history") ? [{
      id: "history.openPanel",
      category: "View" as const,
      label: "Show Document History",
      run: () => layout.show("history"),
    }] : []),
    ...(hasPanel("run") ? [{
      id: "run.openPanel",
      category: "Run" as const,
      label: "Show Run Controls",
      searchTerms: "Show Run & Launch Controls",
      run: () => layout.show("run"),
    }] : []),
    ...(onOpenPalette === undefined ? [] : [{
      id: "help.shortcuts",
      category: "Help" as const,
      label: "Command Shortcuts",
      searchTerms: "Show All Commands & Shortcuts",
      shortcut: "F1",
      run: () => onOpenPalette(">"),
    }]),
  ];
}
