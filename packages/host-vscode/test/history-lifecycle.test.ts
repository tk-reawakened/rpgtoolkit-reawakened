// The provider's own lifecycles carry the history sink (#2836): a recovered save and a Save As over an existing destination
// both keep the version they replace, read back through the destination's timeline.
import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createEmptyMainFile, writeMainFile } from "@tk-reawakened/editor-model/testing";
import { asMainDocument, createDocumentWorkspace, kindById } from "@tk-reawakened/editor-model";
import { platformError } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { recoverMainDocument, resolveRecoveryConflict } from "@tk-reawakened/host-vscode/testing";
import { createGameEditorProvider, RecoveryCleanupPendingError, type GameDocument, type GameEditEvent, type GameEditorPort, type GameEditorProvider, type UriLike } from "../src/custom-editor.ts";
import { registerBoardUpgradeCommands } from "../src/board-upgrade-commands.ts";
import { createVscodeTilesetCurationPort } from "../src/tileset-curation-host.ts";
import { decodeBackup, encodeBackup, encodeRecoveryRetirementIdentity } from "../src/document-backup.ts";
import type { BridgeMessage } from "../src/document-bridge.ts";
function asV5Backup(current: Uint8Array): Uint8Array {
  const currentMagic = new TextEncoder().encode("TKR-DOCUMENT-BACKUP-7\n");
  const previousMagic = new TextEncoder().encode("TKR-DOCUMENT-BACKUP-5\n");
  ok(currentMagic.every((byte, index) => current[index] === byte));
  const headerOffset = currentMagic.byteLength + 4;
  const currentHeaderLength = new DataView(current.buffer, current.byteOffset + currentMagic.byteLength, 4).getUint32(0, true);
  const metadata = JSON.parse(new TextDecoder().decode(current.subarray(headerOffset, headerOffset + currentHeaderLength))) as Record<string, unknown>;
  delete metadata.historyId;
  delete metadata.owner;
  const header = new TextEncoder().encode(JSON.stringify(metadata));
  const payload = current.subarray(headerOffset + currentHeaderLength);
  const v5 = new Uint8Array(previousMagic.byteLength + 4 + header.byteLength + payload.byteLength);
  v5.set(previousMagic);
  new DataView(v5.buffer).setUint32(previousMagic.byteLength, header.byteLength, true);
  v5.set(header, previousMagic.byteLength + 4);
  v5.set(payload, previousMagic.byteLength + 4 + header.byteLength);
  return v5;
}

const boardExample = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor4.brd", import.meta.url)));

const PATH = "Main/example.gam";
const DEST = "Main/copy.gam";
const example = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/main/main_minor9.gam", import.meta.url)));
type BoardTestUri = UriLike & { readonly scheme: string; readonly authority: string; toString(): string };

function boardUpgradeHarness(files: Record<string, Uint8Array>, destination: string, boardPick?: string) {
  const host = createMemoryPlatformServices({ files });
  host.answerQuestions("preview");
  host.answerSavePaths(destination);
  const makeUri = (path: string): BoardTestUri => ({
    path,
    scheme: "file",
    authority: "",
    toString: () => path === "/project" ? "memory-project" : `memory-project${path.slice("/project".length)}`,
  });
  const root = makeUri("/project");
  const folder = { uri: root, name: "project", index: 0 };
  const registered = new Map<string, (...args: unknown[]) => unknown>();
  const errors: string[] = [];
  const openedWith: { readonly uri: BoardTestUri; readonly viewType: string }[] = [];
  let provider!: GameEditorProvider<BoardTestUri>;
  let workbenchSaves = 0;
  const api = {
    workspace: {
      workspaceFolders: [folder],
      getWorkspaceFolder: (uri: BoardTestUri) => uri.path.startsWith(`${root.path}/`) ? folder : undefined,
      fs: {
        readDirectory: async (uri: BoardTestUri) => {
          const path = uri.path === root.path ? "" : uri.path.slice(root.path.length + 1);
          const listed = await host.fs.listProject("memory-project", path);
          if (!listed.ok) throw new Error(listed.error.message);
          return listed.value.map(({ name, kind }) => [name, kind === "directory" ? 2 : kind === "link" ? 64 : 1] as [string, number]);
        },
      },
    },
    window: {
      activeTextEditor: undefined,
      showErrorMessage: async (message: string) => { errors.push(message); },
      showInformationMessage: async () => undefined,
      showQuickPick: async <T extends { readonly label: string }>(items: readonly T[]) => items.find(({ label }) => label === boardPick),
    },
    commands: {
      registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
        registered.set(id, handler);
        return { dispose: () => { registered.delete(id); } };
      },
      executeCommand: async (id: string, ...args: unknown[]) => {
        if (id === "vscode.openWith") {
          const uri = args[0] as BoardTestUri;
          const viewType = args[1] as string;
          openedWith.push({ uri, viewType });
          await provider.openCustomDocument(uri, undefined);
          return undefined;
        }
        const command = registered.get(id);
        if (command === undefined) throw new Error(`Unregistered command: ${id}`);
        return command(...args);
      },
    },
    Uri: {
      joinPath: (base: BoardTestUri, ...segments: string[]) =>
        makeUri(`${base.path.replace(/\/$/, "")}/${segments.join("/")}`),
    },
    FileType: { File: 1, Directory: 2, SymbolicLink: 64 },
  };
  const events: GameEditEvent<BoardTestUri>[] = [];
  const port: GameEditorPort<BoardTestUri> = {
    capabilities: host.capabilities,
    folderOf: () => ({ uri: root, key: "memory-project" }),
    fileSystem: () => host.fs,
    dialogs: () => host.dialogs,
    readBackup: async () => new Uint8Array(),
    writeBackup: async (_target, bytes) => String(bytes.byteLength),
    deleteBackup: async () => undefined,
    saveEditor: async (target) => {
      const document = provider.openDocument(target);
      if (document === undefined) return undefined;
      workbenchSaves += 1;
      await provider.saveCustomDocument(document);
      return target;
    },
    uriFor: (_folder, path) => makeUri(`/project/${path}`),
    openEditor: async () => undefined,
    quickPick: async () => undefined,
    runBoardUpgrade: async (uri, operation) => {
      const id = operation === "stacked-to-rotated" ? "tkr.upgradeBoardStackedToRotated"
        : operation === "tile-to-pixel" ? "tkr.upgradeBoardTileToPixel" : "tkr.upgradePreVectorBoard";
      await api.commands.executeCommand(id, uri);
    },
  };
  provider = createGameEditorProvider(port, (event) => { events.push(event); });
  const context = { subscriptions: [] };
  registerBoardUpgradeCommands(context as never, provider, () => false, {
    vscode: api as never,
    activeEditorUri: () => undefined,
    fileSystem: () => host.fs,
    dialogs: () => host.dialogs,
  });
  return {
    host, provider, root, folder, makeUri, events, errors, openedWith,
    executeCommand: (id: string, ...args: unknown[]) => api.commands.executeCommand(id, ...args),
    get workbenchSaves() { return workbenchSaves; },
  };
}

test("a recovered document saved over the disk version keeps the version it replaced (#2836)", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: example } });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const identity = { key: `${PATH}`, projectId: "memory-project", path: PATH };
  const backup = (await (async () => {
    const opened = await workspace.open(PATH);
    ok(opened.ok);
    const applied = opened.document.apply({ type: "set-game-title", title: "Recovered work" });
    ok(applied.ok);
    return opened.document.serialize();
  })());
  workspace.release(workspace.documents()[0]!);
  const recovered = await recoverMainDocument(workspace.storage, identity as never, backup);
  ok(recovered.ok, recovered.ok ? "" : JSON.stringify(recovered.error));
  ok((await resolveRecoveryConflict(recovered.document, "keep-local")).ok);
  const saved = await recovered.document.save();
  ok(saved.ok, saved.ok ? "" : saved.failure.message);
  const entries = await workspace.history.documentTimeline(PATH);
  ok(entries.some((entry) => entry.reason === "before-conflict-resolution"), `the replaced disk version is kept; timeline: ${entries.map((entry) => entry.reason).join(", ")}`);
  workspace.dispose();
});

test("Save As over an existing destination keeps that destination's previous bytes (#2836)", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: example, [DEST]: example } });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  ok(opened.document.apply({ type: "set-game-title", title: "Copy with a new title" }).ok);
  const copiedBytes = opened.document.serialize();
  const before = host.bytesOf(DEST)!;
  const copied = await opened.document.saveAs(workspace.storage, { key: DEST, projectId: "memory-project", path: DEST } as never);
  ok(copied.ok, copied.ok ? "" : copied.failure.message);
  const entries = await workspace.history.documentTimeline(DEST);
  ok(entries.length > 0, "the destination has history");
  const kept = await Promise.all(entries.map(async (entry) => (await workspace.history.preview(entry.id))!.bytes));
  ok(kept.some((bytes) => Buffer.compare(Buffer.from(bytes), Buffer.from(before)) === 0), "the destination's previous bytes are in its history");
  ok(kept.some((bytes) => Buffer.compare(Buffer.from(bytes), Buffer.from(host.bytesOf(DEST)!)) === 0), "and so is the copy that replaced them");
  deepEqual(host.bytesOf(DEST), copiedBytes);
  deepEqual(entries.map((entry) => entry.reason).sort(), ["checkpoint", "manual"].sort());
  workspace.dispose();
});
test("History restores an open custom editor through VS Code's edit and workbench save lifecycle", async () => {
  type TestUri = UriLike & { toString(): string };
  const root: TestUri = { path: "/project", toString: () => "memory-project" };
  const folder = { uri: root, key: "memory-project" };
  const uri: TestUri = { path: `/project/${PATH}`, toString: () => `memory-project/${PATH}` };
  const host = createMemoryPlatformServices({ files: { [PATH]: example } });
  const events: GameEditEvent<TestUri>[] = [];
  let provider!: GameEditorProvider<TestUri>;
  let document: GameDocument<TestUri> | undefined;
  let workbenchSaves = 0;
  const port: GameEditorPort<TestUri> = {
    capabilities: host.capabilities,
    folderOf: () => folder,
    fileSystem: () => host.fs,
    dialogs: () => host.dialogs,
    readBackup: async () => new Uint8Array(),
    writeBackup: async (_destination, bytes) => String(bytes.byteLength),
    deleteBackup: async () => undefined,
    saveEditor: async (target) => {
      if (document === undefined) return undefined;
      workbenchSaves += 1;
      await provider.saveCustomDocument(document);
      return target;
    },
    uriFor: (_folder, path) => ({ path: `/project/${path}`, toString: () => `memory-project/${path}` }),
    openEditor: async () => undefined,
    quickPick: async () => undefined,
  };
  provider = createGameEditorProvider(port, (event) => { events.push(event); });
  document = await provider.openCustomDocument(uri, undefined);
  const workspace = provider.workspaceFor(folder).workspace;
  const main = asMainDocument(document.model);
  ok(main.apply({ type: "set-game-title", title: "Later save" }).ok);
  const savedWork = document.model.serialize();
  await provider.saveCustomDocument(document);
  const savedVersion = (await workspace.history.documentTimeline(PATH)).find((entry) => entry.reason === "checkpoint")!;
  const report = await workspace.restoreHistoryEntry(savedVersion.id);
  deepEqual(report.files.map((file) => file.result), ["restored"]);
  equal(workbenchSaves, 1, "the restore is saved by the workbench, not a model-side bypass");
  equal(events.length, 1, "the accepted restore is registered as one native undo edit");
  ok(events[0]!.label.length > 0);
  const savedRestore = (await workspace.history.documentTimeline(PATH)).find((entry) => entry.groupId === report.restoreGroupId);
  ok(savedRestore, "the restored save is linked to its before-restore group");
  events[0]!.undo();
  deepEqual(document.model.serialize(), savedWork, "VS Code's undo callback reverses the restore");
  document.dispose();
  workspace.dispose();
});

const curationPath = "Tiles/curation.tst";
const copyPath = "Tiles/curation-copy.tst";
const curationBefore = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail1.tst", import.meta.url)));
const curationAfter = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail2.tst", import.meta.url)));
const curationLater = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail3.tst", import.meta.url)));
const curationLatest = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail4.tst", import.meta.url)));

const journalKey = (projectId: string, uriPath: string, historyId?: string): string =>
  `${projectId}\0${uriPath}${historyId === undefined ? "" : `\0branch:${historyId}`}`;
const cleanupTombstonePrefix = "TKR-REFUSED-REVERT-TOMBSTONE-1\n";
const cleanupTombstone = (projectId: string, uriPath: string): Uint8Array =>
  new TextEncoder().encode(`${cleanupTombstonePrefix}${JSON.stringify({ projectId, resource: uriPath })}`);
const isCleanupTombstone = (bytes: Uint8Array): boolean =>
  new TextDecoder().decode(bytes.subarray(0, cleanupTombstonePrefix.length)) === cleanupTombstonePrefix;
