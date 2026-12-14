// Story 33.2 (#4380): the BASIC DEMO opening through the ordinary path. The real new-project path writes the demo pack,
// a creator changes a dialogue line through the program document and saves, the project is reopened, packaged through
// the ordinary exporter, and the exact exported bytes are played with no source project in reach. Gear and the
// message/objective records survive the stock menu's save and a load in a second session, and Blank still writes only its
// main file. These cases boot the real engine several times, so each runs in a few seconds; that is the point — a
// per-tick unit test cannot prove project creation → saved edit → export → isolated play → save/load.
//
// fast-test exception (AGENTS.md "Tests stay fast"; docs/guardrails.md#logging-exceptions): each case boots the real engine
// and packaging path (about 1.1 s and 3.0 s observed). Permanent exception: these are this story's cross-layer acceptance
// proofs, and a sub-second unit test would not exercise them; bound 6,000 ms per case. Cited in PR #4561.
import { test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { platformOk } from "@tk-reawakened/platform-services";
import { BinaryReader, loadPackage, readDistributionManifest, readMainFile, utf8Decode } from "@tk-reawakened/core";
import {
  STARTER_DEFINITIONS,
  createDocumentWorkspace,
  createNewProject,
  prepareGamePackage,
  type NewProjectSettings,
  type ProgramDocument,
} from "@tk-reawakened/editor-model";
import { startGameSession, type GameSession, type SaveLoadBlobHost } from "@tk-reawakened/runner-harness";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const PACK = join(repoRoot, "content", "basic-demo", "opening", "files");

/** The host-supplied files a real player has: the stock packages, the fonts and the cursor maps. */
function bundledFiles(): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>();
  const walk = (directory: string, prefix: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const key = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(path, key);
      else files.set(key, new Uint8Array(readFileSync(path)));
    }
  };
  for (const folder of ["media/fonts", "media/cursors", "stock"]) walk(join(repoRoot, folder), folder);
  return files;
}
const BUNDLED = bundledFiles();

/** The paths the Demo pack writes, listed from the committed pack. */
function packPaths(): string[] {
  const paths: string[] = [];
  const walk = (relative: string): void => {
    for (const entry of readdirSync(join(PACK, relative), { withFileTypes: true })) {
      const next = relative === "" ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else paths.push(next);
    }
  };
  walk("");
  return paths;
}
const PACK_PATHS = packPaths();

async function projectFiles(host: MemoryPlatformServices, mainPath: string): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const [path, bytes] of (await host.fs.read(mainPath)).ok ? [[mainPath, host.bytesOf(mainPath)!] as const] : []) files.set(path, bytes);
  for (const path of PACK_PATHS) {
    const bytes = host.bytesOf(path);
    if (bytes !== undefined) files.set(path, bytes);
  }
  return files;
}

function settings(overrides: Partial<NewProjectSettings> = {}): NewProjectSettings {
  return { gameName: "BASIC DEMO", mainFile: "Demo.gam", starters: ["basic-demo"], ...overrides };
}

/** Create the Demo the way the wizard does, on the in-memory host. */
async function createDemo(overrides: Partial<NewProjectSettings> = {}): Promise<{ host: MemoryPlatformServices; mainPath: string }> {
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, settings(overrides), STARTER_DEFINITIONS);
  if (!created.ok) throw new Error(created.message);
  return { host, mainPath: created.mainPath };
}

async function boot(host: MemoryPlatformServices, mainPath: string, blobs?: SaveLoadBlobHost): Promise<GameSession> {
  const files = await projectFiles(host, mainPath);
  return startGameSession({ files, mainFile: mainPath, bundled: BUNDLED, ...(blobs === undefined ? {} : { blobs }) });
}

/** Read through the opening's message-window beats, as a player pressing the confirm key would. */
async function skipOpening(session: GameSession): Promise<void> {
  if (session.tick() === 0) await session.advance(20);
  for (let beat = 0; beat < 10 && session.globals()["demo_opening_done"] !== 1; beat += 1) {
    session.press("ENTER", "Enter");
    await session.advance(20);
  }
  await session.advance(20);
}

