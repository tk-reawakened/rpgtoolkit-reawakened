import * as monaco from "monaco-editor/editor/editor.api";
import "./monaco-features.ts";
import type { ProgramPreferences } from "@tk-reawakened/editor-model";
import { diffText, PROGRAM_TEXT_METHOD, type LanguageFeatures, type LanguageNavigation, type NavigationAction, type SurfaceDiagnostic, type TextChange, type TextSurface, type TextSurfaceFactory, type TextSurfaceHost } from "./text-surface.ts";

/**
 * The Monaco text surface of the program editor (ADR 0021, ADR 0029, docs/spec/engine/rpgcode-tooling.md#tool-10).
 * Monaco is a view: it shows the document's text and reports the author's edits, and it is a client of the language
 * server through the program view, which holds the connection. Nothing here reads a file, owns the text or keeps an
 * undo stack that disagrees with the document's.
 *
 * Importing this module loads Monaco, so only a browser page does it; the program view itself never imports it and a
 * page that does not choose it edits in a plain text area.
 */

export interface MonacoSurfaceOptions {
  /**
   * The URL of the same-origin classic worker script (`monaco-editor/editor/editor.worker` bundled by the host's build).
   * A classic worker at a same-origin URL needs no `blob:` source and no `unsafe-eval` (ADR 0029).
   */
  readonly workerUrl: string;
}

const LANGUAGE_ID = "rpgcode";
const THEME = "tkr-rpgcode";

let installed = false;
let workerUrl = "";
let surfaces = 0;

/**
 * TOOL-14: another program, or a built-in's documentation, is shown in a read-only model of its own scheme
 * (`tkr-N-ref`, `tkr-N-doc`) so Monaco can preview it in a peek or link hover; opening one is the host's job.
 */
const navigators = new Map<string, LanguageNavigation>();
/** Monaco's own actions for VS Code's navigation gestures. */
const NAVIGATION_ACTIONS: Readonly<Record<NavigationAction, string>> = {
  definition: "editor.action.revealDefinition",
  peekDefinition: "editor.action.peekDefinition",
  references: "editor.action.goToReferences",
  symbol: "editor.action.quickOutline",
};
const OPEN_DOCUMENTATION = "tkr.openDocumentation";
let openerInstalled = false;

function installOpener(): void {
  if (openerInstalled) return;
  openerInstalled = true;
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, selection) {
      const match = /^(tkr-\d+)-(ref|doc)$/.exec(resource.scheme);
      const navigation = match === null ? undefined : navigators.get(match[1]!);
      if (match === null || navigation === undefined) return false;
      if (match[2] === "doc") {
        navigation.showDocumentation(decodeURIComponent(resource.path.slice(1)));
        return true;
      }
      const line = selection === undefined ? 1 : "startLineNumber" in selection ? selection.startLineNumber : selection.lineNumber;
      const column = selection === undefined ? 1 : "startColumn" in selection ? selection.startColumn : selection.column;
      navigation.open(resource.query, line - 1, column - 1);
      return true;
    },
  });
  monaco.editor.registerCommand(OPEN_DOCUMENTATION, (_accessor, key: unknown, name: unknown) => {
    if (typeof key === "string" && typeof name === "string") navigators.get(key)?.showDocumentation(name);
  });
}

/** LSP `SymbolKind` and Monaco's differ by one for the kinds the server uses (Monaco has no `Module`-before-`File` offset). */
function symbolKind(kind: number): monaco.languages.SymbolKind {
  return (kind - 1) as monaco.languages.SymbolKind;
}

const COMPLETION_KINDS: Readonly<Record<number, monaco.languages.CompletionItemKind>> = {
  2: monaco.languages.CompletionItemKind.Method,
  3: monaco.languages.CompletionItemKind.Function,
  7: monaco.languages.CompletionItemKind.Class,
  24: monaco.languages.CompletionItemKind.Operator,
};

