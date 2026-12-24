// Stories 33.9 (#4387) and 33.10 (#4388): end-to-end acceptance tests for BASIC DEMO!'s full playable adventure.
// Boots the real newly-created Demo project and isolated `.tpk` export through `startGameSession`, walks all
// six boards, runs Destiny/Villager/Shopkeeper dialogues, `CallShop`, the 3-herb quest + Pendant chest + save/load
// anti-duplication, Pip recruitment, visible encounters (Run + Win), Budget Storm multi-target special + Hotfix heal,
// Darren's telegraphed Cape Slam boss fight, Display Room Scope Creep ending, and `game-over.prg` defeat handling.
//
// fast-test exception (AGENTS.md "Tests stay fast"; docs/guardrails.md#logging-exceptions): each playthrough boots the
// real engine and simulates board movement, dialogues, shop, battle turns, and save/load in `startGameSession`
// (cross-layer acceptance proof; listed individually in `tools/guardrails/exceptions.json`).
import { test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { platformOk } from "@tk-reawakened/platform-services";
import {
  BinaryReader,
  loadPackage,
  readBoard,
  readDistributionManifest,
  readMainFile,
  type ActorRecord,
  type SpriteActor,
} from "@tk-reawakened/core";
import {
  STARTER_DEFINITIONS,
  createDocumentWorkspace,
  createNewProject,
  prepareGamePackage,
  type NewProjectSettings,
} from "@tk-reawakened/editor-model";
import { startGameSession, type GameSession, type SaveLoadBlobHost } from "@tk-reawakened/runner-harness";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const PACK = join(repoRoot, "content", "basic-demo", "opening", "files");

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
  if ((await host.fs.read(mainPath)).ok) files.set(mainPath, host.bytesOf(mainPath)!);
  for (const path of PACK_PATHS) {
    const bytes = host.bytesOf(path);
    if (bytes !== undefined) files.set(path, bytes);
  }
  return files;
}

async function createDemo(overrides: Partial<NewProjectSettings> = {}): Promise<{ host: MemoryPlatformServices; mainPath: string }> {
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, { gameName: "BASIC DEMO", mainFile: "Demo.gam", starters: ["basic-demo"], ...overrides }, STARTER_DEFINITIONS);
  if (!created.ok) throw new Error(created.message);
  return { host, mainPath: created.mainPath };
}

async function boot(host: MemoryPlatformServices, mainPath: string, blobs?: SaveLoadBlobHost): Promise<GameSession> {
  const files = await projectFiles(host, mainPath);
  return startGameSession({ files, mainFile: mainPath, bundled: BUNDLED, ...(blobs === undefined ? {} : { blobs }) });
}

async function skipOpening(session: GameSession): Promise<void> {
  if (session.tick() === 0) await session.advance(20);
  for (let beat = 0; beat < 12 && session.globals()["demo_opening_done"] !== 1; beat += 1) {
    session.press("ENTER", "Enter");
    await session.advance(20);
  }
  await session.advance(20);
  equal(session.globals()["demo_opening_done"], 1, "opening finished cleanly");
}

function playerPos(session: GameSession): { x: number; y: number } {
  const p = session.state().sprites.players[0];
  ok(p, "controlled player sprite exists");
  return { x: p.x, y: p.y };
}

function findItem(session: GameSession, sourceEnd: string): SpriteActor | undefined {
  return session.state().sprites.items.find((item) => item.visible && item.source.toLowerCase().endsWith(sourceEnd.toLowerCase()));
}

function itemCount(session: GameSession, source: string): number {
  return session.state().inventory.items
    .filter((entry) => entry.source.toLowerCase() === source.toLowerCase())
    .reduce((sum, entry) => sum + entry.quantity, 0);
}

function actorByName(session: GameSession, name: string): ActorRecord | undefined {
  return session.state().actors.actors.find((actor) => actor.name === name);
}

function musicTrack(session: GameSession): string | undefined {
  return session.state().audio.tracks.find((track) => track.name === "music")?.file ?? undefined;
}

async function dismissText(session: GameSession, maxPresses = 10): Promise<void> {
  for (let i = 0; i < maxPresses; i += 1) {
    if (session.drawnText().length === 0) break;
    session.press("ENTER", "Enter");
    await session.advance(15);
  }
}

async function settleMovement(session: GameSession): Promise<void> {
  for (let i = 0; i < 20 && session.state().sprites.players[0]?.movement.active; i += 1) {
    await session.advance(2);
  }
}

async function stepMove(session: GameSession, key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight", stopOnBoard?: string): Promise<boolean> {
  await settleMovement(session);
  if (stopOnBoard && session.board() === stopOnBoard) return true;
  const before = playerPos(session);
  await session.hold(key, key, 18);
  await settleMovement(session);
  if (stopOnBoard && session.board() === stopOnBoard) return true;
  const after = playerPos(session);
  return after.x !== before.x || after.y !== before.y;
}

