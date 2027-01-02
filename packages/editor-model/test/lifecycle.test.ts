// The lifecycle edges the host conformance suite (tools/editor-vscode-test/test/host-conformance.test.ts) does not reach
// through a host's own actions: the model's change-on-disk rules, path resolution, and the workspace's guards.
import { deepEqual, equal, notEqual, ok } from "node:assert/strict";
import { test } from "node:test";
import { utf8Encode } from "@tk-reawakened/core";
import type { ReadSignal } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createArtworkPixelAuthoring, createDocumentIdentity, createDocumentWorkspace, createEditTracker, createMainDocument, createPendingEdits, openMainDocument, type ArtworkPixelAuthoring, type ArtworkPixelFs, type ArtworkSourceDocument, type PendingEditWork, type RevertResult } from "../src/index.ts";
import { resolveDocumentPath } from "../src/workspace.ts";
import { exampleMain, exampleTextMain, titleOf, withTitle } from "./fixtures.ts";

/** The game title of a document the workspace opened, which the workspace types by lifecycle only. */
function titleOfDocument(document: { getSnapshot(): unknown }): string {
  return (document.getSnapshot() as { readonly gameTitle: string }).gameTitle;
}

const PATH = "Main/example.gam";
const identity = createDocumentIdentity("memory-project", PATH);
const ART_PATH = "Art/pixels.tkrart";
type ReviewedRevertDocument = { revertReviewed(expectedHead: string, acceptedBuffer: Uint8Array, priorUnreceiptedBuffer: Uint8Array | null, isCurrent: () => boolean): Promise<RevertResult> };
const ART_SOURCE = utf8Encode(`contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: []
frames: [{id: still, name: Still, durationMs: 100, cels: [], regions: [], recipe: null, overrides: []}]
retired: {layers: [], frames: [], regions: []}
`);
const ART_TARGET = { frameId: "still", layerId: "ink" };
const nativePixelSignal: ReadSignal = { aborted: false, addEventListener() {}, removeEventListener() {} };

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function acceptNativePixel(document: ArtworkSourceDocument, fs: ArtworkPixelFs) {
  const authoring = createArtworkPixelAuthoring(document, { fs });
  const preview = await authoring.preview({
    revision: document.getSnapshot().editRevision,
    frameId: ART_TARGET.frameId,
    layerId: ART_TARGET.layerId,
    projection: "cel",
  }, nativePixelSignal);
  ok(preview.ok);
  ok(preview.basis !== null);
  const applied = await authoring.apply({
    basis: preview.basis,
    target: ART_TARGET,
    scope: { kind: "rectangle", rect: [0, 0, 1, 1] },
    operation: { type: "stroke", tool: "pencil", points: [[0, 0]], rgba: [17, 34, 51, 255] },
  }, nativePixelSignal);
  ok(applied.ok);
  return { authoring, editId: applied.editId };
}

async function sampleNativePixel(authoring: ArtworkPixelAuthoring, document: ArtworkSourceDocument) {
  const preview = await authoring.preview({
    revision: document.getSnapshot().editRevision,
    frameId: ART_TARGET.frameId,
    layerId: ART_TARGET.layerId,
    projection: "cel",
  }, nativePixelSignal);
  ok(preview.ok);
  ok(preview.basis !== null);
  const sample = await authoring.sample({ basis: preview.basis, target: ART_TARGET, point: [0, 0] }, nativePixelSignal);
  ok(sample.ok);
  return sample.rgba;
}

async function open(bytes = exampleMain(9)) {
  const host = createMemoryPlatformServices({ files: { [PATH]: bytes } });
  const opened = await openMainDocument(host.fs, identity);
  ok(opened.ok);
  return { host, doc: opened.document };
}

test("a save reads the file first and writes nothing when another program changed it (ADR 0022 D3.5)", async () => {
  const original = exampleMain(9);
  const { host, doc } = await open(original);
  doc.apply({ type: "set-game-title", title: "Mine" });
  host.seed(PATH, withTitle(original, "Theirs"));
  const saved = await doc.save();
  ok(!saved.ok);
  equal(saved.failure.kind, "conflict");
  equal(saved.failure.document, PATH);
  deepEqual(host.bytesOf(PATH), withTitle(original, "Theirs"), "the other version is untouched");
  equal(doc.getSnapshot().dirty, true, "the local work stays");
  deepEqual(doc.getSnapshot().conflict, {
    document: PATH,
    kind: "changed",
    externalTitle: "Theirs",
    message: `${PATH} was changed on disk by another program. Your version and the one on disk are both kept until you choose.`,
  });
  const second = await doc.save();
  ok(!second.ok);
  equal(second.failure.kind, "conflict", "a second save still writes nothing");
  deepEqual(host.bytesOf(PATH), withTitle(original, "Theirs"));

  ok((await doc.resolveConflict("keep-local")).ok);
  equal(doc.getSnapshot().conflict, null);
  ok((await doc.save()).ok, "keeping the local version writes it");
  equal(titleOf(host.bytesOf(PATH)!), "Mine");
  equal(doc.getSnapshot().dirty, false);
});

test("a stale writer cannot choose keep-local over a newly incompatible main file", async () => {
  const original = exampleMain(9);
  const incompatible = original.slice();
  incompatible[1820] = 0; // The reader accepts minor 9, but the writer does not reproduce it byte for byte.
  const { host, doc } = await open(original);
  ok(doc.apply({ type: "set-game-title", title: "Pending local edit" }).ok);
  host.seed(PATH, incompatible);

  equal(await doc.checkExternal(), "conflict");
  const refusedSave = await doc.save();
  ok(!refusedSave.ok);
  equal(refusedSave.failure.kind, "conflict");
  const choice = await doc.resolveConflict("keep-local");
  ok(!choice.ok);
  equal(choice.reason, "cannot-keep-local");
  ok(choice.message.includes("minor 9"));
  equal(doc.getSnapshot().gameTitle, "Pending local edit");
  equal(doc.getSnapshot().dirty, true);
  equal(doc.getSnapshot().canUndo, true);
  deepEqual(host.bytesOf(PATH), incompatible);
  const editId = doc.getSnapshot().edits.at(-1)!.editId;
  deepEqual(doc.undo(), { ok: true, editId });
  equal(doc.getSnapshot().gameTitle, "Example Game");
  ok(doc.getSnapshot().conflict !== null, "undoing to the original title does not settle the incompatible conflict");
  deepEqual(host.bytesOf(PATH), incompatible);
  ok(doc.redo().ok);
  equal(doc.getSnapshot().gameTitle, "Pending local edit");
  equal(doc.getSnapshot().dirty, true);
});

test("a newer recognizable but unreadable main version cannot be treated as a truncated write recovery", async () => {
  const original = exampleMain(9);
  const newer = original.slice();
  newer[0x10] = 10;
  newer[0x11] = 0;
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  let writes = 0;
  const opened = await openMainDocument({
    readProject: (projectId, path) => host.fs.readProject(projectId, path),
    writeProject: async (_projectId, path, _bytes) => {
      writes += 1;
      host.seed(path, new Uint8Array(0));
      return { ok: false, error: { code: "io-error", message: "write truncated the file" } };
    },
  }, identity);
  ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "Keep me" }).ok);
  const failed = await doc.save();
  ok(!failed.ok);
  equal(failed.failure.kind, "write");
  equal(writes, 1);
  equal(doc.getSnapshot().dirty, true);
  host.seed(PATH, newer);
  equal(await doc.checkExternal(), "conflict");
  const choice = await doc.resolveConflict("keep-local");
  ok(!choice.ok);
  equal(choice.reason, "cannot-keep-local");
  ok(choice.message.includes("cannot read"));
  equal(doc.getSnapshot().gameTitle, "Keep me");
  equal(doc.getSnapshot().dirty, true);
  deepEqual(host.bytesOf(PATH), newer);
});

test("a malformed external file cannot be overwritten by Keep Local", async () => {
  const { host, doc } = await open(exampleMain(9));
  ok(doc.apply({ type: "set-game-title", title: "Pending" }).ok);
  const malformed = Uint8Array.of(0x01, 0x02, 0x03);
  host.seed(PATH, malformed);

  equal(await doc.checkExternal(), "conflict");
  const choice = await doc.resolveConflict("keep-local");
  ok(!choice.ok);
  equal(choice.reason, "cannot-keep-local");
  ok(choice.message.includes("cannot read"));
  equal(doc.getSnapshot().gameTitle, "Pending");
  equal(doc.getSnapshot().dirty, true);
  deepEqual(host.bytesOf(PATH), malformed);
});

test("a stale Keep Local revision check first raises a compatible disk revision changed since the choice", async () => {
  const original = exampleMain(8);
  const upgraded = exampleMain(9);
  const { host, doc } = await open(original);
  ok(doc.restoreVersion(upgraded, "Restore minor 9").ok);

  const accepted = withTitle(upgraded, "Accepted version");
  host.seed(PATH, accepted);
  equal(await doc.checkExternal(), "conflict");
  ok((await doc.resolveConflict("keep-local")).ok);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().minor, 8);

  const latest = withTitle(original, "Compatible latest disk version");
  host.seed(PATH, latest);
  const refused = await doc.save();
  ok(!refused.ok);
  equal(refused.failure.kind, "conflict");
  equal(doc.getSnapshot().conflict?.externalTitle, "Compatible latest disk version");
  equal(doc.getSnapshot().minor, 8);
  equal(doc.getSnapshot().dirty, true);
  deepEqual(host.bytesOf(PATH), latest);
});

