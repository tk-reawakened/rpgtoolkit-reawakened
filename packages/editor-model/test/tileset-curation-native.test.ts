import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { test } from "node:test";
import { utf8Encode } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import type { NativeTileSample } from "@tk-reawakened/native-data";
import { applyNativeRegionBrushStamp } from "../src/terrain-scene-document.ts";
import { prepareNativeRegionBrush } from "../src/native-region-brush.ts";
import { captureCurationProject, curationOverlayFs, curationPathKey, type TilesetCurationSessionOptions } from "../src/tileset-curation-project.ts";
import { createDocumentWorkspace } from "../src/workspace.ts";
import { exampleMain } from "./fixtures.ts";
import { planNativeTilesetCuration } from "../src/tileset-curation-native.ts";

const projectId = "memory-project";
const mainPath = "Main/example.gam";
const png = (width: number, height: number, rgba: Uint8Array): Uint8Array => {
  const crc32 = (bytes: Uint8Array): number => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const name = Buffer.from(type);
    const result = Buffer.alloc(12 + data.length);
    result.writeUInt32BE(data.length, 0);
    name.copy(result, 4);
    result.set(data, 8);
    result.writeUInt32BE(crc32(result.subarray(4, 8 + data.length)), 8 + data.length);
    return result;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) rows.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", new Uint8Array())]);
};
const digest = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const paletteText = (
  name: string,
  target: string,
  members: readonly string[],
  slots: readonly { readonly slot: number; readonly tile?: string; readonly cel?: string; readonly reserved?: true }[],
  detail = 1,
): string => `contract: tileset
version: 1.0.0-pre.2
name: ${name}
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
${members.map((tile) => `  - {tile: ${tile}}`).join("\n")}
outputBinding:
  target: ${target}
  detail: ${detail}
  slots:
${slots.map((row) => `    - ${JSON.stringify(row)}`).join("\n")}
`;
const stillTile = (name: string, sample: string, ending = "\n"): Uint8Array => utf8Encode([
  "contract: tile",
  "version: 1.0.0-pre.1",
  `name: ${name}`,
  "projection: 2d",
  "role: floor",
  "visual:",
  "  transparent: {mode: alpha}",
  `  sample: ${sample}`,
  "pluginData:",
  "  com.example.tile:",
  "    version: 1.0.0",
  "    data: {future: 1.10} # copied opaque bytes",
  "",
].join(ending));
const sampleText = (file: string, rect: readonly [number, number, number, number] = [0, 0, 32, 32]): string =>
  `{file: ${file}, rect: [${rect.join(", ")}]}`;
const animatedTile = (): Uint8Array => utf8Encode(`contract: tile
version: 1.0.0-pre.1
name: Donor animation
projection: 2d
role: floor
visual:
  transparent: {mode: alpha}
  cels:
    - id: second
      sample: {file: Art/sheet.png, rect: [32, 0, 32, 32]}
    - id: unused
      sample: {file: Art/sheet.png, rect: [64, 0, 32, 32]}
    - id: first
      sample: {file: Art/sheet.png, rect: [0, 0, 32, 32]}
  timeline:
    frames: [{cel: first, ms: 200}, {cel: second, ms: 200}, {cel: first, ms: 200}]
pluginData:
  com.example.tile:
    version: 1.0.0
    data: {future: 1.10} # copied animation bytes
`);
function crop(sample: NativeTileSample, indexedFailure = false) {
  const color = indexedFailure && "file" in sample && sample.file.includes("unrepresentable") ? [1, 2, 3] : [20, 40, 60];
  const rgba = new Uint8Array(32 * 32 * 4);
  for (let offset = 0; offset < rgba.length; offset += 4) rgba.set([...color, 255], offset);
  rgba[3] = 0;
  return { image: { w: 32, h: 32, rgba }, rect: [0, 0, 32, 32] as const };
}
async function capture(files: Record<string, Uint8Array>) {
  const services = createMemoryPlatformServices({ files: { [mainPath]: exampleMain(9), ...files } });
  const workspace = createDocumentWorkspace({ projectId, services });
  const opened = await workspace.open(mainPath);
  if (!opened.ok) throw new Error(`Cannot open project main for curation capture: ${JSON.stringify(opened)}`);
  const options: TilesetCurationSessionOptions = {
    fs: services.fs,
    projectId,
    workspace,
    owner: { mainPath, projectFolder: "" },
    resolveOwner: async () => ({ mainPath, layout: { projectFolder: "" } }),
    isCurrent: () => true,
    externalDocuments: () => [],
  };
  const signal = new AbortController().signal;
  const inventory = await captureCurationProject(options, signal);
  return { inventory, signal };
}
const plan = (
  inventory: Awaited<ReturnType<typeof capture>>["inventory"],
  signal: AbortSignal,
  operation: Parameters<typeof planNativeTilesetCuration>[0]["operation"],
  indexedFailure = false,
  validateGeneratedOutput: (path: string, producer: string) => Promise<string | null> = async () => null,
  resolveCrop: (sample: NativeTileSample) => Promise<ReturnType<typeof crop> | null> = async (sample) => crop(sample, indexedFailure),
) => planNativeTilesetCuration({
  inventory, projectId, projectFolder: "", signal, operation,
  ports: { resolveCrop, validateGeneratedOutput },
});

