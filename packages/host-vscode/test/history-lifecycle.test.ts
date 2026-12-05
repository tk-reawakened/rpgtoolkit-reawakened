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
import { createGameEditorProvider, type GameDocument, type GameEditEvent, type GameEditorPort, type GameEditorProvider, type UriLike } from "../src/custom-editor.ts";
import { registerBoardUpgradeCommands } from "../src/board-upgrade-commands.ts";
import { createVscodeTilesetCurationPort } from "../src/tileset-curation-host.ts";
import { encodeBackup } from "../src/document-backup.ts";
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

function curationHarness(main: Uint8Array) {
  const host = createMemoryPlatformServices({ files: { [PATH]: main, [curationPath]: curationBefore } });
  const root = { path: "/project" };
  const folder = { uri: root, key: "memory-project" };
  const uri = (path: string) => ({ path: `/project/${path}` });
  const backups = new Map<string, Uint8Array>();
  let backupSequence = 0;
  let nextTargetWrite: (() => Promise<void>) | null = null;
  let nextTargetRead: (() => Promise<void>) | null = null;
  let refuse = false;
  let persistRefusedWrite = false;
  let targetWriteAttempts = 0;
  let bypassWorkbenchCallback = false;
  let bypassWorkbenchRevert = false;
  let beforeWorkbenchRevert: (() => void) | null = null;
  let workbenchSaves = 0;
  let workbenchReverts = 0;
  let contentChanges = 0;
  const events: GameEditEvent<UriLike>[] = [];
  let prompts = 0;
  let provider: GameEditorProvider<UriLike>;
  provider = createGameEditorProvider({
    capabilities: host.capabilities,
    folderOf: () => folder,
    fileSystem: () => ({
      ...host.fs,
      readProject: async (project, path) => {
        if (path === curationPath && nextTargetRead !== null) {
          const onRead = nextTargetRead;
          nextTargetRead = null;
          await onRead();
        }
        return host.fs.readProject(project, path);
      },
      writeProject: async (project, path, bytes) => {
        if (path === curationPath) targetWriteAttempts += 1;
        if (path === curationPath && refuse) {
          refuse = false;
          if (persistRefusedWrite) {
            persistRefusedWrite = false;
            const persisted = await host.fs.writeProject(project, path, bytes);
            if (!persisted.ok) return persisted;
          }
          return platformError("io-error", "simulated target storage failure");
        }
        if (path === curationPath && nextTargetWrite !== null) {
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
      if (document !== undefined) await provider.revertCustomDocument(document);
    },
    markContentChanged: () => { contentChanges += 1; },
    uriFor: (_folder, path) => uri(path),
    openEditor: async () => undefined,
    quickPick: async () => undefined,
    createCurationPort: createVscodeTilesetCurationPort,
  }, (event) => { events.push(event); });
  const { workspace } = provider.workspaceFor(folder);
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
      [{ path: curationPath, bytes, expectedBefore, checkpointBefore }],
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
    ok(workspace.curationPending(curationPath) !== null);
  }
  return {
    host, provider, workspace, uri, events, publishCuration, failCuration,
    skipWorkbenchCallback: () => { bypassWorkbenchCallback = true; },
    skipWorkbenchRevertCallback: () => { bypassWorkbenchRevert = true; },
    persistThenRefuseNextWrite: () => { refuse = true; persistRefusedWrite = true; },
    refuseNextWrite: () => { refuse = true; },
    editBeforeWorkbenchRevert: (edit: () => void) => { beforeWorkbenchRevert = edit; },
    pauseNextWrite: (beforeWrite: () => Promise<void>) => { nextTargetWrite = beforeWrite; },
    pauseNextRead: (onRead: () => Promise<void>) => { nextTargetRead = onRead; },
    storeBackup: (id: string, bytes: Uint8Array) => { backups.set(id, bytes.slice()); },
    get contentChanges() { return contentChanges; },
    get workbenchSaves() { return workbenchSaves; },
    get workbenchReverts() { return workbenchReverts; },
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
  await f.provider.revertCustomDocument(document);
  deepEqual(settlements, ["query", "revert"]);
  equal(f.prompts, 0);
  equal(f.workbenchReverts, 0, "the delivered native Revert callback does not request a nested Revert");
  equal(f.workspace.curationPending(curationPath), null);
  deepEqual(document.model.serialize(), curationBefore);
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

test("curator Revert keeps the accepted buffer when VS Code does not deliver native Revert", async () => {
  const f = curationHarness(rootMain);
  const document = await f.provider.openCustomDocument(f.uri(curationPath), undefined);
  await f.failCuration();
  f.skipWorkbenchRevertCallback();
  const pending = f.workspace.curationPending(curationPath);
  ok(pending);
  const discarded = await f.workspace.discardCurationPending(curationPath, pending.acceptedEditId);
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
  deepEqual(document.model.serialize(), curationAfter);
  equal(document.model.getSnapshot().dirty, true, "a failed write keeps the native working copy unsaved");

  const attemptsAfterFailure = f.targetWriteAttempts;
  await rejects(f.provider.revertCustomDocument(document), /revert|discard|write/i);
  equal(f.workspace.curationPending(curationPath)?.acceptedEditId, pending.acceptedEditId);
  deepEqual(document.model.serialize(), curationAfter);
  equal(document.model.getSnapshot().dirty, true, "a refused native Revert cannot clear VS Code's unsaved state");
  deepEqual(f.host.bytesOf(curationPath), curationAfter);

  await rejects(f.provider.saveCustomDocument(document), /save|curation|review/i);
  equal(f.targetWriteAttempts, attemptsAfterFailure, "ordinary Save cannot issue an unreviewed retry");
  equal(f.workspace.curationPending(curationPath)?.acceptedEditId, pending.acceptedEditId);
  deepEqual(document.model.serialize(), curationAfter);
  equal(document.model.getSnapshot().dirty, true);
  deepEqual(f.host.bytesOf(curationPath), curationAfter);
  document.dispose();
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
