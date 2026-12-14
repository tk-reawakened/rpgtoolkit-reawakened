// The provider's own lifecycles carry the history sink (#2836): a recovered save and a Save As over an existing destination
// both keep the version they replace, read back through the destination's timeline.
import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createEmptyMainFile, readTileset, writeMainFile } from "@tk-reawakened/editor-model/testing";
import { asMainDocument, createDocumentWorkspace, createRecoveryPreviewProtocol, kindById } from "@tk-reawakened/editor-model";
import { platformError } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { recoverMainDocument, resolveRecoveryConflict } from "@tk-reawakened/host-vscode/testing";
import { createGameEditorProvider, RecoveryCleanupPendingError, type GameDocument, type GameEditEvent, type GameEditorPort, type GameEditorProvider, type UriLike } from "../src/custom-editor.ts";
import { registerBoardUpgradeCommands } from "../src/board-upgrade-commands.ts";
import { createVscodeTilesetCurationPort } from "../src/tileset-curation-host.ts";
import { decodeBackup, encodeBackup } from "../src/document-backup.ts";
import { createRecoveryBranchHeads, readRecoveryBranches, recoveryBranchIdentity, writeRecoveryBranch, type RecoveryBranch, type RecoveryBranchFiles } from "../src/recovery-branches.ts";
import type { BridgeMessage } from "../src/document-bridge.ts";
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

test("disposing a native document during a multi-round save retains its registration through the final write", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(PATH), undefined);
  ok(f.workspace.documents().includes(document.model), "the native custom document is registered in its workspace");
  ok(document.model.apply({ type: "set-game-title", title: "First save round" }).ok);
  const firstStarted = Promise.withResolvers<void>();
  const finishFirst = Promise.withResolvers<void>();
  const secondStarted = Promise.withResolvers<void>();
  const finishSecond = Promise.withResolvers<void>();
  f.pauseNextDocumentWrite(async () => {
    firstStarted.resolve();
    await finishFirst.promise;
    f.pauseNextDocumentWrite(async () => {
      secondStarted.resolve();
      await finishSecond.promise;
    });
  });

  const saving = f.provider.saveCustomDocument(document);
  await firstStarted.promise;
  ok(document.model.getSnapshot().saving, "the model reports the held first write");
  ok(document.model.apply({ type: "set-game-title", title: "Second save round" }).ok, "a late accepted edit is allowed while the first round is saving");
  document.dispose();

  finishFirst.resolve();
  await secondStarted.promise;
  ok(f.workspace.documents().includes(document.model), "the host save lock keeps the old registration through the snapshot's between-round idle state");
  await rejects(
    f.provider.openCustomDocument(f.uri(PATH), undefined),
    /already open or opening/,
    "the source cannot be reopened as a competing model while the second round is pending",
  );

  finishSecond.resolve();
  await saving;
  equal(f.workspace.documents().includes(document.model), false, "terminal dispose releases after the complete host save workflow");
  const expected = document.model.serialize();

  const reopened = await f.provider.openCustomDocument(f.uri(PATH), undefined);
  ok(reopened.model !== document.model, "reopening after terminal dispose creates a fresh document");
  deepEqual(reopened.model.serialize(), expected, "the fresh open contains the edit accepted during the first save round");
  equal(f.workspace.documents().filter((open) => open.identity.key === document.model.identity.key).length, 1);
  reopened.dispose();
  f.workspace.dispose();
});

test("disposing during native Save As waits for the host copy workflow", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(PATH), undefined);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  f.pauseNextDocumentWrite(async () => {
    started.resolve();
    await finish.promise;
  });

  const copying = f.provider.saveCustomDocumentAs(document, f.uri(DEST));
  await started.promise;
  document.dispose();
  ok(f.workspace.documents().includes(document.model), "native Save As keeps the source registration while its destination write is pending");
  await rejects(
    f.provider.openCustomDocument(f.uri(PATH), undefined),
    /already open or opening/,
    "the source cannot be reopened before native Save As settles",
  );

  finish.resolve();
  await copying;
  await new Promise<void>((resolve) => setImmediate(resolve));
  equal(f.workspace.documents().includes(document.model), false, "the source registration is released after the native host lock settles");
  const reopened = await f.provider.openCustomDocument(f.uri(PATH), undefined);
  ok(reopened.model !== document.model);
  reopened.dispose();
  f.workspace.dispose();
});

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

const journalKey = (projectId: string, uriPath: string): string => `${projectId}\0${uriPath}`;
const cleanupTombstonePrefix = "TKR-REFUSED-REVERT-TOMBSTONE-1\n";
const cleanupTombstone = (projectId: string, uriPath: string): Uint8Array =>
  new TextEncoder().encode(`${cleanupTombstonePrefix}${JSON.stringify({ projectId, resource: uriPath })}`);
const isCleanupTombstone = (bytes: Uint8Array): boolean =>
  new TextDecoder().decode(bytes.subarray(0, cleanupTombstonePrefix.length)) === cleanupTombstonePrefix;
