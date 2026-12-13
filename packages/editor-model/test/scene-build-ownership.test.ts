import { deepEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import { utf8Decode, utf8Encode } from "@tk-reawakened/core";
import { platformError, platformOk, type DirectoryEntry, type FileSystemService, type PlatformResult, type ReadSignal } from "@tk-reawakened/platform-services";
import { createSceneBuildOwnership, createSceneBuildOwnershipStorage, type SceneBuildOwnershipReader, type SceneBuildOwnershipStorage, type SceneBuildOutput, type SceneBuildRecord, type SceneBuildRecordV2, verifySceneBuildFreshness } from "../src/scene-build-ownership.ts";
import { sha256Hex } from "../src/document-history.ts";

const SCENE = "Boards/cottage.tkrscn";
const OUTPUT = "Boards/cottage.brd";
const location = { kind: "project-folder" as const, description: "test project history" };

function setup(initial: Record<string, Uint8Array> = {}) {
  const files = new Map(Object.entries(initial));
  const records = new Map<string, Uint8Array>();
  const manifests = new Map<string, Uint8Array>();
  const pending = new Set<string>();
  const history: string[] = [];
  const failures = new Set<string>();
  const reads: string[] = [];
  const writes: string[] = [];
  const boundedReads: { path: string; maxBytes: number }[] = [];
  const fs = {
    async list(path: string): Promise<PlatformResult<readonly DirectoryEntry[]>> {
      const prefix = path === "" ? "" : `${path}/`;
      const names = new Map<string, "file" | "directory">();
      let found = path === "";
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue;
        found = true;
        const rest = key.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) names.set(rest, "file");
        else names.set(rest.slice(0, slash), "directory");
      }
      if (!found) return platformError("not-found", "missing folder");
      return platformOk([...names].map(([name, kind]) => ({ name, kind })));
    },
    async listProject(_projectId: string, path: string): Promise<PlatformResult<readonly DirectoryEntry[]>> {
      return fs.list(path);
    },
    async readProjectBounded(_projectId: string, path: string, maxBytes: number, signal: ReadSignal): Promise<PlatformResult<Uint8Array>> {
      boundedReads.push({ path, maxBytes });
      if (signal.aborted) return platformError("io-error", "cancelled");
      const bytes = files.get(path);
      if (bytes === undefined) return platformError("not-found", "missing");
      if (bytes.byteLength > maxBytes) return platformError("io-error", "bounded read exceeded");
      return platformOk(bytes.slice());
    },
    async read(path: string): Promise<PlatformResult<Uint8Array>> {
      reads.push(path);
      const bytes = files.get(path);
      return bytes === undefined ? platformError("not-found", "missing") : platformOk(bytes.slice());
    },
    async write(path: string, bytes: Uint8Array): Promise<PlatformResult<void>> {
      if (failures.has(`file:${path}`)) return platformError("io-error", "file write failed");
      writes.push(path);
      files.set(path, bytes.slice());
      return platformOk(undefined);
    },
    async delete(path: string): Promise<PlatformResult<void>> {
      if (!files.delete(path)) return platformError("not-found", "missing");
      return platformOk(undefined);
    },
  };
  const storage: SceneBuildOwnershipStorage = {
    location,
    async readRecord(path) { return platformOk(records.get(path)?.slice() ?? null); },
    async isPending(path) { return platformOk(pending.has(path)); },
    async readManifest(hash) { return platformOk(manifests.get(hash)?.slice() ?? null); },
    async markPending(path, guard) {
      const verified = guard?.();
      if (verified !== undefined && !verified.ok) return platformError("io-error", verified.message);
      if (failures.has(`pending:${path}`)) return platformError("io-error", "pending marker failed");
      pending.add(path);
      return platformOk(undefined);
    },
    async writeManifest(hash, bytes, guard) {
      const verified = guard?.();
      if (verified !== undefined && !verified.ok) return platformError("io-error", verified.message);
      if (failures.has(`manifest:${hash}`)) return platformError("io-error", "manifest write failed");
      manifests.set(hash, bytes.slice());
      return platformOk(undefined);
    },
    async writeRecord(path, bytes, guard) {
      const verified = guard?.();
      if (verified !== undefined && !verified.ok) return platformError("io-error", verified.message);
      if (failures.has(`record:${path}`)) return platformError("io-error", "record write failed");
      records.set(path, bytes.slice());
      return platformOk(undefined);
    },
    async clearPending(path, guard) {
      const verified = guard?.();
      if (verified !== undefined && !verified.ok) return platformError("io-error", verified.message);
      if (failures.has(`clear:${path}`)) return platformError("io-error", "pending cleanup failed");
      pending.delete(path);
      return platformOk(undefined);
    },
  };
  const ownership = (projectId?: string) => createSceneBuildOwnership({
    fs,
    storage,
    ...(projectId === undefined ? {} : { projectId }),
    history: { async keep(path, bytes) { history.push(`${path}:${utf8Decode(bytes)}`); return { outcome: "held" as const }; } },
  });
  return { fs, files, records, manifests, pending, history, failures, storage, ownership, writes, boundedReads, reads };
}

async function persistBaseline(records: Map<string, Uint8Array>, scene: string, path: string, bytes: Uint8Array, producer: string = scene): Promise<void> {
  const record: SceneBuildRecordV2 = { version: 2, scene, producer, output: path, sha256: await sha256Hex(bytes) };
  records.set(path, utf8Encode(JSON.stringify(record)));
}

// The ES2022 test contract has no Promise.withResolvers; this Promise API requires its synchronous executor form.
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => { resolve = settle; });
  return { promise, resolve };
}
const activeSignal: ReadSignal = { get aborted() { return false; }, addEventListener() {}, removeEventListener() {} };
function verifyFreshness(
  state: { readonly fs: Pick<FileSystemService, "read" | "list" | "listProject" | "readProjectBounded">; readonly storage: SceneBuildOwnershipReader },
  scene: string,
  outputs: readonly SceneBuildOutput[],
  signal: ReadSignal = activeSignal,
) {
  return verifySceneBuildFreshness({ projectId: "test-project", signal, fs: state.fs, storage: state.storage }, scene, outputs);
}

test("durable ownership survives coordinator restart and matching baseline writes normally", async () => {
  const baseline = utf8Encode("first board");
  const state = setup({ [OUTPUT]: baseline });
  await persistBaseline(state.records, SCENE, OUTPUT, baseline);
  const check = await state.ownership().check(SCENE, [{ path: OUTPUT, bytes: utf8Encode("next board"), provenance: null }]);
  ok(check.ok);
  deepEqual(check.check.conflicts, []);
  const restarted = state.ownership();
  const again = await restarted.check(SCENE, [{ path: OUTPUT, bytes: utf8Encode("next board"), provenance: null }]);
  ok(again.ok);
  const saved = await restarted.write(again.check, [{ path: OUTPUT, bytes: utf8Encode("next board"), provenance: null }]);
  equal(saved.ok, true);
  equal(state.history.length, 1);
  equal(state.pending.size, 0);
  const next = await state.ownership().check(SCENE, [{ path: OUTPUT, bytes: utf8Encode("third board"), provenance: null }]);
  ok(next.ok);
  deepEqual(next.check.conflicts, []);
});

test("check reports unowned, changed, deleted, owner mismatch and pending outputs without writes", async () => {
  const state = setup({
    "Boards/unowned.brd": utf8Encode("unowned"),
    "Boards/changed.brd": utf8Encode("outside edit"),
  });
  await persistBaseline(state.records, SCENE, "Boards/changed.brd", utf8Encode("baseline"));
  await persistBaseline(state.records, SCENE, "Boards/deleted.brd", utf8Encode("gone"));
  await persistBaseline(state.records, "Boards/other.tkrscn", "Boards/wrong-owner.brd", utf8Encode("wrong owner"));
  await persistBaseline(state.records, SCENE, "Boards/pending.brd", utf8Encode("pending"));
  state.pending.add("Boards/pending.brd");
  const outputs = ["Boards/unowned.brd", "Boards/changed.brd", "Boards/deleted.brd", "Boards/wrong-owner.brd", "Boards/pending.brd"].map((path) => ({ path, bytes: utf8Encode(path === "Boards/pending.brd" ? "pending" : "new"), provenance: null }));
  const result = await state.ownership().check(SCENE, outputs);
  ok(result.ok);
  deepEqual(result.check.conflicts.map((item) => item.kind), ["unowned", "modified", "missing", "owner-mismatch", "untrusted"]);
  equal(result.check.observations[4]!.skipReason, null);
  equal(state.files.get("Boards/unowned.brd") !== undefined, true);
  equal(state.history.length, 0);
  equal(state.records.size, 4);
});

test("malformed and legacy ownership records fail safe until explicitly authorized", async () => {
  const bytes = utf8Encode("baseline");
  const state = setup({ [OUTPUT]: bytes });
  state.records.set(OUTPUT, utf8Encode(`{"version":2,"scene":"${SCENE}","producer":"${SCENE}","output":"${OUTPUT}","sha256":"zz"}`));
  const malformed = await state.ownership().check(SCENE, [{ path: OUTPUT, bytes, provenance: null }]);
  ok(malformed.ok);
  deepEqual(malformed.check.conflicts.map((item) => item.kind), ["untrusted"]);
  const refused = await state.ownership().write(malformed.check, [{ path: OUTPUT, bytes, provenance: null }]);
  equal(refused.ok, false);
  equal(state.writes.length, 0);
  state.records.set(OUTPUT, utf8Encode(JSON.stringify({ version: 1, scene: SCENE, output: OUTPUT, sha256: await sha256Hex(bytes) })));
  const legacy = await state.ownership().check(SCENE, [{ path: OUTPUT, bytes, provenance: null }]);
  ok(legacy.ok);
  deepEqual(legacy.check.conflicts.map((item) => item.kind), ["untrusted"]);
  const repaired = await state.ownership().write(legacy.check, [{ path: OUTPUT, bytes, provenance: null }], [OUTPUT]);
  equal(repaired.ok, true);
  const followup = await state.ownership().check(SCENE, [{ path: OUTPUT, bytes, provenance: null }]);
  ok(followup.ok);
  deepEqual(followup.check.conflicts, []);
});

