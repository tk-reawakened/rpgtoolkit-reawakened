import { createHash } from "node:crypto";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { readTileset, tilesetDetail, utf8Decode, utf8Encode, writeTileset } from "@tk-reawakened/core";
import { readTileset as readNativeTileset } from "@tk-reawakened/native-data";
import { platformError } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createDocumentWorkspace } from "../src/workspace.ts";
import { createTilesetCurationSession } from "../src/tileset-curation.ts";
import type { CurationRequest, CurationSnapshot } from "../src/tileset-curation-port.ts";
import type { CurationExternalDocument } from "../src/tileset-curation-project.ts";
import { exampleMain } from "./fixtures.ts";

const MAIN = "Main/example.gam";
const A = "Tiles/a.tst";
const B = "Tiles/b.tst";
const PROJECT = "memory-project";
function sheet(colors: readonly number[], residue = Uint8Array.of(0, 91, 0)): Uint8Array {
  const detail = tilesetDetail(1)!;
  const result = writeTileset({ version: 20, detail, residue, tiles: colors.map((color) => {
    const pixels = new Uint8Array(32 * 32 * 3);
    for (let index = 0; index < pixels.length; index += 3) pixels.set([color, 40, 60], index);
    pixels.set([color, 99, 77], (2 * 32 + 1) * 3);
    return { pixels };
  }) });
  ok(result.ok); return result.value;
}
function fixture(extra: Record<string, Uint8Array> = {}) {
  const host = createMemoryPlatformServices({ files: { [MAIN]: exampleMain(9), [A]: sheet([10, 20, 30]), [B]: sheet([70, 80]), ...extra } });
  let failPath: string | null = null;
  let failedBytes: Uint8Array | null = null;
  let failProtection = false;
  let onProtectionWritten: (() => void) | null = null;
  let onAuthoredWrite: ((path: string) => Promise<void>) | null = null;
  let failProgress = false;
  let externalDocuments: readonly CurationExternalDocument[] = [];
  let current = true;
  let mainPath = MAIN;
  let failOwnerOnce = false;
  const fileReads = new Map<string, number>();
  const fs = {
    ...host.fs,
    read: async (path: string) => {
      fileReads.set(path, (fileReads.get(path) ?? 0) + 1);
      return host.fs.read(path);
    },
    writeProject: async (project: string, path: string, bytes: Uint8Array) => {
      if (failProgress && path.startsWith(".tkr-history/progress/")) return platformError("io-error", "Checkpoint progress write refused");
      if (path === ".tkr-history/curation-protection.json") {
        if (failProtection) return platformError("io-error", "Checkpoint protection write refused");
        const result = await host.fs.writeProject(project, path, bytes);
        if (result.ok) onProtectionWritten?.();
        return result;
      }
      if (path !== failPath) {
        const result = await host.fs.writeProject(project, path, bytes);
        if (!path.startsWith(".") && result.ok) await onAuthoredWrite?.(path);
        return result;
      }
      if (failedBytes !== null) host.seed(path, failedBytes);
      return platformError("io-error", "Authored target write refused");
    },
  };
  const workspace = createDocumentWorkspace({
    projectId: PROJECT, services: { ...host, fs },
    historyStorage: { fs: { ...fs, write: (path, bytes) => fs.writeProject(PROJECT, path, bytes) }, description: "Authored project-backed curation history" },
  });
  const makePort = () => createTilesetCurationSession({ fs, projectId: PROJECT, workspace, owner: { mainPath: MAIN, projectFolder: "" }, resolveOwner: async () => {
    if (failOwnerOnce) { failOwnerOnce = false; return null; }
    return { mainPath, layout: { projectFolder: "" } };
  }, isCurrent: () => current, externalDocuments: () => externalDocuments });
  const port = makePort();
  const send = async (request: CurationRequest): Promise<CurationSnapshot> => {
    const result = await port.dispatch(request);
    ok(result.ok, result.ok ? "" : result.error.message); return result.value;
  };
  const confirm = (review: NonNullable<CurationSnapshot["review"]>) => send({ action: "confirm", reviewId: review.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  const groups = async () => { const result = await workspace.checkpoints.list(); ok(result.ok); return result.value.filter((entry) => "schema" in entry); };
  return {
    host, fs, workspace, port, newPort: makePort, send, confirm, groups, readCount: (path: string) => fileReads.get(path) ?? 0,
    refuse: (path: string | null, partial: Uint8Array | null = null) => { failPath = path; failedBytes = partial; },
    refuseProgress: (value: boolean) => { failProgress = value; },
    refuseProtection: (value: boolean) => { failProtection = value; },
    afterProtection: (callback: () => void) => { onProtectionWritten = callback; },
    afterAuthoredWrite: (callback: (path: string) => Promise<void>) => { onAuthoredWrite = callback; },
    setExternal: (documents: readonly CurationExternalDocument[]) => { externalDocuments = documents; },
    failNextOwnerResolution: () => { failOwnerOnce = true; },
    close: () => { current = false; }, moveOwner: () => { mainPath = "Main/other.gam"; },
  };
}
test("accepted buffer discard refuses unrelated staged work and preserves its Undo and pending receipt", async () => {
  const f = fixture(); const opened = await f.workspace.open(A); ok(opened.ok);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuse(A);
  await f.confirm((await f.send({ action: "review" })).review!);
  const pending = f.workspace.curationPending(A); ok(pending !== null);

  const other = f.newPort();
  const openedB = await other.dispatch({ action: "open", path: B }); ok(openedB.ok);
  const editedB = await other.dispatch({ action: "operate", operation: { kind: "move", position: 2 } }); ok(editedB.ok);
  const refused = await other.dispatch({ action: "discard-accepted", path: A }); ok(!refused.ok);
  match(refused.error.message, /later staged changes/);
  const stillStaged = await other.dispatch({ action: "display", columns: 8 }); ok(stillStaged.ok);
  equal(stillStaged.value.staged, true);
  equal(stillStaged.value.canUndo, true);
  deepEqual(stillStaged.value.acceptedUnsaved, [A]);
  equal(f.workspace.curationPending(A)?.acceptedEditId, pending.acceptedEditId);
  const undone = await other.dispatch({ action: "undo" }); ok(undone.ok);
  deepEqual(undone.value.left!.rows.map((row) => row.picture!.rgba[0]), [70, 80]);
  const refusedRedo = await other.dispatch({ action: "discard-accepted", path: A });
  ok(!refusedRedo.ok); match(refusedRedo.error.message, /later staged changes/);
  const redoRetained = await other.dispatch({ action: "display", columns: 8 }); ok(redoRetained.ok);
  equal(redoRetained.value.canRedo, true);
  equal(f.workspace.curationPending(A)?.acceptedEditId, pending.acceptedEditId);
  equal(opened.document.getSnapshot().dirty, true);
});
test("accepted discard protects same-path Undo/Redo and insertion previews from a reopened session", async () => {
  const isoPath = "Tiles/preview.iso";
  const detail = tilesetDetail(150)!;
  const pixels = new Uint8Array(detail.size * detail.size * detail.bytesPerPixel);
  const iso = writeTileset({ version: 30, detail, tiles: [{ pixels }], residue: new Uint8Array() });
  ok(iso.ok);
  const f = fixture({ [isoPath]: iso.value }); await f.workspace.open(A);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuse(A);
  await f.confirm((await f.send({ action: "review" })).review!);
  const pending = f.workspace.curationPending(A); ok(pending !== null);

  await f.send({ action: "cancel" });
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "blank" } });
  const undone = await f.send({ action: "undo" });
  equal(undone.staged, false);
  equal(undone.canRedo, true);
  const refusedRedo = await f.port.dispatch({ action: "discard-accepted", path: A });
  ok(!refusedRedo.ok); match(refusedRedo.error.message, /later staged changes/);
  const remains = await f.send({ action: "display", columns: 8 });
  equal(remains.canRedo, true);
  equal(f.workspace.curationPending(A)?.acceptedEditId, pending.acceptedEditId);

  const preview = f.newPort();
  ok((await preview.dispatch({ action: "open", path: isoPath })).ok);
  ok((await preview.dispatch({ action: "choose", pane: "right", path: B, discardDraft: false })).ok);
  ok((await preview.dispatch({ action: "select", pane: "right", index: 1 })).ok);
  ok((await preview.dispatch({ action: "select", pane: "left", index: 1 })).ok);
  const insertion = await preview.dispatch({ action: "operate", operation: { kind: "insert", position: 2, newTilePath: null } });
  ok(insertion.ok); ok(insertion.value.insertionPreview !== null);
  const refusedPreview = await preview.dispatch({ action: "discard-accepted", path: A });
  ok(!refusedPreview.ok); match(refusedPreview.error.message, /Insert or cancel the decoded preview/);
  const acceptedPreview = await preview.dispatch({ action: "accept-insertion" });
  ok(acceptedPreview.ok); equal(acceptedPreview.value.staged, true);
  equal(f.workspace.curationPending(A)?.acceptedEditId, pending.acceptedEditId);
});