const isScopedTombstone = (map: Map<string, Uint8Array>, key: string): boolean => {
  const bytes = map.get(key);
  return bytes !== undefined && isCleanupTombstone(bytes);
};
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
  portOverride: Partial<GameEditorPort<UriLike>> = {},
) {
  const root = { path: projectRoot };
  const folder = { uri: root, key: projectId };
  const uri = (path: string) => ({ path: `${projectRoot}/${path}` });
  const relativeCurationPath = projectRoot === "/project" ? curationPath : curationPath.split("/").at(-1)!;
  const host = createMemoryPlatformServices({ project: { id: projectId, name: projectId }, files: { [PATH]: main, [relativeCurationPath]: curationBefore, ...additionalFiles } });
  const backups = new Map<string, Uint8Array>();
  let backupSequence = 0;
  let nextTargetWrite: (() => Promise<void>) | null = null;
  let nextDocumentWrite: (() => Promise<void>) | null = null;
  let nextTargetRead: (() => Promise<void>) | null = null;
  let nextList: (() => Promise<void>) | null = null;
  let nextJournalWrite: (() => Promise<void>) | null = null;
  let failNextJournalWrite = false;
  let failNextTombstoneWrite = false;
  let failNextLegacyDelete = false;
  let failLegacyDeletes = false;
  let interleaveScopedJournal: (() => void) | null = null;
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
  let currentFolder: typeof folder | undefined = folder;
  let provider: GameEditorProvider<UriLike>;
  provider = createGameEditorProvider({
    capabilities: host.capabilities,
    folderOf: () => currentFolder,
    fileSystem: () => ({
      ...host.fs,
      list: async (path) => {
        const result = await host.fs.list(path);
        if (nextList !== null) {
          const callback = nextList;
          nextList = null;
          await callback();
        }
        return result;
      },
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
        if (nextDocumentWrite !== null) {
          const beforeWrite = nextDocumentWrite;
          nextDocumentWrite = null;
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
    readRefusedRevertBackup: async (target, currentProjectId) => {
      const scopedKey = journalKey(currentProjectId, target.path);
      const scoped = refusedRevertBackups.get(scopedKey);
      if (scoped !== undefined) {
        if (scoped.byteLength === 0) {
          throw new RecoveryCleanupPendingError(`The retained Revert recovery copy for ${target.path} is incomplete and was kept.`);
        }
        const tombstone = isCleanupTombstone(scoped);
        if (tombstone) {
          const write = interleaveScopedJournal;
          interleaveScopedJournal = null;
          write?.();
        }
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
        // The scoped path is a last-writer-wins register; never delete it here (#4734).
        return undefined;
      }
      const legacy = refusedRevertBackups.get(target.path);
      if (legacy !== undefined && legacy.byteLength === 0) {
        throw new RecoveryCleanupPendingError(`The retained Revert recovery copy for ${target.path} is incomplete and was kept.`);
      }
      return legacy === undefined ? undefined : { bytes: legacy.slice(), legacy: true };
    },
    writeRefusedRevertBackup: async (target, currentProjectId, bytes, cleanupLegacy) => {
      if (nextJournalWrite !== null) {
        const beforeWrite = nextJournalWrite;
        nextJournalWrite = null;
        await beforeWrite();
      }
      if (bytes.byteLength === 0 && failNextTombstoneWrite) {
        failNextTombstoneWrite = false;
        throw new Error("simulated tombstone storage failure");
      }
      if (failNextJournalWrite) {
        failNextJournalWrite = false;
        throw new Error("simulated journal storage failure");
      }
      const storedBytes = cleanupLegacy || bytes.byteLength === 0 ? cleanupTombstone(currentProjectId, target.path) : bytes;
      refusedRevertBackups.set(journalKey(currentProjectId, target.path), storedBytes.slice());
    },
    deleteRefusedRevertBackup: async (target, _currentProjectId, includeLegacy) => {
      if (includeLegacy) {
        if (failLegacyDeletes || failNextLegacyDelete) {
          failNextLegacyDelete = false;
          throw new Error("simulated legacy journal deletion failure");
        }
        refusedRevertBackups.delete(target.path);
      }
      // The scoped path stays as the tombstone the caller wrote; a newer writer's journal is never deleted (#4734).
    },
    deleteLegacyRefusedRevertBackup: async (target) => {
      if (failLegacyDeletes || failNextLegacyDelete) {
        failNextLegacyDelete = false;
        throw new Error("simulated legacy journal deletion failure");
      }
      refusedRevertBackups.delete(target.path);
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
    scheduleAfterCustomDocumentOpen: (_document, callback) => { afterDocumentOpen.push(callback); },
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
    quickPick: async () => undefined,
    previewRecoveryCopy: async () => true,
    createCurationPort: createVscodeTilesetCurationPort,
    ...portOverride,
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
    pauseNextDocumentWrite: (beforeWrite: () => Promise<void>) => { nextDocumentWrite = beforeWrite; },
    pauseNextRead: (onRead: () => Promise<void>) => { nextTargetRead = onRead; },
    pauseNextList: (callback: () => Promise<void>) => { nextList = callback; },
    pauseNextJournalWrite: (beforeWrite: () => Promise<void>) => { nextJournalWrite = beforeWrite; },
    failNextJournalWrite: () => { failNextJournalWrite = true; },
    failNextTombstoneWrite: () => { failNextTombstoneWrite = true; },
    failNextLegacyDelete: () => { failNextLegacyDelete = true; },
    failLegacyDeletes: () => { failLegacyDeletes = true; },
    allowLegacyDeletes: () => { failLegacyDeletes = false; },
    interleaveScopedJournalWrite: (write: () => void) => { interleaveScopedJournal = write; },
    runDocumentOpenNotifications: () => { for (const callback of afterDocumentOpen.splice(0)) callback(); },
    storeBackup: (id: string, bytes: Uint8Array) => { backups.set(id, bytes.slice()); },
    backupBytes: (id: string) => backups.get(id)?.slice(),
    setFolder: (next: typeof folder | undefined) => { currentFolder = next; },
    get contentChanges() { return contentChanges; },
    get workbenchSaves() { return workbenchSaves; },
    get workbenchReverts() { return workbenchReverts; },
    get workbenchDirty() { return workbenchDirty; },
    resetWorkbenchDirty: () => { workbenchDirty = false; },
    get prompts() { return prompts; },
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
  f.failNextTombstoneWrite();
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  const discarded = await f.workspace.discardCurationPending(curationPath, pending.acceptedEditId);
  ok(!discarded.ok && discarded.reason === "failed", JSON.stringify(discarded));
  if (!discarded.ok && discarded.reason === "failed") {
    ok(discarded.failure.message.includes("simulated tombstone storage failure"));
  }
  equal(f.workbenchReverts, 1);
  const retained = f.refusedRevertBackups.get(journalKey("memory-project", f.uri(curationPath).path));
  ok(retained && retained.byteLength > 0, "the failed tombstone write leaves the previous recovery copy intact");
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
test("a refused Revert survives backup deletion through durable recovery, while Save preserves it for explicit review (#4542)", async () => {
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
  equal(retained.has(journalKey("memory-project", f.uri(curationPath).path)), true, "the refused native callback writes a durable recovery copy");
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
  equal(retained.has(journalKey("memory-project", reopened.uri(curationPath).path)), true, "adopting a backup does not consume the recovery journal");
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
  equal(retained.has(journalKey("memory-project", restarted.uri(curationPath).path)), true, "the recovery journal survives a second crash/reopen");
  await restarted.provider.revertCustomDocument(restartedDocument);
  equal(restarted.workspace.curationPending(curationPath), null);
  deepEqual(restartedDocument.model.serialize(), curationBefore);
  equal(restartedDocument.model.getSnapshot().dirty, false);
  ok(isScopedTombstone(retained, journalKey("memory-project", restarted.uri(curationPath).path)), "successful explicit discard leaves the durable tombstone");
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
  equal(newerRecovery.has(journalKey("memory-project", newer.uri(curationPath).path)), true);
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
  equal(savedRecovery.has(journalKey("memory-project", saved.uri(curationPath).path)), true);
  const repaired = await saved.publishCuration(curationAfter, curationAfter, curationAfter);
  equal(repaired.status, "written");
  equal(saved.workspace.curationPending(curationPath), null);
  await saved.provider.saveCustomDocument(savedDocument);
  const savedKey = journalKey("memory-project", saved.uri(curationPath).path);
  ok(savedRecovery.has(savedKey), "a receipted repair and successful Save preserve the recovery copy");
  ok(!isScopedTombstone(savedRecovery, savedKey), "Save does not publish a cleanup tombstone");
  savedDocument.dispose();
  saved.workspace.dispose();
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

test("a host without independent-copy selection refuses competing workbench and journal buffers (#4717)", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  f.persistThenRefuseNextWrite();
  await f.publishCuration();
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  await rejects(f.provider.revertCustomDocument(document), /durability is not confirmed/);
  const scopedKey = journalKey("memory-project", f.uri(curationPath).path);
  ok(f.refusedRevertBackups.has(scopedKey), "the refused Revert left a durable guard");
  const newerOrdinaryBytes = curationLater.slice();
  f.storeBackup("newer-ordinary", newerOrdinaryBytes);
  document.dispose();
  f.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, f.refusedRevertBackups);
  reopened.storeBackup("newer-ordinary", newerOrdinaryBytes);
  await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath), "newer-ordinary"), /cannot be safely selected/);
  deepEqual(reopened.backupBytes("newer-ordinary"), newerOrdinaryBytes);
  ok(reopened.refusedRevertBackups.has(scopedKey), "the journal survives the refused recovery");
  equal(reopened.workspace.documents().length, 0);
  reopened.workspace.dispose();
});

test("a live workspace-root change keeps the owning curation guard for Revert and hot-exit backup (#4691)", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  f.persistThenRefuseNextWrite();
  await f.publishCuration();
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  f.setFolder(undefined);
  await rejects(f.provider.revertCustomDocument(document), /durability is not confirmed/);
  equal(f.workspace.curationPending(curationPath)?.acceptedEditId, pending.acceptedEditId, "the guard survives the changed workspace root");
  const backup = await f.provider.backupCustomDocument(document, f.uri("root-changed-backup"));
  const bytes = f.backupBytes(backup.id);
  ok(bytes);
  const decoded = decodeBackup(bytes);
  equal(decoded.pending?.acceptedEditId, pending.acceptedEditId, "the hot-exit backup carries the owning guard");
  document.dispose();
  f.workspace.dispose();
});

test("a torn or invalid scoped journal is preserved and blocks opening disk (#4767)", async () => {
  const retained = new Map<string, Uint8Array>();
  const source = curationHarness(rootMain, undefined, retained);
  const sourceDocument = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  source.refuseNextWrite();
  await source.publishCuration();
  const scopedKey = journalKey("memory-project", source.uri(curationPath).path);
  sourceDocument.dispose();
  source.workspace.dispose();

  const zero = curationHarness(rootMain, undefined, retained);
  retained.set(scopedKey, new Uint8Array());
  await rejects(zero.provider.openCustomDocument(zero.uri(curationPath), undefined), /incomplete/);
  equal(retained.get(scopedKey)?.byteLength, 0, "the torn journal is preserved");
  equal(zero.workspace.documents().length, 0, "the disk version is not opened as a completed discard");
  zero.workspace.dispose();

  const ordinary = curationHarness(rootMain, undefined, retained);
  retained.set(scopedKey, curationLater.slice());
  await rejects(() => ordinary.provider.openCustomDocument(ordinary.uri(curationPath), undefined), /incomplete or invalid/);
  deepEqual(retained.get(scopedKey), curationLater, "an invalid scoped journal is not deleted");
  equal(ordinary.workspace.documents().length, 0);
  ordinary.workspace.dispose();
});

test("a saved recovery copy opens disk, survives later edits, and is forgotten explicitly (#4767, #4777)", async () => {
  const retained = new Map<string, Uint8Array>();
  let pickMode: "disk" | "forget" | "workbench" = "disk";
  const seen: { ids: string[]; labels: string[] }[] = [];
  const listCapable: Partial<GameEditorPort<UriLike>> = {
    listRefusedRevertBackups: async (target, currentProjectId) => {
      const bytes = retained.get(journalKey(currentProjectId, target.path));
      if (bytes === undefined || bytes.byteLength === 0 || isCleanupTombstone(bytes)) return [];
      return [{ id: "branch-1", bytes: bytes.slice(), legacy: false }];
    },
    selectRefusedRevertBackup: () => {},
    forkRefusedRevertBackup: async (target, currentProjectId, bytes) => {
      retained.set(journalKey(currentProjectId, target.path), bytes.slice());
      return "branch-1";
    },
    retireRefusedRevertBackup: async (target, currentProjectId, _id, _path, validate) => {
      await validate();
      retained.set(journalKey(currentProjectId, target.path), cleanupTombstone(currentProjectId, target.path));
    },
  };
  const f = curationHarness(rootMain, undefined, retained, {}, "/project", "memory-project", {
    ...listCapable,
    quickPick: async (choices) => {
      seen.push({ ids: choices.map((choice) => choice.id), labels: choices.map((choice) => choice.label) });
      if (choices.some((choice) => choice.id === "keep")) return pickMode === "forget" ? "forget" : "keep";
      if (pickMode === "forget") return choices.find((choice) => choice.id.startsWith("forget:"))?.id ?? choices[0]?.id;
      if (pickMode === "workbench") return choices.find((choice) => choice.id === "workbench")?.id ?? choices[0]?.id;
      return choices.find((choice) => choice.id === "disk")?.id ?? choices[0]?.id;
    },
  });
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  f.persistThenRefuseNextWrite();
  await f.publishCuration();
  await rejects(f.provider.revertCustomDocument(document), /durability is not confirmed/);
  const repaired = await f.publishCuration(curationAfter, curationAfter, curationAfter);
  equal(repaired.status, "written");
  document.noteRefusedRevertBackup();
  await f.provider.saveCustomDocument(document);
  const key = journalKey("memory-project", f.uri(curationPath).path);
  ok(retained.has(key), "the retained recovery copy survives Save");
  ok(!isScopedTombstone(retained, key), "Save does not publish a cleanup tombstone");
  const disk = f.host.bytesOf(curationPath);
  ok(disk !== undefined);
  const groups = await f.workspace.checkpoints.list();
  ok(groups.ok);
  const durableGroup = groups.value.find((entry): entry is CheckpointGroup => "files" in entry
    && entry.files.some((file) => file.path === curationPath && file.status === "written" && file.writeReceipt === true));
  ok(durableGroup, "the saved review has a durable checkpoint receipt");
  const savedJournal = encodeBackup({
    serialize: () => curationBefore,
    getSnapshot: () => document.model.getSnapshot(),
    editRevision: document.model.editRevision,
  }, {
    path: curationPath,
    groupId: durableGroup.id,
    acceptedEditId: "saved-edit",
    acceptedRevision: document.model.editRevision,
    acceptedBuffer: disk,
    reviewedDisk: curationBefore,
    priorUnreceiptedBuffer: null,
    authorityExactAtBackup: true,
  }, document.model.editRevision);
  retained.set(key, savedJournal);
  document.dispose();

  const reopened = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  deepEqual(reopened.model.serialize(), disk, "the saved file opens, not the retained old buffer");
  const diskChoice = seen.find((entry) => entry.ids.includes("disk"));
  ok(diskChoice, "the saved-file choice is offered");
  ok(diskChoice.labels.some((label) => label.startsWith("Open saved recovery copy")), "the retained copy is labelled as saved");
  ok(retained.has(key), "the saved recovery copy remains available for explicit review");
  // The disk copy has no curation pending; mark the retained copy as held so a later backup
  // refresh reaches the lifetime branch instead of returning before it.
  reopened.noteRefusedRevertBackup();
  const postSaveEdit = reopened.model.restoreVersion(curationLater, "Edit after the saved repair");
  ok(postSaveEdit.ok);
  reopened.didEdit(postSaveEdit.editId);
  await f.provider.backupCustomDocument(reopened, f.uri("post-save-backup"));
  ok(retained.has(key), "a post-save edit keeps the retained copy");
  ok(!isScopedTombstone(retained, key), "a post-save refresh does not publish a tombstone");
  reopened.dispose();

  pickMode = "forget";
  seen.length = 0;
  const forgotten = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  deepEqual(forgotten.model.serialize(), disk, "forget opens the saved file");
  ok(seen.some((entry) => entry.ids.some((id) => id.startsWith("forget:"))), "the saved copy can be forgotten explicitly");
  ok(isScopedTombstone(retained, key), "explicit Forget retires the saved copy");
  const workbenchEdit = forgotten.model.restoreVersion(curationLater, "A distinct workbench copy");
  ok(workbenchEdit.ok);
  forgotten.didEdit(workbenchEdit.editId);
  const workbenchBackup = await f.provider.backupCustomDocument(forgotten, f.uri("workbench-backup"));
  forgotten.dispose();
  retained.set(key, savedJournal);
  pickMode = "workbench";
  seen.length = 0;
  const workbenchDocument = await f.provider.openCustomDocument(f.uri(curationPath), workbenchBackup.id);
  ok(!seen.some((entry) => entry.ids.includes("disk")), "the saved-only disk choice is not offered beside an unsaved workbench backup");
  ok(seen.some((entry) => entry.ids.includes("workbench")), "the workbench backup remains selectable");
  workbenchDocument.dispose();
  f.workspace.dispose();
});

test("unrelated recovery revisions cannot choose between copies on a host without selection (#4678)", async () => {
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
  const journal = retained.get(journalKey("memory-project", reopened.uri(curationPath).path))!.slice();
  await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath), staleBackup.id), /cannot be safely selected/);
  deepEqual(retained.get(journalKey("memory-project", reopened.uri(curationPath).path)), journal);
  deepEqual(reopened.backupBytes(staleBackup.id), staleBytes);
  equal(reopened.workspace.documents().length, 0);
  reopened.workspace.dispose();
});
test("an unrecoverable competing journal and workbench backup are both preserved (#4678)", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  f.persistThenRefuseNextWrite();
  await f.publishCuration();
  await rejects(f.provider.revertCustomDocument(document), /durability is not confirmed/);
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  const scopedKey = journalKey("memory-project", f.uri(curationPath).path);
  const corrupt = encodeBackup(
    { serialize: () => Uint8Array.of(1, 2, 3), getSnapshot: () => document.model.getSnapshot(), editRevision: document.model.editRevision },
    pending,
    document.model.editRevision,
  );
  f.refusedRevertBackups.set(scopedKey, corrupt);
  const ordinary = document.model.serialize();
  f.storeBackup("fallback-ordinary", ordinary);
  document.dispose();
  f.workspace.dispose();

  const reopened = curationHarness(rootMain, undefined, f.refusedRevertBackups);
  reopened.storeBackup("fallback-ordinary", ordinary);
  await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath), "fallback-ordinary"), /cannot be safely selected/);
  deepEqual(reopened.refusedRevertBackups.get(scopedKey), corrupt);
  deepEqual(reopened.backupBytes("fallback-ordinary"), ordinary);
  equal(reopened.workspace.documents().length, 0);
  reopened.workspace.dispose();
});
test("cleaning a scoped tombstone never deletes a newer journal written by another window (#4734)", async () => {
  const journal = new Map<string, Uint8Array>();
  const source = curationHarness(rootMain, undefined, journal);
  const sourceDocument = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  source.persistThenRefuseNextWrite();
  await source.publishCuration();
  await rejects(source.provider.revertCustomDocument(sourceDocument), /durability is not confirmed/);
  const scopedKey = journalKey("memory-project", source.uri(curationPath).path);
  const newerJournal = journal.get(scopedKey);
  ok(newerJournal);
  sourceDocument.dispose();
  source.workspace.dispose();

  const retained = new Map<string, Uint8Array>();
  retained.set(scopedKey, cleanupTombstone("memory-project", source.uri(curationPath).path));
  const first = curationHarness(rootMain, undefined, retained);
  first.interleaveScopedJournalWrite(() => { retained.set(scopedKey, newerJournal.slice()); });
  const firstOpen = await first.provider.openCustomDocument(first.uri(curationPath), undefined);
  deepEqual(firstOpen.model.serialize(), curationBefore, "the open that read the tombstone opens the disk version");
  deepEqual(retained.get(scopedKey), newerJournal, "the concurrently written journal survives cleanup");
  firstOpen.dispose();
  first.workspace.dispose();

  const second = curationHarness(rootMain, undefined, retained);
  const recovered = await second.provider.openCustomDocument(second.uri(curationPath), undefined);
  deepEqual(recovered.model.serialize(), curationAfter, "the surviving journal is recovered on the next open");
  ok(second.workspace.curationPending(curationPath));
  recovered.dispose();
  second.workspace.dispose();
});
test("Undo backup and older journal remain independently selectable after journal refresh fails (#4690)", async () => {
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
  const journalKeyForDocument = journalKey("memory-project", first.uri(curationPath).path);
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
  ok(decodeBackup(freshBackup).modelRevision! > decodeBackup(staleJournal).modelRevision!, "the Undo snapshot records its later revision");
  document.dispose();
  first.workspace.dispose();

  const copies = new Map<string, Uint8Array>([["stale-journal", staleJournal.slice()]]);
  let selected = "workbench";
  let head: string | null = null;
  let sequence = 0;
  let prompted = false;
  const adapter: Partial<GameEditorPort<UriLike>> = {
    listRefusedRevertBackups: async () => [...copies].map(([id, bytes]) => ({ id, bytes, legacy: false })),
    selectRefusedRevertBackup: (_uri, _project, id) => { head = id; },
    retainIndependentBackup: async (_uri, _project, bytes) => { copies.set(`independent-${++sequence}`, bytes.slice()); },
    forkRefusedRevertBackup: async (_uri, _project, bytes) => { const id = `fork-${++sequence}`; copies.set(id, bytes.slice()); return id; },
    writeRefusedRevertBackup: async (_uri, _project, bytes) => {
      if (head !== null) copies.delete(head);
      head = `updated-${++sequence}`;
      if (bytes.length !== 0) copies.set(head, bytes.slice());
    },
    deleteRefusedRevertBackup: async () => {},
    quickPick: async (items) => {
      prompted = true;
      ok(items.some((item) => item.id === "workbench"));
      ok(items.some((item) => item.id === "stale-journal"));
      return selected;
    },
  };
  const reopened = curationHarness(rootMain, undefined, retained, {}, "/project", "memory-project", adapter);
  reopened.storeBackup(backup.id, freshBackup);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), backup.id);
  ok(prompted, "different copies require an explicit choice, not revision ordering");
  deepEqual(recovered.model.serialize(), curationAfter, "the chosen Undo buffer is recovered");
  ok(reopened.workspace.curationPending(curationPath), "the chosen Undo buffer keeps its curation guard");
  await rejects(reopened.provider.saveCustomDocument(recovered), /save|curation|review/i);
  deepEqual(copies.get("stale-journal"), staleJournal, "the unchosen stale journal remains available");
  recovered.dispose();
  reopened.workspace.dispose();
  selected = "stale-journal";
  const restarted = curationHarness(rootMain, undefined, retained, {}, "/project", "memory-project", {
    ...adapter,
    quickPick: async () => selected,
  });
  const other = await restarted.provider.openCustomDocument(restarted.uri(curationPath), undefined);
  deepEqual(other.model.serialize(), curationBefore, "the separately chosen older pixels remain recoverable");
  ok(restarted.workspace.curationPending(curationPath));
  other.dispose();
  restarted.workspace.dispose();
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
    /belongs to Tiles\/curation\.tst, not curation\.tst/,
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
  const scopedKey = journalKey("memory-project", original.uri(curationPath).path);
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
  equal(retained.has(restored.uri(curationPath).path), false, "the source legacy journal is retired after its scoped copy is durable");
  equal(retained.has(scopedKey), true, "the migrated scoped journal remains until authorized discard");
  await restored.provider.revertCustomDocument(restoredDocument);
  equal(restored.workspace.curationPending(curationPath), null);
  ok(isScopedTombstone(retained, scopedKey));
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
test("legacy deletion failure preserves the discard tombstone through two reopen attempts (#4692)", async () => {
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
  ok(recoveredDocument.recoveryJournalWasLegacy, "a failed migration keeps legacy deletion authority for final discard");
  deepEqual(retained.get(recovered.uri(curationPath).path), legacyBytes, "failed migration retains the legacy recovery file");
  recovered.failNextLegacyDelete();
  await rejects(() => recovered.provider.revertCustomDocument(recoveredDocument));
  equal(recovered.workspace.curationPending(curationPath), null);
  const scopedKey = journalKey("memory-project", recovered.uri(curationPath).path);
  ok(cleanupTombstoneOwns(retained.get(scopedKey) ?? new Uint8Array(), "memory-project", recovered.uri(curationPath).path), "failed legacy deletion leaves an owner-scoped cleanup tombstone");
  deepEqual(retained.get(recovered.uri(curationPath).path), legacyBytes);
  recoveredDocument.dispose();
  recovered.workspace.dispose();

  for (const attempt of [1, 2]) {
    const reopened = curationHarness(rootMain, undefined, retained);
    if (attempt === 1) {
      reopened.failNextLegacyDelete();
      await rejects(() => reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined));
      ok(cleanupTombstoneOwns(retained.get(scopedKey) ?? new Uint8Array(), "memory-project", reopened.uri(curationPath).path));
      deepEqual(retained.get(reopened.uri(curationPath).path), legacyBytes, "failed tombstone cleanup keeps legacy bytes available");
    } else {
      const clean = await reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
      deepEqual(clean.model.serialize(), curationBefore);
      equal(reopened.workspace.curationPending(curationPath), null);
      equal(clean.model.getSnapshot().dirty, false);
      ok(isScopedTombstone(retained, scopedKey), "a later reopen completes owner cleanup");
      equal(retained.has(reopened.uri(curationPath).path), false);
      clean.dispose();
    }
    reopened.workspace.dispose();
  }
});
test("failed owner-tombstone write is surfaced and immediate restart restores authority for retry (#4692)", async () => {
  const retained = new Map<string, Uint8Array>();
  const original = curationHarness(rootMain, undefined, retained);
  const originalDocument = await original.provider.openCustomDocument(original.uri(curationPath), undefined);
  original.persistThenRefuseNextWrite();
  await original.publishCuration();
  const pending = original.workspace.curationPending(curationPath);
  ok(pending);
  const legacyBytes = encodeBackup(originalDocument.model, pending, originalDocument.recoveryBackupRevision);
  retained.set(original.uri(curationPath).path, legacyBytes);
  originalDocument.dispose();
  original.workspace.dispose();

  const recovered = curationHarness(rootMain, undefined, retained);
  recovered.failNextLegacyDelete();
  const firstDocument = await recovered.provider.openCustomDocument(recovered.uri(curationPath), undefined);
  ok(firstDocument.recoveryJournalWasLegacy);
  recovered.failNextJournalWrite();
  await rejects(() => recovered.provider.revertCustomDocument(firstDocument));
  equal(recovered.workspace.curationPending(curationPath), null);
  const scopedKey = journalKey("memory-project", recovered.uri(curationPath).path);
  const retainedBackup = retained.get(scopedKey);
  ok(retainedBackup && retainedBackup.byteLength > 0, "failure writing the final tombstone must leave the prior durable recovery copy");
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
  ok(isScopedTombstone(retained, scopedKey));
  equal(retained.has(afterRestart.uri(curationPath).path), false);
  document.dispose();
  afterRestart.workspace.dispose();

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
  retained.set(nestedScopedKey, cleanupTombstone("other-project", nestedUri.path));
  nested.storeBackup(backup.id, backupBytes);
  await rejects(() => nested.provider.openCustomDocument(nestedUri, backup.id));
  ok(cleanupTombstoneOwns(retained.get(nestedScopedKey)!, "other-project", nestedUri.path), "an unowned tombstone remains while a foreign legacy file exists");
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
  ok(isScopedTombstone(retained, nestedScopedKey), "the nested tombstone remains after the foreign legacy file is gone");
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
  retained.set(nestedScopedKey, cleanupTombstone("other-project", nestedUri.path));
  await rejects(() => nested.provider.openCustomDocument(nestedUri, undefined));
  ok(cleanupTombstoneOwns(retained.get(nestedScopedKey)!, "other-project", nestedUri.path), "an unowned tombstone remains while a foreign legacy file exists");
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
  ok(isScopedTombstone(retained, nestedScopedKey));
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
  ok(isScopedTombstone(retained, journalKey("memory-project", f.uri(curationPath).path)));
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

test("choosing a retained branch preserves a third workbench buffer for restart (#4717)", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const edit = original.model.restoreVersion(curationLater, "Later journal edit");
  ok(edit.ok);
  const journal = encodeBackup(original.model, pending);
  deepEqual(decodeBackup(journal).bytes, curationLater);
  deepEqual(pending.acceptedBuffer, curationAfter);
  original.dispose();
  source.workspace.dispose();

  const copies = new Map<string, Uint8Array>([["journal", journal]]);
  let head: string | null = null;
  let sequence = 0;
  let picked = "";
  const adapter: Partial<GameEditorPort<UriLike>> = {
    listRefusedRevertBackups: async () => [...copies].map(([id, bytes]) => ({ id, bytes, legacy: false })),
    selectRefusedRevertBackup: (_uri, _project, id) => { head = id; },
    retainIndependentBackup: async (_uri, _project, bytes) => { copies.set(`independent-${++sequence}`, bytes.slice()); },
    forkRefusedRevertBackup: async (_uri, _project, bytes) => { const id = `fork-${++sequence}`; copies.set(id, bytes.slice()); return id; },
    writeRefusedRevertBackup: async (_uri, _project, bytes) => {
      if (head !== null) copies.delete(head);
      head = `updated-${++sequence}`;
      if (bytes.length !== 0) copies.set(head, bytes.slice());
    },
    deleteRefusedRevertBackup: async () => {},
    quickPick: async (items) => { picked = items.map((item) => item.label).join(", "); return items.find((item) => item.id === "journal")?.id; },
  };
  const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", adapter);
  reopened.storeBackup("workbench", curationBefore);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), "workbench");
  ok(picked.includes("VS Code workbench backup") && picked.includes("retained recovery copy"));
  deepEqual(recovered.model.serialize(), curationLater);
  await rejects(reopened.provider.saveCustomDocument(recovered), /save|curation|review/i);
  const independent = [...copies.values()].find((bytes) => {
    const decoded = decodeBackup(bytes);
    return decoded.bytes.length === curationBefore.length && decoded.bytes.every((byte, index) => byte === curationBefore[index]);
  });
  ok(independent, "the unchosen workbench buffer is persisted independently");
  equal(decodeBackup(independent).pending?.authorityExactAtBackup, false);
  recovered.dispose();
  reopened.workspace.dispose();

  const repeated = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    ...adapter,
    quickPick: async (items) => items.find((item) => item.id === "journal")?.id,
  });
  repeated.storeBackup("workbench", curationBefore);
  const repeatedDocument = await repeated.provider.openCustomDocument(repeated.uri(curationPath), "workbench");
  const matching = [...copies.values()].filter((bytes) => {
    const visible = decodeBackup(bytes).bytes;
    return visible.length === curationBefore.length && visible.every((byte, index) => byte === curationBefore[index]);
  });
  equal(matching.length, 1, "repeating the same bare backup does not create another durable copy");
  repeatedDocument.dispose();
  repeated.workspace.dispose();

  const restarted = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    ...adapter,
    quickPick: async (items) => items.find((item) => item.id.startsWith("independent-"))?.id,
  });
  const later = await restarted.provider.openCustomDocument(restarted.uri(curationPath), undefined);
  deepEqual(later.model.serialize(), curationBefore);
  ok(restarted.workspace.curationPending(curationPath));
  later.dispose();
  restarted.workspace.dispose();
});


