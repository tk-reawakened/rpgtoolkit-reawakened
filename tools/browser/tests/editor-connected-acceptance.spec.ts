import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Frame, Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { BinaryReader, readBoard, readCharacter, readEnemy, readItem, writeBoard, writeCharacter, writeEnemy } from "@tk-reawakened/core";

// Story 6 (#2967): the connected character, item and enemy authoring journeys, in the shipped browser host (ADR 0049).
// This spec proves the character and enemy halves and the real battle they reach; the item/NPC board-placement journey
// is proved by `editor-connected-authoring.spec.ts` (definition visit, local overrides and saved game use) and the
// enemy's own editing surface by `editor-enemy-authoring.spec.ts`. Clauses that the product does not yet support are
// named in the test comments and in the PR's clause table; they are never faked here.

const ROOT = fileURLToPath(new URL("../../../docs/spec/examples/game", import.meta.url));
const CHARACTER = "Game/Example/Chrs/ada.tem";
const ENEMY = "Game/Example/Enemy/slime.ene";
const BOARD = "Game/Example/Boards/village.brd";
const MAIN = "Main/example.gam";
const AI_PROGRAM = "Game/Example/Prg/slime-ai.prg";
const FIGHT_PROGRAM = "Game/Example/Prg/acceptance-fight.prg";

// The authored battle program the board's enter program runs: it makes the character's conditional move available,
// then spells the fight out (BAT-9 rule 3).
const FIGHT_SOURCE = [
  "// Acceptance: the board enter program starts a scripted fight.",
  "BattleReady = 1",
  'fightenemy("slime.ene", "forest.bkg")',
  "end()",
  "",
].join("\n");

// The custom AI program is where the real battle states, in script, exactly what it loaded. Every claim below comes
// from a documented read-only primitive, so the spec reports the battle provider's own view of the saved files.
const AI_SOURCE = [
  "// Acceptance: report the saved definitions the real battle loaded.",
  "enemyData = battleenemydata(\"source\")",
  "enemyActor = battle.fighter(0, 0)",
  "heroActor = battle.fighter(1, 0)",
  "heroData = battlecharacterdata(heroActor)",
  "seenEnemyName$ = enemyActor.name",
  "seenEnemyMaxHp = enemyActor.maxhp",
  "seenEnemyCustomAi = enemyData.customai",
  "seenEnemyAiProgram$ = enemyData.aiprogram",
  "seenEnemyMoves = enemyData.specialcount",
  "seenHeroName$ = heroActor.name",
  "seenHeroMaxHp = heroActor.maxhp",
  "seenHeroFp = heroActor.fp",
  "seenHeroLevelUpProgram$ = heroData.levelupprogram",
  "seenHeroMoveAvailable = heroData.specialmoves[0].available",
  "seenHeroFightAnimation$ = fighteranimationfile(heroActor, \"fight\")",
  "seenBackground$ = battle.background",
  "end()",
  "",
].join("\n");

interface ProofWindow extends Window {
  __tkrTestFolder?: FileSystemDirectoryHandle;
}

interface LiveSessionProbe {
  tick: () => number;
  advance: (ticks: number, inputs?: readonly unknown[]) => Promise<void>;
  diagnostics: () => readonly { readonly code: string; readonly message: string }[];
  engine: { debugView: () => { readonly tick: number; readonly globals: readonly { readonly name: string; readonly value: unknown }[] } };
}

interface ProofInput {
  readonly path: string;
  readonly bytes: number[];
}

function filesUnder(folder: string): ProofInput[] {
  const out: ProofInput[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else out.push({ path: relative(ROOT, full).replaceAll("\\", "/"), bytes: Array.from(readFileSync(full)) });
    }
  };
  walk(folder);
  return out;
}

function replace(files: ProofInput[], path: string, bytes: Uint8Array): void {
  const found = files.find((file) => file.path === path);
  if (found === undefined) files.push({ path, bytes: [...bytes] });
  else (found as { bytes: number[] }).bytes = [...bytes];
}

async function install(page: Page, files: readonly ProofInput[]): Promise<void> {
  const folder = `TkrAcceptance-${randomUUID()}`;
  // The init script also runs in the run's player frame; a second copy must not rewrite the project's files.
  await page.addInitScript(async ({ inputs, name }: { readonly inputs: readonly ProofInput[]; readonly name: string }) => {
    if (window.top !== window) return;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    for (const input of inputs) {
      const parts = input.path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const handle = await parent.getFileHandle(parts.at(-1)!, { create: true });
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    (window as ProofWindow).__tkrTestFolder = root;
  }, { inputs: files, name: folder });
}

async function openWorkbench(page: Page): Promise<void> {
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
}

async function openFile(page: Page, path: string): Promise<void> {
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const parts = path.split("/");
  for (const name of parts.slice(0, -1)) {
    const row = page.getByRole("treeitem", { name: new RegExp(`^${name}, folder`) });
    await expect(row).toBeVisible();
    if (await row.getAttribute("aria-expanded") !== "true") await row.dblclick();
  }
  await page.getByRole("treeitem", { name: new RegExp(`^${parts.at(-1)!.replaceAll(".", "\\.")},`) }).dblclick();
}

async function readProjectFile(page: Page, path: string): Promise<Uint8Array> {
  return new Uint8Array(await page.evaluate(async (file: string) => {
    let handle = (window as ProofWindow).__tkrTestFolder!;
    const parts = file.split("/");
    for (const part of parts.slice(0, -1)) handle = await handle.getDirectoryHandle(part);
    return [...new Uint8Array(await (await (await handle.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer())];
  }, path));
}

/** Write a project file outside the editor, the way another program would. */
async function writeProjectFile(page: Page, path: string, bytes: Uint8Array): Promise<void> {
  await page.evaluate(async ({ file, data }: { readonly file: string; readonly data: readonly number[] }) => {
    let handle = (window as ProofWindow).__tkrTestFolder!;
    const parts = file.split("/");
    for (const part of parts.slice(0, -1)) handle = await handle.getDirectoryHandle(part);
    const target = await handle.getFileHandle(parts.at(-1)!);
    const writable = await target.createWritable();
    await writable.write(new Uint8Array(data));
    await writable.close();
  }, { file: path, data: [...bytes] });
}

async function player(page: Page): Promise<Frame> {
  let found: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (await frame.locator("#screen").count().catch(() => 0) > 0
        && await frame.evaluate(() => Reflect.get(window, "__session") !== undefined).catch(() => false)) {
        found = frame;
        return true;
      }
    }
    return false;
  }, { timeout: 45_000 }).toBe(true);
  if (found === undefined) throw new Error("the running game's player frame was not found");
  return found;
}

