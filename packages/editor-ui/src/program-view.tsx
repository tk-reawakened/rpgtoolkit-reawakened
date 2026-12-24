import { useSaveState } from "./save-state.ts";
import {
  trackedText, copyTracked, changePendingText, applyTrackedChanges, mergePendingText, trackedRangeStart, trackedTextChanges, type TrackedText, type PendingText, type TextTree } from "./program-text.ts";
import {
  applyVisualEventAction,
  commandReference,
  createEditTracker,
  defineCommands,
  DEFAULT_PROGRAM_PREFERENCES,
  filterCommandReference,
  insertCommandEdit,
  insertHeaderCommand,
  projectVisualProgram,
  visualEventActionLabel,
  type TextEdit,
  type CommandReferenceEntry,
  type ConflictChoice,
  type ConflictResult,
  type EditTextCommand,
  type HistoryResult,
  type PendingEditWork,
  type PendingEdits,
  type ProgramCommand,
  type ProgramDocumentSnapshot,
  type ProgramPreferences,
  type SaveResult,
} from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited, LanguageConnectOptions, LanguageService } from "@tk-reawakened/platform-services";
import { createPortal } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { leaseLanguageClient, type LanguageClient, type LanguageLease } from "./language-client.ts";
import { createPlainTextSurface, type LanguageNavigation, type NavigationAction, type SurfaceDiagnostic, type TextChange, type TextSurface, type TextSurfaceFactory } from "./text-surface.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { HelpDocument, type HelpInvokerRef } from "./help-document.tsx";
import { onFieldDrafts, useNotSavedLine, useOwnPendingEdits } from "./field-drafts.tsx";
import { GONE, VisualEventPane, type VisualAssetPicker, type VisualEventAction, type VisualFieldEdit } from "./visual-event-pane.tsx";
import type { ViewDocument } from "./mount.ts";
import { reloadReason } from "./document-status.tsx";

/** The program document a view binds to. A host whose workbench owns history leaves `undo`/`redo` out. */
export interface ProgramViewDocument extends ViewDocument<ProgramDocumentSnapshot, ProgramCommand> {
  undo?(): HistoryResult | Promise<HistoryResult>;
  redo?(): HistoryResult | Promise<HistoryResult>;
}

/** The program-editor preferences in force, read by the view and told when they change. */
export interface ProgramPreferencesSource {
  get(): ProgramPreferences;
  subscribe(listener: () => void): () => void;
}

export interface ProgramViewProps {
  readonly doc: ProgramViewDocument;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  /** Where the view reports typing it has buffered, so Save, close and revert wait for it (#2613). */
  readonly pendingEdits?: PendingEdits;
  /** The code editor; a plain text area when the host gives none or it fails to start. */
  readonly createSurface?: TextSurfaceFactory;
  /** The host's language server door; the view edits without language features when absent. */
  readonly language?: LanguageService;
  /** The running project's main file, so the server can read the project; `null` leaves documents unassessed. */
  readonly project?: LanguageConnectOptions["project"];
  readonly preferences?: ProgramPreferencesSource;
  /** The quick reference; every first-party command by default. */
  readonly reference?: readonly CommandReferenceEntry[];
  /** How long, in milliseconds, a burst of typing may pause before it becomes one edit. */
  readonly settleMs?: number;
  /** Navigation only: bind the existing surface's one-based source revealer; `null` retires it on disposal. */
  readonly onRevealReady?: (reveal: ((line: number, column: number) => void) | null) => void;
  /** The host's shared asset picker (T-05); typed asset fields in the visual events pane offer it when present. */
  readonly pickAsset?: VisualAssetPicker;
  /**
   * The workbench's right drawer for this view. When given, the quick reference lives there, as VS Code keeps such
   * panels in its side bar, and the text keeps the editor's full width (owner, 2026-12-16).
   */
  readonly inspector?: HTMLElement;
  /** Open another program of the project at a zero-based position (TOOL-14); absent keeps navigation in this program. */
  readonly openLocation?: (uri: string, line: number, character: number) => void;
  /** The workbench's right drawer, where the quick reference lives when `inspector` is given. */
  readonly inspectorDrawer?: InspectorDrawer;
}

/** The workbench's right drawer as an editor sees it: closing the quick reference closes the drawer (TOOL-10). */
export interface InspectorDrawer {
  isOpen(): boolean;
  show(): void;
  hide(): void;
  subscribe(listener: () => void): () => void;
}

interface BookmarkRow {
  readonly name: string;
  readonly kind: string;
  readonly line: number;
  /** The 0-based last line of the symbol's extent (TOOL-15); its own line when it has no block. */
  readonly endLine: number;
}

/** LSP symbol kinds the bookmark list names (docs/spec/engine/rpgcode-tooling.md#tool-10). */
const SYMBOL_KINDS: Readonly<Record<number, string>> = { 5: "Class", 6: "Method", 8: "Field", 12: "Function", 15: "Comment", 20: "Label" };

interface SymbolNode {
  readonly name: string;
  readonly kind: number;
  readonly range: { readonly start: { readonly line: number }; readonly end?: { readonly line: number } };
  readonly children?: readonly SymbolNode[];
}

function flatten(symbols: readonly SymbolNode[]): BookmarkRow[] {
  const rows: BookmarkRow[] = [];
  const visit = (nodes: readonly SymbolNode[]): void => {
    for (const node of nodes) {
      const line = node.range.start.line;
      rows.push({ name: node.name, kind: SYMBOL_KINDS[node.kind] ?? "Symbol", line, endLine: Math.max(line, node.range.end?.line ?? line) });
      if (node.children !== undefined) visit(node.children);
    }
  };
  visit(symbols);
  return rows.sort((left, right) => left.line - right.line);
}

/** The kinds whose extent names where the cursor is (TOOL-15). */
const ENCLOSING_KINDS: ReadonlySet<string> = new Set(["Class", "Function", "Method"]);

/** The class and function or method whose extent holds the 0-based `line`, outermost first (TOOL-15). */
export function enclosingSymbols(rows: readonly { readonly name: string; readonly kind: string; readonly line: number; readonly endLine: number }[], line: number): string[] {
  return rows
    .filter((row) => ENCLOSING_KINDS.has(row.kind) && row.line <= line && line <= row.endLine)
    .sort((left, right) => left.line - right.line || right.endLine - left.endLine)
    .map((row) => row.name);
}
/** Recover the inverse of a sequential text command while its pre-undo text is available. */
function inverseTextEdits(base: string, expected: string, command: EditTextCommand): TextChange[] | null {
  let text = base;
  const removed: string[] = [];
  for (const edit of command.edits) {
    if (edit.from < 0 || edit.to < edit.from || edit.to > text.length) return null;
    removed.push(text.slice(edit.from, edit.to));
    text = text.slice(0, edit.from) + edit.text + text.slice(edit.to);
  }
  if (text !== expected) return null;
  const inverse: TextChange[] = [];
  for (let index = command.edits.length - 1; index >= 0; index -= 1) {
    const edit = command.edits[index]!;
    inverse.push({ from: edit.from, to: edit.from + edit.text.length, text: removed[index]! });
  }
  return inverse;
}


/** The typing a burst may last before it is applied even with no pause, so the dirty mark and undo stay close to the text. */
const MAX_BURST_MS = 3000;
const SETTLE_MS = 600;
const BOOKMARK_MS = 300;

