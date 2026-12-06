// Story 33.7 (#4385): the real wizard, script, save picker and archive over the owner's draft title.
// The native-layer pixels and media playback are tested separately in the browser.
// Fast-test exception: the mobile-sized raster and real save/restore and TPK paths are integration proofs, not
// unit tests. A smaller fixture would skip the approved clip or stock picker; bound: 8 seconds per case (#4385).
import { test } from "node:test";
import { deepEqual, equal, ok, match } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BinaryReader, decodeTexture, loadPackage, readDistributionManifest, readMainFile, utf8Decode, type AudioTrackState, type DecodedTexture, type GameState } from "@tk-reawakened/core";
import { createDraftTitleProject, exportDraftTitleProject } from "../../content/basic-demo-title/draft-project.ts";
import { startGameSession, type GameSession } from "@tk-reawakened/runner-harness";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const TITLE = join(repoRoot, "content-draft", "basic-demo-title");
const TITLE_FILES = join(TITLE, "files");
const SUPPLIED = join(repoRoot, "docs", "design", "basic-demo-title");
const MIDI = "Media/music/neon-classic-rebalanced.mid";
const VIDEO = "Media/movies/basic-demo-classic.mp4";
const VIEW = { width: 640, height: 480, pictureX: 64, panelY: 346 };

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

let draftProject: ReturnType<typeof createDraftTitleProject> | undefined;

function createDemoWithTitle() {
  return draftProject ??= createDraftTitleProject();
}

async function boot(files: ReadonlyMap<string, Uint8Array>, mainPath: string, blobs?: GameSession["blobs"]): Promise<GameSession> {
  return startGameSession({ files, mainFile: mainPath, bundled: BUNDLED, ...(blobs === undefined ? {} : { blobs }) });
}

function texture(path: string): DecodedTexture {
  const decoded = decodeTexture(new Uint8Array(readFileSync(path)), path);
  if (!decoded.ok) throw new Error(`${path}: ${decoded.error.message}`);
  return decoded.value;
}

const PANEL = texture(join(TITLE_FILES, "Bitmap", "title", "title-panel.png"));
const IDLE = texture(join(TITLE_FILES, "Bitmap", "title", "new-game-idle.png"));

/** One navigable item of the title surface, as the engine publishes it. */
type TitleItem = GameState["ui"]["actionSurfaces"][number]["items"][number];

/** The gameplay layer leaves the upper video rectangle open and draws the supplied stationary panel. */
function assertTitlePlanes(session: GameSession): void {
  const { rgba, w } = session.composed();
  equal(rgba[(121 * w + 320) * 4 + 3], 0, "the native video can show through the upper art");
  ok(sameRegion(rgba, w, 64, 346, PANEL, 0, 0, 511, 18), "the original panel is stationary below the video");
}

/** Whether two pictures agree over a rectangle, byte for byte. */
function sameRegion(actual: Uint8Array, actualWidth: number, ax: number, ay: number, picture: DecodedTexture, px: number, py: number, width: number, height: number): boolean {
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const a = ((ay + y) * actualWidth + ax + x) * 4;
      const p = ((py + y) * picture.w + px + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) if (actual[a + channel] !== picture.rgba[p + channel]) return false;
    }
  }
  return true;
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
  { label: "New Game", x: 79, y: 427, w: 124, h: 36 },
  { label: "Continue", x: 214, y: 427, w: 114, h: 36 },
  { label: "Settings", x: 340, y: 427, w: 109, h: 36 },
  { label: "Quit", x: 459, y: 427, w: 100, h: 36 },
];

