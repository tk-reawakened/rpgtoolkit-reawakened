// Document history (ADR 0022 D12 and D12.10): what a creator can observe through a workspace, a store and the package
// exporter. Every test drives the real documents and the real store over the memory host; nothing here fakes a save.
import { readFile } from "node:fs/promises";
import { readTileset as readLegacyTileset } from "@tk-reawakened/core";
import { deepEqual, equal, match, notEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import type { CurationPublicationAuthority } from "../src/checkpoint-groups.ts";
import type { CurationRequest, CurationSnapshot } from "../src/tileset-curation-port.ts";
import { platformError, type FileSystemService } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import {
  acceptIgnoreOffer,
  createBoardFile,
  createDocumentHistoryStore,
  createDocumentWorkspace,
  createMemoryHistoryStorage,
  createNewProject,
  createProjectWizardHistory,
  createWizardHistory,
  createProjectTree,
  DEFAULT_HISTORY_POLICY,
  diffLines,
  ignoreOffer,
  newFontBytes,
  openHistoryPreview,
  runCheckpointedOperation,
  sha256Hex,
  type AnyDocument,
  type DocumentWorkspace,
  type HistoryPolicy,
} from "../src/index.ts";
import { createTilesetCurationSession } from "../src/tileset-curation.ts";
import { producedArchiveViolations } from "../src/package-export.ts";
import { exampleMain, exampleTileset, titleOf, withTitle } from "./fixtures.ts";
const PATH = "Main/example.gam";
const OTHER = "Main/other.gam";

type Fault = { mode: "none" | "all" | "entries" };

/** A project filesystem whose writes under the history folder fail on demand, so the editor's behavior when history breaks is observable. */
function faultyFs(base: FileSystemService, fault: Fault): FileSystemService {
  const blocked = (path: string): boolean => fault.mode !== "none" && path.startsWith(".tkr-history/") && (fault.mode === "all" || path.startsWith(".tkr-history/entries/"));
  return {
    ...base,
    write: async (path, bytes) => (blocked(path) ? platformError("io-error", "the history disk is full") : base.write(path, bytes)),
    writeProject: async (project, path, bytes) => (blocked(path) ? platformError("io-error", "the history disk is full") : base.writeProject(project, path, bytes)),
  };
}

function setUp(options: { readonly policy?: Partial<HistoryPolicy>; readonly files?: Record<string, Uint8Array>; readonly fault?: Fault } = {}) {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9), ...options.files } });
  const fault = options.fault ?? { mode: "none" };
  const services = { capabilities: host.capabilities, dialogs: host.dialogs, fs: faultyFs(host.fs, fault) };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services, historyPolicy: () => ({ ...DEFAULT_HISTORY_POLICY, ...options.policy }) });
  return { host, workspace, fault };
}

async function openDoc(workspace: DocumentWorkspace, path = PATH) {
  const opened = await workspace.open(path);
  ok(opened.ok);
  return opened.document;
}

const retitle = (document: AnyDocument, title: string): void => { ok(document.apply({ type: "set-game-title", title }).ok); };

function gameTitleOf(document: { getSnapshot(): unknown }): string {
  const snapshot = document.getSnapshot();
  if (typeof snapshot === "object" && snapshot !== null && "gameTitle" in snapshot && typeof snapshot.gameTitle === "string") return snapshot.gameTitle;
  throw new Error("not a game settings document");
}

const titlesOf = async (workspace: DocumentWorkspace, path = PATH): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await workspace.history.documentTimeline(path)) out.push(`${entry.reason}:${titleOf((await workspace.history.preview(entry.id))!.bytes)}`);
  return out;
};

test("a save keeps the version it replaces first, and autosaves inside the merge window share one entry", async () => {
  const { workspace } = setUp();
  const doc = await openDoc(workspace);
  const original = titleOf(exampleMain(9));
  retitle(doc, "A");
  ok((await doc.save("auto")).ok);
  retitle(doc, "B");
  ok((await doc.save("auto")).ok);
  deepEqual(await titlesOf(workspace), [`checkpoint:${original}`, "auto:B"], "A was merged away; the version before the window survives");
  const [, merged] = await workspace.history.documentTimeline(PATH);
  equal(merged!.merged, 2);
  retitle(doc, "C");
  ok((await doc.save("manual")).ok);
  deepEqual(await titlesOf(workspace), [`checkpoint:${original}`, "auto:B", "manual:C"], "a manual save is never merged");
});

test("without a merge window every autosave is its own entry", async () => {
  const { workspace } = setUp({ policy: { mergeWindowMs: 0 } });
  const doc = await openDoc(workspace);
  const original = titleOf(exampleMain(9));
  retitle(doc, "A");
  await doc.save("auto");
  retitle(doc, "B");
  await doc.save("auto");
  deepEqual(await titlesOf(workspace), [`checkpoint:${original}`, "auto:A", "auto:B"]);
});

test("identical content is stored once, and a blob that fails its own hash is never shown", async () => {
  const { host, workspace } = setUp({ policy: { mergeWindowMs: 0 } });
  const doc = await openDoc(workspace);
  retitle(doc, "Same");
  await doc.save("manual");
  doc.undo();
  doc.redo();
  retitle(doc, "Same too");
  await doc.save("manual");
  const timeline = await workspace.history.documentTimeline(PATH);
  const hashes = new Set(timeline.map((entry) => entry.sha256));
  const blobs = await host.fs.list(".tkr-history/blobs");
  ok(blobs !== null && blobs.ok);
  equal(blobs.value.length, hashes.size, "one file per distinct content");
  const victim = timeline.at(-1)!;
  ok((await host.fs.write(`.tkr-history/blobs/${victim.sha256}`, new Uint8Array([1, 2, 3]))).ok);
  await assertRejects(() => workspace.history.preview(victim.id), /SHA-256/);
});

async function assertRejects(run: () => Promise<unknown>, pattern: RegExp): Promise<void> {
  try { await run(); } catch (error) { ok(pattern.test(error instanceof Error ? error.message : String(error)), String(error)); return; }
  ok(false, "expected a rejection");
}

test("if history cannot keep the version about to be replaced, nothing is written and the save says why", async () => {
  const fault: Fault = { mode: "none" };
  const { host, workspace } = setUp({ fault });
  const doc = await openDoc(workspace);
  const before = host.bytesOf(PATH)!;
  retitle(doc, "Lost?");
  fault.mode = "all";
  const saved = await doc.save("auto");
  ok(!saved.ok);
  ok(/history could not keep the version it would replace/.test(saved.failure.message), saved.failure.message);
  deepEqual(host.bytesOf(PATH), before, "the previous version is still on disk");
  equal(doc.getSnapshot().dirty, true);
});

test("a history record that fails after a durable write leaves the file saved and the document clean, shows the problem, and the next save heals the gap", async () => {
  const fault: Fault = { mode: "none" };
  const { host, workspace } = setUp({ fault, policy: { mergeWindowMs: 0 } });
  const doc = await openDoc(workspace);
  retitle(doc, "One");
  ok((await doc.save("manual")).ok);
  fault.mode = "entries";
  retitle(doc, "Two");
  const saved = await doc.save("manual");
  ok(saved.ok, "the file was written");
  equal(titleOf(host.bytesOf(PATH)!), "Two");
  equal(doc.getSnapshot().dirty, false);
  ok(workspace.history.problems().some((problem) => /history could not be recorded/.test(problem.message)));
  fault.mode = "none";
  retitle(doc, "Three");
  ok((await doc.save("manual")).ok);
  ok((await titlesOf(workspace)).includes("checkpoint:Two"), "the version whose record failed was kept before it was replaced");
  equal(workspace.history.problems().length, 0, "the problem clears once the path records again");
});

test("a conflict keeps both versions: the external bytes before keeping mine, my unsaved work before loading theirs", async () => {
  const original = exampleMain(9);
  const mine = setUp();
  const keepDoc = await openDoc(mine.workspace);
  retitle(keepDoc, "Mine");
  mine.host.seed(PATH, withTitle(original, "Theirs"));
  ok(!(await keepDoc.save("manual")).ok);
  keepDoc.resolveConflict("keep-local");
  ok((await keepDoc.save("manual")).ok);
  ok((await titlesOf(mine.workspace)).includes("before-conflict-resolution:Theirs"));
  equal(titleOf(mine.host.bytesOf(PATH)!), "Mine");

  const theirs = setUp();
  const reloadDoc = await openDoc(theirs.workspace);
  retitle(reloadDoc, "Unsaved mine");
  theirs.host.seed(PATH, withTitle(original, "Theirs"));
  ok(!(await reloadDoc.save("manual")).ok);
  const resolved = await reloadDoc.resolveConflict("reload");
  ok(resolved.ok);
  equal(gameTitleOf(reloadDoc), "Theirs");
  ok((await titlesOf(theirs.workspace)).includes("before-conflict-resolution:Unsaved mine"), "the discarded work is in history");
});

test("a group captures every planned destination first, restores them as one action and reports each file; a restore restores back", async () => {
  const { host, workspace } = setUp({ files: { [OTHER]: withTitle(exampleMain(9), "Other before") } });
  const wizard = createWizardHistory(workspace.checkpoints);
  const planned = [PATH, OTHER, "Main/created.gam"];
  const before = new Map(planned.map((path) => [path, host.bytesOf(path)] as const));
  host.answerQuestions("continue");
  const ran = await runCheckpointedOperation(wizard, host.fs, { name: "Two-file wizard", planned }, async (write) => {
    const a = await write(PATH, withTitle(exampleMain(9), "Wizard A"));
    const b = await write(OTHER, withTitle(exampleMain(9), "Wizard B"));
    const c = await write("Main/created.gam", withTitle(exampleMain(9), "Wizard new"));
    return [a, b, c];
  });
  ok(ran.ok);
  ok(ran.value.every((write) => write.ok));
  equal(titleOf(host.bytesOf(OTHER)!), "Wizard B");

  const report = await workspace.restoreHistoryGroup(ran.groupId);
  deepEqual(report.files.map((file) => [file.path, file.result]), [[PATH, "restored"], [OTHER, "restored"], ["Main/created.gam", "restored"]]);
  deepEqual(host.bytesOf(PATH), before.get(PATH));
  deepEqual(host.bytesOf(OTHER), before.get(OTHER));
  equal(host.bytesOf("Main/created.gam"), undefined, "the file the operation created is gone");
  ok(report.restoreGroupId !== null);

  const again = await workspace.restoreHistoryGroup(ran.groupId);
  ok(again.files.every((file) => file.result === "already-as-wanted"), "restoring twice does not rewrite anything");

  const undone = await workspace.restoreHistoryGroup(report.restoreGroupId!);
  equal(titleOf(host.bytesOf(OTHER)!), "Wizard B", "a restore is itself restorable");
  equal(titleOf(host.bytesOf("Main/created.gam")!), "Wizard new");
  ok(undone.files.every((file) => file.result === "restored"));
});

