import { deepEqual, equal, match, ok, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { utf8Decode, utf8Encode } from "@tk-reawakened/core";
import { platformError, platformOk, type ReadSignal } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createDocumentWorkspace } from "../src/workspace.ts";
import { createCurationArtwork } from "../src/tileset-curation-artwork.ts";
import { encodeScenePng } from "../src/scene-png.ts";
import { captureCurationProject, curationOverlayFs, curationPathKey, type CurationExternalDocument, type TilesetCurationSessionOptions } from "../src/tileset-curation-project.ts";
import { exampleMain, titleOf } from "./fixtures.ts";

const MAIN = "Main/example.gam";
const TILE = "Tiles/a.tkrtle";

const rgbaPng = (rgba: readonly [number, number, number, number]): Uint8Array => {
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const result = new Uint8Array(12 + data.length);
    const view = new DataView(result.buffer);
    view.setUint32(0, data.length, false);
    for (let i = 0; i < 4; i += 1) result[4 + i] = type.charCodeAt(i);
    result.set(data, 8);
    view.setUint32(8 + data.length, crc32(result.subarray(4, 8 + data.length)), false);
    return result;
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, 1, false); view.setUint32(4, 1, false);
  header[8] = 8; header[9] = 6;
  const chunks = [chunk("IHDR", header), chunk("IDAT", new Uint8Array(deflateSync(Uint8Array.of(0, ...rgba)))), chunk("IEND", new Uint8Array())];
  const output = new Uint8Array(8 + chunks.reduce((sum, bytes) => sum + bytes.length, 0));
  output.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let offset = 8;
  for (const bytes of chunks) { output.set(bytes, offset); offset += bytes.length; }
  return output;
};
function setup() {
  const host = createMemoryPlatformServices({ files: { [MAIN]: exampleMain(9), [TILE]: utf8Encode("tile before"), "Images/pixel.png": Uint8Array.of(1, 2, 3) } });
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  let external: readonly CurationExternalDocument[] = [];
  let current = true;
  const options: TilesetCurationSessionOptions = {
    fs: host.fs, projectId: "memory-project", workspace,
    owner: { mainPath: MAIN, projectFolder: "" },
    resolveOwner: async () => ({ mainPath: MAIN, layout: { projectFolder: "" } }),
    isCurrent: () => current,
    externalDocuments: () => external,
  };
  const capture = () => captureCurationProject(options, new AbortController().signal);
  return { host, workspace, options, capture, external: (value: readonly CurationExternalDocument[]) => { external = value; }, close: () => { current = false; } };
}

test("review sees authoritative unsaved consumers and edit-Undo invalidates equal bytes", async () => {
  const f = setup();
  const opened = await f.workspace.open(MAIN); ok(opened.ok);
  const document = opened.document;
  ok(document.apply({ type: "set-game-title", title: "Unsaved consumer" }).ok);
  const input = await f.capture();
  const file = input.files.get(curationPathKey(MAIN))!;
  equal(file.origin, "unsaved");
  equal(titleOf(file.bytes!), "Unsaved consumer");
  equal(titleOf(file.savedBytes!), titleOf(exampleMain(9)));
  equal(input.isCurrent(), true);
  ok(document.apply({ type: "set-game-title", title: "Temporary edit" }).ok);
  ok(document.undo().ok);
  deepEqual(document.serialize(), file.bytes);
  equal(input.isCurrent(), false);
  match((await input.verify(new Map()))!, /changed|reopened/);
  deepEqual(f.host.bytesOf(MAIN), exampleMain(9), "review never saves the accepted buffer");
});

test("inventory verification refuses case-only renames even when reads and completed receipts still match", async () => {
  const f = setup();
  const captured = await f.capture();
  const bytes = f.host.bytesOf(TILE)!;
  ok((await f.host.fs.rename(TILE, "Tiles/A.tkrtle")).ok);
  deepEqual(f.host.bytesOf(TILE), bytes, "the old spelling remains a readable alias");
  match((await captured.verify(new Map()))!, /renamed paths/);
  match((await captured.verify(new Map([[TILE, bytes]])))!, /renamed paths/);
  deepEqual(f.host.bytesOf("Tiles/A.tkrtle"), bytes);
});

test("same bytes in a reopened external buffer do not inherit review authority", async () => {
  const f = setup();
  const instance = {};
  const source: CurationExternalDocument = { path: TILE, text: "tile before", version: 1, instance, dirty: false, saving: false, readOnly: false };
  f.external([source]);
  const input = await f.capture();
  equal(input.isCurrent(), true);
  match(input.savedRefusal(TILE)!, /Close the host text editor/);
  f.external([{ ...source, instance: {} }]);
  equal(input.isCurrent(), false);
});