test("an interrupted write by another producer stays an ownership conflict, not an authorizable untrusted file", async () => {
  const sharedPath = "Tilesets/shared.tst";
  const tileset = "Tilesets/shared.tkrtst";
  const bytes = utf8Encode("tileset output");
  const state = setup({ [sharedPath]: bytes });
  await persistBaseline(state.records, "Boards/first.tkrscn", sharedPath, bytes, tileset);
  state.pending.add(sharedPath);
  const checked = await state.ownership().check("Boards/second.tkrscn", [{ path: sharedPath, bytes: utf8Encode("other"), provenance: null }]);
  ok(checked.ok);
  deepEqual(checked.check.conflicts.map((item) => item.kind), ["owner-mismatch"]);
  const refused = await state.ownership().write(checked.check, [{ path: sharedPath, bytes: utf8Encode("other"), provenance: null }], [sharedPath]);
  equal(refused.ok, false);
  equal(state.writes.length, 0);
  deepEqual(utf8Decode(state.files.get(sharedPath)!), "tileset output");
});

test("all outputs are checked before writes and conflict authorization is explicit", async () => {
  const state = setup({ "Boards/a.brd": utf8Encode("unowned a"), "Boards/b.brd": utf8Encode("unowned b") });
  const outputs = ["Boards/a.brd", "Boards/b.brd"].map((path) => ({ path, bytes: utf8Encode(`built ${path}`), provenance: null }));
  const review = await state.ownership().check(SCENE, outputs);
  ok(review.ok);
  equal(review.check.conflicts.length, 2);
  const refused = await state.ownership().write(review.check, outputs);
  equal(refused.ok, false);
  equal(state.files.get("Boards/a.brd") && utf8Decode(state.files.get("Boards/a.brd")!), "unowned a");
  const authorized = await state.ownership().write(review.check, outputs, ["Boards/a.brd", "Boards/b.brd"]);
  equal(authorized.ok, true);
  deepEqual(authorized.outcomes.map((item) => item.status), ["written", "written"]);
  equal(state.records.size, 2);
  equal(state.pending.size, 0);
});

test("stale review and duplicate outputs cannot authorize a write", async () => {
  const state = setup({ [OUTPUT]: utf8Encode("unowned") });
  const output = { path: OUTPUT, bytes: utf8Encode("built"), provenance: null };
  const review = await state.ownership().check(SCENE, [output]);
  ok(review.ok);
  const changedPlan = await state.ownership().write(review.check, [{ ...output, bytes: utf8Encode("different reviewed output") }], [OUTPUT]);
  equal(changedPlan.ok, false);
  state.files.set(OUTPUT, utf8Encode("changed after review"));
  const result = await state.ownership().write(review.check, [output], [OUTPUT]);
  equal(result.ok, false);
  const duplicate = await state.ownership().check(SCENE, [output, { path: OUTPUT.toLowerCase(), bytes: output.bytes, provenance: null }]);
  equal(duplicate.ok, false);
});

test("all outputs enter history before writes; unchanged outputs skip history", async () => {
  const firstPath = "Boards/first.brd";
  const secondPath = "Boards/second.brd";
  const firstOld = utf8Encode("first old");
  const secondOld = utf8Encode("second old");
  const state = setup({ [firstPath]: firstOld, [secondPath]: secondOld });
  await persistBaseline(state.records, SCENE, firstPath, firstOld);
  await persistBaseline(state.records, SCENE, secondPath, secondOld);
  const outputs = [
    { path: firstPath, bytes: utf8Encode("first new"), provenance: null },
    { path: secondPath, bytes: utf8Encode("second new"), provenance: null },
  ];
  const review = await state.ownership().check(SCENE, outputs);
  ok(review.ok);
  const ownership = createSceneBuildOwnership({
    fs: {
      read: (path) => state.fs.read(path),
      list: (path) => state.fs.list(path),
      async write(path, bytes) {
        equal(state.history.length, 2);
        return state.fs.write(path, bytes);
      },
    },
    storage: state.storage,
    history: { async keep(path, bytes) { state.history.push(`${path}:${utf8Decode(bytes)}`); return { outcome: "held" as const }; } },
  });
  const result = await ownership.write(review.check, outputs);
  equal(result.ok, true);
  deepEqual(state.history, [`${firstPath}:first old`, `${secondPath}:second old`]);
  const latest = await state.ownership().check(SCENE, outputs);
  ok(latest.ok);
  const noOpService = createSceneBuildOwnership({
    fs: state.fs,
    storage: state.storage,
    history: { async keep() { return { outcome: "uncovered" as const, reason: "size" as const }; } },
  });
  const noOp = await noOpService.write(latest.check, outputs);
  equal(noOp.ok, true);
  deepEqual(noOp.outcomes.map((item) => item.status), ["unchanged", "unchanged"]);
  equal(state.history.length, 2);
  equal(state.writes.length, 2);
  const changedOutputs = outputs.map((output) => ({ ...output, bytes: utf8Encode("replacement") }));
  const changedReview = await state.ownership().check(SCENE, changedOutputs);
  ok(changedReview.ok);
  const failing = createSceneBuildOwnership({
    fs: state.fs,
    storage: state.storage,
    history: { async keep() { throw new Error("history unavailable"); } },
  });
  const blocked = await failing.write(changedReview.check, changedOutputs);
  equal(blocked.ok, false);
  equal(utf8Decode(state.files.get(firstPath)!), "first new");
});
test("a shared tileset producer is reused without rewriting; another producer cannot take it", async () => {
  const sharedBytes = utf8Encode("shared tileset bytes");
  const sharedPath = "Tilesets/shared.tst";
  const tileset = "Tilesets/shared.tkrtst";
  const firstScene = "Boards/first.tkrscn";
  const secondScene = "Boards/second.tkrscn";
  const state = setup({ [sharedPath]: sharedBytes });
  await persistBaseline(state.records, firstScene, sharedPath, sharedBytes, tileset);
  const originalRecord = state.records.get(sharedPath)!.slice();
  const ownership = state.ownership();
  const identical = await ownership.check(secondScene, [{ path: sharedPath, bytes: sharedBytes, producer: tileset, provenance: null }]);
  ok(identical.ok);
  deepEqual(identical.check.conflicts, []);
  const reused = await ownership.write(identical.check, [{ path: sharedPath, bytes: sharedBytes, producer: tileset, provenance: null }]);
  equal(reused.ok, true);
  deepEqual(reused.outcomes.map((item) => item.status), ["shared"]);
  deepEqual(state.records.get(sharedPath), originalRecord);
  equal(state.writes.length, 0);
  equal(state.history.length, 0);

  // A second scene rebuilding from the same tileset producer updates the shared output in place.
  const updatedBytes = utf8Encode("regenerated shared tileset");
  const update = await ownership.check(secondScene, [{ path: sharedPath, bytes: updatedBytes, producer: tileset, provenance: null }]);
  ok(update.ok);
  deepEqual(update.check.conflicts, []);
  const updated = await ownership.write(update.check, [{ path: sharedPath, bytes: updatedBytes, producer: tileset, provenance: null }]);
  equal(updated.ok, true);
  deepEqual(updated.outcomes.map((item) => item.status), ["written"]);
  const saved = JSON.parse(utf8Decode(state.records.get(sharedPath)!)) as SceneBuildRecord;
  equal(saved.producer, tileset);
  equal(state.writes.length, 1);

  // A scene-owned build of the same path is a different producer: refused even with identical bytes and authorization.
  const intruder = await ownership.check(secondScene, [{ path: sharedPath, bytes: updatedBytes, provenance: null }]);
  ok(intruder.ok);
  deepEqual(intruder.check.conflicts.map((item) => item.kind), ["owner-mismatch"]);
  const refused = await ownership.write(intruder.check, [{ path: sharedPath, bytes: utf8Encode("different generated tileset"), provenance: null }], [sharedPath]);
  equal(refused.ok, false);
  equal(state.writes.length, 1);
  deepEqual(utf8Decode(state.files.get(sharedPath)!), "regenerated shared tileset");
  equal((JSON.parse(utf8Decode(state.records.get(sharedPath)!)) as SceneBuildRecord).producer, tileset);
});

test("destination changed during history capture is rechecked and left untouched", async () => {
  const oldBytes = utf8Encode("owned baseline");
  const externalEdit = utf8Encode("external edit after review");
  const state = setup({ [OUTPUT]: oldBytes });
  await persistBaseline(state.records, SCENE, OUTPUT, oldBytes);
  const output = { path: OUTPUT, bytes: utf8Encode("new build"), provenance: null };
  const review = await state.ownership().check(SCENE, [output]);
  ok(review.ok);
  const ownership = createSceneBuildOwnership({
    fs: state.fs,
    storage: state.storage,
    history: {
      async keep() {
        state.files.set(OUTPUT, externalEdit);
        return { outcome: "held" as const };
      },
    },
  });
  const result = await ownership.write(review.check, [output]);
  equal(result.ok, false);
  deepEqual(result.outcomes.map((item) => item.status), ["not-written"]);
  deepEqual(state.files.get(OUTPUT), externalEdit);
  equal(state.writes.length, 0);
});

test("destination appearing during manifest publication is preserved without recording ownership", async () => {
  const inputPath = "Art/race.tkrart";
  const source = utf8Encode("race source");
  const external = utf8Encode("created during manifest publication");
  const state = setup({ [inputPath]: source });
  const provenance = { generator: "tile-build", version: "1", binding: "race", inputs: [{ path: inputPath, sha256: await sha256Hex(source), byteLength: source.byteLength }] };
  const outputs = [OUTPUT, "Boards/later.brd"].map((path) => ({ path, bytes: utf8Encode("generated"), provenance }));
  const originalWriteManifest = state.storage.writeManifest;
  state.storage.writeManifest = async (hash, bytes, guard) => {
    const result = await originalWriteManifest(hash, bytes, guard);
    state.files.set(OUTPUT, external);
    return result;
  };
  const ownership = state.ownership();
  const review = await ownership.check(SCENE, outputs);
  ok(review.ok);
  const result = await ownership.write(review.check, outputs);
  equal(result.ok, false);
  deepEqual(result.outcomes.map(({ status }) => status), ["not-written", "not-written"]);
  deepEqual(state.files.get(OUTPUT), external);
  equal(state.records.has(OUTPUT), false);
  equal(state.pending.has(OUTPUT), true);
  equal(state.files.has("Boards/later.brd"), false);
  equal(state.writes.some((path) => outputs.some((output) => output.path === path)), false);
});