test("creation publication remains pending when cancellation arrives during the workspace final checks", async () => {
  for (const phase of ["final-read", "external-current"] as const) {
    const path = `Tiles/cancelled-${phase}.tkrart`;
    const host = createMemoryPlatformServices();
    let current = true;
    let finalReadSeen = false;
    let reached!: () => void;
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { reached = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fs: FileSystemService = {
      ...host.fs,
      async readProject(project, readPath) {
        if (readPath === path && phase === "final-read") { reached(); await gate; }
        const result = await host.fs.readProject(project, readPath);
        if (readPath === path) finalReadSeen = true;
        return result;
      },
    };
    const workspace = createDocumentWorkspace({
      projectId: "memory-project",
      services: { capabilities: host.capabilities, dialogs: host.dialogs, fs },
      externalHistory: {
        async current(readPath) {
          if (readPath === path && phase === "external-current" && finalReadSeen) { reached(); await gate; }
          return null;
        },
        async apply() { return null; },
      },
    });
    const creation = workspace.checkpoints.createOnly([{ path, bytes: new TextEncoder().encode("brush") }], async () => null, () => current, null);
    await blocked;
    current = false;
    release();
    const result = await creation;
    ok(result.ok);
    equal(result.value.files[0]?.status, "pending");
    equal(host.bytesOf(path), undefined);
    workspace.dispose();
  }
});

test("replacement retry lets an open scene save acquire its scene-build publication lock", { timeout: 2000 }, async () => {
  const path = "Boards/pond.tkrscn";
  const before = `contract: scene
version: 1.0.0-pre.2
name: Pond
projection: 2d
size: {width: 1, height: 1}
floors: [{id: ground, tiles: [[1, 1]]}]
tilePalette: [{}, {legacy: grass.tst1}]
`;
  const after = before.replace("name: Pond", "name: Lake");
  const host = createMemoryPlatformServices({ files: { [path]: new TextEncoder().encode(before) } });
  let failInitialWrite = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, writePath, value) {
      if (writePath === path && failInitialWrite) {
        failInitialWrite = false;
        return platformError("io-error", "initial replacement write refused");
      }
      return host.fs.writeProject(project, writePath, value);
    },
  };
  const workspace = createDocumentWorkspace({
    projectId: "memory-project",
    services: { capabilities: host.capabilities, dialogs: host.dialogs, fs },
  });
  host.answerQuestions("continue");

  const created = await workspace.checkpoints.commit([{ path, bytes: new TextEncoder().encode(after) }]);
  ok(created.ok, JSON.stringify(created));
  equal(created.value.files[0]?.status, "failed");
  const opened = await workspace.open(path);
  ok(opened.ok);
  host.answerQuestions("continue");
  const retried = await workspace.checkpoints.retry(created.value.id);
  ok(retried.ok);
  equal(retried.value.files[0]?.status, "written", JSON.stringify(retried.value.files[0]));
  equal(new TextDecoder().decode(host.bytesOf(path)), after);
  ok(host.bytesOf("Boards/pond.brd") !== undefined, "the open scene's generated board save completed");
  workspace.dispose();
});

test("a destination planned before it exists is recorded first; a file the operation never registered is never deleted", async () => {
  const { host, workspace } = setUp();
  const begun = await workspace.checkpoints.begin(["Main/ghost.gam", "Main/mine.gam"], "Crash between write and registration");
  ok(begun.ok);
  const group = begun.value;
  deepEqual(group.files.map((file) => [file.path, file.before]), [["Main/ghost.gam", null], ["Main/mine.gam", null]]);
  // Mine is written and registered; ghost is written but the process "dies" before registering it.
  const mineBytes = withTitle(exampleMain(9), "Mine");
  ok((await host.fs.write("Main/mine.gam", mineBytes)).ok);
  ok((await workspace.checkpoints.registerWritten(group.id, "Main/mine.gam", mineBytes)).ok);
  ok((await host.fs.write("Main/ghost.gam", withTitle(exampleMain(9), "Ghost"))).ok);
  const report = await workspace.restoreHistoryGroup(group.id);
  deepEqual(report.files.map((file) => [file.path, file.result]), [["Main/ghost.gam", "kept-uncertain"], ["Main/mine.gam", "restored"]]);
  ok(host.bytesOf("Main/ghost.gam") !== undefined, "ownership could not be proved, so it stayed");
  equal(host.bytesOf("Main/mine.gam"), undefined);
  const forced = await workspace.restoreHistoryGroup(group.id, { only: ["Main/ghost.gam"], deleteUncertain: ["Main/ghost.gam"] });
  equal(forced.files[0]!.result, "restored");
  equal(host.bytesOf("Main/ghost.gam"), undefined, "deleted only by the user's explicit per-file choice");
});

test("a group that cannot be recorded writes nothing, and a failed file is reported and retried alone", async () => {
  const fault: Fault = { mode: "none" };
  const { host, workspace } = setUp({ fault, files: { [OTHER]: withTitle(exampleMain(9), "Other before") } });
  fault.mode = "all";
  host.answerQuestions("continue", "continue");
  const refused = await runCheckpointedOperation(createWizardHistory(workspace.checkpoints), host.fs, { name: "Wizard", planned: [PATH] }, async (write) => write(PATH, withTitle(exampleMain(9), "x")));
  ok(!refused.ok);
  equal(titleOf(host.bytesOf(PATH)!), titleOf(exampleMain(9)), "no write happened");
  fault.mode = "none";

  const ran = await runCheckpointedOperation(createWizardHistory(workspace.checkpoints), host.fs, { name: "Wizard", planned: [PATH, OTHER] }, async (write) => [await write(PATH, withTitle(exampleMain(9), "A")), await write(OTHER, withTitle(exampleMain(9), "B"))]);
  ok(ran.ok);
  // Another program locks one file: its restore fails while the other succeeds.
  const locking: FileSystemService = { ...host.fs, writeProject: async (project, path, bytes) => (path === OTHER ? platformError("permission-denied", "locked") : host.fs.writeProject(project, path, bytes)) };
  const lockedWorkspace = createDocumentWorkspace({ projectId: "memory-project", services: { capabilities: host.capabilities, dialogs: host.dialogs, fs: locking } });
  const partial = await lockedWorkspace.restoreHistoryGroup(ran.groupId);
  deepEqual(partial.files.map((file) => [file.path, file.result]), [[PATH, "restored"], [OTHER, "failed"]]);
  equal(partial.files[1]!.message, "locked");
  const retried = await workspace.restoreHistoryGroup(ran.groupId, { only: [OTHER] });
  deepEqual(retried.files.map((file) => [file.path, file.result]), [[OTHER, "restored"]]);
  equal(titleOf(host.bytesOf(OTHER)!), "Other before", "restored");
  equal(titleOf(host.bytesOf(PATH)!), titleOf(exampleMain(9)));
});

test("restoring into an open document is one accepted edit that undoes, asks before replacing unsaved work and keeps that work", async () => {
  const { host, workspace } = setUp({ policy: { mergeWindowMs: 0 } });
  const doc = await openDoc(workspace);
  retitle(doc, "Saved");
  await doc.save("manual");
  const first = (await workspace.history.documentTimeline(PATH)).find((entry) => entry.reason === "checkpoint")!;
  retitle(doc, "Unsaved work");
  host.answerQuestions("cancel");
  const declined = await workspace.restoreHistoryEntry(first.id);
  equal(declined.restoreGroupId, null);
  equal(gameTitleOf(doc), "Unsaved work", "declining changes nothing");
  equal(host.questions.at(-1)!.message.includes(PATH), true);

  host.answerQuestions("restore");
  const done = await workspace.restoreHistoryEntry(first.id);
  deepEqual(done.files.map((file) => file.result), ["restored"]);
  equal(gameTitleOf(doc), titleOf(exampleMain(9)));
  equal(doc.getSnapshot().dirty, false, "the restored version was saved");
  ok((await titlesOf(workspace)).includes("before-restore:Unsaved work"), "the unsaved version was kept first");
  ok(workspace.undo(doc).ok, "the restore is an edit the session can undo");
  equal(gameTitleOf(doc), "Unsaved work");
  host.answerQuestions("restore");
  const undone = await workspace.restoreHistoryGroup(done.restoreGroupId!);
  ok(undone.files.every((file) => file.result === "restored" || file.result === "already-as-wanted"));
});
test("accepted curation save failure blocks ordinary saves, preserves newer edits, and allows an exact fresh review", async () => {
  const path = "Tiles/curation.tst";
  const before = exampleTileset(1);
  const accepted = exampleTileset(2);
  const newer = exampleTileset(3);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  let failTargetSave = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, target, value) {
      if (target === path && failTargetSave) {
        failTargetSave = false;
        return platformError("io-error", "simulated save failure");
      }
      return host.fs.writeProject(project, target, value);
    },
  };
  let receivingDiscardCalls = 0;
  const workspace = createDocumentWorkspace({
    projectId: "memory-project",
    services: { ...host, fs },
    discardCurationPending: async (_document, revertReviewed) => {
      receivingDiscardCalls++;
      return revertReviewed();
    },
  });
  const opened = await workspace.open(path);
  ok(opened.ok);
  const document = opened.document;
  const evidence: { instance: object; beforeRevision: number; acceptedRevision: number; acceptedEditId: string }[] = [];
  const authority = (reviewId: string, purpose: CurationPublicationAuthority["purpose"], restores: string | null): CurationPublicationAuthority => ({
    reviewId, purpose, restores, isCurrent: () => true,
    unchangedPrerequisites: [],
    validate: async () => null,
    guard: async () => null,
    onAccepted: (_path, _before, _accepted, value) => { if (value !== null) evidence.push(value); },
  });
  const firstAuthority = authority("review-initial", "initial", null);
  const first = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: accepted, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/example.gam", projectFolder: "" }, firstAuthority,
  );
  ok(first.ok);
  const firstResult = await workspace.checkpoints.publishCuration(first.value.id, firstAuthority);
  ok(firstResult.ok);
  equal(firstResult.value.files[0]?.status, "failed");
  const pending = workspace.curationPending(path);
  ok(pending !== null);
  equal(pending.acceptedEditId, evidence[0]?.acceptedEditId);
  equal(evidence[0]?.instance, document);
  equal(evidence[0]?.acceptedRevision, evidence[0]!.beforeRevision + 1);
  deepEqual(document.serialize(), accepted);
  equal((await document.save("manual")).ok, false, "ordinary Save cannot bypass pending curation review");
  equal((await workspace.saveAs(document)).ok, false, "Save As cannot bypass pending curation review");
  workspace.release(document);
  ok(workspace.adopt(document, { ...pending, acceptedRevision: 0 }), "restored model adopts its pending curation provenance");
  equal(workspace.curationPending(path)?.acceptedRevision, document.editRevision, "adoption rebases the guard to the recovered model revision");
  equal((await document.save("manual")).ok, false, "restored pending provenance still blocks ordinary Save");
  equal((await workspace.saveAs(document)).ok, false, "restored pending provenance still blocks Save As");

  ok(document.restoreVersion(newer).ok);
  const refusedDiscard = await workspace.discardCurationPending(path, pending.acceptedEditId);
  equal(refusedDiscard.ok, false);
  equal(receivingDiscardCalls, 1, "host discard routes through the guarded callback");
  deepEqual(document.serialize(), newer, "safe discard leaves newer edits untouched");

  const freshAuthority = authority("review-remaining", "remaining", first.value.id);
  const fresh = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: before, expectedBefore: newer, checkpointBefore: before }],
    { mainPath: "Main/example.gam", projectFolder: "" }, freshAuthority,
  );
  ok(fresh.ok);
  const freshResult = await workspace.checkpoints.publishCuration(fresh.value.id, freshAuthority);
  ok(freshResult.ok);
  equal(freshResult.value.files[0]?.status, "written");
  equal(workspace.curationPending(path), null);
  deepEqual(host.bytesOf(path), before);
  workspace.dispose();
});
test("curation discard refuses matching failed-write bytes before retiring its pending guard", async () => {
  const path = "Tiles/ambiguous-curation.tst";
  const before = exampleTileset(1);
  const accepted = exampleTileset(2);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  let failOnce = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, target, bytes) {
      if (target === path && failOnce) {
        failOnce = false;
        const persisted = await host.fs.writeProject(project, target, bytes);
        ok(persisted.ok);
        return platformError("io-error", "write persisted but durability report failed");
      }
      return host.fs.writeProject(project, target, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs } });
  const opened = await workspace.open(path); ok(opened.ok);
  let document = opened.document;
  const authority: CurationPublicationAuthority = {
    reviewId: "ambiguous-write", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [], validate: async () => null, guard: async () => null, onAccepted: null,
  };
  const prepared = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: accepted, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/example.gam", projectFolder: "" }, authority,
  );
  ok(prepared.ok);
  const publication = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(publication.ok);
  equal(publication.value.files[0]?.status, "failed");
  deepEqual(host.bytesOf(path), accepted, "the host persisted bytes despite reporting failure");
  const pending = workspace.curationPending(path); ok(pending !== null);
  workspace.release(document);
  const reopened = await workspace.open(path); ok(reopened.ok);
  document = reopened.document;
  ok(document.restoreVersion(accepted).ok, "simulate recovered accepted revision in a fresh BinaryDocument");
  equal(document.getSnapshot().edits.at(-1)?.editId, pending.acceptedEditId);
  workspace.release(document);
  ok(workspace.adopt(document, pending));

  const discarded = await workspace.discardCurationPending(path, pending.acceptedEditId, () => true);
  if (discarded.ok || discarded.reason !== "failed") throw new Error("Expected the ambiguous curation discard to be refused.");
  match(discarded.failure.message, /durability is not confirmed/);
  equal(workspace.curationPending(path)?.acceptedEditId, pending.acceptedEditId);
  deepEqual(document.serialize(), accepted);
  equal(document.getSnapshot().dirty, true);
  equal((await document.save("manual")).ok, false);
  workspace.dispose();
});