test("receipted own writes advance expected membership while a new consumer requires review", async () => {
  const f = setup();
  const input = await f.capture();
  const copy = "Tiles/copy.tkrtle";
  const copied = utf8Encode("exact copied tile");
  const changed = utf8Encode("tile after");
  ok((await f.host.fs.writeProject("memory-project", copy, copied)).ok);
  ok((await f.host.fs.writeProject("memory-project", TILE, changed)).ok);
  match((await input.verify(new Map()))!, /inventory changed/);
  const completed = new Map([[copy, copied], [TILE, changed]]);
  equal(await input.verify(completed), null);
  ok((await f.host.fs.writeProject("memory-project", "Boards/new.tkrscn", utf8Encode("new consumer"))).ok);
  match((await input.verify(completed))!, /inventory changed/);
});

test("provider artwork reads become pinned inputs without eagerly loading every image", async () => {
  const f = setup();
  const input = await f.capture();
  equal(input.files.get(curationPathKey("Images/pixel.png"))!.bytes, null);
  const read = await input.fs.readProjectBounded("memory-project", "Images/pixel.png", 16, input.signal); ok(read.ok);
  deepEqual(read.value, Uint8Array.of(1, 2, 3));
  ok((await f.host.fs.writeProject("memory-project", "Images/pixel.png", Uint8Array.of(3, 2, 1))).ok);
  match((await input.verify(new Map()))!, /Images\/pixel\.png changed/);
});

test("strict artwork evidence is reverified strictly after an ordinary read of the same bytes", async () => {
  const f = setup();
  const image = "Images/pixel.png";
  const project = f.options.projectId;
  let strictAvailable = true;
  const fs = {
    ...f.host.fs,
    readProjectBounded: (requested: string, path: string, limit: number, signal: ReadSignal) => strictAvailable
      ? f.host.fs.readProjectBounded(requested, path, limit, signal)
      : Promise.resolve(platformError("unavailable", "Strict capability was withdrawn.")),
  };
  const input = await captureCurationProject({ ...f.options, fs }, new AbortController().signal);
  ok((await input.fs.readProject(project, image)).ok);
  ok((await input.fs.readProjectBounded(project, image, 3, input.signal)).ok);
  equal(await input.verify(new Map()), null);
  strictAvailable = false;
  match((await input.verify(new Map()))!, /Images\/pixel\.png changed/);
  deepEqual(f.host.bytesOf(image), Uint8Array.of(1, 2, 3), "disk bytes did not change; losing the strict read is what invalidates review");
  f.workspace.dispose();
});

test("nested curation strictly pins canonical shared artwork payloads without admitting arbitrary root files", async () => {
  const f = setup();
  const mainPath = "Games/Nested/Main/game.gam";
  const owner = { mainPath, projectFolder: "Games/Nested" };
  ok((await f.host.fs.writeProject(f.options.projectId, mainPath, exampleMain(9))).ok);
  const imageBytes = rgbaPng([91, 37, 205, 255]);
  const payload = `.tkr-artwork-pixels/${createHash("sha256").update(imageBytes).digest("hex")}.png`;
  f.host.seed(payload, imageBytes);
  const sourcePath = "Games/Nested/Art/sheet.tkrart";
  f.host.seed(sourcePath, utf8Encode(JSON.stringify({
    contract: "artwork-source", version: "1.0.0-pre.1", canvas: [1, 1],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: [{ id: "tile", name: "Tile" }],
    frames: [{ id: "still", name: "Still", durationMs: 100, cels: [{ layer: "ink", png: payload, offset: [0, 0] }], regions: [{ region: "tile", rect: [0, 0, 1, 1] }], recipe: null, overrides: [] }],
    retired: { layers: [], frames: [], regions: [] },
  })));
  const input = await captureCurationProject({
    ...f.options, owner,
    resolveOwner: async (path) => path === mainPath || path.startsWith("Games/Nested/")
      ? { mainPath, layout: { projectFolder: owner.projectFolder } }
      : { mainPath: MAIN, layout: { projectFolder: "" } },
  }, new AbortController().signal);
  ok(!input.files.has(curationPathKey(payload)), "the shared payload is not added to the writable game inventory");
  const artwork = createCurationArtwork(input, f.options.projectId);
  const crop = await artwork.resolveCrop({ source: sourcePath, frame: "still", region: "tile" });
  ok(crop !== null, "the nested managed source resolves its canonical shared payload");
  deepEqual(crop.image.rgba, Uint8Array.of(91, 37, 205, 255));
  artwork.release();
  const read = await input.fs.readProjectBounded(f.options.projectId, payload, imageBytes.length, input.signal);
  ok(read.ok);
  deepEqual(read.value, imageBytes);
  const arbitrary = await input.fs.readProjectBounded(f.options.projectId, ".tkr-artwork-pixels/notes.txt", 16, input.signal);
  ok(!arbitrary.ok);
  equal(await input.verify(new Map()), null);
  f.host.seed(payload, Uint8Array.of(8, 6, 7, 4));
  match((await input.verify(new Map()))!, /changed since review/);
  equal(input.files.has(curationPathKey(payload)), false);
  f.workspace.dispose();
});