test("publication guard changing during manifest write prevents output and later publication", async () => {
  const inputPath = "Art/guard-manifest.tkrart";
  const source = utf8Encode("guard source");
  const state = setup({ [inputPath]: source });
  const provenance = { generator: "tile-build", version: "1", binding: "guard", inputs: [{ path: inputPath, sha256: await sha256Hex(source), byteLength: source.byteLength }] };
  const outputs = ["Tiles/guard.tst", "Tiles/guard.tan"].map((path) => ({ path, bytes: utf8Encode("generated"), producer: "Tiles/guard.tkrtst", provenance }));
  let dirty = false;
  const originalWriteManifest = state.storage.writeManifest;
  state.storage.writeManifest = async (hash, bytes, guard) => {
    const result = await originalWriteManifest(hash, bytes, guard);
    dirty = true;
    return result;
  };
  const ownership = state.ownership();
  const review = await ownership.check(SCENE, outputs);
  ok(review.ok);
  const result = await ownership.write(review.check, outputs, [], undefined, () =>
    dirty ? { ok: false, message: "authoring state changed" } : { ok: true });
  equal(result.ok, false);
  deepEqual(result.outcomes.map(({ status }) => status), ["not-written", "not-written"]);
  equal(state.writes.filter((path) => outputs.some((output) => output.path === path)).length, 0);
  equal(state.records.has(outputs[0]!.path), false);
  equal(state.pending.has(outputs[0]!.path), true);
  equal(state.pending.has(outputs[1]!.path), false);
});

test("publication guard changing during output and receipt writes prevents the remaining prefix", async () => {
  for (const flipAt of ["output", "receipt"] as const) {
    const state = setup();
    const paths = [`Tiles/guard-${flipAt}.tst`, `Tiles/guard-${flipAt}.tan`];
    const outputs = paths.map((path) => ({ path, bytes: utf8Encode("guarded"), provenance: null }));
    let dirty = false;
    const originalWrite = state.fs.write;
    state.fs.write = async (path, bytes) => {
      const result = await originalWrite(path, bytes);
      if (flipAt === "output" && path === paths[0]) dirty = true;
      return result;
    };
    const originalWriteRecord = state.storage.writeRecord;
    state.storage.writeRecord = async (path, bytes, guard) => {
      const result = await originalWriteRecord(path, bytes, guard);
      if (flipAt === "receipt" && path === paths[0]) dirty = true;
      return result;
    };
    const ownership = state.ownership();
    const review = await ownership.check(SCENE, outputs);
    ok(review.ok);
    const result = await ownership.write(review.check, outputs, [], undefined, () =>
      dirty ? { ok: false, message: "authoring state changed" } : { ok: true });
    equal(result.ok, false);
    equal(result.outcomes.length, 2);
    equal(result.outcomes[1]!.status, "not-written");
    equal(state.files.has(paths[1]!), false);
    equal(state.pending.has(paths[1]!), false);
    equal(state.pending.has(paths[0]!), true);
    equal(state.writes.includes(paths[1]!), false);
    equal(state.pending.has(paths[0]!), true);
    if (flipAt === "output") equal(state.records.has(paths[0]!), false);
    else equal(state.records.has(paths[0]!), true);
  }
});
test("rebuild rejects a producer claim that changed during input verification", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  deepEqual(review.check.conflicts.map(({ kind }) => kind), ["stale"]);
  const reviewedRecord = JSON.parse(utf8Decode(state.records.get(path)!)) as SceneBuildRecord;
  const intervening = utf8Encode(JSON.stringify({ ...reviewedRecord, producer: "Tiles/other.tkrtst" }));
  const result = await ownership.write(review.check, [revised], [path], async () => {
    state.records.set(path, intervening);
    return { ok: true };
  });
  equal(result.ok, false);
  deepEqual(state.files.get(path), before);
  deepEqual(state.records.get(path), intervening);
  equal(state.writes.filter((entry) => entry === path).length, 1);
});

test("receipt conflict found before publication leaves pending state and manifests untouched", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  const manifestHashes = [...state.manifests.keys()].sort();
  const writesBefore = state.writes.length;
  const reviewedRecord = JSON.parse(utf8Decode(state.records.get(path)!)) as SceneBuildRecord;
  const intervening = utf8Encode(JSON.stringify({ ...reviewedRecord, producer: "Tiles/other.tkrtst" }));

  const result = await ownership.write(review.check, [revised], [path], async () => {
    state.records.set(path, intervening);
    return { ok: true };
  });

  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  ok(result.outcomes[0]!.message.includes("Ownership evidence changed"));
  deepEqual(state.files.get(path), before);
  deepEqual(state.records.get(path), intervening);
  equal(state.pending.has(path), false);
  deepEqual([...state.manifests.keys()].sort(), manifestHashes);
  deepEqual(state.writes.slice(writesBefore), []);
});

test("receipt conflict detected after the pending marker prevents manifest and output writes", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  const manifestHashes = [...state.manifests.keys()].sort();
  const writesBefore = state.writes.length;
  const reviewedRecord = JSON.parse(utf8Decode(state.records.get(path)!)) as SceneBuildRecord;
  const intervening = utf8Encode(JSON.stringify({ ...reviewedRecord, producer: "Tiles/other.tkrtst" }));
  const markPending = state.storage.markPending;
  state.storage.markPending = async (markedPath, guard) => {
    const result = await markPending(markedPath, guard);
    if (result.ok && markedPath === path) state.records.set(path, intervening);
    return result;
  };

  const result = await ownership.write(review.check, [revised], [path]);

  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  ok(result.outcomes[0]!.message.includes("Ownership evidence changed"));
  deepEqual(state.files.get(path), before);
  deepEqual(state.records.get(path), intervening);
  equal(state.pending.has(path), true);
  deepEqual([...state.manifests.keys()].sort(), manifestHashes);
  deepEqual(state.writes.slice(writesBefore), []);
});

for (const injectedMarker of ["exact-pending", "case-alias"] as const) {
  test(`rechecks ${injectedMarker} after receipt lookup before marking output pending`, async () => {
    const path = "Tiles/demo.tst";
    const producer = "Tiles/demo.tkrtst";
    const inputPath = "Art/demo.tkrart";
    const before = utf8Encode("old pixels");
    const after = utf8Encode("new pixels");
    const state = setup({ [inputPath]: before });
    const ownership = state.ownership();
    const output = async (bytes: Uint8Array) => ({
      path, producer, bytes,
      provenance: {
        generator: "tileset-build", version: "1", binding: "demo",
        inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
      },
    });
    const first = await output(before);
    const initial = await ownership.check(SCENE, [first]);
    ok(initial.ok);
    ok((await ownership.write(initial.check, [first])).ok);
    state.files.set(inputPath, after);
    const revised = await output(after);
    const review = await ownership.check(SCENE, [revised]);
    ok(review.ok);
    const originalReceipt = state.records.get(path)!.slice();
    const manifestHashes = [...state.manifests.keys()].sort();
    const writesBefore = state.writes.length;
    const markerPath = `.tkr-history/scene-build/${await sha256Hex(utf8Encode(path.toLowerCase()))}.pending`;
    const readRecord = state.storage.readRecord;
    let writerReads = 0;
    state.storage.readRecord = async (recordPath) => {
      const receipt = await readRecord(recordPath);
      if (recordPath === path && ++writerReads === 2) {
        if (injectedMarker === "exact-pending") state.pending.add(path);
        else state.files.set(markerPath.toUpperCase(), utf8Encode("pending\\n"));
      }
      return receipt;
    };
    const markPending = state.storage.markPending;
    let markerWrites = 0;
    state.storage.markPending = async (markedPath, guard) => {
      markerWrites += 1;
      return markPending(markedPath, guard);
    };

    const result = await ownership.write(review.check, [revised], [path]);

    equal(result.ok, false);
    equal(result.outcomes[0]!.status, "not-written");
    deepEqual(state.files.get(path), before);
    deepEqual(state.records.get(path), originalReceipt);
    equal(state.pending.has(path), injectedMarker === "exact-pending");
    equal(state.files.has(markerPath.toUpperCase()), injectedMarker === "case-alias");
    equal(markerWrites, 0);
    equal(writerReads, 2);
    deepEqual([...state.manifests.keys()].sort(), manifestHashes);
    deepEqual(state.writes.slice(writesBefore), []);
  });
}

test("receipt recheck follows the asynchronous pending-state lookup", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  const originalReceipt = state.records.get(path)!.slice();
  const intervening = utf8Encode(JSON.stringify({
    ...(JSON.parse(utf8Decode(originalReceipt)) as SceneBuildRecord),
    producer: "Tiles/other.tkrtst",
  }));
  const manifestHashes = [...state.manifests.keys()].sort();
  const writesBefore = state.writes.length;
  const isPending = state.storage.isPending;
  let pendingReads = 0;
  state.storage.isPending = async (pendingPath) => {
    const result = await isPending(pendingPath);
    if (pendingPath === path && ++pendingReads === 2) state.records.set(path, intervening);
    return result;
  };
  const markPending = state.storage.markPending;
  let markerWrites = 0;
  state.storage.markPending = async (pendingPath, guard) => {
    markerWrites += 1;
    return markPending(pendingPath, guard);
  };

  const result = await ownership.write(review.check, [revised], [path]);

  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  ok(result.outcomes[0]!.message.includes("Ownership evidence changed"));
  deepEqual(state.files.get(path), before);
  deepEqual(state.records.get(path), intervening);
  equal(state.pending.has(path), false);
  equal(pendingReads, 2);
  equal(markerWrites, 0);
  deepEqual([...state.manifests.keys()].sort(), manifestHashes);
  deepEqual(state.writes.slice(writesBefore), []);
});