void test("animated copies retain exact tile bytes, append one slot per authored cel, and leave donor outputs/membership untouched", async () => {
  const animated = animatedTile();
  const donor = "Tiles/donor.tkrtst";
  const destination = "Tiles/destination.tkrtst";
  const animatedPath = "Tiles/animation.tkrtle";
  const destPath = "Tiles/destination-tile.tkrtle";
  const orphanPath = "Tiles/unowned-identity.tkrtle";
  const files = {
    [donor]: utf8Encode(paletteText("Donor", "Tiles/donor.tst", [animatedPath], [
      { slot: 1, tile: animatedPath, cel: "second" },
      { slot: 2, tile: animatedPath, cel: "unused" },
      { slot: 3, tile: animatedPath, cel: "first" },
    ])),
    [destination]: utf8Encode(paletteText("Destination", "Tiles/destination.tst", [destPath], [{ slot: 1, tile: destPath }])),
    [animatedPath]: animated,
    [destPath]: stillTile("Destination", sampleText("Art/sheet.png")),
    [orphanPath]: stillTile("Unowned identity", sampleText("Art/sheet.png", [32, 0, 32, 32])),
  };
  const { inventory, signal } = await capture(files);
  ok(inventory.complete, inventory.problems.join("; "));
  const outputChecks: { path: string; producer: string }[] = [];
  const result = await plan(inventory, signal, {
    kind: "copy", sourceTilesetPath: donor, destinationTilesetPath: destination,
    sourceTilePath: animatedPath, newTilePath: "Tiles/animation-copy.tkrtle", insertBeforeTilePath: null,
  }, false, async (path, producer) => { outputChecks.push({ path, producer }); return null; });
  ok(result.ok, result.ok ? "" : result.problems.map(({ message }) => message).join("; "));
  const copied = result.targets.find(({ purpose }) => purpose === "copied-tile");
  ok(copied);
  deepEqual(copied.afterBytes, animated, "new standalone file is the exact donor byte sequence");
  equal(copied.beforeBytes, null);
  deepEqual(result.appendedSlots[0]?.slots.map((row) => [row.slot, "cel" in row ? row.cel : undefined]), [[2, "second"], [3, "unused"], [4, "first"]]);
  deepEqual(result.beforeMembers.find(({ path }) => path === donor)?.members, [animatedPath]);
  deepEqual(result.afterMembers.find(({ path }) => path === donor)?.members, [animatedPath]);
  const donorBefore = result.outputsBefore.find(({ tilesetPath }) => tilesetPath === donor);
  const donorAfter = result.outputsAfter.find(({ tilesetPath }) => tilesetPath === donor);
  ok(donorBefore && donorAfter);
  deepEqual(donorAfter.outputs, donorBefore.outputs, "a duplicate never changes the donor's generated outputs");
  ok(result.evidence.some(({ path }) => path === orphanPath), "unowned standalone identities still reserve their paths without being forced into a palette");
  ok(outputChecks.some(({ path, producer }) => path.endsWith(".tan") && producer === destination), "the copied animation destination is validated");
});