test("a draft overlay changes provider reads and membership, never source storage", async () => {
  const f = setup();
  const input = await f.capture();
  const copy = "Tiles/copy.tkrtle";
  const changes = new Map([
    [curationPathKey(TILE), { path: TILE, bytes: null }],
    [curationPathKey(copy), { path: copy, bytes: utf8Encode("copy") }],
  ]);
  const fs = curationOverlayFs(input.fs, "memory-project", changes, input.signal);
  const removed = await fs.read(TILE); ok(!removed.ok); equal(removed.error.code, "not-found");
  const inserted = await fs.read(copy); ok(inserted.ok); equal(utf8Decode(inserted.value), "copy");
  const listing = await fs.list("Tiles"); ok(listing.ok);
  deepEqual(listing.value.map(({ name }) => name), ["copy.tkrtle"]);
  equal(utf8Decode(f.host.bytesOf(TILE)!), "tile before");
  equal(f.host.bytesOf(copy), undefined);
  f.close();
  equal(input.isCurrent(), false);
});

test("a newly opened unsaved consumer invalidates review before it exists on disk", async () => {
  const f = setup();
  const input = await f.capture();
  f.external([{ path: "Boards/new.tkrscn", text: "new unsaved consumer", version: 1, instance: {}, dirty: true, saving: false, readOnly: false }]);
  equal(input.isCurrent(), false);
  match((await input.verify(new Map()))!, /changed/);
});

test("neighboring games are excluded from the captured owner and cannot supply artwork reads", async () => {
  const f = setup();
  ok((await f.host.fs.writeProject("memory-project", "Neighbor/Tiles/foreign.tkrtle", utf8Encode("foreign tile"))).ok);
  const input = await captureCurationProject({
    ...f.options,
    resolveOwner: async (path) => path.startsWith("Neighbor/")
      ? { mainPath: "Neighbor/Main/other.gam", layout: { projectFolder: "Neighbor" } }
      : { mainPath: MAIN, layout: { projectFolder: "" } },
  }, new AbortController().signal);
  equal(input.files.has(curationPathKey("Neighbor/Tiles/foreign.tkrtle")), false);
  const refused = await input.fs.readProjectBounded("memory-project", "Neighbor/Tiles/foreign.tkrtle", 1024, input.signal);
  ok(!refused.ok); equal(refused.error.code, "not-found");
  equal(await input.verify(new Map()), null);
});

test("saved open documents merge by folded path and retain the listed spelling and bytes", async () => {
  for (const path of [TILE, "tiles/A.TKRTLE"]) {
    const f = setup();
    f.external([{ path, text: "tile before", version: 1, instance: {}, dirty: false, saving: false, readOnly: false }]);
    const input = await f.capture();
    const key = curationPathKey(TILE);
    equal(input.paths.filter((candidate) => curationPathKey(candidate) === key).length, 1);
    const file = input.files.get(key)!;
    equal(file.path, TILE, "the disk spelling remains canonical");
    deepEqual(file.savedBytes, utf8Encode("tile before"));
    deepEqual(file.bytes, file.savedBytes);
    equal(await input.verify(new Map()), null);
    f.workspace.dispose();
  }
});

test("an incomplete batch owner map fails closed for an inventoried scene", async () => {
  const f = setup();
  const scene = "Boards/scene.tkrscn";
  ok((await f.host.fs.writeProject("memory-project", scene, utf8Encode("scene"))).ok);
  await rejects(captureCurationProject({
    ...f.options,
    resolveOwners: async (paths) => ({
      owners: new Map(paths.filter((path) => path !== scene).map((path) => [path, { mainPath: MAIN, layout: { projectFolder: "" } }])),
      verify: async () => null,
    }),
  }, new AbortController().signal), /owner batch omitted Boards\/scene\.tkrscn/);
  f.workspace.dispose();
});