test("a supported different main revision cannot be replaced by stale Keep Local", async () => {
  const original = exampleMain(9);
  const { host, doc } = await open(original);
  ok(doc.apply({ type: "set-game-title", title: "Mine" }).ok);
  const external = exampleMain(8);
  host.seed(PATH, external);
  equal(await doc.checkExternal(), "conflict");
  ok(doc.getSnapshot().conflict !== null);
  const choice = await doc.resolveConflict("keep-local");
  ok(!choice.ok);
  equal(choice.reason, "cannot-keep-local");
  ok(choice.message.includes("2.8"));
  ok(doc.getSnapshot().dirty);
  deepEqual(host.bytesOf(PATH), external);
});

test("Save As preserves D2.1 byte copies but refuses an incompatible existing target", async () => {
  const readonlyBytes = exampleMain(9);
  readonlyBytes[1820] = 0;
  const { host, doc } = await open(readonlyBytes);
  equal(doc.getSnapshot().readOnly?.code, "no-same-version-writer");

  const incompatibleTarget = createDocumentIdentity("memory-project", "Other/old.gam");
  host.seed(incompatibleTarget.path, readonlyBytes);
  const refused = await doc.saveAs(host.fs, incompatibleTarget);
  ok(!refused.ok);
  equal(refused.failure.kind, "read-only");
  deepEqual(host.bytesOf(incompatibleTarget.path), readonlyBytes);

  const compatibleTarget = createDocumentIdentity("memory-project", "Other/compatible.gam");
  host.seed(compatibleTarget.path, exampleMain(9));
  const copied = await doc.saveAs(host.fs, compatibleTarget);
  ok(copied.ok);
  deepEqual(host.bytesOf(compatibleTarget.path), readonlyBytes, "a read-only source is copied byte-for-byte into a compatible target");

  const absentTarget = createDocumentIdentity("memory-project", "Other/new.gam");
  ok((await doc.saveAs(host.fs, absentTarget)).ok);
  deepEqual(host.bytesOf(absentTarget.path), readonlyBytes, "an absent target receives the byte-exact read-only copy");
});

test("fresh incompatible opens remain read-only, including a readable but unreproducible main revision", async () => {
  const incompatible = exampleMain(9);
  incompatible[1820] = 0;
  const host = createMemoryPlatformServices({ files: { [PATH]: incompatible } });
  const opened = await openMainDocument(host.fs, identity);
  ok(opened.ok);
  equal(opened.document.getSnapshot().readOnly?.code, "no-same-version-writer");
  const saved = await opened.document.save();
  ok(!saved.ok);
  equal(saved.failure.kind, "read-only");
  deepEqual(host.bytesOf(PATH), incompatible);
});

test("Keep Local cannot save an older history revision over the accepted newer disk revision", async () => {
  const original = exampleMain(8);
  const { host, doc } = await open(original);
  const upgraded = exampleMain(9);
  ok(doc.restoreVersion(upgraded, "Restore minor 9").ok);

  const external = withTitle(upgraded, "Edited by another tab");
  host.seed(PATH, external);
  equal(await doc.checkExternal(), "conflict");
  ok((await doc.resolveConflict("keep-local")).ok);
  deepEqual(host.bytesOf(PATH), external);

  ok(doc.undo().ok, "undo the restore returns the outgoing model to minor 8");
  equal(doc.getSnapshot().minor, 8);
  equal(doc.getSnapshot().dirty, true);
  const refused = await doc.save();
  ok(!refused.ok);
  equal(refused.failure.kind, "conflict");
  ok(refused.failure.message.includes("uses format 2.9"));
  equal(doc.getSnapshot().dirty, true);
  deepEqual(host.bytesOf(PATH), external);
});

test("Save As cannot replace a binary main file with the same-version Toolkit 2 text representation", async () => {
  const text = exampleTextMain();
  const { host, doc } = await open(text);
  equal(doc.getSnapshot().readOnly?.code, "no-same-version-writer");

  const target = createDocumentIdentity("memory-project", "Other/binary.gam");
  const binary = exampleMain(0);
  host.seed(target.path, binary);
  const refused = await doc.saveAs(host.fs, target);
  ok(!refused.ok);
  equal(refused.failure.kind, "read-only");
  ok(refused.failure.message.includes("Toolkit 2 text main file"));
  deepEqual(host.bytesOf(target.path), binary);

  const absent = createDocumentIdentity("memory-project", "Other/text-copy.gam");
  ok((await doc.saveAs(host.fs, absent)).ok);
  deepEqual(host.bytesOf(absent.path), text, "an absent target receives the read-only text bytes without conversion");
});

test("a text mainForm header cannot overwrite binary 2.0 through Save As", async () => {
  const original = exampleTextMain();
  const lineEnd = original.indexOf(10);
  const header = Uint8Array.from([...`RPGTLKIT mainForm\n`].map((char) => char.charCodeAt(0)));
  const text = Uint8Array.from([...header, ...original.subarray(lineEnd + 1)]);
  const { host, doc } = await open(text);
  equal(doc.getSnapshot().readOnly?.code, "no-same-version-writer");

  const target = createDocumentIdentity("memory-project", "Other/binary.gam");
  const binary = exampleMain(0);
  host.seed(target.path, binary);
  const refused = await doc.saveAs(host.fs, target);
  ok(!refused.ok);
  equal(refused.failure.kind, "read-only");
  deepEqual(host.bytesOf(target.path), binary);
});

test("loading the version on disk replaces the content and starts a new history; a missing file cannot be loaded", async () => {
  const original = exampleMain(9);
  const { host, doc } = await open(original);
  doc.apply({ type: "set-game-title", title: "Mine" });
  const firstEdit = doc.getSnapshot().edits[0]!.editId;
  host.seed(PATH, withTitle(original, "Theirs"));
  equal(await doc.checkExternal(), "conflict");
  ok((await doc.resolveConflict("reload")).ok);
  equal(doc.getSnapshot().gameTitle, "Theirs");
  equal(doc.getSnapshot().dirty, false);
  equal(doc.getSnapshot().canUndo, false, "a new history over the file on disk");
  equal(doc.undo(firstEdit).ok, false, "the old edit id is stale");
  equal(titleOf(host.bytesOf(PATH)!), "Theirs", "nothing was written");

  host.seed(PATH, withTitle(original, "Again"));
  equal(await doc.checkExternal(), "reloaded", "a clean document follows the file");
  equal(doc.getSnapshot().gameTitle, "Again");
  host.fs.delete(PATH);
  doc.apply({ type: "set-game-title", title: "Back" });
  equal(await doc.checkExternal(), "conflict");
  equal(doc.getSnapshot().conflict?.kind, "deleted");
  equal(doc.getSnapshot().conflict?.externalTitle, null);
  equal((await doc.resolveConflict("reload")).ok, false, "there is no version to load");
  ok((await doc.resolveConflict("keep-local")).ok, "keeping it means the next save creates the file again");
  ok((await doc.save()).ok);
  equal(titleOf(host.bytesOf(PATH)!), "Back");
});

test("revert returns to the saved revision and keeps the history before it, or reloads a changed file with a new history", async () => {
  const original = exampleMain(9);
  const { host, doc } = await open(original);
  doc.apply({ type: "set-game-title", title: "Saved" });
  ok((await doc.save()).ok);
  const savedEdit = doc.getSnapshot().edits[0]!.editId;
  doc.apply({ type: "set-game-title", title: "Later" });
  ok((await doc.revert()).ok);
  equal(doc.getSnapshot().gameTitle, "Saved");
  equal(doc.getSnapshot().dirty, false);
  equal(doc.getSnapshot().canUndo, true, "the history before the save point is kept");
  equal(doc.getSnapshot().canRedo, false, "what came after it is dropped");
  ok(doc.undo(savedEdit).ok);
  equal(doc.getSnapshot().gameTitle, "Example Game");

  host.seed(PATH, withTitle(original, "Outside"));
  ok((await doc.revert()).ok, "the file changed: revert takes it");
  equal(doc.getSnapshot().gameTitle, "Outside");
  equal(doc.getSnapshot().canUndo, false);
  equal(doc.getSnapshot().dirty, false, "the file on disk is what the document holds");
});

test("checkExternal compares the last known baseline after a failed write, and an identical revision is not a conflict", async () => {
  const original = exampleMain(9);
  const { host, doc } = await open(original);
  doc.apply({ type: "set-game-title", title: "Written" });
  host.failWrites({ code: "io-error", message: "the disk went away" });
  ok(!(await doc.save()).ok);
  equal(await doc.checkExternal(), "unchanged", "the disk still matches the baseline");
  host.failWrites(null);
  ok((await doc.save()).ok, "a save after a failed one compares before retrying");

  const second = await open(original);
  second.doc.apply({ type: "set-game-title", title: "Same" });
  const bytes = second.doc.serialize();
  second.host.seed(PATH, bytes);
  ok((await second.doc.save()).ok);
  equal(second.doc.getSnapshot().dirty, false, "another editor wrote exactly this revision: nothing to write, and clean");
});

