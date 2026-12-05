import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { deepEqual, equal, ok } from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { after, before, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { createBrowserSession } from "@tk-reawakened/editor-ui";
import { platformError, platformOk, type FileSystemService } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import {
  createCheckpointGroups,
  createDocumentWorkspace,
  createNativeRegionBrush,
  createSceneBuildOwnershipReader,
  createSceneBuildOwnershipStorage,
  projectLayoutOwnerForDocumentPath,
  type ArtworkSourceDocument,
  type DocumentWorkspace,
} from "@tk-reawakened/editor-model";
import { webCheckpointCreationRevalidator, webCheckpointEnvironment } from "../src/checkpoints.ts";
import type * as HostModule from "../src/index.ts";
import type { WebProject } from "../src/index.ts";
import type * as TestHostModule from "../src/testing.ts";
import { registerDeclaredProjectOwnerResolver } from "../src/project-owner-resolver.ts";

const textEncoder = new TextEncoder();
const utf8Encode = (value: string): Uint8Array => textEncoder.encode(value);

let host: typeof HostModule;
let testHost: typeof TestHostModule;
let act: (callback: () => void | Promise<void>) => Promise<void> | void;

before(async () => {
  GlobalRegistrator.register();
  // The host imports editor UI code that reads the browser globals at module evaluation.
  host = await import("../src/index.ts");
  testHost = await import("../src/testing.ts");
  ({ act } = await import("preact/test-utils"));
});

after(() => GlobalRegistrator.unregister());
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => { resolve = accept; });
  return { promise, resolve };
}
const projectId = "memory-project";
const sourcePath = "Tiles/original.tkrart";
const tilesetPath = "Tiles/Brush.tkrtst";