test("receipt recheck follows an authorized case-alias lookup", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before, ".tkr-history/scene-build/placeholder": utf8Encode("history") });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  state.pending.add(path);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  equal(review.check.observations[0]!.pending, true);
  const originalReceipt = state.records.get(path)!.slice();
  const intervening = utf8Encode(JSON.stringify({
    ...(JSON.parse(utf8Decode(originalReceipt)) as SceneBuildRecord),
    producer: "Tiles/other.tkrtst",
  }));
  const manifestHashes = [...state.manifests.keys()].sort();
  const writesBefore = state.writes.length;
  const list = state.fs.list;
  let markerListings = 0;
  state.fs.list = async (folder) => {
    const result = await list(folder);
    if (folder === ".tkr-history/scene-build" && ++markerListings === 2) state.records.set(path, intervening);
    return result;
  };
  const markPending = state.storage.markPending;
  let markerWrites = 0;
  state.storage.markPending = async (pendingPath, guard) => {
    markerWrites += 1;
    return markPending(pendingPath, guard);
  };

  const result = await ownership.write(review.check, [revised], [path]);

  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  ok(result.outcomes[0]!.message.includes("Ownership evidence changed"));
  deepEqual(state.files.get(path), before);
  deepEqual(state.records.get(path), intervening);
  equal(state.pending.has(path), true);
  equal(markerListings, 2);
  equal(markerWrites, 0);
  deepEqual([...state.manifests.keys()].sort(), manifestHashes);
  deepEqual(state.writes.slice(writesBefore), []);
});

test("authorized exact pending marker renamed to case alias before admission is refused", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before, ".tkr-history/scene-build/placeholder": utf8Encode("history") });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  state.pending.add(path);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  equal(review.check.observations[0]!.pending, true);
  const originalReceipt = state.records.get(path)!.slice();
  const manifestHashes = [...state.manifests.keys()].sort();
  const writesBefore = state.writes.length;
  const markerPath = `.tkr-history/scene-build/${await sha256Hex(utf8Encode(path.toLowerCase()))}.pending`;
  const markerName = markerPath.slice(markerPath.lastIndexOf("/") + 1);
  const aliasPath = `${markerPath.slice(0, markerPath.lastIndexOf("/") + 1)}${markerName.toUpperCase()}`;
  const isPending = state.storage.isPending;
  let pendingReads = 0;
  state.storage.isPending = async (pendingPath) => {
    const result = await isPending(pendingPath);
    if (pendingPath === path && ++pendingReads === 3) {
      state.pending.delete(path);
      state.files.set(aliasPath, utf8Encode("pending\\n"));
    }
    return result;
  };
  const markPending = state.storage.markPending;
  let markerWrites = 0;
  state.storage.markPending = async (pendingPath, guard) => {
    markerWrites += 1;
    return markPending(pendingPath, guard);
  };

  const result = await ownership.write(review.check, [revised], [path]);

  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  ok(result.outcomes[0]!.message.includes("case-aliased pending marker"));
  deepEqual(state.files.get(path), before);
  deepEqual(state.records.get(path), originalReceipt);
  equal(state.pending.has(path), false);
  equal(state.files.has(aliasPath), true);
  equal(pendingReads, 3);
  equal(markerWrites, 0);
  deepEqual([...state.manifests.keys()].sort(), manifestHashes);
  deepEqual(state.writes.slice(writesBefore), []);
});

test("receipt changed during manifest lookup does not publish a manifest or output", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  const manifestHashes = [...state.manifests.keys()].sort();
  const writesBefore = state.writes.length;
  const reviewedRecord = JSON.parse(utf8Decode(state.records.get(path)!)) as SceneBuildRecord;
  const intervening = utf8Encode(JSON.stringify({ ...reviewedRecord, producer: "Tiles/other.tkrtst" }));
  const readManifest = state.storage.readManifest;
  state.storage.readManifest = async (hash) => {
    const result = await readManifest(hash);
    if (result.ok && result.value === null) state.records.set(path, intervening);
    return result;
  };

  const result = await ownership.write(review.check, [revised], [path]);

  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  ok(result.outcomes[0]!.message.includes("Ownership evidence changed"));
  deepEqual(state.files.get(path), before);
  deepEqual(state.records.get(path), intervening);
  equal(state.pending.has(path), true);
  deepEqual([...state.manifests.keys()].sort(), manifestHashes);
  deepEqual(state.writes.slice(writesBefore), []);
});

test("receipt changed during manifest publication preserves output and competing receipt", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  const writesBefore = state.writes.length;
  const reviewedRecord = JSON.parse(utf8Decode(state.records.get(path)!)) as SceneBuildRecord;
  const intervening = utf8Encode(JSON.stringify({ ...reviewedRecord, producer: "Tiles/other.tkrtst" }));
  const writeManifest = state.storage.writeManifest;
  state.storage.writeManifest = async (hash, bytes, guard) => {
    const result = await writeManifest(hash, bytes, guard);
    if (result.ok) state.records.set(path, intervening);
    return result;
  };

  const result = await ownership.write(review.check, [revised], [path]);

  deepEqual(state.files.get(path), before);
  deepEqual(state.records.get(path), intervening);
  equal(state.pending.has(path), true);
  equal(state.writes.slice(writesBefore).includes(path), false);
  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  ok(result.outcomes[0]!.message.includes("Ownership evidence changed"));
});

test("a receipt changed during an earlier output publication stops later outputs", async () => {
  const paths = ["Tiles/first.tst", "Tiles/second.tst", "Tiles/third.tst"];
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const outputs = async (bytes: Uint8Array) => {
    const sha256 = await sha256Hex(bytes);
    return paths.map((path) => ({
      path, producer, bytes,
      provenance: {
        generator: "tileset-build", version: "1", binding: "demo",
        inputs: [{ path: inputPath, sha256, byteLength: bytes.byteLength }],
      },
    }));
  };
  const initialOutputs = await outputs(before);
  const initial = await ownership.check(SCENE, initialOutputs);
  ok(initial.ok);
  ok((await ownership.write(initial.check, initialOutputs)).ok);
  state.files.set(inputPath, after);
  const revisedOutputs = await outputs(after);
  const review = await ownership.check(SCENE, revisedOutputs);
  ok(review.ok);
  deepEqual(review.check.conflicts.map(({ kind }) => kind), ["stale", "stale", "stale"]);
  const laterReceipt = state.records.get(paths[2]!)!.slice();
  const reviewedSecond = JSON.parse(utf8Decode(state.records.get(paths[1]!)!)) as SceneBuildRecord;
  const intervening = utf8Encode(JSON.stringify({ ...reviewedSecond, producer: "Tiles/other.tkrtst" }));
  const originalWriteRecord = state.storage.writeRecord;
  state.storage.writeRecord = async (path, bytes, guard) => {
    const result = await originalWriteRecord(path, bytes, guard);
    if (result.ok && path === paths[0]) state.records.set(paths[1]!, intervening);
    return result;
  };
  const result = await ownership.write(review.check, revisedOutputs, paths, async () => ({ ok: true }));
  equal(result.ok, false);
  deepEqual(result.outcomes.map(({ status }) => status), ["written", "not-written", "not-written"]);
  deepEqual(state.files.get(paths[0]!), after);
  deepEqual(state.files.get(paths[1]!), before);
  deepEqual(state.files.get(paths[2]!), before);
  deepEqual(state.records.get(paths[1]!), intervening);
  deepEqual(state.records.get(paths[2]!), laterReceipt);
  equal(state.writes.filter((path) => paths.includes(path)).length, paths.length + 1);
});

test("authorized regeneration succeeds while the reviewed receipt stays unchanged", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  deepEqual(review.check.conflicts.map(({ kind }) => kind), ["stale"]);
  const result = await ownership.write(review.check, [revised], [path], async () => ({ ok: true }));
  equal(result.ok, true);
  deepEqual(state.files.get(path), after);
  const saved = JSON.parse(utf8Decode(state.records.get(path)!)) as SceneBuildRecord;
  equal(saved.producer, producer);
  equal(saved.sha256, await sha256Hex(after));
});
test("destination edits during late receipt revalidation are preserved", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const external = utf8Encode("outside edit during receipt read");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const initialOutput = await output(before);
  const initial = await ownership.check(SCENE, [initialOutput]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [initialOutput])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  const originalReceipt = state.records.get(path)!.slice();
  const originalReadRecord = state.storage.readRecord;
  let writerReads = 0;
  state.storage.readRecord = async (recordPath) => {
    const receipt = await originalReadRecord(recordPath);
    if (recordPath === path && ++writerReads === 5) state.files.set(path, external);
    return receipt;
  };
  const result = await ownership.write(review.check, [revised], [path]);
  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  deepEqual(state.files.get(path), external);
  deepEqual(state.records.get(path), originalReceipt);
  equal(state.writes.filter((entry) => entry === path).length, 1);
});

test("case-folded output sibling appearing during the late receipt read is not overwritten", async () => {
  const path = "Tiles/demo.tst";
  const sibling = "tiles/DEMO.TST";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const outside = utf8Encode("case-folded sibling");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const first = await output(before);
  const initial = await ownership.check(SCENE, [first]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [first])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  const originalReceipt = state.records.get(path)!.slice();
  const originalReadRecord = state.storage.readRecord;
  let writerReads = 0;
  state.storage.readRecord = async (recordPath) => {
    const receipt = await originalReadRecord(recordPath);
    if (recordPath === path && ++writerReads === 5) state.files.set(sibling, outside);
    return receipt;
  };

  const result = await ownership.write(review.check, [revised], [path]);

  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  deepEqual(state.files.get(path), before);
  deepEqual(state.files.get(sibling), outside);
  deepEqual(state.records.get(path), originalReceipt);
  equal(state.writes.filter((entry) => entry === path).length, 1);
});

