// Story 33.8 (#4386): the BASIC DEMO phone is the game's menu. These cases create the Demo through the ordinary
// new-project path, play the real opening, and use the phone with the pointer and keyboard on the real engine: its
// screens read the opening's message and objective, change real inventory and equipment, save, load and change the
// shared settings.
//
// The Demo is created, booted and played through its opening once (the `before` hook, about 1.5 s); every case reuses
// that session, so each stays under the one-second rule. A stubbed board would not prove the phone against the opening's
// own state. The cases run in order: each leaves the phone on its home screen.
import { before, test } from "node:test";
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { createNewProject } from "@tk-reawakened/editor-model";
import { DEMO_INSTALLER_FIXTURE as STARTER_DEFINITIONS } from "../demo-installer-fixture.ts";
import { startGameSession, type GameSession } from "@tk-reawakened/runner-harness";
import { newSave, shown as shownOn, tap as tapOn, type PhoneItem } from "./demo-phone.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const PACK = join(repoRoot, "content", "basic-demo", "opening", "files");

function walk(directory: string, prefix: string, found: Map<string, Uint8Array>): Map<string, Uint8Array> {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const key = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) walk(join(directory, entry.name), key, found);
    else found.set(key, new Uint8Array(readFileSync(join(directory, entry.name))));
  }
  return found;
}

let game: GameSession;

const shown = (view: string): Promise<readonly PhoneItem[]> => shownOn(game, view);
const tap = (id: string, view: string): Promise<readonly PhoneItem[]> => tapOn(game, id, view);

/** The id of the button the screen now up has focused. */
const focused = (): string | undefined => {
  const screen = game.state().ui.actionSurfaces.at(-1) as { readonly items: readonly PhoneItem[]; readonly selection: number };
  return screen.items[screen.selection]?.id;
};

async function key(name: string, code: string): Promise<void> {
  game.press(name, code);
  await game.advance(8);
}

const text = (items: readonly PhoneItem[]): string => items.find((item) => item.id === "text")?.label ?? "";
const labels = (items: readonly PhoneItem[]): string[] => items.map((item) => item.label);
const potions = (): number => game.state().inventory.items.find((entry) => entry.handle === "Health Potion")?.quantity ?? 0;
const worn = (slot: string): string => {
  const state = game.state();
  const record = state.inventory.equipment.find((entry) => entry.slot === slot);
  return state.inventory.items.find((entry) => entry.id === record?.itemId)?.handle ?? "";
};

before(async () => {
  const bundled = new Map<string, Uint8Array>();
  for (const folder of ["media/fonts", "media/cursors", "stock"]) walk(join(repoRoot, folder), folder, bundled);
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, { gameName: "BASIC DEMO", mainFile: "Demo.gam", starters: ["basic-demo"] }, STARTER_DEFINITIONS);
  if (!created.ok) throw new Error(created.message);
  const files = new Map([[created.mainPath, host.bytesOf(created.mainPath)!]]);
  for (const path of walk(PACK, "", new Map()).keys()) {
    const bytes = host.bytesOf(path);
    if (bytes !== null && bytes !== undefined) files.set(path, bytes);
  }
  ok(files.has("Prg/game-menu.prg"), "the new project holds the phone's program");
  game = await startGameSession({ files, mainFile: created.mainPath, bundled });
  await game.advance(20);
  for (let beat = 0; beat < 10 && game.globals()["demo_opening_done"] !== 1; beat += 1) {
    game.press("ENTER", "Enter");
    await game.advance(20);
  }
  await game.advance(20);
});

test("the menu key opens the phone's two-column home grid", async () => {
  game.press("ENTER", "Enter");
  const home = await shown("home");
  deepEqual(labels(home), ["Messages", "Quests", "Party", "Items", "Equipment", "Save/Load", "Settings", "Close"]);
  ok(home[0]!.bounds.y === home[1]!.bounds.y && home[0]!.bounds.x < home[1]!.bounds.x, "two columns");
});

test("Messages shows what the opening recorded", async () => {
  const opening = text(await tap("go:messages", "messages"));
  for (let index = 1; index <= 3; index += 1) ok(opening.includes(`Destiny: ${String(game.globals()[`phone_msg_${index}_text`])}`), opening);
  await tap("back", "home");
});

test("a message that does not fit is paged", async () => {
  // A fourth, long message. Wrapping it takes the script several ticks, and the buttons still answer afterwards.
  game.setGlobal("phone_msg_4_from", "Destiny");
  game.setGlobal("phone_msg_4_text", `${"also the website is down. ".repeat(32)}last one`);
  game.setGlobal("phone_msg_count", 4);
  const first = text(await tap("go:messages", "messages"));
  ok(!first.includes("last one"));
  ok(text(await tap("next", "messages")).includes("last one"));
  equal(text(await tap("prev", "messages")), first);
  await tap("back", "home");
});

