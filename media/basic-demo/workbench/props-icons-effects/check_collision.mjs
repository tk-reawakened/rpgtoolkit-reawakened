/** Prove a supplied prop now blocks a movement-phase step, without changing its art. */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE_ROOT, assetKey, createAssetIndex, createEmptyCharacter, createEmptyMainFile, enqueueDirectionMove, hydrateBoard, hydrateSprites, runMovementPhase, writeBoard, writeCharacter, writeMainFile } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";
import { buildScene } from "../../../../packages/editor-model/dist/scene-build.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const read = (path) => new Uint8Array(readFileSync(join(root, path)));
const unwrap = (r, key) => { if (!r.ok) throw new Error(r.problems?.map((p) => p.message).join("; ") ?? "failed"); return key ? r[key] : r.value ?? r; };
const packPath = "Bitmap/library/packs/epic-33-street-props.tkrpack";
const pack = unwrap(readAssetPack(readFileSync(join(root, "content/library/archived-street-props/files", packPath), "utf8")), "assetPack");
const scene = {
  contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 20, height: 15 },
  floors: [{ id: "ground", tiles: [[300, 1]] }], tilePalette: [{}, { legacy: "tiles/ground.tst1" }],
  placedPacks: [{ instanceId: "bench", pack: packPath, asset: "solar-bench-front", floor: "ground", x: 200, y: 200 }],
};
const files = new Map();
const built = await buildScene({
  scenePath: "Boards/collision.tkrscn", scene,
  resolvePack: async () => pack,
  readSource: async (path) => read(`content/library/archived-street-props/files/${path}`),
  terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null },
});
if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
for (const output of built.outputs) files.set(output.path, output.bytes);
const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(150, 6);
files.set("Tiles/ground.tst", ground);
files.set("Boards/collision.brd", unwrap(writeBoard(built.board)));
const byKey = new Map([...files].map(([path, bytes]) => [assetKey(path), bytes]));
const hydrated = hydrateBoard(assetKey("Boards/collision.brd"), byKey.get(assetKey("Boards/collision.brd")), createAssetIndex([...files.keys()]), PACKAGE_ROOT, byKey);
if (hydrated.value === undefined) throw new Error(hydrated.error?.message ?? hydrated.missing ?? "board did not hydrate");
const board = hydrated.value.board;
const sprites = hydrateSprites({ board, players: [{ id: "hero", kind: "player", source: "hero.tem", x: 160, y: 200, layer: 1, controlled: true }] });
enqueueDirectionMove(sprites, "hero", "E", 1);
const events = runMovementPhase(sprites, board, 0, { pixelMovement: 4 });
const blocked = events.some(({ type }) => type === "blocked");
console.log(JSON.stringify({ vectors: board.vectors.length, blocked, x: sprites.players[0]?.x }));
if (!blocked) process.exitCode = 1;