test("publication state is rechecked after late receipt revalidation", async () => {
  const path = "Tiles/guard.tst";
  const producer = "Tiles/guard.tkrtst";
  const inputPath = "Art/guard.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "guard",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const initialOutput = await output(before);
  const initial = await ownership.check(SCENE, [initialOutput]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [initialOutput])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  const writeManifest = state.storage.writeManifest;
  let manifestPublished = false;
  state.storage.writeManifest = async (hash, bytes, guard) => {
    const result = await writeManifest(hash, bytes, guard);
    if (result.ok) manifestPublished = true;
    return result;
  };
  const read = state.fs.read;
  let destinationReads = 0;
  let publicationInvalid = false;
  state.fs.read = async (readPath) => {
    const result = await read(readPath);
    if (manifestPublished && readPath === path && ++destinationReads === 2) publicationInvalid = true;
    return result;
  };
  const result = await ownership.write(review.check, [revised], [path], undefined, () =>
    publicationInvalid ? { ok: false, message: "authoring state changed" } : { ok: true });
  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "not-written");
  deepEqual(state.files.get(path), before);
  equal(destinationReads, 2);
  equal(state.writes.filter((entry) => entry === path).length, 1);
});

test("late receipt read failure reports its cause and preserves pending partial output", async () => {
  const path = "Tiles/demo.tst";
  const producer = "Tiles/demo.tkrtst";
  const inputPath = "Art/demo.tkrart";
  const before = utf8Encode("old pixels");
  const after = utf8Encode("new pixels");
  const state = setup({ [inputPath]: before });
  const ownership = state.ownership();
  const output = async (bytes: Uint8Array) => ({
    path, producer, bytes,
    provenance: {
      generator: "tileset-build", version: "1", binding: "demo",
      inputs: [{ path: inputPath, sha256: await sha256Hex(bytes), byteLength: bytes.byteLength }],
    },
  });
  const initialOutput = await output(before);
  const initial = await ownership.check(SCENE, [initialOutput]);
  ok(initial.ok);
  ok((await ownership.write(initial.check, [initialOutput])).ok);
  state.files.set(inputPath, after);
  const revised = await output(after);
  const review = await ownership.check(SCENE, [revised]);
  ok(review.ok);
  const originalReceipt = state.records.get(path)!.slice();
  const originalReadRecord = state.storage.readRecord;
  const originalWrite = state.fs.write;
  let outputWritten = false;
  state.fs.write = async (writePath, bytes) => {
    const result = await originalWrite(writePath, bytes);
    if (result.ok && writePath === path) outputWritten = true;
    return result;
  };
  state.storage.readRecord = async (recordPath) =>
    outputWritten && recordPath === path
      ? platformError("io-error", "receipt read failed")
      : originalReadRecord(recordPath);
  const result = await ownership.write(review.check, [revised], [path]);
  equal(result.ok, false);
  equal(result.outcomes[0]!.status, "record-failed");
  equal(result.outcomes[0]!.message, "Output written, but ownership remains pending: Could not recheck ownership receipt for Tiles/demo.tst: receipt read failed.");
  deepEqual(state.files.get(path), after);
  deepEqual(state.records.get(path), originalReceipt);
  equal(state.pending.has(path), true);
});


test("file and ownership-record failures are reported and never trusted on next check", async () => {
  const state = setup();
  const outputs = ["Boards/file-fails.brd", "Boards/record-fails.brd"].map((path) => ({ path, bytes: utf8Encode("built"), provenance: null }));
  state.failures.add("file:Boards/file-fails.brd");
  state.failures.add("record:Boards/record-fails.brd");
  const review = await state.ownership().check(SCENE, outputs);
  ok(review.ok);
  const result = await state.ownership().write(review.check, outputs);
  equal(result.ok, false);
  deepEqual(result.outcomes.map((item) => item.status), ["file-failed", "not-written"]);
  const followup = await state.ownership().check(SCENE, outputs);
  ok(followup.ok);
  deepEqual(followup.check.conflicts.map((item) => item.kind), ["untrusted"]);
  equal(state.records.has(outputs[0]!.path), false);
  equal(state.records.has(outputs[1]!.path), false);
});

test("concurrent coordinators on one project cannot overwrite each other, even when authorized", async () => {
  const base = utf8Encode("unowned base");
  const state = setup({ [OUTPUT]: base });
  const first = state.ownership("project-1");
  const second = createSceneBuildOwnership({
    fs: {
      list: (path) => state.fs.list(path),
      read: (path) => state.fs.read(path),
      write: (path, bytes) => state.fs.write(path, bytes),
    },
    storage: state.storage,
    projectId: "project-1",
    history: { async keep() { return { outcome: "held" as const }; } },
  });
  const firstOutput = { path: OUTPUT, bytes: utf8Encode("first build"), provenance: null };
  const secondOutput = { path: OUTPUT, bytes: utf8Encode("second build"), provenance: null };
  const firstReview = await first.check(SCENE, [firstOutput]);
  const secondReview = await second.check(SCENE, [secondOutput]);
  ok(firstReview.ok && secondReview.ok);
  deepEqual(firstReview.check.conflicts.map((item) => item.kind), ["unowned"]);
  const [firstResult, secondResult] = await Promise.all([
    first.write(firstReview.check, [firstOutput], [OUTPUT]),
    second.write(secondReview.check, [secondOutput], [OUTPUT]),
  ]);
  equal([firstResult.ok, secondResult.ok].filter(Boolean).length, 1);
  equal(state.writes.length, 1);
  equal(state.pending.size, 0);
  const winnerClaimed = firstResult.ok ? firstOutput : secondOutput;
  deepEqual(utf8Decode(state.files.get(OUTPUT)!), utf8Decode(winnerClaimed.bytes));
  const settled = await state.ownership("project-1").check(SCENE, [winnerClaimed]);
  ok(settled.ok);
  deepEqual(settled.check.conflicts, []);
});

test("the input verifier runs inside the project queue, after history retention, and its failure releases the lock", async () => {
  const state = setup({ [OUTPUT]: utf8Encode("base") });
  const output = { path: OUTPUT, bytes: utf8Encode("built"), provenance: null };
  const review = await state.ownership().check(SCENE, [output]);
  ok(review.ok);
  deepEqual(review.check.conflicts.map((item) => item.kind), ["unowned"]);
  const refused = await state.ownership().write(review.check, [output], [OUTPUT], async () => ({ ok: false, message: "scene changed during the build" }));
  equal(refused.ok, false);
  equal(state.history.length, 1);
  equal(state.writes.length, 0);
  equal(state.pending.size, 0);
  const thrown = await state.ownership().write(review.check, [output], [OUTPUT], async () => { throw new Error("verifier crashed"); });
  equal(thrown.ok, false);
  equal(state.writes.length, 0);
  const saved = await state.ownership().write(review.check, [output], [OUTPUT], async () => ({ ok: true }));
  equal(saved.ok, true);
  equal(state.writes.length, 1);
  deepEqual(utf8Decode(state.files.get(OUTPUT)!), "built");

  const first = state.ownership("project-2");
  const second = state.ownership("project-2");
  const a = { path: "Boards/queued-a.brd", bytes: utf8Encode("a"), provenance: null };
  const b = { path: "Boards/queued-b.brd", bytes: utf8Encode("b"), provenance: null };
  const reviewA = await first.check(SCENE, [a]);
  const reviewB = await second.check(SCENE, [b]);
  ok(reviewA.ok && reviewB.ok);
  const entered = deferred();
  const gate = deferred();
  const ahead = first.write(reviewA.check, [a], [], async () => {
    entered.resolve();
    await gate.promise;
    return { ok: true };
  });
  await entered.promise;
  const behind = second.write(reviewB.check, [b], [], async () => ({ ok: true }));
  equal(state.files.has(b.path), false);
  gate.resolve();
  const [aheadResult, behindResult] = await Promise.all([ahead, behind]);
  equal(aheadResult.ok, true);
  equal(behindResult.ok, true);
  equal(state.files.has(a.path), true);
  equal(state.files.has(b.path), true);
});

test("existing spelling is resolved and ambiguous case-folded paths are refused", async () => {
  const state = setup({ "Boards/Cottage.brd": utf8Encode("existing") });
  const requested = { path: "boards/cottage.brd", bytes: utf8Encode("rebuilt"), provenance: null };
  const review = await state.ownership().check(SCENE, [requested]);
  ok(review.ok);
  equal(review.check.observations[0]!.resolvedPath, "Boards/Cottage.brd");
  const written = await state.ownership().write(review.check, [requested], [requested.path]);
  equal(written.ok, true);
  equal(state.files.has("boards/cottage.brd"), false);
  deepEqual(utf8Decode(state.files.get("Boards/Cottage.brd")!), "rebuilt");
  const settled = await state.ownership().check(SCENE, [{ path: "BOARDS/COTTAGE.BRD", bytes: requested.bytes, provenance: null }]);
  ok(settled.ok);
  deepEqual(settled.check.conflicts, []);
  equal(settled.check.observations[0]!.resolvedPath, "Boards/Cottage.brd");

  const collided = setup({ "Boards/Out.brd": utf8Encode("one"), "Boards/OUT.brd": utf8Encode("two") });
  const ambiguous = await collided.ownership().check(SCENE, [{ path: "Boards/out.brd", bytes: utf8Encode("built"), provenance: null }]);
  equal(ambiguous.ok, false);
  const ambiguousFolder = setup({ "Boards/Out.brd": utf8Encode("one"), "boards/Other.brd": utf8Encode("two") });
  equal((await ambiguousFolder.ownership().check(SCENE, [{ path: "BOARDS/Out.brd", bytes: utf8Encode("built"), provenance: null }])).ok, false);
  const duplicateSpelling = await state.ownership().check(SCENE, [
    { path: "Boards/Cottage.brd", bytes: requested.bytes, provenance: null },
    { path: "boards/cottage.brd", bytes: requested.bytes, provenance: null },
  ]);
  equal(duplicateSpelling.ok, false);
  equal(collided.writes.length, 0);
});