async function walkTo(
  session: GameSession,
  targetX: number,
  targetY: number,
  options: { stopOnBoard?: string; maxSteps?: number; tolerance?: number } = {},
): Promise<void> {
  const tol = options.tolerance ?? 18;
  const maxSteps = options.maxSteps ?? 80;
  const visited = new Set<string>();
  const dirs: { key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight"; dx: number; dy: number }[] = [
    { key: "ArrowLeft", dx: -32, dy: 0 },
    { key: "ArrowRight", dx: 32, dy: 0 },
    { key: "ArrowDown", dx: 0, dy: 32 },
    { key: "ArrowUp", dx: 0, dy: -32 },
  ];
  for (let step = 0; step < maxSteps; step += 1) {
    if (options.stopOnBoard && session.board() === options.stopOnBoard) return;
    const { x, y } = playerPos(session);
    visited.add(`${x},${y}`);
    if (Math.abs(targetX - x) <= tol && Math.abs(targetY - y) <= tol) return;

    const scored = dirs
      .map((dir) => ({
        ...dir,
        dist: Math.abs(targetX - (x + dir.dx)) + Math.abs(targetY - (y + dir.dy)),
        seen: visited.has(`${x + dir.dx},${y + dir.dy}`),
      }))
      .sort((a, b) => (a.seen === b.seen ? a.dist - b.dist : a.seen ? 1 : -1));

    let moved = false;
    for (const candidate of scored) {
      if (await stepMove(session, candidate.key, options.stopOnBoard)) {
        moved = true;
        break;
      }
    }
    if (!moved) break;
  }
  if (options.stopOnBoard && session.board() === options.stopOnBoard) return;
  const pos = playerPos(session);
  throw new Error(`walkTo(${targetX}, ${targetY}) did not arrive; at (${pos.x}, ${pos.y}) on ${session.board()}`);
}

async function enterBoardThrough(session: GameSession, x: number, y: number, expectedBoard: string): Promise<void> {
  await walkTo(session, x, y, { stopOnBoard: expectedBoard, tolerance: 18, maxSteps: 70 });
  for (let i = 0; i < 6 && session.board() !== expectedBoard; i += 1) {
    const pos = playerPos(session);
    const dx = x - pos.x;
    const dy = y - pos.y;
    const key: "ArrowRight" | "ArrowLeft" | "ArrowDown" | "ArrowUp" =
      Math.abs(dy) >= Math.abs(dx) ? (dy >= 0 ? "ArrowDown" : "ArrowUp") : (dx >= 0 ? "ArrowRight" : "ArrowLeft");
    await stepMove(session, key, expectedBoard);
  }
  equal(session.board(), expectedBoard, `entered ${expectedBoard}`);
  await session.advance(15);
}