function pixelPng(): Uint8Array {
  const chunk = (name: string, data: Uint8Array): Uint8Array => {
    const bytes = Buffer.alloc(data.length + 12);
    bytes.writeUInt32BE(data.length, 0);
    bytes.write(name, 4, 4, "ascii");
    Buffer.from(data).copy(bytes, 8);
    const crcInput = bytes.subarray(4, bytes.length - 4);
    let crc = 0xffffffff;
    for (const byte of crcInput) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    bytes.writeUInt32BE((crc ^ 0xffffffff) >>> 0, bytes.length - 4);
    return bytes;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function artworkBytes(imagePath: string): Uint8Array {
  return utf8Encode([
    "contract: artwork-source",
    "version: 1.0.0-pre.1",
    "canvas: [65, 1]",
    "layers:",
    "  - {id: pixels, name: Pixels, visible: true, opacity: 255}",
    "regions:",
    "  - {id: crop, name: Roof}",
    "frames:",
    "  - id: still",
    "    name: Still",
    "    durationMs: 100",
    "    cels:",
    `      - {layer: pixels, png: ${imagePath}, offset: [0, 0]}`,
    "    regions:",
    "      - {region: crop, rect: [0, 0, 33, 1]}",
    "    recipe: null",
    "    overrides: []",
    "retired: {layers: [], frames: [], regions: []}",
    "",
  ].join("\n"));
}

async function fixture(failPath: string, beforeWriteProject: (path: string) => Promise<void> = async () => undefined, injectFailure = true) {
  const pixel = pixelPng();
  const imagePath = `.tkr-artwork-pixels/${createHash("sha256").update(pixel).digest("hex")}.png`;
  const gameBytes = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/versions/main/main_minor4.gam", import.meta.url)));
  const base = createMemoryPlatformServices({ files: {
    "game.gam": gameBytes,
    [sourcePath]: artworkBytes(imagePath),
    [imagePath]: pixel,
  } });
  let fail = injectFailure;
  const fs: FileSystemService = {
    ...base.fs,
    async writeProject(project: string, path: string, bytes: Uint8Array) {
      await beforeWriteProject(path);
      if (fail && path === failPath) {
        fail = false;
        return platformError("permission-denied", "The first attempt was interrupted before this destination existed.");
      }
      return base.fs.writeProject(project, path, bytes);
    },
  };
  const services = { ...base, fs };
  const browserSession = createBrowserSession();
  let current = true;
  let workspace!: DocumentWorkspace;
  const project = {
    services,
    project: { id: projectId, name: "Brush recovery" },
    sessionCopy: false,
    isCurrent: () => current,
    browserSession,
    browserSessionForGame: () => browserSession,
    codeEditor: null,
    setRunPresenter: () => undefined,
    deactivate: () => { current = false; workspace.dispose(); },
  } as unknown as WebProject;
  registerDeclaredProjectOwnerResolver(project, async (path) =>
    projectLayoutOwnerForDocumentPath(path, await testHost.declaredProjectLayouts(project, "game.gam", "declared")));
  workspace = createDocumentWorkspace({
    projectId,
    services,
    revalidateCheckpointCreation: (policy, targets) => webCheckpointCreationRevalidator(project)(policy, targets),
  });
  Object.assign(project, { workspace });
  const opened = await workspace.open(sourcePath);
  ok(opened.ok, opened.ok ? "" : JSON.stringify(opened));
  const sourceDocument = opened.document as unknown as ArtworkSourceDocument;
  const ownership = createSceneBuildOwnershipReader(fs);
  const checkpoints = workspace.checkpoints;
  const recovery = createCheckpointGroups(webCheckpointEnvironment(project));
  const created = await createNativeRegionBrush({
    fs,
    projectId,
    layout: { projectFolder: "" },
    checkpoints,
    ownership,
    sourcePath,
    expectedSourceText: sourceDocument.getSnapshot().sourceText,
    fileName: "Brush",
    frameId: "still",
    regionId: "crop",
    signal: new AbortController().signal,
    checkInputState: null,
    checkScope: null,
    isCurrent: () => project.isCurrent(),
  });
  ok(created.ok);
  if (injectFailure) equal(created.value.checkpoint.files.some(({ status }) => status === "failed"), true);
  return { base, fs, project, workspace, recovery, checkpoint: created.value.checkpoint, failPath, sourceDocument, gameBytes };
}

test("real web recovery environment retries an interrupted native creation with an absent destination", async (t) => {
  const failPath = "Tiles/Brush/cell-1-1.tkrtle";
  const f = await fixture(failPath);
  t.after(() => f.workspace.dispose());
  equal((await f.fs.readProject(projectId, failPath)).ok, false);
  const retried = await f.recovery.retry(f.checkpoint.id);
  ok(retried.ok);
  deepEqual(retried.value.files.map(({ status }) => status), ["written", "written", "written", "written"]);
  equal((await f.fs.readProject(projectId, tilesetPath)).ok, true);
});

test("real web recovery revalidation refuses a newly dirty source dependency", async (t) => {
  const failPath = "Tiles/Brush/cell-1-1.tkrtle";
  const f = await fixture(failPath);
  t.after(() => f.workspace.dispose());
  ok(f.sourceDocument.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "still", property: "name", value: "Changed" }).ok);
  const before = await f.fs.readProject(projectId, failPath);
  equal(before.ok, false);
  const retried = await f.recovery.retry(f.checkpoint.id);
  equal(retried.ok, false);
  equal((await f.fs.readProject(projectId, failPath)).ok, false);
});

