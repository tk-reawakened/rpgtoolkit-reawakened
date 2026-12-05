/**
 * Editor-side proof for the staged runtime family pack: open its animation and character files through the real
 * editor document codecs and report the editable fields. Game-side proof is pack-boot.mjs.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  createDocumentIdentity, openAnimationDocument, openSpriteDocument,
} from "../../../../packages/editor-model/src/index.ts";
import { createMemoryPlatformServices } from "../../../../packages/platform-services/src/testing.ts";

const pack = process.argv[2] ?? "/tmp/tkr-people-creatures-pack";
const out = "media/basic-demo/workbench/people-creatures/proof/editor";
mkdirSync(out, { recursive: true });
const files = {};
function walk(dir) { for (const name of readdirSync(dir)) { const p = join(dir, name); if (statSync(p).isDirectory()) walk(p); else files[relative(pack, p).replaceAll("\\", "/")] = new Uint8Array(readFileSync(p)); } }
walk(pack);
const host = createMemoryPlatformServices({ files });
const report = { pack, animations: [], characters: [], maps: [], failures: [] };
async function openAnimation(path, expected) {
  const result = await openAnimationDocument(host.fs, createDocumentIdentity("memory-project", path));
  if (!result.ok) { report.failures.push(`${path}: ${JSON.stringify(result.error ?? result)}`); return; }
  const s = result.document.getSnapshot();
  const entry = { path, kind: result.document.kind, width: s.width, height: s.height, frames: s.frames.length, delay: s.delay, readOnly: s.readOnly?.code ?? null, resolvedFrames: 0 };
  if (s.width !== expected.width || s.height !== expected.height || s.frames.length !== expected.frames) report.failures.push(`${path}: unexpected ${JSON.stringify(entry)}`);
  for (const frame of s.frames) { if (frame.image !== "" && existsSync(join(pack, "Bitmap", frame.image))) entry.resolvedFrames += 1; else report.failures.push(`${path}: frame image missing ${frame.image}`); }
  report.animations.push(entry);
}
async function openCharacter(path) {
  const result = await openSpriteDocument("character", host.fs, createDocumentIdentity("memory-project", path));
  if (!result.ok) { report.failures.push(`${path}: ${JSON.stringify(result.error ?? result)}`); return; }
  const s = result.document.getSnapshot();
  const entry = { path, actorType: s.actorType, name: s.actorName, movement: s.movementAnimations.filter(Boolean).length, idle: s.idleAnimations.filter(Boolean).length, battle: s.battleAnimations.filter(Boolean).length, resolvedRefs: 0 };
  if (entry.movement !== 4 || entry.idle !== 4 || entry.battle !== 5) report.failures.push(`${path}: unexpected ${JSON.stringify(entry)}`);
  for (const ref of [...s.movementAnimations, ...s.idleAnimations, ...s.battleAnimations].filter(Boolean)) { if (existsSync(join(pack, "Misc", ref))) entry.resolvedRefs += 1; else report.failures.push(`${path}: unresolved ${ref}`); }
  report.characters.push(entry);
}
await openAnimation("Misc/characters/townsperson-villager/walk-south.anm", { width: 32, height: 64, frames: 4 });
await openAnimation("Misc/characters/townsperson-courier/walk-north.anm", { width: 32, height: 64, frames: 4 });
await openAnimation("Misc/creatures/wisp/walk-east.anm", { width: 32, height: 64, frames: 4 });
await openAnimation("Misc/battle/townsperson-villager/rest.anm", { width: 64, height: 64, frames: 3 });
await openAnimation("Misc/battle/golem/fight.anm", { width: 64, height: 64, frames: 3 });
await openCharacter("Chrs/people/townsperson-villager.tem");
await openCharacter("Chrs/people/townsperson-courier.tem");
function findMaps(dir) {
  const found = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) found.push(...findMaps(p));
    else if (name === "atlas.json") found.push(p);
  }
  return found;
}
for (const path of findMaps(pack)) {
  const map = JSON.parse(readFileSync(path, "utf8"));
  let resolved = 0;
  for (const frame of Object.values(map.frames)) { if (existsSync(join(pack, "Bitmap", frame.image))) resolved += 1; else report.failures.push(`${path}: unresolved ${frame.image}`); }
  if (!existsSync(join(pack, map.image))) report.failures.push(`${path}: unresolved atlas image ${map.image}`);
  report.maps.push({ path: relative(pack, path), frames: Object.keys(map.frames).length, resolved, image: map.image });
}
writeFileSync(`${out}/editor-pack-report.json`, JSON.stringify(report, null, 2) + "\n");
if (report.failures.length > 0) throw new Error(report.failures.join("; "));
console.log(JSON.stringify({ animations: report.animations.length, characters: report.characters.length, failures: 0 }, null, 2));
