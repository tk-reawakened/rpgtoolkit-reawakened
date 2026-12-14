// Visible stock-battle action effects (docs/spec/engine/battle.md#optional-action-effect-presentation).
// A real authored non-demo battle boots the stock package, the legal menus choose an enemy attack, a
// party heal and a party support item, and the composed frame shows the released clip over its target.
import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { IR_VERSION, startThread } from "../src/index.ts";
import { awaitMenu, bootUiRig, encodePng, pinnedCount, ui, type UiRig } from "./battle-ui-rig.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const release = join(repoRoot, "content", "library", "combat-effects", "files");
const CLIPS = ["rune-seal", "sunburst-heal", "arcane-ward"] as const;
const shots = join(repoRoot, "media", "basic-demo", "workbench", "props-icons-effects", "previews", "battle-action-effects");

function shot(rig: UiRig, name: string): void {
  if (process.env["BATTLE_ACTION_EFFECTS_RECORD"] !== "1") return;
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

function boot(enabled: boolean, enemySpecial = false): UiRig {
  const rig = bootUiRig({
    ...(enemySpecial ? { slimeHp: 1000, enemySpecial: { file: "pslime.spc", animation: "library/effects/rune-seal.anm", files: effectFiles() } } : {}),
    party: [{ key: "hero", hp: 10, smp: 5 }, { key: "mage", hp: 30, smp: 20 }, { key: "rogue", hp: 0, smp: 6 }],
    actionEffects: {
      attack: enabled && !enemySpecial ? "library/effects/rune-seal.anm" : "",
      heal: enabled ? "library/effects/sunburst-heal.anm" : "",
      support: enabled ? "library/effects/arcane-ward.anm" : "",
      files: effectFiles(),
    },
  });
  awaitMenu(rig);
  return rig;
}

function assertShown(rig: UiRig, clip: string, x: number, y: number): void {
  const animations = activatedAnimations(rig);
  equal(animations.length, 1, `exactly one action effect is pinned: ${JSON.stringify(animations)}`);
  deepEqual(animations[0], { file: `library/effects/${clip}.anm`, loop: false, frames: 6 });
  const effect = rig.state().fx.animations.find((animation) => animation.file === `library/effects/${clip}.anm`);
  equal(effect?.x, x, "the effect is anchored at the target slot x");
  equal(effect?.y, y, "the effect is anchored at the target slot y");
  const tick = rig.state().time.tick;
  const frame = rig.frame();
  if (effect === undefined) throw new Error("effect animation disappeared");
  effect.hidden = true;
  const hiddenReport = rig.engine.advance(0, []);
  deepEqual(hiddenReport.diagnostics, [], JSON.stringify(hiddenReport.diagnostics));
  const base = rig.frame();
  if (process.env["BATTLE_ACTION_EFFECTS_RECORD"] === "1") {
    delete effect.hidden;
    rig.engine.advance(0, []);
  }
  equal(rig.state().time.tick, tick, "both compositions use the same simulation tick");
  const changed = changedInBox(base.rgba, frame.rgba, frame.w, x, y, 64);
  ok(changed > 100, `the target slot differs with only the effect visibility changed (${changed} pixels)`);
}

// guardrail-exception: fast-test #5132 — the original local #4667 timings were ~1.03 s and ~1.5 s,
// but the current CI unit-shard measurements are 9503 ms and 11338 ms. The timing-context difference
// is not root-caused; the old 2.5 s #4667 bound is historical, not the current budget. #5132 tracks
// saved-state starts for all nine duration proofs in this file; the attack/replacement screen-effect
// behavior rationale originated in #4667. The assertions require real stock battle boot, legal menus,
// target/action resolution, overlay refresh, pinned rendering, and (for replacement) second-action
// replacement plus finish teardown.
test("legal attack menu shows the released rune-seal clip over the enemy slot", () => {
  const rig = boot(true);
  const sequence = (r: UiRig): void => {
    r.press("DOWN", 4); // Fight -> Special
    r.press("ENTER", 12);
    r.press("ENTER", 12); // fire
    r.press("ENTER", 12); // first living enemy, Slime
    r.tick(4);
  };
  sequence(rig);
  equal(ui(rig)![ "message" ], "Mage uses fire on Slime");
  assertShown(rig, "rune-seal", 40, 40);
  shot(rig, "attack-rune-seal");
});

test("legal Items heal shows the released sunburst-heal clip over the hero slot", () => {
  const rig = boot(true);
  const sequence = (r: UiRig): void => {
    r.press("DOWN", 12); // Special
    r.press("DOWN", 12); // Items
    r.press("ENTER", 12);
    r.press("ENTER", 12); // Potion
    r.press("ENTER", 12); // first party member, Hero
    r.tick(4);
  };
  sequence(rig);
  equal(ui(rig)![ "message" ], "Mage uses Potion on Hero");
  assertShown(rig, "sunburst-heal", 536, 24);
  shot(rig, "heal-sunburst");
});

test("legal Items support shows the released arcane-ward clip over the ally slot", () => {
  const rig = boot(true);
  const sequence = (r: UiRig): void => {
    r.press("DOWN", 12); // Special
    r.press("DOWN", 12); // Items
    r.press("ENTER", 12);
    r.press("DOWN", 12); // Ether
    r.press("ENTER", 12);
    r.press("ENTER", 12); // first party member, Hero
    r.tick(4);
  };
  sequence(rig);
  equal(ui(rig)![ "message" ], "Mage uses Ether on Hero");
  assertShown(rig, "arcane-ward", 536, 24);
  shot(rig, "support-arcane-ward");
});

test("a stance-only special never queues an action overlay", () => {
  const rig = boot(false);
  rig.press("DOWN", 12);
  rig.press("ENTER", 12);
  rig.press("ENTER", 12);
  rig.press("ENTER", 12);
  rig.tick(8);
  equal(ui(rig)![ "message" ], "Mage uses fire on Slime");
  equal(activatedAnimations(rig).length, 0);
  const mageStances = rig.state().fx.animations.filter((animation) => animation.pinned === true && animation.file === "mage_special.anm");
  equal(mageStances.length, 1, "the caster stance is pinned exactly once");
  equal(mageStances[0]?.x, 536, "the caster stance is at the mage slot x");
  equal(mageStances[0]?.y, 100, "the caster stance is at the mage slot y");
});

test("a second action replaces the one-shot and battle finish clears it", () => {
  const rig = boot(true);
  const attack = (): void => {
    rig.press("DOWN", 12);
    rig.press("ENTER", 12);
    rig.press("ENTER", 12);
    rig.press("ENTER", 12);
    rig.tick(6);
  };
  attack();
  const first = activatedAnimations(rig);
  equal(first.length, 1);
  const firstId = rig.state().fx.animations.find((animation) => animation.file === "library/effects/rune-seal.anm")?.id;
  rig.until((state) => {
    const held = state.fx.animations.find((animation) => animation.id === firstId);
    return held !== undefined && held.frame === held.frames.length - 1;
  }, 300);
  rig.mutateNextTick((state) => { state.battle!.parties[1]![0]!.charge = 100; });
  rig.until(() => ui(rig)?.[ "mode" ] === "command", 300);
  const stillHeld = rig.state().fx.animations.find((animation) => animation.id === firstId);
  ok(stillHeld !== undefined && stillHeld.loop !== true && stillHeld.hidden !== true, "the first one-shot survives until the next command");
  equal(stillHeld.frame, stillHeld.frames.length - 1, "the first one-shot still holds its final frame at the next command");
  ok(rig.state().time.tick >= stillHeld.originTick + stillHeld.frames.length * stillHeld.delayTicks, "its normal duration has elapsed");
  attack();
  const second = activatedAnimations(rig);
  equal(second.length, 1, "replacement leaves one action effect");
  const secondId = rig.state().fx.animations.find((animation) => animation.file === "library/effects/rune-seal.anm")?.id;
  ok(secondId !== firstId, "the replacement effect has a new animation id");

  rig.mutateNextTick((state) => { state.battle!.outcome = 1; });
  rig.until((state) => state.menu?.screens?.length === 0 && (ui(rig)?.on ?? 1) === 0, 2000);
  rig.tick(20);
  equal(activatedAnimations(rig).length, 0, "battle finish ends the action effect");
});

function probe(rig: UiRig, text: string): void {
  startThread(rig.state().vm, {
    ref: { kind: "inline", text, ir: IR_VERSION },
    kind: "board", owner: "world", source: "effect-probe", target: "effect-probe",
  });
  rig.tick(10);
}

test("actionEffect resolves the supplied fighter slot, not a stale target cursor", () => {
  const rig = boot(true);
  probe(rig, [
    "stockBattleUi.targetParty = 0",
    "stockBattleUi.targetCursor = 0",
    "stockBattle.actionEffect(\"library/effects/rune-seal.anm\", battle.fighter(1, 1))",
    "end()",
  ].join("\n"));
  const effects = activatedAnimations(rig);
  equal(effects.length, 1);
  const effect = rig.state().fx.animations.find((animation) => animation.file === "library/effects/rune-seal.anm");
  equal(effect?.x, 536, "the mage slot x is used despite the enemy target cursor");
  equal(effect?.y, 100, "the mage slot y is used despite the enemy target cursor");
});

test("actionEffect is rejected while the battle presentation is inactive", () => {
  const rig = boot(true);
  probe(rig, [
    "stockBattleUi.on = 0",
    "inactiveResult = stockBattle.actionEffect(\"library/effects/rune-seal.anm\", battle.fighter(1, 1))",
    "inactivePending = stockBattleUi.effectPending",
    "end()",
  ].join("\n"));
  equal(rig.state().vm.globals.inactiveresult, 0, "the inactive hook rejects the call");
  equal(rig.state().vm.globals.inactivepending, 0, "the hook queues no pending request");
  equal(activatedAnimations(rig).length, 0);
});

test("begin clears a pending effect request queued after finish", () => {
  const rig = boot(true);
  probe(rig, "stockBattleUi.finish()\nend()");
  probe(rig, [
    "stockBattleUi.effectPending = 1",
    "stockBattleUi.effectFile = \"library/effects/rune-seal.anm\"",
    "stockBattleUi.begin()",
    "stockBattleUi.refresh()",
    "beginProbeDone = 1",
    "end()",
  ].join("\n"));
  rig.until((state) => state.vm.globals.beginprobedone === 1, 200);
  equal(activatedAnimations(rig).length, 0);
});

test("AI selects a real player target after a player target menu and the effect follows that actor", () => {
  const rig = boot(true, true);
  // A real player target menu populates the target list before the enemy acts.
  rig.press("ENTER", 12); // Fight -> target menu
  rig.press("ESC", 12); // leave the target menu with the enemy cursor still selected
  rig.tick(10);
  const before = new Map(rig.state().actors.actors.filter((actor) => actor.kind === "party").map((actor) => [actor.id, actor.stats.hp]));
  probe(rig, [
    "stockBattle.performAi(battle.fighter(0, 0), 1)",
    "end()",
  ].join("\n"));
  rig.tick(12);
  const damaged = rig.state().actors.actors
    .filter((actor) => actor.kind === "party" && (before.get(actor.id) ?? actor.stats.hp) > actor.stats.hp)
    .map((actor) => actor.id);
  equal(damaged.length, 1, "the AI hit exactly one player");
  const side = rig.state().battle!.parties[1];
  const index = side.findIndex((entry) => entry.actorId === damaged[0]);
  ok(index >= 0, "the damaged player is in the party roster");
  const effect = rig.state().fx.animations.find((animation) => animation.file === "library/effects/rune-seal.anm");
  equal(effect?.x, 536, "the AI effect uses the player column");
  equal(effect?.y, [24, 100, 176][index], "the AI effect follows the actor whose HP changed");
});

