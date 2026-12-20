import { readTileset, writeTileset } from "@tk-reawakened/core";
import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { platformError, platformOk, type FileSystemService } from "@tk-reawakened/platform-services";
import { createCheckpointGroups, createDocumentWorkspace, withTilesetProjectWriteLock, type CheckpointEnvironment } from "../src/index.ts";
import type { CurationPublicationAuthority } from "../src/checkpoint-groups.ts";
import { withSceneBuildProjectWrite } from "../src/scene-build-ownership.ts";
import { exampleTileset } from "./fixtures.ts";

const bytes = (text: string) => new TextEncoder().encode(text);
function fixture() {
  const host = createMemoryPlatformServices({ files: { "Misc/a.anm": bytes("original") } });
  let serial = 0;
  let consent = true;
  let guard: string | null = null;
  const env: CheckpointEnvironment = {
    fs: host.fs, projectId: "memory-project", hash: async (value) => createHash("sha256").update(value).digest("hex"),
    newId: () => `group-${++serial}`, time: () => "2026-11-15T00:00:00.000Z",
    guard: async () => guard, consent: async () => consent,
  };
  return { host, env, setConsent: (value: boolean) => { consent = value; }, setGuard: (value: string | null) => { guard = value; } };
}
const targets = [{ path: "Bitmap/frame.tbm", bytes: bytes("tile") }, { path: "Misc/a.anm", bytes: bytes("animation") }];
const curationAuthority = (reviewId = "review-1", purpose: CurationPublicationAuthority["purpose"] = "initial",
  restores: string | null = null): CurationPublicationAuthority => ({
  reviewId, purpose, restores, isCurrent: () => true,
  unchangedPrerequisites: [],
  validate: async () => null,
  guard: async () => null,
  onAccepted: null,
});

test("curation schema 4 requires owner data, preserves legacy wire shapes, and refuses generic replay", async () => {
  const { host, env } = fixture();
  const groups = createCheckpointGroups(env);
  const legacy = await groups.commit([{ path: "Misc/a.anm", bytes: bytes("legacy"), expectedBefore: bytes("original") }]);
  ok(legacy.ok);
  const legacyManifest = JSON.parse(new TextDecoder().decode(host.bytesOf(`.tkr-history/groups/${legacy.value.id}.json`)!)) as Record<string, unknown>;
  equal(legacyManifest.schema, 1);
  ok(!("curationOwner" in legacyManifest));
  ok(!("curationPurpose" in legacyManifest));
  const legacy2 = await groups.commit([
    { path: "Tiles/prerequisite.gph", bytes: bytes("a"), expectedBefore: null },
    { path: "Tiles/dependent.gph", bytes: bytes("b"), expectedBefore: null, dependsOn: ["Tiles/prerequisite.gph"] },
  ]);
  ok(legacy2.ok);
  equal(legacy2.value.schema, 2);
  const legacy2Manifest = JSON.parse(new TextDecoder().decode(host.bytesOf(`.tkr-history/groups/${legacy2.value.id}.json`)!)) as Record<string, unknown>;
  ok(!("curationOwner" in legacy2Manifest));
  ok(!("curationPurpose" in legacy2Manifest));
  const legacy3 = await groups.createOnly([{ path: "Tiles/create-only.gph", bytes: bytes("created") }], async () => null, null, null);
  ok(legacy3.ok);
  equal(legacy3.value.schema, 3);
  const legacy3Manifest = JSON.parse(new TextDecoder().decode(host.bytesOf(`.tkr-history/groups/${legacy3.value.id}.json`)!)) as Record<string, unknown>;
  ok(!("curationOwner" in legacy3Manifest));
  ok(!("curationPurpose" in legacy3Manifest));

  const owner = { mainPath: "Project/main.tkp", projectFolder: "Project" };
  const prepared = await groups.prepareCuration(
    [{ path: "Tiles/curated.gph", bytes: bytes("after"), expectedBefore: null, checkpointBefore: null }],
    owner, curationAuthority(),
  );
  ok(prepared.ok);
  equal(prepared.value.schema, 4);
  deepEqual(prepared.value.curationOwner, owner);
  equal(prepared.value.curationPurpose, "initial");
  const manifest = JSON.parse(new TextDecoder().decode(host.bytesOf(`.tkr-history/groups/${prepared.value.id}.json`)!)) as Record<string, unknown> & { files: Record<string, unknown>[] };
  deepEqual(manifest.curationOwner, owner);
  const oldSchemaFour = manifest;
  delete oldSchemaFour.files[0]!.writeReceipt;
  oldSchemaFour.files[0]!.status = "written";
  oldSchemaFour.files[0]!.message = "Written";
  host.seed(`.tkr-history/groups/${prepared.value.id}.json`, bytes(JSON.stringify(oldSchemaFour)));
  const listedAfterLegacySchemaFour = await groups.list();
  ok(listedAfterLegacySchemaFour.ok);
  const legacySchemaFour = listedAfterLegacySchemaFour.value.find((entry) => "files" in entry && entry.id === prepared.value.id);
  ok(legacySchemaFour !== undefined && "files" in legacySchemaFour);
  equal(legacySchemaFour.files[0]?.writeReceipt, false, "missing schema-four receipts never infer authority from status or prose");
  for (const replay of [groups.apply(prepared.value.id), groups.retry(prepared.value.id), groups.restore(prepared.value.id)]) {
    equal((await replay).ok, false);
  }
  const invalidOwner = await groups.prepareCuration(
    [{ path: "Tiles/other.gph", bytes: bytes("after"), expectedBefore: null, checkpointBefore: null }],
    { mainPath: "../outside.tkp", projectFolder: "Project" }, curationAuthority("review-2"),
  );
  equal(invalidOwner.ok, false);
});

