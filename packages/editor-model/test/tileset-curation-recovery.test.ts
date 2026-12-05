import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { createEmptyBoard, readSingleTile, readTileset, TILE_ANIMATION_MAGIC, tilesetDetail, utf8Encode, writeBoard, writeTileAnimation, writeTileset, type Tileset, type TilesetTile } from "@tk-reawakened/core";
import { readTileset as readNativeTileset } from "@tk-reawakened/native-data";
import type { CheckpointGroup } from "../src/checkpoint-groups.ts";
import { curationPathKey, type CurationProjectFile, type CurationProjectInputs } from "../src/tileset-curation-project.ts";
import { planCurationHistoricalReplacement, planCurationRecovery } from "../src/tileset-curation-recovery.ts";
import { sceneTileAnimationNames } from "../src/scene-tile-slots.ts";

const path = "Tiles/main.tst";
const owner = { mainPath: "Main/game.gam", projectFolder: "" };
function tile(value: number): TilesetTile {
  const pixels = new Uint8Array(256);
  pixels.fill(value);
  return { pixels };
}
function set(tiles: readonly TilesetTile[], residue: readonly number[] = []): Uint8Array {
  const result = writeTileset({ version: 20, detail: tilesetDetail(6)!, tiles, residue: new Uint8Array(residue) });
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}
function parsed(bytes: Uint8Array): Tileset {
  const result = readTileset(bytes, path);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}
function project(entries: readonly { path: string; bytes: Uint8Array; savedBytes?: Uint8Array; origin?: "saved" | "unsaved" }[]): CurationProjectInputs {
  const files = new Map<string, CurationProjectFile>(entries.map((entry) => [curationPathKey(entry.path), {
    path: entry.path, bytes: entry.bytes, savedBytes: entry.savedBytes ?? entry.bytes, origin: entry.origin ?? "saved", readProblem: null,
  }]));
  return {
    files, paths: entries.map((entry) => entry.path), complete: true, problems: [], signal: new AbortController().signal, fs: {} as CurationProjectInputs["fs"],
    savedRefusal: () => null, isCurrent: () => true, accepted: () => true, verify: async () => null,
  };
}
type TestCheckpointFile = Omit<CheckpointGroup["files"][number], "writeReceipt"> & { readonly writeReceipt?: boolean };
function group(files: TestCheckpointFile | readonly TestCheckpointFile[], curationOwner = owner): CheckpointGroup {
  const entries = Array.isArray(files) ? files : [files];
  return {
    schema: 4, writeMode: "replace", creationPolicy: null, id: "curation-1", reason: "before-curation", time: "fixed", name: null,
    restores: null, files: entries.map((file) => ({ ...file, writeReceipt: file.writeReceipt ?? false })), uncovered: [], curationOwner, curationPurpose: "initial",
  };
}


test("remaining proposal preserves valid later legacy slots while applying the receipted append", async () => {
  const a = tile(1); const b = tile(2); const later = tile(3);
  const before = set([a]); const after = set([a, b]); const current = set([a, b, later], [9, 8]);
  const result = await planCurationRecovery({
    source: group({ path, before: "before", after: "after", status: "failed", message: null }),
    versions: [{ path, before, after }], current: project([{ path, bytes: current }]), mode: "remaining", repairPaths: [], adoptPaths: [],
  });
  equal(result.targets.length, 1);
  deepEqual(parsed(result.targets[0]!.bytes!).tiles.map((item) => item.pixels[0]), [1, 2, 3]);
  deepEqual(parsed(result.targets[0]!.bytes!).residue, Uint8Array.of(9, 8));
  deepEqual(result.targets[0]!.expectedBefore, current);
});

test("a byte-matching unreceipted creation is refused unless explicitly adopted", async () => {
  const copy = set([tile(7)]);
  const source = group({ path, before: null, after: "after", status: "failed", message: null });
  const versions = [{ path, before: null, after: copy }];
  const current = project([{ path, bytes: copy }]);
  const refused = await planCurationRecovery({ source, versions, current, mode: "inverse", repairPaths: [], adoptPaths: [] });
  equal(refused.targets.length, 0);
  match(refused.notices[0]?.message ?? "", /no durable creation receipt/i);
  const adopted = await planCurationRecovery({ source, versions, current, mode: "inverse", repairPaths: [], adoptPaths: [path] });
  equal(adopted.targets.length, 0);
  match(adopted.notices[0]?.message ?? "", /adopted/i);
});

test("explicit repair can replace a malformed target but unrelated invalid documents still block it", async () => {
  const before = set([tile(1)]); const after = set([tile(1), tile(2)]); const malformed = Uint8Array.of(0);
  const source = group({ path, before: "before", after: "after", status: "failed", message: null });
  const versions = [{ path, before, after }];
  const repaired = await planCurationRecovery({ source, versions, current: project([{ path, bytes: malformed }]), mode: "remaining", repairPaths: [path], adoptPaths: [] });
  equal(repaired.targets.length, 1);
  deepEqual(repaired.targets[0]!.bytes, after);
  const blocked = await planCurationRecovery({
    source, versions, current: project([{ path, bytes: malformed }, { path: "Tiles/other.tst", bytes: malformed }]), mode: "remaining", repairPaths: [path], adoptPaths: [],
  });
  equal(blocked.targets.length, 0, JSON.stringify(blocked.notices));
  ok(blocked.notices.some((entry) => entry.status === "refused" && /invalid current project state/i.test(entry.message)));
});

