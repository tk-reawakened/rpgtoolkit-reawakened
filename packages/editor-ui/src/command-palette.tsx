import { historyKey, keepsHistoryKey, typedTextTaken, watchTypedText } from "./field-undo.ts";
import { ABOUT_LINK_COMMAND_IDS } from "./about-links.ts";
import {
  COMMAND_CATEGORIES,
  createCommandRegistry,
  createWorkbenchCommands,
  listGame,
  type CommandCategory,
  type CommandPaletteFileEntry,
  type CommandRegistry,
  type DocumentWorkspace,
  type LayoutModel,
  type ProjectLayout,
  type Tabs,
  type WorkbenchCommand,
} from "@tk-reawakened/editor-model";
import type { FileSystemService, NativeMenuService, NativeMenuSnapshot } from "@tk-reawakened/platform-services";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AUTHORING_GUIDE_MARKDOWN, BITMAP_FONT_HELP_MARKDOWN, CREATOR_HELP, DRAWING_TILES_HELP_MARKDOWN, EFFECTS_HELP_MARKDOWN, LIGHTS_SHADING_HELP_MARKDOWN, SAVING_HELP_MARKDOWN, TESTING_PACKAGING_HELP_MARKDOWN, WHATS_NEW_MARKDOWN } from "./help-content.generated.ts";
import { focusedFieldHelp, HelpDocument, type HelpInvokerRef } from "./help-document.tsx";
import { IconAction } from "./icon-action.tsx";
import { connectEditorCommands } from "./editor-commands.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import { createForwardedCommands, createKeptCommands, createPublishedNativeMenus, resolvePublishedNativeMenuCommand } from "./native-menu-actions.ts";
import type { ProjectSymbol, ProjectSymbolsAnswer } from "./problems-controller.ts";

/** TOOL-14: the project's symbols for the palette's `#` mode, and how to open one. */
export interface PaletteSymbolSource {
  search(query: string): Promise<ProjectSymbolsAnswer>;
  open(symbol: ProjectSymbol): void;
}

const SYMBOL_LABELS: Readonly<Record<ProjectSymbol["kind"], string>> = { function: "Function", class: "Class", label: "Label" };
/** At most this many symbols are listed; a longer query narrows the rest. */
const SYMBOL_LIMIT = 200;

export type { CommandCategory, CommandPaletteFileEntry, CommandRegistry, WorkbenchCommand };

export interface CommandPaletteProps {
  readonly layout: LayoutModel;
  readonly fs: Pick<FileSystemService, "list">;
  readonly projectLayout: ProjectLayout;
  readonly onOpenPath: (path: string) => void;
  readonly tabs?: Tabs;
  readonly workspace?: DocumentWorkspace;
  readonly commands?: CommandRegistry;
  readonly nativeMenu?: NativeMenuService;
  readonly onNewBoard?: () => void;
  readonly onOpenPreferences?: () => void;
  readonly onOpenProject?: () => void;
  readonly onToggleTileset?: () => void;
  readonly extraCommands?: readonly WorkbenchCommand[];
  /** Registries whose commands are always listed, such as the shell's project commands and the host's help commands. */
  readonly contextCommands?: CommandRegistry | readonly CommandRegistry[];
  /** The host's app icon, drawn on the application menu button in place of ☰. */
  readonly menuIconUrl?: string;
  /** Extra text for the menu button's tooltip, such as the open project's name. */
  readonly menuTitle?: string;
  readonly version?: unknown;
  /** Searches the project's symbols when the query starts with `#` (Go to Symbol in Project, Ctrl/Cmd+T). */
  readonly symbols?: PaletteSymbolSource;
}

let palettesMade = 0;

const ABOUT_LINK_IDS: ReadonlySet<string> = new Set(Object.values(ABOUT_LINK_COMMAND_IDS));

const EMPTY_COMMANDS: readonly WorkbenchCommand[] = [];
const EMPTY_SOURCES: readonly CommandRegistry[] = [];

function triggerHostButton(selector: string): boolean {
  if (typeof document === "undefined") return false;
  const target = document.querySelector<HTMLElement>(selector);
  if (target === null || target.hasAttribute("disabled")) return false;
  target.click();
  return true;
}

/** Open the active program's shared reference without closing a panel that is already open. */
function openProgramReference(program: HTMLElement | null, revealDrawer: () => void): boolean {
  if (typeof document === "undefined") return false;
  const scope: ParentNode = program !== null && program.isConnected ? program : document;
  const toggle = scope.querySelector<HTMLButtonElement>(".tkr-program-toggle-reference");
  if (toggle === null) return false;
  if (toggle.getAttribute("aria-pressed") !== "true") toggle.click();
  queueMicrotask(() => {
    // The reference may live in the workbench's right drawer rather than inside the program: find it by the toggle's
    // `aria-controls`, and open the drawer first when it is there, as VS Code reveals a view's container.
    const controlled = toggle.getAttribute("aria-controls");
    const panel = (controlled === null ? null : document.getElementById(controlled)) ?? scope.querySelector<HTMLElement>(".tkr-program-reference");
    if (panel !== null && !(scope instanceof Node && scope.contains(panel))) revealDrawer();
    queueMicrotask(() => panel?.querySelector<HTMLInputElement>("input[type=search]")?.focus());
  });
  return true;
}