test("managed output receipts refresh metadata for changed inputs and are reusable across scenes", async () => {
  const inputPath = "Art/pond.tkrart";
  const inputBytes = utf8Encode("source revision one");
  const state = setup({ [inputPath]: inputBytes });
  const producer = "Tilesets/water.tkrtst";
  const firstScene = "Boards/first.tkrscn";
  const secondScene = "Boards/second.tkrscn";
  const outputBytes = utf8Encode("unchanged generated bytes");
  const outputPaths = ["Tilesets/water.tst", "Tilesets/water.tan"];
  const oldProvenance = { generator: "tileset-build", version: "3", binding: "water-v1", inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] };
  const outputs = outputPaths.map((path) => ({ path, bytes: outputBytes, producer, provenance: oldProvenance }));
  const ownership = state.ownership();

  const initial = await ownership.check(firstScene, outputs);
  ok(initial.ok);
  const built = await ownership.write(initial.check, outputs);
  ok(built.ok);
  deepEqual(built.outcomes.map(({ status }) => status), ["written", "written"]);
  equal(state.manifests.size, 1);
  ok((await verifyFreshness(state, firstScene, outputs)).ok);
  deepEqual(state.boundedReads.map(({ path, maxBytes }) => ({ path, maxBytes })), [{ path: inputPath, maxBytes: inputBytes.byteLength }]);
  ok(!(await verifyFreshness(state, firstScene, outputs.map((output) => ({ ...output, producer: "Tilesets/other.tkrtst" })))).ok);
  const beforeReuseWrites = state.writes.length;
  const secondSceneOutputs = outputPaths.map((path) => ({ path, bytes: outputBytes, producer, provenance: oldProvenance }));
  const sharedReview = await ownership.check(secondScene, secondSceneOutputs);
  ok(sharedReview.ok);
  const shared = await ownership.write(sharedReview.check, secondSceneOutputs);
  ok(shared.ok);
  deepEqual(shared.outcomes.map(({ status }) => status), ["shared", "shared"]);
  equal(state.writes.length, beforeReuseWrites);
  equal(state.history.length, 0);
  ok((await verifyFreshness(state, secondScene, secondSceneOutputs)).ok);

  const newInputBytes = utf8Encode("source revision two");
  state.files.set(inputPath, newInputBytes);
  const newProvenance = { ...oldProvenance, binding: "water-v2", inputs: [{ path: inputPath, sha256: await sha256Hex(newInputBytes), byteLength: newInputBytes.byteLength }] };
  const refreshedOutputs = outputPaths.map((path) => ({ path, bytes: outputBytes, producer, provenance: newProvenance }));
  ok(!(await verifyFreshness(state, secondScene, refreshedOutputs)).ok);
  const refreshedReview = await ownership.check(secondScene, refreshedOutputs);
  ok(refreshedReview.ok);
  deepEqual(refreshedReview.check.conflicts.map(({ path, kind }) => [path, kind]), outputPaths.map((path) => [path, "stale"]));
  const beforeApproval = await ownership.write(refreshedReview.check, refreshedOutputs);
  equal(beforeApproval.ok, false);
  equal(state.writes.length, beforeReuseWrites);
  const refreshed = await ownership.write(refreshedReview.check, refreshedOutputs, outputPaths);
  ok(refreshed.ok);
  equal(state.manifests.size, 2);
  ok((await verifyFreshness(state, secondScene, refreshedOutputs)).ok);

  const firstReceipt = JSON.parse(utf8Decode(state.records.get(outputPaths[0]!)!)) as { provenanceHash: string };
  state.manifests.set(firstReceipt.provenanceHash, utf8Encode("tampered"));
  ok(!(await verifyFreshness(state, secondScene, refreshedOutputs)).ok);
});
test("changed managed provenance marks intact output stale and requires reviewed regeneration", async () => {
  const inputPath = "Art/house.tkrart";
  const firstInput = utf8Encode("shared source revision one");
  const secondInput = utf8Encode("shared source revision two");
  const firstOutput = utf8Encode("generated pixels one");
  const secondOutput = utf8Encode("generated pixels two");
  const state = setup({ [inputPath]: firstInput });
  const path = "Tiles/house.tst";
  const producer = "Tiles/house.tkrtst";
  const firstProvenance = {
    generator: "tileset-build", version: "3", binding: "house-v1",
    inputs: [{ path: inputPath, sha256: await sha256Hex(firstInput), byteLength: firstInput.byteLength }],
  };
  const first = { path, bytes: firstOutput, producer, provenance: firstProvenance };
  const initial = await state.ownership().check(SCENE, [first]);
  ok(initial.ok);
  const built = await state.ownership().write(initial.check, [first]);
  ok(built.ok);

  state.files.set(inputPath, secondInput);
  const secondProvenance = {
    ...firstProvenance, binding: "house-v2",
    inputs: [{ path: inputPath, sha256: await sha256Hex(secondInput), byteLength: secondInput.byteLength }],
  };
  const second = { path, bytes: secondOutput, producer, provenance: secondProvenance };
  const stale = await state.ownership().check(SCENE, [second]);
  ok(stale.ok);
  deepEqual(stale.check.conflicts.map(({ path: conflictPath, kind }) => [conflictPath, kind]), [[path, "stale"]]);
  equal(stale.check.observations[0]?.skipReason, null);

  const declined = await state.ownership().write(stale.check, [second]);
  equal(declined.ok, false);
  deepEqual(state.files.get(path), firstOutput);
  equal(state.writes.filter((written) => written === path).length, 1);

  const approved = await state.ownership().write(stale.check, [second], [path]);
  ok(approved.ok);
  deepEqual(state.files.get(path), secondOutput);
  ok((await verifyFreshness(state, SCENE, [second])).ok);
});

test("managed receipt manifest failure stops later outputs and leaves pending ownership truthful", async () => {
  const inputPath = "Art/roof.tkrart";
  const inputBytes = utf8Encode("roof");
  const state = setup({ [inputPath]: inputBytes });
  const provenance = {
    generator: "tile-build",
    version: "1",
    binding: "roof-tile",
    inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }],
  };
  const manifest = {
    producer: "Tiles/roof.tkrtst",
    generator: provenance.generator,
    version: provenance.version,
    binding: provenance.binding,
    inputs: provenance.inputs,
  };
  const manifestHash = await sha256Hex(utf8Encode(`${JSON.stringify(manifest)}\n`));
  state.failures.add(`manifest:${manifestHash}`);
  const outputs = ["Tiles/roof.tst", "Tiles/roof.tan"].map((path) => ({
    path, bytes: utf8Encode("same"), producer: "Tiles/roof.tkrtst", provenance,
  }));
  const ownership = state.ownership();
  const checked = await ownership.check(SCENE, outputs);
  ok(checked.ok);
  const result = await ownership.write(checked.check, outputs);
  equal(result.ok, false);
  deepEqual(result.outcomes.map(({ status }) => status), ["record-failed", "not-written"]);
  equal(state.files.has(outputs[0]!.path), false);
  equal(state.files.has(outputs[1]!.path), false);
  equal(state.pending.has(outputs[0]!.path), true);
  equal(state.pending.has(outputs[1]!.path), false);
});

test("managed freshness rejects v2 ownership and pending or externally changed outputs", async () => {
  const inputPath = "Art/leaf.tkrart";
  const inputBytes = utf8Encode("leaf");
  const outputBytes = utf8Encode("built leaf tile");
  const state = setup({ [inputPath]: inputBytes, [OUTPUT]: outputBytes });
  const provenance = { generator: "tile-build", version: "1", binding: "leaf", inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] };
  const output = { path: OUTPUT, bytes: outputBytes, provenance };
  await persistBaseline(state.records, SCENE, OUTPUT, outputBytes);
  ok(!(await verifyFreshness(state, SCENE, [output])).ok);
  const check = await state.ownership().check(SCENE, [output]);
  ok(check.ok);
  const upgraded = await state.ownership().write(check.check, [output], [OUTPUT]);
  ok(upgraded.ok);
  ok((await verifyFreshness(state, SCENE, [output])).ok);
  state.pending.add(OUTPUT);
  ok(!(await verifyFreshness(state, SCENE, [output])).ok);
  state.pending.clear();
  state.files.set(OUTPUT, utf8Encode("external edit"));
  ok(!(await verifyFreshness(state, SCENE, [output])).ok);
});

test("receipt-write and pending-clear failures stop the output prefix and preserve pending markers", async () => {
  for (const failedStep of ["record", "clear"] as const) {
    const inputPath = "Art/rug.tkrart";
    const inputBytes = utf8Encode("rug art");
    const firstPath = `Tiles/rug-${failedStep}.tst`;
    const secondPath = `Tiles/rug-${failedStep}.tan`;
    const state = setup({ [inputPath]: inputBytes });
    const provenance = { generator: "tile-build", version: "1", binding: "rug", inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] };
    const outputs = [firstPath, secondPath].map((path) => ({ path, bytes: utf8Encode("rug tile"), producer: "Tiles/rug.tkrtst", provenance }));
    state.failures.add(`${failedStep}:${firstPath}`);
    const ownership = state.ownership();
    const review = await ownership.check(SCENE, outputs);
    ok(review.ok);
    const result = await ownership.write(review.check, outputs);
    equal(result.ok, false);
    deepEqual(result.outcomes.map(({ status }) => status), ["record-failed", "not-written"]);
    equal(state.pending.has(firstPath), true);
    equal(state.pending.has(secondPath), false);
    equal(state.files.has(secondPath), false);
    equal(state.writes.filter((path) => path === secondPath).length, 0);
  }
});

