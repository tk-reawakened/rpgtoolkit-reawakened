// Story 11.10 (T-04, T-05): the new-project model. A blank project is valid, starter contents are explicit and rights-
// cleared, nothing is ever replaced, a failure keeps what it wrote and says what is pending, and every stored reference
// resolves through the reserved folders. Each case runs on real bytes against the in-memory double.
import { test } from "node:test";
import { deepEqual, doesNotMatch, equal, match, notEqual, ok, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ASSET_FOLDERS, BinaryReader, newProjectMainFile, parse, readBoard, readCharacter, readMainFile, readTileset, tokenize, utf8Encode, writeMainFile, type AssetKind, type MainFile } from "@tk-reawakened/core";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { bindProjectFileSystem, platformError } from "@tk-reawakened/platform-services";
import {
  STARTER_DEFINITIONS,
  STARTER_ITEMS,
  parsePackManifest,
  startersWithTitle,
  createDocumentWorkspace,
  createNewProject,
  folderSafeName,
  mainFileName,
  planNewProject,
  projectLayoutOfMain,
  projectLayoutOfMainFromBytes,
  referencePath,
  reservedFolder,
  suggestedMainFile,
  validateNewProject,
  type ContentCatalog,
  type ContentPack,
  type NewProjectProgress,
  type NewProjectSettings,
  type StarterDefinition,
} from "../src/index.ts";

// The Demo sets the first board, character and start-up program itself, so it is exclusive with three plain items and has
// its own tests (content-pack.test.ts), and the pack items (extras, music) have their own tests here; "every available item"
// means every plain one.
const PACK_ITEMS = ["basic-demo", "people-creatures-extras", "music"];
const AVAILABLE = STARTER_ITEMS.filter((item) => item.unavailable === null && !PACK_ITEMS.includes(item.id)).map((item) => item.id);
const settings = (overrides: Partial<NewProjectSettings> = {}): NewProjectSettings => ({ gameName: "My Quest", mainFile: "MyQuest.gam", starters: [], ...overrides });
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
type PackFile = { readonly path: string; readonly bytes: number; readonly sha256: string };
/** Read a pack's own file list and bytes from disk, independently of the starter contribution being tested. */
function diskPack(root: string): { readonly files: readonly PackFile[]; readonly bytes: (path: string) => Uint8Array } {
  const manifest = JSON.parse(readFileSync(join(root, "pack.json"), "utf8")) as { files: readonly PackFile[] };
  return { files: manifest.files, bytes: (path) => readFileSync(join(root, "files", path)) };
}
function assertInstalled(installed: MemoryPlatformServices, written: readonly string[], pack: ReturnType<typeof diskPack>, main = "Main/MyQuest.gam"): void {
  const expected = pack.files.map((file) => file.path).sort();
  deepEqual([...written].sort(), [...expected, main].sort(), "the installed file list is exactly the manifest plus the main file");
  for (const file of pack.files) {
    const actual = installed.bytesOf(file.path);
    ok(actual !== undefined, `${file.path} is installed`);
    if (actual === undefined) continue;
    equal(actual.length, file.bytes, `${file.path} byte count`);
    equal(createHash("sha256").update(actual).digest("hex"), file.sha256, `${file.path} hash`);
    deepEqual([...actual], [...pack.bytes(file.path)], `${file.path} is installed from the pack bytes`);
  }
}

/**
 * The sentence the wizard must show for a pack, computed here from the pack's own manifest and the bytes actually installed,
 * with its own size formatting and none of the editor's code: a wrong total, count or folder tally in the display fails.
 */
function expectedPackSentence(files: readonly PackFile[], installedBytes: number): string {
  const manifestBytes = files.reduce((sum, file) => sum + file.bytes, 0);
  equal(installedBytes, manifestBytes, "the installed bytes are the manifest's bytes, so the total shown is the real total");
  const shown = manifestBytes < 1024 ? `${manifestBytes} bytes` : manifestBytes < 1024 * 1024 ? `${Math.round(manifestBytes / 1024)} KB` : `${(manifestBytes / (1024 * 1024)).toFixed(1)} MB`;
  const folders = new Map<string, number>();
  for (const file of files) folders.set(file.path.split("/")[0]!, (folders.get(file.path.split("/")[0]!) ?? 0) + 1);
  return `${files.length} files (${shown}) in ${[...folders].map(([folder, count]) => `${folder} (${count})`).join(", ")}.`;
}

function mainOf(bytes: Uint8Array | undefined): MainFile {
  if (bytes === undefined) throw new Error("no main file");
  const read = readMainFile(new BinaryReader(bytes, "Main/MyQuest.gam"));
  if (!read.ok) throw new Error(read.error.message);
  return read.value;
}

test("the optional extras pack is selectable, installs its whole manifest, and is never selected by default", async () => {
  const extra = STARTER_ITEMS.find((item) => item.id === "people-creatures-extras");
  ok(extra !== undefined && extra.unavailable === null);
  const unselected = planNewProject(settings());
  ok(unselected.ok);
  if (unselected.ok) deepEqual(unselected.plan.files.map((file) => file.path), ["Main/MyQuest.gam"]);
  const extras = diskPack(join(repoRoot, "content", "library", "people-creatures-extras"));
  equal(extras.files.length, 373, "the committed extras manifest has the reviewed 373 files");
  ok(extras.files.some((file) => file.path === "Notices/people-creatures-extras.md"));
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, settings({ starters: ["people-creatures-extras"] }));
  ok(created.ok, created.ok ? "" : created.message);
  if (created.ok) assertInstalled(host, created.written, extras);
  const blank = createMemoryPlatformServices({ files: {} });
  const blankCreated = await createNewProject(blank.fs, settings());
  ok(blankCreated.ok);
  if (blankCreated.ok) {
    deepEqual(blankCreated.written, ["Main/MyQuest.gam"]);
    equal(blank.bytesOf("Notices/people-creatures-extras.md"), undefined);
  }
  const demo = createMemoryPlatformServices({ files: {} });
  const progress: NewProjectProgress[] = [];
  const demoCreated = await createNewProject(demo.fs, settings({ starters: ["basic-demo"] }), undefined, undefined, (phase) => progress.push(phase));
  ok(demoCreated.ok, demoCreated.ok ? "" : demoCreated.message);
  const demoPack = diskPack(join(repoRoot, "content", "basic-demo", "opening"));
  if (demoCreated.ok) assertInstalled(demo, demoCreated.written, demoPack);
  const imports = progress.filter(({ label }) => label === "Importing starter content…");
  deepEqual(imports.map(({ completed, total }) => [completed, total]), demoPack.files.map((_, i) => [i, demoPack.files.length]));
  equal(progress.at(-1)?.label, "Saving the main file…");
  const both = createMemoryPlatformServices({ files: {} });
  const bothCreated = await createNewProject(both.fs, settings({ starters: ["basic-demo", "people-creatures-extras"] }));
  ok(bothCreated.ok, bothCreated.ok ? "" : bothCreated.message);
  if (bothCreated.ok) {
    deepEqual(bothCreated.written.slice().sort(), [...demoPack.files, ...extras.files].map((file) => file.path).concat("Main/MyQuest.gam").sort(), "Demo and extras together install both manifests and nothing else");
    for (const [pack, installed] of [[demoPack, both], [extras, both]] as const) {
      for (const file of pack.files) {
        const actual = installed.bytesOf(file.path);
        ok(actual !== undefined, `${file.path} is installed from the combined selection`);
        if (actual === undefined) continue;
        equal(createHash("sha256").update(actual).digest("hex"), file.sha256, `${file.path} combined hash`);
      }
    }
  }
});