test("repair consent never overwrites valid intervening legacy or native content", async () => {
  const palette = (name: string) => utf8Encode(`contract: tileset\nversion: 1.0.0-pre.2\nname: ${name}\nexpects: {projection: 2d, cellSize: [32, 32]}\ntiles: [{tile: Tiles/base.tkrtle}]\noutputBinding:\n  target: Tiles/generated.tst\n  detail: 1\n  slots: [{slot: 1, tile: Tiles/base.tkrtle}]\n`);
  const nativeTile = (name: string) => utf8Encode(`contract: tile\nversion: 1.0.0-pre.1\nname: ${name}\nprojection: 2d\nrole: floor\nvisual:\n  transparent: {mode: alpha}\n  sample: {file: Art/source.png, rect: [0, 0, 32, 32]}\n`);
  for (const [target, before, after, later] of [
    [path, set([tile(1)]), set([tile(1), tile(2)]), set([tile(9)])],
    ["Tiles/palette.tkrtst", palette("Before"), palette("After"), palette("Later")],
    ["Tiles/tile.tkrtle", nativeTile("Before"), nativeTile("After"), nativeTile("Later")],
  ] as const) {
    const planned = await planCurationRecovery({
      source: group({ path: target, before: "before", after: "after", status: "failed", message: null }),
      versions: [{ path: target, before, after }],
      current: project([{ path: target, bytes: later }]), mode: "remaining", repairPaths: [target], adoptPaths: [],
    });
    deepEqual(planned.targets, [], target);
    match(planned.notices[0]?.message ?? "", /valid intervening content/i, target);
  }
});

test("a failed save with accepted after-buffer and old disk stages a same-buffer write, not a receipt", async () => {
  const before = set([tile(1)]); const after = set([tile(1), tile(2)]);
  const planned = await planCurationRecovery({
    source: group({ path, before: "before", after: "after", status: "failed", message: "disk write failed" }),
    versions: [{ path, before, after }],
    current: project([{ path, bytes: after, savedBytes: before, origin: "unsaved" }]),
    mode: "remaining", repairPaths: [], adoptPaths: [],
  });
  equal(planned.targets.length, 1);
  deepEqual(planned.targets[0]!.bytes, after);
  deepEqual(planned.targets[0]!.expectedBefore, after);
  ok(planned.notices.some((entry) => /not a durable receipt/.test(entry.message)));
});

test("an absent pending native creation is an eligible proposal rather than a missing-file refusal", async () => {
  const after = set([tile(8)]);
  const planned = await planCurationRecovery({
    source: group({ path, before: null, after: "after", status: "pending", message: null }),
    versions: [{ path, before: null, after }], current: project([]), mode: "remaining", repairPaths: [], adoptPaths: [],
  });
  equal(planned.targets.length, 1);
  equal(planned.targets[0]!.path, path);
  equal(planned.targets[0]!.expectedBefore, null);
  deepEqual(planned.targets[0]!.bytes, after);
});

test("already-as-wanted is not durable ownership of a created tile", async () => {
  const copy = set([tile(7)]);
  const planned = await planCurationRecovery({
    source: group({ path, before: null, after: "after", status: "already-as-wanted", message: null }),
    versions: [{ path, before: null, after: copy }], current: project([{ path, bytes: copy }]),
    mode: "inverse", repairPaths: [], adoptPaths: [],
  });
  equal(planned.targets.length, 0);
  ok(planned.notices.some((entry) => entry.status === "refused" && /no durable creation receipt/i.test(entry.message)));
});

test("legacy inverse preserves the later saved slot floor when removing a receipted append", async () => {
  const original = tile(1); const copied = tile(2); const later = tile(3);
  const before = set([original]); const after = set([original, copied]); const current = set([original, copied, later], [7]);
  const plan = await planCurationRecovery({
    source: group({ path, before: "before", after: "after", status: "written", writeReceipt: true, message: null }),
    versions: [{ path, before, after }], current: project([{ path, bytes: current }]),
    mode: "inverse", repairPaths: [], adoptPaths: [],
  });
  equal(plan.targets.length, 1);
  deepEqual(parsed(plan.targets[0]!.bytes!).tiles.map((entry) => entry.pixels[0]), [1, 2, 3]);
  deepEqual(parsed(plan.targets[0]!.bytes!).residue, Uint8Array.of(7));
  deepEqual(plan.targets[0]!.expectedBefore, current);
  ok(plan.notices.some((entry) => entry.status === "retained" && /later saved legacy slots 2, 3/.test(entry.message)));
});

test("protected historical replacement restores a same-count order while retaining later saved slots", async () => {
  const a = tile(1); const b = tile(2); const c = tile(3); const later = tile(4);
  const historical = set([a, b, c]);
  const current = set([b, a, c, later], [4, 5]);
  const plan = await planCurationHistoricalReplacement({ owner, versions: [{ path, bytes: historical }], current: project([{ path, bytes: current }]) });
  equal(plan.targets.length, 1);
  deepEqual(parsed(plan.targets[0]!.bytes!).tiles.map((item) => item.pixels[0]), [1, 2, 3, 4]);
  deepEqual(parsed(plan.targets[0]!.bytes!).residue, Uint8Array.of(4, 5));
  ok(plan.notices.some((entry) => entry.status === "retained" && /later saved slots 4/.test(entry.message)));
});

