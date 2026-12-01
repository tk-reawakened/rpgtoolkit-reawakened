import { deepEqual, equal, ok } from "node:assert/strict";
import test from "node:test";
import { checkDocuments } from "../src/check.ts";
import { checkProjectArtAssets } from "../src/project-art-assets.ts";

const tileset = `contract: tileset
version: 1.0.0-pre.2
name: Village
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
  - {tile: Tiles/grass.tkrtle}
sources:
  - id: sheet
    file: Bitmap/sheet.png
    grid: {width: 32, height: 32, marginX: 0, marginY: 0, gapX: 0, gapY: 0}
    transparent: {mode: alpha}
isoBlocks:
  - id: stone
    name: Stone
    heightPixels: 32
    faces:
      top: {source: sheet, cell: [1, 1]}
      left: {source: sheet, cell: [2, 0]}
      right: {source: sheet, cell: [0, 0]}
    collision: solid
outputBinding:
  target: Tiles/village.tst
  detail: 1
  slots:
    - {slot: 1, tile: Tiles/grass.tkrtle}
`;

const pack = `contract: asset-pack
version: 1.0.0-pre.1
name: Props
projection: 2d
grid: {tileWidth: 32, tileHeight: 32}
sources:
  - {id: sheet, file: Bitmap/props.png}
assets:
  - id: rock
    name: Rock
    kind: prop
    anchor: {x: 0, y: 0, snap: bottom-center}
    visuals: [{source: sheet, rect: [0, 0, 8, 8]}, {source: sheet, rect: [60, 0, 8, 8]}]
`;

const tile = `contract: tile
version: 1.0.0-pre.1
name: Grass
projection: 2d
role: floor
visual:
  transparent: {mode: alpha}
  sample: {file: Bitmap/tile.png, rect: [0, 0, 8, 8]}
`;

const inputs = [
  { path: "Tiles/village.tkrtst", text: tileset },
  { path: "Props/props.tkrpack", text: pack },
];

void test("a standalone tile's raster sample must exist and contain its rectangle", () => {
  const missing = checkProjectArtAssets([{ path: "Tiles/grass.tkrtle", text: tile }], () => null);
  deepEqual(missing.map((report) => [report.field, report.message]), [["visual.sample.file", "source image Bitmap/tile.png is missing or unreadable"]]);
  const outside = checkProjectArtAssets([{ path: "Tiles/grass.tkrtle", text: tile }], () => ({ width: 4, height: 4 }));
  deepEqual(outside.map((report) => report.field), ["visual.sample.rect"]);
  equal(outside[0]!.message.includes("[0, 0, 8, 8]"), true);
});

test("images big enough for every cell and crop produce no reports", () => {
  deepEqual(checkProjectArtAssets(inputs, () => ({ width: 96, height: 64 })), []);
});

test("a missing or unreadable source image is reported once per source", () => {
  const reports = checkProjectArtAssets(inputs, () => null);
  deepEqual(reports, [
    { class: "native-art", path: "Props/props.tkrpack", field: "sources[0].file", message: "source image Bitmap/props.png is missing or unreadable", line: null },
    { class: "native-art", path: "Tiles/village.tkrtst", field: "sources[0].file", message: "source image Bitmap/sheet.png is missing or unreadable", line: null },
  ]);
});

test("isometric block faces and pack crops outside the real image are reported by field", () => {
  const reports = checkProjectArtAssets(inputs, (file) => (file === "Bitmap/sheet.png" ? { width: 64, height: 64 } : { width: 64, height: 32 }));
  equal(reports.length, 2);
  deepEqual(reports.map((report) => [report.class, report.path, report.field, report.line]), [
    ["native-art", "Props/props.tkrpack", "assets[0].visuals[1].rect", null],
    ["native-art", "Tiles/village.tkrtst", "isoBlocks[0].faces.left.cell", null],
  ]);
  equal(reports[0]!.message.includes("[60, 0, 8, 8]"), true);
  equal(reports[1]!.message.includes("[2, 0]"), true);
});

