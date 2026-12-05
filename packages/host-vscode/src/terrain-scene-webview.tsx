import { createTerrainSceneAssets, mountTerrainScene, type NativeRegionBrushSelection, type NativeRegionBrushStampRequest, type NativeSceneBrushPort, type TerrainSceneAssets, type ViewHandle } from "@tk-reawakened/editor-ui";
import type { ApplyResult, BoardPicture, CurationRequest, CurationSnapshot, Scene, TilesetCurationPort } from "@tk-reawakened/editor-model";
import { platformError, type PlatformResult, type ReadSignal } from "@tk-reawakened/platform-services";
import { createBrowserSession, type BrowserState } from "@tk-reawakened/editor-ui/browser-session";
import { applyBrowserStatePatch, isBrowserStatePatch } from "./document-bridge.ts";

declare function acquireVsCodeApi(): { postMessage(value: unknown): void };
const api = acquireVsCodeApi();
const root = document.getElementById("root");
if (root === null) throw new Error("The terrain editor has no root element.");
const status = document.createElement("p");
status.setAttribute("role", "status");
const content = document.createElement("main");
content.setAttribute("aria-label", "Native scene");
root.append(status, content);
let view: ViewHandle | undefined;
let snapshot: { readonly scene: Scene } | undefined;
let nativeBrushAvailable = false;
let curationAvailable = false;
// The scene's tilesets and packs, re-read by the extension when a recipe changes; an identical read notifies nobody.
const assets = createTerrainSceneAssets({ tilesets: [], assetTiles: [], packs: [] });
let revision = 0;
let browserSession = createBrowserSession();
let applyingBrowserState = false;
let unsubscribeBrowserSession = browserSession.subscribe((changes) => {
  if (!applyingBrowserState) api.postMessage({ type: "browser-context", changes });
});
let requestSequence = 0;
const curationRequestScope = globalThis.crypto.randomUUID();
const pendingCuration = new Map<string, (result: PlatformResult<CurationSnapshot>) => void>();
const curationPort: TilesetCurationPort = {
  dispatch(request: CurationRequest): Promise<PlatformResult<CurationSnapshot>> {
    const requestId = `tileset-curation-${curationRequestScope}-${++requestSequence}`;
    let resolve!: (result: PlatformResult<CurationSnapshot>) => void;
    const promise = new Promise<PlatformResult<CurationSnapshot>>((complete) => { resolve = complete; });
    pendingCuration.set(requestId, resolve);
    api.postMessage({ type: "tileset-curation", requestId, request });
    return promise;
  },
};
type NativeBrushPreparation = { readonly resolve: (result: PlatformResult<NativeRegionBrushSelection>) => void; readonly signal: ReadSignal; readonly abort: () => void };
type NativeBrushStamp = { readonly resolve: (result: ApplyResult) => void; readonly signal: ReadSignal; readonly abort: () => void };
const nativeBrushPreparations = new Map<string, NativeBrushPreparation>();
const nativeBrushStamps = new Map<string, NativeBrushStamp>();
const listeners = new Set<() => void>();
let generation = 0;
let previewsMade = 0;
const previews = new Map<string, { readonly at: number; readonly resolve: (picture: BoardPicture) => void }>();
function previewPicture(): Promise<BoardPicture> {
  const requestId = `terrain-preview-${++previewsMade}`;
  return new Promise((resolve) => {
    previews.set(requestId, { at: generation, resolve });
    api.postMessage({ type: "preview", requestId });
  });
}
function observeBrowserSession(): void {
  unsubscribeBrowserSession();
  unsubscribeBrowserSession = browserSession.subscribe((changes) => {
    if (!applyingBrowserState) api.postMessage({ type: "browser-context", changes });
  });
}
function nativeBrushRequestId(): string { return `terrain-brush-${globalThis.crypto.randomUUID()}-${++requestSequence}`; }
function cancelNativeBrushPreparations(): void {
  for (const pending of [...nativeBrushPreparations.values()]) pending.abort();
}
function cancelAllNativeBrushRequests(): void {
  cancelNativeBrushPreparations();
  for (const pending of [...nativeBrushStamps.values()]) pending.abort();
}
function prepareNativeBrush(tilesetPath: string, signal: ReadSignal): Promise<PlatformResult<NativeRegionBrushSelection>> {
  if (signal.aborted) return Promise.resolve(platformError("unavailable", "Native brush preparation was cancelled."));
  const requestId = nativeBrushRequestId();
  let resolvePromise!: (result: PlatformResult<NativeRegionBrushSelection>) => void;
  const promise = new Promise<PlatformResult<NativeRegionBrushSelection>>((resolve) => { resolvePromise = resolve; });
  const finish = (result: PlatformResult<NativeRegionBrushSelection>): void => {
    signal.removeEventListener("abort", cancel);
    nativeBrushPreparations.delete(requestId);
    resolvePromise(result);
  };
  const cancel = (): void => {
    api.postMessage({ type: "native-brush-cancel", requestId });
    finish(platformError("unavailable", "Native brush preparation was cancelled."));
  };
  nativeBrushPreparations.set(requestId, { resolve: finish, signal, abort: cancel });
  signal.addEventListener("abort", cancel);
  if (signal.aborted) cancel();
  else api.postMessage({ type: "native-brush-prepare", requestId, tilesetPath });
  return promise;
}
function stampNativeBrush(request: NativeRegionBrushStampRequest, signal: ReadSignal): Promise<ApplyResult> {
  const refuse = (message: string): ApplyResult => ({ ok: false, rejection: { reason: "invalid", message } });
  if (signal.aborted) return Promise.resolve(refuse("The native brush stamp was cancelled."));
  const requestId = nativeBrushRequestId();
  let resolvePromise!: (result: ApplyResult) => void;
  const promise = new Promise<ApplyResult>((resolve) => { resolvePromise = resolve; });
  const finish = (result: ApplyResult): void => {
    signal.removeEventListener("abort", cancel);
    nativeBrushStamps.delete(requestId);
    resolvePromise(result);
  };
  const cancel = (): void => {
    api.postMessage({ type: "native-brush-cancel", requestId });
    finish(refuse("The native brush stamp was cancelled."));
  };
  nativeBrushStamps.set(requestId, { resolve: finish, signal, abort: cancel });
  signal.addEventListener("abort", cancel);
  if (signal.aborted) cancel();
  else api.postMessage({ type: "native-brush-stamp", requestId, request });
  return promise;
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
function isCurationResult(value: unknown): value is PlatformResult<CurationSnapshot> {
  return isPlatformResult(value) && (!value.ok || isCurationSnapshot(value.value));
}
function isPlatformResult(value: unknown): value is PlatformResult<unknown> {
  if (typeof value !== "object" || value === null || !("ok" in value) || typeof value.ok !== "boolean") return false;
  if (value.ok) return "value" in value;
  return "error" in value && typeof value.error === "object" && value.error !== null
    && "code" in value.error && typeof value.error.code === "string"
    && "message" in value.error && typeof value.error.message === "string";
}
function isNativeBrushSelectionResult(value: unknown): value is PlatformResult<NativeRegionBrushSelection> {
  if (!isPlatformResult(value)) return false;
  if (!value.ok) return true;
  const result = value.value;
  if (typeof result !== "object" || result === null || !("token" in result) || typeof result.token !== "string"
    || !("brush" in result) || typeof result.brush !== "object" || result.brush === null) return false;
  const brush = result.brush;
  return "tilesetPath" in brush && typeof brush.tilesetPath === "string"
    && "sourcePath" in brush && typeof brush.sourcePath === "string"
    && "frameId" in brush && typeof brush.frameId === "string"
    && "width" in brush && typeof brush.width === "number" && Number.isSafeInteger(brush.width) && brush.width > 0
    && "height" in brush && typeof brush.height === "number" && Number.isSafeInteger(brush.height) && brush.height > 0
    && "cells" in brush && Array.isArray(brush.cells)
    && brush.cells.every((cell: unknown) => typeof cell === "object" && cell !== null && "x" in cell
      && typeof cell.x === "number" && Number.isSafeInteger(cell.x) && "y" in cell
      && typeof cell.y === "number" && Number.isSafeInteger(cell.y) && "tilePath" in cell && typeof cell.tilePath === "string");
}
function isBrowserState(value: unknown): value is BrowserState {
  if (typeof value !== "object" || value === null || !("selection" in value) || !("path" in value)
    || !("scrollTop" in value) || !("autotileMarks" in value)) return false;
  return isBrowserStatePatch([
    { field: "selection", value: value.selection },
    { field: "path", value: value.path },
    { field: "scrollTop", value: value.scrollTop },
    { field: "autotileMarks", value: value.autotileMarks },
  ]);
}
function isApplyResult(value: unknown): value is ApplyResult {
  if (typeof value !== "object" || value === null || !("ok" in value) || typeof value.ok !== "boolean") return false;
  if (value.ok) return "editId" in value && typeof value.editId === "string";
  return "rejection" in value && typeof value.rejection === "object" && value.rejection !== null
    && "reason" in value.rejection && (value.rejection.reason === "invalid" || value.rejection.reason === "read-only")
    && "message" in value.rejection && typeof value.rejection.message === "string";
}
function advanceGeneration(): void {
  cancelNativeBrushPreparations();
  generation += 1;
  for (const [requestId, pending] of previews) {
    previews.delete(requestId);
    pending.resolve({ ok: false, message: "The scene changed while previewing. Preview again." });
  }
}
function mount(): void {
  if (snapshot === undefined) return;
  view?.dispose();
  view = mountTerrainScene(content, {
    document: {
      getSnapshot: () => snapshot!,
      subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    },
    assets: assets.source,
    curationPort: curationAvailable ? curationPort : null,
    nativeBrushes: nativeBrushAvailable ? {
      session: browserSession,
      revision: () => revision,
      prepare: prepareNativeBrush,
      stamp: stampNativeBrush,
    } satisfies NativeSceneBrushPort : null,
    onRefreshAssets: () => api.postMessage({ type: "reload-assets" }),
    onOpenAsset: (path: string) => api.postMessage({ type: "open-owner", path }),
    onChange: (scene) => api.postMessage({
      type: "edit",
      terrain: { terrainRegions: scene.terrainRegions, tileOverrides: scene.tileOverrides },
      placements: scene.placedPacks ?? [],
    }),
    onPreview: previewPicture,
    onCurateTileset: nativeBrushAvailable ? (path: string) => {
      if (!path || path.startsWith("/") || path.includes("\\") || path.split("/").some((part) => part === "" || part === "." || part === "..")) return;
      status.textContent = `Curating ${path}`;
    } : null,
    onSave: () => api.postMessage({ type: "save" }),
    onRun: () => api.postMessage({ type: "play" }),
  });
}
window.addEventListener("message", (event: MessageEvent) => {
  const message = event.data;
  if (typeof message !== "object" || message === null || !("type" in message)) return;
  if (message.type === "tileset-curation-result" && "requestId" in message && typeof message.requestId === "string" && "result" in message) {
    const pending = pendingCuration.get(message.requestId);
    pendingCuration.delete(message.requestId);
    if (pending !== undefined) pending(isCurationResult(message.result)
      ? message.result : platformError("unavailable", "The host returned an invalid curation response."));
    return;
  }
  if (message.type === "native-brush-prepare-result" && "requestId" in message && typeof message.requestId === "string" && "result" in message) {
    const pending = nativeBrushPreparations.get(message.requestId);
    if (pending !== undefined) pending.resolve(isNativeBrushSelectionResult(message.result)
      ? message.result : platformError("unavailable", "The host returned an invalid native brush preparation result."));
    return;
  }
  if (message.type === "native-brush-stamp-result" && "requestId" in message && typeof message.requestId === "string" && "result" in message) {
    const pending = nativeBrushStamps.get(message.requestId);
    if (pending !== undefined) pending.resolve(isApplyResult(message.result)
      ? message.result : { ok: false, rejection: { reason: "invalid", message: "The host returned an invalid native brush stamp result." } });
    return;
  }
  if (message.type === "browser-state" && "changes" in message && isBrowserStatePatch(message.changes)) {
    applyingBrowserState = true;
    try { applyBrowserStatePatch(browserSession, message.changes); }
    finally { applyingBrowserState = false; }
    return;
  }
  if (message.type === "status") { status.textContent = message.message; return; }
  if (message.type === "preview-result") {
    const pending = previews.get(message.requestId);
    if (pending === undefined) return;
    previews.delete(message.requestId);
    if (pending.at !== generation) { pending.resolve({ ok: false, message: "The scene changed while previewing. Preview again." }); return; }
    pending.resolve(message.picture as BoardPicture);
    return;
  }
  if (message.type === "snapshot" && "revision" in message && typeof message.revision === "number"
    && Number.isSafeInteger(message.revision) && message.revision >= revision) {
    if (message.revision !== revision) {
      revision = message.revision;
      advanceGeneration();
    }
    snapshot = { scene: message.scene as Scene };
    if (view === undefined) mount();
    else for (const listener of listeners) listener();
    return;
  }
  if (message.type === "assets") {
    assets.set(message.assets as TerrainSceneAssets);
    return;
  }
  if (message.type !== "initialize" || !("revision" in message) || typeof message.revision !== "number"
    || !Number.isSafeInteger(message.revision) || message.revision < 0 || !("nativeBrushAvailable" in message) || typeof message.nativeBrushAvailable !== "boolean"
    || !("curationAvailable" in message) || typeof message.curationAvailable !== "boolean"
    || !("browserState" in message) || !isBrowserState(message.browserState)) return;
  advanceGeneration();
  cancelAllNativeBrushRequests();
  revision = message.revision;
  unsubscribeBrowserSession();
  browserSession = createBrowserSession(message.browserState);
  observeBrowserSession();
  nativeBrushAvailable = message.nativeBrushAvailable;
  curationAvailable = message.curationAvailable;
  snapshot = message.snapshot as { readonly scene: Scene };
  assets.set(message.assets as TerrainSceneAssets);
  mount();
});
api.postMessage({ type: "ready" });
window.addEventListener("beforeunload", () => {
  cancelAllNativeBrushRequests();
  unsubscribeBrowserSession();
  for (const resolve of pendingCuration.values()) resolve(platformError("unavailable", "The terrain scene webview was disposed."));
  pendingCuration.clear();
  view?.dispose();
});