test("choosing one branch does not duplicate a workbench copy already retained by another", async () => {
  const source = curationHarness(rootMain);
  const document = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const a = encodeBackup(document.model, pending);
  const changed = document.model.restoreVersion(curationLater, "Other branch");
  ok(changed.ok);
  const b = encodeBackup(document.model, pending);
  document.dispose();
  source.workspace.dispose();
  let retained = 0;
  const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async () => [{ id: "a", bytes: a, legacy: false }, { id: "b", bytes: b, legacy: false }],
    selectRefusedRevertBackup: () => {},
    retainIndependentBackup: async () => { retained += 1; },
    forkRefusedRevertBackup: async () => "fork",
    writeRefusedRevertBackup: async () => {},
    deleteRefusedRevertBackup: async () => {},
    quickPick: async () => "a",
  });
  reopened.storeBackup("workbench-b", b);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), "workbench-b");
  deepEqual(recovered.model.serialize(), curationAfter);
  equal(retained, 0, "the already discoverable B is not copied to a third root");
  recovered.dispose();
  reopened.workspace.dispose();
});

test("a nested journal cannot strand an unchosen parent-owned workbench backup", async () => {
  const parent = curationHarness(rootMain);
  const parentDocument = await parent.provider.openCustomDocument(parent.uri(curationPath), undefined);
  await parent.failCuration();
  const parentPending = parent.workspace.curationPending(curationPath);
  ok(parentPending);
  const parentBackup = encodeBackup(parentDocument.model, parentPending);
  parentDocument.dispose();
  parent.workspace.dispose();
  const nestedSource = curationHarness(rootMain, undefined, undefined, {}, "/project/Tiles", "nested-project");
  const nestedDocument = await nestedSource.provider.openCustomDocument(nestedSource.uri("curation.tst"), undefined);
  await nestedSource.failCuration();
  const nestedPending = nestedSource.workspace.curationPending("curation.tst");
  ok(nestedPending);
  const nestedBackup = encodeBackup(nestedDocument.model, nestedPending);
  nestedDocument.dispose();
  nestedSource.workspace.dispose();
  let retained = 0;
  const nested = curationHarness(rootMain, undefined, undefined, {}, "/project/Tiles", "nested-project", {
    listRefusedRevertBackups: async () => [{ id: "nested", bytes: nestedBackup, legacy: false }],
    retainIndependentBackup: async () => { retained += 1; },
    quickPick: async () => "nested",
  });
  nested.storeBackup("parent", parentBackup);
  await rejects(nested.provider.openCustomDocument(nested.uri("curation.tst"), "parent"), /belongs to .*not .*original workspace/i);
  equal(retained, 0);
  deepEqual(nested.backupBytes("parent"), parentBackup);
  equal(nested.workspace.documents().length, 0);
  nested.workspace.dispose();
});

