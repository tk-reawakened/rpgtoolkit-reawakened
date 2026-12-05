import { createEmptyBoard, newProjectMainFile, tilesetDetail, writeAnimation, writeBoard, writeMainFile, writeSingleTile, writeTileset, type TilesetTile } from "@tk-reawakened/core";
import { encodeScenePng } from "@tk-reawakened/editor-model";
import { createHash } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";

export const CURATION_A = "Tiles/curation-a.tst";
export const CURATION_B = "Tiles/curation-b.tst";
export const CURATION_ISO = "Tiles/curation-target.iso";
export const CURATION_SQUARE_16 = "Tiles/curation-square-16.tst";
export const CURATION_SQUARE_32 = "Tiles/curation-square-32.tst";
export const CURATION_GPH_16 = "Tiles/import-16-a.gph";
export const CURATION_GPH_16_B = "Tiles/import-16-b.gph";
export const CURATION_GPH_32 = "Tiles/import-32.gph";
export const CURATION_REFERENCE_BOARD = "Boards/curation-reference.brd";
export const CURATION_DEDUPE = "Tiles/curation-dedupe.tst";
export const CURATION_DEDUPE_BOARD = "Boards/curation-dedupe-reference.brd";
export const CURATION_NATIVE_SCENE = "Boards/curation-native.tkrscn";
export const CURATION_NATIVE_ANIMATED = "Tiles/curation-animated.tkrtst";
export const CURATION_NATIVE_TARGET = "Tiles/curation-native-target.tkrtst";
export const CURATION_NATIVE_TILE = "Tiles/curation-native-tile.tkrtle";
export const CURATION_NATIVE_ANIMATION = "Tiles/curation-animation.tkrtle";
export const CURATION_NATIVE_COPY = "Tiles/curation-animation-copy.tkrtle";
export const CURATION_NATIVE_DUPLICATE = "Tiles/curation-animation-duplicate.tkrtle";
export const CURATION_NATIVE_OUTPUT = "Tiles/curation-native-output.tst";
export const CURATION_NATIVE_BRUSH = "Tiles/curation-native-brush.tkrtst";
export const CURATION_NATIVE_BRUSH_OUTPUT = "Tiles/curation-native-brush-output.tst";
export const CURATION_NATIVE_BRUSH_LEFT = "Tiles/curation-brush-left.tkrtle";
export const CURATION_NATIVE_BRUSH_RIGHT = "Tiles/curation-brush-right.tkrtle";

export interface CurationFixtureFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

/** Managed artwork requires RGBA PNG, even when a palette would be smaller. */
function managedRgbaPng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const chunk = (type: string, data: Uint8Array): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) rows.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0)),
  ]));
}


function rgbTile(color: readonly [number, number, number], size = 32, marker = -1): TilesetTile {
  const pixels = new Uint8Array(size * size * 3);
  for (let x = 0; x < size; x += 1) for (let y = 0; y < size; y += 1) {
    const offset = (x * size + y) * 3;
    pixels[offset] = color[0]; pixels[offset + 1] = color[1]; pixels[offset + 2] = color[2];
  }
  if (marker >= 0) {
    const offset = (1 * size + 2) * 3;
    pixels[offset] = marker; pixels[offset + 1] = marker + 1; pixels[offset + 2] = marker + 2;
  }
  return { pixels };
}

function saveSet(path: string, version: 20 | 30, code: number, tiles: readonly TilesetTile[], residue = new Uint8Array()): CurationFixtureFile {
  const result = writeTileset({ version, detail: tilesetDetail(code)!, tiles, residue });
  if (!result.ok) throw new Error(`Cannot create curation fixture ${path}: ${result.error.message}`);
  return { path, bytes: result.value };
}

function gph(path: string, size: 16 | 32, color: readonly [number, number, number]): CurationFixtureFile {
  const detailCode = size === 16 ? 2 : 1;
  const pixels = new Array<number>(size * size).fill(color[0] + (color[1] << 8) + (color[2] << 16));
  return { path, bytes: new TextEncoder().encode(writeSingleTile({ magic: "RPGTLKIT TILE", major: 2, minor: 0, detail: detailCode, compression: 1, width: size, height: size, pixels })) };
}

