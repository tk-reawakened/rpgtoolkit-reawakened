// Story 33.7 (#4385): the owner's chosen BASIC DEMO! title screen through the ordinary runtime. The title pack is copied
// by the same new-project path a creator uses, the game boots, and the engine composes the still plus the supplied
// animation cycles and the chosen MIDI. The four controls are the still's own buttons: New Game starts the Demo, Continue
// loads a save through the ordinary Load (and refuses a corrupt one without trapping the title), Quit asks the host, and
// the title survives an export with only the archive's bytes in reach.
//
// fast-test exception (AGENTS.md "Tests stay fast"; docs/guardrails.md#logging-exceptions): every case boots the real
// engine and the rasteriser over the owner's media, and one also runs the packaging path; a pure-function test cannot
// prove the composed pixels, the audio track or the isolated archive. Permanent exception, bound 12,000 ms per case.
// Cited in the story 33.7 delivery notes.
import { test } from "node:test";
import { deepEqual, equal, ok, match } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { platformOk } from "@tk-reawakened/platform-services";
import { BinaryReader, decodeTexture, loadPackage, readDistributionManifest, readMainFile, utf8Decode, type AudioTrackState, type DecodedTexture, type GameState } from "@tk-reawakened/core";
import {
  STARTER_DEFINITIONS,
  createDocumentWorkspace,
  createNewProject,
  packStarter,
  parsePackManifest,
  prepareGamePackage,
  type ContentCatalog,
  type ContentPack,
  type StarterDefinition,
} from "@tk-reawakened/editor-model";
import { startGameSession, type GameSession } from "@tk-reawakened/runner-harness";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const OPENING = join(repoRoot, "content", "basic-demo", "opening");
const TITLE = join(repoRoot, "content-draft", "basic-demo-title");
const TITLE_FILES = join(TITLE, "files");
const SUPPLIED = join(repoRoot, "docs", "design", "basic-demo-title");
const MIDI = "Media/music/neon-classic-rebalanced.mid";
const MIDI_TICKS = 7359;
const VIEW = { width: 640, height: 480, pictureX: 64, pictureY: 0 };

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

/** A pack read from its committed folder and parsed by the same manifest reader the editor uses. */
function diskPack(directory: string): ContentPack {
  const parsed = parsePackManifest(readFileSync(join(directory, "pack.json"), "utf8"));
  if (!parsed.ok) throw new Error(parsed.problems.join(" "));
  return {
    manifest: parsed.manifest,
    read: (path) => {
      try {
        return new Uint8Array(readFileSync(join(directory, "files", ...path.split("/"))));
      } catch {
        return undefined;
      }
    },
  };
}

const CATALOG: ContentCatalog = { release: "title-test", packs: [diskPack(OPENING), diskPack(TITLE)] };

/**
 * The title as a wizard choice: the title pack's own verified files, plus the one launch setting this story owns — the
 * start-up program. The Demo pack's own start is the integration lane's to change, so this composes the result of that
 * one-line wiring instead of editing the shared pack here.
 */
function titleStarter(): StarterDefinition {
  const base = packStarter(CATALOG, "basic-demo-title", { id: "basic-demo-title", excludes: [] });
  const contribute = base.contribute;
  if (contribute === null) throw new Error("the title pack must be available");
  return {
    ...base,
    contribute: () => {
      const contribution = contribute();
      return { ...contribution, main: { ...contribution.main, startupPrg: "title.prg" } };
    },
  };
}

const DEFINITIONS: readonly StarterDefinition[] = [...STARTER_DEFINITIONS, titleStarter()];

async function createDemoWithTitle(): Promise<{ files: Map<string, Uint8Array>; mainPath: string }> {
  const host: MemoryPlatformServices = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, { gameName: "BASIC DEMO", mainFile: "Demo.gam", starters: ["basic-demo", "basic-demo-title"] }, DEFINITIONS);
  if (!created.ok) throw new Error(created.message);
  const files = new Map<string, Uint8Array>();
  for (const path of created.written) {
    const bytes = host.bytesOf(path);
    if (bytes !== undefined) files.set(path, bytes);
  }
  const main = readMainFile(new BinaryReader(files.get(created.mainPath)!, created.mainPath));
  if (!main.ok) throw new Error(`${created.mainPath}: ${main.error.message}`);
  equal(main.value.startupPrg, "title.prg", "the start-up program is the title");
  equal(main.value.initBoard, "home.brd", "New Game starts the Demo's first board");
  return { files, mainPath: created.mainPath };
}