test("a disposed provider document cannot redirect its replacement's branch discard", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const initial = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const records: RecoveryBranch[] = [{ id: "a", parent: null, bytes: initial }, { id: "b", parent: null, bytes: initial }];
  const heads = createRecoveryBranchHeads();
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let pause = false;
  let selected = "a";
  let sequence = 0;
  const adapter: Partial<GameEditorPort<UriLike>> = {
    listRefusedRevertBackups: async () => {
      const parents = new Set(records.map((record) => record.parent));
      return records.filter((record) => record.bytes !== null && !parents.has(record.id)).map((record) => ({ id: record.id, bytes: record.bytes!, legacy: false }));
    },
    selectRefusedRevertBackup: (_uri, _project, id, document) => { heads.select(document, id); },
    forkRefusedRevertBackup: async (_uri, _project, bytes) => { const id = `fork-${++sequence}`; records.push({ id, parent: null, bytes: bytes.slice() }); return id; },
    writeRefusedRevertBackup: async (_uri, _project, bytes, _legacy, document) => {
      await heads.write(document, async (parent) => {
        if (pause) { pause = false; started.resolve(); await release.promise; }
        const id = `write-${++sequence}`;
        records.push({ id, parent, bytes: bytes.length === 0 ? null : bytes.slice() });
        return id;
      });
    },
    deleteRefusedRevertBackup: async () => {},
    quickPick: async () => selected,
  };
  const f = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", adapter);
  const a = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  const changed = a.model.restoreVersion(curationLater, "A later edit");
  ok(changed.ok);
  pause = true;
  a.didEdit(changed.editId);
  await started.promise;
  a.dispose();
  selected = "b";
  const b = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  release.resolve();
  await a.refreshRefusedRevertBackup();
  await f.provider.revertCustomDocument(b);
  const parents = new Set(records.map((record) => record.parent));
  const leaves = records.filter((record) => record.bytes !== null && !parents.has(record.id));
  ok(leaves.some((record) => decodeBackup(record.bytes!).bytes.every((byte, index) => byte === curationLater[index])), "A's delayed work remains after B's discard");
  ok(leaves.some((record) => record.id === "b"), "B's selected predecessor is retained as a possible duplicate");
  b.dispose();
  f.workspace.dispose();
});