const cleanupTombstoneOwns = (bytes: Uint8Array, projectId: string, uriPath: string): boolean => {
  if (!isCleanupTombstone(bytes)) return false;
  try {
    const owner: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(cleanupTombstonePrefix.length)));
    return typeof owner === "object" && owner !== null && "projectId" in owner && owner.projectId === projectId
      && "resource" in owner && owner.resource === uriPath;
  } catch { return false; }
};
function curationHarness(
  main: Uint8Array,
  scheduleAfterNativeRevert: (callback: () => void) => void = (callback) => callback(),
  refusedRevertBackups = new Map<string, Uint8Array>(),
  additionalFiles: Record<string, Uint8Array> = {},
  projectRoot = "/project",
  projectId = "memory-project",
  retirementMarkers: Uint8Array[] = [],
) {
  const root = { path: projectRoot };
  const folder = { uri: root, key: projectId };
  const uri = (path: string) => ({ path: `${projectRoot}/${path}` });
  const relativeCurationPath = projectRoot === "/project" ? curationPath : curationPath.split("/").at(-1)!;
  const host = createMemoryPlatformServices({ project: { id: projectId, name: projectId }, files: { [PATH]: main, [relativeCurationPath]: curationBefore, ...additionalFiles } });
  const backups = new Map<string, Uint8Array>();
  let backupSequence = 0;
  const recoveryCopies = new Map<string, Uint8Array>();
  const discardedRecoverySnapshots = retirementMarkers;
  const isSnapshotRetired = (bytes: Uint8Array): boolean => {
    const identity = encodeRecoveryRetirementIdentity(bytes);
    return identity !== null && discardedRecoverySnapshots.some((snapshot) => {
      const retired = encodeRecoveryRetirementIdentity(snapshot);
      return retired !== null && identity.byteLength === retired.byteLength
        && identity.every((byte, index) => byte === retired[index]);
    });
  };
  let recoveryCopySequence = 0;
  const recoveryChoices: string[] = [];
  let nextTargetWrite: (() => Promise<void>) | null = null;
  let nextTargetRead: (() => Promise<void>) | null = null;
  let nextJournalWrite: (() => Promise<void>) | null = null;
  let beforeDiscardSnapshot: (() => Promise<void>) | null = null;
  let beforeRecoveryDelete: (() => Promise<void>) | null = null;
  let failRecoveryDeletes = false;
  let failNextRecoveryDelete = false;
  let recoveryDeleteAttempts = 0;
  let failNextJournalWrite = false;
  let failNextTombstoneWrite = false;
  let tombstoneWriteAttempts = 0;
  let failTombstoneWrites = false;
  let failNextLegacyDelete = false;
  let failLegacyDeletes = false;
  let refuse = false;
  let persistRefusedWrite = false;
  let targetWriteAttempts = 0;
  let bypassWorkbenchCallback = false;
  let bypassWorkbenchRevert = false;
  let beforeWorkbenchRevert: (() => void) | null = null;
  let returnBeforeWorkbenchCallback = false;
  const settleTimers: { readonly expire: () => void; active: boolean }[] = [];
  const afterDocumentOpen: (() => void)[] = [];
  const settleTimerWaiters: (() => void)[] = [];
  let workbenchSaves = 0;
  let workbenchReverts = 0;
  let contentChanges = 0;
  let workbenchDirty = false;
  const errors: string[] = [];
  const events: GameEditEvent<UriLike>[] = [];
  let prompts = 0;
  let recoveryPromptCount = 0;
  let provider: GameEditorProvider<UriLike>;
  provider = createGameEditorProvider({
    capabilities: host.capabilities,
    folderOf: () => folder,
    fileSystem: () => ({
      ...host.fs,
      readProject: async (project, path) => {
        if (path === relativeCurationPath && nextTargetRead !== null) {
          const onRead = nextTargetRead;
          nextTargetRead = null;
          await onRead();
        }
        return host.fs.readProject(project, path);
      },
      writeProject: async (project, path, bytes) => {
        if (path === relativeCurationPath) targetWriteAttempts += 1;
        if (path === relativeCurationPath && refuse) {
          refuse = false;
          if (persistRefusedWrite) {
            persistRefusedWrite = false;
            const persisted = await host.fs.writeProject(project, path, bytes);
            if (!persisted.ok) return persisted;
          }
          return platformError("io-error", "simulated target storage failure");
        }
        if (path === relativeCurationPath && nextTargetWrite !== null) {
          const beforeWrite = nextTargetWrite;
          nextTargetWrite = null;
          await beforeWrite();
        }
        return host.fs.writeProject(project, path, bytes);
      },
    }),
    dialogs: () => ({ ...host.dialogs, ask: async () => { prompts += 1; throw new Error("Workbench already confirmed Revert"); } }),
    readBackup: async (id) => backups.get(id)?.slice() ?? new Uint8Array(),
    writeBackup: async (_destination, bytes) => {
      const id = `backup-${++backupSequence}`;
      backups.set(id, bytes.slice());
      return id;
    },
    saveRecoveryAlternative: async (_target, source, bytes) => {
      const copy = uri(`recovery-copy-${source}-${++recoveryCopySequence}.tst`);
      recoveryCopies.set(copy.path, bytes.slice());
      return copy;
    },
    readRefusedRevertBackup: async (target, currentProjectId) => {
      const scopedKey = journalKey(currentProjectId, target.path);
      const scoped = refusedRevertBackups.get(scopedKey);
      if (scoped !== undefined) {
        const tombstone = scoped.byteLength === 0 || isCleanupTombstone(scoped);
        if (!tombstone) return { bytes: scoped.slice(), legacy: false };
        const legacy = refusedRevertBackups.get(target.path);
        if (legacy !== undefined && legacy.byteLength !== 0) {
          if (!cleanupTombstoneOwns(scoped, currentProjectId, target.path)) {
            throw new RecoveryCleanupPendingError("An unowned legacy Revert copy blocks scoped tombstone cleanup.");
          }
          if (failLegacyDeletes || failNextLegacyDelete) {
            failNextLegacyDelete = false;
            throw new RecoveryCleanupPendingError("Legacy Revert cleanup is still pending.");
          }
          refusedRevertBackups.delete(target.path);
        } else if (legacy !== undefined) refusedRevertBackups.delete(target.path);
        refusedRevertBackups.delete(scopedKey);
        return undefined;
      }
      const legacy = refusedRevertBackups.get(target.path);
      return legacy === undefined || legacy.byteLength === 0 ? undefined : { bytes: legacy.slice(), legacy: true };
    },
    readRefusedRevertBackups: async (target, currentProjectId) => {
      const baseKey = journalKey(currentProjectId, target.path);
      const scoped = refusedRevertBackups.get(baseKey);
      let primary: { readonly bytes: Uint8Array; readonly legacy: boolean } | undefined;
      const legacy = refusedRevertBackups.get(target.path);
      if (scoped !== undefined && scoped.byteLength !== 0 && !isCleanupTombstone(scoped)) {
        if (!isSnapshotRetired(scoped)) primary = { bytes: scoped.slice(), legacy: false };
      } else if (scoped !== undefined) {
        if (legacy !== undefined && legacy.byteLength !== 0) {
          if (!cleanupTombstoneOwns(scoped, currentProjectId, target.path)) {
            throw new RecoveryCleanupPendingError("An unowned legacy Revert copy blocks scoped tombstone cleanup.");
          }
          if (failLegacyDeletes || failNextLegacyDelete) {
            failNextLegacyDelete = false;
            throw new RecoveryCleanupPendingError("Legacy Revert cleanup is still pending.");
          }
          refusedRevertBackups.delete(target.path);
        } else if (legacy !== undefined) refusedRevertBackups.delete(target.path);
        refusedRevertBackups.delete(baseKey);
      } else {
        if (legacy !== undefined && legacy.byteLength !== 0 && !isSnapshotRetired(legacy)) primary = { bytes: legacy.slice(), legacy: true };
      }
      const branchPrefix = `${baseKey}\0branch:`;
      const branches = [...refusedRevertBackups.entries()]
        .filter(([key]) => key.startsWith(branchPrefix))
        .sort(([left], [right]) => left.localeCompare(right));
      const copies = primary === undefined ? [] : [primary];
      if (primary !== undefined && !primary.legacy) {
        let legacyJournal = false;
        try { legacyJournal = decodeBackup(primary.bytes).legacyJournal; }
        catch { /* The provider owns malformed backup reporting. */ }
        const legacy = refusedRevertBackups.get(target.path);
        if (legacyJournal && legacy !== undefined && legacy.byteLength > 0 && !isCleanupTombstone(legacy) && !isSnapshotRetired(legacy)) {
          copies.push({ bytes: legacy.slice(), legacy: true });
        }
      }
      for (const [, bytes] of branches) {
        if (bytes.byteLength === 0 || isCleanupTombstone(bytes) || isSnapshotRetired(bytes)) continue;
        copies.push({ bytes: bytes.slice(), legacy: false });
      }
      return copies;
    },
    writeRefusedRevertBackup: async (target, currentProjectId, historyId, bytes, cleanupLegacy) => {
      if (nextJournalWrite !== null) {
        const beforeWrite = nextJournalWrite;
        nextJournalWrite = null;
        await beforeWrite();
      }
      if (bytes.byteLength === 0) tombstoneWriteAttempts += 1;
      if (bytes.byteLength === 0 && (failNextTombstoneWrite || failTombstoneWrites)) {
        failNextTombstoneWrite = false;
        throw new Error("simulated tombstone storage failure");
      }
      if (failNextJournalWrite) {
        failNextJournalWrite = false;
        throw new Error("simulated journal storage failure");
      }
      const branchKey = journalKey(currentProjectId, target.path, historyId);
      refusedRevertBackups.set(branchKey, bytes.slice());
      if (cleanupLegacy) refusedRevertBackups.set(journalKey(currentProjectId, target.path), cleanupTombstone(currentProjectId, target.path));
    },
    deleteRefusedRevertBackup: async (target, currentProjectId, historyId, expectedBytes) => {
      const pause = beforeRecoveryDelete;
      beforeRecoveryDelete = null;
      await pause?.();
      recoveryDeleteAttempts += 1;
      if (failNextRecoveryDelete || failRecoveryDeletes) {
        failNextRecoveryDelete = false;
        throw new Error("simulated recovery branch deletion failure");
      }
      const scopedKey = journalKey(currentProjectId, target.path);
      const key = historyId === null ? scopedKey : journalKey(currentProjectId, target.path, historyId);
      const current = refusedRevertBackups.get(key);
      if (current !== undefined && current.byteLength === expectedBytes.byteLength
        && current.every((byte, index) => byte === expectedBytes[index])) refusedRevertBackups.delete(key);
      if (historyId !== null) {
        const scoped = refusedRevertBackups.get(scopedKey);
        if (scoped !== undefined && scoped.byteLength === expectedBytes.byteLength
          && scoped.every((byte, index) => byte === expectedBytes[index])) {
          let belongsToBranch = false;
          try { belongsToBranch = decodeBackup(scoped).historyId === historyId; }
          catch { /* Keep unrecognized scoped recovery data. */ }
          if (belongsToBranch) refusedRevertBackups.delete(scopedKey);
        }
      }
    },
    discardRefusedRevertBackup: async (_target, _currentProjectId, expectedSnapshot) => {
      const pause = beforeDiscardSnapshot;
      beforeDiscardSnapshot = null;
      await pause?.();
      discardedRecoverySnapshots.push(expectedSnapshot.slice());
    },
    isRefusedRevertSnapshotDiscarded: async (_target, _currentProjectId, backup) => isSnapshotRetired(backup),
    deleteLegacyRefusedRevertBackup: async (target, expectedBytes) => {
      if (failLegacyDeletes || failNextLegacyDelete) {
        failNextLegacyDelete = false;
        throw new Error("simulated legacy journal deletion failure");
      }
      const current = refusedRevertBackups.get(target.path);
      if (current !== undefined && current.byteLength === expectedBytes.byteLength
        && current.every((byte, index) => byte === expectedBytes[index])) refusedRevertBackups.delete(target.path);
    },
    deleteBackup: async (destination) => { backups.delete(destination.path); },
    saveEditor: async (target) => {
      workbenchSaves += 1;
      const document = provider.openDocument(target);
      if (document === undefined) return undefined;
      if (!bypassWorkbenchCallback) await provider.saveCustomDocument(document);
      return target;
    },
    runCustomDocumentRevert: async (target) => {
      workbenchReverts += 1;
      if (bypassWorkbenchRevert) return;
      const before = beforeWorkbenchRevert;
      beforeWorkbenchRevert = null;
      before?.();
      const document = provider.openDocument(target);
      if (document === undefined) return;
      const callback = deliverNativeRevert(document);
      if (returnBeforeWorkbenchCallback) {
        void callback.catch((error: unknown) => { errors.push(error instanceof Error ? error.message : String(error)); });
        return;
      }
      await callback;
    },
    scheduleAfterNativeRevert,
    scheduleAfterCustomDocumentOpen: (callback) => { afterDocumentOpen.push(callback); },
    markContentChanged: () => { contentChanges += 1; workbenchDirty = true; },
    reportError: (message) => { errors.push(message); },
    startSettleTimer: (onExpire) => {
      const timer = { active: true, expire: () => { if (timer.active) { timer.active = false; onExpire(); } } };
      settleTimers.push(timer);
      for (const resolve of settleTimerWaiters.splice(0)) resolve();
      return { cancel: () => { timer.active = false; } };
    },
    uriFor: (_folder, path) => uri(path),
    openEditor: async () => undefined,
    quickPick: async () => { recoveryPromptCount += 1; return recoveryChoices.shift(); },
    createCurationPort: createVscodeTilesetCurationPort,
  }, (event) => { events.push(event); });
  const { workspace } = provider.workspaceFor(folder);
  async function deliverNativeRevert(document: GameDocument<UriLike>): Promise<void> {
    // VS Code resets its dirty marker before it dispatches the provider callback; later content-change events restore it.
    workbenchDirty = false;
    await provider.revertCustomDocument(document);
  }
  async function publishCuration(
    expectedBefore: Uint8Array = curationBefore,
    bytes: Uint8Array = curationAfter,
    checkpointBefore: Uint8Array = expectedBefore,
  ) {
    const authority = {
      reviewId: "workbench", purpose: "initial" as const, restores: null, isCurrent: () => true,
      unchangedPrerequisites: [], validate: async () => null, guard: async () => null, onAccepted: null,
    };
    const prepared = await workspace.checkpoints.prepareCuration(
      [{ path: relativeCurationPath, bytes, expectedBefore, checkpointBefore }],
      { mainPath: PATH, projectFolder: "" }, authority,
    );
    ok(prepared.ok, prepared.ok ? "" : prepared.error.message);
    const publication = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
    ok(publication.ok);
    return publication.value.files[0]!;
  }
  async function failCuration() {
    refuse = true;
    const result = await publishCuration();
    equal(result.status, "failed");
    ok(result.message?.includes("simulated target storage failure"), result.message ?? "");
    ok(workspace.curationPending(relativeCurationPath) !== null);
  }
  return {
    refusedRevertBackups,
    host, provider, workspace, uri, events, publishCuration, failCuration, deliverNativeRevert, errors,
    skipWorkbenchCallback: () => { bypassWorkbenchCallback = true; },
    skipWorkbenchRevertCallback: () => { bypassWorkbenchRevert = true; },
    persistThenRefuseNextWrite: () => { refuse = true; persistRefusedWrite = true; },
    refuseNextWrite: () => { refuse = true; },
    editBeforeWorkbenchRevert: (edit: () => void) => { beforeWorkbenchRevert = edit; },
    pauseNextDiscardSnapshot: (pause: () => Promise<void>) => { beforeDiscardSnapshot = pause; },
    returnBeforeWorkbenchCallback: () => { returnBeforeWorkbenchCallback = true; },
    expireNextSettleTimer: async () => {
      let timer = settleTimers.find((entry) => entry.active);
      while (timer === undefined) {
        await new Promise<void>((resolve) => settleTimerWaiters.push(resolve));
        timer = settleTimers.find((entry) => entry.active);
      }
      timer.expire();
    },
    pauseNextWrite: (beforeWrite: () => Promise<void>) => { nextTargetWrite = beforeWrite; },
    pauseNextRead: (onRead: () => Promise<void>) => { nextTargetRead = onRead; },
    pauseNextJournalWrite: (beforeWrite: () => Promise<void>) => { nextJournalWrite = beforeWrite; },
    failNextJournalWrite: () => { failNextJournalWrite = true; },
    pauseNextRecoveryDelete: (pause: () => Promise<void>) => { beforeRecoveryDelete = pause; },
    failNextRecoveryDelete: () => { failNextRecoveryDelete = true; },
    failNextTombstoneWrite: () => { failNextTombstoneWrite = true; },
    failTombstoneWrites: () => { failTombstoneWrites = true; },
    allowTombstoneWrites: () => { failTombstoneWrites = false; },
    failRecoveryDeletes: () => { failRecoveryDeletes = true; },
    allowRecoveryDeletes: () => { failRecoveryDeletes = false; },
    chooseRecoverySource: (source: string) => { recoveryChoices.push(source); },
    recoveryCopies,
    discardedRecoverySnapshots,
    deleteStoredBackup: (id: string) => { backups.delete(id); },
    failNextLegacyDelete: () => { failNextLegacyDelete = true; },
    failLegacyDeletes: () => { failLegacyDeletes = true; },
    get tombstoneWriteAttempts() { return tombstoneWriteAttempts; },
    allowLegacyDeletes: () => { failLegacyDeletes = false; },
    get recoveryDeleteAttempts() { return recoveryDeleteAttempts; },
    runDocumentOpenNotifications: () => { for (const callback of afterDocumentOpen.splice(0)) callback(); },
    storeBackup: (id: string, bytes: Uint8Array) => { backups.set(id, bytes.slice()); },
    backupBytes: (id: string) => backups.get(id)?.slice(),
    get contentChanges() { return contentChanges; },
    get workbenchSaves() { return workbenchSaves; },
    get workbenchReverts() { return workbenchReverts; },
    get workbenchDirty() { return workbenchDirty; },
    restoreNativeBackupDirty: () => { workbenchDirty = true; },
    resetWorkbenchDirty: () => { workbenchDirty = false; },
    get prompts() { return prompts; },
    get recoveryPromptCount() { return recoveryPromptCount; },
    get targetWriteAttempts() { return targetWriteAttempts; },
  };
}

const rootMainResult = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "" });
ok(rootMainResult.ok);
const rootMain = rootMainResult.value;

test("two provider receivers keep matching local gesture tokens in separate native Undo entries (#4534)", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(PATH), undefined);
  const original = document.model.serialize();
  const makeReceiver = () => {
    let receive!: (message: unknown) => unknown;
    let dispose!: () => void;
    f.provider.resolveCustomEditor(document, {
      onDidReceiveMessage: (listener) => { receive = listener; return { dispose() {} }; },
      onDidDispose: (listener) => { dispose = listener; return { dispose() {} }; },
      postMessage: async () => true,
    });
    return { receive: async (message: unknown) => { await receive(message); }, dispose: () => dispose() };
  };
  const first = makeReceiver();
  const second = makeReceiver();
  await first.receive({ type: "edit", command: { type: "set-game-title", title: "First view" }, requestId: "first", coalesce: "typing" });
  equal(f.events.length, 1);
  const firstBytes = document.model.serialize();
  await second.receive({ type: "edit", command: { type: "set-game-title", title: "Second view" }, requestId: "second", coalesce: "typing" });
  equal(f.events.length, 2, "the second provider receiver registers a separate native undo entry");
  f.events[1]!.undo();
  deepEqual(document.model.serialize(), firstBytes, "Undo for the second receiver restores the first receiver's edit");
  f.events[0]!.undo();
  deepEqual(document.model.serialize(), original, "Undo for the first receiver restores the original bytes");
  first.dispose();
  second.dispose();
  document.dispose();
  f.workspace.dispose();
});

test("Workbench Save As refuses a pending curation source accepted during editor settlement", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  const asked = Promise.withResolvers<string>();
  let first = true;
  const detach = document.attachWebview(async (id, reason) => {
    if (reason === "explicit" && first) {
      first = false;
      asked.resolve(id);
    } else document.viewSettled(id);
    return true;
  });
  const copying = f.provider.saveCustomDocumentAs(document, f.uri(copyPath));
  const request = await Promise.race([asked.promise, copying.then(() => { throw new Error("Save As did not settle its views"); })]);
  await f.failCuration();
  document.viewSettled(request);
  await rejects(copying, /fresh curation review/);
  equal(f.workbenchSaves, 1, "failed structural Save still ran the workbench provider");
  equal(f.contentChanges, 1, "the retained buffer is dirty in the workbench");
  equal(f.events.length, 0, "structural acceptance does not create native Undo");
  equal(f.host.bytesOf(copyPath), undefined);
  deepEqual(f.host.bytesOf(curationPath), curationBefore);
  deepEqual(document.model.serialize(), curationAfter, "the pending source remains open and intact");
  detach();
  document.dispose();
  f.workspace.dispose();
});

test("Workbench Revert clears only the discarded curation guard and never asks again", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const settlements: (string | undefined)[] = [];
  const detach = document.attachWebview(async (id, reason) => {
    settlements.push(reason);
    document.viewSettled(id);
    return true;
  });
  await f.deliverNativeRevert(document);
  deepEqual(settlements, ["query", "revert"]);
  equal(f.prompts, 0);
  equal(f.workbenchReverts, 0, "the delivered native Revert callback does not request a nested Revert");
  equal(f.workspace.curationPending(curationPath), null);
  deepEqual(document.model.serialize(), curationBefore);
  equal(f.contentChanges, 1, "successful Revert does not re-emit a dirty marker");
  equal(f.workbenchDirty, false, "successful Revert leaves the workbench clean");
  ok(document.model.restoreVersion(curationAfter).ok);
  await f.provider.saveCustomDocument(document);
  deepEqual(f.host.bytesOf(curationPath), curationAfter);
  detach();
  document.dispose();
  f.workspace.dispose();
});