test("deferred ownership write uses the captured provenance request", async () => {
  const inputPath = "Art/captured.tkrart";
  const inputBytes = utf8Encode("captured source");
  const state = setup({ [inputPath]: inputBytes });
  const provenance = { generator: "tile-build", version: "1", binding: "captured", inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] };
  const captured = { path: "Tiles/captured.tst", bytes: utf8Encode("captured output"), provenance };
  const ownership = state.ownership("capture-project");
  const review = await ownership.check(SCENE, [captured]);
  ok(review.ok);
  const entered = deferred();
  const release = deferred();
  const writing = ownership.write(review.check, [captured], [], async () => {
    entered.resolve();
    await release.promise;
    return { ok: true };
  });
  await entered.promise;
  provenance.inputs[0]!.sha256 = "f".repeat(64);
  release.resolve();
  const result = await writing;
  ok(result.ok);
  const immutable = { ...captured, provenance: { ...provenance, inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] } };
  ok((await verifyFreshness(state, SCENE, [immutable])).ok);
});

test("managed provenance rejects invalid digests and case-folded duplicate inputs", async () => {
  const state = setup();
  const invalidDigest = {
    generator: "tile-build",
    version: "1",
    binding: "invalid",
    inputs: [{ path: "Art/one.tkrart", sha256: "not-a-digest", byteLength: 1 }],
  };
  const duplicateInputs = {
    generator: "tile-build",
    version: "1",
    binding: "duplicate",
    inputs: [
      { path: "Art/one.tkrart", sha256: "a".repeat(64), byteLength: 1 },
      { path: "art/ONE.tkrart", sha256: "b".repeat(64), byteLength: 1 },
    ],
  };
  for (const provenance of [invalidDigest, duplicateInputs]) {
    const result = await state.ownership().check(SCENE, [{ path: OUTPUT, bytes: utf8Encode("built"), provenance }]);
    equal(result.ok, false);
  }
  equal(state.writes.length, 0);
});
test("managed freshness refuses input growth with the compile-time byte bound", async () => {
  const inputPath = "Art/bounded.tkrart";
  const inputBytes = utf8Encode("four");
  const outputBytes = utf8Encode("built");
  const state = setup({ [inputPath]: inputBytes, [OUTPUT]: outputBytes });
  const provenance = { generator: "tile-build", version: "1", binding: "bounded", inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] };
  const output = { path: OUTPUT, bytes: outputBytes, provenance };
  const review = await state.ownership().check(SCENE, [output]);
  ok(review.ok);
  ok((await state.ownership().write(review.check, [output], [OUTPUT])).ok);
  state.boundedReads.length = 0;
  state.reads.length = 0;
  state.files.set(inputPath, utf8Encode("file grew after compile"));
  const result = await verifyFreshness(state, SCENE, [output]);
  equal(result.ok, false);
  deepEqual(state.boundedReads, [{ path: inputPath, maxBytes: inputBytes.byteLength }]);
  equal(state.reads.includes(inputPath), false);
});

test("producer identity keys shared manifest snapshots and freshness input reads are deduplicated", async () => {
  const inputPath = "Art/shared.tkrart";
  const inputBytes = utf8Encode("same managed source");
  const state = setup({ [inputPath]: inputBytes });
  const provenance = { generator: "tile-build", version: "1", binding: "shared", inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] };
  const outputs = [
    { path: "Tiles/first.tst", bytes: utf8Encode("same output"), producer: "Tiles/first.tkrtst", provenance },
    { path: "Tiles/second.tst", bytes: utf8Encode("same output"), producer: "Tiles/second.tkrtst", provenance },
  ];
  const ownership = state.ownership();
  const review = await ownership.check(SCENE, outputs);
  ok(review.ok);
  const written = await ownership.write(review.check, outputs);
  ok(written.ok);
  equal(state.manifests.size, 2);
  const receipts = outputs.map(({ path }) => JSON.parse(utf8Decode(state.records.get(path)!)) as { producer: string; provenanceHash: string });
  deepEqual(receipts.map(({ producer }) => producer), ["Tiles/first.tkrtst", "Tiles/second.tkrtst"]);
  ok(receipts[0]!.provenanceHash !== receipts[1]!.provenanceHash);
  const verified = await verifyFreshness(state, SCENE, outputs);
  ok(verified.ok);
  deepEqual(state.boundedReads, [{ path: inputPath, maxBytes: inputBytes.byteLength }]);
});

test("managed freshness stops after cancellation and ordinary outputs remain skipped", async () => {
  const inputPath = "Art/cancel.tkrart";
  const inputBytes = utf8Encode("cancel source");
  const outputBytes = utf8Encode("cancel output");
  const state = setup({ [inputPath]: inputBytes, [OUTPUT]: outputBytes });
  const provenance = { generator: "tile-build", version: "1", binding: "cancel", inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] };
  const output = { path: OUTPUT, bytes: outputBytes, provenance };
  const review = await state.ownership().check(SCENE, [output]);
  ok(review.ok);
  ok((await state.ownership().write(review.check, [output], [OUTPUT])).ok);
  let aborted = false;
  const signal: ReadSignal = { get aborted() { return aborted; }, addEventListener() {}, removeEventListener() {} };
  const readBounded = state.fs.readProjectBounded;
  state.fs.readProjectBounded = async (projectId, path, maxBytes, readSignal) => {
    const result = await readBounded(projectId, path, maxBytes, readSignal);
    aborted = true;
    return result;
  };
  const cancelled = await verifyFreshness(state, SCENE, [output], signal);
  equal(cancelled.ok, false);
  ok(!cancelled.ok && cancelled.message.includes("cancelled"));
  equal(state.boundedReads.length, 1);

  const stoppedSignal: ReadSignal = { get aborted() { return true; }, addEventListener() {}, removeEventListener() {} };
  state.reads.length = 0;
  state.boundedReads.length = 0;
  const ordinary = await verifyFreshness(state, SCENE, [{ path: OUTPUT, bytes: outputBytes, provenance: null }], stoppedSignal);
  ok(ordinary.ok);
  equal(state.reads.length, 0);
  equal(state.boundedReads.length, 0);
});
test("managed freshness freezes exact ownership bytes and pending absence for every mixed output", async () => {
  const inputPath = "Art/mixed.tkrart";
  const inputBytes = utf8Encode("mixed source");
  const managedPath = "Tiles/mixed.tst";
  const ordinaryPath = "Tiles/mixed.png";
  const outputBytes = utf8Encode("mixed output");
  const state = setup({ [inputPath]: inputBytes });
  const provenance = { generator: "tile-build", version: "1", binding: "mixed", inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] };
  const outputs = [
    { path: managedPath, bytes: outputBytes, producer: "Tiles/mixed.tkrtst", provenance },
    { path: ordinaryPath, bytes: outputBytes, producer: "Tiles/mixed.tkrtst", provenance: null },
  ];
  const ownership = state.ownership();
  const review = await ownership.check(SCENE, outputs);
  ok(review.ok);
  ok((await ownership.write(review.check, outputs)).ok);
  const verified = await verifyFreshness(state, SCENE, outputs);
  ok(verified.ok);
  const expected = new Map(verified.expectedFiles.map((file) => [file.path, file]));
  const receiptPath = async (path: string) => `.tkr-history/scene-build/${await sha256Hex(utf8Encode(path.toLowerCase()))}.json`;
  for (const path of [managedPath, ordinaryPath]) {
    const evidencePath = await receiptPath(path);
    const bytes = state.records.get(path)!;
    equal(expected.get(evidencePath)?.sha256, await sha256Hex(bytes));
    equal(expected.get(evidencePath)?.readLimit, bytes.byteLength);
    const pendingPath = evidencePath.replace(/\.json$/, ".pending");
    deepEqual(expected.get(pendingPath), { path: pendingPath, sha256: null, readLimit: null });
  }
  const managedRecord = JSON.parse(utf8Decode(state.records.get(managedPath)!)) as { provenanceHash: string };
  const manifestPath = `.tkr-history/scene-build/inputs/${managedRecord.provenanceHash}.json`;
  const manifestBytes = state.manifests.get(managedRecord.provenanceHash)!;
  equal(expected.get(manifestPath)?.sha256, await sha256Hex(manifestBytes));
  equal(expected.get(manifestPath)?.readLimit, manifestBytes.byteLength);

  state.pending.add(ordinaryPath);
  equal((await verifyFreshness(state, SCENE, outputs)).ok, false);
  state.pending.delete(ordinaryPath);
  state.records.delete(ordinaryPath);
  equal((await verifyFreshness(state, SCENE, outputs)).ok, false);
});
test("mixed managed builds reject ordinary-output receipt and pending-clear failures", async () => {
  for (const failedStep of ["record", "clear"] as const) {
    const inputPath = "Art/mixed-failure.tkrart";
    const inputBytes = utf8Encode("mixed failure source");
    const state = setup({ [inputPath]: inputBytes });
    const managedPath = `Tiles/mixed-${failedStep}.tst`;
    const ordinaryPath = `Tiles/mixed-${failedStep}.png`;
    const provenance = { generator: "tile-build", version: "1", binding: failedStep, inputs: [{ path: inputPath, sha256: await sha256Hex(inputBytes), byteLength: inputBytes.byteLength }] };
    const outputs = [
      { path: managedPath, bytes: utf8Encode("managed output"), producer: "Tiles/mixed.tkrtst", provenance },
      { path: ordinaryPath, bytes: utf8Encode("ordinary output"), producer: "Tiles/mixed.tkrtst", provenance: null },
    ];
    state.failures.add(`${failedStep}:${ordinaryPath}`);
    const ownership = state.ownership();
    const review = await ownership.check(SCENE, outputs);
    ok(review.ok);
    const result = await ownership.write(review.check, outputs);
    equal(result.ok, false);
    deepEqual(result.outcomes.map(({ status }) => status), ["written", "record-failed"]);
    equal(state.pending.has(ordinaryPath), true);
    equal((await verifyFreshness(state, SCENE, outputs)).ok, false);
  }
});

