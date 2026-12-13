import * as vscode from "vscode";
import { applyNativeRegionBrushStamp, applyTerrainSceneEdit, createSceneBuildOwnership, createSceneBuildOwnershipStorage, loadTerrainSceneProjectInventory, prepareNativeRegionBrush, prepareTerrainSceneProject, previewTerrainSceneProject, readScene, reviewTerrainSceneConflicts, terrainSceneAssets, writePreparedTerrainSceneProject, type BoardPicture, type CurationOwner, type DocumentHistoryStore, type Scene, type TerrainSceneConflictDialogs, type NativeRegionBrushPreparation, type TerrainSceneProjectInventory, type TilesetCurationPort } from "@tk-reawakened/editor-model";
import { platformError, platformOk, type PlatformResult, type RunService } from "@tk-reawakened/platform-services";
import { createBrowserSession, type BrowserSession } from "@tk-reawakened/editor-ui/browser-session";
import type { NativeRegionBrushSelection, NativeRegionBrushStampRequest } from "@tk-reawakened/editor-ui";
import { createVscodeFileSystem } from "./filesystem.ts";
import { playVscodeTerrainScene } from "./terrain-scene-host.ts";
import { relativeToWorkspace } from "./launch-prompts.ts";
import { applyNativeTextEdit } from "./native-text-edit.ts";
import { createLatestRead, createTerrainAssetRefreshTrigger } from "./terrain-assets-trigger.ts";
import { vscodeSceneInputCheck, vscodeSceneRead } from "./scene-input-state.ts";
import { applyBrowserStatePatch, isBrowserStatePatch } from "./document-bridge.ts";
import { handleTilesetCurationBridgeRequest } from "./tileset-curation-bridge.ts";
import { releaseVscodeTilesetCurationPort, resolveVscodeCurationOwner } from "./tileset-curation-host.ts";

type Panel = { readonly panel: vscode.WebviewPanel; initialized: boolean; status: string | null; assetStatus: string | null; cancelBrushRequests?: () => void };

type NativeBrushHostRequest =
  | { readonly type: "native-brush-prepare"; readonly requestId: string; readonly tilesetPath: string }
  | { readonly type: "native-brush-stamp"; readonly requestId: string; readonly request: NativeRegionBrushStampRequest }
  | { readonly type: "native-brush-cancel"; readonly requestId: string };