test("native inverse preserves authoring text, tombstones trailing rows, and gates tile deletion on palette receipt", async () => {
  const palettePath = "Tiles/set.tkrtst"; const originalTile = "Tiles/old.tkrtle"; const copiedTile = "Tiles/copy.tkrtle";
  const palette = (members: readonly string[], slots: readonly { slot: number; tile?: string; reserved?: true }[], tail = "") => utf8Encode(`contract: tileset
version: 1.0.0-pre.2
name: Kept
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
${members.map((tilePath) => `  - {tile: ${tilePath}}`).join("\n")}
outputBinding:
  target: Tiles/set.tst
  detail: 1
  slots:
${slots.map((slot) => `    - ${JSON.stringify(slot)}`).join("\n")}
pluginData:
  com.example.owner:
    version: 1.0.0
    data: {vendor: retain-me}
${tail}`);
  const before = palette([originalTile], [{ slot: 1, tile: originalTile }]);
  const after = palette([originalTile, copiedTile], [{ slot: 1, tile: originalTile }, { slot: 2, tile: copiedTile }]);
  const current = palette([originalTile, copiedTile], [{ slot: 1, tile: originalTile }, { slot: 2, tile: copiedTile }], "\n# intervening author comment\n");
  const tileBytes = utf8Encode(`contract: tile
version: 1.0.0-pre.1
name: Copy
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {file: Tiles/sheet.png, rect: [0, 0, 32, 32]}}
`);
  const originalTileBytes = utf8Encode(new TextDecoder().decode(tileBytes).replace("name: Copy", "name: Old"));
  const planned = await planCurationRecovery({
    source: group([
      { path: palettePath, before: "p-before", after: "p-after", status: "written", writeReceipt: true, message: null, dependsOn: [copiedTile] },
      { path: copiedTile, before: null, after: "tile-after", status: "written", writeReceipt: true, message: null },
    ]),
    versions: [{ path: palettePath, before, after }, { path: copiedTile, before: null, after: tileBytes }],
    current: project([{ path: palettePath, bytes: current }, { path: originalTile, bytes: originalTileBytes }, { path: copiedTile, bytes: tileBytes }]),
    mode: "inverse", repairPaths: [], adoptPaths: [],
  });
  equal(planned.targets.length, 2, JSON.stringify(planned.notices));
  const paletteTarget = planned.targets.find((target) => target.path === palettePath)!;
  const tileTarget = planned.targets.find((target) => target.path === copiedTile)!;
  equal(tileTarget.bytes, null);
  deepEqual(tileTarget.dependsOn, [palettePath]);
  const parsed = readNativeTileset(new TextDecoder().decode(paletteTarget.bytes!));
  ok(parsed.ok);
  deepEqual(parsed.tileset.tiles.map((member) => member.tile), [originalTile]);
  deepEqual(parsed.tileset.outputBinding.slots, [{ slot: 1, tile: originalTile }, { slot: 2, reserved: true }]);
  match(new TextDecoder().decode(paletteTarget.bytes!), /intervening author comment/);
  match(new TextDecoder().decode(paletteTarget.bytes!), /vendor: retain-me/);
  const missingPaletteReceipt = await planCurationRecovery({
    source: group([
      { path: palettePath, before: "p-before", after: "p-after", status: "written", writeReceipt: false, message: null, dependsOn: [copiedTile] },
      { path: copiedTile, before: null, after: "tile-after", status: "written", writeReceipt: true, message: null },
    ]),
    versions: [{ path: palettePath, before, after }, { path: copiedTile, before: null, after: tileBytes }],
    current: project([{ path: palettePath, bytes: current }, { path: originalTile, bytes: originalTileBytes }, { path: copiedTile, bytes: tileBytes }]),
    mode: "inverse", repairPaths: [], adoptPaths: [],
  });
  ok(!missingPaletteReceipt.targets.some((target) => target.path === copiedTile));
  ok(missingPaletteReceipt.notices.some((entry) => entry.path === palettePath && /durable receipt/i.test(entry.message)));
});

test("remaining recovery stages a matching unreceipted palette receipt before its dependent deletion", async () => {
  const palettePath = "Tiles/set.tkrtst"; const copiedTile = "Tiles/copy.tkrtle";
  const before = utf8Encode(`contract: tileset
version: 1.0.0-pre.2
name: Kept
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
  - {tile: Tiles/old.tkrtle}
  - {tile: Tiles/copy.tkrtle}
outputBinding:
  target: Tiles/set.tst
  detail: 1
  slots:
    - {"slot":1,"tile":"Tiles/old.tkrtle"}
    - {"slot":2,"tile":"Tiles/copy.tkrtle"}
`);
  const after = utf8Encode(`contract: tileset
version: 1.0.0-pre.2
name: Kept
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
  - {tile: Tiles/old.tkrtle}
outputBinding:
  target: Tiles/set.tst
  detail: 1
  slots:
    - {"slot":1,"tile":"Tiles/old.tkrtle"}
    - {"slot":2,"reserved":true}
`);
  const copy = utf8Encode(`contract: tile
version: 1.0.0-pre.1
name: Copy
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {file: Tiles/sheet.png, rect: [0, 0, 32, 32]}}
`);
  const original = utf8Encode(new TextDecoder().decode(copy).replace("name: Copy", "name: Old"));
  const plan = await planCurationRecovery({
    source: group([
      { path: palettePath, before: "palette-before", after: "palette-after", status: "written", writeReceipt: false, message: null },
      { path: copiedTile, before: "tile-before", after: null, status: "pending", writeReceipt: false, message: null, dependsOn: [palettePath] },
    ]),
    versions: [{ path: palettePath, before, after }, { path: copiedTile, before: copy, after: null }],
    current: project([{ path: palettePath, bytes: after }, { path: "Tiles/old.tkrtle", bytes: original }, { path: copiedTile, bytes: copy }]),
    mode: "remaining", repairPaths: [], adoptPaths: [],
  });
  const palette = plan.targets.find((target) => target.path === palettePath)!;
  const tileTarget = plan.targets.find((target) => target.path === copiedTile)!;
  deepEqual(palette.bytes, after, "matching bytes without a write receipt must stage a same-buffer palette receipt");
  deepEqual(palette.expectedBefore, after);
  equal(tileTarget.bytes, null);
  deepEqual(tileTarget.dependsOn, [palettePath], "the standalone tile deletion is gated on the newly written palette receipt");
});

