import { registerAnimationCommands } from "./animation-commands.ts";
import * as vscode from "vscode";
import { createBrowserSession } from "@tk-reawakened/editor-ui/browser-session";
import { vscodeCapabilities } from "./capabilities.ts";
import { createNativeClipTextEditorProvider } from "./native-clip-text-editor.ts";
import { createNativeTerrainTextEditorProvider } from "./native-terrain-text-editor.ts";
import { createNativeGeometryTextEditorProvider } from "./native-geometry-text-editor.ts";
import { createNativeArtworkSourceTextEditorProvider } from "./native-artwork-source-text-editor.ts";
import { createGameEditorProvider, DOCUMENT_KINDS_BY_VIEW_TYPE, eventsForDocumentKind, NATIVE_ARTWORK_SOURCE_VIEW_TYPE, owningProjectLayout, RecoveryCleanupPendingError, type GameDocument, type GameEditEvent, type GameEditorPort } from "./custom-editor.ts";
import { decodeBackup, encodeRecoveryRetirementIdentity } from "./document-backup.ts";
import { assertArtworkPathHasNoLinks, createArtworkSourceRevisionCheckpoint } from "./native-artwork-source-checkpoint.ts";
import { createVscodeDialogs } from "./dialogs.ts";
import { createVscodeFileSystem } from "./filesystem.ts";
import { createVscodeServices } from "./services.ts";
import { registerVscodeGameRunner } from "./player.ts";
import { registerRunDebugger } from "./run-debug.ts";
import { registerGameView } from "./game-view.ts";
import { runNewBoard, type NewBoardUi } from "./new-board.ts";
import { registerScriptWorkflowCommands } from "./script-commands.ts";
import { runNewProject, type NewProjectUi } from "./new-project.ts";
import { registerImportBoardAsScene } from "./import-board-scene.ts";
import { registerBoardUpgradeCommands } from "./board-upgrade-commands.ts";
import { boardPreviewRootForLayout, createDocumentIdentity, createProjectWizardHistory, createWizardHistory, historyPolicyFrom, kindForPath, previewBoard, previewTileBitmap, readEditorPreferences, type BoardPreviewRequest, type CurationExternalDocument, type CurationOwner, type CurationRequest, type DocumentWorkspace } from "@tk-reawakened/editor-model";

import { platformError, platformOk } from "@tk-reawakened/platform-services";
import { createVscodeTilesetCurationPort, resolveVscodeCurationOwner } from "./tileset-curation-host.ts";
import { registerGameSetupCommand, registerPackageGameCommand } from "./package-game-command.ts";
import { runHistoryCommand } from "./history-command.ts";
import { handleHistoryPreviewRequest } from "./document-bridge.ts";
import { openVscodeTilesetCurationPanel } from "./tileset-curation-panel.ts";
import { BOARD_INSPECTOR_VIEW, registerBoardInspector } from "./board-inspector-host.ts";
import { relativeToWorkspace } from "./launch-prompts.ts";
/** One custom editor per registered document kind (ADR 0026 decision 7): each view type is bound to its files by the manifest. */
const VIEW_TYPES = ["tkr.gameSettings", "tkr.board", "tkr.tileset", "tkr.tileBitmap", "tkr.animation", "tkr.font", "tkr.battleData"] as const;

/** A custom editor is active in the workbench without a TextEditor; its tab input still carries the project URI. */
function activeCustomEditorUri(): vscode.Uri | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputCustom ? input.uri : undefined;
}

const historyPreviewOrigins = new Map<vscode.WebviewPanel, vscode.Uri>();
let activeHistoryPreviewPanel: vscode.WebviewPanel | undefined;

function trackHistoryPreview(panel: vscode.WebviewPanel, origin: vscode.Uri): void {
  historyPreviewOrigins.set(panel, origin);
  activeHistoryPreviewPanel = panel;
  panel.onDidChangeViewState(({ webviewPanel }) => {
    if (webviewPanel.active) activeHistoryPreviewPanel = webviewPanel;
    else if (activeHistoryPreviewPanel === webviewPanel) activeHistoryPreviewPanel = undefined;
  });
  panel.onDidDispose(() => {
    historyPreviewOrigins.delete(panel);
    if (activeHistoryPreviewPanel === panel) activeHistoryPreviewPanel = undefined;
  });
}

/** Snapshot live native text editors without replacing their identity with a newly allocated wrapper. */
function vscodeCurationExternalDocuments(folder: vscode.WorkspaceFolder, saving: ReadonlySet<string>): readonly CurationExternalDocument[] {
  const records: CurationExternalDocument[] = [];
  for (const document of vscode.workspace.textDocuments) {
    if (document.isClosed || vscode.workspace.getWorkspaceFolder(document.uri)?.uri.toString() !== folder.uri.toString()) continue;
    const path = relativeToWorkspace(folder.uri, document.uri);
    if (path === undefined) continue;
    records.push({
      path,
      text: document.getText(),
      version: document.version,
      instance: document,
      dirty: document.isDirty,
      saving: saving.has(document.uri.toString()),
      readOnly: vscode.workspace.fs.isWritableFileSystem(document.uri.scheme) === false,
    });
  }
  return records;
}

function html(webview: vscode.Webview, context: vscode.ExtensionContext, surface: "" | "board-canvas" | "board-shelf" | "tileset-curation" = ""): string {
  const nonce = [...crypto.getRandomValues(new Uint8Array(18))].map((value) => value.toString(16).padStart(2, "0")).join("");
  const bundle = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "dist", "webview.js"));
  const stylesheet = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "dist", "tileset-browser.css"));
  const skinStylesheet = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "dist", "skin-view.css"));
  return `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; script-src 'nonce-${nonce}'; style-src 'self' ${webview.cspSource} 'nonce-${nonce}';"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${stylesheet}"><link rel="stylesheet" href="${skinStylesheet}"><title>RPG Toolkit editor</title></head><body><div id="root" data-surface="${surface}"></div><script nonce="${nonce}" src="${bundle}"></script></body></html>`;
}
function terrainHtml(webview: vscode.Webview, context: vscode.ExtensionContext): string {
  const nonce = [...crypto.getRandomValues(new Uint8Array(18))].map((value) => value.toString(16).padStart(2, "0")).join("");
  const bundle = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "dist", "terrain-scene.js"));
  const stylesheet = webview.asWebviewUri(vscode.Uri.joinPath(context.extensionUri, "dist", "terrain-scene.css"));
  return `<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource}; script-src 'nonce-${nonce}'; style-src 'self' ${webview.cspSource} 'nonce-${nonce}';"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="${stylesheet}"><title>RPG Toolkit Scene Terrain</title></head><body><div id="root"></div><script nonce="${nonce}" src="${bundle}"></script></body></html>`;
}