test("real web recovery revalidation refuses a newly owned generated output", async (t) => {
  const failPath = "Tiles/Brush/cell-1-1.tkrtle";
  const f = await fixture(failPath);
  t.after(() => f.workspace.dispose());
  const storage = createSceneBuildOwnershipStorage(f.fs);
  const outputTarget = "Tiles/Brush.tst";
  ok((await storage.writeRecord(outputTarget, utf8Encode(JSON.stringify({
    version: 3,
    scene: "Tiles/other.tkrscn",
    producer: "new-owner",
    output: outputTarget,
    sha256: "a".repeat(64),
    provenanceHash: null,
  })), null)).ok);
  const listed = await f.fs.listProject(projectId, "Tiles");
  ok(listed.ok);
  const before = listed.value.map(({ name }) => name).sort();
  const retried = await f.recovery.retry(f.checkpoint.id);
  equal(retried.ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before);
});
test("the real web authoring port refuses a folderless create without writing files", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  const capabilities = new Set(f.project.services.capabilities);
  capabilities.delete("folderWrite");
  Object.assign(f.project, { services: { ...f.project.services, capabilities } });
  const container = document.createElement("div");
  document.body.append(container);
  const mounted = host.mountDocumentView(f.project, f.sourceDocument, container);
  t.after(() => {
    mounted.dispose();
    container.remove();
    f.workspace.dispose();
  });
  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 12; turn += 1) {
      await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); });
    }
  };
  await settle();
  const before = await f.fs.listProject(projectId, "Tiles");
  ok(before.ok);
  const region = container.querySelector<HTMLButtonElement>('[aria-label="Select Roof (crop)"]');
  ok(region, "the saved source region is selectable");
  await act(() => region.click());
  const name = container.querySelector<HTMLInputElement>('input[name="native-brush-file-name"]');
  ok(name, "the native brush name input is mounted");
  name.value = "Denied";
  await act(() => { name.dispatchEvent(new Event("input", { bubbles: true })); });
  const create = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.trim() === "Create brush");
  ok(create, "the creation command is exposed by the real artwork view");
  equal(create.disabled, false, "a folderless host still exposes the command so its write authority is tested at the port");
  await act(() => create.click());
  await settle();
  ok(container.textContent?.includes("This project cannot create native brush files."), container.textContent);
  equal((await f.fs.readProject(projectId, "Tiles/Denied.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before.value.map(({ name }) => name).sort());
  equal((await f.fs.listProject(projectId, "Tiles/Denied")).ok, false);
});
test("the real web authoring port cancels an in-flight create after its source becomes dirty", { timeout: 2_000 }, async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  const container = document.createElement("div");
  document.body.append(container);
  const mounted = host.mountDocumentView(
    f.project, f.sourceDocument, container, { projectFolder: "" }, undefined, undefined, "game.gam",
    undefined, undefined, undefined, undefined, undefined,
    { mainPath: "game.gam", layout: { projectFolder: "" } },
    async (path) => projectLayoutOwnerForDocumentPath(path, await testHost.declaredProjectLayouts(f.project, "game.gam", "declared")),
  );
  t.after(() => {
    mounted.dispose();
    container.remove();
    f.workspace.dispose();
  });
  const flushUntil = async (condition: () => boolean, message: string): Promise<void> => {
    while (!condition() && !t.signal.aborted) {
      await act(async () => { await new Promise<void>((resolve) => setImmediate(resolve)); });
    }
    ok(condition(), message);
  };
  await flushUntil(() => container.querySelector('[aria-label="Select Roof (crop)"]') !== null, "the real artwork region mounted");
  const region = container.querySelector<HTMLButtonElement>('[aria-label="Select Roof (crop)"]');
  ok(region);
  await act(() => region.click());
  const name = container.querySelector<HTMLInputElement>('input[name="native-brush-file-name"]');
  ok(name);
  name.value = "Race";
  await act(() => { name.dispatchEvent(new Event("input", { bubbles: true })); });
  const baseline = await f.fs.listProject(projectId, "Tiles");
  ok(baseline.ok);

  const fs = f.project.services.fs as FileSystemService & { readProjectBounded: NonNullable<FileSystemService["readProjectBounded"]> };
  const originalRead = fs.readProjectBounded.bind(fs);
  const readStarted = deferred<boolean>();
  const readGate = deferred<void>();
  let blocked = false;
  fs.readProjectBounded = async (...args) => {
    if (!blocked && args[1] === sourcePath) {
      blocked = true;
      readStarted.resolve(true);
      await readGate.promise;
    }
    return originalRead(...args);
  };
  t.after(() => {
    readGate.resolve();
    fs.readProjectBounded = originalRead;
  });
  const create = [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.trim() === "Create brush");
  ok(create);
  await act(() => create.click());
  const started = await readStarted.promise;
  ok(started, "the real authoring port reached its bounded saved-input read");
  const editRevision = f.sourceDocument.editRevision;
  await act(() => {
    ok(f.sourceDocument.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "still", property: "name", value: "Changed during create" }).ok);
  });
  ok(f.sourceDocument.editRevision > editRevision, "the in-flight edit advanced the real document revision");
  equal(f.sourceDocument.getSnapshot().dirty, true, "the in-flight edit made the real source document dirty");
  const status = () => container.querySelector('[aria-label="Native region brush"] [role="status"]')?.textContent ?? "";
  ok(/artwork source changed[\s\S]*checkpoint result/i.test(status()), status());
  readGate.resolve();
  await flushUntil(() => {
    const message = status();
    return !/wait for its checkpoint result/i.test(message) && message !== "Creating native brush files…";
  }, "the real create request returned and settled in the artwork view");
  ok(status().includes("Creation was cancelled, but the host returned no checkpoint."), status());
  equal((await f.fs.readProject(projectId, "Tiles/Race.tkrtst")).ok, false);
  equal((await f.fs.listProject(projectId, "Tiles/Race")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), baseline.value.map(({ name }) => name).sort());
});
function realAuthoringPort(f: Awaited<ReturnType<typeof fixture>>) {
  const authoring = testHost.createWebNativeRegionBrushAuthoring(f.project, f.sourceDocument, "game.gam", () => false,
    async (path) => projectLayoutOwnerForDocumentPath(path, await testHost.declaredProjectLayouts(f.project, "game.gam", "declared")));
  ok(authoring);
  return authoring;
}
test("the real web select port lets newer explicit intent defeat stale preparation", async (t) => {
  const f = await fixture("unused", async () => undefined, false);
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  const session = f.project.browserSessionForGame("game.gam");
  const fs = f.project.services.fs as FileSystemService & { readProjectBounded: NonNullable<FileSystemService["readProjectBounded"]> };
  const originalRead = fs.readProjectBounded.bind(fs);
  const readStarted = deferred<void>();
  const readGate = deferred<void>();
  let blockNextRead = true;
  fs.readProjectBounded = async (...args) => {
    if (blockNextRead) {
      blockNextRead = false;
      readStarted.resolve();
      await readGate.promise;
    }
    return originalRead(...args);
  };
  const stale = port.select("Tiles/Brush.tkrtst", new AbortController().signal);
  await readStarted.promise;
  const latest = await port.select("Tiles/Brush.tkrtst", new AbortController().signal);
  ok(latest.ok);
  readGate.resolve();
  equal((await stale).ok, false);
  equal(session.getSnapshot().selection?.path, "Tiles/Brush.tkrtst");
  equal(session.getSnapshot().selection?.stamp?.width, 2);
});

