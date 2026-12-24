import { projectLayoutOwnerForDocumentPath, projectLayoutOfMain, resolveReservedFolderPath, type ProjectLayout } from "@tk-reawakened/editor-model";
import type { CurationRequest, CurationSnapshot, TilesetCurationPort } from "@tk-reawakened/editor-model";
import { clipboardFromApi, platformError, type Capability, type PlatformResult } from "@tk-reawakened/platform-services";
import { keepTypedTextUndo, mount, mountTilesetCuration, type SpriteViewDocument, type ViewContext, type ViewHandle } from "@tk-reawakened/editor-ui";
import { RemoteDocument, canVisitPath, isSpriteSnapshot, type BridgeMessage } from "./document-bridge.js";
import { parseTilesetCurationBridgeRequest } from "./tileset-curation-bridge.js";
import { boardCanvasPort, startBoardShelf, type EditorPageApi } from "./board-inspector-webview.js";
import type { BoardCanvasMessage } from "./board-inspector-wire.js";
declare function acquireVsCodeApi(): EditorPageApi;
async function layoutForDocument(remote: RemoteDocument): Promise<ProjectLayout> {
  // Standalone native-text providers do not handle browser-list requests; these views do not need a project layout.
  if (remote.kind === "native-clip" || remote.kind === "native-tile" || remote.kind === "native-asset-pack" || remote.kind === "artwork-source") return { projectFolder: "" };
  const fs = {
    list: (path: string) => remote.browserList(path),
    readProject: (projectId: string, path: string) => remote.readProject(projectId, path),
  };
  const mainFolder = await resolveReservedFolderPath(fs, "Main");
  if (mainFolder.failure !== null) return { projectFolder: "" };
  const entries = await fs.list(mainFolder.path);
  if (!entries.ok) return { projectFolder: "" };
  const owners = await Promise.all(entries.value.filter((entry) => entry.kind === "file" && /\.gam$/i.test(entry.name)).map(async (entry) => {
    const mainPath = `${mainFolder.path}/${entry.name}`;
    return { mainPath, layout: await projectLayoutOfMain(fs, remote.identity.projectId, mainPath) };
  }));
  return projectLayoutOwnerForDocumentPath(remote.identity.path, owners)?.layout ?? { projectFolder: "" };
}

type ViewMessage = BridgeMessage | BoardCanvasMessage | { readonly type: "activate" };