/** One LSP document is opened once, even when several editor views lease it. */
interface OpenLanguageDocument {
  refs: number;
  version: number;
  sent: string;
  bookmarkRefreshers: Set<() => void>;
}

const openLanguageDocuments = new WeakMap<LanguageClient, Map<string, OpenLanguageDocument>>();

function acquireLanguageDocument(client: LanguageClient, uri: string, text: string): OpenLanguageDocument {
  let documents = openLanguageDocuments.get(client);
  if (documents === undefined) {
    documents = new Map();
    openLanguageDocuments.set(client, documents);
  }
  const existing = documents.get(uri);
  if (existing !== undefined) {
    existing.refs += 1;
    return existing;
  }
  const opened: OpenLanguageDocument = { refs: 1, version: 1, sent: text, bookmarkRefreshers: new Set() };
  documents.set(uri, opened);
  client.notify("textDocument/didOpen", { textDocument: { uri, languageId: "rpgcode", version: 1, text } });
  return opened;
}

function releaseLanguageDocument(client: LanguageClient, uri: string): void {
  const documents = openLanguageDocuments.get(client);
  const opened = documents?.get(uri);
  if (documents === undefined || opened === undefined) return;
  opened.refs -= 1;
  if (opened.refs > 0) return;
  documents.delete(uri);
  if (documents.size === 0) openLanguageDocuments.delete(client);
  try {
    client.notify("textDocument/didClose", { textDocument: { uri } });
  } catch {
    // The server is already gone.
  }
}

interface QueuedSaveStage {
  readonly pending: PendingText | null;
}

interface Control {
  surface: TextSurface | null;
  document: TrackedText;
  visible: TrackedText;
  pending: PendingText | null;
  nextTextId: number;
  documentKey: string;
  burstStart: number;
  timer: ReturnType<typeof setTimeout> | null;
  bookmarkTimer: ReturnType<typeof setTimeout> | null;
  bookmarkRequest: number;
  lsp: { readonly client: LanguageClient; readonly uri: string; readonly document: OpenLanguageDocument } | null;
}

let viewsMade = 0;
/** window/showMessage has no document URI. Attribute a refusal only when one view is formatting. */
const formattingRequests = new WeakMap<LanguageClient, Set<object>>();

/**
 * The RPGCode program editor (T-40, story 11.7). The document is the one copy of the text; the code editor is a surface
 * that shows it. Typing is buffered into one edit per burst and handed to the document; undo, redo, the header and the
 * command insertion go to the document and come back to the surface. The language server is a helper: if it is absent or
 * stops, the text still edits, undoes, saves and reopens (docs/spec/engine/rpgcode-tooling.md#tool-10).
 */
interface ProgramCommandContext {
  readonly canSave: boolean;
  readonly canEdit: boolean;
  readonly showBookmarks: boolean;
  /** Distraction-free mode hides or covers an open reference, wherever it is. */
  readonly referenceOnScreen: boolean;
  readonly showVisualEvents: boolean;
  readonly canUseDisk: true | string;
  readonly hasChosen: boolean;
  save(): void;
  insertHeader(): void;
  toggleBookmarks(): void;
  toggleReference(): void;
  toggleVisualEvents(): void;
  focusMode(): void;
  exitFocus(): void;
  keepMine(): void;
  useDisk(): void;
  closeReference(): void;
  insertChosen(): void;
  openChosenHelp(): void;
  /** Whether the code editor can navigate: `true`, or why not. */
  readonly canNavigate: true | string;
  navigate(action: NavigationAction): void;
  openDocumentation(): void;
  /** Whether the code editor has sticky scroll: `true`, or why not. */
  readonly canStickyScroll: true | string;
  toggleStickyScroll(): void;
}

/** `true` while the creator can see the command chosen in the reference; otherwise the next step to take. */
const chosenOnScreen = (context: Pick<ProgramCommandContext, "referenceOnScreen" | "hasChosen">): true | string =>
  !context.referenceOnScreen ? "Open command reference" : context.hasChosen || "Choose command first";

const PROGRAM_COMMANDS = defineCommands<ProgramCommandContext>([
  { id: "program.save", label: "Save", description: "Write this program as it is now. Nothing is written when it is read only.", category: "File",
    enabled: (context) => context.canSave || "The program is read only.", run: (context) => context.save() },
  { id: "program.insertHeader", label: "Insert header", description: "Insert the program header at the top as one undoable edit. Nothing is saved until Save.", category: "Edit",
    enabled: (context) => context.canEdit || "The program is read only.", run: (context) => context.insertHeader() },
  { id: "program.toggleBookmarks", label: "Bookmarks", description: "Show or hide the functions, labels and comments list. Nothing in the program changes.", category: "View",
    run: (context) => context.toggleBookmarks() },
  { id: "program.toggleReference", label: "Command reference", description: "Show or hide the RPGCode quick reference beside the program. Nothing in the program changes.", category: "View",
    run: (context) => context.toggleReference() },
  { id: "program.toggleVisualEvents", label: "Visual events", description: "Show or hide the visual event builder for this program's recognised calls. Nothing in the program changes.", category: "View",
    run: (context) => context.toggleVisualEvents() },
  { id: "program.focusMode", label: "Distraction-free", description: "Hide the toolbar and other panels so only the program shows. Nothing in the program changes.", category: "View",
    run: (context) => context.focusMode() },
  { id: "program.exitFocus", label: "Program: Exit distraction-free mode (Esc)", description: "Show the program toolbar and panels again. Nothing in the program changes.", category: "View",
    run: (context) => context.exitFocus() },
  { id: "program.keepMine", label: "Keep my version", description: "Answer the disk conflict with the program in this editor. The version on disk is not read.", category: "File",
    run: (context) => context.keepMine() },
  { id: "program.useDisk", label: "Use the version on disk", description: "Replace the program in this editor with the file's version on disk.", category: "File",
    enabled: (context) => context.canUseDisk, run: (context) => context.useDisk() },
  { id: "program.closeReference", label: "Close reference", description: "Hide the RPGCode quick reference. Nothing in the program changes.", category: "View",
    run: (context) => context.closeReference() },
  { id: "program.insertCommand", label: "Insert command", description: "Insert the chosen command at the cursor as one undoable edit. Nothing is saved until Save.", category: "Edit",
    enabled: (context) => !context.canEdit ? "Program read only" : chosenOnScreen(context), run: (context) => context.insertChosen() },
  { id: "program.commandHelp", label: "Command help", description: "Read the selected RPGCode command's help.", category: "Help",
    enabled: (context) => chosenOnScreen(context), run: (context) => context.openChosenHelp() },
  // TOOL-14 navigation. Monaco binds the keys itself (F12, Alt+F12, Shift+F12, Ctrl/Cmd+Shift+O); these list them.
  { id: "program.goToDefinition", label: "Go to Definition (F12)", category: "Go",
    description: "Jump to the function the call under the cursor runs, opening its program in its own tab when another program defines it. On a built-in command, show it in the quick reference instead. Nothing in the program changes.",
    enabled: (context) => context.canNavigate, run: (context) => context.navigate("definition") },
  { id: "program.peekDefinition", label: "Peek Definition (Alt+F12)", category: "Go",
    description: "Show the function the call under the cursor runs in a read-only preview inside this program, without leaving it. Choosing a line there opens that program. Nothing in the program changes.",
    enabled: (context) => context.canNavigate, run: (context) => context.navigate("peekDefinition") },
  { id: "program.findReferences", label: "Find All References (Shift+F12)", category: "Go",
    description: "List every call of the function under the cursor in every program of the game, in a preview inside this program. Choosing one opens its program at the call. The search reads each program once, when asked; nothing changes.",
    enabled: (context) => context.canNavigate, run: (context) => context.navigate("references") },
  { id: "program.goToSymbol", label: "Go to Symbol in Program (Ctrl+Shift+O)", category: "Go",
    description: "Pick a function, class, label or comment bookmark of this program by name and move the cursor to it. Nothing in the program changes.",
    enabled: (context) => context.canNavigate, run: (context) => context.navigate("symbol") },
  { id: "program.toggleStickyScroll", label: "Toggle Sticky Scroll", category: "View",
    description: "Pin, or stop pinning, the first lines of the functions and blocks you are scrolling through at the top of the program, at most five, outermost first. It applies to every program editor on the page. Nothing in the program changes.",
    enabled: (context) => context.canStickyScroll, run: (context) => context.toggleStickyScroll() },
  { id: "program.openDocumentation", label: "Open Documentation for Command", category: "Help",
    description: "Show the built-in command under the cursor in the RPGCode quick reference, in the right drawer. Does nothing when the word under the cursor is not a built-in command.",
    run: (context) => context.openDocumentation() },
]);