test("the real web authoring port rejects stale revisions and dirty sources without writing", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  const before = await f.fs.listProject(projectId, "Tiles");
  ok(before.ok);
  const beforeGroups = await f.fs.listProject(projectId, ".tkr-history/groups");
  ok(beforeGroups.ok);
  const stale = await port.create({ expectedRevision: port.revision() - 1, frameId: "still", regionId: "crop", fileName: "Stale" }, new AbortController().signal);
  equal(stale.ok, false);
  equal((await f.fs.readProject(projectId, "Tiles/Stale.tkrtst")).ok, false);

  ok(f.sourceDocument.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "still", property: "name", value: "Dirty but persisted" }).ok);
  const accepted = f.sourceDocument.getSnapshot();
  equal(accepted.dirty, true, "the real source document has an unsaved accepted edit");
  const revision = port.revision();
  equal(f.sourceDocument.editRevision, revision);

  const dirty = await port.create({ expectedRevision: revision, frameId: "still", regionId: "crop", fileName: "Dirty" }, new AbortController().signal);
  equal(f.sourceDocument.getSnapshot().dirty, true);
  equal(f.sourceDocument.editRevision, revision);
  equal((await f.fs.readProject(projectId, "Tiles/Dirty.tkrtst")).ok, false);
  equal((await f.fs.listProject(projectId, "Tiles/Dirty")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before.value.map(({ name }) => name).sort());
  const afterGroups = await f.fs.listProject(projectId, ".tkr-history/groups");
  ok(afterGroups.ok);
  deepEqual(afterGroups.value.map(({ name }) => name).sort(), beforeGroups.value.map(({ name }) => name).sort(), "a refused dirty request writes no checkpoint manifest");
  equal(dirty.ok, false);
  if (!dirty.ok) equal(dirty.error.message, "Save or resolve the artwork source's pending edits before using it to create or select a native brush.");
});
test("web creation refuses a removed declared owner before its first write", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  ok((await f.base.fs.deleteProject(projectId, "game.gam")).ok);
  const before = await f.fs.listProject(projectId, "Tiles");
  ok(before.ok);
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "NoOwner" }, new AbortController().signal);
  equal(result.ok, false);
  equal((await f.fs.readProject(projectId, "Tiles/NoOwner.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before.value.map(({ name }) => name).sort());
});

test("web creation rechecks declared ownership after bounded source preparation", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  const fs = f.project.services.fs as FileSystemService & { readProjectBounded: NonNullable<FileSystemService["readProjectBounded"]> };
  const read = fs.readProjectBounded.bind(fs);
  let removed = false;
  fs.readProjectBounded = async (...args) => {
    const result = await read(...args);
    if (!removed && args[1] === sourcePath) {
      removed = true;
      ok((await f.base.fs.deleteProject(projectId, "game.gam")).ok);
    }
    return result;
  };
  const before = await f.fs.listProject(projectId, "Tiles");
  ok(before.ok);
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "LateOwner" }, new AbortController().signal);
  equal(removed, true, "the owner disappeared after the bounded accepted-source read");
  equal(result.ok, false);
  equal((await f.fs.readProject(projectId, "Tiles/LateOwner.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before.value.map(({ name }) => name).sort());
});

test("a fresh web recovery request accepts a valid reassignment after reopening", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  ok((await f.base.fs.deleteProject(projectId, "game.gam")).ok);
  ok((await f.base.fs.writeProject(projectId, "replacement.gam", f.gameBytes)).ok);
  const reopenedProject = { ...f.project } as WebProject;
  registerDeclaredProjectOwnerResolver(reopenedProject, async (path) =>
    projectLayoutOwnerForDocumentPath(path, await testHost.declaredProjectLayouts(reopenedProject, null, "declared")));
  const reopenedRecovery = createCheckpointGroups(webCheckpointEnvironment(reopenedProject));
  const retried = await reopenedRecovery.retry(f.checkpoint.id);
  ok(retried.ok);
  deepEqual(retried.value.files.map(({ status }) => status), ["written", "written", "written", "written"]);
  equal((await f.fs.readProject(projectId, tilesetPath)).ok, true);
});