test("curator-originated discard asks the workbench to deliver native Revert once", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  const discarded = await f.workspace.discardCurationPending(curationPath, pending.acceptedEditId);
  ok(discarded.ok);
  equal(f.workbenchReverts, 1);
  equal(f.workspace.curationPending(curationPath), null);
  deepEqual(document.model.serialize(), curationBefore);
  document.dispose();
  f.workspace.dispose();
});
test("only authorized discard retires duplicate live recovery snapshots, not divergent buffers", async () => {
  const retained = new Map<string, Uint8Array>();
  const firstHost = curationHarness(rootMain, undefined, retained);
  const firstView = await firstHost.provider.openCustomDocument(firstHost.uri(curationPath), undefined);
  await firstHost.failCuration();
  const firstPending = firstHost.workspace.curationPending(curationPath);
  ok(firstPending);
  const firstSnapshot = encodeBackup(firstView.model, firstPending, firstView.recoveryBackupRevision, false, "first-history");
  const liveDuplicate = encodeBackup(firstView.model, firstPending, firstView.recoveryBackupRevision, false, "second-history");
  retained.set(journalKey("memory-project", firstView.uri.path, "first-history"), firstSnapshot);
  retained.set(journalKey("memory-project", firstView.uri.path, "second-history"), liveDuplicate);

  const secondHost = curationHarness(rootMain, undefined, retained);
  const secondView = await secondHost.provider.openCustomDocument(secondHost.uri(curationPath), undefined);
  equal(firstHost.discardedRecoverySnapshots.length + secondHost.discardedRecoverySnapshots.length, 0,
    "transferring branches into a second live view cannot create discard authority");
  const pending = secondHost.workspace.curationPending(curationPath);
  ok(pending);
  const firstIdentity = encodeRecoveryRetirementIdentity(firstSnapshot);
  ok(firstIdentity, "exact reviewed authority has a stable discard identity");
  const duplicatePending = {
    ...pending,
    groupId: pending.groupId,
    priorUnreceiptedBuffer: pending.acceptedBuffer,
  };
  const duplicateSnapshot = encodeBackup(secondView.model, duplicatePending, secondView.recoveryBackupRevision + 1, false, "third-history");
  deepEqual(encodeRecoveryRetirementIdentity(duplicateSnapshot), firstIdentity, "history IDs and redundant prior bytes do not distinguish copies of the same attempt");
  const laterAttempt = encodeBackup(secondView.model, {
    ...pending,
    groupId: `${pending.groupId}-later`,
  }, secondView.recoveryBackupRevision, false, "later-history");
  const laterIdentity = encodeRecoveryRetirementIdentity(laterAttempt);
  ok(laterIdentity);
  ok(laterIdentity.length !== firstIdentity.length
    || laterIdentity.some((byte, index) => byte !== firstIdentity[index]), "a later curation attempt cannot inherit discard authority from identical bytes");
  const divergentSnapshot = encodeBackup(secondView.model, { ...pending, acceptedBuffer: curationLater }, secondView.recoveryBackupRevision, false, "divergent-history");
  const divergentIdentity = encodeRecoveryRetirementIdentity(divergentSnapshot);
  ok(divergentIdentity);
  ok(divergentIdentity.length !== firstIdentity.length
    || divergentIdentity.some((byte, index) => byte !== firstIdentity[index]), "a divergent accepted buffer remains a separate recovery branch");
  deepEqual(encodeRecoveryRetirementIdentity(encodeBackup(secondView.model, { ...pending, authorityExactAtBackup: false }, secondView.recoveryBackupRevision)), firstIdentity,
    "a reconstructed copy of the same attempt remains recognizable even when it no longer carries discard authority");

  const nativeBackup = await secondHost.provider.backupCustomDocument(secondView, secondHost.uri("native-backup"));
  const nativeBackupBytes = secondHost.backupBytes(nativeBackup.id);
  ok(nativeBackupBytes);
  const discarded = await secondHost.workspace.discardCurationPending(curationPath, pending.acceptedEditId);
  ok(discarded.ok);
  equal(firstHost.discardedRecoverySnapshots.length, 0);
  equal(secondHost.discardedRecoverySnapshots.length, 1, "only a completed user discard creates snapshot-wide retirement authority");
  deepEqual(encodeRecoveryRetirementIdentity(secondHost.discardedRecoverySnapshots[0]!), firstIdentity);
  const reopened = curationHarness(rootMain, undefined, new Map(), {}, "/project", "memory-project", secondHost.discardedRecoverySnapshots);
  reopened.storeBackup(nativeBackup.id, nativeBackupBytes);
  reopened.restoreNativeBackupDirty();
  const clean = await reopened.provider.openCustomDocument(reopened.uri(curationPath), nativeBackup.id);
  deepEqual(clean.model.serialize(), curationBefore);
  equal(reopened.workspace.curationPending(curationPath), null, "an exact native backup cannot revive an explicitly discarded attempt");
  equal(clean.model.getSnapshot().dirty, false);
  reopened.runDocumentOpenNotifications();
  equal(reopened.workbenchReverts, 0, "the provider does not issue an untargeted Revert to clear a retired backup");
  equal(reopened.workbenchDirty, true, "without a safe targeted workbench API, retain VS Code's existing backup-dirty state");
  clean.dispose();
  reopened.workspace.dispose();
  await secondHost.failCuration();
  const laterPending = secondHost.workspace.curationPending(curationPath);
  ok(laterPending);
  ok(laterPending.groupId !== pending.groupId, "a repeated identical curation starts a distinct authority group");
  await secondView.restoreDirtyAfterRefusedNativeRevert("Simulated refused Revert for the later attempt.");
  const afterLaterAttempt = curationHarness(rootMain, undefined, retained, {}, "/project", "memory-project", secondHost.discardedRecoverySnapshots);
  afterLaterAttempt.storeBackup(nativeBackup.id, nativeBackupBytes);
  const laterRecovered = await afterLaterAttempt.provider.openCustomDocument(afterLaterAttempt.uri(curationPath), nativeBackup.id);
  deepEqual(laterRecovered.model.serialize(), curationAfter);
  equal(afterLaterAttempt.workspace.curationPending(curationPath)?.groupId, laterPending.groupId,
    "the old native backup marker cannot suppress a repeated identical but independently reviewed attempt");
  laterRecovered.dispose();
  afterLaterAttempt.workspace.dispose();
  firstView.dispose();
  secondView.dispose();
  firstHost.workspace.dispose();
  secondHost.workspace.dispose();
});
test("a pending later journal cannot make Revert retire the stale earlier curation branch", async () => {
  const retained = new Map<string, Uint8Array>();
  const f = curationHarness(rootMain, undefined, retained);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const pendingA = f.workspace.curationPending(curationPath);
  ok(pendingA);
  const independentA = encodeBackup(document.model, pendingA, document.recoveryBackupRevision, false, "window-A");
  retained.set(journalKey("memory-project", document.uri.path, "window-A"), independentA);
  await document.restoreDirtyAfterRefusedNativeRevert("Retain the first reviewed attempt.");

  f.refuseNextWrite();
  equal((await f.publishCuration(curationAfter, curationLater, curationBefore)).status, "failed");
  const pendingB = f.workspace.curationPending(curationPath);
  ok(pendingB);
  ok(pendingB.groupId !== pendingA.groupId);
  const expectedB = document.createRefusedRevertBackupSnapshot(pendingB);

  const journalWriteStarted = Promise.withResolvers<void>();
  const finishJournalWrite = Promise.withResolvers<void>();
  f.pauseNextJournalWrite(async () => { journalWriteStarted.resolve(); await finishJournalWrite.promise; });
  const refreshingB = document.refreshRefusedRevertBackup();
  await journalWriteStarted.promise;

  const diskReadStarted = Promise.withResolvers<void>();
  const finishDiskRead = Promise.withResolvers<void>();
  f.pauseNextRead(async () => { diskReadStarted.resolve(); await finishDiskRead.promise; });
  const discardingB = f.workspace.discardCurationPending(curationPath, pendingB.acceptedEditId);
  await diskReadStarted.promise;
  finishJournalWrite.resolve();
  finishDiskRead.resolve();
  const discarded = await discardingB;
  await refreshingB;
  ok(discarded.ok);
  equal(f.discardedRecoverySnapshots.length, 1);
  const bIdentity = encodeRecoveryRetirementIdentity(expectedB);
  ok(bIdentity);
  deepEqual(encodeRecoveryRetirementIdentity(f.discardedRecoverySnapshots[0]!), bIdentity,
    "the marker follows the exact accepted B revision, not the last completed A journal write");
  const aIdentity = encodeRecoveryRetirementIdentity(independentA);
  ok(aIdentity);
  ok(aIdentity.length !== bIdentity.length || aIdentity.some((byte, index) => byte !== bIdentity[index]),
    "the older, different-group live branch is outside B's discard authority");
  equal(retained.has(journalKey("memory-project", document.uri.path, "window-A")), true,
    "successful discard does not remove another window's branch");

  document.dispose();
  f.workspace.dispose();
  const reopened = curationHarness(rootMain, undefined, retained, {}, "/project", "memory-project", f.discardedRecoverySnapshots);
  const recoveredA = await reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
  deepEqual(recoveredA.model.serialize(), curationAfter);
  equal(reopened.workspace.curationPending(curationPath)?.groupId, pendingA.groupId,
    "the independent A branch remains recoverable after B is discarded");
  recoveredA.dispose();
  reopened.workspace.dispose();
});

test("curator Revert awaits the delivered callback's guarded disk read before returning (#4623)", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  f.returnBeforeWorkbenchCallback();
  const readStarted = Promise.withResolvers<void>();
  const finishRead = Promise.withResolvers<void>();
  f.pauseNextRead(async () => { readStarted.resolve(); await finishRead.promise; });
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  const discarding = f.workspace.discardCurationPending(curationPath, pending.acceptedEditId);
  await readStarted.promise;
  let completed = false;
  void discarding.then(() => { completed = true; });
  await Promise.resolve();
  equal(completed, false, "the command's early return cannot settle the guarded discard");
  equal(f.workspace.curationPending(curationPath)?.acceptedEditId, pending.acceptedEditId);
  deepEqual(document.model.serialize(), curationAfter);
  finishRead.resolve();
  const discarded = await discarding;
  ok(discarded.ok);
  equal(f.workbenchReverts, 1);
  equal(f.workspace.curationPending(curationPath), null);
  deepEqual(document.model.serialize(), curationBefore);
  document.dispose();
  f.workspace.dispose();
});

test("curator Revert reports journal cleanup failure after the workbench returns early (#4692)", async () => {
  const f = curationHarness(rootMain);
  const original = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const originalPending = f.workspace.curationPending(curationPath);
  ok(originalPending);
  const legacy = encodeBackup(original.model, originalPending, original.recoveryBackupRevision);
  f.refusedRevertBackups.set(f.uri(curationPath).path, legacy);
  original.dispose();

  f.failLegacyDeletes();
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  ok(document.recoveryJournalWasLegacy);
  deepEqual(document.model.serialize(), curationAfter);
  f.returnBeforeWorkbenchCallback();
  f.failNextRecoveryDelete();
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  const discarded = await f.workspace.discardCurationPending(curationPath, pending.acceptedEditId);
  ok(!discarded.ok && discarded.reason === "failed", JSON.stringify(discarded));
  if (!discarded.ok && discarded.reason === "failed") {
    ok(discarded.failure.message.includes("simulated recovery branch deletion failure"));
  }
  equal(f.workbenchReverts, 1);
  equal(f.recoveryDeleteAttempts, 1);
  const retained = f.refusedRevertBackups.get(journalKey("memory-project", f.uri(curationPath).path, document.recoveryHistoryId));
  ok(retained && retained.byteLength > 0, "failed exact deletion leaves the previous branch recovery copy intact");
  deepEqual(document.model.serialize(), curationBefore);
  deepEqual(f.host.bytesOf(curationPath), curationBefore);
  document.dispose();
  f.workspace.dispose();
});

test("curator Revert keeps the accepted buffer when VS Code does not deliver native Revert", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  f.skipWorkbenchRevertCallback();
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  const discarding = f.workspace.discardCurationPending(curationPath, pending.acceptedEditId);
  await f.expireNextSettleTimer();
  const discarded = await discarding;
  ok(!discarded.ok && discarded.reason === "failed");
  if (!discarded.ok && discarded.reason === "failed") ok(discarded.failure.message.includes("did not deliver native Revert"));
  ok(f.workspace.curationPending(curationPath));
  deepEqual(document.model.serialize(), curationAfter);
  deepEqual(f.host.bytesOf(curationPath), curationBefore);
  document.dispose();
  f.workspace.dispose();
});

test("curator Revert refuses a newer edit accepted before VS Code delivers native Revert", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  f.editBeforeWorkbenchRevert(() => { ok(document.model.restoreVersion(curationBefore).ok); });
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  const discarded = await f.workspace.discardCurationPending(curationPath, pending.acceptedEditId);
  ok(!discarded.ok && discarded.reason === "failed");
  if (!discarded.ok && discarded.reason === "failed") ok(/newer work was kept|changed after curation was accepted/i.test(discarded.failure.message));
  ok(f.workspace.curationPending(curationPath));
  deepEqual(document.model.serialize(), curationBefore);
  deepEqual(f.host.bytesOf(curationPath), curationBefore);
  document.dispose();
  f.workspace.dispose();
});
test("native Revert remains bound to the pending attempt it observed before webview settlement", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const pendingA = f.workspace.curationPending(curationPath);
  ok(pendingA);
  const settleStarted = Promise.withResolvers<void>();
  const finishSettle = Promise.withResolvers<void>();
  let requests = 0;
  const detach = document.attachWebview(async (requestId) => {
    if (requests++ === 0) {
      settleStarted.resolve();
      await finishSettle.promise;
    }
    document.viewSettled(requestId);
    return true;
  });
  const reverting = f.deliverNativeRevert(document);
  await settleStarted.promise;

  f.refuseNextWrite();
  equal((await f.publishCuration(curationAfter, curationLater, curationBefore)).status, "failed");
  const pendingB = f.workspace.curationPending(curationPath);
  ok(pendingB);
  ok(pendingB.groupId !== pendingA.groupId);
  finishSettle.resolve();
  await rejects(reverting, /changed before Revert/);
  equal(f.workspace.curationPending(curationPath)?.acceptedEditId, pendingB.acceptedEditId);
  deepEqual(document.model.serialize(), curationLater);
  equal(f.discardedRecoverySnapshots.length, 0, "a Revert initiated for A cannot retire B's journal snapshot");
  detach();
  document.dispose();
  f.workspace.dispose();
});
test("native Revert rechecks curation accepted while an initially ordinary Revert settles", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  let exposePending = false;
  const originalPending = f.workspace.curationPending.bind(f.workspace);
  f.workspace.curationPending = (path) => exposePending ? originalPending(path) : null;
  const settleStarted = Promise.withResolvers<void>();
  const finishSettle = Promise.withResolvers<void>();
  document.settleViews = async () => {
    settleStarted.resolve();
    await finishSettle.promise;
    return null;
  };
  let workspaceReverts = 0;
  f.workspace.revert = async () => { workspaceReverts += 1; return { ok: true }; };
  const reverting = f.deliverNativeRevert(document);
  await settleStarted.promise;
  exposePending = true;
  finishSettle.resolve();
  await rejects(reverting, /curation was accepted.*while Revert was settling/);
  equal(workspaceReverts, 0, "ordinary Revert must not discard curation accepted during view settlement");
  equal(originalPending(curationPath)?.groupId, pending.groupId);
  deepEqual(document.model.serialize(), curationAfter);
  equal(f.workbenchDirty, true);
  document.dispose();
  f.workspace.dispose();
});

test("authorized A discard cannot clear B's journal accepted while retirement marker is pending", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const pendingA = f.workspace.curationPending(curationPath);
  ok(pendingA);
  await document.restoreDirtyAfterRefusedNativeRevert("Simulated refusal for A.");
  const branchKey = journalKey("memory-project", f.uri(curationPath).path, document.recoveryHistoryId);
  const markerStarted = Promise.withResolvers<void>();
  const finishMarker = Promise.withResolvers<void>();
  f.pauseNextDiscardSnapshot(async () => {
    markerStarted.resolve();
    await finishMarker.promise;
  });
  const reverting = f.deliverNativeRevert(document);
  await markerStarted.promise;
  await f.failCuration();
  const pendingB = f.workspace.curationPending(curationPath);
  ok(pendingB);
  ok(pendingB.groupId !== pendingA.groupId);
  await document.refreshRefusedRevertBackup();
  const backupB = f.refusedRevertBackups.get(branchKey);
  ok(backupB);
  equal(decodeBackup(backupB).pending?.groupId, pendingB.groupId);
  finishMarker.resolve();
  await reverting;
  const afterCleanup = f.refusedRevertBackups.get(branchKey);
  ok(afterCleanup);
  equal(decodeBackup(afterCleanup).pending?.groupId, pendingB.groupId, "cleanup after A must leave the newer B branch durable");
  document.dispose();
  f.workspace.dispose();
});

test("a failed workspace Revert retains the buffer and recovery while restoring native dirty state", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  ok(document.model.restoreVersion(curationAfter).ok);
  const recoveryKey = journalKey("memory-project", curationPath, document.recoveryHistoryId);
  const retainedRecovery = Uint8Array.of(0x91, 0x72);
  document.noteRefusedRevertBackup(false, document.recoveryBackupRevision);
  f.refusedRevertBackups.set(recoveryKey, retainedRecovery);
  f.workspace.revert = async () => ({
    ok: false,
    reason: "failed",
    failure: { document: curationPath, kind: "changed", code: null, message: "disk changed during Revert" },
  });
  await rejects(f.deliverNativeRevert(document), /disk changed during Revert/);
  deepEqual(document.model.serialize(), curationAfter);
  equal(f.workbenchDirty, true);
  equal(f.contentChanges, 1, "refused native Revert reasserts the dirty marker without fabricating an edit");
  deepEqual(f.refusedRevertBackups.get(recoveryKey), retainedRecovery, "failed Revert must not clear the retained recovery");
  document.dispose();
  f.workspace.dispose();
});

test("closing the provider curator during recovered discard's disk read retains its bytes and guard (#4536)", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const backup = await f.provider.backupCustomDocument(document, f.uri("backup/revoked-discard"));
  document.dispose();
  const recovered = await f.provider.openCustomDocument(f.uri(curationPath), backup.id);
  let receive!: (message: unknown) => unknown;
  let dispose!: () => void;
  const replies: BridgeMessage[] = [];
  f.provider.resolveCustomEditor(recovered, {
    onDidReceiveMessage: (listener) => { receive = listener; return { dispose() {} }; },
    onDidDispose: (listener) => { dispose = listener; return { dispose() {} }; },
    postMessage: async (message) => {
      replies.push(message as BridgeMessage);
      if (message.type === "settle") await receive({ type: "settled", requestId: message.requestId, ok: true });
      return true;
    },
  });
  const readStarted = Promise.withResolvers<void>();
  const finishRead = Promise.withResolvers<void>();
  f.pauseNextRead(async () => { readStarted.resolve(); await finishRead.promise; });
  const discarding = Promise.resolve(receive({
    type: "tileset-curation", requestId: "revoke-discard",
    request: { action: "discard-accepted", path: curationPath },
  }));
  await Promise.race([readStarted.promise, discarding.then(() => { throw new Error(`Recovered discard completed before disk read: ${JSON.stringify(replies.at(-1))}`); })]);
  dispose();
  finishRead.resolve();
  await discarding;
  equal(replies.some((message) => message.type === "tileset-curation-result"), false, "the revoked receiver cannot receive a discard result");
  deepEqual(recovered.model.serialize(), curationAfter);
  ok(f.workspace.curationPending(curationPath), "the accepted revision remains guarded");
  deepEqual(f.host.bytesOf(curationPath), curationBefore);
  recovered.dispose();
  f.workspace.dispose();
});

test("provider hot exit restores exact pending curation authority for reviewed Revert", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const originalPending = f.workspace.curationPending(curationPath);
  ok(originalPending);
  deepEqual(originalPending.acceptedBuffer, curationAfter);
  const backup = await f.provider.backupCustomDocument(document, f.uri("backup/curation"));
  document.dispose();

  const reopened = await f.provider.openCustomDocument(f.uri(curationPath), backup.id);
  const recoveredPending = f.workspace.curationPending(curationPath);
  ok(recoveredPending);
  deepEqual(reopened.model.serialize(), curationAfter);
  deepEqual(recoveredPending.acceptedBuffer, curationAfter);
  equal(recoveredPending.acceptedEditId, reopened.model.getSnapshot().edits.at(-1)?.editId, "the exact-head backup is rebound to the recovered model's own edit");
  equal(recoveredPending.acceptedRevision, reopened.model.editRevision, "and to the recovered model's revision");
  await f.provider.revertCustomDocument(reopened);
  equal(f.workspace.curationPending(curationPath), null);
  deepEqual(reopened.model.serialize(), curationBefore);
  deepEqual(f.host.bytesOf(curationPath), curationBefore);
  reopened.dispose();
  f.workspace.dispose();
});

