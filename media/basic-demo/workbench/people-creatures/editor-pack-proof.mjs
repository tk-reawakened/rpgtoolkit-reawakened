/**
 * Editor-side proof for the staged runtime family pack: open its animation and character files through the real
 * editor document codecs and report the editable fields. Game-side proof is pack-boot.mjs.
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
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
const report = { pack, animations: [], characters: [], failures: [] };
async function openAnimation(path, expected) {
  const result = await openAnimationDocument(host.fs, createDocumentIdentity("memory-project", path));
  if (!result.ok) { report.failures.push(`${path}: ${JSON.stringify(result.error ?? result)}`); return; }
  const s = result.document.getSnapshot();
  const entry = { path, kind: result.document.kind, width: s.width, height: s.height, frames: s.frames.length, delay: s.delay, readOnly: s.readOnly?.code ?? null };
  if (s.width !== expected.width || s.height !== expected.height || s.frames.length !== expected.frames) report.failures.push(`${path}: unexpected ${JSON.stringify(entry)}`);
  report.animations.push(entry);
}
async function openCharacter(path) {
  const result = await openSpriteDocument("character", host.fs, createDocumentIdentity("memory-project", path));
  if (!result.ok) { report.failures.push(`${path}: ${JSON.stringify(result.error ?? result)}`); return; }
  const s = result.document.getSnapshot();
  const entry = { path, actorType: s.actorType, name: s.actorName, movement: s.movementAnimations.filter(Boolean).length, idle: s.idleAnimations.filter(Boolean).length, battle: s.battleAnimations.filter(Boolean).length };
  if (entry.movement !== 4 || entry.idle !== 4 || entry.battle !== 5) report.failures.push(`${path}: unexpected ${JSON.stringify(entry)}`);
  report.characters.push(entry);
}
await openAnimation("Misc/characters/townsperson-villager/walk-south.anm", { width: 32, height: 64, frames: 4 });
await openAnimation("Misc/characters/townsperson-courier/walk-north.anm", { width: 32, height: 64, frames: 4 });
await openAnimation("Misc/creatures/wisp/walk-east.anm", { width: 32, height: 64, frames: 4 });
await openAnimation("Misc/battle/townsperson-villager/rest.anm", { width: 64, height: 64, frames: 3 });
await openAnimation("Misc/battle/golem/fight.anm", { width: 64, height: 64, frames: 3 });
await openCharacter("Chrs/people/townsperson-villager.tem");
await openCharacter("Chrs/people/townsperson-courier.tem");
writeFileSync(`${out}/editor-pack-report.json`, JSON.stringify(report, null, 2) + "\n");
if (report.failures.length > 0) throw new Error(report.failures.join("; "));
console.log(JSON.stringify({ animations: report.animations.length, characters: report.characters.length, failures: 0 }, null, 2));