test("receiving verification catches an open-only scene that becomes owned", async () => {
  const f = setup();
  const scene = "Boards/open-only.tkrscn";
  f.external([{ path: scene, text: "unsaved scene", version: 1, instance: {}, dirty: true, saving: false, readOnly: false }]);
  const owner = { mainPath: MAIN, layout: { projectFolder: "" } };
  const neighbor = { mainPath: "Neighbor/Main/other.gam", layout: { projectFolder: "Neighbor" } };
  let sceneMovesToOwner = false;
  const input = await captureCurationProject({
    ...f.options,
    resolveOwners: async (paths) => ({
      owners: new Map(paths.map((path) => [path, path === scene && !sceneMovesToOwner ? neighbor : owner])),
      verify: async () => null,
    }),
  }, new AbortController().signal);
  equal(input.files.has(curationPathKey(scene)), false, "the initially foreign, disk-absent buffer is not captured");
  sceneMovesToOwner = true;
  equal(await input.verify(new Map()), "Open consumer ownership changed since review. Review again.");
  f.workspace.dispose();
});

test("opening and closing README does not change curation consumer membership", async () => {
  const f = setup();
  const readme: CurationExternalDocument = {
    path: "README.md", text: "notes", version: 1, instance: {}, dirty: false, saving: false, readOnly: false,
  };
  f.external([readme]);
  const input = await f.capture();
  f.external([]);
  equal(await input.verify(new Map()), null, "closing an initially open nonconsumer does not invalidate review");
  f.external([readme]);
  equal(await input.verify(new Map()), null, "opening a nonconsumer after capture does not invalidate review");
  f.workspace.dispose();
});

test("batched owner resolution is fresh per inventory and preserves foreign-path ownership", async () => {
  const f = setup();
  const foreign = "Neighbor/Tiles/foreign.tkrtle";
  ok((await f.host.fs.writeProject("memory-project", foreign, utf8Encode("foreign tile"))).ok);
  const owner = { mainPath: MAIN, layout: { projectFolder: "" } };
  const neighbor = { mainPath: "Neighbor/Main/other.gam", layout: { projectFolder: "Neighbor" } };
  const batches: string[][] = [];
  let mainChanged = false;
  let ownerEvidenceChanged = false;
  let ownerVerifications = 0;
  const input = await captureCurationProject({
    ...f.options,
    resolveOwners: async (paths) => {
      batches.push([...paths]);
      return {
        owners: new Map(paths.map((path) => [path, path.startsWith("Neighbor/") || (path === MAIN && mainChanged) ? neighbor : owner])),
        verify: async () => {
          ownerVerifications += 1;
          return ownerEvidenceChanged ? "Main owner snapshot changed." : null;
        },
      };
    },
  }, new AbortController().signal);
  equal(input.complete, true);
  equal(input.files.has(curationPathKey(foreign)), false);
  equal(batches.length, 1, "capture makes one fresh batched ownership query");
  equal(batches[0]!.length, 4, "the batch contains each unique project path once");
  ok(batches[0]!.includes(MAIN));
  ok(batches[0]!.includes(foreign));
  equal(await input.verify(new Map()), null);
  equal(batches.length, 2, "verification gets a new batch instead of reusing capture ownership");
  equal(ownerVerifications, 1, "the exact batch evidence is revalidated after content checks");
  deepEqual(batches[1], batches[0]);
  ownerEvidenceChanged = true;
  equal(await input.verify(new Map()), "Main owner snapshot changed.");
  equal(ownerVerifications, 2);
  mainChanged = true;
  match((await input.verify(new Map()))!, /original declared game or its asset folder changed/);
  equal(batches.length, 4, "each receiving validation gets a fresh owner inventory");
  equal(ownerVerifications, 2, "a mismatched main owner is refused before evidence validation");
  f.workspace.dispose();
});