/** Press the menu key until the stock menu is open, closing anything the same press opened inside it. */
async function openMenu(session: GameSession): Promise<void> {
  for (let press = 0; press < 12 && session.menuScreens() > 0; press += 1) {
    session.press("ESC", "Escape");
    await session.advance(10);
  }
  for (let press = 0; press < 12 && session.menuScreens() === 0; press += 1) {
    session.press("ENTER", "Enter");
    await session.advance(15);
  }
  while (session.menuScreens() > 1) {
    session.press("ESC", "Escape");
    await session.advance(15);
  }
}

/** Open the stock menu, choose Save → New save, and name the save with the prompt's confirm key. */
async function saveAtTheMenu(session: GameSession, name: string): Promise<void> {
  await openMenu(session);
  for (let down = 0; down < 3; down += 1) {
    session.press("ArrowDown", "ArrowDown");
    await session.advance(15);
  }
  session.press("ENTER", "Enter");
  await session.advance(15);
  session.press("ENTER", "Enter");
  await session.advance(15);
  session.press("ENTER", "Enter", name);
  await session.advance(25);
  session.press("ESC", "Escape");
  await session.advance(15);
}

/** Open the stock menu's Equip screen and remove the right-hand item, as a player would. */
async function unequipRightHandAtTheMenu(session: GameSession): Promise<void> {
  await openMenu(session);
  session.press("ArrowDown", "ArrowDown");
  await session.advance(15);
  session.press("ENTER", "Enter");
  await session.advance(20);
  session.press("ENTER", "Enter");
  await session.advance(20);
  for (let down = 0; down < 2; down += 1) {
    session.press("ArrowDown", "ArrowDown");
    await session.advance(15);
  }
  session.press("ENTER", "Enter");
  await session.advance(20);
  session.press("ENTER", "Enter");
  await session.advance(30);
  for (let press = 0; press < 4; press += 1) {
    session.press("ESC", "Escape");
    await session.advance(15);
  }
}

/** Open the stock menu, choose Load, and load the save the list shows first. */
async function loadAtTheMenu(session: GameSession): Promise<void> {
  await openMenu(session);
  for (let down = 0; down < 4; down += 1) {
    session.press("ArrowDown", "ArrowDown");
    await session.advance(15);
  }
  session.press("ENTER", "Enter");
  await session.advance(20);
  session.press("ENTER", "Enter");
  await session.advance(40);
}

const OPENING_KEYS = ["demo_opening_done", "phone_msg_count", "phone_msg_1_from", "phone_msg_1_text", "phone_msg_2_from", "phone_msg_2_text", "phone_msg_3_from", "phone_msg_3_text", "quest_main_stage", "quest_main_title", "quest_main_objective"];

function openingRecords(session: GameSession): Record<string, unknown> {
  const globals = session.globals();
  return Object.fromEntries(OPENING_KEYS.map((key) => [key, globals[key]]));
}

function equippedSlots(session: GameSession): string[] {
  return session.state().inventory.equipment.map((entry) => entry.slot).sort();
}

/** The home's music plays, looping, from the board's own music field (docs/design/basic-demo/opening-contract.md#home-music). */
function assertHomeMusic(session: GameSession, when: string): void {
  const music = session.state().audio.tracks.find((entry) => entry.name === "music");
  deepEqual(
    { file: music?.file, state: music?.state, loop: music?.voices[0]?.loop },
    { file: "media/music/home.mid", state: "playing", loop: true },
    when,
  );
}

function itemCount(session: GameSession, source: string): number {
  return session.state().inventory.items.filter((entry) => entry.source === source).reduce((sum, entry) => sum + entry.quantity, 0);
}