test("the music and sound effects pack is selectable, installs its whole manifest beside every other choice, and sets no main-file field", async () => {
  const music = STARTER_DEFINITIONS.find((item) => item.id === "music");
  ok(music !== undefined && music.unavailable === null && music.contribute !== null, "the music item is available");
  deepEqual([...(music.excludes ?? [])], [], "it excludes nothing, so it combines with the Demo and the plain items");
  equal(music.label, "BASIC DEMO! music and sound effects");
  match(music.provenance, /^CC0-1\.0 and MIT, as recorded per file in the pack and copied to Notices\/starter-audio\.md\./);
  match(music.provenance, /Some source terms were not recorded, so the dedication holds only to the extent the project holds rights/, "the unrecorded account terms are said before the pack is chosen");
  doesNotMatch(music.provenance, /Draft content|placeholder|not for release/, "finished audio is not called a draft or a placeholder");
  const audio = diskPack(join(repoRoot, "content", "library", "starter-audio"));
  equal(audio.files.length, 28, "nine cues, eighteen effects and the notice");
  equal(audio.files.filter((file) => file.path.startsWith("Media/music/")).length, 9, "eight original cues and the owner's title theme");
  equal(audio.files.filter((file) => file.path.startsWith("Media/sfx/")).length, 18);
  ok(audio.files.some((file) => file.path === "Notices/starter-audio.md"));
  ok(audio.files.some((file) => file.path === "Media/music/title-theme.mid"), "the owner's title theme is one of the cues");
  ok(!audio.files.some((file) => file.path === "Media/music/title.mid"), "the rejected composed title study is not");

  const none = planNewProject(settings());
  ok(none.ok);
  if (none.ok) deepEqual(none.plan.files.map((file) => file.path), ["Main/MyQuest.gam"], "nothing is copied unless it is ticked");

  const alone = createMemoryPlatformServices({ files: {} });
  const aloneCreated = await createNewProject(alone.fs, settings({ starters: ["music"] }));
  ok(aloneCreated.ok, aloneCreated.ok ? "" : aloneCreated.message);
  if (!aloneCreated.ok) return;
  assertInstalled(alone, aloneCreated.written, audio);
  // What the wizard promises is the pack's own inventory and the bytes it really writes (#4861): the whole sentence, with the
  // total sized from the files that were installed, is compared with one computed here.
  const installedBytes = audio.files.reduce((sum, file) => sum + (alone.bytesOf(file.path)?.length ?? NaN), 0);
  equal(music.writes, expectedPackSentence(audio.files, installedBytes));
  equal(music.writes.match(/^28 files \((\d+) KB\) in Media \(27\), Notices \(1\)\.$/)?.[1], String(Math.round(installedBytes / 1024)), "the size shown is the installed total, to the KB");
  const supplied = readFileSync(join(repoRoot, "docs", "design", "basic-demo-title", "Neon-Classic-Rebalanced.mid"));
  deepEqual(Buffer.from(alone.bytesOf("Media/music/title-theme.mid") ?? []), supplied, "the installed title theme is the owner's supplied MIDI, byte for byte");
  const aloneMain = mainOf(alone.bytesOf("Main/MyQuest.gam"));
  for (const field of ["startupPrg", "initBoard", "initChar", "menuPlugin", "fightPlugin"] as const) equal(aloneMain[field], "", `${field} stays empty: audio changes no start`);

  // Beside the Demo and the extras: each pack contributes exactly its own manifest, and the main file is the Demo's alone.
  const demo = diskPack(join(repoRoot, "content", "basic-demo", "opening"));
  const extras = diskPack(join(repoRoot, "content", "library", "people-creatures-extras"));
  const all = createMemoryPlatformServices({ files: {} });
  const allCreated = await createNewProject(all.fs, settings({ starters: ["basic-demo", "people-creatures-extras", "music"] }));
  ok(allCreated.ok, allCreated.ok ? "" : allCreated.message);
  if (!allCreated.ok) return;
  deepEqual(allCreated.written.slice().sort(), [...demo.files, ...extras.files, ...audio.files].map((file) => file.path).concat("Main/MyQuest.gam").sort(), "the three packs install their manifests and nothing else");
  for (const pack of [demo, extras, audio]) for (const file of pack.files) {
    const actual = all.bytesOf(file.path);
    ok(actual !== undefined, `${file.path} is installed from the combined selection`);
    if (actual !== undefined) equal(createHash("sha256").update(actual).digest("hex"), file.sha256, `${file.path} combined hash`);
  }
  const demoOnly = createMemoryPlatformServices({ files: {} });
  ok((await createNewProject(demoOnly.fs, settings({ starters: ["basic-demo"] }))).ok);
  deepEqual(mainOf(all.bytesOf("Main/MyQuest.gam")), mainOf(demoOnly.bytesOf("Main/MyQuest.gam")), "adding the audio leaves the Demo's main file exactly as it was");

  // Beside the plain items: they keep their place and their references.
  const plain = createMemoryPlatformServices({ files: {} });
  const plainCreated = await createNewProject(plain.fs, settings({ starters: ["start-program", "start-board", "start-character", "builtin-menu-battle", "tiles", "music"] }));
  ok(plainCreated.ok, plainCreated.ok ? "" : plainCreated.message);
  if (!plainCreated.ok) return;
  deepEqual(plainCreated.written.slice(0, 4), ["Prg/start.prg", "Boards/start.brd", "Chrs/start.tem", "Tiles/starter.tst"], "the plain items keep their catalogue order");
  equal(plainCreated.written.at(-1), "Main/MyQuest.gam", "the main file is written last");
  deepEqual(plainCreated.written.slice(4, -1).sort(), audio.files.map((file) => file.path).sort());
  const plainMain = mainOf(plain.bytesOf("Main/MyQuest.gam"));
  deepEqual([plainMain.startupPrg, plainMain.initBoard, plainMain.initChar, plainMain.menuPlugin, plainMain.fightPlugin], ["start.prg", "start.brd", "start.tem", "tk3menu.dll", "tk3fight.dll"]);
});

