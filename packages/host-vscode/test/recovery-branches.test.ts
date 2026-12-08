import { deepEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { createRecoveryBranchHeads, createRecoveryOpenNotifications, readRecoveryBranches, recoveryBranchIdentity, writeRecoveryBranch, type RecoveryBranchFiles } from "../src/recovery-branches.ts";

function storage() {
  const data = new Map<string, Uint8Array>();
  let interrupt: "write" | "rename" | undefined;
  const files: RecoveryBranchFiles = {
    mkdir: async () => {},
    list: async (directory) => [...data.keys()].filter((path) => path.startsWith(`${directory}/`)).map((path) => path.slice(directory.length + 1)),
    read: async (path) => { const bytes = data.get(path); if (bytes === undefined) throw new Error("missing"); return bytes.slice(); },
    write: async (path, bytes) => {
      data.set(path, interrupt === "write" ? bytes.slice(0, 4) : bytes.slice());
      if (interrupt === "write") throw new Error("interrupted write");
    },
    rename: async (from, to) => {
      if (interrupt === "rename") throw new Error("interrupted rename");
      if (data.has(to)) throw new Error("destination exists");
      const bytes = data.get(from);
      if (bytes === undefined) throw new Error("missing");
      data.set(to, bytes);
      data.delete(from);
    },
  };
  return { files, interrupt: (value: typeof interrupt) => { interrupt = value; } };
}

test("independent writers and discard retain every other branch across restart", async () => {
  const { files } = storage();
  await writeRecoveryBranch(files, "/journal", "initial", null, Uint8Array.of(1));
  await writeRecoveryBranch(files, "/journal", "writer-a", "initial", Uint8Array.of(2));
  await writeRecoveryBranch(files, "/journal", "writer-b", "initial", Uint8Array.of(3));
  await writeRecoveryBranch(files, "/journal", "workbench", null, Uint8Array.of(4));
  deepEqual((await readRecoveryBranches(files, "/journal")).map((branch) => [...branch.bytes!]), [[2], [3], [4]]);
  await writeRecoveryBranch(files, "/journal", "discard-a", "writer-a", null);
  deepEqual((await readRecoveryBranches(files, "/journal")).map((branch) => [...branch.bytes!]), [[3], [4]]);
  await writeRecoveryBranch(files, "/journal", "writer-c", "writer-a", Uint8Array.of(5));
  deepEqual((await readRecoveryBranches(files, "/journal")).map((branch) => [...branch.bytes!]), [[3], [4], [5]], "a concurrent fork survives a discard of its parent");
});

test("retiring a newly forked window leaves its unrefreshed predecessor recoverable", async () => {
  const { files } = storage();
  await writeRecoveryBranch(files, "/journal", "first", null, Uint8Array.of(3, 1));
  await writeRecoveryBranch(files, "/journal", "second", null, Uint8Array.of(3, 1));
  await writeRecoveryBranch(files, "/journal", "second-discard", "second", null);
  const freshDiscovery = await readRecoveryBranches(files, "/journal");
  deepEqual(freshDiscovery.map((branch) => branch.id), ["first"]);
  deepEqual([...freshDiscovery[0]!.bytes!], [3, 1]);
});

test("interrupted write and rename leave the previous complete snapshot readable", async () => {
  const f = storage();
  await writeRecoveryBranch(f.files, "/journal", "old", null, Uint8Array.of(1, 2));
  f.interrupt("write");
  await rejects(writeRecoveryBranch(f.files, "/journal", "partial", "old", Uint8Array.of(3)), /interrupted write/);
  f.interrupt("rename");
  await rejects(writeRecoveryBranch(f.files, "/journal", "unpublished", "old", Uint8Array.of(4)), /interrupted rename/);
  const branches = await readRecoveryBranches(f.files, "/journal");
  equal(branches.length, 1);
  deepEqual([...branches[0]!.bytes!], [1, 2]);
});

test("branch identity folds file spelling but preserves the workspace owner", () => {
  equal(recoveryBranchIdentity("parent", "Tiles/Art.tst"), recoveryBranchIdentity("parent", "Tiles/art.tst"));
  ok(recoveryBranchIdentity("parent", "Tiles/art.tst") !== recoveryBranchIdentity("nested", "art.tst"));
});

test("journal-only dirty notification waits for the owning document to resolve", () => {
  const notifications = createRecoveryOpenNotifications();
  const recovered = {};
  const other = {};
  let dirtyEvents = 0;
  notifications.schedule(recovered, () => { dirtyEvents += 1; });
  equal(dirtyEvents, 0, "the workbench has not registered the open RPC yet");
  notifications.resolve(other);
  equal(dirtyEvents, 0, "another editor cannot consume the notification");
  notifications.resolve(recovered);
  equal(dirtyEvents, 1, "the registered recovery becomes dirty");
  notifications.resolve(recovered);
  equal(dirtyEvents, 1, "additional views do not create another change");
});

test("a disposed document's delayed append cannot change the replacement document's retirement head", async () => {
  const { files } = storage();
  await writeRecoveryBranch(files, "/journal", "a", null, Uint8Array.of(1));
  await writeRecoveryBranch(files, "/journal", "b", null, Uint8Array.of(2));
  const heads = createRecoveryBranchHeads();
  const oldDocument = {};
  const newDocument = {};
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  heads.select(oldDocument, "a");
  const delayed = heads.write(oldDocument, async (parent) => {
    started.resolve();
    await finish.promise;
    await writeRecoveryBranch(files, "/journal", "a-later", parent, Uint8Array.of(3));
    return "a-later";
  });
  await started.promise;
  heads.select(newDocument, "b");
  await heads.write(newDocument, async (parent) => {
    await writeRecoveryBranch(files, "/journal", "b-later", parent, Uint8Array.of(4));
    return "b-later";
  });
  finish.resolve();
  await delayed;
  await heads.write(newDocument, async (parent) => {
    await writeRecoveryBranch(files, "/journal", "b-discard", parent, null);
    return "b-discard";
  });
  deepEqual((await readRecoveryBranches(files, "/journal")).map((branch) => [...branch.bytes!]), [[3]]);
});

test("long snapshot chains read metadata and only live payload bytes, including after retirement", async () => {
  const { files } = storage();
  const payload = new Uint8Array(8192).fill(42);
  let parent: string | null = null;
  for (let index = 0; index < 60; index += 1) {
    const id = `snapshot-${index}`;
    await writeRecoveryBranch(files, "/journal", id, parent, payload);
    parent = id;
  }
  let totalBytes = 0;
  let payloadReads = 0;
  const counted: RecoveryBranchFiles = {
    ...files,
    read: async (path) => {
      const bytes = await files.read(path);
      totalBytes += bytes.byteLength;
      if (path.endsWith(".payload")) payloadReads += 1;
      return bytes;
    },
  };
  const live = await readRecoveryBranches(counted, "/journal");
  equal(live.length, 1);
  deepEqual(live[0]!.bytes, payload);
  equal(payloadReads, 1);
  ok(totalBytes < payload.length + 6000, `only one payload and small metadata were read: ${totalBytes} bytes`);
  await writeRecoveryBranch(files, "/journal", "retired", parent, null);
  totalBytes = 0;
  payloadReads = 0;
  deepEqual(await readRecoveryBranches(counted, "/journal"), []);
  equal(payloadReads, 0);
  ok(totalBytes < 6000, `retirement reads metadata only: ${totalBytes} bytes`);
});


test("metadata publication failure leaves the previous complete snapshot discoverable", async () => {
  const { files } = storage();
  await writeRecoveryBranch(files, "/journal", "old", null, Uint8Array.of(1));
  const interrupted: RecoveryBranchFiles = {
    ...files,
    rename: async (from, to) => {
      if (to.endsWith(".meta")) throw new Error("metadata rename interrupted");
      await files.rename(from, to);
    },
  };
  await rejects(writeRecoveryBranch(interrupted, "/journal", "new", "old", Uint8Array.of(2)), /metadata rename interrupted/);
  deepEqual((await readRecoveryBranches(files, "/journal")).map((record) => [...record.bytes!]), [[1]]);
});
