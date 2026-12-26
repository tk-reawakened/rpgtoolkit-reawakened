// Story 33.7 (#4385): the real wizard, script, save picker and archive over the released owner title pack.
// The native-layer pixels and media playback are tested separately in the browser.
// Fast-test exception: the mobile-sized raster and real save/restore and TPK paths are integration proofs, not
// unit tests. A smaller fixture would skip the approved clip or stock picker; bound: 8 seconds per case (#4385).
import { test } from "node:test";
import { deepEqual, equal, ok, match } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BinaryReader, loadPackage, readDistributionManifest, readMainFile, utf8Decode, type AudioTrackState, type GameState } from "@tk-reawakened/core";
import { createTitleProject, exportTitleProject, type TitleProject } from "../title-project.ts";
import { startGameSession, type GameSession } from "@tk-reawakened/runner-harness";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const SUPPLIED = join(repoRoot, "docs", "design", "basic-demo-title");
const MIDI = "Media/music/neon-classic-rebalanced.mid";
const VIDEO = "Media/movies/basic-demo-classic.mp4";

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

let titleProject: Promise<TitleProject> | undefined;

function createDemoWithTitle() {
  return titleProject ??= createTitleProject();
}

async function boot(files: ReadonlyMap<string, Uint8Array>, mainPath: string, blobs?: GameSession["blobs"]): Promise<GameSession> {
  return startGameSession({ files, mainFile: mainPath, bundled: BUNDLED, ...(blobs === undefined ? {} : { blobs }) });
}

/** One navigable item of the title surface, as the engine publishes it. */
type TitleItem = GameState["ui"]["actionSurfaces"][number]["items"][number];

/** Only the four button rectangles cover any part of the video. */
function assertTitlePlanes(session: GameSession, items: readonly TitleItem[]): void {
  const { rgba, w } = session.composed();
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] === 0) continue;
    const p = (i - 3) / 4;
    const x = p % w;
    const y = Math.floor(p / w);
    if (!items.some(({ bounds: b }) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h)) {
      throw new Error(`title drawing covered video outside the controls at ${x},${y}`);
    }
  }
}

function surfaceItems(session: GameSession): readonly TitleItem[] {
  const found = session.state().ui.actionSurfaces.find((entry) => entry.id === "title");
  ok(found !== undefined, "the title surface is published");
  return found === undefined ? [] : found.items;
}

function selection(session: GameSession): number {
  const found = session.state().ui.actionSurfaces.find((entry) => entry.id === "title");
  return found === undefined ? -1 : found.selection;
}

const BUTTONS = [
  { label: "New Game", x: 16, y: 431, w: 148, h: 19 },
  { label: "Continue", x: 169, y: 431, w: 148, h: 19 },
  { label: "Settings", x: 322, y: 431, w: 77, h: 19 },
  { label: "Quit", x: 475, y: 431, w: 148, h: 19 },
];

/** The four hit targets sit on the painted buttons, not on an invisible or baked menu. */
function assertBoundsOnArt(session: GameSession, items: readonly TitleItem[]): void {
  const { rgba, w } = session.composed();
  for (const { label, bounds: { x, y, w: width, h: height } } of items) {
    const edge = (y * w + x + width / 2) * 4;
    const fill = ((y + height - 4) * w + x + 4) * 4;
    equal(rgba[fill + 3], 255, `${label} has a solid button under its hit target`);
    ok(rgba[edge]! > rgba[fill]! + 40, `${label} has a visible border at the hit target`);
  }
}

function musicTrack(session: GameSession): AudioTrackState {
  const track = session.state().audio.tracks.find((entry) => entry.name === "music");
  ok(track !== undefined, "the music track exists");
  return track!;
}

async function newGame(session: GameSession): Promise<void> {
  session.press("ENTER", "Enter");
  await session.advance(30);
}

async function skipOpening(session: GameSession): Promise<void> {
  for (let beat = 0; beat < 14 && session.globals()["demo_opening_done"] !== 1; beat += 1) {
    session.press("ENTER", "Enter");
    await session.advance(20);
  }
  await session.advance(20);
}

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

