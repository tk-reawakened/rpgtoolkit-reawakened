import * as vscode from "vscode";
import { artworkSourceCodec, createDocumentIdentity, DEFAULT_EDITOR_PREFERENCES, type ArtworkSourceCommand, type ArtworkSourceSnapshot } from "@tk-reawakened/editor-model";
import type { Capability } from "@tk-reawakened/platform-services";
import { isEditorHostRequest, type BridgeMessage } from "./document-bridge.js";
import { applyNativeTextEdit } from "./native-text-edit.ts";

interface ArtworkPanel {
  readonly panel: vscode.WebviewPanel;
  readonly disposables: vscode.Disposable[];
  initialized: boolean;
  showingInvalidSource: boolean;
}
type ApplyResult = { readonly ok: true; readonly editId: string } | { readonly ok: false; readonly rejection: { readonly reason: "invalid"; readonly message: string } };
const INITIAL_BROWSER_STATE = { selection: null, path: null, scrollTop: 0, autotileMarks: [] } as const;

/** Keeps the VS Code TextDocument as the only mutable source and delegates its undo history to the host. */
export function createNativeArtworkSourceTextEditorProvider(
  context: vscode.ExtensionContext,
  html: (webview: vscode.Webview, context: vscode.ExtensionContext) => string,
  capabilities: readonly Capability[],
): vscode.CustomTextEditorProvider {
  const panelsByDocument = new Map<string, Set<ArtworkPanel>>();
  const lastValidSnapshots = new Map<string, ArtworkSourceSnapshot>();
  const queuedEdits = new Map<string, Promise<void>>();
  const unreadableBacking = new Map<string, string>();
  const encoder = new TextEncoder();
  const keyFor = (document: vscode.TextDocument): string => document.uri.toString();
  const identityFor = (document: vscode.TextDocument) => {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    const rootPath = folder?.uri.path.replace(/\/+$/, "") ?? "";
    const folderPrefix = `${rootPath}/`;
    const relativePath = folder !== undefined && document.uri.path.startsWith(folderPrefix)
      ? document.uri.path.slice(folderPrefix.length)
      : folder !== undefined && document.uri.path === rootPath ? "" : document.uri.path.replace(/^\//, "");
    return createDocumentIdentity(folder?.uri.toString() ?? document.uri.scheme, relativePath);
  };
  const checkBacking = async (document: vscode.TextDocument): Promise<void> => {
    try {
      const bytes = await vscode.workspace.fs.readFile(document.uri);
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      unreadableBacking.delete(keyFor(document));
    } catch (error) {
      unreadableBacking.set(keyFor(document), error instanceof TypeError
        ? "The file contains invalid UTF-8 bytes. Repair it in a text editor before using the visual editor."
        : "The file could not be read to verify its UTF-8 bytes. The visual editor cannot safely edit it.");
    }
  };
  const parseSnapshot = (document: vscode.TextDocument): ArtworkSourceSnapshot | null => {
    const parsed = artworkSourceCodec.read(encoder.encode(document.getText()), identityFor(document).path);
    if (!parsed.ok) return null;
    return { identity: identityFor(document), dirty: document.isDirty, readOnly: null, canUndo: false, canRedo: false, edits: [], saving: false, saveError: null, conflict: null, artwork: parsed.value.artwork };
  };
  const invalidReason = (document: vscode.TextDocument): string => {
    const backingProblem = unreadableBacking.get(keyFor(document));
    if (backingProblem !== undefined) return backingProblem;
    const parsed = artworkSourceCodec.read(encoder.encode(document.getText()), identityFor(document).path);
    return parsed.ok ? "" : parsed.error.message;
  };

  const snapshotFor = (document: vscode.TextDocument): ArtworkSourceSnapshot | null => {
    const key = keyFor(document);
    if (unreadableBacking.has(key)) return null;
    const current = parseSnapshot(document);
    if (current !== null) { lastValidSnapshots.set(key, current); return current; }
    const lastValid = lastValidSnapshots.get(key);
    return lastValid === undefined ? null : {
      ...lastValid, dirty: document.isDirty,
      readOnly: { code: "no-same-version-writer", message: `The artwork source is invalid. The visual editor is read-only until the source is valid. ${invalidReason(document)}` },
      canUndo: false, canRedo: false, edits: [], saving: false, saveError: null, conflict: null,
    };
  };
  const post = (target: ArtworkPanel, message: BridgeMessage): void => { void target.panel.webview.postMessage(message); };
  const invalidHtml = (reason: string): string => {
    const escape = (value: string): string => value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
    return `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Invalid artwork source</title></head><body><main aria-label="Native artwork source"><h1>Native artwork source</h1><p role="status">The artwork source is invalid. The visual editor is read-only until the source is valid.</p><p>${escape(reason)}</p><p>Correct the source in the text editor. This view will recover when the document becomes valid.</p></main></body></html>`;
  };
  const disposePanel = (documentKey: string, target: ArtworkPanel): void => {
    for (const disposable of target.disposables) disposable.dispose();
    const panels = panelsByDocument.get(documentKey);
    panels?.delete(target);
    if (panels?.size === 0) { panelsByDocument.delete(documentKey); lastValidSnapshots.delete(documentKey); unreadableBacking.delete(documentKey); }
  };
  const refreshDocument = (document: vscode.TextDocument): void => {
    const snapshot = snapshotFor(document);
    const panels = panelsByDocument.get(keyFor(document));
    if (panels === undefined) return;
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
    if (!artworkSourceCodec.isCommand(command)) return { ok: false, rejection: { reason: "invalid", message: "That is not an edit this artwork source understands." } };
    const currentText = document.getText();
    const parsed = artworkSourceCodec.read(encoder.encode(currentText), identityFor(document).path);
    if (!parsed.ok) return { ok: false, rejection: { reason: "invalid", message: "The artwork source is invalid. Correct the YAML before making a visual edit." } };
    const nextModel = artworkSourceCodec.apply(parsed.value, command as ArtworkSourceCommand);
    const next = artworkSourceCodec.write(nextModel);
    if (!next.ok) return { ok: false, rejection: { reason: "invalid", message: next.error.message } };
    const accepted = await applyNativeTextEdit(document, currentText, new TextDecoder().decode(next.value));
    if (accepted === "unchanged") return { ok: false, rejection: { reason: "invalid", message: "The artwork source edit made no change." } };
    if (accepted === "refused") return { ok: false, rejection: { reason: "invalid", message: "VS Code could not apply the artwork source edit." } };
    const snapshot = parseSnapshot(document);
    if (snapshot === null) return { ok: false, rejection: { reason: "invalid", message: "The edit was applied, but the artwork source could not be read afterward." } };
    lastValidSnapshots.set(keyFor(document), snapshot);
    return { ok: true, editId: `native-artwork-source-${document.version}` };
  };
  return {
    async resolveCustomTextEditor(document, panel): Promise<void> {
      await checkBacking(document);
      const documentKey = keyFor(document);
      const firstSnapshot = snapshotFor(document);
      const target: ArtworkPanel = { panel, disposables: [], initialized: false, showingInvalidSource: firstSnapshot === null };
      const panels = panelsByDocument.get(documentKey) ?? new Set<ArtworkPanel>();
      panels.add(target);
      panelsByDocument.set(documentKey, panels);
      target.disposables.push(panel.webview.onDidReceiveMessage(async (value: unknown) => {
        if (!isEditorHostRequest(value)) return;
        if (value.type === "ready") {
          target.initialized = true;
          const snapshot = snapshotFor(document);
          if (snapshot === null) { target.initialized = false; target.showingInvalidSource = true; panel.webview.html = invalidHtml(invalidReason(document)); return; }
          post(target, { type: "initialize", kind: "artwork-source", snapshot, capabilities, browserState: INITIAL_BROWSER_STATE, boardPreferences: DEFAULT_EDITOR_PREFERENCES });
          return;
        }
        if (value.type === "edit") {
          const existing = queuedEdits.get(documentKey) ?? Promise.resolve();
          let result: ApplyResult;
          const next = existing.then(async () => { result = await applyCommand(document, value.command); });
          queuedEdits.set(documentKey, next.catch(() => undefined));
          await next.catch(() => { result = { ok: false, rejection: { reason: "invalid", message: "The artwork source edit could not be applied." } }; });
          const snapshot = snapshotFor(document);
          if (snapshot !== null) post(target, { type: "edit-result", requestId: value.requestId, result: result!, snapshot });
          return;
        }
        if (value.type === "save") {
          let saved: vscode.Uri | undefined;
          let saveError: string | null = null;
          try { saved = await vscode.workspace.save(document.uri); }
          catch (error) { saveError = error instanceof Error ? error.message : String(error); }
          const snapshot = snapshotFor(document);
          const result = saved === undefined
            ? { ok: false as const, failure: { document: identityFor(document).path, kind: "write" as const, code: null, message: saveError === null ? `VS Code could not save ${identityFor(document).path}.` : `VS Code could not save ${identityFor(document).path}: ${saveError}` } }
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