test("curation discard refuses earlier unreceipted bytes after a later reviewed replacement is refused before save", async () => {
  const path = "Tiles/curation-replacement.tst";
  const before = exampleTileset(1);
  const firstAccepted = exampleTileset(2);
  const laterAccepted = exampleTileset(3);
  const newestAccepted = exampleTileset(4);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  let persistFirstWriteThenFail = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, target, bytes) {
      if (target === path && persistFirstWriteThenFail) {
        persistFirstWriteThenFail = false;
        const persisted = await host.fs.writeProject(project, target, bytes);
        ok(persisted.ok);
        return platformError("io-error", "first write persisted but durability report failed");
      }
      if (target === path) return platformError("io-error", "replacement refused before persistence");
      return host.fs.writeProject(project, target, bytes);
    },
  };
  let reviewedWrites = 0;
  const workspace = createDocumentWorkspace({
    projectId: "memory-project", services: { ...host, fs },
    restoreOpenDocument: async (_document, _editId, _groupId, saveReviewed) => {
      reviewedWrites += 1;
      if (saveReviewed === null) throw new Error("expected each publication's reviewed save callback");
      return saveReviewed();
    },
  });
  const opened = await workspace.open(path); ok(opened.ok);
  const authority = (reviewId: string, purpose: CurationPublicationAuthority["purpose"], restores: string | null): CurationPublicationAuthority => ({
    reviewId, purpose, restores, isCurrent: () => true,
    unchangedPrerequisites: [], validate: async () => null, guard: async () => null, onAccepted: null,
  });
  const firstAuthority = authority("first-failed-write", "initial", null);
  const first = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: firstAccepted, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/example.gam", projectFolder: "" }, firstAuthority,
  );
  ok(first.ok);
  const firstResult = await workspace.checkpoints.publishCuration(first.value.id, firstAuthority);
  ok(firstResult.ok); equal(firstResult.value.files[0]?.status, "failed");
  deepEqual(host.bytesOf(path), firstAccepted);

  const replacementAuthority = authority("refused-replacement", "inverse", first.value.id);
  const replacement = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: laterAccepted, expectedBefore: firstAccepted, checkpointBefore: firstAccepted }],
    { mainPath: "Main/example.gam", projectFolder: "" }, replacementAuthority,
  );
  if (!replacement.ok) throw new Error(replacement.error.message);
  const replacementResult = await workspace.checkpoints.publishCuration(replacement.value.id, replacementAuthority);
  ok(replacementResult.ok); equal(replacementResult.value.files[0]?.status, "failed");
  equal(reviewedWrites, 2);
  deepEqual(host.bytesOf(path), firstAccepted);

  const thirdAuthority = authority("third-refused-replacement", "inverse", replacement.value.id);
  const third = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: newestAccepted, expectedBefore: laterAccepted, checkpointBefore: firstAccepted }],
    { mainPath: "Main/example.gam", projectFolder: "" }, thirdAuthority,
  );
  if (!third.ok) throw new Error(third.error.message);
  const thirdResult = await workspace.checkpoints.publishCuration(third.value.id, thirdAuthority);
  ok(thirdResult.ok); equal(thirdResult.value.files[0]?.status, "failed");
  equal(reviewedWrites, 3, "both replacement saves were refused before persistence");
  const pending = workspace.curationPending(path); ok(pending !== null);
  deepEqual(pending.acceptedBuffer, newestAccepted);
  deepEqual(pending.priorUnreceiptedBuffer, firstAccepted);
  deepEqual(host.bytesOf(path), firstAccepted);
  const beforeRestart = await workspace.discardCurationPending(path, pending.acceptedEditId, () => true);
  if (beforeRestart.ok || beforeRestart.reason !== "failed") throw new Error("Expected the earlier unreceipted write to block live discard.");
  match(beforeRestart.failure.message, /unreceipted bytes are still on disk/);

  // Reconstruct the session over the bytes that survived all three writes. Only the pending backup remembers A.
  workspace.release(opened.document);
  const reopened = await workspace.open(path); ok(reopened.ok);
  ok(reopened.document.restoreVersion(firstAccepted).ok);
  ok(reopened.document.restoreVersion(laterAccepted).ok);
  ok(reopened.document.restoreVersion(newestAccepted).ok);
  equal(reopened.document.getSnapshot().edits.at(-1)?.editId, pending.acceptedEditId);
  workspace.release(reopened.document);
  ok(workspace.adopt(reopened.document, pending));

  const discarded = await workspace.discardCurationPending(path, pending.acceptedEditId, () => true);
  if (discarded.ok || discarded.reason !== "failed") throw new Error("Expected the earlier unreceipted write to block discard after recovery.");
  match(discarded.failure.message, /unreceipted bytes are still on disk/);
  equal(workspace.curationPending(path)?.acceptedEditId, pending.acceptedEditId);
  deepEqual(reopened.document.serialize(), newestAccepted);
  deepEqual(host.bytesOf(path), firstAccepted);
  workspace.dispose();
});

test("curation open-document validation runs against the current model before structural replacement", async () => {
  const path = "Tiles/native-history.tst";
  const before = exampleTileset(1);
  const after = exampleTileset(2);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  let validationCalls = 0;
  const workspace = createDocumentWorkspace({
    projectId: "memory-project",
    services: host,
    validateCurationOpenDocument: (document) => {
      validationCalls++;
      deepEqual(document.serialize(), before, "the hook observes the exact model immediately before replacement");
      return "Native Undo/Redo history prevents safe curation replacement.";
    },
  });
  const opened = await workspace.open(path);
  ok(opened.ok);
  const authority: CurationPublicationAuthority = {
    reviewId: "open-native-history",
    purpose: "initial",
    restores: null,
    isCurrent: () => true,
    unchangedPrerequisites: [],
    validate: async () => null,
    guard: async () => null,
    onAccepted: null,
  };
  const prepared = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: after, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/owner.tkp", projectFolder: "" },
    authority,
  );
  ok(prepared.ok);
  const published = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(published.ok);
  equal(published.value.files[0]?.status, "failed");
  equal(published.value.files[0]?.writeReceipt, false);
  equal(validationCalls, 1);
  deepEqual(opened.document.serialize(), before, "refusal leaves the open model unchanged");
  deepEqual(host.bytesOf(path), before, "refusal leaves the target file unchanged");
  workspace.dispose();
});

test("a durable closed curation write keeps its receipt when timeline recording fails", async () => {
  const path = "Tiles/closed-curation.gph";
  const before = new TextEncoder().encode("before");
  const after = new TextEncoder().encode("after");
  const { host, workspace } = setUp({ files: { [path]: before }, fault: { mode: "entries" } });
  const authority: CurationPublicationAuthority = {
    reviewId: "closed-history-failure",
    purpose: "initial",
    restores: null,
    isCurrent: () => true,
    unchangedPrerequisites: [],
    validate: async () => null,
    guard: async () => null,
    onAccepted: null,
  };
  const prepared = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: after, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/owner.tkp", projectFolder: "" },
    authority,
  );
  ok(prepared.ok);
  const published = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(published.ok);
  equal(published.value.files[0]?.status, "written");
  equal(published.value.files[0]?.writeReceipt, true);
  deepEqual(host.bytesOf(path), after);
  ok(workspace.history.problems().some((problem) => problem.path === path && /history could not be recorded/.test(problem.message)));
  workspace.dispose();
});
test("curation save reports its own saved-Undo revision before publishing the next target", async () => {
  const firstPath = "Tiles/open-first.tst";
  const secondPath = "Tiles/closed-second.tst";
  const before = exampleTileset(1);
  const firstAfter = exampleTileset(2);
  const secondBefore = exampleTileset(3);
  const secondAfter = exampleTileset(4);
  const host = createMemoryPlatformServices({ files: { [firstPath]: before, [secondPath]: secondBefore } });
  let publishing = false;
  const order: string[] = [];
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, path, bytes) {
      if (path === firstPath || path === secondPath) order.push(`write:${path}`);
      return host.fs.writeProject(project, path, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs } });
  const opened = await workspace.open(firstPath);
  ok(opened.ok);
  const transitions: { beforeRevision: number; acceptedRevision: number; beforeEditId: string | null; acceptedEditId: string }[] = [];
  const authority: CurationPublicationAuthority = {
    reviewId: "open-first", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [],
    validate: async () => { if (publishing) order.push("validate"); return null; },
    guard: async () => null,
    onAccepted: (_path, _before, _accepted, evidence) => {
      if (evidence === null) return;
      transitions.push(evidence);
      order.push(transitions.length === 1 ? "accepted" : "retired");
    },
  };
  const prepared = await workspace.checkpoints.prepareCuration([
    { path: firstPath, bytes: firstAfter, expectedBefore: before, checkpointBefore: before },
    { path: secondPath, bytes: secondAfter, expectedBefore: secondBefore, checkpointBefore: secondBefore },
  ], { mainPath: "Main/example.gam", projectFolder: "" }, authority);
  ok(prepared.ok);
  publishing = true;
  const published = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(published.ok);
  deepEqual(published.value.files.map((file) => file.status), ["written", "written"]);
  equal(transitions.length, 2, "acceptance and owned Undo retirement both update the workspace pin");
  equal(transitions[0]!.acceptedRevision, transitions[0]!.beforeRevision + 1);
  equal(transitions[1]!.acceptedRevision, transitions[1]!.beforeRevision + 1);
  equal(transitions[1]!.beforeEditId, transitions[1]!.acceptedEditId);
  ok(order.indexOf("retired") < order.indexOf(`write:${secondPath}`), "the next target publishes only after the owned revision transition was reported");
  const openWriteIndex = order.indexOf(`write:${firstPath}`);
  equal(order[openWriteIndex - 1], "validate", "the queued open-document Save revalidates at the shared storage boundary");
  const closedWriteIndex = order.indexOf(`write:${secondPath}`);
  equal(order[closedWriteIndex - 1], "validate", "the closed-file authority is revalidated at the actual storage boundary");
  deepEqual(host.bytesOf(firstPath), firstAfter);
  deepEqual(host.bytesOf(secondPath), secondAfter);
  workspace.dispose();
});

test("curation receipts an in-flight write, retires its saved prefix, and stops before the next target after a newer edit", async () => {
  const first = "Tiles/in-flight.tst";
  const second = "Tiles/not-yet-written.tst";
  const before = exampleTileset(1);
  const reviewed = exampleTileset(2);
  const newer = exampleTileset(3);
  const host = createMemoryPlatformServices({ files: { [first]: before, [second]: before } });
  let markWriting!: () => void;
  const writing = new Promise<void>((resolve) => { markWriting = resolve; });
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  let pause = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, path, bytes) {
      if (path === first && pause) {
        pause = false;
        markWriting();
        await finished;
      }
      return host.fs.writeProject(project, path, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs } });
  const document = await openDoc(workspace, first);
  let pin = document.editRevision;
  const authority: CurationPublicationAuthority = {
    reviewId: "in-flight", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [],
    validate: async () => document.editRevision === pin ? null : "The open tileset changed after review.",
    guard: async () => null,
    onAccepted: (_path, _before, _after, evidence) => {
      if (evidence === null) return;
      equal(evidence.beforeRevision, pin, "publication must not adopt a newer author's edit");
      pin = evidence.acceptedRevision;
    },
  };
  const prepared = await workspace.checkpoints.prepareCuration([
    { path: first, bytes: reviewed, expectedBefore: before, checkpointBefore: before },
    { path: second, bytes: reviewed, expectedBefore: before, checkpointBefore: before, dependsOn: [first] },
  ], { mainPath: PATH, projectFolder: "" }, authority);
  ok(prepared.ok);
  const publishing = workspace.checkpoints.publishCuration(prepared.value.id, authority);
  await Promise.race([writing, publishing.then(() => { throw new Error("Curation did not reach the target write"); })]);
  const laterEdit = document.restoreVersion(newer);
  finish();
  ok(laterEdit.ok);
  const published = await publishing;
  ok(published.ok);
  deepEqual(published.value.files.map((file) => file.status), ["written", "failed"]);
  match(published.value.files[1]!.message ?? "", /changed after review/);
  const durable = await workspace.checkpoints.list();
  ok(durable.ok);
  const recorded = durable.value.find((entry) => "schema" in entry && entry.id === prepared.value.id);
  ok(recorded !== undefined && "schema" in recorded);
  deepEqual(recorded.files.map((file) => file.status), ["written", "failed"]);
  deepEqual(host.bytesOf(first), reviewed);
  deepEqual(host.bytesOf(second), before);
  equal(workspace.curationPending(first), null);
  deepEqual(document.serialize(), newer);
  ok(document.getSnapshot().dirty);
  deepEqual(document.getSnapshot().edits.map((edit) => edit.editId), [laterEdit.editId]);
  ok(document.undo(laterEdit.editId).ok);
  deepEqual(document.serialize(), reviewed);
  ok(document.redo(laterEdit.editId).ok);
  ok((await document.save()).ok, "the later ordinary edit is not guarded by stale curation");
  deepEqual(host.bytesOf(first), newer);
  workspace.dispose();
});

