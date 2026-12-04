import * as vscode from "vscode";
import { artworkSourceCodec, createDocumentIdentity, createNativeRegionBrush, createSceneBuildOwnershipReader, declaredProjectLayoutOfMainFromBytes, DEFAULT_EDITOR_PREFERENCES, kindForPath, prepareNativeRegionBrush, projectLayoutOwnerForDocumentPath, resolveReservedFolderPath, type ArtworkSourceSnapshot, type CheckpointGroups, type NativeRegionBrushCreation } from "@tk-reawakened/editor-model";
import { createBrowserSession, type BrowserSession } from "@tk-reawakened/editor-ui/browser-session";
import { isEditorHostRequest, applyBrowserStatePatch, type BridgeMessage } from "./document-bridge.ts";
import { relativeToWorkspace } from "./launch-prompts.ts";
import { platformError, platformOk, type Capability, type PlatformResult } from "@tk-reawakened/platform-services";
import { createVscodeFileSystem } from "./filesystem.ts";
import { vscodeSceneInputCheck, vscodeSceneRead } from "./scene-input-state.ts";
import { applyNativeTextEdit } from "./native-text-edit.ts";
import { initializeNativeArtworkSource } from "./native-artwork-source-initialization.ts";

type ArtworkSourcePanel = { readonly panel: vscode.WebviewPanel; readonly disposables: vscode.Disposable[]; initialized: boolean; showingInvalidSource: boolean; disposed: boolean };
type BackingCheck = { readonly done: Promise<void>; problem: string | null | undefined };
type ApplyResult =
  | { readonly ok: true; readonly editId: string }
  | { readonly ok: false; readonly rejection: { readonly reason: "invalid" | "read-only"; readonly message: string } };

/** Pre-save recovery capture owned by the extension; a non-null message means the save must not happen. */
export interface ArtworkSourceSaveGate {
  prepare(document: vscode.TextDocument): Promise<string | null>;
  abandon(document: vscode.TextDocument): void;
}
const encoder = new TextEncoder();
const backingDecoder = new TextDecoder("utf-8", { fatal: true });