test("the wizard's Demo plays with real gear and a saved message; an edited line survives save, reopen and isolated export", async () => {
  // 1. The ordinary new-project path writes the pack.
  const { host, mainPath } = await createDemo();
  equal(mainPath, "Main/Demo.gam");
  const main = readMainFile(new BinaryReader(host.bytesOf(mainPath) ?? new Uint8Array(), mainPath));
  ok(main.ok);
  if (main.ok) equal(main.value.fightingDisabled, 1, "the whole game has random battles disabled");

  // 2. A creator edits one dialogue line through the real program document and saves it.
  const workspace = createDocumentWorkspace({ projectId: "memory-project", services: host });
  const opened = await workspace.open("Prg/home-enter.prg");
  ok(opened.ok, opened.ok ? "" : "message" in opened.error ? opened.error.message : opened.error.error.message);
  if (!opened.ok) return;
  const document = opened.document as unknown as ProgramDocument;
  const text = document.getSnapshot().text;
  match(text, /phone_msg_1_text\$ = "hey\. remember me\? from high school\?"/);
  const edited = text.replace("Warrior Two, specifically.", "Warrior Two, specifically. Namaste.");
  ok(edited !== text);
  ok(document.apply({ type: "edit-text", edits: [{ from: 0, to: text.length, text: edited }] }).ok);
  ok((await document.save()).ok);
  ok(utf8Decode(host.bytesOf("Prg/home-enter.prg") ?? new Uint8Array()).includes("Namaste"), "the edit reached the saved file");
  workspace.dispose();

  // 3. Reopen the saved project: the saved edit is what plays, with the gear and records the opening sets.
  const reopened = await boot(host, mainPath);
  await reopened.advance(30);
  equal(reopened.globals()["demo_opening_done"] ?? 0, 0, "the opening is still on its first lines");
  assertHomeMusic(reopened, "the music starts on arrival, under the opening");
  const beat = async (session: GameSession, wanted: string): Promise<void> => {
    for (let press = 0; press < 8 && !session.drawnText().some((line) => line.includes(wanted)); press += 1) {
      session.press("ENTER", "Enter");
      await session.advance(20);
    }
    ok(session.drawnText().some((line) => line.includes(wanted)), `${wanted}: ${JSON.stringify(session.drawnText())}`);
  };
  await beat(reopened, "Namaste");
  await beat(reopened, "Destiny: hey. remember me?");
  await skipOpening(reopened);
  deepEqual(reopened.diagnostics(), []);
  equal(reopened.board(), "boards/home.brd");
  assertHomeMusic(reopened, "the music keeps playing after the opening");
  deepEqual(equippedSlots(reopened), ["body", "right-hand"], "the foil and jacket are equipped");
  deepEqual(openingRecords(reopened), {
    demo_opening_done: 1,
    phone_msg_count: 3,
    phone_msg_1_from: "Destiny",
    phone_msg_1_text: "hey. remember me? from high school?",
    phone_msg_2_from: "Destiny",
    phone_msg_2_text: "your mum. anyway the main macguffin is missing",
    phone_msg_3_from: "Destiny",
    phone_msg_3_text: "no i work at the council now. we've put it on the website",
    quest_main_stage: 1,
    quest_main_title: "The Main MacGuffin Is Missin'",
    quest_main_objective: "Destiny says the school mascot is missing. Take Mum's Packed Lunch, then look into it.",
  });

  // 4. Export through the ordinary packaging path, then play only the archive's own bytes.
  const exportHost = createMemoryPlatformServices({ files: {} });
  for (const [path, bytes] of await projectFiles(host, mainPath)) exportHost.seed(path, bytes);
  const exportWorkspace = createDocumentWorkspace({ projectId: "memory-project", services: exportHost });
  const outcome = await prepareGamePackage({
    projectId: "memory-project",
    signal: new AbortController().signal,
    checkInputState: null,
    workspace: exportWorkspace,
    services: {
      fs: exportHost.fs,
      packageExport: {
        async sha256(bytes: Uint8Array) { return platformOk(createHash("sha256").update(bytes).digest("hex")); },
        async downloadFile() { return platformOk(undefined); },
      },
    },
    mainPath,
    version: "0.1.0",
  });
  exportWorkspace.dispose();
  if (!outcome.ok) throw new Error(outcome.message);
  const archive = loadPackage({ kind: "tpk", name: outcome.value.package.fileName, bytes: outcome.value.package.bytes });
  ok(archive.ok, archive.ok ? "" : archive.error.message);
  if (!archive.ok) return;
  // Boot from the package's own manifest, as the player does, not from the source project's main path (#4605).
  const distribution = readDistributionManifest(archive.value);
  ok(distribution.ok, distribution.ok ? "" : distribution.error.message);
  if (!distribution.ok) return;
  equal(distribution.value.main, mainPath, "the package manifest names the exported main file");
  const exported = new Map(archive.value.files.map((file) => [file.path, file.bytes]));
  ok(![...exported.keys()].some((path) => path.endsWith(".tkrpack") || path.endsWith(".tkrscn")), "the archive holds only game files");
  ok(exported.has("Notices/basic-demo-opening.md"), "the required notice travels in the package");
  match(utf8Decode(exported.get("Prg/home-enter.prg") ?? new Uint8Array()), /Namaste/, "the exported bytes are the edited, reviewed bytes");
  const isolated = await startGameSession({ files: exported, mainFile: distribution.value.main, bundled: BUNDLED });
  await isolated.advance(30);
  await beat(isolated, "Namaste");
  await beat(isolated, "Destiny: hey. remember me?");
  await skipOpening(isolated);
  deepEqual(isolated.diagnostics(), []);
  assertHomeMusic(isolated, "the exported game carries and plays the home music");
  deepEqual(equippedSlots(isolated), ["body", "right-hand"]);
  deepEqual(openingRecords(isolated), openingRecords(reopened));
});