test("recovery validates both saved and authoritative-unsaved versions of unrelated legacy documents", async () => {
  const before = set([tile(1)]);
  const after = set([tile(1), tile(2)]);
  const malformed = Uint8Array.of(0);
  const plan = await planCurationRecovery({
    source: group({ path, before: "before", after: "after", status: "written", writeReceipt: true, message: null }),
    versions: [{ path, before, after }],
    current: project([
      { path, bytes: after },
      { path: "Elsewhere/extra.iso", bytes: before, savedBytes: malformed, origin: "unsaved" },
    ]),
    mode: "remaining", repairPaths: [], adoptPaths: [],
  });
  equal(plan.targets.length, 0);
  ok(plan.notices.some((entry) => entry.status === "refused" && /extra\.iso \(saved\).*malformed/.test(entry.message)));
});

test("historical native replacement retains newer members and allocation high-water", async () => {
  const path = "Tiles/history.tkrtst"; const first = "Tiles/first.tkrtle"; const second = "Tiles/second.tkrtle"; const newer = "Tiles/newer.tkrtle";
  const source = (members: readonly string[], slots: readonly { slot: number; tile?: string; reserved?: true }[], tail = "") => utf8Encode(`contract: tileset
version: 1.0.0-pre.2
name: History
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
${members.map((member) => `  - {tile: ${member}}`).join("\n")}
outputBinding:
  target: Tiles/history.tst
  detail: 1
  slots:
${slots.map((slot) => `    - ${JSON.stringify(slot)}`).join("\n")}
pluginData:
  com.example.owner:
    version: 1.0.0
    data: {note: keep}
${tail}`);
  const historical = source([first, second], [{ slot: 1, tile: first }, { slot: 2, tile: second }]);
  const current = source([second, first, newer], [
    { slot: 1, tile: first }, { slot: 2, tile: second }, { slot: 3, tile: newer },
  ], "\n# current author note\n");
  const tileDocument = (name: string) => utf8Encode(`contract: tile
version: 1.0.0-pre.1
name: ${name}
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}}
`);
  const plan = await planCurationHistoricalReplacement({
    owner, versions: [{ path, bytes: historical }], current: project([
      { path, bytes: current },
      { path: first, bytes: tileDocument("First") },
      { path: second, bytes: tileDocument("Second") },
      { path: newer, bytes: tileDocument("Newer") },
    ]),
  });
  equal(plan.targets.length, 1, JSON.stringify(plan.notices));
  const resultText = new TextDecoder().decode(plan.targets[0]!.bytes!);
  const result = readNativeTileset(resultText);
  ok(result.ok);
  deepEqual(result.tileset.tiles.map((member) => member.tile), [first, second, newer]);
  deepEqual(result.tileset.outputBinding.slots, [{ slot: 1, tile: first }, { slot: 2, tile: second }, { slot: 3, tile: newer }]);
  match(resultText, /current author note/);
  match(resultText, /note: keep/);
  ok(plan.notices.some((entry) => entry.status === "retained" && /newer native identities/.test(entry.message)));
});
test("legacy inverse preserves the appended saved slot without any intervening edit", async () => {
  const before = set([tile(1)]); const after = set([tile(1), tile(2)]);
  const consumer = writeBoard({ ...createEmptyBoard(), lut: ["", "main.tst2"] });
  ok(consumer.ok);
  const plan = await planCurationRecovery({
    source: group({ path, before: "before", after: "after", status: "written", writeReceipt: true, message: null }),
    versions: [{ path, before, after }], current: project([{ path, bytes: after }, { path: "Boards/room.brd", bytes: consumer.value }]),
    mode: "inverse", repairPaths: [], adoptPaths: [],
  });
  deepEqual(plan.targets[0]?.bytes, after);
  ok(plan.notices.some((entry) => entry.status === "retained" && /later saved legacy slots 2/.test(entry.message)));
});

