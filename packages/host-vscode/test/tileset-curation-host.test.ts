import { deepEqual, equal, match, ok, rejects } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { newProjectMainFile, writeMainFile } from "@tk-reawakened/editor-model/testing";
import type * as vscode from "vscode";
import { buildNewBoard, createDocumentWorkspace, kindById, type AnyDocument, type CurationRequest } from "@tk-reawakened/editor-model";
import { createBrowserSession } from "@tk-reawakened/editor-ui/browser-session";
import { platformError, type FileSystemService, type PlatformResult } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { TilesetCurationBridgeResponse } from "../src/tileset-curation-bridge.ts";
import { createVscodeTilesetCurationPort, releaseVscodeTilesetCurationPort, resolveVscodeCurationOwner, resolveVscodeCurationOwners } from "../src/tileset-curation-host.ts";
import { GameDocument, createGameEditorProvider } from "../src/custom-editor.ts";
import type { BridgeMessage } from "../src/document-bridge.ts";
import { decodeBackup, encodeBackup, recoverDocument } from "../src/document-backup.ts";
const projectId = "memory-project";
const mainPath = "Main/example.gam";
const path = "Tiles/Stone.tst";
const owner = { mainPath, projectFolder: "" };
const exampleMain = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/main/main_minor9.gam", import.meta.url)));
const emptyTileset = Uint8Array.of(20, 0, 0, 0, 6, 0);

// Drive the actual VS Code receivers. Only VS Code APIs are substituted; checkpoints and drafts use real project files.
const fakeVscode = `
export const state = { fs: null, open: true, listeners: 0, commands: new Map(), picks: [], errors: [], choiceIndex: 0, pathChoiceIndex: 0 };
const disposable = { dispose() {} };
const event = () => {
  state.listeners += 1;
  let active = true;
  return { dispose() { if (active) { active = false; state.listeners -= 1; } } };
};
export class Uri {
  constructor(path) { this.path = path; this.scheme = "file"; }
  static joinPath(root, ...segments) { return new Uri([root.path, ...segments].join("/")); }
  toString() { return "memory-project" + this.path.slice("/project".length); }
}
export const FileType = { File: 1, Directory: 2, SymbolicLink: 64 };
export const ViewColumn = { Beside: 2 };
export const UIKind = { Desktop: 1 };
export const env = { uiKind: 1 };
export class FileSystemError extends Error {
  constructor(error) { super(error.message); this.code = { "not-found": "FileNotFound", "not-a-directory": "FileNotADirectory", "is-a-directory": "FileIsADirectory" }[error.code]; }
}
const unwrap = (result) => { if (!result.ok) throw new FileSystemError(result.error); return result.value; };
const folder = { uri: new Uri("/project"), name: "Project", index: 0 };
const relative = (uri) => uri.path.slice("/project/".length);
const kind = { file: 1, directory: 2, link: 64 };
export const workspace = {
  getWorkspaceFolder: (uri) => state.open && (uri.path === "/project" || uri.path.startsWith("/project/")) ? folder : undefined,
  get workspaceFolders() { return state.open ? [folder] : []; },
  textDocuments: [],
  onDidChangeTextDocument: event,
  onDidChangeWorkspaceFolders: event,
  onWillSaveTextDocument: event,
  onDidSaveTextDocument: event,
  createFileSystemWatcher: () => ({ ...disposable, onDidCreate: event, onDidChange: event, onDidDelete: event }),
  fs: {
    async readDirectory(uri) { return unwrap(await state.fs.list(relative(uri))).map((entry) => [entry.name, kind[entry.kind]]); },
    async readFile(uri) { return unwrap(await state.fs.readProject("memory-project", relative(uri))); },
    async stat(uri) {
      const info = unwrap(await state.fs.statProject("memory-project", relative(uri)));
      return { type: kind[info.kind], size: info.size, mtime: info.modifiedMs };
    },
  },
};
export function createPanel() {
  let receive;
  let onDispose;
  const posted = [];
  const waiters = [];
  return {
    webview: {
      html: "",
      onDidReceiveMessage(listener) { receive = listener; return disposable; },
      async postMessage(value) {
        posted.push(value);
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].type === value.type) waiters.splice(i, 1)[0].resolve();
        }
        return true;
      },
    },
    posted,
    waitForMessage(type) {
      if (posted.some((message) => message.type === type)) return Promise.resolve();
      const waiter = Promise.withResolvers();
      waiters.push({ type, resolve: waiter.resolve });
      return waiter.promise;
    },
    receive: async (message) => await receive(message),
    onDidDispose(listener) { onDispose = listener; return disposable; },
    dispose() { onDispose(); },
  };
}
export const window = {
  tabGroups: { all: [] },
  createWebviewPanel: createPanel,
  async showQuickPick(items) { state.picks.push(items); return items[state.picks.length === 1 ? state.choiceIndex : state.picks.length === 2 ? state.pathChoiceIndex : 0]; },
  async showErrorMessage(message) { state.errors.push(message); },
};
export const commands = {
  registerCommand(id, callback) { state.commands.set(id, callback); return disposable; },
};
`;
const fakeUrl = `data:text/javascript;base64,${Buffer.from(fakeVscode).toString("base64")}`;