test("gear, the Packed Lunch and the objective survive the stock menu's save and a load in a fresh session", async () => {
  const { host, mainPath } = await createDemo();
  const first = await boot(host, mainPath);
  await skipOpening(first);
  // Walk to Mum and take the lunch, so the save holds state the opening did not make.
  await first.hold("ArrowUp", "ArrowUp", 60);
  await first.hold("ArrowLeft", "ArrowLeft", 60);
  await first.hold("ArrowUp", "ArrowUp", 10);
  await first.hold("ArrowLeft", "ArrowLeft", 30);
  first.press(" ", "Space", " ");
  await first.advance(30);
  ok(first.drawnText().some((line) => line.includes("Warriors do not take leave")), `Mum offers lunch: ${JSON.stringify(first.drawnText())}`);
  for (let beat = 0; beat < 3; beat += 1) {
    first.press("ENTER", "Enter");
    await first.advance(20);
  }
  equal(first.globals()["demo_lunch_given"], 1);
  equal(itemCount(first, "item/packed-lunch.itm"), 1);
  const before = openingRecords(first);
  deepEqual(equippedSlots(first), ["body", "right-hand"]);

  // A second conversation gives only banter, never the introductory exchange again (#4603).
  for (let press = 0; press < 4 && first.menuScreens() > 0; press += 1) {
    first.press("ESC", "Escape");
    await first.advance(10);
  }
  await first.advance(20);
  first.press(" ", "Space", " ");
  await first.advance(30);
  ok(!first.drawnText().some((line) => line.includes("Did you give Destiny my number?")), "the first-time exchange does not replay");
  ok(Number(first.globals()["demo_mum_chats"]) > 0, `the banter conversation ran: ${JSON.stringify(first.drawnText())}`);
  equal(itemCount(first, "item/packed-lunch.itm"), 1, "still exactly one lunch");
  const savedChats = Number(first.globals()["demo_mum_chats"]);
  await saveAtTheMenu(first, "s");
  deepEqual((await first.blobs.list?.("saves", first.gameId)) ?? [], ["saved/s.sav"]);
  const savedHash = first.savedStateHash();
  ok(savedHash !== null, "the save recorded the state it wrote");

  // A second session over the same game files and save storage restores instead of starting over.
  const second = await boot(host, mainPath, first.blobs);
  await skipOpening(second);
  // Pre-load state is observably different from the save: the lunch has not been given in a fresh opening (#4577).
  const preLoad = openingRecords(second);
  equal(second.globals()["demo_lunch_given"], 0, "the fresh session has no lunch before loading");
  equal(preLoad["demo_opening_done"], 1);
  const freshHash = second.stateHash();
  equal(freshHash === savedHash, false, "the fresh session is not already in the saved state");
  // Make the live message and objective text distinct from the save, then require Load to replace each exactly (#4577).
  second.setGlobal("phone_msg_1_text", "PRE-LOAD MESSAGE that must be replaced");
  second.setGlobal("quest_main_title", "PRE-LOAD TITLE");
  second.setGlobal("quest_main_objective", "PRE-LOAD OBJECTIVE");
  equal(second.globals()["phone_msg_1_text"], "PRE-LOAD MESSAGE that must be replaced");
  equal(openingRecords(second)["quest_main_title"], "PRE-LOAD TITLE");
  // Unequip through the stock menu before Load, so restored equipment is observable rather than already present (#4577).
  await unequipRightHandAtTheMenu(second);
  deepEqual(second.state().inventory.equipment.map((entry) => entry.slot).sort(), ["body"], "the fresh session is unequipped through the stock menu");
  equal(itemCount(second, "item/fencing-foil.itm"), 1, "the foil is back in the bag before Load");
  await loadAtTheMenu(second);
  ok(second.loadedStateHash() !== null, "the load reply was consumed");
  equal(second.loadedStateHash() === freshHash, false, "the loaded state differs from the fresh opening, so fields were replaced");
  assertHomeMusic(second, "a loaded game starts the home music");
  equal(second.globals()["demo_lunch_given"], 1, `the load restored the lunch: ${JSON.stringify(second.drawnText())} ${JSON.stringify(second.diagnostics())}`);
  deepEqual(openingRecords(second), before, "the message and objective text are restored exactly over the live drift");
  // Positively observe restored banter, not just the absence of a second lunch (#4577/#4603).
  for (let press = 0; press < 6 && second.menuScreens() > 0; press += 1) {
    second.press("ESC", "Escape");
    await second.advance(10);
  }
  await second.advance(20);
  deepEqual(second.state().inventory.equipment.map((entry) => entry.slot).sort(), ["body", "right-hand"], "Load restores the exact equipment slots");
  equal(itemCount(second, "item/fencing-foil.itm"), 0, "the restored foil is equipped, not in the bag");
  const restoredChats = Number(second.globals()["demo_mum_chats"] ?? 0);
  equal(restoredChats, savedChats, "the saved banter counter is restored, not dropped");
  const BANTER = ["Breathe in. Breathe out. Retrieve the thing.", "Do not ask about the knees.", "Did you eat the apple?", "Destiny seemed very organised. I approve."] as const;
  const expectedBanter = BANTER[restoredChats % 4];
  ok(expectedBanter !== undefined, `the restored counter ${restoredChats} names one of the four banter lines, so the check cannot pass vacuously`);
  second.press(" ", "Space", " ");
  await second.advance(30);
  ok(second.drawnText().some((line) => line.includes(expectedBanter)), `restored banter ${restoredChats}: ${JSON.stringify(second.drawnText())}`);
  // A damaged save can restore a fractional counter. Dismiss the exchange just drawn, corrupt the counter, then
  // activate Mum again so the script really runs. The VM reads the corrupted value as its integer part (2.5 -> 2),
  // so the script advances to 3 and draws the third line: defined behaviour, never an undefined lookup. This covers
  // the vacuous pass the old `?? ""` check allowed.
  second.press("ENTER", "Enter");
  await second.advance(20);
  const damaged = second.state() as unknown as { vm: { globals: Record<string, unknown> } };
  damaged.vm.globals["demo_mum_chats"] = 2.5;
  equal(Number(second.globals()["demo_mum_chats"]), 2.5, "the corrupted value is present before Mum reads it");
  second.press(" ", "Space", " ");
  await second.advance(30);
  equal(Number(second.globals()["demo_mum_chats"]), 3, "the VM reads the fractional value as 2, so the script advances it to 3");
  ok(second.drawnText().some((line) => line.includes(BANTER[2])), `a corrupted counter draws the defined third line: ${JSON.stringify(second.drawnText())}`);
  ok(!second.drawnText().some((line) => line.includes("Packed Lunch") || line.includes("Did you give Destiny")), "no lunch offer or first exchange replays");
  second.press("ENTER", "Enter");
  await second.advance(20);
  equal(itemCount(second, "item/packed-lunch.itm"), 1, "Mum gives no second lunch after the load");
  equal(itemCount(second, "item/packed-lunch.itm"), 1, "the lunch is not duplicated");
  deepEqual(equippedSlots(second), ["body", "right-hand"], "the equipment is restored");
  equal(itemCount(second, "item/fencing-foil.itm"), 0, "the equipped foil is not back in the bag");
});

test("Blank still writes only its main file and boots nothing of the demo", async () => {
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, { gameName: "Blank", mainFile: "Blank.gam", starters: [] }, STARTER_DEFINITIONS);
  ok(created.ok);
  deepEqual(created.ok ? created.written : [], ["Main/Blank.gam"]);
  const main = readMainFile(new BinaryReader(host.bytesOf("Main/Blank.gam") ?? new Uint8Array(), "Main/Blank.gam"));
  ok(main.ok);
  if (main.ok) deepEqual([main.value.initBoard, main.value.initChar, main.value.startupPrg, main.value.fightingDisabled], ["", "", "", 0]);
  for (const path of ["Boards/home.brd", "Chrs/rowan.tem", "Item/fencing-foil.itm", "Prg/home-enter.prg", "Tiles/home-interior.tst", "Notices/basic-demo-opening.md"]) equal(host.bytesOf(path), undefined, `${path} is not in a blank project`);
});