/** Registers the editors and the run commands; returns the count of document changes, which the other commands compare across a save. */
export function registerGameSettings(context: vscode.ExtensionContext): () => number {
  let generation = 0;
  const runForProject = (root: vscode.Uri) => createVscodeServices(root, context, () => generation).run!;
  registerVscodeGameRunner(context, () => generation, runForProject);
  registerRunDebugger(context, runForProject);
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(() => { generation += 1; }));
  registerGameView(context);
  const changes = new vscode.EventEmitter<vscode.CustomDocumentEditEvent<GameDocument<vscode.Uri>> | vscode.CustomDocumentContentChangeEvent<GameDocument<vscode.Uri>>>();
  context.subscriptions.push(changes);
  const nativeRestoreGroups = new Map<string, string>();
  const nativeSaveReasons = new Map<string, "auto" | "manual">();
  const nativeSavePrepared = new Set<string>();
  const nativeSaveFailures = new Map<string, string>();
  const savingTextDocuments = new Set<string>();
  context.subscriptions.push(vscode.workspace.onWillSaveTextDocument(({ document }) => savingTextDocuments.add(document.uri.toString())));
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument((document) => savingTextDocuments.delete(document.uri.toString())));
  const findTextDocument = (uri: vscode.Uri) => vscode.workspace.textDocuments.find((document) => !document.isClosed
    && document.uri.scheme === uri.scheme && document.uri.authority === uri.authority
    && createDocumentIdentity("", document.uri.path).key === createDocumentIdentity("", uri.path).key);
  const hasDirtyTextDocument = (uri: vscode.Uri): boolean => findTextDocument(uri)?.isDirty === true;
  const refusedRevertRecoveryRoot = vscode.Uri.joinPath(context.globalStorageUri, "refused-revert-recovery");
  const refusedRevertRecoveryUri = async (uri: vscode.Uri, projectId?: string, historyId?: string): Promise<vscode.Uri> => {
    const keyBytes = new TextEncoder().encode(projectId === undefined ? uri.toString() : `${projectId}\0${uri.toString()}`);
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", keyBytes));
    const key = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    if (historyId === undefined) return vscode.Uri.joinPath(refusedRevertRecoveryRoot, key);
    const branchDigest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(historyId)));
    const branch = [...branchDigest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return vscode.Uri.joinPath(refusedRevertRecoveryRoot, `${key}-${branch}`);
  };
  const refuseRecoveryDigest = async (bytes: Uint8Array): Promise<string> => {
    const digestInput = Uint8Array.from(bytes);
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", digestInput.buffer));
    return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  };
  const refusedRevertRetirementUri = async (uri: vscode.Uri, projectId: string | undefined, historyId: string | null, bytes: Uint8Array): Promise<vscode.Uri> => {
    const base = await refusedRevertRecoveryUri(uri, projectId);
    const name = base.path.slice(base.path.lastIndexOf("/") + 1);
    const branch = historyId === null ? "base" : await refuseRecoveryDigest(new TextEncoder().encode(historyId));
    const content = await refuseRecoveryDigest(bytes);
    return vscode.Uri.joinPath(refusedRevertRecoveryRoot, `${name}-retired-${branch}-${content}`);
  };
  const refusedRevertRetirementMarker = async (uri: vscode.Uri, projectId: string | undefined, historyId: string | null, bytes: Uint8Array): Promise<Uint8Array> =>
    new TextEncoder().encode(`TKR-REFUSED-REVERT-RETIRED-1\n${JSON.stringify({ projectId: projectId ?? null, resource: uri.toString(), historyId, content: await refuseRecoveryDigest(bytes) })}`);
  const refusedRevertSnapshotRetirementUri = async (uri: vscode.Uri, projectId: string, snapshotDigest: string): Promise<vscode.Uri> => {
    const base = await refusedRevertRecoveryUri(uri, projectId);
    const name = base.path.slice(base.path.lastIndexOf("/") + 1);
    return vscode.Uri.joinPath(refusedRevertRecoveryRoot, `${name}-retired-snapshot-${snapshotDigest}`);
  };
  const refusedRevertSnapshotRetirementMarker = (uri: vscode.Uri, projectId: string, snapshotDigest: string): Uint8Array =>
    new TextEncoder().encode(`TKR-REFUSED-REVERT-DISCARDED-SNAPSHOT-1\n${JSON.stringify({ projectId, resource: uri.toString(), snapshotDigest })}`);
  const isRetiredRefusedRevertCopy = async (uri: vscode.Uri, projectId: string | undefined, historyId: string | null, bytes: Uint8Array): Promise<boolean> => {
    try {
      const marker = await vscode.workspace.fs.readFile(await refusedRevertRetirementUri(uri, projectId, historyId, bytes));
      const expected = await refusedRevertRetirementMarker(uri, projectId, historyId, bytes);
      if (marker.byteLength === expected.byteLength && marker.every((byte, index) => byte === expected[index])) return true;
    } catch (error) {
      if (!isMissingFile(error)) throw error;
    }
    if (projectId === undefined) return false;
    const identity = encodeRecoveryRetirementIdentity(bytes);
    if (identity === null) return false;
    const snapshotDigest = await refuseRecoveryDigest(identity);
    try {
      const marker = await vscode.workspace.fs.readFile(await refusedRevertSnapshotRetirementUri(uri, projectId, snapshotDigest));
      const expected = refusedRevertSnapshotRetirementMarker(uri, projectId, snapshotDigest);
      return marker.byteLength === expected.byteLength && marker.every((byte, index) => byte === expected[index]);
    } catch (error) {
      if (isMissingFile(error)) return false;
      throw error;
    }
  };
  const retireRefusedRevertCopy = async (uri: vscode.Uri, projectId: string | undefined, historyId: string | null, bytes: Uint8Array): Promise<void> => {
    const target = await refusedRevertRetirementUri(uri, projectId, historyId, bytes);
    const marker = await refusedRevertRetirementMarker(uri, projectId, historyId, bytes);
    await vscode.workspace.fs.createDirectory(refusedRevertRecoveryRoot);
    await vscode.workspace.fs.writeFile(target, marker);
  };
  const retireRefusedRevertSnapshotForDiscard = async (uri: vscode.Uri, projectId: string, bytes: Uint8Array): Promise<void> => {
    const identity = encodeRecoveryRetirementIdentity(bytes);
    if (identity === null) return;
    const snapshotDigest = await refuseRecoveryDigest(identity);
    await vscode.workspace.fs.createDirectory(refusedRevertRecoveryRoot);
    await vscode.workspace.fs.writeFile(
      await refusedRevertSnapshotRetirementUri(uri, projectId, snapshotDigest),
      refusedRevertSnapshotRetirementMarker(uri, projectId, snapshotDigest),
    );
  };
  const refusedRevertMutationTails = new Map<string, Promise<void>>();
  const withRefusedRevertMutation = async <T>(uri: vscode.Uri, action: () => Promise<T>): Promise<T> => {
    const key = uri.toString();
    const previous = refusedRevertMutationTails.get(key) ?? Promise.resolve();
    let release!: () => void;
    const turn = new Promise<void>((resolve) => { release = resolve; });
    const tail = previous.then(() => turn);
    refusedRevertMutationTails.set(key, tail);
    await previous;
    try { return await action(); }
    finally {
      release();
      if (refusedRevertMutationTails.get(key) === tail) refusedRevertMutationTails.delete(key);
    }
  };
  const refusedRevertTombstonePrefix = "TKR-REFUSED-REVERT-TOMBSTONE-1\n";
  const refusedRevertCleanupTombstone = (uri: vscode.Uri, projectId: string): Uint8Array =>
    new TextEncoder().encode(`${refusedRevertTombstonePrefix}${JSON.stringify({ projectId, resource: uri.toString() })}`);
  const refusedRevertTombstoneOwnsLegacy = (bytes: Uint8Array, uri: vscode.Uri, projectId: string): boolean => {
    const prefix = new TextEncoder().encode(refusedRevertTombstonePrefix);
    if (bytes.byteLength <= prefix.byteLength || !prefix.every((byte, index) => bytes[index] === byte)) return false;
    try {
      const owner: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(prefix.byteLength)));
      return typeof owner === "object" && owner !== null && "projectId" in owner && owner.projectId === projectId
        && "resource" in owner && owner.resource === uri.toString();
    } catch { return false; }
  };
  const isMissingFile = (error: unknown): boolean => error instanceof vscode.FileSystemError && error.code === "FileNotFound";
  const port: GameEditorPort<vscode.Uri> = {
    capabilities: vscodeCapabilities(vscode.env.uiKind === vscode.UIKind.Desktop),
    dialogs: (folder) => createVscodeDialogs(folder.uri),
    saveImage: async (folder, fileName, bytes) => {
      const isIso = /\.iso$/i.test(fileName);
      const isPng = /\.png$/i.test(fileName);
      if (!isIso && !isPng) return platformError("invalid-path", "Only .iso and .png exports can be saved.");
      const destination = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.joinPath(folder.uri, fileName),
        saveLabel: isIso ? "Save ISO" : "Save PNG",
        filters: isIso ? { "ISO tilesets": ["iso"] } : { PNG: ["png"] },
      });
      if (destination === undefined) return platformOk(false);
      if (isIso && !/\.iso$/i.test(destination.path)) {
        return platformError("invalid-path", "Choose a .iso destination.");
      }
      try {
        await vscode.workspace.fs.writeFile(destination, bytes);
        return platformOk(true);
      } catch {
        return platformError("io-error", `Could not save ${fileName}.`);
      }
    },
    folderOf: (uri) => {
      const folder = vscode.workspace.getWorkspaceFolder(uri);
      return folder === undefined ? undefined : { uri: folder.uri, key: folder.uri.toString() };
    },
    fileSystem: (folder) => createVscodeFileSystem(folder.uri),
    curationExternalDocuments: (folder) => {
      const current = vscode.workspace.getWorkspaceFolder(folder.uri);
      return current === undefined ? [] : vscodeCurationExternalDocuments(current, savingTextDocuments);
    },
    createCurationPort: (options) => createVscodeTilesetCurationPort({
      ...options,
      resolveOwner: (path) => resolveVscodeCurationOwner(options.fs, options.projectId, path),
    }),
    canWriteProject: (folder) => vscode.workspace.fs.isWritableFileSystem(folder.uri.scheme) === true,
    readBackup: async (id) => await vscode.workspace.fs.readFile(vscode.Uri.parse(id)),
    writeBackup: async (destination, bytes) => {
      await vscode.workspace.fs.writeFile(destination, bytes);
      return destination.toString();
    },
    saveRecoveryAlternative: async (uri, source, bytes, suffix) => {
      const extension = uri.path.match(/\.[^/.]+$/)?.[0] ?? "";
      const stem = extension.length === 0 ? uri.path : uri.path.slice(0, -extension.length);
      const suffixPart = suffix === undefined ? "" : `-${suffix.replace(/[^A-Za-z0-9_-]/g, "-")}`;
      const target = await vscode.window.showSaveDialog({
        defaultUri: uri.with({ path: `${stem}.${source}${suffixPart}-recovery-copy${extension}` }),
        saveLabel: "Save Recovery Copy",
      });
      if (target === undefined) return undefined;
      if (target.toString() === uri.toString()
        || (target.scheme === uri.scheme && target.authority === uri.authority
          && createDocumentIdentity("", target.path).key === createDocumentIdentity("", uri.path).key)) {
        void vscode.window.showErrorMessage("Choose a different file for the alternative recovery copy.");
        return undefined;
      }
      await vscode.workspace.fs.writeFile(target, bytes);
      void vscode.window.showInformationMessage(`Saved the alternative recovery copy to ${target.fsPath}.`);
      return target;
    },
    readRefusedRevertBackup: async (uri, projectId) => {
      const read = async (recoveryUri: vscode.Uri, scoped = false): Promise<{ readonly found: true; readonly bytes: Uint8Array } | { readonly found: false; readonly tombstone: boolean; readonly canClearLegacy: boolean }> => {
        try {
          const bytes = await vscode.workspace.fs.readFile(recoveryUri);
          const isMarker = bytes.byteLength > 0 && bytes.byteLength >= refusedRevertTombstonePrefix.length
            && new TextDecoder().decode(bytes.subarray(0, refusedRevertTombstonePrefix.length)) === refusedRevertTombstonePrefix;
          if (bytes.byteLength === 0 || isMarker) {
            return {
              found: false,
              tombstone: true,
              canClearLegacy: scoped && refusedRevertTombstoneOwnsLegacy(bytes, uri, projectId),
            };
          }
          let historyId: string | null = null;
          if (scoped) {
            try { historyId = decodeBackup(bytes).historyId; }
            catch { /* Let the provider report malformed recovery data. */ }
          }
          if (await isRetiredRefusedRevertCopy(uri, scoped ? projectId : undefined, historyId, bytes)) {
            return { found: false, tombstone: false, canClearLegacy: false };
          }
          return { found: true, bytes };
        } catch (error) {
          if (isMissingFile(error)) return { found: false, tombstone: false, canClearLegacy: false };
          throw error;
        }
      };
      const scopedUri = await refusedRevertRecoveryUri(uri, projectId);
      const scoped = await read(scopedUri, true);
      if (scoped.found) return { bytes: scoped.bytes, legacy: false };
      if (scoped.tombstone) {
        const legacyUri = await refusedRevertRecoveryUri(uri);
        try {
          const legacy = await read(legacyUri);
          if (legacy.found) {
            if (!scoped.canClearLegacy) {
              throw new RecoveryCleanupPendingError(`Cannot safely retire the legacy Revert recovery copy for ${uri.path}; another workspace may own it. Open its owning workspace or resolve its recovery before retrying.`);
            }
            await retireRefusedRevertCopy(uri, undefined, null, legacy.bytes);
          }
        } catch (error) {
          const message = error instanceof RecoveryCleanupPendingError
            ? error.message
            : `Could not finish clearing the retained Revert recovery copy for ${uri.path}: ${error instanceof Error ? error.message : String(error)}`;
          void vscode.window.showErrorMessage(message);
          if (error instanceof RecoveryCleanupPendingError) throw error;
          throw new RecoveryCleanupPendingError(message);
        }
        return undefined;
      }
      const legacyUri = await refusedRevertRecoveryUri(uri);
      const legacy = await read(legacyUri);
      if (!legacy.found && legacy.tombstone) return undefined;
      return legacy.found ? { bytes: legacy.bytes, legacy: true } : undefined;
    },
    readRefusedRevertBackups: async (uri, projectId) => {
      const copies: { readonly bytes: Uint8Array; readonly legacy: boolean }[] = [];
      const primary = await port.readRefusedRevertBackup?.(uri, projectId);
      if (primary !== undefined) {
        copies.push(primary);
        let migratedLegacyJournal = false;
        try { migratedLegacyJournal = decodeBackup(primary.bytes).legacyJournal; }
        catch { /* Keep malformed primary bytes visible to provider validation. */ }
        if (migratedLegacyJournal && !primary.legacy) {
          const legacyUri = await refusedRevertRecoveryUri(uri);
          try {
            const legacyBytes = await vscode.workspace.fs.readFile(legacyUri);
            const isMarker = legacyBytes.byteLength > 0 && legacyBytes.byteLength >= refusedRevertTombstonePrefix.length
              && new TextDecoder().decode(legacyBytes.subarray(0, refusedRevertTombstonePrefix.length)) === refusedRevertTombstonePrefix;
            if (legacyBytes.byteLength > 0 && !isMarker
              && !await isRetiredRefusedRevertCopy(uri, undefined, null, legacyBytes)) {
              copies.push({ bytes: legacyBytes, legacy: true });
            }
          } catch (error) {
            if (!isMissingFile(error)) throw error;
          }
        }
      }
      const baseUri = await refusedRevertRecoveryUri(uri, projectId);
      const prefix = `${baseUri.path.slice(baseUri.path.lastIndexOf("/") + 1)}-`;
      let files: readonly [string, vscode.FileType][];
      try { files = await vscode.workspace.fs.readDirectory(refusedRevertRecoveryRoot); }
      catch (error) {
        if (isMissingFile(error)) return copies;
        throw error;
      }
      for (const [name, fileType] of files.filter(([name, type]) => type === vscode.FileType.File && name.startsWith(prefix)
        && !/-retired-(?:base|[0-9a-f]{64})-[0-9a-f]{64}$/.test(name)
        && !/-retired-snapshot-[0-9a-f]{64}$/.test(name)).sort(([left], [right]) => left.localeCompare(right))) {
        const branchUri = vscode.Uri.joinPath(refusedRevertRecoveryRoot, name);
        try {
          const bytes = await vscode.workspace.fs.readFile(branchUri);
          if (bytes.byteLength === 0) continue;
          let historyId: string | null = null;
          try { historyId = decodeBackup(bytes).historyId; }
          catch { /* Keep malformed branch bytes visible to provider validation. */ }
          if (await isRetiredRefusedRevertCopy(uri, projectId, historyId, bytes)) continue;
          copies.push({ bytes, legacy: false });
        } catch (error) {
          if (!isMissingFile(error)) throw error;
        }
      }
      return copies;
    },
    writeRefusedRevertBackup: async (uri, projectId, historyId, bytes, cleanupLegacy) => {
      await withRefusedRevertMutation(uri, async () => {
        await vscode.workspace.fs.createDirectory(refusedRevertRecoveryRoot);
        await vscode.workspace.fs.writeFile(await refusedRevertRecoveryUri(uri, projectId, historyId), bytes);
        if (cleanupLegacy) {
          await vscode.workspace.fs.writeFile(await refusedRevertRecoveryUri(uri, projectId), refusedRevertCleanupTombstone(uri, projectId));
        }
      });
    },
    deleteLegacyRefusedRevertBackup: async (uri, expectedBytes) => {
      await withRefusedRevertMutation(uri, async () => {
        await retireRefusedRevertCopy(uri, undefined, null, expectedBytes);
      });
    },
    deleteRefusedRevertBackup: async (uri, projectId, historyId, expectedBytes) => {
      await withRefusedRevertMutation(uri, async () => {
        await retireRefusedRevertCopy(uri, projectId, historyId, expectedBytes);
      });
    },
    discardRefusedRevertBackup: async (uri, projectId, expectedSnapshot) => {
      await withRefusedRevertMutation(uri, () => retireRefusedRevertSnapshotForDiscard(uri, projectId, expectedSnapshot));
    },
    isRefusedRevertSnapshotDiscarded: async (uri, projectId, backup) => {
      const historyId = decodeBackup(backup).historyId;
      return await withRefusedRevertMutation(uri, () => isRetiredRefusedRevertCopy(uri, projectId, historyId, backup));
    },
    runCustomDocumentRevert: async (uri) => {
      const target = vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs).map(({ input }) => input)
        .find((input) => input instanceof vscode.TabInputCustom
          && input.uri.scheme === uri.scheme && input.uri.authority === uri.authority
          && createDocumentIdentity("", input.uri.path).key === createDocumentIdentity("", uri.path).key);
      if (!(target instanceof vscode.TabInputCustom)) throw new Error("The affected custom editor is closed; no native Revert can be delivered.");
      await vscode.commands.executeCommand("vscode.openWith", target.uri, target.viewType);
      const active = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      if (!(active instanceof vscode.TabInputCustom) || active.viewType !== target.viewType
        || active.uri.scheme !== uri.scheme || active.uri.authority !== uri.authority
        || createDocumentIdentity("", active.uri.path).key !== createDocumentIdentity("", uri.path).key) {
        throw new Error("VS Code could not focus the exact custom editor for native Revert.");
      }
      await vscode.commands.executeCommand("workbench.action.files.revert");
    },
    runWorkbenchHistory: async (uri, direction) => {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      if (!(input instanceof vscode.TabInputCustom) || input.viewType !== "tkr.font" || input.uri.toString() !== uri.toString()) return false;
      await vscode.commands.executeCommand(direction);
      return true;
    },
    runBoardUpgrade: async (uri, operation) => {
      const id = operation === "stacked-to-rotated" ? "tkr.upgradeBoardStackedToRotated"
        : operation === "tile-to-pixel" ? "tkr.upgradeBoardTileToPixel" : "tkr.upgradePreVectorBoard";
      await vscode.commands.executeCommand(id, uri);
    },
    deleteBackup: async (destination) => { await vscode.workspace.fs.delete(destination); },
    isTextDocumentOpen: (uri) => findTextDocument(uri) !== undefined,
    isCustomDocumentOpen: (uri) => vscode.window.tabGroups.all.some(({ tabs }) => tabs.some(({ input }) =>
      input instanceof vscode.TabInputCustom && input.uri.scheme === uri.scheme && input.uri.authority === uri.authority
      && createDocumentIdentity("", input.uri.path).key === createDocumentIdentity("", uri.path).key)),
    hasDirtyTextDocument,
    nativeTextDocument: async (uri) => {
      const document = findTextDocument(uri);
      if (document === undefined) return null;
      const bytes = document.isDirty ? new TextEncoder().encode(document.getText()) : await vscode.workspace.fs.readFile(uri);
      return { bytes, dirty: document.isDirty };
    },
    restoreNativeTextDocument: async (uri, bytes, expected, groupId) => {
      const document = findTextDocument(uri);
      if (document === undefined) return null;
      if (bytes === null) return { ok: false, message: "Close the native text editor before removing its file." };
      const version = document.version;
      const wasDirty = document.isDirty;
      const textBeforeRead = document.getText();
      const current = wasDirty
        ? new TextEncoder().encode(textBeforeRead)
        : await vscode.workspace.fs.readFile(uri);
      if (document.version !== version || document.isDirty !== wasDirty || document.getText() !== textBeforeRead) {
        return { ok: false, message: "The native text editor changed while restore was checking the saved file; nothing was replaced." };
      }
      if (current.length !== expected?.length || current.some((byte, index) => byte !== expected[index])) {
        return { ok: false, message: "The native text editor changed after restore confirmation; nothing was replaced." };
      }
      let target: string;
      try { target = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { return { ok: false, message: "The saved version is not valid UTF-8 and cannot be restored into a native text editor." }; }
      let editor = vscode.window.visibleTextEditors.find((candidate) => candidate.document === document);
      const reopenArtworkSourceView = editor === undefined && kindForPath(uri.path)?.id === "artwork-source";
      if (editor === undefined) {
        try { editor = await vscode.window.showTextDocument(document, { preserveFocus: true, preview: false }); }
        catch { return { ok: false, message: "The native text editor could not be shown for a safe restore." }; }
      }
      if (document.version !== version || document.isDirty !== wasDirty || document.getText() !== textBeforeRead) {
        return { ok: false, message: "The native text editor changed before restore could be applied; nothing was replaced." };
      }
      let changedDuringApply = false;
      const applied = await editor.edit((edit) => {
        if (document.version !== version || document.getText() !== textBeforeRead) {
          changedDuringApply = true;
          return;
        }
        edit.replace(new vscode.Range(document.positionAt(0), document.positionAt(textBeforeRead.length)), target);
      });
      if (!applied || changedDuringApply) return { ok: false, message: "The native text editor changed during restore; nothing was replaced." };
      if (document.getText() !== target) return { ok: false, message: "The native text editor changed during restore; the restored content remains unsaved." };
      const key = uri.toString();
      nativeRestoreGroups.set(key, groupId);
      try {
        const saved = await document.save();
        // A native text editor is temporary for this safe edit; return the artwork document to its authored visual view.
        if (reopenArtworkSourceView) await vscode.commands.executeCommand("vscode.openWith", uri, NATIVE_ARTWORK_SOURCE_VIEW_TYPE);
        return saved
          ? { ok: true }
          : { ok: false, message: "VS Code did not save the restored native text document." };
      } finally { nativeRestoreGroups.delete(key); }
    },
    saveEditor: async (uri) => await vscode.workspace.save(uri),
    markContentChanged: (document) => changes.fire({ document }),
    scheduleAfterCustomDocumentOpen: (callback) => { setTimeout(callback, 0); },
    reportError: (message) => { void vscode.window.showErrorMessage(message); },
    autoSaveMode: (uri) => {
      const mode = vscode.workspace.getConfiguration("files", uri).get<string>("autoSave");
      return mode === "afterDelay" || mode === "onFocusChange" || mode === "onWindowChange" ? mode : "off";
    },
    autoSaveDelayMs: (uri) => {
      const files = vscode.workspace.getConfiguration("files", uri);
      return files.get<string>("autoSave") === "afterDelay" ? files.get<number>("autoSaveDelay", 1000) : null;
    },
    // History retention is user-only (ADR 0022 D6.3): the user's value, never a workspace's.
    historyPolicy: (folder) => historyPolicyFrom((id) => {
      const inspected = vscode.workspace.getConfiguration("rpgToolkit", folder.uri).inspect<number>(id);
      return inspected?.globalValue ?? inspected?.defaultValue;
    }),
    uriFor: (folder, path) => vscode.Uri.joinPath(folder.uri, ...path.split("/")),
    // `vscode.open` opens the file in the editor registered for it (a board opens in the board editor, by default).
    openEditor: async (uri) => { await vscode.commands.executeCommand("vscode.open", uri); },
    boardPreferences: (folder) => {
      const settings = vscode.workspace.getConfiguration("rpgToolkit", folder.uri);
      return readEditorPreferences((entry) => entry.projectLayer ? settings.get(entry.id) : settings.inspect(entry.id)?.globalValue);
    },
    watchBoardPreferences: (_folder, listener) => vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("rpgToolkit.board")) listener();
    }),
    quickPick: async (items, placeholder) => (await vscode.window.showQuickPick(items.map((item) => ({ label: item.label, id: item.id, ...(item.description === undefined ? {} : { description: item.description }) })), { placeHolder: placeholder, ignoreFocusOut: true }))?.id,
  };
  const core = createGameEditorProvider(port, (event: GameEditEvent<vscode.Uri>) => {
    generation += 1;
    changes.fire(event);
  });
  const curationPortForOwner = (folder: vscode.WorkspaceFolder, owner: CurationOwner) => {
    const projectId = folder.uri.toString();
    const canonical = core.workspaceFor({ uri: folder.uri, key: projectId });
    return createVscodeTilesetCurationPort({
      fs: canonical.fs,
      projectId,
      workspace: canonical.workspace,
      owner,
      resolveOwner: (path) => resolveVscodeCurationOwner(canonical.fs, projectId, path),
      isCurrent: () => vscode.workspace.workspaceFolders?.some(({ uri }) => uri.toString() === projectId) === true,
      externalDocuments: () => vscodeCurationExternalDocuments(folder, savingTextDocuments),
    });
  };
  registerAnimationCommands(context, () => generation, (folder, owner, request) => {
    openVscodeTilesetCurationPanel(context, html, curationPortForOwner(folder, owner), request);
  });
  const boardInspector = registerBoardInspector(context, (webview) => html(webview, context, "board-shelf"));
  context.subscriptions.push(vscode.commands.registerCommand("tkr.showBoardInspector", () => vscode.commands.executeCommand(`${BOARD_INSPECTOR_VIEW}.focus`)));
  // Export asks the live settings document, if open, to hand over accepted edits without applying its draft.
  // An unconfirmed hand-off refuses export, but a held settings draft does not change Save or Save As.
  const settleLiveMain = async (uri: vscode.Uri): Promise<string | null> => {
    const live = core.openDocument(uri);
    if (live === undefined) return null;
    const refusal = await live.settleViews("package-preflight");
    if (refusal !== null) return refusal;
    const snapshot = live.model.getSnapshot();
    if (snapshot.conflict !== null) return "the selected main document has an unresolved save conflict";
    if (snapshot.dirty) return "the selected main document still has unsaved changes; save it before exporting";
    return null;
  };
  registerPackageGameCommand(context, settleLiveMain);
  registerGameSetupCommand(context, settleLiveMain);
  registerImportBoardAsScene(context, core, hasDirtyTextDocument);
  registerBoardUpgradeCommands(context, core, hasDirtyTextDocument, {
    vscode,
    activeEditorUri: () => vscode.window.activeTextEditor?.document.uri ?? activeCustomEditorUri(),
    fileSystem: createVscodeFileSystem,
    dialogs: createVscodeDialogs,
  });
  context.subscriptions.push(vscode.commands.registerCommand("tkr.returnFromBoard", async () => {
    const uri = vscode.window.activeTextEditor?.document.uri ?? activeCustomEditorUri();
    if (uri === undefined) {
      await vscode.window.showInformationMessage("Open a linked program or board in the editor before returning to its origin.");
      return;
    }
    const outcome = await core.returnFromLinkedVisit(uri);
    if (!outcome.ok) await vscode.window.showInformationMessage(outcome.message);
    else if (outcome.message !== null) await vscode.window.showInformationMessage(outcome.message);
  }));
  // Pre-save recovery capture for a project document, shared by VS Code's save participant and the artwork editor's
  // own Save button. Returns null when the document is not a dirty project document, so nothing needs capturing.
  const nativeSaveCapture = (document: vscode.TextDocument, reason: "auto" | "manual"): { readonly path: string; readonly run: Promise<void> } | null => {
    if (!document.isDirty) return null;
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (folder === undefined) return null;
    const root = folder.uri.path.replace(/\/$/, "");
    if (!document.uri.path.startsWith(`${root}/`)) return null;
    const path = document.uri.path.slice(root.length + 1);
    if (kindForPath(path) === null) return null;
    const key = document.uri.toString();
    const groupId = nativeRestoreGroups.get(key) ?? null;
    const run = (async () => {
      const { fs, workspace } = core.workspaceFor({ uri: folder.uri, key: folder.uri.toString() });
      const statProject = async (targetPath: string): Promise<"file" | "directory" | "link" | null> => {
        const result = await fs.statProject(folder.uri.toString(), targetPath);
        if (result.ok) return result.value.kind;
        if (result.error.code === "not-found") return null;
        throw new Error(result.error.message);
      };
      if (kindForPath(path)?.id === "artwork-source") await assertArtworkPathHasNoLinks(path, statProject);
      if (groupId === null) {
        const previous = await fs.readProject(folder.uri.toString(), path);
        if (previous.ok) {
          await workspace.history.keep(path, previous.value, "checkpoint");
          if (kindForPath(path)?.id === "artwork-source") {
            await createArtworkSourceRevisionCheckpoint(path, previous.value, `Previous saved artwork source revision: ${path} (${new Date().toISOString()})`, {
              statProject,
              readProject: async (targetPath) => {
                const target = await fs.readProject(folder.uri.toString(), targetPath);
                if (target.ok) return target.value;
                if (target.error.code === "not-found") return null;
                throw new Error(target.error.message);
              },
              createNamedCheckpoint: async (name, targets) => {
                const checkpoint = await workspace.checkpoints.createNamedCheckpoint(name, targets);
                if (!checkpoint.ok) throw new Error(checkpoint.error.message);
              },
            });
          }
        } else if (previous.error.code !== "not-found") throw new Error(previous.error.message);
      }
      nativeSavePrepared.add(key);
      nativeSaveFailures.delete(key);
      nativeSaveReasons.set(key, reason);
    })();
    return { path, run };
  };
  const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);
  // VS Code cannot veto a native save from a save participant: a rejected waitUntil is logged and the save still runs,
  // and a participant that fails more than three times is ignored for the rest of the session (ADR 0022, #2896).
  // So the participant never rejects and never claims the save was cancelled.
  context.subscriptions.push(vscode.workspace.onWillSaveTextDocument((event) => {
    const document = event.document;
    const key = document.uri.toString();
    // The artwork editor's Save button already captured this save before asking VS Code to write it.
    if (nativeSavePrepared.has(key)) return;
    const capture = nativeSaveCapture(document, event.reason === vscode.TextDocumentSaveReason.Manual ? "manual" : "auto");
    if (capture === null) return;
    event.waitUntil(capture.run.catch((error: unknown) => {
      const message = `Could not keep the previous version of ${capture.path} in recovery history before saving: ${errorText(error)}. VS Code may still save this document.`;
      nativeSaveFailures.set(key, message);
      void vscode.window.showErrorMessage(message);
    }));
  }));
  // The artwork editor's Save button owns its save request, so it can refuse to save when the required checkpoint fails.
  const artworkSaveGate = {
    prepare: async (document: vscode.TextDocument): Promise<string | null> => {
      const capture = nativeSaveCapture(document, "manual");
      if (capture === null) return null;
      try {
        await capture.run;
        return null;
      } catch (error) {
        const message = `Could not keep the previous version of ${capture.path} in recovery history before saving: ${errorText(error)}. The save was cancelled; resolve the recovery problem and try again.`;
        void vscode.window.showErrorMessage(message);
        return message;
      }
    },
    // A prepared save that VS Code did not perform must not let a later save skip its own capture.
    abandon: (document: vscode.TextDocument): void => {
      const key = document.uri.toString();
      nativeSavePrepared.delete(key);
      nativeSaveReasons.delete(key);
    },
  };
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument(async (document) => {
    const folder = vscode.workspace.getWorkspaceFolder(document.uri);
    if (folder === undefined) return;
    const root = folder.uri.path.replace(/\/$/, "");
    if (!document.uri.path.startsWith(`${root}/`)) return;
    const path = document.uri.path.slice(root.length + 1);
    if (kindForPath(path) === null) return;
    const key = document.uri.toString();
    const prepared = nativeSavePrepared.delete(key);
    const failedBeforeSave = nativeSaveFailures.get(key);
    nativeSaveFailures.delete(key);
    const reason = nativeSaveReasons.get(key) ?? "manual";
    nativeSaveReasons.delete(key);
    const groupId = nativeRestoreGroups.get(key) ?? null;
    if (!prepared && groupId === null && failedBeforeSave === undefined) {
      await vscode.window.showWarningMessage(`${path} was saved without a pre-save recovery capture; its previous bytes may be unavailable.`);
    }
    const { fs, workspace } = core.workspaceFor({ uri: folder.uri, key: folder.uri.toString() });
    const saved = await fs.readProject(folder.uri.toString(), path);
    if (!saved.ok) {
      await vscode.window.showWarningMessage(`${path} was saved, but its bytes could not be read into recovery history: ${saved.error.message}`);
      return;
    }
    try {
      const recorded = await workspace.history.recordSave(path, saved.value, reason, groupId);
      if (recorded.outcome === "uncovered") await vscode.window.showWarningMessage(`${path} was saved, but it is not covered by recovery history (${recorded.reason}).`);
    } catch (error) {
      await vscode.window.showWarningMessage(`${path} was saved, but its recovery history could not be recorded: ${error instanceof Error ? error.message : String(error)}`);
    }
  }));
  registerNewBoard(context, () => generation, (uri) => core.workspaceFor({ uri, key: uri.toString() }).workspace);
  registerScriptWorkflowCommands(context, () => generation, (uri) => core.workspaceFor({ uri, key: uri.toString() }).workspace);
  // The History command (#2833): the shared workspace does the work; VS Code only picks and reports.
  context.subscriptions.push(vscode.commands.registerCommand("tkr.history", async () => {
    const activeTextEditorUri = vscode.window.activeTextEditor?.document.uri;
    const activeCustomUri = activeCustomEditorUri();
    const activeHistoryOrigin = activeHistoryPreviewPanel === undefined ? undefined : historyPreviewOrigins.get(activeHistoryPreviewPanel);
    const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
    const activeTabUri = activeTab?.input instanceof vscode.TabInputCustom ? activeTab.input.uri : undefined;
    console.error("[history-preview-trace] command-context", {
      textEditorUri: activeTextEditorUri?.toString() ?? null,
      customEditorUri: activeCustomUri?.toString() ?? null,
      activeTabLabel: activeTab?.label ?? null,
      activeTabUri: activeTabUri?.toString() ?? null,
      historyOrigin: activeHistoryOrigin?.toString() ?? null,
    });
    const candidate = activeTextEditorUri
      ?? activeCustomUri
      ?? activeHistoryOrigin;
    const folder = candidate === undefined ? (vscode.workspace.workspaceFolders ?? [])[0] : vscode.workspace.getWorkspaceFolder(candidate);
    if (folder === undefined) {
      await vscode.window.showErrorMessage("Open a project folder first: history is kept in the project's .tkr-history folder.");
      return;
    }
    const { workspace } = core.workspaceFor({ uri: folder.uri, key: folder.uri.toString() });
    const active = candidate === undefined ? null : candidate.path.slice(folder.uri.path.replace(/\/$/, "").length + 1);
    await runHistoryCommand(workspace, active, {
      pick: async (items, placeholder) => (await vscode.window.showQuickPick(items.map((item) => ({ label: item.label, description: item.description, id: item.id })), { placeHolder: placeholder, ignoreFocusOut: true }))?.id,
      tell: async (message) => { await vscode.window.showInformationMessage(message); },
      openCuration: async (request, owner) => {
        openVscodeTilesetCurationPanel(context, html, curationPortForOwner(folder, owner), request);
      },
      showPreview: async (path, bytes, description) => {
        const preview = workspace.openHistoryPreview(path, bytes, description);
        if (!preview.ok) {
          await vscode.window.showWarningMessage(preview.message);
          return false;
        }
        const panel = vscode.window.createWebviewPanel("tkr.historyPreview", `History preview: ${path}`, vscode.ViewColumn.Beside, {
          enableScripts: true,
          localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist")],
        });
        const origin = candidate ?? vscode.Uri.joinPath(folder.uri, ...path.split("/"));
        console.error("[history-preview-trace] source-identity", {
          workspaceRoot: folder.uri.toString(),
          origin: origin.toString(),
          path,
          projectId: preview.document.identity.projectId,
          documentPath: preview.document.identity.path,
        });
        trackHistoryPreview(panel, origin);
        const browserSession = createBrowserSession();
        const readOnlyFs = createVscodeFileSystem(folder.uri);
        const projectId = preview.document.identity.projectId;
        const previewLayout = await owningProjectLayout(readOnlyFs, projectId, path);
        const previewRoot = boardPreviewRootForLayout(previewLayout);
        const readOnlyPreview = {
          model: preview.document,
          path,
          browserSession,
          browserList: (relativePath: string) => readOnlyFs.list(relativePath),
          browserRead: (relativePath: string) => readOnlyFs.read(relativePath),
          readProject: (relativePath: string) => readOnlyFs.readProject(projectId, relativePath),
          preview: async (request?: BoardPreviewRequest) => {
            if (preview.document.kind === "board") {
              const started = Date.now();
              console.error("[history-preview-trace] composer-enter", { path, projectId });
              const picture = await previewBoard(readOnlyFs, projectId, preview.document.serialize(), { ...request, root: previewRoot });
              console.error("[history-preview-trace] composer-resolved", { path, projectId, ok: picture.ok, elapsedMs: Date.now() - started, ...(picture.ok ? { width: picture.width, height: picture.height } : {}) });
              return picture.ok ? { ok: true as const, width: picture.width, height: picture.height, rgba: picture.rgba, warnings: picture.warnings, objectBounds: picture.objectBounds } : picture;
            }
            if (preview.document.kind === "tile-bitmap") return previewTileBitmap(readOnlyFs, projectId, preview.document.serialize(), preview.document.identity.path);
            return { ok: false as const, message: `A ${preview.document.kind} history version has no picture.` };
          },
        };
        const listener = panel.webview.onDidReceiveMessage((message: unknown) => {
          const request = typeof message === "object" && message !== null ? message as { readonly type?: unknown; readonly requestId?: unknown } : {};
          console.error("[history-preview-trace] host-receive", {
            type: typeof request.type === "string" ? request.type : "invalid",
            requestId: typeof request.requestId === "string" ? request.requestId : null,
          });
          void handleHistoryPreviewRequest(readOnlyPreview, message, (reply) => panel.webview.postMessage(reply));
        });
        panel.onDidDispose(() => listener.dispose());
        panel.webview.html = html(panel.webview, context);
        return true;
      },
    });
  }));
  const provider: vscode.CustomEditorProvider<GameDocument<vscode.Uri>> = {
    onDidChangeCustomDocument: changes.event,
    openCustomDocument: (uri, openContext) => core.openCustomDocument(uri, openContext.backupId),
    saveCustomDocument: (document) => core.saveCustomDocument(document),
    saveCustomDocumentAs: (document, destination) => core.saveCustomDocumentAs(document, destination),
    revertCustomDocument: (document) => core.revertCustomDocument(document),
    backupCustomDocument: (document, backupContext) => core.backupCustomDocument(document, backupContext.destination),
    resolveCustomEditor: async (document, panel) => {
      panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist")] };
      core.resolveCustomEditor(document, {
        postMessage: (message) => panel.webview.postMessage(message),
        onDidReceiveMessage: (listener) => panel.webview.onDidReceiveMessage(listener),
        onDidDispose: (listener) => panel.onDidDispose(listener),
      });
      const activation = panel.onDidChangeViewState(({ webviewPanel }) => {
        if (webviewPanel.active) void webviewPanel.webview.postMessage({ type: "activate" });
      });
      panel.onDidDispose(() => activation.dispose());
      const board = document.model.kind === "board";
      if (board) boardInspector.attach(document, panel);
      panel.webview.html = html(panel.webview, context, board ? "board-canvas" : "");
    },
  };
  // Keep custom-editor pages alive while their tabs are hidden. Accepted view-side edits can still be queued behind
  // an acknowledgement; the extension host's Save All, backup and revert requests must reach that live queue.
  for (const viewType of VIEW_TYPES) {
    const viewTypeProvider = {
      ...provider,
      onDidChangeCustomDocument: eventsForDocumentKind(changes.event, DOCUMENT_KINDS_BY_VIEW_TYPE[viewType]),
    };
    context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, viewTypeProvider, { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }));
  }
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(
    "tkr.nativeClip",
    createNativeClipTextEditorProvider(context, html, vscodeCapabilities(vscode.env.uiKind === vscode.UIKind.Desktop)),
    { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true },
  ));
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(
    NATIVE_ARTWORK_SOURCE_VIEW_TYPE,
    createNativeArtworkSourceTextEditorProvider(
      context,
      html,
      vscodeCapabilities(vscode.env.uiKind === vscode.UIKind.Desktop),
      artworkSaveGate,
      (folder) => core.workspaceFor({ uri: folder.uri, key: folder.uri.toString() }).workspace.checkpoints,
      (folder, mainPath) => core.browserSessionFor({ uri: folder.uri, key: folder.uri.toString() }, mainPath),
    ),
    { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true },
  ));
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(
    "tkr.nativeGeometry",
    createNativeGeometryTextEditorProvider(context, html, vscodeCapabilities(vscode.env.uiKind === vscode.UIKind.Desktop)),
    { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true },
  ));
  context.subscriptions.push(vscode.window.registerCustomEditorProvider(
    "tkr.nativeScene",
    createNativeTerrainTextEditorProvider(
      context,
      terrainHtml,
      (folder) => core.workspaceFor({ uri: folder.uri, key: folder.uri.toString() }).workspace.history,
      runForProject,
      (folder, mainPath) => core.browserSessionFor({ uri: folder.uri, key: folder.uri.toString() }, mainPath),
      curationPortForOwner,
    ),
    { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true },
  ));
  return () => generation;
}