/** Monaco loads its workers through `MonacoEnvironment`; one same-origin classic worker serves every editor in the page. */
function install(options: MonacoSurfaceOptions): void {
  workerUrl = options.workerUrl;
  if (installed) return;
  installed = true;
  (globalThis as { MonacoEnvironment?: unknown }).MonacoEnvironment = {
    getWorker: () => new Worker(workerUrl),
  };
  monaco.languages.register({ id: LANGUAGE_ID, extensions: [".prg"], aliases: ["RPGCode"] });
  monaco.languages.setLanguageConfiguration(LANGUAGE_ID, {
    comments: { lineComment: "//", blockComment: ["/*", "*/"] },
    brackets: [["{", "}"], ["[", "]"], ["(", ")"]],
    autoClosingPairs: [
      { open: "{", close: "}" },
      { open: "[", close: "]" },
      { open: "(", close: ")" },
      { open: '"', close: '"', notIn: ["string", "comment"] },
    ],
    surroundingPairs: [{ open: "{", close: "}" }, { open: "[", close: "]" }, { open: "(", close: ")" }, { open: '"', close: '"' }],
    // Names are letters, digits and `_`, with an optional leading `~` (docs/spec/engine/rpgcode-language.md#lexical-rules).
    wordPattern: /~?[A-Za-z0-9_]+/,
    indentationRules: {
      increaseIndentPattern: /\{[^}"']*$/,
      decreaseIndentPattern: /^\s*\}/,
    },
  });
}

/**
 * The default syntax colours are VS Code's Light+ values. On a dark surface each default becomes its Dark+ counterpart,
 * so an untouched project reads well in either scheme; a colour the author chose is kept as chosen.
 */
const DARK_COUNTERPARTS: Readonly<Record<string, string>> = {
  "#0000ff": "#569cd6",
  "#008000": "#6a9955",
  "#a31515": "#ce9178",
  "#098658": "#b5cea8",
};

let lastPreferences: ProgramPreferences | null = null;
let themeElement: HTMLElement | null = null;
let schemeWatch: MediaQueryList | null = null;

/** `rgb(r, g, b)` / `rgba(...)` as `#rrggbb`, or null when the colour is transparent or not in that form. */
function hexOf(css: string): string | null {
  const match = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+))?\s*\)$/.exec(css.trim());
  if (match === null) return null;
  if (match[4] !== undefined && Number(match[4]) === 0) return null;
  return `#${[match[1], match[2], match[3]].map((part) => Number(part).toString(16).padStart(2, "0")).join("")}`;
}

/** The page's own surface colours as the browser resolved them (`light-dark()`, VS Code theme variables, forced colours). */
function surfaceColours(element: HTMLElement | null): { readonly dark: boolean; readonly background: string | null; readonly foreground: string | null } {
  const dark = typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  if (element === null || typeof getComputedStyle !== "function") return { dark, background: null, foreground: null };
  const style = getComputedStyle(element);
  const background = hexOf(style.backgroundColor);
  const foreground = hexOf(style.color);
  if (background === null) return { dark, background: null, foreground };
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(background.slice(at, at + 2), 16));
  // Perceived lightness on 0–255: below the middle is a dark surface.
  return { dark: (r! * 299 + g! * 587 + b! * 114) / 1000 < 128, background, foreground };
}