test("a failed multi-file publication permits discard of its own accepted member", async () => {
  const f = fixture(); await f.workspace.open(A); await f.workspace.open(B);
  await f.send({ action: "open", path: A });
  await f.send({ action: "choose", pane: "right", path: B, discardDraft: false });
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  await f.send({ action: "select", pane: "right", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  f.refuse(B);
  const failed = await f.confirm((await f.send({ action: "review" })).review!);
  equal(failed.needsRecovery, true);
  const pending = f.workspace.curationPending(B); ok(pending !== null);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 30, 10]);
  deepEqual(reds(f.host.bytesOf(B)!), [70, 80]);

  const discarded = await f.send({ action: "discard-accepted", path: B });
  equal(discarded.staged, false);
  equal(f.workspace.curationPending(B), null);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 30, 10]);
  deepEqual(reds(f.host.bytesOf(B)!), [70, 80]);
});
test("retrying a retained same-path publication replaces its discard authority", async () => {
  const f = fixture(); await f.workspace.open(A);
  await f.send({ action: "open", path: A });
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  f.refuse(A);
  const first = await f.confirm((await f.send({ action: "review" })).review!);
  equal(first.needsRecovery, true);
  const firstPending = f.workspace.curationPending(A); ok(firstPending !== null);

  const recovery = await f.send({ action: "recover", groupId: firstPending.groupId, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(recovery.review !== null);
  const retried = await f.confirm(recovery.review);
  equal(retried.needsRecovery, true);
  const retryPending = f.workspace.curationPending(A); ok(retryPending !== null);
  ok(retryPending.groupId !== firstPending.groupId);

  const discarded = await f.send({ action: "discard-accepted", path: A });
  equal(discarded.staged, false);
  equal(f.workspace.curationPending(A), null);
});

function reds(bytes: Uint8Array): readonly number[] { const read = readTileset(bytes); ok(read.ok); return read.value.tiles.map((tile) => tile.pixels[0]!); }

test("draft previews use row-major pixels, display columns are view-only, and cancel creates no history", async () => {
  const f = fixture(); const original = f.host.bytesOf(A)!;
  const opened = await f.send({ action: "open", path: A });
  const picture = opened.left!.rows[0]!.picture!;
  deepEqual(picture.rgba.slice((1 * 32 + 2) * 4, (1 * 32 + 2) * 4 + 4), [10, 99, 77, 255]);
  deepEqual(picture.rgba.slice((2 * 32 + 1) * 4, (2 * 32 + 1) * 4 + 4), [10, 40, 60, 255]);
  const displayed = await f.send({ action: "display", columns: 32 }); equal(displayed.columns, 32);
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  deepEqual(f.host.bytesOf(A), original); equal((await f.groups()).length, 0);
  const undone = await f.send({ action: "undo" }); equal(undone.staged, false);
  const redone = await f.send({ action: "redo" }); equal(redone.staged, true);
  const cancelled = await f.send({ action: "cancel" }); equal(cancelled.closed, true);
  deepEqual(f.host.bytesOf(A), original); equal((await f.groups()).length, 0);
});

test("same-file aliases and unconfirmed pane changes preserve the existing draft", async () => {
  const f = fixture(); await f.send({ action: "open", path: A });
  const alias = await f.port.dispatch({ action: "choose", pane: "right", path: "Tiles/A.TST", discardDraft: false });
  ok(!alias.ok); match(alias.error.message, /same file/);
  await f.send({ action: "choose", pane: "right", path: B, discardDraft: false });
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const refused = await f.port.dispatch({ action: "choose", pane: "right", path: null, discardDraft: false }); ok(!refused.ok);
  const discarded = await f.send({ action: "choose", pane: "right", path: null, discardDraft: true });
  equal(discarded.left?.path, A); equal(discarded.right, null); equal(discarded.staged, false);
  deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30]);
});

test("review requires index consent and saves the independently expected order and residue", async () => {
  const f = fixture(); await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const staged = await f.send({ action: "review" }); const review = staged.review!;
  equal(review.changedIndices, true); deepEqual(review.refusals, []);
  deepEqual(review.files[0]!.afterOrder.map((label) => label.split(" — ")[0]), ["Former tile 2 → slot 1", "Former tile 3 → slot 2", "Former tile 1 → slot 3"]);
  const refused = await f.port.dispatch({ action: "confirm", reviewId: review.id, acknowledgeIndices: false, acknowledgeFootprint: false, acknowledgeNonAtomic: false });
  ok(!refused.ok); equal((await f.groups()).length, 0);
  const saved = await f.confirm(review); equal(saved.published, true);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 30, 10]);
  const read = readTileset(f.host.bytesOf(A)!); ok(read.ok); deepEqual(read.value.residue, Uint8Array.of(0, 91, 0));
  deepEqual(reds(f.host.bytesOf(B)!), [70, 80]);
  const groups = await f.groups(); equal(groups.length, 1); equal(groups[0]!.schema, 4); equal(groups[0]!.files[0]!.status, "written");
});

test("the selected donor index is inserted without modifying the donor", async () => {
  const f = fixture(); const donor = f.host.bytesOf(B)!;
  await f.send({ action: "open", path: A }); await f.send({ action: "choose", pane: "right", path: B, discardDraft: false });
  await f.send({ action: "select", pane: "right", index: 2 }); await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "insert", position: 2, newTilePath: null } });
  const review = (await f.send({ action: "review" })).review!;
  equal(review.files.find((file) => file.path === B)?.action, "unchanged");
  await f.confirm(review); deepEqual(reds(f.host.bytesOf(A)!), [10, 80, 20, 30]); deepEqual(f.host.bytesOf(B), donor);
});

test("legacy reviews follow actual draft identities through delete, move, identical donor copy and dedupe history", async () => {
  const f = fixture({ [A]: sheet([10, 20, 20]), [B]: sheet([20]) });
  const labels = async () => (await f.send({ action: "review" })).review!.files.find((file) => file.path === A)!.afterOrder.map((label) => label.split(" — ")[0]);
  await f.send({ action: "open", path: A });
  await f.send({ action: "choose", pane: "right", path: B, discardDraft: false });
  await f.send({ action: "select", pane: "left", index: 2 });
  await f.send({ action: "operate", operation: { kind: "delete" } });
  deepEqual(await labels(), ["Former tile 1 → slot 1", "Former tile 3 → slot 2"]);
  await f.send({ action: "operate", operation: { kind: "move", position: 1 } });
  deepEqual(await labels(), ["Former tile 3 → slot 1", "Former tile 1 → slot 2"]);
  await f.send({ action: "operate", operation: { kind: "insert", position: 1, newTilePath: null } });
  const copied = `Copy of ${B} · tile 1 → slot 1`;
  deepEqual(await labels(), [copied, "Former tile 3 → slot 2", "Former tile 1 → slot 3"]);
  await f.send({ action: "operate", operation: { kind: "dedupe" } });
  deepEqual(await labels(), [copied, "Former tile 1 → slot 2"], "dedupe must keep the inserted copy, not the byte-identical former tile");
  await f.send({ action: "undo" });
  deepEqual(await labels(), [copied, "Former tile 3 → slot 2", "Former tile 1 → slot 3"]);
  await f.send({ action: "redo" });
  deepEqual(await labels(), [copied, "Former tile 1 → slot 2"]);
  deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 20]);
});

test("cached session reopens both recovery and protected history and never infers historical identities from duplicate pixels", async () => {
  const before = sheet([10, 20, 20]);
  const f = fixture({ [A]: before });
  const named = await f.workspace.checkpoints.createNamedCheckpoint("Before curation", [{ path: A, bytes: null, expectedBefore: before }]);
  ok(named.ok);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  await f.confirm((await f.send({ action: "review" })).review!);
  const group = (await f.groups()).find((entry) => entry.schema === 4)!;
  equal((await f.send({ action: "cancel" })).closed, true);
  const inverse = await f.send({ action: "recover", groupId: group.id, mode: "inverse", repairPaths: [], adoptPaths: [] });
  equal(inverse.closed, false);
  deepEqual(inverse.review!.refusals, []);
  equal((await f.send({ action: "cancel" })).closed, true);
  const history = await f.send({ action: "history-review", source: { kind: "checkpoint", groupId: named.value.id, path: A } });
  equal(history.closed, false);
  deepEqual(history.review!.refusals, []);
  const labels = history.review!.files[0]!.afterOrder.map((label) => label.split(" — ")[0]);
  deepEqual(labels, [1, 2, 3].map((slot) => `Former tile identity ambiguous → slot ${slot}`));
  equal((await f.confirm(history.review!)).published, true);
  deepEqual(f.host.bytesOf(A), before);
});

test("insertion preview pages report final destination slots without changing the draft", async () => {
  const donors: Record<string, Uint8Array> = {};
  for (let number = 1; number <= 65; number += 1) {
    const path = `Tiles/import-${String(number).padStart(2, "0")}.gph`;
    donors[path] = utf8Encode(`RPGTLKIT TILE\n2\n0\n1\n1\n1024\n${number}\n`);
  }
  const f = fixture(donors);
  await f.send({ action: "open", path: A });
  const preview = await f.send({ action: "operate", operation: { kind: "import-gph", wildcard: "import-*.gph", position: 3 } });
  equal(preview.staged, false);
  equal(preview.left!.tileCount, 3);
  equal(preview.insertionPreview!.pageStart, 1);
  deepEqual(preview.insertionPreview!.rows.map((row) => row.index), Array.from({ length: 64 }, (_, index) => index + 3));
  const last = (await f.send({ action: "insertion-preview-page", start: 65 })).insertionPreview!;
  equal(last.pageStart, 65);
  deepEqual(last.rows.map((row) => [row.index, row.label, row.picture!.rgba[0]]), [[67, "Tiles/import-65.gph", 65]]);
  equal((await f.send({ action: "accept-insertion" })).left!.tileCount, 68);
  deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30]);
});