test("an unchanged-output recheck cannot report success after its authoring guard is invalidated", async () => {
  const bytes = utf8Encode("already built");
  const state = setup({ [OUTPUT]: bytes });
  await persistBaseline(state.records, SCENE, OUTPUT, bytes);
  const ownership = state.ownership();
  const outputs = [{ path: OUTPUT, bytes, provenance: null }];
  const review = await ownership.check(SCENE, outputs);
  ok(review.ok);
  let armed = false;
  let current = true;
  const read = state.fs.read;
  state.fs.read = async (path) => {
    const result = await read(path);
    if (armed && path === OUTPUT) current = false;
    return result;
  };
  const result = await ownership.write(
    review.check,
    outputs,
    [],
    async () => { armed = true; return { ok: true }; },
    () => current ? { ok: true } : { ok: false, message: "Related artwork became dirty." },
  );
  equal(result.ok, false);
  deepEqual(result.outcomes.map(({ status }) => status), ["not-written"]);
  equal(state.writes.length, 0);
  equal(state.pending.size, 0);
});

test("real ownership storage rejects microtask-invalidated pending, receipt, and pending-clear mutations", async () => {
  const state = setup();
  const storage = createSceneBuildOwnershipStorage(state.fs);
  const path = "Boards/microtask.brd";
  const invalidatedGuard = () => {
    let valid = true;
    queueMicrotask(() => { valid = false; });
    return () => valid ? { ok: true } as const : { ok: false, message: "publication invalidated" } as const;
  };

  const pendingResult = await storage.markPending(path, invalidatedGuard());
  equal(pendingResult.ok, false);
  equal(state.writes.length, 0);

  const receiptResult = await storage.writeRecord(path, utf8Encode("{}"), invalidatedGuard());
  equal(receiptResult.ok, false);
  equal(state.writes.length, 0);

  ok((await storage.markPending(path, null)).ok);
  const markerPath = state.writes[0]!;
  const clearResult = await storage.clearPending(path, invalidatedGuard());
  equal(clearResult.ok, false);
  equal(state.files.has(markerPath), true);
});

test("unchanged outputs are rejected when pending or managed receipt evidence changes during input verification", async () => {
  for (const invalidation of ["ordinary-pending", "manifest-missing"] as const) {
    const inputPath = `Art/${invalidation}.tkrart`;
    const input = utf8Encode("source");
    const state = setup({ [inputPath]: input });
    const managed = `Tiles/${invalidation}.tst`;
    const ordinary = `Tiles/${invalidation}.png`;
    const provenance = { generator: "tile-build", version: "1", binding: invalidation, inputs: [{ path: inputPath, sha256: await sha256Hex(input), byteLength: input.byteLength }] };
    const outputs = [
      { path: managed, bytes: utf8Encode("managed"), producer: "Tiles/owner.tkrtst", provenance },
      { path: ordinary, bytes: utf8Encode("ordinary"), producer: "Tiles/owner.tkrtst", provenance: null },
    ];
    const ownership = state.ownership();
    const initial = await ownership.check(SCENE, outputs);
    ok(initial.ok);
    ok((await ownership.write(initial.check, outputs)).ok);
    const review = await ownership.check(SCENE, outputs);
    ok(review.ok);
    const priorWrites = state.writes.length;
    const result = await ownership.write(review.check, outputs, [], async () => {
      if (invalidation === "ordinary-pending") state.pending.add(ordinary);
      else state.manifests.clear();
      return { ok: true };
    });
    equal(result.ok, false);
    deepEqual(result.outcomes.map(({ status }) => status), ["not-written", "not-written"]);
    equal(state.writes.length, priorWrites);
  }
});

test("managed freshness treats case-folded pending file and directory aliases as present", async () => {
  const inputPath = "Art/case-alias.tkrart";
  const input = utf8Encode("case alias source");
  const outputBytes = utf8Encode("built output");
  const state = setup({ [inputPath]: input, [OUTPUT]: outputBytes });
  const provenance = { generator: "tile-build", version: "1", binding: "case-alias", inputs: [{ path: inputPath, sha256: await sha256Hex(input), byteLength: input.byteLength }] };
  const outputs = [{ path: OUTPUT, bytes: outputBytes, provenance }];
  const ownership = state.ownership();
  const review = await ownership.check(SCENE, outputs);
  ok(review.ok);
  ok((await ownership.write(review.check, outputs, [OUTPUT])).ok);
  const marker = `.tkr-history/scene-build/${await sha256Hex(utf8Encode(OUTPUT.toLowerCase()))}.pending`;

  state.files.set(marker.toUpperCase(), utf8Encode("pending"));
  equal((await verifyFreshness(state, SCENE, outputs)).ok, false);
  state.files.delete(marker.toUpperCase());

  state.files.set(`${marker.toUpperCase()}/child`, utf8Encode("directory"));
  equal((await verifyFreshness(state, SCENE, outputs)).ok, false);
  state.files.delete(`${marker.toUpperCase()}/child`);

  state.files.set(marker, utf8Encode("pending"));
  state.files.set(marker.toUpperCase(), utf8Encode("pending"));
  const ambiguous = await verifyFreshness(state, SCENE, outputs);
  equal(ambiguous.ok, false);
  ok(!ambiguous.ok && ambiguous.message.includes("ambiguous"));
});

test("save detects a case-aliased pending marker and refuses without authorization", async () => {
  const bytes = utf8Encode("already built");
  const state = setup({ [OUTPUT]: bytes });
  await persistBaseline(state.records, SCENE, OUTPUT, bytes);
  const marker = `.tkr-history/scene-build/${await sha256Hex(utf8Encode(OUTPUT.toLowerCase()))}.pending`;
  state.files.set(marker.toUpperCase(), utf8Encode("pending\n"));
  const outputs = [{ path: OUTPUT, bytes: utf8Encode("replacement"), provenance: null }];
  const ownership = state.ownership();
  const review = await ownership.check(SCENE, outputs);
  ok(review.ok);
  equal(review.check.observations[0]!.pending, true);
  const result = await ownership.write(review.check, outputs);
  equal(result.ok, false);
  equal(state.writes.length, 0);
  equal(state.pending.size, 0);
  const authorized = await ownership.write(review.check, outputs, [OUTPUT]);
  equal(authorized.ok, false);
  ok(!authorized.ok && authorized.outcomes[0]?.message.includes("case-aliased pending marker"));
  deepEqual(state.files.get(OUTPUT), bytes);
  equal(state.files.has(marker.toUpperCase()), true);
});

test("explicitly authorized recovery clears pending state that was present in the reviewed snapshot", async () => {
  const previous = utf8Encode("partial output");
  const replacement = utf8Encode("recovered output");
  const state = setup({ [OUTPUT]: previous });
  await persistBaseline(state.records, SCENE, OUTPUT, previous);
  state.pending.add(OUTPUT);
  const outputs = [{ path: OUTPUT, bytes: replacement, provenance: null }];
  const ownership = state.ownership();
  const review = await ownership.check(SCENE, outputs);
  ok(review.ok);
  equal(review.check.observations[0]!.pending, true);
  const recovered = await ownership.write(review.check, outputs, [OUTPUT]);
  equal(recovered.ok, true);
  equal(state.pending.has(OUTPUT), false);
  deepEqual(state.files.get(OUTPUT), replacement);
});

for (const reuse of ["unchanged", "shared"] as const) {
  for (const invalidation of ["none", "receipt-missing", "receipt-changed", "manifest-missing", "manifest-changed"] as const) {
    test(`${reuse} output rechecks ${invalidation} evidence after an earlier output is published`, async () => {
      const inputPath = "Art/reused.tkrart";
      const input = utf8Encode("managed source");
      const state = setup({ [inputPath]: input });
      const first = "Tiles/first.tst";
      const middle = "Tiles/reused.tst";
      const last = "Tiles/last.tst";
      const provenance = {
        generator: "tile-build", version: "1", binding: "reuse",
        inputs: [{ path: inputPath, sha256: await sha256Hex(input), byteLength: input.byteLength }],
      };
      const original: readonly SceneBuildOutput[] = [
        { path: first, bytes: utf8Encode("first before"), producer: "Tiles/owner.tkrtst", provenance: null },
        { path: middle, bytes: utf8Encode("reused"), producer: "Tiles/owner.tkrtst", provenance },
        { path: last, bytes: utf8Encode("last before"), producer: "Tiles/owner.tkrtst", provenance: null },
      ];
      const ownership = state.ownership();
      const initial = await ownership.check(SCENE, original);
      ok(initial.ok);
      ok((await ownership.write(initial.check, original)).ok);
      const receipt = JSON.parse(utf8Decode(state.records.get(middle)!)) as SceneBuildRecord;
      ok(receipt.provenanceHash !== null);
      if (reuse === "shared") state.records.set(middle, utf8Encode(JSON.stringify({ ...receipt, scene: "Boards/other.tkrscn" })));
      const outputs = original.map((output) => output.path === middle ? output : { ...output, bytes: utf8Encode(`${output.path} after`) });
      const review = await ownership.check(SCENE, outputs);
      ok(review.ok);
      equal(review.check.observations[1]!.skipReason, reuse);
      const writesBefore = state.writes.length;
      const writeRecord = state.storage.writeRecord;
      state.storage.writeRecord = async (path, bytes, guard) => {
        const result = await writeRecord(path, bytes, guard);
        if (result.ok && path === first) {
          if (invalidation === "receipt-missing") state.records.delete(middle);
          if (invalidation === "receipt-changed") state.records.set(middle, utf8Encode(JSON.stringify({ ...receipt, scene: "Boards/replaced.tkrscn" })));
          if (invalidation === "manifest-missing") state.manifests.delete(receipt.provenanceHash!);
          if (invalidation === "manifest-changed") state.manifests.set(receipt.provenanceHash!, utf8Encode("contradictory manifest"));
        }
        return result;
      };
      const result = await ownership.write(review.check, outputs);
      equal(result.ok, invalidation === "none");
      deepEqual(result.outcomes.map(({ status }) => status), invalidation === "none"
        ? ["written", reuse, "written"]
        : ["written", "not-written", "not-written"]);
      deepEqual(state.writes.slice(writesBefore), invalidation === "none" ? [first, last] : [first]);
      deepEqual(state.files.get(middle), original[1]!.bytes);
      deepEqual(state.files.get(last), invalidation === "none" ? outputs[2]!.bytes : original[2]!.bytes);
    });
  }
}