/** The quick reference entry spelled `name`, ignoring ASCII case, as RPGCode names are. */
function entryNamed(entries: readonly CommandReferenceEntry[], name: string): CommandReferenceEntry | undefined {
  const wanted = name.toLowerCase();
  return entries.find((entry) => entry.name.toLowerCase() === wanted);
}

export function ProgramView({ doc, capabilities, onEdited, pendingEdits: givenPendingEdits, createSurface, language, project, preferences, reference, settleMs, onRevealReady, pickAsset, inspector, openLocation, inspectorDrawer }: ProgramViewProps) {
  const saveState = useSaveState();
  const snapshot = useDocumentSnapshot(doc);
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-program-${viewsMade}`;
  });
  const [initialControl] = useState<Control>(() => {
    let nextTextId = 1;
    const initial = trackedText(snapshot.text, () => nextTextId++);
    return {
      surface: null,
      document: initial,
      visible: initial,
      pending: null,
      nextTextId,
      documentKey: doc.identity.key,
      burstStart: 0,
      timer: null,
      bookmarkTimer: null,
      bookmarkRequest: 0,
      lsp: null,
    };
  });
  const control = useRef(initialControl);
  const host = useRef<HTMLDivElement>(null);
  const pendingEdits = useOwnPendingEdits(givenPendingEdits);
  const [showVisualEvents, setShowVisualEvents] = useState(false);
  const [visualError, setVisualError] = useState<string | null>(null);
  const visualEventsMounted = useRef(false);
  /** The latest edits made by the visual events' own boxes, each by the text it was made in. */
  const fieldEdits = useRef(new Map<string, { readonly edit: TextEdit; readonly after: string }>());
  const referenceSearch = useRef<HTMLInputElement>(null);
  const referenceToggleId = `${ids}-reference-toggle`;
  const drawer = inspector === undefined ? undefined : inspectorDrawer;
  const openReference = (): void => {
    // Distraction-free mode covers the whole workbench, so opening the reference ends it: otherwise nothing would show.
    setFocusMode(false);
    if (drawer === undefined) {
      setShowReference(true);
      queueMicrotask(() => referenceSearch.current?.focus());
      return;
    }
    drawer.show();
    // The workbench unhides the drawer in its own render; a hidden field cannot take the focus.
    setTimeout(() => referenceSearch.current?.focus(), 0);
  };
  const closeReference = (): void => {
    if (drawer === undefined) setShowReference(false);
    else drawer.hide();
    queueMicrotask(() => document.getElementById(referenceToggleId)?.focus());
  };
  const tracker = useMemo(() => createEditTracker(), []);
  const commandQueue = useRef<Promise<void>>(Promise.resolve());
  const queuedCommands = useRef(0);
  const queuedSaveBoundaries = useRef(0);
  const queuedHistoryCommands = useRef(0);
  const historyQueued = useRef(false);
  const queuedSaveStages = useRef<QueuedSaveStage[]>([]);
  const historyRevisions = useRef(new Map<string, readonly TextTree[]>());
  const enqueueCommand = <T,>(operation: () => Promise<T>): Promise<T> => {
    queuedCommands.current += 1;
    const result = commandQueue.current.then(operation);
    commandQueue.current = result.then(
      () => { queuedCommands.current -= 1; if (queuedCommands.current === 0) historyRevisions.current.clear(); },
      () => { queuedCommands.current -= 1; if (queuedCommands.current === 0) historyRevisions.current.clear(); },
    );
    return result;
  };
  const latest = useRef({ doc, snapshot, onEdited });
  latest.current = { doc, snapshot, onEdited };

  const [prefs, setPrefs] = useState<ProgramPreferences>(() => preferences?.get() ?? DEFAULT_PROGRAM_PREFERENCES);
  const [message, setMessage] = useState<string | null>(null);
  const [languageNote, setLanguageNote] = useState<string | null>(null);
  const [languageStatus, setLanguageStatus] = useState<string | null>(null);
  const [surfaceNote, setSurfaceNote] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [bookmarks, setBookmarks] = useState<readonly BookmarkRow[]>([]);
  const [cursorLine, setCursorLine] = useState(0);
  const [problems, setProblems] = useState(0);
  const [inlineReference, setShowReference] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(() => drawer?.isOpen() ?? true);
  useEffect(() => {
    if (drawer === undefined) return undefined;
    setDrawerOpen(drawer.isOpen());
    return drawer.subscribe(() => setDrawerOpen(drawer.isOpen()));
  }, [drawer]);
  const showReference = drawer === undefined ? inlineReference : drawerOpen;
  const [showBookmarks, setShowBookmarks] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [query, setQuery] = useState("");
  const [chosen, setChosen] = useState<CommandReferenceEntry | null>(null);
  const [commandHelp, setCommandHelp] = useState<CommandReferenceEntry | null>(null);
  const helpInvoker = useRef<HelpInvokerRef["current"]>(null);
  const [resolving, setResolving] = useState(false);
  const entries = useMemo(() => reference ?? commandReference(), [reference]);
  const visible = useMemo(() => filterCommandReference(entries, query), [entries, query]);
  // A command the search has filtered out is no longer on screen, so Insert and Help must not still act on it.
  const search = (next: string): void => {
    setQuery(next);
    if (chosen !== null && !filterCommandReference(entries, next).includes(chosen)) setChosen(null);
  };
  // TOOL-14: where a definition, reference or built-in leads. The surface keeps one object; it reads the latest props.
  const navigationTargets = useRef({ entries, openLocation });
  navigationTargets.current = { entries, openLocation };
  const showCommand = useRef<(name: string) => void>(() => undefined);
  showCommand.current = (name) => {
    const entry = entryNamed(entries, name);
    if (entry === undefined) return;
    setQuery(entry.name);
    setChosen(entry);
    openReference();
  };
  const navigationRef = useRef<LanguageNavigation>({
    open: (target, line, character) => {
      const open = navigationTargets.current.openLocation;
      if (open === undefined) setLanguageStatus("This editor cannot open another program from here. Open it from the Files panel.");
      else open(target, line, character);
    },
    documentation: (name) => {
      const entry = entryNamed(navigationTargets.current.entries, name);
      return entry === undefined ? null : `${entry.syntax}\n\n${entry.summary ?? "No description yet."}`;
    },
    showDocumentation: (name) => showCommand.current(name),
  });
  const readOnly = snapshot.readOnly !== null;
  const settle = settleMs ?? SETTLE_MS;

  const trackForVisualSource = (): TrackedText | null => {
    const ctl = control.current;
    if (ctl.documentKey !== doc.identity.key) return null;
    if (ctl.document.text === snapshot.text) return ctl.document;
    if (ctl.pending?.base.text === snapshot.text) return ctl.pending.base;
    return ctl.visible.text === snapshot.text ? ctl.visible : null;
  };
  // Capture the identities of the text the pane shows; a Monaco blur may commit typing before the button click.
  const visualTrack = useMemo(() => showVisualEvents ? trackForVisualSource() : null, [doc, snapshot.text, showVisualEvents]);

  // --- text identity: the surface follows the document, and typing becomes commands -----------------------------------

  const sendToServer = (): void => {
    const lsp = control.current.lsp;
    const surface = control.current.surface;
    if (lsp === null || surface === null) return;
    const text = surface.getText();
    const document = lsp.document;
    if (text === document.sent) return;
    document.version += 1;
    document.sent = text;
    lsp.client.notify("textDocument/didChange", { textDocument: { uri: lsp.uri, version: document.version }, contentChanges: [{ text }] });
    for (const refresh of document.bookmarkRefreshers) refresh();
  };

  const refreshBookmarks = (): void => {
    const lsp = control.current.lsp;
    if (lsp === null) return;
    const request = ++control.current.bookmarkRequest;
    void lsp.client
      .request<readonly SymbolNode[] | null>("textDocument/documentSymbol", { textDocument: { uri: lsp.uri } })
      .then(
        (symbols) => {
          if (control.current.lsp === lsp && control.current.bookmarkRequest === request) {
            setBookmarks(flatten(symbols ?? []));
          }
        },
        (error: unknown) => {
          if (control.current.lsp === lsp && control.current.bookmarkRequest === request) {
            setBookmarks([]);
            setLanguageStatus(`Language request textDocument/documentSymbol failed: ${error instanceof Error ? error.message : String(error)}`);
          }
        },
      );
  };

  /** After typing the outline is asked for once the typing pauses; the server has the new text already. */
  const scheduleBookmarks = (): void => {
    const ctl = control.current;
    if (ctl.lsp === null) return;
    clearTimeout(ctl.bookmarkTimer ?? undefined);
    ctl.bookmarkTimer = setTimeout(() => {
      ctl.bookmarkTimer = null;
      refreshBookmarks();
    }, BOOKMARK_MS);
  };

  /** Give the surface the document's text when the surface is not holding typing the document has yet to take. */
  const allocateTextId = (): number => {
    const ctl = control.current;
    const id = ctl.nextTextId;
    ctl.nextTextId += 1;
    return id;
  };

  const setVisibleText = (text: TrackedText): void => {
    const ctl = control.current;
    ctl.visible = text;
    if (ctl.surface !== null && ctl.surface.getText() !== text.text) ctl.surface.setText(text.text);
    sendToServer();
  };

  const alignDocumentTrack = (): void => {
    const ctl = control.current;
    const current = latest.current.doc.getSnapshot();
    if (ctl.documentKey !== latest.current.doc.identity.key || ctl.document.text !== current.text) {
      ctl.document = trackedText(current.text, allocateTextId);
      ctl.documentKey = latest.current.doc.identity.key;
    }
  };

  const rebasePendingToDocument = (): void => {
    const ctl = control.current;
    if (ctl.pending === null) {
      setVisibleText(copyTracked(ctl.document));
      return;
    }
    const current = mergePendingText(ctl.document, ctl.pending);
    ctl.pending.base = copyTracked(ctl.document);
    ctl.pending.current = current;
    setVisibleText(current);
  };

  /** Give the surface the document's text when the surface is not holding typing the document has yet to take. */
  const syncFromDocument = (force: boolean): void => {
    const ctl = control.current;
    if (ctl.surface === null) return;
    if (!force && (ctl.pending !== null || tracker.busy() || queuedSaveBoundaries.current > 0)) return;
    alignDocumentTrack();
    if (ctl.pending === null) setVisibleText(copyTracked(ctl.document));
    else rebasePendingToDocument();
    ctl.surface.setReadOnly(latest.current.doc.getSnapshot().readOnly !== null);
  };


  const applyPendingText = async (pending: PendingText): Promise<boolean> => {
    const ctl = control.current;
    alignDocumentTrack();
    const merged = mergePendingText(ctl.document, pending);
    const edits = trackedTextChanges(ctl.document, merged);
    if (edits.length === 0) { ctl.document = merged; return true; }

    const end = tracker.begin();
    try {
      const result = await latest.current.doc.apply({ type: "edit-text", edits, label: "Typing" });
      if (!result.ok) {
        setMessage(result.rejection.message);
        return false;
      }
      const current = latest.current.doc.getSnapshot();
      ctl.document = merged.text === current.text ? merged : trackedText(current.text, allocateTextId);
      ctl.documentKey = latest.current.doc.identity.key;
      setMessage(null);
      latest.current.onEdited({ document: latest.current.doc.identity.key, editId: result.editId, label: "Typing" });
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      end();
    }
  };

  /** Hand the buffered typing to the document as one edit. Tracking starts now, so Save and close wait for the answer. */
  const flush = (): void => {
    if (historyQueued.current || queuedSaveBoundaries.current > 0) return;
    const ctl = control.current;
    clearTimeout(ctl.timer ?? undefined);
    ctl.timer = null;
    const pending = ctl.pending;
    if (pending === null) return;
    ctl.pending = null;
    void applyPendingText(pending)
      .then((accepted) => {
        if (accepted) return;
        if (control.current.pending === null) syncFromDocument(true);
        else rebasePendingToDocument();
      })
      .finally(() => setTyping(control.current.pending !== null));
  };

  const work = useMemo<PendingEditWork>(() => ({
    busy: () => control.current.pending !== null || tracker.busy() || queuedCommands.current > 0,
    idle: async () => {
      await commandQueue.current;
      flush();
      await tracker.idle();
    },
  }), [tracker]);
  useEffect(() => pendingEdits.register(work), [pendingEdits, work]);

  /** Apply a command made by the view itself (header, command insertion) after the typing before it. */
  const applyTextCommand = async (command: EditTextCommand): Promise<boolean> => {
    const problem = await submitTextCommand(command);
    setMessage(problem);
    return problem === null;
  };

  /** As above, but resolves with the document's reason for refusing it, or null, for a box that shows its own. */
  const submitTextCommand = async (command: EditTextCommand): Promise<string | null> => {
    const ctl = control.current;
    const end = tracker.begin();
    try {
      const result = await latest.current.doc.apply(command);
      if (!result.ok) return result.rejection.message;
      const current = latest.current.doc.getSnapshot();
      const changed = applyTrackedChanges(ctl.document, command.edits, allocateTextId, current.text);
      ctl.document = changed;
      ctl.documentKey = latest.current.doc.identity.key;
      latest.current.onEdited({ document: latest.current.doc.identity.key, editId: result.editId, label: command.label ?? "Edit text" });
      return null;
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    } finally {
      end();
    }
  };

  const history = (which: "undo" | "redo"): Promise<void> => {
    // Establish the edit boundary at the user's action, not after an earlier queued save finishes.
    flush();
    queuedHistoryCommands.current += 1;
    historyQueued.current = true;
    return enqueueCommand(async () => {
      try {
        await tracker.idle();
        const document = latest.current.doc;
        const step = which === "undo" ? document.undo : document.redo;
        if (step === undefined) return;
        const beforeSnapshot = document.getSnapshot();
        const ctl = control.current;
        if (ctl.document.text !== beforeSnapshot.text) ctl.document = trackedText(beforeSnapshot.text, allocateTextId);
        let result: HistoryResult | null = null;
        try {
          result = await step.call(document);
          setMessage(result.ok ? null : `Nothing to ${which}.`);
        } catch (error) {
          setMessage(error instanceof Error ? error.message : String(error));
        }
        const afterSnapshot = document.getSnapshot();
        if (result?.ok) {
          const record = (which === "undo" ? beforeSnapshot.edits : afterSnapshot.edits).find((edit) => edit.editId === result!.editId);
          if (record !== undefined) {
            const command = record.command;
            const changes = command.type === "restore-version"
              ? null
              : which === "undo"
                ? inverseTextEdits(afterSnapshot.text, beforeSnapshot.text, command)
                : command.edits;
            if (changes !== null) {
              const removed: TextTree[] = [];
              const insert = historyRevisions.current.get(String(result.editId));
              const changed = applyTrackedChanges(ctl.document, changes, allocateTextId, afterSnapshot.text,
                which === "undo" ? { removed } : insert === undefined ? undefined : { insert });
              if (which === "undo") historyRevisions.current.set(String(result.editId), removed.reverse());
              ctl.document = changed;
            } else {
              ctl.document = trackedText(afterSnapshot.text, allocateTextId);
            }
          } else {
            ctl.document = trackedText(afterSnapshot.text, allocateTextId);
          }
          ctl.documentKey = document.identity.key;
        }
        if (queuedSaveStages.current.length === 0 && queuedHistoryCommands.current === 1) {
          if (ctl.pending !== null) {
            const current = mergePendingText(ctl.document, ctl.pending);
            ctl.pending.base = copyTracked(ctl.document);
            ctl.pending.current = current;
            setVisibleText(current);
          } else {
            setVisibleText(copyTracked(ctl.document));
          }
          ctl.surface?.setReadOnly(afterSnapshot.readOnly !== null);
        }
      } finally {
        queuedHistoryCommands.current -= 1;
        historyQueued.current = queuedHistoryCommands.current > 0;
        if (queuedHistoryCommands.current === 0 && queuedSaveBoundaries.current === 0 && queuedSaveStages.current.length === 0) {
          if (control.current.pending !== null) {
            flush();
            await tracker.idle();
          } else {
            syncFromDocument(true);
          }
        }
      }
    });
  };

  const save = async (): Promise<SaveResult | null> => {
    // The box being typed in is part of what is saved, and text the program cannot hold is never left out in silence.
    if (pendingEdits.holdsDraft()) {
      const settled = await pendingEdits.settle("explicit");
      if (!settled.ok) { setMessage(`Not saved: ${settled.message}`); return null; }
    }
    return saveText();
  };

  const saveText = (): Promise<SaveResult | null> => {
    // A save behind queued history owns only the typing that existed when it was requested.
    // Keep later typing buffered until that captured revision has been applied and saved.
    if (historyQueued.current || queuedSaveBoundaries.current > 0) {
      const ctl = control.current;
      clearTimeout(ctl.timer ?? undefined);
      ctl.timer = null;
      const stage: QueuedSaveStage = {
        pending: ctl.pending === null
          ? null
          : {
              deleted: ctl.pending.deleted,
              base: copyTracked(ctl.pending.base),
              current: copyTracked(ctl.pending.current),
            },
      };
      ctl.pending = null;
      queuedSaveStages.current.push(stage);
      queuedSaveBoundaries.current += 1;
      return enqueueCommand(async () => {
        try {
          await tracker.idle();
          if (stage.pending !== null) await applyPendingText(stage.pending);
          await tracker.idle();
          const result = await latest.current.doc.save();
          if (!result.ok) setMessage(result.failure.message);
          else setMessage(null);
          return result;
        } finally {
          const index = queuedSaveStages.current.indexOf(stage);
          if (index !== -1) queuedSaveStages.current.splice(index, 1);
          queuedSaveBoundaries.current -= 1;
          if (queuedHistoryCommands.current === 0 && queuedSaveBoundaries.current === 0 && queuedSaveStages.current.length === 0) {
            if (control.current.pending !== null) {
              rebasePendingToDocument();
              flush();
              await tracker.idle();
            } else {
              syncFromDocument(true);
            }
          }
        }
      });
    }
    // The document fixes the bytes for this invocation immediately, even when an earlier save is still in flight.
    flush();
    const saving = latest.current.doc.save();
    return enqueueCommand(async () => {
      await tracker.idle();
      const result = await saving;
      if (!result.ok) setMessage(result.failure.message);
      else setMessage(null);
      return result;
    });
  };

  // --- the code editor --------------------------------------------------------------------------------------------------

  useEffect(() => {
    const element = host.current;
    if (element === null) return undefined;
    const ctl = control.current;
    const start = latest.current.snapshot;
    if (ctl.documentKey !== latest.current.doc.identity.key || (ctl.pending === null && ctl.document.text !== start.text)) {
      ctl.document = trackedText(start.text, () => ctl.nextTextId++);
      ctl.visible = copyTracked(ctl.document);
      ctl.documentKey = latest.current.doc.identity.key;
    }
    const surfaceHost = {
      text: start.text,
      readOnly: start.readOnly !== null,
      name: `${ids}/${latest.current.doc.identity.path}`,
      preferences: prefs,
      onChange(changes: readonly TextChange[]) {
        if (ctl.pending === null) {
          ctl.burstStart = Date.now();
          const base = copyTracked(ctl.visible);
          ctl.pending = { base, current: copyTracked(base), deleted: null };
        }
        const actual = ctl.surface?.getText();
        changePendingText(ctl.pending, changes, () => ctl.nextTextId++, actual);
        ctl.visible = ctl.pending.current;
        setTyping(true);
        sendToServer();
        clearTimeout(ctl.timer ?? undefined);
        ctl.timer = setTimeout(() => flush(), Date.now() - ctl.burstStart >= MAX_BURST_MS ? 0 : settle);
      },
      onUndo() {
        if (latest.current.doc.undo === undefined) return false;
        void history("undo");
        return true;
      },
      onRedo() {
        if (latest.current.doc.redo === undefined) return false;
        void history("redo");
        return true;
      },
      onSave() {
        void save();
      },
      onBlur: flush,
      onEscape() {
        setFocusMode(false);
      },
      onCursorLine: setCursorLine,
    };
    let surface: TextSurface;
    try {
      surface = (createSurface ?? createPlainTextSurface)(element, surfaceHost);
    } catch (error) {
      // A code editor that cannot start leaves a plain text area: editing never depends on it.
      setSurfaceNote(`The code editor could not start (${error instanceof Error ? error.message : String(error)}), so a plain text area is shown. Colouring and call tips are unavailable.`);
      element.replaceChildren();
      surface = createPlainTextSurface(element, surfaceHost);
    }
    ctl.surface = surface;
    if (surface.getText() !== ctl.visible.text) surface.setText(ctl.visible.text);
    onRevealReady?.((line, column) => {
      const text = surface.getText();
      const wantedLine = Math.max(0, line - 1);
      let start = 0;
      for (let index = 0; index < wantedLine; index += 1) {
        const next = text.indexOf("\n", start);
        if (next < 0) { start = text.length; break; }
        start = next + 1;
      }
      const newline = text.indexOf("\n", start);
      const end = newline < 0 ? text.length : newline;
      const at = Math.min(end, start + Math.max(0, column - 1));
      surface.revealLine(wantedLine);
      surface.select(at, at);
    });
    return () => {
      clearTimeout(ctl.timer ?? undefined);
      ctl.timer = null;
      // Typing buffered at disposal still reaches the document: closing a view never discards text (ADR 0022 D3.7).
      flush();
      onRevealReady?.(null);
      surface.dispose();
      ctl.surface = null;
    };
  }, [doc, createSurface, onRevealReady]);

  // The document changed (undo, revert, an external reload, our own edit): the surface follows.
  useEffect(() => {
    syncFromDocument(false);
  }, [snapshot.text, snapshot.readOnly]);

  useEffect(() => {
    if (preferences === undefined) return undefined;
    const apply = (): void => {
      const next = preferences.get();
      setPrefs(next);
      control.current.surface?.setPreferences(next);
    };
    apply();
    return preferences.subscribe(apply);
  }, [preferences]);

  // --- the language server ----------------------------------------------------------------------------------------------

  useEffect(() => {
    setLanguageStatus(null);
    if (language === undefined) {
      setLanguageNote("Language features are not available in this host. You can still edit and save.");
      return undefined;
    }
    setLanguageNote(null);
    const ctl = control.current;
    let cancelled = false;
    let lease: LanguageLease | null = null;
    const stops: Array<() => void> = [];
    let bookmarkRefresh: (() => void) | null = null;
    void leaseLanguageClient(language, project ?? null).then((leased) => {
      const surface = ctl.surface;
      if (cancelled || surface === null) {
        if (leased.ok) leased.lease.release();
        return;
      }
      if (!leased.ok) {
        setLanguageNote(`Language features are unavailable: ${leased.message} You can still edit and save.`);
        return;
      }
      lease = leased.lease;
      const client = leased.lease.client;
      const uri = client.uriOf(latest.current.doc.identity.path);
      const text = surface.getText();
      const document = acquireLanguageDocument(client, uri, text);
      ctl.lsp = { client, uri, document };
      bookmarkRefresh = scheduleBookmarks;
      document.bookmarkRefreshers.add(bookmarkRefresh);
      const viewToken = {};
      const request = <T,>(method: string, params: Readonly<Record<string, unknown>>): Promise<T> => {
        const formatting = method === "textDocument/formatting" || method === "textDocument/rangeFormatting" || method === "textDocument/onTypeFormatting";
        if (formatting) {
          let active = formattingRequests.get(client);
          if (active === undefined) {
            active = new Set();
            formattingRequests.set(client, active);
          }
          active.add(viewToken);
        }
        return client.request<T>(method, { textDocument: { uri }, ...params }).then(
          (result) => result,
          (error: unknown) => {
            setLanguageStatus(`Language request ${method} failed: ${error instanceof Error ? error.message : String(error)}`);
            throw error;
          },
        ).finally(() => {
          if (!formatting) return;
          const active = formattingRequests.get(client);
          active?.delete(viewToken);
          if (active?.size === 0) formattingRequests.delete(client);
        });
      };
      stops.push(client.onNotification("window/showMessage", (params) => {
        const message = params as { readonly type?: number; readonly message?: string };
        const active = formattingRequests.get(client);
        if (active?.size !== 1 || !active.has(viewToken) || (message.type !== 1 && message.type !== 2) || !message.message) return;
        setLanguageStatus(message.message);
      }));
      surface.setLanguage({ uri, capabilities: client.capabilities, request, navigation: navigationRef.current });
      stops.push(client.onNotification("textDocument/publishDiagnostics", (params) => {
        const published = params as { readonly uri?: string; readonly diagnostics?: readonly SurfaceDiagnostic[] };
        if (published.uri !== uri) return;
        setProblems(published.diagnostics?.filter((item) => item.severity === undefined || item.severity <= 2).length ?? 0);
        ctl.surface?.setDiagnostics(published.diagnostics ?? []);
      }));
      stops.push(client.onClose((reason) => {
        ctl.lsp = null;
        ctl.surface?.setLanguage(null);
        ctl.surface?.setDiagnostics([]);
        setBookmarks([]);
        setProblems(0);
        setLanguageStatus(null);
        setLanguageNote(`Language features stopped: ${reason} You can still edit and save.`);
      }));
      sendToServer();
      refreshBookmarks();
    });
    return () => {
      cancelled = true;
      clearTimeout(ctl.bookmarkTimer ?? undefined);
      ctl.bookmarkTimer = null;
      const lsp = ctl.lsp;
      ctl.lsp = null;
      if (lsp !== null && bookmarkRefresh !== null) lsp.document.bookmarkRefreshers.delete(bookmarkRefresh);
      for (const stop of stops) stop();
      if (lsp !== null) releaseLanguageDocument(lsp.client, lsp.uri);
      ctl.bookmarkRequest += 1;
      ctl.surface?.setLanguage(null);
      ctl.surface?.setDiagnostics([]);
      lease?.release();
    };
  }, [language, project?.main ?? null, doc, createSurface]);

  // --- commands ---------------------------------------------------------------------------------------------------------

  const insertHeader = (): void => {
    const command = insertHeaderCommand(prefs.headerTemplate, latest.current.doc.identity.path);
    if (command === null) {
      setMessage("The header template is empty, so there is nothing to insert. Change it in the editor preferences.");
      return;
    }
    void enqueueCommand(async () => {
      flush();
      await tracker.idle();
      return applyTextCommand(command);
    }).then((done) => {
      if (done) syncFromDocument(true);
    });
  };

  const insertCommand = (entry: CommandReferenceEntry): void => {
    if (readOnly) return;
    const surface = control.current.surface;
    const selection = surface?.getSelection() ?? { from: 0, to: 0 };
    const { command, select } = insertCommandEdit(entry, selection.from, selection.to);
    void enqueueCommand(async () => {
      flush();
      await tracker.idle();
      if (await applyTextCommand(command)) {
        syncFromDocument(true);
        control.current.surface?.select(select.from, select.to);
      }
    });
  };

  /**
   * An action on a card, made against `text`, for the program as it is now. Leaving a box to press a card's button puts
   * the box's text in first, so the button's place in the program can be out by that edit. Any other change refuses it.
   */
  const actionAfterFieldEdits = (action: VisualEventAction, text: string, now: string): VisualEventAction | null => {
    let moved = action;
    let at = text;
    for (let steps = fieldEdits.current.size; at !== now; steps -= 1) {
      const step = steps > 0 ? fieldEdits.current.get(at) : undefined;
      if (step === undefined) return null;
      const place = (offset: number): number => offset < step.edit.to ? offset : offset + step.edit.text.length - (step.edit.to - step.edit.from);
      if ("from" in moved) moved = { ...moved, from: place(moved.from) };
      else if (moved.at !== undefined) moved = { ...moved, at: place(moved.at) };
      at = step.after;
    }
    return moved;
  };

  const editVisualField: VisualFieldEdit = (build) => {
    flush();
    return enqueueCommand(async () => {
      await tracker.idle();
      const current = latest.current.doc.getSnapshot();
      const action = latest.current.doc !== doc || current.readOnly !== null ? null : build(current.text);
      if (action === null) return GONE;
      const result = applyVisualEventAction(projectVisualProgram(current.text, current.compiled), action);
      if (!result.ok) return result.reason;
      const problem = await submitTextCommand({ type: "edit-text", edits: [result.edit], label: visualEventActionLabel(action) });
      if (problem !== null) return problem;
      const after = latest.current.doc.getSnapshot().text;
      if (after !== current.text) {
        fieldEdits.current.set(current.text, { edit: result.edit, after });
        if (fieldEdits.current.size > 20) fieldEdits.current.delete(fieldEdits.current.keys().next().value!);
      }
      setMessage(null);
      setVisualError(null);
      syncFromDocument(true);
      return null;
    });
  };

  const actOnVisualEvent = (action: VisualEventAction): void => {
    if (action.type === "open") {
      const region = projectVisualProgram(snapshot.text).regions.find((part) => part.from === action.from && part.type === "opaque");
      const ctl = control.current;
      const surface = ctl.surface;
      if (region?.type !== "opaque" || surface === null || latest.current.doc !== doc) return;
      const text = surface.getText();
      const before = visualTrack ?? trackForVisualSource();
      const current = ctl.visible;
      const offset = before === null || current.text !== text ? null
        : before === current ? region.from
          : trackedRangeStart(before, current, region.from, region.to, /\S/u.test(region.text));
      if (offset === null) {
        setVisualError("That code changed before it could be revealed. Choose the block again from the updated source.");
        return;
      }
      let line = 0;
      for (let at = text.indexOf("\n"); at !== -1 && at < offset; at = text.indexOf("\n", at + 1)) line += 1;
      setVisualError(null);
      surface.revealLine(line);
      surface.select(offset, offset);
      return;
    }
    flush();
    void enqueueCommand(async () => {
      await tracker.idle();
      const currentDoc = latest.current.doc;
      const current = currentDoc.getSnapshot();
      const moved = currentDoc !== doc || current.readOnly !== null ? null : actionAfterFieldEdits(action, snapshot.text, current.text);
      if (moved === null) {
        setVisualError("The program changed before this edit. Try again from the updated source.");
        return;
      }
      const projection = projectVisualProgram(current.text, current.compiled);
      const result = applyVisualEventAction(projection, moved);
      if (!result.ok) {
        setVisualError(result.reason);
        return;
      }
      setVisualError(null);
      if (await applyTextCommand({ type: "edit-text", edits: [result.edit], label: visualEventActionLabel(action) })) syncFromDocument(true);
    });
  };

  const resolve = (choice: ConflictChoice): void => {
    setResolving(true);
    void Promise.resolve()
      .then(() => latest.current.doc.resolveConflict(choice))
      .then(async (result: ConflictResult) => {
        if (!result.ok) {
          setMessage(result.message);
          return;
        }
        setMessage(null);
        if (choice === "keep-local" && capabilities.has("conflictAutoSave")) await latest.current.doc.save().catch(() => undefined);
      })
      .catch((error: unknown) => setMessage(error instanceof Error ? error.message : String(error)))
      .finally(() => setResolving(false));
  };

  const conflict = snapshot.conflict;
  const visualEventsVisible = showVisualEvents && !focusMode && !snapshot.compiled;
  // Hiding the pane must not drop text it still holds: a save goes on naming it, and showing the pane brings it back.
  visualEventsMounted.current = visualEventsVisible || (visualEventsMounted.current && !snapshot.compiled && pendingEdits.holdsDraft());
  useNotSavedLine(pendingEdits, setMessage);
  // A card's box holds its own text, so this view hears of it here and draws its unsaved line again.
  const [, setCardHolds] = useState(false);
  useEffect(() => onFieldDrafts(pendingEdits, () => setCardHolds(pendingEdits.holdsDraft())), [pendingEdits]);
  const stateText = saveState.line({ saving: snapshot.saving, dirty: snapshot.dirty, held: typing || pendingEdits.holdsDraft() });
  const referenceOnScreen = showReference && !focusMode;
  const commandContext: ProgramCommandContext = {
    canSave: !readOnly,
    canEdit: !readOnly,
    showBookmarks,
    referenceOnScreen,
    showVisualEvents,
    canUseDisk: reloadReason({ conflict: conflict, busy: false, canReload: capabilities.has("conflictReload") }),
    hasChosen: chosen !== null,
    save: () => { void save(); },
    insertHeader,
    toggleBookmarks: () => setShowBookmarks(!showBookmarks),
    toggleReference: () => { if (referenceOnScreen) closeReference(); else openReference(); },
    toggleVisualEvents: () => setShowVisualEvents(!showVisualEvents),
    focusMode: () => { setFocusMode(true); control.current.surface?.focus(); },
    exitFocus: () => setFocusMode(false),
    keepMine: () => resolve("keep-local"),
    useDisk: () => resolve("reload"),
    closeReference,
    insertChosen: () => { if (chosen !== null) insertCommand(chosen); },
    openChosenHelp: () => {
      helpInvoker.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setCommandHelp(chosen);
    },
    canNavigate: control.current.surface?.runNavigation === undefined ? "Navigation needs the code editor, which this host does not show." : true,
    navigate: (action) => control.current.surface?.runNavigation?.(action),
    canStickyScroll: control.current.surface?.toggleStickyScroll === undefined ? "Sticky scroll needs the code editor, which this host does not show." : true,
    toggleStickyScroll: () => { control.current.surface?.toggleStickyScroll?.(); },
    openDocumentation: () => {
      const word = control.current.surface?.wordAtCursor?.() ?? null;
      if (word !== null) showCommand.current(word);
    },
  };
  const commands = useEditorCommands(PROGRAM_COMMANDS, commandContext);
  const enclosing = useMemo(() => enclosingSymbols(bookmarks, cursorLine), [bookmarks, cursorLine]);

  const bookmarkId = `${ids}-bookmarks`;
  const visualEventsId = `${ids}-visual-events`;
  const referenceId = `${ids}-reference`;

  const referencePanel = (
          <CommandScope commands={commands} as="aside" id={referenceId} class="tkr-program-reference" aria-label="RPGCode quick reference" onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented || commandHelp !== null) return;
            event.preventDefault();
            event.stopPropagation();
            commands.execute("program.closeReference");
          }}>
            <div class="tkr-program-reference-heading">
              <h3>RPGCode quick reference</h3>
              <CommandButton command="program.closeReference">Close reference</CommandButton>
            </div>
            <label>
              Find a command
              <input ref={referenceSearch} type="search" value={query} onInput={(event) => search(event.currentTarget.value)} />
            </label>
            <ul data-editor-commands="exclude" class="tkr-program-reference-list">
              {visible.map((entry) => (
                <li key={entry.name}>
                  <button
                    type="button"
                    data-editor-commands="exclude"
                    aria-pressed={chosen?.name === entry.name}
                    onClick={() => setChosen(entry)}
                    onDblClick={() => insertCommand(entry)}
                  >
                    <code>{entry.syntax}</code>
                  </button>
                </li>
              ))}
            </ul>
            {chosen === null ? null : (
              <div class="tkr-program-reference-detail">
                <p><code>{chosen.syntax}</code></p>
                {chosen.aliasOf === null ? null : <p>Alias: <code>{chosen.aliasOf}</code></p>}
                <CommandButton command="program.insertCommand" class="tkr-program-insert">Insert {chosen.name}</CommandButton>
                <CommandButton command="program.commandHelp">Command help</CommandButton>
              </div>
            )}
          </CommandScope>
  );
  return (
    <CommandScope commands={commands} as="section" class={`tkr-program${focusMode ? " tkr-program--focus" : ""}`} aria-label={`Program ${snapshot.identity.path}`}>
      {commandHelp === null ? null : (
        <HelpDocument title={commandHelp.name} markdown={[`\`${commandHelp.syntax}\``, commandHelp.summary, commandHelp.behaviour].filter((part) => part !== null).join("\n\n")}
          invoker={helpInvoker} onClose={() => setCommandHelp(null)} />
      )}
      {focusMode ? <CommandButton command="program.save" data-editor-save="true" hidden>Save</CommandButton> : null}
      {/* The toolbar is gone here, but the Help menu still opens the reference through this button. */}
      {focusMode ? <CommandButton command="program.toggleReference" id={referenceToggleId} class="tkr-program-toggle-reference" aria-pressed={false} aria-controls={referenceId} hidden>Command reference</CommandButton> : null}
      {focusMode ? (
        <CommandButton command="program.exitFocus" class="tkr-program-exit-focus">
          Exit distraction-free mode (Esc)
        </CommandButton>
      ) : (
        <>
          {/* One compact bar, as in VS Code: the file's breadcrumb, its save state, then the editor's actions. */}
          <div class="tkr-program-bar">
          <h2 class="tkr-program-heading" aria-label={[snapshot.identity.path, ...enclosing].join(" › ")}>
            {snapshot.identity.path.split("/").filter((part) => part !== "").map((part, index) => <span key={index} class="tkr-program-crumb">{part}</span>)}
            {/* The class and function that hold the cursor (TOOL-15); choosing one lists the program's symbols. */}
            {enclosing.map((name, index) => (
              <CommandButton key={`symbol:${index}`} command="program.goToSymbol" class="tkr-program-crumb tkr-program-crumb--symbol" title="Go to Symbol in Program">{name}</CommandButton>
            ))}
          </h2>
          <p class="tkr-program-state" role="status">
            {stateText}
            {problems > 0 ? ` · ${problems} ${problems === 1 ? "problem" : "problems"}` : ""}
          </p>
          <div class="tkr-program-toolbar" role="toolbar" aria-label="Program tools">
            <CommandButton command="program.save" data-editor-save="true" class="tkr-program-save">Save</CommandButton>
            <CommandButton command="program.insertHeader" class="tkr-program-header">Insert header</CommandButton>
            <CommandButton command="program.toggleBookmarks" class="tkr-program-toggle-bookmarks" aria-pressed={showBookmarks} aria-controls={bookmarkId}>Bookmarks</CommandButton>
            <CommandButton command="program.toggleReference" id={referenceToggleId} class="tkr-program-toggle-reference" aria-pressed={showReference} aria-controls={referenceId}>Command reference</CommandButton>
            {snapshot.compiled ? null : <CommandButton command="program.toggleVisualEvents" data-editor-command-id="program.visual.toggle" aria-expanded={showVisualEvents}
              aria-controls={showVisualEvents ? visualEventsId : undefined}>Visual events</CommandButton>}
            <CommandButton command="program.focusMode" class="tkr-program-focus">Distraction-free</CommandButton>
          </div>
          </div>
          {snapshot.readOnly === null ? null : <p class="tkr-program-readonly" role="note">Read only: {snapshot.readOnly.message}</p>}
          {conflict === null ? null : (
            <div class="tkr-program-conflict" role="group" aria-label="Changed on disk">
              <p role="alert">{conflict.message}</p>
              <CommandButton command="program.keepMine">
                {capabilities.has("conflictAutoSave") ? "Save my version" : "Keep my version"}
              </CommandButton>
              {capabilities.has("conflictReload") && conflict.externalTitle !== null ? (
                <CommandButton command="program.useDisk">Use the version on disk</CommandButton>
              ) : null}
            </div>
          )}
          {message === null ? null : <p class="tkr-program-message" role="alert">{message}</p>}
          {surfaceNote === null && languageNote === null && languageStatus === null ? null : (
            <p class="tkr-program-language-note" role="status">{surfaceNote ?? ""} {languageNote ?? ""} {languageStatus ?? ""}</p>
          )}
        </>
      )}
      <div class="tkr-program-body">
        {focusMode || !showBookmarks ? null : (
          <nav id={bookmarkId} class="tkr-program-bookmarks" aria-label="Bookmarks: functions, labels and comments">
            <h3 class="tkr-program-pane-heading">Outline</h3>
            {bookmarks.length === 0 ? (
              <p class="tkr-program-empty">{languageNote === null ? "No functions, labels or comments yet." : "Bookmarks need the language features."}</p>
            ) : (
              <ul>
                {bookmarks.map((row) => (
                  <li key={`${row.line}:${row.name}`}>
                    <button type="button" data-editor-commands="exclude" onClick={() => control.current.surface?.revealLine(row.line)}>
                      <span class="tkr-program-bookmark-kind" data-kind={row.kind}>{row.kind}</span> <span class="tkr-program-bookmark-name">{row.name}</span> <span class="tkr-program-bookmark-line">line {row.line + 1}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </nav>
        )}
        <div class="tkr-program-text" ref={host} />
        {!visualEventsMounted.current ? null : (
          <div id={visualEventsId} class="tkr-program-visual-events" hidden={!visualEventsVisible}>
            <VisualEventPane source={snapshot.text} readOnly={readOnly} error={visualError} onAction={actOnVisualEvent}
              pendingEdits={pendingEdits} readSource={() => latest.current.doc.getSnapshot().text} editField={editVisualField} {...(pickAsset === undefined ? {} : { pickAsset })} />
          </div>
        )}
        {focusMode || !showReference || inspector !== undefined ? null : referencePanel}
      </div>
      {inspector === undefined ? null : createPortal(
        <section class="tkr-program-inspector" aria-label="Program inspector actions">
          {showReference || drawer !== undefined ? referencePanel : (
            <div class="tkr-program-inspector-empty">
              <p>The command reference is hidden.</p>
              <CommandButton command="program.toggleReference">Show command reference</CommandButton>
            </div>
          )}
        </section>,
        inspector,
      )}
    </CommandScope>
  );
}