interface ReadyMessage { readonly type: "tileset-curation-initialize"; readonly initialRequest: CurationRequest }
interface SceneInitializeMessage { readonly type: "initialize"; readonly curationAvailable: boolean }
interface BrushPrepareMessage { readonly type: "native-brush-prepare-result"; readonly requestId: string; readonly result: PlatformResult<unknown> }
type TestMessage = ReadyMessage | SceneInitializeMessage | TilesetCurationBridgeResponse | BrushPrepareMessage | { readonly type: "status" };
interface TestPanel extends vscode.WebviewPanel {
  readonly posted: TestMessage[];
  receive(message: unknown): Promise<void>;
  waitForMessage(type: string): Promise<void>;
}
const hooks = registerHooks({
  resolve(specifier, context, next) {
    return specifier === "vscode" ? { url: fakeUrl, shortCircuit: true } : next(specifier, context);
  },
});
const [{ createNativeTerrainTextEditorProvider }, { openVscodeTilesetCurationPanel }, { registerAnimationCommands }, { createVscodeFileSystem }, fake] = await Promise.all([
  import("../src/native-terrain-text-editor.ts"),
  import("../src/tileset-curation-panel.ts"),
  import("../src/animation-commands.ts"),
  import("../src/filesystem.ts"),
  import(fakeUrl) as Promise<{
    readonly Uri: new (path: string) => vscode.Uri;
    readonly createPanel: () => TestPanel;
    readonly state: { fs: FileSystemService; open: boolean; listeners: number; commands: Map<string, () => Promise<void>>; picks: unknown[][]; errors: string[]; choiceIndex: number; pathChoiceIndex: number };
  }>,
]).finally(() => hooks.deregister());

function fixture(files: Record<string, Uint8Array> = {}, validateCurationOpenDocument?: (document: AnyDocument) => string | null) {
  const host = createMemoryPlatformServices({ files: { [mainPath]: exampleMain, [path]: emptyTileset, ...files } });
  fake.state.fs = host.fs;
  fake.state.open = true;
  const workspace = createDocumentWorkspace({
    projectId, services: host,
    ...(validateCurationOpenDocument === undefined ? {} : { validateCurationOpenDocument }),
  });
  const context = { subscriptions: [] as vscode.Disposable[], extensionUri: new fake.Uri("/editor") } as vscode.ExtensionContext;
  const fs = createVscodeFileSystem(new fake.Uri("/project"));
  const gamePort = () => createVscodeTilesetCurationPort({
    fs, workspace, projectId, owner,
    resolveOwner: (candidate) => resolveVscodeCurationOwner(fs, projectId, candidate),
    resolveOwners: (candidates) => resolveVscodeCurationOwners(fs, projectId, candidates),
    isCurrent: () => fake.state.open, externalDocuments: () => [],
  });
  return { host, workspace, context, fs, gamePort };
}

test("a refused second curator cannot cancel the first live panel's draft", async () => {
  const { workspace, gamePort } = fixture();
  const first = gamePort();
  const second = gamePort();
  const opened = await first.dispatch({ action: "open", path });
  ok(opened.ok, opened.ok ? "" : opened.error.message);
  const refused = await second.dispatch({ action: "cancel" });
  ok(!refused.ok);
  equal(refused.error.code, "unavailable");
  const retained = await first.dispatch({ action: "recovery-list" });
  ok(retained.ok, retained.ok ? "" : retained.error.message);
  equal(retained.value.left?.path, path);
  releaseVscodeTilesetCurationPort(first);
  const resumed = await second.dispatch({ action: "recovery-list" });
  ok(resumed.ok, resumed.ok ? "" : resumed.error.message);
  equal(resumed.value.left?.path, path, "disposing the first receiving view preserves the shared draft for a resumed view");
  releaseVscodeTilesetCurationPort(second);
  workspace.dispose();
});
test("successful Cancel releases the curator lease for another panel", async () => {
  const { workspace, gamePort } = fixture();
  const first = gamePort();
  const second = gamePort();
  ok((await first.dispatch({ action: "open", path })).ok);
  const cancelled = await first.dispatch({ action: "cancel" });
  ok(cancelled.ok && cancelled.value.closed);
  const opened = await second.dispatch({ action: "open", path });
  ok(opened.ok, opened.ok ? "" : opened.error.message);
  equal(opened.value.left?.path, path);
  releaseVscodeTilesetCurationPort(second);
  workspace.dispose();
});

test("releasing a receiving lease during confirmation invalidates its publication authority", async () => {
  const { host, workspace, gamePort } = fixture();
  const first = gamePort();
  const second = gamePort();
  const opened = await first.dispatch({ action: "open", path });
  ok(opened.ok, opened.ok ? "" : opened.error.message);
  const staged = await first.dispatch({ action: "operate", operation: { kind: "blank" } });
  ok(staged.ok, staged.ok ? "" : staged.error.message);
  const reviewed = await first.dispatch({ action: "review" });
  ok(reviewed.ok && reviewed.value.review !== null);

  const checkpoints = workspace.checkpoints as unknown as { publishCuration: typeof workspace.checkpoints.publishCuration };
  const publish = checkpoints.publishCuration.bind(workspace.checkpoints);
  const atPublish = Promise.withResolvers<void>();
  const publishGate = Promise.withResolvers<void>();
  let authorityCurrentAfterRelease: boolean | null = null;
  Object.defineProperty(checkpoints, "publishCuration", {
    configurable: true,
    value: async (...args: Parameters<typeof publish>) => {
      atPublish.resolve();
      await publishGate.promise;
      authorityCurrentAfterRelease = args[1].isCurrent();
      return await publish(...args);
    },
  });
  const confirming = first.dispatch({
    action: "confirm", reviewId: reviewed.value.review.id,
    acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true,
  });
  await atPublish.promise;
  releaseVscodeTilesetCurationPort(first);
  const resumed = second.dispatch({ action: "recovery-list" });
  publishGate.resolve();
  const result = await confirming;
  const resumedResult = await resumed;
  ok(result.ok ? result.value.needsRecovery : true);
  equal(authorityCurrentAfterRelease, false);
  ok(resumedResult.ok, resumedResult.ok ? "" : resumedResult.error.message);
  deepEqual(host.bytesOf(path), emptyTileset, "a disposed receiver cannot publish after its confirmation is pending");
  releaseVscodeTilesetCurationPort(second);
  workspace.dispose();
});