test("successful explicit Revert clears a refused write without a replacement write", async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  let writes = 0;
  const storage = {
    ...host.fs,
    writeProject: async (projectId: string, path: string, bytes: Uint8Array) => {
      writes += 1;
      return host.fs.writeProject(projectId, path, bytes);
    },
  };
  const opened = await openMainDocument(storage, identity); ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "Rejected" }).ok);
  host.failWrites({ code: "io-error", message: "write refused" });
  ok(!(await doc.save()).ok);
  equal(writes, 1);
  equal(doc.getSnapshot().dirty, true);
  host.failWrites(null);
  ok((await doc.revert()).ok);
  equal(doc.getSnapshot().dirty, false);
  equal(doc.getSnapshot().saveError, null);
  deepEqual(doc.serialize(), original);
  equal(writes, 1, "Revert accepts the persisted version without claiming a successful replacement write");
  ok((await doc.save()).ok);
  equal(writes, 1, "saving the explicitly discarded version performs no write");
});

test("failed explicit Revert leaves rejected-write uncertainty intact", async () => {
  const original = exampleMain(9);
  const { host, doc } = await open(original);
  ok(doc.apply({ type: "set-game-title", title: "Rejected" }).ok);
  host.failWrites({ code: "io-error", message: "write refused" });
  ok(!(await doc.save()).ok);
  host.seed(PATH, Uint8Array.of(0));
  const reverted = await doc.revert();
  ok(!reverted.ok);
  equal(reverted.failure.kind, "format");
  equal(doc.getSnapshot().dirty, true);
  equal(doc.getSnapshot().saveError?.kind, "write");
  host.seed(PATH, original);
  ok((await host.fs.deleteProject("memory-project", PATH)).ok);
  const missing = await doc.revert();
  ok(!missing.ok);
  equal(missing.failure.kind, "read");
  equal(doc.getSnapshot().dirty, true);
  equal(doc.getSnapshot().saveError?.kind, "write");
  deepEqual(doc.serialize(), withTitle(original, "Rejected"));
});

test("a failed disk read during explicit Revert preserves refused-write state", async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  let failRead = false;
  const storage = {
    ...host.fs,
    readProject: (projectId: string, path: string) => failRead
      ? Promise.resolve({ ok: false as const, error: { code: "io-error" as const, message: "read refused" } })
      : host.fs.readProject(projectId, path),
  };
  const opened = await openMainDocument(storage, identity); ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "Rejected" }).ok);
  host.failWrites({ code: "io-error", message: "write refused" });
  ok(!(await doc.save()).ok);
  failRead = true;
  const reverted = await doc.revert();
  ok(!reverted.ok);
  equal(reverted.failure.kind, "read");
  equal(doc.getSnapshot().dirty, true);
  equal(doc.getSnapshot().saveError?.kind, "write");
});

test("a stale explicit Revert receiver cannot clear a refused write", async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  const started = deferred();
  const release = deferred();
  let pauseRead = false;
  const storage = {
    ...host.fs,
    readProject: async (projectId: string, path: string) => {
      if (pauseRead) {
        started.resolve();
        await release.promise;
      }
      return host.fs.readProject(projectId, path);
    },
  };
  const opened = await openMainDocument(storage, identity); ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "Rejected" }).ok);
  host.failWrites({ code: "io-error", message: "write refused" });
  ok(!(await doc.save()).ok);
  const head = doc.getSnapshot().edits.at(-1)!.editId;
  pauseRead = true;
  let current = true;
  // This boundary test exercises the receiving-current check intentionally kept internal to BinaryDocument.
  const reviewableDocument = doc as unknown as ReviewedRevertDocument;
  const reverting = reviewableDocument.revertReviewed(head, doc.serialize(), null, () => current);
  await started.promise;
  current = false;
  release.resolve();
  const result = await reverting;
  ok(!result.ok);
  equal(result.failure.kind, "changed");
  equal(doc.getSnapshot().dirty, true);
  equal(doc.getSnapshot().saveError?.kind, "write");
});

test("Save As writes the content to a new identity and leaves this document's identity, history and dirty state alone (D1.3)", async () => {
  const original = exampleMain(9);
  const { host, doc } = await open(original);
  doc.apply({ type: "set-game-title", title: "Copy me" });
  const target = createDocumentIdentity("memory-project", "Main/copy.gam");
  ok((await doc.saveAs(host.fs, target)).ok);
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Copy me");
  deepEqual(host.bytesOf(PATH), original, "the source file is unchanged");
  equal(doc.identity.key, identity.key, "the source keeps its identity");
  equal(doc.getSnapshot().dirty, true, "and its unsaved work");

  const readOnlyHost = createMemoryPlatformServices({ files: { [PATH]: original } });
  const text = createMainDocument({ readProject: async () => ({ ok: true, value: new Uint8Array() }), writeProject: async () => ({ ok: true, value: undefined }) }, identity, exampleMain(9));
  ok(text.ok);
  const copied = await text.document.saveAs(readOnlyHost.fs, createDocumentIdentity("memory-project", "Main/copy2.gam"));
  ok(copied.ok);
  deepEqual(text.document.serialize(), original, "a read-only document copies its file, never a conversion");
});

test("a path resolves to the spelling the project stores, and two entries that differ only in case are refused with both named", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/Example.GAM": exampleMain(9), "Prg/a.prg": new Uint8Array([1]) } });
  deepEqual(await resolveDocumentPath(host.fs, "main/example.gam"), { ok: true, path: "Main/Example.GAM", exists: true });
  deepEqual(await resolveDocumentPath(host.fs, "Prg/New.prg"), { ok: true, path: "Prg/New.prg", exists: false });
  deepEqual(await resolveDocumentPath(host.fs, "Missing/x.gam"), { ok: true, path: "Missing/x.gam", exists: false }, "a missing folder is a new path");
  // The in-memory double folds case like the engine's asset keys, so it cannot hold two names that differ only in case;
  // a real folder can, and this listing shows both.
  const twins = {
    list: async (path: string) => ({
      ok: true as const,
      value: path === "" ? [{ name: "Main", kind: "directory" as const }] : [{ name: "second.gam", kind: "file" as const }, { name: "SECOND.gam", kind: "file" as const }],
    }),
  };
  const twin = await resolveDocumentPath(twins, "Main/Second.gam");
  ok(!twin.ok && twin.kind === "case-conflict");
  deepEqual([...twin.paths], ["Main/SECOND.gam", "Main/second.gam"]);
});

test("a memory host's project switch fails a document's save without writing either project (ADR 0022 D1.1)", async () => {
  const a = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) } });
  const b = createMemoryPlatformServices({ project: { id: "b", name: "B" }, files: { [PATH]: exampleMain(9) } });
  const shared = { readProject: (projectId: string, path: string) => a.fs.readProject(projectId, path), writeProject: (projectId: string, path: string, bytes: Uint8Array) => b.fs.writeProject(projectId, path, bytes) };
  const opened = await openMainDocument(shared, identity);
  ok(opened.ok);
  opened.document.apply({ type: "set-game-title", title: "Nowhere" });
  const saved = await opened.document.save();
  ok(!saved.ok);
  equal(saved.failure.document, PATH);
  deepEqual(a.bytesOf(PATH), exampleMain(9));
  deepEqual(b.bytesOf(PATH), exampleMain(9));
});

test("revert refuses rather than discarding an edit accepted after the user chose to revert (ADR 0022 D3.6)", async () => {
  const { doc } = await open();
  doc.apply({ type: "set-game-title", title: "Saved" });
  ok((await doc.save()).ok);
  const head = doc.getSnapshot().edits.at(-1)?.editId ?? null;
  doc.apply({ type: "set-game-title", title: "Typed while the revert was pending" });
  const refused = await doc.revert(head);
  ok(!refused.ok);
  equal(refused.failure.kind, "changed");
  equal(doc.getSnapshot().gameTitle, "Typed while the revert was pending", "the work the user was not told about is kept");
  equal(doc.getSnapshot().dirty, true);
  const reverting = await doc.revert(doc.getSnapshot().edits.at(-1)?.editId ?? null);
  ok(reverting.ok, "with the current edit named, the revert goes ahead");
  equal(doc.getSnapshot().gameTitle, "Saved");
});

/** A held-write test fails, rather than hangs, if a regression makes it wait on a write that is never released. */
const HELD = { timeout: 1_000 };