test("a cell on a partial final cell is outside the image", () => {
  const reports = checkProjectArtAssets([inputs[0]!], () => ({ width: 80, height: 64 }));
  deepEqual(reports.map((report) => report.field), ["isoBlocks[0].faces.left.cell"]);
});

test("unreadable and non-art documents are left to the document checker", () => {
  const reports = checkProjectArtAssets(
    [
      { path: "Tiles/bad.tkrtst", text: "contract: tileset\n" },
      { path: "Tiles/gone.tkrtst", unreadable: "not UTF-8" },
      { path: "Notes/readme.md", text: tileset },
    ],
    () => null,
  );
  deepEqual(reports, []);
});

void test("artwork source payloads must exist and raster rectangles must fit their decoded image", () => {
  const payload = `.tkr-artwork-pixels/${"1".repeat(64)}.png`;
  const artwork = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [4, 4]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: bank, name: Bank}]
frames:
  - id: still
    name: Still
    durationMs: 200
    cels: [{layer: ink, png: ${payload}, offset: [0, 0]}]
    regions: [{region: bank, rect: [0, 0, 4, 4]}]
    recipe:
      inputs:
        - sample: {file: Bitmap/ref.png, rect: [0, 0, 4, 4]}
          offset: [0, 0]
        - sample: {file: Bitmap/ref.png, rect: [0, 0, 1, 1]}
          offset: [0, 0]
        - sample: {source: Art/source.tkrart, frame: still, region: bank}
          offset: [0, 0]
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const target = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [4, 4]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: bank, name: Bank}]
frames:
  - id: still
    name: Still
    durationMs: 200
    cels: []
    regions: [{region: bank, rect: [0, 0, 4, 4]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const inputs = [{ path: "Art/icon.tkrart", text: artwork }, { path: "Art/source.tkrart", text: target }];
  const lookedUp: string[] = [];
  const reports = checkProjectArtAssets(inputs, (file) => {
    lookedUp.push(file);
    if (file === payload) return null;
    return { width: 2, height: 2 };
  });
  ok(!lookedUp.includes("Art/source.tkrart"));
  ok(!checkDocuments(inputs).some((report) => report.class === "native-art" && report.path === "Art/icon.tkrart"));
  deepEqual(reports.map((report) => [report.field, report.message]), [
    ["frames[0].cels[0].png", `source image ${payload} is missing or unreadable`],
    ["frames[0].recipe.inputs[0].sample", "raster rectangle [0, 0, 4, 4] exceeds source image Bitmap/ref.png (2x2 pixels)"],
  ]);
});

void test("artwork raster inputs enforce each dimension independently of aggregate pixels", () => {
  const source = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: pixel, name: Pixel}]
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: []
    regions: [{region: pixel, rect: [0, 0, 1, 1]}]
    recipe:
      inputs:
        - sample: {file: Bitmap/large.png, rect: [0, 0, 1, 1]}
          offset: [0, 0]
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const reports = checkProjectArtAssets([{ path: "Art/large.tkrart", text: source }], () => ({ width: 8193, height: 1 }));
  deepEqual(reports.map((report) => [report.field, report.message]), [
    ["frames[0].recipe.inputs[0].sample", "raster input Bitmap/large.png exceeds 8,192 pixels on one dimension"],
  ]);
});