test("web recovery refuses an owner reassignment during its captured retry authority", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const fs = f.project.services.fs as FileSystemService & { readProjectBounded: NonNullable<FileSystemService["readProjectBounded"]> };
  const read = fs.readProjectBounded.bind(fs);
  let reassigned = false;
  fs.readProjectBounded = async (...args) => {
    const result = await read(...args);
    if (!reassigned && args[1] === sourcePath) {
      reassigned = true;
      ok((await f.base.fs.deleteProject(projectId, "game.gam")).ok);
      ok((await f.base.fs.writeProject(projectId, "replacement.gam", f.gameBytes)).ok);
    }
    return result;
  };
  const retried = await f.recovery.retry(f.checkpoint.id);
  equal(reassigned, true);
  equal(retried.ok, false);
  equal((await f.fs.readProject(projectId, f.failPath)).ok, false);
  equal((await f.fs.readProject(projectId, tilesetPath)).ok, false);
});

test("an invalid main is not a declared owner for web creation or recovery", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  ok((await f.base.fs.writeProject(projectId, "game.gam", new Uint8Array())).ok);
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "InvalidMain" }, new AbortController().signal);
  equal(result.ok, false);
  if (!result.ok) equal(result.error.message, "No declared game owns this artwork source. Native brush creation is unavailable.");
  equal((await f.fs.listProject(projectId, "Tiles/InvalidMain")).ok, false);
  equal((await f.fs.readProject(projectId, "Tiles/InvalidMain.tkrtst")).ok, false);
  const retried = await f.recovery.retry(f.checkpoint.id);
  equal(retried.ok, false);
  equal((await f.fs.readProject(projectId, f.failPath)).ok, false);
});