/** The TextDocument is the only mutable artwork source; VS Code owns its undo, save and backup (ADR 0022 D2). */
export function createNativeArtworkSourceTextEditorProvider(
  context: vscode.ExtensionContext,
  html: (webview: vscode.Webview, context: vscode.ExtensionContext) => string,
  capabilities: readonly Capability[],
  saveGate: ArtworkSourceSaveGate | undefined,
  checkpointsFor: (folder: vscode.WorkspaceFolder) => Pick<CheckpointGroups, "createOnly">,
  browserSessionFor: (folder: vscode.WorkspaceFolder, mainPath: string) => BrowserSession,
): vscode.CustomTextEditorProvider {
  const panelsByDocument = new Map<string, Set<ArtworkSourcePanel>>();
  const lastValidSnapshots = new Map<string, ArtworkSourceSnapshot>();
  const queuedEdits = new Map<string, Promise<void>>();
  const backingChecks = new Map<string, BackingCheck>();
  const savingDocuments = new Set<string>();
  type BrushRead = { readonly controller: AbortController; readonly read: { readonly signal: AbortSignal; dispose(): void } };
  const brushRequests = new Map<string, Map<string, BrushRead>>();
  const browserSessions = new Map<string, { readonly session: BrowserSession; applying: boolean; unsubscribe: () => void }>();

  const keyFor = (document: vscode.TextDocument): string => document.uri.toString();
  const identityFor = (document: vscode.TextDocument) => {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    const relative = folder === undefined ? undefined : relativeToWorkspace(folder.uri, document.uri);
    return createDocumentIdentity(folder?.uri.toString() ?? document.uri.scheme, relative ?? document.uri.path.replace(/^\//, ""));
  };
  const ownerFor = async (document: vscode.TextDocument) => {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    const path = folder === undefined ? undefined : relativeToWorkspace(folder.uri, document.uri);
    if (folder === undefined || path === undefined) return null;
    const fs = createVscodeFileSystem(folder.uri);
    const main = await resolveReservedFolderPath(fs, "Main");
    if (main.failure !== null) return null;
    const listing = await fs.list(main.path);
    if (!listing.ok) return null;
    const owners = await Promise.all(listing.value.filter((entry) => entry.kind === "file" && /\.gam$/i.test(entry.name)).map(async (entry) => {
      const mainPath = `${main.path}/${entry.name}`;
      const bytes = await fs.readProject(folder.uri.toString(), mainPath);
      if (!bytes.ok) return null;
      const layout = await declaredProjectLayoutOfMainFromBytes(fs, bytes.value, mainPath);
      return layout === null ? null : { mainPath, layout };
    }));
    const owner = projectLayoutOwnerForDocumentPath(path, owners.filter((candidate) => candidate !== null));
    return owner === null || owner.mainPath === null || owner.layout.projectFolder === null
      ? null : { folder, fs, mainPath: owner.mainPath, layout: owner.layout, path };
  };
  const sessionFor = async (document: vscode.TextDocument): Promise<BrowserSession> => {
    const key = keyFor(document);
    const existing = browserSessions.get(key);
    if (existing !== undefined) return existing.session;
    const owner = await ownerFor(document);
    const session = owner === null ? createBrowserSession() : browserSessionFor?.(owner.folder, owner.mainPath) ?? createBrowserSession();
    const entry: { readonly session: BrowserSession; applying: boolean; unsubscribe: () => void } = { session, applying: false, unsubscribe: () => undefined };
    entry.unsubscribe = session.subscribe((changes) => {
      if (entry.applying) return;
      for (const target of panelsByDocument.get(key) ?? []) if (target.initialized) post(target, { type: "browser-state", changes });
    });
    browserSessions.set(key, entry);
    return session;
  };
  const cancelRequests = (documentKey: string, requestId?: string): void => {
    const requests = brushRequests.get(documentKey);
    if (requests === undefined) return;
    if (requestId !== undefined) requests.get(requestId)?.controller.abort();
    else for (const request of requests.values()) request.controller.abort();
  };
  const beginBrushRead = (document: vscode.TextDocument, requestId: string, revision: number): BrushRead | null => {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (folder === undefined) return null;
    const read = vscodeSceneRead(folder.uri, () => !document.isClosed && document.version === revision);
    const controller = new AbortController();
    const value = { controller, read };
    let requests = brushRequests.get(keyFor(document));
    if (requests === undefined) { requests = new Map(); brushRequests.set(keyFor(document), requests); }
    requests.get(requestId)?.controller.abort();
    requests.set(requestId, value);
    return value;
  };
  const finishBrushRead = (documentKey: string, requestId: string): void => {
    const requests = brushRequests.get(documentKey);
    const active = requests?.get(requestId);
    active?.read.dispose();
    requests?.delete(requestId);
    if (requests?.size === 0) brushRequests.delete(documentKey);
  };
  const parseSnapshot = (document: vscode.TextDocument): ArtworkSourceSnapshot | null => {
    if (kindForPath(document.uri.path)?.id !== "artwork-source") return null;
    const identity = identityFor(document);
    const parsed = artworkSourceCodec.read(encoder.encode(document.getText()), identity.path);
    if (!parsed.ok) return null;
    const key = keyFor(document);
    return {
      identity, dirty: document.isDirty, readOnly: null, canUndo: false, canRedo: false, edits: [],
      saving: savingDocuments.has(key), saveError: null, conflict: null, artwork: parsed.value.artwork, sourceText: parsed.value.text,
    };
  };
  const invalidReason = (document: vscode.TextDocument): string => {
    const backingProblem = backingChecks.get(keyFor(document))?.problem;
    if (backingProblem !== null && backingProblem !== undefined) return backingProblem;
    const parsed = artworkSourceCodec.read(encoder.encode(document.getText()), identityFor(document).path);
    return parsed.ok ? "This file is not a valid native artwork source." : parsed.error.message;
  };
  const snapshotFor = (document: vscode.TextDocument): ArtworkSourceSnapshot | null => {
    const key = keyFor(document);
    if (backingChecks.get(key)?.problem !== null) return null;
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
      sourceText: document.getText(),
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
      cancelRequests(documentKey);
      browserSessions.get(documentKey)?.unsubscribe();
      browserSessions.delete(documentKey);
      lastValidSnapshots.delete(documentKey);
      backingChecks.delete(documentKey);
    }
  };
  const refreshDocument = (document: vscode.TextDocument): void => {
    const key = keyFor(document);
    const panels = panelsByDocument.get(key);
    if (panels === undefined || backingChecks.get(key)?.problem === undefined) return;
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
      } else if (target.initialized) {
        post(target, { type: "document-revision", revision: document.version });
        post(target, { type: "snapshot", snapshot });
      }
    }
  };
  const verifyBacking = async (document: vscode.TextDocument): Promise<string | null> => {
    let bytes: Uint8Array;
    try {
      bytes = await vscode.workspace.fs.readFile(document.uri);
    } catch {
      return "The file could not be read to verify its UTF-8 bytes. The visual editor cannot safely edit it.";
    }
    try {
      backingDecoder.decode(bytes);
      return null;
    } catch {
      return "The file contains invalid UTF-8 bytes. Open it as text and explicitly repair and save it before using the visual editor.";
    }
  };
  const refreshBacking = (document: vscode.TextDocument): Promise<void> => {
    const key = keyFor(document);
    const check: BackingCheck = {
      problem: undefined,
      done: verifyBacking(document).then((problem) => {
        // A later clean refresh or closing the last panel supersedes this backing read.
        if (backingChecks.get(key) !== check || document.isClosed) return;
        check.problem = problem;
        refreshDocument(document);
      }),
    };
    backingChecks.set(key, check);
    return check.done;
  };
  const waitForBacking = async (key: string): Promise<void> => {
    for (let check = backingChecks.get(key); check !== undefined && check.problem === undefined; check = backingChecks.get(key)) {
      await check.done;
    }
  };
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument((event) => {
    const { document } = event;
    const key = keyFor(document);
    if (!panelsByDocument.has(key)) return;
    cancelRequests(key);
    // VS Code may have substituted U+FFFD while reopening a clean buffer. Check the bytes, not the decoded text.
    if (!document.isDirty) void refreshBacking(document);
    else refreshDocument(document);
  }));
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument((document) => {
    if (panelsByDocument.has(keyFor(document))) void refreshBacking(document);
  }));

  const applyCommand = async (document: vscode.TextDocument, command: unknown): Promise<ApplyResult> => {
    const invalid = (message: string): ApplyResult => ({ ok: false, rejection: { reason: "invalid", message } });
    if (backingChecks.get(keyFor(document))?.problem !== null) return invalid("The artwork source file could not be verified from disk.");
    if (kindForPath(document.uri.path)?.id !== "artwork-source" || !artworkSourceCodec.isCommand(command)) return invalid("That is not an edit this native artwork source understands.");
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
      const documentKey = keyFor(document);
      const target: ArtworkSourcePanel = { panel, disposables: [], initialized: false, showingInvalidSource: true, disposed: false };
      const panels = panelsByDocument.get(documentKey) ?? new Set<ArtworkSourcePanel>();
      panels.add(target);
      panelsByDocument.set(documentKey, panels);

      target.disposables.push(panel.webview.onDidReceiveMessage(async (value: unknown) => {
        if (!isEditorHostRequest(value)) return;
        if (value.type === "ready") {
          while (!target.disposed && !document.isClosed && !target.showingInvalidSource) {
            const initialization = await initializeNativeArtworkSource(
              () => sessionFor(document),
              () => !target.disposed && !document.isClosed && !target.showingInvalidSource,
              () => ({ snapshot: snapshotFor(document), revision: document.version }),
            );
            if (initialization === null || target.disposed || document.isClosed || target.showingInvalidSource) return;
            const { session, snapshot, revision } = initialization;
            if (revision !== document.version || backingChecks.get(documentKey)?.problem === undefined) {
              await waitForBacking(documentKey);
              continue;
            }
            if (snapshot === null) {
              refreshDocument(document);
              return;
            }
            target.initialized = true;
            post(target, { type: "initialize", kind: "artwork-source", revision, snapshot, capabilities, browserState: session.getSnapshot(), boardPreferences: DEFAULT_EDITOR_PREFERENCES });
            return;
          }
          return;
        }
        if (value.type === "edit") {
          const previous = queuedEdits.get(documentKey) ?? Promise.resolve();
          let result: ApplyResult = { ok: false, rejection: { reason: "invalid", message: "The edit could not be applied." } };
          const next = previous.then(async () => { result = await applyCommand(document, value.command); });
          queuedEdits.set(documentKey, next.catch(() => undefined));
          await next.catch(() => undefined);
          await waitForBacking(documentKey);
          const snapshot = snapshotFor(document);
          if (snapshot !== null) post(target, { type: "edit-result", requestId: value.requestId, result, snapshot });
          return;
        }
        if (value.type === "save") {
          await waitForBacking(documentKey);
          if (target.disposed || backingChecks.get(documentKey)?.problem !== null) return;
          cancelRequests(documentKey);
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
            refreshDocument(document);
          }
          await waitForBacking(documentKey);
          const snapshot = snapshotFor(document);
          const result = saved === undefined
            ? { ok: false as const, failure: { document: identityFor(document).path, kind: "write" as const, code: null, message: refused !== null ? refused : saveError === null ? `VS Code could not save ${identityFor(document).path}.` : `VS Code could not save ${identityFor(document).path}: ${saveError}` } }
            : { ok: true as const };
          if (snapshot !== null) post(target, { type: "save-result", requestId: value.requestId, result, snapshot });
        } else if (value.type === "browser-context") {
          const shared = browserSessions.get(documentKey);
          if (shared !== undefined) {
            shared.applying = true;
            try { applyBrowserStatePatch(shared.session, value.changes); }
            finally { shared.applying = false; }
          }
        } else if (value.type === "native-region-brush-cancel") {
          cancelRequests(documentKey, value.requestId);
        } else if (value.type === "native-region-brush-create" || value.type === "native-region-brush-select") {
          const requestId = value.requestId;
          const revision = document.version;
          const expectedSourceText = document.getText();
          let result: PlatformResult<NativeRegionBrushCreation | void>;
          const active = beginBrushRead(document, requestId, revision);
          if (active === null) result = platformError("unavailable", "Open the artwork source inside a workspace folder to create or select native brushes.");
          else {
            const signal = AbortSignal.any([active.controller.signal, active.read.signal]);
            try {
              const failure = document.isDirty ? "Save the artwork source before creating or selecting a native brush." : null;
              const owner = failure === null ? await ownerFor(document) : null;
              const request = value.type === "native-region-brush-create" ? value.request : null;
              const parsed = artworkSourceCodec.read(encoder.encode(document.getText()), identityFor(document).path);
              const selectedRegionExists = request === null || parsed.ok && parsed.value.artwork.frames.some((frame) =>
                frame.id === request.frameId && frame.regions.some((region) => region.region === request.regionId));
              if (failure !== null) result = platformError("unavailable", failure);
              else if (owner === null) result = platformError("unavailable", "The artwork source is not inside a declared game project.");
              else if (!capabilities.includes("folderWrite")) result = platformError("permission-denied", "This host cannot write native brush files.");
              else if (!parsed.ok || !selectedRegionExists) result = platformError("invalid-request", "The artwork source or selected region is no longer valid.");
              else if (request !== null && request.expectedRevision !== revision) result = platformError("unavailable", "The artwork source changed. Choose the region again.");
              else if (signal.aborted || document.version !== revision) result = platformError("unavailable", "The artwork source or brush request changed.");
              else {
                const inputCheck = vscodeSceneInputCheck(owner.folder.uri, identityFor(document).path);
                const current = (): boolean => !document.isClosed && document.version === revision && !document.isDirty && !signal.aborted;
                if (value.type === "native-region-brush-create") {
                  result = await createNativeRegionBrush({
                    fs: owner.fs, projectId: owner.folder.uri.toString(), layout: owner.layout,
                    checkpoints: checkpointsFor(owner.folder),
                    ownership: createSceneBuildOwnershipReader(owner.fs),
                    sourcePath: identityFor(document).path, frameId: value.request.frameId, regionId: value.request.regionId,
                    fileName: value.request.fileName, expectedSourceText, signal, checkInputState: inputCheck,
                    checkScope: async () => {
                      const freshOwner = await ownerFor(document);
                      return freshOwner !== null && freshOwner.mainPath === owner.mainPath
                        && freshOwner.layout.projectFolder === owner.layout.projectFolder
                        ? null : "The artwork source's declared game ownership changed.";
                    },
                    isCurrent: () => current() && artworkSourceCodec.read(encoder.encode(document.getText()), identityFor(document).path).ok,
                  });
                } else {
                  const prepared = await prepareNativeRegionBrush({
                    projectId: owner.folder.uri.toString(), projectFolder: owner.layout.projectFolder,
                    tilesetPath: value.tilesetPath, fs: owner.fs, signal, checkInputState: inputCheck,
                  });
                  if (!prepared.ok) result = platformError("invalid-request", prepared.message);
                  else if (!current()) result = platformError("unavailable", "The artwork source or selected brush changed. Select it again.");
                  else {
                    const session = await sessionFor(document);
                    if (!current()) result = platformError("unavailable", "The artwork source changed. Select the brush again.");
                    else {
                      session.update({ selection: {
                        kind: "tiles", path: prepared.brush.tilesetPath, reference: prepared.brush.tilesetPath,
                        label: prepared.brush.tilesetPath.slice(prepared.brush.tilesetPath.lastIndexOf("/") + 1),
                        boardTile: null, stamp: { width: prepared.brush.width, height: prepared.brush.height },
                      } });
                      result = platformOk(undefined);
                    }
                  }
                }
              }
            } catch (error) {
              result = platformError("unavailable", error instanceof Error ? error.message : String(error));
            } finally { finishBrushRead(documentKey, requestId); }
          }
          if (!target.disposed) post(target, value.type === "native-region-brush-create"
            ? { type: "native-region-brush-create-result", requestId, result: result as PlatformResult<NativeRegionBrushCreation> }
            : { type: "native-region-brush-select-result", requestId, result: result as PlatformResult<void> });
        }
      }));
      target.disposables.push(panel.onDidDispose(() => { target.disposed = true; disposePanel(documentKey, target); }));
      panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist")] };
      if (!backingChecks.has(documentKey)) await refreshBacking(document);
      else refreshDocument(document);
    },
  };
}