test("before-workbench delivery refuses a curation save whose open revision changed, without touching disk", async () => {
  const path = "Tiles/delivery-guard.tst";
  const before = exampleTileset(1);
  const after = exampleTileset(2);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  let writes = 0;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, target, bytes) {
      if (target === path) writes += 1;
      return host.fs.writeProject(project, target, bytes);
    },
  };
  let modelSaves = 0;
  const workspace = createDocumentWorkspace({
    projectId: "memory-project",
    services: { ...host, fs },
    restoreOpenDocument: async (document, _editId, _groupId, saveReviewed) => {
      deepEqual(document.serialize(), after, "delivery starts from the accepted buffer");
      ok(document.restoreVersion(after).ok, "a newer same-bytes edit is accepted before the workbench save is delivered");
      if (saveReviewed === null) throw new Error("curation delivery expected");
      return saveReviewed();
    },
  });
  const opened = await workspace.open(path);
  ok(opened.ok);
  const target = opened.document as typeof opened.document & { saveReviewed: (...args: never[]) => Promise<unknown> };
  const saveReviewed = target.saveReviewed.bind(target);
  target.saveReviewed = (...args: never[]) => { modelSaves += 1; return saveReviewed(...args); };
  const authority: CurationPublicationAuthority = {
    reviewId: "delivery-guard", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [], validate: async () => null, guard: async () => null, onAccepted: null,
  };
  const prepared = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: after, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/owner.tkp", projectFolder: "" }, authority,
  );
  ok(prepared.ok);
  const published = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(published.ok);
  equal(published.value.files[0]?.status, "failed");
  equal(published.value.files[0]?.writeReceipt, false);
  equal(modelSaves, 0, "the changed revision is refused before the document save is delivered");
  equal(writes, 0, "nothing reached storage");
  deepEqual(host.bytesOf(path), before, "the disk is unchanged");
  deepEqual(opened.document.serialize(), after, "the accepted buffer is retained");
  ok(workspace.curationPending(path) !== null, "the pending authority is retained for fresh review or discard");
  workspace.dispose();
});

test("receiving boundary refuses a curation write whose open revision changed after the persisted Before read", async () => {
  const path = "Tiles/receiving-guard.tst";
  const before = exampleTileset(1);
  const after = exampleTileset(2);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  const equalBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, index) => byte === b[index]);
  let document: AnyDocument | null = null;
  let workspace: ReturnType<typeof createDocumentWorkspace> | null = null;
  let guardChecks = 0;
  let mutations = 0;
  let writes = 0;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, target, bytes) {
      if (target === path) writes += 1;
      return host.fs.writeProject(project, target, bytes);
    },
  };
  workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs } });
  const opened = await workspace.open(path);
  ok(opened.ok);
  document = opened.document;
  const authority: CurationPublicationAuthority = {
    reviewId: "receiving-guard", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [], validate: async () => null,
    guard: async () => {
      // The storage boundary validates, reads the persisted Before, then validates again. The second validation is
      // where the model is mutated, proving the second authority check inside the receiving path stops the write.
      if (workspace !== null && document !== null && workspace.curationPending(path) !== null
        && equalBytes(document.serialize(), after)) {
        guardChecks += 1;
        if (guardChecks === 2) {
          mutations += 1;
          ok(document.restoreVersion(after).ok, "a newer same-bytes edit is accepted between the storage checks");
        }
      }
      return null;
    },
    onAccepted: null,
  };
  const prepared = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: after, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/owner.tkp", projectFolder: "" }, authority,
  );
  ok(prepared.ok);
  const published = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(published.ok);
  equal(published.value.files[0]?.status, "failed");
  equal(published.value.files[0]?.writeReceipt, false);
  equal(mutations, 1, "the guard exercised the mutated model");
  equal(writes, 0, "the receiving boundary never forwarded the unauthorized write");
  deepEqual(host.bytesOf(path), before, "the disk keeps the reviewed Before bytes");
  deepEqual(document.serialize(), after, "the accepted buffer is retained");
  ok(workspace.curationPending(path) !== null, "the pending authority is retained for fresh review or discard");
  workspace.dispose();
});

test("curation does not receipt external equal bytes that arrive before the reviewed target write", async () => {
  const path = "Tiles/external-equal.tst";
  const before = exampleTileset(1);
  const after = exampleTileset(2);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  let writes = 0;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, target, bytes) {
      if (target === path) writes += 1;
      return host.fs.writeProject(project, target, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs } });
  const document = await openDoc(workspace, path);
  const authority: CurationPublicationAuthority = {
    reviewId: "external-equal", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [],
    validate: async () => null,
    guard: async () => null,
    onAccepted: (_path, _before, _after, evidence) => {
      if (evidence !== null) host.seed(path, after);
    },
  };
  const prepared = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: after, expectedBefore: before, checkpointBefore: before }],
    { mainPath: PATH, projectFolder: "" }, authority,
  );
  ok(prepared.ok);
  const published = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(published.ok);
  equal(published.value.files[0]?.status, "failed", "a byte match is not a reviewed write");
  equal(writes, 0);
  deepEqual(host.bytesOf(path), after);
  ok(workspace.curationPending(path) !== null);
  equal(document.getSnapshot().edits.length, 1, "an unreceipted replacement does not retire Undo");
  workspace.dispose();
});

test("ordinary timeline restore refuses an edit accepted during its final host settlement", async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  let settleCount = 0;
  let reached!: () => void;
  let release!: () => void;
  const finalSettle = new Promise<void>((resolve) => { reached = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const workspace = createDocumentWorkspace({
    projectId: "memory-project",
    services: host,
    settleOpenDocument: async () => {
      settleCount += 1;
      if (settleCount === 4) { reached(); await gate; }
      return true;
    },
  });
  const document = await openDoc(workspace);
  retitle(document, "Restorable");
  ok((await document.save("manual")).ok);
  const originalEntry = (await workspace.history.documentTimeline(PATH)).find((entry) => entry.reason === "checkpoint")!;
  retitle(document, "Current saved");
  ok((await document.save("manual")).ok);
  const restoring = workspace.restoreHistoryEntry(originalEntry.id);
  await finalSettle;
  retitle(document, "Typed in final settlement");
  release();
  const report = await restoring;
  deepEqual(report.files.map((file) => file.result), ["failed"]);
  match(report.files[0]!.message ?? "", /changed after the restore started/);
  equal(gameTitleOf(document), "Typed in final settlement", "the final-settle edit is preserved");
  equal(titleOf(host.bytesOf(PATH)!), "Current saved", "the disk version is not restored over the edit");
  workspace.dispose();
});

test("failed curation buffers release their guard on Revert, exact discard, or document release", async () => {
  const revertPath = "Tiles/revert-pending.tst";
  const releasePath = "Tiles/release-pending.tst";
  const discardPath = "Tiles/discard-pending.tst";
  const revertBefore = exampleTileset(1);
  const releaseBefore = exampleTileset(2);
  const discardBefore = exampleTileset(3);
  const revertAfter = exampleTileset(4);
  const releaseAfter = exampleTileset(5);
  const discardAfter = exampleTileset(6);
  const host = createMemoryPlatformServices({ files: { [revertPath]: revertBefore, [releasePath]: releaseBefore, [discardPath]: discardBefore } });
  const failOnce = new Set([revertPath, releasePath, discardPath]);
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, path, bytes) {
      if (failOnce.delete(path)) return platformError("io-error", "first curation write refused");
      return host.fs.writeProject(project, path, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs } });
  const authorityFor = (reviewId: string): CurationPublicationAuthority => ({
    reviewId, purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [], validate: async () => null, guard: async () => null, onAccepted: null,
  });
  const failCuration = async (path: string, before: Uint8Array, after: Uint8Array): Promise<AnyDocument> => {
    const document = await openDoc(workspace, path);
    const authority = authorityFor(`review-${path}`);
    const prepared = await workspace.checkpoints.prepareCuration(
      [{ path, bytes: after, expectedBefore: before, checkpointBefore: before }],
      { mainPath: "Main/example.gam", projectFolder: "" }, authority,
    );
    ok(prepared.ok);
    const result = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
    ok(result.ok);
    equal(result.value.files[0]?.status, "failed");
    ok(workspace.curationPending(path) !== null);
    return document;
  };

  const revertedDocument = await failCuration(revertPath, revertBefore, revertAfter);
  host.answerQuestions("revert");
  const reverted = await workspace.revert(revertedDocument);
  ok(reverted.ok);
  equal(workspace.curationPending(revertPath), null);
  deepEqual(revertedDocument.serialize(), revertBefore);
  const discardedDocument = await failCuration(discardPath, discardBefore, discardAfter);
  const discardedPending = workspace.curationPending(discardPath);
  ok(discardedPending !== null);
  const discarded = await workspace.discardCurationPending(discardPath, discardedPending.acceptedEditId);
  ok(discarded.ok);
  equal(workspace.curationPending(discardPath), null);
  workspace.release(discardedDocument);
  const reopenedAfterDiscard = await openDoc(workspace, discardPath);
  ok(reopenedAfterDiscard.restoreVersion(discardAfter).ok);
  ok((await reopenedAfterDiscard.save("manual")).ok, "a reopened discarded buffer can save normally");
  deepEqual(host.bytesOf(discardPath), discardAfter);

  const releasedDocument = await failCuration(releasePath, releaseBefore, releaseAfter);
  workspace.release(releasedDocument);
  equal(workspace.curationPending(releasePath), null);
  const reopened = await openDoc(workspace, releasePath);
  ok(reopened.restoreVersion(releaseAfter).ok);
  ok((await reopened.save("manual")).ok, "a reopened buffer does not inherit the released instance's save block");
  deepEqual(host.bytesOf(releasePath), releaseAfter);
  workspace.dispose();
});

test("ordinary Revert adopts valid differing disk bytes and clears the unsaved buffer's history", async () => {
  const diskBytes = withTitle(exampleMain(9), "Changed elsewhere");
  const { host, workspace } = setUp();
  const document = await openDoc(workspace);
  retitle(document, "Unsaved local edit");
  equal(document.getSnapshot().dirty, true, "the buffer starts dirty");
  ok(document.getSnapshot().edits.length > 0, "the buffer has an undo step to discard");
  // Another writer replaces the file with a valid main file that differs from the opened revision and from the buffer.
  ok((await host.fs.write(PATH, diskBytes)).ok);

  host.answerQuestions("revert");
  const reverted = await workspace.revert(document);
  ok(reverted.ok);
  deepEqual(document.serialize(), diskBytes, "the buffer adopts the valid bytes on disk");
  equal(document.getSnapshot().dirty, false, "adopted bytes are the saved revision, so the document is clean");
  equal(document.getSnapshot().edits.length, 0, "the discarded buffer's undo history is cleared");
  equal(document.getSnapshot().canUndo, false, "nothing is left to undo");
  deepEqual(host.bytesOf(PATH), diskBytes, "Revert adopts the disk bytes without writing");
  workspace.dispose();
});