test("an open document with no native edit history accepts reviewed structural curation", async () => {
  const { host, workspace, gamePort } = fixture();
  const openedDocument = await workspace.open(path);
  ok(openedDocument.ok, openedDocument.ok ? "" : openedDocument.error.message);
  const port = gamePort();
  ok((await port.dispatch({ action: "open", path })).ok);
  ok((await port.dispatch({ action: "operate", operation: { kind: "blank" } })).ok);
  const reviewed = await port.dispatch({ action: "review" });
  ok(reviewed.ok && reviewed.value.review !== null);
  const applied = await port.dispatch({
    action: "confirm", reviewId: reviewed.value.review.id,
    acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true,
  });
  ok(applied.ok, applied.ok ? "" : applied.error.message);
  ok(host.bytesOf(path)?.some((byte, index) => byte !== emptyTileset[index]));
  releaseVscodeTilesetCurationPort(port);
  workspace.dispose();
});

test("curation replacement refuses at the receiving boundary for the exact adapter with native history", async () => {
  let unsafeDocument: AnyDocument | null = null;
  const refusal = "The open custom adapter has existing native Undo/Redo history.";
  const { host, workspace, gamePort } = fixture({}, (document) => document === unsafeDocument ? refusal : null);
  const openedDocument = await workspace.open(path);
  ok(openedDocument.ok, openedDocument.ok ? "" : openedDocument.error.message);
  unsafeDocument = openedDocument.document;
  const port = gamePort();
  ok((await port.dispatch({ action: "open", path })).ok);
  ok((await port.dispatch({ action: "operate", operation: { kind: "blank" } })).ok);
  const reviewed = await port.dispatch({ action: "review" });
  ok(reviewed.ok && reviewed.value.review !== null);
  const rejected = await port.dispatch({
    action: "confirm", reviewId: reviewed.value.review.id,
    acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true,
  });
  match(rejected.ok ? rejected.value.message ?? "" : rejected.error.message, /existing native Undo\/Redo history/);
  deepEqual(host.bytesOf(path), emptyTileset);
  releaseVscodeTilesetCurationPort(port);
  workspace.dispose();
});

test("native edit history stays unsafe for replacement after save and Undo", async () => {
  const { workspace, fs } = fixture();
  const opened = await workspace.open(mainPath);
  ok(opened.ok, opened.ok ? "" : opened.error.message);
  ok(opened.document.kind === "main");
  const main = opened.document;
  let undoNative: (() => void) | null = null;
  const adapter = new GameDocument(
    new fake.Uri(`/project/${mainPath}`), opened.document, workspace, fs, {} as never,
    { capabilities: [] } as never, (event) => { undoNative = event.undo; }, createBrowserSession(),
  );
  equal(adapter.hasNativeUndoRedoEntries(), false);
  equal(adapter.curationHistoryRefusal(), null);
  const applied = main.apply({ type: "set-game-title", title: "Native history" });
  ok(applied.ok, applied.ok ? "" : applied.rejection.message);
  adapter.didEdit(applied.editId);
  ok((await main.save()).ok);
  undoNative?.();
  equal(adapter.hasNativeUndoRedoEntries(), true);
  match(adapter.curationHistoryRefusal() ?? "", /existing native Undo\/Redo history/);
  adapter.dispose();
  workspace.dispose();
});


test("hot-exit backups retain pending curation provenance and decode ordinary backups as absent", async () => {
  const { workspace } = fixture();
  const opened = await workspace.open(path);
  ok(opened.ok, opened.ok ? "" : opened.error.error.message);
  const acceptedBuffer = Uint8Array.from({ length: 64 }, (_, index) => index);
  const reviewedDisk = Uint8Array.from({ length: 64 }, (_, index) => 255 - index);
  const pending = { path, groupId: "curation-group", acceptedEditId: "accepted-edit", acceptedRevision: opened.document.editRevision, acceptedBuffer, reviewedDisk, priorUnreceiptedBuffer: null, authorityExactAtBackup: false };
  const encoded = encodeBackup(opened.document, pending);
  const recovered = decodeBackup(encoded);
  deepEqual(recovered.pending, pending, "binary sections round-trip every accepted and reviewed byte exactly");
  deepEqual(recovered.bytes, emptyTileset);
  equal(encoded.byteLength - (emptyTileset.byteLength + acceptedBuffer.byteLength + reviewedDisk.byteLength) <= 512, true, "the small binary payload's envelope overhead remains bounded");
  const ordinary = decodeBackup(encodeBackup(opened.document));
  equal(ordinary.pending, null);
  deepEqual(ordinary.bytes, emptyTileset);
  workspace.dispose();
});

test("malformed reviewed baseline recovers valid backup bytes and revokes old exact discard authority (#4528)", async () => {
  const malformedDisk = Uint8Array.of(0);
  const { host, workspace } = fixture({ [path]: malformedDisk });
  const identity = { key: path, projectId, path };
  const kind = kindById("tileset");
  ok(kind);
  const opened = kind.create(workspace.storage, identity, emptyTileset);
  ok(opened.ok, opened.ok ? "" : opened.error.error.message);
  const accepted = opened.document.restoreVersion(emptyTileset, "Accepted curation");
  ok(accepted.ok);
  const pending = {
    path, groupId: "malformed-baseline-repair", acceptedEditId: accepted.editId,
    acceptedRevision: opened.document.editRevision, acceptedBuffer: emptyTileset,
    reviewedDisk: malformedDisk, priorUnreceiptedBuffer: null, authorityExactAtBackup: true,
  };
  const backup = encodeBackup(opened.document, pending);
  const recovered = await recoverDocument(kind, workspace.storage, identity, backup);
  ok(recovered.ok, recovered.ok ? "" : recovered.error.error.message);
  deepEqual(recovered.document.serialize(), emptyTileset, "malformed baseline bytes never replace the valid backup");
  ok(recovered.pending);
  equal(recovered.pending.authorityExactAtBackup, false, "malformed disk bytes cannot retain exact discard authority");
  ok(recovered.document.getSnapshot().conflict, "the valid backup stays guarded until an explicit choice");
  deepEqual(host.bytesOf(path), malformedDisk, "recovery never overwrites malformed disk bytes by itself");
  workspace.dispose();
});

