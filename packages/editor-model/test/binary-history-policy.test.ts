import { deepEqual, equal, ok, throws } from "node:assert/strict";
import { test } from "node:test";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { BinaryDocument, createBinaryDocument, retireSavedDocumentUndo, type BinaryHistoryPolicy, type DocumentCodec } from "../src/binary-document.ts";
import { findBinaryDocumentRetainedResource, readBinaryDocumentModel } from "../src/binary-document-internal.ts";
import { createDocumentIdentity } from "../src/identity.ts";

type Model = { readonly value: number; readonly blocked: boolean; readonly privateBytes: Uint8Array | null };
type Command = { readonly type: "set"; readonly value: number; readonly blocked: boolean; readonly resources: readonly Uint8Array[] };
type Summary = { readonly type: "set"; readonly value: number };
const path = "Art/history.fixture";
const identity = createDocumentIdentity("memory-project", path);

function fixture(limits: readonly number[] | null = [8, 8], capture: ((command: Command) => Command | null) | null = null) {
  const host = createMemoryPlatformServices({ files: { [path]: Uint8Array.of(0) } });
  let captures = 0;
  const codec: DocumentCodec<Model, Command, { readonly value: number; readonly sample: number }> = {
    kind: "history-fixture",
    read(bytes) { return { ok: true, value: { value: bytes[0]!, blocked: false, privateBytes: null }, warnings: [] }; },
    write(model) {
      return model.blocked
        ? { ok: false, error: { offset: 0, section: "docs/editor-features.md#native-artwork-pixel-editing", message: "Pending pixels cannot be published." } }
        : { ok: true, value: Uint8Array.of(model.value), warnings: [] };
    },
    readOnlyReason: () => null,
    isCommand(value): value is Command { return typeof value === "object" && value !== null && "type" in value && value.type === "set"; },
    captureStandalone(command) { captures += 1; return capture?.(command) ?? null; },
    apply: (_model, command) => ({ value: command.value, blocked: command.blocked, privateBytes: command.resources[0] ?? null }),
    label: (command) => `Set ${command.value}`,
    refuse: (next, _command, previous) => next.value === previous.value && next.blocked === previous.blocked
      ? { reason: "invalid", unchanged: true, message: "Unchanged." } : null,
    summary: (model) => String(model.value),
    fields: (model) => ({ value: model.value, sample: model.privateBytes?.[0] ?? 0 }),
  };
  const policy: BinaryHistoryPolicy<Model, Command, Summary> = {
    project: (command) => Object.freeze({ type: command.type, value: command.value }),
    retained: limits === null ? null : {
      limits,
      measure: (_model, command) => ({
        charge: [0, 1],
        *resources() {
          for (const bytes of command.resources) yield { identity: bytes.buffer, charge: [bytes.buffer.byteLength, 0] };
        },
      }),
      measureRestore: () => ({ charge: [0, 1], resources: () => [] }),
    },
  };
  const opened = createBinaryDocument(codec, host.fs, identity, Uint8Array.of(0), policy);
  ok(opened.ok);
  return { doc: opened.document, host, codec, captures: () => captures };
}

function change(value: number, resources: readonly Uint8Array[] = [], blocked = false): Command {
  return { type: "set", value, resources, blocked };
}

test("shared backing buffers are charged once and admission refuses before capture or redo loss", () => {
  const { doc, captures } = fixture([4, 3]);
  const base = Uint8Array.of(1, 2, 3, 4);
  ok(doc.apply(change(1, [base, base.subarray(1)])).ok);
  ok(doc.apply(change(2, [base])).ok);
  equal(doc.getSnapshot().value, 2);
  ok(doc.undo().ok);
  const before = doc.getSnapshot();
  const captureCount = captures();
  const refused = doc.apply(change(3, [new Uint8Array(5)]));
  ok(!refused.ok);
  equal(captures(), captureCount, "over-budget commands never reach the capture callback");
  equal(doc.getSnapshot(), before, "refusal leaves the snapshot and redo branch intact");
  ok(doc.redo().ok);
  equal(doc.getSnapshot().value, 2);
  ok(doc.apply(change(3)).ok);
  ok(!doc.restoreVersion(Uint8Array.of(9)).ok, "restore records cannot bypass the command limit");
  equal(doc.getSnapshot().value, 3);
});