test("ordinary Revert preserves a failed curation write guard when bytes persisted before failure", async () => {
  const path = "Tiles/revert-ambiguous.tst";
  const before = exampleTileset(1);
  const accepted = exampleTileset(2);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  let failOnce = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, target, bytes) {
      if (target === path && failOnce) {
        failOnce = false;
        const persisted = await host.fs.writeProject(project, target, bytes);
        ok(persisted.ok);
        return platformError("io-error", "persisted, but durability report failed");
      }
      return host.fs.writeProject(project, target, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs } });
  const document = await openDoc(workspace, path);
  const authority: CurationPublicationAuthority = {
    reviewId: "ordinary-revert-ambiguous", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [], validate: async () => null, guard: async () => null, onAccepted: null,
  };
  const prepared = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: accepted, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/example.gam", projectFolder: "" }, authority,
  );
  ok(prepared.ok);
  const publication = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(publication.ok); equal(publication.value.files[0]?.status, "failed");
  const pending = workspace.curationPending(path); ok(pending !== null);
  host.answerQuestions("revert");
  const reverted = await workspace.revert(document);
  if (reverted.ok || reverted.reason !== "failed") throw new Error("Ordinary Revert must refuse ambiguous persisted bytes.");
  match(reverted.failure.message, /unreceipted bytes are still on disk/);
  equal(workspace.curationPending(path)?.acceptedEditId, pending.acceptedEditId);
  deepEqual(document.serialize(), accepted);
  equal(document.getSnapshot().dirty, true);
  equal((await document.save("manual")).ok, false, "ordinary Save remains guarded after refused Revert");
  deepEqual(host.bytesOf(path), accepted);
  workspace.dispose();
});

test("ordinary Revert after its dialog cannot target a reopened document with the same edit id", async () => {
  const path = "Tiles/revert-reopened.tst";
  const before = exampleTileset(1);
  const accepted = exampleTileset(2);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  let failOnce = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, target, bytes) {
      if (target === path && failOnce) { failOnce = false; return platformError("io-error", "curation save refused"); }
      return host.fs.writeProject(project, target, bytes);
    },
  };
  let answer!: (choice: "revert" | "cancel") => void;
  let entered!: () => void;
  const asked = new Promise<void>((resolve) => { entered = resolve; });
  const dialogs = {
    ...host.dialogs,
    ask: async <Id extends string>() => await new Promise<Id>((resolve) => {
      entered();
      answer = (choice) => resolve(choice as Id);
    }),
  };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs, dialogs } });
  const document = await openDoc(workspace, path);
  const authority: CurationPublicationAuthority = {
    reviewId: "reopen-identity", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [], validate: async () => null, guard: async () => null, onAccepted: null,
  };
  const prepared = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: accepted, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/example.gam", projectFolder: "" }, authority,
  );
  ok(prepared.ok);
  const publication = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(publication.ok); equal(publication.value.files[0]?.status, "failed");
  const pending = workspace.curationPending(path); ok(pending !== null);

  const reverting = workspace.revert(document);
  await asked;
  workspace.release(document);
  const reopened = await openDoc(workspace, path);
  ok(reopened.restoreVersion(accepted).ok);
  equal(reopened.getSnapshot().edits.at(-1)?.editId, pending.acceptedEditId);
  workspace.release(reopened);
  ok(workspace.adopt(reopened, pending));
  answer("revert");
  const result = await reverting;
  if (result.ok || result.reason !== "failed") throw new Error("Revert must reject a replaced document instance.");
  match(result.failure.message, /document or pending curation revision changed/);
  equal(workspace.curationPending(path)?.acceptedEditId, pending.acceptedEditId);
  deepEqual(reopened.serialize(), accepted);
  workspace.dispose();
});

test("Save As rechecks a pending curation source after its destination dialog", async () => {
  const path = "Tiles/dialog-pending.tst";
  const destination = "Tiles/dialog-copy.tst";
  const before = exampleTileset(1);
  const after = exampleTileset(2);
  const host = createMemoryPlatformServices({ files: { [path]: before } });
  let failCurationWrite = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, target, bytes) {
      if (target === path && failCurationWrite) {
        failCurationWrite = false;
        return platformError("io-error", "curation write refused");
      }
      return host.fs.writeProject(project, target, bytes);
    },
  };
  let answerPath!: (path: string | null) => void;
  let pickerRequested!: () => void;
  const pickerOpen = new Promise<void>((resolve) => { pickerRequested = resolve; });
  const dialogs = {
    ...host.dialogs,
    async pickSavePath() {
      pickerRequested();
      return new Promise<string | null>((resolve) => { answerPath = resolve; });
    },
  };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs, dialogs } });
  const document = await openDoc(workspace, path);
  const copying = workspace.saveAs(document);
  await pickerOpen;
  const authority: CurationPublicationAuthority = {
    reviewId: "dialog-review", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [], validate: async () => null, guard: async () => null, onAccepted: null,
  };
  const prepared = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: after, expectedBefore: before, checkpointBefore: before }],
    { mainPath: "Main/example.gam", projectFolder: "" }, authority,
  );
  ok(prepared.ok);
  const publication = await workspace.checkpoints.publishCuration(prepared.value.id, authority);
  ok(publication.ok);
  equal(publication.value.files[0]?.status, "failed");
  answerPath(destination);
  const result = await copying;
  ok(!result.ok && result.reason === "failed");
  match(result.failure.message, /fresh curation review/);
  equal(host.bytesOf(destination), undefined, "the pending source was not copied");
  equal(workspace.documents()[0], document, "the source stays open");
  workspace.dispose();
});
test("old same-cardinality checkpoint restores route through structural curation protection", async () => {
  const path = "Tiles/same.tst";
  const original = exampleTileset(1);
  const curatedAfter = exampleTileset(3);
  const host = createMemoryPlatformServices({ files: { [path]: original } });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const old = await workspace.checkpoints.createNamedCheckpoint("same-count historical snapshot", [
    { path, bytes: null, expectedBefore: original },
  ]);
  ok(old.ok);
  const authority: CurationPublicationAuthority = {
    reviewId: "same-cardinality", purpose: "initial", restores: null, isCurrent: () => true,
    unchangedPrerequisites: [],
    validate: async () => null, guard: async () => null, onAccepted: null,
  };
  const curation = await workspace.checkpoints.prepareCuration(
    [{ path, bytes: curatedAfter, expectedBefore: original, checkpointBefore: original }],
    { mainPath: "Main/example.gam", projectFolder: "" }, authority,
  );
  ok(curation.ok);
  const refused = await workspace.restoreHistoryGroup(old.value.id);
  equal(refused.files[0]?.result, "curation-review-required");
  deepEqual(refused.files[0]?.curationGroups, [{ id: curation.value.id, owner: { mainPath: "Main/example.gam", projectFolder: "" } }]);
  workspace.dispose();
});
test("open-document restores settle host views and use the host undo/save lifecycle", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) } });
  const restoreCalls: { readonly editId: string; readonly groupId: string }[] = [];
  let settled = 0;
  const workspace = createDocumentWorkspace({
    projectId: "memory-project",
    services: host,
    settleOpenDocument: async () => { settled += 1; return true; },
    restoreOpenDocument: async (document, editId, groupId) => {
      restoreCalls.push({ editId, groupId });
      return await document.save("manual", { groupId });
    },
  });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const document = opened.document;
  ok(document.apply({ type: "set-game-title", title: "Saved edit" }).ok);
  ok((await document.save("manual")).ok);
  const previous = (await workspace.history.documentTimeline(PATH)).find((entry) => entry.reason === "checkpoint")!;
  const report = await workspace.restoreHistoryEntry(previous.id);
  deepEqual(report.files.map((file) => file.result), ["restored"]);
  ok(settled > 0);
  equal(restoreCalls.length, 1);
  ok(restoreCalls[0]!.editId.length > 0);
  equal(restoreCalls[0]!.groupId, report.restoreGroupId);
  equal(document.getSnapshot().dirty, false);
  ok(workspace.undo(document).ok, "the restored change remains on the editor's native undo path");
  equal(titleOf(document.serialize()), "Saved edit");
  workspace.dispose();
});

test("restoring and undoing a saved version wait for durable bytes and keep the open model identical", async () => {
  const { host, workspace } = setUp();
  const document = await openDoc(workspace);
  const initial = host.bytesOf(PATH)!.slice();
  retitle(document, "First saved");
  ok((await document.save("manual")).ok);
  retitle(document, "Second saved");
  ok((await document.save("manual")).ok);
  const latest = host.bytesOf(PATH)!.slice();
  const checkpoint = (await workspace.history.documentTimeline(PATH)).find((entry) => entry.reason === "checkpoint")!;

  const restored = await workspace.restoreHistoryEntry(checkpoint.id);
  ok(restored.restoreGroupId !== null);
  deepEqual(host.bytesOf(PATH), initial, "the completed restore wrote the selected saved bytes");
  deepEqual(document.serialize(), host.bytesOf(PATH), "the open model serializes to the actual restored bytes");

  const undone = await workspace.restoreHistoryGroup(restored.restoreGroupId!);
  ok(undone.files.every((file) => file.result === "restored" || file.result === "already-as-wanted"));
  deepEqual(host.bytesOf(PATH), latest, "undoing the restore wrote the pre-restore saved bytes");
  deepEqual(document.serialize(), host.bytesOf(PATH), "the open model serializes to the actual bytes after undo");
  equal(gameTitleOf(document), "Second saved");
});

test("a restore of a read-only open document is refused and says so", async () => {
  const { host, workspace } = setUp();
  host.seed("Main/text.gam", new Uint8Array(await readFile(new URL("../../../docs/spec/examples/versions/main/main_tk2_text.gam", import.meta.url))));
  const doc = await openDoc(workspace, "Main/text.gam");
  ok(doc.getSnapshot().readOnly !== null);
  const kept = await workspace.history.recordSave("Main/text.gam", host.bytesOf("Main/text.gam")!, "manual");
  ok(kept.outcome === "recorded");
  const report = await workspace.restoreHistoryEntry((await workspace.history.documentTimeline("Main/text.gam"))[0]!.id);
  deepEqual(report.files.map((file) => file.result), ["already-as-wanted"]);
  ok(!doc.restoreVersion(exampleMain(9)).ok);
});

test("History refuses to restore an unsupported font into a writable editor, but can recover the original bytes while closed", async () => {
  const path = "Font/retro.fnt";
  const supported = newFontBytes();
  const unsupported = new TextEncoder().encode(new TextDecoder().decode(supported).replace("\r\n2\r\n0\r\n", "\r\n3\r\n1\r\n"));
  const { host, workspace } = setUp({ files: { [path]: supported } });
  const document = await openDoc(workspace, path);
  const before = document.getSnapshot();
  equal(before.readOnly, null);
  equal((await workspace.history.recordSave(path, unsupported, "manual")).outcome, "recorded");
  const [entry] = await workspace.history.documentTimeline(path);
  ok(entry);

  const refusal = await workspace.restoreHistoryEntry(entry.id);
  deepEqual(refusal.files.map((file) => [file.path, file.result]), [[path, "failed"]]);
  match(refusal.files[0]?.message ?? "", /3\.1 can be inspected.*Close the file/);
  equal(document.getSnapshot(), before, "a refused restore adds no edit and leaves the writable document unchanged");
  deepEqual(host.bytesOf(path), supported, "no bytes were written");

  workspace.release(document);
  const restored = await workspace.restoreHistoryEntry(entry.id);
  deepEqual(restored.files.map((file) => [file.path, file.result]), [[path, "restored"]]);
  deepEqual(host.bytesOf(path), unsupported, "closed-file restore preserves the selected history bytes");
  const reopened = await openDoc(workspace, path);
  match(reopened.getSnapshot().readOnly?.message ?? "", /3\.1 can be inspected, but only version 2\.0/);
});