test("provider hot exit refuses old curation authority over a newer buffer or changed disk bytes", async () => {
  for (const change of ["newer-buffer", "edit-undo-same-bytes", "changed-disk"] as const) {
    const f = curationHarness(rootMain);
    const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
    await f.failCuration();
    if (change === "newer-buffer") ok(document.model.restoreVersion(curationBefore).ok);
    if (change === "edit-undo-same-bytes") {
      const edited = document.model.restoreVersion(curationBefore);
      ok(edited.ok);
      if (edited.ok) ok(document.model.undo(edited.editId).ok);
      deepEqual(document.model.serialize(), curationAfter, "Undo returns the accepted bytes");
      equal(document.model.getSnapshot().edits.at(-1)?.editId, f.workspace.curationPending(curationPath)?.acceptedEditId, "and the accepted edit is again the head");
    }
    const backup = await f.provider.backupCustomDocument(document, f.uri(`backup/${change}`));
    document.dispose();
    if (change === "changed-disk") f.host.seed(curationPath, curationAfter);

    const reopened = await f.provider.openCustomDocument(f.uri(curationPath), backup.id);
    const currentBuffer = change === "newer-buffer" ? curationBefore : curationAfter;
    deepEqual(reopened.model.serialize(), currentBuffer, `${change}: the recovered buffer is ${currentBuffer.length} bytes`);
    const pending = f.workspace.curationPending(curationPath);
    ok(pending);
    deepEqual(pending.acceptedBuffer, curationAfter);
    await rejects(f.provider.revertCustomDocument(reopened), /newer work was kept|document changed after curation was accepted/i);
    deepEqual(reopened.model.serialize(), currentBuffer, `${change}: the refused discard keeps ${currentBuffer.length} bytes`);
    deepEqual(f.host.bytesOf(curationPath), change === "changed-disk" ? curationAfter : curationBefore, `${change}: the refused discard writes nothing`);
    reopened.dispose();
    f.workspace.dispose();
  }
});

test("a recovered curation buffer with a newer edit can enter fresh review and publish reviewed current content", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  ok(document.model.restoreVersion(curationBefore).ok, "a newer edit changes the recovered buffer");
  const backup = await f.provider.backupCustomDocument(document, f.uri("backup/fresh-review"));
  document.dispose();

  const reopened = await f.provider.openCustomDocument(f.uri(curationPath), backup.id);
  ok(reopened.curationPort, "the recovered document keeps its owning-game curator");
  ok(reopened.model.getSnapshot().conflict !== null, "recovery asks for an explicit choice first");
  const choice = await reopened.resolveConflict("keep-local");
  ok(choice.ok, "message" in choice ? choice.message : "");
  deepEqual(reopened.model.serialize(), curationBefore, "the recovered buffer holds the current reviewed content");

  const opened = await reopened.curationPort.dispatch({ action: "open", path: curationPath });
  ok(opened.ok, opened.ok ? "" : opened.error.message);
  const staged = await reopened.curationPort.dispatch({ action: "operate", operation: { kind: "blank" } });
  ok(staged.ok, staged.ok ? "" : staged.error.message);
  const review = await reopened.curationPort.dispatch({ action: "review" });
  ok(review.ok, review.ok ? "" : review.error.message);
  ok(review.value.review !== null);
  equal(review.value.review.refusals.some((refusal) => /Save or discard/.test(refusal.message)), false, "fresh review is offered instead of trapping the accepted buffer");
  const confirmed = await reopened.curationPort.dispatch({
    action: "confirm", reviewId: review.value.review.id,
    acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true,
  });
  ok(confirmed.ok, confirmed.ok ? "" : confirmed.error.message);
  equal(confirmed.value.needsRecovery, false);
  const published = f.host.bytesOf(curationPath);
  ok(published !== undefined);
  deepEqual(published, reopened.model.serialize(), "the reviewed current content reached disk");
  equal(f.workspace.curationPending(curationPath), null, "the fresh publication replaces the trapped pending authority");
  ok((await reopened.model.save()).ok, "ordinary Save is usable again");
  reopened.dispose();
  f.workspace.dispose();
});

test("a later edit between fresh review and publication refuses, retains the buffer and leaves disk unchanged", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const edited = document.model.restoreVersion(curationBefore);
  ok(edited.ok);
  if (edited.ok) ok(document.model.undo(edited.editId).ok, "edit then Undo leaves the accepted bytes with a changed history");
  const backup = await f.provider.backupCustomDocument(document, f.uri("backup/post-review-edit"));
  document.dispose();
  const reopened = await f.provider.openCustomDocument(f.uri(curationPath), backup.id);
  ok(reopened.curationPort);
  const choice = await reopened.resolveConflict("keep-local");
  ok(choice.ok, "message" in choice ? choice.message : "");
  const opened = await reopened.curationPort.dispatch({ action: "open", path: curationPath });
  ok(opened.ok, opened.ok ? "" : opened.error.message);
  const staged = await reopened.curationPort.dispatch({ action: "operate", operation: { kind: "blank" } });
  ok(staged.ok, staged.ok ? "" : staged.error.message);
  const review = await reopened.curationPort.dispatch({ action: "review" });
  ok(review.ok, review.ok ? "" : review.error.message);
  ok(review.value.review !== null);
  const later = reopened.model.restoreVersion(curationAfter);
  ok(later.ok, "a newer edit is accepted after the review was frozen");
  const before = reopened.model.serialize();
  const refused = await reopened.curationPort.dispatch({
    action: "confirm", reviewId: review.value.review.id,
    acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true,
  });
  ok(!refused.ok, "the frozen review refuses to publish over the newer edit");
  deepEqual(f.host.bytesOf(curationPath), curationBefore, "the receiving boundary writes nothing");
  deepEqual(reopened.model.serialize(), before, "the later edit is retained");
  ok(f.workspace.curationPending(curationPath) !== null, "the accepted buffer remains guarded");
  reopened.dispose();
  f.workspace.dispose();
});

test("custom editor curation recognizes an explicitly declared root layout but not an invalid Main", async () => {
  for (const main of [rootMain, Uint8Array.of(1)]) {
    const f = curationHarness(main);
    const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
    if (main === rootMain) {
      ok(document.curationPort, "a readable root-layout Main enables the curator");
      const result = await document.curationPort.dispatch({ action: "open", path: curationPath });
      ok(result.ok);
      equal(result.value.left?.path, curationPath);
    } else equal(document.curationPort, undefined, "an invalid Main does not authorize the curator");
    document.dispose();
    f.workspace.dispose();
  }
});

test("registered workbench curation retains a newer native edit while saving reviewed bytes", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  const writing = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  f.pauseNextWrite(async () => { writing.resolve(); await finish.promise; });
  const publishing = f.publishCuration();
  await Promise.race([writing.promise, publishing.then(() => { throw new Error("Workbench did not reach reviewed storage"); })]);
  const newer = document.model.restoreVersion(curationBefore);
  finish.resolve();
  ok(newer.ok);
  document.didEdit(newer.editId);
  const file = await publishing;
  equal(f.workbenchSaves, 1);
  equal(f.contentChanges, 1);
  equal(file.status, "written");
  deepEqual(f.host.bytesOf(curationPath), curationAfter, "only the reviewed version reached disk");
  equal(f.workspace.curationPending(curationPath), null);
  ok(document.model.getSnapshot().dirty);
  deepEqual(document.model.getSnapshot().edits.map((edit) => edit.editId), [newer.editId]);
  f.events.at(-1)!.undo();
  deepEqual(document.model.serialize(), curationAfter);
  f.events.at(-1)!.redo();
  await f.provider.saveCustomDocument(document);
  deepEqual(f.host.bytesOf(curationPath), curationBefore);
  document.dispose();
  f.workspace.dispose();
});

test("registration without a receiving provider invocation is not a curation receipt", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  f.skipWorkbenchCallback();
  const file = await f.publishCuration();
  equal(file.status, "failed");
  ok(file.message?.includes("VS Code did not save"), file.message ?? "");
  equal(f.workbenchSaves, 1);
  equal(f.contentChanges, 1);
  deepEqual(f.host.bytesOf(curationPath), curationBefore);
  deepEqual(document.model.serialize(), curationAfter);
  ok(f.workspace.curationPending(curationPath) !== null);
  document.dispose();
  f.workspace.dispose();
});

test("successful receipted repair clears recovered conflict while preserving a newer edit (#4539)", async () => {
  const f = curationHarness(rootMain);
  const original = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  const backup = await f.provider.backupCustomDocument(original, f.uri("backup/receipted-repair"));
  original.dispose();

  const recovered = await f.provider.openCustomDocument(f.uri(curationPath), backup.id);
  const recoveredPending = f.workspace.curationPending(curationPath);
  ok(recoveredPending);
  equal(recoveredPending.authorityExactAtBackup, true);
  deepEqual(recovered.model.serialize(), curationAfter);
  ok(recovered.model.getSnapshot().conflict);
  const disk = await f.host.fs.readProject("memory-project", curationPath);
  ok(disk.ok);
  deepEqual(disk.value, curationBefore);

  f.refuseNextWrite();
  const failedRepair = await f.publishCuration(curationAfter, curationAfter, curationBefore);
  equal(failedRepair.status, "failed");
  ok(recovered.model.getSnapshot().conflict, "a failed receipt cannot clear recovery conflict state");
  ok(f.workspace.curationPending(curationPath));
  deepEqual(f.host.bytesOf(curationPath), curationBefore);

  const writing = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  f.pauseNextWrite(async () => { writing.resolve(); await finish.promise; });
  const repairing = f.publishCuration(curationAfter, curationAfter, curationBefore);
  await Promise.race([writing.promise, repairing.then(() => { throw new Error("Repair did not reach target write"); })]);
  const newer = recovered.model.restoreVersion(curationBefore, "Newer recovered edit");
  ok(newer.ok);
  recovered.didEdit(newer.editId);
  finish.resolve();
  const repaired = await repairing;
  equal(repaired.status, "written");
  equal(f.workspace.curationPending(curationPath), null);
  const state = recovered.model.getSnapshot();
  equal(state.conflict, null, "successful receipt clears the stale recovery conflict");
  equal(state.saveError, null);
  equal(state.dirty, true, "the newer edit remains unsaved after the repair receipt");
  deepEqual(recovered.model.serialize(), curationBefore);
  deepEqual(f.host.bytesOf(curationPath), curationAfter, "only the freshly reviewed bytes reach disk");
  equal(f.discardedRecoverySnapshots.length, 0, "a successful receipt clears recovery without authorizing Revert-discard retirement");
  recovered.dispose();
  f.workspace.dispose();
});
test("native Revert and ordinary Save preserve a pending curation after an unreceipted write (#4552)", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  f.persistThenRefuseNextWrite();
  const failed = await f.publishCuration();
  equal(failed.status, "failed");
  ok(failed.message?.includes("simulated target storage failure"), failed.message ?? "");
  equal(f.targetWriteAttempts, 1, "exactly one reviewed host write reported failure");
  deepEqual(f.host.bytesOf(curationPath), curationAfter, "the host persisted the attempted bytes before reporting failure");
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  deepEqual(pending.acceptedBuffer, curationAfter, "the exact accepted document bytes are recorded for reviewed discard");
  deepEqual(f.host.bytesOf(curationPath), pending.acceptedBuffer, "the unreceipted host write left those same accepted bytes on disk");
  deepEqual(document.model.serialize(), curationAfter);
  equal(document.model.getSnapshot().dirty, true, "a failed write keeps the native working copy unsaved");

  const attemptsAfterFailure = f.targetWriteAttempts;
  await rejects(f.deliverNativeRevert(document), /revert|discard|write/i);
  equal(f.workspace.curationPending(curationPath)?.acceptedEditId, pending.acceptedEditId);
  deepEqual(document.model.serialize(), curationAfter);
  equal(document.model.getSnapshot().dirty, true, "a refused native Revert keeps the model dirty");
  equal(f.workbenchDirty, true, "the provider reasserts VS Code's dirty marker after its native reset");
  equal(f.contentChanges, 2, "the refusal emits one content-change event without adding Undo history");
  equal(f.events.length, 0, "a refused Revert creates no synthetic Undo entry");
  equal(f.errors.length, 1, "the provider surfaces the refusal because VS Code does not await callback errors");
  ok(f.errors[0]?.includes("durability is not confirmed"));
  deepEqual(f.host.bytesOf(curationPath), curationAfter);

  await rejects(f.provider.saveCustomDocument(document), /save|curation|review/i);
  equal(f.targetWriteAttempts, attemptsAfterFailure, "ordinary Save cannot issue an unreviewed retry");
  equal(f.workspace.curationPending(curationPath)?.acceptedEditId, pending.acceptedEditId);
  deepEqual(document.model.serialize(), curationAfter);
  equal(document.model.getSnapshot().dirty, true);
  equal(f.workbenchDirty, true, "ordinary Save does not clear the restored dirty marker");
  equal(f.contentChanges, 2);
  deepEqual(f.host.bytesOf(curationPath), curationAfter);
  document.dispose();
  f.workspace.dispose();
});
test("a refused Revert survives backup deletion through durable recovery, while Save clears it (#4542)", async () => {
  const afterRevert: (() => void)[] = [];
  const retained = new Map<string, Uint8Array>();
  const f = curationHarness(rootMain, (callback) => afterRevert.push(callback), retained);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  f.persistThenRefuseNextWrite();
  await f.publishCuration();
  const supersededBackup = await f.provider.backupCustomDocument(document, f.uri("superseded-backup"));
  const backup = await f.provider.backupCustomDocument(document, f.uri("hot-exit-backup"));
  equal(f.contentChanges, 1, "the failed curation was already reported dirty");
  await rejects(f.provider.revertCustomDocument(document), /durability is not confirmed/);
  equal(f.workspace.curationPending(curationPath)?.acceptedEditId !== undefined, true);
  deepEqual(document.model.serialize(), curationAfter);
  equal(retained.has(journalKey("memory-project", f.uri(curationPath).path, document.recoveryHistoryId)), true, "the refused native callback writes a durable recovery copy");
  f.resetWorkbenchDirty();
  const restoreAfterRevert = afterRevert.shift();
  ok(restoreAfterRevert, "a refused callback schedules a post-Revert content change");
  restoreAfterRevert();
  equal(f.contentChanges, 2);
  equal(f.workbenchDirty, true);
  f.resetWorkbenchDirty();
  await supersededBackup.delete();
  equal(f.contentChanges, 2, "deleting an older backup does not consume the current refused-Revert marker");
  equal(f.workbenchDirty, false);
  await backup.delete();
  equal(f.contentChanges, 3, "deleting the current backup reasserts dirty before its delete callback completes");
  equal(f.workbenchDirty, true);
  equal(f.workbenchDirty, true, "the post-delete content-change requests a recoverable hot-exit backup");
  equal(document.model.getSnapshot().dirty, true);
  deepEqual(f.host.bytesOf(curationPath), curationAfter);
  const reopened = curationHarness(rootMain, undefined, retained, { [copyPath]: curationBefore });
  const recoveredDocument = await reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
  equal(reopened.contentChanges, 0, "journal recovery waits for the document-open callback before reporting dirty");
  deepEqual(recoveredDocument.model.serialize(), curationAfter);
  equal(reopened.workspace.curationPending(curationPath)?.acceptedEditId !== undefined, true);
  equal(recoveredDocument.model.getSnapshot().dirty, true);
  reopened.runDocumentOpenNotifications();
  equal(reopened.contentChanges, 1, "journal-only recovery marks the native custom document dirty");
  equal(reopened.workbenchDirty, true);
  equal(retained.has(journalKey("memory-project", reopened.uri(curationPath).path, recoveredDocument.recoveryHistoryId)), true, "adopting a backup does not consume the recovery journal");
  const isolatedDocument = await reopened.provider.openCustomDocument(reopened.uri(copyPath), undefined);
  deepEqual(isolatedDocument.model.serialize(), curationBefore);
  equal(reopened.workspace.curationPending(copyPath), null);
  equal(retained.has(journalKey("memory-project", reopened.uri(copyPath).path)), false, "another document URI does not share the retained recovery journal");
  isolatedDocument.dispose();
  recoveredDocument.dispose();
  reopened.workspace.dispose();

  const restarted = curationHarness(rootMain, undefined, retained);
  const restartedDocument = await restarted.provider.openCustomDocument(restarted.uri(curationPath), undefined);
  deepEqual(restartedDocument.model.serialize(), curationAfter);
  equal(restarted.workspace.curationPending(curationPath)?.acceptedEditId !== undefined, true);
  equal(restartedDocument.model.getSnapshot().dirty, true);
  equal(retained.has(journalKey("memory-project", restarted.uri(curationPath).path, restartedDocument.recoveryHistoryId)), true, "the recovery journal survives a second crash/reopen");
  await restarted.provider.revertCustomDocument(restartedDocument);
  equal(restarted.workspace.curationPending(curationPath), null);
  deepEqual(restartedDocument.model.serialize(), curationBefore);
  equal(restartedDocument.model.getSnapshot().dirty, false);
  equal(retained.has(journalKey("memory-project", restarted.uri(curationPath).path, restartedDocument.recoveryHistoryId)), false, "successful explicit discard retires the recovery journal");
  restartedDocument.dispose();
  restarted.workspace.dispose();

  const newerRecovery = new Map<string, Uint8Array>();
  const newer = curationHarness(rootMain, undefined, newerRecovery);
  const newerDocument = await newer.provider.openCustomDocument(newer.uri(curationPath), undefined);
  newer.persistThenRefuseNextWrite();
  await newer.publishCuration();
  await rejects(newer.provider.revertCustomDocument(newerDocument), /durability is not confirmed/);
  const edited = newerDocument.model.restoreVersion(curationBefore, "Newer edit after refused Revert");
  ok(edited.ok);
  newerDocument.didEdit(edited.editId);
  const newerBackup = await newer.provider.backupCustomDocument(newerDocument, newer.uri("newer-backup"));
  await newerBackup.delete();
  equal(newerRecovery.has(journalKey("memory-project", newer.uri(curationPath).path, newerDocument.recoveryHistoryId)), true);
  newerDocument.dispose();
  newer.workspace.dispose();
  const afterNewerEdit = curationHarness(rootMain, undefined, newerRecovery);
  const newestDocument = await afterNewerEdit.provider.openCustomDocument(afterNewerEdit.uri(curationPath), undefined);
  deepEqual(newestDocument.model.serialize(), curationBefore, "the retained journal tracks edits made after a refused Revert");
  const revokedAuthority = afterNewerEdit.workspace.curationPending(curationPath);
  ok(revokedAuthority);
  equal(revokedAuthority.authorityExactAtBackup, false, "a newer buffer cannot reuse exact reviewed-discard authority");
  newestDocument.dispose();
  afterNewerEdit.workspace.dispose();

  const savedRecovery = new Map<string, Uint8Array>();
  const saved = curationHarness(rootMain, undefined, savedRecovery);
  const savedDocument = await saved.provider.openCustomDocument(saved.uri(curationPath), undefined);
  saved.persistThenRefuseNextWrite();
  await saved.publishCuration();
  await rejects(saved.provider.revertCustomDocument(savedDocument), /durability is not confirmed/);
  equal(savedRecovery.has(journalKey("memory-project", saved.uri(curationPath).path, savedDocument.recoveryHistoryId)), true);
  const repaired = await saved.publishCuration(curationAfter, curationAfter, curationAfter);
  equal(repaired.status, "written");
  equal(saved.workspace.curationPending(curationPath), null);
  equal(savedRecovery.has(journalKey("memory-project", saved.uri(curationPath).path, savedDocument.recoveryHistoryId)), false, "the receipt itself retires the failed-Revert recovery copy");
  savedDocument.dispose();
  saved.workspace.dispose();
  const immediateReopen = curationHarness(rootMain, undefined, savedRecovery);
  const immediatelyRecovered = await immediateReopen.provider.openCustomDocument(immediateReopen.uri(curationPath), undefined);
  deepEqual(immediatelyRecovered.model.serialize(), curationAfter);
  equal(immediateReopen.workspace.curationPending(curationPath), null);
  equal(immediatelyRecovered.model.getSnapshot().dirty, false, "a receipted repair reopens clean without an extra ordinary Save");
  immediatelyRecovered.dispose();
  immediateReopen.workspace.dispose();
  const clean = curationHarness(rootMain);
  const cleanDocument = await clean.provider.openCustomDocument(clean.uri(curationPath), undefined);
  const cleanBackup = await clean.provider.backupCustomDocument(cleanDocument, clean.uri("clean-backup"));
  await clean.provider.revertCustomDocument(cleanDocument);
  await cleanBackup.delete();
  equal(cleanDocument.model.getSnapshot().dirty, false, "successful Revert clears the model without reasserting dirty on backup deletion");
  equal(clean.contentChanges, 0);
  equal(clean.workbenchDirty, false);
  cleanDocument.dispose();
  clean.workspace.dispose();



});