test("the wizard boots immediately usable stationary controls and the original native video declaration", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const main = readMainFile(new BinaryReader(files.get(mainPath)!, mainPath));
  if (!main.ok) throw new Error(main.error.message);
  equal(main.value.startupPrg, "title.prg");
  equal(main.value.initBoard, "home.brd");
  const session = await boot(files, mainPath);
  await session.advance(3);
  deepEqual(session.diagnostics(), []);
  equal(session.board(), null, "the title is not a board");
  const items = surfaceItems(session);
  deepEqual(items.map((item) => [item.label, item.enabled]), [["New Game", true], ["Continue", false], ["Settings", true], ["Quit", true]]);
  deepEqual(items.map(({ bounds }) => bounds), BUTTONS.map(({ x, y, w, h }) => ({ x, y, w, h })));
  assertBoundsOnArt(session, items);
  match(String(items[1]?.value), /no saved game/);
  ok(session.drawnText().includes("no saved game"), "the disabled Continue says why in its button");

  assertTitlePlanes(session, items);
  const backdrop = session.videoBackdrop();
  equal(backdrop?.asset, "media/movies/basic-demo-classic.mp4");
  deepEqual(backdrop?.rect, { x: 0, y: 0, w: 640, h: 480 });
  equal(backdrop?.crop ?? null, null, "the shipped video is already trimmed to the rainbow");
  deepEqual(backdrop?.retry, { x: 404, y: 431, w: 66, h: 19 }, "the retry cannot intercept Settings");
  equal(backdrop?.audio, true);
  equal(backdrop?.loop, true);
  equal(musicTrack(session).voices.length, 0, "the video mix is not doubled with a MIDI engine voice");

  equal(selection(session), 0, "New Game has the initial focus");
  session.press("ArrowRight", "ArrowRight");
  await session.advance(5);
  equal(selection(session), 2, "unavailable Continue is skipped but Settings is available");
});

test("the title edits the shared preferences, returns focus, and carries them into the opening", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const session = await boot(files, mainPath);
  await session.advance(5);
  const backdrop = session.videoBackdrop();
  const preferences = () => session.state().ui.preferences;
  const defaults = preferences();
  session.press("ArrowRight", "ArrowRight");
  await session.advance(4);
  session.press("ENTER", "Enter");
  await session.advance(5);

  const panel = () => session.state().ui.actionSurfaces.find((surface) => surface.id === "Settings");
  deepEqual(panel()?.items.map((item) => item.label), [
    "Reduce Motion", "Music Volume", "Quieter", "Louder", "Large Cursor", "Focus Scale", "Contrast", "Reset to Defaults", "Back",
  ]);
  const click = async (label: string): Promise<void> => {
    const item = panel()?.items.find((candidate) => candidate.label === label);
    ok(item !== undefined, label);
    const { x, y, w, h } = item.bounds;
    session.pointer(x + w / 2, y + h / 2, true);
    await session.advance(2);
    session.pointer(x + w / 2, y + h / 2, false);
    await session.advance(4);
  };
  await click("Reduce Motion");
  await click("Quieter");
  await click("Large Cursor");
  await click("Focus Scale");
  await click("Contrast");
  deepEqual(preferences(), { reduceMotion: true, musicVolume: 90, largeCursor: true, focusScale: "1.5x", contrast: "high" });
  equal(session.state().audio.settings.trackVolumes.find((track) => track.name === "music")?.volume, 90);
  await click("Louder");
  equal(preferences()?.musicVolume, 100);
  await click("Reset to Defaults");
  deepEqual(preferences(), defaults);
  await click("Quieter");
  await click("Back");
  equal(selection(session), 2, "Back restores Settings focus");
  equal(session.videoBackdrop(), backdrop, "returning from Settings does not replace the native stream");
  session.press("ArrowLeft", "ArrowLeft");
  await session.advance(5);
  await newGame(session);
  equal(session.board(), "boards/home.brd");
  equal(preferences()?.musicVolume, 90);
  deepEqual(session.diagnostics(), []);
});

test("New Game leaves the title, releases its backdrop and enters the Demo's opening", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const session = await boot(files, mainPath);
  await session.advance(20);
  await newGame(session);
  deepEqual(session.diagnostics(), []);
  equal(session.board(), "boards/home.brd");
  ok(session.drawnText().some((line) => line.includes("Mum: Behold. A mighty warrior.")), `the opening runs: ${JSON.stringify(session.drawnText())}`);
  equal(session.videoBackdrop(), null, "the title's video and audio no longer belong to the running game");
});

