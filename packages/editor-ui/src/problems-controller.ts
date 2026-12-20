import type { LanguageClient } from "./language-client.ts";

/**
 * The project's problems and comment bookmarks for the bottom panel (docs/spec/engine/rpgcode-tooling.md#tool-13). The
 * language server answers one request for every program; this controller asks it only on demand (a panel is shown, the
 * author refreshes, or the project was written while a panel is shown) and, while it holds the server, folds each open
 * file's published diagnostics in so the list follows typing.
 */

/**
 * The request's name and answer, as `lsp/protocol` defines them. `editor-ui` does not depend on the server package (G2),
 * so the shapes are repeated here; host-web, which has both, checks that the names agree.
 */
export const PROJECT_PROBLEMS_METHOD = "rpgcode/projectProblems";

/** TOOL-14 project symbols: the standard `workspace/symbol` request (docs/spec/engine/rpgcode-tooling.md#tool-14-symbols). */
export const PROJECT_SYMBOLS_METHOD = "workspace/symbol";

/** One declaration the project symbol search found; `line` and `character` are zero-based, as the server gives them. */
export interface ProjectSymbol {
  readonly name: string;
  readonly kind: "function" | "class" | "label";
  readonly path: string;
  readonly line: number;
  readonly character: number;
}

export type ProjectSymbolsAnswer =
  | { readonly ok: true; readonly symbols: readonly ProjectSymbol[] }
  | { readonly ok: false; readonly message: string };

interface WireSymbol {
  readonly name: string;
  readonly kind: number;
  readonly location: { readonly uri: string; readonly range: { readonly start: { readonly line: number; readonly character: number } } };
}

/** LSP `SymbolKind`: 12 Function, 5 Class, 20 Key (a label). */
const SYMBOL_KINDS: Readonly<Record<number, ProjectSymbol["kind"]>> = { 12: "function", 5: "class", 20: "label" };

export interface ProjectDiagnostic {
  readonly range: { readonly start: { readonly line: number; readonly character: number }; readonly end: { readonly line: number; readonly character: number } };
  readonly severity?: 1 | 2 | 3 | 4;
  readonly code?: string | number;
  readonly source?: string;
  readonly message: string;
}

export interface ProjectBookmark {
  readonly line: number;
  readonly character: number;
  readonly length: number;
  readonly name: string;
  readonly task?: string;
}

interface ProjectProblemsResult {
  readonly revision: number;
  readonly files: readonly { readonly uri: string; readonly path: string; readonly diagnostics: readonly ProjectDiagnostic[]; readonly bookmarks: readonly ProjectBookmark[] }[];
  readonly unavailable?: string;
}

export interface ProblemsFile {
  /** The project path the editor opens the program by. */
  readonly path: string;
  readonly uri: string;
  readonly diagnostics: readonly ProjectDiagnostic[];
  readonly bookmarks: readonly ProjectBookmark[];
}

export type ProblemsStatus = "idle" | "checking" | "ready" | "unavailable";

export interface ProblemsState {
  readonly status: ProblemsStatus;
  /** Why there is no list, or why the last check failed; `null` when there is nothing to say. */
  readonly message: string | null;
  /** Every program checked, in the server's order. */
  readonly files: readonly ProblemsFile[];
  readonly errors: number;
  readonly warnings: number;
  /** Whether any check has finished, so counts mean something. */
  readonly checked: boolean;
}

export type ProblemsLease =
  | { readonly ok: true; readonly client: LanguageClient; release(): void }
  | { readonly ok: false; readonly message: string };

export interface ProblemsControllerOptions {
  /** Lease the language client of the game whose main file is `main` (`null`: no game), or say why there is none. */
  lease(main: string | null): Promise<ProblemsLease>;
  /** The project path of a server URI, or `null` when it is not a project file. */
  pathOf(uri: string): string | null;
  /** Open the program at `path` with the cursor at one-based `line` and `column`. */
  open(path: string, line: number, column: number): void;
  /** How long after a write the project is checked again (milliseconds); it waits for the host's snapshot. */
  readonly settleMs?: number;
}