test("save and Save As do not mark later edits saved while recovery-journal retirement is pending (#4677)", async () => {
  const save = curationHarness(rootMain);
  const saveDocument = await save.provider.openCustomDocument(save.uri(curationPath), undefined);
  save.persistThenRefuseNextWrite();
  await save.publishCuration();
  await rejects(save.provider.revertCustomDocument(saveDocument), /durability is not confirmed/);
  const repaired = await save.publishCuration(curationAfter, curationAfter, curationAfter);
  equal(repaired.status, "written");
  saveDocument.noteRefusedRevertBackup();
  const saveStarted = Promise.withResolvers<void>();
  const finishSaveJournal = Promise.withResolvers<void>();
  save.pauseNextRecoveryDelete(async () => { saveStarted.resolve(); await finishSaveJournal.promise; });
  const saving = save.provider.saveCustomDocument(saveDocument);
  await Promise.race([saveStarted.promise, saving.then(() => { throw new Error("Save completed before recovery-journal cleanup began."); }, (error: unknown) => { throw error; })]);
  const laterSaveEdit = saveDocument.model.restoreVersion(curationBefore, "Edit during journal retirement");
  ok(laterSaveEdit.ok);
  saveDocument.didEdit(laterSaveEdit.editId);
  finishSaveJournal.resolve();
  await rejects(saving, /changed while retiring its Revert recovery copy/);
  equal(saveDocument.model.getSnapshot().dirty, true);
  equal(save.workbenchDirty, true);
  deepEqual(save.host.bytesOf(curationPath), curationAfter);
  saveDocument.dispose();
  save.workspace.dispose();

  const saveAs = curationHarness(rootMain);
  const saveAsDocument = await saveAs.provider.openCustomDocument(saveAs.uri(curationPath), undefined);
  saveAs.persistThenRefuseNextWrite();
  await saveAs.publishCuration();
  await rejects(saveAs.provider.revertCustomDocument(saveAsDocument), /durability is not confirmed/);
  const saveAsRepair = await saveAs.publishCuration(curationAfter, curationAfter, curationAfter);
  equal(saveAsRepair.status, "written");
  saveAsDocument.noteRefusedRevertBackup();
  const saveAsStarted = Promise.withResolvers<void>();
  const finishSaveAsJournal = Promise.withResolvers<void>();
  saveAs.pauseNextRecoveryDelete(async () => { saveAsStarted.resolve(); await finishSaveAsJournal.promise; });
  const savingAs = saveAs.provider.saveCustomDocumentAs(saveAsDocument, saveAs.uri("Tilesets/save-as-copy.tst"));
  await Promise.race([saveAsStarted.promise, savingAs.then(() => { throw new Error("Save As completed before recovery-journal cleanup began."); }, (error: unknown) => { throw error; })]);
  const laterSaveAsEdit = saveAsDocument.model.restoreVersion(curationBefore, "Edit during Save As journal retirement");
  ok(laterSaveAsEdit.ok);
  saveAsDocument.didEdit(laterSaveAsEdit.editId);
  finishSaveAsJournal.resolve();
  await rejects(savingAs, /changed while retiring its Revert recovery copy/);
  equal(saveAsDocument.model.getSnapshot().dirty, true);
  deepEqual(saveAs.host.bytesOf(curationPath), curationAfter);
  saveAsDocument.dispose();
  saveAs.workspace.dispose();
});

test("a newer journal outranks a stale backup within one branch, then forks on recovery (#4678)", async () => {
  const retained = new Map<string, Uint8Array>();
  const first = curationHarness(rootMain, undefined, retained);
  const document = await first.provider.openCustomDocument(first.uri(curationPath), undefined);
  first.persistThenRefuseNextWrite();
  await first.publishCuration();
  await rejects(first.provider.revertCustomDocument(document), /durability is not confirmed/);
  const staleBackup = await first.provider.backupCustomDocument(document, first.uri("stale-backup"));
  const staleBytes = first.backupBytes(staleBackup.id);
  ok(staleBytes);
  const newerEdit = document.model.restoreVersion(curationBefore, "Newer than stale workbench backup");
  ok(newerEdit.ok);
  document.didEdit(newerEdit.editId);
  await document.refreshRefusedRevertBackup();
  const currentBackup = await first.provider.backupCustomDocument(document, first.uri("current-backup"));
  await currentBackup.delete();
  document.dispose();
  first.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, retained);
  reopened.storeBackup(staleBackup.id, staleBytes);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), staleBackup.id);
  deepEqual(recovered.model.serialize(), curationBefore, "the newer journal buffer wins over a stale backup");
  const pending = reopened.workspace.curationPending(curationPath);
  ok(pending);
  equal(pending.authorityExactAtBackup, false, "recovery does not restore reviewed-discard authority for newer edits");
  const postRestartEdit = recovered.model.restoreVersion(curationAfter, "Edit after journal adoption");
  ok(postRestartEdit.ok);
  recovered.didEdit(postRestartEdit.editId);
  await recovered.refreshRefusedRevertBackup();
  const newestJournalBytes = retained.get(journalKey("memory-project", reopened.uri(curationPath).path, recovered.recoveryHistoryId));
  ok(newestJournalBytes);
  const newestRevision = decodeBackup(newestJournalBytes).modelRevision;
  const staleRevision = decodeBackup(staleBytes).modelRevision;
  ok(newestRevision !== null && staleRevision !== null && newestRevision > staleRevision, "the journal revision remains monotonic across a restart");
  recovered.dispose();
  reopened.workspace.dispose();
  const secondRestart = curationHarness(rootMain, undefined, retained);
  secondRestart.storeBackup(staleBackup.id, staleBytes);
  secondRestart.chooseRecoverySource("journal");
  const newestRecovered = await secondRestart.provider.openCustomDocument(secondRestart.uri(curationPath), staleBackup.id);
  deepEqual(newestRecovered.model.serialize(), curationAfter, "a stale workbench backup cannot overwrite the selected newer journal");
  deepEqual([...secondRestart.recoveryCopies.values()][0], decodeBackup(staleBytes).bytes, "the older branch remains accessible");
  newestRecovered.dispose();
  secondRestart.workspace.dispose();
});

test("newer ordinary backup supersedes stale curation authority while unknown order preserves both (#4717)", async () => {
  const retained = new Map<string, Uint8Array>();
  const first = curationHarness(rootMain, undefined, retained);
  const original = await first.provider.openCustomDocument(first.uri(curationPath), undefined);
  await first.failCuration();
  const originalPending = first.workspace.curationPending(curationPath);
  ok(originalPending);
  retained.set(first.uri(curationPath).path, encodeBackup(original.model, originalPending, original.recoveryBackupRevision, false, original.recoveryHistoryId));
  original.dispose();

  first.failLegacyDeletes();
  const document = await first.provider.openCustomDocument(first.uri(curationPath), undefined);
  ok(document.recoveryJournalWasLegacy);
  first.allowLegacyDeletes();
  first.failRecoveryDeletes();
  await rejects(first.provider.revertCustomDocument(document), /simulated recovery branch deletion failure/);
  deepEqual(document.model.serialize(), curationBefore);

  const scopedKey = journalKey("memory-project", first.uri(curationPath).path, document.recoveryHistoryId);
  const staleJournal = retained.get(scopedKey);
  ok(staleJournal);
  const stale = decodeBackup(staleJournal);
  ok(stale.pending);
  const edit = document.model.restoreVersion(curationLater, "Ordinary edit after curation discard");
  ok(edit.ok);
  document.didEdit(edit.editId);
  const backup = await first.provider.backupCustomDocument(document, first.uri("backup/ordinary-after-discard"));
  const backupBytes = first.backupBytes(backup.id);
  ok(backupBytes);
  const ordinary = decodeBackup(backupBytes);
  equal(ordinary.pending, null);
  deepEqual(ordinary.bytes, curationLater);
  equal(ordinary.historyId, stale.historyId, "the newer workbench backup belongs to the same history as the stale journal");
  equal(ordinary.owner?.projectId, stale.owner?.projectId);
  equal(ordinary.owner?.path, stale.owner?.path);
  ok(ordinary.owner !== null && stale.owner !== null, "both backups carry owner identity for order comparison");
  ok(ordinary.modelRevision !== null && stale.modelRevision !== null && ordinary.modelRevision > stale.modelRevision);
  deepEqual(retained.get(scopedKey), staleJournal, "failed cleanup keeps the earlier journal until a newer backup is established");
  ok(first.recoveryDeleteAttempts >= 2, "discard and ordinary backup both retry exact branch retirement");
  first.allowRecoveryDeletes();
  document.dispose();
  first.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, retained);
  reopened.storeBackup(backup.id, backupBytes);
  const restored = await reopened.provider.openCustomDocument(reopened.uri(curationPath), backup.id);
  deepEqual(restored.model.serialize(), curationLater, "the newer ordinary workbench backup wins over stale curation bytes");
  equal(reopened.workspace.curationPending(curationPath), null, "discarded curation authority is not revived over newer ordinary edits");
  equal(retained.has(scopedKey), false, "the losing exact journal is retired after the ordinary backup opens");
  equal(retained.has(reopened.uri(curationPath).path), false);
  restored.dispose();
  reopened.workspace.dispose();


  const ambiguousStore = new Map<string, Uint8Array>([[scopedKey, staleJournal]]);
  const ambiguous = curationHarness(rootMain, undefined, ambiguousStore);
  ambiguous.storeBackup("unversioned-ordinary", curationLater);
  ambiguous.chooseRecoverySource("journal");
  const preserved = await ambiguous.provider.openCustomDocument(ambiguous.uri(curationPath), "unversioned-ordinary");
  deepEqual(preserved.model.serialize(), curationAfter, "an unversioned backup cannot silently outrank reviewed curation authority");
  ok(ambiguous.workspace.curationPending(curationPath));
  deepEqual(ambiguous.backupBytes("unversioned-ordinary"), curationLater, "the ambiguous workbench backup remains available");
  const nextEdit = preserved.model.restoreVersion(curationBefore, "Edit after explicit recovery-source choice");
  ok(nextEdit.ok);
  preserved.didEdit(nextEdit.editId);
  const replacement = await ambiguous.provider.backupCustomDocument(preserved, ambiguous.uri("backup/replacement"));
  ok(ambiguous.backupBytes(replacement.id));
  ambiguous.deleteStoredBackup("unversioned-ordinary");
  equal(ambiguous.recoveryCopies.size, 1);
  deepEqual([...ambiguous.recoveryCopies.values()][0], curationLater, "the unversioned workbench alternative survives its backup ID being replaced");
  const preservedJournal = ambiguousStore.get(journalKey("memory-project", ambiguous.uri(curationPath).path, preserved.recoveryHistoryId));
  ok(preservedJournal && decodeBackup(preservedJournal).pending, "the explicitly recovered curation branch remains durably guarded");
  preserved.dispose();
  ambiguous.workspace.dispose();
});

test("independent window histories require an explicit recovery choice and preserve the unselected copy (#4717)", async () => {
  const retained = new Map<string, Uint8Array>();
  const curationWindow = curationHarness(rootMain, undefined, retained);
  const curationDocument = await curationWindow.provider.openCustomDocument(curationWindow.uri(curationPath), undefined);
  curationWindow.persistThenRefuseNextWrite();
  await curationWindow.publishCuration();
  await rejects(curationWindow.provider.revertCustomDocument(curationDocument), /durability is not confirmed/);
  const scopedKey = journalKey("memory-project", curationWindow.uri(curationPath).path, curationDocument.recoveryHistoryId);
  const journalBytes = retained.get(scopedKey);
  ok(journalBytes);
  const journal = decodeBackup(journalBytes);
  ok(journal.pending);
  ok(journal.historyId);
  curationDocument.dispose();
  curationWindow.workspace.dispose();

  const ordinaryWindow = curationHarness(rootMain);
  const ordinaryDocument = await ordinaryWindow.provider.openCustomDocument(ordinaryWindow.uri(curationPath), undefined);
  for (let index = 0; index < 9; index += 1) {
    const bytes = index % 2 === 0 ? curationLater : curationBefore;
    const edit = ordinaryDocument.model.restoreVersion(bytes, `Independent window edit ${index}`);
    ok(edit.ok);
    ordinaryDocument.didEdit(edit.editId);
  }
  const ordinaryBackup = await ordinaryWindow.provider.backupCustomDocument(ordinaryDocument, ordinaryWindow.uri("backup/independent-window"));
  const ordinaryBytes = ordinaryWindow.backupBytes(ordinaryBackup.id);
  ok(ordinaryBytes);
  const ordinary = decodeBackup(ordinaryBytes);
  ok(ordinary.historyId);
  ok(ordinary.historyId !== journal.historyId, "separate provider histories have distinct identities");
  ok(ordinary.modelRevision !== null && journal.modelRevision !== null && ordinary.modelRevision > journal.modelRevision,
    "the higher independent-window counter is deliberately not treated as ordering evidence");
  ordinaryDocument.dispose();
  ordinaryWindow.workspace.dispose();

  const reopening = curationHarness(rootMain, undefined, retained);
  reopening.storeBackup(ordinaryBackup.id, ordinaryBytes);
  reopening.chooseRecoverySource("journal");
  const recovered = await reopening.provider.openCustomDocument(reopening.uri(curationPath), ordinaryBackup.id);
  deepEqual(recovered.model.serialize(), journal.bytes, "the explicit choice, not the larger unrelated counter, selects the journal");
  equal(reopening.recoveryCopies.size, 1);
  deepEqual([...reopening.recoveryCopies.values()][0], ordinary.bytes, "the unselected workbench content is saved durably");
  const replacement = await reopening.provider.backupCustomDocument(recovered, reopening.uri("backup/replacement-after-conflict"));
  ok(reopening.backupBytes(replacement.id));
  reopening.deleteStoredBackup(ordinaryBackup.id);
  deepEqual([...reopening.recoveryCopies.values()][0], ordinary.bytes, "replacing the workbench backup ID does not remove the alternative");
  recovered.dispose();
  reopening.workspace.dispose();
});

test("identical journal and workbench snapshots reopen without a recovery prompt (#4717)", async () => {
  const retained = new Map<string, Uint8Array>();
  const source = curationHarness(rootMain, undefined, retained);
  const document = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  source.persistThenRefuseNextWrite();
  await source.publishCuration();
  await rejects(source.provider.revertCustomDocument(document), /durability is not confirmed/);
  const backup = await source.provider.backupCustomDocument(document, source.uri("backup/identical"));
  const backupBytes = source.backupBytes(backup.id);
  const journalBytes = retained.get(journalKey("memory-project", source.uri(curationPath).path, document.recoveryHistoryId));
  ok(backupBytes);
  ok(journalBytes);
  deepEqual(decodeBackup(backupBytes).bytes, decodeBackup(journalBytes).bytes);
  deepEqual(decodeBackup(backupBytes).pending, decodeBackup(journalBytes).pending);
  document.dispose();
  source.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, retained);
  reopened.storeBackup(backup.id, backupBytes);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), backup.id);
  deepEqual(recovered.model.serialize(), decodeBackup(journalBytes).bytes);
  ok(reopened.workspace.curationPending(curationPath));
  equal(reopened.recoveryCopies.size, 0, "identical snapshots do not require a redundant export");
  recovered.dispose();
  reopened.workspace.dispose();
});
test("semantically identical recovery branches ignore reconstructed edit IDs and revision counters (#4727)", async () => {
  const seed = curationHarness(rootMain);
  const seedDocument = await seed.provider.openCustomDocument(seed.uri(curationPath), undefined);
  seed.persistThenRefuseNextWrite();
  await seed.publishCuration();
  await rejects(seed.provider.revertCustomDocument(seedDocument), /durability is not confirmed/);
  const seedBackup = await seed.provider.backupCustomDocument(seedDocument, seed.uri("backup/equivalent-branches"));
  const seedBytes = seed.backupBytes(seedBackup.id);
  ok(seedBytes);
  seedDocument.dispose();
  seed.workspace.dispose();

  const leftJournal = new Map<string, Uint8Array>();
  const rightJournal = new Map<string, Uint8Array>();
  const left = curationHarness(rootMain, undefined, leftJournal);
  const right = curationHarness(rootMain, undefined, rightJournal);
  left.storeBackup(seedBackup.id, seedBytes);
  right.storeBackup(seedBackup.id, seedBytes);
  const leftDocument = await left.provider.openCustomDocument(left.uri(curationPath), seedBackup.id);
  const rightDocument = await right.provider.openCustomDocument(right.uri(curationPath), seedBackup.id);
  const leftEdit = leftDocument.model.restoreVersion(curationLatest, "Equivalent final state");
  ok(leftEdit.ok);
  leftDocument.didEdit(leftEdit.editId);
  const leftBackup = await left.provider.backupCustomDocument(leftDocument, left.uri("backup/left-equivalent"));
  const leftSnapshot = decodeBackup(left.backupBytes(leftBackup.id)!);
  const rightFirstEdit = rightDocument.model.restoreVersion(curationBefore, "Intermediate different state");
  ok(rightFirstEdit.ok);
  rightDocument.didEdit(rightFirstEdit.editId);
  const rightFinalEdit = rightDocument.model.restoreVersion(curationLatest, "Equivalent final state");
  ok(rightFinalEdit.ok);
  rightDocument.didEdit(rightFinalEdit.editId);
  await rightDocument.refreshRefusedRevertBackup();
  const rightSnapshot = decodeBackup(rightJournal.get(journalKey("memory-project", right.uri(curationPath).path, rightDocument.recoveryHistoryId))!);
  ok(leftSnapshot.historyId !== rightSnapshot.historyId);
  ok(leftSnapshot.modelRevision !== rightSnapshot.modelRevision);
  deepEqual(leftSnapshot.bytes, rightSnapshot.bytes);
  deepEqual(leftSnapshot.pending?.acceptedBuffer, rightSnapshot.pending?.acceptedBuffer);
  leftDocument.dispose();
  left.workspace.dispose();
  rightDocument.dispose();
  right.workspace.dispose();

  const branches = new Map<string, Uint8Array>([
    [journalKey("memory-project", `/project/${curationPath}`, leftSnapshot.historyId!), left.backupBytes(leftBackup.id)!],
    [journalKey("memory-project", `/project/${curationPath}`, rightSnapshot.historyId!), rightJournal.get(journalKey("memory-project", `/project/${curationPath}`, rightSnapshot.historyId!))!],
  ]);
  const reopened = curationHarness(rootMain, undefined, branches);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
  deepEqual(recovered.model.serialize(), curationLatest);
  equal(reopened.recoveryPromptCount, 0, "transient branch IDs and counters do not make equivalent recovery states ambiguous");
  equal(reopened.recoveryCopies.size, 0);
  recovered.dispose();
  reopened.workspace.dispose();
});