test("ordinary curation confirmation uses ordinary project reads on adapters without bounded art reads", async () => {
  const { host, env } = fixture();
  const prerequisite = "Tiles/unchanged.gph";
  const path = "Tiles/ordinary.gph";
  const before = bytes("before");
  host.seed(prerequisite, before);
  let boundedReads = 0;
  const fs: FileSystemService = {
    ...host.fs,
    async readProjectBounded(_project, _target, _maxBytes, _signal) {
      boundedReads++;
      return platformError("io-error", "bounded reads are reserved for managed artwork");
    },
  };
  const authority: CurationPublicationAuthority = {
    ...curationAuthority(),
    unchangedPrerequisites: [prerequisite],
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const prepared = await groups.prepareCuration([
    { path: prerequisite, bytes: before, expectedBefore: before, checkpointBefore: before },
    { path, bytes: bytes("after"), expectedBefore: null, checkpointBefore: null },
  ], { mainPath: "Main/main.tkp", projectFolder: "" }, authority);
  ok(prepared.ok);
  const published = await groups.publishCuration(prepared.value.id, authority);
  ok(published.ok);
  deepEqual(published.value.files.map((file) => file.writeReceipt), [false, true]);
  deepEqual(host.bytesOf(path), bytes("after"));
  equal(boundedReads, 0);
});

test("curation rechecks the reviewed owner after durable write intent", async () => {
  const { host, env } = fixture();
  const path = "Tiles/late-owner.gph";
  const before = bytes("before");
  host.seed(path, before);
  let ownerStillClaimsTarget = true;
  let revokeOnIntent = false;
  let receivingWriteCalls = 0;
  const storage = {
    ...host.fs,
    async write(target: string, content: Uint8Array) {
      if (revokeOnIntent && target.startsWith(".tkr-history/progress/")) ownerStillClaimsTarget = false;
      return host.fs.write(target, content);
    },
  };
  const authority: CurationPublicationAuthority = {
    ...curationAuthority(),
    validate: async () => null,
    guard: async () => ownerStillClaimsTarget ? null : "A new Main claimed the target folder.",
  };
  const groups = createCheckpointGroups({
    ...env,
    storage,
    write: async () => {
      receivingWriteCalls++;
      return platformOk(undefined);
    },
  });
  const prepared = await groups.prepareCuration([
    { path, bytes: bytes("after"), expectedBefore: before, checkpointBefore: before },
  ], { mainPath: "Main/original.tkp", projectFolder: "Tiles" }, authority);
  ok(prepared.ok);
  revokeOnIntent = true;
  const published = await groups.publishCuration(prepared.value.id, authority);
  ok(published.ok);
  equal(published.value.files[0]?.status, "failed");
  equal(published.value.files[0]?.writeReceipt, false);
  equal(receivingWriteCalls, 0, "ownership is checked before the receiving replacement callback");
  deepEqual(host.bytesOf(path), before);
});

test("curation protection survives group deletion and capture refuses over-cap or stale inputs", async () => {
  const { host, env } = fixture();
  const groups = createCheckpointGroups(env);
  const legacy = await groups.begin(["Tiles/original.gph"]);
  ok(legacy.ok);
  host.seed("Tiles/original.gph", bytes("before"));
  const owner = { mainPath: "Project/main.tkp", projectFolder: "Project" };
  const authority = curationAuthority();
  const prepared = await groups.prepareCuration([
    { path: "Tiles/original.gph", bytes: bytes("after"), expectedBefore: bytes("before"), checkpointBefore: bytes("before") },
  ], owner, authority);
  ok(prepared.ok);
  host.seed("Tiles/original.gph", bytes("concurrent"));
  const stale = await groups.publishCuration(prepared.value.id, authority);
  ok(stale.ok);
  equal(stale.value.files[0]?.status, "failed");
  deepEqual(host.bytesOf("Tiles/original.gph"), bytes("concurrent"));
  equal((await groups.publishCuration(prepared.value.id, authority)).ok, false, "publication consumes its live approval even when validation fails");
  const protection = await groups.curationProtection("Tiles/original.gph");
  ok(protection.ok);
  deepEqual(protection.value?.groups, [{ id: prepared.value.id, owner }]);
  equal((await groups.apply(legacy.value.id)).ok, false, "an old-schema pending Apply cannot bypass structural protection");
  equal((await groups.retry(legacy.value.id)).ok, false, "an old-schema pending Retry cannot bypass structural protection");
  ok((await groups.deleteGroup(prepared.value.id)).ok);
  const remains = await groups.curationProtection("Tiles/original.gph");
  ok(remains.ok);
  const genericTimelineBypass = await groups.restoreTargets([
    { path: "Tiles/original.gph", bytes: bytes("older"), expectedBefore: bytes("concurrent") },
  ]);
  equal(genericTimelineBypass.ok, false);

  const capped = createCheckpointGroups({ ...env, maxCurationFileBytes: () => 3 });
  const tooLarge = await capped.prepareCuration([
    { path: "Tiles/too-large.gph", bytes: bytes("after"), expectedBefore: null, checkpointBefore: null },
  ], owner, curationAuthority("review-3"));
  equal(tooLarge.ok, false);
  equal(host.bytesOf("Tiles/too-large.gph"), undefined);
  host.seed("Tiles/too-large-before.gph", bytes("saved before"));
  const tooLargeBefore = await capped.prepareCuration([
    { path: "Tiles/too-large-before.gph", bytes: bytes("ok"), expectedBefore: bytes("saved before"), checkpointBefore: bytes("saved before") },
  ], owner, curationAuthority("review-large-before"));
  equal(tooLargeBefore.ok, false);
  deepEqual(host.bytesOf("Tiles/too-large-before.gph"), bytes("saved before"));
  const staleBeforeAuthority: CurationPublicationAuthority = {
    ...curationAuthority("review-before-capture"),
    validate: async () => {
      host.seed("Tiles/pre-capture.gph", bytes("appeared after review"));
      return null;
    },
  };
  const staleBefore = await groups.prepareCuration([
    { path: "Tiles/pre-capture.gph", bytes: bytes("planned"), expectedBefore: null, checkpointBefore: null },
  ], owner, staleBeforeAuthority);
  equal(staleBefore.ok, false, "a change between first validation and snapshot capture refuses the group");
  const staleProtection = await groups.curationProtection("Tiles/pre-capture.gph");
  ok(staleProtection.ok);
  equal(staleProtection.value, null, "a failed capture does not leave orphan protection");
  const cancelled = await groups.prepareCuration([
    { path: "Tiles/cancelled.gph", bytes: bytes("planned"), expectedBefore: null, checkpointBefore: null },
  ], owner, { ...curationAuthority("review-cancelled"), validate: async () => "Review cancelled." });
  equal(cancelled.ok, false);
  const cancelledProtection = await groups.curationProtection("Tiles/cancelled.gph");
  ok(cancelledProtection.ok);
  equal(cancelledProtection.value, null, "cancellation does not publish structural protection");
  const unreadableFs: FileSystemService = {
    ...env.fs,
    async readProject(project, path) {
      if (path === "Tiles/unreadable.gph") return platformError("io-error", "unreadable target");
      return env.fs.readProject(project, path);
    },
  };
  const unreadable = await createCheckpointGroups({ ...env, fs: unreadableFs }).prepareCuration([
    { path: "Tiles/unreadable.gph", bytes: bytes("planned"), expectedBefore: null, checkpointBefore: null },
  ], owner, curationAuthority("review-unreadable"));
  equal(unreadable.ok, false);
});

test("curation protection failure returns the retained checkpoint without publication authority", async () => {
  const { host, env } = fixture();
  const path = "Tiles/curated.gph";
  const owner = { mainPath: "Project/main.tkp", projectFolder: "Project" };
  const authority = curationAuthority();
  const fs: FileSystemService = {
    ...env.fs,
    async writeProject(project, destination, value) {
      if (destination === ".tkr-history/curation-protection.json") return platformError("io-error", "protection write interrupted");
      return env.fs.writeProject(project, destination, value);
    },
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const prepared = await groups.prepareCuration([
    { path, bytes: bytes("intended"), expectedBefore: null, checkpointBefore: null },
  ], owner, authority);
  ok(!prepared.ok);
  equal(prepared.error.message, "protection write interrupted");
  const group = prepared.capturedGroup;
  ok(group != null, "the caller can identify the captured group");
  const listed = await createCheckpointGroups(env).list();
  ok(listed.ok);
  deepEqual(listed.value, [group], "the returned group is the durable recovery entry");
  deepEqual(group.curationOwner, owner);
  deepEqual(group.files.map((file) => [file.path, file.status]), [[path, "pending"]]);
  equal((await groups.publishCuration(group.id, authority)).ok, false, "failed protection must not grant publication authority");
  equal(host.bytesOf(path), undefined);
  equal(host.bytesOf(".tkr-history/curation-protection.json"), undefined);
});

test("curation validates all durable Before and After snapshots before any target write", async (t) => {
  for (const version of ["before", "after"] as const) {
    for (const damage of ["missing", "corrupt"] as const) await t.test(`${version} ${damage}`, async () => {
      const { host, env } = fixture();
      const paths = ["Tiles/first.gph", "Tiles/second.gph"];
      const targets = paths.map((path, index) => {
        const before = bytes(`before ${index}`);
        host.seed(path, before);
        return { path, bytes: bytes(`after ${index}`), expectedBefore: before, checkpointBefore: before };
      });
      const authority = curationAuthority();
      const targetWrites: string[] = [];
      const fs: FileSystemService = {
        ...env.fs,
        async writeProject(project, destination, value) {
          if (paths.includes(destination)) targetWrites.push(destination);
          return env.fs.writeProject(project, destination, value);
        },
      };
      const groups = createCheckpointGroups({ ...env, fs });
      const prepared = await groups.prepareCuration(targets, { mainPath: "Project/main.tkp", projectFolder: "Project" }, authority);
      ok(prepared.ok);
      const key = prepared.value.files[1]![version];
      ok(key !== null);
      const snapshot = `.tkr-history/contents/${key}`;
      if (damage === "missing") ok((await host.fs.deleteProject(env.projectId, snapshot)).ok);
      else host.seed(snapshot, bytes("invalid snapshot contents"));

      const published = await groups.publishCuration(prepared.value.id, authority);
      deepEqual(targetWrites, [], "a bad later snapshot must prevent even the first target write");
      ok(!published.ok);
      const label = version === "before" ? "Before" : "After";
      ok(published.error.message.startsWith(`${paths[1]} ${label} recovery snapshot could not be verified:`));
      if (damage === "corrupt") ok(published.error.message.includes(`Corrupt recovery contents: ${key}`));
      for (const target of targets) deepEqual(host.bytesOf(target.path), target.checkpointBefore);
    });
  }
});

test("curation records the palette receipt before dependent deletion and keeps partial failures honest", async () => {
  const { host, env } = fixture();
  const palette = "Animations/palette.gph";
  const tileset = "Tiles/old.tst";
  host.seed(palette, bytes("old palette"));
  host.seed(tileset, bytes("old tiles"));
  const events: string[] = [];
  let groupId = "";
  const fs: FileSystemService = {
    ...env.fs,
    async writeProject(project, path, value) {
      if (path === palette) events.push("write:palette");
      const result = await env.fs.writeProject(project, path, value);
      if (result.ok && path.startsWith(`.tkr-history/progress/${groupId}/`)) {
        const saved = JSON.parse(new TextDecoder().decode(value)) as { readonly file?: { readonly path: string; readonly status: string } };
        if (saved.file?.path === palette && saved.file.status === "written") events.push("receipt:palette-written");
      }
      return result;
    },
    async deleteProject(project, path) {
      if (path === tileset) {
        const entries = await env.fs.listProject("memory-project", `.tkr-history/progress/${groupId}`);
        ok(entries.ok);
        const records = entries.value.filter((entry) => entry.kind === "file" && entry.name.endsWith(".json"));
        let hasWrittenReceipt = false;
        for (const record of records) {
          const persisted = await env.fs.readProject("memory-project", `.tkr-history/progress/${groupId}/${record.name}`);
          ok(persisted.ok);
          const state = JSON.parse(new TextDecoder().decode(persisted.value)) as { readonly file?: { readonly path: string; readonly status: string } };
          if (state.file?.path === palette && state.file.status === "written") hasWrittenReceipt = true;
        }
        equal(hasWrittenReceipt, true, "dependent deletion requires a persisted WRITTEN prerequisite receipt");
        events.push("delete:tileset");
        return platformError("io-error", "delete interrupted");
      }
      return env.fs.deleteProject(project, path);
    },
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const authority = curationAuthority();
  const prepared = await groups.prepareCuration([
    { path: palette, bytes: bytes("new palette"), expectedBefore: bytes("old palette"), checkpointBefore: bytes("old palette") },
    { path: tileset, bytes: null, expectedBefore: bytes("old tiles"), checkpointBefore: bytes("old tiles"), dependsOn: [palette] },
  ], { mainPath: "Project/main.tkp", projectFolder: "Project" }, authority);
  ok(prepared.ok);
  groupId = prepared.value.id;
  const published = await groups.publishCuration(groupId, authority);
  ok(published.ok);
  deepEqual(published.value.files.map((file) => file.status), ["written", "failed"], JSON.stringify(published.value.files));
  deepEqual(host.bytesOf(palette), bytes("new palette"));
  deepEqual(host.bytesOf(tileset), bytes("old tiles"));
  const paletteWrite = events.indexOf("write:palette");
  const deleteAttempt = events.indexOf("delete:tileset");
  ok(paletteWrite >= 0 && deleteAttempt > paletteWrite);
  ok(events.slice(paletteWrite + 1, deleteAttempt).includes("receipt:palette-written"), "the prerequisite's persisted WRITTEN receipt precedes dependent deletion");
});

test("dependent deletion is blocked when the prerequisite WRITTEN receipt cannot persist", async () => {
  const { host, env } = fixture();
  const palette = "Animations/receipt-failure.gph";
  const tileset = "Tiles/receipt-failure.tst";
  host.seed(palette, bytes("old palette"));
  host.seed(tileset, bytes("old tiles"));
  let groupId = "";
  let deletes = 0;
  const fs: FileSystemService = {
    ...env.fs,
    async writeProject(project, path, value) {
      if (path.startsWith(`.tkr-history/progress/${groupId}/`)) {
        const state = JSON.parse(new TextDecoder().decode(value)) as { readonly file?: { readonly path: string; readonly status: string } };
        if (state.file?.path === palette && state.file.status === "written") {
          return platformError("io-error", "written receipt storage failed");
        }
      }
      return env.fs.writeProject(project, path, value);
    },
    async deleteProject(project, path) {
      if (path === tileset) deletes += 1;
      return env.fs.deleteProject(project, path);
    },
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const authority = curationAuthority("review-receipt-failure");
  const prepared = await groups.prepareCuration([
    { path: palette, bytes: bytes("new palette"), expectedBefore: bytes("old palette"), checkpointBefore: bytes("old palette") },
    { path: tileset, bytes: null, expectedBefore: bytes("old tiles"), checkpointBefore: bytes("old tiles"), dependsOn: [palette] },
  ], { mainPath: "Project/main.tkp", projectFolder: "Project" }, authority);
  ok(prepared.ok);
  groupId = prepared.value.id;
  const published = await groups.publishCuration(groupId, authority);
  ok(published.ok);
  equal(published.value.files[0]?.status, "failed");
  equal(deletes, 0, "dependent deletion must not start without durable WRITTEN proof");
  deepEqual(host.bytesOf(tileset), bytes("old tiles"));
});

test("curation waits for project locks before entering the checkpoint queue", async () => {
  const { env } = fixture();
  const groups = createCheckpointGroups(env);
  const owner = { mainPath: "Project/main.tkp", projectFolder: "Project" };
  const authority = curationAuthority("review-lock-order");
  // docs/spec/editor/tileset-curation.md#confirmation-failure-and-recovery: project and scene locks are
  // taken before the serial checkpoint queue, so a curation request waiting on them cannot occupy it.
  const bounded = async <T>(work: Promise<T>, label: string): Promise<T> => {
    // Deliberate real-timer exception: the guard fires only if the queue deadlocks, so a regression
    // fails in about a second instead of hanging the shard; the passing path clears it immediately.
    // The ES2022 test contract has no Promise.withResolvers, hence the synchronous executor form.
    let failGuard!: (error: Error) => void;
    const guard = new Promise<never>((_, reject) => { failGuard = reject; });
    const timer: NodeJS.Timeout = setTimeout(() => failGuard(new Error(
      `${label} did not complete within 1000 ms: a checkpoint queue entry is waiting on a project lock (lock-order inversion)`,
    )), 1000);
    try { return await Promise.race([work, guard]); } finally { clearTimeout(timer); }
  };
  let enteredResolve!: () => void;
  let unlockResolve!: () => void;
  const entered = new Promise<void>((resolve) => { enteredResolve = resolve; });
  const unlock = new Promise<void>((resolve) => { unlockResolve = resolve; });
  const held = withTilesetProjectWriteLock(env.projectId, () => withSceneBuildProjectWrite(env.projectId, async () => {
    enteredResolve();
    await unlock;
  }));
  await entered;
  const preparing = groups.prepareCuration([
    { path: "Tiles/lock-order.gph", bytes: bytes("after"), expectedBefore: null, checkpointBefore: null },
  ], owner, authority);
  void preparing.catch(() => {});
  try {
    const listed = await bounded(groups.list(), "checkpoint listing while curation waits for project locks");
    ok(listed.ok);
    deepEqual(listed.value, [], "unrelated checkpoint work must not queue behind a curation request waiting on project locks");
  } finally {
    unlockResolve();
  }
  await held;
  const prepared = await preparing;
  ok(prepared.ok);
  let publishEnteredResolve!: () => void;
  let publishUnlockResolve!: () => void;
  const publishEntered = new Promise<void>((resolve) => { publishEnteredResolve = resolve; });
  const publishUnlock = new Promise<void>((resolve) => { publishUnlockResolve = resolve; });
  const publishLocks = withTilesetProjectWriteLock(env.projectId, () => withSceneBuildProjectWrite(env.projectId, async () => {
    publishEnteredResolve();
    await publishUnlock;
  }));
  await publishEntered;
  const publishing = groups.publishCuration(prepared.value.id, authority);
  void publishing.catch(() => {});
  try {
    const listedWhilePublishingWaits = await bounded(groups.list(), "checkpoint listing while publication waits for project locks");
    ok(listedWhilePublishingWaits.ok);
  } finally {
    publishUnlockResolve();
  }
  await publishLocks;
  const published = await publishing;
  ok(published.ok);
});

test("late inventory consumers found after the writing receipt block curation mutation", async () => {
  const { host, env } = fixture();
  const path = "Tiles/late-consumer.gph";
  host.seed(path, bytes("saved"));
  let groupId = "";
  let lateConsumer = false;
  const fs: FileSystemService = {
    ...env.fs,
    async writeProject(project, destination, value) {
      const result = await env.fs.writeProject(project, destination, value);
      if (result.ok && destination.startsWith(`.tkr-history/progress/${groupId}/`)) {
        const state = JSON.parse(new TextDecoder().decode(value)) as { readonly file?: { readonly path: string; readonly status: string } };
        if (state.file?.path === path && state.file.status === "writing") lateConsumer = true;
      }
      return result;
    },
  };
  const authority: CurationPublicationAuthority = {
    ...curationAuthority("review-late-consumer"),
    validate: async () => lateConsumer ? "A newly added consumer makes this review stale." : null,
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const prepared = await groups.prepareCuration([
    { path, bytes: bytes("curated"), expectedBefore: bytes("saved"), checkpointBefore: bytes("saved") },
  ], { mainPath: "Project/main.tkp", projectFolder: "Project" }, authority);
  ok(prepared.ok);
  groupId = prepared.value.id;
  const published = await groups.publishCuration(groupId, authority);
  ok(published.ok);
  equal(published.value.files[0]?.status, "failed");
  ok(published.value.files[0]?.message?.includes("newly added consumer"), published.value.files[0]?.message ?? "missing failure message");
  deepEqual(host.bytesOf(path), bytes("saved"));
});

test("curation Before records bounded persisted bytes separately from the reviewed open buffer", async () => {
  const { host, env } = fixture();
  const path = "Tiles/dirty-buffer.gph";
  host.seed(path, bytes("saved disk bytes"));
  const receiving = bytes("unsaved accepted buffer");
  const groups = createCheckpointGroups({ ...env, current: async () => receiving });
  const authority = curationAuthority("review-persisted-before");
  const prepared = await groups.prepareCuration([
    { path, bytes: bytes("curated"), expectedBefore: receiving, checkpointBefore: bytes("saved disk bytes") },
  ], { mainPath: "Project/main.tkp", projectFolder: "Project" }, authority);
  ok(prepared.ok, prepared.ok ? "" : prepared.error.message);
  const before = await groups.preview(prepared.value.id, path, "before");
  ok(before.ok);
  deepEqual(before.value?.bytes, bytes("saved disk bytes"));
  const published = await groups.publishCuration(prepared.value.id, authority);
  ok(published.ok);
  deepEqual(host.bytesOf(path), bytes("curated"));
});

test("failed curation manifest capture never publishes structural protection", async () => {
  const { host, env } = fixture();
  let markerWrites = 0;
  const fs: FileSystemService = {
    ...env.fs,
    async writeProject(project, path, value) {
      if (path === ".tkr-history/groups/group-1.json") return platformError("io-error", "manifest storage failed");
      if (path === ".tkr-history/curation-protection.json") markerWrites += 1;
      return env.fs.writeProject(project, path, value);
    },
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const prepared = await groups.prepareCuration([
    { path: "Tiles/no-orphan-marker.gph", bytes: bytes("curated"), expectedBefore: null, checkpointBefore: null },
  ], { mainPath: "Project/main.tkp", projectFolder: "Project" }, curationAuthority("review-no-orphan"));
  ok(!prepared.ok);
  equal(prepared.capturedGroup, null);
  equal(markerWrites, 0);
  const protection = await groups.curationProtection("Tiles/no-orphan-marker.gph");
  ok(protection.ok);
  equal(protection.value, null);
  equal(host.bytesOf("Tiles/no-orphan-marker.gph"), undefined);
});

test("only-selected restore ignores protected siblings in a mixed legacy group", async () => {
  const { host, env } = fixture();
  const protectedPath = "Tiles/protected.gph";
  const selectedPath = "Tiles/unprotected.gph";
  host.seed(protectedPath, bytes("protected before"));
  host.seed(selectedPath, bytes("selected before"));
  const groups = createCheckpointGroups(env);
  const legacy = await groups.commit([
    { path: protectedPath, bytes: bytes("protected legacy"), expectedBefore: bytes("protected before") },
    { path: selectedPath, bytes: bytes("selected legacy"), expectedBefore: bytes("selected before") },
  ]);
  ok(legacy.ok);
  const reviewed = await groups.prepareCuration([
    { path: protectedPath, bytes: bytes("protected curated"), expectedBefore: bytes("protected legacy"), checkpointBefore: bytes("protected legacy") },
  ], { mainPath: "Project/main.tkp", projectFolder: "Project" }, curationAuthority("review-protected-sibling"));
  ok(reviewed.ok);
  const restored = await groups.restore(legacy.value.id, { only: [selectedPath] });
  ok(restored.ok);
  deepEqual(host.bytesOf(selectedPath), bytes("selected before"));
  deepEqual(host.bytesOf(protectedPath), bytes("protected legacy"));
});
test("initial curation may shrink a tileset while saved-version recovery retains the existing slot floor", async () => {
  const source = readTileset(exampleTileset(1), "Tiles/source.tst"); ok(source.ok);
  const tile = source.value.tiles[0];
  ok(tile !== undefined);
  const secondTile = { ...tile, pixels: tile.pixels.slice() };
  secondTile.pixels[0] = (secondTile.pixels[0]! + 1) % 256;
  const originalResult = writeTileset({ ...source.value, tiles: [tile, secondTile] }); ok(originalResult.ok);
  const smallerResult = writeTileset({ ...source.value, tiles: [tile] }); ok(smallerResult.ok);
  const original = originalResult.value;
  const smaller = smallerResult.value;
  const { host, env } = fixture();
  const path = "Tiles/intentional-shrink.tst";
  ok((await host.fs.writeProject("memory-project", path, original)).ok);
  const authority = curationAuthority();
  const groups = createCheckpointGroups(env);
  const prepared = await groups.prepareCuration(
    [{ path, bytes: smaller, expectedBefore: original, checkpointBefore: original }],
    { mainPath: "Project/main.tkp", projectFolder: "Project" }, authority,
  );
  ok(prepared.ok, prepared.ok ? "" : prepared.error.message);
  const published = await groups.publishCuration(prepared.value.id, authority);
  ok(published.ok, published.ok ? "" : published.error.message);
  const curated = readTileset(host.bytesOf(path)!, path); ok(curated.ok);
  equal(curated.value.tiles.length, 1, "the initial reviewed operation is allowed to intentionally shrink");

  const floorPath = "Tiles/saved-floor.tst";
  ok((await host.fs.writeProject("memory-project", floorPath, original)).ok);
  const restored = await createCheckpointGroups(env).restoreTargets([
    { path: floorPath, bytes: smaller, expectedBefore: original },
  ]);
  ok(restored.ok);
  ok(restored.value.files[0]?.message?.includes("Kept saved tile slot 2."));
  const floor = readTileset(host.bytesOf(floorPath)!, floorPath); ok(floor.ok);
  equal(floor.value.tiles.length, 2, "historical restoration retains newer saved slots");
});

test("named saved-revision checkpoints compare persisted bytes, not dirty editor buffers", async () => {
  const { host, env } = fixture();
  const groups = createCheckpointGroups({ ...env, current: async () => bytes("unsaved buffer") });
  const result = await groups.createNamedCheckpoint("Previous saved revision", [
    { path: "Misc/a.anm", bytes: null, expectedBefore: bytes("original") },
  ]);
  ok(result.ok);
  deepEqual(host.bytesOf("Misc/a.anm"), bytes("original"));
  const before = await groups.preview(result.value.id, "Misc/a.anm", "before"); ok(before.ok);
  deepEqual(before.value?.bytes, bytes("original"));
  const after = await groups.preview(result.value.id, "Misc/a.anm", "after"); ok(after.ok);
  deepEqual(after.value?.bytes, bytes("original"));
});


test("durable groups survive restart, restore originals and absent files, and restore the restore", async () => {
  const { host, env } = fixture();
  const result = await createCheckpointGroups(env).commit(targets); ok(result.ok);
  deepEqual(result.value.files.map((file) => file.status), ["written", "written"]);
  const restarted = createCheckpointGroups(env);
  const listed = await restarted.list(); ok(listed.ok); equal(listed.value.length, 1);
  const restore = await restarted.restore(result.value.id); ok(restore.ok);
  deepEqual(host.bytesOf("Misc/a.anm"), bytes("original")); equal(host.bytesOf("Bitmap/frame.tbm"), undefined);
  equal(restore.value.reason, "before-restore");
  const reverse = await createCheckpointGroups(env).restore(restore.value.id); ok(reverse.ok);
  deepEqual(host.bytesOf("Misc/a.anm"), bytes("animation")); deepEqual(host.bytesOf("Bitmap/frame.tbm"), bytes("tile"));
});

test("ordered checkpoint dependencies write prerequisites first, invert safely on every restore, and block partial dependency restores", async () => {
  const { host, env } = fixture();
  const tilesetPath = "Tiles/nested/roof.tst";
  const bitmapPath = "Bitmap/roof.tbm";
  const oldTileset = bytes("old tiles");
  const newTileset = bytes("new tiles");
  const oldBitmap = bytes("old layout");
  const newBitmap = bytes("layout references new slots");
  host.seed(tilesetPath, oldTileset);
  host.seed(bitmapPath, oldBitmap);
  const writes: string[] = [];
  const fs: FileSystemService = { ...env.fs, async writeProject(projectId, path, value) {
    if (!path.startsWith(".tkr-history/")) writes.push(path);
    return env.fs.writeProject(projectId, path, value);
  } };
  const groups = createCheckpointGroups({ ...env, fs });
  const committed = await groups.commit([
    { path: tilesetPath, bytes: newTileset, expectedBefore: oldTileset },
    { path: bitmapPath, bytes: newBitmap, expectedBefore: oldBitmap, dependsOn: [tilesetPath] },
  ]);
  ok(committed.ok);
  equal(committed.value.schema, 2);
  deepEqual(writes, [tilesetPath, bitmapPath]);
  const partial = await groups.restore(committed.value.id, { only: [tilesetPath] });
  ok(!partial.ok);
  equal(partial.error.message, "Ordered checkpoint dependencies must be restored as a complete group.");
  deepEqual(writes, [tilesetPath, bitmapPath]);
  const restored = await groups.restore(committed.value.id);
  ok(restored.ok);
  deepEqual(writes.slice(2), [bitmapPath, tilesetPath]);
  deepEqual(host.bytesOf(tilesetPath), oldTileset);
  deepEqual(host.bytesOf(bitmapPath), oldBitmap);
  equal(restored.value.schema, 2);
  const partialReverse = await groups.restore(restored.value.id, { only: [bitmapPath] });
  ok(!partialReverse.ok);
  equal(partialReverse.error.message, "Ordered checkpoint dependencies must be restored as a complete group.");
  deepEqual(writes, [tilesetPath, bitmapPath, bitmapPath, tilesetPath]);
  const reversed = await groups.restore(restored.value.id);
  ok(reversed.ok);
  deepEqual(writes.slice(4), [tilesetPath, bitmapPath]);
  deepEqual(host.bytesOf(tilesetPath), newTileset);
  deepEqual(host.bytesOf(bitmapPath), newBitmap);
  const restoredAgain = await groups.restore(reversed.value.id);
  ok(restoredAgain.ok);
  deepEqual(writes.slice(6), [bitmapPath, tilesetPath]);
  deepEqual(host.bytesOf(tilesetPath), oldTileset);
  deepEqual(host.bytesOf(bitmapPath), oldBitmap);
});
test("schema-1 readers refuse dependency-bearing manifests rather than replaying them unsafely", async () => {
  const { host, env } = fixture();
  const prerequisite = "Tiles/roof.tst";
  const dependent = "Bitmap/roof.tbm";
  host.seed(prerequisite, bytes("old tiles"));
  host.seed(dependent, bytes("old layout"));
  const groups = createCheckpointGroups(env);
  const committed = await groups.commit([
    { path: prerequisite, bytes: bytes("new tiles") },
    { path: dependent, bytes: bytes("new layout"), dependsOn: [prerequisite] },
  ]);
  ok(committed.ok);
  const manifestPath = `.tkr-history/groups/${committed.value.id}.json`;
  const manifest = JSON.parse(new TextDecoder().decode(host.bytesOf(manifestPath)!)) as { schema: number; files: { dependsOn?: string[] }[] };
  manifest.schema = 1;
  host.seed(manifestPath, bytes(JSON.stringify(manifest)));
  const listed = await groups.list();
  ok(listed.ok);
  const invalid = listed.value.find((entry) => entry.id === committed.value.id);
  ok(invalid !== undefined && "error" in invalid);
  equal((await groups.retry(committed.value.id)).ok, false);
  equal((await groups.restore(committed.value.id)).ok, false);
  deepEqual(host.bytesOf(prerequisite), bytes("new tiles"));
  deepEqual(host.bytesOf(dependent), bytes("new layout"));
});

test("legacy schema-2 replay skips superseded snapshots and falls back past a malformed newer digest", async () => {
  const { host, env } = fixture();
  const groups = createCheckpointGroups(env);
  const prerequisite = "Tiles/progress-root.tst";
  const dependent = "Bitmap/progress-dependent.tbm";
  const created = await groups.commit([
    { path: prerequisite, bytes: bytes("root") },
    { path: dependent, bytes: bytes("dependent"), dependsOn: [prerequisite] },
  ]);
  ok(created.ok);
  equal(created.value.schema, 2);
  const legacy = {
    schema: created.value.schema, id: created.value.id, reason: created.value.reason, time: created.value.time,
    name: created.value.name, restores: created.value.restores, files: created.value.files, uncovered: created.value.uncovered,
  };
  const snapshot = {
    ...legacy,
    files: legacy.files.map((file) => ({ ...file, status: "failed" as const, message: "legacy progress snapshot" })),
  };
  const snapshotBytes = bytes(JSON.stringify(snapshot));
  const corruptSnapshot = {
    ...snapshot,
    files: snapshot.files.map((file, index) => index === 0
      ? { ...file, after: "bad", status: "written" as const, message: "malformed newer snapshot" }
      : file),
  };
  const corruptBytes = bytes(JSON.stringify(corruptSnapshot));
  host.seed(`.tkr-history/progress/${created.value.id}/1.json`, snapshotBytes);
  host.seed(`.tkr-history/progress/${created.value.id}/2.json`, snapshotBytes);
  host.seed(`.tkr-history/progress/${created.value.id}/3.json`, snapshotBytes);
  host.seed(`.tkr-history/progress/${created.value.id}/4.json`, corruptBytes);
  const progressReads: string[] = [];
  const fs: FileSystemService = {
    ...host.fs,
    async readProject(project, path) {
      if (path.startsWith(`.tkr-history/progress/${created.value.id}/`)) progressReads.push(path);
      return host.fs.readProject(project, path);
    },
  };
  const listed = await createCheckpointGroups({ ...env, fs }).list();
  ok(listed.ok);
  const loaded = listed.value.find((entry) => !("error" in entry) && entry.id === created.value.id);
  ok(loaded !== undefined && !("error" in loaded));
  deepEqual(loaded.files.map((file) => file.status), ["failed", "failed"]);
  deepEqual(loaded.files.map((file) => file.after), snapshot.files.map((file) => file.after));
  deepEqual(progressReads.map((path) => path.slice(path.lastIndexOf("/") + 1)), ["4.json", "3.json"]);

});

test("registerWritten refreshes its append position after another adapter records progress", async () => {
  const { host, env } = fixture();
  const fsA: FileSystemService = { ...host.fs };
  const fsB: FileSystemService = { ...host.fs };
  const groupsA = createCheckpointGroups({ ...env, fs: fsA });
  const groupsB = createCheckpointGroups({ ...env, fs: fsB });
  const first = "Misc/a.anm";
  const second = "Bitmap/from-another-adapter.tbm";
  const begun = await groupsA.begin([first, second]);
  ok(begun.ok);
  ok((await groupsA.registerWritten(begun.value.id, first, bytes("first"))).ok);
  ok((await groupsB.registerWritten(begun.value.id, second, bytes("second"))).ok);
  ok((await groupsA.registerWritten(begun.value.id, first, bytes("first again"))).ok);
  const progress = await host.fs.listProject(env.projectId, `.tkr-history/progress/${begun.value.id}`);
  ok(progress.ok);
  deepEqual(progress.value.map((entry) => entry.name).sort(), ["1.json", "2.json", "3.json"]);
  const listed = await groupsA.list();
  ok(listed.ok);
  const loaded = listed.value.find((entry) => !("error" in entry) && entry.id === begun.value.id);
  ok(loaded !== undefined && !("error" in loaded));
  deepEqual(loaded.files.map((file) => file.status), ["written", "written"]);
});

test("registerWritten avoids re-reading already-applied progress records and picks up another adapter's writes", async () => {
  const { host, env } = fixture();
  const progressReadsA: string[] = [];
  const fsA: FileSystemService = {
    ...host.fs,
    async readProject(project, path) {
      if (path.includes("/progress/")) progressReadsA.push(path);
      return host.fs.readProject(project, path);
    },
  };
  const groupsA = createCheckpointGroups({ ...env, fs: fsA });
  const groupsB = createCheckpointGroups({ ...env, fs: { ...host.fs } });
  const paths = Array.from({ length: 10 }, (_, index) => `Misc/file-${index}.anm`);
  const begun = await groupsA.begin(paths);
  ok(begun.ok);
  const groupId = begun.value.id;

  for (let index = 0; index < 5; index++) {
    const recorded = await groupsA.registerWritten(groupId, paths[index]!, bytes(`item-${index}`));
    ok(recorded.ok);
    for (let writtenIndex = 0; writtenIndex <= index; writtenIndex++) {
      equal(recorded.value.files[writtenIndex]!.status, "written");
    }
    for (let pendingIndex = index + 1; pendingIndex < paths.length; pendingIndex++) {
      equal(recorded.value.files[pendingIndex]!.status, "pending");
    }
  }
  equal(progressReadsA.length, 0);

  ok((await groupsB.registerWritten(groupId, paths[5]!, bytes("item-5"))).ok);
  const afterB = await groupsA.registerWritten(groupId, paths[6]!, bytes("item-6"));
  ok(afterB.ok);
  deepEqual(progressReadsA, [`.tkr-history/progress/${groupId}/6.json`]);
  const progress = await host.fs.listProject(env.projectId, `.tkr-history/progress/${groupId}`);
  ok(progress.ok);
  deepEqual(
    progress.value.map((entry) => entry.name).sort((a, b) => Number(a.slice(0, -5)) - Number(b.slice(0, -5))),
    ["1.json", "2.json", "3.json", "4.json", "5.json", "6.json", "7.json"],
  );
  for (let index = 0; index <= 6; index++) {
    equal(afterB.value.files[index]!.status, "written");
  }
  for (let index = 7; index < paths.length; index++) {
    equal(afterB.value.files[index]!.status, "pending");
  }
});

test("retry checks prerequisite bytes on disk, refuses stale authority, and resumes a valid partial group", async () => {
  const { host, env } = fixture();
  const tilesetPath = "Tiles/roof.tst";
  const bitmapPath = "Bitmap/roof.tbm";
  const oldTileset = bytes("old tiles");
  const newTileset = bytes("new tiles");
  const oldBitmap = bytes("old layout");
  const newBitmap = bytes("new layout");
  host.seed(tilesetPath, oldTileset);
  host.seed(bitmapPath, oldBitmap);
  let authoritativeTileset = oldTileset;
  let failBitmap = true;
  let changeAfterConsent = false;
  const fs: FileSystemService = { ...env.fs, async writeProject(projectId, path, value) {
    if (path === bitmapPath && failBitmap) {
      failBitmap = false;
      return platformError("io-error", "layout write failed");
    }
    return env.fs.writeProject(projectId, path, value);
  } };
  const groups = createCheckpointGroups({
    ...env,
    fs,
    consent: async () => {
      if (changeAfterConsent) {
        changeAfterConsent = false;
        host.seed(tilesetPath, oldTileset);
      }
      return true;
    },
    current: async (path) => {
      if (path === tilesetPath) return authoritativeTileset;
      const saved = await fs.readProject(env.projectId, path);
      return saved.ok ? saved.value : null;
    },
  });
  const committed = await groups.commit([
    { path: tilesetPath, bytes: newTileset },
    { path: bitmapPath, bytes: newBitmap, dependsOn: [tilesetPath] },
  ]);
  ok(committed.ok);
  deepEqual(committed.value.files.map((file) => file.status), ["written", "failed"]);
  authoritativeTileset = newTileset;
  host.seed(tilesetPath, bytes("third-party change"));
  const retried = await groups.retry(committed.value.id);
  ok(retried.ok);
  equal(retried.value.files[1]?.status, "failed");
  equal(retried.value.files[1]?.message?.includes("not at the checkpoint's recorded version"), true);
  deepEqual(host.bytesOf(bitmapPath), oldBitmap);
  host.seed(tilesetPath, newTileset);
  changeAfterConsent = true;
  const tooLate = await groups.retry(committed.value.id);
  ok(tooLate.ok);
  equal(tooLate.value.files[1]?.status, "failed");
  deepEqual(host.bytesOf(bitmapPath), oldBitmap, "replacement during confirmation cannot publish a dangling bitmap");
  host.seed(tilesetPath, newTileset);
  const resumed = await groups.retry(committed.value.id);
  ok(resumed.ok);
  deepEqual(resumed.value.files.map((file) => file.status), ["written", "written"]);
  deepEqual(host.bytesOf(bitmapPath), newBitmap);
});

test("reversing a partial restore accepts a verified prerequisite that never changed", async () => {
  const { host, env } = fixture();
  const tilesetPath = "Tiles/roof.tst";
  const bitmapPath = "Bitmap/roof.tbm";
  const oldTileset = bytes("old tiles");
  const newTileset = bytes("new tiles");
  const oldBitmap = bytes("old layout");
  const newBitmap = bytes("new layout");
  host.seed(tilesetPath, oldTileset);
  host.seed(bitmapPath, oldBitmap);
  let refuseTileset = false;
  const groups = createCheckpointGroups({ ...env, fs: { ...env.fs, async writeProject(projectId, path, value) {
    if (refuseTileset && path === tilesetPath) return platformError("io-error", "tileset write refused");
    return env.fs.writeProject(projectId, path, value);
  } } });
  const committed = await groups.commit([
    { path: tilesetPath, bytes: newTileset },
    { path: bitmapPath, bytes: newBitmap, dependsOn: [tilesetPath] },
  ]);
  ok(committed.ok);
  refuseTileset = true;
  const partial = await groups.restore(committed.value.id);
  ok(partial.ok);
  deepEqual(partial.value.files.map(({ path, status }) => [path, status]), [[bitmapPath, "written"], [tilesetPath, "failed"]]);
  const reversed = await groups.restore(partial.value.id);
  ok(reversed.ok);
  deepEqual(reversed.value.files.map(({ path, status }) => [path, status]), [[tilesetPath, "already-as-wanted"], [bitmapPath, "written"]]);
  deepEqual(host.bytesOf(tilesetPath), newTileset);
  deepEqual(host.bytesOf(bitmapPath), newBitmap);
});

test("a failed creation intent is not a successful receipt authorizing deletion", async () => {
  const { host, env } = fixture();
  const path = "Bitmap/generated.tbm";
  const created = bytes("partially written");
  const fs: FileSystemService = { ...env.fs, async writeProject(projectId, target, value) {
    if (target === path) {
      host.seed(path, value);
      return platformError("io-error", "write reported failure");
    }
    return env.fs.writeProject(projectId, target, value);
  } };
  const groups = createCheckpointGroups({ ...env, fs });
  const committed = await groups.commit([{ path, bytes: created }]);
  ok(committed.ok);
  equal(committed.value.files[0]?.status, "failed");
  const restored = await groups.restore(committed.value.id);
  ok(restored.ok);
  equal(restored.value.files[0]?.status, "kept-uncertain");
  deepEqual(host.bytesOf(path), created);
});
test("history failures stop before target writes; target failures preserve written/pending status and consented retry", async () => {
  const { host, env, setConsent } = fixture();
  host.failWrites({ code: "io-error", message: "history unavailable" });
  equal((await createCheckpointGroups(env).commit(targets)).ok, false);
  equal(host.bytesOf("Bitmap/frame.tbm"), undefined); deepEqual(host.bytesOf("Misc/a.anm"), bytes("original"));
  host.failWrites(null);
  let fail = true;
  const fs: FileSystemService = { ...host.fs, async writeProject(project, path, data) {
    if (path === "Misc/a.anm" && fail) { host.seed(path, data); return platformError("io-error", "write reported failure after partial output"); }
    return host.fs.writeProject(project, path, data);
  } };
  const groups = createCheckpointGroups({ ...env, fs });
  const committed = await groups.commit([...targets, { path: "Misc/last.anm", bytes: bytes("last") }]); ok(committed.ok);
  deepEqual(committed.value.files.map((file) => file.status), ["written", "failed", "pending"]);
  equal(host.bytesOf("Misc/last.anm"), undefined);
  fail = false; setConsent(false);
  const declined = await createCheckpointGroups({ ...env, fs }).retry(committed.value.id); ok(declined.ok); equal(declined.value.files[1]!.status, "failed");
  setConsent(true);
  const retried = await groups.retry(committed.value.id); ok(retried.ok);
  deepEqual(retried.value.files.map((file) => file.status), ["written", "written", "written"]);
});

test("torn progress after a durable write has no deletion receipt and keeps the created file during recovery", async () => {
  const { host, env } = fixture();
  let targetWritten = false;
  const fs: FileSystemService = { ...host.fs, async writeProject(project, path, data) {
    if (path.includes("/progress/") && targetWritten) { host.seed(path, bytes("{torn")); return platformError("io-error", "progress failed"); }
    const result = await host.fs.writeProject(project, path, data);
    if (path === targets[0]!.path) targetWritten = true;
    return result;
  } };
  const result = await createCheckpointGroups({ ...env, fs }).commit(targets); ok(result.ok);
  equal(result.value.files[0]!.status, "failed");
  deepEqual(host.bytesOf("Bitmap/frame.tbm"), bytes("tile"));
  const restarted = createCheckpointGroups(env);
  const listed = await restarted.list(); ok(listed.ok); ok(!("error" in listed.value[0]!)); equal(listed.value[0]!.files[0]!.status, "writing");
  const restored = await restarted.restore(result.value.id); ok(restored.ok);
  equal(restored.value.files[0]?.status, "kept-uncertain");
  deepEqual(host.bytesOf("Bitmap/frame.tbm"), bytes("tile"));
  deepEqual(host.bytesOf("Misc/a.anm"), bytes("original"));
});

test("corrupt or missing recovery bytes refuse all destructive restore writes", async () => {
  for (const missing of [false, true]) {
    const { host, env } = fixture(); const groups = createCheckpointGroups(env);
    const result = await groups.commit(targets); ok(result.ok);
    const digest = result.value.files[1]!.before!;
    const path = `.tkr-history/contents/${digest}`;
    if (missing) await host.fs.delete(path); else host.seed(path, bytes("corrupt"));
    equal((await groups.restore(result.value.id)).ok, false);
    deepEqual(host.bytesOf("Bitmap/frame.tbm"), bytes("tile")); deepEqual(host.bytesOf("Misc/a.anm"), bytes("animation"));
  }
});

test("declined collisions, aliases, directories, invalid paths and open-document refusals change no targets", async () => {
  const { host, env, setConsent, setGuard } = fixture(); const groups = createCheckpointGroups(env);
  setConsent(false); equal((await groups.commit(targets)).ok, false); equal(host.bytesOf("Bitmap/frame.tbm"), undefined);
  setConsent(true);
  for (const paths of [["Misc/A.anm", "Misc/a.anm"], ["../escape"], [".tkr-history/x"], ["Misc/a.anm/nested"]]) {
    equal((await groups.commit(paths.map((path) => ({ path, bytes: bytes("bad") })))).ok, false);
  }
  const ambiguous = createCheckpointGroups({ ...env, fs: { ...host.fs, listProject: async (project, path) => path === "Misc" ? { ok: true, value: [{ name: "a.anm", kind: "file" }, { name: "A.anm", kind: "file" }] } : host.fs.listProject(project, path) } });
  equal((await ambiguous.commit(targets)).ok, false);
  setGuard("Close the unsaved document first"); equal((await groups.commit(targets)).ok, false);
  deepEqual(host.bytesOf("Misc/a.anm"), bytes("original"));
});

test("external changes during interruption need fresh consent and a retired project cannot delete", async () => {
  const { host, env, setConsent } = fixture();
  const committed = await createCheckpointGroups(env).commit(targets); ok(committed.ok);
  let active = true;
  const fs: FileSystemService = { ...host.fs, deleteProject: (project, path) => active ? host.fs.deleteProject(project, path) : Promise.resolve(platformError("unavailable", "retired project")) };
  active = false;
  const restored = await createCheckpointGroups({ ...env, fs }).restore(committed.value.id); ok(restored.ok);
  equal(restored.value.files[0]!.status, "failed"); deepEqual(host.bytesOf("Bitmap/frame.tbm"), bytes("tile"));
  host.seed("Bitmap/frame.tbm", bytes("external")); setConsent(false); active = true;
  const retry = await createCheckpointGroups({ ...env, fs }).retry(restored.value.id); ok(retry.ok);
  equal(retry.value.files[0]!.status, "failed"); deepEqual(host.bytesOf("Bitmap/frame.tbm"), bytes("external"));
});

test("ignore changes are explicit and recoverable while group deletion only removes the selected manifest", async () => {
  const { host, env } = fixture();
  host.seed(".gitignore", bytes("existing/\n"));
  const groups = createCheckpointGroups(env);
  equal(host.bytesOf(".gitignore")?.length, bytes("existing/\n").length);
  ok((await groups.ignoreHistory()).ok);
  deepEqual(host.bytesOf(".gitignore"), bytes("existing/\n/.tkr-history/\n"));
  const list = await groups.list(); ok(list.ok); equal(list.value.length, 1);
  const restored = await groups.restore(list.value[0]!.id); ok(restored.ok);
  deepEqual(host.bytesOf(".gitignore"), bytes("existing/\n"));
  ok((await groups.deleteGroup(list.value[0]!.id)).ok);
  const remaining = await groups.list(); ok(remaining.ok); equal(remaining.value.length, 1); ok(!("error" in remaining.value[0]!)); equal(remaining.value[0]!.reason, "before-restore");
});

test("torn capture entries remain diagnosable and deletable without hiding valid recovery groups", async () => {
  const { host, env } = fixture(); const groups = createCheckpointGroups(env);
  const committed = await groups.commit(targets); ok(committed.ok);
  host.seed(".tkr-history/groups/torn-2.json", bytes("{torn"));
  const listed = await groups.list(); ok(listed.ok);
  equal(listed.value.length, 2);
  const invalid = listed.value.find((entry) => entry.id === "torn-2"); ok(invalid);
  ok("error" in invalid); equal(invalid.path, ".tkr-history/groups/torn-2.json");
  ok(invalid.error.length > 0); equal("files" in invalid, false); equal("time" in invalid, false); equal("reason" in invalid, false);
  equal((await groups.retry("torn-2")).ok, false); equal((await groups.restore("torn-2")).ok, false);
  const restored = await groups.restore(committed.value.id); ok(restored.ok);
  deepEqual(host.bytesOf("Misc/a.anm"), bytes("original")); equal(host.bytesOf("Bitmap/frame.tbm"), undefined);
  for (const id of ["../escape", "", "torn-2.json", "nested/id", "nested\\id"]) equal((await groups.deleteGroup(id)).ok, false);
  ok(host.bytesOf(".tkr-history/groups/torn-2.json"));
  ok((await groups.deleteGroup("torn-2")).ok); equal(host.bytesOf(".tkr-history/groups/torn-2.json"), undefined);
  const remaining = await groups.list(); ok(remaining.ok); equal(remaining.value.length, 2);
  ok(remaining.value.every((entry) => !("error" in entry)));
});

test("reviewed script capture publishes every intent or none and never replays a partial batch on restart", async () => {
  const { host, env } = fixture();
  let writes = 0;
  const fs: FileSystemService = { ...host.fs, async writeProject(project, path, data) {
    if (path.startsWith(".tkr-history/contents/") && ++writes === 2) return platformError("io-error", "interrupted before capture completed");
    return await host.fs.writeProject(project, path, data);
  } };
  const batch = [{ ...targets[0]!, expectedBefore: null }, { ...targets[1]!, expectedBefore: bytes("original") }];
  const interrupted = await createCheckpointGroups({ ...env, fs }).prepareScripts(batch, "Format");
  equal(interrupted.ok, false);
  const restarted = createCheckpointGroups(env);
  const empty = await restarted.list(); ok(empty.ok); deepEqual(empty.value, []);
  const captured = await restarted.prepareScripts(batch, "Format"); ok(captured.ok);
  const id = captured.value.id;
  const afterCrash = createCheckpointGroups(env);
  // The process died after writing the first file but before recording its receipt.
  host.seed(batch[0]!.path, batch[0]!.bytes);
  host.seed(batch[1]!.path, bytes("edited externally"));
  const first = await afterCrash.preview(id, batch[0]!.path, "after"); ok(first.ok);
  const second = await afterCrash.preview(id, batch[1]!.path, "after"); ok(second.ok);
  deepEqual(first.value?.bytes, batch[0]!.bytes);
  deepEqual(second.value?.bytes, batch[1]!.bytes);
  equal((await afterCrash.retry(id)).ok, false);
  equal((await afterCrash.apply(id)).ok, false);
  deepEqual(host.bytesOf(batch[0]!.path), batch[0]!.bytes);
  const restored = await afterCrash.restore(id); ok(restored.ok);
  deepEqual(host.bytesOf(batch[0]!.path), batch[0]!.bytes, "a matching intent without a write receipt does not prove ownership");
  deepEqual(host.bytesOf(batch[1]!.path), bytes("edited externally"), "restore does not touch an unrelated edit");
  deepEqual(restored.value.files.map((file) => file.status), ["kept-uncertain", "kept-changed"]);
  const recorded = await afterCrash.registerWritten(id, batch[0]!.path, batch[0]!.bytes); ok(recorded.ok);
  const restoredWithReceipt = await afterCrash.restore(id); ok(restoredWithReceipt.ok);
  equal(host.bytesOf(batch[0]!.path), undefined, "a restore removes a matching copy once its write was recorded");
  deepEqual(restoredWithReceipt.value.files.map((file) => file.status), ["written", "kept-changed"]);
  const forced = await afterCrash.restore(id, { only: [batch[1]!.path], deleteUncertain: [batch[1]!.path] }); ok(forced.ok);
  equal(forced.value.files[0]?.status, "kept-changed");
  deepEqual(host.bytesOf(batch[1]!.path), bytes("edited externally"));
});

test("a reviewed checkpoint never accepts receipts for another spelling or restores a renamed alias", async () => {
  const { host, env } = fixture();
  const groups = createCheckpointGroups(env);
  const path = "Misc/a.anm";
  const alias = "Misc/A.anm";
  const reviewed = bytes("reviewed");
  equal((await groups.prepareScripts([{ path: alias, bytes: reviewed }], "Format")).ok, false);
  const group = await groups.prepareScripts([{ path, bytes: reviewed }], "Format"); ok(group.ok);
  host.seed(path, reviewed);
  equal((await groups.registerWritten(group.value.id, alias, reviewed)).ok, false);
  ok((await groups.registerWritten(group.value.id, path, reviewed)).ok);
  ok((await host.fs.rename(path, alias)).ok);
  const restored = await groups.restore(group.value.id); ok(restored.ok);
  equal(restored.value.files[0]?.status, "kept-changed");
  deepEqual(restored.value.files.map(({ before, after }) => [before, after]), [[null, null]]);
  deepEqual(host.bytesOf(alias), reviewed);
});

test("Undo Restore ignores a generated copy refused by the late open-file guard", async () => {
  const { host, env } = fixture();
  const path = "Prg/generated.prg";
  const rendered = bytes("output");
  let guardCallsAfterSource = 0;
  const groups = createCheckpointGroups({ ...env, async guard(candidate, removing) {
    if (candidate === path && removing && ++guardCallsAfterSource === 3) return `${candidate} opened before removal.`;
    return null;
  } });
  const source = await groups.prepareScripts([{ path, bytes: rendered }], "Update older syntax"); ok(source.ok);
  host.seed(path, rendered);
  ok((await groups.registerWritten(source.value.id, path, rendered)).ok);
  const restored = await groups.restore(source.value.id); ok(restored.ok);
  equal(guardCallsAfterSource, 3);
  equal(restored.value.files[0]?.status, "failed");
  ok(restored.value.files[0]?.before !== null, "the failed row retains the intended transfer for diagnosis");
  host.seed(path, bytes("new work after refusal"));
  const reverse = await createCheckpointGroups(env).restore(restored.value.id); ok(reverse.ok);
  equal(reverse.value.files[0]?.status, "kept-changed");
  deepEqual(host.bytesOf(path), bytes("new work after refusal"));
});

test("script restore isolates a file changed between confirmation and capture", async () => {
  const { host, env } = fixture();
  const changedPath = "Prg/changed.prg";
  const restoredPath = "Prg/unchanged.prg";
  const original = bytes("original program");
  const reviewed = bytes("reviewed output");
  const intervening = bytes("new external edit");
  host.seed(changedPath, original);
  host.seed(restoredPath, original);
  let confirmed = false;
  let changedReads = 0;
  const groups = createCheckpointGroups({
    ...env,
    async current(path) {
      // The first read compares the confirmation; the next read captures the restore checkpoint.
      if (confirmed && path === changedPath && ++changedReads === 2) host.seed(path, intervening);
      return host.bytesOf(path) ?? null;
    },
  });
  const source = await groups.prepareScripts(
    [changedPath, restoredPath].map((path) => ({ path, bytes: reviewed, expectedBefore: original })),
    "Update older syntax",
  );
  ok(source.ok);
  for (const path of [changedPath, restoredPath]) {
    host.seed(path, reviewed);
    ok((await groups.registerWritten(source.value.id, path, reviewed)).ok);
  }
  const restored = await groups.restore(source.value.id, {
    async confirmBefore(paths) {
      deepEqual(paths, [changedPath, restoredPath]);
      confirmed = true;
      return new Map(paths.map((path) => [path, reviewed]));
    },
  });
  ok(restored.ok);
  deepEqual(restored.value.files.map((file) => [file.path, file.status]), [[changedPath, "failed"], [restoredPath, "written"]]);
  equal(restored.value.files[0]?.message, `${changedPath} changed since review; choose the version again.`);
  deepEqual(host.bytesOf(changedPath), intervening);
  deepEqual(host.bytesOf(restoredPath), original);
});

test("Undo Restore does not reverse a pending checkpoint reopened before the first dispatch", async () => {
  const { host, env } = fixture();
  const path = "Prg/generated.prg";
  const rendered = bytes("output");
  let reached!: () => void;
  let abandon!: () => void;
  const pending = new Promise<void>((resolve) => { reached = resolve; });
  const gate = new Promise<void>((resolve) => { abandon = resolve; });
  let calls = 0;
  const running = createCheckpointGroups({ ...env, async guard(candidate, removing) {
    if (candidate === path && removing && ++calls === 2) {
      reached();
      await gate;
      return "Original restore interrupted before dispatch.";
    }
    return null;
  } });
  const source = await running.prepareScripts([{ path, bytes: rendered }], "Update older syntax"); ok(source.ok);
  host.seed(path, rendered);
  ok((await running.registerWritten(source.value.id, path, rendered)).ok);
  const original = running.restore(source.value.id);
  await pending;
  try {
    // Use fresh adapter identity and reload the on-disk manifest, with no in-process operation state.
    const reopened = createCheckpointGroups({ ...env, fs: { ...env.fs } });
    const listed = await reopened.list(); ok(listed.ok);
    const captured = listed.value.find((entry) => "files" in entry && entry.reason === "before-restore");
    ok(captured !== undefined && "files" in captured && captured.files[0]?.status === "pending");
    host.seed(path, bytes("new work after interruption"));
    const reverse = await reopened.restore(captured.id); ok(reverse.ok);
    equal(reverse.value.files[0]?.status, "kept-changed");
    deepEqual(host.bytesOf(path), bytes("new work after interruption"));
  } finally {
    abandon();
    await original;
  }
});

test("consenting after a reviewed project retires creates neither History directories nor a capture", async () => {
  const { host, env } = fixture();
  let current = true;
  let asked = false;
  const groups = createCheckpointGroups({
    ...env,
    consent: async (_paths, purpose) => {
      equal(purpose, "reviewed-scripts");
      asked = true;
      current = false;
      return true;
    },
  });
  const result = await groups.prepareScripts(targets, "Reviewed workflow", () => current);
  equal(asked, true);
  ok(!result.ok);
  equal(result.error.message, "The selected project changed; no further files were written.");
  const historyDir = await host.fs.stat(".tkr-history");
  ok(!historyDir.ok);
  equal(historyDir.error.code, "not-found");
  deepEqual(host.bytesOf("Misc/a.anm"), bytes("original"));
  equal(host.bytesOf("Bitmap/frame.tbm"), undefined);
});
test("creation-only capture refuses an identical destination that appears during checkpoint capture", async () => {
  const { host, env } = fixture();
  const path = "Tiles/brush.tkrart";
  let collided = false;
  let consentCalls = 0;
  const groups = createCheckpointGroups({
    ...env,
    consent: async () => { consentCalls++; return true; },
    hash: async (value) => {
      const digest = createHash("sha256").update(value).digest("hex");
      if (!collided) { collided = true; host.seed(path, bytes("planned")); }
      return digest;
    },
  });
  const created = await groups.createOnly([{ path, bytes: bytes("planned") }], async () => null, null, null);
  ok(created.ok);
  equal(created.value.files[0]?.status, "pending");
  equal(consentCalls, 0);
  deepEqual(host.bytesOf(path), bytes("planned"));
});

test("creation-only capture refuses an oversized existing file without reading its contents", async () => {
  const { host, env } = fixture();
  const path = "Tiles/large-existing.tkrart";
  const existing = new Uint8Array(2 * 1024 * 1024);
  host.seed(path, existing);
  let destinationReads = 0;
  const fs: FileSystemService = {
    ...host.fs,
    async readProject(projectId, readPath) {
      if (readPath === path) destinationReads++;
      return host.fs.readProject(projectId, readPath);
    },
  };
  const result = await createCheckpointGroups({ ...env, fs }).createOnly(
    [{ path, bytes: bytes("planned") }], async () => null, null, null,
  );
  ok(!result.ok);
  equal(destinationReads, 0);
  equal(host.bytesOf(path)?.byteLength, existing.byteLength);
});

test("a queued creation-only request cancels before capture after project switch", async () => {
  const { host, env } = fixture();
  // The editor-model test contract uses ES2022, so the deferred promise uses its executor form.
  let reached!: () => void;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { reached = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let firstHash = true;
  const groups = createCheckpointGroups({
    ...env,
    hash: async (value) => {
      if (firstHash) { firstHash = false; reached(); await gate; }
      return createHash("sha256").update(value).digest("hex");
    },
  });
  const preceding = groups.commit([{ path: "Misc/queued.anm", bytes: bytes("preceding") }]);
  await blocked;
  let current = true;
  let guardCalls = 0;
  const creation = groups.createOnly([{ path: "Tiles/cancelled.tkrart", bytes: bytes("brush") }], async () => {
    guardCalls++;
    return null;
  }, () => current, null);
  current = false;
  release();
  ok((await preceding).ok);
  const cancelled = await creation;
  ok(!cancelled.ok);
  equal(guardCalls, 0);
  equal(host.bytesOf("Tiles/cancelled.tkrart"), undefined);
});
test("creation-only request validation grows linearly with published files", async () => {
  const measure = async (count: number) => {
    const { host, env } = fixture();
    // Capture is complete once the checkpoint manifest is persisted: the manifest write is the last capture-phase
    // operation, so env.guard calls before it are capture-phase calls and request.guard calls before it are early.
    let manifestPersisted = false;
    let captureGuardCalls = 0;
    let requestGuardCalls = 0;
    let requestGuardCallsBeforeManifest = 0;
    const fs: FileSystemService = {
      ...host.fs,
      async writeProject(project, path, value) {
        const written = await host.fs.writeProject(project, path, value);
        if (/^\.tkr-history\/groups\/[^/]+\.json$/.test(path)) manifestPersisted = true;
        return written;
      },
    };
    const targets = Array.from({ length: count }, (_, index) => ({
      path: `Tiles/brush-${index}.tkrtle`,
      bytes: bytes(`tile-${index}`),
      dependsOn: index === 0 ? [] : [`Tiles/brush-${index - 1}.tkrtle`],
    }));
    const result = await createCheckpointGroups({
      ...env,
      fs,
      async guard(...args) {
        if (!manifestPersisted) captureGuardCalls++;
        return env.guard(...args);
      },
    }).createOnly(
      targets,
      async () => {
        requestGuardCalls++;
        if (!manifestPersisted) requestGuardCallsBeforeManifest++;
        return null;
      },
      null, null,
    );
    ok(result.ok);
    deepEqual(result.value.files.map(({ status }) => status), targets.map(() => "written"));
    for (const target of targets) deepEqual(host.bytesOf(target.path), target.bytes);
    ok(manifestPersisted, "the capture manifest was persisted");
    ok(requestGuardCalls > 0, "publication must validate the request");
    return { captureGuardCalls, requestGuardCalls, requestGuardCallsBeforeManifest };
  };
  const two = await measure(2);
  const four = await measure(4);
  const six = await measure(6);
  for (const [count, run] of [[2, two], [4, four], [6, six]] as const) {
    equal(run.captureGuardCalls, count, `capture checks each of ${count} destinations once`);
    equal(run.requestGuardCallsBeforeManifest, 0, "the request guard is not consulted before the capture manifest is persisted");
  }
  equal(six.requestGuardCalls - four.requestGuardCalls, four.requestGuardCalls - two.requestGuardCalls,
    "request validation grows by the same amount for each equal increase in published files");
});


test("creation-only stops after the first write failure and reports later files unattempted", async () => {
  const { host, env } = fixture();
  const first = "Tiles/brush.tkrart";
  const second = "Tiles/brush.tkrtle";
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, path, value) {
      if (path === first) return platformError("io-error", "first destination refused");
      return host.fs.writeProject(project, path, value);
    },
  };
  const result = await createCheckpointGroups({ ...env, fs }).createOnly([
    { path: first, bytes: bytes("source") },
    { path: second, bytes: bytes("tile") },
  ], async () => null, null, null);
  ok(result.ok);
  deepEqual(result.value.files.map((file) => file.status), ["failed", "pending"]);
  equal(host.bytesOf(first), undefined);
  equal(host.bytesOf(second), undefined);
});

test("creation-only keeps an invoked provider failure uncertain after project invalidation", async () => {
  const { host, env } = fixture();
  const path = "Tiles/partially-written.tkrart";
  const planned = bytes("planned");
  let isCurrent = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(projectId, writePath, value) {
      if (writePath === path) {
        ok((await host.fs.writeProject(projectId, writePath, value)).ok);
        isCurrent = false;
        return platformError("io-error", "provider reported failure after writing");
      }
      return host.fs.writeProject(projectId, writePath, value);
    },
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const result = await groups.createOnly([{ path, bytes: planned }], async () => null, () => isCurrent, null);
  ok(result.ok);
  equal(result.value.files[0]?.status, "writing");
  equal(result.value.files[0]?.message, "provider reported failure after writing; write outcome is uncertain.");
  deepEqual(host.bytesOf(path), planned);
  const listed = await groups.list();
  ok(listed.ok);
  const reloaded = listed.value.find((entry) => !("error" in entry) && entry.id === result.value.id);
  ok(reloaded !== undefined && !("error" in reloaded));
  equal(reloaded.files[0]?.status, "writing");
});

test("creation-only keeps a provider failure uncertain when the destination probe fails", async () => {
  const { host, env } = fixture();
  const path = "Tiles/unprobeable.tkrart";
  const planned = bytes("planned");
  let providerFailed = false;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(projectId, writePath, value) {
      if (writePath === path) {
        ok((await host.fs.writeProject(projectId, writePath, value)).ok);
        providerFailed = true;
        return platformError("io-error", "provider reported failure");
      }
      return host.fs.writeProject(projectId, writePath, value);
    },
    async listProject(projectId, listPath) {
      if (providerFailed && listPath === "Tiles") return platformError("permission-denied", "directory inspection denied");
      return host.fs.listProject(projectId, listPath);
    },
  };
  const result = await createCheckpointGroups({ ...env, fs }).createOnly(
    [{ path, bytes: planned }], async () => null, null, null,
  );
  ok(result.ok);
  equal(result.value.files[0]?.status, "writing");
  equal(result.value.files[0]?.message, "provider reported failure; destination absence could not be confirmed: directory inspection denied; write outcome is uncertain.");
  deepEqual(host.bytesOf(path), planned);
});


test("creation-only rechecks prerequisites after its async guard before publishing dependents", async () => {
  const { host, env } = fixture();
  const root = "Tiles/brush.tkrart";
  const tile = "Tiles/brush.tkrtle";
  let tileGuardCalls = 0;
  const groups = createCheckpointGroups({
    ...env,
    guard: async (path) => {
      if (path === tile && ++tileGuardCalls === 2) host.seed(root, bytes("changed prerequisite"));
      return null;
    },
  });
  const result = await groups.createOnly([
    { path: root, bytes: bytes("root") },
    { path: tile, bytes: bytes("tile"), dependsOn: [root] },
  ], async () => null, null, null);
  ok(result.ok);
  deepEqual(result.value.files.map((file) => file.status), ["written", "pending"]);
  deepEqual(host.bytesOf(root), bytes("changed prerequisite"));
  equal(host.bytesOf(tile), undefined);
  const progressPath = `.tkr-history/progress/${result.value.id}`;
  const beforeRetry = await host.fs.listProject(env.projectId, progressPath);
  ok(beforeRetry.ok);
  const retry = await groups.retry(result.value.id);
  ok(retry.ok);
  deepEqual(retry.value.files.map((file) => file.status), ["written", "pending"]);
  const afterRetry = await host.fs.listProject(env.projectId, progressPath);
  ok(afterRetry.ok);
  deepEqual(afterRetry.value.map((entry) => entry.name).sort(), beforeRetry.value.map((entry) => entry.name).sort());
});

test("creation-only keeps receipt failures uncertain and retries never overwrite an observed file", async () => {
  const { host, env } = fixture();
  const first = "Tiles/brush.tkrart";
  const second = "Tiles/brush.tkrtle";
  let targetWritten = false;
  let failReceipt = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, path, value) {
      if (path === first) {
        const result = await host.fs.writeProject(project, path, value);
        if (result.ok) targetWritten = true;
        return result;
      }
      if (targetWritten && path.includes("/progress/") && failReceipt) {
        failReceipt = false;
        return platformError("io-error", "receipt unavailable");
      }
      return host.fs.writeProject(project, path, value);
    },
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const result = await groups.createOnly([
    { path: first, bytes: bytes("planned") },
    { path: second, bytes: bytes("tile") },
  ], async () => null, null, "native-region-brush");
  ok(result.ok);
  equal(result.value.creationPolicy, "native-region-brush");
  deepEqual(result.value.files.map((file) => file.status), ["writing", "pending"]);
  const replacement = bytes("unknown replacement");
  host.seed(first, replacement);
  const unavailable = await createCheckpointGroups({ ...env, fs }).retry(result.value.id);
  ok(!unavailable.ok);
  equal(unavailable.error.message, "The native region brush recovery validator is unavailable; no files were written.");
  deepEqual(host.bytesOf(first), replacement);
  let revalidationCalls = 0;
  let retryGuardCalls = 0;
  const retried = await createCheckpointGroups({
    ...env,
    fs,
    revalidateCreation: async (policy, targets) => {
      revalidationCalls++;
      equal(policy, "native-region-brush");
      deepEqual(targets.map((target) => target.path), [first, second]);
      return { guard: async () => { retryGuardCalls++; return null; }, isCurrent: null };
    },
  }).retry(result.value.id);
  ok(retried.ok);
  equal(revalidationCalls, 1);
  equal(retryGuardCalls, 1);
  deepEqual(retried.value.files.map((file) => file.status), ["writing", "pending"]);
  deepEqual(host.bytesOf(first), replacement);
  equal(host.bytesOf(second), undefined);
});

test("ordinary checkpoint commit still replaces an observed destination", async () => {
  const { host, env } = fixture();
  const path = "Tiles/existing.tkrart";
  host.seed(path, bytes("before"));
  const result = await createCheckpointGroups(env).commit([{ path, bytes: bytes("after") }]);
  ok(result.ok);
  equal(result.value.writeMode, "replace");
  equal(result.value.files[0]?.status, "written");
  deepEqual(host.bytesOf(path), bytes("after"));
});

test("creation-only manifests with a before digest are rejected before restore writes", async () => {
  const { host, env } = fixture();
  const path = "Tiles/malformed.tkrart";
  const groups = createCheckpointGroups(env);
  const created = await groups.createOnly([{ path, bytes: bytes("planned") }], async () => null, null, null);
  ok(created.ok);
  const manifestPath = `.tkr-history/groups/${created.value.id}.json`;
  const manifest = JSON.parse(new TextDecoder().decode(host.bytesOf(manifestPath)!)) as {
    files: { before: string | null }[];
  };
  const priorBytes = bytes("valid prior contents");
  const priorDigest = createHash("sha256").update(priorBytes).digest("hex");
  manifest.files[0]!.before = priorDigest;
  host.seed(`.tkr-history/contents/${priorDigest}`, priorBytes);
  host.seed(manifestPath, bytes(JSON.stringify(manifest)));
  const restored = await groups.restore(created.value.id);
  ok(!restored.ok);
  deepEqual(host.bytesOf(path), bytes("planned"));
});

test("creation-only prerequisite verification bounds reads to the intended length", async () => {
  const { host, env } = fixture();
  const root = "Tiles/brush.tkrtst";
  const tile = "Tiles/brush.tkrtle";
  let unboundedReads = 0;
  const boundedLengths: number[] = [];
  const fs: FileSystemService = {
    ...host.fs,
    async readProject(project, path) {
      if (path === root) unboundedReads++;
      return host.fs.readProject(project, path);
    },
    async readProjectBounded(project, path, maxBytes, signal) {
      if (path === root) boundedLengths.push(maxBytes);
      return host.fs.readProjectBounded(project, path, maxBytes, signal);
    },
  };
  const result = await createCheckpointGroups({ ...env, fs }).createOnly([
    { path: root, bytes: bytes("root") },
    { path: tile, bytes: bytes("tile"), dependsOn: [root] },
  ], async (path) => {
    if (path === tile) host.seed(root, new Uint8Array(1024));
    return null;
  }, null, null);
  ok(result.ok);
  deepEqual(result.value.files.map((file) => file.status), ["written", "pending"]);
  equal(unboundedReads, 0);
  deepEqual(boundedLengths, [4]);
  equal(host.bytesOf(root)?.byteLength, 1024);
  equal(host.bytesOf(tile), undefined);
});

test("creation-only uses a durable written receipt even when the provider reports a post-persist error", async () => {
  const { host, env } = fixture();
  const path = "Tiles/receipt-written.tkrart";
  let targetWritten = false;
  let receiptErrorSent = false;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, writePath, value) {
      if (writePath === path) {
        const result = await host.fs.writeProject(project, writePath, value);
        targetWritten = result.ok;
        return result;
      }
      if (targetWritten && !receiptErrorSent && writePath.startsWith(".tkr-history/progress/")) {
        receiptErrorSent = true;
        const receipt = await host.fs.writeProject(project, writePath, value);
        return receipt.ok ? platformError("io-error", "receipt provider reported failure after durable write") : receipt;
      }
      return host.fs.writeProject(project, writePath, value);
    },
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const created = await groups.createOnly([{ path, bytes: bytes("planned") }], async () => null, null, null);
  ok(created.ok);
  ok(receiptErrorSent, "the provider fault was exercised");
  equal(created.value.files[0]?.status, "writing", "the live result remains uncertain after the receipt provider error");
  const listed = await groups.list();
  ok(listed.ok);
  const reloaded = listed.value.find((entry) => !("error" in entry) && entry.id === created.value.id);
  ok(reloaded !== undefined && !("error" in reloaded));
  equal(reloaded.files[0]?.status, "written", "the valid durable written receipt is authoritative after reload");
  const restored = await groups.restore(created.value.id);
  ok(restored.ok);
  equal(restored.value.files[0]?.status, "written", restored.value.files[0]?.message ?? "restore result missing");
  equal(host.bytesOf(path), undefined, "a complete durable receipt proves the successful target write");
});

test("checkpoint progress bytes grow linearly with target count", async () => {
  const progressBytesFor = async (count: number): Promise<number> => {
    const { host, env } = fixture();
    let progressBytes = 0;
    const fs: FileSystemService = {
      ...host.fs,
      async writeProject(project, path, value) {
        if (path.startsWith(".tkr-history/progress/")) progressBytes += value.byteLength;
        return host.fs.writeProject(project, path, value);
      },
    };
    const targets = Array.from({ length: count }, (_, index) => ({
      path: `Tiles/item-${String(index).padStart(4, "0")}.tkrart`,
      bytes: bytes("same"),
    }));
    const result = await createCheckpointGroups({ ...env, fs }).createOnly(targets, async () => null, null, null);
    ok(result.ok);
    return progressBytes;
  };
  const four = await progressBytesFor(4);
  const eight = await progressBytesFor(8);
  equal(eight, four * 2);
});

test("a queued creation checkpoint refuses an ancestor whose stored spelling changed", async () => {
  const { host, env } = fixture();
  host.seed("Tiles/existing.tst", bytes("existing"));
  let reached!: () => void;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { reached = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let firstHash = true;
  const groups = createCheckpointGroups({
    ...env,
    hash: async (value) => {
      if (firstHash) { firstHash = false; reached(); await gate; }
      return createHash("sha256").update(value).digest("hex");
    },
  });
  const preceding = groups.commit([{ path: "Misc/a.anm", bytes: bytes("queued replacement") }]);
  await blocked;
  const creation = groups.createOnly([{ path: "Tiles/new.tkrart", bytes: bytes("brush") }], async () => null, null, null);
  ok((await host.fs.rename("Tiles", "tiles")).ok);
  release();
  ok((await preceding).ok);
  const refused = await creation;
  ok(!refused.ok);
  equal(host.bytesOf("tiles/new.tkrart"), undefined);
});
test("creation retry keeps tileset then scene publication locks through checkpoint verification and dependent write", { timeout: 2_000 }, async (t) => {
  const { host, env } = fixture();
  const root = "Tiles/brush.tkrtst";
  const tile = "Tiles/brush.tkrtle";
  let failTile = true;
  let holdRead = false;
  let reached!: () => void;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { reached = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const writes: string[] = [];
  let queueLegacyAfterRetryManifest = false;
  let legacySave: Promise<{ ok: boolean }> | undefined;
  let legacyQueued!: () => void;
  const legacyLockQueued = new Promise<void>((resolve) => { legacyQueued = resolve; });
  let sceneReached!: () => void;
  let releaseScene!: () => void;
  const sceneLocked = new Promise<void>((resolve) => { sceneReached = resolve; });
  const sceneGate = new Promise<void>((resolve) => { releaseScene = resolve; });
  t.after(() => { releaseScene(); release(); });
  const fs: FileSystemService = {
    ...host.fs,
    readProject(project, path) {
      const result = host.fs.readProject(project, path);
      if (!queueLegacyAfterRetryManifest || !path.startsWith(".tkr-history/groups/")) return result;
      queueLegacyAfterRetryManifest = false;
      return new Promise((resolve, reject) => {
        result.then((value) => {
          resolve(value);
          // Resolving first queues recovery's continuation; this contender queues behind its lock.
          queueMicrotask(() => {
            legacySave = withTilesetProjectWriteLock("memory-project", async () => {
              writes.push("legacy-tileset");
              return host.fs.writeProject("memory-project", "Tiles/other.tst", bytes("legacy tileset"));
            });
            legacyQueued();
          });
        }, reject);
      });
    },
    async readProjectBounded(project, path, maxBytes, signal) {
      if (holdRead && path === root) { holdRead = false; reached(); await gate; }
      return host.fs.readProjectBounded(project, path, maxBytes, signal);
    },
    async writeProject(project, path, value) {
      if (path === tile && failTile) { failTile = false; return platformError("io-error", "retry this tile"); }
      if (path === tile) writes.push("dependent-tile");
      return host.fs.writeProject(project, path, value);
    },
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const created = await groups.createOnly([
    { path: root, bytes: bytes("tileset") },
    { path: tile, bytes: bytes("tile"), dependsOn: [root] },
  ], async () => null, null, null);
  ok(created.ok);
  deepEqual(created.value.files.map((file) => file.status), ["written", "failed"]);
  queueLegacyAfterRetryManifest = true;
  const scenePublication = withSceneBuildProjectWrite("memory-project", async () => {
    sceneReached();
    await sceneGate;
  });
  await sceneLocked;
  holdRead = true;
  const retry = groups.retry(created.value.id);
  let nextScenePublication: Promise<void> | undefined;
  try {
    await legacyLockQueued;
    releaseScene();
    ok(await Promise.race([blocked.then(() => true), retry.then(() => false)]),
      "retry reaches prerequisite verification before settling");
    nextScenePublication = withSceneBuildProjectWrite(env.projectId, async () => { writes.push("scene-publication"); });
    release();
    ok((await retry).ok);
    await nextScenePublication;
    ok(legacySave !== undefined, "the legacy tileset save was queued");
    ok((await legacySave).ok);
    equal(writes[0], "dependent-tile", "retry holds scene publication and tileset locks through verification and its dependent write");
    deepEqual(writes.slice(1).sort(), ["legacy-tileset", "scene-publication"]);
  } finally {
    releaseScene();
    release();
    await Promise.allSettled([retry, scenePublication, ...(legacySave === undefined ? [] : [legacySave]), nextScenePublication ?? Promise.resolve()]);
  }
});

test("apply routes recovered creation through the tileset publication lock", async () => {
  const { host, env } = fixture();
  const path = "Tiles/recovered.tkrart";
  let failFirst = true;
  let watchApply = false;
  let manifestReads = 0;
  let resolvePreflightRead!: () => void;
  const preflightRead = new Promise<void>((resolve) => { resolvePreflightRead = resolve; });
  let targetWrites = 0;
  const fs: FileSystemService = {
    ...host.fs,
    async readProject(project, readPath) {
      if (watchApply && readPath.startsWith(".tkr-history/groups/")) {
        manifestReads++;
        if (manifestReads === 1) resolvePreflightRead();
      }
      return host.fs.readProject(project, readPath);
    },
    async writeProject(project, writePath, value) {
      if (writePath === path) {
        targetWrites++;
        if (failFirst) {
          failFirst = false;
          return platformError("io-error", "initial creation failure");
        }
      }
      return host.fs.writeProject(project, writePath, value);
    },
  };
  const groups = createCheckpointGroups({ ...env, fs });
  const created = await groups.createOnly([{ path, bytes: bytes("recovered") }], async () => null, null, null);
  ok(created.ok);
  equal(created.value.files[0]?.status, "failed");
  targetWrites = 0;
  watchApply = true;
  let entered!: () => void;
  let release!: () => void;
  const locked = new Promise<void>((resolve) => { entered = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const publication = withTilesetProjectWriteLock(env.projectId, async () => {
    entered();
    await gate;
  });
  await locked;
  const applying = groups.apply(created.value.id);
  await preflightRead;
  for (let turn = 0; turn < 8; turn++) await Promise.resolve();
  const remainedQueued = manifestReads === 1 && targetWrites === 0;
  release();
  await publication;
  const applied = await applying;
  ok(remainedQueued);
  ok(applied.ok);
  equal(applied.value.files[0]?.status, "written");
  equal(targetWrites, 1);
});

test("the workspace forwards native brush revalidation into checkpoint recovery", async () => {
  const host = createMemoryPlatformServices();
  const path = "Bitmap/brush.tbm";
  const content = bytes("native brush");
  let failFirstWrite = true;
  const fs: FileSystemService = {
    ...host.fs,
    async writeProject(project, writePath, value) {
      if (writePath === path && failFirstWrite) {
        failFirstWrite = false;
        return platformError("io-error", "initial creation failure");
      }
      return host.fs.writeProject(project, writePath, value);
    },
  };
  const revalidations: { readonly policy: string; readonly paths: readonly string[] }[] = [];
  const workspace = createDocumentWorkspace({
    projectId: "memory-project",
    services: { ...host, fs },
    revalidateCheckpointCreation: async (policy, targets) => {
      revalidations.push({ policy, paths: targets.map((target) => target.path) });
      return revalidations.length === 1 ? null : { guard: async () => null, isCurrent: null };
    },
  });
  const created = await workspace.checkpoints.createOnly([{ path, bytes: content }], async () => null, null, "native-region-brush");
  ok(created.ok, JSON.stringify(created));
  equal(created.value.files[0]?.status, "failed");
  equal(host.bytesOf(path), undefined);

  const refused = await workspace.checkpoints.retry(created.value.id);
  ok(!refused.ok);
  equal(refused.error.message, "The native region brush recovery validator refused the current source graph or output claims; no files were written.");
  deepEqual(revalidations, [{ policy: "native-region-brush", paths: [path] }]);
  equal(host.bytesOf(path), undefined, "a refused revalidation writes nothing");

  const accepted = await workspace.checkpoints.retry(created.value.id);
  ok(accepted.ok, JSON.stringify(accepted));
  equal(revalidations.length, 2);
  deepEqual(revalidations[1], { policy: "native-region-brush", paths: [path] });
  equal(accepted.value.files[0]?.status, "written");
  deepEqual(host.bytesOf(path), content);
  workspace.dispose();
});
