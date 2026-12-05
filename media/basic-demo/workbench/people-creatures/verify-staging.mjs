/** Exact source-vs-staged check: frame order, delay and pixels for walks, idles and battle clips. */
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BinaryReader, readAnimation } from "../../../../packages/core/src/index.ts";

const pack = process.argv[2] ?? "/tmp/tkr-people-creatures-pack";
const proof = "media/basic-demo/workbench/people-creatures/proof";
const out = "media/basic-demo/workbench/people-creatures/proof/staging";
mkdirSync(out, { recursive: true });
const roles = [["villager","townsperson-villager","characters"],["courier","townsperson-courier","characters"],["beetle","beetle","creatures"],["wolf","wolf","creatures"],["wisp","wisp","creatures"],["golem","golem","creatures"]];
const dirs = ["south","east","west","north"]; const stances = ["rest","fight","defend","special","die"];
const report = { pack, walks: [], idles: [], battles: [], failures: [] };
const pngBytes = (path) => readFileSync(path);
const stagedImage = (image) => join(pack, image.startsWith("Bitmap/") ? "" : "Bitmap", image);
const same = (a, b) => pngBytes(a).equals(pngBytes(b));
for (const [id, family, folder] of roles) {
  const source = join(proof, `candidate-${id}`);
  for (const dir of dirs) {
    const src = readAnimation(new BinaryReader(readFileSync(join(source, `candidate-walk-${dir}.anm`)), `src-${id}-${dir}`));
    const staged = readAnimation(new BinaryReader(readFileSync(join(pack, `Misc/${folder}/${family}/walk-${dir}.anm`)), `stg-${id}-${dir}`));
    if (!src.ok || !staged.ok) { report.failures.push(`${id}/${dir}: unreadable`); continue; }
    if (src.value.frames.length !== staged.value.frames.length || src.value.delay !== staged.value.delay) report.failures.push(`${id}/${dir}: count/delay`);
    for (const [index, frame] of src.value.frames.entries()) {
      if (!same(join(source, frame.image), stagedImage(staged.value.frames[index].image))) { report.failures.push(`${id}/${dir}: frame ${index + 1} pixels`); break; }
    }
    report.walks.push({ role: id, dir, frames: staged.value.frames.length, delay: staged.value.delay });
  }
  for (const dir of dirs) {
    const idleSourcePath = join(source, `candidate-idle-${dir}.anm`);
    const staged = readAnimation(new BinaryReader(readFileSync(join(pack, `Misc/${folder}/${family}/idle-${dir}.anm`)), `stg-idle-${id}-${dir}`));
    if (!staged.ok) { report.failures.push(`${id}/idle-${dir}: unreadable`); continue; }
    let sourceImages;
    if (readFileSync) { try { sourceImages = readAnimation(new BinaryReader(readFileSync(idleSourcePath), "idle")).value.frames.map((f) => join(source, f.image)); } catch { sourceImages = null; } }
    const stagedImages = staged.value.frames.map((f) => stagedImage(f.image));
    const standing = id === "wisp" ? `wisp-hover-${dir}-a-32x64.png` : dir === "south" ? (id === "beetle" ? `${id}-walk-south-a-32x64.png` : `${id}-front-32x64.png`) : `${id}-${dir}-32x64.png`;
    const expected = sourceImages ?? [join(source, standing)];
    if (stagedImages.length !== expected.length) report.failures.push(`${id}/idle-${dir}: count ${stagedImages.length} vs ${expected.length}`);
    else for (let i = 0; i < expected.length; i += 1) if (!same(expected[i], stagedImages[i])) { report.failures.push(`${id}/idle-${dir}: pixel ${i + 1}`); break; }
    const expectedDelay = sourceImages ? readFileSync(idleSourcePath) && readAnimation(new BinaryReader(readFileSync(idleSourcePath), "idle")).value.delay : 0.15;
    if (staged.value.delay !== expectedDelay) report.failures.push(`${id}/idle-${dir}: delay ${staged.value.delay} vs ${expectedDelay}`);
    report.idles.push({ role: id, dir, frames: stagedImages.length, delay: staged.value.delay, source: sourceImages ? "idle-anm" : "standing" });
  }
  for (const stance of stances) {
    const src = readAnimation(new BinaryReader(readFileSync(join(source, `candidate-battle-${stance}.anm`)), `src-battle`));
    const staged = readAnimation(new BinaryReader(readFileSync(join(pack, `Misc/battle/${family}/${stance}.anm`)), `stg-battle`));
    if (!src.ok || !staged.ok) { report.failures.push(`${id}/${stance}: unreadable`); continue; }
    const sourcePng = join(source, src.value.frames[0].image);
    for (const frame of staged.value.frames) if (!same(sourcePng, stagedImage(frame.image))) { report.failures.push(`${id}/${stance}: battle pixel`); break; }
    if (staged.value.frames.length !== 3) report.failures.push(`${id}/${stance}: expected 3 held frames, got ${staged.value.frames.length}`);
    if (staged.value.delay !== src.value.delay) report.failures.push(`${id}/${stance}: battle delay ${staged.value.delay} vs ${src.value.delay}`);
    report.battles.push({ role: id, stance, frames: staged.value.frames.length, delay: staged.value.delay, sourceFrames: src.value.frames.length });
  }
}
writeFileSync(`${out}/staging-verify.json`, JSON.stringify(report, null, 2) + "\n");
if (report.failures.length > 0) throw new Error(report.failures.join("; "));
console.log(JSON.stringify({ walks: report.walks.length, idles: report.idles.length, battles: report.battles.length, failures: 0 }, null, 2));