async function boot(files: ReadonlyMap<string, Uint8Array>, mainPath: string, blobs?: GameSession["blobs"]): Promise<GameSession> {
  return startGameSession({ files, mainFile: mainPath, bundled: BUNDLED, ...(blobs === undefined ? {} : { blobs }) });
}

function texture(path: string): DecodedTexture {
  const decoded = decodeTexture(new Uint8Array(readFileSync(path)), path);
  if (!decoded.ok) throw new Error(`${path}: ${decoded.error.message}`);
  return decoded.value;
}

const BASE = texture(join(TITLE_FILES, "Bitmap", "title", "title-base.png"));
const IDLE = texture(join(TITLE_FILES, "Bitmap", "title", "new-game-idle.png"));

type Cycle = "rainbow-rim" | "rainbow-wave";
/** One navigable item of the title surface, as the engine publishes it. */
type TitleItem = GameState["ui"]["actionSurfaces"][number]["items"][number];

/** The frame the engine is showing for one of the two cycles, read from the state that drives it. */
function frameIndex(session: GameSession, name: Cycle): number {
  const found = session.state().fx.animations.find((animation) => animation.file.includes(name));
  ok(found !== undefined, `${name} is playing`);
  return found === undefined ? 0 : found.frame;
}

function framePicture(name: Cycle, index: number): DecodedTexture {
  return texture(join(TITLE_FILES, "Bitmap", "title", name, `${name}-${String(index).padStart(3, "0")}.png`));
}

/** The still at the title's place in the 640 by 480 view, with both animation frames over it where they are opaque. */
function expectedPicture(rimIndex: number, waveIndex: number, idle: boolean): Uint8Array {
  const out = new Uint8Array(VIEW.width * VIEW.height * 4);
  const draw = (picture: DecodedTexture, ox: number, oy: number): void => {
    for (let y = 0; y < picture.h; y += 1) {
      for (let x = 0; x < picture.w; x += 1) {
        const from = (y * picture.w + x) * 4;
        if (picture.rgba[from + 3] === 0) continue;
        const to = ((oy + y) * VIEW.width + ox + x) * 4;
        out[to] = picture.rgba[from]!;
        out[to + 1] = picture.rgba[from + 1]!;
        out[to + 2] = picture.rgba[from + 2]!;
        out[to + 3] = 255;
      }
    }
  };
  draw(BASE, VIEW.pictureX, VIEW.pictureY);
  if (idle) draw(IDLE, VIEW.pictureX + 12, 424);
  draw(framePicture("rainbow-rim", rimIndex), VIEW.pictureX, VIEW.pictureY);
  draw(framePicture("rainbow-wave", waveIndex), VIEW.pictureX + 6, 98);
  return out;
}