test("legacy inverse refuses an incompatible later slot but restores a compatible deletion", async () => {
  const before = set([tile(1), tile(2)]);
  const after = set([tile(1)]);
  const source = group({ path, before: "before", after: "after", status: "written", writeReceipt: true, message: null });
  const versions = [{ path, before, after }];
  for (const [current, expected] of [[after, [1, 2]], [set([tile(1), tile(2), tile(3)]), [1, 2, 3]]] as const) {
    const plan = await planCurationRecovery({ source, versions, current: project([{ path, bytes: current }]), mode: "inverse", repairPaths: [], adoptPaths: [] });
    equal(plan.targets.length, 1, JSON.stringify(plan.notices));
    deepEqual(parsed(plan.targets[0]!.bytes!).tiles.map(({ pixels }) => pixels[0]), expected);
  }
  const overlap = await planCurationRecovery({
    source, versions, current: project([{ path, bytes: set([tile(1), tile(3)]) }]), mode: "inverse", repairPaths: [], adoptPaths: [],
  });
  deepEqual(overlap.targets, []);
  ok(overlap.notices.some((entry) => entry.status === "refused" && /conflict with later saved legacy slot 2/.test(entry.message)));
});

test("remaining refuses to shrink the saved legacy set even if a failed save accepted the smaller buffer", async () => {
  const before = set([tile(1), tile(2)]); const after = set([tile(1)]);
  const source = group({ path, before: "before", after: "after", status: "failed", message: null });
  for (const entry of [
    { path, bytes: before },
    { path, bytes: after, savedBytes: before, origin: "unsaved" as const },
    { path, bytes: Uint8Array.of(0) },
  ]) {
    const plan = await planCurationRecovery({
      source, versions: [{ path, before, after }], current: project([entry]), mode: "remaining", repairPaths: [path], adoptPaths: [],
    });
    deepEqual(plan.targets, []);
    ok(plan.notices.some((entry) => entry.status === "refused" && /saved legacy slots.*floor: 2/.test(entry.message)));
  }
});
test("native inverse preserves interleaved members and retains a modified copied-tile dependency", async () => {
  const palettePath = "Tiles/set.tkrtst";
  const a = "Tiles/a.tkrtle"; const b = "Tiles/b.tkrtle"; const newer = "Tiles/new.tkrtle"; const copy = "Tiles/copy.tkrtle";
  const palette = (members: readonly string[]) => utf8Encode(`contract: tileset
version: 1.0.0-pre.2
name: Set
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
${members.map((member) => `  - {tile: ${member}}`).join("\n")}
outputBinding:
  target: Tiles/set.tst
  detail: 1
  slots:
${members.map((member, index) => `    - {slot: ${index + 1}, tile: ${member}}`).join("\n")}
`);
  const tileDocument = (name: string) => utf8Encode(`contract: tile
version: 1.0.0-pre.1
name: ${name}
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}}
`);
  const aBytes = tileDocument("A"); const bBytes = tileDocument("B"); const newBytes = tileDocument("New"); const copyBytes = tileDocument("Copy");
  const before = palette([a, b]); const after = palette([a, b, copy]); const current = palette([a, newer, b, copy]);
  const source = group([
    { path: palettePath, before: "p-before", after: "p-after", status: "written", writeReceipt: true, message: null },
    { path: copy, before: null, after: "tile-after", status: "written", writeReceipt: true, message: null },
  ]);
  const versions = [{ path: palettePath, before, after }, { path: copy, before: null, after: copyBytes }];
  const inventory = (copyDocument: Uint8Array) => project([
    { path: palettePath, bytes: current }, { path: a, bytes: aBytes }, { path: b, bytes: bBytes },
    { path: newer, bytes: newBytes }, { path: copy, bytes: copyDocument },
  ]);
  const isolated = await planCurationRecovery({
    source, versions, current: inventory(copyBytes), mode: "inverse", repairPaths: [], adoptPaths: [],
  });
  const paletteTarget = isolated.targets.find((target) => target.path === palettePath)!;
  const parsedPalette = readNativeTileset(new TextDecoder().decode(paletteTarget.bytes!));
  ok(parsedPalette.ok);
  deepEqual(parsedPalette.tileset.tiles.map((member) => member.tile), [a, newer, b]);
  const modifiedCopy = tileDocument("Modified copy");
  const refused = await planCurationRecovery({
    source, versions, current: inventory(modifiedCopy), mode: "inverse", repairPaths: [], adoptPaths: [],
  });
  equal(refused.targets.length, 0, JSON.stringify(refused.notices));
  ok(refused.notices.some((entry) => entry.status === "refused" && /copied tile|receipt/i.test(entry.message)));
});
test("adopted unreceipted copies are unchanged prerequisites for a remaining palette proposal", async () => {
  const palettePath = "Tiles/set.tkrtst"; const base = "Tiles/base.tkrtle"; const copy = "Tiles/copy.tkrtle";
  const tileBytes = utf8Encode(`contract: tile
version: 1.0.0-pre.1
name: Copy
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}}
`);
  const palette = (members: readonly string[]) => utf8Encode(`contract: tileset
version: 1.0.0-pre.2
name: Set
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
${members.map((member) => `  - {tile: ${member}}`).join("\n")}
outputBinding:
  target: Tiles/set.tst
  detail: 1
  slots:
${members.map((member, index) => `    - {slot: ${index + 1}, tile: ${member}}`).join("\n")}
`);
  const before = palette([base]); const after = palette([base, copy]);
  const planned = await planCurationRecovery({
    source: group([
      { path: palettePath, before: "before", after: "after", status: "pending", message: null, dependsOn: [copy] },
      { path: copy, before: null, after: "copy-after", status: "failed", message: null },
    ]),
    versions: [{ path: palettePath, before, after }, { path: copy, before: null, after: tileBytes }],
    current: project([{ path: palettePath, bytes: before }, { path: base, bytes: tileBytes }, { path: copy, bytes: tileBytes }]),
    mode: "remaining", repairPaths: [], adoptPaths: [copy],
  });
  equal(planned.targets.length, 2, JSON.stringify(planned.notices));
  const copyTarget = planned.targets.find((target) => target.path === copy)!;
  deepEqual(copyTarget.bytes, tileBytes);
  deepEqual(copyTarget.expectedBefore, tileBytes);
});
test("repair can explicitly replace a parsed legacy file with an invalid extension tuple", async () => {
  const isoPath = "Tiles/set.iso";
  const detail = tilesetDetail(150)!;
  const iso = (value: number) => {
    const pixels = new Uint8Array(detail.size * detail.size * detail.bytesPerPixel);
    pixels.fill(value);
    const encoded = writeTileset({ version: 30, detail, tiles: [{ pixels }], residue: new Uint8Array() });
    if (!encoded.ok) throw new Error(encoded.error.message);
    return encoded.value;
  };
  const before = iso(1); const after = iso(2);
  const parsedWrongTuple = set([tile(9)]);
  const planned = await planCurationRecovery({
    source: group({ path: isoPath, before: "before", after: "after", status: "failed", message: null }),
    versions: [{ path: isoPath, before, after }],
    current: project([{ path: isoPath, bytes: parsedWrongTuple }]),
    mode: "remaining", repairPaths: [isoPath], adoptPaths: [],
  });
  equal(planned.targets.length, 1);
  deepEqual(planned.targets[0]!.bytes, after);
});
test("nested generated TAN is derived output but real TAN and still-slot consumers retain the native bundle", async () => {
  const game = "Game/Example";
  const palettePath = `${game}/Tiles/set.tkrtst`; const base = `${game}/Tiles/base.tkrtle`; const animated = `${game}/Tiles/animated.tkrtle`;
  const palette = (members: readonly string[], slots: readonly { slot: number; tile?: string; cel?: string; reserved?: true }[]) => utf8Encode(`contract: tileset
version: 1.0.0-pre.2
name: Set
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
${members.map((member) => `  - {tile: ${member}}`).join("\n")}
outputBinding:
  target: Tiles/set.tst
  detail: 1
  slots:
${slots.map((slot) => `    - ${JSON.stringify(slot)}`).join("\n")}
`);
  const tileDoc = (name: string, animatedTile = false) => utf8Encode(animatedTile ? `contract: tile
version: 1.0.0-pre.1
name: ${name}
projection: 2d
role: floor
visual:
  transparent: {mode: alpha}
  cels:
    - id: one
      sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}
    - id: two
      sample: {file: Art/sheet.png, rect: [32, 0, 32, 32]}
  timeline: {frames: [{cel: one, ms: 200}, {cel: two, ms: 200}]}
` : `contract: tile
version: 1.0.0-pre.1
name: ${name}
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}}
`);
  const before = palette([base], [{ slot: 1, tile: base }]);
  const after = palette([base, animated], [{ slot: 1, tile: base }, { slot: 2, tile: animated, cel: "one" }, { slot: 3, tile: animated, cel: "two" }]);
  const names = await sceneTileAnimationNames(`${game}/Tiles/set.tst`, "set.tst", animated);
  const generated = writeTileAnimation({ magic: TILE_ANIMATION_MAGIC, major: 2, minor: 0, speed: 10, frameCount: 2, frames: ["set.tst2", "set.tst3"], residue: new Uint8Array() });
  ok(generated.ok);
  const baseBytes = tileDoc("Base"); const copyBytes = tileDoc("Animated", true);
  const source = group([
    { path: palettePath, before: "before", after: "after", status: "written", writeReceipt: true, message: null, dependsOn: [animated] },
    { path: animated, before: null, after: "copy", status: "written", writeReceipt: true, message: null },
  ], { mainPath: `${game}/Main/game.gam`, projectFolder: game });
  const versions = [{ path: palettePath, before, after }, { path: animated, before: null, after: copyBytes }];
  const entries = [
    { path: palettePath, bytes: after }, { path: base, bytes: baseBytes },
    { path: animated, bytes: copyBytes }, { path: names.path, bytes: generated.value },
  ];
  const scene = utf8Encode(`contract: scene\nversion: 1.0.0-pre.2\nname: Room\nprojection: 2d\npixelCoordinates: true\nsize: {width: 1, height: 1}\nfloors:\n  - id: ground\n    tiles: [[1, 1]]\ntilePalette:\n  - {}\n  - {tile: ${base}}\n`);
  entries.push({ path: `${game}/Scenes/room.tkrscn`, bytes: scene });
  const inverse = (current: CurationProjectInputs) => planCurationRecovery({ source, versions, current, mode: "inverse", repairPaths: [], adoptPaths: [] });
  const unused = await inverse(project(entries));
  deepEqual(unused.targets.map(({ path }) => path), [palettePath, animated], JSON.stringify(unused.notices));
  deepEqual(unused.targets[1]?.dependsOn, [palettePath]);
  const boardPath = `${game}/Boards/room.brd`;
  const tanConsumer = writeBoard({ ...createEmptyBoard(), lut: ["", names.reference] });
  ok(tanConsumer.ok);
  const protectedAnimation = await inverse(project([...entries, { path: boardPath, bytes: tanConsumer.value }]));
  deepEqual(protectedAnimation.targets, []);
  ok(protectedAnimation.notices.some((entry) => entry.status === "refused" && entry.message.includes(`Generated slot 2 is still consumed by ${boardPath}`)));

  // A still copy occupies only slot 2; looking up either a literal Tiles/ binding or slot 3 misses it.
  const still = tileDoc("Still");
  const stillPalette = palette([base, animated], [{ slot: 1, tile: base }, { slot: 2, tile: animated }]);
  const slotConsumer = writeBoard({ ...createEmptyBoard(), lut: ["", "set.tst2"] });
  ok(slotConsumer.ok);
  const stillPlan = await planCurationRecovery({
    source, versions: [{ path: palettePath, before, after: stillPalette }, { path: animated, before: null, after: still }],
    current: project([
      { path: palettePath, bytes: stillPalette }, { path: base, bytes: baseBytes },
      { path: animated, bytes: still }, { path: boardPath, bytes: slotConsumer.value },
    ]),
    mode: "inverse", repairPaths: [], adoptPaths: [],
  });
  deepEqual(stillPlan.targets, []);
  ok(stillPlan.notices.some((entry) => entry.status === "refused" && entry.message.includes(`Generated slot 2 is still consumed by ${boardPath}`)));
});
test("a saved override or authoritative unsaved consumer keeps its bundle without blocking another palette", async () => {
  const palettePath = "Tiles/set.tkrtst"; const base = "Tiles/base.tkrtle"; const copy = "Tiles/copy.tkrtle";
  const safePalette = "Tiles/safe.tkrtst"; const safeBase = "Tiles/safe-base.tkrtle"; const safeCopy = "Tiles/safe-copy.tkrtle";
  const palette = (members: readonly string[], stem = "set") => utf8Encode(`contract: tileset
version: 1.0.0-pre.2
name: Set
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
${members.map((member) => `  - {tile: ${member}}`).join("\n")}
outputBinding:
  target: Tiles/${stem}.tst
  detail: 1
  slots:
${members.map((member, index) => `    - {slot: ${index + 1}, tile: ${member}}`).join("\n")}
`);
  const scene = (override: string | null) => utf8Encode(`contract: scene
version: 1.0.0-pre.2
name: Room
projection: 2d
pixelCoordinates: true
size: {width: 1, height: 1}
floors:
  - id: ground
    tiles: [[1, 1]]
tilePalette:
  - {}
  - {tile: ${base}}
${override === null ? "" : `tileOverrides:\n  - floor: ground\n    cell: [0, 0]\n    tile: {tile: ${override}}`}
`);
  const tileDoc = (name: string) => utf8Encode(`contract: tile
version: 1.0.0-pre.1
name: ${name}
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}}
`);
  const before = palette([base]); const after = palette([base, copy]);
  const copyBytes = tileDoc("Copy"); const baseBytes = tileDoc("Base");
  const safeBefore = palette([safeBase], "safe"); const safeAfter = palette([safeBase, safeCopy], "safe");
  const source = group([
    { path: palettePath, before: "p-before", after: "p-after", status: "written", writeReceipt: true, message: null },
    { path: copy, before: null, after: "copy-after", status: "written", writeReceipt: true, message: null },
    { path: safePalette, before: "safe-before", after: "safe-after", status: "written", writeReceipt: true, message: null, dependsOn: [safeCopy] },
    { path: safeCopy, before: null, after: "safe-copy", status: "written", writeReceipt: true, message: null },
  ]);
  const versions = [
    { path: palettePath, before, after }, { path: copy, before: null, after: copyBytes },
    { path: safePalette, before: safeBefore, after: safeAfter }, { path: safeCopy, before: null, after: copyBytes },
  ];
  const without = scene(null); const withCopy = scene(copy);
  for (const [origin, entry] of [
    ["saved", { bytes: without, savedBytes: withCopy, origin: "unsaved" }],
    ["unsaved", { bytes: withCopy, savedBytes: without, origin: "unsaved" }],
  ] as const) {
    const planned = await planCurationRecovery({
      source, versions, current: project([
        { path: palettePath, bytes: after }, { path: base, bytes: baseBytes }, { path: copy, bytes: copyBytes },
        { path: safePalette, bytes: safeAfter }, { path: safeBase, bytes: baseBytes }, { path: safeCopy, bytes: copyBytes },
        { path: "Scenes/room.tkrscn", ...entry },
      ]),
      mode: "inverse", repairPaths: [], adoptPaths: [],
    });
    deepEqual(planned.targets.map(({ path }) => path), [safePalette, safeCopy], JSON.stringify(planned.notices));
    deepEqual(planned.targets[1]?.dependsOn, [safePalette]);
    const updated = readNativeTileset(new TextDecoder().decode(planned.targets[0]!.bytes!));
    ok(updated.ok);
    deepEqual(updated.tileset.outputBinding.slots, [{ slot: 1, tile: safeBase }, { slot: 2, reserved: true }]);
    ok(planned.notices.some((entry) => entry.path === palettePath && entry.status === "refused"
      && entry.message.includes(`${origin} consumer Scenes/room.tkrscn (tileOverrides[0].tile)`)));
  }
});