test("restoring one snapshot in two windows preserves incomparable recovery branches (#4726)", async () => {
  const retained = new Map<string, Uint8Array>();
  const seed = curationHarness(rootMain, undefined, retained);
  const seedDocument = await seed.provider.openCustomDocument(seed.uri(curationPath), undefined);
  seed.persistThenRefuseNextWrite();
  await seed.publishCuration();
  await rejects(seed.provider.revertCustomDocument(seedDocument), /durability is not confirmed/);
  const seedBackup = await seed.provider.backupCustomDocument(seedDocument, seed.uri("backup/shared-snapshot"));
  const seedBytes = seed.backupBytes(seedBackup.id);
  ok(seedBytes);
  seedDocument.dispose();
  seed.workspace.dispose();

  const left = curationHarness(rootMain, undefined, retained);
  const right = curationHarness(rootMain, undefined, retained);
  left.storeBackup(seedBackup.id, seedBytes);
  right.storeBackup(seedBackup.id, seedBytes);
  const leftDocument = await left.provider.openCustomDocument(left.uri(curationPath), seedBackup.id);
  const rightDocument = await right.provider.openCustomDocument(right.uri(curationPath), seedBackup.id);
  ok(leftDocument.recoveryHistoryId !== rightDocument.recoveryHistoryId, "each restored editor starts a distinct branch");
  for (let index = 0; index < 9; index += 1) {
    const edit = leftDocument.model.restoreVersion(index % 2 === 0 ? curationLater : curationBefore, `Left branch edit ${index}`);
    ok(edit.ok);
    leftDocument.didEdit(edit.editId);
  }
  const leftBackup = await left.provider.backupCustomDocument(leftDocument, left.uri("backup/left-branch"));
  const leftBytes = left.backupBytes(leftBackup.id);
  ok(leftBytes);
  const leftSnapshot = decodeBackup(leftBytes);
  const leftJournalBytes = retained.get(journalKey("memory-project", left.uri(curationPath).path, leftDocument.recoveryHistoryId));
  ok(leftJournalBytes, "the left branch remains journaled when the other restored editor writes");
  deepEqual(decodeBackup(leftJournalBytes).bytes, leftSnapshot.bytes);

  const rightEdit = rightDocument.model.restoreVersion(curationBefore, "Right branch diverged");
  ok(rightEdit.ok);
  rightDocument.didEdit(rightEdit.editId);
  await rightDocument.refreshRefusedRevertBackup();
  const rightJournalBytes = retained.get(journalKey("memory-project", right.uri(curationPath).path, rightDocument.recoveryHistoryId));
  ok(rightJournalBytes);
  const rightSnapshot = decodeBackup(rightJournalBytes);
  ok(leftSnapshot.historyId !== rightSnapshot.historyId);
  ok(leftSnapshot.modelRevision !== null && rightSnapshot.modelRevision !== null
    && leftSnapshot.modelRevision > rightSnapshot.modelRevision, "the workbench branch has the deliberately larger counter");
  deepEqual(leftSnapshot.bytes, curationLater);
  deepEqual(rightSnapshot.bytes, curationBefore);
  leftDocument.dispose();
  left.workspace.dispose();
  rightDocument.dispose();
  right.workspace.dispose();

  const reopening = curationHarness(rootMain, undefined, retained);
  reopening.storeBackup(leftBackup.id, leftBytes);
  const branchPrefix = `${journalKey("memory-project", `/project/${curationPath}`)}\0branch:`;
  const orderedBranches = [...retained.entries()]
    .filter(([key, bytes]) => key.startsWith(branchPrefix) && decodeBackup(bytes).pending !== null)
    .sort(([left], [right]) => left.localeCompare(right));
  const rightBranchIndex = orderedBranches.findIndex(([, bytes]) => decodeBackup(bytes).historyId === rightSnapshot.historyId);
  ok(rightBranchIndex >= 0, "the selected right-hand branch is still present");
  reopening.chooseRecoverySource(`journal-${rightBranchIndex}`);
  reopening.chooseRecoverySource("journal");
  const recovered = await reopening.provider.openCustomDocument(reopening.uri(curationPath), leftBackup.id);
  deepEqual(recovered.model.serialize(), rightSnapshot.bytes, "a larger counter from a separate restored branch cannot silently win");
  deepEqual([...reopening.recoveryCopies.values()][0], leftSnapshot.bytes, "the losing branch remains accessible as a saved copy");
  recovered.dispose();
  reopening.workspace.dispose();
});

test("a stale recovery reader cannot delete a concurrently refreshed branch (#4677)", async () => {
  const retained = new Map<string, Uint8Array>();
  const first = curationHarness(rootMain, undefined, retained);
  const original = await first.provider.openCustomDocument(first.uri(curationPath), undefined);
  first.persistThenRefuseNextWrite();
  await first.publishCuration();
  await rejects(first.provider.revertCustomDocument(original), /durability is not confirmed/);
  const branchKey = journalKey("memory-project", first.uri(curationPath).path, original.recoveryHistoryId);
  const staleBytes = retained.get(branchKey);
  ok(staleBytes);

  const reopening = curationHarness(rootMain, undefined, retained);
  const writeStarted = Promise.withResolvers<void>();
  const finishWrite = Promise.withResolvers<void>();
  reopening.pauseNextJournalWrite(async () => {
    writeStarted.resolve();
    await finishWrite.promise;
  });
  const opening = reopening.provider.openCustomDocument(reopening.uri(curationPath), undefined);
  await writeStarted.promise;

  const edit = original.model.restoreVersion(curationLater, "Concurrent branch refresh during recovery");
  ok(edit.ok);
  original.didEdit(edit.editId);
  await original.refreshRefusedRevertBackup();
  const advancedBytes = retained.get(branchKey);
  ok(advancedBytes);
  ok(advancedBytes !== staleBytes && decodeBackup(advancedBytes).modelRevision! > decodeBackup(staleBytes).modelRevision!);
  deepEqual(decodeBackup(advancedBytes).bytes, curationLater);

  finishWrite.resolve();
  const recovered = await opening;
  equal(retained.get(branchKey), advancedBytes, "conditional retirement preserves the newer same-history journal");
  deepEqual(decodeBackup(retained.get(branchKey)!).bytes, curationLater);
  recovered.dispose();
  reopening.workspace.dispose();
  original.dispose();
  first.workspace.dispose();
});

test("ordinary custom-editor backups follow VS Code Move across workspace roots without transferring curation authority (#4728)", async () => {
  const source = curationHarness(rootMain);
  const document = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  const edit = document.model.restoreVersion(curationLater, "Ordinary edit before Move");
  ok(edit.ok);
  document.didEdit(edit.editId);
  const backup = await source.provider.backupCustomDocument(document, source.uri("backup/before-move"));
  const bytes = source.backupBytes(backup.id);
  ok(bytes);
  equal(decodeBackup(bytes).pending, null);
  document.dispose();
  source.workspace.dispose();

  const moved = curationHarness(rootMain, undefined, new Map(), { "Tiles/renamed.tst": curationBefore }, "/moved-project", "moved-project-id");
  moved.storeBackup(backup.id, bytes);
  const reopened = await moved.provider.openCustomDocument(moved.uri("Tiles/renamed.tst"), backup.id);
  deepEqual(reopened.model.serialize(), curationLater, "the moved resource keeps the unsaved backup bytes");
  equal(reopened.model.identity.path, "Tiles/renamed.tst");
  equal(moved.workspace.curationPending("Tiles/renamed.tst"), null, "cross-root Move does not carry reviewed curation authority");
  reopened.dispose();
  moved.workspace.dispose();
});
test("Undo advances recovery order when the retained journal refresh fails (#4690)", async () => {
  const retained = new Map<string, Uint8Array>();
  const first = curationHarness(rootMain, undefined, retained);
  const document = await first.provider.openCustomDocument(first.uri(curationPath), undefined);
  first.persistThenRefuseNextWrite();
  await first.publishCuration();
  await rejects(first.provider.revertCustomDocument(document), /durability is not confirmed/);

  const edit = document.model.restoreVersion(curationBefore, "Pixel edit before Undo");
  ok(edit.ok);
  document.didEdit(edit.editId);
  await document.refreshRefusedRevertBackup();
  const journalKeyForDocument = journalKey("memory-project", first.uri(curationPath).path, document.recoveryHistoryId);
  const staleJournal = retained.get(journalKeyForDocument);
  ok(staleJournal);

  const journalWriteStarted = Promise.withResolvers<void>();
  const releaseJournalWrite = Promise.withResolvers<void>();
  first.pauseNextJournalWrite(async () => {
    journalWriteStarted.resolve();
    await releaseJournalWrite.promise;
  });
  first.failNextJournalWrite();
  first.events.at(-1)!.undo();
  await journalWriteStarted.promise;
  const backupPromise = first.provider.backupCustomDocument(document, first.uri("undo-newer-backup"));
  releaseJournalWrite.resolve();
  const backup = await backupPromise;
  const freshBackup = first.backupBytes(backup.id);
  ok(freshBackup);
  deepEqual(retained.get(journalKeyForDocument), staleJournal, "the failed Undo journal refresh leaves only the older journal");
  ok(decodeBackup(freshBackup).modelRevision! > decodeBackup(staleJournal).modelRevision!, "the Undo snapshot outranks the old journal");
  document.dispose();
  first.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, retained);
  reopened.storeBackup(backup.id, freshBackup);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), backup.id);
  deepEqual(recovered.model.serialize(), curationAfter, "recovery keeps the pixels restored by Undo instead of reapplying the stale journal");
  recovered.dispose();
  reopened.workspace.dispose();
});

test("a curation workbench backup cannot lose its review guard under a different project-relative path (#4691)", async () => {
  const first = curationHarness(rootMain);
  const document = await first.provider.openCustomDocument(first.uri(curationPath), undefined);
  first.persistThenRefuseNextWrite();
  await first.publishCuration();
  await rejects(first.provider.revertCustomDocument(document), /durability is not confirmed/);
  const backup = await first.provider.backupCustomDocument(document, first.uri("guarded-backup"));
  const bytes = first.backupBytes(backup.id);
  ok(bytes);
  document.dispose();
  first.workspace.dispose();

  const nested = curationHarness(rootMain, undefined, new Map(), {}, "/project/Tiles", "memory-project");
  nested.storeBackup(backup.id, bytes);
  await rejects(
    nested.provider.openCustomDocument(nested.uri("curation.tst"), backup.id),
    /belongs to memory-project:Tiles\/curation\.tst, not memory-project:curation\.tst/,
  );
  equal(nested.workspace.documents().length, 0, "the mismatched backup is rejected before a document can Save or Save As");
  equal(nested.host.bytesOf("curation.tst")?.byteLength, curationBefore.byteLength, "the receiving project's disk bytes remain unchanged");
  deepEqual(nested.backupBytes(backup.id), bytes, "rejection retains the original workbench backup for reopening at its root");
  nested.workspace.dispose();
});

test("journal-only recovery signals native dirty state, preserves different-root legacy journals, then retires matching legacy on discard (#4679, #4680, #4692)", async () => {
  const retained = new Map<string, Uint8Array>();
  const original = curationHarness(rootMain, undefined, retained);
  const document = await original.provider.openCustomDocument(original.uri(curationPath), undefined);
  original.refuseNextWrite();
  await original.publishCuration();
  const originalBranchKey = journalKey("memory-project", original.uri(curationPath).path, document.recoveryHistoryId);
  const pending = original.workspace.curationPending(curationPath);
  ok(pending);
  const legacyBytes = encodeBackup(document.model, pending, document.recoveryBackupRevision);
  retained.set(original.uri(curationPath).path, legacyBytes);
  document.dispose();
  original.workspace.dispose();

  const nested = curationHarness(rootMain, undefined, retained, {}, "/project/Tiles", "memory-project");
  const nestedUri = nested.uri("curation.tst");
  const nestedDocument = await nested.provider.openCustomDocument(nestedUri, undefined);
  deepEqual(nestedDocument.model.serialize(), curationBefore, "a path mismatch opens disk data instead of adopting another root's authority");
  equal(nested.workspace.curationPending("curation.tst"), null);
  equal(retained.has(nestedUri.path), true, "the mismatched legacy journal is preserved for its original root");
  nestedDocument.dispose();
  nested.workspace.dispose();

  const restored = curationHarness(rootMain, undefined, retained);
  const restoredDocument = await restored.provider.openCustomDocument(restored.uri(curationPath), undefined);
  deepEqual(restoredDocument.model.serialize(), curationAfter);
  ok(restored.workspace.curationPending(curationPath));
  equal(restoredDocument.model.getSnapshot().dirty, true);
  restored.runDocumentOpenNotifications();
  equal(restored.contentChanges, 1, "the restored journal marks the workbench document dirty after open");
  equal(retained.has(restored.uri(curationPath).path), false, "the source legacy journal is retired after its branch copy is durable");
  equal(retained.has(originalBranchKey), false, "the source branch is retired after its replacement is durable");
  const restoredBranchKey = journalKey("memory-project", restored.uri(curationPath).path, restoredDocument.recoveryHistoryId);
  equal(retained.has(restoredBranchKey), true, "the migrated branch remains until authorized discard");
  await restored.provider.revertCustomDocument(restoredDocument);
  equal(restored.workspace.curationPending(curationPath), null);
  equal(retained.has(restoredBranchKey), false);
  equal(retained.has(restored.uri(curationPath).path), false);
  restoredDocument.dispose();
  restored.workspace.dispose();
  const afterDiscard = curationHarness(rootMain, undefined, retained);
  const clean = await afterDiscard.provider.openCustomDocument(afterDiscard.uri(curationPath), undefined);
  deepEqual(clean.model.serialize(), curationBefore, "a retired legacy journal cannot resurrect the explicitly discarded buffer");
  equal(afterDiscard.workspace.curationPending(curationPath), null);
  equal(clean.model.getSnapshot().dirty, false);
  clean.dispose();
  afterDiscard.workspace.dispose();
});
test("a scoped pre-branch v5 journal is retired after durable branch migration and cannot resurrect after discard (#4682)", async () => {
  const retained = new Map<string, Uint8Array>();
  const source = curationHarness(rootMain, undefined, retained);
  const sourceDocument = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const current = encodeBackup(sourceDocument.model, pending, sourceDocument.recoveryBackupRevision, false, sourceDocument.recoveryHistoryId);
  const v5 = asV5Backup(current);
  equal(decodeBackup(v5).historyId, null);
  const scopedKey = journalKey("memory-project", source.uri(curationPath).path);
  retained.clear(); // The migration fixture contains only the released pre-branch slot.
  retained.set(scopedKey, v5);
  sourceDocument.dispose();
  source.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, retained);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
  deepEqual(recovered.model.serialize(), curationAfter);
  ok(reopened.workspace.curationPending(curationPath));
  equal(retained.has(scopedKey), false, "the old scoped v5 bytes are deleted only after the branch replacement is durable");
  const branchKey = journalKey("memory-project", reopened.uri(curationPath).path, recovered.recoveryHistoryId);
  ok(retained.has(branchKey));
  await reopened.provider.revertCustomDocument(recovered);
  equal(reopened.workspace.curationPending(curationPath), null);
  equal(retained.has(branchKey), false);
  recovered.dispose();
  reopened.workspace.dispose();

  const cleanReopen = curationHarness(rootMain, undefined, retained);
  const clean = await cleanReopen.provider.openCustomDocument(cleanReopen.uri(curationPath), undefined);
  deepEqual(clean.model.serialize(), curationBefore);
  equal(cleanReopen.workspace.curationPending(curationPath), null);
  equal(clean.model.getSnapshot().dirty, false);
  clean.dispose();
  cleanReopen.workspace.dispose();
});
test("a scoped v5 legacy marker retires the URI-only source after branch migration and discard (#4682)", async () => {
  const retained = new Map<string, Uint8Array>();
  const source = curationHarness(rootMain, undefined, retained);
  const sourceDocument = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const marked = encodeBackup(sourceDocument.model, pending, sourceDocument.recoveryBackupRevision, true, sourceDocument.recoveryHistoryId);
  const v5 = asV5Backup(marked);
  const scopedKey = journalKey("memory-project", source.uri(curationPath).path);
  retained.clear();
  retained.set(scopedKey, v5);
  retained.set(source.uri(curationPath).path, v5);
  sourceDocument.dispose();
  source.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, retained);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
  deepEqual(recovered.model.serialize(), curationAfter);
  ok(reopened.workspace.curationPending(curationPath));
  equal(retained.has(reopened.uri(curationPath).path), false, "the embedded migration marker retires its URI-only predecessor");
  equal(retained.has(scopedKey), false, "the old scoped slot is retired only after durable branch migration");
  const branchKey = journalKey("memory-project", reopened.uri(curationPath).path, recovered.recoveryHistoryId);
  ok(retained.has(branchKey));
  await reopened.provider.revertCustomDocument(recovered);
  recovered.dispose();
  reopened.workspace.dispose();

  const cleanHost = curationHarness(rootMain, undefined, retained);
  const clean = await cleanHost.provider.openCustomDocument(cleanHost.uri(curationPath), undefined);
  deepEqual(clean.model.serialize(), curationBefore, "successful discard cannot be undone by the preserved pre-branch URI copy");
  equal(cleanHost.workspace.curationPending(curationPath), null);
  clean.dispose();
  cleanHost.workspace.dispose();
});