// A hidden webview retains this page; if VS Code recreates a disposed page, the document and its history stay in the extension host,
// and `ready` fetches them back (ADR 0022 D3.7).
const api = acquireVsCodeApi();
const surface = documentRoot().dataset.surface;
if (surface === "board-shelf") startBoardShelf(documentRoot(), api);
else if (surface === "tileset-curation") startTilesetCurationPanel(documentRoot(), api);
else {
const boardWorkspace = surface === "board-canvas" ? boardCanvasPort(api) : undefined;
let remoteDocument: RemoteDocument | undefined;
let mountedView: ViewHandle | undefined;
window.addEventListener("beforeunload", () => remoteDocument?.cancelNativeRegionBrushRequests());
window.addEventListener("message", async (event: MessageEvent<ViewMessage>) => {
  if (event.data.type === "board-inspector-action") return; // The originating canvas port owns these messages.
  // A fresh custom editor can be asked to settle before its `initialize` message has created a
  // RemoteDocument. No view has mounted yet, so it cannot hold an accepted edit to hand over.
  if (event.data.type === "settle" && remoteDocument === undefined) {
    api.postMessage({ type: "settled", requestId: event.data.requestId });
    return;
  }
  if (event.data.type === "activate") {
    mountedView?.refreshAssets?.();
    return;
  }
  if (event.data.type === "source-target") {
    // A source visit asked for a tile; selecting it changes no document state and keeps drafts and history.
    mountedView?.revealTile?.(event.data.tile, null);
    return;
  }
  if (event.data.type === "initialize") {
    remoteDocument?.cancelNativeRegionBrushRequests();
    mountedView?.dispose();
    const readOnly = event.data.readOnly === true;
    const remote = new RemoteDocument(event.data.kind, event.data.snapshot, event.data.browserState, api, event.data.boardPreferences, event.data.initialBoardPath, !readOnly, event.data.saveLocks, event.data.tileDestinationAvailable, event.data.revision, event.data.curationAvailable);
    remoteDocument = remote;
    const fs = {
      readProject: (projectId: string, path: string) => remote.readProject(projectId, path),
      list: (path: string) => remote.browserList(path),
    };
    // A webview is a page: it exchanges text with the system clipboard through the page's own clipboard, when it has one (T-28).
    const clipboard = clipboardFromApi(navigator.clipboard);
    const imageExport = (remote.kind === "board" || remote.kind === "tileset") && !readOnly ? {
      completion: "saved" as const,
      saveFile: (fileName: string, bytes: Uint8Array) => remote.saveImage(fileName, bytes),
    } : undefined;
    const services = {
      document: { edited: () => undefined },
      capabilities: new Set<Capability>(clipboard === null ? event.data.capabilities : [...event.data.capabilities, "clipboard"]),
      fs,
      ...(clipboard === null ? {} : { clipboard }),
      ...(imageExport === undefined ? {} : { imageExport }),
    };
    if (event.data.kind === "character" || event.data.kind === "item") {
      const doc = spriteViewDocument(remote);
      if (doc === null) throw new Error(`The ${event.data.kind} editor received an invalid sprite snapshot.`);
      mountedView = mount(documentRoot(), {
        document: doc,
        nativeRegionBrushAuthoring: null,
        services,
        // The extension host's `settle` request waits for the edits these views have accepted but not yet sent (#2613).
        pendingEdits: remote.pendingEdits,
        // Linked ANM visits open through the same document/history identity as the project browser.
        // Creating from a reference row is not carried over the bridge yet; the host's New Program command remains the
        // way to create one here. The shared mount already accepts a create provider, so VS Code gains the row's New…
        // action in the Phase 2 editor-host work (ADR 0049) without a change to editor-ui or editor-model.
        navigation: {
          pickAsset: (request) => remote.pickAsset(request),
          open: async (path) => {
            const outcome = await remote.visit(path);
            return outcome.ok ? null : outcome.message;
          },
        },
      });
    } else {
      const browserLayout = await layoutForDocument(remote);
      mountedView = mount(documentRoot(), {
        // The remote document has the surface of its kind's view document; the kind says which fields its snapshot has.
        document: remote as unknown as ViewContext["document"],
        services,
        animationAuthoring: remote.animationAuthoring,
        browser: {
          session: remote.browserSession,
          fs: { list: (path) => remote.browserList(path), read: (path) => remote.browserRead(path) },
          layout: browserLayout,
          curationPort: remote.curationPort ?? null,
          ...(remote.growSheet === undefined ? {} : { growSheet: remote.growSheet }),
          ...(remote.saveSheetBrush === undefined ? {} : { saveSheetBrush: remote.saveSheetBrush }),
          // A linked visit: the extension host opens the file in its own editor, remembers the way back, and selects the tile.
          openSource: async (visit) => {
            const outcome = visit.tile === null ? await remote.visit(visit.path) : await remote.visitSource(visit.path, visit.tile);
            return outcome.ok ? null : outcome.message;
          },
        },
        boardPreferences: remote.boardPreferences,
        pendingEdits: remote.pendingEdits,
        ...(remote.pickTileImage === undefined ? {} : { pickTileImage: remote.pickTileImage }),
        ...(remote.tileDestination === undefined ? {} : { tileDestination: remote.tileDestination }),
        nativeRegionBrushAuthoring: remote.nativeRegionBrushAuthoring ?? null,
        ...(boardWorkspace === undefined ? {} : { boardWorkspace }),
        // A refresh (the editor becoming active, the assets changing) re-resolves the document's owning game folders.
        resolveLayout: () => layoutForDocument(remote),
        ...(remote.kind === "board" ? {
          navigation: {
            pickAsset: (request) => remote.pickAsset(request),
            open: async (path: string) => {
              const outcome = await remote.visit(path, true);
              return outcome.ok ? null : outcome.message;
            },
            returnFromVisit: async () => {
              const outcome = await remote.returnFromVisit();
              return outcome.ok ? outcome.message : outcome.message;
            },
            setInitialBoard: async (path: string) => {
              const outcome = await remote.setInitialBoard(path);
              return outcome.message;
            },
            get initialBoardPath() { return remote.initialBoardPath ?? ""; },
          },
        } : {}),
        ...(remote.kind === "skin" || remote.kind === "special-move" || remote.kind === "status-effect" || remote.kind === "battle-background" ? {
          // These shared views use the project asset picker and open only already-resolved project paths.
          navigation: {
            layout: browserLayout,
            pickAsset: (request: Parameters<typeof remote.pickAsset>[0]) => remote.pickAsset(request),
            canOpen: canVisitPath,
            open: async (path: string) => {
              const outcome = await remote.visit(path);
              return outcome.ok ? null : outcome.message;
            },
          },
        } : {}),
      });
    }
    // A source visit that opened this document names the tile its first view selects, without touching the document.
    if (event.data.sourceTile !== undefined) mountedView.revealTile?.(event.data.sourceTile, null);
  }
  remoteDocument?.receive(event.data);
});
api.postMessage({ type: "ready" });

// VS Code undoes the document for every Undo key; a field with typed text undoes that text first (story 35.8).
keepTypedTextUndo(document);

// Ctrl/Cmd+S while a field is focused belongs to this editor: VS Code's Save All only visits dirty documents, so a clean
// one with a field still being typed in would otherwise be skipped. The focused view's own Save applies the field first.
document.addEventListener("keydown", (event) => {
  // Save As (Ctrl/Cmd+Shift+S) and other chords are not this editor's save, and the key belongs to the focused editor.
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "s") return;
  let surface = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-tkr-editor]") : null;
  let save = surface?.querySelector<HTMLButtonElement>("[data-editor-save]") ?? null;
  // Nested command scopes (such as an artwork crop) still belong to the outer document's guarded Save.
  while (save === null && surface !== null) {
    surface = surface.parentElement?.closest<HTMLElement>("[data-tkr-editor]") ?? null;
    save = surface?.querySelector<HTMLButtonElement>("[data-editor-save]") ?? null;
  }
  if (save === null) return;
  event.preventDefault();
  // Stop before VS Code's window listener forwards the same key to native Save, which cannot enforce this gate.
  event.stopPropagation();
  if (!save.disabled) save.click();
});
}