/** Minimal authored assets with distinct colors, exact duplicates, residue and a boundary board reference. */
export function curationFixtureFiles(): readonly CurationFixtureFile[] {
  const red = rgbTile([211, 37, 51], 32, 177);
  const blue = rgbTile([23, 71, 199]);
  const green = rgbTile([31, 177, 83]);
  const square16 = rgbTile([17, 33, 65], 16, 0);
  const square32 = rgbTile([211, 19, 97], 32, 0);
  const board = writeBoard({
    ...createEmptyBoard(),
    sizeX: 2, sizeY: 2, sizeL: 1, layerTitles: ["", ""],
    lut: ["", "curation-a.tst2", "curation-a.tst3"], tileMatrix: [1, 2, 0, 0],
    tileRuns: [{ lutIndex: 1, count: 1, marker: false }, { lutIndex: 2, count: 1, marker: false }, { lutIndex: 0, count: 2, marker: true }],
  });
  const dedupeBoard = writeBoard({
    ...createEmptyBoard(),
    sizeX: 1, sizeY: 1, sizeL: 1, layerTitles: ["", ""],
    lut: ["", "curation-dedupe.tst3"], tileMatrix: [1],
    tileRuns: [{ lutIndex: 1, count: 1, marker: false }],
  });
  if (!board.ok) throw new Error(`Cannot create curation reference board: ${board.error.message}`);
  if (!dedupeBoard.ok) throw new Error(`Cannot create dedupe reference board: ${dedupeBoard.error.message}`);
  return [
    saveSet(CURATION_A, 20, 1, [red, blue, blue], new Uint8Array([0x43, 0x55, 0x52])),
    saveSet(CURATION_B, 20, 1, [green, rgbTile([233, 191, 29])], new Uint8Array([0x44, 0x4f, 0x4e])),
    saveSet(CURATION_ISO, 30, 150, [rgbTile([0, 1, 2])]),
    saveSet(CURATION_SQUARE_16, 20, 2, [square16]),
    saveSet(CURATION_SQUARE_32, 20, 1, [square32]),
    gph(CURATION_GPH_16, 16, [87, 143, 219]),
    gph(CURATION_GPH_16_B, 16, [147, 53, 229]),
    gph(CURATION_GPH_32, 32, [191, 73, 151]),
    saveSet(CURATION_DEDUPE, 20, 1, [red, blue, blue], new Uint8Array([0x44, 0x45, 0x44])),
    { path: CURATION_DEDUPE_BOARD, bytes: dedupeBoard.value },
    { path: CURATION_REFERENCE_BOARD, bytes: board.value },
  ];
}
/** Separate native project assets for the actual scene-editor receiving route. */
export function nativeCurationFixtureFiles(): { readonly ordinary: readonly CurationFixtureFile[]; readonly managed: readonly CurationFixtureFile[] } {
  const main = writeMainFile({ ...newProjectMainFile(), projectPath: "", gameTitle: "Native curation proof" });
  if (!main.ok) throw new Error(main.error.message);
  const rgba = new Uint8Array(96 * 32 * 4);
  for (let y = 0; y < 32; y += 1) for (let x = 0; x < 96; x += 1) {
    const color: readonly [number, number, number, number] = x < 32 ? [207, 31, 47, 255] : x < 64 ? [23, 151, 71, 255] : [31, 63, 215, 255];
    rgba.set(color, (y * 96 + x) * 4);
  }
  const sheet = encodeScenePng({ w: 96, h: 32, rgba });
  const managedSheet = managedRgbaPng(96, 32, rgba);
  const pixelPath = `.tkr-artwork-pixels/${createHash("sha256").update(managedSheet).digest("hex")}.png`;
  const brushSourcePath = "Art/curation-brush.tkrart";
  const brushSource = new TextEncoder().encode(JSON.stringify({
    contract: "artwork-source", version: "1.0.0-pre.1", canvas: [96, 32],
    layers: [{ id: "ink", name: "Ink", visible: true, opacity: 255 }],
    regions: [{ id: "left", name: "Left" }, { id: "right", name: "Right" }],
    frames: [{ id: "still", name: "Still", durationMs: 100, cels: [{ layer: "ink", png: pixelPath, offset: [0, 0] }], regions: [{ region: "left", rect: [0, 0, 32, 32] }, { region: "right", rect: [64, 0, 32, 32] }], recipe: null, overrides: [] }],
    retired: { layers: [], frames: [], regions: [] },
  }));
  const tile = (name: string, rect: readonly [number, number, number, number]): Uint8Array => new TextEncoder().encode(`contract: tile
version: 1.0.0-pre.1
name: ${name}
projection: 2d
role: floor
visual:
  transparent: {mode: alpha}
  sample: {file: Art/curation-sheet.png, rect: [${rect.join(", ")}]}
pluginData:
  com.example.tile:
    version: 1.0.0
    data: {proof: exact-bytes}
`);
  const animated = new TextEncoder().encode(`contract: tile
version: 1.0.0-pre.1
name: Animated-only candidate
projection: 2d
role: floor
visual:
  transparent: {mode: alpha}
  cels:
    - id: second
      sample: {file: Art/curation-sheet.png, rect: [32, 0, 32, 32]}
    - id: unused
      sample: {file: Art/curation-sheet.png, rect: [64, 0, 32, 32]}
    - id: first
      sample: {file: Art/curation-sheet.png, rect: [0, 0, 32, 32]}
  timeline:
    frames: [{cel: first, ms: 200}, {cel: second, ms: 200}, {cel: first, ms: 200}]
pluginData:
  com.example.tile:
    version: 1.0.0
    data: {proof: animated-exact-bytes}
`);
  const nativeSet = (name: string, output: string, members: readonly string[], slots: readonly { readonly slot: number; readonly tile: string; readonly cel?: string }[]): Uint8Array =>
    new TextEncoder().encode(`contract: tileset
version: 1.0.0-pre.2
name: ${name}
expects: {projection: 2d, cellSize: [32, 32]}
tiles:
${members.map((member) => `  - {tile: ${member}}`).join("\n")}
terrains:
  - id: proof
    name: Proof
    resolver: {provider: builtin, id: neighbour-match, version: 1.0.0}
    neighbours: cardinal-4
    coverage: partial
    sync: independent
    rules: [{id: any, when: {}, use: {tile: ${members[0]}}}]
outputBinding:
  target: ${output}
  detail: 1
  slots:
${slots.map((slot) => `    - ${JSON.stringify(slot)}`).join("\n")}
`);
  const brushTile = (name: string, region: "left" | "right"): Uint8Array => new TextEncoder().encode(`contract: tile
version: 1.0.0-pre.1
name: ${name}
projection: 2d
role: floor
visual:
  transparent: {mode: alpha}
  sample: {source: ${brushSourcePath}, frame: still, region: ${region}}
`);
  const scene = new TextEncoder().encode(`contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: 3, height: 1}
floors: [{id: ground, tiles: [[1, 1], [1, 2], [1, 1]]}]
tilePalette: [{}, {tile: ${CURATION_NATIVE_TILE}}, {tile: ${CURATION_NATIVE_ANIMATION}}]
start: {x: 16, y: 31, floor: ground}
`);
  return { ordinary: [
    { path: "Main/curation-native.gam", bytes: main.value },
    { path: "Art/curation-sheet.png", bytes: sheet },
    { path: CURATION_NATIVE_ANIMATION, bytes: animated },
    { path: CURATION_NATIVE_TILE, bytes: tile("Native scene tile", [0, 0, 32, 32]) },
    { path: CURATION_NATIVE_ANIMATED, bytes: nativeSet("Animated only", "Tiles/curation-animated-output.tst", [CURATION_NATIVE_ANIMATION], [
      { slot: 1, tile: CURATION_NATIVE_ANIMATION, cel: "second" },
      { slot: 2, tile: CURATION_NATIVE_ANIMATION, cel: "unused" },
      { slot: 3, tile: CURATION_NATIVE_ANIMATION, cel: "first" },
    ]) },
    { path: CURATION_NATIVE_TARGET, bytes: nativeSet("Native target", CURATION_NATIVE_OUTPUT, [CURATION_NATIVE_TILE], [{ slot: 1, tile: CURATION_NATIVE_TILE }]) },
    { path: CURATION_NATIVE_SCENE, bytes: scene },
  ], managed: [
    { path: pixelPath, bytes: managedSheet },
    { path: brushSourcePath, bytes: brushSource },
    { path: CURATION_NATIVE_BRUSH_LEFT, bytes: brushTile("Brush left", "left") },
    { path: CURATION_NATIVE_BRUSH_RIGHT, bytes: brushTile("Brush right", "right") },
    { path: CURATION_NATIVE_BRUSH, bytes: nativeSet("Saved brush", CURATION_NATIVE_BRUSH_OUTPUT, [CURATION_NATIVE_BRUSH_LEFT, CURATION_NATIVE_BRUSH_RIGHT], [
      { slot: 1, tile: CURATION_NATIVE_BRUSH_LEFT }, { slot: 2, tile: CURATION_NATIVE_BRUSH_RIGHT },
    ]) },
  ] };
}