test("remaining never creates an absent standalone copy when intervening palette edits refuse its membership", async () => {
  const palettePath = "Tiles/set.tkrtst"; const base = "Tiles/base.tkrtle"; const copy = "Tiles/copy.tkrtle";
  const document = utf8Encode("contract: tile\nversion: 1.0.0-pre.1\nname: Floor\nprojection: 2d\nrole: floor\nvisual: {transparent: {mode: alpha}, sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}}\n");
  const palette = (name: string, members: readonly string[]) => utf8Encode(`contract: tileset\nversion: 1.0.0-pre.2\nname: ${name}\nexpects: {projection: 2d, cellSize: [32, 32]}\ntiles: [${members.map((tile) => `{tile: ${tile}}`).join(", ")}]\noutputBinding:\n  target: Tiles/set.tst\n  detail: 1\n  slots: [${members.map((tile, index) => `{slot: ${index + 1}, tile: ${tile}}`).join(", ")}]\n`);
  const before = palette("Initial", [base]); const after = palette("Initial", [base, copy]);
  const source = group([
    { path: copy, before: null, after: "copy", status: "pending", message: null },
    { path: palettePath, before: "before", after: "after", status: "pending", message: null, dependsOn: [copy] },
  ]);
  const versions = [{ path: palettePath, before, after }, { path: copy, before: null, after: document }];
  const remaining = (bytes: Uint8Array) => planCurationRecovery({
    source, versions, current: project([{ path: palettePath, bytes }, { path: base, bytes: document }]), mode: "remaining", repairPaths: [], adoptPaths: [],
  });
  const safe = await remaining(before);
  deepEqual(safe.targets.map(({ path }) => path), [copy, palettePath], JSON.stringify(safe.notices));
  deepEqual(safe.targets[1]?.dependsOn, [copy]);
  const refused = await remaining(palette("Intervening change", [base]));
  deepEqual(refused.targets, []);
  ok(refused.notices.some((entry) => entry.path === copy && entry.status === "refused" && /destination palette/.test(entry.message)));
});