test("ordinary curation reads do not upgrade the host's strict artwork capability after warming the cache", async () => {
  const f = setup();
  const project = f.options.projectId;
  const image = "Images/pixel.png";
  const source = "Images/source.tkrart";
  const rgba = Uint8Array.of(19, 53, 101, 255);
  f.host.seed(image, encodeScenePng({ w: 1, h: 1, rgba }));
  f.host.seed(source, utf8Encode("{}"));
  const strictPaths: string[] = [];
  const fs = {
    ...f.host.fs,
    async readProjectBounded(_requested: string, path: string) {
      strictPaths.push(path);
      return platformError("unavailable", "This host has no strict artwork reader.");
    },
  };
  const input = await captureCurationProject({ ...f.options, fs }, new AbortController().signal);
  const overlay = curationOverlayFs(input.fs, project, new Map([[curationPathKey(source), { path: source, bytes: input.files.get(curationPathKey(source))!.savedBytes }]]), input.signal);
  const artwork = createCurationArtwork({ ...input, fs: overlay }, project);
  deepEqual((await artwork.resolveCrop({ file: image, rect: [0, 0, 1, 1] })).image.rgba, rgba);
  equal(input.savedRefusal(TILE), null, "ordinary manifests do not require a strict artwork reader");
  const otherProject = await overlay.readProject("different-project", image);
  ok(!otherProject.ok && otherProject.error.code === "unavailable");
  const strict = await overlay.readProjectBounded(project, image, 1024, input.signal);
  ok(!strict.ok);
  match(strict.error.message, /no strict artwork reader/);
  await rejects(artwork.resolveCrop({ source, frame: "still", region: "tile" }), /no strict artwork reader/);
  deepEqual(strictPaths, [image, source], "neither captured ordinary bytes nor the overlay satisfy either strict read");
  f.host.seed(image, encodeScenePng({ w: 1, h: 1, rgba: Uint8Array.of(101, 53, 19, 255) }));
  match((await input.verify(new Map()))!, /Images\/pixel\.png changed/);
  f.workspace.dispose();
});

test("curation captures zero-byte and exact-limit ordinary files but refuses oversized or size-changing input", async () => {
  const f = setup();
  const project = f.options.projectId;
  const limit = 4 * 1024 * 1024;
  const zero = "Tiles/zero.tkrtle";
  const exact = "Tiles/exact.tkrtle";
  const oversized = "Tiles/oversized.tkrtle";
  const drift = "Tiles/drift.tkrtle";
  f.host.seed(zero, new Uint8Array());
  f.host.seed(exact, new Uint8Array(limit));
  f.host.seed(oversized, Uint8Array.of(1));
  f.host.seed(drift, Uint8Array.of(1));
  const reads: string[] = [];
  const fs = {
    ...f.host.fs,
    statProject: (requested: string, candidate: string) => candidate === oversized || candidate === drift
      ? Promise.resolve(platformOk({ kind: "file" as const, size: candidate === oversized ? limit + 1 : 2, modifiedMs: 0, executable: false }))
      : f.host.fs.statProject(requested, candidate),
    readProject: (requested: string, candidate: string) => {
      reads.push(candidate);
      return f.host.fs.readProject(requested, candidate);
    },
  };
  const input = await captureCurationProject({ ...f.options, fs }, new AbortController().signal);
  equal(input.files.get(curationPathKey(zero))?.savedBytes?.byteLength, 0);
  equal(input.files.get(curationPathKey(exact))?.savedBytes?.byteLength, limit);
  equal(input.files.get(curationPathKey(oversized))?.savedBytes, null);
  equal(input.files.get(curationPathKey(drift))?.savedBytes, null);
  match(input.savedRefusal(oversized)!, /oversized\.tkrtle.*4194304-byte curation read limit/);
  match(input.savedRefusal(drift)!, /drift\.tkrtle.*changed size/);
  equal(reads.includes(oversized), false, "the oversized stat prevents a whole-file transfer");
  const result = await input.fs.readProject(project, drift);
  ok(!result.ok);
  match(result.error.message, /drift\.tkrtle.*changed size/);
  f.workspace.dispose();
});

test("an ordinary artwork transfer that completes after cancellation is never pinned or returned", async () => {
  const f = setup();
  const controller = new AbortController();
  const image = "Images/pixel.png";
  const fs = {
    ...f.host.fs,
    async readProject(requested: string, path: string) {
      const result = await f.host.fs.readProject(requested, path);
      if (path === image) controller.abort();
      return result;
    },
  };
  const input = await captureCurationProject({ ...f.options, fs }, controller.signal);
  const cancelled = await input.fs.readProject(f.options.projectId, image);
  ok(!cancelled.ok && cancelled.error.code === "unavailable");
  match(cancelled.error.message, /pixel\.png.*cancelled/);
  equal(input.isCurrent(), false);
  f.workspace.dispose();
});
