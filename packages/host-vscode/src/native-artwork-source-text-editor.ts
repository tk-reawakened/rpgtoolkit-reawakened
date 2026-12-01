import * as vscode from "vscode";
import { artworkSourceCodec, createDocumentIdentity, DEFAULT_EDITOR_PREFERENCES, kindForPath, type ArtworkSourceSnapshot } from "@tk-reawakened/editor-model";
import type { Capability } from "@tk-reawakened/platform-services";
import { isEditorHostRequest, type BridgeMessage } from "./document-bridge.ts";
import { relativeToWorkspace } from "./launch-prompts.ts";
import { applyNativeTextEdit } from "./native-text-edit.ts";

interface ArtworkSourcePanel {
  readonly panel: vscode.WebviewPanel;
  readonly disposables: vscode.Disposable[];
  initialized: boolean;
  showingInvalidSource: boolean;
}
type ApplyResult =
  | { readonly ok: true; readonly editId: string }
  | { readonly ok: false; readonly rejection: { readonly reason: "invalid" | "read-only"; readonly message: string } };

/** Pre-save recovery capture owned by the extension; a non-null message means the save must not happen. */
export interface ArtworkSourceSaveGate {
  prepare(document: vscode.TextDocument): Promise<string | null>;
  abandon(document: vscode.TextDocument): void;
}

const INITIAL_BROWSER_STATE = { selection: null, path: null, scrollTop: 0, autotileMarks: [] } as const;
const encoder = new TextEncoder();

