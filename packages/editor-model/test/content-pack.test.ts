// Story 33.2 (docs/design/basic-demo/release-manifest.md): the shared content installer. A pack's manifest is strict,
// every file has provenance, a selection resolves its dependencies and refuses collisions, bytes are verified before
// anything is written, and the Demo the editor ships is exactly the committed content tree.
import { test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BinaryReader, readBoard, readCharacter, readItem, readMainFile, utf8Decode, utf8Encode } from "@tk-reawakened/core";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import {
  BUNDLED_CATALOG,
  STARTER_DEFINITIONS,
  contentContribution,
  createNewProject,
  decodeBase64,
  describeContentInstall,
  packStarter,
  parsePackManifest,
  planContentInstall,
  planNewProject,
  validateNewProject,
  verifyContentInstall,
  type ContentCatalog,
  type ContentPack,
  type PackManifest,
  type StarterDefinition,
} from "../src/index.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const opening = BUNDLED_CATALOG.packs.find((pack) => pack.manifest.id === "basic-demo-opening");
if (opening === undefined) throw new Error("the built editor must embed the opening pack");
const OPENING = opening;

function manifest(overrides: Record<string, unknown> = {}): string {
  // `start` names files, so a case that replaces `files` drops it unless it supplies its own.
  const base = JSON.parse(JSON.stringify(OPENING.manifest)) as Record<string, unknown>;
  if (overrides["files"] !== undefined && overrides["start"] === undefined) delete base["start"];
  return JSON.stringify({ ...base, ...overrides });
}

function pack(id: string, text: string, files: Record<string, Uint8Array>): ContentPack {
  const parsed = parsePackManifest(text);
  if (!parsed.ok) throw new Error(`${id}: ${parsed.problems.join(" ")}`);
  return { manifest: parsed.manifest, read: (path) => files[path] };
}

/** A small valid pack: one program file and its required notice. */
function small(id: string, dependency: { readonly id: string; readonly version: string } | null = null, file: { readonly path: string; readonly bytes: Uint8Array } = { path: "Prg/start.prg", bytes: utf8Encode("END\n") }): ContentPack {
  const notice = { path: `Notices/${id}.md`, bytes: utf8Encode(`# ${id}\n`) };
  const text = JSON.stringify({
    schema: "tkr.content-pack",
    schemaVersion: 1,
    id,
    version: "1.0.0",
    kind: "library",
    title: id,
    summary: `${id} pack`,
    dependsOn: dependency === null ? [] : [dependency],
    compatibility: { tileSize: null, actorCell: null, view: null, notes: "" },
    licences: [{ id: "mit", spdx: "MIT", statement: "MIT" }],
    sources: [{ id: "authored", method: "manual", tool: null, terms: null, inputs: [], modifications: "none", licence: "mit" }],
    files: [
      { path: notice.path, bytes: notice.bytes.byteLength, sha256: createHash("sha256").update(notice.bytes).digest("hex"), purpose: "notice", source: "authored" },
      { path: file.path, bytes: file.bytes.byteLength, sha256: createHash("sha256").update(file.bytes).digest("hex"), purpose: "a program", source: "authored" },
    ],
  });
  return pack(id, text, { [file.path]: file.bytes, [notice.path]: notice.bytes });
}