/** Every pixel above the button band must be the still with exactly that frame pair (and the idle button) over it. */
function assertArtMatches(session: GameSession, idle = false): void {
  const expected = expectedPicture(frameIndex(session, "rainbow-rim"), frameIndex(session, "rainbow-wave"), idle);
  const actual = session.composed();
  equal(actual.w, VIEW.width);
  equal(actual.h, VIEW.height);
  let worst = 0;
  let at = -1;
  for (let y = 0; y < 427; y += 1) {
    for (let x = 0; x < VIEW.width; x += 1) {
      const i = (y * VIEW.width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        const difference = Math.abs(actual.rgba[i + channel]! - expected[i + channel]!);
        if (difference > worst) {
          worst = difference;
          at = i;
        }
      }
    }
  }
  equal(worst, 0, `the composed art is the still with its own animation frames over it (worst difference ${worst} at byte ${at})`);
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
    const top = item.bounds.y - VIEW.pictureY;
    ok(pictureX > 0 && pictureX + item.bounds.w < BASE.w, `${index} is inside the picture`);
    const middleX = pictureX + Math.floor(item.bounds.w / 2);
    const border = luminance(BASE, middleX, top);
    const fill = luminance(BASE, middleX, top + Math.floor(item.bounds.h / 2));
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

test("the wizard's title pack boots the owner's still with its animation and music, on controls that sit on the drawn buttons", async () => {
  const { files, mainPath } = await createDemoWithTitle();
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

  // The picture is the still and the supplied cycles exactly: no repaint, recolour or substitute.
  assertArtMatches(session);

  // The animation advances: pixels in the rim's own band change from one cycle frame to the next.
  const before = session.composed().rgba;
  await session.advance(4);
  assertArtMatches(session);
  const after = session.composed().rgba;
  let changed = 0;
  for (let i = 0; i < 511 * 6 * 4; i += 4) if (before[i] !== after[i]) changed += 1;
  ok(changed > 100, `the rim moved (${changed} bytes changed in the top six rows)`);

  // The chosen music plays through the player's own path, looping, at the MIDI's own length.
  const music = musicTrack(session);
  equal(music.state, "playing");
  equal(music.file, "media/music/neon-classic-rebalanced.mid");
  equal(music.voices.length, 1);
  equal(music.voices[0]?.loop, true);
  equal(music.voices[0]?.lengthTicks, MIDI_TICKS);

  // The still's focus mark on New Game is replaced by the plain button as soon as focus moves, and the engine's own ring
  // marks the control that has focus, so there is never a second, stale selection.
  const composed = session.composed().rgba;
  ok(!sameRegion(composed, VIEW.width, VIEW.pictureX + 12, 424, IDLE, 0, 0, 130, 42), "New Game keeps the still's focus mark while it has focus");
  session.press("ArrowRight", "ArrowRight");
  await session.advance(5);
  equal(selection(session), 3, "the disabled Continue and Settings are skipped");
  const moved = session.composed().rgba;
  ok(sameRegion(moved, VIEW.width, VIEW.pictureX + 12, 424, IDLE, 0, 0, 130, 42), "New Game is drawn without the stale focus mark");
  ok(!sameRegion(moved, VIEW.width, VIEW.pictureX + 12, 424, BASE, 12, 424, 130, 42), "the focused mark is gone");
});

test("New Game leaves the title for the Demo's opening, and the title's music stops", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const session = await boot(files, mainPath);
  await session.advance(20);
  await newGame(session);
  deepEqual(session.diagnostics(), []);
  equal(session.board(), "boards/home.brd");
  ok(session.drawnText().some((line) => line.includes("Mum: Behold. A mighty warrior.")), `the opening runs: ${JSON.stringify(session.drawnText())}`);
  equal(musicTrack(session).state, "stopped", "the title music stops when the game starts");
});

test("Continue offers a save through the normal picker and Load, and a corrupt save is refused without trapping the title", async () => {
  const first = await createDemoWithTitle();
  const played = await boot(first.files, first.mainPath);
  await played.advance(20);
  await newGame(played);
  await skipOpening(played);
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
  // While the stock picker is open the pinned title layers are hidden, so nothing of the title is painted above it.
  let pickerOpen = false;
  for (let wait = 0; wait < 20 && !pickerOpen; wait += 1) {
    await second.advance(5);
    const animations = second.state().fx.animations;
    pickerOpen = animations.length > 0 && animations.every((animation) => animation.hidden === true);
  }
  ok(pickerOpen, "the title's pinned layers are hidden while the picker is open");
  ok(second.drawnText().some((line) => line.length > 0), "the picker is on screen while the layers are hidden");
  second.press("ENTER", "Enter");
  await second.advance(40);
  ok(second.loadedStateHash() !== null, "the load reply was consumed");
  equal(second.board(), "boards/home.brd", "the loaded board is the home");
  equal(second.globals()["demo_opening_done"], 1, "the loaded state is the save, not a fresh opening");
  deepEqual(second.diagnostics(), []);
  ok(!second.drawnText().some((line) => line.includes("could not be loaded")), `a valid load is not refused: ${JSON.stringify(second.drawnText())}`);

  ok(!second.drawnText().includes("no saved game") && !second.drawnText().includes("unavailable"), "the title's messages are gone with the title");
  await second.advance(20);
  equal(second.state().ui.actionSurfaces.some((surface) => surface.id === "title"), false, "the title program ended over the loaded board");

  // A save that cannot be loaded is named and left alone; the title keeps working.
  const third = await createDemoWithTitle();
  const corrupt = await boot(third.files, third.mainPath);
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
  await corrupt.advance(10);
  corrupt.press("ArrowLeft", "ArrowLeft");
  await corrupt.advance(5);
  await newGame(corrupt);
  equal(corrupt.board(), "boards/home.brd", "New Game still works after a refusal");
});