test("a custom board can select a saved donor through the VS Code filesystem adapter", async () => {
  const nestedPath = `Game/Example/${path}`;
  const donorPath = "Game/Example/Tiles/Donor.tst";
  const boardPath = "Game/Example/Boards/Start.brd";
  const board = buildNewBoard({ name: "Start", coordSystem: "2d", pixelCoordinates: false, width: 1, height: 1, layers: 1, backgroundImage: "", template: null });
  ok(board.ok);
  const donor = new Uint8Array(6 + 256);
  donor.set([20, 0, 1, 0, 6, 0, 4]);
  const { host, workspace, fs } = fixture({
    [mainPath]: new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url))),
    [nestedPath]: emptyTileset,
    [donorPath]: donor,
    [boardPath]: board.bytes,
  });
  const folder = { uri: new fake.Uri("/project"), key: projectId };
  const uriFor = (_folder: typeof folder, candidate: string) => new fake.Uri(`/project/${candidate}`);
  const provider = createGameEditorProvider({
    capabilities: host.capabilities,
    folderOf: () => folder,
    fileSystem: () => fs,
    dialogs: () => host.dialogs,
    uriFor, createCurationPort: (options) => createVscodeTilesetCurationPort({
      ...options, resolveOwners: (paths) => resolveVscodeCurationOwners(options.fs, options.projectId, paths),
    }),
    readBackup: async () => new Uint8Array(),
    writeBackup: async () => "",
    deleteBackup: async () => undefined,
    saveEditor: async () => undefined,
    openEditor: async () => undefined,
    quickPick: async () => undefined,
  }, () => undefined);
  const openTileset = await provider.openCustomDocument(uriFor(folder, nestedPath), undefined);
  const openBoard = await provider.openCustomDocument(uriFor(folder, boardPath), undefined);
  let receive!: (message: unknown) => unknown;
  let dispose!: () => void;
  const replies: BridgeMessage[] = [];
  provider.resolveCustomEditor(openBoard, {
    onDidReceiveMessage: (listener) => { receive = listener; return { dispose() {} }; },
    onDidDispose: (listener) => { dispose = listener; return { dispose() {} }; },
    postMessage: async (message) => { replies.push(message); return true; },
  });
  await receive({ type: "tileset-curation", requestId: "open", request: { action: "open", path: nestedPath } });
  const opened = replies.at(-1);
  ok(opened?.type === "tileset-curation-result");
  ok(opened.result.ok, opened.result.ok ? "" : opened.result.error.message);
  deepEqual(opened.result.value.candidates.map(({ path: candidate }) => candidate), [donorPath, nestedPath]);
  await receive({ type: "tileset-curation", requestId: "donor", request: { action: "choose", pane: "right", path: donorPath, discardDraft: false } });
  const chosen = replies.at(-1);
  ok(chosen?.type === "tileset-curation-result" && chosen.result.ok);
  equal(chosen.result.value.right?.path, donorPath);
  const strict = await fs.readProjectBounded(projectId, donorPath, donor.byteLength, new AbortController().signal);
  ok(!strict.ok && strict.error.code === "unavailable");
  equal(chosen.result.value.right?.tileCount, 1);
  deepEqual(host.bytesOf(donorPath), donor);
  dispose();
  openBoard.dispose();
  openTileset.dispose();
  workspace.dispose();
});

async function protectedCheckpoint() {
  // TST v20, one 16×16 indexed tile: the historical and current versions differ at the first pixel.
  const prior = new Uint8Array(6 + 256);
  prior.set([20, 0, 1, 0, 6, 0, 2]);
  const updated = prior.slice();
  updated[6] = 4;
  const project = fixture({ [path]: prior });
  const { host, workspace } = project;
  const named = await workspace.checkpoints.createNamedCheckpoint("Saved tiles", [{ path, bytes: prior }]);
  ok(named.ok, named.ok ? "" : named.error.message);
  const written = await host.fs.writeProject(projectId, path, updated);
  ok(written.ok);
  const protectedVersion = await workspace.checkpoints.prepareCuration([{ path, bytes: prior, checkpointBefore: updated, expectedBefore: updated }], owner, {
    reviewId: "protect-before-reopen", purpose: "initial", restores: null, unchangedPrerequisites: [], isCurrent: () => true,
    validate: async () => null, guard: async () => null, onAccepted: null,
  });
  ok(protectedVersion.ok, protectedVersion.ok ? "" : protectedVersion.error.message);
  return { ...project, named: named.value, updated };
}

const sceneText = `contract: scene
version: 1.0.0-pre.2
name: Reopened scene
projection: 2d
pixelCoordinates: true
size: {width: 1, height: 1}
floors: [{id: ground, tiles: [[1, 0]]}]
tilePalette: [{}]
`;

async function send(panel: TestPanel, requestId: string, request: CurationRequest) {
  await panel.receive({ type: "tileset-curation", requestId, request });
  const reply = panel.posted.findLast((message) => message.type === "tileset-curation-result" && message.requestId === requestId);
  ok(reply?.type === "tileset-curation-result", `No response for ${requestId}`);
  return reply.result;
}