test("a confirmed missing workbench backup recovers the guarded journal, but read failures do not", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const missing = new Error("backup not found");
  const inaccessible = new Error("permission denied");
  let problem = missing;
  const options: Partial<GameEditorPort<UriLike>> = {
    listRefusedRevertBackups: async () => [{ id: "journal", bytes: journal, legacy: false }],
    readBackup: async () => { throw problem; },
    isMissingBackupError: (error) => error === missing,
    selectRefusedRevertBackup: () => {},
    forkRefusedRevertBackup: async () => "fork",
    writeRefusedRevertBackup: async () => {},
  };
  const denied = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", options);
  problem = inaccessible;
  await rejects(denied.provider.openCustomDocument(denied.uri(curationPath), "backup"), /permission denied/);
  equal(denied.workspace.documents().length, 0);
  denied.workspace.dispose();
  problem = missing;
  const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", options);
  const recovered = await reopened.provider.openCustomDocument(reopened.uri(curationPath), "backup");
  deepEqual(recovered.model.serialize(), curationAfter);
  ok(reopened.workspace.curationPending(curationPath));
  equal(recovered.model.getSnapshot().dirty, true);
  reopened.runDocumentOpenNotifications();
  equal(reopened.workbenchDirty, true, "journal-only recovery reasserts the native dirty marker");
  await rejects(reopened.provider.saveCustomDocument(recovered), /save|curation|review/i);
  recovered.dispose();
  reopened.workspace.dispose();
});