/** The surface's rectangles must sit on buttons the still draws: a bright metal border over a dark fill. */
function assertBoundsOnArt(items: readonly TitleItem[]): void {
  const luminance = (picture: DecodedTexture, x: number, y: number): number => {
    const i = (y * picture.w + x) * 4;
    return (picture.rgba[i]! + picture.rgba[i + 1]! + picture.rgba[i + 2]!) / 3;
  };
  items.forEach((item, index) => {
    const pictureX = item.bounds.x - VIEW.pictureX;
    const top = item.bounds.y - VIEW.panelY;
    ok(pictureX > 0 && pictureX + item.bounds.w < PANEL.w, `${index} is inside the picture`);
    const middleX = pictureX + Math.floor(item.bounds.w / 2);
    const border = luminance(PANEL, middleX, top);
    const fill = luminance(PANEL, middleX, top + Math.floor(item.bounds.h / 2));
    ok(border > fill + 40, `${BUTTONS[index]?.label ?? index} sits on its drawn button (border ${border.toFixed(0)}, fill ${fill.toFixed(0)})`);
  });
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
  deepEqual(items.map((item) => [item.label, item.enabled]), [["New Game", true], ["Continue", false], ["Settings", false], ["Quit", true]]);
  deepEqual(items.map(({ bounds }) => bounds), BUTTONS.map(({ x, y, w, h }) => ({ x, y, w, h })));
  assertBoundsOnArt(items);
  match(String(items[1]?.value), /no saved game/);
  match(String(items[2]?.value), /settings/i);
  ok(session.drawnText().includes("no saved game"), "the disabled Continue says why beneath the button");

  assertTitlePlanes(session);
  const backdrop = session.videoBackdrop();
  equal(backdrop?.asset, "media/movies/basic-demo-classic.mp4");
  deepEqual(backdrop?.rect, { x: 64, y: 0, w: 511, h: 346 });
  deepEqual(backdrop?.crop, { x: 13, y: 83, w: 1228, h: 832 });
  equal(backdrop?.audio, true);
  equal(backdrop?.loop, true);
  equal(musicTrack(session).voices.length, 0, "the video mix is not doubled with a MIDI engine voice");

  // The still's focus mark on New Game is replaced by the plain button as soon as focus moves, and the engine's own ring
  // marks the control that has focus, so there is never a second, stale selection.
  const composed = session.composed().rgba;
  ok(!sameRegion(composed, VIEW.width, VIEW.pictureX + 12, 424, IDLE, 0, 0, 130, 42), "New Game keeps the still's focus mark while it has focus");
  session.press("ArrowRight", "ArrowRight");
  await session.advance(5);
  equal(selection(session), 3, "the disabled Continue and Settings are skipped");
  const moved = session.composed().rgba;
  ok(sameRegion(moved, VIEW.width, VIEW.pictureX + 12, 424, IDLE, 0, 0, 130, 42), "New Game is drawn without the stale focus mark");
  ok(!sameRegion(moved, VIEW.width, VIEW.pictureX + 12, 424, PANEL, 12, 424 - VIEW.panelY, 130, 42), "the focused mark is gone");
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
  assertTitlePlanes(session);
});

test("Continue ignores a blob whose name only ends in a save-like suffix", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const seed = await boot(files, mainPath);
  await seed.blobs.write("saves", seed.gameId, "saved/slot.sav.bak", new Uint8Array([1]));
  const suffixOnly = await boot(files, mainPath, seed.blobs);
  await suffixOnly.advance(5);
  equal(surfaceItems(suffixOnly)[1]?.enabled, false, "saved/slot.sav.bak is not a save the picker lists");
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
  equal(selection(session), 3, "the disabled Settings is skipped and Quit has focus");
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
  session.pointer(120, 445, true);
  await session.advance(2);
  session.pointer(120, 445, false);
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

test("the exported archive plays the title from its own bytes, carrying the unchanged MP4, MIDI and notice", async () => {
  const exportedProject = await exportDraftTitleProject(await createDemoWithTitle());
  const archive = loadPackage({ kind: "tpk", name: exportedProject.package.fileName, bytes: exportedProject.package.bytes });
  ok(archive.ok, archive.ok ? "" : archive.error.message);
  if (!archive.ok) return;
  const distribution = readDistributionManifest(archive.value);
  ok(distribution.ok, distribution.ok ? "" : distribution.error.message);
  if (!distribution.ok) return;
  const exported = new Map(archive.value.files.map((file) => [file.path, file.bytes]));
  equal(createHash("sha256").update(exported.get(VIDEO)!).digest("hex"), "7e191e9835753bd96379d9d28a0b3d4b52b59b189737bae2dea7c4edf1d5489a");
  ok(!exported.has("Media/music/title.mid"), "no substitute title cue is shipped");
  deepEqual(Buffer.from(exported.get(MIDI) ?? new Uint8Array()), Buffer.from(readFileSync(join(SUPPLIED, "Neon-Classic-Rebalanced.mid"))), "the chosen MIDI is the supplied file, byte for byte");
  const notice = utf8Decode(exported.get("Notices/basic-demo-title.md") ?? new Uint8Array());
  match(notice, /NOASSERTION/);
  match(notice, /not CC0/);

  // Play only the archive's own bytes, away from the source project.
  const isolated = await startGameSession({ files: exported, mainFile: distribution.value.main, bundled: BUNDLED });
  await isolated.advance(20);
  deepEqual(isolated.diagnostics(), []);
  assertTitlePlanes(isolated);
  equal(isolated.videoBackdrop()?.asset, "media/movies/basic-demo-classic.mp4");
  await newGame(isolated);
  equal(isolated.board(), "boards/home.brd", "the exported title starts the exported Demo");
});