/** The new-board command (T-20): the questions are VS Code's own input boxes and pick lists, one after another. */
export function registerNewBoard(context: vscode.ExtensionContext, generation: () => number, workspaceFor: (uri: vscode.Uri) => DocumentWorkspace): void {
  const ui: NewBoardUi = {
    input: (question) => Promise.resolve(vscode.window.showInputBox({
      title: question.title,
      prompt: question.prompt,
      value: question.value,
      ignoreFocusOut: true,
      validateInput: (value) => question.validate(value) ?? undefined,
    })),
    pick: async (question) => (await vscode.window.showQuickPick(
      question.items.map((item) => ({ label: item.label, id: item.id, ...(item.description === undefined ? {} : { description: item.description }) })),
      { title: question.title, ignoreFocusOut: true },
    ))?.id,
  };
  context.subscriptions.push(vscode.commands.registerCommand("tkr.newBoard", async () => {
    const folders = vscode.workspace.workspaceFolders ?? [];
    if (folders.length === 0) {
      await vscode.window.showErrorMessage("Open a project folder first: a new board is made in the project's Boards folder.");
      return;
    }
    // One workspace folder is one project (ADR 0022 D1.1); a multi-root workspace asks which.
    const folder = folders.length === 1 ? folders[0]! : await pickFolder(folders);
    if (folder === undefined) return;
    const services = createVscodeServices(folder.uri, context, generation);
    const workspace = workspaceFor(folder.uri);
    const outcome = await runNewBoard({
      fs: services.fs,
      layout: { projectFolder: "" },
      settings: services.settings,
      ui,
      projectId: folder.uri.toString(),
      history: createWizardHistory(workspace.checkpoints),
    });
    if (!outcome.ok) {
      if (outcome.reason === "refused") await vscode.window.showErrorMessage(outcome.message);
      return;
    }
    if (outcome.warning !== null) void vscode.window.showWarningMessage(outcome.warning);
    await vscode.commands.executeCommand("vscode.open", vscode.Uri.joinPath(folder.uri, ...outcome.path.split("/")));
  }));
}