/**
 * Shared IDE Application Menu (`☰` File / Edit / Selection / View / Go / Run / Help) and Command Palette
 * (`Ctrl+Shift+P` / `Cmd+Shift+P` / `F1`) backed by `@tk-reawakened/editor-model` `CommandRegistry` (#2703).
 */
export function WorkbenchCommandBar({
  layout,
  fs,
  projectLayout,
  onOpenPath,
  tabs,
  workspace,
  commands: externalRegistry,
  nativeMenu,
  onNewBoard,
  onOpenPreferences,
  onOpenProject,
  onToggleTileset,
  extraCommands = EMPTY_COMMANDS,
  contextCommands,
  menuIconUrl,
  menuTitle,
  version,
  symbols,
}: CommandPaletteProps) {
  const [paletteId] = useState(() => `tkr-palette-${++palettesMade}`);
  const [menuOpen, setMenuOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<CommandCategory>("File");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [projectFiles, setProjectFiles] = useState<readonly CommandPaletteFileEntry[]>([]);
  const [helpDocument, setHelpDocument] = useState<{ readonly title: string; readonly markdown: string } | null>(null);
  const [helpNotice, setHelpNotice] = useState<string | null>(null);
  const commandBarRef = useRef<HTMLDivElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuWrapRef = useRef<HTMLDivElement>(null);
  const menuPopupRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const invokerRef = useRef<HTMLElement | SVGElement | null>(null);
  const lastProgramViewRef = useRef<HTMLElement | null>(null);
  const helpInvokerRef = useRef<HTMLElement | SVGElement | null>(null) as HelpInvokerRef;
  useLayoutEffect(() => {
    if (!menuOpen) return;
    const button = menuButtonRef.current;
    const popup = menuPopupRef.current;
    if (button === null || popup === null) return;
    const updateAnchor = (): void => {
      const bottom = `${button.getBoundingClientRect().bottom}px`;
      if (popup.dataset.anchorBottom !== bottom) popup.dataset.anchorBottom = bottom;
    };
    updateAnchor();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateAnchor);
    let ancestor: HTMLElement | null = menuWrapRef.current;
    for (let depth = 0; observer !== null && ancestor !== null && depth < 4; depth += 1, ancestor = ancestor.parentElement) {
      observer.observe(ancestor);
    }
    window.addEventListener("resize", updateAnchor);
    document.addEventListener("scroll", updateAnchor, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", updateAnchor);
      document.removeEventListener("scroll", updateAnchor, true);
    };
  }, [menuOpen]);

  useEffect(() => {
    const rememberProgramView = (event: FocusEvent): void => {
      if (!(event.target instanceof Element)) return;
      const view = event.target.closest<HTMLElement>(".tkr-program");
      if (view !== null) lastProgramViewRef.current = view;
    };
    document.addEventListener("focusin", rememberProgramView);
    return () => document.removeEventListener("focusin", rememberProgramView);
  }, []);

  useEffect(() => {
    let current = true;
    void listGame(fs, projectLayout).then((listed) => {
      if (!current) return;
      const files = listed.groups.flatMap((group) =>
        group.files.map((file): CommandPaletteFileEntry => ({
          path: file.path,
          groupLabel: group.label,
          openable: file.openable,
        })),
      );
      setProjectFiles(files);
    }).catch(() => undefined);
    return () => { current = false; };
  }, [fs, projectLayout, version]);

  const openPalette = (initialQuery = "", invoker?: HTMLElement | SVGElement | null): void => {
    const activeElement = typeof document !== "undefined" ? document.activeElement : null;
    invokerRef.current = invoker ?? (activeElement instanceof HTMLElement || activeElement instanceof SVGElement ? activeElement : null);
    setMenuOpen(false);
    setQuery(initialQuery);
    setSelectedIndex(0);
    setPaletteOpen(true);
  };

  const closePalette = (restoreFocus = true): void => {
    setPaletteOpen(false);
    const target = invokerRef.current;
    invokerRef.current = null;
    if (restoreFocus && target !== null && target.isConnected) queueMicrotask(() => target.focus());
  };

  useLayoutEffect(() => {
    if (paletteOpen) {
      inputRef.current?.focus();
    }
  }, [paletteOpen]);

  const bindKeyboard = () => {
    if (typeof window === "undefined") return;
    watchTypedText(document);
    const onKeyDown = (event: KeyboardEvent): void => {
      const keyboardTarget = event.target instanceof Element ? event.target : document.activeElement;
      const cmdOrCtrl = event.ctrlKey || event.metaKey;
      const goToFile = cmdOrCtrl && !event.shiftKey && !event.altKey && !event.isComposing && event.key.toLowerCase() === "p"
        && registry.getCommand("go.file") !== undefined;
      const paletteToggle = goToFile || (cmdOrCtrl && event.shiftKey && event.key.toLowerCase() === "p");
      const modalTarget = keyboardTarget instanceof Element
        ? keyboardTarget.closest('[role="dialog"][aria-modal="true"], dialog[open]')
        : null;
      const paletteModalTarget = keyboardTarget instanceof Element
        ? keyboardTarget.closest(".tkr-command-palette-overlay")
        : null;
      if (!commandBarRef.current?.isConnected
        || event.defaultPrevented
        || document.querySelector(".tkr-help-document[open]") !== null
        || (modalTarget !== null && !(paletteToggle && paletteModalTarget !== null))
      ) return;
      // Window capture still receives events from an overlay; background commands must not steal its focus.
      if (commandBarRef.current.closest("[inert]") !== null && !(paletteToggle && paletteModalTarget !== null)) return;
      if (event.key === "F1") {
        event.preventDefault();
        event.stopPropagation();
        const helpTarget = event.target instanceof Element ? event.target : document.activeElement;
        const fieldHelp = focusedFieldHelp(helpTarget);
        if (fieldHelp !== null) {
          helpInvokerRef.current = helpTarget instanceof HTMLElement || helpTarget instanceof SVGElement ? helpTarget : null;
          setHelpDocument(fieldHelp);
        } else if (paletteOpen) closePalette();
        else openPalette("");
      } else if (cmdOrCtrl && !event.shiftKey && !event.altKey && !event.isComposing && event.key.toLowerCase() === "t" && symbols !== undefined) {
        // VS Code's Go to Symbol in Workspace. A browser may keep Ctrl/Cmd+T for a new tab; `#` in the palette is the same.
        event.preventDefault();
        event.stopPropagation();
        openPalette("#");
      } else if (paletteToggle) {
        // Taking Ctrl/Cmd+P also keeps the browser's print dialog away.
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        // `#` and `>` search something else than files, so there the keys go to the files instead of closing.
        if (paletteOpen && goToFile && /^\s*[#>]/.test(query)) { setQuery(""); setSelectedIndex(0); }
        else if (paletteOpen) closePalette();
        else if (goToFile) registry.execute("go.file");
        else openPalette("");
      } else if (cmdOrCtrl && !event.shiftKey && !event.altKey && !event.isComposing
        && event.key.toLowerCase() === "s" && registry.getCommand("file.save")?.disabled !== true) {
        event.preventDefault();
        event.stopPropagation();
        registry.execute("file.save");
      } else if (cmdOrCtrl && !event.shiftKey && !event.altKey && !event.isComposing && !event.repeat && event.key.toLowerCase() === "w") {
        const target = event.target instanceof Element ? event.target : null;
        const insideMonaco = target !== null && target.closest(".monaco-editor") !== null;
        const closeFromField = !insideMonaco && target !== null && target.closest("input, textarea") !== null;
        // Monaco has no tab-close command of its own; Ctrl/Cmd+W stays the workbench's guarded close action.
        if (closeFromField || insideMonaco || target === null || target.closest("select, [contenteditable]:not([contenteditable='false'])") === null) {
          event.preventDefault();
          event.stopPropagation();
          registry.execute("file.close");
        }
      } else if (historyKey(event) !== null) {
        // The workbench's own undo and redo, except where the browser or the code editor owns the key.
        const direction = historyKey(event)!;
        const target = event.target instanceof Element ? event.target : null;
        if (target !== null && !keepsHistoryKey(target, direction === "redo")) {
          event.preventDefault();
          event.stopPropagation();
          typedTextTaken(document);
          registry.execute(direction === "redo" ? "edit.redo" : "edit.undo");
        }
      } else if (event.key === "Escape" && menuOpen) {
        event.preventDefault();
        setMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  };

  useEffect(() => {
    if (!menuOpen || typeof document === "undefined") return;
    const onPointerDown = (event: MouseEvent): void => {
      if (menuWrapRef.current !== null && event.target instanceof Node && !menuWrapRef.current.contains(event.target)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [menuOpen]);

  const keptCommand = useRef(createKeptCommands());
  const defaultRegistry = useMemo(() => {
    const standard = createWorkbenchCommands({
      layout,
      ...(tabs === undefined ? {} : { tabs }),
      ...(workspace === undefined ? {} : { workspace }),
      ...(onNewBoard === undefined ? {} : { onNewBoard }),
      ...(onOpenPreferences === undefined ? {} : { onOpenPreferences }),
      onOpenProject: onOpenProject ?? (() => { triggerHostButton("#open-project"); }),
      onReopenProject: () => { triggerHostButton("#reopen-project"); },
      ...(onToggleTileset === undefined ? {} : { onToggleTileset }),
      onSaveAll: () => {
        if (workspace !== undefined) void workspace.saveAll();
      },
      onSaveAs: () => {
        if (workspace !== undefined && tabs !== undefined) {
          const activeKey = tabs.getSnapshot().active;
          const active = activeKey === null ? undefined : workspace.documents().find((doc) => doc.identity.key === activeKey);
          if (active !== undefined) void workspace.saveAs(active);
        }
      },
      onRevert: () => {
        if (workspace !== undefined && tabs !== undefined) {
          const activeKey = tabs.getSnapshot().active;
          const active = activeKey === null ? undefined : workspace.documents().find((doc) => doc.identity.key === activeKey);
          if (active !== undefined) void workspace.revert(active);
        }
      },
      onCloseActive: () => {
        if (tabs !== undefined) {
          const activeKey = tabs.getSnapshot().active;
          if (activeKey !== null) void tabs.close(activeKey);
        }
      },
      onUndo: () => {
        if (workspace !== undefined && tabs !== undefined) {
          const activeKey = tabs.getSnapshot().active;
          const active = activeKey === null ? undefined : workspace.documents().find((doc) => doc.identity.key === activeKey);
          if (active !== undefined) workspace.undo(active);
        }
      },
      onRedo: () => {
        if (workspace !== undefined && tabs !== undefined) {
          const activeKey = tabs.getSnapshot().active;
          const active = activeKey === null ? undefined : workspace.documents().find((doc) => doc.identity.key === activeKey);
          if (active !== undefined) workspace.redo(active);
        }
      },
      onOpenPalette: (prefix) => openPalette(prefix),
    });
    const symbolCommands: WorkbenchCommand[] = symbols === undefined ? [] : [{
      id: "go.symbolInProject",
      category: "Go",
      label: "Go to Symbol in Project…",
      shortcut: "Ctrl+T",
      description: "Find a function, class or label in any of the game's programs by name, and open it. Lists the declarations each program makes in its own text, matching the typed text anywhere in the name, ignoring case; the same as typing # in the command palette.",
      run: () => openPalette("#"),
    }];
    const helpCommands: WorkbenchCommand[] = [
      {
        id: "help.rpgcodeReference",
        category: "Help",
        label: "Open RPGCode Quick Reference",
        run: () => {
          if (!openProgramReference(lastProgramViewRef.current, () => layout?.show("tileset"))) {
            setHelpNotice("Open a program to search and insert RPGCode built-ins.");
            queueMicrotask(() => menuButtonRef.current?.focus());
          }
        },
      },
      {
        id: "help.manual",
        category: "Help",
        label: "Open RPGCode authoring guide",
        run: () => setHelpDocument({ title: "RPGCode program authoring", markdown: AUTHORING_GUIDE_MARKDOWN }),
      },
      ...[
        { id: "help.newProject", topic: CREATOR_HELP.newProject },
        { id: "help.boardPainting", topic: CREATOR_HELP.boardPainting },
        { id: "help.charactersAndNpcs", topic: CREATOR_HELP.charactersAndNpcs },
        { id: "help.items", topic: CREATOR_HELP.items },
        { id: "help.eventsAndDialogue", topic: CREATOR_HELP.eventsAndDialogue },
        { id: "help.visibleEnemyBattles", topic: CREATOR_HELP.visibleEnemyBattles },
        { id: "help.play", topic: CREATOR_HELP.play },
        { id: "help.export", topic: CREATOR_HELP.export },
      ].map(({ id, topic }): WorkbenchCommand => ({
        id,
        category: "Help",
        label: topic.title,
        run: () => setHelpDocument(topic),
      })),
      {
        id: "help.saving",
        category: "Help",
        label: "Saving and external file changes",
        run: () => setHelpDocument({ title: "Saving and external file changes", markdown: SAVING_HELP_MARKDOWN }),
      },
      {
        id: "help.lightsShading",
        category: "Help",
        label: "Lights and shading on a board",
        run: () => setHelpDocument({ title: "Lights and shading on a board", markdown: LIGHTS_SHADING_HELP_MARKDOWN }),
      },
      {
        id: "help.bitmapFont",
        category: "Help",
        label: "Drawing a bitmap font",
        run: () => setHelpDocument({ title: "Drawing a bitmap font", markdown: BITMAP_FONT_HELP_MARKDOWN }),
      },
      {
        id: "help.testingPackaging",
        category: "Help",
        label: "Testing and packaging",
        run: () => setHelpDocument({ title: "Testing and packaging your game", markdown: TESTING_PACKAGING_HELP_MARKDOWN }),
      },
      {
        id: "help.drawingTiles",
        category: "Help",
        label: "Drawing tiles",
        run: () => setHelpDocument({ title: "Drawing tiles", markdown: DRAWING_TILES_HELP_MARKDOWN }),
      },
      {
        id: "help.effects",
        category: "Help",
        label: "Items, enemies and effects",
        run: () => setHelpDocument({ title: "Items, enemies and effects", markdown: EFFECTS_HELP_MARKDOWN }),
      },
      {
        id: "help.whatsNew",
        category: "Help",
        label: "What's New",
        run: () => setHelpDocument({ title: "What's New", markdown: WHATS_NEW_MARKDOWN }),
      },
    ];
    // What the bar's own commands act on. Only Toggle Tileset also goes through the drawer's handler, which changes
    // as a board comes to the front. The host's `extraCommands` keep the identity the host gave them.
    const target = [layout, tabs, workspace, onNewBoard, onOpenPreferences, onOpenProject, symbols];
    const keep = (command: WorkbenchCommand): WorkbenchCommand =>
      keptCommand.current(command, command.id === "view.toggle.tileset" ? [...target, onToggleTileset] : target);
    return createCommandRegistry([...[...standard, ...symbolCommands].map(keep), ...extraCommands, ...helpCommands.map(keep)]);
  }, [layout, tabs, workspace, onNewBoard, onOpenPreferences, onOpenProject, onToggleTileset, extraCommands, symbols]);

  const registry = externalRegistry ?? defaultRegistry;
  const commandsSnapshot = useDocumentSnapshot(registry);
  const menuRevision = useRef(0);
  const publishedMenus = useRef(createPublishedNativeMenus());
  useEffect(() => {
    if (nativeMenu === undefined) return;
    const commands = commandsSnapshot
      .filter((command) => !["file.openProject", "file.associationGuide", "file.cancelProjectOpen"].includes(command.id))
      .map((command) => ({
        id: command.id,
        category: command.category,
        label: command.label,
        enabled: command.disabled !== true,
        shortcut: command.shortcut ?? null,
        keys: command.keys ?? null,
      }));
    const snapshot: NativeMenuSnapshot = { revision: ++menuRevision.current, commands };
    publishedMenus.current.record(snapshot.revision, new Map(commandsSnapshot.map((command) => [command.id, command])));
    nativeMenu.publish(snapshot);
  }, [nativeMenu, commandsSnapshot]);
  useEffect(() => {
    if (nativeMenu === undefined) return;
    return () => {
      const retired = { revision: ++menuRevision.current, commands: [] };
      publishedMenus.current = createPublishedNativeMenus();
      nativeMenu.publish(retired);
    };
  }, [nativeMenu]);
  useEffect(() => {
    if (nativeMenu === undefined) return;
    return nativeMenu.onCommand(({ id, revision }) => {
      const command = resolvePublishedNativeMenuCommand(id, revision, publishedMenus.current, registry);
      const commandBar = commandBarRef.current;

      if (command === null || commandBar === null || !commandBar.isConnected
        || commandBar.closest("[inert]") !== null
        // The Help menu's About links are the same as the ones in the About dialog, so they work over it too.
        || document.querySelector(ABOUT_LINK_IDS.has(id)
          ? '[role="dialog"][aria-modal="true"]:not(.tkr-about), dialog[open]:not(.tkr-about)'
          : '[role="dialog"][aria-modal="true"], dialog[open]') !== null) return;
      registry.execute(id);
    });
  }, [nativeMenu, registry]);
  useLayoutEffect(bindKeyboard, [paletteOpen, menuOpen, registry, query]);
  const contextSources: readonly CommandRegistry[] = contextCommands === undefined ? EMPTY_SOURCES
    : "getCommands" in contextCommands ? [contextCommands as CommandRegistry] : contextCommands as readonly CommandRegistry[];
  const contextKey = contextSources.length;
  const contextSourcesRef = useRef(contextSources);
  const forwardedCommand = useRef(createForwardedCommands());
  const contextBindings = useRef<{
    registry: CommandRegistry | null;
    sources: readonly CommandRegistry[];
    registrations: Map<CommandRegistry, {
      sourceCommands: readonly WorkbenchCommand[];
      commands: readonly WorkbenchCommand[];
      unsubscribe: () => void;
      unregister: Map<string, () => void>;
      stop: () => void;
    }>;
    baseCommands: Map<string, WorkbenchCommand | undefined>;
  }>({
    registry: null,
    sources: EMPTY_SOURCES,
    registrations: new Map(),
    baseCommands: new Map(),
  });
  useLayoutEffect(() => {
    const bindings = contextBindings.current;
    const winnersFor = (sources: readonly CommandRegistry[]): Map<string, { source: CommandRegistry; command: WorkbenchCommand }> => {
      const winners = new Map<string, { source: CommandRegistry; command: WorkbenchCommand }>();
      for (const source of sources) {
        const binding = bindings.registrations.get(source);
        if (binding === undefined) continue;
        for (const command of binding.commands) winners.set(command.id, { source, command });
      }
      return winners;
    };
    const previousSources = bindings.registry === registry ? bindings.sources : EMPTY_SOURCES;
    const previousWinners = winnersFor(previousSources);
    if (bindings.registry !== registry) {
      for (const binding of bindings.registrations.values()) binding.stop();
      bindings.registrations.clear();
      bindings.baseCommands.clear();
      bindings.registry = registry;
      bindings.sources = EMPTY_SOURCES;
    }
    contextSourcesRef.current = contextSources;
    const restoreAffectedCommands = (ids: ReadonlySet<string>): void => {
      if (ids.size === 0) return;
      const winners = new Map<string, WorkbenchCommand>();
      for (const source of contextSourcesRef.current) {
        const binding = bindings.registrations.get(source);
        if (binding === undefined) continue;
        for (const command of binding.commands) {
          if (ids.has(command.id)) winners.set(command.id, command);
        }
      }
      for (const id of ids) {
        if (winners.has(id)) continue;
        const baseCommand = bindings.baseCommands.get(id);
        if (baseCommand !== undefined) winners.set(id, baseCommand);
      }
      if (winners.size > 0) registry.registerMany([...winners.values()]);
    };
    for (const [source, binding] of bindings.registrations) {
      if (contextSources.includes(source)) continue;
      const affectedIds = new Set(binding.commands.map((command) => command.id));
      binding.stop();
      bindings.registrations.delete(source);
      restoreAffectedCommands(affectedIds);
    }
    for (const source of contextSources) {
      if (bindings.registrations.has(source)) continue;
      const binding = {
        sourceCommands: EMPTY_COMMANDS as readonly WorkbenchCommand[],
        commands: EMPTY_COMMANDS as readonly WorkbenchCommand[],
        unsubscribe: (): void => {},
        unregister: new Map<string, () => void>(),
        stop: (): void => {
          binding.unsubscribe();
          for (const unregister of binding.unregister.values()) unregister();
          binding.unregister.clear();
        },
      };
      const update = (): void => {
        const sourceCommands = source.getCommands();
        const previous = new Map(binding.sourceCommands.map((command) => [command.id, command]));
        const next = new Map(sourceCommands.map((command) => [command.id, command]));
        const commands = new Map(binding.commands.map((command) => [command.id, command]));
        const affectedIds = new Set([...previous.keys(), ...next.keys()]);
        for (const id of [...affectedIds]) {
          if (previous.get(id) === next.get(id)) affectedIds.delete(id);
        }
        if (affectedIds.size === 0) return;
        for (const id of affectedIds) {
          if (!bindings.baseCommands.has(id)) bindings.baseCommands.set(id, registry.getCommand(id));
          binding.unregister.get(id)?.();
          binding.unregister.delete(id);
          const sourceCommand = next.get(id);
          if (sourceCommand === undefined) {
            commands.delete(id);
            continue;
          }
          const command = forwardedCommand.current(source, sourceCommand);
          commands.set(id, command);
          binding.unregister.set(id, registry.registerMany([command]));
        }
        binding.sourceCommands = sourceCommands;
        binding.commands = [...commands.values()];
        restoreAffectedCommands(affectedIds);
      };
      bindings.registrations.set(source, binding);
      binding.unsubscribe = source.subscribe(update);
      update();
    }
    const currentWinners = winnersFor(contextSources);
    const changedWinnerIds = new Set<string>();
    for (const id of new Set([...previousWinners.keys(), ...currentWinners.keys()])) {
      const previous = previousWinners.get(id);
      const current = currentWinners.get(id);
      if (previous?.source !== current?.source || previous?.command !== current?.command) changedWinnerIds.add(id);
    }
    restoreAffectedCommands(changedWinnerIds);
    bindings.sources = [...contextSources];
  }, [registry, contextKey, ...contextSources]);
  useLayoutEffect(() => () => {
    const bindings = contextBindings.current;
    if (bindings.registry !== registry) return;
    for (const binding of bindings.registrations.values()) binding.stop();
    bindings.registrations.clear();
    bindings.registry = null;
  }, [registry]);
  useEffect(() => {
    const workbench = commandBarRef.current?.closest<HTMLElement>(".tkr-workbench");
    const scope = workbench?.closest<HTMLElement>(".tkr-web-shell") ?? workbench;
    if (scope !== null && scope !== undefined) return connectEditorCommands(scope, registry);
  }, [registry]);

  const symbolMode = symbols !== undefined && query.startsWith("#");
  const [symbolResults, setSymbolResults] = useState<{ readonly query: string; readonly items: readonly WorkbenchCommand[]; readonly message: string | null } | null>(null);
  useEffect(() => {
    if (!paletteOpen || !symbolMode || symbols === undefined) return;
    let current = true;
    const wanted = query.slice(1).trim();
    const timer = setTimeout(() => {
      void symbols.search(wanted).then((answer) => {
        if (!current) return;
        if (!answer.ok) {
          setSymbolResults({ query, items: [], message: answer.message });
          return;
        }
        const items = answer.symbols.slice(0, SYMBOL_LIMIT).map((symbol, index): WorkbenchCommand => ({
          id: `symbol:${index}:${symbol.path}:${symbol.line}`,
          category: "Go",
          label: `${symbol.name} — ${symbol.path}:${symbol.line + 1}`,
          description: `${SYMBOL_LABELS[symbol.kind]} ${symbol.name}, declared in ${symbol.path} on line ${symbol.line + 1}.`,
          run: () => symbols.open(symbol),
        }));
        setSymbolResults({ query, items, message: null });
      });
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [paletteOpen, symbolMode, query, symbols]);
  const filtered = symbolMode ? (symbolResults?.items ?? []) : registry.filter(query, projectFiles, onOpenPath);
  const emptyText = !symbolMode
    ? "No matching commands or project files."
    : symbolResults === null || symbolResults.query !== query
      ? "Searching the project's programs…"
      : symbolResults.message ?? "No matching functions, classes or labels in the project's programs.";
  const clampedIndex = filtered.length === 0 ? 0 : Math.min(selectedIndex, filtered.length - 1);

  const selectedCommandId = filtered[clampedIndex]?.id;
  useEffect(() => {
    if (!paletteOpen) return;
    document.getElementById(`${paletteId}-option-${clampedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [paletteOpen, clampedIndex, selectedCommandId, paletteId]);

  const runCommand = (item: WorkbenchCommand): void => {
    if (item.disabled === true) return;
    const fromPalette = paletteOpen;
    // Closing a Help page returns the keyboard here.
    if (item.id.startsWith("help.")) {
      helpInvokerRef.current = fromPalette ? invokerRef.current : menuButtonRef.current;
    }
    if (fromPalette) {
      const invoker = invokerRef.current;
      closePalette(false);
      if (invoker !== null && invoker.isConnected) invoker.focus();
    } else {
      setMenuOpen(false);
      // Give host actions their real invoker before they open UI that owns focus and later returns it.
      menuButtonRef.current?.focus();
    }
    if (registry.getCommand(item.id) !== undefined) registry.execute(item.id);
    else if (item.id.startsWith("open:") || item.id.startsWith("symbol:")) void item.run();
  };

  const categoryItems = registry.byCategory(activeCategory);

  return (
    <div ref={commandBarRef} class="tkr-command-bar">
      <IconAction icon="save" label="Save" shortcut="Control+S" class="tkr-workbench-save"
        disabled={registry.getCommand("file.save")?.disabled !== false}
        onClick={() => registry.execute("file.save")} />
      {nativeMenu === undefined ? <div ref={menuWrapRef} class="tkr-app-menu-wrap">
        <button
          ref={menuButtonRef}
          type="button"
          class="tkr-app-menu-button"
          aria-label={menuIconUrl === undefined ? "Application menu" : undefined}
          aria-labelledby={menuIconUrl === undefined ? undefined : `${paletteId}-app-menu-label ${paletteId}-app-menu-purpose`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          title={menuTitle === undefined ? "Application menu" : `${menuTitle} · Application menu`}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          {menuIconUrl === undefined ? <span class="tkr-app-menu-icon" aria-hidden="true">☰</span> : (
            <>
              <span class="tkr-app-menu-brand-wrap" aria-hidden="true">
                <img class="tkr-app-menu-icon tkr-app-menu-brand" src={menuIconUrl} alt="" width={20} height={20} />
                <svg class="tkr-app-menu-indicator" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
                  <path d="M2 3h8M2 6h8M2 9h8" />
                </svg>
              </span>
              <span id={`${paletteId}-app-menu-label`} class="tkr-app-menu-label">Reawakened Editor</span>
              <span id={`${paletteId}-app-menu-purpose`} class="tkr-visually-hidden">Application menu</span>
            </>
          )}
        </button>
        {menuOpen ? (
          <div ref={menuPopupRef} class="tkr-app-menu-popup" role="menu" aria-label="Application menu">
            <div class="tkr-app-menu-categories">
              {COMMAND_CATEGORIES.map((category) => (
                <button
                  key={category}
                  type="button"
                  role="menuitem"
                  class={activeCategory === category ? "tkr-app-menu-category tkr-app-menu-category-active" : "tkr-app-menu-category"}
                  aria-haspopup="true"
                  aria-expanded={activeCategory === category}
                  onMouseEnter={() => setActiveCategory(category)}
                  onFocus={() => setActiveCategory(category)}
                  onClick={() => setActiveCategory(category)}
                >
                  <span>{category}</span>
                  <span class="tkr-app-menu-chevron" aria-hidden="true">›</span>
                </button>
              ))}
            </div>
            <div class="tkr-app-menu-submenu" role="menu" aria-label={`${activeCategory} menu`}>
              {categoryItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  class="tkr-app-menu-item"
                  disabled={item.disabled}
                  aria-label={item.disabled && item.disabledReason !== undefined ? item.label : undefined}
                  aria-describedby={!item.disabled || item.disabledReason === undefined ? undefined : `${paletteId}-menu-${item.id}-reason`}
                  onClick={() => runCommand(item)}
                >
                  <span>{item.label}</span>
                  {item.disabled && item.disabledReason !== undefined ? <span id={`${paletteId}-menu-${item.id}-reason`} class="tkr-command-palette-reason">{item.disabledReason}</span> : null}
                  {item.shortcut === undefined ? null : <kbd class="tkr-command-kbd">{item.shortcut}</kbd>}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div> : null}

      <button
        type="button"
        class="tkr-command-palette-trigger"
        aria-label="Command palette"
        aria-keyshortcuts="F1 Control+Shift+P"
        onClick={(event) => openPalette("", event.currentTarget)}
      >
        <span class="tkr-command-palette-trigger-text">{registry.getCommand("view.commandPalette")?.label ?? "Command Palette"}</span>
        <kbd class="tkr-command-kbd">Ctrl+Shift+P</kbd>
      </button>

      {paletteOpen ? (
        <div
          class="tkr-command-palette-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
          onClick={(event) => {
            if (event.target === event.currentTarget) closePalette();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              closePalette();
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              if (filtered.length > 0) setSelectedIndex((clampedIndex + 1) % filtered.length);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              if (filtered.length > 0) setSelectedIndex((clampedIndex - 1 + filtered.length) % filtered.length);
            } else if (event.key === "Enter" && filtered[clampedIndex] !== undefined) {
              event.preventDefault();
              runCommand(filtered[clampedIndex]!);
            }
          }}
        >
          <div class="tkr-command-palette-dialog">
            <div class="tkr-command-palette-header">
              <input
                ref={inputRef}
                type="search"
                role="combobox"
                list={undefined}
                aria-expanded="true"
                aria-autocomplete="list"
                aria-controls={`${paletteId}-results`}
                aria-activedescendant={filtered.length === 0 ? undefined : `${paletteId}-option-${clampedIndex}`}
                class="tkr-command-palette-input"
                aria-label="Search commands and files"
                aria-describedby={`${paletteId}-search-modes`}
                placeholder="Search workspace"
                value={query}
                onInput={(event) => {
                  setQuery(event.currentTarget.value);
                  setSelectedIndex(0);
                }}
              />
              <div id={`${paletteId}-search-modes`}><kbd>&gt;</kbd> Commands only{symbols === undefined ? null : <> · <kbd>#</kbd> Find symbols</>}</div>
            </div>
            <ul id={`${paletteId}-results`} class="tkr-command-palette-list" role="listbox" aria-label="Matching commands and files">
              {filtered.length === 0 ? (
                <li class="tkr-command-palette-empty" role="status">{emptyText}</li>
              ) : (
                filtered.map((item, index) => (
                  <li
                    key={item.id}
                    id={`${paletteId}-option-${index}`}
                    data-command-id={item.id}
                    role="option"
                    aria-selected={index === clampedIndex}
                    aria-disabled={item.disabled}
                    aria-describedby={item.disabledReason === undefined ? undefined : `${paletteId}-option-${index}-reason`}
                  >
                    <button
                      type="button"
                      class={index === clampedIndex ? "tkr-command-palette-option tkr-command-palette-option-active" : "tkr-command-palette-option"}
                      disabled={item.disabled}
                      onMouseEnter={() => setSelectedIndex(index)}
                      onClick={() => runCommand(item)}
                    >
                      <span class="tkr-command-palette-category">{item.category}</span>
                      <span class="tkr-command-palette-label">{item.label}</span>
                      {item.disabled === true && item.disabledReason !== undefined
                        ? <span id={`${paletteId}-option-${index}-reason`} class="tkr-command-palette-reason">{item.disabledReason}</span> : null}
                      {item.shortcut === undefined ? null : <kbd class="tkr-command-kbd">{item.shortcut}</kbd>}
                    </button>
                  </li>
                ))
              )}
            </ul>
          </div>
        </div>
      ) : null}
      {helpDocument === null ? null : (
        <HelpDocument
          title={helpDocument.title}
          markdown={helpDocument.markdown}
          invoker={helpInvokerRef}
          onClose={() => setHelpDocument(null)}
        />
      )}
      {helpNotice === null ? null : <p class="tkr-help-notice" role="status">{helpNotice}</p>}
    </div>
  );
}