function spriteViewDocument(remote: RemoteDocument): SpriteViewDocument | null {
  if (remote.kind !== "character" && remote.kind !== "item") return null;
  const readSnapshot = () => {
    const snapshot = remote.getSnapshot();
    if (!isSpriteSnapshot(snapshot, remote.kind)) throw new Error(`The ${remote.kind} editor received an invalid sprite snapshot.`);
    return snapshot;
  };
  if (!isSpriteSnapshot(remote.getSnapshot(), remote.kind)) return null;
  return {
    kind: remote.kind,
    identity: remote.identity,
    getSnapshot: readSnapshot,
    subscribe: (listener) => remote.subscribe(listener),
    apply: (command) => remote.apply(command),
    save: () => remote.save(),
    resolveConflict: (choice) => remote.resolveConflict(choice),
  };
}

function documentRoot(): HTMLElement {
  const element = document.getElementById("root");
  if (!element) throw new Error("The editor webview has no root element.");
  return element;
}
function startTilesetCurationPanel(container: HTMLElement, api: EditorPageApi): void {
  const pending = new Map<string, (result: PlatformResult<CurationSnapshot>) => void>();
  let requestSequence = 0;
  const requestScope = globalThis.crypto.randomUUID();
  let view: ViewHandle | undefined;
  let disposed = false;
  const port: TilesetCurationPort = {
    dispatch(request: CurationRequest): Promise<PlatformResult<CurationSnapshot>> {
      if (disposed) return Promise.resolve(platformError("unavailable", "The curation panel was disposed."));
      const requestId = `tileset-curation-${requestScope}-${++requestSequence}`;
      let resolve!: (result: PlatformResult<CurationSnapshot>) => void;
      const promise = new Promise<PlatformResult<CurationSnapshot>>((complete) => { resolve = complete; });
      pending.set(requestId, resolve);
      api.postMessage({ type: "tileset-curation", requestId, request });
      return promise;
    },
  };
  const receive = (event: MessageEvent<unknown>): void => {
    const message = event.data;
    if (typeof message !== "object" || message === null || !("type" in message)) return;
    if (message.type === "tileset-curation-result" && "requestId" in message && typeof message.requestId === "string" && "result" in message) {
      const resolve = pending.get(message.requestId);
      pending.delete(message.requestId);
      if (resolve !== undefined) resolve(curationResult(message.result));
      return;
    }
    if (message.type !== "tileset-curation-initialize" || !("initialRequest" in message)) return;
    const initial = parseTilesetCurationBridgeRequest({ type: "tileset-curation", requestId: "initial", request: message.initialRequest });
    if (initial === null) return;
    view?.dispose();
    view = mountTilesetCuration(container, { port, initialRequest: initial.request, onClose: () => api.postMessage({ type: "tileset-curation-close" }) });
  };
  window.addEventListener("message", receive);
  window.addEventListener("beforeunload", () => {
    disposed = true;
    window.removeEventListener("message", receive);
    view?.dispose();
    for (const resolve of pending.values()) resolve(platformError("unavailable", "The curation panel was disposed."));
    pending.clear();
  }, { once: true });
  api.postMessage({ type: "ready" });
}