test("failed legacy deletion preserves its source while the exact replacement branch is retried (#4692)", async () => {
  const retained = new Map<string, Uint8Array>();
  const original = curationHarness(rootMain, undefined, retained);
  const originalDocument = await original.provider.openCustomDocument(original.uri(curationPath), undefined);
  original.refuseNextWrite();
  await original.publishCuration();
  const pending = original.workspace.curationPending(curationPath);
  ok(pending);
  const legacyBytes = encodeBackup(originalDocument.model, pending, originalDocument.recoveryBackupRevision);
  retained.set(original.uri(curationPath).path, legacyBytes);
  originalDocument.dispose();
  original.workspace.dispose();

  const recovered = curationHarness(rootMain, undefined, retained);
  recovered.failNextLegacyDelete();
  const recoveredDocument = await recovered.provider.openCustomDocument(recovered.uri(curationPath), undefined);
  ok(recovered.workspace.curationPending(curationPath));
  ok(recoveredDocument.recoveryJournalWasLegacy);
  deepEqual(retained.get(recovered.uri(curationPath).path), legacyBytes);
  const branchKey = journalKey("memory-project", recovered.uri(curationPath).path, recoveredDocument.recoveryHistoryId);
  const migratedBytes = retained.get(branchKey);
  ok(migratedBytes && migratedBytes.byteLength > 0, "the replacement branch is durable before source deletion");
  deepEqual(decodeBackup(migratedBytes).pending?.acceptedBuffer, curationAfter);

  recovered.failNextLegacyDelete();
  await rejects(() => recovered.provider.revertCustomDocument(recoveredDocument));
  equal(recovered.workspace.curationPending(curationPath), null);
  deepEqual(retained.get(recovered.uri(curationPath).path), legacyBytes, "failed cleanup preserves the exact legacy source");
  recoveredDocument.dispose();
  recovered.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, retained);
  reopened.failLegacyDeletes();
  const restored = await reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
  deepEqual(restored.model.serialize(), curationAfter, "a cleanup refusal never discards the accepted buffer");
  ok(reopened.workspace.curationPending(curationPath));
  reopened.allowLegacyDeletes();
  await reopened.provider.revertCustomDocument(restored);
  equal(reopened.workspace.curationPending(curationPath), null);
  equal(retained.has(reopened.uri(curationPath).path), false);
  equal(retained.has(journalKey("memory-project", reopened.uri(curationPath).path, restored.recoveryHistoryId)), false);
  restored.dispose();
  reopened.workspace.dispose();

  const cleanReopen = curationHarness(rootMain, undefined, retained);
  const clean = await cleanReopen.provider.openCustomDocument(cleanReopen.uri(curationPath), undefined);
  deepEqual(clean.model.serialize(), curationBefore);
  equal(cleanReopen.workspace.curationPending(curationPath), null);
  equal(clean.model.getSnapshot().dirty, false);
  clean.dispose();
  cleanReopen.workspace.dispose();
});
test("failed recovery branch deletion is surfaced and immediate restart restores authority for retry (#4692)", async () => {
  const retained = new Map<string, Uint8Array>();
  const original = curationHarness(rootMain, undefined, retained);
  const originalDocument = await original.provider.openCustomDocument(original.uri(curationPath), undefined);
  original.persistThenRefuseNextWrite();
  await original.publishCuration();
  const pending = original.workspace.curationPending(curationPath);
  ok(pending);
  const legacyBytes = encodeBackup(originalDocument.model, pending, originalDocument.recoveryBackupRevision);
  retained.clear(); // This fixture models only the released URI-scoped recovery format.
  retained.set(original.uri(curationPath).path, legacyBytes);
  originalDocument.dispose();
  original.workspace.dispose();

  const recovered = curationHarness(rootMain, undefined, retained);
  recovered.failNextLegacyDelete();
  const firstDocument = await recovered.provider.openCustomDocument(recovered.uri(curationPath), undefined);
  ok(firstDocument.recoveryJournalWasLegacy);
  recovered.failNextRecoveryDelete();
  await rejects(() => recovered.provider.revertCustomDocument(firstDocument), /simulated recovery branch deletion failure/);
  equal(recovered.workspace.curationPending(curationPath), null);
  const scopedKey = journalKey("memory-project", recovered.uri(curationPath).path, firstDocument.recoveryHistoryId);
  const retainedBackup = retained.get(scopedKey);
  ok(retainedBackup && retainedBackup.byteLength > 0, "failed branch deletion leaves the prior recovery copy intact");
  deepEqual(decodeBackup(retainedBackup).pending?.acceptedBuffer, curationAfter);
  deepEqual(retained.get(recovered.uri(curationPath).path), legacyBytes);
  firstDocument.dispose();
  recovered.workspace.dispose();

  const afterRestart = curationHarness(rootMain, undefined, retained);
  afterRestart.failLegacyDeletes();
  const document = await afterRestart.provider.openCustomDocument(afterRestart.uri(curationPath), undefined);
  deepEqual(document.model.serialize(), curationAfter, "immediate restart restores the accepted buffer after cleanup refusal");
  const recoveredPending = afterRestart.workspace.curationPending(curationPath);
  ok(recoveredPending);
  deepEqual(recoveredPending.acceptedBuffer, curationAfter);

  afterRestart.allowLegacyDeletes();
  await afterRestart.provider.revertCustomDocument(document);
  equal(afterRestart.workspace.curationPending(curationPath), null);
  equal(retained.has(journalKey("memory-project", afterRestart.uri(curationPath).path, document.recoveryHistoryId)), false);
  equal(retained.has(afterRestart.uri(curationPath).path), false);
  document.dispose();
  afterRestart.workspace.dispose();
  equal(retained.has(journalKey("memory-project", afterRestart.uri(curationPath).path, document.recoveryHistoryId)), false, "the explicitly discarded active branch is deleted");
  const pendingBranchCopies = [...retained.entries()]
    .filter(([key, bytes]) => key.startsWith(`${journalKey("memory-project", afterRestart.uri(curationPath).path)}\0branch:`)
      && bytes.byteLength > 0 && decodeBackup(bytes).pending !== null);
  equal(pendingBranchCopies.length, 0, `successful discard retires this URI's recovery authority; unexpected copies: ${pendingBranchCopies.map(([key, bytes]) => `${key} (${decodeBackup(bytes).historyId})`).join(", ")}`);

  const cleanReopen = curationHarness(rootMain, undefined, retained);
  const clean = await cleanReopen.provider.openCustomDocument(cleanReopen.uri(curationPath), undefined);
  deepEqual(clean.model.serialize(), curationBefore);
  equal(cleanReopen.workspace.curationPending(curationPath), null);
  equal(clean.model.getSnapshot().dirty, false);
  clean.dispose();
  cleanReopen.workspace.dispose();
});
test("nested tombstone blocks open while preserving a foreign parent legacy journal (#4692)", async () => {
  const retained = new Map<string, Uint8Array>();
  const parent = curationHarness(rootMain, undefined, retained, {}, "/project", "parent-project");
  const parentDocument = await parent.provider.openCustomDocument(parent.uri(curationPath), undefined);
  parent.refuseNextWrite();
  equal((await parent.publishCuration()).status, "failed");
  const parentPending = parent.workspace.curationPending(curationPath);
  ok(parentPending);
  const parentUri = parent.uri(curationPath);
  const parentLegacy = encodeBackup(parentDocument.model, parentPending, parentDocument.recoveryBackupRevision);
  retained.set(parentUri.path, parentLegacy);
  parentDocument.dispose();
  parent.workspace.dispose();

  const nestedRoot = "/project/Tiles";
  const nestedProjectId = "nested-project";
  const nestedBackupFixture = curationHarness(rootMain, undefined, new Map(), {}, nestedRoot, nestedProjectId);
  const fixtureDocument = await nestedBackupFixture.provider.openCustomDocument(nestedBackupFixture.uri("curation.tst"), undefined);
  const backup = await nestedBackupFixture.provider.backupCustomDocument(fixtureDocument, nestedBackupFixture.uri("backup"));
  const backupBytes = nestedBackupFixture.backupBytes(backup.id);
  ok(backupBytes);
  fixtureDocument.dispose();
  nestedBackupFixture.workspace.dispose();

  const nested = curationHarness(rootMain, undefined, retained, {}, nestedRoot, nestedProjectId);
  const nestedUri = nested.uri("curation.tst");
  const nestedScopedKey = journalKey(nestedProjectId, nestedUri.path);
  retained.set(nestedScopedKey, new Uint8Array());
  nested.storeBackup(backup.id, backupBytes);
  await rejects(() => nested.provider.openCustomDocument(nestedUri, backup.id));
  equal(retained.get(nestedScopedKey)?.byteLength, 0, "an unowned tombstone remains while a foreign legacy file exists");
  deepEqual(retained.get(parentUri.path), parentLegacy, "nested recovery cannot delete the parent's recovery data");
  nested.workspace.dispose();

  const reopenedParent = curationHarness(rootMain, undefined, retained, {}, "/project", "parent-project");
  const recoveredParent = await reopenedParent.provider.openCustomDocument(parentUri, undefined);
  deepEqual(recoveredParent.model.serialize(), curationAfter);
  ok(reopenedParent.workspace.curationPending(curationPath), "the actual owner can still recover the preserved legacy journal");
  equal(retained.has(parentUri.path), false, "the owner retires its legacy copy after scoped recovery is durable");
  recoveredParent.dispose();
  reopenedParent.workspace.dispose();

  const reopenedNested = curationHarness(rootMain, undefined, retained, {}, nestedRoot, nestedProjectId);
  const cleanNested = await reopenedNested.provider.openCustomDocument(nestedUri, undefined);
  deepEqual(cleanNested.model.serialize(), curationBefore);
  equal(reopenedNested.workspace.curationPending("curation.tst"), null);
  equal(retained.has(nestedScopedKey), false, "the nested tombstone retires once the foreign legacy file is gone");
  cleanNested.dispose();
  reopenedNested.workspace.dispose();
});
test("nested discard tombstone blocks open until a foreign parent legacy journal is retired (#4692)", async () => {
  const retained = new Map<string, Uint8Array>();
  const parent = curationHarness(rootMain, undefined, retained, {}, "/project", "parent-project");
  const parentDocument = await parent.provider.openCustomDocument(parent.uri(curationPath), undefined);
  parent.refuseNextWrite();
  equal((await parent.publishCuration()).status, "failed");
  const parentPending = parent.workspace.curationPending(curationPath);
  ok(parentPending);
  const parentUri = parent.uri(curationPath);
  const parentLegacy = encodeBackup(parentDocument.model, parentPending, parentDocument.recoveryBackupRevision);
  retained.set(parentUri.path, parentLegacy);
  parentDocument.dispose();
  parent.workspace.dispose();

  const nested = curationHarness(rootMain, undefined, retained, {}, "/project/Tiles", "nested-project");
  const nestedUri = nested.uri("curation.tst");
  const nestedScopedKey = journalKey("nested-project", nestedUri.path);
  retained.set(nestedScopedKey, new Uint8Array());
  await rejects(() => nested.provider.openCustomDocument(nestedUri, undefined));
  equal(retained.get(nestedScopedKey)?.byteLength, 0, "an unowned tombstone remains while a foreign legacy file exists");
  deepEqual(retained.get(parentUri.path), parentLegacy, "nested tombstone cleanup must not delete the parent's recovery data");
  nested.workspace.dispose();

  const reopenedParent = curationHarness(rootMain, undefined, retained, {}, "/project", "parent-project");
  const recoveredParent = await reopenedParent.provider.openCustomDocument(parentUri, undefined);
  deepEqual(recoveredParent.model.serialize(), curationAfter);
  ok(reopenedParent.workspace.curationPending(curationPath), "the actual owner can still recover the preserved legacy journal");
  equal(retained.has(parentUri.path), false);
  recoveredParent.dispose();
  reopenedParent.workspace.dispose();

  const reopenedNested = curationHarness(rootMain, undefined, retained, {}, "/project/Tiles", "nested-project");
  const clean = await reopenedNested.provider.openCustomDocument(reopenedNested.uri("curation.tst"), undefined);
  deepEqual(clean.model.serialize(), curationBefore);
  equal(reopenedNested.workspace.curationPending("curation.tst"), null);
  equal(retained.has(nestedScopedKey), false);
  clean.dispose();
  reopenedNested.workspace.dispose();
});

test("nested workbench recovery never migrates a parent-root legacy journal (#4692)", async () => {
  const retained = new Map<string, Uint8Array>();
  const parent = curationHarness(rootMain, undefined, retained);
  const parentDocument = await parent.provider.openCustomDocument(parent.uri(curationPath), undefined);
  parent.refuseNextWrite();
  equal((await parent.publishCuration()).status, "failed");
  const parentPending = parent.workspace.curationPending(curationPath);
  ok(parentPending);
  const parentLegacyKey = parent.uri(curationPath).path;
  retained.set(parentLegacyKey, encodeBackup(parentDocument.model, parentPending, parentDocument.recoveryBackupRevision));
  parentDocument.dispose();
  parent.workspace.dispose();

  const nested = curationHarness(rootMain, undefined, retained, {}, "/project/Tiles", "memory-project");
  const nestedUri = nested.uri("curation.tst");
  const nestedDocument = await nested.provider.openCustomDocument(nestedUri, undefined);
  nested.refuseNextWrite();
  equal((await nested.publishCuration(curationBefore, curationAfter, curationBefore)).status, "failed");
  const nestedPending = nested.workspace.curationPending("curation.tst");
  ok(nestedPending);
  const workbenchBackup = await nested.provider.backupCustomDocument(nestedDocument, nested.uri("nested-backup"));
  const workbenchBackupBytes = nested.backupBytes(workbenchBackup.id);
  ok(workbenchBackupBytes);
  const nestedJournalKey = journalKey("memory-project", nestedUri.path);
  retained.delete(nestedJournalKey);
  nestedDocument.dispose();
  nested.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, retained, {}, "/project/Tiles", "memory-project");
  reopened.storeBackup(workbenchBackup.id, workbenchBackupBytes);
  const recovered = await reopened.provider.openCustomDocument(nestedUri, workbenchBackup.id);
  deepEqual(recovered.model.serialize(), curationAfter);
  ok(reopened.workspace.curationPending("curation.tst"));
  ok(retained.has(parentLegacyKey), "the valid nested workbench backup cannot consume another root's URI-only journal");
  equal(decodeBackup(retained.get(parentLegacyKey)!).pending?.path, curationPath);
  recovered.dispose();
  reopened.workspace.dispose();
});

test("v5 provider recovery preserves A through B and C refusals, including live and recovered discard guards (#4693)", async () => {
  const source = curationHarness(rootMain);
  const document = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  source.persistThenRefuseNextWrite();
  equal((await source.publishCuration()).status, "failed", "A is persisted without a durability receipt");
  source.refuseNextWrite();
  equal((await source.publishCuration(curationAfter, curationLater, curationAfter)).status, "failed", "replacement B is refused");
  deepEqual(source.host.bytesOf(curationPath), curationAfter, "B refusal leaves A on disk");
  source.refuseNextWrite();
  equal((await source.publishCuration(curationLater, curationLatest, curationAfter)).status, "failed", "replacement C is refused");
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  deepEqual(pending.acceptedBuffer, curationLatest);
  deepEqual(pending.priorUnreceiptedBuffer, curationAfter, "A remains the guarded disk candidate after both replacements");
  deepEqual(source.host.bytesOf(curationPath), curationAfter);
  await rejects(source.provider.revertCustomDocument(document), /durability is not confirmed/);
  deepEqual(document.model.serialize(), curationLatest, "a live discard cannot replace the C buffer with unreceipted A");

  const backup = await source.provider.backupCustomDocument(document, source.uri("backup"));
  const backupBytes = source.backupBytes(backup.id);
  ok(backupBytes);
  deepEqual(decodeBackup(backupBytes).pending?.priorUnreceiptedBuffer, curationAfter);
  document.dispose();
  source.workspace.dispose();

  const recovered = curationHarness(rootMain, undefined, new Map(), { [curationPath]: curationAfter });
  recovered.storeBackup(backup.id, backupBytes);
  const restored = await recovered.provider.openCustomDocument(recovered.uri(curationPath), backup.id);
  deepEqual(restored.model.serialize(), curationLatest);
  await rejects(recovered.provider.revertCustomDocument(restored), /durability is not confirmed/);
  deepEqual(restored.model.serialize(), curationLatest, "a recovered discard preserves C");
  deepEqual(recovered.host.bytesOf(curationPath), curationAfter, "A remains unchanged and guarded on disk");
  const restoredPending = recovered.workspace.curationPending(curationPath);
  ok(restoredPending);
  deepEqual(restoredPending.acceptedBuffer, curationLatest);
  deepEqual(restoredPending.priorUnreceiptedBuffer, curationAfter);
  restored.dispose();
  recovered.workspace.dispose();
});

test("successful discard retires recovery before a failed editor refresh (#4681)", async () => {
  const retained = new Map<string, Uint8Array>();
  const original = curationHarness(rootMain, undefined, retained);
  const originalDocument = await original.provider.openCustomDocument(original.uri(curationPath), undefined);
  original.persistThenRefuseNextWrite();
  await original.publishCuration();
  await rejects(original.provider.revertCustomDocument(originalDocument), /durability is not confirmed/);
  originalDocument.dispose();
  original.workspace.dispose();

  const f = curationHarness(rootMain, undefined, retained);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  const view = document.attachWebview(async (requestId, reason) => {
    if (reason === "query") document.viewSettled(requestId);
    return true;
  });
  const reverting = f.provider.revertCustomDocument(document);
  await Promise.race([f.expireNextSettleTimer(), reverting.then(() => { throw new Error("Discard completed before the editor refresh timed out."); }, (error: unknown) => { throw error; })]);
  await rejects(reverting, /discarded, but its editor could not be refreshed/);
  equal(f.workspace.curationPending(curationPath), null);
  equal(retained.has(journalKey("memory-project", f.uri(curationPath).path)), false);
  deepEqual(f.host.bytesOf(curationPath), curationBefore);
  view();
  document.dispose();
  f.workspace.dispose();
  const restarted = curationHarness(rootMain, undefined, retained);
  const clean = await restarted.provider.openCustomDocument(restarted.uri(curationPath), undefined);
  deepEqual(clean.model.serialize(), curationBefore);
  equal(clean.model.getSnapshot().dirty, false);
  equal(restarted.workspace.curationPending(curationPath), null);
  clean.dispose();
  restarted.workspace.dispose();
});

test("journal refresh failure does not prevent a VS Code backup (#4682)", async () => {
  const retained = new Map<string, Uint8Array>();
  const f = curationHarness(rootMain, undefined, retained);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  f.persistThenRefuseNextWrite();
  await f.publishCuration();
  await rejects(f.provider.revertCustomDocument(document), /durability is not confirmed/);
  const newer = document.model.restoreVersion(curationBefore, "Buffer newer than retained journal");
  ok(newer.ok);
  document.didEdit(newer.editId);
  await document.refreshRefusedRevertBackup();
  f.failNextJournalWrite();
  const backup = await f.provider.backupCustomDocument(document, f.uri("journal-write-failure"));
  const bytes = f.backupBytes(backup.id);
  ok(bytes);
  deepEqual(decodeBackup(bytes).bytes, curationBefore, "the primary workbench backup contains the latest buffer");
  ok(f.errors.some((message) => message.includes("simulated journal storage failure")));
  await backup.delete();
  document.dispose();
  f.workspace.dispose();
});