void test("reordering a palette does not claim an unrelated unowned standalone identity", async () => {
  const a = "Tiles/a.tkrtle";
  const b = "Tiles/b.tkrtle";
  const orphan = "Tiles/unowned.tkrtle";
  const files = {
    "Tiles/main.tkrtst": utf8Encode(paletteText("Main", "Tiles/main.tst", [a, b], [{ slot: 1, tile: a }, { slot: 2, tile: b }])),
    [a]: stillTile("A", sampleText("Art/sheet.png")),
    [b]: stillTile("B", sampleText("Art/sheet.png", [32, 0, 32, 32])),
    [orphan]: stillTile("Unowned identity", sampleText("Art/sheet.png", [64, 0, 32, 32])),
  };
  const { inventory, signal } = await capture(files);
  const result = await plan(inventory, signal, { kind: "reorder", tilesetPath: "Tiles/main.tkrtst", members: [b, a] });
  ok(result.ok, result.ok ? "" : result.problems.map(({ message }) => message).join("; "));
  deepEqual(result.afterMembers.find(({ path }) => path === "Tiles/main.tkrtst")?.members, [b, a]);
  ok(!result.afterMembers.some(({ members }) => members.includes(orphan)));
  ok(!result.targets.some(({ path }) => path === orphan));
});

void test("a still copied into a saved region brush has an actual prepared and stamped footprint witness", async () => {
  const image = new Uint8Array(96 * 32 * 4);
  for (let y = 0; y < 32; y += 1) for (let x = 0; x < 96; x += 1) image.set([x < 32 ? 200 : 20, 40, 60, 255], (y * 96 + x) * 4);
  const imageBytes = png(96, 32, image);
  const imagePath = `.tkr-artwork-pixels/${digest(imageBytes)}.png`;
  const sourcePath = "Art/sheet.tkrart";
  const source = {
    contract: "artwork-source", version: "1.0.0-pre.1", canvas: [96, 32],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: [{ id: "left", name: "Left" }, { id: "right", name: "Right" }],
    frames: [{ id: "still", name: "Still", durationMs: 100, cels: [{ layer: "ink", png: imagePath, offset: [0, 0] }], regions: [{ region: "left", rect: [0, 0, 32, 32] }, { region: "right", rect: [64, 0, 32, 32] }], recipe: null, overrides: [] }],
    retired: { layers: [], frames: [], regions: [] },
  };
  const brushPath = "Tiles/brush.tkrtst";
  const donorPath = "Tiles/donor.tkrtst";
  const leftPath = "Tiles/left.tkrtle";
  const rightPath = "Tiles/right.tkrtle";
  const leftTile = stillTile("Left", `{source: ${sourcePath}, frame: still, region: left}`);
  const rightTile = stillTile("Right", `{source: ${sourcePath}, frame: still, region: right}`);
  const files = {
    [sourcePath]: utf8Encode(JSON.stringify(source)),
    [imagePath]: imageBytes,
    [brushPath]: utf8Encode(paletteText("Brush", "Tiles/brush.tst", [leftPath], [{ slot: 1, tile: leftPath }])),
    [donorPath]: utf8Encode(paletteText("Donor", "Tiles/donor.tst", [rightPath], [{ slot: 1, tile: rightPath }])),
    [leftPath]: leftTile,
    [rightPath]: rightTile,
  };
  const { inventory, signal } = await capture(files);
  const result = await plan(inventory, signal, {
    kind: "copy", sourceTilesetPath: donorPath, destinationTilesetPath: brushPath,
    sourceTilePath: rightPath, newTilePath: "Tiles/right-copy.tkrtle", insertBeforeTilePath: null,
  });
  ok(result.ok, result.ok ? "" : result.problems.map(({ message }) => message).join("; "));
  const witness = result.brushWitnesses.find(({ tilesetPath }) => tilesetPath === brushPath);
  ok(witness, "valid saved brush preparation is witnessed on both sides");
  deepEqual(witness.before.cells.map(({ x, y }) => [x, y]), [[0, 0]]);
  deepEqual(witness.after.cells.map(({ x, y }) => [x, y]), [[0, 0], [2, 0]]);
  const changes = new Map(result.targets.map(({ path, afterBytes }) => [curationPathKey(path), { path, bytes: afterBytes }] as const));
  const stagedFs = curationOverlayFs(inventory.fs, projectId, changes, signal);
  const prepared = await prepareNativeRegionBrush({ projectId, projectFolder: "", tilesetPath: brushPath, fs: stagedFs, signal, checkInputState: null });
  ok(prepared.ok, prepared.ok ? "" : prepared.message);
  deepEqual(prepared.brush.cells.map(({ x, y, tilePath }) => ({ x, y, tilePath })), witness.after.cells);
  const stamp = applyNativeRegionBrushStamp(`contract: scene
version: 1.0.0-pre.2
name: Brush target
projection: 2d
size: {width: 3, height: 1}
floors: [{id: ground}]
terrainRegions: []
`, {
    type: "stamp-native-region-brush", floor: "ground", x: 0, y: 0,
    width: prepared.brush.width, height: prepared.brush.height, cells: prepared.brush.cells,
  });
  ok(stamp.ok, "the prepared after-state witness is consumable at the real stamp boundary");
  ok(witness.evidence.some(({ path }) => path === sourcePath));
  deepEqual(result.targets.find(({ purpose }) => purpose === "copied-tile")?.afterBytes, rightTile);
});