test("a clean open GPH donor appears once in the wildcard preview and insertion", async () => {
  const path = "Tiles/import-open.gph";
  const donor = utf8Encode("RPGTLKIT TILE\n2\n0\n1\n1\n1024\n45\n");
  const f = fixture({ [path]: donor });
  f.setExternal([{ path, text: utf8Decode(donor), version: 1, instance: {}, dirty: false, saving: false, readOnly: false }]);
  await f.send({ action: "open", path: A });
  const preview = await f.send({ action: "operate", operation: { kind: "import-gph", wildcard: "import-open.gph", position: 3 } });
  equal(preview.insertionPreview!.rows.length, 1);
  deepEqual(preview.insertionPreview!.rows.map((row) => row.label), [path]);
  const inserted = await f.send({ action: "accept-insertion" });
  equal(inserted.left!.tileCount, 4);
});

test("paging clears an off-page selection and prevents deleting the hidden tile", async () => {
  const original = sheet(Array.from({ length: 65 }, (_, index) => index + 1));
  const f = fixture({ [A]: original });
  await f.send({ action: "open", path: A });
  const page = await f.send({ action: "page", pane: "left", start: 65 });
  equal(page.left!.selected, null);
  deepEqual(page.left!.rows.map((row) => row.index), [65]);
  const refused = await f.port.dispatch({ action: "operate", operation: { kind: "delete" } });
  ok(!refused.ok); match(refused.error.message, /select a tile/i);
  await f.send({ action: "select", pane: "left", index: 65 });
  const deleted = await f.send({ action: "operate", operation: { kind: "delete" } });
  equal(deleted.left!.tileCount, 64);
  equal(deleted.left!.rows[0]!.picture!.rgba[0], 64);
  deepEqual(f.host.bytesOf(A), original);
});

test("edit then Undo invalidates a review despite identical bytes", async () => {
  const f = fixture(); const opened = await f.workspace.open(MAIN); ok(opened.ok);
  await f.send({ action: "open", path: A }); await f.send({ action: "operate", operation: { kind: "blank" } });
  const review = (await f.send({ action: "review" })).review!;
  ok(opened.document.apply({ type: "set-game-title", title: "temporary" }).ok); ok(opened.document.undo().ok);
  const result = await f.port.dispatch({ action: "confirm", reviewId: review.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(!result.ok); match(result.error.message, /changed/); equal((await f.groups()).length, 0); deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30]);
});

test("new consumers and an original-owner switch both refuse before checkpoint creation", async () => {
  for (const change of ["consumer", "case-rename", "owner", "close"] as const) {
    const f = fixture(); await f.send({ action: "open", path: A }); await f.send({ action: "operate", operation: { kind: "delete" } });
    const review = (await f.send({ action: "review" })).review!;
    if (change === "consumer") ok((await f.host.fs.writeProject(PROJECT, "Boards/new.brd", Uint8Array.of(1))).ok);
    else if (change === "case-rename") ok((await f.host.fs.rename(A, "Tiles/A.TST")).ok);
    else if (change === "owner") f.moveOwner(); else f.close();
    const result = await f.port.dispatch({ action: "confirm", reviewId: review.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
    ok(!result.ok, change); equal((await f.groups()).length, 0); deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30]);
  }
});

test("a case-only rename of the next target after the first write stops publication without writing the alias", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "choose", pane: "right", path: B, discardDraft: false });
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  await f.send({ action: "select", pane: "right", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  const review = (await f.send({ action: "review" })).review!;
  f.afterAuthoredWrite(async (path) => {
    if (path === A) ok((await f.host.fs.rename(B, "Tiles/B.TST")).ok);
  });
  const stopped = await f.confirm(review);
  equal(stopped.needsRecovery, true);
  equal(stopped.published, true);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 30, 10]);
  deepEqual(reds(f.host.bytesOf("Tiles/B.TST")!), [70, 80]);
  const receipt = (await f.groups())[0]!;
  const firstWrite = receipt.files.find((file) => file.path === A);
  equal(firstWrite?.status, "written");
  equal(firstWrite?.writeReceipt, true);
  ok(receipt.files.find((file) => file.path === B)?.status !== "written");
});

test("export may replace an unrelated GPH but cannot overwrite a wildcard donor", async () => {
  const source = fixture(); await source.send({ action: "open", path: A });
  await source.send({ action: "operate", operation: { kind: "export-gph", destination: "Tiles/input.gph" } });
  await source.confirm((await source.send({ action: "review" })).review!);
  const gph = source.host.bytesOf("Tiles/input.gph")!;
  const f = fixture({ "Tiles/input.gph": gph, "Tiles/unrelated.gph": gph });
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "import-gph", wildcard: "INPUT.GPH", position: 4 } });
  await f.send({ action: "accept-insertion" });
  const refused = await f.port.dispatch({ action: "operate", operation: { kind: "export-gph", destination: "Tiles/input.gph" } }); ok(!refused.ok); match(refused.error.message, /already an input/);
  await f.send({ action: "select", pane: "left", index: 2 });
  await f.send({ action: "operate", operation: { kind: "export-gph", destination: "Tiles/unrelated.gph" } });
  await f.confirm((await f.send({ action: "review" })).review!);
  deepEqual(f.host.bytesOf("Tiles/input.gph"), gph);
  ok(utf8Decode(f.host.bytesOf("Tiles/unrelated.gph")!).includes("RPGTLKIT TILE"));
  deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30, 10]);
});

test("failed accepted Save leaves an honest receipt and blocks ordinary Save until explicit safe discard", async () => {
  const f = fixture(); const opened = await f.workspace.open(A); ok(opened.ok);
  await f.send({ action: "open", path: A }); await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const review = (await f.send({ action: "review" })).review!; f.refuse(A);
  const failed = await f.confirm(review); equal(failed.published, false); deepEqual(failed.acceptedUnsaved, [A]);
  equal(failed.staged, true); equal(failed.needsRecovery, true); equal(failed.canUndo, false);
  equal(failed.left!.rows[0]!.picture!.rgba[0], 20);
  const groups = await f.groups(); equal(groups[0]!.files[0]!.status, "failed");
  deepEqual(reds(opened.document.serialize()), [20, 30, 10]); deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30]);
  f.refuse(null);
  const ordinary = await opened.document.save(); ok(!ordinary.ok); deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30]);
  await f.send({ action: "discard-accepted", path: A }); equal(f.workspace.curationPending(A), null);
  deepEqual(reds(opened.document.serialize()), [10, 20, 30]);
});

test("discarding an accepted buffer refreshes panes and clears discarded draft history", async () => {
  const f = fixture(); const opened = await f.workspace.open(A); ok(opened.ok);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuse(A);
  const accepted = await f.confirm((await f.send({ action: "review" })).review!);
  equal(accepted.acceptedUnsaved[0], A);
  deepEqual(reds(opened.document.serialize()), [20, 30, 10]);
  f.refuse(null);
  const discarded = await f.send({ action: "discard-accepted", path: A });
  deepEqual(reds(opened.document.serialize()), [10, 20, 30]);
  equal(discarded.left?.path, A, discarded.message ?? "Discard did not reopen the left pane.");
  deepEqual(discarded.left!.rows.map((row) => row.picture!.rgba[0]), [10, 20, 30]);
  equal(discarded.canUndo, false);
  equal(discarded.canRedo, false);
  equal(discarded.staged, false);
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  const undone = await f.send({ action: "undo" });
  deepEqual(undone.left!.rows.map((row) => row.picture!.rgba[0]), [10, 20, 30]);
  const redone = await f.send({ action: "redo" });
  deepEqual(redone.left!.rows.map((row) => row.picture!.rgba[0]), [20, 10, 30]);
  const saved = await f.confirm((await f.send({ action: "review" })).review!);
  equal(saved.published, true);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 10, 30]);
  equal((await f.send({ action: "operate", operation: { kind: "move", position: 2 } })).staged, true, "discard-accepted clears its lock so later editing remains available");
});