async function pickFolder(folders: readonly vscode.WorkspaceFolder[]): Promise<vscode.WorkspaceFolder | undefined> {
  const chosen = await vscode.window.showQuickPick(folders.map((folder) => ({ label: folder.name, folder })), { title: "New board: project", ignoreFocusOut: true });
  return chosen?.folder;
}

/** The main file a new project asked to open before VS Code restarted its extension host into the new folder. */
const PENDING_OPEN = "tkr.pendingOpenAfterNewProject";
interface PendingOpen {
  readonly folder: string;
  readonly main: string;
}

/**
 * The new-project command (T-04): the questions are VS Code's own input boxes and pick lists, then the folder dialog. The
 * created folder is opened as a workspace folder (the custom editors work on files inside one) and its main file in the
 * editor. Opening a folder into an empty window, or converting a single-folder window into a workspace, restarts the
 * extension host; those cases leave the main file to be opened by the next activation.
 */
export function registerNewProject(context: vscode.ExtensionContext): void {
  const ui: NewProjectUi = {
    input: (question) => Promise.resolve(vscode.window.showInputBox({
      title: question.title,
      prompt: question.prompt,
      value: question.value,
      ignoreFocusOut: true,
      validateInput: (value) => question.validate(value) ?? undefined,
    })),
    pickMany: async (question) => {
      const rows = question.items.map((item) => ({ label: item.label, description: item.description, detail: item.detail, id: item.id, picked: false }));
      return (await vscode.window.showQuickPick(rows, { title: question.title, canPickMany: true, ignoreFocusOut: true }))?.map((row) => row.id);
    },
  };
  context.subscriptions.push(vscode.commands.registerCommand("tkr.newProject", async () => {
    const outcome = await runNewProject<vscode.Uri>({
      ui,
      chooseDestination: async () => {
        const chosen = await vscode.window.showOpenDialog({
          canSelectFiles: false,
          canSelectFolders: true,
          canSelectMany: false,
          title: "New project: choose the destination folder",
          openLabel: "Create project here",
        });
        const selected = chosen?.[0];
        const uri = selected === undefined ? undefined : vscode.Uri.joinPath(selected, ".");
        if (uri === undefined) return undefined;
        const storage = createVscodeFileSystem(uri);
        return { handle: uri, storage, history: createProjectWizardHistory(storage, uri.toString()) };
      },
    });
    if (!outcome.ok) {
      if (outcome.reason === "refused") await vscode.window.showErrorMessage(outcome.message);
      return;
    }
    await openCreatedProject(context, outcome.handle, outcome.mainPath);
  }));
  resumePendingOpen(context);
}