test("explicit native palette repair uses the proposed owner graph but retains the exact persisted damage", async () => {
  const palettePath = "Tiles/set.tkrtst"; const base = "Tiles/base.tkrtle"; const copy = "Tiles/copy.tkrtle";
  const document = utf8Encode("contract: tile\nversion: 1.0.0-pre.1\nname: Floor\nprojection: 2d\nrole: floor\nvisual: {transparent: {mode: alpha}, sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}}\n");
  const palette = (members: readonly string[]) => utf8Encode(`contract: tileset\nversion: 1.0.0-pre.2\nname: Set\nexpects: {projection: 2d, cellSize: [32, 32]}\ntiles: [${members.map((tile) => `{tile: ${tile}}`).join(", ")}]\noutputBinding:\n  target: Tiles/set.tst\n  detail: 1\n  slots: [${members.map((tile, index) => `{slot: ${index + 1}, tile: ${tile}}`).join(", ")}]\n`);
  const before = palette([base]); const after = palette([base, copy]);
  const damaged = utf8Encode("contract: tileset\r\nversion: 1.0.0-pre.2\r\ntiles: [\r\n");
  const source = group([
    { path: copy, before: null, after: "copy", status: "written", writeReceipt: true, message: null },
    { path: palettePath, before: "before", after: "after", status: "failed", message: null, dependsOn: [copy] },
  ]);
  const versions = [{ path: palettePath, before, after }, { path: copy, before: null, after: document }];
  const entries = [{ path: palettePath, bytes: damaged }, { path: base, bytes: document }, { path: copy, bytes: document }];
  const remaining = (current: CurationProjectInputs, repairPaths: readonly string[]) => planCurationRecovery({
    source, versions, current, mode: "remaining", repairPaths, adoptPaths: [],
  });
  const allowed = await remaining(project(entries), [palettePath]);
  deepEqual(allowed.targets.find(({ path }) => path === palettePath), {
    path: palettePath, bytes: after, expectedBefore: damaged, dependsOn: [copy],
  });
  const unrelated = "Tiles/other.tkrtle";
  for (const other of [
    { path: unrelated, bytes: damaged },
    { path: unrelated, bytes: damaged, savedBytes: document, origin: "unsaved" as const },
    { path: unrelated, bytes: document, savedBytes: damaged, origin: "unsaved" as const },
  ]) {
    const blocked = await remaining(project([...entries, other]), [palettePath]);
    deepEqual(blocked.targets, []);
    ok(blocked.notices.some((entry) => entry.status === "refused" && entry.message.includes(unrelated) && /invalid/.test(entry.message)));
  }
});

test("GPH repair recognizes a lexically malformed sample the runtime reader accepts", async () => {
  const path = "Tiles/export.gph";
  const gph = (sample: string) => utf8Encode(`RPGTLKIT TILE\r\n2\r\n0\r\n2\r\n1\r\n256\r\n${sample}\r\n`);
  const before = gph("456"); const after = gph("789"); const damaged = gph("123junk");
  ok(readSingleTile(damaged, path).ok, "this fixture is deliberately accepted by the permissive runtime reader");
  const source = group({ path, before: "before", after: "after", status: "failed", message: null });
  const versions = [{ path, before, after }];
  const current = project([{ path, bytes: damaged }]);
  const request = { source, versions, current, mode: "remaining", adoptPaths: [] } as const;
  const refused = await planCurationRecovery({ ...request, repairPaths: [] });
  deepEqual(refused.targets, []);
  ok(refused.notices.some((entry) => entry.status === "refused" && /explicit repair/.test(entry.message)));
  const repaired = await planCurationRecovery({ ...request, repairPaths: [path] });
  deepEqual(repaired.targets, [{ path, bytes: after, expectedBefore: damaged }]);
});