test("Continue offers a save through the normal picker and Load, and a corrupt save is refused without trapping the title", async () => {
  const first = await createDemoWithTitle();
  const played = await boot(first.files, first.mainPath);
  await played.advance(20);
  await newGame(played);
  await skipOpening(played);
  played.setGlobal("title_load_probe", 1);
  await saveAtTheMenu(played, "s");
  deepEqual((await played.blobs.list?.("saves", played.gameId)) ?? [], ["saved/s.sav"]);

  // A second session sees the save listed, enables Continue, and loads it over the fresh title.
  const second = await boot(first.files, first.mainPath, played.blobs);
  await second.advance(20);
  equal(surfaceItems(second)[1]?.enabled, true, "Continue is enabled when a save exists");
  second.press("ArrowRight", "ArrowRight");
  await second.advance(5);
  equal(selection(second), 1, "focus moves to Continue");
  second.press("ENTER", "Enter");
  await second.advance(20);
  const picker = second.composed();
  equal(picker.rgba[(80 * picker.w + 320) * 4 + 3], 255, "the stock picker covers the native video");
  let ink = 0;
  for (let i = 0; i < 346 * picker.w * 4; i += 4) if (picker.rgba[i]! > 160) ink += 1;
  ok(ink > 10, "the rendered picker prints visible text over the black cover");
  second.press("ENTER", "Enter");
  await second.advance(40);
  ok(second.loadedStateHash() !== null, "the load reply was consumed");
  equal(second.board(), "boards/home.brd", "the loaded board is the home");
  equal(second.globals()["demo_opening_done"], 1, "the loaded state is the save, not a fresh opening");
  equal(second.globals()["title_load_probe"], 1, "an ordinary saved global cannot be mistaken for a failed load");
  equal(second.videoBackdrop(), null);
  deepEqual(second.diagnostics(), []);
  ok(!second.drawnText().some((line) => line.includes("could not be loaded")), `a valid load is not refused: ${JSON.stringify(second.drawnText())}`);

  ok(!second.drawnText().includes("no saved game") && !second.drawnText().includes("unavailable"), "the title's messages are gone with the title");
  await second.advance(20);
  equal(second.state().ui.actionSurfaces.some((surface) => surface.id === "title"), false, "the title program ended over the loaded board");

  // A save that cannot be loaded is named and left alone; the title keeps working.
  const corrupt = await boot(first.files, first.mainPath);
  await corrupt.blobs.write("saves", corrupt.gameId, "saved/bad.sav", new Uint8Array([1, 2, 3, 4, 5]));
  await corrupt.advance(5);
  equal(surfaceItems(corrupt)[1]?.enabled, true, "a listed candidate alone enables Continue");
  corrupt.press("ArrowRight", "ArrowRight");
  await corrupt.advance(5);
  corrupt.press("ENTER", "Enter");
  await corrupt.advance(20);
  corrupt.press("ENTER", "Enter");
  await corrupt.advance(40);
  equal(corrupt.board(), null, "the refused load does not leave the title");
  ok(corrupt.drawnText().some((line) => line.includes("could not be loaded")), `the refusal is stated: ${JSON.stringify(corrupt.drawnText())}`);
  ok(corrupt.diagnostics().some((line) => line.startsWith("restore.")), `the reason is reported: ${JSON.stringify(corrupt.diagnostics())}`);
  deepEqual((await corrupt.blobs.list?.("saves", corrupt.gameId)) ?? [], ["saved/bad.sav"], "the bad save is not deleted");
  equal(surfaceItems(corrupt)[1]?.enabled, true, "Continue remains usable for another try");
  ok(corrupt.videoBackdrop() !== null, "refusal keeps the original playback declaration");
  await corrupt.advance(10);
  corrupt.press("ArrowLeft", "ArrowLeft");
  await corrupt.advance(5);
  await newGame(corrupt);
  equal(corrupt.board(), "boards/home.brd", "New Game still works after a refusal");
});