test("branch replacement releases only abandoned allocations even while old public snapshots live", () => {
  const { doc } = fixture([8, 8]);
  const a = new Uint8Array(4), b = new Uint8Array(4), c = new Uint8Array(4);
  ok(doc.apply(change(1, [a])).ok);
  ok(doc.apply(change(2, [b])).ok);
  const old = doc.getSnapshot();
  ok(doc.undo().ok);
  ok(doc.apply(change(3, [c])).ok, "the replaced redo allocation is deducted before admission");
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === b.buffer), null);
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === a.buffer), a.buffer);
  equal(doc.getSnapshot().canRedo, false);
  deepEqual(old.edits.map((entry) => entry.command), [{ type: "set", value: 1 }, { type: "set", value: 2 }]);
  deepEqual(doc.getSnapshot().edits.map((entry) => entry.command), [{ type: "set", value: 1 }, { type: "set", value: 3 }]);
  ok(!doc.apply(change(4, [b])).ok, "the retained prefix and replacement still consume their capacity");
});

test("duplicate shared inventories survive partial retirement and release on explicit revert", async () => {
  const { doc } = fixture([4, 8]);
  const a = new Uint8Array(4), b = new Uint8Array(4);
  ok(doc.apply(change(1, [a])).ok);
  ok(doc.apply(change(2, [a, a])).ok);
  ok(doc.undo().ok);
  ok(doc.restoreVersion(Uint8Array.of(9)).ok);
  ok(!doc.apply(change(10, [b])).ok, "removing one shared owner must not release another owner's allocation");
  ok((await doc.revert()).ok);
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === a.buffer), null);
  ok(doc.apply(change(11, [b])).ok);
  equal(doc.getSnapshot().value, 11);
});

test("public summaries cannot mutate replay or reveal private restored and coalesced models", () => {
  const { doc } = fixture(null);
  ok(doc.apply(change(1, [Uint8Array.of(42)]), { coalesce: "field" }).ok);
  const first = doc.getSnapshot();
  ok(doc.apply(change(2, [Uint8Array.of(43)]), { coalesce: "field" }).ok);
  equal(doc.getSnapshot().edits.length, 1);
  const entry = doc.getSnapshot().edits[0]!;
  deepEqual(Object.keys(entry).sort(), ["command", "editId", "label"]);
  throws(() => Object.assign(entry.command, { value: 200 }), TypeError);
  throws(() => Object.assign(entry, { label: "corrupted" }), TypeError);
  ok(doc.undo().ok); ok(doc.redo().ok);
  equal(doc.serialize()[0], 2);
  deepEqual(first.edits[0]!.command, { type: "set", value: 1 });
  ok(doc.restoreVersion(Uint8Array.of(9)).ok);
  const restored = doc.getSnapshot().edits[1]!;
  deepEqual(Object.keys(restored).sort(), ["command", "editId", "label"]);
  deepEqual(restored.command, { type: "restore-version" });
  ok(doc.undo().ok);
  equal(doc.getSnapshot().value, 2);
});

test("bounded histories remain standalone and private reads reject edit followed by Undo", () => {
  const { doc } = fixture();
  const revision = doc.editRevision;
  ok(doc.apply(change(1), { coalesce: "field" }).ok);
  ok(doc.apply(change(2), { coalesce: "field" }).ok);
  equal(doc.getSnapshot().edits.length, 2);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().value, 1);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().value, 0);
  let inspected = false;
  deepEqual(readBinaryDocumentModel(doc, revision, () => { inspected = true; return 0; }), { ok: false });
  equal(inspected, false);
  deepEqual(readBinaryDocumentModel(doc, doc.editRevision, (model) => model.value), { ok: true, value: 0 });
});