test("scoped recovery refuses a case-renamed file, including a rename during the picker", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const scoped = { id: "scoped", bytes: journal, legacy: false };
  const renamed = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async (uri, projectId) =>
      recoveryBranchIdentity(projectId, uri.path.slice("/project/".length)) === recoveryBranchIdentity("memory-project", curationPath) ? [scoped] : [],
  });
  ok((await renamed.host.fs.deleteProject("memory-project", curationPath)).ok);
  ok((await renamed.host.fs.writeProject("memory-project", "Tiles/Curation.tst", curationBefore)).ok);
  await rejects(renamed.provider.openCustomDocument(renamed.uri(curationPath), undefined), /spelling or ownership changed/);
  await rejects(renamed.provider.openCustomDocument(renamed.uri("Tiles/Curation.tst"), undefined), /spelling or ownership changed/, "opening the new Explorer URI discovers the old guarded copy");
  equal(renamed.workspace.documents().length, 0);
  deepEqual(decodeBackup(scoped.bytes).bytes, curationAfter);
  renamed.workspace.dispose();

  let renameDuringPick: () => Promise<void>;
  const during = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async () => [scoped, { ...scoped, id: "second" }],
    quickPick: async () => {
      await renameDuringPick();
      return "scoped";
    },
  });
  renameDuringPick = async () => {
    ok((await during.host.fs.deleteProject("memory-project", curationPath)).ok);
    ok((await during.host.fs.writeProject("memory-project", "Tiles/Curation.tst", curationBefore)).ok);
  };
  await rejects(during.provider.openCustomDocument(during.uri(curationPath), undefined), /changed while choosing recovery/);
  equal(during.workspace.documents().length, 0);
  deepEqual(decodeBackup(scoped.bytes).bytes, curationAfter);
  during.workspace.dispose();

});