test("cancelling the stock picker uncovers the same native stream", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const seed = await boot(files, mainPath);
  await seed.blobs.write("saves", seed.gameId, "saved/slot.sav", new Uint8Array([1]));
  const session = await boot(files, mainPath, seed.blobs);
  await session.advance(5);
  const backdrop = session.videoBackdrop();
  ok(backdrop !== null);
  session.press("ArrowRight", "ArrowRight");
  await session.advance(5);
  session.press("ENTER", "Enter");
  await session.advance(20);
  session.press("ESC", "Escape");
  await session.advance(20);
  equal(session.videoBackdrop(), backdrop, "Resume does not restart the native decoder");
  assertTitlePlanes(session, surfaceItems(session));
});

test("Continue accepts only raw names the stock save picker lists", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const seed = await boot(files, mainPath);
  await seed.blobs.write("saves", seed.gameId, "saved/slot.sav.bak", new Uint8Array([1]));
  await seed.blobs.write("saves", seed.gameId, "saved/SLOT.SAV", new Uint8Array([1]));
  const suffixOnly = await boot(files, mainPath, seed.blobs);
  await suffixOnly.advance(5);
  equal(surfaceItems(suffixOnly)[1]?.enabled, false, "neither .sav.bak nor uppercase .SAV is listed");
  await seed.blobs.write("saves", seed.gameId, "saved/real.sav", new Uint8Array([1]));
  const withSave = await boot(files, mainPath, seed.blobs);
  await withSave.advance(5);
  equal(surfaceItems(withSave)[1]?.enabled, true, "a real .sav enables Continue");
});

test("the loaded board's enter drawing survives the enter program returning and the title exiting", async () => {
  const { files: source, mainPath } = await createDemoWithTitle();
  const files = new Map(source);
  const enter = [
    "if (demo_opening_done == 0)", "{", "    demo_opening_done = 1", "    enter_drew = 1",
    '    pixeltext(20, 20, "enter drew")', '    pinnedanimation("characters/mum/idle-south.anm", 32, 32, true)', "}", "",
  ].join("\r\n");
  files.set("Prg/home-enter.prg", Uint8Array.from(enter, (character) => character.charCodeAt(0)));
  const played = await boot(files, mainPath);
  await played.advance(20);
  await newGame(played);
  await played.advance(30);
  equal(played.globals()["enter_drew"], 1, "the enter program ran and drew");
  played.setGlobal("demo_opening_done", 0);
  await saveAtTheMenu(played, "s");

  const second = await boot(files, mainPath, played.blobs);
  await second.advance(20);
  second.press("ArrowRight", "ArrowRight");
  await second.advance(5);
  second.press("ENTER", "Enter");
  await second.advance(20);
  second.press("ENTER", "Enter");
  await second.advance(60);
  equal(second.board(), "boards/home.brd");
  equal(second.videoBackdrop(), null);
  ok(!second.state().ui.actionSurfaces.some((surface) => surface.id === "title"), "the title really exited");
  ok(second.state().fx.animations.some((animation) => animation.file.includes("mum/idle-south") && !animation.hidden),
    "the newly entered board's own pinned animation is not cleaned up as a title layer");
  ok(second.drawnText().some((line) => line.includes("enter drew")), `the enter program's drawing is on screen: ${JSON.stringify(second.drawnText())}`);
  await second.advance(30);
  ok(second.drawnText().some((line) => line.includes("enter drew")), "the title's exit did not clear the restored game's drawing");
});

test("Quit asks the host and removes the backdrop", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const session = await boot(files, mainPath);
  await session.advance(20);
  session.press("ArrowRight", "ArrowRight");
  await session.advance(5);
  equal(selection(session), 2, "Settings is on the way to Quit");
  session.press("ArrowRight", "ArrowRight");
  await session.advance(5);
  equal(selection(session), 3, "Quit has focus");
  session.press("ENTER", "Enter");
  await session.advance(10);
  equal(session.quitRequests(), 1, "Quit posts exactly one host quit request");
  equal(session.board(), null, "Quit does not start the first board");
  equal(session.videoBackdrop(), null);
  deepEqual(session.diagnostics(), []);
});

test("a pointer release on New Game starts the game, the same action the keyboard uses", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const session = await boot(files, mainPath);
  await session.advance(20);
  session.pointer(120, 454, true);
  await session.advance(2);
  session.pointer(120, 454, false);
  await session.advance(4);
  equal(session.board(), null, "the rainbow border below the buttons is not a hit target");
  session.pointer(90, 440, true);
  await session.advance(2);
  session.pointer(90, 440, false);
  await session.advance(30);
  equal(session.board(), "boards/home.brd");
  deepEqual(session.diagnostics(), []);
});