/** A workspace whose first write waits for `release`; later writes go straight through. */
async function workspaceWithHeldWrite() {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  let started!: () => void;
  let release!: () => void;
  const writing = new Promise<void>((resolve) => { started = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let held = true;
  const fs = {
    ...host.fs,
    async writeProject(projectId: string, path: string, bytes: Uint8Array) {
      if (held) {
        held = false;
        started();
        await gate;
      }
      return host.fs.writeProject(projectId, path, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: { fs, dialogs: host.dialogs, capabilities: host.capabilities } });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  return { host, workspace, doc: opened.document, writing, release };
}

test("save then close keeps edits accepted during the write open and dirty (D3.3, D3.6)", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  ok(doc.apply({ type: "set-game-title", title: "Saved revision" }).ok);
  host.answerQuestions("save");
  const closing = workspace.close(doc);
  await writing;
  ok(doc.apply({ type: "set-game-title", title: "Later edit" }).ok);
  release();
  deepEqual(await closing, { closed: false, reason: "cancelled" });
  equal(titleOf(host.bytesOf(PATH)!), "Saved revision");
  equal(titleOfDocument(doc), "Later edit");
  equal(doc.getSnapshot().dirty, true);
  deepEqual(workspace.documents(), [doc]);
  const reopened = await workspace.open(PATH);
  ok(reopened.ok);
  equal(reopened.document, doc);
});

test("workspace tracks a clean source while Save As is still writing its copy", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  equal(doc.getSnapshot().dirty, false);
  equal(workspace.hasPendingSaveAs(doc), false);
  host.answerSavePaths("Main/copy.gam");
  const saving = workspace.saveAs(doc);
  await writing;
  equal(doc.getSnapshot().dirty, false);
  equal(workspace.hasPendingSaveAs(doc), true, "the active copy write is unsaved work even though its source is clean");
  deepEqual(await workspace.close(doc), { closed: false, reason: "cancelled" }, "a pending copy keeps the source open");
  workspace.release(doc);
  deepEqual(workspace.documents(), [doc], "a direct release cannot forget a source during its copy");
  release();
  const result = await saving;
  ok(result.ok);
  equal(workspace.hasPendingSaveAs(doc), false);
});

test("concurrent Save As keeps a clean source tracked until every destination write settles", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  host.answerSavePaths("Main/first-copy.gam", "Main/second-copy.gam");
  const first = workspace.saveAs(doc);
  await writing;
  const second = await workspace.saveAs(doc);
  ok(second.ok);
  equal(workspace.hasPendingSaveAs(doc), true, "the first copy is still being written");
  deepEqual(workspace.documents(), [doc, second.document], "the source stays visible to update guards while another copy is pending");
  deepEqual(await workspace.close(doc), { closed: false, reason: "cancelled" });
  workspace.release(doc);
  deepEqual(workspace.documents(), [doc, second.document], "release cannot forget a source with a pending Save As");

  release();
  const firstResult = await first;
  ok(firstResult.ok);
  equal(workspace.hasPendingSaveAs(doc), false);
  ok(!workspace.documents().includes(doc), "after all copy writes settle, the successful Save As can release the source");
  equal(titleOf(host.bytesOf("Main/first-copy.gam")!), titleOf(host.bytesOf("Main/second-copy.gam")!));
});

async function workspaceWithHeldSaveAsAndSourceWrite() {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  let firstWriteStarted!: () => void;
  let releaseFirstWrite!: () => void;
  let sourceWriteStarted!: () => void;
  let releaseSourceWrite!: () => void;
  const firstWriting = new Promise<void>((resolve) => { firstWriteStarted = resolve; });
  const sourceWriting = new Promise<void>((resolve) => { sourceWriteStarted = resolve; });
  const firstGate = new Promise<void>((resolve) => { releaseFirstWrite = resolve; });
  const sourceGate = new Promise<void>((resolve) => { releaseSourceWrite = resolve; });
  let writeCount = 0;
  const fs = {
    ...host.fs,
    async writeProject(projectId: string, path: string, bytes: Uint8Array) {
      writeCount += 1;
      if (writeCount === 1) {
        firstWriteStarted();
        await firstGate;
      } else if (writeCount === 3) {
        sourceWriteStarted();
        await sourceGate;
      }
      return host.fs.writeProject(projectId, path, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: { fs, dialogs: host.dialogs, capabilities: host.capabilities } });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  return { host, workspace, doc: opened.document, firstWriting, releaseFirstWrite, sourceWriting, releaseSourceWrite };
}

test("a pending original-path write keeps the source tracked through Save As completion and close (D1.3, D3.4)", HELD, async () => {
  const { host, workspace, doc, firstWriting, releaseFirstWrite, sourceWriting, releaseSourceWrite } = await workspaceWithHeldSaveAsAndSourceWrite();
  host.answerSavePaths("Main/first-copy.gam", "Main/second-copy.gam");
  ok(doc.apply({ type: "set-game-title", title: "Copied and saved" }).ok);
  const sourceView = workspace.attachView(doc);
  const savingAsA = workspace.saveAs(doc);
  await firstWriting;

  const savingAsB = await workspace.saveAs(doc);
  ok(savingAsB.ok);
  const savingSource = doc.save();
  await sourceWriting;

  releaseFirstWrite();
  const savedAsA = await savingAsA;
  ok(savedAsA.ok);
  equal(doc.getSnapshot().saving, true);
  deepEqual(workspace.documents(), [doc, savingAsB.document, savedAsA.document], "the in-flight source write keeps its model registered");

  const closedDuringWrite = await sourceView.close();
  deepEqual(closedDuringWrite, { closed: false, reason: "cancelled" }, "the Save As caller cannot close over an ordinary source write");
  deepEqual(workspace.documents(), [doc, savingAsB.document, savedAsA.document]);

  releaseSourceWrite();
  ok((await savingSource).ok);

  deepEqual(await sourceView.close(), { closed: true });
  deepEqual(workspace.documents(), [savingAsB.document, savedAsA.document]);
});
test("a concurrent Save As cannot release its source after the last copy detects a newer edit", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  host.answerSavePaths("Main/first-copy.gam", "Main/second-copy.gam");
  const first = workspace.saveAs(doc);
  await writing;

  const second = await workspace.saveAs(doc);
  ok(second.ok);
  ok(doc.apply({ type: "set-game-title", title: "Edited after second copy" }).ok);
  release();

  const firstResult = await first;
  ok(!firstResult.ok);
  equal(firstResult.reason, "failed");
  deepEqual(workspace.documents(), [doc, second.document], "the edited source stays tracked after the older copy fails its revision check");
  equal(titleOfDocument(doc), "Edited after second copy");
  equal(doc.getSnapshot().dirty, true);
});

test("Save As retains the source when its write misses a later edit (D3.4)", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  ok(doc.apply({ type: "set-game-title", title: "Copied revision" }).ok);
  host.answerSavePaths("Main/copy.gam");
  const saving = workspace.saveAs(doc);
  await writing;
  ok(doc.apply({ type: "set-game-title", title: "Later edit" }).ok);
  release();
  const result = await saving;
  ok(!result.ok);
  equal(result.reason, "failed");
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Copied revision");
  equal(titleOfDocument(doc), "Later edit");
  equal(doc.getSnapshot().dirty, true);
  deepEqual(workspace.documents(), [doc], "the partially written copy is not silently registered");
  const reopened = await workspace.open(PATH);
  ok(reopened.ok);
  equal(reopened.document, doc);
  host.answerSavePaths("Main/copy.gam");
  host.answerQuestions("replace");
  const retried = await workspace.saveAs(doc);
  ok(retried.ok, "retrying the same destination is not blocked by an invisible open document");
  equal(titleOfDocument(retried.document), "Later edit");
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Later edit");
});

test("an edit while opening a written Save As copy does not register a hidden destination", HELD, async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  let started!: () => void;
  let release!: () => void;
  const reading = new Promise<void>((resolve) => { started = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const fs = {
    ...host.fs,
    async readProject(projectId: string, path: string) {
      if (path === "Main/copy.gam") { started(); await gate; }
      return host.fs.readProject(projectId, path);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: { fs, dialogs: host.dialogs, capabilities: host.capabilities } });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  ok(opened.document.apply({ type: "set-game-title", title: "Written" }).ok);
  host.answerSavePaths("Main/copy.gam");
  const saving = workspace.saveAs(opened.document);
  await reading;
  ok(opened.document.apply({ type: "set-game-title", title: "Later" }).ok);
  release();
  const result = await saving;
  ok(!result.ok);
  equal(result.reason, "failed");
  deepEqual(workspace.documents(), [opened.document]);
  equal(titleOfDocument(opened.document), "Later");
  equal(opened.document.getSnapshot().dirty, true);
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Written");
});

test("a Save As destination is reserved against competing saves and opens until its write finishes", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  ok(doc.apply({ type: "set-game-title", title: "Copy" }).ok);
  host.answerSavePaths("Main/copy.gam", "Main/copy.gam");
  const first = workspace.saveAs(doc);
  await writing;
  // Only the first write is held, so a competing Save As that got past the reservation would finish here and succeed.
  const second = await workspace.saveAs(doc);
  ok(!second.ok, "a second Save As to the reserved destination is refused");
  equal(second.reason, "failed");
  // An open that did not wait for the reservation would read the destination before the held write made it.
  const opening = workspace.open("Main/copy.gam");
  release();
  const saved = await first;
  ok(saved.ok);
  const opened = await opening;
  ok(opened.ok, "an open during the reservation waits for the copy");
  equal(opened.document, saved.document);
  equal(titleOfDocument(opened.document), "Copy");
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Copy");
});

test("Save As succeeds when a save of the same revision finishes during its write (#2222)", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  ok(doc.apply({ type: "set-game-title", title: "Copied and saved" }).ok);
  host.answerSavePaths("Main/copy.gam");
  const saving = workspace.saveAs(doc);
  await writing;
  ok((await doc.save()).ok, "the plain save of the same revision finishes while Save As is writing");
  equal(doc.getSnapshot().dirty, false);
  release();
  const result = await saving;
  ok(result.ok, "finishing a save is not an edit, so Save As still succeeds");
  equal(titleOfDocument(result.document), "Copied and saved");
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Copied and saved");
});

test("Save As keeps the source when an external change becomes a conflict during its write (#2222)", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  ok(doc.apply({ type: "set-game-title", title: "Mine" }).ok);
  host.answerSavePaths("Main/copy.gam");
  const saving = workspace.saveAs(doc);
  await writing;
  host.seed(PATH, withTitle(exampleMain(9), "Theirs"));
  equal(await doc.checkExternal(), "conflict", "the change on disk now waits for the user's choice");
  equal(doc.getSnapshot().edits.length, 1, "the edits in force did not change");
  release();
  const result = await saving;
  ok(!result.ok, "a change that now waits for a choice is a different revision, so Save As does not close the source");
  equal(result.reason, "failed");
  deepEqual(workspace.documents(), [doc]);
  notEqual(doc.getSnapshot().conflict, null, "the waiting choice stays with the source");
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Mine", "the copy holds the revision it captured");
});