async function openCreatedProject(context: vscode.ExtensionContext, destination: vscode.Uri, mainPath: string): Promise<void> {
  const main = vscode.Uri.joinPath(destination, ...mainPath.split("/"));
  const folders = vscode.workspace.workspaceFolders ?? [];
  if (folders.some((folder) => folder.uri.toString() === destination.toString())) {
    await vscode.commands.executeCommand("vscode.open", main);
    return;
  }
  const pending: PendingOpen = { folder: destination.toString(), main: main.toString() };
  await context.globalState.update(PENDING_OPEN, pending);
  if (folders.length === 0) {
    try {
      await vscode.commands.executeCommand("vscode.openFolder", destination);
    } catch (error) {
      await context.globalState.update(PENDING_OPEN, undefined);
      throw error;
    }
    return;
  }
  // A folder-window conversion can emit a folder event before it restarts: only the next host may consume the request.
  const restarting = folders.length === 1 && vscode.workspace.workspaceFile === undefined;
  let listener: vscode.Disposable | undefined;
  const added = restarting ? undefined : new Promise<void>((resolve) => {
    listener = vscode.workspace.onDidChangeWorkspaceFolders(() => {
      if (!(vscode.workspace.workspaceFolders ?? []).some((folder) => folder.uri.toString() === pending.folder)) return;
      listener?.dispose();
      resolve();
    });
    context.subscriptions.push(listener);
  });
  if (!vscode.workspace.updateWorkspaceFolders(folders.length, 0, { uri: destination })) {
    listener?.dispose();
    await context.globalState.update(PENDING_OPEN, undefined);
    await vscode.window.showErrorMessage(`The project was created in ${destination.fsPath}, but VS Code could not add it to the workspace. Open the folder to edit it.`);
    return;
  }
  if (added === undefined) return;
  await added;
  await context.globalState.update(PENDING_OPEN, undefined);
  await vscode.commands.executeCommand("vscode.open", main);
}

/** Open the main file a new project asked for before the extension host restarted, once, and only if its folder is what opened. */
function resumePendingOpen(context: vscode.ExtensionContext): void {
  const pending = context.globalState.get<PendingOpen>(PENDING_OPEN);
  if (pending === undefined) return;
  if (!(vscode.workspace.workspaceFolders ?? []).some((folder) => folder.uri.toString() === pending.folder)) return;
  void context.globalState.update(PENDING_OPEN, undefined);
  void vscode.commands.executeCommand("vscode.open", vscode.Uri.parse(pending.main));
}