export interface ProblemsController {
  getSnapshot(): ProblemsState;
  subscribe(listener: () => void): () => void;
  /** Ask the server for the whole project again. */
  refresh(): Promise<void>;
  /** Hold the server and keep the list current while a panel that shows it is visible. */
  setActive(active: boolean): void;
  /**
   * Check the game whose main file is `main`: the game of the focused document, as Run uses. A change forgets the other
   * game's list and, while active, checks the new one.
   */
  setMain(main: string | null): void;
  /** Tell the controller the project was written; while active it checks again once the writes settle. */
  projectChanged(): void;
  /** Open a listed position (zero-based, as the server gives it). */
  open(path: string, line: number, character: number): void;
  /** Search the declarations of every program of the focused game (TOOL-14); an empty query lists them all. */
  symbols(query: string): Promise<ProjectSymbolsAnswer>;
  dispose(): void;
}

/** How often, and how long apart, a check waits for the host's first project snapshot (about five seconds in all). */
const SNAPSHOT_WAITS = 20;
const SNAPSHOT_WAIT_MS = 250;
/** How often an empty symbol list is asked again, in case the server had no snapshot yet (about one second). */
const SYMBOL_WAITS = 4;

const EMPTY: ProblemsState = { status: "idle", message: null, files: [], errors: 0, warnings: 0, checked: false };

/** The severities the panel counts: LSP 1 is an error, 2 a warning; information and hints are listed but not counted. */
function counted(files: readonly ProblemsFile[]): { readonly errors: number; readonly warnings: number } {
  let errors = 0;
  let warnings = 0;
  for (const file of files) {
    for (const diagnostic of file.diagnostics) {
      if (diagnostic.severity === 1 || diagnostic.severity === undefined) errors += 1;
      else if (diagnostic.severity === 2) warnings += 1;
    }
  }
  return { errors, warnings };
}