/** The theme for the author's colours, on the page's own light or dark surface. Semantic tokens match a rule by `type` or `type.modifier`. */
function defineTheme(preferences: ProgramPreferences): void {
  lastPreferences = preferences;
  const surface = surfaceColours(themeElement);
  const colour = (value: string): string => (surface.dark ? DARK_COUNTERPARTS[value.toLowerCase()] ?? value : value).replace(/^#/, "");
  const rule = (token: string, foreground: string, fontStyle = ""): monaco.editor.ITokenThemeRule => ({ token, foreground: colour(foreground), fontStyle });
  const keyword = preferences.keywordBold ? "bold" : "";
  const colors: Record<string, string> = {};
  if (surface.background !== null) {
    colors["editor.background"] = surface.background;
    colors["editorGutter.background"] = surface.background;
  }
  if (surface.foreground !== null) colors["editor.foreground"] = surface.foreground;
  monaco.editor.defineTheme(THEME, {
    base: surface.dark ? "vs-dark" : "vs",
    inherit: true,
    rules: [
      rule("comment", preferences.commentColor, preferences.commentItalic ? "italic" : ""),
      rule("string", preferences.stringColor),
      rule("number", preferences.numberColor),
      rule("keyword", preferences.keywordColor, keyword),
      rule("function", preferences.keywordColor, keyword),
      rule("label", preferences.keywordColor, keyword),
      rule("macro", preferences.keywordColor, keyword),
    ],
    colors,
  });
  monaco.editor.setTheme(THEME);
}

/** Follow the system scheme while the page is open: the surface colours change with it. */
function watchScheme(): void {
  if (schemeWatch !== null || typeof matchMedia !== "function") return;
  schemeWatch = matchMedia("(prefers-color-scheme: dark)");
  schemeWatch.addEventListener("change", () => { if (lastPreferences !== null) defineTheme(lastPreferences); });
}

function position(value: { readonly line: number; readonly character: number }): monaco.IPosition {
  return { lineNumber: value.line + 1, column: value.character + 1 };
}

function range(value: SurfaceDiagnostic["range"]): monaco.IRange {
  return { startLineNumber: value.start.line + 1, startColumn: value.start.character + 1, endLineNumber: value.end.line + 1, endColumn: value.end.character + 1 };
}

const SEVERITY: Readonly<Record<number, monaco.MarkerSeverity>> = {
  1: monaco.MarkerSeverity.Error,
  2: monaco.MarkerSeverity.Warning,
  3: monaco.MarkerSeverity.Info,
  4: monaco.MarkerSeverity.Hint,
};

interface LspRange {
  readonly start: { readonly line: number; readonly character: number };
  readonly end: { readonly line: number; readonly character: number };
}
interface LspMarkup {
  readonly kind?: string;
  readonly value: string;
}
interface LspHover {
  readonly contents: string | LspMarkup | readonly (string | LspMarkup)[];
  readonly range?: LspRange;
}
interface LspCompletion {
  readonly label: string;
  readonly kind?: number;
  readonly detail?: string;
}
interface LspSignatureHelp {
  readonly signatures: readonly { readonly label: string; readonly documentation?: string | LspMarkup; readonly parameters?: readonly { readonly label: string | readonly [number, number]; readonly documentation?: string | LspMarkup }[] }[];
  readonly activeSignature?: number;
  readonly activeParameter?: number;
}
interface LspSymbol {
  readonly name: string;
  readonly kind: number;
  readonly range: LspRange;
  readonly selectionRange: LspRange;
  readonly children?: readonly LspSymbol[];
}
interface LspTextEdit {
  readonly range: LspRange;
  readonly newText: string;
}
interface LspCodeAction {
  readonly title: string;
  readonly kind?: string;
  readonly edit?: { readonly changes?: Readonly<Record<string, readonly LspTextEdit[]>> };
}

/** A property of an object the server sent, or `undefined`; the caller checks the shape of what it gets. */
function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && key in value ? Reflect.get(value, key) : undefined;
}

function isLegend(value: unknown): value is monaco.languages.SemanticTokensLegend {
  const types = field(value, "tokenTypes");
  const modifiers = field(value, "tokenModifiers");
  return Array.isArray(types) && Array.isArray(modifiers) && types.every((item) => typeof item === "string") && modifiers.every((item) => typeof item === "string");
}

function strings(value: unknown): string[] | undefined {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? value : undefined;
}

const asMarkdown = (value: string | LspMarkup): monaco.IMarkdownString => ({ value: typeof value === "string" ? value : value.value });

function symbolOf(symbol: LspSymbol): monaco.languages.DocumentSymbol {
  return {
    name: symbol.name,
    detail: "",
    kind: symbolKind(symbol.kind),
    tags: [],
    range: range(symbol.range),
    selectionRange: range(symbol.selectionRange),
    ...(symbol.children === undefined ? {} : { children: symbol.children.map(symbolOf) }),
  };
}