test("a loaded board's enter drawing survives the title's immediate exit", async () => {
  const first = await createDemoWithTitle();
  const played = await boot(first.files, first.mainPath);
  await played.advance(20);
  await newGame(played);
  await skipOpening(played);
  // The save records the opening as not yet done, so loading it runs the home board's enter program and draws.
  played.setGlobal("demo_opening_done", 0);
  await saveAtTheMenu(played, "s");

  const second = await boot(first.files, first.mainPath, played.blobs);
  await second.advance(20);
  second.press("ArrowRight", "ArrowRight");
  await second.advance(5);
  second.press("ENTER", "Enter");
  await second.advance(20);
  second.press("ENTER", "Enter");
  await second.advance(40);
  equal(second.board(), "boards/home.brd");
  ok(second.drawnText().some((line) => line.includes("Mum: Behold")), `the enter program's drawing is on screen after the load: ${JSON.stringify(second.drawnText())}`);
  await second.advance(20);
  ok(second.drawnText().some((line) => line.includes("Mum: Behold")), "the title's cleanup did not clear the restored game's drawing");
  ok(!second.drawnText().some((line) => line.includes("could not be loaded")), "the load is not refused");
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
  const { files, mainPath } = await createDemoWithTitle();
  const enter = ["if (demo_opening_done == 0)", "{", "    demo_opening_done = 1", "    enter_drew = 1", '    pixeltext(20, 20, "enter drew")', "}", ""].join("\r\n");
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
  ok(second.drawnText().some((line) => line.includes("enter drew")), `the enter program's drawing is on screen: ${JSON.stringify(second.drawnText())}`);
  await second.advance(30);
  ok(second.drawnText().some((line) => line.includes("enter drew")), "the title's exit did not clear the restored game's drawing");
});

test("Quit asks the host and leaves the title usable when the host keeps the page", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const session = await boot(files, mainPath);
  await session.advance(20);
  session.press("ArrowRight", "ArrowRight");
  await session.advance(5);
  equal(selection(session), 3, "the disabled Settings is skipped and Quit has focus");
  session.press("ENTER", "Enter");
  await session.advance(10);
  equal(session.quitRequests(), 1, "Quit posts exactly one host quit request");
  equal(session.board(), null, "a host that cannot close a page leaves the title");
  equal(surfaceItems(session).length, 4, "the title is still published");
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

test("the exported archive plays the title from its own bytes, with the notice and the supplied MIDI, and nothing of the reference media", async () => {
  const { files, mainPath } = await createDemoWithTitle();
  const exportHost: MemoryPlatformServices = createMemoryPlatformServices({ files: {} });
  for (const [path, bytes] of files) exportHost.seed(path, bytes);
  const workspace = createDocumentWorkspace({ projectId: "title-export", services: exportHost });
  const outcome = await prepareGamePackage({
    projectId: "title-export",
    signal: new AbortController().signal,
    checkInputState: null,
    workspace,
    services: {
      fs: exportHost.fs,
      packageExport: {
        async sha256(bytes: Uint8Array) {
          return platformOk(createHash("sha256").update(bytes).digest("hex"));
        },
        async downloadFile() {
          return platformOk(undefined);
        },
      },
    },
    mainPath,
    version: "0.1.0",
  });
  workspace.dispose();
  if (!outcome.ok) throw new Error(outcome.message);
  const archive = loadPackage({ kind: "tpk", name: outcome.value.package.fileName, bytes: outcome.value.package.bytes });
  ok(archive.ok, archive.ok ? "" : archive.error.message);
  if (!archive.ok) return;
  const distribution = readDistributionManifest(archive.value);
  ok(distribution.ok, distribution.ok ? "" : distribution.error.message);
  if (!distribution.ok) return;
  const exported = new Map(archive.value.files.map((file) => [file.path, file.bytes]));
  ok(![...exported.keys()].some((path) => path.toLowerCase().endsWith(".mp4")), "the reference video is not in the release");
  ok(!exported.has("Media/music/title.mid"), "no substitute title cue is shipped");
  deepEqual(Buffer.from(exported.get(MIDI) ?? new Uint8Array()), Buffer.from(readFileSync(join(SUPPLIED, "Neon-Classic-Rebalanced.mid"))), "the chosen MIDI is the supplied file, byte for byte");
  const notice = utf8Decode(exported.get("Notices/basic-demo-title.md") ?? new Uint8Array());
  match(notice, /NOASSERTION/);
  match(notice, /not CC0/);

  // Play only the archive's own bytes, away from the source project.
  const isolated = await startGameSession({ files: exported, mainFile: distribution.value.main, bundled: BUNDLED });
  await isolated.advance(20);
  deepEqual(isolated.diagnostics(), []);
  assertArtMatches(isolated);
  equal(musicTrack(isolated).file, "media/music/neon-classic-rebalanced.mid");
  await newGame(isolated);
  equal(isolated.board(), "boards/home.brd", "the exported title starts the exported Demo");
});