test("workspace-root case aliases use the owning relative journal path for clean and recovered opens", async () => {
  const cleanPaths: string[] = [];
  const clean = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async (_uri, _project, path) => { cleanPaths.push(path); return []; },
  });
  const alias = { path: "/PROJECT/Tiles/curation.tst" };
  const normal = await clean.provider.openCustomDocument(alias, undefined);
  deepEqual(cleanPaths, [curationPath]);
  equal(clean.provider.openDocument(alias), normal, "native save finds the document under the root alias");
  deepEqual(normal.model.serialize(), curationBefore);
  normal.dispose();
  clean.workspace.dispose();

  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const reads: string[] = [];
  const writes: string[] = [];
  const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async (_uri, _project, path) => {
      reads.push(path);
      return recoveryBranchIdentity("memory-project", path) === recoveryBranchIdentity("memory-project", curationPath)
        ? [{ id: "branch", bytes: journal, legacy: false }] : [];
    },
    selectRefusedRevertBackup: () => {},
    forkRefusedRevertBackup: async (_uri, _project, _bytes, path) => { writes.push(path); return "fork"; },
  });
  const recovered = await reopened.provider.openCustomDocument(alias, undefined);
  deepEqual(reads, [curationPath]);
  deepEqual(writes, [curationPath]);
  deepEqual(recovered.model.serialize(), curationAfter);
  equal(reopened.provider.openDocument(alias), recovered);
  ok(reopened.workspace.curationPending(curationPath));
  await rejects(reopened.provider.saveCustomDocument(recovered), /save|curation|review/i);
  recovered.dispose();
  reopened.workspace.dispose();
});

test("explicit duplicate resolution cancels safely and retires only the confirmed stored copy", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const copies = new Map([["a", journal], ["b", journal]]);
  let answers: (string | undefined)[] = ["forget:a", undefined];
  const prompts: string[] = [];
  const adapter: Partial<GameEditorPort<UriLike>> = {
    listRefusedRevertBackups: async () => [...copies].map(([id, bytes]) => ({ id, bytes, legacy: false })),
    retireRefusedRevertBackup: async (_uri, _project, id, _path, validate) => { await validate(); copies.delete(id); },
    forkRefusedRevertBackup: async (_uri, _project, bytes) => { copies.set("fork", bytes.slice()); return "fork"; },
    selectRefusedRevertBackup: () => {},
    quickPick: async (_items, placeholder) => { prompts.push(placeholder); return answers.shift(); },
  };
  const cancelled = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", adapter);
  await rejects(cancelled.provider.openCustomDocument(cancelled.uri(curationPath), undefined), /cancelled/);
  deepEqual([...copies.keys()], ["a", "b"]);
  ok(prompts.some((message) => /another window may rely/i.test(message)));
  cancelled.workspace.dispose();
  answers = ["forget:a", "forget", "b"];
  const confirmed = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", adapter);
  const recovered = await confirmed.provider.openCustomDocument(confirmed.uri(curationPath), undefined);
  equal(copies.has("a"), false);
  equal(copies.has("b"), true, "the unchosen stored copy survives");
  equal(copies.has("fork"), true, "the opened document has its own durable branch");
  deepEqual(recovered.model.serialize(), curationAfter);
  recovered.dispose();
  confirmed.workspace.dispose();
});

test("a fresh third provider discovers the first window after its sibling discards", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const bytes = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const records: RecoveryBranch[] = [{ id: "source", parent: null, bytes }];
  const heads = createRecoveryBranchHeads();
  let sequence = 0;
  let choice = "source";
  let sawPossibleDuplicate = false;
  const adapter: Partial<GameEditorPort<UriLike>> = {
    listRefusedRevertBackups: async () => {
      const parents = new Set(records.map((record) => record.parent));
      return records.filter((record) => record.bytes !== null && !parents.has(record.id)).map((record) => ({ id: record.id, bytes: record.bytes!, legacy: false }));
    },
    forkRefusedRevertBackup: async (_uri, _project, data) => { const id = `fork-${++sequence}`; records.push({ id, parent: null, bytes: data.slice() }); return id; },
    selectRefusedRevertBackup: (_uri, _project, id, document) => { heads.select(document, id); },
    writeRefusedRevertBackup: async (_uri, _project, data, _legacy, document) => {
      await heads.write(document, async (parent) => { const id = `write-${++sequence}`; records.push({ id, parent, bytes: data.length === 0 ? null : data.slice() }); return id; });
    },
    quickPick: async (items) => { sawPossibleDuplicate ||= items.some((item) => /possible duplicate/i.test(item.label)); return choice; },
  };
  const first = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", adapter);
  const firstDocument = await first.provider.openCustomDocument(first.uri(curationPath), undefined);
  choice = "fork-1";
  const second = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", adapter);
  const secondDocument = await second.provider.openCustomDocument(second.uri(curationPath), undefined);
  ok(sawPossibleDuplicate);
  await second.provider.revertCustomDocument(secondDocument);
  const listed = await adapter.listRefusedRevertBackups!(first.uri(curationPath), "memory-project", curationPath);
  ok(listed.some((branch) => branch.id === "fork-1"), "first window remains discoverable before it refreshes");
  ok(!listed.some((branch) => branch.id === "fork-2"), "only the sibling's fork was retired");
  const third = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", adapter);
  const thirdDocument = await third.provider.openCustomDocument(third.uri(curationPath), undefined);
  deepEqual(thirdDocument.model.serialize(), curationAfter);
  ok(third.workspace.curationPending(curationPath));
  firstDocument.dispose(); secondDocument.dispose(); thirdDocument.dispose();
  first.workspace.dispose(); second.workspace.dispose(); third.workspace.dispose();
});

test("a failed independent fork refuses open and preserves the selected predecessor", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const copy = journal.slice();
  const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async () => [{ id: "source", bytes: copy, legacy: false }],
    forkRefusedRevertBackup: async () => { throw new Error("fork storage refused"); },
  });
  await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined), /fork storage refused/);
  deepEqual(copy, journal);
  equal(reopened.workspace.documents().length, 0);
  reopened.workspace.dispose();
});

test("forgetting a retained copy refuses unreceipted or unreadable persisted content", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  for (const disk of [pending.acceptedBuffer, Uint8Array.of(1, 2, 3)]) {
    let retired = false;
    const answers = ["forget:source", "forget"];
    const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
      listRefusedRevertBackups: async () => [{ id: "source", bytes: journal, legacy: false }],
      retireRefusedRevertBackup: async (_uri, _project, _id, _path, validate) => { await validate(); retired = true; },
      quickPick: async () => answers.shift(),
    });
    ok((await reopened.host.fs.writeProject("memory-project", curationPath, disk)).ok);
    await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined), /durability is not confirmed|cannot be decoded/);
    equal(retired, false, "the recovery snapshot was not retired");
    equal(reopened.workspace.documents().length, 0);
    reopened.workspace.dispose();
  }
});

test("forget rechecks disk after final path resolution before retiring", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  for (const disk of [pending.acceptedBuffer, Uint8Array.of(1, 2, 3)]) {
    let retired = false;
    const answers = ["forget:source", "forget"];
    const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
      listRefusedRevertBackups: async () => [{ id: "source", bytes: journal, legacy: false }],
      retireRefusedRevertBackup: async (_uri, _project, _id, _path, validate) => { await validate(); retired = true; },
      quickPick: async () => answers.shift(),
    });
    reopened.pauseNextRead(async () => {
      reopened.pauseNextList(async () => { ok((await reopened.host.fs.writeProject("memory-project", curationPath, disk)).ok); });
    });
    await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined), /durability is not confirmed|cannot be decoded/);
    equal(retired, false, "the snapshot remains discoverable after the intervening change");
    deepEqual(reopened.host.bytesOf(curationPath), disk);
    reopened.workspace.dispose();
  }
});