test("a music pack file that already exists in the destination refuses creation and writes nothing, and the author's own files are kept", async () => {
  const mine = new Uint8Array([7, 7, 7]);
  const taken = createMemoryPlatformServices({ files: { "Media/music/town.mid": new Uint8Array([9]), "Media/music/mine.mid": mine } });
  const refused = await createNewProject(taken.fs, settings({ starters: ["music"] }));
  ok(!refused.ok && refused.reason === "conflicts");
  if (!refused.ok && refused.reason === "conflicts") deepEqual(refused.conflicts.map((conflict) => conflict.path), ["Media/music/town.mid"]);
  equal(taken.bytesOf("Main/MyQuest.gam"), undefined, "no main file was written");
  equal(taken.bytesOf("Media/music/battle.mid"), undefined, "no pack file was written");
  deepEqual([...(taken.bytesOf("Media/music/town.mid") ?? [])], [9]);
  deepEqual(taken.bytesOf("Media/music/mine.mid"), mine);

  const bystander = createMemoryPlatformServices({ files: { "Media/music/mine.mid": mine } });
  const made = await createNewProject(bystander.fs, settings({ starters: ["music"] }));
  ok(made.ok, made.ok ? "" : made.message);
  deepEqual(bystander.bytesOf("Media/music/mine.mid"), mine, "the author's own cue stays beside the library's");
  ok(bystander.bytesOf("Media/music/town.mid") !== undefined);
});

test("names: the folder-safe form drops the legacy characters and the main file gets .gam", () => {
  equal(folderSafeName("My Quest: Part 1."), "MyQuestPart1");
  equal(suggestedMainFile("My Quest"), "MyQuest.gam");
  equal(suggestedMainFile(" . "), "");
  equal(mainFileName("quest"), "quest.gam");
  equal(mainFileName("quest.GAM"), "quest.GAM");
});

test("validation names the field to blame and refuses unusable names", () => {
  deepEqual(validateNewProject(settings()), []);
  const fields = (overrides: Partial<NewProjectSettings>) => validateNewProject(settings(overrides)).map((problem) => problem.field);
  deepEqual(fields({ gameName: "  " }), ["gameName"]);
  deepEqual(fields({ gameName: "x".repeat(101) }), ["gameName"]);
  deepEqual(fields({ gameName: "..:/ " }), ["gameName"], "a name with nothing left for the folder name");
  deepEqual(fields({ gameName: "two\nlines" }), ["gameName"]);
  deepEqual(fields({ mainFile: "" }), ["mainFile"]);
  deepEqual(fields({ mainFile: "a/b.gam" }), ["mainFile"]);
  deepEqual(fields({ mainFile: "a\\b.gam" }), ["mainFile"]);
  deepEqual(fields({ mainFile: ".gam" }), ["mainFile"]);
  deepEqual(fields({ mainFile: "what?.gam" }), ["mainFile"]);
  deepEqual(fields({ mainFile: "quest .gam" }), ["mainFile"]);
  deepEqual(fields({ mainFile: "quest..gam" }), ["mainFile"]);
  deepEqual(fields({ starters: ["nope"] }), ["starters"]);
  deepEqual(fields({ starters: ["start-program", "start-program"] }), ["starters"]);
});

test("the catalogue lists every item with provenance, and the unavailable ones with their reason and nothing to build", () => {
  deepEqual(STARTER_ITEMS.map((item) => item.id), ["start-program", "start-board", "start-character", "builtin-menu-battle", "tiles", "system-programs", "music", "basic-demo", "people-creatures-extras"]);
  for (const item of STARTER_ITEMS) {
    ok(item.provenance.length > 0, `${item.id} states its provenance`);
    ok(item.writes.length > 0 && item.description.length > 0 && item.label.length > 0);
  }
  deepEqual(AVAILABLE, ["start-program", "start-board", "start-character", "builtin-menu-battle", "tiles"]);
  for (const definition of STARTER_DEFINITIONS) equal(definition.unavailable === null, definition.contribute !== null, `${definition.id}: available exactly when it can build`);
  const refused = validateNewProject(settings({ starters: ["system-programs"] }));
  deepEqual(refused.map((problem) => problem.field), ["starters"]);
  match(refused[0]!.message, /System programs is not available/);
  deepEqual(validateNewProject(settings({ starters: ["music"] })), [], "the music pack is available now that the editor can add it");
  const plan = planNewProject(settings({ starters: ["system-programs"] }));
  equal(plan.ok, false, "an unavailable item is refused, never dropped or replaced");
});

test("a blank project plans the 14 folders and Main, and only a main file", () => {
  const planned = planNewProject(settings());
  ok(planned.ok);
  const { plan } = planned;
  deepEqual(plan.folders, [...Object.values(ASSET_FOLDERS), "Main"]);
  equal(plan.folders.length, 15);
  deepEqual(plan.files.map((file) => [file.path, file.role]), [["Main/MyQuest.gam", "main"]]);
  equal(plan.mainPath, "Main/MyQuest.gam");
  equal(plan.reservedGameFolder, "Game/MyQuest");
  const main = mainOf(plan.files[0]!.bytes);
  equal(main.minor, 9);
  equal(main.gameTitle, "My Quest");
  equal(main.projectPath, "Game\\MyQuest\\");
  for (const field of ["startupPrg", "initBoard", "initChar", "menuPlugin", "fightPlugin"] as const) equal(main[field], "", `${field} is empty without starter contents`);
  equal(main.menuKey, 13);
  equal(main.movementControls, 5);
  equal(main.inputSettings, null);
  // The stored bytes are what the writer re-emits: the file round-trips.
  const rewritten = writeMainFile(main);
  ok(rewritten.ok);
  deepEqual(rewritten.value, plan.files[0]!.bytes);
  deepEqual(rewritten.warnings, [], "the writer has nothing to say about a new project's main file");
});

