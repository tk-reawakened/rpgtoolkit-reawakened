// The people-and-creatures starter family (Epic 33, story 33.4; docs/design/basic-demo/starter-contract.md,
// "Reusable library release manifest"). These tests read the committed files in media/basic-demo, so they fail when a
// clip, picture, definition or hash drifts from what the manifest promises. The last test assembles a party and an
// encounter that use no Demo content through the real battle start and stance query (docs/spec/engine/battle.md#bat-3).
import { deepEqual, equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import {
  addActor,
  assetKey,
  BATTLE_BACKGROUND_MAGIC,
  BATTLE_PLUGIN,
  BinaryReader,
  CATALOGUE_RESPONDERS_PLUGIN,
  CATALOGUE_STUBS_PLUGIN,
  CORE_PLUGIN,
  createGameState,
  createScriptServices,
  defaultWaitPoll,
  IR_VERSION,
  readAnimation,
  readCharacter,
  readEnemy,
  registerActorObject,
  RENDER_PLUGIN,
  runEventsPhase,
  runThreadsPhase,
  runWaitsPhase,
  startThread,
  STEP_BUDGET,
  WORLD_PLUGIN,
  writeBattleBackground,
  type Wait,
  type WaitPoll,
} from "../src/index.ts";
import { UI_PLUGIN } from "../src/script/packs/ui.ts";
import { decodePng } from "../src/formats/image/png.ts";

const here = dirname(fileURLToPath(import.meta.url));
import { awaitMenu, bootUiRig } from "./battle-ui-rig.ts";

const archive = join(here, "..", "..", "..", "media", "basic-demo");

type Manifest = {
  readonly releaseStatus: { readonly state: string; readonly blockers: readonly string[] };
  readonly licences: readonly { readonly id: string; readonly spdx: string | null }[];
  readonly sources: readonly { readonly id: string; readonly licence: string; readonly provenanceComplete: boolean; readonly method: string; readonly inputs: readonly string[] }[];
  readonly assets: readonly Asset[];
  readonly files: readonly { readonly path: string; readonly bytes: number; readonly sha256: string; readonly source: string }[];
};
type Asset = {
  readonly id: string;
  readonly name: string;
  readonly kind: "person" | "creature";
  readonly existingArt: boolean;
  readonly source: { readonly world: string; readonly battle: string };
  readonly world: { readonly clips: Readonly<Record<string, string>> };
  readonly battle: { readonly facing: string; readonly stances: Readonly<Record<string, string>> };
  readonly opponentBattle?: { readonly stances: Readonly<Record<string, string>> };
  readonly actor: string | null;
  readonly enemy: string | null;
};

const manifest = JSON.parse(readFileSync(join(archive, "manifests", "people-creatures.json"), "utf8")) as Manifest;
const bytesOf = (path: string): Uint8Array => readFileSync(join(archive, path));

function unwrap<T>(result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }): T {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}