/** A dependency source with one empty frame: `canvas` is the unit under aggregate bound tests. */
function artworkDependency(canvas: string): string {
  return `contract: artwork-source
version: 1.0.0-pre.1
canvas: ${canvas}
layers: []
regions: [{id: r, name: Region}]
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: []
    regions: [{region: r, rect: [0, 0, 1, 1]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
}

void test("aggregate dependency bounds cover every root frame at once, not each frame's own closure", () => {
  const root = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: []
regions: []
frames:
  - id: first
    name: First
    durationMs: 100
    cels: []
    regions: []
    recipe:
      inputs:
        - sample: {source: Art/dep-a.tkrart, frame: still, region: r}
          offset: [0, 0]
    overrides: []
  - id: second
    name: Second
    durationMs: 100
    cels: []
    regions: []
    recipe:
      inputs:
        - sample: {source: Art/dep-b.tkrart, frame: still, region: r}
          offset: [0, 0]
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const reports = checkProjectArtAssets(
    [
      { path: "Art/root.tkrart", text: root },
      { path: "Art/dep-a.tkrart", text: artworkDependency("[4096, 2048]") },
      { path: "Art/dep-b.tkrart", text: artworkDependency("[4096, 2048]") },
    ],
    () => ({ width: 1, height: 1 }),
  );
  deepEqual(reports.map((report) => [report.path, report.field, report.message]), [
    ["Art/root.tkrart", "frames", "sum of frame canvases in the managed dependency closure exceeds 16,777,216 pixels"],
  ]);
});

void test("aggregate dependency totals count a shared frame and raster once across root frames", () => {
  const root = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: []
regions: []
frames:
  - id: first
    name: First
    durationMs: 100
    cels: []
    regions: []
    recipe:
      inputs:
        - sample: {source: Art/shared.tkrart, frame: still, region: r}
          offset: [0, 0]
        - sample: {file: Bitmap/plain.png, rect: [0, 0, 4096, 2049]}
          offset: [0, 0]
    overrides: []
  - id: second
    name: Second
    durationMs: 100
    cels: []
    regions: []
    recipe:
      inputs:
        - sample: {source: Art/shared.tkrart, frame: still, region: r}
          offset: [0, 0]
        - sample: {file: Bitmap/plain.png, rect: [0, 0, 4096, 2049]}
          offset: [0, 0]
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const reports = checkProjectArtAssets(
    [
      { path: "Art/shared.tkrart", text: artworkDependency("[4096, 2048]") },
      { path: "Art/root.tkrart", text: root },
    ],
    (file) => (file === "Bitmap/plain.png" ? { width: 4096, height: 2049 } : { width: 1, height: 1 }),
  );
  deepEqual(reports, []);
});

void test("over-limit closures are refused from preflight metadata before any member is verified", () => {
  let verified = 0;
  const verify = () => {
    verified += 1;
    return { width: 0, height: 0 };
  };
  const payloadFrames = Array.from({ length: 5 }, (_, index) => `  - id: frame-${index + 1}
    name: Frame ${index + 1}
    durationMs: 100
    cels: [{layer: ink, png: .tkr-artwork-pixels/${String(index + 1).repeat(64)}.png, offset: [0, 0]}]
    regions: [{region: pixel, rect: [0, 0, 1, 1]}]
    recipe: null
    overrides: []`).join("\n");
  const payloadSource = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: pixel, name: Pixel}]
frames:
${payloadFrames}
retired: {layers: [], frames: [], regions: []}
`;
  const rasterFrames = ["a", "b"].map((name, index) => `  - id: frame-${index + 1}
    name: Frame ${index + 1}
    durationMs: 100
    cels: []
    regions: []
    recipe:
      inputs:
        - sample: {file: Bitmap/${name}.png, rect: [0, 0, 4096, 2049]}
          offset: [0, 0]
    overrides: []`).join("\n");
  const rasterSource = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: []
regions: []
frames:
${rasterFrames}
retired: {layers: [], frames: [], regions: []}
`;
  const reports = checkProjectArtAssets(
    [
      { path: "Art/payloads.tkrart", text: payloadSource },
      { path: "Art/rasters.tkrart", text: rasterSource },
    ],
    (file) => file.startsWith(".tkr-artwork-pixels/")
      ? { width: 0, height: 0, encodedBytes: 120 * 1024 * 1024, verify }
      : { width: 4096, height: 2049, verify },
  );
  deepEqual(reports.map((report) => [report.path, report.field, report.message]), [
    ["Art/payloads.tkrart", "frames", "sum of unique managed PNG payloads in the dependency closure exceeds 512 MiB"],
    ["Art/rasters.tkrart", "frames", "sum of unique decoded raster inputs in the managed dependency closure exceeds 16,777,216 pixels"],
  ]);
  equal(verified, 0);
});

void test("an accepted closure is verified once per unique reference after its bounds pass", () => {
  let verified = 0;
  const payload = `.tkr-artwork-pixels/${"a".repeat(64)}.png`;
  const source = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: pixel, name: Pixel}]
frames:
  - id: first
    name: First
    durationMs: 100
    cels: [{layer: ink, png: ${payload}, offset: [0, 0]}]
    regions: [{region: pixel, rect: [0, 0, 1, 1]}]
    recipe: null
    overrides: [{png: ${payload}, offset: [0, 0]}]
retired: {layers: [], frames: [], regions: []}
`;
  const reports = checkProjectArtAssets([{ path: "Art/icon.tkrart", text: source }], () => ({
    width: 0,
    height: 0,
    encodedBytes: 64,
    verify: () => {
      verified += 1;
      return { width: 0, height: 0, issue: "payload failed its canonical check" };
    },
  }));
  deepEqual(reports.map((report) => [report.field, report.message]), [
    ["frames[0].cels[0].png", "payload failed its canonical check"],
    ["frames[0].overrides[0].png", "payload failed its canonical check"],
  ]);
  equal(verified, 1);
});