test("closing the first native scene preserves the owning game's staged edits for a second or reopened scene", async () => {
  const { host, workspace, context, gamePort } = fixture({
    "Boards/A.tkrscn": new TextEncoder().encode(sceneText),
    "Boards/B.tkrscn": new TextEncoder().encode(sceneText),
  });
  const provider = createNativeTerrainTextEditorProvider(
    context, () => "", () => workspace.history,
    () => { throw new Error("This test does not run the game"); },
    () => createBrowserSession(), gamePort,
  );
  const openScene = async (name: string): Promise<TestPanel> => {
    const panel = fake.createPanel();
    const document = { uri: new fake.Uri(`/project/Boards/${name}.tkrscn`), version: 1, isDirty: false, isClosed: false, getText: () => sceneText } as vscode.TextDocument;
    await provider.resolveCustomTextEditor(document, panel, {} as vscode.CancellationToken);
    await panel.receive({ type: "ready" });
    const initialized = panel.posted.find((message) => message.type === "initialize");
    ok(initialized?.type === "initialize" && initialized.curationAvailable);
    return panel;
  };
  const first = await openScene("A");
  const opened = await send(first, "open", { action: "open", path });
  ok(opened.ok, opened.ok ? "" : opened.error.message);
  const malformed = await send(first, "bad-duplicate", { action: "operate", operation: { kind: "duplicate", position: 1, newTilePath: "" } });
  ok(!malformed.ok);
  equal(malformed.error.code, "invalid-request");
  const staged = await send(first, "blank", { action: "operate", operation: { kind: "blank" } });
  ok(staged.ok, staged.ok ? "" : staged.error.message);
  equal(staged.value.left?.tileCount, 1);
  first.dispose();
  const second = await openScene("B");
  const fromSecond = await send(second, "second", { action: "review" });
  ok(fromSecond.ok, fromSecond.ok ? "" : fromSecond.error.message);
  equal(fromSecond.value.review?.files[0]?.path, path);
  second.dispose();
  const reopened = await openScene("A");
  const fromReopened = await send(reopened, "reopened", { action: "recovery-list" });
  ok(fromReopened.ok, fromReopened.ok ? "" : fromReopened.error.message);
  equal(fromReopened.value.review?.id, fromSecond.value.review?.id);
  const postedBefore = first.posted.length;
  await first.receive({ type: "tileset-curation", requestId: "closed", request: { action: "cancel" } });
  equal(first.posted.length, postedBefore);
  const stillStaged = await send(reopened, "still-staged", { action: "recovery-list" });
  ok(stillStaged.ok && stillStaged.value.staged && !stillStaged.value.closed);
  fake.state.open = false;
  const removed = await send(reopened, "project-closed", { action: "recovery-list" });
  ok(!removed.ok);
  match(removed.error.message, /original project is closed/i);
  deepEqual(host.bytesOf(path), emptyTileset);
  reopened.dispose();
  for (const subscription of context.subscriptions) subscription.dispose();
  workspace.dispose();
});

test("a loose native scene cannot advertise curation using invalid Main bytes", async () => {
  const scenePath = "Boards/Loose.tkrscn";
  const { workspace, context, gamePort } = fixture({
    [mainPath]: Uint8Array.of(0),
    [scenePath]: new TextEncoder().encode(sceneText),
  });
  const provider = createNativeTerrainTextEditorProvider(
    context, () => "", () => workspace.history,
    () => { throw new Error("This test does not run the game"); },
    () => createBrowserSession(), gamePort,
  );
  const panel = fake.createPanel();
  const document = { uri: new fake.Uri(`/project/${scenePath}`), version: 1, isDirty: false, isClosed: false, getText: () => sceneText } as vscode.TextDocument;
  await provider.resolveCustomTextEditor(document, panel, {} as vscode.CancellationToken);
  await panel.receive({ type: "ready" });
  const initialized = panel.posted.find((message) => message.type === "initialize");
  ok(initialized?.type === "initialize");
  equal(initialized.curationAvailable, false);
  const refused = await send(panel, "loose-scene", { action: "open", path });
  ok(!refused.ok);
  equal(refused.error.code, "unavailable");
  panel.dispose();
  for (const subscription of context.subscriptions) subscription.dispose();
  workspace.dispose();
});

test("the VS Code scene host cannot issue a fresh managed brush token after ordinary curation reads", async () => {
  const scenePath = "Boards/Brush.tkrscn";
  const brushPath = "Tiles/Brush.tkrtst";
  const tilePath = "Tiles/Member.tkrtle";
  const artworkPath = "Art/Brush.tkrart";
  const encoder = new TextEncoder();
  const sceneBytes = encoder.encode(sceneText);
  const { host, workspace, context, gamePort } = fixture({
    [scenePath]: sceneBytes,
    [brushPath]: encoder.encode(`contract: tileset
version: 1.0.0-pre.2
name: Brush
expects: {projection: 2d, cellSize: [32, 32]}
tiles: [{tile: ${tilePath}}]
outputBinding: {target: Tiles/brush.tst, detail: 1, slots: [{slot: 1, tile: ${tilePath}}]}
`),
    [tilePath]: encoder.encode(`contract: tile
version: 1.0.0-pre.1
name: Member
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {source: ${artworkPath}, frame: still, region: tile}}
`),
    [artworkPath]: encoder.encode(JSON.stringify({
      contract: "artwork-source", version: "1.0.0-pre.1", canvas: [32, 32],
      layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
      regions: [{ id: "tile", name: "Tile" }],
      frames: [{ id: "still", name: "Still", durationMs: 100, cels: [], regions: [{ region: "tile", rect: [0, 0, 32, 32] }], recipe: null, overrides: [] }],
      retired: { layers: [], frames: [], regions: [] },
    })),
  });
  const provider = createNativeTerrainTextEditorProvider(
    context, () => "", () => workspace.history,
    () => { throw new Error("This test does not run the game"); },
    () => createBrowserSession(), gamePort,
  );
  const panel = fake.createPanel();
  const document = {
    uri: new fake.Uri(`/project/${scenePath}`), version: 1, isDirty: false, isClosed: false, getText: () => sceneText,
  } as vscode.TextDocument;
  await provider.resolveCustomTextEditor(document, panel, {} as vscode.CancellationToken);
  await panel.receive({ type: "ready" });
  const opened = await send(panel, "open-ordinary-palette", { action: "open", path });
  ok(opened.ok, opened.ok ? "" : opened.error.message);
  equal(opened.value.left?.path, path);
  await panel.receive({ type: "native-brush-prepare", requestId: "fresh-brush", tilesetPath: brushPath });
  const reply = panel.posted.findLast((message) => message.type === "native-brush-prepare-result" && message.requestId === "fresh-brush");
  ok(reply?.type === "native-brush-prepare-result" && !reply.result.ok);
  match(reply.result.error.message, /does not support safe bounded project reads/);
  deepEqual(host.bytesOf(scenePath), sceneBytes);
  panel.dispose();
  for (const subscription of context.subscriptions) subscription.dispose();
  workspace.dispose();
});