test("durable publication clears only the pane whose reopen fails", async () => {
  const f = fixture(); const opened = await f.workspace.open(B); ok(opened.ok);
  await f.workspace.open(A);
  await f.send({ action: "open", path: A });
  await f.send({ action: "choose", pane: "right", path: B, discardDraft: false });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  f.afterAuthoredWrite(async (path) => {
    if (path === B) ok(opened.document.apply({ type: "append-tileset-tile", size: 32, rgba: Array(32 * 32 * 4).fill(0) }).ok);
  });
  const result = await f.confirm((await f.send({ action: "review" })).review!);
  equal(result.published, true);
  match(result.message!, /^Curation saved\./);
  match(result.message!, /Could not refresh/);
  equal(result.left!.path, A);
  equal(result.right, null);
  equal(opened.document.getSnapshot().dirty, true);
  deepEqual(reds(f.host.bytesOf(B)!), [80, 70]);
  const usable = await f.send({ action: "choose", pane: "left", path: A, discardDraft: false });
  equal(usable.left!.path, A);
  const edited = await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  equal(edited.staged, true);
  const reviewed = await f.send({ action: "review" });
  deepEqual(reviewed.review!.files.map((file) => file.path), [A]);
  ok(!reviewed.review!.files.some((file) => file.path === B), "the stale failed-reopen pane must not be represented as a replacement");
});

test("a newly held draft after accepted discard still blocks curation review", async () => {
  const f = fixture(); const opened = await f.workspace.open(A); ok(opened.ok);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuse(A);
  await f.confirm((await f.send({ action: "review" })).review!);
  f.refuse(null);
  await f.send({ action: "discard-accepted", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  const release = f.workspace.pendingEdits(opened.document).register({
    busy: () => false, idle: async () => {}, holdsDraft: () => true,
  });
  const blocked = await f.port.dispatch({ action: "review" });
  ok(!blocked.ok);
  match(blocked.error.message, /changed|pending edits/i);
  release();
});

test("fresh capture refuses external authority at the eligibility boundary", async () => {
  const f = fixture();
  await f.workspace.open(A);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuse(A);
  await f.confirm((await f.send({ action: "review" })).review!);
  f.refuse(null);
  await f.send({ action: "discard-accepted", path: A });
  f.setExternal([{ path: A, text: utf8Decode(f.host.bytesOf(A)!), version: 1, instance: {}, dirty: true, saving: false, readOnly: false }]);
  const blocked = await f.port.dispatch({ action: "open", path: A });
  ok(!blocked.ok);
  match(blocked.error.message, /Close the host text editor/);
});

test("a fresh curator refuses an authoritative host text buffer before opening the tileset", async () => {
  const f = fixture();
  const before = f.host.bytesOf(A)!;
  f.setExternal([{ path: A, text: utf8Decode(before), version: 1, instance: {}, dirty: true, saving: false, readOnly: false }]);
  const blocked = await f.port.dispatch({ action: "open", path: A });
  ok(!blocked.ok);
  match(blocked.error.message, /Close the host text editor/);
  deepEqual(f.host.bytesOf(A), before);
  equal((await f.groups()).length, 0);
});

test("late generated-output claim after protection blocks an unreceipted target write", async () => {
  const f = fixture(); const before = f.host.bytesOf(A)!;
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const output = A;
  const hash = createHash("sha256").update(output.toLowerCase()).digest("hex");
  f.afterProtection(() => f.host.seed(`.tkr-history/scene-build/${hash}.PENDING`, utf8Encode("pending\\n")));
  const failed = await f.confirm((await f.send({ action: "review" })).review!);
  match(failed.message!, /unresolved generated-output claim/);
  equal(failed.needsRecovery, true);
  deepEqual(f.host.bytesOf(A), before);
  const group = (await f.groups())[0]!;
  const target = group.files.find((file) => file.path === A)!;
  equal(target.writeReceipt, false);
  equal(target.status, "failed");
});

test("failed progress persistence retains the draft and permits fresh reviewed recovery", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const review = (await f.send({ action: "review" })).review!;
  f.refuseProgress(true);
  const failed = await f.confirm(review);
  equal(failed.published, false); equal(failed.staged, true); equal(failed.needsRecovery, true);
  equal(failed.review, null); match(failed.message!, /checkpoint/i);
  deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30]);
  const source = (await f.groups())[0]!;
  f.refuseProgress(false);
  const fresh = await f.send({ action: "recover", groupId: source.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  equal((await f.confirm(fresh.review!)).published, true);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 30, 10]);
});