test("starter contents are explicit: each chosen item adds its files and its stored references, in catalogue order, main file last", () => {
  const planned = planNewProject(settings({ starters: [...AVAILABLE].reverse() }));
  ok(planned.ok);
  deepEqual(planned.plan.files.map((file) => file.path), ["Prg/start.prg", "Boards/start.brd", "Chrs/start.tem", "Tiles/starter.tst", "Main/MyQuest.gam"]);
  const main = mainOf(planned.plan.files.at(-1)!.bytes);
  deepEqual([main.startupPrg, main.initBoard, main.initChar, main.menuPlugin, main.fightPlugin], ["start.prg", "start.brd", "start.tem", "tk3menu.dll", "tk3fight.dll"]);

  const board = readBoard(new BinaryReader(planned.plan.files[1]!.bytes, "Boards/start.brd"));
  ok(board.ok, board.ok ? "" : board.error.message);
  deepEqual([board.value.sizeX, board.value.sizeY, board.value.sizeL, board.value.coordType], [20, 15, 2, 0]);
  const character = readCharacter(new BinaryReader(planned.plan.files[2]!.bytes, "Chrs/start.tem"));
  ok(character.ok, character.ok ? "" : character.error.message);
  equal(character.value.name, "Hero");
  equal(character.value.minor, 8);
  const tileset = readTileset(planned.plan.files[3]!.bytes, "Tiles/starter.tst");
  ok(tileset.ok, tileset.ok ? "" : tileset.error.message);
  deepEqual([tileset.value.detail.size, tileset.value.tiles.length], [32, 3]);
  deepEqual(tileset.value.tiles.map(({ pixels }) => Array.from(pixels.subarray(3, 6))), [[76, 131, 66], [146, 110, 74], [53, 107, 163]]);
  const program = new TextDecoder("latin1").decode(planned.plan.files[0]!.bytes);
  ok(program.includes("\r\n") && program.endsWith("\r\n"));
  ok(parse(tokenize(program)), "the start-up program is RPGCode the parser accepts");

  // Choosing one item stores only that item's references.
  const only = planNewProject(settings({ starters: ["start-program"] }));
  ok(only.ok);
  deepEqual(only.plan.files.map((file) => file.path), ["Prg/start.prg", "Main/MyQuest.gam"]);
  const alone = mainOf(only.plan.files[1]!.bytes);
  deepEqual([alone.startupPrg, alone.initBoard, alone.initChar, alone.menuPlugin], ["start.prg", "", "", ""]);
});

test("two items that write the same path are refused", () => {
  const twin = (id: string): StarterDefinition => ({ id, label: id, description: "d", writes: "w", provenance: "p", unavailable: null, contribute: () => ({ files: [{ path: "Prg/start.prg", bytes: new Uint8Array([1]) }], main: {} }) });
  const planned = planNewProject(settings({ starters: ["a", "b"] }), [twin("a"), twin("b")]);
  equal(planned.ok, false);
});

async function folderKinds(host: MemoryPlatformServices): Promise<Record<string, string>> {
  const listed = await host.fs.list("");
  if (!listed.ok) throw new Error("root unreadable");
  return Object.fromEntries(listed.value.map((entry) => [entry.name, entry.kind]));
}

test("creating a blank project makes the 14 reserved folders empty, and the main file resolves", async () => {
  const host = createMemoryPlatformServices();
  const phases = new Set<string>();
  const created = await createNewProject(host.fs, settings(), undefined, undefined, ({ label }) => phases.add(label));
  deepEqual([...phases], ["Checking the project folder…", "Creating project folders…", "Saving the main file…"]);
  deepEqual(created, { ok: true, mainPath: "Main/MyQuest.gam", written: ["Main/MyQuest.gam"] });
  const kinds = await folderKinds(host);
  for (const folder of Object.values(ASSET_FOLDERS)) equal(kinds[folder], "directory", `${folder} exists`);
  equal(kinds.Main, "directory");
  const empty = await host.fs.list("Boards");
  ok(empty.ok);
  deepEqual(empty.value, [], "an empty folder lists as empty");

  // The hosts' layout reading finds the type folders at the root, and every kind's folder resolves to a real folder.
  const layout = await projectLayoutOfMain(host.fs, "memory-project", "Main/MyQuest.gam");
  deepEqual(layout, { projectFolder: "" });
  for (const kind of Object.keys(ASSET_FOLDERS) as AssetKind[]) {
    const stat = await host.fs.stat(reservedFolder(layout, kind));
    ok(stat.ok && stat.value.kind === "directory", `${kind} resolves to ${reservedFolder(layout, kind)}`);
  }
});
test("a main-file game path resolves existing folder spelling on a case-sensitive host", async () => {
  const planned = planNewProject(settings({ gameName: "Quest" }));
  ok(planned.ok);
  const main = planned.plan.files.find((file) => file.role === "main");
  ok(main !== undefined);
  const host = createMemoryPlatformServices({
    files: {
      "Main/Quest.gam": main.bytes,
      "game/quest/Boards/Map.brd": new Uint8Array([1]),
    },
  });
  deepEqual(await projectLayoutOfMain(host.fs, "memory-project", "Main/Quest.gam"), { projectFolder: "game/quest" });
});
test("blank project paths use the canonical Main folder owner; explicit deep paths stay declared", async () => {
  const blank = writeMainFile({ ...newProjectMainFile(), projectPath: "" });
  const explicit = writeMainFile({ ...newProjectMainFile(), projectPath: "Game/Other/Deep/World" });
  ok(blank.ok && explicit.ok);
  const files = {
    "Main/root.gam": blank.value,
    "Game/Quest/Main/blank.gam": blank.value,
    "Game/Quest/Main/explicit.gam": explicit.value,
    "Game/Other/Deep/World/Bitmap/pixel.png": new Uint8Array([1]),
    "Game/Bitmap/unrelated.png": new Uint8Array([1]),
  };
  const host = createMemoryPlatformServices({ files });
  deepEqual(await projectLayoutOfMainFromBytes(host.fs, blank.value, "Main/root.gam"), { projectFolder: "" });
  deepEqual(await projectLayoutOfMainFromBytes(host.fs, blank.value, "Game/Quest/Main/blank.gam"), { projectFolder: "Game/Quest" });
  deepEqual(await projectLayoutOfMainFromBytes(host.fs, explicit.value, "Game/Quest/Main/explicit.gam"), { projectFolder: "Game/Other/Deep/World" });
});


test("strict declared layouts fail rather than assuming the root when folder listing is unreadable", async () => {
  const planned = planNewProject(settings({ gameName: "Quest" }));
  ok(planned.ok);
  const main = planned.plan.files.find((file) => file.role === "main");
  ok(main !== undefined);
  const unreadableFs = { list: async () => platformError("permission-denied", "no access") };
  await rejects(
    projectLayoutOfMainFromBytes(unreadableFs, main.bytes, "Main/Quest.gam", true),
    /Could not resolve declared game folder/,
  );
});


test("a project with every available starter item opens, and each stored reference resolves to its file", async () => {
  const host = createMemoryPlatformServices();
  const created = await createNewProject(host.fs, settings({ starters: AVAILABLE }));
  ok(created.ok);
  deepEqual(created.written, ["Prg/start.prg", "Boards/start.brd", "Chrs/start.tem", "Tiles/starter.tst", "Main/MyQuest.gam"], "the main file is written last");
  const main = mainOf(host.bytesOf(created.mainPath));
  const layout = await projectLayoutOfMain(host.fs, "memory-project", created.mainPath);
  for (const [kind, reference] of [["programs", main.startupPrg], ["boards", main.initBoard], ["characters", main.initChar]] as const) {
    const stat = await host.fs.stat(referencePath(layout, kind, reference));
    ok(stat.ok && stat.value.kind === "file", `${kind}: ${reference} resolves to ${referencePath(layout, kind, reference)}`);
  }
  // The generated main file opens as a document in the workspace, as any main file does.
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: { fs: host.fs, dialogs: host.dialogs, capabilities: host.capabilities } });
  const opened = await workspace.open(created.mainPath);
  ok(opened.ok, opened.ok ? "" : JSON.stringify(opened));
  workspace.dispose();
});