test("disposing the native scene cancels an in-flight brush enumeration and releases its subscriptions (#4537)", async () => {
  const scenePath = "Boards/BrushPending.tkrscn";
  const brushPath = "Tiles/BrushPending.tkrtst";
  const tilePath = "Tiles/MemberPending.tkrtle";
  const artworkPath = "Art/BrushPending.tkrart";
  const encoder = new TextEncoder();
  const sceneBytes = encoder.encode(sceneText);
  const { host, workspace, context, gamePort } = fixture({
    [scenePath]: sceneBytes,
    [brushPath]: encoder.encode(`contract: tileset
version: 1.0.0-pre.2
name: Brush
expects: {projection: 2d, cellSize: [32, 32]}
tiles: [{tile: ${tilePath}}]
outputBinding: {target: Tiles/brush.tst, detail: 1, slots: [{slot: 1, tile: ${tilePath}}]}
`),
    [tilePath]: encoder.encode(`contract: tile
version: 1.0.0-pre.1
name: Member
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {source: ${artworkPath}, frame: still, region: tile}}
`),
    [artworkPath]: encoder.encode(JSON.stringify({
      contract: "artwork-source", version: "1.0.0-pre.1", canvas: [32, 32],
      layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
      regions: [{ id: "tile", name: "Tile" }],
      frames: [{ id: "still", name: "Still", durationMs: 100, cels: [], regions: [{ region: "tile", rect: [0, 0, 32, 32] }], recipe: null, overrides: [] }],
      retired: { layers: [], frames: [], regions: [] },
    })),
  });
  const provider = createNativeTerrainTextEditorProvider(
    context, () => "", () => workspace.history,
    () => { throw new Error("This test does not run the game"); },
    () => createBrowserSession(), gamePort,
  );
  const panel = fake.createPanel();
  const document = {
    uri: new fake.Uri(`/project/${scenePath}`), version: 1, isDirty: false, isClosed: false, getText: () => sceneText,
  } as vscode.TextDocument;
  await provider.resolveCustomTextEditor(document, panel, {} as vscode.CancellationToken);
  await panel.receive({ type: "ready" });
  await panel.waitForMessage("initialize");

  const originalFs = fake.state.fs;
  const enumerationStarted = Promise.withResolvers<void>();
  const continueEnumeration = Promise.withResolvers<void>();
  let holdTilesEnumeration = false;
  let boundedReads = 0;
  fake.state.fs = {
    ...originalFs,
    list: async (directory) => {
      if (holdTilesEnumeration && directory === "Tiles") {
        holdTilesEnumeration = false;
        enumerationStarted.resolve();
        await continueEnumeration.promise;
      }
      return originalFs.list(directory);
    },
    readProjectBounded: async (project, assetPath, maxBytes, signal) => {
      boundedReads += 1;
      return originalFs.readProjectBounded(project, assetPath, maxBytes, signal);
    },
  };
  const subscriptionsBeforeRequest = fake.state.listeners;
  holdTilesEnumeration = true;
  let settled = false;
  const preparing = panel.receive({ type: "native-brush-prepare", requestId: "pending-brush", tilesetPath: brushPath })
    .finally(() => { settled = true; });
  await enumerationStarted.promise;
  equal(fake.state.listeners, subscriptionsBeforeRequest + 2, "the pending brush read owns its workspace cancellation subscriptions");
  panel.dispose();
  equal(fake.state.listeners, subscriptionsBeforeRequest, "panel disposal releases both subscriptions immediately");
  equal(settled, false, "enumeration is still held, so cancellation does not rely on the read finishing");
  continueEnumeration.resolve();
  await preparing;
  equal(boundedReads, 0, "the canceled request never starts bounded asset reads");
  for (const subscription of context.subscriptions) subscription.dispose();
  workspace.dispose();
  deepEqual(host.bytesOf(scenePath), sceneBytes);
});

test("standalone curation waits for ready then remounts against the existing review", async () => {
  const { workspace, context, gamePort, named } = await protectedCheckpoint();
  const created = openVscodeTilesetCurationPanel(context, () => "", gamePort(), { action: "history-review", source: { kind: "checkpoint", groupId: named.id, path } }) as TestPanel;
  deepEqual(created.posted, [], "the host waits for the webview to listen");
  await created.receive({ type: "ready" });
  const initial = created.posted.at(-1);
  ok(initial?.type === "tileset-curation-initialize");
  const initialReview = send(created, "initial", initial.initialRequest);
  const readyAgain = created.receive({ type: "ready" });
  const reviewed = await initialReview;
  ok(reviewed.ok, reviewed.ok ? "" : reviewed.error.message);
  ok(reviewed.value.review !== null);
  equal(reviewed.value.review.files[0]?.action, "replace");
  equal(reviewed.value.review.files[0]?.path, path);
  equal(reviewed.value.review.purpose, "inverse");
  await readyAgain;
  const reload = created.posted.at(-1);
  ok(reload?.type === "tileset-curation-initialize");
  const resumed = await send(created, "resumed", reload.initialRequest);
  ok(resumed.ok && resumed.value.review !== null);
  equal(resumed.value.review.id, reviewed.value.review.id);
  deepEqual(resumed.value.review.files, reviewed.value.review.files);
  created.dispose();
  workspace.dispose();
});