test("Save As keeps the source when an undo and a new edit during its write leave the same number of edits (#2222)", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  ok(doc.apply({ type: "set-game-title", title: "Copied" }).ok);
  host.answerSavePaths("Main/copy.gam");
  const saving = workspace.saveAs(doc);
  await writing;
  ok(doc.undo().ok);
  ok(doc.apply({ type: "set-game-title", title: "Replaced" }).ok);
  equal(doc.getSnapshot().edits.length, 1, "as many edits in force as when the copy was taken, but a different latest one");
  release();
  const result = await saving;
  ok(!result.ok, "the copy does not hold the edit now in force");
  equal(result.reason, "failed");
  deepEqual(workspace.documents(), [doc]);
  equal(titleOfDocument(doc), "Replaced");
  equal(doc.getSnapshot().dirty, true);
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Copied");
});

test("a view attached while the last view's close is saving keeps the document open (D3.7)", HELD, async () => {
  const { host, workspace, doc, writing, release } = await workspaceWithHeldWrite();
  const closing = workspace.attachView(doc);
  ok(doc.apply({ type: "set-game-title", title: "Saved on close" }).ok);
  host.answerQuestions("save");
  const result = closing.close();
  await writing;
  const added = workspace.attachView(doc);
  release();
  deepEqual(await result, { closed: true }, "the closing view closes once its save is written");
  equal(titleOf(host.bytesOf(PATH)!), "Saved on close");
  deepEqual(workspace.documents(), [doc], "the view attached meanwhile still owns the document");
  ok(doc.apply({ type: "set-game-title", title: "Edited in the new view" }).ok);
  host.answerQuestions("cancel");
  deepEqual(await added.close(), { closed: false, reason: "cancelled" }, "its close is now the last one, so it asks");
  equal(titleOfDocument(doc), "Edited in the new view");
  closing.dispose();
  added.dispose();
});

test("Save As from one of two views opens the copy and keeps the source for the other view (D1.3, D3.7)", HELD, async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: host });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const doc = opened.document;
  const saving = workspace.attachView(doc);
  const other = workspace.attachView(doc);
  ok(doc.apply({ type: "set-game-title", title: "Shared then copied" }).ok);
  host.answerSavePaths("Main/copy.gam");
  const result = await workspace.saveAs(doc);
  ok(result.ok);
  equal(titleOfDocument(result.document), "Shared then copied");
  deepEqual(workspace.documents(), [doc, result.document], "the other view's source stays open beside the copy");
  saving.dispose();
  equal(doc.getSnapshot().dirty, true, "the source keeps its unsaved edit (D1.3)");
  host.answerQuestions("cancel");
  deepEqual(await other.close(), { closed: false, reason: "cancelled" }, "the remaining view's close still asks before losing it");
  deepEqual(workspace.documents(), [doc, result.document]);
  other.dispose();
});

test("concurrent view closes cannot both bypass the last dirty view's confirmation (D3.7)", HELD, async () => {
  const { host, workspace, doc } = await workspaceWithHeldWrite();
  const first = workspace.attachView(doc);
  const second = workspace.attachView(doc);
  ok(doc.apply({ type: "set-game-title", title: "Still here" }).ok);
  host.answerQuestions("cancel");
  const results = await Promise.all([first.close(), second.close()]);
  deepEqual(results, [{ closed: true }, { closed: false, reason: "cancelled" }]);
  equal(host.questions.length, 1);
  deepEqual(workspace.documents(), [doc]);
  equal(titleOfDocument(doc), "Still here");
  first.dispose();
  second.dispose();
});

test("a failed save followed by an external edit conflicts on retry without overwriting either version", async () => {
  const original = exampleMain(9);
  const { host, doc } = await open(original);
  ok(doc.apply({ type: "set-game-title", title: "Mine" }).ok);
  host.failWrites({ code: "io-error", message: "write failed" });
  const failed = await doc.save();
  ok(!failed.ok);
  equal(failed.failure.kind, "write");
  const external = withTitle(original, "Theirs");
  host.seed(PATH, external);
  host.failWrites(null);

  const retry = await doc.save();
  ok(!retry.ok);
  equal(retry.failure.kind, "conflict");
  equal(doc.getSnapshot().conflict?.externalTitle, "Theirs");
  equal(doc.getSnapshot().gameTitle, "Mine");
  equal(doc.getSnapshot().dirty, true);
  deepEqual(host.bytesOf(PATH), external);
  ok((await doc.resolveConflict("keep-local")).ok);
  ok((await doc.save()).ok);
  equal(titleOf(host.bytesOf(PATH)!), "Mine");
});

test("a retry cannot write if its disk comparison cannot be read", async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  let failRead = false;
  let writes = 0;
  const opened = await openMainDocument({
    readProject: (projectId, path) => failRead
      ? Promise.resolve({ ok: false, error: { code: "io-error", message: "read failed" } })
      : host.fs.readProject(projectId, path),
    writeProject: (projectId, path, bytes) => {
      writes += 1;
      return host.fs.writeProject(projectId, path, bytes);
    },
  }, identity);
  ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "Mine" }).ok);
  host.failWrites({ code: "io-error", message: "write failed" });
  ok(!(await doc.save()).ok);
  host.failWrites(null);
  failRead = true;
  const retry = await doc.save();
  ok(!retry.ok);
  equal(retry.failure.kind, "write");
  equal(writes, 1);
  equal(doc.getSnapshot().dirty, true);
  deepEqual(host.bytesOf(PATH), original);
});

for (const checkBeforeRetry of [false, true]) {
  test(`a fully written but non-durable revision remains dirty${checkBeforeRetry ? " after checkExternal" : " on direct retry"}`, async () => {
    const original = exampleMain(9);
    const host = createMemoryPlatformServices({ files: { [PATH]: original } });
    let writes = 0;
    const opened = await openMainDocument({
      readProject: (projectId, path) => host.fs.readProject(projectId, path),
      writeProject: async (projectId, path, bytes) => {
        writes += 1;
        const written = await host.fs.writeProject(projectId, path, bytes);
        if (!written.ok) return written;
        if (writes <= 2) return { ok: false, error: { code: "io-error", message: "fsync failed" } };
        return written;
      },
    }, identity);
    ok(opened.ok);
    const doc = opened.document;
    ok(doc.apply({ type: "set-game-title", title: "Mine" }).ok);
    const first = await doc.save();
    ok(!first.ok);
    equal(first.failure.kind, "write");
    deepEqual(host.bytesOf(PATH), doc.serialize(), "the failed host write nevertheless stored the entire revision");
    equal(doc.getSnapshot().dirty, true);

    if (checkBeforeRetry) {
      equal(await doc.checkExternal(), "unknown");
      equal(doc.getSnapshot().dirty, true, "reading the bytes does not prove durability");
      equal(doc.getSnapshot().conflict, null);
    }
    const retry = await doc.save();
    ok(!retry.ok, "an identical file cannot make a failed host write succeed");
    equal(retry.failure.kind, "write");
    equal(writes, 2, "retry actually writes");
    equal(doc.getSnapshot().dirty, true);

    ok((await doc.save()).ok, "only a successful host write report marks the revision saved");
    equal(writes, 3);
    equal(doc.getSnapshot().dirty, false);
    equal(doc.getSnapshot().saveError, null);
  });
}

test("revert to a failed write's bytes cannot certify that revision as durable", async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  let writes = 0;
  const opened = await openMainDocument({
    readProject: (projectId, path) => host.fs.readProject(projectId, path),
    writeProject: async (projectId, path, bytes) => {
      writes += 1;
      const written = await host.fs.writeProject(projectId, path, bytes);
      if (writes === 1 && written.ok) return { ok: false, error: { code: "io-error", message: "close failed" } };
      return written;
    },
  }, identity);
  ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "Mine" }).ok);
  ok(!(await doc.save()).ok);
  ok((await doc.revert()).ok);
  equal(doc.getSnapshot().gameTitle, "Mine");
  equal(doc.getSnapshot().dirty, true, "reloading bytes does not prove the failed write was durable");
  ok((await doc.save()).ok);
  equal(writes, 2);
  equal(doc.getSnapshot().dirty, false);
});