test("a manifest is strict: unknown fields, missing provenance, an unlisted starting file and bad paths are refused", () => {
  ok(parsePackManifest(manifest()).ok);
  const problems = (text: string): string => {
    const parsed = parsePackManifest(text);
    equal(parsed.ok, false);
    return parsed.ok ? "" : parsed.problems.join(" ");
  };
  match(problems(manifest({ extra: 1 })), /unknown field "extra"/);
  match(problems(manifest({ schemaVersion: 2 })), /schemaVersion must be 1/);
  match(problems(manifest({ id: "Bad Id" })), /id must be lower-case/);
  match(problems(manifest({ version: "1.0" })), /major\.minor\.patch/);
  match(problems(manifest({ kind: "game" })), /kind must be/);
  const files = JSON.parse(manifest()).files as Record<string, unknown>[];
  match(problems(manifest({ files: [{ ...files[0]!, source: "nobody" }] })), /source must name a source/);
  match(problems(manifest({ files: [{ ...files[0]!, path: "Main/game.gam" }] })), /does not begin with a reserved asset folder/);
  match(problems(manifest({ files: [{ ...files[0]!, path: "../Prg/x.prg" }] })), /"\.\." part/);
  match(problems(manifest({ files: [{ ...files[0]!, path: "prg/x.prg" }] })), /canonical spelling/);
  match(problems(manifest({ files: [{ ...files[0]!, sha256: "ABC" }] })), /64 lower-case hex/);
  match(problems(manifest({ files: [...files].reverse() })), /sorted by path/);
  match(problems(manifest({ sources: [] })), /sources must be a non-empty list/);
  match(problems(manifest({ start: { initBoard: "missing.brd" } })), /start\.initBoard "missing\.brd" is not a Boards file/);
  match(problems(manifest({ state: [{ key: "x", type: "number" }] })), /state\[0\] must be \{ key, type, meaning \}/);
  const noNotice = JSON.parse(manifest()) as { files: { path: string }[]; start?: unknown };
  noNotice.files = noNotice.files.filter((file) => !file.path.startsWith("Notices/"));
  delete noNotice.start;
  match(problems(JSON.stringify(noNotice)), /files must include the pack's distributable notice/);
  match(problems(manifest({ start: { ...JSON.parse(manifest()).start, startupPrg: "home-enter.spec.prg" } })), /start\.startupPrg cannot be a creator test/);
  // Membership uses the exporter's own resolution: a type-folder prefix is stripped once, never matched raw.
  {
    const prefixed = JSON.parse(manifest()) as { files: Record<string, unknown>[]; start: Record<string, unknown> };
    prefixed.start["startupPrg"] = "Prg/boot.prg";
    prefixed.files = prefixed.files.filter((file) => String(file["path"]) !== "Prg/home-enter.prg");
    prefixed.files.push({ path: "Prg/Prg/boot.prg", bytes: 0, sha256: "0".repeat(64), purpose: "nested alias", source: "authored" });
    prefixed.files.sort((a, b) => (String(a["path"]) < String(b["path"]) ? -1 : 1));
    match(problems(JSON.stringify(prefixed)), /start\.startupPrg "Prg\/boot\.prg" is not a Prg file/);
    prefixed.files.push({ path: "Prg/boot.prg", bytes: 0, sha256: "0".repeat(64), purpose: "real boot", source: "authored" });
    prefixed.files.sort((a, b) => (String(a["path"]) < String(b["path"]) ? -1 : 1));
    equal(problems(JSON.stringify(prefixed)).includes("start.startupPrg"), false, "the resolved file satisfies membership");
    // A reference the exporter would resolve literally (with ".") is refused here instead of copied and failing export.
    const editorOnly = JSON.parse(manifest()) as { files: Record<string, unknown>[]; start: Record<string, unknown> };
    editorOnly.start["initBoard"] = "home.tkrscn";
    const tilesAt = editorOnly.files.findIndex((file) => String(file["path"]).startsWith("Tiles/"));
    editorOnly.files.splice(tilesAt, 0, { path: "Boards/home.tkrscn", bytes: 0, sha256: "0".repeat(64), purpose: "editor scene", source: "authored" });
    match(problems(JSON.stringify(editorOnly)), /start\.initBoard "home\.tkrscn" is an editor-only file the exporter strips/);
    const dotted = JSON.parse(manifest()) as { start: Record<string, unknown> };
    dotted.start["initBoard"] = "./home.brd";
    match(problems(JSON.stringify(dotted)), /start\.initBoard "\.\/home\.brd" is not a Boards file/);
  }
  const scriptSpec = JSON.parse(manifest()) as { files: Record<string, unknown>[]; start: Record<string, unknown> };
  const beforeTiles = scriptSpec.files.findIndex((file) => String(file["path"]).startsWith("Tiles/"));
  scriptSpec.files.splice(beforeTiles, 0, { path: "Prg/script-spec/start.prg", bytes: 0, sha256: "0".repeat(64), purpose: "stripped helper", source: "authored" });
  for (const startupPrg of ["script-spec/start.prg", "./script-spec/start.prg", "Script-Spec/../script-spec/start.prg", "Prg/script-spec/start.prg"]) {
    scriptSpec.start["startupPrg"] = startupPrg;
    match(problems(JSON.stringify(scriptSpec)), /Prg\/script-spec file/, startupPrg);
  }
  match(problems("not json"), /not valid JSON/);
});

test("a selection resolves dependencies first, merges identical files, and refuses a collision or a second start", () => {
  const base = small("base");
  const same = small("same-file", { id: "base", version: "1.0.0" });
  const clash = small("clash", null, { path: "Prg/start.prg", bytes: utf8Encode("DIFFERENT\n") });
  const catalog: ContentCatalog = { release: "test", packs: [same, base, clash] };
  const planned = planContentInstall(catalog, ["same-file"]);
  ok(planned.ok, planned.ok ? "" : planned.problems.join(" "));
  if (!planned.ok) return;
  deepEqual(planned.plan.packs.map((pack) => pack.id), ["base", "same-file"], "the dependency is installed first");
  equal(planned.plan.files.find((file) => file.path === "Prg/start.prg")?.packs.length, 2, "one identical file is written once");
  ok(planned.plan.totalBytes > 4);

  const missing = planContentInstall(catalog, ["absent"]);
  ok(!missing.ok && /"absent" is not in this release/.test(missing.problems.join(" ")));
  const collided = planContentInstall(catalog, ["base", "clash"]);
  ok(!collided.ok && /both write Prg\/start\.prg with different contents/.test(collided.problems.join(" ")));
  const versioned = planContentInstall({ release: "test", packs: [base, small("needs-newer", { id: "base", version: "2.0.0" })] }, ["needs-newer"]);
  ok(!versioned.ok && /needs base 2\.0\.0, but this release has 1\.0\.0/.test(versioned.problems.join(" ")));
  const twoStarts = planContentInstall(BUNDLED_CATALOG, ["basic-demo-opening", "basic-demo-opening"]);
  ok(twoStarts.ok, "selecting one pack twice is the same pack");
});

test("the bytes that passed verification are the bytes written, even if a reader changes afterwards", async () => {
  const planned = planContentInstall(BUNDLED_CATALOG, ["basic-demo-opening"]);
  ok(planned.ok);
  if (!planned.ok) return;
  const target = "Chrs/rowan.tem";
  const original = planned.plan.files.find((file) => file.path === target)!.read()!;
  let reads = 0;
  const shifty = { ...planned.plan, files: planned.plan.files.map((file) => file.path === target ? { ...file, read: () => (reads++ === 0 ? original : new Uint8Array([9, 9, 9])) } : file) };
  const checked = await verifyContentInstall(shifty);
  ok(checked.ok);
  const written = contentContribution(shifty, checked.ok ? checked.files : undefined).files.find((file) => file.path === target)!.bytes;
  deepEqual(Buffer.from(written), Buffer.from(original), "the verified read is what project creation receives");
  equal(reads, 1, "contribution never re-reads a file after verification");
});

test("planning a Demo project is a pure preview even before any verification ran", () => {
  // A fresh process must be able to plan BASIC DEMO: verification is an installation step, not a planning precondition.
  const planned = planNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo"] });
  ok(planned.ok, planned.ok ? "" : planned.problems.map((problem) => problem.message).join(" "));
  if (planned.ok) equal(planned.plan.files.at(-1)?.role, "main");
});

test("bytes are verified before anything is written; a tampered file writes no project file", async () => {
  const plan = planContentInstall(BUNDLED_CATALOG, ["basic-demo-opening"]);
  ok(plan.ok);
  if (!plan.ok) return;
  const whole = await verifyContentInstall(plan.plan);
  ok(whole.ok, whole.ok ? "" : whole.message);
  const guest = plan.plan.files.find((file) => file.path === "Chrs/rowan.tem");
  ok(guest !== undefined);
  const tampered = { ...plan.plan, files: plan.plan.files.map((file) => (file.path === "Chrs/rowan.tem" ? { ...file, read: () => new Uint8Array([1, 2, 3]) } : file)) };
  const broken = await verifyContentInstall(tampered);
  ok(!broken.ok);
  match(broken.ok ? "" : broken.message, /Chrs\/rowan\.tem is 3 bytes but its pack records/);

  const starter: StarterDefinition = { ...packStarter(BUNDLED_CATALOG, "basic-demo-opening", { id: "tampered", excludes: [] }), verify: async () => "pretend the bundle changed" };
  const host = createMemoryPlatformServices({ files: {} });
  const refused = await createNewProject(host.fs, { gameName: "Demo", mainFile: "Demo.gam", starters: ["tampered"] }, [starter]);
  ok(!refused.ok && refused.reason === "failed");
  if (!refused.ok && refused.reason === "failed") {
    match(refused.message, /content failed verification: pretend the bundle changed\. Nothing was written/);
    deepEqual(refused.written, []);
  }
  deepEqual(host.bytesOf("Main/Demo.gam"), undefined, "no main file points at an unverified project");
});

test("the editor ships exactly the committed content: every embedded file is its committed bytes", () => {
  const directory = join(repoRoot, "content", "basic-demo", "opening");
  const onDisk = readdirSync(join(directory, "files"), { recursive: true, encoding: "utf8" }).map((entry) => entry.split("\\").join("/")).filter((entry) => statSync(join(directory, "files", entry)).isFile()).sort();
  deepEqual([...onDisk], OPENING.manifest.files.map((file) => file.path), "the committed files and the manifest list agree");
  for (const file of OPENING.manifest.files) {
    const bytes = OPENING.read(file.path);
    ok(bytes !== undefined, file.path);
    deepEqual(Buffer.from(bytes ?? new Uint8Array()), readFileSync(join(directory, "files", file.path)), `${file.path} is the committed file`);
  }
  const catalog = JSON.parse(readFileSync(join(repoRoot, "content", "catalog.json"), "utf8")) as { packs: { id: string; version: string }[] };
  deepEqual(catalog.packs.map((entry) => entry.id), BUNDLED_CATALOG.packs.map((pack) => pack.manifest.id));
  equal(BUNDLED_CATALOG.release, "basic-demo-0.1.0");
  ok(utf8Decode(OPENING.read(`Notices/${OPENING.manifest.id}.md`) ?? new Uint8Array()).includes("Permission is hereby granted"), "the notice carries the full MIT text");
  deepEqual(Buffer.from(decodeBase64("aGVsbG8gd29ybGQ=")), Buffer.from("hello world"));
  deepEqual(Buffer.from(decodeBase64("")), Buffer.from(""));
});

test("the Demo item is exclusive with the plain items it replaces, and the wizard says what it writes", () => {
  const demo = STARTER_DEFINITIONS.find((definition) => definition.id === "basic-demo");
  ok(demo !== undefined && demo.unavailable === null);
  if (demo === undefined) return;
  deepEqual([...(demo.excludes ?? [])], ["start-program", "start-board", "start-character"]);
  match(demo.writes, /^42 files \(\d+ KB\) in Bitmap/);
  match(demo.writes, /first board home\.brd, first character rowan\.tem, no start-up program, the built-in menu and battle, random battles disabled/);
  match(demo.provenance, /CC0-1\.0 and MIT/);
  match(demo.provenance, /Draft content: some art is a placeholder study and some source terms are not verified/);
  equal(validateNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo", "start-board"] }).length, 1);
  match(validateNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo", "start-board"] })[0]!.message, /cannot be chosen together with Empty start board/);
  equal(validateNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo"] }).length, 0);
});

test("creating the Demo writes its board, character and items, sets the start in the main file, and leaves Blank empty", async () => {
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, { gameName: "BASIC DEMO", mainFile: "Demo.gam", starters: ["basic-demo"] });
  ok(created.ok, created.ok ? "" : created.message);
  if (!created.ok) return;
  equal(created.written.length, OPENING.manifest.files.length + 1);
  const main = readMainFile(new BinaryReader(host.bytesOf("Main/Demo.gam") ?? new Uint8Array(), "Main/Demo.gam"));
  ok(main.ok);
  if (main.ok) {
    equal(main.value.gameTitle, "BASIC DEMO");
    deepEqual([main.value.initBoard, main.value.initChar, main.value.startupPrg, main.value.menuPlugin, main.value.fightPlugin], ["home.brd", "rowan.tem", "", "tk3menu.dll", "tk3fight.dll"]);
    equal(main.value.fightingDisabled, 1, "random battles are disabled for the whole game");
  }
  const board = readBoard(new BinaryReader(host.bytesOf("Boards/home.brd") ?? new Uint8Array(), "Boards/home.brd"));
  ok(board.ok);
  if (board.ok) {
    deepEqual([board.value.sizeX, board.value.sizeY, board.value.sizeL], [20, 15, 2]);
    equal(board.value.sprites[0]?.itemFile, "mum.itm");
    deepEqual(board.value.properties.start, { x: 320, y: 400, layer: 1 });
    equal(board.value.properties.enterPrg, "home-enter.prg");
    equal(board.value.properties.allowBattles, 0);
    deepEqual(board.value.vectors.filter((vector) => vector.type === 1).map((vector) => vector.handle), ["North wall", "West wall", "East wall", "South wall", "Stairs", "Sofa", "Bookshelf", "Fridge and counter", "Plant pot", "Side table", "Fencing bag and mask"]);
    deepEqual(board.value.vectors.filter((vector) => vector.type === 2).map((vector) => vector.handle), [], "no under-vector promotes floor over a sprite (#4606)");
  }
  const character = readCharacter(new BinaryReader(host.bytesOf("Chrs/rowan.tem") ?? new Uint8Array(), "Chrs/rowan.tem"));
  ok(character.ok);
  if (character.ok) {
    equal(character.value.name, "Rowan");
    deepEqual([...character.value.bodySlots], [0, 1, 1, 1, 1, 1, 1], "the hand and body slots can hold equipment");
    deepEqual(character.value.movementAnimations, ["characters/hero/walk-south.anm", "characters/hero/walk-north.anm", "characters/hero/walk-east.anm", "characters/hero/walk-west.anm", "", "", "", ""]);
  }
  const foil = readItem(new BinaryReader(host.bytesOf("Item/fencing-foil.itm") ?? new Uint8Array()));
  ok(foil.ok);
  if (foil.ok) {
    equal(foil.value.name, "Fencing Foil");
    deepEqual([...foil.value.equipSlots], [0, 0, 0, 0, 1, 0, 0, 0], "the foil goes in the right hand (item flag 4)");
    deepEqual([...foil.value.equipBonus], [0, 0, 3, 0]);
  }
  const jacket = readItem(new BinaryReader(host.bytesOf("Item/varsity-jacket.itm") ?? new Uint8Array()));
  ok(jacket.ok);
  if (jacket.ok) deepEqual([...jacket.value.equipSlots], [0, 0, 0, 0, 0, 1, 0, 0], "the jacket is body armour (item flag 5)");
  const lunch = readItem(new BinaryReader(host.bytesOf("Item/packed-lunch.itm") ?? new Uint8Array()));
  ok(lunch.ok);
  if (lunch.ok) deepEqual([lunch.value.menuUsable, lunch.value.battleUsable, lunch.value.menuUseHp, lunch.value.battleUseHp], [1, 1, 20, 20]);
  equal(utf8Decode(host.bytesOf("Prg/home-enter.prg") ?? new Uint8Array()).includes("phone_msg_1_text$"), true);
  ok(host.bytesOf("Notices/basic-demo-opening.md") !== undefined, "the notice travels with the game");

  const blank = createMemoryPlatformServices({ files: {} });
  const empty = await createNewProject(blank.fs, { gameName: "Blank", mainFile: "Blank.gam", starters: [] });
  ok(empty.ok);
  deepEqual(empty.ok ? empty.written : [], ["Main/Blank.gam"], "Blank writes only the main file; nothing of the Demo appears");
});

test("the contents summary before writing is the plan's own numbers, and the plan carries the Demo's files in order", async () => {
  const planned = planContentInstall(BUNDLED_CATALOG, ["basic-demo-opening"]);
  ok(planned.ok);
  if (!planned.ok) return;
  const text = describeContentInstall(planned.plan);
  match(text, new RegExp(`^${planned.plan.files.length} files \\(\\d+ KB\\)`));
  match(text, /random battles disabled/);
  const checked = await verifyContentInstall(planned.plan);
  ok(checked.ok);
  const contribution = contentContribution(planned.plan, checked.ok ? checked.files : undefined);
  deepEqual(contribution.files.map((file) => file.path), planned.plan.files.map((file) => file.path));
  deepEqual(contribution.main, { initBoard: "home.brd", initChar: "rowan.tem", startupPrg: "", menuPlugin: "tk3menu.dll", fightPlugin: "tk3fight.dll", fightingDisabled: 1 });
  const project = planNewProject({ gameName: "Demo", mainFile: "Demo.gam", starters: ["basic-demo"] });
  ok(project.ok);
  if (project.ok) deepEqual(project.plan.files.at(-1)?.role, "main", "the main file is still written last");
  const unavailable = packStarter({ release: "test", packs: [] }, "absent", { id: "absent", excludes: [] });
  equal(unavailable.unavailable, '"absent" is not in this release.');
  equal(unavailable.contribute, null);
});

test("every pack manifest in the repository is valid, and each file's recorded purpose and source exist", () => {
  const contentRoot = join(repoRoot, "content");
  const manifests = readdirSync(contentRoot, { recursive: true, encoding: "utf8" }).filter((entry) => entry.endsWith("pack.json"));
  ok(manifests.length >= 1);
  for (const entry of manifests) {
    const parsed = parsePackManifest(readFileSync(join(contentRoot, entry), "utf8"));
    ok(parsed.ok, parsed.ok ? "" : `${entry}: ${parsed.problems.join(" ")}`);
    if (!parsed.ok) continue;
    const manifestText = JSON.parse(JSON.stringify(parsed.manifest)) as PackManifest;
    const sources = new Set(manifestText.sources.map((source) => source.id));
    for (const file of manifestText.files) ok(sources.has(file.source), `${entry}: ${file.path}`);
    if (manifestText.kind === "demo") ok(manifestText.start !== undefined && (manifestText.state?.length ?? 0) > 0, `${entry} records its start and its persisted keys`);
  }
});