test("a named checkpoint holds every covered file, lists what history cannot keep, and restores as a group", async () => {
  const big = new Uint8Array(8192);
  const { host, workspace } = setUp({ policy: { maxCoveredBytes: 4096 }, files: { [OTHER]: withTitle(exampleMain(9), "Other"), "Pictures/hero.png": new Uint8Array([1, 2, 3]), "Boards/huge.brd": big } });
  const group = await workspace.createNamedCheckpoint("Before the big change");
  equal(group.reason, "named");
  deepEqual(group.files.map((file) => file.path).sort(), [OTHER, PATH].sort());
  deepEqual(group.uncovered.map((item) => [item.path, item.reason]), [["Boards/huge.brd", "size"], ["Pictures/hero.png", "type"]]);
  ok(host.bytesOf(PATH) !== undefined);
  const doc = await openDoc(workspace);
  retitle(doc, "Changed after");
  await doc.save("manual");
  host.seed(OTHER, withTitle(exampleMain(9), "Changed other"));
  const report = await workspace.restoreHistoryGroup(group.id);
  const byPath = Object.fromEntries(report.files.map((file) => [file.path, file.result]));
  deepEqual(byPath, { [OTHER]: "restored", [PATH]: "restored", "Boards/huge.brd": "uncovered", "Pictures/hero.png": "uncovered" });
  equal(titleOf(host.bytesOf(OTHER)!), "Other");
  equal(titleOf(host.bytesOf(PATH)!), titleOf(exampleMain(9)));
  equal(gameTitleOf(doc), titleOf(exampleMain(9)), "the open document followed the restore");
});

test("history travels with the project: a second workspace over the same files sees and restores the first one's entries", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) } });
  const first = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const opened = await first.open(PATH);
  ok(opened.ok);
  retitle(opened.document, "Saved by the first host");
  ok((await opened.document.save("manual")).ok);
  first.dispose();
  const second = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const entries = await second.history.documentTimeline(PATH);
  deepEqual(entries.map((entry) => entry.reason), ["checkpoint", "manual"], "the new workspace reads the project's history folder");
  const report = await second.restoreHistoryEntry(entries[0]!.id);
  deepEqual(report.files.map((file) => file.result), ["restored"]);
  const reopened = await second.open(PATH);
  ok(reopened.ok);
  equal(gameTitleOf(reopened.document), titleOf(exampleMain(9)), "the version saved by the first host was restored by the second");
  second.dispose();
});

test("history keeps only what it covers: other types and over-size files record nothing and are listed", async () => {
  const { host, workspace } = setUp({ policy: { maxCoveredBytes: 100 } });
  const store = workspace.history;
  deepEqual(await store.recordSave("Pictures/a.png", new Uint8Array([1]), "manual"), { outcome: "uncovered", reason: "type" });
  deepEqual(await store.recordSave("Boards/big.brd", new Uint8Array(200), "manual"), { outcome: "uncovered", reason: "size" });
  deepEqual((await store.uncovered()).map((item) => [item.path, item.reason]), [["Boards/big.brd", "size"], ["Pictures/a.png", "type"]]);
  deepEqual(await store.documentTimeline("Pictures/a.png"), []);
  ok((await host.fs.list(".tkr-history/blobs")).ok === false || (await host.fs.list(".tkr-history/blobs")).ok);
});

test("thinning offers only autosave entries past the floor, deletes only after confirmation and never touches saves you made or groups", async () => {
  let clock = 1_000_000;
  const host = createMemoryPlatformServices({});
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const store = createDocumentHistoryStore({
    project: host.fs,
    storage: host.fs,
    location: { kind: "project-folder", description: "test" },
    policy: () => ({ ...DEFAULT_HISTORY_POLICY, mergeWindowMs: 0, autoFloorMs: 1000, warnBytes: 10 }),
    coveredType: () => true,
    now: () => clock,
  });
  const bytes = (n: number) => new Uint8Array([n, n, n, n]);
  await store.recordSave("a.brd", bytes(1), "auto");
  clock += 10;
  await store.recordSave("a.brd", bytes(2), "manual");
  clock += 10;
  await store.recordSave("a.brd", bytes(3), "auto");
  await workspace.createNamedCheckpoint("keep");
  equal((await store.usage()).overWarning, true);
  deepEqual(await store.thinningPlan(), [], "nothing is old enough");
  clock += 5000;
  const plan = await store.thinningPlan();
  const firstHash = await sha256Hex(bytes(1));
  deepEqual(plan.map((candidate) => [candidate.entry.sha256 === firstHash, candidate.frees]), [[true, 4], [false, 4]]);
  equal(plan.length, 2);
  equal(plan.every((candidate) => candidate.entry.reason === "auto"), true);
  const manual = (await store.documentTimeline("a.brd")).find((entry) => entry.reason === "manual")!;
  equal(await store.thin([manual.id]), 0, "an entry the plan would not offer is refused");
  equal((await store.documentTimeline("a.brd")).length, 3);
  const freed = await store.thin(plan.map((candidate) => candidate.entry.id));
  equal(freed, 8);
  deepEqual((await store.documentTimeline("a.brd")).map((entry) => entry.reason), ["manual"]);
  const groups = await workspace.checkpoints.list();
  ok(groups.ok);
  equal(groups.value.filter((entry) => "files" in entry).length, 1, "the checkpoint stays");
  workspace.dispose();
});

test("deleting from the project tree keeps the covered documents in history first and refuses when it cannot", async () => {
  const fault: Fault = { mode: "none" };
  const { host, workspace } = setUp({ fault, files: { "Boards/dir/a.brd": new Uint8Array([9]), "Pictures/p.png": new Uint8Array([1]) } });
  const tree = createProjectTree({ services: { fs: host.fs, dialogs: host.dialogs, capabilities: host.capabilities }, workspace });
  await tree.refresh();
  fault.mode = "all";
  host.answerQuestions("delete");
  const refused = await tree.remove("Main/example.gam");
  ok(!refused.ok);
  ok(host.bytesOf(PATH) !== undefined, "nothing was deleted when history could not keep it");
  fault.mode = "none";
  host.answerQuestions("delete");
  ok((await tree.remove("Main")).ok);
  equal(host.bytesOf(PATH), undefined);
  const kept = await workspace.history.documentTimeline(PATH);
  deepEqual(kept.map((entry) => entry.reason), ["before-delete"]);
  deepEqual((await workspace.history.uncovered()).map((item) => item.path), []);
  await tree.refresh();
  const names = tree.getSnapshot().rows.map((row) => row.name);
  ok(!names.includes(".tkr-history"), "the history folder is never shown as project content");
});

test("without folderWrite history lives in memory and says so; the project folder is untouched", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  equal(workspace.history.location.kind, "session-memory");
  ok(/lost when the page closes/.test(workspace.history.location.description));
  const checkpoint = await workspace.createNamedCheckpoint("Fresh session checkpoint");
  ok(checkpoint.files.length > 0);
  const checkpointUsage = await workspace.history.usage();
  ok(checkpointUsage.bytes > 0, "a fresh named checkpoint's nested group and content files count in session-memory usage");
  const doc = await openDoc(workspace);
  retitle(doc, "x");
  await doc.save("manual");
  equal((await workspace.history.documentTimeline(PATH)).length, 2);
  const usage = await workspace.history.usage();
  ok(usage.bytes > 0, "the session filesystem lists nested history folders so usage is counted");
  equal((await host.fs.list(".tkr-history")).ok, false, "nothing was written into the project");
  const withFolder = createDocumentWorkspace({ projectId: "memory-project", services: createMemoryPlatformServices({}) });
  equal(withFolder.history.location.kind, "project-folder");
});

test("session-memory history reports bytes from its real recursive memory storage", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) } });
  const storage = createMemoryHistoryStorage();
  const history = createDocumentHistoryStore({
    project: host.fs,
    storage,
    location: { kind: "session-memory", description: "lost when the page closes" },
    policy: () => DEFAULT_HISTORY_POLICY,
    coveredType: (path) => path.endsWith(".gam"),
  });
  await history.keep(PATH, exampleMain(9), "checkpoint");
  const usage = await history.usage();
  ok(usage.bytes > 0);
  equal(usage.entries, 1);
});

test("the ignore offer is only an offer: nothing is written until accepted, existing lines stay, and a present ignore removes it", async () => {
  const host = createMemoryPlatformServices({ files: { ".git/HEAD": new Uint8Array([1]), ".gitignore": new TextEncoder().encode("node_modules\n*.log") } });
  const offer = await ignoreOffer(host.fs);
  deepEqual(offer, { offer: true, file: ".gitignore", line: ".tkr-history/" });
  equal(new TextDecoder().decode(host.bytesOf(".gitignore")!), "node_modules\n*.log", "asking wrote nothing");
  ok((await acceptIgnoreOffer(host.fs)).ok);
  equal(new TextDecoder().decode(host.bytesOf(".gitignore")!), "node_modules\n*.log\n.tkr-history/\n");
  deepEqual(await ignoreOffer(host.fs), { offer: false });
  deepEqual(await ignoreOffer(createMemoryPlatformServices({}).fs), { offer: false }, "not a Git project, no offer");
});

test("a history entry opens as a read-only document of its own kind that can never write", async () => {
  const preview = openHistoryPreview("memory-project", PATH, exampleMain(9), "yesterday");
  ok(preview.ok);
  const snapshot = preview.document.getSnapshot();
  equal(snapshot.readOnly?.code, "history-preview");
  ok(!preview.document.apply({ type: "set-game-title", title: "x" }).ok);
  const saved = await preview.document.save();
  ok(!saved.ok);
  ok(!openHistoryPreview("memory-project", "Pictures/a.png", new Uint8Array([1]), "x").ok);
});

test("run saves with the reason before-run", async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: ["folderWrite", "runGame"] });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const doc = await openDoc(workspace);
  retitle(doc, "Before run");
  const results = await workspace.saveAll("before-run");
  ok(results.every((entry) => entry.result.ok));
  ok((await workspace.history.documentTimeline(PATH)).some((entry) => entry.reason === "before-run"));
});

test("the line comparison of two programs marks removed and added lines and refuses an unbounded table (#2843)", () => {
  deepEqual(diffLines("a\nb\nc", "a\nc\nd")!.map((line) => `${line.kind[0]}${line.text}`), ["sa", "rb", "sc", "ad"]);
  const large = Array.from({ length: 1500 }, (_, index) => `line ${index}`).join("\n");
  equal(diffLines(large, large)!.length, 1500, "a large program still compares inside the cell bound");
  const oversized = Array.from({ length: 3000 }, (_, index) => `line ${index}`).join("\n");
  equal(diffLines(oversized, `${oversized}\nlast`), null, "too many lines to compare without a table the host cannot hold");
});

test("the produced-archive check refuses every excluded class the inventory filter should have removed", () => {
  const selected = "Main/game.gam";
  const clean = ["manifest.json", "Main/game.gam", "Boards/a.brd", "Prg/start.prg"];
  deepEqual(producedArchiveViolations(clean, selected), []);
  for (const leaked of [".tkr/launch.json", ".TKR/editor-settings.json", "Saved/slot.sav", "SAVED/x.sav", ".tkr-history/blobs/abc", ".TKR-HISTORY/entries/1.json", ".tkr-exports/p.tpk", "Main/other.gam", "Prg/t.spec.prg", "Prg/T.SPEC.PRG", "Boards/x.tkrscn", "Tiles/x.tkrtst", "Tiles/x.TKRTLE", "Packs/x.tkrpack"]) {
    deepEqual(producedArchiveViolations([...clean, leaked], selected), [leaked], `${leaked} must fail the check`);
  }
  notEqual(producedArchiveViolations(["Boards\\.tkr-history\\a.brd"], selected).length, 1, "a folder with that name below the root is ordinary project data");
});

test("the new-project wizard records every planned destination before its first write, with each written file's hash (D12.10 item 6, #2832)", async () => {
  const host = createMemoryPlatformServices();
  const created = await createNewProject(host.fs, { gameName: "Grouped Quest", mainFile: "Grouped.gam", starters: [] }, undefined, createProjectWizardHistory(host.fs, "memory-project"));
  ok(created.ok);
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const result = await workspace.checkpoints.list();
  ok(result.ok);
  const groups = result.value.filter((entry) => "files" in entry);
  workspace.dispose();
  equal(groups.length, 1, "one group for the whole creation");
  const group = groups[0]!;
  equal(group.name, "New project");
  deepEqual(group.files.map((file) => file.path), created.written, "every planned file is named, absent ones included");
  ok(group.files.every((file) => file.before === null), "each was absent before the operation");
  ok(group.files.every((file) => file.status === "written"), "each written file is registered");
  equal(group.files.find((file) => file.path === created.mainPath)!.after, await sha256Hex(host.bytesOf(created.mainPath)!), "the registration proves ownership by hash");
  equal(group.uncovered.length, 0);
});