test("saved-prefix retirement preserves later private resources and rebases only public history", async () => {
  const { doc } = fixture([4, 3]);
  const structural = doc.apply(change(1)); ok(structural.ok);
  ok((await doc.save()).ok);
  const bytes = new Uint8Array(4);
  const pixels = doc.apply(change(2, [bytes], true)); ok(pixels.ok);
  const old = doc.getSnapshot();
  ok(retireSavedDocumentUndo(doc, structural.editId));
  deepEqual(doc.getSnapshot().edits.map((entry) => entry.editId), [pixels.editId]);
  equal(old.edits.length, 2);
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === bytes.buffer), bytes.buffer);
  ok(!retireSavedDocumentUndo(doc, pixels.editId), "an unpublishable pixel revision cannot become the baseline");
  ok(doc.undo().ok);
  equal(doc.getSnapshot().value, 1);
  equal(doc.getSnapshot().dirty, false);
  ok(doc.redo().ok);
  equal(doc.getSnapshot().value, 2);
  throws(() => doc.serialize(), /Pending pixels cannot be published/);
});

test("unencodable dirty work cannot be reloaded through the no-history-sink conflict shortcut", async () => {
  const { doc, host } = fixture();
  const pixels = new Uint8Array(4);
  ok(doc.apply(change(1, [pixels], true)).ok);
  host.seed(path, Uint8Array.of(9));
  equal(await doc.checkExternal(), "conflict");
  const refused = await doc.resolveConflict("reload");
  ok(!refused.ok);
  equal(refused.reason, "cannot-reload");
  equal(doc.getSnapshot().value, 1);
  equal(doc.getSnapshot().dirty, true);
  equal(doc.getSnapshot().canUndo, true);
  deepEqual(host.bytesOf(path), Uint8Array.of(9));
  ok((await doc.resolveConflict("keep-local")).ok, "choosing the local version is not a save receipt");
  ok(!(await doc.save()).ok);
  ok(!(await doc.saveAs(host.fs, createDocumentIdentity("memory-project", "Art/copy.fixture"))).ok);
  equal(host.bytesOf("Art/copy.fixture"), undefined);
  deepEqual(host.bytesOf(path), Uint8Array.of(9));
  ok((await doc.revert()).ok, "confirmed Revert remains an explicit discard");
  equal(doc.getSnapshot().value, 9);
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === pixels.buffer), null);
});

test("omitting a policy preserves ordinary command projection and typing coalescence", () => {
  const { host, codec } = fixture();
  const opened = createBinaryDocument(codec, host.fs, identity, Uint8Array.of(0)); ok(opened.ok);
  const doc = opened.document;
  const command = change(1);
  ok(doc.apply(command, { coalesce: "field" }).ok);
  equal(doc.getSnapshot().edits[0]!.command, command);
  ok(doc.apply(change(2), { coalesce: "field" }).ok);
  equal(doc.getSnapshot().edits.length, 1);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().value, 0);
  ok(doc.redo().ok);
  equal(doc.getSnapshot().value, 2);
  deepEqual(Object.keys(doc.getSnapshot().edits[0]!).sort(), ["command", "editId", "label"]);
});

test("public document reflection cannot mutate private bytes replayed by Redo", () => {
  const { doc } = fixture();
  ok(doc.apply(change(1, [Uint8Array.of(42)], true)).ok);
  for (const key of Reflect.ownKeys(Object.getPrototypeOf(doc))) {
    if (typeof key !== "symbol") continue;
    const method: unknown = Reflect.get(doc, key);
    if (typeof method !== "function") continue;
    if (method.length === 2) Reflect.apply(method, doc, [doc.editRevision, (model: Model) => { model.privateBytes?.fill(99); }]);
    if (method.length === 1) Reflect.apply(method, doc, [(resource: object) => {
      if (resource instanceof ArrayBuffer) new Uint8Array(resource).fill(99);
      return true;
    }]);
  }
  ok(doc.undo().ok);
  ok(doc.redo().ok);
  equal(doc.getSnapshot().sample, 42);
});