test("Quests gives the opening's objective and Party the real member", async () => {
  const quests = text(await tap("go:quests", "quests"));
  ok(quests.includes(String(game.globals()["quest_main_objective"])), quests);
  await tap("back", "home");

  match(text(await tap("go:party", "party")), /Rowan .*HP 40\/40 .*Dramatic Slash/);
  await tap("back", "home");
});

test("Equipment removes and equips the real gear", async () => {
  await tap("go:equipment", "equipment");
  const slots = await tap("member:1", "slots");
  equal(slots.find((item) => item.id === "slot:right-hand")?.value, "Fencing Foil");
  await tap("slot:right-hand", "fit");
  await tap("remove", "slots");
  equal(worn("right-hand"), "");
  equal(focused(), "slot:right-hand", "the note that appeared did not move the focus");
  const fit = await tap("slot:right-hand", "fit");
  await tap(fit.find((item) => item.label === "Fencing Foil")!.id, "slots");
  equal(worn("right-hand"), "Fencing Foil");
  await tap("back", "equipment");
  await tap("back", "home");
});

/** From the home screen, choose the Health Potion and then `action`. */
async function potion(action: "use" | "drop"): Promise<void> {
  const held = await tap("go:items", "items");
  await tap(held.find((item) => item.label === "Health Potion")!.id, "item");
  await tap(action, action === "use" ? "who" : "items");
}

test("using a Health Potion spends one", async () => {
  match(text(await tap("go:items", "items")), new RegExp(`Gold ${game.state().inventory.gold}`));
  await tap("back", "home");
  equal(potions(), 3);
  await potion("use");
  await tap("who:1", "items");
  equal(potions(), 2);
  await tap("back", "home");
});

test("a save is made from the phone, and the game then changes", async () => {
  await tap("go:saves", "saves");
  await tap("go:savepick", "savepick");
  const write = game.blobs.write;
  const written: string[] = [];
  game.blobs.write = (area, id, path, bytes) => {
    written.push(path);
    return write.call(game.blobs, area, id, path, bytes);
  };
  await newSave(game, "", "savepick");
  equal(written.length, 0, "a cancelled name saves nothing");
  const saved = text(await newSave(game, "My save 1", "saves"));
  game.blobs.write = write;
  equal(saved, "Saved as My save 1.");
  ok(written.some((path) => path.endsWith("my save 1.sav")), `wrote ${written.join()}`);
  await tap("back", "home");
  await potion("drop");
  equal(potions(), 1);
  await tap("back", "home");
});

test("an item opens on Use, even after the last one was dropped", async () => {
  const held = await tap("go:items", "items");
  await tap(held.find((item) => item.label === "Health Potion")!.id, "item");
  await key("SPACE", "Space"); // chooses whatever has the focus
  await shown("who");
  equal(potions(), 1);
  await tap("back", "item");
  await tap("back", "items");
  await tap("back", "home");
});

test("a name already used asks before it replaces that save", async () => {
  await tap("go:saves", "saves");
  await tap("go:savepick", "savepick");
  await newSave(game, "MY SAVE 1", "confirm");
  equal(focused(), "no");
  await tap("back", "savepick");
  await tap("back", "saves");
  await tap("back", "home");
});

test("a save that cannot be written is not reported as made", async () => {
  const write = game.blobs.write;
  game.blobs.write = async () => false;
  await tap("go:saves", "saves");
  await tap("go:savepick", "savepick");
  await tap("over:my save 1", "confirm");
  const after = await tap("yes", "saves");
  game.blobs.write = write;
  equal(text(after), "The game could not be saved.");
  await tap("back", "home");
});

test("a load asks first, opens on No every time, and No keeps the game", async () => {
  await tap("go:saves", "saves");
  await tap("go:loadpick", "loadpick");
  const confirm = await tap("load:my save 1", "confirm");
  deepEqual(confirm.filter((item) => item.enabled).map((item) => item.label), ["No", "Yes", "Back"]);
  equal(focused(), "no", "the overwrite before this one ended on Yes");
  await key("ArrowDown", "ArrowDown"); // focus Yes, then back out
  equal(focused(), "yes");
  await key("ESC", "Escape");
  await shown("loadpick");
  await tap("load:my save 1", "confirm");
  equal(focused(), "no");
  await key("SPACE", "Space"); // chooses whatever has the focus
  await shown("loadpick");
  equal(potions(), 1);
});

test("Yes loads the save the phone made", async () => {
  await tap("load:my save 1", "confirm");
  await tap("yes", "saves");
  equal(potions(), 2, "the saved inventory came back");
  await tap("back", "home");
});

test("Settings changes the shared preference, and the keyboard closes the phone", async () => {
  await tap("go:settings", "settings");
  await tap("set:reduceMotion", "settings");
  equal(game.state().ui.preferences.reduceMotion, true);
  await key("ESC", "Escape");
  await shown("home");
  await key("ESC", "Escape");
  await game.advance(20);
  equal(game.menuScreens(), 0);
  deepEqual(game.diagnostics(), []);
});