test("a wizard whose group cannot be recorded writes nothing at all", async () => {
  const host = createMemoryPlatformServices();
  const refusing = { ...host.fs, write: async () => platformError("io-error", "history disk is full") };
  const created = await createNewProject(refusing, { gameName: "Never", mainFile: "Never.gam", starters: [] }, undefined, createProjectWizardHistory(refusing, "memory-project"));
  ok(!created.ok);
  match(created.message, /history checkpoint could not be recorded/);
  deepEqual(created.ok ? [] : created.reason === "failed" ? created.written : [], []);
  equal(host.bytesOf("Main/Never.gam"), undefined, "no file was written");
});

test("a new board is one group with an ownership record for the created file", async () => {
  const host = createMemoryPlatformServices();
  ok((await host.fs.createFolder("Boards")).ok);
  const created = await createBoardFile(host.fs, { projectFolder: "" }, { name: "grouped", coordSystem: "2d", pixelCoordinates: false, width: 4, height: 3, layers: 1, backgroundImage: "", template: null }, createProjectWizardHistory(host.fs, "memory-project"));
  ok(created.ok);
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const result = await workspace.checkpoints.list();
  ok(result.ok);
  const groups = result.value.filter((entry) => "files" in entry);
  workspace.dispose();
  equal(groups.length, 1);
  const group = groups[0]!;
  equal(group.files[0]!.before, null);
  equal(group.files[0]!.path, created.path);
  equal(group.files[0]!.after, await sha256Hex(host.bytesOf(created.path)!));
  equal(group.files[0]!.status, "written");
});

test("restoring a deleted file recreates it as the restore's own file, so undoing that restore removes it again (#2834)", async () => {
  const { host, workspace } = setUp();
  const store = workspace.history;
  const bytes = withTitle(exampleMain(9), "Deleted then restored");
  ok((await host.fs.write("Main/gone.gam", bytes)).ok);
  await store.recordSave("Main/gone.gam", bytes, "manual");
  const entry = (await store.documentTimeline("Main/gone.gam"))[0]!;
  ok((await host.fs.delete("Main/gone.gam")).ok);
  const restored = await workspace.restoreHistoryEntry(entry.id);
  deepEqual(restored.files.map((file) => file.result), ["restored"]);
  ok(host.bytesOf("Main/gone.gam") !== undefined, "the file is back");
  const undone = await workspace.restoreHistoryGroup(restored.restoreGroupId!);
  deepEqual(undone.files.map((file) => [file.path, file.result]), [["Main/gone.gam", "restored"]]);
  equal(host.bytesOf("Main/gone.gam"), undefined, "undoing the restore removes the file it created");
});

test("a blob that was corrupted after it was recorded is repaired before a later save replaces that version (#2835)", async () => {
  const { host, workspace } = setUp({ policy: { mergeWindowMs: 0 } });
  const store = workspace.history;
  const first = withTitle(exampleMain(9), "First");
  await store.recordSave(PATH, first, "manual");
  const entry = (await store.documentTimeline(PATH)).at(-1)!;
  ok((await host.fs.write(`.tkr-history/blobs/${entry.sha256}`, new Uint8Array([0, 1, 2]))).ok, "the stored blob is damaged");
  const kept = await store.keep(PATH, first, "checkpoint");
  equal(kept.outcome, "held");
  const preview = await store.preview(entry.id);
  ok(preview !== null);
  deepEqual(preview.bytes, first, "the version the save was about to replace is readable again");
});

test("a conflict reload chosen before the history record exists does not erase an edit accepted while it waits (#2840)", async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  // Hold writes under the history folder's entries until the test releases them, so the choice is provably in flight.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let holding = true;
  const gated = { ...host.fs, write: async (path: string, bytes: Uint8Array) => (holding && path.startsWith(".tkr-history/entries/") ? gate.then(() => host.fs.write(path, bytes)) : host.fs.write(path, bytes)) };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs: gated } });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "Mine" }).ok);
  host.seed(PATH, withTitle(original, "Theirs"));
  ok(!(await doc.save("manual")).ok, "the change on disk is a conflict");
  const choosing = doc.resolveConflict("reload");
  ok(choosing instanceof Promise);
  await Promise.resolve();
  ok(doc.apply({ type: "set-game-title", title: "Newer edit" }).ok);
  holding = false;
  release();
  const result = await choosing;
  ok(!result.ok, "the reload is refused because the document changed under it");
  match(result.message ?? "", /edited after you chose/);
  equal(gameTitleOf(doc), "Newer edit", "the newer edit is still the document");
});

test("deleting a saved file records a before-delete entry that thinning never removes (#2841)", async () => {
  let clock = 5_000_000;
  const host = createMemoryPlatformServices({ files: { [PATH]: withTitle(exampleMain(9), "On disk") } });
  const store = createDocumentHistoryStore({
    project: host.fs,
    storage: host.fs,
    location: { kind: "project-folder", description: "test" },
    policy: () => ({ ...DEFAULT_HISTORY_POLICY, mergeWindowMs: 0, autoFloorMs: 1000, warnBytes: 1 }),
    coveredType: (path) => path.endsWith(".gam"),
    now: () => clock,
  });
  // Only an autosave entry holds the bytes that are on disk when the user deletes the file.
  const onDisk = host.bytesOf(PATH)!;
  await store.recordSave(PATH, onDisk, "auto");
  const kept = await store.keep(PATH, onDisk, "before-delete");
  equal(kept.outcome, "recorded");
  const reasons = (await store.documentTimeline(PATH)).map((entry) => entry.reason);
  deepEqual(reasons, ["auto", "before-delete"]);
  clock += 100_000;
  const freed = await store.thin((await store.documentTimeline(PATH)).filter((entry) => entry.reason === "auto").map((entry) => entry.id));
  equal(freed, 0, "the content is shared with the permanent record, so thinning frees the record only");
  const survivors = await store.documentTimeline(PATH);
  deepEqual(survivors.map((entry) => entry.reason), ["before-delete"]);
  deepEqual((await store.preview(survivors[0]!.id))!.bytes, onDisk, "the version at the user's delete is still readable");
});

test("a document opened and edited while a closed-file restore records its history is not overwritten (#2838)", async () => {
  const first = withTitle(exampleMain(9), "First");
  const later = withTitle(exampleMain(9), "Later");
  const host = createMemoryPlatformServices({ files: { [PATH]: first } });
  let release!: () => void;
  let started!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const captureStarted = new Promise<void>((resolve) => { started = resolve; });
  let holding = true;
  const gated = { ...host.fs, write: async (path: string, bytes: Uint8Array) => {
    if (holding && path.startsWith(".tkr-history/groups/")) {
      started();
      await gate;
    }
    return host.fs.write(path, bytes);
  } };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs: gated } });
  await workspace.history.recordSave(PATH, first, "manual");
  const entry = (await workspace.history.documentTimeline(PATH))[0]!;
  ok((await host.fs.write(PATH, later)).ok, "the file changed since that version");
  const restoring = workspace.restoreHistoryEntry(entry.id);
  await captureStarted;
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  ok(opened.document.apply({ type: "set-game-title", title: "Typed while restoring" }).ok);
  holding = false;
  release();
  const report = await restoring;
  deepEqual(report.files.map((file) => [file.path, file.result]), [[PATH, "failed"]]);
  match(report.files[0]!.message ?? "", /changed after the restore started/);
  equal(gameTitleOf(opened.document), "Typed while restoring", "the newer edit is kept");
  equal(titleOf(host.bytesOf(PATH)!), "Later", "the disk file was not overwritten");
});

test("a document opened while a closed-file restore is checking the file is not written behind its back (#2838)", async () => {
  const first = withTitle(exampleMain(9), "First");
  const host = createMemoryPlatformServices({ files: { [PATH]: first } });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let reads = 0;
  let started!: () => void;
  const startedReading = new Promise<void>((resolve) => { started = resolve; });
  const gated = {
    ...host.fs,
    readProject: async (project: string, path: string) => {
      // The restore reads the closed file once to capture it; its final check is the second read, and that one is gated.
      if (path === PATH) {
        reads += 1;
        if (reads === 2) { started(); await gate; }
      }
      return host.fs.readProject(project, path);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs: gated } });
  await workspace.history.recordSave(PATH, first, "manual");
  const entry = (await workspace.history.documentTimeline(PATH))[0]!;
  ok((await host.fs.write(PATH, withTitle(exampleMain(9), "Later"))).ok, "the file changed since that version");
  const restoring = workspace.restoreHistoryEntry(entry.id);
  await startedReading;
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  ok(opened.document.apply({ type: "set-game-title", title: "Typed while checking" }).ok);
  release();
  const report = await restoring;
  deepEqual(report.files.map((file) => [file.path, file.result]), [[PATH, "failed"]]);
  match(report.files[0]!.message ?? "", /changed after the restore started/);
  deepEqual(host.bytesOf(PATH), withTitle(exampleMain(9), "Later"), "the on-disk revision was not overwritten");
  equal(gameTitleOf(opened.document), "Typed while checking");
  workspace.dispose();
});
test("native text saves and restores use the open editor buffer and reject bytes changed after confirmation", async () => {
  const host = createMemoryPlatformServices({ files: { "Scripts/example.prg": new TextEncoder().encode("disk version") } });
  const path = "Scripts/example.prg";
  const savedBytes = new TextEncoder().encode("saved version");
  const lateBytes = new TextEncoder().encode("newer native edit");
  const replacementBytes = new TextEncoder().encode("latest native edit");
  let nativeBytes = new TextEncoder().encode("unsaved native edit");
  let dirty = true;
  let changeDuringConfirmation = true;
  let externalCurrentCalls = 0;
  let pauseExternalReadAt: number | null = null;
  let signalExternalRead!: () => void;
  let resumeExternalRead!: () => void;
  const externalReadReached = new Promise<void>((resolve) => { signalExternalRead = resolve; });
  const externalReadRelease = new Promise<void>((resolve) => { resumeExternalRead = resolve; });
  let dialogCalls = 0;
  let applyCalls = 0;
  let workspace!: DocumentWorkspace;
  workspace = createDocumentWorkspace({
    projectId: "memory-project",
    services: {
      ...host,
      dialogs: {
        ...host.dialogs,
        ask: async (request) => {
          dialogCalls += 1;
          if (changeDuringConfirmation) nativeBytes = lateBytes;
          return await host.dialogs.ask(request);
        },
      },
    },
    externalHistory: {
      current: async () => {
        externalCurrentCalls += 1;
        const observed = nativeBytes.slice();
        if (externalCurrentCalls === pauseExternalReadAt) {
          signalExternalRead();
          await externalReadRelease;
        }
        return { bytes: observed, dirty };
      },
      apply: async (_path, bytes, expected, groupId) => {
        applyCalls += 1;
        if (Buffer.compare(Buffer.from(nativeBytes), Buffer.from(expected ?? [])) !== 0) {
          return { ok: false, message: "The native document changed after restore confirmation." };
        }
        if (bytes === null) return { ok: false, message: "Cannot remove an open text document." };
        nativeBytes = bytes.slice();
        dirty = false;
        await workspace.history.recordSave(path, nativeBytes, "manual", groupId);
        return { ok: true };
      },
    },
  });
  await workspace.history.recordSave(path, savedBytes, "manual");
  const savedHash = await sha256Hex(savedBytes);
  const version = (await workspace.history.documentTimeline(path)).find((entry) => entry.sha256 === savedHash);
  ok(version, "native text save was retained");
  host.answerQuestions("restore");
  const refused = await workspace.restoreHistoryEntry(version.id);
  deepEqual(refused.files.map((file) => file.result), ["failed"]);
  equal(applyCalls, 0, "the changed native buffer was never replaced");
  deepEqual(nativeBytes, lateBytes);

  changeDuringConfirmation = false;
  nativeBytes = replacementBytes;
  host.answerQuestions("restore");
  pauseExternalReadAt = externalCurrentCalls + 2;
  const racingRestore = workspace.restoreHistoryEntry(version.id);
  await externalReadReached;
  nativeBytes = lateBytes;
  resumeExternalRead();
  const raced = await racingRestore;
  pauseExternalReadAt = null;
  deepEqual(raced.files.map((file) => file.result), ["failed"]);
  match(raced.files[0]?.message ?? "", /changed after the restore/);
  equal(applyCalls, 0, "the concurrent edit was refused before the native apply hook");
  deepEqual(nativeBytes, lateBytes, "a concurrent native-buffer edit survives restore");
  host.answerQuestions("restore", "restore");
  nativeBytes = replacementBytes;
  const restored = await workspace.restoreHistoryEntry(version.id);
  deepEqual(restored.files.map((file) => file.result), ["restored"]);
  deepEqual(nativeBytes, savedBytes);
  equal(dirty, false);
  ok(dialogCalls >= 2);
  ok(restored.restoreGroupId !== null);
  const undo = await workspace.restoreHistoryGroup(restored.restoreGroupId!);
  deepEqual(undo.files.map((file) => file.result), ["restored"]);
  deepEqual(nativeBytes, replacementBytes, "the before-restore native buffer is recoverable");
  workspace.dispose();
});