void test("unselected indexed palettes are encoded too and reject a colour outside their direct output palette", async () => {
  const a = "Tiles/a.tkrtle";
  const b = "Tiles/b.tkrtle";
  const unused = "Tiles/unused-indexed.tkrtle";
  const files = {
    "Tiles/main.tkrtst": utf8Encode(paletteText("Main", "Tiles/main.tst", [a, b], [{ slot: 1, tile: a }, { slot: 2, tile: b }])),
    "Tiles/indexed.tkrtst": utf8Encode(paletteText("Indexed", "Tiles/indexed.tst", [unused], [{ slot: 1, tile: unused }], 3)),
    [a]: stillTile("A", sampleText("Art/ok.png")),
    [b]: stillTile("B", sampleText("Art/ok.png", [32, 0, 32, 32])),
    [unused]: stillTile("Unused indexed", sampleText("Art/unrepresentable.png")),
  };
  const { inventory, signal } = await capture(files);
  const result = await plan(inventory, signal, {
    kind: "reorder", tilesetPath: "Tiles/main.tkrtst", members: [b, a],
  }, true);
  ok(!result.ok);
  ok(result.problems.some(({ path, message }) => path.includes("indexed") && message.includes("not representable")), JSON.stringify(result.problems));
});

void test("animated generated destinations are checked before tile capture", async () => {
  const palette = "Tiles/animated.tkrtst";
  const tile = "Tiles/animated.tkrtle";
  const files = {
    [palette]: utf8Encode(paletteText("Animated", "Tiles/animated.tst", [tile], [
      { slot: 1, tile, cel: "second" }, { slot: 2, tile, cel: "unused" }, { slot: 3, tile, cel: "first" },
    ])),
    [tile]: animatedTile(),
  };
  const { inventory, signal } = await capture(files);
  let cropCalls = 0;
  const checked: string[] = [];
  const result = await plan(inventory, signal, { kind: "reorder", tilesetPath: palette, members: [tile] }, false,
    async (path) => {
      checked.push(path);
      return path.endsWith(".tan") ? "A directory or another producer claims this animation destination." : null;
    },
    async (sample) => { cropCalls += 1; return crop(sample); });
  ok(!result.ok);
  ok(result.problems.some(({ path, message }) => path.endsWith(".tan") && message.includes("claims")));
  ok(checked.some((path) => path.endsWith(".tan")));
  equal(cropCalls, 0, "a conflicting TAN path is refused before resolving/capturing source pixels");
});