export function createProblemsController(options: ProblemsControllerOptions): ProblemsController {
  const listeners = new Set<() => void>();
  let state: ProblemsState = EMPTY;
  let active = false;
  let main: string | null = null;
  let disposed = false;
  let held: { readonly client: LanguageClient; release(): void; readonly stops: (() => void)[] } | null = null;
  let leasing: Promise<void> | null = null;
  let request = 0;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let waitTimer: ReturnType<typeof setTimeout> | null = null;
  let waits = 0;
  const settleMs = options.settleMs ?? 800;

  const set = (next: Partial<ProblemsState>): void => {
    const files = next.files ?? state.files;
    state = { ...state, ...next, files, ...counted(files) };
    for (const listener of [...listeners]) listener();
  };

  const release = (): void => {
    const current = held;
    held = null;
    if (current === null) return;
    for (const stop of current.stops) stop();
    current.release();
  };

  /** Take the server while active; an open file's published list replaces that file's list until the next check. */
  const take = (): Promise<void> => {
    if (held !== null) return Promise.resolve();
    const leasedFor = main;
    leasing ??= options.lease(leasedFor).then((leased) => {
      leasing = null;
      if (leasedFor !== main) {
        if (leased.ok) leased.release();
        return;
      }
      if (!leased.ok) {
        set({ status: "unavailable", message: leased.message });
        return;
      }
      if (disposed || !active) {
        leased.release();
        return;
      }
      const stops: (() => void)[] = [];
      stops.push(leased.client.onNotification("textDocument/publishDiagnostics", (params) => {
        const published = params as { readonly uri?: string; readonly diagnostics?: readonly ProjectDiagnostic[] };
        if (typeof published.uri !== "string") return;
        const index = state.files.findIndex((file) => file.uri === published.uri);
        if (index < 0) return;
        const files = [...state.files];
        files[index] = { ...files[index]!, diagnostics: published.diagnostics ?? [] };
        set({ files });
      }));
      stops.push(leased.client.onClose((reason) => {
        if (held?.client !== leased.client) return;
        held = null;
        set({ status: "unavailable", message: `Language features stopped: ${reason}` });
      }));
      held = { client: leased.client, release: () => leased.release(), stops };
    });
    return leasing;
  };

  const refresh = async (): Promise<void> => {
    if (disposed) return;
    const mine = ++request;
    set({ status: "checking", message: null });
    await take();
    if (disposed || mine !== request) return;
    if (held === null) {
      // `take` reported why; an inactive controller just keeps what it had.
      if (state.status === "checking") set({ status: state.checked ? "ready" : "idle" });
      return;
    }
    let answer: ProjectProblemsResult;
    try {
      answer = await held.client.request<ProjectProblemsResult>(PROJECT_PROBLEMS_METHOD, {});
    } catch (error) {
      if (mine === request) set({ status: "unavailable", message: `The project could not be checked: ${error instanceof Error ? error.message : String(error)}` });
      return;
    }
    if (disposed || mine !== request) return;
    if (answer.unavailable !== undefined) {
      // Revision -1: the host has not delivered its first snapshot yet, so ask again shortly rather than report it.
      if (answer.revision < 0 && waits < SNAPSHOT_WAITS) {
        waits += 1;
        clearTimeout(waitTimer ?? undefined);
        waitTimer = setTimeout(() => {
          waitTimer = null;
          if (active && mine === request) void refresh();
        }, SNAPSHOT_WAIT_MS);
        return;
      }
      set({ status: "unavailable", message: answer.unavailable, files: [], checked: true });
      return;
    }
    waits = 0;
    const files: ProblemsFile[] = [];
    for (const file of answer.files) {
      const path = options.pathOf(file.uri);
      if (path !== null) files.push({ path, uri: file.uri, diagnostics: file.diagnostics, bookmarks: file.bookmarks });
    }
    set({ status: "ready", message: null, files, checked: true });
  };

  /** A short-lived lease: the host keeps the client warm for a few seconds, so typing in the palette reuses it. */
  const symbols = async (query: string): Promise<ProjectSymbolsAnswer> => {
    if (disposed) return { ok: false, message: "The project was closed." };
    const leased = await options.lease(main);
    if (!leased.ok) return { ok: false, message: leased.message };
    try {
      // A client just started may not have the host's first snapshot yet; an empty list is asked again briefly.
      for (let attempt = 0; ; attempt += 1) {
        const answer = await leased.client.request<readonly WireSymbol[] | null>(PROJECT_SYMBOLS_METHOD, { query });
        const found: ProjectSymbol[] = [];
        for (const item of answer ?? []) {
          const path = options.pathOf(item.location.uri);
          const kind = SYMBOL_KINDS[item.kind];
          if (path === null || kind === undefined) continue;
          found.push({ name: item.name, kind, path, line: item.location.range.start.line, character: item.location.range.start.character });
        }
        if (found.length > 0 || attempt >= SYMBOL_WAITS || disposed) return { ok: true, symbols: found };
        await new Promise((resolve) => setTimeout(resolve, SNAPSHOT_WAIT_MS));
      }
    } catch (error) {
      return { ok: false, message: `The project's symbols could not be listed: ${error instanceof Error ? error.message : String(error)}` };
    } finally {
      leased.release();
    }
  };

  return {
    symbols,
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    refresh,
    setActive(next) {
      if (disposed || next === active) return;
      active = next;
      if (active) {
        waits = 0;
        void refresh();
      } else {
        clearTimeout(settleTimer ?? undefined);
        clearTimeout(waitTimer ?? undefined);
        settleTimer = null;
        waitTimer = null;
        release();
      }
    },
    setMain(next) {
      if (disposed || next === main) return;
      main = next;
      request += 1;
      waits = 0;
      release();
      clearTimeout(settleTimer ?? undefined);
      settleTimer = null;
      state = EMPTY;
      for (const listener of [...listeners]) listener();
      if (active) void refresh();
    },
    projectChanged() {
      if (disposed || !active) return;
      clearTimeout(settleTimer ?? undefined);
      settleTimer = setTimeout(() => {
        settleTimer = null;
        void refresh();
      }, settleMs);
    },
    open: (path, line, character) => options.open(path, line + 1, character + 1),
    dispose() {
      disposed = true;
      clearTimeout(settleTimer ?? undefined);
      clearTimeout(waitTimer ?? undefined);
      release();
      listeners.clear();
    },
  };
}