test("VS Code Project recovery sends a protected old named checkpoint to history review", async () => {
  const { host, workspace, context, named, updated } = await protectedCheckpoint();
  // Both registered command and workspace use the project's actual persistent checkpoint files.
  const listed = await workspace.checkpoints.list();
  ok(listed.ok);
  const index = listed.value.findIndex((entry) => entry.id === named.id);
  ok(index >= 0);
  fake.state.picks = [];
  fake.state.errors = [];
  fake.state.choiceIndex = index;
  const opened: unknown[] = [];
  registerAnimationCommands(context, () => 0, (_folder, game, request) => opened.push({ owner: game, request }));
  const command = fake.state.commands.get("tkr.animationRecovery");
  ok(command !== undefined);
  await command();
  deepEqual(fake.state.errors, []);
  deepEqual(fake.state.picks[1], ["Restore original with Tileset Curator", "Delete recovery group", "Leave as is"]);
  deepEqual(opened, [{ owner, request: { action: "history-review", source: { kind: "checkpoint", groupId: named.id, path } } }]);
  deepEqual(host.bytesOf(path), updated);
  workspace.dispose();
});
test("Project recovery asks which protected file to review in a multi-file checkpoint", async () => {
  const otherPath = "Tiles/Other.tst";
  const prior = Uint8Array.of(20, 0, 1, 0, 6, 0, 2);
  const current = prior.slice();
  current[6] = 4;
  const { host, workspace, context } = fixture({ [path]: current, [otherPath]: current });
  const named = await workspace.checkpoints.createNamedCheckpoint("Two protected tilesets", [
    { path, bytes: prior }, { path: otherPath, bytes: prior },
  ]);
  ok(named.ok, named.ok ? "" : named.error.message);
  for (const target of [path, otherPath]) {
    const protectedVersion = await workspace.checkpoints.prepareCuration(
      [{ path: target, bytes: prior, checkpointBefore: current, expectedBefore: current }],
      owner,
      {
        reviewId: `protect-${target}`, purpose: "initial", restores: null, unchangedPrerequisites: [],
        isCurrent: () => true, validate: async () => null, guard: async () => null, onAccepted: null,
      },
    );
    ok(protectedVersion.ok, protectedVersion.ok ? "" : protectedVersion.error.message);
  }
  const groups = await workspace.checkpoints.list();
  ok(groups.ok);
  fake.state.picks = [];
  fake.state.errors = [];
  fake.state.choiceIndex = groups.value.findIndex((group) => group.id === named.value.id);
  fake.state.pathChoiceIndex = 1;
  const opened: unknown[] = [];
  registerAnimationCommands(context, () => 0, (_folder, game, request) => opened.push({ owner: game, request }));
  const command = fake.state.commands.get("tkr.animationRecovery");
  ok(command !== undefined);
  await command();
  deepEqual(fake.state.picks[1], [path, otherPath]);
  deepEqual(opened, [{
    owner,
    request: { action: "history-review", source: { kind: "checkpoint", groupId: named.value.id, path: otherPath } },
  }]);
  workspace.dispose();
});