/** Walk to an adjacent tile and face the sprite before pressing Space. */
async function faceSprite(
  session: GameSession,
  sourceEnd: string,
  approachOffset: { dx: number; dy: number; faceKey: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" } = { dx: 0, dy: 32, faceKey: "ArrowUp" },
): Promise<void> {
  const sprite = findItem(session, sourceEnd);
  ok(sprite, `expected visible sprite ${sourceEnd} on ${session.board()}`);
  await walkTo(session, sprite.x + approachOffset.dx, sprite.y + approachOffset.dy, { tolerance: 18, maxSteps: 80 });
  const pos = playerPos(session);
  const dx = sprite.x - pos.x;
  const dy = sprite.y - pos.y;
  const faceKey =
    Math.abs(dy) >= Math.abs(dx)
      ? (dy < 0 ? "ArrowUp" : dy > 0 ? "ArrowDown" : approachOffset.faceKey)
      : (dx < 0 ? "ArrowLeft" : "ArrowRight");
  await session.hold(faceKey, faceKey, 2);
}

async function activateSprite(...args: Parameters<typeof faceSprite>): Promise<void> {
  await faceSprite(...args);
  args[0].press(" ", "Space", " ");
  await args[0].advance(25);
}

async function collectAfterBattle(session: GameSession): Promise<void> {
  await faceSprite(session, "herb-moonleaf-pickup.itm");
  await settleMovement(session);
  // Compare the actual map, not the board key. The message occupies the top and
  // animated sprites can change in the middle. The lower scenery must stay put.
  function scenery(): string {
    const { w, h, rgba } = session.composed();
    return createHash("sha256").update(rgba.subarray((h - 64) * w * 4)).digest("hex");
  }
  const map = scenery();
  session.press(" ", "Space", " ");
  let visible = 0;
  for (let tick = 0; tick < 20; tick += 1) {
    await session.advance(1);
    equal(scenery(), map, `Woodland stays visible on pickup tick ${tick}`);
    const message = session.drawnText().join(" ");
    if (message.includes("Found Moonleaf Herb!")) {
      visible += 1;
      if (visible === 8) session.press("ENTER", "Enter");
    } else if (visible > 0) {
      break;
    }
  }
  ok(visible >= 8, "the actual pickup prompt stayed open until dismissed");
  equal(session.state().ui.message.visible, false);
  equal(itemCount(session, "item/herb-moonleaf.itm"), 1);
  equal(findItem(session, "herb-moonleaf-pickup.itm"), undefined);
}

function pipPictures(session: GameSession): number {
  return session.drawnPictures().filter((key) => key.includes("/characters/pip/")).length;
}

function assertPipInPartyOnly(session: GameSession): void {
  const sprites = session.state().sprites;
  equal(findItem(session, "pip-npc.itm"), undefined, "Pip's NPC has left the trail");
  equal(pipPictures(session), 0, "the rendered board has no Pip picture");
  ok(session.drawnPictures().some((key) => key.includes("/characters/hero/")), "Rowan is still drawn on the board");
  equal(session.state().party.members.length, 2);
  deepEqual(sprites.players.filter((sprite) => sprite.visible).map((sprite) => sprite.id),
    [sprites.selectedPlayer], "no second player at the board entrance");
}

async function openMenu(session: GameSession): Promise<void> {
  for (let press = 0; press < 10 && session.menuScreens() > 0; press += 1) {
    session.press("ESC", "Escape");
    await session.advance(10);
  }
  for (let press = 0; press < 10 && session.menuScreens() === 0; press += 1) {
    session.press("ENTER", "Enter");
    await session.advance(15);
  }
  while (session.menuScreens() > 1) {
    session.press("ESC", "Escape");
    await session.advance(15);
  }
}

async function closeShop(session: GameSession): Promise<void> {
  for (let i = 0; i < 6 && session.menuScreens() === 0; i += 1) {
    await session.advance(10);
  }
  for (let i = 0; i < 8 && session.menuScreens() > 0; i += 1) {
    session.press("ESC", "Escape");
    await session.advance(15);
  }
  equal(session.menuScreens(), 0, "shop closed cleanly");
}

async function saveAtTheMenu(session: GameSession, name: string): Promise<void> {
  await openMenu(session);
  for (let down = 0; down < 3; down += 1) {
    session.press("ArrowDown", "ArrowDown");
    await session.advance(12);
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

async function loadAtTheMenu(session: GameSession): Promise<void> {
  await openMenu(session);
  for (let down = 0; down < 4; down += 1) {
    session.press("ArrowDown", "ArrowDown");
    await session.advance(12);
  }
  session.press("ENTER", "Enter");
  await session.advance(20);
  session.press("ENTER", "Enter");
  await session.advance(40);
}

async function equipSlotAtMenu(session: GameSession, slotIndex: number): Promise<void> {
  await openMenu(session);
  // Equip is row 1
  session.press("ArrowDown", "ArrowDown");
  await session.advance(12);
  session.press("ENTER", "Enter");
  await session.advance(15);
  // Choose actor 0 (Rowan)
  session.press("ENTER", "Enter");
  await session.advance(15);
  for (let i = 0; i < slotIndex; i += 1) {
    session.press("ArrowDown", "ArrowDown");
    await session.advance(10);
  }
  // Open slot candidates and pick the first item
  session.press("ENTER", "Enter");
  await session.advance(15);
  session.press("ENTER", "Enter");
  await session.advance(20);
  for (let press = 0; press < 4 && session.menuScreens() > 0; press += 1) {
    session.press("ESC", "Escape");
    await session.advance(12);
  }
}

type BattleTurnState =
  | { kind: "ended" }
  | { kind: "command"; playerIndex: number };

function firstReadyPlayer(session: GameSession): number | null {
  const battle = session.state().battle;
  if (!battle || battle.outcome !== null) return null;
  const actors = session.state().actors.actors;
  const isLiving = (actorId: number): boolean => (actors.find((a) => a.id === actorId)?.stats.hp ?? 0) > 0;
  const idx = battle.parties[1].findIndex((f) => isLiving(f.actorId) && f.charge >= 75);
  return idx >= 0 ? idx : null;
}

function hasBlockingBattleText(lines: readonly string[]): boolean {
  return lines.some((line) => line !== "Could not escape." && line !== "Escaped.");
}

async function waitForBattleCommandOrEnd(
  session: GameSession,
  onDrawnText?: (lines: readonly string[]) => void,
  maxRounds = 160,
): Promise<BattleTurnState> {
  for (let i = 0; i < maxRounds; i += 1) {
    const battle = session.state().battle;
    if (!battle || battle.outcome !== null) return { kind: "ended" };
    const text = session.drawnText();
    if (onDrawnText && text.length > 0) onDrawnText(text);
    if (hasBlockingBattleText(text)) {
      session.press("ENTER", "Enter");
      await session.advance(12);
      continue;
    }
    const ready = firstReadyPlayer(session);
    if (ready !== null) {
      const before = session.tick();
      const beforeCharges = JSON.stringify(battle.parties.map((party) => party.map((fighter) => fighter.charge)));
      await session.advance(36);
      const afterBattle = session.state().battle;
      if (!afterBattle || afterBattle.outcome !== null) return { kind: "ended" };
      const afterText = session.drawnText();
      if (onDrawnText && afterText.length > 0) onDrawnText(afterText);
      const afterCharges = JSON.stringify(afterBattle.parties.map((party) => party.map((fighter) => fighter.charge)));
      const afterReady = firstReadyPlayer(session);
      if (
        beforeCharges === afterCharges &&
        !hasBlockingBattleText(afterText) &&
        afterReady !== null &&
        session.tick() > before
      ) {
        return { kind: "command", playerIndex: afterReady };
      }
      continue;
    }
    await session.advance(12);
  }
  throw new Error(`battle timed out waiting for command or end; charges=${JSON.stringify(session.state().battle?.parties)} text=${JSON.stringify(session.drawnText())}`);
}

async function battleSelectCommand(session: GameSession, row: number): Promise<void> {
  for (let i = 0; i < row; i += 1) {
    session.press("DOWN", "ArrowDown");
    await session.advance(10);
  }
  session.press("ENTER", "Enter");
  await session.advance(15);
}

test("Story 33.9/33.10: all 6 boards have random encounters disabled, main declares gameOverPrg, and isolated export boots cleanly", async () => {
  const { host, mainPath } = await createDemo();
  const main = readMainFile(new BinaryReader(host.bytesOf(mainPath) ?? new Uint8Array(), mainPath));
  ok(main.ok);
  if (!main.ok) return;
  equal(main.value.fightingDisabled, 1, "Demo disables random battles globally");
  equal(main.value.gameOverPrg, "game-over.prg", "Demo registers explicit gameOverPrg");

  for (const boardName of ["home.brd", "town.brd", "shop.brd", "woodland.brd", "clubhouse.brd", "display-room.brd"]) {
    const raw = host.bytesOf(`Boards/${boardName}`);
    ok(raw, `Boards/${boardName} exists`);
    const parsed = readBoard(new BinaryReader(raw!, `Boards/${boardName}`));
    ok(parsed.ok, `${boardName} parses`);
    if (parsed.ok) equal(parsed.value.properties.allowBattles, 0, `${boardName} has allowBattles === 0`);
  }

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
    version: "0.8.0",
  });
  exportWorkspace.dispose();
  if (!outcome.ok) throw new Error(outcome.message);

  const archive = loadPackage({ kind: "tpk", name: outcome.value.package.fileName, bytes: outcome.value.package.bytes });
  ok(archive.ok);
  if (!archive.ok) return;
  const dist = readDistributionManifest(archive.value);
  ok(dist.ok);
  if (!dist.ok) return;
  const exported = new Map(archive.value.files.map((file) => [file.path, file.bytes]));
  for (const boardName of ["home.brd", "town.brd", "shop.brd", "woodland.brd", "clubhouse.brd", "display-room.brd"]) {
    ok(exported.has(`Boards/${boardName}`), `exported package includes Boards/${boardName}`);
  }
  ok(exported.has("Notices/basic-demo-opening.md"), "exported package includes notice");
  ok(exported.has("Prg/game-over.prg"), "exported package includes game-over.prg");
  ok(![...exported.keys()].some((p) => p.endsWith(".tkrpack") || p.endsWith(".tkrscn")), "no pack/scene source files in archive");

  const isolated = await startGameSession({ files: exported, mainFile: dist.value.main, bundled: BUNDLED });
  await skipOpening(isolated);
  equal(isolated.board(), "boards/home.brd");
  deepEqual(isolated.diagnostics(), []);
});

test("Story 33.9: Hometown, Destiny, Corner Shop + CallShop, Woodland 3-herb quest & Pendant chest, Save/Load anti-duplication", async () => {
  const { host, mainPath } = await createDemo();
  const first = await boot(host, mainPath);
  await skipOpening(first);

  // Leave Home through south door -> Hometown Plaza.
  await enterBoardThrough(first, 320, 464, "boards/town.brd");
  equal(musicTrack(first), "media/music/demo-town.mid", "town plays demo-town.mid");

  // Talk to Villager and Destiny.
  await activateSprite(first, "villager.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  await dismissText(first);
  await activateSprite(first, "destiny.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  await dismissText(first);
  equal(first.globals()["quest_main_stage"], 2, "Destiny advances main objective to stage 2");
  equal(first.globals()["phone_msg_count"], 4, "Destiny sends 4th phone message");

  // Enter Corner Shop -> Shopkeeper starts herb quest and opens CallShop.
  await enterBoardThrough(first, 432, 287, "boards/shop.brd");
  await activateSprite(first, "shopkeeper.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  await dismissText(first);
  // CallShop opens after Shopkeeper dialogue ends; confirm active Shop screen in menu state.
  ok(first.state().menu.screens.some((screen) => screen.screen === "shop"), `CallShop opened: ${JSON.stringify(first.state().menu.screens)}`);
  equal(first.globals()["demo_herb_quest_stage"], 1, "Shopkeeper starts 3-herb quest");
  const goldBefore = first.state().inventory.gold;
  const potionsBefore = itemCount(first, "item/health-potion.itm");
  // Buy 1 Health Potion (row 0 -> Buy row 0 -> 1x row 0).
  first.press("ENTER", "Enter");
  await first.advance(15);
  first.press("ENTER", "Enter");
  await first.advance(15);
  first.press("ENTER", "Enter");
  await first.advance(20);
  equal(first.state().inventory.gold, goldBefore - 20, "buying potion spent 20 GP");
  equal(itemCount(first, "item/health-potion.itm"), potionsBefore + 1, "inventory gained 1 Health Potion");
  // Close CallShop cleanly.
  await closeShop(first);

  // Exit Shop -> Hometown -> Woodland trail.
  await enterBoardThrough(first, 304, 464, "boards/town.brd");
  await enterBoardThrough(first, 880, 351, "boards/woodland.brd");
  equal(musicTrack(first), "media/music/demo-woodland.mid", "woodland plays demo-woodland.mid");

  // Collect Moonleaf, Redcap, Sunbell herbs and Pendant of Potential chest.
  await activateSprite(first, "herb-moonleaf-pickup.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  await dismissText(first);
  equal(findItem(first, "herb-moonleaf-pickup.itm"), undefined, "moonleaf disappears immediately on pickup");
  await walkTo(first, 272, 191);
  await activateSprite(first, "pendant-chest.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  await dismissText(first);
  equal(findItem(first, "pendant-chest.itm"), undefined, "pendant chest disappears immediately after opening");
  await activateSprite(first, "herb-redcap-pickup.itm", { dx: 0, dy: -32, faceKey: "ArrowDown" });
  await dismissText(first);
  equal(findItem(first, "herb-redcap-pickup.itm"), undefined, "redcap disappears immediately on pickup");
  await activateSprite(first, "herb-sunbell-pickup.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  await dismissText(first);
  equal(findItem(first, "herb-sunbell-pickup.itm"), undefined, "sunbell disappears immediately on pickup");

  equal(itemCount(first, "item/herb-moonleaf.itm"), 1);
  equal(itemCount(first, "item/herb-redcap.itm"), 1);
  equal(itemCount(first, "item/herb-sunbell.itm"), 1);
  equal(itemCount(first, "item/pendant-potential.itm"), 1);
  // Equip Pendant of Potential in the neck slot (slot row 1 in Equip submenu: head=0, neck=1).
  await equipSlotAtMenu(first, 1);
  ok(
    first.state().inventory.equipment.some((entry) => entry.slot === "neck"),
    "Pendant of Potential equipped in neck slot",
  );

  // Return to Shopkeeper to turn in the 3 herbs once (stay south on plaza past school door before entering shop).
  await enterBoardThrough(first, 16, 351, "boards/town.brd");
  await walkTo(first, 432, 351);
  await enterBoardThrough(first, 432, 287, "boards/shop.brd");
  const potionsBeforeQuest = itemCount(first, "item/health-potion.itm");
  await activateSprite(first, "shopkeeper.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  await dismissText(first);
  await closeShop(first);
  equal(first.globals()["demo_herb_quest_stage"], 2, "herb quest completed once");
  equal(itemCount(first, "item/herb-moonleaf.itm"), 0);
  equal(itemCount(first, "item/herb-redcap.itm"), 0);
  equal(itemCount(first, "item/herb-sunbell.itm"), 0);
  equal(itemCount(first, "item/health-potion.itm"), potionsBeforeQuest + 2, "rewarded 2 free Health Potions");

  // Save, load in a fresh session, revisit Woodland and Shop, and prove zero duplication.
  await saveAtTheMenu(first, "adv1");
  const second = await boot(host, mainPath, first.blobs);
  await skipOpening(second);
  await loadAtTheMenu(second);
  equal(second.board(), "boards/shop.brd", "loaded directly back into Shop");
  // Talking to Shopkeeper again does not grant a second herb reward.
  await activateSprite(second, "shopkeeper.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  await dismissText(second);
  await closeShop(second);
  equal(itemCount(second, "item/health-potion.itm"), potionsBeforeQuest + 2, "herb reward never duplicates");

  // Revisit Woodland: all three herbs and chest stay erased across save/load and board re-entry.
  await enterBoardThrough(second, 304, 464, "boards/town.brd");
  await enterBoardThrough(second, 880, 351, "boards/woodland.brd");
  equal(findItem(second, "herb-moonleaf-pickup.itm"), undefined, "moonleaf stays erased");
  equal(findItem(second, "herb-redcap-pickup.itm"), undefined, "redcap stays erased");
  equal(findItem(second, "herb-sunbell-pickup.itm"), undefined, "sunbell stays erased");
  equal(findItem(second, "pendant-chest.itm"), undefined, "pendant chest stays erased");
  deepEqual(second.diagnostics(), []);
});

test("Story 33.10: Run + Win visible encounters, Pip recruitment, Budget Storm + Hotfix, Darren telegraphed Cape Slam, and Scope Creep ending", async () => {
  const { host, mainPath } = await createDemo();
  const session = await boot(host, mainPath);
  await skipOpening(session);

  await enterBoardThrough(session, 320, 464, "boards/town.brd");
  await enterBoardThrough(session, 432, 287, "boards/shop.brd");
  await activateSprite(session, "shopkeeper.itm");
  await dismissText(session);
  equal(session.globals()["demo_herb_quest_stage"], 1);
  await closeShop(session);
  await enterBoardThrough(session, 304, 464, "boards/town.brd");
  await enterBoardThrough(session, 880, 351, "boards/woodland.brd");

  // Encounter 1: Run keeps slime-patrol.itm intact and does not auto-retrigger (stock Run succeeds 2-in-5 per attempt).
  await activateSprite(session, "slime-patrol.itm", { dx: -32, dy: 0, faceKey: "ArrowRight" });
  await dismissText(session);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const state = await waitForBattleCommandOrEnd(session);
    if (state.kind === "ended") break;
    await battleSelectCommand(session, 3); // Run
  }
  equal((await waitForBattleCommandOrEnd(session)).kind, "ended", "escaped encounter 1 via Run");
  await dismissText(session);
  equal(session.board(), "boards/woodland.brd");
  equal(session.globals()["demo_enc_woodland_1"] ?? 0, 0, "Run did not mark encounter cleared");
  ok(findItem(session, "slime-patrol.itm"), "escaped patrol remains visible on board");
  await session.advance(30);
  ok(!session.state().battle || session.state().battle?.outcome !== null, "advancing ticks after Run does not auto-retrigger");

  // Re-engage Encounter 1 and Win.
  await activateSprite(session, "slime-patrol.itm", { dx: -32, dy: 0, faceKey: "ArrowRight" });
  await dismissText(session);
  for (let turn = 0; turn < 12; turn += 1) {
    if ((await waitForBattleCommandOrEnd(session)).kind === "ended") break;
    await battleSelectCommand(session, 0); // Fight
    session.press("ENTER", "Enter"); // confirm enemy 0
    await session.advance(20);
  }
  await dismissText(session);
  equal(session.globals()["demo_enc_woodland_1"], 1, "Encounter 1 victory flag set");
  equal(findItem(session, "slime-patrol.itm"), undefined, "defeated patrol erased");
  await collectAfterBattle(session);

  // Recruit Pip.
  await activateSprite(session, "pip-npc.itm", { dx: -32, dy: 0, faceKey: "ArrowRight" });
  equal(session.state().party.members.length, 2);
  equal(session.state().ui.message.visible, true);
  equal(pipPictures(session), 1, "only the talking NPC is drawn during recruitment");
  session.press("ENTER", "Enter");
  await session.advance(15);
  match(session.drawnText().join(" "), /Pip joined/);
  equal(pipPictures(session), 1, "no duplicate player during the joined message");
  await dismissText(session);
  equal(session.globals()["demo_pip_recruited"], 1, "Pip recruited flag set");
  assertPipInPartyOnly(session);
  await enterBoardThrough(session, 16, 351, "boards/town.brd");
  assertPipInPartyOnly(session);
  await enterBoardThrough(session, 880, 351, "boards/woodland.brd");
  assertPipInPartyOnly(session);
  deepEqual(playerPos(session), { x: 48, y: 351 });
  equal(await stepMove(session, "ArrowRight"), true, "walk east after returning from town");
  deepEqual(playerPos(session), { x: 80, y: 351 });

  // Encounter 2 (2 foes): test Rowan's Budget Storm (multi-target) + Pip's Hotfix + potion + Win.
  await activateSprite(session, "woodland-ambush.itm", { dx: -32, dy: 0, faceKey: "ArrowRight" });
  await dismissText(session);
  let usedBudgetStorm = false;
  let usedHotfix = false;
  let usedItem = false;
  for (let turn = 0; turn < 25; turn += 1) {
    const turnState = await waitForBattleCommandOrEnd(session);
    if (turnState.kind === "ended") break;
    const isRowanTurn = turnState.playerIndex === 0;
    const foesBefore = (session.state().battle?.parties[0] ?? []).map((f) => session.state().actors.actors.find((a) => a.id === f.actorId)?.stats.hp ?? 0);
    if (!usedBudgetStorm && isRowanTurn) {
      await battleSelectCommand(session, 1); // Special
      session.press("DOWN", "ArrowDown"); // select Budget Storm (index 1)
      await session.advance(12);
      session.press("ENTER", "Enter"); // execute Budget Storm
      await session.advance(12);
      session.press("ENTER", "Enter"); // confirm target enemy 0
      await session.advance(40);
      usedBudgetStorm = true;
      const foesAfter = (session.state().battle?.parties[0] ?? []).map((f) => session.state().actors.actors.find((a) => a.id === f.actorId)?.stats.hp ?? 0);
      const [foe0Before, foe1Before] = foesBefore;
      const [foe0After, foe1After] = foesAfter;
      ok(
        foe0Before !== undefined &&
          foe1Before !== undefined &&
          foe0After !== undefined &&
          foe1After !== undefined &&
          foe0After < foe0Before &&
          foe1After < foe1Before,
        `Budget Storm damaged both foes: before=${JSON.stringify(foesBefore)} after=${JSON.stringify(foesAfter)}`,
      );
        continue;
      }
    if (!usedHotfix && !isRowanTurn) {
      await battleSelectCommand(session, 1); // Special (Pip has Hotfix at index 0)
      session.press("ENTER", "Enter"); // choose Hotfix
      await session.advance(12);
      session.press("ENTER", "Enter"); // target Rowan (party index 0)
      await session.advance(25);
      usedHotfix = true;
      const rowan = actorByName(session, "Rowan")!;
      ok(rowan.stats.hp <= rowan.stats.maxHp, "Hotfix healed clamped to Rowan maxHp");
      continue;
    }
    if (!usedItem && !isRowanTurn) {
      await battleSelectCommand(session, 2); // Items
      session.press("ENTER", "Enter"); // use first battle item
      await session.advance(12);
      session.press("ENTER", "Enter"); // target ally 0
      await session.advance(25);
      usedItem = true;
      continue;
    }
    await battleSelectCommand(session, 0); // Fight
    session.press("ENTER", "Enter");
    await session.advance(20);
  }
  await dismissText(session);
  ok(usedBudgetStorm, "tested Rowan's Budget Storm multi-target special");
  ok(usedHotfix, "tested Pip's Hotfix special");
  equal(session.globals()["demo_enc_woodland_2"], 1, "Encounter 2 cleared");

  // Enter Rival Clubhouse -> battle Darren + Slime Attendant and observe telegraphed Cape Slam.
  await enterBoardThrough(session, 816, 319, "boards/clubhouse.brd");
  equal(musicTrack(session), "media/music/demo-clubhouse.mid", "clubhouse plays demo-clubhouse.mid");
  await activateSprite(session, "darren-npc.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  await dismissText(session);

  let sawTelegraph = false;
  let sawCapeSlam = false;
  for (let turn = 0; turn < 50; turn += 1) {
    const status = await waitForBattleCommandOrEnd(session, (lines) => {
      if (lines.some((l) => l.includes("A heavy Cape Slam is coming next turn"))) sawTelegraph = true;
      if (lines.some((l) => l.includes("unleashes Executive Cape Slam"))) sawCapeSlam = true;
    });
    if (status.kind === "ended") break;
    const rowan = actorByName(session, "Rowan")!;
    const pip = actorByName(session, "Pip")!;
    const [darrenFoe, slimeFoe] = session.state().battle?.parties[0] ?? [];
    const darrenHp = darrenFoe ? (session.state().actors.actors.find((a) => a.id === darrenFoe.actorId)?.stats.hp ?? 0) : 0;
    const slimeHp = slimeFoe ? (session.state().actors.actors.find((a) => a.id === slimeFoe.actorId)?.stats.hp ?? 0) : 0;
    const waitOnSlamTarget = !sawCapeSlam && darrenHp <= 18 && slimeHp > 0;
    if (status.playerIndex === 1) {
      // Pip: heal whichever living ally is most hurt once below 65% HP, otherwise attack.
      const rowanHurt = rowan.stats.hp > 0 && rowan.stats.hp <= rowan.stats.maxHp - 16;
      const pipHurt = pip.stats.hp > 0 && pip.stats.hp <= pip.stats.maxHp - 16;
      if ((rowanHurt || pipHurt) && pip.stats.smp >= 3) {
        await battleSelectCommand(session, 1); // Special -> Hotfix (index 0)
        session.press("ENTER", "Enter");
        await session.advance(12);
        if (!rowanHurt && pipHurt) {
          session.press("DOWN", "ArrowDown");
          await session.advance(10);
        }
        session.press("ENTER", "Enter");
        await session.advance(25);
        continue;
      }
      await battleSelectCommand(session, 0); // Fight
      if (waitOnSlamTarget) {
        session.press("DOWN", "ArrowDown"); // hit Slime Attendant so Darren reaches Turn 3 Cape Slam
        await session.advance(10);
      }
      session.press("ENTER", "Enter");
      await session.advance(20);
      continue;
    }
    // Rowan: use Dramatic Slash when SMP allows (without ending Darren before his Turn 3 slam), else Fight or Potion.
    if (rowan.stats.hp <= 15 && itemCount(session, "item/health-potion.itm") > 0) {
      await battleSelectCommand(session, 2); // Items
      session.press("ENTER", "Enter");
      await session.advance(12);
      session.press("ENTER", "Enter");
      await session.advance(25);
      continue;
    }
    if (rowan.stats.smp >= 3 && sawCapeSlam) {
      await battleSelectCommand(session, 1); // Special -> Dramatic Slash (index 0)
      session.press("ENTER", "Enter");
      await session.advance(12);
      session.press("ENTER", "Enter");
      await session.advance(25);
      continue;
    }
    await battleSelectCommand(session, 0); // Fight
    if (waitOnSlamTarget) {
      session.press("DOWN", "ArrowDown");
      await session.advance(10);
    }
    session.press("ENTER", "Enter");
    await session.advance(20);
  }
  await dismissText(session);
  equal(session.state().battle?.outcome, 2, "Darren boss battle ended in victory");
  ok(sawTelegraph, "observed Darren's telegraphed Cape Slam warning");
  ok(sawCapeSlam, "observed Darren unleashing Executive Cape Slam");
  equal(session.globals()["demo_boss_darren_cleared"], 1);
  equal(session.globals()["demo_mascot_recovered"], 1);
  equal(session.globals()["quest_main_stage"], 3);
  equal(itemCount(session, "item/mascot-trophy.itm"), 1);

  // Return to Town -> High School Display Room -> return mascot -> Scope Creep ending.
  await enterBoardThrough(session, 304, 464, "boards/woodland.brd");
  assertPipInPartyOnly(session);
  deepEqual(playerPos(session), { x: 816, y: 383 });
  equal(await stepMove(session, "ArrowLeft"), true, "walk west after returning from the clubhouse");
  await walkTo(session, 720, 383);
  await enterBoardThrough(session, 16, 351, "boards/town.brd");
  await walkTo(session, 688, 351);
  await enterBoardThrough(session, 688, 255, "boards/display-room.brd");
  await activateSprite(session, "display-case.itm", { dx: 0, dy: 32, faceKey: "ArrowUp" });
  const endingLines: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    for (const line of session.drawnText()) if (!endingLines.includes(line)) endingLines.push(line);
    if (session.globals()["demo_ending_done"] === 1 && session.drawnText().length === 0) break;
    session.press("ENTER", "Enter");
    await session.advance(15);
  }
  equal(session.globals()["demo_ending_done"], 1);
  equal(session.globals()["quest_main_stage"], 4);
  equal(itemCount(session, "item/mascot-trophy.itm"), 0);
  equal(musicTrack(session), "media/music/demo-victory.mid", "ending plays demo-victory.mid");
  ok(endingLines.some((l) => l.includes("Scope creep rejected")), `ending included Scope Creep rejection: ${JSON.stringify(endingLines)}`);
  deepEqual(session.diagnostics(), []);
});

test("Story 33.10: losing all party HP runs game-over.prg explicitly without silent auto-checkpoint", async () => {
  const { host, mainPath } = await createDemo();
  const session = await boot(host, mainPath);
  await skipOpening(session);
  await saveAtTheMenu(session, "prebattle");

  // Drop Rowan to 1 HP before entering battle so a single enemy strike triggers party defeat -> game-over.prg.
  const rowan = actorByName(session, "Rowan");
  ok(rowan, "Rowan exists");
  rowan.stats.hp = 1;

  await enterBoardThrough(session, 320, 464, "boards/town.brd");
  await enterBoardThrough(session, 880, 351, "boards/woodland.brd");
  await activateSprite(session, "slime-patrol.itm", { dx: -32, dy: 0, faceKey: "ArrowRight" });
  await dismissText(session);

  // Wait for enemy turn to defeat Rowan and hand off to Start.gameOverPrg (`game-over.prg`).
  for (let tick = 0; tick < 100; tick += 1) {
    if (session.state().ui.actionSurfaces.some((s) => s.id === "gameover")) break;
    if (session.drawnText().length > 0) {
      session.press("ENTER", "Enter");
    } else if (firstReadyPlayer(session) !== null) {
      await battleSelectCommand(session, 0);
      session.press("ENTER", "Enter");
    }
    await session.advance(15);
  }

  const gameOverSurface = session.state().ui.actionSurfaces.find((s) => s.id === "gameover");
  ok(gameOverSurface, `game-over surface rendered: ${JSON.stringify(session.state().ui.actionSurfaces)}`);
  deepEqual(gameOverSurface.items.map((item) => item.label), ["Load Save", "Restart Game"], "offers Load Save and Restart Game");
  const music = session.state().audio.tracks.find((entry) => entry.name === "music");
  equal(music?.file, "media/music/demo-game-over.mid", "the defeat screen plays the game over cue (#5197)");
  equal(music?.state, "playing");
  equal(music?.voices[0]?.loop, false, "the game over cue plays once");
  deepEqual((await session.blobs.list?.("saves", session.gameId)) ?? [], ["saved/prebattle.sav"], "defeat does not silently overwrite saves");

  // Activate Restart Game (second uiItem: ArrowDown + Enter) and confirm game restarts cleanly from opening.
  session.press("DOWN", "ArrowDown");
  await session.advance(10);
  session.press("ENTER", "Enter");
  await session.advance(25);
  equal(session.board(), "boards/home.brd", "Restart Game resets cleanly to home.brd");
});