void test("a lookup issue such as a case-fold ambiguity is reported where the reference is authored", () => {
  const reports = checkProjectArtAssets(
    [{ path: "Tiles/grass.tkrtle", text: tile }],
    () => ({ width: 0, height: 0, issue: "project path Bitmap/tile.png is ambiguous: Bitmap/Tile.png, Bitmap/tile.png fold to the same name" }),
  );
  deepEqual(reports.map((report) => [report.path, report.field, report.message]), [
    ["Tiles/grass.tkrtle", "visual.sample.file", "project path Bitmap/tile.png is ambiguous: Bitmap/Tile.png, Bitmap/tile.png fold to the same name"],
  ]);
});
void test("aggregate closure bounds use sizes observed by the actual verification reads", () => {
  const rasterSource = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: []
regions: []
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: []
    regions: []
    recipe:
      inputs:
        - sample: {file: Bitmap/a.png, rect: [0, 0, 1, 1]}
          offset: [0, 0]
        - sample: {file: Bitmap/b.png, rect: [0, 0, 1, 1]}
          offset: [0, 0]
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
  const rasterReports = checkProjectArtAssets([{ path: "Art/rasters.tkrart", text: rasterSource }], (file) => ({
    width: 1,
    height: 1,
    verify: () => ({ width: 4096, height: 2049, encodedBytes: 1 }),
  }));
  deepEqual(rasterReports.map((report) => report.message), [
    "sum of unique decoded raster inputs in the managed dependency closure exceeds 16,777,216 pixels",
  ]);

  const payloadFrames = Array.from({ length: 5 }, (_, index) => `  - id: frame-${index + 1}
    name: Frame ${index + 1}
    durationMs: 100
    cels: [{layer: ink, png: .tkr-artwork-pixels/${String(index + 1).repeat(64)}.png, offset: [0, 0]}]
    regions: [{region: pixel, rect: [0, 0, 1, 1]}]
    recipe: null
    overrides: []`).join("\n");
  const payloadSource = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [1, 1]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: pixel, name: Pixel}]
frames:
${payloadFrames}
retired: {layers: [], frames: [], regions: []}
`;
  const payloadReports = checkProjectArtAssets([{ path: "Art/payloads.tkrart", text: payloadSource }], () => ({
    width: 1,
    height: 1,
    encodedBytes: 1,
    verify: () => ({ width: 1, height: 1, encodedBytes: 120 * 1024 * 1024 }),
  }));
  deepEqual(payloadReports.map((report) => report.message), [
    "sum of unique managed PNG payloads in the dependency closure exceeds 512 MiB",
  ]);
});