test("an existing project is never replaced: every conflict is listed and nothing at all is written", async () => {
  const existing = new Uint8Array([9, 9, 9]);
  const host = createMemoryPlatformServices({ files: { "Main/MyQuest.gam": existing, "Prg/start.prg": existing, Boards: existing, "Game/MyQuest/Boards/x.brd": existing, "notes.txt": existing } });
  const before = await folderKinds(host);
  const refused = await createNewProject(host.fs, settings({ starters: AVAILABLE }));
  ok(!refused.ok && refused.reason === "conflicts");
  deepEqual(refused.conflicts.map((conflict) => conflict.path).sort(), ["Boards", "Game/MyQuest", "Main/MyQuest.gam", "Prg/start.prg"]);
  match(refused.message, /Nothing was written/);
  deepEqual(await folderKinds(host), before, "no folder was made");
  for (const path of ["Main/MyQuest.gam", "Prg/start.prg", "Boards", "notes.txt"]) deepEqual(host.bytesOf(path), existing, `${path} is untouched`);
  equal(host.bytesOf("Chrs/start.tem"), undefined, "no starter file was written");
});

test("a byte-identical existing planned file is still refused", async () => {
  const planned = planNewProject(settings({ starters: ["start-program"] }));
  ok(planned.ok);
  const startProgram = planned.plan.files.find((file) => file.path === "Prg/start.prg")!;
  const host = createMemoryPlatformServices({ files: { "Prg/start.prg": startProgram.bytes } });
  const existing = host.bytesOf("Prg/start.prg")!;

  const refused = await createNewProject(host.fs, settings({ starters: ["start-program"] }));
  ok(!refused.ok && refused.reason === "conflicts");
  deepEqual(refused.conflicts.map((conflict) => conflict.path), ["Prg/start.prg"]);
  match(refused.conflicts[0]!.message, /already exists; the editor refuses existing files, even when their contents match/);
  match(refused.message, /Nothing was written/);
  deepEqual(host.bytesOf("Prg/start.prg"), existing);
  equal(host.bytesOf("Main/MyQuest.gam"), undefined);
});

test("ASCII-folded duplicate destination entries refuse creation before any write", async () => {
  const host = createMemoryPlatformServices({ files: { "Main/keep.txt": new Uint8Array([7]), "Notes/keep.txt": new Uint8Array([7]) } });
  const originalList = host.fs.list;
  const storage = bindProjectFileSystem("memory-project", {
    ...host.fs,
    list: async (path) => {
      const listed = await originalList(path);
      if (path !== "" || !listed.ok) return listed;
      return { ok: true, value: [...listed.value, { name: "main", kind: "directory" }] };
    },
  });
  const before = await folderKinds(host);
  const refused = await createNewProject(storage, settings());
  ok(!refused.ok && refused.reason === "failed");
  match(refused.message, /Main and main have the same case-insensitive name/);
  deepEqual(await folderKinds(host), before);
  equal(host.bytesOf("Main/MyQuest.gam"), undefined);
});

test("a Game symbolic link refuses project creation before any write", async () => {
  const host = createMemoryPlatformServices({ files: { "Notes/keep.txt": new Uint8Array([7]) } });
  const originalList = host.fs.list;
  const storage = bindProjectFileSystem("memory-project", {
    ...host.fs,
    list: async (path) => {
      const listed = await originalList(path);
      if (path !== "" || !listed.ok) return listed;
      return { ok: true, value: [...listed.value, { name: "Game", kind: "link" }] };
    },
  });
  const before = await folderKinds(host);
  const refused = await createNewProject(storage, settings());
  ok(!refused.ok && refused.reason === "conflicts");
  deepEqual(refused.conflicts.map((conflict) => conflict.path), ["Game"]);
  deepEqual(await folderKinds(host), before);
  equal(host.bytesOf("Main/MyQuest.gam"), undefined);
});

test("a conflicting main file stops creation, and a differently-cased reserved folder is refused for case-sensitive consumers", async () => {
  const existing = new Uint8Array([1]);
  const clash = createMemoryPlatformServices({ files: { "main/myquest.GAM": existing } });
  const refusedMain = await createNewProject(clash.fs, settings());
  ok(!refusedMain.ok && refusedMain.reason === "conflicts", "names compare ASCII-folded");
  deepEqual(clash.bytesOf("main/myquest.GAM"), existing);

  const host = createMemoryPlatformServices({ files: { "boards/keep.brd": existing, "notes.txt": existing } });
  const originalList = host.fs.list;
  const caseSensitiveStorage = bindProjectFileSystem("memory-project", {
    ...host.fs,
    list: async (path) => {
      if (path !== "") {
        const root = await originalList("");
        if (!root.ok) return root;
        if (!root.value.some((entry) => entry.name === path)) return platformError("not-found", `${path} does not exist`);
      }
      return originalList(path);
    },
  });
  const consumerLookup = await caseSensitiveStorage.list("Boards");
  ok(!consumerLookup.ok && consumerLookup.error.code === "not-found", "canonical consumer lookup cannot see the lowercase folder");
  const before = await folderKinds(host);
  const created = await createNewProject(caseSensitiveStorage, settings({ starters: ["start-board"] }));
  ok(!created.ok && created.reason === "conflicts");
  deepEqual(created.conflicts.map(({ path }) => path), ["boards"]);
  match(created.conflicts[0]!.message, /reserved folder Boards.*case-sensitive storage/);
  match(created.message, /Nothing was written/);
  deepEqual(await folderKinds(host), before, "preflight makes no folders");
  deepEqual(host.bytesOf("boards/keep.brd"), existing);
  deepEqual(host.bytesOf("boards/start.brd"), undefined);
  deepEqual(host.bytesOf("Main/MyQuest.gam"), undefined);
  deepEqual(host.bytesOf("notes.txt"), existing, "an unrelated file in the destination stays");
});
test("nested starter paths resolve every component with ASCII-folded spelling and refuse nested collisions", async () => {
  const nested: StarterDefinition[] = [{
    id: "nested", label: "Nested", description: "Nested starter", writes: "Prg/tools/start.prg",
    provenance: "Written for this project; MIT.", unavailable: null,
    contribute: () => ({ files: [{ path: "Prg/tools/start.prg", bytes: new Uint8Array([1, 2, 3]) }], main: {} }),
  }];
  const existing = new Uint8Array([9]);
  const collision = createMemoryPlatformServices({ files: { "pRG/TOOLS/START.PRG": existing } });
  const refused = await createNewProject(collision.fs, settings({ starters: ["nested"] }), nested);
  ok(!refused.ok && refused.reason === "conflicts");
  deepEqual(refused.conflicts.map(({ path }) => path), ["pRG", "pRG/TOOLS/START.PRG"], "both reserved-folder casing and the nested file collision are detected");
  deepEqual(collision.bytesOf("pRG/TOOLS/START.PRG"), existing);
  equal(collision.bytesOf("Main/MyQuest.gam"), undefined);

  const host = createMemoryPlatformServices({ files: { "Prg/TOOLS/keep.txt": existing } });
  const created = await createNewProject(host.fs, settings({ starters: ["nested"] }), nested);
  ok(created.ok);
  deepEqual(created.written, ["Prg/TOOLS/start.prg", "Main/MyQuest.gam"]);
  deepEqual(host.bytesOf("Prg/TOOLS/keep.txt"), existing);
  const fresh = createMemoryPlatformServices();
  const nestedCreated = await createNewProject(fresh.fs, settings({ starters: ["nested"] }), nested);
  ok(nestedCreated.ok);
  deepEqual(nestedCreated.written, ["Prg/tools/start.prg", "Main/MyQuest.gam"]);
  const nestedFolder = await fresh.fs.stat("Prg/tools");
  ok(nestedFolder.ok && nestedFolder.value.kind === "directory");
});