/** The TextDocument is the only mutable artwork source; VS Code owns its undo, save and backup (ADR 0022 D2). */
export function createNativeArtworkSourceTextEditorProvider(
  context: vscode.ExtensionContext,
  html: (webview: vscode.Webview, context: vscode.ExtensionContext) => string,
  capabilities: readonly Capability[],
  saveGate?: ArtworkSourceSaveGate,
): vscode.CustomTextEditorProvider {
  const panelsByDocument = new Map<string, Set<ArtworkSourcePanel>>();
  const lastValidSnapshots = new Map<string, ArtworkSourceSnapshot>();
  const queuedEdits = new Map<string, Promise<void>>();
  const unreadableBacking = new Map<string, string>();
  const savingDocuments = new Set<string>();

  const keyFor = (document: vscode.TextDocument): string => document.uri.toString();
  const identityFor = (document: vscode.TextDocument) => {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    const relative = folder === undefined ? undefined : relativeToWorkspace(folder.uri, document.uri);
    return createDocumentIdentity(folder?.uri.toString() ?? document.uri.scheme, relative ?? document.uri.path.replace(/^\//, ""));
  };
  const parseSnapshot = (document: vscode.TextDocument): ArtworkSourceSnapshot | null => {
    if (kindForPath(document.uri.path)?.id !== "artwork-source") return null;
    const identity = identityFor(document);
    const parsed = artworkSourceCodec.read(encoder.encode(document.getText()), identity.path);
    if (!parsed.ok) return null;
    const key = keyFor(document);
    return {
      identity, dirty: document.isDirty, readOnly: null, canUndo: false, canRedo: false, edits: [],
      saving: savingDocuments.has(key), saveError: null, conflict: null, artwork: parsed.value.artwork, revision: document.version,
    };
  };
  const checkBacking = async (document: vscode.TextDocument): Promise<void> => {
    const key = keyFor(document);
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(await vscode.workspace.fs.readFile(document.uri));
      unreadableBacking.delete(key);
    } catch (error) {
      unreadableBacking.set(key, error instanceof TypeError
        ? "The file contains invalid UTF-8 bytes. Open it as text and explicitly repair and save it before using the visual editor."
        : "The file could not be read to verify its UTF-8 bytes. The visual editor cannot safely edit it.");
    }
  };
  const invalidReason = (document: vscode.TextDocument): string => {
    const backingProblem = unreadableBacking.get(keyFor(document));
    if (backingProblem !== undefined) return backingProblem;
    const parsed = artworkSourceCodec.read(encoder.encode(document.getText()), identityFor(document).path);
    return parsed.ok ? "This file is not a valid native artwork source." : parsed.error.message;
  };
  const snapshotFor = (document: vscode.TextDocument): ArtworkSourceSnapshot | null => {
    const key = keyFor(document);
    if (unreadableBacking.has(key)) return null;
    const current = parseSnapshot(document);
    if (current !== null) {
      lastValidSnapshots.set(key, current);
      return current;
    }
    const lastValid = lastValidSnapshots.get(key);
    if (lastValid === undefined) return null;
    return {
      ...lastValid,
      dirty: document.isDirty,
      saving: savingDocuments.has(key),
      readOnly: { code: "no-same-version-writer", message: `The source is invalid. The visual editor is read-only until it is valid. ${invalidReason(document)}` },
    };
  };
  const post = (target: ArtworkSourcePanel, message: BridgeMessage): void => { void target.panel.webview.postMessage(message); };
  const escape = (value: string): string => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
  const invalidHtml = (reason: string): string => `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Invalid artwork source</title></head><body><main aria-label="Native artwork source"><h1>Native artwork source</h1><p role="status">The source is invalid. The visual editor is read-only until it is valid.</p><p>${escape(reason)}</p><p>Correct the YAML in VS Code's text editor. This view recovers automatically when the document becomes valid.</p></main></body></html>`;
  const disposePanel = (documentKey: string, target: ArtworkSourcePanel): void => {
    for (const disposable of target.disposables) disposable.dispose();
    const panels = panelsByDocument.get(documentKey);
    panels?.delete(target);
    if (panels?.size === 0) {
      panelsByDocument.delete(documentKey);
      lastValidSnapshots.delete(documentKey);
      unreadableBacking.delete(documentKey);
      savingDocuments.delete(documentKey);
    }
  };
  const refreshDocument = (document: vscode.TextDocument): void => {
    const panels = panelsByDocument.get(keyFor(document));
    if (panels === undefined) return;
    const snapshot = snapshotFor(document);
    for (const target of panels) {
      if (snapshot === null) {
        target.showingInvalidSource = true;
        target.initialized = false;
        target.panel.webview.html = invalidHtml(invalidReason(document));
      } else if (target.showingInvalidSource) {
        target.showingInvalidSource = false;
        target.initialized = false;
        target.panel.webview.html = html(target.panel.webview, context);
      } else if (target.initialized) post(target, { type: "snapshot", snapshot });
    }
  };
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((event) => {
    if (panelsByDocument.has(keyFor(event.document))) refreshDocument(event.document);
  }));
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument((document) => {
    if (panelsByDocument.has(keyFor(document))) void checkBacking(document).then(() => refreshDocument(document));
  }));

  const applyCommand = async (document: vscode.TextDocument, command: unknown): Promise<ApplyResult> => {
    const invalid = (message: string): ApplyResult => ({ ok: false, rejection: { reason: "invalid", message } });
    if (unreadableBacking.has(keyFor(document))) return invalid("The artwork source file could not be verified from disk.");
    if (kindForPath(document.uri.path)?.id !== "artwork-source" || !artworkSourceCodec.isCommand(command)) return invalid("That is not an edit this native artwork source understands.");
    if (command.type === "apply-artwork-cel-effect") return invalid("Native pixel effects are only available in the browser editor.");
    const currentText = document.getText();
    const parsed = artworkSourceCodec.read(encoder.encode(currentText), identityFor(document).path);
    if (!parsed.ok) return invalid("The source is invalid. Correct the YAML before making a visual edit.");
    const next = artworkSourceCodec.apply(parsed.value, command);
    const rejection = artworkSourceCodec.refuse(next, command, parsed.value);
    if (rejection !== null) return { ok: false, rejection };
    if (await applyNativeTextEdit(document, currentText, next.text) !== "applied") return invalid("VS Code could not apply the edit.");
    if (parseSnapshot(document) === null) return invalid("The edit was applied, but the document could not be read afterward.");
    return { ok: true, editId: `native-text-${document.version}` };
  };

  return {
    async resolveCustomTextEditor(document, panel): Promise<void> {
      await checkBacking(document);
      const documentKey = keyFor(document);
      const firstSnapshot = snapshotFor(document);
      const target: ArtworkSourcePanel = { panel, disposables: [], initialized: false, showingInvalidSource: firstSnapshot === null };
      const panels = panelsByDocument.get(documentKey) ?? new Set<ArtworkSourcePanel>();
      panels.add(target);
      panelsByDocument.set(documentKey, panels);

      target.disposables.push(panel.webview.onDidReceiveMessage(async (value: unknown) => {
        if (!isEditorHostRequest(value)) return;
        if (value.type === "ready") {
          const snapshot = snapshotFor(document);
          if (snapshot === null) {
            target.initialized = false;
            target.showingInvalidSource = true;
            panel.webview.html = invalidHtml(invalidReason(document));
            return;
          }
          target.initialized = true;
          post(target, { type: "initialize", kind: "artwork-source", snapshot, capabilities, browserState: INITIAL_BROWSER_STATE, boardPreferences: DEFAULT_EDITOR_PREFERENCES });
          return;
        }
        if (value.type === "edit") {
          const previous = queuedEdits.get(documentKey) ?? Promise.resolve();
          let result: ApplyResult = { ok: false, rejection: { reason: "invalid", message: "The edit could not be applied." } };
          const next = previous.then(async () => { result = await applyCommand(document, value.command); });
          queuedEdits.set(documentKey, next.catch(() => undefined));
          await next.catch(() => undefined);
          const snapshot = snapshotFor(document);
          if (snapshot !== null) post(target, { type: "edit-result", requestId: value.requestId, result, snapshot });
          return;
        }
        if (value.type === "save") {
          savingDocuments.add(documentKey);
          refreshDocument(document);
          let saved: vscode.Uri | undefined;
          let saveError: string | null = null;
          let refused: string | null = null;
          try {
            refused = saveGate === undefined ? null : await saveGate.prepare(document);
            if (refused === null) {
              let saveEventObserved = false;
              const saveEvent = vscode.workspace.onDidSaveTextDocument((savedDocument) => {
                if (savedDocument.uri.toString() === document.uri.toString()) saveEventObserved = true;
              });
              try {
                saved = await vscode.workspace.save(document.uri);
                // An undefined result can mean either refusal or a completed retry; confirm a real save event and persisted text.
                if (saved === undefined && saveEventObserved && !document.isDirty) {
                  const savedText = new TextDecoder("utf-8", { fatal: true }).decode(await vscode.workspace.fs.readFile(document.uri)).replace(/\r\n?/g, "\n");
                  const currentText = document.getText().replace(/\r\n?/g, "\n");
                  if (saveEventObserved && !document.isDirty && savedText === currentText) saved = document.uri;
                }
              } finally {
                saveEvent.dispose();
              }
            }
          }
          catch (error) { saveError = error instanceof Error ? error.message : String(error); }
          finally {
            if (saved === undefined) saveGate?.abandon(document);
            savingDocuments.delete(documentKey);
            await checkBacking(document);
            refreshDocument(document);
          }
          const snapshot = snapshotFor(document);
          const result = saved === undefined
            ? { ok: false as const, failure: { document: identityFor(document).path, kind: "write" as const, code: null, message: refused !== null ? refused : saveError === null ? `VS Code could not save ${identityFor(document).path}.` : `VS Code could not save ${identityFor(document).path}: ${saveError}` } }
            : { ok: true as const };
          if (snapshot !== null) post(target, { type: "save-result", requestId: value.requestId, result, snapshot });
        }
      }));
      target.disposables.push(panel.onDidDispose(() => disposePanel(documentKey, target)));
      panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist")] };
      panel.webview.html = firstSnapshot === null ? invalidHtml(invalidReason(document)) : html(panel.webview, context);
    },
  };
}