for (const choice of ["keep-local", "reload", "revert"] as const) {
  for (const checkFirst of [false, true]) {
    test(`an old failed write cannot bypass ${checkFirst ? "external check" : "save"} after ${choice} accepts a new baseline`, async () => {
      const original = exampleMain(9);
      const host = createMemoryPlatformServices({ files: { [PATH]: original } });
      let writes = 0;
      const opened = await openMainDocument({
        readProject: (projectId, path) => host.fs.readProject(projectId, path),
        writeProject: async (projectId, path, bytes) => {
          writes += 1;
          const written = await host.fs.writeProject(projectId, path, bytes);
          if (writes === 1 && written.ok) return { ok: false, error: { code: "io-error", message: "fsync failed" } };
          return written;
        },
      }, identity);
      ok(opened.ok);
      const doc = opened.document;
      ok(doc.apply({ type: "set-game-title", title: "A" }).ok);
      const oldFailedBytes = doc.serialize();
      ok(!(await doc.save()).ok);
      deepEqual(host.bytesOf(PATH), oldFailedBytes);

      host.seed(PATH, withTitle(original, "B"));
      equal(await doc.checkExternal(), "conflict");
      if (choice === "revert") {
        ok((await doc.revert()).ok);
      } else {
        ok((await doc.resolveConflict(choice)).ok);
      }
      ok(doc.apply({ type: "set-game-title", title: "C" }).ok);
      host.seed(PATH, oldFailedBytes);

      if (checkFirst) {
        equal(await doc.checkExternal(), "conflict", "the old failed bytes are a new external change");
        equal(doc.getSnapshot().conflict?.externalTitle, "A");
      }
      const retry = await doc.save();
      ok(!retry.ok);
      equal(retry.failure.kind, "conflict");
      equal(writes, 1, "the host is never asked to replace the external bytes");
      deepEqual(host.bytesOf(PATH), oldFailedBytes);
      equal(doc.getSnapshot().gameTitle, "C");
      equal(doc.getSnapshot().dirty, true);
    });
  }
}

test("revert refuses edits accepted during its disk read, even when the file changed", async () => {
  for (const changedDisk of [false, true]) {
    const original = exampleMain(9);
    const host = createMemoryPlatformServices({ files: { [PATH]: original } });
    let release!: () => void;
    let started!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const reading = new Promise<void>((resolve) => { started = resolve; });
    let hold = false;
    const storage = {
      readProject: async (projectId: string, path: string) => {
        if (hold) {
          started();
          await held;
        }
        return host.fs.readProject(projectId, path);
      },
      writeProject: host.fs.writeProject.bind(host.fs),
    };
    const opened = await openMainDocument(storage, identity);
    ok(opened.ok);
    const doc = opened.document;
    ok(doc.apply({ type: "set-game-title", title: "Before" }).ok);
    const head = doc.getSnapshot().edits.at(-1)!.editId;
    if (changedDisk) host.seed(PATH, withTitle(original, "Outside"));
    hold = true;
    const reverting = doc.revert(head);
    await reading;
    ok(doc.apply({ type: "set-game-title", title: "During read" }).ok);
    release();
    const result = await reverting;
    ok(!result.ok);
    equal(result.failure.kind, "changed");
    equal(doc.getSnapshot().gameTitle, "During read");
    equal(doc.getSnapshot().dirty, true);
    equal(doc.getSnapshot().edits.length, 2);
    ok(doc.undo().ok);
    equal(doc.getSnapshot().gameTitle, "Before");
  }
});

test("revert refuses an edit made and undone during its disk read", async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original } });
  let release!: () => void;
  let started!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const reading = new Promise<void>((resolve) => { started = resolve; });
  let hold = false;
  const opened = await openMainDocument({
    readProject: async (projectId, path) => {
      if (hold) {
        started();
        await held;
      }
      return host.fs.readProject(projectId, path);
    },
    writeProject: host.fs.writeProject.bind(host.fs),
  }, identity);
  ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "Before" }).ok);
  hold = true;
  const reverting = doc.revert();
  await reading;
  ok(doc.apply({ type: "set-game-title", title: "Later" }).ok);
  ok(doc.undo().ok);
  release();
  const result = await reverting;
  ok(!result.ok);
  equal(result.failure.kind, "changed");
  equal(doc.getSnapshot().gameTitle, "Before");
  equal(doc.getSnapshot().canRedo, true);
  ok(doc.redo().ok);
  equal(doc.getSnapshot().gameTitle, "Later");
});

/** A view that accepted a title edit from the user but can give it to the document only when `release` is called (#2613). */
function queuedTitleEdit(doc: { apply(command: { type: "set-game-title"; title: string }): unknown }, title: string) {
  const tracker = createEditTracker();
  const done = tracker.begin();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  void gate.then(() => {
    doc.apply({ type: "set-game-title", title });
    done();
  });
  return { tracker, release };
}

test("pending edits settle only once every registered view is idle, including work submitted while waiting (#2613)", async () => {
  const pending = createPendingEdits();
  const first = createEditTracker();
  const second = createEditTracker();
  pending.register(first);
  const unregister = pending.register(second);
  equal(pending.busy(), false);
  const endFirst = first.begin();
  equal(pending.busy(), true);
  let settled = false;
  const waiting = pending.settle().then(() => { settled = true; });
  await Promise.resolve();
  equal(settled, false);
  // Work that arrives during the wait, in the other view, is waited for too.
  const endSecond = second.begin();
  endFirst();
  await Promise.resolve();
  await Promise.resolve();
  equal(settled, false, "the second view's later work is still pending");
  endSecond();
  await waiting;
  equal(settled, true);
  // An unregistered view is no longer waited for.
  unregister();
  second.begin();
  equal(pending.busy(), false);
  await pending.settle();
});

test("overlapping revert locks keep views locked until the last operation releases (#5491)", () => {
  const pending = createPendingEdits();
  const changes: boolean[] = [];
  pending.register({ busy: () => false, idle: async () => undefined, lock: (value) => changes.push(value) });
  const first = pending.acquireLock();
  const second = pending.acquireLock();
  const late: boolean[] = [];
  pending.register({ busy: () => false, idle: async () => undefined, lock: (value) => late.push(value) });
  pending.lock(true);
  first();
  first();
  second();
  deepEqual(changes, [true], "the separate host lock still holds");
  pending.lock(false);
  deepEqual(changes, [true, false]);
  deepEqual(late, [true, false], "a view attached while locked receives the same state");
});

test("Save All writes an edit a view still holds, instead of finding its document clean (#2613)", HELD, async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: host });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "First" }).ok);
  const held = queuedTitleEdit(doc as never, "Second, queued behind an acknowledgement");
  workspace.pendingEdits(doc).register(held.tracker);
  const saving = workspace.saveAll();
  await Promise.resolve();
  equal(titleOf(host.bytesOf(PATH)!), titleOf(exampleMain(9)), "nothing is written while an edit is still held");
  held.release();
  const results = await saving;
  deepEqual(results.map((entry) => [entry.document, entry.result.ok]), [[PATH, true]]);
  equal(titleOf(host.bytesOf(PATH)!), "Second, queued behind an acknowledgement");
  equal(doc.getSnapshot().dirty, false);
});

test("Save All writes a document whose only edit is still held", HELD, async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: host });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const held = queuedTitleEdit(opened.document as never, "Only edit");
  workspace.pendingEdits(opened.document).register(held.tracker);
  equal(opened.document.getSnapshot().dirty, false, "the document looks clean until the edit reaches it");
  const saving = workspace.saveAll();
  held.release();
  deepEqual((await saving).map((entry) => entry.result.ok), [true]);
  equal(titleOf(host.bytesOf(PATH)!), "Only edit");
});

test("closing a view waits for its held edit, then asks about it and saves it (#2613)", HELD, async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: host });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const doc = opened.document;
  const lease = workspace.attachView(doc);
  const held = queuedTitleEdit(doc as never, "Held at close");
  workspace.pendingEdits(doc).register(held.tracker);
  host.answerQuestions("save");
  const closing = lease.close();
  await Promise.resolve();
  equal(host.questions.length, 0, "the document is not judged clean or dirty before the held edit reaches it");
  held.release();
  deepEqual(await closing, { closed: true });
  equal(host.questions.length, 1, "the user was asked, because the held edit made the document dirty");
  equal(titleOf(host.bytesOf(PATH)!), "Held at close");
  lease.dispose();
});

test("revert waits for a held edit and discards it with the rest (#2613)", HELD, async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original }, capabilities: [] });
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: host });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const doc = opened.document;
  ok(doc.apply({ type: "set-game-title", title: "Applied" }).ok);
  const held = queuedTitleEdit(doc as never, "Held");
  workspace.pendingEdits(doc).register(held.tracker);
  host.answerQuestions("revert");
  const reverting = workspace.revert(doc);
  held.release();
  ok((await reverting).ok);
  equal(titleOfDocument(doc), titleOf(original));
  equal(doc.getSnapshot().dirty, false, "the held edit did not land after the revert");
});

/** A view holding text its document does not (a field being typed in): it refuses an explicit save of it, and only that. */
function draftView(initially: boolean) {
  const state = { holds: initially, heard: [] as string[] };
  const work: PendingEditWork = {
    busy: () => false,
    idle: async (reason) => { state.heard.push(reason ?? "none"); },
    holdsDraft: () => state.holds,
    refusal: (reason) => state.holds && (reason === "explicit" || reason === "guard") ? "A field still holds text this file cannot store." : null,
  };
  return { state, work };
}

async function draftWorkspace() {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: host });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  return { host, workspace, doc: opened.document };
}

test("closing a document that only holds a field's text asks first, so Don't Save is an answer and Save is refused with the reason (#3385)", HELD, async () => {
  const { host, workspace, doc } = await draftWorkspace();
  const { work } = draftView(true);
  workspace.pendingEdits(doc).register(work);
  equal(doc.getSnapshot().dirty, false, "the document itself is clean");
  const lease = workspace.attachView(doc);
  host.answerQuestions("save");
  const refused = await lease.close();
  ok(!refused.closed);
  equal(refused.closed === false ? refused.reason : "", "save-failed");
  equal(host.questions.length, 1, "closing asked about the text");
  deepEqual(host.bytesOf(PATH), exampleMain(9), "nothing was written");
  host.answerQuestions("discard");
  deepEqual(await lease.close(), { closed: true }, "Don't Save closes without a save");
  lease.dispose();
});

