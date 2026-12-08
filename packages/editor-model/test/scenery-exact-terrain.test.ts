import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { BinaryReader, expandTileToRgba, readBoard, readTileset } from "@tk-reawakened/core";
import { writeScene } from "@tk-reawakened/native-data";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { compileSceneProject } from "../src/terrain-scene-project.ts";

// The released scenery packs build through the real scene compiler in exact mode, and every
// emitted 32x32 tile must equal the one the independent source painter (seam-check.py) drew
// for that neighbourhood: workbench/scenery/proof/exact-witness.json records its SHA-256.
const REPO = new URL("../../../", import.meta.url).pathname;
const WITNESS = JSON.parse(readFileSync(join(REPO, "media/basic-demo/workbench/scenery/proof/exact-witness.json"), "utf8")) as {
  readonly terrains: Readonly<Record<string, { readonly tileset: string; readonly tileSha256ByMask: Readonly<Record<string, string>> }>>;
};

// bit order of the tileset spec's built-in matcher: n e s w nw ne se sw
const OFFSETS: readonly (readonly [number, number])[] = [[0, -1], [1, 0], [0, 1], [-1, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]];
const PACKS = [
  { pack: "terrain-outdoor", base: "Tiles/library/scenery/terrain-outdoor/grass-5.tkrtle", terrains: ["dirt-on-grass", "water-on-grass", "road-on-paving", "paving-on-grass"] },
  { pack: "terrain-cave", base: "Tiles/library/scenery/terrain-cave/cave-wall-2.tkrtle", terrains: ["floor-in-cave-wall"] },
] as const;

function packFiles(pack: string): Map<string, Uint8Array> {
  const root = join(REPO, "content/library", pack, "files");
  const files = new Map<string, Uint8Array>();
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else files.set(path.slice(root.length + 1).split("\\").join("/"), new Uint8Array(readFileSync(path)));
    }
  };
  walk(root);
  return files;
}

/** One board holding every non-fill situation, 4 cells apart so no two neighbourhoods touch. */
function witnessBoard(tileset: string, terrain: string, base: string): { text: string; centres: Map<number, number> } {
  const pitch = 4, columns = 16, width = columns * pitch, height = columns * pitch;
  const inside = new Set<number>();
  const centres = new Map<number, number>();
  for (let mask = 0; mask < 255; mask += 1) {
    const cx = (mask % columns) * pitch + 1, cy = Math.floor(mask / columns) * pitch + 1;
    inside.add(cy * width + cx);
    centres.set(mask, cy * width + cx);
    OFFSETS.forEach(([dx, dy], bit) => { if ((mask >> bit) & 1) inside.add((cy + dy) * width + cx + dx); });
  }
  const spans: [number, number, number][] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (!inside.has(y * width + x)) continue;
      let end = x;
      while (end + 1 < width && inside.has(y * width + end + 1)) end += 1;
      spans.push([x, y, end - x + 1]);
      x = end;
    }
  }
  const written = writeScene({
    contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width, height },
    floors: [{ id: "ground", tiles: [[width * height, 1]] }],
    tilePalette: [{}, { tile: base }],
    terrainRegions: [{ id: "witness", floor: "ground", terrain: { tileset, terrain }, coverage: { shape: "tile-grid", spans } }],
  });
  ok(written.ok, written.ok ? "" : JSON.stringify(written));
  return { text: written.text, centres };
}

for (const { pack, base, terrains } of PACKS) {
  const files = packFiles(pack);
  for (const terrain of terrains) {
    test(`${terrain}-exact: every compiled situation tile equals the independent source painter's tile`, async () => {
      const record = WITNESS.terrains[`${terrain}-exact`];
      ok(record, "the witness records this terrain");
      equal(Object.keys(record.tileSha256ByMask).length, 255);
      const { text, centres } = witnessBoard(record.tileset, `${terrain}-exact`, base);
      const project = new Map(files);
      project.set("Boards/witness.tkrscn", new TextEncoder().encode(text));
      const { fs } = createMemoryPlatformServices({ files: Object.fromEntries(project) });
      const built = await compileSceneProject({ projectId: "exact-witness", signal: new AbortController().signal, checkInputState: null, fs, scenePath: "Boards/witness.tkrscn" });
      ok(built.ok, built.ok ? "" : JSON.stringify(built.problems));
      const outputs = new Map(built.built.outputs.map((output) => [output.path, output.bytes] as const));
      const boardBytes = outputs.get("Boards/witness.brd");
      ok(boardBytes, "the board is emitted");
      const board = readBoard(new BinaryReader(boardBytes, "Boards/witness.brd"));
      ok(board.ok, board.ok ? "" : JSON.stringify(board.error));
      const target = record.tileset.replace(/\.tkrtst$/, ".tst");
      const tilesetBytes = outputs.get(target);
      ok(tilesetBytes, `${target} is emitted`);
      const emitted = readTileset(tilesetBytes);
      ok(emitted.ok, emitted.ok ? "" : JSON.stringify(emitted.error));
      const prefix = target.replace(/^Tiles\//, "");
      const mismatches: string[] = [];
      for (const [mask, cell] of centres) {
        const reference = board.value.lut[board.value.tileMatrix[cell]!] ?? "";
        const slot = Number(reference.replaceAll("\\", "/").slice(prefix.length));
        if (!reference.replaceAll("\\", "/").startsWith(prefix) || !Number.isInteger(slot)) { mismatches.push(`mask ${mask}: unexpected ${reference}`); continue; }
        const rgba = expandTileToRgba(emitted.value, slot - 1);
        ok(rgba.ok, rgba.ok ? "" : JSON.stringify(rgba.error));
        const rgb = new Uint8Array(32 * 32 * 3); // the emitted tile is column-major
        for (let x = 0; x < 32; x += 1) for (let y = 0; y < 32; y += 1) {
          const from = (x * 32 + y) * 4, to = (y * 32 + x) * 3;
          equal(rgba.value[from + 3], 255);
          rgb.set(rgba.value.subarray(from, from + 3), to);
        }
        if (createHash("sha256").update(rgb).digest("hex") !== record.tileSha256ByMask[String(mask)]) mismatches.push(`mask ${mask} slot ${slot}`);
      }
      deepEqual(mismatches, []);
    });
  }
}