function parseNativeBrushRequest(value: unknown): NativeBrushHostRequest | null {
  if (typeof value !== "object" || value === null || !("type" in value) || !("requestId" in value)
    || typeof value.requestId !== "string" || value.requestId === "") return null;
  if (value.type === "native-brush-cancel") return { type: value.type, requestId: value.requestId };
  const projectPath = (path: unknown): path is string => typeof path === "string" && path !== ""
    && !path.startsWith("/") && !path.includes("\\") && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
  if (value.type === "native-brush-prepare" && "tilesetPath" in value && projectPath(value.tilesetPath)
    && /\.tkrtst$/i.test(value.tilesetPath)) {
    return { type: value.type, requestId: value.requestId, tilesetPath: value.tilesetPath };
  }
  if (value.type !== "native-brush-stamp" || !("request" in value) || typeof value.request !== "object" || value.request === null) return null;
  const request = value.request;
  if (!("token" in request) || typeof request.token !== "string" || request.token === ""
    || !("tilesetPath" in request) || !projectPath(request.tilesetPath) || !/\.tkrtst$/i.test(request.tilesetPath)
    || !("floor" in request) || typeof request.floor !== "string" || request.floor === ""
    || !("x" in request) || typeof request.x !== "number" || !Number.isSafeInteger(request.x)
    || !("y" in request) || typeof request.y !== "number" || !Number.isSafeInteger(request.y)
    || !("expectedRevision" in request) || typeof request.expectedRevision !== "number" || !Number.isSafeInteger(request.expectedRevision) || request.expectedRevision < 0) return null;
  return { type: value.type, requestId: value.requestId, request: {
    token: request.token, tilesetPath: request.tilesetPath, floor: request.floor,
    x: request.x, y: request.y, expectedRevision: request.expectedRevision,
  } };
}
/** A scene's TextDocument is authoritative; every save builds derived board outputs through ownership review. */
export function createNativeTerrainTextEditorProvider(
  context: vscode.ExtensionContext,
  html: (webview: vscode.Webview, context: vscode.ExtensionContext) => string,
  historyFor: (folder: vscode.WorkspaceFolder) => DocumentHistoryStore,
  runForProject: (root: vscode.Uri) => RunService,
  browserSessionFor: (folder: vscode.WorkspaceFolder, mainPath: string) => BrowserSession,
  curationPortForOwner: (folder: vscode.WorkspaceFolder, owner: CurationOwner) => TilesetCurationPort,
): vscode.CustomTextEditorProvider {
  const panels = new Map<string, Set<Panel>>();
  /** Each open scene's asset re-read, called when a tileset document changes; a scene's own edits are not asset changes. */
  const assetReloads = new Set<() => Promise<void>>();
  /** A debounced read must not beat a save: saving is when the new bytes reach disk, so a save reads at once. */
  const terrainRefresh = createTerrainAssetRefreshTrigger(() => { for (const reload of [...assetReloads]) void reload(); });
  const builds = new Map<string, { readonly version: number; readonly promise: Promise<string | null> }>();
  const buildSavedRevision = (document: vscode.TextDocument): Promise<string | null> => {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (folder === undefined) return Promise.resolve("Open the scene inside a workspace folder before building it.");
    const key = document.uri.toString();
    const existing = builds.get(key);
    if (existing !== undefined && existing.version === document.version) return existing.promise;
    const scenePath = relativeToWorkspace(folder.uri, document.uri);
    if (scenePath === undefined) return Promise.resolve("The scene is outside its workspace folder.");
    const fs = createVscodeFileSystem(folder.uri);
    const owner = createSceneBuildOwnership({ fs, history: historyFor(folder), storage: createSceneBuildOwnershipStorage(fs), projectId: folder.uri.toString() });
    const revision = document.version;
    const task = (existing?.promise ?? Promise.resolve(null)).then(async (): Promise<string | null> => {
      if (document.version !== revision || document.isDirty) return "Scene changed during build; save again.";
      const read = vscodeSceneRead(folder.uri, () => document.version === revision && !document.isDirty);
      try {
      const prepared = await prepareTerrainSceneProject({
        fs, scenePath, ownership: owner, projectId: folder.uri.toString(),
        signal: read.signal,
        checkInputState: vscodeSceneInputCheck(folder.uri, null),
      });
      if (!prepared.ok) return prepared.problems.map(({ path, message }) => `${path}: ${message}`).join("; ");
      let authorizedPaths: readonly string[] | null = [];
      if (prepared.check.conflicts.length > 0) {
        const dialogs: TerrainSceneConflictDialogs = {
          async reviewRecovery(proposal) {
            const findings = proposal.findings.map((finding) => `${finding.severity}: ${finding.field} (${finding.path}) — ${finding.message}`).join("\n");
            const choice = await vscode.window.showWarningMessage(
              `Outside changes were found in ${proposal.boardPath}. Review the proposed scene at ${proposal.path}.`,
              { modal: true, detail: `This writes a separate scene and leaves the current scene and board unchanged.\n\n${findings}` },
              "Write recovery scene",
            );
            return choice === "Write recovery scene";
          },
          async reviewOutputs(outputs) {
            const detail = outputs.map(({ path, resolvedPath, action, kind, plannedHash, currentHash }) =>
              `${resolvedPath}${resolvedPath === path ? "" : ` (requested ${path})`}: ${action}${kind === null ? "" : ` (${kind})`}; planned ${plannedHash}; on disk ${currentHash ?? "absent"}.`).join("\n");
            return await vscode.window.showWarningMessage(outputs.some(({ kind }) => kind === "stale")
              ? "Generated outputs need review before regeneration." : "Generated outputs conflict with existing project files.", { modal: true, detail }, "Authorize listed outputs") === "Authorize listed outputs";
          },
          report: (message) => vscode.window.showInformationMessage(message),
        };
        authorizedPaths = await reviewTerrainSceneConflicts(fs, prepared.check, dialogs, folder.uri.toString());
        if (authorizedPaths === null) return "Build cancelled or recovery scene created; the original board was not rebuilt.";
      }
      if (document.version !== revision || document.isDirty) return "Scene changed during review; save again.";
      const written = await writePreparedTerrainSceneProject(prepared, owner, authorizedPaths);
      return written.ok ? null : `Scene was saved, but generated outputs were not all written: ${written.message} ${written.outcomes.map(({ path, status, message }) => `${path} (${status}): ${message}`).join("; ")}`;
      } finally { read.dispose(); }
    }).catch((error: unknown) => `Scene was saved, but building failed: ${error instanceof Error ? error.message : String(error)}`);
    builds.set(key, { version: revision, promise: task });
    void task.then(() => { if (builds.get(key)?.promise === task) builds.delete(key); });
    return task;
  };
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(async (document) => {
    if (!document.uri.path.toLowerCase().endsWith(".tkrscn")) return;
    const result = await buildSavedRevision(document);
    if (result !== null) for (const target of panels.get(document.uri.toString()) ?? []) sendStatus(target, result);
    else for (const target of panels.get(document.uri.toString()) ?? []) sendStatus(target, "Scene saved and board built.");
  }));

  const sendStatus = (target: Panel, message: string): void => { target.status = message; void target.panel.webview.postMessage({ type: "status", message }); };
  const reportAssetStatus = (target: Panel, messages: readonly string[]): void => {
    const current = messages.join("; ");
    if (current.length > 0) {
      target.assetStatus = current;
      sendStatus(target, current);
    } else if (target.assetStatus !== null) {
      const previous = target.assetStatus;
      target.assetStatus = null;
      if (target.status === previous) sendStatus(target, "");
    }
  };
  const refresh = (document: vscode.TextDocument): void => {
    const targets = panels.get(document.uri.toString());
    if (targets === undefined) return;
    const parsed = readScene(document.getText());
    for (const target of targets) {
      target.cancelBrushRequests?.();
      if (!target.initialized) continue;
      if (parsed.ok) void target.panel.webview.postMessage({ type: "snapshot", scene: parsed.scene, revision: document.version });
      else sendStatus(target, `The native scene is invalid; repair it in the text editor before terrain editing. ${parsed.problems.map(({ message }) => message).join("; ")}`);
    }
  };
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
    refresh(document);
    if (contentChanges.length > 0) terrainRefresh.edited(document.uri.path);
  }));
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument((document) => terrainRefresh.saved(document.uri.path)));
  const watcher = vscode.workspace.createFileSystemWatcher("**/*.{tkrtst,tkrtle,tkrpack,tkrart,bmp,gif,jpg,jpeg,png}");
  context.subscriptions.push(watcher);
  context.subscriptions.push(watcher.onDidCreate((uri) => terrainRefresh.edited(uri.path)));
  context.subscriptions.push(watcher.onDidChange((uri) => terrainRefresh.edited(uri.path)));
  context.subscriptions.push(watcher.onDidDelete((uri) => terrainRefresh.edited(uri.path)));
  context.subscriptions.push({ dispose: () => terrainRefresh.dispose() });
  return {
    async resolveCustomTextEditor(document, panel): Promise<void> {
      const folder = vscode.workspace.getWorkspaceFolder(document.uri);
      const key = document.uri.toString();
      const target: Panel = { panel, initialized: false, status: null, assetStatus: null };
      const projectPath = folder === undefined ? null : relativeToWorkspace(folder.uri, document.uri) ?? null;
      let disposed = false;
      const fs = folder === undefined ? null : createVscodeFileSystem(folder.uri);
      const declared = folder === undefined || projectPath === null || fs === null ? null : await resolveVscodeCurationOwner(fs, folder.uri.toString(), projectPath);
      const sceneOwner = declared === null || declared.mainPath === null ? null : { mainPath: declared.mainPath, projectFolder: declared.layout.projectFolder };
      const browserSession = folder !== undefined && sceneOwner !== null ? browserSessionFor(folder, sceneOwner.mainPath) : createBrowserSession();
      let applyingBrowserState = false;
      let preparedBrush: {
        readonly token: string;
        readonly tilesetPath: string;
        readonly preparation: Extract<NativeRegionBrushPreparation, { readonly ok: true }>;
      } | null = null;
      let prepareGeneration = 0;
      const brushRequests = new Map<string, () => void>();
      const cancelBrushRequests = (): void => {
        prepareGeneration += 1;
        preparedBrush = null;
        for (const cancel of [...brushRequests.values()]) cancel();
        brushRequests.clear();
      };
      target.cancelBrushRequests = cancelBrushRequests;
      const browserSubscription = browserSession.subscribe((changes) => {
        if (!applyingBrowserState && target.initialized) void panel.webview.postMessage({ type: "browser-state", changes });
        if (changes.some((change) => change.field === "selection")) {
          const selection = browserSession.getSnapshot().selection;
          if (preparedBrush === null || selection?.kind !== "tiles" || selection.path !== preparedBrush.tilesetPath
            || selection.boardTile !== null || selection.stamp?.width !== preparedBrush.preparation.brush.width
            || selection.stamp.height !== preparedBrush.preparation.brush.height) cancelBrushRequests();
        }
      });
      const set = panels.get(key) ?? new Set<Panel>(); set.add(target); panels.set(key, set);
      panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist")] };
      const curationPort = folder === undefined || sceneOwner === null ? undefined : curationPortForOwner(folder, sceneOwner);
      const checkInputState = projectPath === null || folder === undefined ? null : vscodeSceneInputCheck(folder.uri, projectPath);
      let inventory: TerrainSceneProjectInventory | null = null;
      let assets = terrainSceneAssets({ ok: false, problems: [] });
      let ownerPaths = new Set<string>();
      let inventoryRead: ReturnType<typeof vscodeSceneRead> | null = null;
      let previewRead: ReturnType<typeof vscodeSceneRead> | null = null;
      const assetReader = folder === undefined || projectPath === null ? null : createLatestRead(
        async () => {
          inventoryRead?.dispose();
          const read = vscodeSceneRead(folder.uri, () => !disposed);
          inventoryRead = read;
          try { return await loadTerrainSceneProjectInventory({
            fs: fs!,
            projectId: folder.uri.toString(), scenePath: projectPath, sceneText: document.getText(),
            signal: read.signal, checkInputState: vscodeSceneInputCheck(folder.uri, projectPath),
          }); }
          catch (error) {
            return { ok: false as const, problems: [{ path: projectPath, message: `Cannot load terrain assets: ${error instanceof Error ? error.message : String(error)}` }] };
          } finally { read.dispose(); if (inventoryRead === read) inventoryRead = null; }
        },
        (fresh) => {
          if (disposed) return;
          inventory = fresh;
          assets = terrainSceneAssets(fresh);
          ownerPaths = fresh.ok ? new Set([...fresh.tiles, ...fresh.packs.map(({ path }) => path)]) : new Set();
          if (target.initialized) {
            void panel.webview.postMessage({ type: "assets", assets });
            const problems = fresh.ok ? fresh.packProblems : fresh.problems;
            reportAssetStatus(target, problems.map(({ path, message }) => `${path}: ${message}`));
          }
        },
      );
      const postAssets = async (): Promise<void> => {
        if (disposed || assetReader === null) return;
        await assetReader.read();
      };
      assetReloads.add(postAssets);
      const beginBrushRead = (requestId: string, revision: number) => {
        if (folder === undefined) return null;
        const controller = new AbortController();
        const read = vscodeSceneRead(folder.uri, () => !disposed && document.version === revision);
        const cancel = (): void => {
          controller.abort();
          read.dispose();
          if (brushRequests.get(requestId) === cancel) brushRequests.delete(requestId);
        };
        const finish = (): void => {
          if (brushRequests.get(requestId) === cancel) brushRequests.delete(requestId);
          read.dispose();
        };
        brushRequests.get(requestId)?.();
        brushRequests.set(requestId, cancel);
        return { signal: AbortSignal.any([controller.signal, read.signal]), cancel, finish };
      };
      const handleNativeBrushRequest = async (message: NativeBrushHostRequest): Promise<void> => {
        if (message.type === "native-brush-cancel") {
          brushRequests.get(message.requestId)?.();
          return;
        }
        const request = message.type === "native-brush-stamp" ? message.request : null;
        if (message.type === "native-brush-prepare") {
          const generation = ++prepareGeneration;
          preparedBrush = null;
          if (folder === undefined || projectPath === null || sceneOwner === null || fs === null || checkInputState === null
            || inventory?.ok !== true || !inventory.tilesets.has(message.tilesetPath)) {
            await panel.webview.postMessage({
              type: "native-brush-prepare-result", requestId: message.requestId,
              result: platformError("invalid-request", "Choose a saved native tileset belonging to this scene's project."),
            });
            return;
          }
          const revision = document.version;
          const active = beginBrushRead(message.requestId, revision);
          if (active === null) return;
          try {
            const preparation = await prepareNativeRegionBrush({
              projectId: folder.uri.toString(),
              projectFolder: sceneOwner.projectFolder,
              tilesetPath: message.tilesetPath,
              fs,
              signal: active.signal,
              checkInputState,
            });
            if (!preparation.ok) {
              await panel.webview.postMessage({ type: "native-brush-prepare-result", requestId: message.requestId, result: platformError("invalid-request", preparation.message) });
              return;
            }
            const fresh = await preparation.revalidate(active.signal);
            const inputs = checkInputState(preparation.evidence.map(({ path }) => path));
            if (!fresh.ok || !inputs.ok || disposed || active.signal.aborted || document.version !== revision
              || generation !== prepareGeneration) {
              await panel.webview.postMessage({
                type: "native-brush-prepare-result", requestId: message.requestId,
                result: platformError("unavailable", !fresh.ok ? fresh.message : !inputs.ok ? inputs.message : "The scene or selected brush changed while it was being prepared."),
              });
              return;
            }
            const token = globalThis.crypto.randomUUID();
            const result: PlatformResult<NativeRegionBrushSelection> = platformOk({ token, brush: preparation.brush });
            preparedBrush = { token, tilesetPath: message.tilesetPath, preparation };
            await panel.webview.postMessage({ type: "native-brush-prepare-result", requestId: message.requestId, result });
          } catch (error) {
            await panel.webview.postMessage({
              type: "native-brush-prepare-result", requestId: message.requestId,
              result: platformError("unavailable", error instanceof Error ? error.message : String(error)),
            });
          } finally { active.finish(); }
          return;
        }
        const refuse = (messageText: string) => ({ ok: false as const, rejection: { reason: "invalid" as const, message: messageText } });
        const prepared = preparedBrush;
        if (prepared === null || request === null || request.token !== prepared.token || request.tilesetPath !== prepared.tilesetPath
          || request.expectedRevision !== document.version) {
          return;
        }
        const selection = browserSession.getSnapshot().selection;
        if (selection === null || selection.kind !== "tiles" || selection.path !== prepared.tilesetPath || selection.boardTile !== null
          || selection.stamp?.width !== prepared.preparation.brush.width || selection.stamp?.height !== prepared.preparation.brush.height) {
          await panel.webview.postMessage({ type: "native-brush-stamp-result", requestId: message.requestId, result: refuse("The selected native brush changed. Select it again before stamping.") });
          return;
        }
        if (folder === undefined || projectPath === null || checkInputState === null) {
          await panel.webview.postMessage({ type: "native-brush-stamp-result", requestId: message.requestId, result: refuse("Open this scene inside a workspace folder to stamp a native brush.") });
          return;
        }
        const active = beginBrushRead(message.requestId, request.expectedRevision);
        if (active === null) return;
        try {
          const fresh = await prepared.preparation.revalidate(active.signal);
          const inputs = checkInputState(prepared.preparation.evidence.map(({ path }) => path));
          if (!fresh.ok || !inputs.ok || disposed || active.signal.aborted || document.version !== request.expectedRevision
            || browserSession.getSnapshot().selection?.path !== prepared.tilesetPath) {
            await panel.webview.postMessage({
              type: "native-brush-stamp-result", requestId: message.requestId,
              result: refuse(!fresh.ok ? fresh.message : !inputs.ok ? inputs.message : "The scene, brush selection or request changed while validating. Prepare it again."),
            });
            return;
          }
          const currentText = document.getText();
          const scene = readScene(currentText);
          if (!scene.ok || !scene.scene.floors.some((floor) => floor.id === request.floor)) {
            await panel.webview.postMessage({ type: "native-brush-stamp-result", requestId: message.requestId, result: refuse(`Floor ${request.floor} does not exist in this scene.`) });
            return;
          }
          const edited = applyNativeRegionBrushStamp(currentText, {
            type: "stamp-native-region-brush",
            floor: request.floor,
            x: request.x,
            y: request.y,
            width: prepared.preparation.brush.width,
            height: prepared.preparation.brush.height,
            cells: prepared.preparation.brush.cells,
          });
          if (!edited.ok) {
            await panel.webview.postMessage({
              type: "native-brush-stamp-result", requestId: message.requestId,
              result: refuse(edited.problems.map(({ message: issue }) => issue).join("; ")),
            });
            return;
          }
          const applied = await applyNativeTextEdit(document, currentText, edited.text);
          const result = applied === "applied"
            ? { ok: true as const, editId: `${document.uri.toString()}@${document.version}` }
            : refuse(applied === "unchanged" ? "This native brush stamp makes no scene changes." : "VS Code could not apply the native brush stamp.");
          await panel.webview.postMessage({ type: "native-brush-stamp-result", requestId: message.requestId, result });
        } catch (error) {
          await panel.webview.postMessage({ type: "native-brush-stamp-result", requestId: message.requestId, result: refuse(error instanceof Error ? error.message : String(error)) });
        } finally { active.finish(); }
      };
      panel.webview.onDidReceiveMessage(async (value: unknown) => {
        if (disposed || typeof value !== "object" || value === null || !("type" in value)) return;
        if (value.type === "tileset-curation") {
          const response = await handleTilesetCurationBridgeRequest(value, curationPort, () => !disposed && !document.isClosed);
          if (response !== null) await panel.webview.postMessage(response);
          return;
        }
        const nativeBrushRequest = parseNativeBrushRequest(value);
        if (nativeBrushRequest !== null) { await handleNativeBrushRequest(nativeBrushRequest); return; }
        if (value.type === "browser-context" && "changes" in value && isBrowserStatePatch(value.changes)) {
          applyingBrowserState = true;
          try { applyBrowserStatePatch(browserSession, value.changes); }
          finally { applyingBrowserState = false; }
          return;
        }
        if (value.type === "ready") {
          cancelBrushRequests();
          target.initialized = false;
          if (assetReader !== null) {
            void assetReader.read();
            await assetReader.waitForLatest();
          }
          if (disposed) return;
          if (inventory?.ok === false) reportAssetStatus(target, inventory.problems.map(({ path, message }) => `${path}: ${message}`));
          else if (inventory === null) sendStatus(target, "Open this scene inside a workspace folder to load terrain assets.");
          else reportAssetStatus(target, inventory.packProblems.map(({ path, message }) => `${path}: ${message}`));
          const current = readScene(document.getText());
          if (!current.ok) { sendStatus(target, `The native scene is invalid; repair it in the text editor before terrain editing. ${current.problems.map(({ message }) => message).join("; ")}`); return; }
          const initialize = panel.webview.postMessage({
            type: "initialize", snapshot: { scene: current.scene }, revision: document.version,
            nativeBrushAvailable: sceneOwner !== null, browserState: browserSession.getSnapshot(), assets,
            curationAvailable: curationPort !== undefined,
          });
          target.initialized = true;
          await initialize;
        } else if (value.type === "reload-assets") {
          await postAssets();
        } else if (value.type === "edit" && "terrain" in value) {
          const currentText = document.getText();
          const result = applyTerrainSceneEdit(currentText, {
            terrain: value.terrain as Pick<Scene, "terrainRegions" | "tileOverrides">,
            ...("placements" in value && Array.isArray(value.placements) ? { placements: value.placements as NonNullable<Scene["placedPacks"]> } : {}),
          });
          if (!result.ok) { sendStatus(target, result.problems.map(({ message }) => message).join("; ")); return; }
          if (await applyNativeTextEdit(document, currentText, result.text) === "refused") sendStatus(target, "VS Code could not apply the scene edit.");
        } else if (value.type === "open-owner" && "path" in value && typeof value.path === "string") {
          if (folder === undefined) { sendStatus(target, "Open this scene inside a workspace folder to open its native sources."); return; }
          if (!ownerPaths.has(value.path) && preparedBrush?.preparation.brush.sourcePath !== value.path) { sendStatus(target, `${value.path} is not a native tile, pack or prepared artwork source in this project.`); return; }
          try { await vscode.commands.executeCommand("vscode.open", vscode.Uri.joinPath(folder.uri, value.path)); }
          catch (error) { sendStatus(target, `Could not open ${value.path}: ${error instanceof Error ? error.message : String(error)}`); }
        } else if (value.type === "preview" && "requestId" in value && typeof value.requestId === "string") {
          const requestId = value.requestId;
          const reply = async (picture: BoardPicture): Promise<void> => {
            if (disposed) return;
            await panel.webview.postMessage({ type: "preview-result", requestId, picture });
          };
          if (folder === undefined) { await reply({ ok: false, message: "Open this scene inside a workspace folder to preview it." }); return; }
          const scenePath = relativeToWorkspace(folder.uri, document.uri);
          if (scenePath === undefined) { await reply({ ok: false, message: "The scene is outside its workspace folder." }); return; }
          const revision = document.version;
          previewRead?.dispose();
          const read = vscodeSceneRead(folder.uri, () => !disposed && document.version === revision);
          previewRead = read;
          try {
            const preview = await previewTerrainSceneProject({
              fs: createVscodeFileSystem(folder.uri),
              projectId: folder.uri.toString(),
              signal: read.signal,
              checkInputState: vscodeSceneInputCheck(folder.uri, scenePath),
              scenePath,
              sceneText: document.getText(),
            });
            if (document.version !== revision) { await reply({ ok: false, message: "The scene changed while previewing. Preview again." }); return; }
            await reply(preview.ok ? {
              ok: true, width: preview.preview.width, height: preview.preview.height, rgba: preview.preview.rgba,
              warnings: preview.preview.warnings, objectBounds: preview.preview.objectBounds,
            } : { ok: false, message: preview.problems.map(({ path, message }) => `${path}: ${message}`).join("; ") });
          } catch (error) {
            await reply({ ok: false, message: error instanceof Error ? error.message : String(error) });
          } finally { read.dispose(); if (previewRead === read) previewRead = null; }
        } else if (value.type === "save") {
          try {
            if (document.isDirty && await vscode.workspace.save(document.uri) === undefined) { sendStatus(target, "The scene was not saved."); return; }
            const buildResult = await buildSavedRevision(document);
            sendStatus(target, buildResult ?? "Scene saved and board built.");
          } catch (error) { sendStatus(target, `Save failed: ${String(error)}`); }
        } else if (value.type === "play") {
          try {
            if (document.isDirty && await vscode.workspace.save(document.uri) === undefined) { sendStatus(target, "The scene was not saved; play was cancelled."); return; }
            const buildResult = await buildSavedRevision(document);
            if (buildResult !== null) { sendStatus(target, buildResult); return; }
            await playVscodeTerrainScene(document, runForProject, (message) => sendStatus(target, message));
          } catch (error) { sendStatus(target, `Play failed: ${String(error)}`); }
        }
      });
      void postAssets();
      panel.onDidDispose(() => {
        disposed = true;
        target.cancelBrushRequests?.();
        releaseVscodeTilesetCurationPort(curationPort);
        browserSubscription();
        inventoryRead?.dispose();
        previewRead?.dispose();
        assetReloads.delete(postAssets);
        set.delete(target);
        if (set.size === 0) panels.delete(key);
      });
      panel.webview.html = html(panel.webview, context);
    },
  };
}