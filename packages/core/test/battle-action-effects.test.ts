// Visible stock-battle action effects (docs/spec/engine/battle.md#optional-action-effect-presentation).
// A real authored non-demo battle boots the stock package, the legal menus choose an enemy attack, a
// party heal and a party support item, and the composed frame shows the released clip over its target.
import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { awaitMenu, bootUiRig, encodePng, pinnedCount, ui, type UiRig } from "./battle-ui-rig.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const release = join(repoRoot, "content", "library", "combat-effects", "files");
const CLIPS = ["rune-seal", "sunburst-heal", "arcane-ward"] as const;
const shots = join(repoRoot, "media", "basic-demo", "workbench", "props-icons-effects", "previews", "battle-action-effects");

function shot(rig: UiRig, name: string): void {
  mkdirSync(shots, { recursive: true });
  const frame = rig.frame();
  writeFileSync(join(shots, `${name}.png`), encodePng(frame.w, frame.h, frame.rgba));
}

function effectFiles(): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  for (const clip of CLIPS) {
    files[`Misc/library/effects/${clip}.anm`] = new Uint8Array(readFileSync(join(release, "Misc", "library", "effects", `${clip}.anm`)));
    for (const name of readdirSync(join(release, "Bitmap", "library", "effects", clip))) {
      files[`Bitmap/library/effects/${clip}/${name}`] = new Uint8Array(readFileSync(join(release, "Bitmap", "library", "effects", clip, name)));
    }
  }
  return files;
}

function activatedAnimations(rig: UiRig): { file: string; loop: boolean; frames: number }[] {
  return rig.state().fx.animations
    .filter((animation) => animation.pinned === true && animation.file?.startsWith("library/effects/"))
    .map((animation) => ({ file: animation.file!, loop: animation.loop === true, frames: animation.frames?.length ?? 0 }));
}

function changedInBox(before: Uint8Array, after: Uint8Array, width: number, x: number, y: number, size: number): number {
  let changed = 0;
  for (let py = y; py < y + size; py += 1) for (let px = x; px < x + size; px += 1) {
    const at = (py * width + px) * 4;
    if (before[at] !== after[at] || before[at + 1] !== after[at + 1] || before[at + 2] !== after[at + 2]) changed += 1;
  }
  return changed;
}

function boot(): UiRig {
  const rig = bootUiRig({
    party: [{ key: "hero", hp: 10, smp: 5 }, { key: "mage", hp: 30, smp: 20 }, { key: "rogue", hp: 0, smp: 6 }],
    actionEffects: {
      attack: "library/effects/rune-seal.anm",
      heal: "library/effects/sunburst-heal.anm",
      support: "library/effects/arcane-ward.anm",
      files: effectFiles(),
    },
  });
  awaitMenu(rig);
  return rig;
}

function assertShown(rig: UiRig, before: Uint8Array, clip: string, x: number, y: number): void {
  const animations = activatedAnimations(rig);
  equal(animations.length, 1, `exactly one action effect is pinned: ${JSON.stringify(animations)}`);
  deepEqual(animations[0], { file: `library/effects/${clip}.anm`, loop: false, frames: 6 });
  const frame = rig.frame();
  const changed = changedInBox(before, frame.rgba, frame.w, x, y, 64);
  ok(changed > 100, `the target slot visibly changes (${changed} pixels)`);
  ok(pinnedCount(rig) >= 7, "the effect is an additional pinned picture over the fighters");
}

test("legal attack menu shows the released rune-seal clip over the enemy slot", () => {
  const rig = boot();
  const before = rig.frame().rgba.slice();
  rig.press("DOWN", 12); // Fight -> Special
  rig.press("ENTER", 12);
  rig.press("ENTER", 12); // fire
  rig.press("ENTER", 12); // first living enemy, Slime
  rig.tick(10);
  equal(ui(rig)![ "message" ], "Mage uses fire on Slime");
  assertShown(rig, before, "rune-seal", 40, 40);
  shot(rig, "attack-rune-seal");
});

test("legal Items heal shows the released sunburst-heal clip over the hero slot", () => {
  const rig = boot();
  const before = rig.frame().rgba.slice();
  rig.press("DOWN", 12); // Special
  rig.press("DOWN", 12); // Items
  rig.press("ENTER", 12);
  rig.press("ENTER", 12); // Potion
  rig.press("ENTER", 12); // first party member, Hero
  rig.tick(2);
  equal(ui(rig)![ "message" ], "Mage uses Potion on Hero");
  assertShown(rig, before, "sunburst-heal", 536, 24);
  shot(rig, "heal-sunburst");
});

test("legal Items support shows the released arcane-ward clip over the ally slot", () => {
  const rig = boot();
  const before = rig.frame().rgba.slice();
  rig.press("DOWN", 12); // Special
  rig.press("DOWN", 12); // Items
  rig.press("ENTER", 12);
  rig.press("DOWN", 12); // Ether
  rig.press("ENTER", 12);
  rig.press("ENTER", 12); // first party member, Hero
  rig.tick(2);
  equal(ui(rig)![ "message" ], "Mage uses Ether on Hero");
  assertShown(rig, before, "arcane-ward", 536, 24);
  shot(rig, "support-arcane-ward");
});