function walk(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

/** A clip read from the project's own animation reader, its frames decoded from the real PNGs. */
function clip(path: string): { readonly width: number; readonly height: number; readonly frames: readonly Picture[] } {
  const animation = unwrap(readAnimation(new BinaryReader(bytesOf(path))));
  const frames = animation.frames.filter((frame) => frame.image !== "").map((frame) => picture(`Bitmap/${frame.image}`));
  return { width: animation.width, height: animation.height, frames };
}

type Picture = { readonly path: string; readonly w: number; readonly h: number; readonly rgba: Uint8Array };
function picture(path: string): Picture {
  const decoded = unwrap(decodePng(bytesOf(path), path));
  return { path, w: decoded.w, h: decoded.h, rgba: decoded.rgba };
}

/** Rows and columns holding any opaque pixel, plus the opaque count. */
function extent(image: Picture): { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number; readonly count: number } {
  let top = image.h, bottom = -1, left = image.w, right = -1, count = 0;
  for (let y = 0; y < image.h; y += 1) {
    for (let x = 0; x < image.w; x += 1) {
      const alpha = image.rgba[(y * image.w + x) * 4 + 3]!;
      if (alpha !== 0 && alpha !== 255) throw new Error(`${image.path}: soft alpha ${alpha} at ${x},${y}`);
      if (alpha === 255) { count += 1; top = Math.min(top, y); bottom = Math.max(bottom, y); left = Math.min(left, x); right = Math.max(right, x); }
    }
  }
  return { top, bottom, left, right, count };
}

function differingPixels(a: Picture, b: Picture): number {
  let n = 0;
  for (let i = 0; i < a.rgba.length; i += 4) {
    const aa = a.rgba[i + 3]!, bb = b.rgba[i + 3]!;
    if (aa !== bb || (aa === 255 && (a.rgba[i] !== b.rgba[i] || a.rgba[i + 1] !== b.rgba[i + 1] || a.rgba[i + 2] !== b.rgba[i + 2]))) n += 1;
  }
  return n;
}

const STANCES = ["rest", "fight", "defend", "special", "die"] as const;
const DIRECTIONS = ["south", "west", "east", "north"] as const;
const POSE_FRAMES: Readonly<Record<string, number>> = { rest: 2, fight: 3, defend: 2, special: 3, die: 3 };

test("the manifest names every family file once, with its real size and hash", () => {
  const roots = ["Bitmap/characters", "Bitmap/creatures", "Bitmap/battle", "Misc/characters", "Misc/creatures", "Misc/battle", "Chrs/people", "Enemy/creatures", "Enemy/people", "Notices"];
  const onDisk = roots.flatMap((root) => (existsSync(join(archive, root)) ? walk(join(archive, root)) : []))
    .map((path) => relative(archive, path).split("\\").join("/"))
    .filter((path) => !path.startsWith("Notices/") || path === "Notices/people-creatures.md")
    .sort();
  deepEqual(manifest.files.map((file) => file.path), onDisk, "no file is missing from the manifest and none is listed twice or absent");
  for (const file of manifest.files) {
    const bytes = bytesOf(file.path);
    equal(bytes.length, file.bytes, `${file.path} size`);
    equal(createHash("sha256").update(bytes).digest("hex"), file.sha256, `${file.path} hash`);
  }
});

test("eight people and six creatures, each with provenance that does not claim more than is known", () => {
  deepEqual(manifest.assets.filter((asset) => asset.kind === "person").map((asset) => asset.id),
    ["hero", "mum", "destiny", "pip", "darren", "townsperson-shopkeeper", "townsperson-villager", "townsperson-courier"]);
  deepEqual(manifest.assets.filter((asset) => asset.kind === "creature").map((asset) => asset.id), ["slime", "bat", "beetle", "wolf", "wisp", "golem"]);
  const licences = new Map(manifest.licences.map((licence) => [licence.id, licence]));
  const sources = new Map(manifest.sources.map((source) => [source.id, source]));
  for (const file of manifest.files) ok(sources.has(file.source), `${file.path} names an unknown source ${file.source}`);
  for (const source of manifest.sources) {
    const licence = licences.get(source.licence);
    ok(licence !== undefined, `${source.id} names an unknown licence`);
    // A source whose licence carries no SPDX dedication can never be recorded as complete, and nor can anything built on it.
    if (licence.spdx === null) equal(source.provenanceComplete, false, `${source.id} cannot be complete without a licence dedication`);
  }
  for (const asset of manifest.assets) {
    if (asset.existingArt) {
      equal(asset.source.world, "supplied-hero-mum");
      equal(asset.source.battle, "derived-hero-mum-battle");
    }
  }
  const incomplete = manifest.sources.filter((source) => !source.provenanceComplete).map((source) => source.id).sort();
  deepEqual(manifest.releaseStatus.blockers.slice().sort(), incomplete, "the release blockers are exactly the sources with incomplete provenance");
  equal(manifest.releaseStatus.state, incomplete.length === 0 ? "cleared" : "provisional");
  // Every source that lists an input from the archive points at a file that exists there.
  for (const source of manifest.sources) {
    for (const input of source.inputs.filter((name) => name.startsWith("reference/") || name.startsWith("Bitmap/") && !name.includes("<"))) {
      ok(existsSync(join(archive, input)), `${source.id} input ${input} is missing`);
    }
  }
});

test("every person and creature has all four directions as 32x64 clips on one baseline", () => {
  for (const asset of manifest.assets) {
    const where = `${asset.id}`;
    for (const direction of DIRECTIONS) {
      const walk = clip(asset.world.clips[`walk-${direction}`]!);
      const idle = clip(asset.world.clips[`idle-${direction}`]!);
      deepEqual([walk.width, walk.height, walk.frames.length, idle.frames.length], [32, 64, 4, 1], `${where} ${direction} clip shape`);
      for (const frame of walk.frames) {
        equal(frame.w, 32);
        equal(frame.h, 64);
        const box = extent(frame);
        ok(box.count > 40 && box.left >= 0 && box.right <= 31 && box.top >= 0, `${frame.path} is a drawn figure inside its cell`);
      }
      // The standing frame is the first walk frame, and its feet (or base) sit on the shared baseline row 62.
      equal(idle.frames[0]!.path, walk.frames[0]!.path, `${where} ${direction} idle reuses the first walking frame`);
      equal(extent(walk.frames[0]!).bottom, 62, `${where} ${direction} standing baseline`);
      if (asset.kind === "person") for (const frame of walk.frames) equal(extent(frame).bottom, 62, `${frame.path} walking baseline`);
    }
  }
});

test("a new person's east clip is the exact mirror of their west clip", () => {
  for (const asset of manifest.assets.filter((entry) => entry.kind === "creature" || !entry.existingArt)) {
    const west = clip(asset.world.clips["walk-west"]!).frames;
    const east = clip(asset.world.clips["walk-east"]!).frames;
    west.forEach((frame, index) => {
      const other = east[index]!;
      for (let y = 0; y < 64; y += 1) {
        for (let x = 0; x < 32; x += 1) {
          const a = (y * 32 + x) * 4, b = (y * 32 + (31 - x)) * 4;
          if (frame.rgba[a + 3] !== other.rgba[b + 3] || (frame.rgba[a + 3] === 255 && (frame.rgba[a] !== other.rgba[b] || frame.rgba[a + 1] !== other.rgba[b + 1] || frame.rgba[a + 2] !== other.rgba[b + 2]))) {
            throw new Error(`${asset.id} east frame ${index + 1} is not the mirror of west at ${x},${y}`);
          }
        }
      }
    });
  }
});

test("every fighter has a readable five-stance battle set: distinct poses, a visible fall, nothing clipped", () => {
  for (const asset of manifest.assets) {
    const sets = [asset.battle.stances, ...(asset.opponentBattle === undefined ? [] : [asset.opponentBattle.stances])];
    for (const stances of sets) {
      const poses = new Map<string, readonly Picture[]>();
      for (const stance of STANCES) {
        const result = clip(stances[stance]!);
        deepEqual([result.width, result.height, result.frames.length], [64, 64, POSE_FRAMES[stance]!], `${asset.id} ${stance} clip shape`);
        for (const frame of result.frames) {
          const box = extent(frame);
          ok(box.count > 60, `${frame.path} has a visible figure`);
          ok(box.left > 0 && box.right < 63 && box.top > 0 && box.bottom <= 62, `${frame.path} stays inside its 64x64 slot with a margin`);
        }
        poses.set(stance, result.frames);
      }
      const rest = poses.get("rest")!;
      equal(extent(rest[0]!).bottom, 62, `${asset.id} rest stands on the baseline`);
      // Each acting pose differs from standing by a real amount of picture, not a one-pixel nudge.
      for (const stance of ["fight", "defend", "special", "die"] as const) {
        const best = Math.max(...poses.get(stance)!.map((frame) => differingPixels(frame, rest[0]!)));
        ok(best >= 90, `${asset.id} ${stance} is distinguishable from rest (${best} pixels differ)`);
      }
      // The die clip ends lower and smaller than standing: the fighter is visibly down.
      const standing = extent(rest[0]!);
      const fallen = extent(poses.get("die")!.at(-1)!);
      ok(fallen.bottom - fallen.top <= (standing.bottom - standing.top) * 0.75, `${asset.id} ends its die clip visibly down`);
    }
  }
});

test("starter definitions point at battle and walking clips that exist and read", () => {
  for (const asset of manifest.assets) {
    if (asset.actor !== null) {
      const character = unwrap(readCharacter(new BinaryReader(bytesOf(asset.actor))));
      const slots = ["fight", "defend", "special", "die", "rest"].map((stance) => asset.battle.stances[stance]!.replace("Misc/", ""));
      deepEqual(character.battleStances?.slice(0, 5), slots, `${asset.actor} stance order is FIGHT, DEFEND, SPECIAL MOVE, DIE, REST`);
      deepEqual(character.movementAnimations?.slice(0, 4), ["south", "north", "east", "west"].map((d) => asset.world.clips[`walk-${d}`]!.replace("Misc/", "")), `${asset.actor} walk order is S, N, E, W`);
      equal(character.stats.maxHp > 0 && character.stats.hp === character.stats.maxHp, true, `${asset.actor} starts at full health`);
    }
    if (asset.enemy !== null) {
      const enemy = unwrap(readEnemy(new BinaryReader(bytesOf(asset.enemy))));
      const own = asset.opponentBattle?.stances ?? asset.battle.stances;
      deepEqual(enemy.stances.slice(0, 5), STANCES.map((stance) => own[stance]!.replace("Misc/", "")), `${asset.enemy} stance order is REST, FIGHT, DEFEND, SPECIAL MOVE, DIE`);
      for (const name of enemy.stances.slice(0, 5)) ok(existsSync(join(archive, "Misc", name)), `${asset.enemy} names a missing clip ${name}`);
      ok(enemy.hp > 0 && enemy.fp > 0, `${asset.enemy} has real combat numbers`);
    }
  }
});

// ---- a generic party against a generic encounter, with no Demo scripts or story assets ------------------------------

const GENERIC_PARTY = ["townsperson-shopkeeper", "townsperson-villager", "townsperson-courier"] as const;
const GENERIC_ENCOUNTER = ["wolf", "wisp", "bat"] as const;
const SLOT_NAMES = { rest: "rest", fight: "fight", defend: "defend", special: "special move", die: "die" } as const;

/** The program a creator could write with no Demo content: spell out the enemies, then read each fighter's stance clips. */
function encounterProgram(): string {
  const names: string[] = [];
  const reads: string[] = [];
  for (const [party, count] of [[1, GENERIC_PARTY.length], [0, GENERIC_ENCOUNTER.length]] as const) {
    for (let index = 0; index < count; index += 1) {
      for (const stance of STANCES) {
        const global = `p${party}i${index}${stance}`;
        names.push(`global(${global})`);
        reads.push(`    ${global} = fighteranimationfile(battle.fighter(${party}, ${index}), "${SLOT_NAMES[stance]}")`);
      }
      names.push(`global(p${party}i${index}name)`);
      reads.push(`    p${party}i${index}name = battle.fighter(${party}, ${index}).name`);
    }
  }
  return [
    ...names,
    "global(readcalls)",
    "readcalls = 0",
    "function readFighters() {",
    "    readcalls = readcalls + 1",
    ...reads,
    "    battle.finish(2)",
    "    return 0",
    "}",
    "function battle() {",
    "    readFighters()",
    "}",
    "registerplugin({ name: \"generic_encounter\", commands: { battle: (next) => { return readFighters() } } })",
    `fightenemy(${GENERIC_ENCOUNTER.map((name) => `"creatures/${name}.ene"`).join(", ")}, "forest.bkg")`,
  ].join("\n");
}

test("a generic party and encounter assemble from the family alone and play the right clip for every stance", () => {
  const state = createGameState({ seed: 11 });
  const party = GENERIC_PARTY.map((id) => {
    const character = unwrap(readCharacter(new BinaryReader(bytesOf(`Chrs/people/${id}.tem`))));
    const actor = addActor(state.actors, {
      kind: "party", source: `${id}.tem`, name: character.name,
      stats: { experience: 0, hp: character.stats.hp, maxHp: character.stats.maxHp, smp: character.stats.smp, maxSmp: character.stats.maxSmp, fp: character.stats.fp, dp: character.stats.dp, level: 1, criticalOn: -1, criticalBy: -1 },
    });
    registerActorObject(state.vm, state.events, state.actors, actor.id);
    return actor.id;
  });
  state.party.members = [...party];
  state.party.selected = party[0] ?? null;
  state.world = {
    ...state.world,
    board: { key: assetKey("boards/field.brd"), coordType: 0, sizeX: 1, sizeY: 1, sizeL: 1, width: 1, height: 1, background: { r: 0, g: 0, b: 0 }, ambient: { r: 0, g: 0, b: 0 }, layers: [] },
  };
  const background = unwrap(writeBattleBackground({
    magic: BATTLE_BACKGROUND_MAGIC, major: 2, minor: 2, image: "", music: "", menuMoveSound: "", menuChooseSound: "", readySound: "", cantDoSound: "", residue: new Uint8Array(),
  }));
  const assets = new Map<string, Uint8Array>([["forest.bkg", background]]);
  for (const id of GENERIC_PARTY) assets.set(`${id}.tem`, bytesOf(`Chrs/people/${id}.tem`));
  for (const id of GENERIC_ENCOUNTER) assets.set(`${id}.ene`, bytesOf(`Enemy/creatures/${id}.ene`));

  const services = createScriptServices(
    state,
    [CORE_PLUGIN, CATALOGUE_STUBS_PLUGIN, CATALOGUE_RESPONDERS_PLUGIN, WORLD_PLUGIN, BATTLE_PLUGIN, UI_PLUGIN, RENDER_PLUGIN].map((definition) => ({ definition })), undefined, undefined, undefined, "default", undefined, undefined,
    undefined, undefined, false, undefined, undefined, undefined, null, { enemies: [], stockBattleAvailable: false },
  );
  const poll: WaitPoll = (view, wait: Wait) => {
    if (wait.kind !== "request") return defaultWaitPoll(view, wait);
    const request = state.vm.effects.find((effect) => effect.request?.reqId === wait.reqId)?.request;
    if (request === null || request === undefined) return defaultWaitPoll(view, wait);
    const name = typeof request.path === "string" ? request.path.toLowerCase().split("/").at(-1) ?? "" : "";
    const bytes = assets.get(name);
    return bytes === undefined ? { ok: false, value: null } : { ok: true, value: Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("") };
  };
  startThread(state.vm, { ref: { kind: "inline", text: encounterProgram(), ir: IR_VERSION }, kind: "board", owner: "world" });
  for (let elapsed = 0; elapsed < 600 && state.vm.threads.some((thread) => thread.status !== "finished"); elapsed += 1) {
    runWaitsPhase(state.vm, { tick: state.time.tick, events: state.events }, poll, undefined, services);
    runThreadsPhase(state.vm, services, STEP_BUDGET);
    runEventsPhase(state, services, STEP_BUDGET);
    state.time.tick += 1;
  }
  deepEqual(services.diagnostics.map(({ code, message }) => `${code}: ${message}`), [], "no asset, format or stance error");
  const seen = state.vm.globals;
  equal(seen.readcalls, 1, "the program's own battle handler ran once");
  equal(state.battle?.outcome, 2);
  deepEqual(state.actors.actors.filter((actor) => actor.kind === "enemy").map((actor) => actor.source), GENERIC_ENCOUNTER.map((id) => `${id}.ene`));

  const lookup = new Map(manifest.assets.map((asset) => [asset.id, asset]));
  GENERIC_PARTY.forEach((id, index) => {
    for (const stance of STANCES) equal(seen[`p1i${index}${stance}`], lookup.get(id)!.battle.stances[stance]!.replace("Misc/", ""), `${id} ${stance}`);
  });
  GENERIC_ENCOUNTER.forEach((id, index) => {
    for (const stance of STANCES) equal(seen[`p0i${index}${stance}`], lookup.get(id)!.battle.stances[stance]!.replace("Misc/", ""), `${id} ${stance}`);
    equal(seen[`p0i${index}name`], unwrap(readEnemy(new BinaryReader(bytesOf(`Enemy/creatures/${id}.ene`)))).name);
  });
  equal(new Set(GENERIC_PARTY.concat(GENERIC_ENCOUNTER as never).map((id) => lookup.get(id)!.battle.stances.fight)).size, 6, "six fighters, six different fight clips");
});

// ---- the family on the real stock battle screen -------------------------------------------------------------------

/**
 * Logged exception to the fast-test rule (AGENTS.md, "Tests stay fast", 2026-10-28): this proof boots the real stock
 * battle package on the engine VM and rasterises the 640x480 screen. It is the only check that shows the family's
 * pictures actually reaching the stock slots, and it cannot be replaced by reading the clips: the data tests above
 * already cover the files, and a faster test cannot prove the screen composition.
 */
test("the family draws in the stock battle slots on a real 640x480 screen, and its fight stance plays", () => {
  // A generic party on the left and four generic creatures opposite, with no Demo content: the party files replace
  // the rig's authored ones and the enemies are the family's own `.ene` files.
  const extraFiles = new Map<string, Uint8Array>();
  for (const file of manifest.files.filter((entry) => entry.path.startsWith("Bitmap/") || entry.path.startsWith("Misc/"))) {
    extraFiles.set(file.path, bytesOf(file.path));
  }
  const party: readonly [string, string, number][] = [
    ["hero", "townsperson-shopkeeper", 24], ["mage", "townsperson-villager", 22], ["rogue", "townsperson-courier", 24],
  ];
  for (const [slot, id] of party) extraFiles.set(`Chrs/${slot}.tem`, bytesOf(`Chrs/people/${id}.tem`));
  const encounter = ["wolf", "wisp", "bat", "golem"];
  for (const id of encounter) extraFiles.set(`Enemy/${id}.ene`, bytesOf(`Enemy/creatures/${id}.ene`));
  const rig = bootUiRig({
    enemies: encounter,
    extraFiles,
    party: party.map(([slot, id, hp]) => ({ key: slot as "hero", hp, smp: 6, name: manifest.assets.find((asset) => asset.id === id)!.name })),
  });
  awaitMenu(rig);
  equal(rig.diagnostics.length, 0, "the real screen ran with no diagnostic");

  /** How many of the picture's opaque pixels appear exactly as drawn in the screen rectangle. */
  const matching = (frame: { readonly rgba: Uint8Array; readonly w: number }, x: number, y: number, picture: Picture): { readonly drawn: number; readonly opaque: number } => {
    let drawn = 0, opaque = 0;
    for (let row = 0; row < picture.h; row += 1) {
      for (let column = 0; column < picture.w; column += 1) {
        const at = (row * picture.w + column) * 4;
        if (picture.rgba[at + 3] !== 255) continue;
        opaque += 1;
        const screen = ((y + row) * frame.w + x + column) * 4;
        if (frame.rgba[screen] === picture.rgba[at] && frame.rgba[screen + 1] === picture.rgba[at + 1] && frame.rgba[screen + 2] === picture.rgba[at + 2]) drawn += 1;
      }
    }
    return { drawn, opaque };
  };
  // The stock layout (docs/spec/engine/battle.md#bat-11): enemies top-left, players top-right; pictures are 64x64.
  const rest = rig.frame();
  const slots = [[536, 24], [536, 100], [536, 176], [40, 40], [160, 40], [40, 152], [160, 152]];
  const ids = [...party.map(([, id]) => id), ...encounter];
  const lookup = new Map(manifest.assets.map((asset) => [asset.id, asset]));
  ids.forEach((id, index) => {
    const [x, y] = slots[index]!;
    // The rest clip breathes between two frames, so either may be the one on screen when the menu opens.
    const best = [1, 2].map((n) => matching(rest, x!, y!, picture(`Bitmap/battle/${id}/rest-0${n}.png`)))
      .reduce((a, b) => (b.opaque === 0 ? a : b.drawn / b.opaque > a.drawn / a.opaque ? b : a));
    ok(best.opaque > 80 && best.drawn / best.opaque > 0.95, `${id} rest picture is drawn at battle slot ${index} (${best.drawn}/${best.opaque} pixels match)`);
  });

  // Pick Fight and the first target, then watch the acting member's slot: its fight frames must reach the screen.
  rig.press("ENTER", 1);
  rig.press("ENTER", 1);
  const restPicture = picture("Bitmap/battle/townsperson-shopkeeper/rest-01.png");
  let best = { drawn: 0, opaque: 0, frame: -1, stance: "" };
  for (let step = 0; step < 40; step += 1) {
    rig.tick(3);
    const frame = rig.frame();
    for (const stance of ["fight", "rest"] as const) {
      for (let n = 1; n <= (stance === "fight" ? 3 : 2); n += 1) {
        const candidate = picture(`Bitmap/battle/townsperson-shopkeeper/${stance}-0${n}.png`);
        const { drawn, opaque } = matching(frame, 536, 24, candidate);
        if (stance === "fight" && drawn > best.drawn) best = { drawn, opaque, frame: step, stance: `${stance}-0${n}` };
      }
    }
  }
  ok(best.frame >= 0 && best.opaque > 0 && best.drawn / best.opaque > 0.95, `a fight-stance frame reached the screen (${best.stance}, ${best.drawn}/${best.opaque} pixels, tick group ${best.frame})`);
  ok(matching(rig.frame(), 536, 24, restPicture).opaque > 0, "the slot is still a real drawn picture afterwards");
  equal(rig.diagnostics.length, 0, "no diagnostic while the stance played");
});
