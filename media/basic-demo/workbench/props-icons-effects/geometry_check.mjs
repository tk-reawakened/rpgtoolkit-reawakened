/** Representative geometry review: a real movement-phase step against supplied assets, including intentional no-solid cases. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGE_ROOT, assetKey, createAssetIndex, enqueueDirectionMove, hydrateBoard, hydrateSprites, runMovementPhase, writeBoard } from "@tk-reawakened/core";
import { readAssetPack } from "@tk-reawakened/native-data";
import { buildScene } from "../../../../packages/editor-model/dist/scene-build.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../../..");
const read = (p) => new Uint8Array(readFileSync(join(root, p)));
const unwrap = (r, key) => { if (!r.ok) throw new Error(r.problems?.map((p) => p.message).join("; ") ?? "failed"); return key ? r[key] : r.value ?? r; };
const PACKS = {
  "Bitmap/library/packs/epic-33-street-props.tkrpack": "archived-street-props",
  "Bitmap/library/packs/epic-33-lighting.tkrpack": "archived-lighting",
  "Bitmap/library/packs/epic-33-vehicles.tkrpack": "archived-vehicles",
};
const parsed = new Map();
for (const [path, id] of Object.entries(PACKS)) parsed.set(path, unwrap(readAssetPack(readFileSync(join(root, `content/library/${id}/files`, path), "utf8")), "assetPack"));
const cases = [
  ["solar-bench-front", "Bitmap/library/packs/epic-33-street-props.tkrpack", true],
  ["potion-vending-front", "Bitmap/library/packs/epic-33-street-props.tkrpack", true],
  ["rune-lamp-single", "Bitmap/library/packs/epic-33-lighting.tkrpack", true],
  ["wall-cyan-crystal", "Bitmap/library/packs/epic-33-lighting.tkrpack", false],
  ["mums-hatchback-south", "Bitmap/library/packs/epic-33-vehicles.tkrpack", true],
];
const results = [];
for (const [asset, packPath, expectBlocked] of cases) {
  const scene = {
    contract: "scene", version: "1.0.0-pre.2", projection: "2d", size: { width: 20, height: 15 },
    floors: [{ id: "ground", tiles: [[300, 1]] }], tilePalette: [{}, { legacy: "tiles/ground.tst1" }],
    placedPacks: [{ instanceId: "subject", pack: packPath, asset, floor: "ground", x: 300, y: 300 }],
  };
  const files = new Map();
  const built = await buildScene({ scenePath: "Boards/geometry.tkrscn", scene, resolvePack: async (path) => parsed.get(path) ?? null,
    readSource: async (path) => { for (const [candidate, id] of Object.entries(PACKS)) if (parsed.get(candidate).sources.some((s) => s.file === path)) return read(`content/library/${id}/files/${path}`); return null; },
    terrain: { tilesets: new Map(), loadTile: async () => null, resolveCrop: async () => null } });
  if (!built.ok) throw new Error(built.problems.map((p) => `${p.path}: ${p.message}`).join("; "));
  for (const output of built.outputs) files.set(output.path, output.bytes);
  const ground = new Uint8Array(6 + 32 * 32 * 3); ground[0] = 20; ground[2] = 1; ground[4] = 1; ground.fill(150, 6);
  files.set("Tiles/ground.tst", ground);
  files.set("Boards/geometry.brd", unwrap(writeBoard(built.board)));
  const byKey = new Map([...files].map(([path, bytes]) => [assetKey(path), bytes]));
  const hydrated = hydrateBoard(assetKey("Boards/geometry.brd"), byKey.get(assetKey("Boards/geometry.brd")), createAssetIndex([...files.keys()]), PACKAGE_ROOT, byKey);
  if (hydrated.value === undefined) throw new Error(hydrated.error?.message ?? hydrated.missing ?? "board did not hydrate");
  const board = hydrated.value.board;
  let x = 240;
  let blocked = false;
  for (let step = 0; step < 60; step += 1) {
    const sprites = hydrateSprites({ board, players: [{ id: "hero", kind: "player", source: "hero.tem", x, y: 300, layer: 1, controlled: true }] });
    enqueueDirectionMove(sprites, "hero", "E", 1);
    const events = runMovementPhase(sprites, board, step, { pixelMovement: 4 });
    if (events.some(({ type }) => type === "blocked")) { blocked = true; break; }
    const next = sprites.players[0]?.x ?? x;
    if (next <= x) break;
    x = next;
  }
  results.push({ asset, expectedBlocked: expectBlocked, blocked, x, solidVectors: board.vectors.filter((v) => v.type === 1).length, underVectors: board.vectors.filter((v) => v.type === 2).length });
}
const report = { schema: "tkr.geometry-review", version: 1, note: "Solid footprints are authored for ground-standing supplied assets; wall-mounted assets intentionally have none. No under/walk-behind vectors are authored for these supplied assets; that is an explicit limitation for reviewer decision, not silently added.", results };
writeFileSync(join(root, "content/library/geometry-review.json"), JSON.stringify(report, null, 2) + "\n");
for (const row of results) console.log(`${row.asset}: blocked=${row.blocked} expected=${row.expectedBlocked} x=${row.x} solid=${row.solidVectors} under=${row.underVectors}`);
const ok = results.every((row) => row.blocked === row.expectedBlocked);
console.log(ok ? "GEOMETRY OK" : "GEOMETRY FAIL");
if (!ok) process.exitCode = 1;