test("history usage counts shared checkpoint groups and immutable progress/content files", async () => {
  const { host, workspace } = setUp();
  const before = await workspace.history.usage();
  const group = await workspace.createNamedCheckpoint("Native proof");
  ok(group.files.length > 0);
  const after = await workspace.history.usage();
  ok(after.bytes > before.bytes, "group manifests and content are charged to the shared history budget");
  ok(after.distinctContents > before.distinctContents, "group content hashes are reported");
  workspace.dispose();
});

test("script History keeps a case-renamed destination and restores the rest, including on reverse", async () => {
  const a = "Prg/a.prg";
  const alias = "Prg/A.prg";
  const b = "Prg/b.prg";
  const bytes = (source: string) => new TextEncoder().encode(source);
  const beforeA = bytes("MWIN(\"A\")\n");
  const beforeB = bytes("MWIN(\"B\")\n");
  const afterA = bytes("mwin(\"A\")\n");
  const afterB = bytes("mwin(\"B\")\n");
  const { host, workspace } = setUp({ files: { [a]: beforeA, [b]: beforeB } });
  host.answerQuestions("continue");
  const checkpoint = await workspace.checkpoints.prepareScripts([{ path: a, bytes: afterA }, { path: b, bytes: afterB }], "Format");
  ok(checkpoint.ok);
  for (const [path, data] of [[a, afterA], [b, afterB]] as const) {
    host.seed(path, data);
    ok((await workspace.checkpoints.registerWritten(checkpoint.value.id, path, data)).ok);
  }
  ok((await host.fs.rename(a, alias)).ok);

  const restored = await workspace.restoreHistoryGroup(checkpoint.value.id);
  ok(restored.restoreGroupId !== null);
  deepEqual(restored.files.map(({ path, result }) => [path, result]), [[a, "kept-changed"], [b, "restored"]]);
  match(restored.files[0]?.message ?? "", /different stored spelling \(Prg\/A\.prg\)/);
  deepEqual(host.bytesOf(alias), afterA);
  deepEqual(host.bytesOf(b), beforeB);

  // The refused row remains a durable no-op even if the original spelling is available by the time of reversal.
  ok((await host.fs.rename(alias, a)).ok);
  const reversed = await workspace.restoreHistoryGroup(restored.restoreGroupId, { deleteUncertain: [a] });
  deepEqual(reversed.files.map(({ path, result }) => [path, result]), [[a, "kept-changed"], [b, "restored"]]);
  deepEqual(host.bytesOf(a), afterA);
  deepEqual(host.bytesOf(b), afterB);
  workspace.dispose();
});

test("restore keeps an open generated program, removes the closed copy, and retries only the refused path", async () => {
  const openPath = ".tkr-migrated/3.1/Prg/open.prg";
  const closedPath = ".tkr-migrated/3.1/Prg/closed.prg";
  const bytes = new TextEncoder().encode('mwin("Converted")\n');
  const { host, workspace } = setUp();
  host.answerQuestions("continue");
  const checkpoint = await workspace.checkpoints.prepareScripts([{ path: openPath, bytes }, { path: closedPath, bytes }], "Update older syntax");
  ok(checkpoint.ok);
  for (const path of [openPath, closedPath]) {
    host.seed(path, bytes);
    ok((await workspace.checkpoints.registerWritten(checkpoint.value.id, path, bytes)).ok);
  }
  const open = await workspace.open(openPath);
  ok(open.ok);

  const restored = await workspace.restoreHistoryGroup(checkpoint.value.id);
  ok(restored.restoreGroupId !== null);
  deepEqual(restored.files.map(({ path, result }) => [path, result]), [[openPath, "failed"], [closedPath, "restored"]]);
  match(restored.files[0]?.message ?? "", /is open.*Close it/);
  deepEqual(host.bytesOf(openPath), bytes);
  equal(host.bytesOf(closedPath), undefined);

  const durable = await workspace.checkpoints.retry(restored.restoreGroupId);
  ok(durable.ok);
  equal(durable.value.files[0]?.status, "failed", "retry the original operation, not a no-op row in its reverse checkpoint");
  deepEqual(host.bytesOf(openPath), bytes);
  workspace.release(open.document);
  const retry = await workspace.restoreHistoryGroup(checkpoint.value.id, { only: [openPath] });
  deepEqual(retry.files.map(({ path, result }) => [path, result]), [[openPath, "restored"]]);
  equal(host.bytesOf(openPath), undefined);
  workspace.dispose();
});

test("undo restores only changed files and cannot redirect a path renamed after restore", async () => {
  const kept = "Prg/kept.prg";
  const renamed = "Prg/renamed.prg";
  const alias = "Prg/Renamed.prg";
  const reversible = "Prg/reversible.prg";
  const already = "Prg/already.prg";
  const bytes = (text: string) => new TextEncoder().encode(text);
  const original = bytes('MWIN("Original")\n');
  const formatted = bytes('mwin("Original")\n');
  const paths = [kept, renamed, reversible, already];
  const { host, workspace } = setUp({ files: Object.fromEntries(paths.map((path) => [path, original])) });
  host.answerQuestions("continue");
  const checkpoint = await workspace.checkpoints.prepareScripts(paths.map((path) => ({ path, bytes: formatted })), "Format");
  ok(checkpoint.ok);
  for (const path of [kept, renamed, reversible]) {
    host.seed(path, formatted);
    ok((await workspace.checkpoints.registerWritten(checkpoint.value.id, path, formatted)).ok);
  }
  host.seed(kept, bytes("First external edit\n"));
  const forward = await workspace.restoreHistoryGroup(checkpoint.value.id);
  ok(forward.restoreGroupId !== null);
  deepEqual(forward.files.map(({ result }) => result), ["kept-changed", "restored", "restored", "already-as-wanted"]);
  const later = bytes("Later unrelated edit\n");
  host.seed(kept, later);
  host.seed(already, later);
  ok((await host.fs.rename(renamed, alias)).ok);

  const reverse = await workspace.restoreHistoryGroup(forward.restoreGroupId);
  deepEqual(reverse.files.map(({ result }) => result), ["kept-changed", "kept-changed", "restored", "kept-changed"]);
  match(reverse.files[1]?.message ?? "", /different stored spelling/);
  deepEqual(host.bytesOf(kept), later);
  deepEqual(host.bytesOf(already), later);
  deepEqual(host.bytesOf(alias), original);
  deepEqual(host.bytesOf(reversible), formatted);
  workspace.dispose();
});

test("a copy opened after durable restore preparation is refused and never undone", async () => {
  const path = ".tkr-migrated/3.1/Prg/late.prg";
  const data = new TextEncoder().encode('mwin("Converted")\n');
  const host = createMemoryPlatformServices();
  let armed = false;
  let arrived!: () => void;
  let release!: () => void;
  const writing = new Promise<void>((resolve) => { arrived = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const fs: FileSystemService = { ...host.fs, async write(name, value) {
    const saved = await host.fs.write(name, value);
    if (armed && name.startsWith(".tkr-history/progress/")) {
      armed = false;
      arrived();
      await gate;
    }
    return saved;
  } };
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { ...host, fs } });
  host.answerQuestions("continue");
  const source = await workspace.checkpoints.prepareScripts([{ path, bytes: data }], "Update older syntax"); ok(source.ok);
  host.seed(path, data);
  ok((await workspace.checkpoints.registerWritten(source.value.id, path, data)).ok);
  armed = true;
  const running = workspace.restoreHistoryGroup(source.value.id);
  await Promise.race([writing, running.then(() => { throw new Error("Restore completed without persisting its writing state."); })]);
  const opened = await workspace.open(path);
  release();
  ok(opened.ok);
  const outcome = await running;
  ok(outcome.restoreGroupId !== null);
  equal(outcome.files[0]?.result, "failed");
  match(outcome.files[0]?.message ?? "", /is open.*Close it/);
  deepEqual(host.bytesOf(path), data);
  workspace.release(opened.document);

  const newer = new TextEncoder().encode('mwin("Newer work")\n');
  host.seed(path, newer);
  const reverse = await workspace.restoreHistoryGroup(outcome.restoreGroupId);
  equal(reverse.files[0]?.result, "kept-changed");
  deepEqual(host.bytesOf(path), newer);
  workspace.dispose();
});

test("declining the checkpoint disclosure for new script copies writes nothing", async () => {
  const { host, workspace } = setUp();
  const path = ".tkr-migrated/3.1/Prg/new.prg";
  host.answerQuestions("cancel");
  const capture = await workspace.checkpoints.prepareScripts([{ path, bytes: new TextEncoder().encode("new\n") }], "Update older syntax");
  equal(capture.ok, false);
  equal(host.bytesOf(path), undefined);
  const groups = await workspace.checkpoints.list();
  ok(groups.ok);
  deepEqual(groups.value, []);
  workspace.dispose();
});
test("a protected timeline entry is reviewed through its owner and records the selected restore source", async () => {
  const path = "Tiles/curated.tst";
  const initial = exampleTileset(1);
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9), [path]: initial } });
  const projectId = "memory-project";
  const workspace = createDocumentWorkspace({ projectId, services: host });
  const opened = await workspace.open(path);
  ok(opened.ok);
  const session = createTilesetCurationSession({
    fs: host.fs, projectId, workspace, owner: { mainPath: PATH, projectFolder: "" },
    resolveOwner: async () => ({ mainPath: PATH, layout: { projectFolder: "" } }),
    isCurrent: () => true, externalDocuments: () => [],
  });
  const send = async (request: CurationRequest): Promise<CurationSnapshot> => {
    const result = await session.dispatch(request);
    ok(result.ok, result.ok ? "" : result.error.message);
    return result.value;
  };
  const confirm = (review: NonNullable<CurationSnapshot["review"]>) => send({
    action: "confirm", reviewId: review.id, acknowledgeIndices: true,
    acknowledgeFootprint: true, acknowledgeNonAtomic: true,
  });

  await send({ action: "open", path });
  await send({ action: "operate", operation: { kind: "move", position: 2 } });
  const initialReview = (await send({ action: "review" })).review!;
  await confirm(initialReview);
  const timeline = await workspace.history.documentTimeline(path);
  const selected = timeline.find((entry) => entry.reason === "checkpoint");
  ok(selected !== undefined, "the publication keeps the replaced timeline bytes");
  deepEqual((await workspace.history.preview(selected.id))?.bytes, initial);

  const ordinary = await workspace.restoreHistoryEntry(selected.id);
  equal(ordinary.files[0]?.result, "curation-review-required");
  deepEqual(host.bytesOf(path), opened.document.serialize(), "generic restore did not replace the protected file");

  const reviewed = await send({ action: "history-review", source: { kind: "timeline", entryId: selected.id } });
  ok(reviewed.review !== null);
  deepEqual(reviewed.review.refusals, []);
  await confirm(reviewed.review);
  const saved = readLegacyTileset(host.bytesOf(path)!, path);
  const historical = readLegacyTileset(initial, path);
  ok(saved.ok); ok(historical.ok);
  deepEqual(saved.value.tiles.map((tile) => tile.pixels), historical.value.tiles.map((tile) => tile.pixels));

  const groups = await workspace.checkpoints.list();
  ok(groups.ok);
  ok(groups.value.some((group) => "schema" in group && group.restores === selected.id), "the curation group names the exact timeline entry");
  workspace.dispose();
});