test("planned starter ancestor case variants are refused before any writes", async () => {
  const variants: StarterDefinition[] = [
    {
      id: "nested-a", label: "Nested A", description: "First nested starter", writes: "Prg/tools/a.prg",
      provenance: "Written for this project; MIT.", unavailable: null,
      contribute: () => ({ files: [{ path: "Prg/tools/a.prg", bytes: new Uint8Array([1]) }], main: {} }),
    },
    {
      id: "nested-b", label: "Nested B", description: "Second nested starter", writes: "prg/other/b.prg",
      provenance: "Written for this project; MIT.", unavailable: null,
      contribute: () => ({ files: [{ path: "prg/other/b.prg", bytes: new Uint8Array([2]) }], main: {} }),
    },
  ];
  const host = createMemoryPlatformServices();
  const refused = await createNewProject(host.fs, settings({ starters: ["nested-a", "nested-b"] }), variants);
  ok(!refused.ok && refused.reason === "invalid");
  ok(refused.problems.some(({ message }) => message.includes("Prg") && message.includes("prg")));
  equal(host.bytesOf("Prg/tools/a.prg"), undefined);
  equal(host.bytesOf("prg/other/b.prg"), undefined);
  equal(host.bytesOf("Main/MyQuest.gam"), undefined);
  const firstFolder = await host.fs.stat("Prg");
  const secondFolder = await host.fs.stat("prg");
  ok(!firstFolder.ok && !secondFolder.ok, "refusal creates neither spelling of the ambiguous directory");
});

test("a planned starter file cannot alias another starter's directory ancestor", async () => {
  const file = (id: string, path: string): StarterDefinition => ({
    id, label: id, description: "Starter", writes: path,
    provenance: "Written for this project; MIT.", unavailable: null,
    contribute: () => ({ files: [{ path, bytes: new Uint8Array([1]) }], main: {} }),
  });
  const definitions = [
    [file("file", "Prg/tools"), file("nested", "Prg/TOOLS/start.prg")],
    [file("nested", "Prg/TOOLS/start.prg"), file("file", "Prg/tools")],
  ];
  for (const starters of definitions) {
    const host = createMemoryPlatformServices();
    const planned = planNewProject(settings({ starters: starters.map(({ id }) => id) }), starters);
    ok(!planned.ok);
    ok(planned.problems[0]!.message.includes("file") && planned.problems[0]!.message.includes("folder"));

    const refused = await createNewProject(host.fs, settings({ starters: starters.map(({ id }) => id) }), starters);
    ok(!refused.ok && refused.reason === "invalid");
    equal(host.bytesOf("Prg/tools"), undefined);
    equal(host.bytesOf("Prg/TOOLS/start.prg"), undefined);
    equal(host.bytesOf("Main/MyQuest.gam"), undefined);
    const projectFolder = await host.fs.stat("Prg");
    ok(!projectFolder.ok, "the invalid plan creates no folder");
  }
});

test("starters cannot alias the generated main file or use it as a folder", async () => {
  for (const path of ["Main/MyQuest.gam", "Main/MYQUEST.gam/start.prg"]) {
    const starter: StarterDefinition = {
      id: "collision", label: "Collision", description: "Starter", writes: path,
      provenance: "Written for this project; MIT.", unavailable: null,
      contribute: () => ({ files: [{ path, bytes: new Uint8Array([1]) }], main: {} }),
    };
    const host = createMemoryPlatformServices();
    const result = await createNewProject(host.fs, settings({ starters: ["collision"] }), [starter]);
    ok(!result.ok && result.reason === "invalid");
    equal(host.bytesOf(path), undefined);
    ok(!(await host.fs.stat("Main")).ok);
  }
});

test("nested starter paths refuse an incompatible intermediate file before writing", async () => {
  const nested: StarterDefinition[] = [{
    id: "nested", label: "Nested", description: "Nested starter", writes: "Prg/tools/start.prg",
    provenance: "Written for this project; MIT.", unavailable: null,
    contribute: () => ({ files: [{ path: "Prg/tools/start.prg", bytes: new Uint8Array([1]) }], main: {} }),
  }];
  const existing = new Uint8Array([9]);
  const host = createMemoryPlatformServices({ files: { "Prg/tools": existing } });
  const refused = await createNewProject(host.fs, settings({ starters: ["nested"] }), nested);
  ok(!refused.ok && refused.reason === "conflicts");
  deepEqual(refused.conflicts.map(({ path }) => path), ["Prg/tools"]);
  deepEqual(host.bytesOf("Prg/tools"), existing);
  equal(host.bytesOf("Main/MyQuest.gam"), undefined);
});

/** A storage that fails the nth write (counting from 1) and every one after it, to stop a creation part-way. */
function failingFrom(host: MemoryPlatformServices, nth: number) {
  let writes = 0;
  const failure = () => platformError("io-error", "the disk is full");
  const storage = bindProjectFileSystem("memory-project", {
    ...host.fs,
    write: async (path, bytes) => {
      writes += 1;
      return writes >= nth ? failure() : host.fs.write(path, bytes);
    },
  });
  return storage;
}