test("reverting a document that only holds a field's text asks first, and Cancel keeps the text (#3385)", HELD, async () => {
  const { host, workspace, doc } = await draftWorkspace();
  const { state, work } = draftView(true);
  workspace.pendingEdits(doc).register(work);
  host.answerQuestions("cancel");
  const cancelled = await workspace.revert(doc);
  ok(!cancelled.ok);
  equal(host.questions.length, 1, "the author was asked before anything was discarded");
  ok(!state.heard.includes("revert"), "a cancelled revert never tells the view to drop its text");
  host.answerQuestions("revert");
  ok((await workspace.revert(doc)).ok);
  ok(state.heard.includes("revert"), "a confirmed revert drops it");
});

test("Save All settles each document just before its own write, so text typed into a later one during an earlier write is not saved around (#3385)", HELD, async () => {
  const second = "Main/second.gam";
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9), [second]: exampleMain(9) }, capabilities: [] });
  const typed = draftView(false);
  const fs = {
    ...host.fs,
    async writeProject(projectId: string, path: string, bytes: Uint8Array) {
      // The author types an invalid value into the second document while the first one is being written.
      if (path === PATH) typed.state.holds = true;
      return host.fs.writeProject(projectId, path, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: { fs, dialogs: host.dialogs, capabilities: host.capabilities } });
  const first = await workspace.open(PATH);
  const other = await workspace.open(second);
  ok(first.ok && other.ok);
  workspace.pendingEdits(other.document).register(typed.work);
  ok(first.document.apply({ type: "set-game-title", title: "First" }).ok);
  const results = await workspace.saveAll();
  deepEqual(results.map((entry) => [entry.document, entry.result.ok]), [[PATH, true], [second, false]], "the second is refused with its reason, not skipped as clean");
  deepEqual(host.bytesOf(second), exampleMain(9), "and nothing was written for it");
});

test("Save As keeps the source open when text is typed into a field while the copy is written (#3385)", HELD, async () => {
  const typed = draftView(false);
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  const fs = {
    ...host.fs,
    async writeProject(projectId: string, path: string, bytes: Uint8Array) {
      // The author types into the source's field while the destination is being written: the model's revision is unchanged.
      if (path === "Main/copy.gam") typed.state.holds = true;
      return host.fs.writeProject(projectId, path, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: { fs, dialogs: host.dialogs, capabilities: host.capabilities } });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  workspace.pendingEdits(opened.document).register(typed.work);
  ok(opened.document.apply({ type: "set-game-title", title: "Copied" }).ok);
  host.answerSavePaths("Main/copy.gam");
  const result = await workspace.saveAs(opened.document);
  ok(!result.ok, "the copy does not replace a source that holds text the copy lacks");
  equal(result.reason, "failed");
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Copied", "the copy was written");
  deepEqual(workspace.documents(), [opened.document], "and the source stays the open document");
});

test("Save As compares the source's revision after its final look at typed text, so an edit handed over by that look keeps the source open (#3385)", HELD, async () => {
  const { host, workspace, doc } = await draftWorkspace();
  // The view had accepted an edit while the copy was written; the final settlement hands it to the document.
  const work: PendingEditWork = {
    busy: () => false,
    idle: async (reason) => { if (reason === "guard") ok(doc.apply({ type: "set-game-title", title: "Handed over late" }).ok); },
    holdsDraft: () => false,
  };
  workspace.pendingEdits(doc).register(work);
  ok(doc.apply({ type: "set-game-title", title: "Copied" }).ok);
  host.answerSavePaths("Main/copy.gam");
  const result = await workspace.saveAs(doc);
  ok(!result.ok, "the copy lacks the late edit, so it does not replace the source");
  equal(result.reason, "failed");
  equal(titleOf(host.bytesOf("Main/copy.gam")!), "Copied");
  deepEqual(workspace.documents(), [doc]);
});

test("closing after Save keeps the document open when text was typed into a field while the file was being written (#3385)", HELD, async () => {
  const typed = draftView(false);
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  const fs = {
    ...host.fs,
    async writeProject(projectId: string, path: string, bytes: Uint8Array) {
      if (path === PATH) typed.state.holds = true;
      return host.fs.writeProject(projectId, path, bytes);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: { fs, dialogs: host.dialogs, capabilities: host.capabilities } });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  workspace.pendingEdits(opened.document).register(typed.work);
  const lease = workspace.attachView(opened.document);
  ok(opened.document.apply({ type: "set-game-title", title: "Saved on close" }).ok);
  host.answerQuestions("save");
  deepEqual(await lease.close(), { closed: false, reason: "cancelled" }, "the text typed during the write is not dropped by the close");
  equal(titleOf(host.bytesOf(PATH)!), "Saved on close", "the edit itself was saved");
  deepEqual(workspace.documents(), [opened.document]);
  lease.dispose();
});

test("a settlement still busy after every round is an incomplete hand-off, and a view's held text is a different kind (#3385)", HELD, async () => {
  const pending = createPendingEdits();
  const stuck: PendingEditWork = { busy: () => true, idle: async () => undefined };
  const off = pending.register(stuck);
  const incomplete = await pending.settle("guard");
  ok(!incomplete.ok);
  equal(incomplete.kind, "incomplete");
  off();
  const held = draftView(true);
  pending.register(held.work);
  const refused = await pending.settle("guard");
  ok(!refused.ok);
  equal(refused.kind, "held");
});

test("Save As to the same path settles again after the lookup, so text typed while the destination was chosen refuses the copy (#3385)", HELD, async () => {
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9) }, capabilities: [] });
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: host });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  // The field is clean at the settlement that starts Save As; the author types into it while the destination is chosen, so
  // only a second look right before the write can see the text.
  let settlements = 0;
  workspace.pendingEdits(opened.document).register({
    busy: () => false,
    idle: async () => undefined,
    holdsDraft: () => true,
    refusal: (reason) => {
      if (reason !== "explicit") return null;
      settlements += 1;
      return settlements > 1 ? "a field still holds text this file cannot store" : null;
    },
  });
  ok(opened.document.apply({ type: "set-game-title", title: "Edited" }).ok);
  host.answerSavePaths(PATH);
  const result = await workspace.saveAs(opened.document);
  ok(!result.ok, "the same-path save is refused with the reason instead of being written around");
  equal(result.reason, "failed");
  equal(titleOf(host.bytesOf(PATH)!), titleOf(exampleMain(9)), "nothing was written");
  equal(opened.document.getSnapshot().dirty, true);
});

test("Save As refuses a draft entered during replace confirmation before touching an existing copy", HELD, async () => {
  const target = "Main/copy.gam";
  const original = withTitle(exampleMain(9), "Existing destination");
  const host = createMemoryPlatformServices({ files: { [PATH]: exampleMain(9), [target]: original } });
  const typed = draftView(false);
  const workspace = createDocumentWorkspace({
    projectId: identity.projectId,
    services: { ...host, dialogs: { ...host.dialogs, ask: async (question) => {
      const answer = await host.dialogs.ask(question);
      if (answer === "replace") typed.state.holds = true;
      return answer;
    } } },
  });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const doc = opened.document;
  workspace.pendingEdits(doc).register(typed.work);
  ok(doc.apply({ type: "set-game-title", title: "Edited" }).ok);
  host.answerSavePaths(target);
  host.answerQuestions("replace");
  const result = await workspace.saveAs(doc);
  ok(!result.ok && result.reason === "failed");
  equal(host.questions.length, 1);
  deepEqual(host.bytesOf(target), original, "the confirmed destination still has its original bytes");
  deepEqual(workspace.documents(), [doc]);
});
test("History restore rechecks a real native pixel accepted while keeping the metadata version", HELD, async () => {
  const original = ART_SOURCE.slice();
  const host = createMemoryPlatformServices({ files: { [ART_PATH]: original } });
  const heldWrite = deferred();
  const started = deferred();
  let holdWrite = false;
  const historyFs = {
    ...host.fs,
    write: async (path: string, bytes: Uint8Array) => {
      if (holdWrite) {
        holdWrite = false;
        started.resolve();
        await heldWrite.promise;
      }
      return host.fs.write(path, bytes);
    },
  };
  const workspace = createDocumentWorkspace({
    projectId: identity.projectId,
    services: host,
    historyStorage: { fs: historyFs, description: "held native artwork history test" },
  });
  const opened = await workspace.open(ART_PATH);
  ok(opened.ok);
  if (opened.document.kind !== "artwork-source") throw new Error("The native artwork fixture opened as another kind.");
  const document = opened.document as ArtworkSourceDocument;
  const saved = await workspace.history.recordSave(ART_PATH, original, "manual");
  ok(saved.outcome !== "uncovered");
  ok(document.apply({ type: "set-artwork-source-property", collection: "layers", recordId: "ink", property: "name", value: "Edited ink" }).ok);
  host.answerQuestions("restore");
  holdWrite = true;
  const restoring = workspace.restoreHistoryEntry(saved.entry.id);
  await started.promise;
  const pixel = await acceptNativePixel(document, host.fs);
  const refusal = document.getSnapshot().pixelSaveBlocked;
  ok(refusal !== null);
  heldWrite.resolve();

  const result = await restoring;
  equal(result.files[0]?.path, ART_PATH);
  equal(result.files[0]?.result, "failed");
  ok(result.files[0]?.message?.includes(refusal));
  deepEqual(host.bytesOf(ART_PATH), original, "the saved history target never replaced the native artwork file");
  deepEqual(await sampleNativePixel(pixel.authoring, document), [17, 34, 51, 255]);
  ok(document.undo(pixel.editId).ok);
  equal(document.getSnapshot().pixelSaveBlocked, null);
  equal(document.getSnapshot().dirty, true, "the unsaved manifest edit remains after pixel Undo");
  ok(document.getSnapshot().sourceText.includes('name: "Edited ink"'));
  deepEqual(await sampleNativePixel(pixel.authoring, document), [0, 0, 0, 0]);
  deepEqual(host.bytesOf(ART_PATH), original, "refusal and Undo both preserve the prior disk bytes");
  pixel.authoring.dispose();
});

