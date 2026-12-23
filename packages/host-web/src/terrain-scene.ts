import { buildTerrainSceneLaunch, createWorkspaceSceneInputCheck, loadTerrainSceneProjectInventory, prepareNativeRegionBrush, previewTerrainSceneProject, registerTerrainSceneConflictReview, reviewTerrainSceneConflicts, terrainSceneAssets, type ApplyResult, type BoardPicture, type NativeRegionBrushPreparation, type ProjectLayoutOwner, type TerrainSceneDocument, type TerrainSceneConflictDialogs } from "@tk-reawakened/editor-model";
import type { WebProject } from "./index.ts";
import { createTerrainSceneAssets, mountTerrainScene, type NativeBrushStampSignal, type NativeSceneBrushPort, type ViewHandle } from "@tk-reawakened/editor-ui";
import { platformError, platformOk } from "@tk-reawakened/platform-services";
import { createTerrainSceneMount } from "./terrain-scene-mount.ts";
import { createTerrainSceneStatus } from "./terrain-scene-status.ts";
import { webTilesetCurationPort } from "./tileset-curation.ts";

/**
 * Mount the native scene editor. The fifth argument is the game's asset folder; the native brush
 * port is present only when a declared game owns this scene. Owner links use inventory paths.
 */
export function mountWebTerrainScene(container: HTMLElement, project: WebProject, document: TerrainSceneDocument, main: string | null, projectFolder: string, projectOwner: ProjectLayoutOwner | null, resolveOwner: ((path: string) => Promise<ProjectLayoutOwner | null>) | undefined, openSource?: (path: string) => Promise<string | null>): ViewHandle {
  const status = container.ownerDocument.createElement("p");
  status.setAttribute("role", "status");
  const statusLine = createTerrainSceneStatus(status, "Loading terrain assets…");
  const retry = container.ownerDocument.createElement("button");
  retry.type = "button";
  retry.textContent = "Retry loading terrain assets";
  retry.hidden = true;
  const content = container.ownerDocument.createElement("div");
  container.append(status, retry, content);
  let mounted: ViewHandle | null = null;
  let disposed = false;
  const lifetime = new AbortController();
  let inventoryRead: AbortController | null = null;
  let previewRead: AbortController | null = null;
  let busy = false;
  let refreshInventory = (): void => {};
  let inventory: Awaited<ReturnType<typeof loadTerrainSceneProjectInventory>> | null = null;
  retry.addEventListener("click", () => {
    retry.hidden = true;
    statusLine.reportAssets("Retrying terrain assets…");
    refreshInventory();
  });
  const fs = project.services.fs;
  const checkInputState = createWorkspaceSceneInputCheck(project.workspace, document.identity.path);
  let recoveryNotice: string | null = null;
  const report = (message: string): void => {
    if (disposed) return;
    statusLine.report(message);
    if (message.startsWith("Recovery scene written")) recoveryNotice = message;
  };
  const conflictDialogs: TerrainSceneConflictDialogs = {
    async reviewRecovery(proposal) {
      const findings = proposal.findings.map((finding) => `${finding.severity}: ${finding.field} (${finding.path}) — ${finding.message}`).join("; ");
      return await project.services.dialogs.ask({
        message: `Outside changes were found in ${proposal.boardPath}. Review the proposed scene at ${proposal.path}.`,
        detail: `This creates a separate scene and leaves the current scene and board unchanged. ${findings}`,
        choices: [{ id: "accept", label: "Write recovery scene" }, { id: "cancel", label: "Cancel" }],
        cancel: "cancel",
      }) === "accept";
    },
    async reviewOutputs(outputs) {
      const hasStaleOutput = outputs.some(({ kind }) => kind === "stale");
      return await project.services.dialogs.ask({
        message: hasStaleOutput ? "Generated outputs need review before regeneration." : "Generated outputs conflict with existing project files.",
        detail: outputs.map(({ path, resolvedPath, action, kind, plannedHash, currentHash }) =>
          `${resolvedPath}${resolvedPath === path ? "" : ` (requested ${path})`}: ${action}${kind === null ? "" : ` (${kind})`}; planned ${plannedHash}; on disk ${currentHash ?? "absent"}.`).join(" "),
        choices: [{ id: "replace", label: "Authorize listed outputs" }, { id: "cancel", label: "Cancel" }],
        cancel: "cancel",
      }) === "replace";
    },
    report,
  };
  const unregisterConflictReview = registerTerrainSceneConflictReview(document, (check) => reviewTerrainSceneConflicts(fs, check, conflictDialogs, project.project.id));
  const save = async (): Promise<boolean> => {
    if (busy || disposed) return false;
    busy = true;
    try {
      const saved = await document.save();
      if (!saved.ok) {
        report(recoveryNotice === null ? saved.failure.message : `${recoveryNotice} ${saved.failure.message}`);
        recoveryNotice = null;
        return false;
      }
      report("Scene saved and board built.");
      recoveryNotice = null;
      return true;
    } catch (error) { report(String(error)); return false; }
    finally { busy = false; }
  };
  const run = project.services.run;
  const assets = createTerrainSceneAssets({ tilesets: [], assetTiles: [], packs: [] });
  let owners = new Set<string>();
  /** Reads in flight are numbered: a slower, older read never replaces the tilesets a newer one already showed. */
  let read = 0;
  const load = async (): Promise<boolean> => {
    const mine = ++read;
    inventoryRead?.abort();
    const controller = new AbortController();
    inventoryRead = controller;
    try { inventory = await loadTerrainSceneProjectInventory({
      fs, projectId: project.project.id, scenePath: document.identity.path, sceneText: document.getSnapshot().text,
      signal: AbortSignal.any([lifetime.signal, controller.signal]), checkInputState,
    }); }
    catch (error) { inventory = { ok: false, problems: [{ path: document.identity.path, message: String(error) }] }; }
    if (disposed || mine !== read) return false;
    // A failed read clears the roles instead of leaving the last good ones on screen as current.
    assets.set(terrainSceneAssets(inventory));
    if (!inventory.ok) {
      retry.hidden = false;
      statusLine.reportAssets(`Terrain asset inventory failed: ${inventory.problems.map(({ path, message }) => `${path}: ${message}`).join("; ")}`);
      return false;
    }
    retry.hidden = true;
    statusLine.reportAssets(inventory.packProblems.map(({ path, message }) => `${path}: ${message}`).join("; "));
    owners = new Set([...inventory.tiles, ...inventory.packs.map((pack) => pack.path)]);
    return true;
  };
  let preparedBrush: {
    readonly token: string;
    readonly tilesetPath: string;
    readonly preparation: Extract<NativeRegionBrushPreparation, { readonly ok: true }>;
  } | null = null;
  const browserSession = project.browserSessionForGame(main);
  const curationPort = webTilesetCurationPort(project, projectOwner, resolveOwner);
  const scopeCurrent = async (): Promise<boolean> => {
    if (projectOwner === null || projectOwner.mainPath === null || resolveOwner === undefined) return false;
    const current = await resolveOwner(document.identity.path);
    return current?.mainPath === projectOwner.mainPath && current.layout.projectFolder === projectFolder;
  };
  let stampCommit: { readonly revision: number; readonly signal: NativeBrushStampSignal } | null = null;
  const nativeBrushes: NativeSceneBrushPort | null = projectOwner === null || projectOwner.mainPath === null || resolveOwner === undefined ? null : {
    session: browserSession,
    revision: () => document.editRevision,
    subscribeRevision: (listener) => document.subscribe(() => {
      listener(stampCommit?.revision === document.editRevision ? stampCommit.signal : null);
    }),
    async prepare(tilesetPath, signal) {
      if (disposed || signal.aborted || !(await scopeCurrent())) return platformError("unavailable", "No current game owns this scene's native brush.");
      const revision = document.editRevision;
      const preparation = await prepareNativeRegionBrush({
        projectId: project.project.id,
        projectFolder,
        tilesetPath,
        fs,
        signal,
        checkInputState,
      });
      if (!preparation.ok) return platformError("invalid-request", preparation.message);
      if (disposed || signal.aborted || document.editRevision !== revision || !(await scopeCurrent())) return platformError("unavailable", "The scene or owning game changed while the native brush was loading. Prepare it again.");
      const token = globalThis.crypto.randomUUID();
      preparedBrush = { token, tilesetPath, preparation };
      return platformOk({ token, brush: preparation.brush });
    },
    async stamp(request, signal) {
      const prepared = preparedBrush;
      const refuse = (message: string) => ({ ok: false as const, rejection: { reason: "invalid" as const, message } });
      if (disposed || signal.aborted) return refuse("The native brush stamp was cancelled.");
      if (prepared === null || prepared.token !== request.token || prepared.tilesetPath !== request.tilesetPath) return refuse("Prepare this native brush again before stamping.");
      if (request.expectedRevision !== document.editRevision) return refuse("The scene changed before the brush stamp. Try again.");
      const selection = browserSession.getSnapshot().selection;
      if (selection === null || selection.kind !== "tiles" || selection.path !== prepared.tilesetPath || selection.boardTile !== null
        || selection.stamp?.width !== prepared.preparation.brush.width || selection.stamp?.height !== prepared.preparation.brush.height) {
        return refuse("The selected native brush changed. Select it again before stamping.");
      }
      if (!document.getSnapshot().scene.floors.some((floor) => floor.id === request.floor)) return refuse(`Floor ${request.floor} does not exist in this scene.`);
      if (!(await scopeCurrent())) return refuse("No current game owns this scene's native brush.");
      const fresh = await prepared.preparation.revalidate(signal);
      if (!fresh.ok) return refuse(fresh.message);
      if (disposed || signal.aborted || document.editRevision !== request.expectedRevision
        || browserSession.getSnapshot().selection?.path !== prepared.tilesetPath || !(await scopeCurrent())) return refuse("The scene, brush selection or owning game changed while validating. Try again.");
      const inputs = checkInputState(prepared.preparation.evidence.map(({ path }) => path));
      if (!inputs.ok) return refuse(inputs.message);
      if (disposed || signal.aborted || document.editRevision !== request.expectedRevision) return refuse("The scene changed while validating. Try again.");
      stampCommit = { revision: request.expectedRevision + 1, signal };
      let result: ApplyResult;
      try {
        result = document.apply({
          type: "stamp-native-region-brush",
          floor: request.floor,
          x: request.x,
          y: request.y,
          width: prepared.preparation.brush.width,
          height: prepared.preparation.brush.height,
          cells: prepared.preparation.brush.cells,
        }, { expectedRevision: request.expectedRevision });
      } finally {
        stampCommit = null;
      }
      if (result.ok) {
        project.services.document.edited({ document: document.identity.key, editId: result.editId, label: "Stamp native region brush" });
        report("Unsaved scene changes.");
      }
      return result;
    },
  };
  const mount = (): void => {
    mounted = mountTerrainScene(content, {
      document,
      assets: assets.source,
      nativeBrushes,
      curationPort,
      onCurateTileset: curationPort === null ? null : (path: string) => {
        if (disposed || inventory?.ok !== true || !inventory.tilesets.has(path)) report(`${path} is not a current native tileset candidate for this scene.`);
      },
      onRefreshAssets: () => { void load(); },
      ...(openSource === undefined ? {} : { onOpenAsset: (path: string) => {
        if (!owners.has(path) && preparedBrush?.preparation.brush.sourcePath !== path) { report(`${path} is not a native tile, pack or prepared artwork source in this project.`); return; }
        void openSource(path).then((message) => { if (message !== null) report(message); }).catch((error: unknown) => report(String(error)));
      } }),
      onChange: (scene) => {
        const result = document.apply({
          type: "edit-scene-terrain",
          terrain: {
            ...(scene.terrainRegions === undefined ? {} : { terrainRegions: scene.terrainRegions }),
            ...(scene.tileOverrides === undefined ? {} : { tileOverrides: scene.tileOverrides }),
          },
          placements: scene.placedPacks ?? [],
        });
        if (!result.ok) report(result.rejection.message);
        else {
          project.services.document.edited({ document: document.identity.key, editId: result.editId, label: "Edit scene" });
          report("Unsaved scene changes.");
        }
      },
      onSave: () => { void save(); },
      onPreview: async (): Promise<BoardPicture> => {
        previewRead?.abort();
        const controller = new AbortController();
        previewRead = controller;
        const sceneText = document.getSnapshot().text;
        const stop = document.subscribe(() => { if (document.getSnapshot().text !== sceneText) controller.abort(); });
        try {
          const preview = await previewTerrainSceneProject({
            fs,
            projectId: project.project.id,
            signal: AbortSignal.any([lifetime.signal, controller.signal]),
            checkInputState,
            scenePath: document.identity.path,
            sceneText,
          });
          if (!preview.ok) return { ok: false, message: preview.problems.map(({ path, message }) => `${path}: ${message}`).join("; ") };
          const { preview: picture } = preview;
          return { ok: true, width: picture.width, height: picture.height, rgba: picture.rgba, warnings: picture.warnings, objectBounds: picture.objectBounds };
        } catch (error) {
          return { ok: false, message: error instanceof Error ? error.message : String(error) };
        } finally { stop(); }
      },
      ...(main === null || run === undefined ? {} : { onRun: () => {
        void (async () => {
          if (!await save() || disposed) return;
          const acceptedRevision = document.editRevision;
          const controller = new AbortController();
          const signal = AbortSignal.any([lifetime.signal, controller.signal]);
          const stop = document.subscribe(() => {
            if (document.editRevision !== acceptedRevision) controller.abort();
          });
          const check = createWorkspaceSceneInputCheck(project.workspace, null);
          try {
          const launch = await buildTerrainSceneLaunch({
            fs, projectId: project.project.id, main, projectFolder, scenePath: document.identity.path,
            signal, checkInputState: check,
          });
          if (disposed) return;
          if (!launch.ok) { report(launch.error.message); return; }
          const started = await run.startGame(launch.value.launch, {
            signal,
            check: () => {
              if (disposed || signal.aborted || document.editRevision !== acceptedRevision) return platformError("unavailable", "The scene changed while Play was preparing. Play again.");
              const state = check(launch.value.authoringInputs);
              return state.ok ? platformOk(undefined) : platformError("unavailable", state.message);
            },
          });
          if (!started.ok) report(started.error.message);
          } finally { stop(); }
        })().catch((error: unknown) => report(String(error)));
      } }),
    });
  };
  const lifecycle = createTerrainSceneMount(load, mount);
  refreshInventory = () => { void lifecycle.refresh().catch((error: unknown) => report(String(error))); };
  void lifecycle.start().catch((error: unknown) => {
    if (disposed) return;
    retry.hidden = false;
    statusLine.reportAssets(`Terrain asset inventory failed: ${String(error)}`);
  });
  return {
    dispose() { disposed = true; lifetime.abort(); inventoryRead?.abort(); previewRead?.abort(); lifecycle.dispose(); unregisterConflictReview(); mounted?.dispose(); status.remove(); retry.remove(); content.remove(); },
    /** The workbench re-shows a retained view here: re-read the tilesets so its rules are never the ones from before a recipe edit. */
    refreshAssets() { void lifecycle.refresh(); },
  };
}