test("a failed creation keeps written files and refuses them on retry until the author removes them", async () => {
  const bystander = new Uint8Array([4, 2]);
  const host = createMemoryPlatformServices({ files: { "notes.txt": bystander } });
  const failed = await createNewProject(failingFrom(host, 3), settings({ starters: AVAILABLE }));
  ok(!failed.ok && failed.reason === "failed");
  deepEqual(failed.written, ["Prg/start.prg", "Boards/start.brd"]);
  deepEqual(failed.pending, ["Chrs/start.tem", "Tiles/starter.tst", "Main/MyQuest.gam"], "the failed item comes first, and the main file is still pending");
  match(failed.message, /Could not write Chrs\/start\.tem: the disk is full/);
  match(failed.message, /Written: Prg\/start\.prg, Boards\/start\.brd\./);
  match(failed.message, /Nothing that existed before was changed/);
  equal(host.bytesOf("Main/MyQuest.gam"), undefined, "no main file points at a half-written project");
  deepEqual(host.bytesOf("notes.txt"), bystander);

  const blocked = await createNewProject(host.fs, settings({ starters: AVAILABLE }));
  ok(!blocked.ok && blocked.reason === "conflicts");
  deepEqual(blocked.conflicts.map((conflict) => conflict.path), ["Prg/start.prg", "Boards/start.brd"]);
  match(blocked.message, /Nothing was written/);
  ok((await host.fs.delete("Prg/start.prg")).ok);
  ok((await host.fs.delete("Boards/start.brd")).ok);

  const again = await createNewProject(host.fs, settings({ starters: AVAILABLE }));
  ok(again.ok, again.ok ? "" : again.message);
  deepEqual(again.written, ["Prg/start.prg", "Boards/start.brd", "Chrs/start.tem", "Tiles/starter.tst", "Main/MyQuest.gam"]);
  notEqual(host.bytesOf("Main/MyQuest.gam"), undefined);
});

test("a failed folder creation writes no file and says so; an unreadable destination is a failure that changes nothing", async () => {
  const host = createMemoryPlatformServices();
  const folderFails = bindProjectFileSystem("memory-project", { ...host.fs, createFolder: async () => platformError("permission-denied", "read-only") });
  const failed = await createNewProject(folderFails, settings({ starters: ["start-program"] }));
  ok(!failed.ok && failed.reason === "failed");
  deepEqual(failed.written, []);
  deepEqual(failed.pending, ["Prg/start.prg", "Main/MyQuest.gam"]);
  match(failed.message, /Could not create the folder Tiles: read-only/);
  deepEqual(await folderKinds(host), {}, "nothing reached the destination");

  const unreadable = bindProjectFileSystem("memory-project", { ...host.fs, list: async () => platformError("permission-denied", "no access") });
  const refused = await createNewProject(unreadable, settings());
  ok(!refused.ok && refused.reason === "failed");
  match(refused.message, /Could not read the destination folder: no access/);
});

test("an invalid answer is refused before the destination is read", async () => {
  let reads = 0;
  const host = createMemoryPlatformServices();
  const watching = bindProjectFileSystem("memory-project", { ...host.fs, list: async (path) => { reads += 1; return host.fs.list(path); } });
  const refused = await createNewProject(watching, settings({ gameName: "" }));
  ok(!refused.ok && refused.reason === "invalid");
  equal(refused.problems[0]!.field, "gameName");
  equal(reads, 0);
});

test("an existing empty file is never replaced, and a failed write deletes nothing it cannot prove it owns", async () => {
  // The author's own empty file is data: it is a conflict, and it is still there afterwards.
  const host = createMemoryPlatformServices({ files: { "Main/MyQuest.gam": new Uint8Array(0), "Prg/start.prg": new Uint8Array(0) } });
  const refused = await createNewProject(host.fs, settings({ starters: ["start-program"] }));
  ok(!refused.ok && refused.reason === "conflicts");
  deepEqual(refused.conflicts.map((conflict) => conflict.path), ["Prg/start.prg", "Main/MyQuest.gam"]);
  match(refused.conflicts[0]!.message, /already exists; the editor refuses existing files, even when their contents match/);
  match(refused.message, /Nothing was written/);
  deepEqual(host.bytesOf("Main/MyQuest.gam"), new Uint8Array(0), "the empty file is untouched");
  deepEqual(host.bytesOf("Prg/start.prg"), new Uint8Array(0));
  equal((await host.fs.stat("Boards")).ok, false, "no folder was made");
});

test("a failed write never deletes a file another writer created at the same path after the preflight", async () => {
  const host = createMemoryPlatformServices();
  let failed = false;
  const concurrent = bindProjectFileSystem("memory-project", {
    ...host.fs,
    write: async (path, bytes) => {
      if (failed) return host.fs.write(path, bytes);
      failed = true;
      // Another writer puts its own empty file at the path after the preflight found none, then our write fails.
      host.seed(path, new Uint8Array(0));
      return platformError("io-error", "the disk is full");
    },
  });
  const result = await createNewProject(concurrent, settings({ starters: ["start-program"] }));
  ok(!result.ok && result.reason === "failed");
  deepEqual(host.bytesOf("Prg/start.prg"), new Uint8Array(0), "the other writer's file is still there");
  match(result.message, /An empty file is at Prg\/start\.prg; the editor deletes nothing here/);
  match(result.message, /Remove it yourself before running the wizard again/);
  equal(/was removed/.test(result.message), false, "the failure never claims to have deleted anything");
});

test("a failed write keeps partly written content and says so instead of deleting it", async () => {
  const host = createMemoryPlatformServices();
  let write = 0;
  const partial = bindProjectFileSystem("memory-project", {
    ...host.fs,
    write: async (path, bytes) => {
      write += 1;
      if (write !== 1) return host.fs.write(path, bytes);
      await host.fs.write(path, new Uint8Array([7]));
      return platformError("io-error", "the disk is full");
    },
  });
  const half = await createNewProject(partial, settings({ starters: ["start-program"] }));
  ok(!half.ok && half.reason === "failed");
  deepEqual(host.bytesOf("Prg/start.prg"), new Uint8Array([7]), "existing content is kept, never deleted");
  match(half.message, /A partly written file is at Prg\/start\.prg and is kept; the editor deletes nothing here/);
  deepEqual(half.written, []);
  deepEqual(half.pending, ["Prg/start.prg", "Main/MyQuest.gam"]);
});