test("opening a valid backup survives a malformed reviewed baseline and revokes exact authority (#4528)", async () => {
  const source = curationHarness(rootMain);
  const sourceDocument = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  const accepted = sourceDocument.model.restoreVersion(curationAfter, "Accepted buffer");
  ok(accepted.ok);
  const malformedDisk = Uint8Array.of(0);
  const backup = encodeBackup(sourceDocument.model, {
    path: curationPath,
    groupId: "malformed-reviewed-baseline",
    acceptedEditId: accepted.editId,
    acceptedRevision: sourceDocument.model.editRevision,
    priorUnreceiptedBuffer: null,
    acceptedBuffer: sourceDocument.model.serialize(),
    reviewedDisk: malformedDisk,
    authorityExactAtBackup: true,
  });
  sourceDocument.dispose();
  source.workspace.dispose();

  const receiving = curationHarness(rootMain, undefined, new Map(), { [curationPath]: malformedDisk });
  receiving.storeBackup("malformed-reviewed-baseline", backup);
  const recovered = await receiving.provider.openCustomDocument(receiving.uri(curationPath), "malformed-reviewed-baseline");
  deepEqual(recovered.model.serialize(), curationAfter, "the provider opens backed-up document bytes instead of the malformed baseline");
  const pending = receiving.workspace.curationPending(curationPath);
  ok(pending);
  equal(pending.authorityExactAtBackup, false, "malformed baseline invalidates stale exact discard authority");
  ok(recovered.model.getSnapshot().conflict);
  deepEqual(receiving.host.bytesOf(curationPath), malformedDisk, "opening recovery does not overwrite malformed disk bytes");
  recovered.dispose();
  receiving.workspace.dispose();
});

test("binary backups exactly round-trip reviewed sections with bounded overhead and read released formats (#4529)", async () => {

  const f = curationHarness(rootMain);
  const editedDocument = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  f.persistThenRefuseNextWrite();
  await f.publishCuration();
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);

  const priorUnreceiptedBuffer = Uint8Array.of(0, 128, 255, 0);
  const pendingWithPrior = { ...pending, priorUnreceiptedBuffer };
  const encoded = encodeBackup(editedDocument.model, pendingWithPrior, editedDocument.recoveryBackupRevision, true);
  const decoded = decodeBackup(encoded);
  deepEqual(decoded.bytes, editedDocument.model.serialize(), "document pixels round-trip without conversion");
  deepEqual(decoded.pending?.acceptedBuffer, pending.acceptedBuffer, "accepted buffer is an exact binary section");
  deepEqual(decoded.pending?.reviewedDisk, pending.reviewedDisk, "reviewed disk is an exact binary section");
  deepEqual(decoded.pending?.priorUnreceiptedBuffer, priorUnreceiptedBuffer, "earlier unreceipted bytes are an exact binary section");
  equal(decoded.pending?.path, pending.path);
  equal(decoded.pending?.groupId, pending.groupId);
  equal(decoded.pending?.acceptedEditId, pending.acceptedEditId);
  equal(decoded.legacyJournal, true, "the migration marker survives a hot-exit backup");
  const reviewedDisk = pending.reviewedDisk;
  ok(reviewedDisk);
  const payloadLength = editedDocument.model.serialize().byteLength + pending.acceptedBuffer.byteLength + reviewedDisk.byteLength + priorUnreceiptedBuffer.byteLength;
  const envelopeOverhead = encoded.byteLength - payloadLength;
  ok(envelopeOverhead > 0 && envelopeOverhead < 512, `small fixture envelope overhead is bounded (${envelopeOverhead} bytes)`);
  const encoder = new TextEncoder();
  const v4Metadata = encoder.encode(JSON.stringify({
    held: {},
    modelRevision: editedDocument.recoveryBackupRevision,
    pending: {
      path: pending.path,
      groupId: pending.groupId,
      acceptedEditId: pending.acceptedEditId,
      acceptedRevision: pending.acceptedRevision,
      documentLength: decoded.bytes.byteLength,
      acceptedBufferLength: pending.acceptedBuffer.byteLength,
      reviewedDiskLength: reviewedDisk.byteLength,
      authorityExactAtBackup: false,
    },
  }));
  const v4Prefix = encoder.encode("TKR-DOCUMENT-BACKUP-4\n");
  const v4HeaderLength = new Uint8Array(4);
  new DataView(v4HeaderLength.buffer).setUint32(0, v4Metadata.byteLength, true);
  const v4 = new Uint8Array(v4Prefix.byteLength + v4HeaderLength.byteLength + v4Metadata.byteLength + payloadLength - priorUnreceiptedBuffer.byteLength);
  let v4Offset = 0;
  for (const part of [v4Prefix, v4HeaderLength, v4Metadata, decoded.bytes, pending.acceptedBuffer, reviewedDisk]) {
    v4.set(part, v4Offset);
    v4Offset += part.byteLength;
  }
  const v4Decoded = decodeBackup(v4);
  deepEqual(v4Decoded.pending?.priorUnreceiptedBuffer, null, "version 4 backups decode an explicit absent prior buffer");
  equal(v4Decoded.legacyJournal, false);

  const bare = decodeBackup(curationBefore);
  deepEqual(bare.bytes, curationBefore);
  deepEqual(bare.held, {});
  equal(bare.pending, null);

  const payload = encoder.encode("legacy document bytes");
  const heldHeader = encoder.encode(`TKR-HELD-TEXT-1\n${JSON.stringify({ ProjectName: { text: "draft", message: "review required" } })}\n`);
  const legacyHeld = new Uint8Array(heldHeader.byteLength + payload.byteLength);
  legacyHeld.set(heldHeader);
  legacyHeld.set(payload, heldHeader.byteLength);
  const heldDecoded = decodeBackup(legacyHeld);
  deepEqual(heldDecoded.bytes, payload);
  deepEqual(heldDecoded.held, { ProjectName: { text: "draft", message: "review required" } });
  equal(heldDecoded.pending, null);

  editedDocument.dispose();
  f.workspace.dispose();
});

test("registered VS Code board command saves an edit through the workbench and native Undo survives close/reopen", async () => {
  const path = "Boards/Entry.brd";
  const copyPath = "Boards/Entry.pixels.brd";
  const harness = boardUpgradeHarness({ [path]: boardExample }, copyPath);
  const originalBytes = harness.host.bytesOf(path);
  ok(originalBytes);
  await harness.executeCommand("tkr.upgradeBoardTileToPixel", harness.makeUri(`/project/${path}`));

  const copyUri = harness.makeUri(`/project/${copyPath}`);
  const copy = harness.provider.openDocument(copyUri);
  ok(copy, `copy was not opened; openWith=${harness.openedWith.length}, errors=${harness.errors.join("; ")}`);
  equal(harness.openedWith[0]?.viewType, "tkr.board", "the copy is explicitly opened with the board editor");
  equal(harness.openedWith[0]?.uri.toString(), copyUri.toString());
  equal(copy.model.getSnapshot().edits.length, 1, "the registered action applies one board-model edit");
  equal(harness.workbenchSaves, 1, "the command saves through the VS Code workbench");
  equal(harness.events.length, 1, "the command registers one native undo edit");
  ok(harness.host.bytesOf(copyPath), "the converted copy was saved");
  deepEqual(harness.host.bytesOf(path), originalBytes, "the original remains unchanged");

  harness.events[0]!.undo();
  deepEqual(copy.model.serialize(), boardExample, "native Undo reverses the saved coordinate edit");
  equal(copy.model.getSnapshot().dirty, true, "undo after save is dirty, not lost behind the VS Code savepoint");
  const savedUndo = await copy.saveThroughWorkbench();
  ok(savedUndo.ok, savedUndo.ok ? "" : savedUndo.failure.message);
  copy.dispose();
  const reopened = await harness.provider.openCustomDocument(copyUri, undefined);
  deepEqual(reopened.model.serialize(), boardExample, "closing and reopening preserves the undo result");
  reopened.dispose();
  harness.provider.workspaceFor({ uri: harness.root, key: "memory-project" }).workspace.dispose();
  deepEqual(harness.errors, []);
});

test("registered VS Code pre-vector command from a modern-board URI selects a legacy board", async () => {
  const oldBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor2.brd", import.meta.url)));
  const modernPath = "Boards/Modern.brd";
  const oldPath = "Boards/Old.brd";
  const copyPath = "Boards/Old.upgraded.brd";
  const harness = boardUpgradeHarness(
    { [modernPath]: boardExample, [oldPath]: oldBytes },
    copyPath,
    oldPath,
  );
  const originalModernBytes = harness.host.bytesOf(modernPath);
  const originalOldBytes = harness.host.bytesOf(oldPath);
  ok(originalModernBytes);
  ok(originalOldBytes);
  await harness.executeCommand("tkr.upgradePreVectorBoard", harness.makeUri(`/project/${modernPath}`));
  const copyUri = harness.makeUri(`/project/${copyPath}`);
  const copy = harness.provider.openDocument(copyUri);
  ok(copy, `selected board was not copied; openWith=${harness.openedWith.length}, errors=${harness.errors.join("; ")}`);
  equal(harness.openedWith[0]?.viewType, "tkr.board");
  deepEqual(harness.host.bytesOf(oldPath), originalOldBytes);
  deepEqual(harness.host.bytesOf(modernPath), originalModernBytes);
  ok(harness.host.bytesOf(copyPath));
  equal(copy.model.kind, "board");
  deepEqual(harness.errors, []);
  copy.dispose();
  harness.provider.workspaceFor({ uri: harness.root, key: "memory-project" }).workspace.dispose();
});
test("browser marks persist across one game's documents without leaking to another game", async () => {
  const mainA = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  const mainB = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "B" });
  ok(mainA.ok, mainA.ok ? "" : mainA.error.message);
  ok(mainB.ok, mainB.ok ? "" : mainB.error.message);
  const harness = boardUpgradeHarness({
    "Main/A.gam": mainA.value,
    "Main/B.gam": mainB.value,
    "Game/A/Boards/first.brd": boardExample,
    "Game/A/Boards/second.brd": boardExample,
    "Game/B/Boards/first.brd": boardExample,
  }, "Boards/copy.brd");
  const firstA = await harness.provider.openCustomDocument(harness.makeUri("/project/Game/A/Boards/first.brd"), undefined);
  const firstB = await harness.provider.openCustomDocument(harness.makeUri("/project/Game/B/Boards/first.brd"), undefined);
  firstA.browserSession.update({ autotileMarks: ["field.tst"] });
  ok(firstA.browserSession !== firstB.browserSession, "the main game identities own separate browser sessions");
  deepEqual(firstB.browserSession.getSnapshot().autotileMarks, []);
  firstA.dispose();
  const secondA = await harness.provider.openCustomDocument(harness.makeUri("/project/Game/A/Boards/second.brd"), undefined);
  equal(secondA.browserSession, firstA.browserSession, "a game session survives closing its last document");
  deepEqual(secondA.browserSession.getSnapshot().autotileMarks, ["field.tst"]);
  firstB.dispose();
  secondA.dispose();
  harness.provider.workspaceFor({ uri: harness.root, key: "memory-project" }).workspace.dispose();
});
test("nested VS Code board discovery keeps the most-specific owner for a board found under parent and child roots", async () => {
  const oldBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor2.brd", import.meta.url)));
  const mainA = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  const mainB = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A/Boards/Region" });
  ok(mainA.ok, mainA.ok ? "" : mainA.error.message);
  ok(mainB.ok, mainB.ok ? "" : mainB.error.message);
  const nestedPath = "Game/A/Boards/Region/Boards/Old.brd";
  const copyPath = "Game/A/Boards/Region/Boards/Old.upgraded.brd";
  const harness = boardUpgradeHarness({
    "Main/A.gam": mainA.value,
    "Main/B.gam": mainB.value,
    "Boards/Modern.brd": boardExample,
    [nestedPath]: oldBytes,
  }, copyPath, nestedPath);
  await harness.executeCommand("tkr.upgradePreVectorBoard", harness.makeUri("/project/Boards/Modern.brd"));
  ok(harness.host.bytesOf(copyPath), `nested board was not copied; errors=${harness.errors.join("; ")}`);
  deepEqual(harness.host.bytesOf(nestedPath), oldBytes, "the nested source remains unchanged");
  deepEqual(harness.errors, []);
  harness.provider.openDocument(harness.makeUri(`/project/${copyPath}`))?.dispose();
  harness.provider.workspaceFor({ uri: harness.root, key: "memory-project" }).workspace.dispose();
});
test("VS Code upgrade refuses a copy in a nested game's project root even when it is inside the parent Boards folder", async () => {
  const oldBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor2.brd", import.meta.url)));
  const mainA = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  const mainB = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A/Boards/Region" });
  ok(mainA.ok, mainA.ok ? "" : mainA.error.message);
  ok(mainB.ok, mainB.ok ? "" : mainB.error.message);
  const source = "Game/A/Boards/Old.brd";
  const destination = "Game/A/Boards/Region/Copy.brd";
  const harness = boardUpgradeHarness({
    "Main/A.gam": mainA.value,
    "Main/B.gam": mainB.value,
    "Boards/Modern.brd": boardExample,
    "Game/A/Boards/Region/Prg/start.prg": new Uint8Array([1]),
    [source]: oldBytes,
  }, destination, source);
  await harness.executeCommand("tkr.upgradePreVectorBoard", harness.makeUri("/project/Boards/Modern.brd"));
  equal(harness.host.bytesOf(destination), undefined);
  deepEqual(harness.host.bytesOf(source), oldBytes);
  ok(harness.errors.some((message) => /owning game/.test(message)));
  harness.provider.workspaceFor({ uri: harness.root, key: "memory-project" }).workspace.dispose();
});

test("VS Code upgrade refuses a destination that would activate a missing nested game's declared root", async () => {
  const oldBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor2.brd", import.meta.url)));
  const mainA = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  const mainB = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A/Boards/Future" });
  ok(mainA.ok, mainA.ok ? "" : mainA.error.message);
  ok(mainB.ok, mainB.ok ? "" : mainB.error.message);
  const source = "Game/A/Boards/Region/Old.brd";
  const destination = "Game/A/Boards/Future/Boards/Copy.brd";
  const harness = boardUpgradeHarness({
    "Main/A.gam": mainA.value,
    "Main/B.gam": mainB.value,
    "Boards/Modern.brd": boardExample,
    [source]: oldBytes,
  }, destination, source);
  await harness.executeCommand("tkr.upgradePreVectorBoard", harness.makeUri("/project/Boards/Modern.brd"));
  equal(harness.host.bytesOf(destination), undefined);
  deepEqual(harness.host.bytesOf(source), oldBytes);
  ok(harness.errors.some((message) => /owning game/.test(message)), harness.errors.join("; "));
  harness.provider.workspaceFor({ uri: harness.root, key: "memory-project" }).workspace.dispose();
});

test("VS Code upgrade keeps loose Boards ownership when a declared game folder is still absent", async () => {
  const oldBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor2.brd", import.meta.url)));
  const main = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  ok(main.ok, main.ok ? "" : main.error.message);
  const source = "Boards/Old.brd";
  const destination = "Boards/Copy.brd";
  const harness = boardUpgradeHarness({
    "Main/A.gam": main.value,
    "Boards/Modern.brd": boardExample,
    [source]: oldBytes,
  }, destination, source);
  await harness.executeCommand("tkr.upgradePreVectorBoard", harness.makeUri("/project/Boards/Modern.brd"));
  ok(harness.host.bytesOf(destination), `loose board copy was refused; errors=${harness.errors.join("; ")}`);
  deepEqual(harness.host.bytesOf(source), oldBytes);
  deepEqual(harness.errors, []);
  harness.provider.openDocument(harness.makeUri(`/project/${destination}`))?.dispose();
  harness.provider.workspaceFor({ uri: harness.root, key: "memory-project" }).workspace.dispose();
});

test("VS Code pre-vector picker refuses distinct board paths that collide after case folding", async () => {
  const oldBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor2.brd", import.meta.url)));
  const modernPath = "Boards/Modern.brd";
  const upperPath = "Boards/Old.brd";
  const lowerPath = "Boards/old.brd";
  const destination = "Boards/Old.upgraded.brd";
  const harness = boardUpgradeHarness({
    [modernPath]: boardExample,
    [upperPath]: oldBytes,
    [lowerPath]: oldBytes,
  }, destination, upperPath);
  const originalList = harness.host.fs.listProject.bind(harness.host.fs);
  Object.defineProperty(harness.host.fs, "listProject", {
    configurable: true,
    value: async (projectId: string, path: string) => {
      const result = await originalList(projectId, path);
      if (!result.ok || path.toLowerCase() !== "boards") return result;
      return {
        ok: true,
        value: [...result.value.filter(({ name }) => name !== lowerPath.split("/").at(-1)), { name: "old.brd", kind: "file" as const }],
      };
    },
  });
  await harness.executeCommand("tkr.upgradePreVectorBoard", harness.makeUri(`/project/${modernPath}`));
  equal(harness.host.bytesOf(destination), undefined);
  deepEqual(harness.host.bytesOf(upperPath), oldBytes);
  deepEqual(harness.host.bytesOf(lowerPath), oldBytes);
  ok(harness.errors.some((message) => /differ only by case/.test(message)));
  harness.provider.workspaceFor({ uri: harness.root, key: "memory-project" }).workspace.dispose();
});

test("VS Code refuses a board owned by a nested game when it lies outside that game's Boards folder", async () => {
  const oldBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor2.brd", import.meta.url)));
  const mainA = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  const mainB = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A/Boards/Region" });
  ok(mainA.ok, mainA.ok ? "" : mainA.error.message);
  ok(mainB.ok, mainB.ok ? "" : mainB.error.message);
  const source = "Game/A/Boards/Region/Outside.brd";
  const destination = "Game/A/Boards/Region/Copy.brd";
  const harness = boardUpgradeHarness({
    "Main/A.gam": mainA.value,
    "Main/B.gam": mainB.value,
    "Boards/Modern.brd": boardExample,
    "Game/A/Boards/Region/Prg/start.prg": new Uint8Array([1]),
    [source]: oldBytes,
  }, destination, source);
  await harness.executeCommand("tkr.upgradeBoardTileToPixel", harness.makeUri(`/project/${source}`));
  equal(harness.host.bytesOf(destination), undefined);
  deepEqual(harness.host.bytesOf(source), oldBytes);
  ok(harness.errors.some((message) => /not a board inside an open project folder/.test(message)));
  harness.provider.workspaceFor({ uri: harness.root, key: "memory-project" }).workspace.dispose();
});