test("VS Code owner batches preserve nested ownership with one fresh Main inventory per validation", async () => {
  const main = (projectPath: string): Uint8Array => {
    const encoded = writeMainFile({ ...newProjectMainFile(), projectPath });
    ok(encoded.ok);
    return encoded.value;
  };
  const parentMain = "Main/parent.gam";
  const childMain = "Main/child.gam";
  const brokenMain = "Main/broken.gam";
  const parentTile = "Game/Outer/Tiles/parent.tst";
  const childTile = "Game/Outer/Inner/Tiles/child.tst";
  const { host, workspace, fs } = fixture({
    [mainPath]: main(""),
    [parentMain]: main("Outer"),
    [childMain]: main("Outer/Inner"),
    [brokenMain]: Uint8Array.of(1, 2, 3),
    [parentTile]: emptyTileset,
    [childTile]: emptyTileset,
    "Game/Other/Tiles/other.tst": emptyTileset,
  });
  let mainReads = 0;
  let mainListings = 0;
  let failMainListing = false;
  let unreadableMain: string | null = null;
  fake.state.fs = {
    ...host.fs,
    list: async (folder) => {
      if (folder === "Main") {
        mainListings += 1;
        if (failMainListing) return platformError("io-error", "Main listing refused");
      }
      return host.fs.list(folder);
    },
    readProject: async (project, file) => {
      if (file.startsWith("Main/") && file.toLowerCase().endsWith(".gam")) mainReads += 1;
      if (file === unreadableMain) return platformError("io-error", "Main read refused");
      return host.fs.readProject(project, file);
    },
  };
  try {
    const paths = [path, parentTile, childTile, "game/outer/inner/tiles/CHILD.tst", mainPath, parentMain, childMain, "Boards/missing.brd"];
    const baseline = new Map<string, Awaited<ReturnType<typeof resolveVscodeCurationOwner>>>();
    for (const candidate of paths) baseline.set(candidate, await resolveVscodeCurationOwner(fs, projectId, candidate));
    equal(mainReads, 4 * paths.length, "the former per-path resolver rereads every Main for each candidate");
    equal(mainListings, paths.length);
    mainReads = 0;
    mainListings = 0;
    const batched = await resolveVscodeCurationOwners(fs, projectId, paths);
    deepEqual(batched.owners, baseline);
    deepEqual(batched.owners.get(path), { mainPath, layout: { projectFolder: "" } });
    deepEqual(batched.owners.get(parentTile), { mainPath: parentMain, layout: { projectFolder: "Game/Outer" } });
    deepEqual(batched.owners.get(childTile), { mainPath: childMain, layout: { projectFolder: "Game/Outer/Inner" } });
    deepEqual(batched.owners.get("game/outer/inner/tiles/CHILD.tst"), batched.owners.get(childTile));
    equal(mainReads, 4, "each declared Main is read once for the complete validation");
    equal(mainListings, 1);
    equal(await batched.verify(), null);
    equal(mainReads, 8, "boundary verification rereads each declared Main once");
    equal(mainListings, 2);

    ok((await host.fs.writeProject(projectId, childMain, main("Other"))).ok);
    const afterChange = await resolveVscodeCurationOwners(fs, projectId, [childTile]);
    deepEqual(afterChange.owners.get(childTile), { mainPath: parentMain, layout: { projectFolder: "Game/Outer" } }, "a later pass rereads ownership instead of using a stale cache");
    equal(mainReads, 12);
    equal(mainListings, 3);
    match((await batched.verify()) ?? "", /ownership inventory changed/, "a previously pinned batch detects a changed declaration");

    unreadableMain = parentMain;
    const unreadable = await resolveVscodeCurationOwners(fs, projectId, [parentTile, childTile]);
    deepEqual(unreadable.owners.get(parentTile), await resolveVscodeCurationOwner(fs, projectId, parentTile));
    deepEqual(unreadable.owners.get(childTile), await resolveVscodeCurationOwner(fs, projectId, childTile));
    ok((await host.fs.writeProject(projectId, childMain, main("Outer/Inner"))).ok);
    ok((await host.fs.writeProject(projectId, "Main/duplicate.gam", main("Outer/Inner"))).ok);
    const ambiguous = await resolveVscodeCurationOwners(fs, projectId, [childTile, childMain]);
    equal(ambiguous.owners.get(childTile), null, "equally specific game owners remain ambiguous");
    deepEqual(ambiguous.owners.get(childMain), { mainPath: childMain, layout: { projectFolder: "Game/Outer/Inner" } }, "exact main-file ownership still wins");
    unreadableMain = null;
    const throwingFs: FileSystemService = { ...fs, readProject: async () => { throw new Error("Main provider disconnected"); } };
    await rejects(resolveVscodeCurationOwners(throwingFs, projectId, [childTile]), /Main provider disconnected/);
    failMainListing = true;
    const failed = await resolveVscodeCurationOwners(fs, projectId, [parentTile, childTile]);
    deepEqual([...failed.owners], [[parentTile, null], [childTile, null]], "a failed Main inventory cannot assign owners");
  } finally {
    fake.state.fs = host.fs;
    workspace.dispose();
  }
});

test("a nested Main changed after the final ownership read refuses the target write", async () => {
  const main = (projectPath: string): Uint8Array => {
    const encoded = writeMainFile({ ...newProjectMainFile(), projectPath });
    ok(encoded.ok);
    return encoded.value;
  };
  const nestedMain = "Main/nested.gam";
  const target = "Game/Outer/Tiles/Stone.tst";
  const { host, workspace, fs } = fixture({
    [mainPath]: main("Outer"),
    [nestedMain]: main("Outer/Sub"),
    [target]: emptyTileset,
    "Game/Outer/Sub/Boards/consumer.brd": Uint8Array.of(1),
    "Game/Other/Tiles/marker.tst": emptyTileset,
  });
  const port = createVscodeTilesetCurationPort({
    fs, workspace, projectId,
    owner: { mainPath, projectFolder: "Game/Outer" },
    resolveOwner: (candidate) => resolveVscodeCurationOwner(fs, projectId, candidate),
    resolveOwners: (candidates) => resolveVscodeCurationOwners(fs, projectId, candidates),
    isCurrent: () => true, externalDocuments: () => [],
  });
  let armed = false;
  let mutated = false;
  let writingValidations = 0;
  fake.state.fs = {
    ...host.fs,
    readProject: async (project, file) => {
      const result = await host.fs.readProject(project, file);
      if (armed && file === nestedMain) {
        armed = false;
        ok((await host.fs.writeProject(projectId, nestedMain, main("Other"))).ok);
        mutated = true;
      }
      return result;
    },
  };
  const checkpoints = workspace.checkpoints as unknown as { prepareCuration: typeof workspace.checkpoints.prepareCuration };
  const prepare = checkpoints.prepareCuration.bind(workspace.checkpoints);
  Object.defineProperty(checkpoints, "prepareCuration", {
    configurable: true,
    value: async (...args: Parameters<typeof prepare>) => {
      const authority = args[2];
      const validate = authority.validate.bind(authority);
      Object.defineProperty(authority, "validate", {
        configurable: true,
        value: async (...parameters: Parameters<typeof validate>) => {
          if (parameters[0]?.files.some((file) => file.status === "writing") && ++writingValidations === 2) armed = true;
          return await validate(...parameters);
        },
      });
      return await prepare(...args);
    },
  });
  try {
    ok((await port.dispatch({ action: "open", path: target })).ok);
    ok((await port.dispatch({ action: "operate", operation: { kind: "blank" } })).ok);
    const reviewed = await port.dispatch({ action: "review" });
    ok(reviewed.ok && reviewed.value.review !== null && reviewed.value.review.refusals.length === 0);
    const result = await port.dispatch({
      action: "confirm", reviewId: reviewed.value.review.id,
      acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true,
    });
    ok(mutated, "the nested declaration changed after its read in the receiving-boundary batch");
    ok(result.ok && result.value.needsRecovery, "publication retains a recovery checkpoint");
    match(result.value.message ?? "", /declared game ownership inventory changed/i);
    deepEqual(host.bytesOf(target), emptyTileset, "no target bytes are written after the ownership change");
  } finally {
    fake.state.fs = host.fs;
    releaseVscodeTilesetCurationPort(port);
    workspace.dispose();
  }
});