test("an unrelated remaining recovery cannot inherit another retained draft's discard authority", async () => {
  const unrelatedPath = "Tiles/unrelated.tst";
  const f = fixture({ [unrelatedPath]: sheet([40, 50, 60]) });
  await f.workspace.open(A);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuse(A);
  const firstFailure = await f.confirm((await f.send({ action: "review" })).review!);
  equal(firstFailure.needsRecovery, true);
  const pendingA = f.workspace.curationPending(A); ok(pendingA !== null);
  const groupA = (await f.groups()).find((group) => group.files.some((file) => file.path === A)); ok(groupA !== undefined);

  await f.workspace.open(unrelatedPath);
  const otherPort = f.newPort();
  ok((await otherPort.dispatch({ action: "open", path: unrelatedPath })).ok);
  ok((await otherPort.dispatch({ action: "operate", operation: { kind: "move", position: 3 } })).ok);
  f.refuse(unrelatedPath);
  const otherReview = await otherPort.dispatch({ action: "review" }); ok(otherReview.ok);
  const otherFailure = await otherPort.dispatch({ action: "confirm", reviewId: otherReview.value.review!.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(otherFailure.ok); equal(otherFailure.value.needsRecovery, true);
  const groupB = (await f.groups()).find((group) => group.id !== groupA.id && group.files.some((file) => file.path === unrelatedPath)); ok(groupB !== undefined);

  const recovery = await f.send({ action: "recover", groupId: groupB.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(recovery.review !== null); equal(recovery.review.refusals.length, 0);
  const failedRecovery = await f.confirm(recovery.review);
  equal(failedRecovery.needsRecovery, true);
  const pendingB = f.workspace.curationPending(unrelatedPath); ok(pendingB !== null);
  const refused = await f.port.dispatch({ action: "discard-accepted", path: unrelatedPath });
  if (refused.ok) throw new Error(`discard succeeded; A=${pendingA.groupId}, B=${pendingB.groupId}, recovery=${JSON.stringify(failedRecovery.recovery)}, published=${failedRecovery.published}`);
  match(refused.error.message, /later staged changes/);
  const retained = await f.send({ action: "display", columns: 8 });
  equal(retained.staged, true);
  equal(retained.left?.path, A);
  equal(f.workspace.curationPending(A)?.acceptedEditId, pendingA.acceptedEditId);
  equal(f.workspace.curationPending(unrelatedPath)?.acceptedEditId, pendingB.acceptedEditId);
});

test("manifest capture followed by protection failure immediately exposes retained draft and pending group", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const review = (await f.send({ action: "review" })).review!;
  f.refuseProtection(true);
  const failed = await f.confirm(review);
  const [group] = await f.groups();
  ok(group !== undefined);
  equal(failed.review, null);
  equal(failed.staged, true);
  equal(failed.needsRecovery, true);
  equal(failed.canUndo, false);
  match(failed.message!, /protection write refused/);
  deepEqual(failed.recovery.map((entry) => [entry.id, entry.files.map((file) => [file.path, file.status])]), [[group.id, [[A, "pending"]]]]);
  const stale = await f.port.dispatch({ action: "confirm", reviewId: review.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(!stale.ok);
  equal((await f.groups()).length, 1);
  deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30]);
  f.refuseProtection(false);
  const fresh = await f.send({ action: "recover", groupId: group.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  equal((await f.confirm(fresh.review!)).published, true);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 30, 10]);
});
test("related recovery lineage transfers discard provenance only after later target acceptance", async () => {
  const f = fixture();
  await f.workspace.open(A);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuse(A);
  const first = await f.confirm((await f.send({ action: "review" })).review!);
  equal(first.needsRecovery, true);
  const pending = f.workspace.curationPending(A); ok(pending !== null);

  const recovery = await f.send({ action: "recover", groupId: pending.groupId, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(recovery.review !== null);
  f.refuseProtection(true);
  const blocked = await f.confirm(recovery.review);
  equal(blocked.needsRecovery, true);
  match(blocked.message!, /protection write refused/);
  equal(f.workspace.curationPending(A)?.groupId, pending.groupId);
  const groups = await f.groups();
  equal(groups.length, 2);
  ok(groups.some((group) => group.id !== pending.groupId), "the failed G2 capture remains available for recovery");
  f.refuseProtection(false);
  const g2 = groups.find((group) => group.id !== pending.groupId);
  ok(g2 !== undefined);
  const retry = await f.send({ action: "recover", groupId: g2.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(retry.review !== null);
  const failedAgain = await f.confirm(retry.review);
  equal(failedAgain.needsRecovery, true);
  const retryPending = f.workspace.curationPending(A); ok(retryPending !== null);
  ok(retryPending.groupId !== pending.groupId, "G3 owns the newly accepted but unsaved buffer");

  const discarded = await f.send({ action: "discard-accepted", path: A });
  equal(discarded.staged, false);
  equal(f.workspace.curationPending(A), null);
});

test("retrying the original recovery card clears its lock and preserves disjoint Redo", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  equal((await f.send({ action: "undo" })).canRedo, true);

  const other = f.newPort();
  ok((await other.dispatch({ action: "open", path: B })).ok);
  ok((await other.dispatch({ action: "select", pane: "left", index: 1 })).ok);
  ok((await other.dispatch({ action: "operate", operation: { kind: "move", position: 2 } })).ok);
  f.refuse(B);
  const failedReview = await other.dispatch({ action: "review" }); ok(failedReview.ok);
  const failed = await other.dispatch({ action: "confirm", reviewId: failedReview.value.review!.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(failed.ok); equal(failed.value.needsRecovery, true);
  const group = (await f.groups()).find((entry) => entry.files.some((file) => file.path === B)); ok(group !== undefined);
  f.refuse(null);

  f.refuse(B);
  const recovery = await f.send({ action: "recover", groupId: group.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(recovery.review !== null);
  const failedRecovery = await f.confirm(recovery.review);
  equal(failedRecovery.needsRecovery, true);
  f.refuse(null);
  const retry = await f.send({ action: "recover", groupId: group.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(retry.review !== null);
  const recovered = await f.confirm(retry.review);
  equal(recovered.published, true);
  equal(recovered.needsRecovery, false, "successful retry resolves only its own recovery lock");
  equal(recovered.canRedo, true, "unrelated successful recovery must preserve A's Redo");
  const redone = await f.send({ action: "redo" });
  equal(redone.canRedo, false);
  deepEqual(redone.left!.rows.map((row) => row.picture!.rgba[0]), [20, 30, 10]);
});

test("retrying original recovery after a failed recovery preserves discard lineage", async () => {
  const f = fixture();
  await f.workspace.open(A);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuse(A);
  const first = await f.confirm((await f.send({ action: "review" })).review!);
  equal(first.needsRecovery, true);
  const g1 = (await f.groups())[0]!;

  const retry = async (groupId: string) => {
    const recovery = await f.send({ action: "recover", groupId, mode: "remaining", repairPaths: [], adoptPaths: [] });
    ok(recovery.review !== null);
    const result = await f.confirm(recovery.review);
    equal(result.needsRecovery, true);
    return result;
  };
  await retry(g1.id); // G2 fails while accepting the same retained draft.
  await retry(g1.id); // G1 is retried after G2 and accepts another pending revision.
  const discarded = await f.send({ action: "discard-accepted", path: A });
  equal(discarded.staged, false);
  equal(f.workspace.curationPending(A), null);
});

test("inverse recovery refreshes an overlapping pane before the next operation", async () => {
  const f = fixture();
  const originalOrder = reds(f.host.bytesOf(A)!);
  await f.send({ action: "open", path: A });
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const saved = await f.confirm((await f.send({ action: "review" })).review!);
  equal(saved.published, true);
  const group = (await f.groups())[0]!;
  const inverse = await f.send({ action: "recover", groupId: group.id, mode: "inverse", repairPaths: [], adoptPaths: [] });
  ok(inverse.review !== null);
  const restored = await f.confirm(inverse.review);
  equal(restored.published, true);
  deepEqual(reds(f.host.bytesOf(A)!), originalOrder);
  deepEqual(restored.left!.rows.map((row) => row.picture!.rgba[0]), originalOrder, "the pane must reopen from the exact persisted inverse result");
  const blanked = await f.send({ action: "operate", operation: { kind: "blank" } });
  deepEqual(blanked.left!.rows.map((row) => row.picture!.rgba[0]).filter((color) => color !== 0).sort((a = 0, b = 0) => a - b), [...originalOrder].sort((a, b) => a - b));
});

test("overlapping recovery refuses before writes when Redo contains the affected pane", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  equal((await f.confirm((await f.send({ action: "review" })).review!)).published, true);
  const group = (await f.groups())[0]!;
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  equal((await f.send({ action: "undo" })).canRedo, true);
  const before = f.host.bytesOf(A)!;
  const refused = await f.port.dispatch({ action: "recover", groupId: group.id, mode: "inverse", repairPaths: [], adoptPaths: [] });
  if (refused.ok) throw new Error("Overlapping recovery must refuse while Redo can restore a stale pane.");
  match(refused.error.message, /Recovery overlaps Undo or Redo history/);
  deepEqual(f.host.bytesOf(A), before);
  equal((await f.send({ action: "display", columns: 8 })).canRedo, true);
});

test("unrelated recovery retains the failed-draft lock", async () => {
  const f = fixture();
  await f.workspace.open(A);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuse(A);
  const failedA = await f.confirm((await f.send({ action: "review" })).review!);
  equal(failedA.needsRecovery, true);

  const other = f.newPort();
  ok((await other.dispatch({ action: "open", path: B })).ok);
  ok((await other.dispatch({ action: "operate", operation: { kind: "move", position: 2 } })).ok);
  f.refuse(B);
  const review = await other.dispatch({ action: "review" }); ok(review.ok);
  const failedB = await other.dispatch({ action: "confirm", reviewId: review.value.review!.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(failedB.ok);
  const group = (await f.groups()).find((entry) => entry.files.some((file) => file.path === B)); ok(group !== undefined);
  f.refuse(null);

  const recovery = await f.send({ action: "recover", groupId: group.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(recovery.review !== null);
  const recovered = await f.confirm(recovery.review);
  equal(recovered.published, true);
  equal(recovered.needsRecovery, true);
  const before = await f.send({ action: "display", columns: 8 });
  equal(before.staged, true);
  const blocked = await f.port.dispatch({ action: "operate", operation: { kind: "blank" } });
  ok(!blocked.ok);
  equal((await f.send({ action: "display", columns: 8 })).staged, true);
});

test("unrelated recovery refreshes a pane from external bytes before a later edit", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  const other = f.newPort();
  ok((await other.dispatch({ action: "open", path: B })).ok);
  ok((await other.dispatch({ action: "operate", operation: { kind: "move", position: 2 } })).ok);
  f.refuse(B);
  const review = await other.dispatch({ action: "review" }); ok(review.ok);
  const failed = await other.dispatch({ action: "confirm", reviewId: review.value.review!.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(failed.ok);
  const group = (await f.groups()).find((entry) => entry.files.some((file) => file.path === B)); ok(group !== undefined);

  const appended = sheet([10, 20, 30, 40]);
  f.host.seed(A, appended);
  f.refuse(null);
  const recovery = await f.send({ action: "recover", groupId: group.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(recovery.review !== null);
  const recovered = await f.confirm(recovery.review);
  equal(recovered.published, true);
  deepEqual(recovered.left!.rows.map((row) => row.picture!.rgba[0]), [10, 20, 30, 40]);
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  equal((await f.confirm((await f.send({ action: "review" })).review!)).published, true);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 10, 30, 40]);
});

test("unrelated recovery retains stale Redo until explicit discard and refreshes the pane", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  equal((await f.send({ action: "undo" })).canRedo, true);

  const other = f.newPort();
  ok((await other.dispatch({ action: "open", path: B })).ok);
  ok((await other.dispatch({ action: "operate", operation: { kind: "move", position: 2 } })).ok);
  f.refuse(B);
  const review = await other.dispatch({ action: "review" }); ok(review.ok);
  const failed = await other.dispatch({ action: "confirm", reviewId: review.value.review!.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(failed.ok);
  const group = (await f.groups()).find((entry) => entry.files.some((file) => file.path === B)); ok(group !== undefined);
  const beforeB = f.host.bytesOf(B)!;
  f.host.seed(A, sheet([10, 20, 30, 40]));
  f.refuse(null);

  const refused = await f.port.dispatch({ action: "recover", groupId: group.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  if (refused.ok) throw new Error("Recovery must not preserve Redo based on a stale A baseline.");
  match(refused.error.message, /Draft history was retained/);
  deepEqual(f.host.bytesOf(B), beforeB, "stale history must refuse before recovery writes");
  const locked = await f.send({ action: "display", columns: 8 });
  equal(locked.needsRecovery, true);
  equal(locked.canRedo, false, "history remains retained but unavailable while stale");
  const blockedEdit = await f.port.dispatch({ action: "operate", operation: { kind: "move", position: 2 } });
  ok(!blockedEdit.ok, "stale history must not remain actionable");
  const retry = await f.port.dispatch({ action: "recover", groupId: group.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(!retry.ok, "a retry cannot clear the stale-history lock without resetting the history");
  match(retry.error.message, /Draft history was retained/);
  equal((await f.send({ action: "display", columns: 8 })).needsRecovery, true);
  const blockedRedo = await f.port.dispatch({ action: "redo" });
  ok(!blockedRedo.ok);
  const discarded = await f.send({ action: "discard" });
  equal(discarded.canRedo, false);
  deepEqual(discarded.left!.rows.map((row) => row.picture!.rgba[0]), [10, 20, 30, 40]);

  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  equal((await f.confirm((await f.send({ action: "review" })).review!)).published, true);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 10, 30, 40]);
});

test("unrelated recovery drops a pane that cannot reopen from later draft review inputs", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "choose", pane: "right", path: B, discardDraft: false });
  const other = f.newPort();
  ok((await other.dispatch({ action: "open", path: B })).ok);
  ok((await other.dispatch({ action: "operate", operation: { kind: "move", position: 2 } })).ok);
  f.refuse(B);
  const failedReview = await other.dispatch({ action: "review" }); ok(failedReview.ok);
  const failed = await other.dispatch({ action: "confirm", reviewId: failedReview.value.review!.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(failed.ok);
  const group = (await f.groups()).find((entry) => entry.files.some((file) => file.path === B)); ok(group !== undefined);

  const openedB = await f.workspace.open(B); ok(openedB.ok);
  f.refuse(null);
  f.afterAuthoredWrite(async (path) => {
    if (path === B) ok(openedB.document.apply({ type: "append-tileset-tile", size: 32, rgba: Array(32 * 32 * 4).fill(0) }).ok);
  });
  const recovery = await f.send({ action: "recover", groupId: group.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(recovery.review !== null);
  const recovered = await f.confirm(recovery.review);
  equal(recovered.published, true);
  equal(recovered.right, null);
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  const review = await f.send({ action: "review" });
  deepEqual(review.review!.files.map((file) => file.path), [A]);
});

test("recovery detects pane changes during the final write and retains stale Redo under lock", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  equal((await f.send({ action: "undo" })).canRedo, true);

  const other = f.newPort();
  ok((await other.dispatch({ action: "open", path: B })).ok);
  ok((await other.dispatch({ action: "operate", operation: { kind: "move", position: 2 } })).ok);
  f.refuse(B);
  const failedReview = await other.dispatch({ action: "review" }); ok(failedReview.ok);
  const failed = await other.dispatch({ action: "confirm", reviewId: failedReview.value.review!.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(failed.ok);
  const group = (await f.groups()).find((entry) => entry.files.some((file) => file.path === B)); ok(group !== undefined);

  f.refuse(null);
  f.afterAuthoredWrite(async (path) => { if (path === B) f.host.seed(A, sheet([10, 20, 30, 40])); });
  const recovery = await f.send({ action: "recover", groupId: group.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(recovery.review !== null);
  const recovered = await f.confirm(recovery.review);
  equal(recovered.published, true);
  equal(recovered.needsRecovery, true);
  equal(recovered.canRedo, false, "stale Redo is retained but disabled while the history lock is active");
  deepEqual(recovered.left!.rows.map((row) => row.picture!.rgba[0]), [10, 20, 30, 40]);
  const blockedRedo = await f.port.dispatch({ action: "redo" });
  ok(!blockedRedo.ok);
  const discarded = await f.send({ action: "discard" });
  deepEqual(discarded.left!.rows.map((row) => row.picture!.rgba[0]), [10, 20, 30, 40]);
  await f.send({ action: "select", pane: "left", index: 1 });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  equal((await f.confirm((await f.send({ action: "review" })).review!)).published, true);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 10, 30, 40]);
});

test("protected history replacement refuses when Redo contains the target pane", async () => {
  const f = fixture();
  const before = f.host.bytesOf(A)!;
  const named = await f.workspace.checkpoints.createNamedCheckpoint("Before curation", [{ path: A, bytes: null, expectedBefore: before }]);
  ok(named.ok);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  equal((await f.confirm((await f.send({ action: "review" })).review!)).published, true);
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  equal((await f.send({ action: "undo" })).canRedo, true);
  const current = f.host.bytesOf(A)!;
  const refused = await f.port.dispatch({ action: "history-review", source: { kind: "checkpoint", groupId: named.value.id, path: A } });
  if (refused.ok) throw new Error("Protected history replacement must refuse before a stale Redo can restore the pane.");
  match(refused.error.message, /Recovery overlaps Undo or Redo history/);
  deepEqual(f.host.bytesOf(A), current);
  equal((await f.send({ action: "display", columns: 8 })).canRedo, true);
});

for (const action of ["cancel", "discard"] as const) test(`${action} clears the recovery lock and leaves the curator editable`, async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.refuseProtection(true);
  const blocked = await f.confirm((await f.send({ action: "review" })).review!);
  equal(blocked.needsRecovery, true);
  f.refuseProtection(false);
  await f.send({ action });
  if (action === "cancel") await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 2 } });
  const saved = await f.confirm((await f.send({ action: "review" })).review!);
  equal(saved.published, true);
  equal(saved.needsRecovery, false);
  equal((await f.send({ action: "operate", operation: { kind: "blank" } })).staged, true);
});


test("cached session checks receiving authority at dequeue and after checkpoint capture", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const review = (await f.send({ action: "review" })).review!;
  let live = true;
  const obsolete = f.port.dispatch({ action: "discard" }, () => live);
  live = false;
  const discarded = await obsolete;
  ok(!discarded.ok); match(discarded.error.message, /view is no longer current/);
  const retained = await f.send({ action: "recovery-list" });
  equal(retained.staged, true); equal(retained.review?.id, review.id);
  live = true;
  f.afterProtection(() => { live = false; });
  const result = await f.port.dispatch({ action: "confirm", reviewId: review.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true }, () => live);
  ok(result.ok);
  equal(result.value.needsRecovery, true);
  equal(result.value.review, null);
  equal(result.value.recovery[0]?.files[0]?.status, "pending");
  deepEqual(reds(f.host.bytesOf(A)!), [10, 20, 30]);
});

test("another game cannot list or discard an accepted failed curation buffer", async () => {
  const otherMain = "Other/Main/other.gam";
  const f = fixture({ [otherMain]: exampleMain(9), "Other/Tiles/other.tst": sheet([90]) });
  const opened = await f.workspace.open(A); ok(opened.ok);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const review = (await f.send({ action: "review" })).review!;
  f.refuse(A); await f.confirm(review);
  const other = createTilesetCurationSession({
    fs: f.fs, projectId: PROJECT, workspace: f.workspace,
    owner: { mainPath: otherMain, projectFolder: "Other" }, isCurrent: () => true, externalDocuments: () => [],
    resolveOwner: async (path) => path.startsWith("Other/")
      ? { mainPath: otherMain, layout: { projectFolder: "Other" } }
      : { mainPath: MAIN, layout: { projectFolder: "" } },
  });
  const listed = await other.dispatch({ action: "recovery-list" }); ok(listed.ok);
  deepEqual(listed.value.acceptedUnsaved, []);
  ok(!(await other.dispatch({ action: "discard-accepted", path: A })).ok);
  ok(f.workspace.curationPending(A) !== null);
  deepEqual(reds(opened.document.serialize()), [20, 30, 10]);
});

function bitmap(): Uint8Array {
  const bytes = Buffer.alloc(54 + 32 * 32 * 3);
  bytes.write("BM"); bytes.writeUInt32LE(bytes.length, 2); bytes.writeUInt32LE(54, 10); bytes.writeUInt32LE(40, 14);
  bytes.writeInt32LE(32, 18); bytes.writeInt32LE(32, 22); bytes.writeUInt16LE(1, 26); bytes.writeUInt16LE(24, 28);
  for (let offset = 54; offset < bytes.length; offset += 3) bytes.set([60, 40, 20], offset);
  return bytes;
}
const nativeFiles = () => {
  const donor = "Tiles/donor.tkrtst", destination = "Tiles/destination.tkrtst", tile = "Tiles/animated.tkrtle", base = "Tiles/base.tkrtle";
  const palette = (path: string, members: string[], rows: string[]) => utf8Encode(`contract: tileset\nversion: 1.0.0-pre.2\nname: Palette\nexpects: {projection: 2d, cellSize: [32, 32]}\ntiles:\n${members.map((member) => `  - {tile: ${member}}`).join("\n")}\noutputBinding:\n  target: ${path}\n  detail: 1\n  slots:\n${rows.map((row) => `    - ${row}`).join("\n")}\n`);
  const header = "contract: tile\nversion: 1.0.0-pre.1\nname: Authored\nprojection: 2d\nrole: floor\nvisual:\n  transparent: {mode: alpha}\n";
  const animated = utf8Encode(`${header}  cels:\n    - id: one\n      sample: {file: Art/source.bmp, rect: [0, 0, 32, 32]}\n    - id: unused\n      sample: {file: Art/source.bmp, rect: [0, 0, 32, 32]}\n  timeline:\n    frames: [{cel: one, ms: 200}, {cel: one, ms: 200}]\npluginData:\n  com.example.author:\n    version: 1.0.0\n    data: {opaque: 1.10} # keep lexical spelling\n`);
  return { donor, destination, tile, animated, files: {
    [donor]: palette("Tiles/generated-donor.tst", [tile], [`{slot: 1, tile: ${tile}, cel: one}`, `{slot: 2, tile: ${tile}, cel: unused}`]),
    [destination]: palette("Tiles/generated-destination.tst", [base], [`{slot: 1, tile: ${base}}`, "{slot: 2, reserved: true}"]),
    [tile]: animated, [base]: utf8Encode(`${header}  sample: {file: Art/source.bmp, rect: [0, 0, 32, 32]}\n`), "Art/source.bmp": bitmap(),
  } };
};

const generatedOutputRecordPath = (output: string) =>
  `.tkr-history/scene-build/${createHash("sha256").update(output.replace(/[A-Z]/g, (letter) => letter.toLowerCase())).digest("hex")}.json`;

test("native curation accepts a structurally valid same-producer claim without requiring stale output freshness", async () => {
  const native = nativeFiles(), output = "Tiles/generated-donor.tst";
  const record = { version: 2, scene: MAIN, producer: native.donor.toUpperCase(), output: output.toUpperCase(), sha256: "f".repeat(64) };
  const f = fixture({ ...native.files, [output]: utf8Encode("stale generated output"), [generatedOutputRecordPath(output)]: utf8Encode(JSON.stringify(record)) });
  await f.send({ action: "open", path: native.donor });
  await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
  const inserted = await f.port.dispatch({ action: "operate", operation: { kind: "insert", position: 1, newTilePath: "Tiles/copy.tkrtle" } });
  ok(inserted.ok, inserted.ok ? "" : inserted.error.message);
  equal(inserted.value.staged, true);
  equal(f.readCount(output), 0);
  deepEqual(f.host.bytesOf(output), utf8Encode("stale generated output"));
});

test("native curation refuses malformed or mismatched generated-output ownership records", async () => {
  const native = nativeFiles(), output = "Tiles/generated-donor.tst";
  const valid = { version: 2, scene: MAIN, producer: native.donor, output, sha256: "f".repeat(64) };
  const records = [
    utf8Encode("{"),
    utf8Encode(JSON.stringify({ ...valid, producer: "Tiles/other.tkrtst" })),
    utf8Encode(JSON.stringify({ ...valid, output: "Tiles/other-output.tst" })),
  ];
  for (const recordBytes of records) {
    const f = fixture({ ...native.files, [output]: utf8Encode("stale generated output"), [generatedOutputRecordPath(output)]: recordBytes });
    await f.send({ action: "open", path: native.donor });
    await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
    const refused = await f.port.dispatch({ action: "operate", operation: { kind: "insert", position: 1, newTilePath: "Tiles/copy.tkrtle" } });
    ok(!refused.ok);
    match(refused.error.message, /ownership record|another generated-output producer/);
    equal(f.host.bytesOf("Tiles/copy.tkrtle"), undefined);
  }
});

test("native curation refuses a case-aliased generated-output pending marker", async () => {
  const native = nativeFiles(), output = "Tiles/generated-donor.tst";
  const hash = createHash("sha256").update(output.toLowerCase()).digest("hex");
  const f = fixture({ ...native.files, [`.tkr-history/scene-build/${hash}.PENDING`]: utf8Encode("pending\n") });
  await f.send({ action: "open", path: native.donor });
  await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
  const refused = await f.port.dispatch({ action: "operate", operation: { kind: "insert", position: 1, newTilePath: "Tiles/copy.tkrtle" } });
  ok(!refused.ok);
  match(refused.error.message, /unresolved generated-output claim/);
  equal(f.host.bytesOf("Tiles/copy.tkrtle"), undefined);
});

test("native curation refuses unsaved source changes outside its publication targets", async () => {
  const native = nativeFiles(); const f = fixture(native.files);
  f.setExternal([{ path: native.tile, text: utf8Decode(native.animated).replace("name: Authored", "name: Unsaved source"), version: 1, instance: {}, dirty: true, saving: false, readOnly: false }]);
  await f.send({ action: "open", path: native.donor });
  await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
  const refused = await f.port.dispatch({ action: "operate", operation: { kind: "insert", position: 1, newTilePath: "Tiles/copy.tkrtle" } });
  ok(!refused.ok); match(refused.error.message, /Save or discard this native source/);
  deepEqual(f.host.bytesOf(native.tile), native.animated);
  equal(f.host.bytesOf("Tiles/copy.tkrtle"), undefined);
  equal((await f.groups()).length, 0);
});

test("an unsaved palette cannot hide its persisted generated-output claim", async () => {
  const native = nativeFiles(); const generated = "Tiles/generated-donor.tst";
  const f = fixture({ ...native.files, [generated]: sheet([10, 20]) });
  const original = f.host.bytesOf(generated)!;
  f.setExternal([{ path: native.donor, text: utf8Decode(f.host.bytesOf(native.donor)!).replace(generated, "Tiles/new-output.tst"), version: 1, instance: {}, dirty: true, saving: false, readOnly: false }]);
  const opened = await f.send({ action: "open", path: A });
  ok(opened.candidates.every((candidate) => candidate.path !== generated));
  ok(!(await f.port.dispatch({ action: "open", path: generated })).ok);
  deepEqual(f.host.bytesOf(generated), original);
  equal((await f.groups()).length, 0);
});

test("native preview depicts the first timeline frame even with a transparent unused first cel", async () => {
  const native = nativeFiles();
  const visible = bitmap();
  for (let offset = 54; offset < visible.length; offset += 3) visible.set([84, 40, 90], offset);
  const animated = utf8Decode(native.animated)
    .replace("mode: alpha", "mode: colorKey, color: [20, 40, 60]")
    .replace("    - id: one\n", "    - id: unused\n")
    .replace("    - id: unused\n      sample: {file: Art/source.bmp, rect: [0, 0, 32, 32]}\n  timeline:", "    - id: one\n      sample: {file: Art/visible.bmp, rect: [0, 0, 32, 32]}\n  timeline:");
  const f = fixture({ ...native.files, [native.tile]: utf8Encode(animated), "Art/visible.bmp": visible });
  const opened = await f.send({ action: "open", path: native.donor });
  const row = opened.left!.rows[0]!;
  equal(row.identity, native.tile);
  equal(row.problem, null);
  deepEqual(row.picture!.rgba.slice(0, 4), [90, 40, 84, 255]);
});

test("animated-only native inventory copies exact standalone bytes and appends every cel after reserved slots", async () => {
  const native = nativeFiles(); const f = fixture(native.files);
  const destinationBefore = f.host.bytesOf(native.destination)!;
  const donorBefore = f.host.bytesOf(native.donor)!;
  await f.send({ action: "open", path: native.donor });
  await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
  await f.send({ action: "operate", operation: { kind: "insert", position: 1, newTilePath: "Tiles/copy.tkrtle" } });
  deepEqual(f.host.bytesOf(native.destination), destinationBefore);
  const review = (await f.send({ action: "review" })).review!; deepEqual(review.refusals, []); equal(review.nonAtomicCreation, true);
  ok(review.knownUses.some((use) => use.path === native.destination && use.location.includes("outputBinding.slots")));
  await f.confirm(review);
  deepEqual(f.host.bytesOf("Tiles/copy.tkrtle"), native.animated); deepEqual(f.host.bytesOf(native.donor), donorBefore); deepEqual(f.host.bytesOf(native.tile), native.animated);
  const palette = readNativeTileset(utf8Decode(f.host.bytesOf(native.destination)!)); ok(palette.ok);
  deepEqual(palette.tileset.tiles.map((member) => member.tile), ["Tiles/copy.tkrtle", "Tiles/base.tkrtle"]);
  deepEqual(palette.tileset.outputBinding.slots, [{ slot: 1, tile: "Tiles/base.tkrtle" }, { slot: 2, reserved: true }, { slot: 3, tile: "Tiles/copy.tkrtle", cel: "one" }, { slot: 4, tile: "Tiles/copy.tkrtle", cel: "unused" }]);
  const group = (await f.groups())[0]!;
  deepEqual(group.files.find((file) => file.path === native.destination)?.dependsOn, ["Tiles/copy.tkrtle"]);
});

test("copy receipt survives a palette failure and fresh remaining review never repeats the creation", async () => {
  const native = nativeFiles(); const f = fixture(native.files);
  await f.send({ action: "open", path: native.donor }); await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
  await f.send({ action: "operate", operation: { kind: "insert", position: 2, newTilePath: "Tiles/copy.tkrtle" } });
  const review = (await f.send({ action: "review" })).review!; f.refuse(native.destination);
  const partial = await f.confirm(review); equal(partial.published, true);
  const original = (await f.groups())[0]!;
  equal(original.files.find((file) => file.path === "Tiles/copy.tkrtle")?.writeReceipt, true);
  equal(original.files.find((file) => file.path === "Tiles/copy.tkrtle")?.status, "written");
  equal(original.files.find((file) => file.path === native.destination)?.status, "failed");
  deepEqual(f.host.bytesOf("Tiles/copy.tkrtle"), native.animated);
  f.refuse("Tiles/copy.tkrtle");
  const recovered = await f.send({ action: "recover", groupId: original.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  deepEqual(recovered.review!.refusals, []);
  equal(recovered.review!.files.find((file) => file.path === "Tiles/copy.tkrtle")?.action, "unchanged");
  await f.confirm(recovered.review!);
  const groups = await f.groups(); equal(groups.length, 2);
  const recovery = groups.find((group) => group.id !== original.id)!; equal(recovery.restores, original.id);
  ok(recovery.files.every((file) => file.status === "written"));
  equal(recovery.files.find((file) => file.path === "Tiles/copy.tkrtle")?.writeReceipt, false);
  deepEqual(f.host.bytesOf("Tiles/copy.tkrtle"), native.animated);
});
test("late generated-output marker blocks recovery writes after its clean review", async () => {
  const native = nativeFiles(); const f = fixture(native.files);
  await f.send({ action: "open", path: native.donor });
  await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
  await f.send({ action: "operate", operation: { kind: "insert", position: 2, newTilePath: "Tiles/copy.tkrtle" } });
  const review = (await f.send({ action: "review" })).review!;
  f.refuse(native.destination);
  const partial = await f.confirm(review);
  equal(partial.published, true);
  const source = (await f.groups())[0]!;
  deepEqual(f.host.bytesOf(native.destination), native.files["Tiles/destination.tkrtst"]);
  deepEqual(f.host.bytesOf("Tiles/copy.tkrtle"), native.animated);
  const recovered = await f.send({ action: "recover", groupId: source.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  deepEqual(recovered.review!.refusals, []);
  const generated = "Tiles/generated-destination.tst";
  const hash = createHash("sha256").update(generated.toLowerCase()).digest("hex");
  f.host.seed(`.tkr-history/scene-build/${hash}.PENDING`, utf8Encode("pending\n"));
  const refused = await f.port.dispatch({ action: "confirm", reviewId: recovered.review!.id, acknowledgeIndices: true, acknowledgeFootprint: true, acknowledgeNonAtomic: true });
  ok(!refused.ok);
  match(refused.error.message, /unresolved generated-output claim/);
  deepEqual(f.host.bytesOf(native.destination), native.files["Tiles/destination.tkrtst"]);
  deepEqual(f.host.bytesOf("Tiles/copy.tkrtle"), native.animated);
});

test("durable publication survives recapture failure without restoring stale pane write authority", async () => {
  const f = fixture();
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  f.afterAuthoredWrite(async (path) => { if (path === A) f.failNextOwnerResolution(); });
  const result = await f.confirm((await f.send({ action: "review" })).review!);
  equal(result.published, true);
  match(result.message!, /^Curation saved\./);
  match(result.message!, /Could not refresh the published panes/);
  equal(result.left, null);
  equal(result.right, null);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 30, 10]);
});
test("remaining inverse recovery receipts matching palette bytes before deleting its standalone tile", async () => {
  const establishInverse = async () => {
    const native = nativeFiles(); const f = fixture(native.files);
    await f.send({ action: "open", path: native.donor });
    await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
    await f.send({ action: "operate", operation: { kind: "insert", position: 2, newTilePath: "Tiles/copy.tkrtle" } });
    await f.confirm((await f.send({ action: "review" })).review!);
    const source = (await f.groups())[0]!;
    const inverse = await f.send({ action: "recover", groupId: source.id, mode: "inverse", repairPaths: [], adoptPaths: [] });
    await f.confirm(inverse.review!);
    return { inverseBytes: f.host.bytesOf(native.destination)! };
  };
  const inverseBytes = (await establishInverse()).inverseBytes;
  const native = nativeFiles(); const f = fixture(native.files);
  await f.send({ action: "open", path: native.donor });
  await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
  await f.send({ action: "operate", operation: { kind: "insert", position: 2, newTilePath: "Tiles/copy.tkrtle" } });
  await f.confirm((await f.send({ action: "review" })).review!);
  const source = (await f.groups())[0]!;
  const inverse = await f.send({ action: "recover", groupId: source.id, mode: "inverse", repairPaths: [], adoptPaths: [] });
  f.refuse(native.destination, inverseBytes);
  await f.confirm(inverse.review!);
  deepEqual(f.host.bytesOf(native.destination), inverseBytes);
  deepEqual(f.host.bytesOf("Tiles/copy.tkrtle"), native.animated, "failed palette publication cannot delete its dependent standalone tile");
  const inverseGroup = (await f.groups()).find((group) => group.restores === source.id)!;
  equal(inverseGroup.files.find((file) => file.path === native.destination)?.writeReceipt, false);
  f.refuse(native.destination);
  const blocked = await f.send({ action: "recover", groupId: inverseGroup.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  ok(blocked.review!.files.some((file) => file.path === native.destination));
  await f.confirm(blocked.review!);
  deepEqual(f.host.bytesOf("Tiles/copy.tkrtle"), native.animated, "a matching palette buffer without a receipt still cannot authorize deletion");
  f.refuse(null);
  const retry = await f.send({ action: "recover", groupId: inverseGroup.id, mode: "remaining", repairPaths: [], adoptPaths: [] });
  await f.confirm(retry.review!);
  equal(f.host.bytesOf("Tiles/copy.tkrtle"), undefined);
  const retryGroup = (await f.groups()).find((group) => group.id !== source.id && group.id !== inverseGroup.id)!;
  equal(retryGroup.files.find((file) => file.path === native.destination)?.writeReceipt, true);
  equal(retryGroup.files.find((file) => file.path === "Tiles/copy.tkrtle")?.status, "written");
});

test("fresh native repair keeps the malformed saved Before and cannot mask an unrelated invalid graph", async () => {
  const native = nativeFiles(); const f = fixture(native.files);
  const damaged = utf8Encode("contract: tileset\nversion: [");
  const copied = "Tiles/copy.tkrtle";
  await f.send({ action: "open", path: native.donor });
  await f.send({ action: "choose", pane: "right", path: native.destination, discardDraft: false });
  await f.send({ action: "operate", operation: { kind: "insert", position: 2, newTilePath: copied } });
  const initial = (await f.send({ action: "review" })).review!;
  f.refuse(native.destination, damaged);
  const failure = await f.confirm(initial);
  const groupId = failure.recovery[0]!.id;
  deepEqual(f.host.bytesOf(native.destination), damaged);
  deepEqual(f.host.bytesOf(copied), native.animated);
  f.refuse(null);
  const request = { action: "recover", groupId, mode: "remaining", adoptPaths: [] } as const;
  const noConsent = await f.port.dispatch({ ...request, repairPaths: [] });
  ok(!noConsent.ok);
  match(noConsent.error.message, /explicit repair/i);
  const unrelated = "Tiles/unrelated.tkrtst";
  f.host.seed(unrelated, damaged);
  const blocked = await f.port.dispatch({ ...request, repairPaths: [native.destination, unrelated] });
  ok(!blocked.ok || (blocked.value.review?.refusals.length ?? 0) > 0);
  match(blocked.ok ? blocked.value.review!.refusals.map((problem) => problem.message).join("; ") : blocked.error.message, /unrelated\.tkrtst/);
  deepEqual(f.host.bytesOf(unrelated), damaged);
  deepEqual(f.host.bytesOf(native.destination), damaged);
  ok((await f.host.fs.deleteProject(PROJECT, unrelated)).ok);
  const fresh = await f.send({ ...request, repairPaths: [native.destination] });
  deepEqual(fresh.review!.refusals, []);
  const recovered = await f.confirm(fresh.review!);
  equal(recovered.published, true);
  const newGroup = (await f.groups()).find((entry) => entry.restores === groupId)!;
  const before = await f.workspace.checkpoints.preview(newGroup.id, native.destination, "before");
  ok(before.ok);
  deepEqual(before.value?.bytes, damaged);
  const saved = readNativeTileset(utf8Decode(f.host.bytesOf(native.destination)!));
  ok(saved.ok);
  deepEqual(saved.tileset.tiles.map((member) => member.tile), ["Tiles/base.tkrtle", copied]);
});

for (const disk of ["original", "partial", "partial-conflict", "later"] as const) test(`fresh accepted-buffer recovery reviews ${disk} persisted bytes`, async () => {
  const partial = disk === "partial" || disk === "partial-conflict";
  const f = fixture(); const opened = await f.workspace.open(A); ok(opened.ok);
  await f.send({ action: "open", path: A });
  await f.send({ action: "operate", operation: { kind: "move", position: 3 } });
  const initial = (await f.send({ action: "review" })).review!;
  f.refuse(A, partial ? Uint8Array.of(1) : null); await f.confirm(initial);
  const source = (await f.groups())[0]!;
  if (disk === "later") f.host.seed(A, sheet([40, 50, 60]));
  f.refuse(null);
  if (disk === "partial-conflict") {
    equal(await opened.document.checkExternal(), "conflict");
    ok(opened.document.getSnapshot().conflict !== null);
  }
  const request = { action: "recover", groupId: source.id, mode: "remaining", repairPaths: [], adoptPaths: [] } as const;
  if (disk !== "original") {
    ok(!(await f.port.dispatch(request)).ok);
    if (disk === "later") {
      ok(!(await f.port.dispatch({ ...request, repairPaths: [A] })).ok);
      deepEqual(reds(f.host.bytesOf(A)!), [40, 50, 60]);
      deepEqual(reds(opened.document.serialize()), [20, 30, 10]);
      return;
    }
    deepEqual(f.host.bytesOf(A), Uint8Array.of(1));
  }
  const reviewed = await f.send({ ...request, repairPaths: partial ? [A] : [] });
  const review = reviewed.review!;
  deepEqual(review.refusals, []);
  equal(review.files.find((file) => file.path === A)?.action, "replace");
  equal(review.changedIndices, true);
  ok(!(await f.port.dispatch({ action: "confirm", reviewId: review.id, acknowledgeIndices: false, acknowledgeFootprint: true, acknowledgeNonAtomic: true })).ok);
  const published = await f.confirm(review); equal(published.published, true, published.message ?? "");
  equal(f.workspace.curationPending(A), null);
  deepEqual(reds(f.host.bytesOf(A)!), [20, 30, 10]);
  if (partial) {
    const repaired = (await f.groups()).find((entry) => entry.restores === source.id)!;
    const checkpoint = await f.workspace.checkpoints.preview(repaired.id, A, "before");
    ok(checkpoint.ok);
    deepEqual(checkpoint.value?.bytes, Uint8Array.of(1));
  }
  ok((await opened.document.save()).ok);
});