test("an interrupted browser write leaves an empty file; all files from the failed attempt must be removed before retry", async () => {
  const host = createMemoryPlatformServices({ files: { "notes.txt": new Uint8Array([4, 2]) } });
  let attempts = 0;
  const createsThenFails = bindProjectFileSystem("memory-project", {
    ...host.fs,
    write: async (path, bytes) => {
      attempts += 1;
      if (attempts !== 2) return host.fs.write(path, bytes);
      // A browser creates the file before it commits any content, so a failed write leaves it empty.
      await host.fs.write(path, new Uint8Array(0));
      return platformError("io-error", "the disk is full");
    },
  });
  const failed = await createNewProject(createsThenFails, settings({ starters: ["start-program", "start-board"] }));
  ok(!failed.ok && failed.reason === "failed");
  deepEqual(failed.written, ["Prg/start.prg"]);
  deepEqual(failed.pending, ["Boards/start.brd", "Main/MyQuest.gam"]);
  deepEqual(host.bytesOf("Boards/start.brd"), new Uint8Array(0), "the empty file the failed write left stays: ownership is not provable");

  // Every file already written or left by the failed run is refused; remove all listed paths before retrying.
  const blocked = await createNewProject(host.fs, settings({ starters: ["start-program", "start-board"] }));
  ok(!blocked.ok && blocked.reason === "conflicts");
  deepEqual(blocked.conflicts.map((conflict) => conflict.path), ["Prg/start.prg", "Boards/start.brd"]);
  match(blocked.conflicts[1]!.message, /already exists; the editor refuses existing files/);
  ok((await host.fs.delete("Prg/start.prg")).ok);
  ok((await host.fs.delete("Boards/start.brd")).ok);

  const again = await createNewProject(host.fs, settings({ starters: ["start-program", "start-board"] }));
  ok(again.ok, again.ok ? "" : again.message);
  deepEqual(again.written, ["Prg/start.prg", "Boards/start.brd", "Main/MyQuest.gam"]);
});




test("a host payload lets the Demo carry the title, verified before anything is written", async () => {
  const program = { path: "Prg/title.prg", bytes: utf8Encode("END\n") };
  const notice = { path: "Notices/basic-demo-title.md", bytes: utf8Encode("# title\n") };
  const entry = (file: { path: string; bytes: Uint8Array }) => ({ path: file.path, bytes: file.bytes.byteLength, sha256: createHash("sha256").update(file.bytes).digest("hex"), purpose: "the title program", source: "authored" });
  const parsed = parsePackManifest(JSON.stringify({
    schema: "tkr.content-pack", schemaVersion: 1, id: "basic-demo-title", version: "1.0.0", kind: "library", title: "Title", summary: "The title.",
    dependsOn: [], compatibility: { tileSize: null, actorCell: null, view: null, notes: "" },
    licences: [{ id: "mit", spdx: "MIT", statement: "MIT" }],
    sources: [{ id: "authored", method: "manual", tool: null, terms: null, inputs: [], modifications: "none", licence: "mit" }],
    files: [entry(notice), entry(program)],
  }));
  if (!parsed.ok) throw new Error(parsed.problems.join(" "));
  let reads = 0;
  const title: ContentPack = {
    manifest: parsed.manifest,
    read: (path) => (path === notice.path ? notice.bytes : undefined),
    deferred: new Set([program.path]),
    readDeferred: async (path) => { reads += 1; return path === program.path ? program.bytes : undefined; },
  };
  const catalog: ContentCatalog = { release: "test", packs: [title] };
  const starters = startersWithTitle(catalog);
  // Planning stays pure before verification: embedded files plan, the deferred program waits for the verified install.
  const preview = planNewProject(settings({ starters: ["basic-demo"] }), starters);
  ok(preview.ok, preview.ok ? "" : preview.problems.map((problem) => problem.message).join(" "));
  if (preview.ok) {
    const plannedPaths = preview.plan.files.filter((file) => file.role === "starter").map((file) => file.path);
    ok(plannedPaths.includes(notice.path), "the title's embedded files plan");
    ok(plannedPaths.includes("Boards/home.brd"), "the Demo's own board plans");
    ok(!plannedPaths.includes(program.path), "the deferred program is not invented at plan time");
    deepEqual(preview.plan.deferred, [program.path], "the plan names the deferred path instead of pretending it is written");
    equal(preview.plan.files.at(-1)?.role, "main");
  }
  const demo = starters.find((item) => item.id === "basic-demo");
  ok(demo !== undefined && demo.unavailable === null && demo.contribute !== null, "the Demo item carries the title");
  match(demo?.label ?? "", /title screen/);
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, settings({ starters: ["basic-demo"] }), starters);
  ok(created.ok, created.ok ? "" : created.message);
  if (!created.ok) return;
  deepEqual(host.bytesOf(program.path), program.bytes, "the verified payload bytes become the project's title program");
  deepEqual(host.bytesOf(notice.path), notice.bytes);
  equal(mainOf(host.bytesOf(created.mainPath)).startupPrg, "title.prg", "the title is the start-up program");
  ok(created.written.includes("Boards/home.brd"), "the Demo's own files are still installed");
  equal(reads, 1, "the payload is read once, by verification");

  // A catalog without a payload reader cannot offer the combination and keeps the plain Demo. Omit the optional reader
  // rather than assigning undefined, which exactOptionalPropertyTypes refuses.
  const noReader = { manifest: title.manifest, read: (path: string) => title.read(path), deferred: new Set([program.path]) };
  const plain = startersWithTitle({ release: "test", packs: [noReader] });
  equal(plain.find((item) => item.id === "basic-demo")?.label.includes("title screen"), false);
  const withoutReader = createMemoryPlatformServices({ files: {} });
  const failed = await createNewProject(withoutReader.fs, settings({ starters: ["basic-demo"] }), startersWithTitle({ release: "test", packs: [noReader] }));
  ok(failed.ok, "the plain Demo still creates a project");
  equal(failed.ok ? mainOf(withoutReader.bytesOf(failed.mainPath)).startupPrg : "unexpected", "");
});

test("a deferred contribution that was never verified is refused and cannot hide a path conflict", async () => {
  const custom = (deferred: readonly string[]): StarterDefinition => ({
    id: "custom-deferred", label: "Custom deferred", description: "A test item.", writes: "Its deferred files.",
    provenance: "Test.", unavailable: null, excludes: [],
    contribute: () => ({ files: [], deferred, main: {} }),
  });
  const second = (): StarterDefinition => ({ ...custom(["Prg/later.prg"]), id: "custom-deferred-two" });
  const twice = planNewProject(settings({ starters: ["custom-deferred", "custom-deferred-two"] }), [custom(["Prg/later.prg"]), second()]);
  ok(!twice.ok, "two items that defer the same path are refused even before verification");
  if (!twice.ok) match(twice.problems[0]!.message, /both write Prg\/later\.prg/);
  const reserved = planNewProject(settings({ starters: ["custom-deferred"] }), [custom(["Boards"])]);
  ok(!reserved.ok, "a deferred path that collides with a reserved folder is refused at plan time");
  if (!reserved.ok) match(reserved.problems[0]!.message, /Boards/);
  const mainClash = planNewProject(settings({ starters: ["custom-deferred"] }), [custom(["Main/MyQuest.gam"])]);
  ok(!mainClash.ok, "a deferred path that collides with the main file is refused at plan time");
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, settings({ starters: ["custom-deferred"] }), [custom(["Prg/later.prg"])]);
  ok(!created.ok && created.reason === "failed", "creation refuses a deferred contribution that was not verified");
  if (!created.ok) match(created.message, /Prg\/later\.prg as deferred and did not verify it/);
  equal(host.bytesOf("Main/MyQuest.gam"), undefined, "nothing was written");
});