/** Register the language providers of one document, selected by its private URI scheme; returns what removes them. */
function registerProviders(model: monaco.editor.ITextModel, features: LanguageFeatures): monaco.IDisposable[] {
  const key = model.uri.scheme;
  const selector: monaco.languages.LanguageSelector = { scheme: key };
  const navigation = features.navigation;
  const previews = new Map<string, monaco.editor.ITextModel>();

  /** The model a server location is shown in: this program's own, or a read-only preview of another one. */
  const modelUri = async (uri: string): Promise<monaco.Uri | null> => {
    if (uri === features.uri) return model.uri;
    if (navigation === undefined) return null;
    const answer = await features.request<{ readonly text?: unknown } | null>(PROGRAM_TEXT_METHOD, { uri }).catch(() => null);
    const known = previews.get(uri);
    if (answer === null || typeof answer.text !== "string") return known?.uri ?? null;
    if (known !== undefined) {
      if (known.getValue() !== answer.text) known.setValue(answer.text);
      return known.uri;
    }
    let path = "/program";
    try {
      path = decodeURIComponent(new URL(uri).pathname);
    } catch {
      // A URI the browser cannot parse still previews, under a plain name.
    }
    const preview = monaco.editor.createModel(answer.text, LANGUAGE_ID, monaco.Uri.from({ scheme: `${key}-ref`, path, query: uri }));
    previews.set(uri, preview);
    return preview.uri;
  };
  const located = async (locations: readonly { readonly uri: string; readonly range: LspRange }[]): Promise<monaco.languages.Location[]> => {
    const shown: monaco.languages.Location[] = [];
    for (const location of locations) {
      const uri = await modelUri(location.uri);
      if (uri !== null) shown.push({ uri, range: range(location.range) });
    }
    return shown;
  };
  /** A built-in has no source: its definition is its reference text, which opening shows in the quick reference. */
  const builtIn = (current: monaco.editor.ITextModel, at: monaco.Position): monaco.languages.Location[] => {
    const word = current.getWordAtPosition(at);
    const text = word === null || navigation === undefined ? null : navigation.documentation(word.word);
    if (word === null || text === null) return [];
    const uri = monaco.Uri.from({ scheme: `${key}-doc`, path: `/${encodeURIComponent(word.word)}` });
    const existing = previews.get(uri.toString());
    if (existing === undefined) previews.set(uri.toString(), monaco.editor.createModel(text, "plaintext", uri));
    else if (existing.getValue() !== text) existing.setValue(text);
    return [{ uri, range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 } }];
  };
  const has = (capability: string): boolean => features.capabilities[capability] !== undefined && features.capabilities[capability] !== false;
  const triggers = (capability: string, fallback: readonly string[]): string[] => strings(field(features.capabilities[capability], "triggerCharacters")) ?? [...fallback];
  const here = (params: Record<string, unknown>, at: monaco.Position): Record<string, unknown> => ({ ...params, position: { line: at.lineNumber - 1, character: at.column - 1 } });
  const disposables: monaco.IDisposable[] = [{
    dispose: () => {
      for (const preview of previews.values()) preview.dispose();
      previews.clear();
      if (navigators.get(key) === navigation) navigators.delete(key);
    },
  }];
  if (navigation !== undefined) {
    installOpener();
    navigators.set(key, navigation);
  }

  const legend = field(features.capabilities.semanticTokensProvider, "legend");
  if (isLegend(legend)) {
    disposables.push(monaco.languages.registerDocumentSemanticTokensProvider(selector, {
      getLegend: () => legend,
      async provideDocumentSemanticTokens() {
        const result = await features.request<{ readonly data: readonly number[] }>("textDocument/semanticTokens/full", {});
        return { data: Uint32Array.from(result.data) };
      },
      releaseDocumentSemanticTokens: () => undefined,
    }));
  }
  if (has("hoverProvider")) {
    disposables.push(monaco.languages.registerHoverProvider(selector, {
      async provideHover(_model, at) {
        const hover = await features.request<LspHover | null>("textDocument/hover", here({}, at));
        if (hover === null) return null;
        const contents = (Array.isArray(hover.contents) ? hover.contents : [hover.contents]) as readonly (string | LspMarkup)[];
        const shown = contents.map(asMarkdown);
        // The server hovers built-ins only; their documentation opens in the quick reference (TOOL-14).
        const word = _model.getWordAtPosition(at);
        if (word !== null && navigation !== undefined && navigation.documentation(word.word) !== null) {
          const args = encodeURIComponent(JSON.stringify([key, word.word]));
          shown.push({ value: `[Open documentation](command:${OPEN_DOCUMENTATION}?${args})`, isTrusted: { enabledCommands: [OPEN_DOCUMENTATION] } });
        }
        return { contents: shown, ...(hover.range === undefined ? {} : { range: range(hover.range) }) };
      },
    }));
  }
  if (has("completionProvider")) {
    disposables.push(monaco.languages.registerCompletionItemProvider(selector, {
      triggerCharacters: triggers("completionProvider", ["(", ":"]),
      async provideCompletionItems(current, at) {
        const items = await features.request<readonly LspCompletion[] | { readonly items: readonly LspCompletion[] }>("textDocument/completion", here({}, at));
        const word = current.getWordUntilPosition(at);
        const replace: monaco.IRange = { startLineNumber: at.lineNumber, endLineNumber: at.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
        const listed = Array.isArray(items) ? items : field(items, "items");
        const list: readonly LspCompletion[] = Array.isArray(listed) ? listed : [];
        return {
          suggestions: list.map((item) => ({
            label: item.label,
            kind: COMPLETION_KINDS[item.kind ?? 0] ?? monaco.languages.CompletionItemKind.Text,
            insertText: item.label,
            ...(item.detail === undefined ? {} : { detail: item.detail }),
            range: replace,
          })),
        };
      },
    }));
  }
  if (has("signatureHelpProvider")) {
    disposables.push(monaco.languages.registerSignatureHelpProvider(selector, {
      signatureHelpTriggerCharacters: triggers("signatureHelpProvider", ["(", ","]),
      async provideSignatureHelp(_model, at) {
        const help = await features.request<LspSignatureHelp | null>("textDocument/signatureHelp", here({}, at));
        if (help === null || help.signatures.length === 0) return null;
        return {
          value: {
            signatures: help.signatures.map((signature) => ({
              label: signature.label,
              ...(signature.documentation === undefined ? {} : { documentation: asMarkdown(signature.documentation) }),
              parameters: (signature.parameters ?? []).map((parameter) => ({
                label: parameter.label as string | [number, number],
                ...(parameter.documentation === undefined ? {} : { documentation: asMarkdown(parameter.documentation) }),
              })),
            })),
            activeSignature: help.activeSignature ?? 0,
            activeParameter: help.activeParameter ?? 0,
          },
          dispose: () => undefined,
        };
      },
    }));
  }
  if (has("definitionProvider")) {
    disposables.push(monaco.languages.registerDefinitionProvider(selector, {
      async provideDefinition(current, at) {
        const locations = await features.request<readonly { readonly uri: string; readonly range: LspRange }[] | null>("textDocument/definition", here({}, at));
        // Another program is previewed read-only and opened in its own tab by the host's opener (TOOL-14).
        const shown = await located(locations ?? []);
        return shown.length > 0 ? shown : builtIn(current, at);
      },
    }));
  }
  if (has("referencesProvider")) {
    disposables.push(monaco.languages.registerReferenceProvider(selector, {
      async provideReferences(_model, at, context) {
        const locations = await features.request<readonly { readonly uri: string; readonly range: LspRange }[] | null>(
          "textDocument/references",
          here({ context: { includeDeclaration: context.includeDeclaration } }, at),
        );
        return located(locations ?? []);
      },
    }));
  }
  if (has("documentSymbolProvider")) {
    disposables.push(monaco.languages.registerDocumentSymbolProvider(selector, {
      async provideDocumentSymbols() {
        const symbols = await features.request<readonly LspSymbol[] | null>("textDocument/documentSymbol", {});
        return (symbols ?? []).map(symbolOf);
      },
    }));
  }
  if (has("codeActionProvider")) {
    disposables.push(monaco.languages.registerCodeActionProvider(selector, {
      async provideCodeActions(_model, selected) {
        const actions = await features.request<readonly LspCodeAction[] | null>("textDocument/codeAction", {
          range: { start: { line: selected.startLineNumber - 1, character: selected.startColumn - 1 }, end: { line: selected.endLineNumber - 1, character: selected.endColumn - 1 } },
          context: { diagnostics: [] },
        });
        const fixes = (actions ?? []).flatMap((action) => {
          const edits = action.edit?.changes?.[features.uri];
          // An action that runs a client command (the Toolkit 2.x conversion preview) has no edit to apply here.
          if (edits === undefined || edits.length === 0) return [];
          return [{
            title: action.title,
            ...(action.kind === undefined ? {} : { kind: action.kind }),
            edit: { edits: edits.map((edit) => ({ resource: model.uri, versionId: undefined, textEdit: { range: range(edit.range), text: edit.newText } })) },
          }];
        });
        return { actions: fixes, dispose: () => undefined };
      },
    }));
  }
  if (has("foldingRangeProvider")) {
    // The program's brace blocks (TOOL-15); they replace Monaco's indentation folding and feed sticky scroll.
    disposables.push(monaco.languages.registerFoldingRangeProvider(selector, {
      async provideFoldingRanges() {
        const ranges = await features.request<readonly { readonly startLine: number; readonly endLine: number }[] | null>("textDocument/foldingRange", {});
        return (ranges ?? []).map((item) => ({ start: item.startLine + 1, end: item.endLine + 1 }));
      },
    }));
  }
  if (has("documentFormattingProvider")) {
    disposables.push(monaco.languages.registerDocumentFormattingEditProvider(selector, {
      async provideDocumentFormattingEdits(_model, options) {
        const edits = await features.request<readonly LspTextEdit[] | null>("textDocument/formatting", { options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces } });
        return (edits ?? []).map((edit) => ({ range: range(edit.range), text: edit.newText }));
      },
    }));
  }
  return disposables;
}