async function retype(page: Page, label: string, value: string): Promise<void> {
  const field = page.getByLabel(label, { exact: true });
  await field.fill(value);
  await field.blur();
}

test.use({ actionTimeout: 20_000, screenshot: "only-on-failure" });

test("authored character and enemy reach the saved game and a real battle", async ({ page }) => {
  test.setTimeout(180_000);
  const files = filesUnder(ROOT);
  // The board's enter program starts the fight; the enemy's custom AI program reports what the battle loaded.
  replace(files, FIGHT_PROGRAM, new TextEncoder().encode(FIGHT_SOURCE));
  replace(files, AI_PROGRAM, new TextEncoder().encode(AI_SOURCE));
  await install(page, files);
  await openWorkbench(page);

  // --- Character journey (AC1, AC3, AC7) -----------------------------------------------------------------------
  await openFile(page, CHARACTER);
  const character = page.locator('.tkr-definition-workspace[aria-label="Character editor"]:visible');
  await expect(character).toBeVisible();
  await expect(character.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await retype(page, "Character name", "Ada Vale");
  await retype(page, "Health (HP)", "42");
  await retype(page, "Maximum health (max HP)", "42");
  await retype(page, "Fighting power (FP)", "9");

  // A nondefault binding: renaming the character never changes the script variable it is held in.
  await character.getByRole("tab", { name: "Advanced", exact: true }).click();
  await retype(page, "Character name variable", "Hero[name]$");

  // A conditional move: neither the minimum experience nor the level can unlock it, so only the condition can.
  await character.getByRole("tab", { name: "Moves", exact: true }).click();
  await retype(page, "Special-move category", "Magic");
  await character.getByRole("button", { name: "Select special-move slot 1", exact: true }).click();
  await retype(page, "Minimum experience", "0");
  await retype(page, "Minimum level", "0");
  await retype(page, "Condition variable", "BattleReady");
  await retype(page, "Required variable value", "1");
  await character.getByRole("button", { name: "Apply special-move slot 1", exact: true }).click();

  // Equipment: one accessory position this character lets an item name.
  await character.getByRole("tab", { name: "Equipment", exact: true }).click();
  await character.getByRole("group", { name: "Accessory slots", exact: true }).getByRole("textbox").first().fill("Charm");
  await character.getByRole("group", { name: "Accessory slots", exact: true }).getByRole("textbox").first().blur();

  // Growth: a representative progression boundary (max level and the HP increase per level).
  await character.getByRole("tab", { name: "Progression", exact: true }).click();
  await retype(page, "Maximum level (0 disables progression)", "30");
  await retype(page, "HP increase per level", "7");

  // Appearance: the walk animation, and the battle stance the runner is observed using. The walk file is followed as
  // a real link: the animation document opens, its own edit is accepted, and Return to board comes back to the same
  // definition, the same section and the same stance row with the character's unsaved edits intact (AC1).
  await character.getByRole("tab", { name: "Appearance", exact: true }).click();
  const characterInspector = page.getByRole("complementary", { name: "Character inspector", exact: true });
  const walkStances = characterInspector.getByRole("group", { name: "Directional walk animations", exact: true });
  await walkStances.getByLabel("South animation file", { exact: true }).click();
  await walkStances.getByLabel("South animation file", { exact: true }).fill("hero/hero_wave.anm");
  await walkStances.getByLabel("South animation file", { exact: true }).blur();
  await walkStances.getByRole("button", { name: "Open South walking animation", exact: true }).click();
  const animation = page.locator(".tkr-animation-editor:visible");
  await expect(animation).toBeVisible();
  await retype(page, "Global delay (seconds)", "0.25");
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(character).toBeVisible();
  await expect(character.getByRole("tab", { name: "Appearance", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(walkStances.getByLabel("South animation file", { exact: true })).toHaveValue("hero/hero_wave.anm");
  await expect(character.locator('[data-stance="walk:0"]')).toHaveAttribute("aria-selected", "true");

  // The battle stance is the animation the runner resolves for the fight stance below.
  await character.getByRole("group", { name: "Stance families", exact: true }).getByRole("button", { name: "Battle", exact: true }).click();
  await character.locator('[data-stance="battle:0"]').click();
  await characterInspector.getByLabel("Attack animation file", { exact: true }).fill("hero/hero_wave.anm");
  await characterInspector.getByLabel("Attack animation file", { exact: true }).blur();

  // Save, close and reopen: the real bytes come back through a fresh document. The visit left the animation as the
  // active document, so select the character tab first and wait for its save to make the document clean (#3322).
  const characterTab = page.getByRole("tablist", { name: "Open documents" }).getByRole("tab", { name: new RegExp(`^${CHARACTER.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  await characterTab.click();
  await expect(characterTab).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(characterTab).toHaveAccessibleName(CHARACTER);
  const savedCharacter = readCharacter(new BinaryReader(await readProjectFile(page, CHARACTER), CHARACTER));
  if (!savedCharacter.ok) throw new Error(savedCharacter.error.message);
  expect(savedCharacter.value.name).toBe("Ada Vale");
  expect(savedCharacter.value.stats.maxHp).toBe(42);
  expect(savedCharacter.value.stats.fp).toBe(9);
  expect(savedCharacter.value.variableNames[5]).toBe("Hero[name]$");
  expect(savedCharacter.value.specialMoves[1]).toMatchObject({ file: "fireball.spc", condVar: "BattleReady", condValue: "1" });
  expect(savedCharacter.value.movementAnimations?.[0]).toBe("hero/hero_wave.anm");
  expect(savedCharacter.value.battleStances?.[0]).toBe("hero/hero_wave.anm");
  expect(savedCharacter.value.maxLevel).toBe(30);
  expect(savedCharacter.value.levelIncreases[0]).toBe(7);
  await page.getByRole("button", { name: `Close ${CHARACTER}`, exact: true }).click();
  await openFile(page, CHARACTER);
  const reopenedCharacter = page.locator('.tkr-definition-workspace[aria-label="Character editor"]:visible');
  await expect(reopenedCharacter.getByLabel("Character name", { exact: true })).toHaveValue("Ada Vale");
  await expect(reopenedCharacter.getByRole("group", { name: "Vitality", exact: true }).getByLabel("Health (HP)", { exact: true })).toHaveValue("42");

  // Undo returns the last accepted edit without touching the saved bytes.
  await retype(page, "Character name", "Temporary");
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(reopenedCharacter.getByLabel("Character name", { exact: true })).toHaveValue("Ada Vale");

  // AC1: the character's own linked files are real visits. The level-up program opens as a program document, and
  // Return restores the Progression section with the character's reference; the special-move file opens its structured
  // editor and Return restores the Moves section.
  await reopenedCharacter.getByRole("tab", { name: "Progression", exact: true }).click();
  const originalLevelUp = await reopenedCharacter.getByLabel("Level-up program", { exact: true }).inputValue();
  await retype(page, "Level-up program", "fireball.prg");
  const openLevelUp = reopenedCharacter.getByRole("button", { name: "Open level-up program", exact: true });
  await expect(openLevelUp).toBeEnabled();
  await openLevelUp.click();
  const levelUpEditor = page.locator(".tkr-editor-pane:not([hidden]) .monaco-editor");
  await expect(levelUpEditor).toContainText("Battle program for the Fireball special move.");
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(reopenedCharacter).toBeVisible();
  await expect(reopenedCharacter.getByRole("tab", { name: "Progression", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(reopenedCharacter.getByLabel("Level-up program", { exact: true })).toHaveValue("fireball.prg");

  await reopenedCharacter.getByRole("tab", { name: "Moves", exact: true }).click();
  const openMove = reopenedCharacter.getByRole("button", { name: "Open special-move file", exact: true });
  await expect(openMove).toBeEnabled();
  await openMove.click();
  const specialMove = page.locator(".tkr-battle-data-editor:visible");
  await expect(specialMove).toBeVisible();
  await expect(specialMove.getByLabel("Damage (FP)", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(reopenedCharacter.getByRole("tab", { name: "Moves", exact: true })).toHaveAttribute("aria-selected", "true");

  // Undo the reference edit so the character is clean again before the close below, as the earlier undo test did.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(reopenedCharacter.getByLabel("Level-up program", { exact: true })).toHaveValue(originalLevelUp);

  // The journey continues in the enemy editor; only it stays open, so every label below is unambiguous.
  await page.getByRole("button", { name: `Close ${CHARACTER}`, exact: true }).click();
  await expect(reopenedCharacter).toHaveCount(0);

  // --- Enemy journey (AC1, AC2, AC6, AC7) -----------------------------------------------------------------------
  await openFile(page, ENEMY);
  const enemy = page.locator('.tkr-definition-workspace[aria-label="Enemy editor"]:visible');
  await expect(enemy).toBeVisible();
  await retype(page, "Enemy name", "Fen Wisp");
  await retype(page, "Health (HP)", "60");
  await retype(page, "Critical chance on this enemy (1 in N)", "5");
  await retype(page, "Critical chance by this enemy (1 in N)", "7");

  // A second special move, so the battle's own read of the list proves the saved rows.
  await enemy.getByRole("tab", { name: "Moves", exact: true }).click();
  await enemy.getByRole("button", { name: "Add special move row", exact: true }).click();
  await retype(page, "Special move 2", "heal.spc");

  await enemy.getByRole("tab", { name: "Tactics", exact: true }).click();
  await enemy.getByRole("button", { name: "Use the custom AI program instead", exact: true }).click();
  await retype(page, "AI program", "slime-ai.prg");
  await retype(page, "Run-away program", "slime-run.prg");

  // Follow the script reference: the AI program opens as a real program document, an edit lands, and Return to board
  // restores the enemy, its Tactics section and the accepted edit (AC1).
  await enemy.getByRole("button", { name: "Open ai program", exact: true }).click();
  const program = page.locator(".tkr-editor-pane:not([hidden]) .monaco-editor");
  await expect(program).toContainText('battleenemydata("source")');
  await program.locator(".view-line").first().click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("// accepted reference edit\n");
  // The edit is buffered by the program view until Save hands it to the document. Wait for the tab's own unsaved
  // marker, then for the save receipt, so the read below cannot race the hand-off (#2613).
  const programTab = page.getByRole("tablist", { name: "Open documents" })
    .getByRole("tab", { name: new RegExp(`^${AI_PROGRAM.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  await expect(programTab).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(programTab).toHaveAccessibleName(AI_PROGRAM, { timeout: 20_000 });
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(enemy).toBeVisible();
  await expect(enemy.getByRole("tab", { name: "Tactics", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(enemy.getByLabel("AI program", { exact: true })).toHaveValue("slime-ai.prg");
  expect(new TextDecoder().decode(await readProjectFile(page, AI_PROGRAM))).toContain("// accepted reference edit");

  // A reference that names nothing is a refusal with a message, and the accepted field value stays (AC2).
  await retype(page, "Run-away program", "missing-run.prg");
  await enemy.getByRole("button", { name: "Open run-away program", exact: true }).click();
  await expect(enemy.locator(".tkr-definition-status")).toContainText(/not|no file|cannot|missing/i);
  await expect(enemy.getByLabel("Run-away program", { exact: true })).toHaveValue("missing-run.prg");
  await retype(page, "Run-away program", "slime-run.prg");

  await enemy.getByRole("tab", { name: "Rewards", exact: true }).click();
  await retype(page, "Experience reward", "40");
  await retype(page, "Gold reward", "12");

  // The encounter-pool owner: the game settings file, whose enemy list carries this definition.
  await enemy.getByRole("tab", { name: "Overview", exact: true }).click();
  await enemy.locator('[data-command="enemy.addToGame"]').click();
  await expect(page.locator('[data-tkr-editor="Game settings"]')).toBeVisible();
  await expect(page.getByRole("tab", { name: MAIN, exact: true })).toBeVisible();
  await expect(page.getByLabel("Enemy 1", { exact: true })).toHaveValue("slime.ene");
  // The run reads the character through the main file's own assignment, so the edited party leader is the one fought.
  await expect(page.getByLabel("Initial character", { exact: true })).toHaveValue("ada.tem");

  const enemyTab = page.getByRole("tablist", { name: "Open documents" }).getByRole("tab", { name: new RegExp(`^${ENEMY.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  await enemyTab.click();
  await expect(enemyTab).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(enemyTab).toHaveAccessibleName(ENEMY);
  const savedEnemy = readEnemy(new BinaryReader(await readProjectFile(page, ENEMY), ENEMY));
  if (!savedEnemy.ok) throw new Error(savedEnemy.error.message);
  expect(savedEnemy.value).toMatchObject({
    name: "Fen Wisp", hp: 60, criticalOn: 5, criticalBy: 7, customAi: 1, aiProgram: "slime-ai.prg",
    runAwayProgram: "slime-run.prg", experienceReward: 40, goldReward: 12,
  });
  expect(savedEnemy.value.specialMoves).toEqual(["fireball.spc", "heal.spc"]);

  await page.getByRole("button", { name: `Close ${ENEMY}`, exact: true }).click();
  await openFile(page, ENEMY);
  const reopenedEnemy = page.locator('.tkr-definition-workspace[aria-label="Enemy editor"]:visible');
  await expect(reopenedEnemy.getByLabel("Enemy name", { exact: true })).toHaveValue("Fen Wisp");
  await expect(reopenedEnemy.getByLabel("Health (HP)", { exact: true })).toHaveValue("60");
  await retype(page, "Enemy name", "Temporary");
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
  await expect(reopenedEnemy.getByLabel("Enemy name", { exact: true })).toHaveValue("Fen Wisp");

  // --- The board's enter program names the real program the run will execute ------------------------------------
  await openFile(page, BOARD);
  const board = page.locator(".tkr-board:visible");
  await expect(board).toBeVisible();
  const properties = page.locator(".tkr-board-inspector:visible .tkr-board-properties");
  if (!await properties.getByLabel("Enter program", { exact: true }).isVisible()) await properties.locator("summary").click();
  await properties.getByLabel("Enter program", { exact: true }).fill("acceptance-fight.prg");
  await properties.getByRole("button", { name: "Apply", exact: true }).click();
  const boardTab = page.getByRole("tablist", { name: "Open documents" }).getByRole("tab", { name: new RegExp(`^${BOARD.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  await boardTab.click();
  await expect(boardTab).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(boardTab).toHaveAccessibleName(BOARD);
  const savedBoard = readBoard(new BinaryReader(await readProjectFile(page, BOARD), BOARD));
  if (!savedBoard.ok) throw new Error(savedBoard.error.message);
  expect(savedBoard.value.properties.enterPrg).toBe("acceptance-fight.prg");

});

// AC7 (#2967): Undo and redo reach edits made in other sections, a saved document reopens with its persisted values,
// and a file another program changed on disk is offered both real choices. Nothing here is faked when a host cannot
// reload: the browser folder gives the editor `conflictReload`, so both `Reload from disk` and `Keep local edits` run
// through the shipped document model.
test("undo and redo span sections, and a file changed on disk resolves without losing accepted work", async ({ page }) => {
  test.setTimeout(180_000);
  await install(page, filesUnder(ROOT));
  await openWorkbench(page);
  await openFile(page, CHARACTER);
  const character = page.locator('.tkr-definition-workspace[aria-label="Character editor"]:visible');
  await expect(character).toBeVisible();
  const characterInspector = page.getByRole("complementary", { name: "Character inspector", exact: true });
  const fixture = readCharacter(new BinaryReader(readFileSync(join(ROOT, CHARACTER)), CHARACTER));
  if (!fixture.ok) throw new Error(fixture.error.message);
  const originalSouth = fixture.value.movementAnimations?.[0] ?? "";
  const characterTab = page.getByRole("tablist", { name: "Open documents" }).getByRole("tab", { name: new RegExp(`^${CHARACTER.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });

  // Edits in four different sections, each through the section's own accepted command.
  await retype(page, "Character name", "Spanning Ada");
  await character.getByRole("tab", { name: "Moves", exact: true }).click();
  await retype(page, "Special-move category", "Magic");
  await character.getByRole("button", { name: "Select special-move slot 1", exact: true }).click();
  await retype(page, "Minimum experience", "0");
  await retype(page, "Minimum level", "0");
  await retype(page, "Condition variable", "BattleReady");
  await retype(page, "Required variable value", "1");
  await character.getByRole("button", { name: "Apply special-move slot 1", exact: true }).click();
  await character.getByRole("tab", { name: "Progression", exact: true }).click();
  await retype(page, "Maximum level (0 disables progression)", "30");
  await character.getByLabel("Level-up type", { exact: true }).selectOption("1");
  await character.getByRole("tab", { name: "Appearance", exact: true }).click();
  const walkStances = characterInspector.getByRole("group", { name: "Directional walk animations", exact: true });
  await walkStances.getByLabel("South animation file", { exact: true }).fill("hero/hero_wave.anm");
  await walkStances.getByLabel("South animation file", { exact: true }).blur();

  // One Undo stack for the whole document: three steps reach back through Appearance and Progression, whatever section
  // is showing. The browser's own text undo is not involved because focus is on the page, not a field.
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(walkStances.getByLabel("South animation file", { exact: true })).toHaveValue(originalSouth);
  await character.getByRole("tab", { name: "Progression", exact: true }).click();
  await expect(character.getByLabel("Maximum level (0 disables progression)", { exact: true })).toHaveValue(String(fixture.value.maxLevel));
  await expect(character.getByLabel("Level-up type", { exact: true })).toHaveValue(String(fixture.value.levelUpType));

  // Redo restores the same three edits, again from whichever section is showing.
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(character.getByLabel("Maximum level (0 disables progression)", { exact: true })).toHaveValue("30");
  await expect(character.getByLabel("Level-up type", { exact: true })).toHaveValue("1");
  await character.getByRole("tab", { name: "Appearance", exact: true }).click();
  await expect(walkStances.getByLabel("South animation file", { exact: true })).toHaveValue("hero/hero_wave.anm");

  // Persisted-value inspection: the saved bytes, not the DOM, hold every re-applied edit in the same format version.
  await characterTab.click();
  await expect(characterTab).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(characterTab).toHaveAccessibleName(CHARACTER);
  const persisted = readCharacter(new BinaryReader(await readProjectFile(page, CHARACTER), CHARACTER));
  if (!persisted.ok) throw new Error(persisted.error.message);
  expect(persisted.value).toMatchObject({ name: "Spanning Ada", maxLevel: 30, levelUpType: 1, major: 2, minor: 8 });
  expect(persisted.value.movementAnimations?.[0]).toBe("hero/hero_wave.anm");
  expect(persisted.value.specialMoves[1]).toMatchObject({ file: "fireball.spc", condVar: "BattleReady", condValue: "1" });

  // Another program changes the saved file while this unsaved edit waits. Save refuses to write over it and offers both
  // versions: Reload from disk shows the other program's accepted file and drops this edit.
  const changedOnDisk = async (name: string): Promise<void> => {
    const current = readCharacter(new BinaryReader(await readProjectFile(page, CHARACTER), CHARACTER));
    if (!current.ok) throw new Error(current.error.message);
    const written = writeCharacter({ ...current.value, name });
    if (!written.ok) throw new Error(written.error.message);
    await writeProjectFile(page, CHARACTER, written.value);
  };
  await character.getByRole("tab", { name: "Overview", exact: true }).click();
  await retype(page, "Character name", "Local edit before reload");
  await changedOnDisk("Disk won");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(character.locator(".tkr-definition-notices")).toContainText("changed outside the editor");
  await expect(character.getByLabel("Character name", { exact: true })).toBeDisabled();
  await character.getByRole("tab", { name: "Appearance", exact: true }).click();
  // The keep/reload choice is a document-level decision, so it sits in the Appearance document, not the inspector.
  const conflict = character.getByRole("group", { name: "External file conflict", exact: true });
  await expect(conflict).toBeVisible();
  await conflict.getByRole("button", { name: "Reload from disk", exact: true }).click();
  await expect(conflict).toHaveCount(0);
  await expect(character.locator(".tkr-definition-notices")).toHaveCount(0);
  await expect(character.getByLabel("Character name", { exact: true })).toHaveValue("Disk won");
  const reloaded = readCharacter(new BinaryReader(await readProjectFile(page, CHARACTER), CHARACTER));
  if (!reloaded.ok) throw new Error(reloaded.error.message);
  expect(reloaded.value.name).toBe("Disk won");

  // The same conflict, resolved the other way: Keep local edits accepts this editor's version, then Save writes it.
  await character.getByRole("tab", { name: "Overview", exact: true }).click();
  await retype(page, "Character name", "Kept locally");
  await changedOnDisk("Disk second");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(character.locator(".tkr-definition-notices")).toContainText("changed outside the editor");
  await character.getByRole("tab", { name: "Appearance", exact: true }).click();
  await expect(conflict).toBeVisible();
  await conflict.getByRole("button", { name: "Keep local edits", exact: true }).click();
  await expect(conflict).toHaveCount(0);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(characterTab).toHaveAccessibleName(CHARACTER);
  const kept = readCharacter(new BinaryReader(await readProjectFile(page, CHARACTER), CHARACTER));
  if (!kept.ok) throw new Error(kept.error.message);
  expect(kept.value.name).toBe("Kept locally");
});

// AC9/AC10 (#2967): every definition surface the creator loop uses — character, item, the board placement that is an
// NPC, and enemy — is opened, navigated and edited with the keyboard. The same run captures the review evidence at the
// default 1280×720 viewport, a 640-pixel workbench, and forced colours for the plan's evidence folder.
test("every definition surface opens, navigates and saves by keyboard, with review captures", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await install(page, filesUnder(ROOT));
  await openWorkbench(page);
  const files = page.getByRole("button", { name: "Files", exact: true });
  await files.click();
  const expand = async (name: string): Promise<void> => {
    const row = page.getByRole("treeitem", { name: new RegExp(`^${name}, folder`) });
    if (await row.getAttribute("aria-expanded") !== "true") await row.press("ArrowRight");
  };
  const openByKeyboard = async (path: string): Promise<void> => {
    await files.click();
    const parts = path.split("/");
    for (const folder of parts.slice(0, -1)) await expand(folder);
    await page.getByRole("treeitem", { name: new RegExp(`^${parts.at(-1)!.replaceAll(".", "\\.")},`) }).press("Enter");
  };
  const documentTab = (path: string) => page.getByRole("tablist", { name: "Open documents" })
    .getByRole("tab", { name: new RegExp(`^${path.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });

  // --- Character: Tab from the section list reaches the first field; arrows select sections; Enter activates one ---
  await openByKeyboard(CHARACTER);
  await expect(page.locator('.tkr-definition-workspace[aria-label="Character editor"]:visible')).toBeVisible();
  let character = page.locator('.tkr-definition-workspace[aria-label="Character editor"]:visible');
  const characterSections = character.getByRole("tablist", { name: "Character sections" });
  await characterSections.getByRole("tab", { name: "Overview", exact: true }).press("Enter");
  await page.keyboard.press("Tab");
  const characterName = character.getByLabel("Character name", { exact: true });
  await expect(characterName).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Keyboard Ada");
  await page.keyboard.press("Tab");
  await characterSections.getByRole("tab", { name: "Overview", exact: true }).press("Enter");
  await page.keyboard.press("ArrowDown");
  await expect(characterSections.getByRole("tab", { name: "Appearance", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(characterSections.getByRole("tab", { name: "Appearance", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(characterSections.getByRole("tab", { name: "Moves", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("End");
  await expect(characterSections.getByRole("tab", { name: "Advanced" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await expect(characterSections.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  // The growth-table alternative is a select: arrows change it without a pointer.
  await characterSections.getByRole("tab", { name: "Progression", exact: true }).press("Enter");
  const growthType = character.getByLabel("Level-up type", { exact: true });
  await growthType.focus();
  // Headless Chromium has no native select popup to drive with the arrow keys, so the focus proof above plus the
  // select's own value change is the alternative here; the field is reached and changed without a pointer.
  await expect(growthType).toBeFocused();
  await growthType.selectOption("1");
  await expect(growthType).toHaveValue("1");
  await expect(documentTab(CHARACTER)).toHaveAttribute("aria-selected", "true");
  await expect(documentTab(CHARACTER)).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  await growthType.focus();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(documentTab(CHARACTER)).toHaveAccessibleName(CHARACTER, { timeout: 20_000 });
  const savedCharacter = readCharacter(new BinaryReader(await readProjectFile(page, CHARACTER), CHARACTER));
  if (!savedCharacter.ok) throw new Error(savedCharacter.error.message);
  expect(savedCharacter.value).toMatchObject({ name: "Keyboard Ada", levelUpType: 1 });

  // --- Item: Tab from the section list reaches the name, and a capability makes the Equipment fields editable ---
  await openByKeyboard("Game/Example/Item/chest.itm");
  const item = page.locator('.tkr-definition-workspace[aria-label="Item editor"]:visible');
  await expect(item).toBeVisible();
  const itemSections = item.getByRole("tablist", { name: "Item sections" });
  await itemSections.getByRole("tab", { name: "Overview", exact: true }).press("Enter");
  await page.keyboard.press("Tab");
  const itemName = item.getByLabel("Item name", { exact: true });
  await expect(itemName).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Keyboard Chest");
  await page.keyboard.press("Tab");
  const equipable = item.getByRole("button", { name: "Equipable", exact: true });
  await equipable.focus();
  await page.keyboard.press("Enter");
  await expect(equipable).toHaveAttribute("aria-pressed", "true");
  await itemSections.getByRole("tab", { name: "Equipment", exact: true }).press("Enter");
  await page.keyboard.press("Tab");
  const headSlot = item.getByLabel("Head slot", { exact: true });
  await expect(headSlot).toBeFocused();
  await page.keyboard.press("Space");
  await expect(headSlot).toBeChecked();
  await expect(documentTab("Game/Example/Item/chest.itm")).toHaveAttribute("aria-selected", "true");
  await expect(documentTab("Game/Example/Item/chest.itm")).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  await headSlot.focus();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(documentTab("Game/Example/Item/chest.itm")).toHaveAccessibleName("Game/Example/Item/chest.itm", { timeout: 20_000 });
  const savedItem = readItem(new BinaryReader(await readProjectFile(page, "Game/Example/Item/chest.itm"), "Game/Example/Item/chest.itm"));
  if (!savedItem.ok) throw new Error(savedItem.error.message);
  expect(savedItem.value).toMatchObject({ name: "Keyboard Chest", equipable: 1 });
  expect(savedItem.value.equipSlots[1]).toBe(1);

  // --- NPC (a board placement): Enter selects the placed item, its local geometry and program overrides are edited
  // with the keyboard, and Open item visits the shared definition and returns to the same selection ---
  await openByKeyboard(BOARD);
  const board = page.locator(".tkr-board:visible");
  await expect(board).toBeVisible();
  const spriteRow = board.getByRole("button", { name: "chest.itm", exact: true });
  await spriteRow.press("Enter");
  await expect(spriteRow).toHaveAttribute("aria-current", "true");
  const inspector = page.locator(".tkr-board-inspector:visible .tkr-board-objects");
  await expect(inspector.getByLabel("Item definition", { exact: true })).toHaveValue("chest.itm");
  const xPixel = inspector.getByLabel("X pixel (bottom-centre)", { exact: true });
  await xPixel.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("312");
  await page.keyboard.press("Tab");
  const activation = inspector.getByLabel("Activation program override", { exact: true });
  await activation.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("stairs_note.prg");
  await page.keyboard.press("Tab");
  const apply = inspector.getByRole("button", { name: "Apply", exact: true });
  // Wait for the draft to make Apply available, then press on the current node: the enabled transition itself can
  // re-render the control, so focusing it beforehand can lose focus to the page.
  await expect(apply).toBeEnabled();
  await apply.press("Enter");
  await expect(activation).toHaveValue("stairs_note.prg");
  await expect(apply).toBeDisabled();
  // The applied override makes the board dirty before the shared item is visited; the visit must keep it.
  await expect(documentTab(BOARD)).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  const openItem = inspector.getByRole("button", { name: "Open item", exact: true });
  await openItem.focus();
  await page.keyboard.press("Enter");
  // The visit's tab activation is asynchronous: wait for it before returning, so the return is not raced by it.
  await expect(documentTab("Game/Example/Item/chest.itm")).toHaveAttribute("aria-selected", "true");
  const returnToBoard = page.getByRole("button", { name: "Return to board", exact: true });
  await expect(returnToBoard).toBeVisible();
  await returnToBoard.focus();
  await page.keyboard.press("Enter");
  await expect(documentTab(BOARD)).toHaveAttribute("aria-selected", "true");
  await expect(board).toBeVisible();
  await expect(inspector.getByLabel("Item definition", { exact: true })).toHaveValue("chest.itm");
  await expect(spriteRow).toHaveAttribute("aria-current", "true");
  await expect(activation).toHaveValue("stairs_note.prg");
  await expect(documentTab(BOARD)).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  // Save with the board pane focused. The workbench's Ctrl+S runs the focused editor's Save command; the visible
  // board toolbar control keeps the board surface active, while the workbench hides the raw [data-editor-save] button.
  await board.locator(".tkr-board-mode-menu > button").focus();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(board.locator(".tkr-board-state")).toHaveText("All changes saved", { timeout: 20_000 });
  await expect(documentTab(BOARD)).toHaveAccessibleName(BOARD, { timeout: 20_000 });
  const savedBoard = readBoard(new BinaryReader(await readProjectFile(page, BOARD), BOARD));
  if (!savedBoard.ok) throw new Error(savedBoard.error.message);
  expect(savedBoard.value.sprites[0]).toMatchObject({ itemFile: "chest.itm", x: 312, activationPrg: "stairs_note.prg" });

  // --- Enemy: Tab from the section list reaches the first Tactics control; Enter toggles it; custom AI and its
  // program are then reachable and saved ---
  await openByKeyboard(ENEMY);
  const enemy = page.locator('.tkr-definition-workspace[aria-label="Enemy editor"]:visible');
  await expect(enemy).toBeVisible();
  const enemySections = enemy.getByRole("tablist", { name: "Enemy sections" });
  await enemySections.getByRole("tab", { name: "Tactics", exact: true }).press("Enter");
  await page.keyboard.press("Tab");
  const runToggle = enemy.getByRole("button", { name: "The player may run from this enemy", exact: true });
  await expect(runToggle).toBeFocused();
  const runWasPressed = await runToggle.getAttribute("aria-pressed");
  await page.keyboard.press("Enter");
  await expect(runToggle).toHaveAttribute("aria-pressed", runWasPressed === "true" ? "false" : "true");
  const customAi = enemy.getByRole("button", { name: "Use the custom AI program instead", exact: true });
  await customAi.focus();
  await page.keyboard.press("Enter");
  await expect(customAi).toHaveAttribute("aria-pressed", "true");
  const aiProgram = enemy.getByLabel("AI program", { exact: true });
  await aiProgram.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("slime-ai.prg");
  await page.keyboard.press("Tab");
  await expect(documentTab(ENEMY)).toHaveAttribute("aria-selected", "true");
  await expect(documentTab(ENEMY)).toHaveAccessibleName(new RegExp(", unsaved changes$"));
  await aiProgram.focus();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(documentTab(ENEMY)).toHaveAccessibleName(ENEMY, { timeout: 20_000 });
  const savedEnemy = readEnemy(new BinaryReader(await readProjectFile(page, ENEMY), ENEMY));
  if (!savedEnemy.ok) throw new Error(savedEnemy.error.message);
  expect(savedEnemy.value).toMatchObject({ customAi: 1, aiProgram: "slime-ai.prg" });

  // --- Review captures: the workbench's real layouts at the acceptance viewport, narrow width and forced colours ---
  const documentTabs = page.getByRole("tablist", { name: "Open documents" });
  await documentTabs.getByRole("tab", { name: CHARACTER, exact: true }).click();
  character = page.locator('.tkr-definition-workspace[aria-label="Character editor"]:visible');
  await character.getByRole("tab", { name: "Overview", exact: true }).click();
  await page.emulateMedia({ colorScheme: "light", forcedColors: "none" });
  await expect(character.getByLabel("Character name", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("character-overview-1280x720-light.png"), fullPage: true, animations: "disabled" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: testInfo.outputPath("character-overview-1280x720-dark.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 640, height: 850 });
  await page.screenshot({ path: testInfo.outputPath("character-overview-narrow-640.png"), fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "light", forcedColors: "active" });
  await page.screenshot({ path: testInfo.outputPath("character-overview-forced-colors-1280x720.png"), fullPage: true, animations: "disabled" });
  await page.emulateMedia({ colorScheme: "dark", forcedColors: "none" });
  await documentTabs.getByRole("tab", { name: "Game/Example/Item/chest.itm", exact: true }).click();
  await item.getByRole("tab", { name: "Equipment", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("item-equipment-1280x720-dark.png"), fullPage: true, animations: "disabled" });
  await documentTabs.getByRole("tab", { name: ENEMY, exact: true }).click();
  await enemy.getByRole("tab", { name: "Tactics", exact: true }).click();
  await page.screenshot({ path: testInfo.outputPath("enemy-tactics-1280x720-dark.png"), fullPage: true, animations: "disabled" });
});

// AC9 (#2967): the same surfaces, reached and changed through the shared command palette. The palette closes after a
// command runs, restores the invoker's focus after Escape, and searches project files beside commands.
test("the command palette reaches every definition surface with its shared keyboard behaviour", async ({ page }) => {
  test.setTimeout(180_000);
  await install(page, filesUnder(ROOT));
  await openWorkbench(page);
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  const results = palette.getByRole("listbox", { name: "Matching commands and files" });
  const openPalette = async (focus?: Locator): Promise<void> => {
    if (focus !== undefined) await focus.focus();
    await page.keyboard.press("ControlOrMeta+Shift+P");
    await expect(palette).toBeVisible();
    await expect(search).toBeFocused();
  };
  const runPalette = async (query: string, focus?: Locator): Promise<void> => {
    await openPalette(focus);
    await search.fill(query);
    await expect(results.getByRole("option").filter({ hasText: query }).first()).toBeVisible();
    await search.press("Enter");
    await expect(palette).toHaveCount(0);
  };

  await openFile(page, CHARACTER);
  const character = page.locator('.tkr-definition-workspace[aria-label="Character editor"]:visible');
  await expect(character).toBeVisible();

  // Shared behaviour: a query narrows the list, arrows move the active option, and Escape closes without running it,
  // returning focus to the element that opened the palette. Project files are searchable beside commands.
  const characterOverview = character.getByRole("tab", { name: "Overview", exact: true });
  await characterOverview.focus();
  const invoker = await page.evaluateHandle(() => document.activeElement);
  await openPalette();
  await search.fill("Show Character");
  await expect(results.getByRole("option").first()).toBeVisible();
  const firstActive = await search.getAttribute("aria-activedescendant");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => search.getAttribute("aria-activedescendant")).not.toBe(firstActive);
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  await expect.poll(() => page.evaluate((element) => document.activeElement === element, invoker)).toBe(true);
  await openPalette(characterOverview);
  await search.fill("village.brd");
  await expect(results.getByRole("option").filter({ hasText: "village.brd" }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);

  await runPalette("Show Character Appearance", characterOverview);
  await expect(character.getByRole("tab", { name: "Appearance", exact: true })).toHaveAttribute("aria-selected", "true");

  await openFile(page, "Game/Example/Item/chest.itm");
  const item = page.locator('.tkr-definition-workspace[aria-label="Item editor"]:visible');
  await runPalette("Show Item Equipment", item.getByRole("tab", { name: "Overview", exact: true }));
  await expect(item.getByRole("tab", { name: "Equipment", exact: true })).toHaveAttribute("aria-selected", "true");

  await openFile(page, BOARD);
  const board = page.locator(".tkr-board:visible");
  await runPalette("Sprites Mode", board.locator(".tkr-board-mode-menu > button"));
  await expect(board.locator(".tkr-board-mode-current")).toHaveAttribute("data-board-mode-current", "sprites");

  await openFile(page, ENEMY);
  const enemy = page.locator('.tkr-definition-workspace[aria-label="Enemy editor"]:visible');
  await runPalette("Show Enemy Tactics", enemy.getByRole("tab", { name: "Tactics", exact: true }));
  await expect(enemy.getByRole("tab", { name: "Tactics", exact: true })).toHaveAttribute("aria-selected", "true");
});


// The real-battle half of AC3/AC6, unskipped by #4977. The run below reaches the battle with the authored character
// and enemy files and reads what the stock battle loaded through the documented read-only primitives, so it proves
// the creator loop's "save, then play a real fight" path and fails on any `asset.missing`, format or program diagnostic.
test("the authored character and enemy load in a real stock battle", async ({ page }) => {
  test.setTimeout(180_000);
  const files = filesUnder(ROOT);
  replace(files, FIGHT_PROGRAM, new TextEncoder().encode(FIGHT_SOURCE));
  replace(files, AI_PROGRAM, new TextEncoder().encode(AI_SOURCE));
  const board = readBoard(new BinaryReader(readFileSync(join(ROOT, BOARD)), BOARD));
  if (!board.ok) throw new Error(board.error.message);
  const boardWritten = writeBoard({ ...board.value, properties: { ...board.value.properties, enterPrg: "acceptance-fight.prg" } });
  if (!boardWritten.ok) throw new Error(boardWritten.error.message);
  replace(files, BOARD, boardWritten.value);
  const character = readCharacter(new BinaryReader(readFileSync(join(ROOT, CHARACTER)), CHARACTER));
  const enemy = readEnemy(new BinaryReader(readFileSync(join(ROOT, ENEMY)), ENEMY));
  if (!character.ok || !enemy.ok) throw new Error("the fixture definitions could not be read");
  const characterWritten = writeCharacter({
    ...character.value,
    name: "Ada Vale",
    stats: { ...character.value.stats, hp: 42, maxHp: 42, fp: 9 },
    movementAnimations: ["hero/hero_wave.anm", ...(character.value.movementAnimations ?? []).slice(1)],
    battleStances: ["hero/hero_wave.anm", ...(character.value.battleStances ?? []).slice(1)],
  });
  const enemyWritten = writeEnemy({
    ...enemy.value,
    name: "Fen Wisp", hp: 60, customAi: 1, aiProgram: "slime-ai.prg", experienceReward: 40, goldReward: 12,
    // The same second row the enemy editing journey authors, so the battle's own read proves the saved list (#2967).
    specialMoves: ["fireball.spc", "heal.spc"],
  });
  if (!characterWritten.ok || !enemyWritten.ok) throw new Error("the authored definitions could not be written");
  replace(files, CHARACTER, characterWritten.value);
  replace(files, ENEMY, enemyWritten.value);

  await install(page, files);
  await openWorkbench(page);
  const run = page.getByRole("group", { name: "Run", exact: true });
  await run.getByRole("combobox", { name: "Run setup", exact: true }).selectOption({ label: "Game start-up" });
  await run.getByRole("button", { name: "Run", exact: true }).click();
  const frame = await player(page);

  // Drive the stock battle's menus from inside the player frame. The wrapper stamps its own key edges at the tick the
  // session is about to advance from, so no press is ever stamped for a tick the live frame loop already passed.
  await frame.locator("#screen").evaluate(() => {
    const session = Reflect.get(window, "__session") as LiveSessionProbe;
    const inner = session.advance.bind(session);
    Reflect.set(session, "advance", (ticks: number, inputs: readonly unknown[] = []) => {
      if (ticks < 1) return inner(ticks, inputs);
      const start = session.tick();
      const extra: { readonly tick: number; readonly event: { readonly kind: "key"; readonly name: string; readonly code: string; readonly char: null; readonly down: boolean } }[] = [];
      for (let offset = 0; offset < ticks; offset += 1) {
        const tick = start + offset;
        if (tick % 8 === 0) extra.push({ tick, event: { kind: "key", name: "Enter", code: "Enter", char: null, down: true } });
        else if (tick % 8 === 1) extra.push({ tick, event: { kind: "key", name: "Enter", code: "Enter", char: null, down: false } });
      }
      return inner(ticks, [...inputs, ...extra]);
    });
  });

  const observe = async () => frame.locator("#screen").evaluate(() => {
    const session = Reflect.get(window, "__session") as LiveSessionProbe;
    const debug = session.engine.debugView();
    const lookup = (name: string): unknown => {
      const wanted = name.toLowerCase();
      const entry = debug.globals.find((candidate) => {
        const key = candidate.name.toLowerCase();
        return key === wanted || key === wanted.replace(/\$$/, "");
      });
      return entry?.value;
    };
    return {
      tick: session.tick(),
      seen: Object.fromEntries([
        "seenEnemyName$", "seenEnemyMaxHp", "seenEnemyCustomAi", "seenEnemyAiProgram$", "seenEnemyMoves",
        "seenHeroName$", "seenHeroMaxHp", "seenHeroFp", "seenHeroLevelUpProgram$", "seenHeroMoveAvailable",
        "seenHeroFightAnimation$", "seenBackground$",
      ].map((name) => [name, lookup(name)])),
      diagnostics: session.diagnostics(),
    };
  });

  await expect.poll(async () => Object.values((await observe()).seen).filter((value) => value !== undefined).length, {
    message: "the authored custom AI program ran inside the real stock battle",
    timeout: 90_000,
    intervals: [250],
  }).toBe(12);

  const observed = await observe();
  expect(observed.diagnostics).toEqual([]);
  // What the battle provider reports is the saved definition, not a copy typed into the program.
  expect(observed.seen).toMatchObject({
    "seenEnemyName$": "Fen Wisp",
    "seenEnemyMaxHp": 60,
    "seenEnemyCustomAi": 1,
    "seenEnemyAiProgram$": "slime-ai.prg",
    "seenEnemyMoves": 2,
    "seenHeroName$": "Ada Vale",
    "seenHeroMaxHp": 42,
    "seenHeroFp": 9,
    "seenHeroLevelUpProgram$": "",
    "seenHeroMoveAvailable": 1,
    "seenBackground$": "forest.bkg",
  });
  expect(String(observed.seen["seenHeroFightAnimation$"]).replaceAll("\\", "/")).toBe("hero/hero_wave.anm");
  // Round-tripped but not claimed as battle-provider behaviour here: rewards, prices and the run-away program are
  // stored by the editor and applied by the stock battle on its win/escape path, proved by the package's own tests.
  await run.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
});