test("workspace Save As and Save All refuse a real native pixel revision", async () => {
  const original = ART_SOURCE.slice();
  const host = createMemoryPlatformServices({ files: { [ART_PATH]: original } });
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: host });
  const opened = await workspace.open(ART_PATH);
  ok(opened.ok);
  if (opened.document.kind !== "artwork-source") throw new Error("The native artwork fixture opened as another kind.");
  const document = opened.document as ArtworkSourceDocument;
  const pixel = await acceptNativePixel(document, host.fs);
  const refusal = document.getSnapshot().pixelSaveBlocked;
  ok(refusal !== null);

  const saveAs = await workspace.saveAs(document);
  ok(!saveAs.ok);
  equal(saveAs.reason, "failed");
  if (!saveAs.ok && saveAs.reason === "failed") ok(saveAs.failure.message.includes(refusal));
  const savedAll = await workspace.saveAll();
  equal(savedAll[0]?.result.ok, false);
  deepEqual(host.bytesOf(ART_PATH), original);
  equal(host.bytesOf("Art/copy.tkrart"), undefined);
  equal(document.getSnapshot().pixelSaveBlocked, refusal);
  equal(document.getSnapshot().dirty, true);
  deepEqual(await sampleNativePixel(pixel.authoring, document), [17, 34, 51, 255]);
  pixel.authoring.dispose();
});

test("native pixel revisions require explicit Revert confirmation and survive Cancel", async () => {
  const original = ART_SOURCE.slice();
  const host = createMemoryPlatformServices({ files: { [ART_PATH]: original } });
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: host });
  const opened = await workspace.open(ART_PATH);
  ok(opened.ok);
  if (opened.document.kind !== "artwork-source") throw new Error("The native artwork fixture opened as another kind.");
  const document = opened.document as ArtworkSourceDocument;
  const pixel = await acceptNativePixel(document, host.fs);
  host.answerQuestions("cancel");

  const cancelled = await workspace.revert(document);
  ok(!cancelled.ok);
  equal(cancelled.reason, "cancelled");
  equal(document.getSnapshot().pixelSaveBlocked !== null, true);
  deepEqual(await sampleNativePixel(pixel.authoring, document), [17, 34, 51, 255]);
  deepEqual(host.bytesOf(ART_PATH), original);

  host.answerQuestions("revert");
  ok((await workspace.revert(document)).ok);
  equal(document.getSnapshot().pixelSaveBlocked, null);
  deepEqual(await sampleNativePixel(pixel.authoring, document), [0, 0, 0, 0]);
  deepEqual(host.bytesOf(ART_PATH), original);
  pixel.authoring.dispose();
});
test("checkpoint restore rechecks a real native pixel accepted during its final document-write gate", HELD, async () => {
  const original = ART_SOURCE.slice();
  const host = createMemoryPlatformServices({ files: { [ART_PATH]: original } });
  let writingProgressPersisted = false;
  let writeGateHeld = false;
  const writeGateStarted = deferred();
  const releaseWriteGate = deferred();
  const historyFs = {
    ...host.fs,
    write: async (path: string, bytes: Uint8Array) => {
      const written = await host.fs.write(path, bytes);
      if (path.includes("/progress/")) {
        const record = JSON.parse(new TextDecoder().decode(bytes)) as { readonly recordType?: string; readonly file?: { readonly status?: string } };
        if (record.recordType === "file-progress" && record.file?.status === "writing") writingProgressPersisted = true;
      }
      return written;
    },
  };
  const workspace = createDocumentWorkspace({
    projectId: identity.projectId,
    services: host,
    historyStorage: { fs: historyFs, description: "held native checkpoint final-write test" },
    settleOpenDocument: async () => {
      if (writingProgressPersisted && !writeGateHeld) {
        writeGateHeld = true;
        writeGateStarted.resolve();
        await releaseWriteGate.promise;
      }
      return true;
    },
  });
  const opened = await workspace.open(ART_PATH);
  ok(opened.ok);
  if (opened.document.kind !== "artwork-source") throw new Error("The native artwork fixture opened as another kind.");
  const document = opened.document as ArtworkSourceDocument;
  const checkpoint = await workspace.createNamedCheckpoint("Before native pixel checkpoint test");
  ok(checkpoint.files.some((file) => file.path === ART_PATH));
  ok(document.apply({ type: "set-artwork-source-property", collection: "layers", recordId: "ink", property: "name", value: "Checkpoint edit" }).ok);
  host.answerQuestions("restore");

  const restoring = workspace.restoreHistoryGroup(checkpoint.id);
  await writeGateStarted.promise;
  equal(writingProgressPersisted, true, "the final document-write gate follows durable checkpoint writing progress");
  const pixel = await acceptNativePixel(document, host.fs);
  const refusal = document.getSnapshot().pixelSaveBlocked;
  ok(refusal !== null);
  releaseWriteGate.resolve();

  const report = await restoring;
  equal(report.files[0]?.path, ART_PATH);
  equal(report.files[0]?.result, "failed");
  ok(report.files[0]?.message?.includes(refusal));
  deepEqual(host.bytesOf(ART_PATH), original, "the checkpoint group did not replace the native source on disk");
  deepEqual(await sampleNativePixel(pixel.authoring, document), [17, 34, 51, 255]);
  ok(document.undo(pixel.editId).ok);
  equal(document.getSnapshot().pixelSaveBlocked, null);
  equal(document.getSnapshot().dirty, true);
  ok(document.getSnapshot().sourceText.includes('name: "Checkpoint edit"'));
  deepEqual(await sampleNativePixel(pixel.authoring, document), [0, 0, 0, 0]);
  deepEqual(host.bytesOf(ART_PATH), original);
  pixel.authoring.dispose();
});

test("revert does not discard a field draft typed while the backing-file read is pending (#5491)", HELD, async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original }, capabilities: [] });
  let releaseRead!: () => void;
  let readStarted!: () => void;
  const readPending = new Promise<void>((resolve) => { readStarted = resolve; });
  let delayNextRead = false;
  const fs = {
    ...host.fs,
    async readProject(projectId: string, path: string) {
      if (delayNextRead && path === PATH) {
        delayNextRead = false;
        readStarted();
        await new Promise<void>((resolve) => { releaseRead = resolve; });
      }
      return host.fs.readProject(projectId, path);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: { ...host, fs } });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const doc = opened.document;
  const { state, work } = draftView(false);
  workspace.pendingEdits(doc).register(work);

  delayNextRead = true;
  const reverting = workspace.revert(doc);
  await readPending;
  // User types an invalid draft (e.g. "-1") while Revert's backing-file read is still in flight.
  state.holds = true;
  releaseRead();

  const outcome = await reverting;
  ok(!outcome.ok, "revert must not silently succeed while discarding a newer field draft");
  equal(outcome.reason, "failed");
  ok(!state.heard.includes("revert"), "newer field draft typed during revert read must not be cleared");
  equal(state.holds, true);
});

test("revert does not discard a newer draft revision typed over an older draft while the backing-file read is pending (#5491)", HELD, async () => {
  const original = exampleMain(9);
  const host = createMemoryPlatformServices({ files: { [PATH]: original }, capabilities: [] });
  let releaseRead!: () => void;
  let readStarted!: () => void;
  const readPending = new Promise<void>((resolve) => { readStarted = resolve; });
  let delayNextRead = false;
  const fs = {
    ...host.fs,
    async readProject(projectId: string, path: string) {
      if (delayNextRead && path === PATH) {
        delayNextRead = false;
        readStarted();
        await new Promise<void>((resolve) => { releaseRead = resolve; });
      }
      return host.fs.readProject(projectId, path);
    },
  };
  const workspace = createDocumentWorkspace({ projectId: identity.projectId, services: { ...host, fs } });
  const opened = await workspace.open(PATH);
  ok(opened.ok);
  const doc = opened.document;
  let revision = 1;
  const heard: string[] = [];
  const work: PendingEditWork = {
    busy: () => false,
    idle: async (reason) => { heard.push(reason ?? "none"); },
    holdsDraft: () => true,
    draftRevision: () => revision,
  };
  workspace.pendingEdits(doc).register(work);
  host.answerQuestions("revert");

  delayNextRead = true;
  const reverting = workspace.revert(doc);
  await readPending;
  // User replaces the old draft with newer text while the backing-file read is pending.
  revision += 1;
  releaseRead();

  const outcome = await reverting;
  ok(!outcome.ok, "revert must not silently discard a newer draft revision");
  equal(outcome.reason, "failed");
  ok(!heard.includes("revert"), "newer draft revision must not be cleared");
});