void test("native output crops are grouped by source across before and after with exact unchanged outputs", async () => {
  const palette = "Tiles/grouped.tkrtst";
  const members = Array.from({ length: 34 }, (_, index) => `Tiles/tile-${String(index).padStart(2, "0")}.tkrtle`);
  const slots = members.map((tile, index) => ({ slot: index + 1, tile }));
  const files: Record<string, Uint8Array> = {
    [palette]: utf8Encode(paletteText("Grouped", "Tiles/grouped.tst", members, slots)),
  };
  for (const [index, tile] of members.entries()) {
    const source = index % 2 === 0 ? "Art/source-a.tkrart" : "Art/source-b.tkrart";
    files[tile] = stillTile(`Tile ${index}`, `{source: ${source}, frame: still, region: tile}`);
  }
  const { inventory, signal } = await capture(files);
  let currentSource: string | null = null;
  let compositions = 0;
  const result = await plan(inventory, signal, { kind: "reorder", tilesetPath: palette, members: [...members].reverse() }, false, undefined,
    async (sample) => {
      if ("source" in sample && sample.source !== currentSource) {
        currentSource = sample.source;
        compositions += 1;
      }
      return crop(sample);
    });
  ok(result.ok, result.ok ? "" : JSON.stringify(result.problems));
  equal(compositions, 2, "two source groups compose once each across both output phases");
  const before = result.outputsBefore.find(({ tilesetPath }) => tilesetPath === palette);
  const after = result.outputsAfter.find(({ tilesetPath }) => tilesetPath === palette);
  ok(before && after);
  deepEqual(after.outputs, before.outputs, "palette presentation reorder preserves exact generated file hashes and lengths");
});
void test("nested native outputs use canonical slash paths for still and animated members", async () => {
  const palette = "Tiles/forest/ground.tkrtst";
  const still = "Tiles/forest/grass.tkrtle";
  const animated = "Tiles/forest/water.tkrtle";
  const files = {
    [palette]: utf8Encode(paletteText("Forest", "Tiles/forest/ground.tst", [still, animated], [
      { slot: 1, tile: still }, { slot: 2, tile: animated, cel: "second" },
      { slot: 3, tile: animated, cel: "unused" }, { slot: 4, tile: animated, cel: "first" },
    ])),
    [still]: stillTile("Grass", sampleText("Art/sheet.png")),
    [animated]: animatedTile(),
  };
  const { inventory, signal } = await capture(files);
  const checked: string[] = [];
  const result = await plan(inventory, signal, { kind: "reorder", tilesetPath: palette, members: [still, animated] }, false,
    async (path) => { checked.push(path); return null; });
  ok(result.ok, result.ok ? "" : result.problems.map(({ message }) => message).join("; "));
  ok(checked.includes("Tiles/forest/ground.tst"));
  ok(checked.some((path) => /^Tiles\/forest\/ground\.tile-[a-f0-9]+\.tan$/.test(path)));
  ok(!checked.some((path) => path.includes("\\") || path.includes("//")));
});

void test("a generated destination conflict introduced during crop resolution is refused without changing authored bytes", async () => {
  const palette = "Tiles/late-conflict.tkrtst";
  const tile = "Tiles/late-conflict.tkrtle";
  const authored = {
    [palette]: utf8Encode(paletteText("Late conflict", "Tiles/late-conflict.tst", [tile], [{ slot: 1, tile }])),
    [tile]: stillTile("Late conflict", sampleText("Art/sheet.png")),
  };
  const { inventory, signal } = await capture(authored);
  let conflict = false;
  const result = await plan(inventory, signal, { kind: "reorder", tilesetPath: palette, members: [tile] }, false,
    async (path) => conflict && path === "Tiles/late-conflict.tst" ? "A late generated destination conflict appeared." : null,
    async (sample) => { conflict = true; return crop(sample); });
  ok(!result.ok);
  ok(result.problems.some(({ path, message }) => path === "Tiles/late-conflict.tst" && message === "A late generated destination conflict appeared."));
  deepEqual(inventory.files.get(curationPathKey(palette))?.bytes, authored[palette]);
  deepEqual(inventory.files.get(curationPathKey(tile))?.bytes, authored[tile]);
});