test("the real web authoring port rejects an aborted create without writing", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  const controller = new AbortController();
  controller.abort();
  const baseline = await f.fs.listProject(projectId, "Tiles");
  ok(baseline.ok);
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "Cancelled" }, controller.signal);
  equal(result.ok, false);
  equal((await f.fs.readProject(projectId, "Tiles/Cancelled.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), baseline.value.map(({ name }) => name).sort());
});

test("the real web authoring port refuses a read-only history preview without writing", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const source = await f.fs.readProject(projectId, sourcePath);
  ok(source.ok);
  const preview = f.workspace.openHistoryPreview(sourcePath, source.value, "native brush guard test");
  ok(preview.ok);
  ok(preview.document.getSnapshot().readOnly !== null);
  const port = testHost.createWebNativeRegionBrushAuthoring(f.project, preview.document, null, () => false);
  ok(port);
  const baseline = await f.fs.listProject(projectId, "Tiles");
  ok(baseline.ok);
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "Preview" }, new AbortController().signal);
  equal(result.ok, false);
  if (!result.ok) ok(result.error.message.includes("read-only"));
  equal((await f.fs.readProject(projectId, "Tiles/Preview.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), baseline.value.map(({ name }) => name).sort());
});
test("the real web authoring port binds brush creation to the accepted artwork bytes", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  const before = await f.fs.listProject(projectId, "Tiles");
  ok(before.ok);
  const beforeGroups = await f.fs.listProject(projectId, ".tkr-history/groups");
  ok(beforeGroups.ok);
  equal(f.sourceDocument.getSnapshot().dirty, false);
  const replacement = utf8Encode(f.sourceDocument.getSnapshot().sourceText.replace("[0, 0, 33, 1]", "[0, 0, 1, 1]"));
  // A provider read can observe changed bytes before its watch notification reaches the accepted document.
  const read = f.fs.readProjectBounded.bind(f.fs);
  f.fs.readProjectBounded = async (...args) => args[1] === sourcePath ? platformOk(replacement) : read(...args);
  equal(f.sourceDocument.getSnapshot().dirty, false, "the open accepted document stays clean and unchanged");
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "DiskChanged" }, new AbortController().signal);
  equal(result.ok, false);
  if (!result.ok) ok(result.error.message.endsWith(`${sourcePath} changed from the accepted source document before brush creation.`), result.error.message);
  equal((await f.fs.readProject(projectId, "Tiles/DiskChanged.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before.value.map(({ name }) => name).sort());
  equal((await f.fs.listProject(projectId, "Tiles/DiskChanged")).ok, false);
  const afterGroups = await f.fs.listProject(projectId, ".tkr-history/groups");
  ok(afterGroups.ok);
  deepEqual(afterGroups.value.map(({ name }) => name).sort(), beforeGroups.value.map(({ name }) => name).sort());
});

test("the real web authoring port refuses an output claimed by another owner without writing", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  const storage = createSceneBuildOwnershipStorage(f.fs);
  const target = "Tiles/Owned.tst";
  ok((await storage.writeRecord(target, utf8Encode(JSON.stringify({
    version: 3,
    scene: "Tiles/other.tkrscn",
    producer: "existing-owner",
    output: target,
    sha256: "b".repeat(64),
    provenanceHash: null,
  })), null)).ok);
  const before = await f.fs.listProject(projectId, "Tiles");
  ok(before.ok);
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "Owned" }, new AbortController().signal);
  equal(result.ok, false);
  equal((await f.fs.readProject(projectId, "Tiles/Owned.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before.value.map(({ name }) => name).sort());
});

test("the real web authoring port refuses creation while the source is saving", async (t) => {
  const writeStarted = deferred<void>();
  const writeGate = deferred<void>();
  let blockSourceSave = false;
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle", async (path) => {
    if (blockSourceSave && path === sourcePath) {
      writeStarted.resolve();
      await writeGate.promise;
    }
  });
  t.after(() => { writeGate.resolve(); f.workspace.dispose(); });
  const port = realAuthoringPort(f);
  ok(f.sourceDocument.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "still", property: "name", value: "Saving" }).ok);
  blockSourceSave = true;
  const save = f.sourceDocument.save();
  await writeStarted.promise;
  equal(f.sourceDocument.getSnapshot().saving, true);
  const before = await f.fs.listProject(projectId, "Tiles");
  ok(before.ok);
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "Saving" }, new AbortController().signal);
  equal(result.ok, false);
  if (!result.ok) ok(result.error.message.includes("still saving"), result.error.message);
  equal((await f.fs.readProject(projectId, "Tiles/Saving.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before.value.map(({ name }) => name).sort());
  writeGate.resolve();
  ok((await save).ok);
});

test("the real web authoring port refuses creation while the source has an external conflict", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  ok(f.sourceDocument.apply({ type: "set-artwork-source-property", collection: "frames", recordId: "still", property: "name", value: "Local" }).ok);
  const original = await f.fs.readProject(projectId, sourcePath);
  ok(original.ok);
  const external = new TextDecoder().decode(original.value).replace("name: Roof", "name: External");
  ok((await f.fs.writeProject(projectId, sourcePath, utf8Encode(external))).ok);
  const checked = await f.sourceDocument.checkExternal();
  equal(checked, "conflict");
  ok(f.sourceDocument.getSnapshot().conflict !== null);
  const before = await f.fs.listProject(projectId, "Tiles");
  ok(before.ok);
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "Conflict" }, new AbortController().signal);
  equal(result.ok, false);
  if (!result.ok) ok(result.error.message.includes("external conflict"), result.error.message);
  equal((await f.fs.readProject(projectId, "Tiles/Conflict.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before.value.map(({ name }) => name).sort());
});

test("the real web authoring port refuses a retired project without writing", async (t) => {
  const f = await fixture("Tiles/Brush/cell-1-1.tkrtle");
  t.after(() => f.workspace.dispose());
  const port = realAuthoringPort(f);
  const before = await f.fs.listProject(projectId, "Tiles");
  ok(before.ok);
  f.project.deactivate();
  const result = await port.create({ expectedRevision: port.revision(), frameId: "still", regionId: "crop", fileName: "Retired" }, new AbortController().signal);
  equal(result.ok, false);
  equal((await f.fs.readProject(projectId, "Tiles/Retired.tkrtst")).ok, false);
  const after = await f.fs.listProject(projectId, "Tiles");
  ok(after.ok);
  deepEqual(after.value.map(({ name }) => name).sort(), before.value.map(({ name }) => name).sort());
});