/** Sticky scroll is one switch for every code editor of the page (TOOL-15). */
let stickyScroll = true;
const stickyEditors = new Set<monaco.editor.IStandaloneCodeEditor>();
const stickyOptions = (): monaco.editor.IEditorStickyScrollOptions => ({ enabled: stickyScroll, defaultModel: "foldingProviderModel", maxLineCount: 5 });

/** Make the Monaco surface factory for a page. The page imports this module and gives the result to its projects. */
export function createMonacoSurfaceFactory(options: MonacoSurfaceOptions): TextSurfaceFactory {
  return (element: HTMLElement, host: TextSurfaceHost): TextSurface => {
    install(options);
    surfaces += 1;
    const uri = monaco.Uri.from({ scheme: `tkr-${surfaces}`, path: `/${host.name}` });
    const model = monaco.editor.createModel(host.text, LANGUAGE_ID, uri);
    // The document and the surface agree on `LF`: a pasted CRLF is normalised to it, and offsets count one per break.
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    themeElement = element;
    watchScheme();
    defineTheme(host.preferences);
    const editor = monaco.editor.create(element, {
      model,
      theme: THEME,
      automaticLayout: true,
      minimap: { enabled: false },
      stickyScroll: stickyOptions(),
      scrollBeyondLastLine: false,
      readOnly: host.readOnly,
      tabSize: 4,
      insertSpaces: true,
      detectIndentation: false,
      renderWhitespace: "selection",
      fixedOverflowWidgets: true,
      "semanticHighlighting.enabled": true,
      ariaLabel: "Program text. Press Control+M, or Command+M on a Mac, to let Tab leave the editor.",
      accessibilitySupport: "auto",
    });
    const undo = editor.addAction({
      id: "tkr-document-undo",
      label: "Undo",
      contextMenuGroupId: "1_modification",
      contextMenuOrder: 1,
      run: () => {
        if (!host.onUndo()) void model.undo();
      },
    });
    const redo = editor.addAction({
      id: "tkr-document-redo",
      label: "Redo",
      contextMenuGroupId: "1_modification",
      contextMenuOrder: 2,
      run: () => {
        if (!host.onRedo()) void model.redo();
      },
    });
    // Applying the document's text to the model is not the author editing it.
    let applying = false;
    let providers: monaco.IDisposable[] = [];
    const changes = model.onDidChangeContent((event) => {
      if (applying) return;
      host.onChange(event.changes.map((change): TextChange => ({ from: change.rangeOffset, to: change.rangeOffset + change.rangeLength, text: change.text })));
    });
    const keys = editor.onKeyDown((event) => {
      const command = event.ctrlKey || event.metaKey;
      if (command && !event.altKey && event.keyCode === monaco.KeyCode.KeyS) {
        event.preventDefault();
        event.stopPropagation();
        host.onSave();
      } else if (command && !event.altKey && event.keyCode === monaco.KeyCode.KeyZ) {
        if (event.shiftKey ? host.onRedo() : host.onUndo()) {
          event.preventDefault();
          event.stopPropagation();
        }
      } else if (command && !event.altKey && !event.shiftKey && event.keyCode === monaco.KeyCode.KeyY) {
        if (host.onRedo()) {
          event.preventDefault();
          event.stopPropagation();
        }
      } else if (event.keyCode === monaco.KeyCode.Escape) {
        host.onEscape();
      }
    });
    const blur = editor.onDidBlurEditorText(() => host.onBlur());
    stickyEditors.add(editor);
    const cursor = editor.onDidChangeCursorPosition((event) => host.onCursorLine?.(event.position.lineNumber - 1));

    const selectOffsets = (from: number, to: number): void => {
      const start = model.getPositionAt(from);
      const end = model.getPositionAt(to);
      editor.setSelection(new monaco.Selection(start.lineNumber, start.column, end.lineNumber, end.column));
      editor.revealRangeInCenterIfOutsideViewport(new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column));
    };

    return {
      setText(text) {
        const change = diffText(model.getValue(), text);
        if (change === null) return;
        const before = editor.getSelection();
        const start = model.getPositionAt(change.from);
        const end = model.getPositionAt(change.to);
        applying = true;
        try {
          model.applyEdits([{ range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column), text: change.text, forceMoveMarkers: false }]);
        } finally {
          applying = false;
        }
        if (before !== null) editor.setSelection(before);
      },
      getText: () => model.getValue(),
      getSelection: () => {
        const selection = editor.getSelection();
        return selection === null ? { from: 0, to: 0 } : { from: model.getOffsetAt(selection.getStartPosition()), to: model.getOffsetAt(selection.getEndPosition()) };
      },
      select(from, to) {
        selectOffsets(from, to);
        editor.focus();
      },
      runNavigation(action) {
        editor.focus();
        // Monaco registers these as commands, not editor actions, so `getAction` cannot find them; `trigger` runs them.
        editor.trigger("tkr-command", NAVIGATION_ACTIONS[action], null);
      },
      toggleStickyScroll() {
        stickyScroll = !stickyScroll;
        for (const each of stickyEditors) each.updateOptions({ stickyScroll: stickyOptions() });
        return stickyScroll;
      },
      stickyScroll: () => stickyScroll,
      wordAtCursor() {
        const position = editor.getPosition();
        return position === null ? null : model.getWordAtPosition(position)?.word ?? null;
      },
      revealLine(line) {
        const target = Math.min(Math.max(line + 1, 1), model.getLineCount());
        editor.setPosition({ lineNumber: target, column: 1 });
        editor.revealLineInCenterIfOutsideViewport(target);
        editor.focus();
      },
      setReadOnly: (readOnly) => editor.updateOptions({ readOnly }),
      // The theme is global to the page: the latest change wins, and every editor shows it.
      setPreferences: defineTheme,
      setDiagnostics(diagnostics) {
        monaco.editor.setModelMarkers(model, LANGUAGE_ID, diagnostics.map((item) => ({
          ...range(item.range),
          severity: SEVERITY[item.severity ?? 1] ?? monaco.MarkerSeverity.Error,
          message: item.message,
          source: "rpgcode",
          ...(item.code === undefined ? {} : { code: String(item.code) }),
        })));
      },
      setLanguage(features) {
        for (const provider of providers) provider.dispose();
        providers = features === null ? [] : registerProviders(model, features);
      },
      focus: () => editor.focus(),
      dispose() {
        for (const provider of providers) provider.dispose();
        providers = [];
        monaco.editor.setModelMarkers(model, LANGUAGE_ID, []);
        keys.dispose();
        undo.dispose();
        redo.dispose();
        blur.dispose();
        cursor.dispose();
        stickyEditors.delete(editor);
        changes.dispose();
        editor.dispose();
        model.dispose();
      },
    };
  };
}