test("retained captures ignore later caller resource-list changes during branching and Revert", async () => {
  const capture = (command: Command): Command => Object.freeze({ ...command, resources: Object.freeze([...command.resources]) });
  const { doc } = fixture([4, 4], capture);
  const original = Uint8Array.of(42, 0, 0, 0);
  const requestResources = [original];
  ok(doc.apply(change(1, requestResources, true)).ok);
  requestResources[0] = new Uint8Array(8);
  ok(doc.undo().ok);
  const replacement = new Uint8Array(4);
  ok(doc.apply(change(2, [replacement], true)).ok);
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === original.buffer), null);
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === replacement.buffer), replacement.buffer);

  const second = fixture([4, 4], capture);
  const secondRequest = [original];
  ok(second.doc.apply(change(1, secondRequest, true)).ok);
  secondRequest[0] = new Uint8Array(8);
  ok((await second.doc.revert()).ok);
  equal(second.doc.getSnapshot().value, 0);
  equal(findBinaryDocumentRetainedResource(second.doc, (resource) => resource === original.buffer), null);
});

test("a capture introducing another backing is rechecked without discarding Redo", () => {
  const { doc, captures } = fixture([4, 4], (command) => command.value === 3
    ? Object.freeze({ ...command, resources: Object.freeze(command.resources.map((bytes) => bytes.slice())) })
    : command);
  const bytes = new Uint8Array(4);
  ok(doc.apply(change(1, [bytes], true)).ok);
  ok(doc.apply(change(2)).ok);
  ok(doc.undo().ok);
  ok(!doc.apply(change(3, [bytes], true)).ok);
  equal(captures(), 3, "prospective shared ownership fitted, but the captured copy did not");
  equal(doc.getSnapshot().value, 1);
  equal(doc.getSnapshot().canRedo, true);
  ok(doc.redo().ok);
  equal(doc.getSnapshot().value, 2);
});

test("retiring a charged prefix preserves a shared redo owner and reclaims its final budget", async () => {
  const { doc } = fixture([4, 4]);
  const first = new Uint8Array(4);
  ok(doc.apply(change(1, [first], true)).ok);
  const restored = doc.restoreVersion(Uint8Array.of(2)); ok(restored.ok);
  ok((await doc.save()).ok);
  ok(doc.apply(change(3, [first], true)).ok);
  ok(doc.undo().ok);
  ok(retireSavedDocumentUndo(doc, restored.editId));
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === first.buffer), first.buffer);
  equal(doc.getSnapshot().canRedo, true);
  const replacement = new Uint8Array(4);
  ok(doc.apply(change(4, [replacement], true)).ok);
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === first.buffer), null);
  equal(findBinaryDocumentRetainedResource(doc, (resource) => resource === replacement.buffer), replacement.buffer);
});

test("the public five-argument constructor preserves identity history and coalescing", () => {
  const { codec, host } = fixture();
  const bytes = Uint8Array.of(0);
  const parsed = codec.read(bytes, path); ok(parsed.ok);
  const doc = new BinaryDocument(codec, host.fs, identity, parsed.value, bytes);
  const command = change(1);
  ok(doc.apply(command, { coalesce: "field" }).ok);
  equal(doc.getSnapshot().edits[0]!.command, command);
  ok(doc.apply(change(2), { coalesce: "field" }).ok);
  equal(doc.getSnapshot().edits.length, 1);
  ok(doc.undo().ok);
  equal(doc.getSnapshot().value, 0);
  ok(doc.redo().ok);
  equal(doc.getSnapshot().value, 2);
});