test("a standard gamepad confirms New Game while the backdrop is active", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const session = await boot(files, mainPath);
  await session.advance(5);
  ok(session.videoBackdrop() !== null);
  session.gamepad(1);
  await session.advance(2);
  session.gamepad(0);
  await session.advance(30);
  equal(session.board(), "boards/home.brd");
  equal(session.videoBackdrop(), null);
});

test("the exported archive plays the title from its own bytes, carrying the approved MP4, the unchanged MIDI and the notice", async () => {
  const exportedProject = await exportTitleProject(await createDemoWithTitle());
  const archive = loadPackage({ kind: "tpk", name: exportedProject.package.fileName, bytes: exportedProject.package.bytes });
  ok(archive.ok, archive.ok ? "" : archive.error.message);
  if (!archive.ok) return;
  const distribution = readDistributionManifest(archive.value);
  ok(distribution.ok, distribution.ok ? "" : distribution.error.message);
  if (!distribution.ok) return;
  const exported = new Map(archive.value.files.map((file) => [file.path, file.bytes]));
  equal(createHash("sha256").update(exported.get(VIDEO)!).digest("hex"), "c6de4af1e787a54280c1a889f920ea527c27a2511d4651cb8571b295f606b1bd");
  ok(!exported.has("Media/music/title.mid"), "no substitute title cue is shipped");
  deepEqual(Buffer.from(exported.get(MIDI) ?? new Uint8Array()), Buffer.from(readFileSync(join(SUPPLIED, "Neon-Classic-Rebalanced.mid"))), "the chosen MIDI is the supplied file, byte for byte");
  const notice = utf8Decode(exported.get("Notices/basic-demo-title.md") ?? new Uint8Array());
  match(notice, /CC0-1\.0/);
  match(notice, /dedicated to the public domain under CC0 1\.0 Universal/);
  match(notice, /ChatGPT/);
  match(notice, /Flow Music Plus/);

  // Play only the archive's own bytes, away from the source project.
  const isolated = await startGameSession({ files: exported, mainFile: distribution.value.main, bundled: BUNDLED });
  await isolated.advance(20);
  deepEqual(isolated.diagnostics(), []);
  assertTitlePlanes(isolated, surfaceItems(isolated));
  equal(isolated.videoBackdrop()?.asset, "media/movies/basic-demo-classic.mp4");
  await newGame(isolated);
  equal(isolated.board(), "boards/home.brd", "the exported title starts the exported Demo");
});

// Appended last: the duration ledger names this file's other tests by line.
test("a save from a newer engine is refused and announced, and listing it loads nothing", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const session = await boot(files, mainPath);
  // Refused on the version alone, before any of the payload is read (docs/spec/formats/save-game.md).
  const newer = new TextEncoder().encode('{"schema":{"schema":999}}');
  await session.blobs.write("saves", session.gameId, "saved/newer.sav", newer);
  await session.advance(5);
  equal(surfaceItems(session)[1]?.enabled, true, "the candidate is listed, so Continue is offered");
  equal(session.loadedStateHash(), null, "listing candidates loads nothing");
  session.press("ArrowRight", "ArrowRight");
  await session.advance(5);
  session.press("ENTER", "Enter");
  await session.advance(20);
  session.press("ENTER", "Enter");
  const announced: string[] = [];
  for (let tick = 0; tick < 12; tick += 1) {
    await session.advance(1);
    for (const entry of session.state().ui.a11yAnnouncements ?? []) announced.push(`${entry.politeness}: ${entry.text}`);
  }
  deepEqual(announced, ["assertive: That save could not be loaded. Your saves are unchanged."]);
  equal(session.board(), null);
  ok(session.diagnostics().some((line) => line.startsWith("restore.shape") && line.includes("newer")), JSON.stringify(session.diagnostics()));
  deepEqual(await session.blobs.read("saves", session.gameId, "saved/newer.sav"), newer, "the refused save is untouched");
  equal(surfaceItems(session)[1]?.enabled, true, "the title is still usable");
});