function curationResult(value: unknown): PlatformResult<CurationSnapshot> {
  if (typeof value !== "object" || value === null || !("ok" in value) || typeof value.ok !== "boolean") {
    return platformError("unavailable", "The host returned an invalid curation response.");
  }
  if (!value.ok) {
    const error = "error" in value ? value.error : null;
    const message = typeof error === "object" && error !== null && "message" in error && typeof error.message === "string" ? error.message : "Curation failed.";
    return platformError("unavailable", message);
  }
  if (!("value" in value) || !isCurationSnapshot(value.value)) return platformError("unavailable", "The host returned an invalid curation snapshot.");
  return { ok: true, value: value.value };
}

function isCurationSnapshot(value: unknown): value is CurationSnapshot {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return "owner" in value && typeof value.owner === "object" && value.owner !== null
    && "mainPath" in value.owner && typeof value.owner.mainPath === "string"
    && "projectFolder" in value.owner && typeof value.owner.projectFolder === "string"
    && "candidates" in value && Array.isArray(value.candidates)
    && "left" in value && (value.left === null || typeof value.left === "object")
    && "right" in value && (value.right === null || typeof value.right === "object")
    && "activePane" in value && (value.activePane === "left" || value.activePane === "right")
    && "columns" in value && typeof value.columns === "number" && Number.isSafeInteger(value.columns)
    && "canUndo" in value && typeof value.canUndo === "boolean"
    && "canRedo" in value && typeof value.canRedo === "boolean"
    && "staged" in value && typeof value.staged === "boolean"
    && "review" in value && (value.review === null || typeof value.review === "object")
    && "recovery" in value && Array.isArray(value.recovery)
    && "acceptedUnsaved" in value && Array.isArray(value.acceptedUnsaved)
    && "message" in value && (value.message === null || typeof value.message === "string")
    && "published" in value && typeof value.published === "boolean"
    && "closed" in value && typeof value.closed === "boolean";
}