test("forgetting the last journal with a missing native backup requires a fresh no-ID open", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const copies = new Map([["source", journal]]);
  const missing = new Error("missing backup");
  const answers = ["forget:source", "forget"];
  const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async () => [...copies].map(([id, bytes]) => ({ id, bytes, legacy: false })),
    readBackup: async () => { throw missing; },
    isMissingBackupError: (error) => error === missing,
    retireRefusedRevertBackup: async (_uri, _project, id, _path, validate) => { await validate(); copies.delete(id); },
    quickPick: async () => answers.shift(),
  });
  await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath), "missing-id"), /reopen .*without the stale backup/);
  equal(reopened.workspace.documents().length, 0);
  equal(copies.size, 0);
  const fresh = await reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
  equal(fresh.model.getSnapshot().dirty, false);
  deepEqual(fresh.model.serialize(), curationBefore);
  fresh.dispose();
  reopened.workspace.dispose();
});

test("cancelling after forgetting one copy reports only that no further copies were removed", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const copies = new Map([["a", journal], ["b", journal]]);
  const answers: (string | undefined)[] = ["forget:a", "forget", undefined];
  const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async () => [...copies].map(([id, bytes]) => ({ id, bytes, legacy: false })),
    retireRefusedRevertBackup: async (_uri, _project, id, _path, validate) => { await validate(); copies.delete(id); },
    quickPick: async () => answers.shift(),
  });
  await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined), /no further copies were removed/);
  deepEqual([...copies.keys()], ["b"]);
  reopened.workspace.dispose();
});

test("forget validates disk after tombstone preparation before publication", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  for (const disk of [pending.acceptedBuffer, Uint8Array.of(1, 2, 3)]) {
    const records = new Map<string, Uint8Array>();
    const prepared = Promise.withResolvers<void>();
    const proceed = Promise.withResolvers<void>();
    const files: RecoveryBranchFiles = {
      mkdir: async () => {},
      list: async (dir) => [...records.keys()].filter((path) => path.startsWith(`${dir}/`)).map((path) => path.slice(dir.length + 1)),
      read: async (path) => { const value = records.get(path); if (value === undefined) throw new Error("missing"); return value.slice(); },
      write: async (path, bytes) => {
        records.set(path, bytes.slice());
        if (path.endsWith("/forget.meta-partial")) { prepared.resolve(); await proceed.promise; }
      },
      rename: async (from, to) => {
        const value = records.get(from);
        if (value === undefined || records.has(to)) throw new Error("invalid rename");
        records.set(to, value); records.delete(from);
      },
    };
    await writeRecoveryBranch(files, "/journal", "source", null, journal);
    const answers = ["forget:source", "forget"];
    const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
      listRefusedRevertBackups: async () => (await readRecoveryBranches(files, "/journal"))
        .map((branch) => ({ id: branch.id, bytes: branch.bytes!, legacy: false })),
      retireRefusedRevertBackup: async (_uri, _project, id, _path, validate) => {
        await writeRecoveryBranch(files, "/journal", "forget", id, null, validate);
      },
      quickPick: async () => answers.shift(),
    });
    const opening = reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
    await prepared.promise;
    ok(records.has("/journal/forget.meta-partial"));
    ok((await reopened.host.fs.writeProject("memory-project", curationPath, disk)).ok);
    proceed.resolve();
    await rejects(opening, /durability is not confirmed|cannot be decoded/);
    const branches = await readRecoveryBranches(files, "/journal");
    deepEqual(branches.map((branch) => branch.id), ["source"]);
    deepEqual(branches[0]!.bytes, journal);
    equal(records.has("/journal/forget.meta"), false);
    reopened.workspace.dispose();
  }
});

test("a case-alias open cannot publish an extra recovery fork, even while the first open is pending", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const journal = encodeBackup(original.model, pending);
  original.dispose();
  source.workspace.dispose();
  const copies = new Map([["source", journal]]);
  const started = Promise.withResolvers<void>();
  const proceed = Promise.withResolvers<void>();
  const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async () => [...copies].map(([id, bytes]) => ({ id, bytes, legacy: false })),
    forkRefusedRevertBackup: async (_uri, _project, bytes) => {
      started.resolve();
      await proceed.promise;
      copies.set("fork", bytes.slice());
      return "fork";
    },
    quickPick: async () => "source",
  });
  const first = reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined);
  await started.promise;
  await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath.toUpperCase()), undefined), /already open or opening/);
  deepEqual([...copies.keys()], ["source"]);
  proceed.resolve();
  const document = await first;
  deepEqual([...copies.keys()], ["source", "fork"]);
  await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath.toUpperCase()), undefined), /already open or opening/);
  deepEqual([...copies.keys()], ["source", "fork"]);
  document.dispose();
  reopened.workspace.dispose();
});

test("forget previews the selected distinct artwork and closing preview preserves every copy", async () => {
  const source = curationHarness(rootMain);
  const original = await source.provider.openCustomDocument(source.uri(curationPath), undefined);
  await source.failCuration();
  const pending = source.workspace.curationPending(curationPath);
  ok(pending);
  const first = encodeBackup(original.model, pending);
  const second = first.slice();
  decodeBackup(second).bytes[6] ^= 1;
  original.dispose();
  source.workspace.dispose();
  let previews = 0;
  let retired = false;
  const reopened = curationHarness(rootMain, undefined, undefined, {}, "/project", "memory-project", {
    listRefusedRevertBackups: async () => [{ id: "a", bytes: first, legacy: false }, { id: "b", bytes: second, legacy: false }],
    previewRecoveryCopy: async (_uri, bytes) => {
      previews += 1;
      const selected = decodeBackup(bytes).bytes;
      const other = decodeBackup(first).bytes;
      deepEqual(selected, decodeBackup(second).bytes);
      ok(selected.some((byte, index) => byte !== other[index]));
      return false;
    },
    retireRefusedRevertBackup: async () => { retired = true; },
    quickPick: async () => "forget:b",
  });
  await rejects(reopened.provider.openCustomDocument(reopened.uri(curationPath), undefined), /preview was closed/);
  equal(previews, 1);
  equal(retired, false);
  reopened.workspace.dispose();
});

test("recovery preview cannot complete before delayed artwork and fingerprint are displayed", async () => {
  const parsed = readTileset(curationBefore, curationPath);
  ok(parsed.ok);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let finished = false;
  const sent: { type: string; digest?: string; group?: string }[] = [];
  const receive = createRecoveryPreviewProtocol(parsed.value, "reviewed-group", "exact-fingerprint", async (message) => {
    const item = message as { type: string; digest?: string; group?: string };
    sent.push(item);
    if (item.type === "tile") { started.resolve(); await release.promise; }
  }, () => { finished = true; });
  await receive({ type: "ready" });
  deepEqual(sent[0], { type: "info", count: parsed.value.tiles.length, group: "reviewed-group", digest: "exact-fingerprint" });
  await receive({ type: "displayed" });
  await receive({ type: "done" });
  equal(finished, false, "metadata alone does not prove the artwork was shown");
  const tile = receive({ type: "tile", index: 0 });
  await started.promise;
  const displayed = receive({ type: "displayed" });
  const done = receive({ type: "done" });
  equal(finished, false, "a delayed tile cannot complete preview");
  release.resolve();
  await Promise.all([tile, displayed, done]);
  equal(finished, true, "completion follows delivery and the webview's render acknowledgement");
});

test("an empty recovery preview completes only after the empty state is displayed", async () => {
  const parsed = readTileset(curationBefore, curationPath);
  ok(parsed.ok);
  let finished = false;
  const receive = createRecoveryPreviewProtocol({ ...parsed.value, tiles: [] }, "group", "fingerprint", async () => {}, () => { finished = true; });
  await receive({ type: "ready" });
  await receive({ type: "done" });
  equal(finished, false);
  await receive({ type: "displayed" });
  await receive({ type: "done" });
  equal(finished, true);
});
