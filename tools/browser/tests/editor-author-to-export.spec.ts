import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { BinaryReader, readAnimation, readBoard, readCharacter, readItem, readMainFile, readTileBitmap, readZip, writeBoard, writeItem, writeTileBitmap } from "@tk-reawakened/core";
import { provePackagePlayback } from "@tk-reawakened/editor-vscode-test/package-playback";

// The Epic 12 creator acceptance journey in the shipped browser host: the real new-project wizard makes a folder,
// the creator saves edits through the real editors, reloads, exports the reviewed bytes, and plays only those bytes.
// Fixtures supply source artwork and the documented non-graphical item behaviour; no authored result is seeded.

interface ProofWindow extends Window {
  __tkrTestFolder?: FileSystemDirectoryHandle;
  __tkrPickerReady?: boolean;
}

const EDITOR = "/tools/browser/editor-web/index.html";
const MAIN = "Main/AcceptanceQuest.gam";
const ANIMATION = "Misc/hero_walk_s.anm";
const ITEM = "Item/chest.itm";
const START_BOARD = "Boards/start.brd";
const FIELD_BOARD = "Boards/field.brd";
const FIELD_SCENE = "Boards/field.tkrscn";
const STAMP = "Bitmap/acceptance-stamp.tbm";
const PROGRAM = "Prg/start.prg";
const START_MARKER = "Authored acceptance start";
const RESIDUE = [231, 19, 87];

const tileset = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/tileset/tileset_detail1.tst", import.meta.url)));
const gif = Array.from(readFileSync(new URL("../../../packages/core/test/fixtures/authored/gif-anim89a.gif", import.meta.url)));
const item = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/item/item_minor7.itm", import.meta.url)));

function blankStampBytes(): Uint8Array {
  const written = writeTileBitmap({
    magic: "TK3 TILEBITMAP",
    major: 3,
    minor: 0,
    width: 2,
    height: 2,
    cells: Array.from({ length: 9 }, () => ({ tile: "", r: 0, g: 0, b: 0 })),
    residue: new Uint8Array(0),
  });
  if (!written.ok) throw new Error(written.error.message);
  return written.value;
}

async function installEmptyDestination(page: Page, folder: string): Promise<void> {
  await page.addInitScript(async (name: string) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    (window as ProofWindow).__tkrTestFolder = root;
    Reflect.set(window, "__tkrPickerReady", true);
  }, folder);
}

async function readProjectFile(page: Page, folder: string, path: string): Promise<number[] | null> {
  return page.evaluate(async ({ name, file }: { readonly name: string; readonly file: string }) => {
    try {
      let directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
      const parts = file.split("/");
      for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
      const found = await (await directory.getFileHandle(parts.at(-1)!)).getFile();
      return Array.from(new Uint8Array(await found.arrayBuffer()));
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return null;
      throw error;
    }
  }, { name: folder, file: path });
}

async function writeProjectFile(page: Page, folder: string, path: string, bytes: readonly number[]): Promise<void> {
  await page.evaluate(async ({ name, file, data }: { readonly name: string; readonly file: string; readonly data: readonly number[] }) => {
    let directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    const parts = file.split("/");
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part, { create: true });
    const writable = await (await directory.getFileHandle(parts.at(-1)!, { create: true })).createWritable();
    await writable.write(new Uint8Array(data));
    await writable.close();
  }, { name: folder, file: path, data: bytes });
}

async function listFolder(page: Page, folder: string, path: string): Promise<readonly string[]> {
  return page.evaluate(async ({ name, folder: directoryPath }: { readonly name: string; readonly folder: string }) => {
    let directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
    for (const part of directoryPath.split("/").filter(Boolean)) directory = await directory.getDirectoryHandle(part);
    const names: string[] = [];
    for await (const handle of directory.values()) names.push(handle.name);
    return names.sort();
  }, { name: folder, folder: path });
}

async function openFile(page: Page, path: string): Promise<void> {

  // The file tree is in the navigator's Files view (story 11.30); showing it again changes nothing.

  await page.getByRole("button", { name: "Files", exact: true }).click();
  const tab = page.getByRole("tab", { name: new RegExp(`^${path.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  if (await tab.count()) {
    await tab.click();
  } else {
    for (const name of path.split("/").slice(0, -1)) {
      const folderRow = page.getByRole("treeitem", { name: new RegExp(`^${name}, folder`) });
      if (await folderRow.getAttribute("aria-expanded") !== "true") await folderRow.dblclick();
    }
    const name = path.split("/").at(-1)!;
    await page.getByRole("treeitem", { name: new RegExp(`^${name.replaceAll(".", "\\.")},`) }).dblclick();
  }
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

/** Save the active editor and wait for its own acknowledgment, so the save completed its write, not just its click. */
async function saveActive(page: Page, path: string): Promise<void> {
  const tab = page.getByRole("tab", { name: new RegExp(`^${path.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  await expect(tab).toHaveAttribute("aria-label", `${path}, unsaved changes`);
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  await expect(tab).toHaveAttribute("aria-label", path);
}

/** Close a document after its save acknowledges, so Close does not ask to save it again (#3337). */
async function closeSaved(page: Page, path: string): Promise<void> {
  const tab = page.getByRole("tab", { name: new RegExp(`^${path.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  await expect(tab).toHaveAttribute("aria-label", path);
  await page.getByRole("button", { name: `Close ${path}`, exact: true }).click();
}

function bytesOf(read: readonly number[] | null, path: string): Uint8Array {
  if (read === null) throw new Error(`${path} was not written`);
  return Uint8Array.from(read);
}

function decodeBoard(read: readonly number[] | null, path: string) {
  const parsed = readBoard(new BinaryReader(bytesOf(read, path)));
  if (!parsed.ok) throw new Error(`${path}: ${parsed.error.message}`);
  return parsed.value;
}

function mainOf(read: readonly number[] | null): { readonly gameTitle: string; readonly startupPrg: string; readonly initBoard: string; readonly initChar: string } {
  const parsed = readMainFile(new BinaryReader(bytesOf(read, MAIN), MAIN));
  if (!parsed.ok) throw new Error(`${MAIN}: ${parsed.error.message}`);
  return parsed.value;
}

test.use({ actionTimeout: 15_000, screenshot: "only-on-failure" });

test("a fresh browser project is authored, reopened, reviewed, exported and played from its exact package bytes", async ({ page, browser }) => {
  // One creator journey crosses the wizard, six real editors, a page reload, packaging and an isolated player.
  test.setTimeout(480_000);
  page.setDefaultTimeout(15_000);
  const folder = `TkrAcceptance-${randomUUID()}`;
  let downloads = 0;
  page.on("download", () => { downloads += 1; });
  await installEmptyDestination(page, folder);
  await page.goto(EDITOR);
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);

  // The real wizard, from an empty destination, with only the starter contents this small game needs.
  await page.getByRole("button", { name: "New project…" }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await expect(wizard).toBeVisible();
  await wizard.getByLabel("Game name").fill("Acceptance Quest");
  await expect(wizard.getByLabel("Main file")).toHaveValue("AcceptanceQuest.gam");
  for (const label of ["Start-up program", "Empty start board", "Empty first character", "Built-in menu and battle"]) {
    await wizard.getByLabel(label, { exact: true }).check();
  }
  await wizard.getByRole("button", { name: "Choose folder…" }).click();
  await expect(wizard.getByRole("status").filter({ hasText: /^TkrAcceptance-/ })).toBeVisible();
  await wizard.getByRole("button", { name: "Create project" }).click();
  await expect(wizard).toHaveCount(0);
  await expect(page.getByLabel("Game title")).toHaveValue("Acceptance Quest");

  // Game settings: a saved title, checked against the bytes rather than the form.
  await page.getByLabel("Game title").fill("Authored Acceptance");
  await page.getByLabel("Game title").press("Tab"); // leaving the field commits it (no Apply step)
  await saveActive(page, MAIN);
  await expect.poll(async () => mainOf(asm(await readProjectFile(page, folder, MAIN))).gameTitle).toBe("Authored Acceptance");

  // Fixtures supply only source artwork and the documented item behaviour; every authored value below is UI work.
  await writeProjectFile(page, folder, "Tiles/village.tst", tileset);
  await writeProjectFile(page, folder, "Bitmap/hero.gif", gif);
  await writeProjectFile(page, folder, ITEM, item);
  await page.getByRole("button", { name: "Refresh Project Files", exact: true }).click();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: /^Tiles, folder/ }).dblclick();
  await expect(page.getByRole("treeitem", { name: /^village\.tst,/ })).toBeVisible();

  // Animation: a cancelled creation writes nothing; the accepted one builds frames from a sorted image.
  await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New Animation…" }).click();
  const animationDialog = page.getByRole("dialog");
  await animationDialog.getByRole("textbox").fill(ANIMATION);
  await animationDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await readProjectFile(page, folder, ANIMATION)).toBeNull();
  await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: "New Animation…" }).click();
  await page.getByRole("dialog").getByRole("textbox").fill(ANIMATION);
  await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
  const animationEditor = page.getByRole("main", { name: "Animation editor" });
  await expect(animationEditor).toBeVisible();
  await animationEditor.getByText("Build from sorted Bitmap images", { exact: true }).click();
  await animationEditor.getByRole("checkbox", { name: /hero\.gif/ }).check();
  await animationEditor.getByRole("button", { name: "Insert selected sorted images", exact: true }).click();
  const replaceAnimation = page.getByRole("dialog").filter({ hasText: "Replace these files?" });
  await expect(replaceAnimation).toBeVisible();
  await replaceAnimation.getByRole("button", { name: "Replace", exact: true }).click();
  await expect(replaceAnimation).toHaveCount(0);
  await expect(animationEditor.getByText("Animation created and saved.", { exact: true })).toBeVisible();
  expect(bytesOf(await readProjectFile(page, folder, ANIMATION), ANIMATION).byteLength).toBeGreaterThan(0);
  await closeSaved(page, ANIMATION);
  await openFile(page, ANIMATION);
  await expect(animationEditor.getByRole("button", { name: "Frame 1: hero.gif", exact: true })).toBeVisible();
  const authoredAnimation = readAnimation(new BinaryReader(bytesOf(await readProjectFile(page, folder, ANIMATION), ANIMATION)));
  if (!authoredAnimation.ok) throw new Error(authoredAnimation.error.message);
  expect(authoredAnimation.value.frames.map((frame) => frame.image)).toEqual(["hero.gif"]);

  // A clean-room blank bitmap is seeded in the documented file format, then authored only through its real editor.
  await writeProjectFile(page, folder, STAMP, [...blankStampBytes()]);
  await page.getByRole("button", { name: "Refresh Project Files", exact: true }).click();
  await openFile(page, STAMP);
  const stampEditor = page.locator(".tkr-bitmap:visible");
  await expect(stampEditor.locator(".tkr-bitmap-summary")).toContainText("2 × 2 tiles, 64 × 64 pixels");
  await stampEditor.locator(".tkr-tileset-browser select").selectOption("Tiles/village.tst");
  const chooseTile = async (tile: 1 | 2) => {
    await stampEditor.locator(`[data-browser-reference="village.tst${tile}"] .tkr-tileset-browser-source`).click();
    await stampEditor.getByRole("button", { name: "Draw", exact: true }).click();
  };
  await chooseTile(1);
  await stampEditor.getByRole("button", { name: /^Column 1, row 1:/ }).click();
  await stampEditor.getByRole("button", { name: /^Column 1, row 2:/ }).click();
  await chooseTile(2);
  await stampEditor.getByRole("button", { name: /^Column 2, row 1:/ }).click();
  await stampEditor.getByRole("button", { name: /^Column 2, row 2:/ }).click();
  await saveActive(page, STAMP);
  const authoredStamp = readTileBitmap(new BinaryReader(bytesOf(await readProjectFile(page, folder, STAMP), STAMP), STAMP));
  if (!authoredStamp.ok) throw new Error(authoredStamp.error.message);
  expect([authoredStamp.value.width, authoredStamp.value.height]).toEqual([2, 2]);
  expect([0, 1, 3, 4].map((index) => authoredStamp.value.cells[index]?.tile)).toEqual([
    "village.tst1", "village.tst1", "village.tst2", "village.tst2",
  ]);
  await closeSaved(page, STAMP);
  await openFile(page, STAMP);
  await expect(stampEditor.getByRole("button", { name: "Column 1, row 1: village.tst1", exact: true })).toBeVisible();
  await expect(stampEditor.getByRole("button", { name: "Column 2, row 2: village.tst2", exact: true })).toBeVisible();

  // Character graphics and authoring values, saved, closed and reopened.
  await openFile(page, "Chrs/start.tem");
  const characterGraphics = page.getByRole("region", { name: "character sprite graphics" });
  // A character opens on Overview (29.1); its sprite graphics are in the Appearance section.
  await page.getByRole("tablist", { name: "Character sections" }).getByRole("tab", { name: "Appearance" }).click();
  const characterInspector = page.getByRole("complementary", { name: "Character inspector", exact: true });
  // 29.3: the stance list names every slot and the selected detail carries the assignment, preview and playback.
  const walkStances = characterGraphics.getByRole("listbox", { name: "Walk stances" });
  await expect(walkStances.getByRole("option")).toHaveCount(8);
  const stanceFamilies = characterGraphics.getByRole("group", { name: "Stance families" });
  await stanceFamilies.getByRole("button", { name: "Battle", exact: true }).click();
  const battleStances = characterGraphics.getByRole("listbox", { name: "Battle stances stances" });
  await expect(battleStances.getByRole("option")).toHaveCount(5);
  await stanceFamilies.getByRole("button", { name: "Walk", exact: true }).click();
  await expect(walkStances.getByRole("option")).toHaveCount(8);
  await expect(walkStances.getByRole("option", { name: /^South / })).toHaveAttribute("aria-selected", "true");
  const southAnimation = characterInspector.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file");
  await southAnimation.fill(ANIMATION);
  await southAnimation.blur();
  await expect(characterInspector.getByText("Source: Animation file (.anm)", { exact: true })).toBeVisible();
  await expect(characterGraphics.getByRole("img", { name: /frame 1 of 1/ })).toBeVisible();
  await expect(characterGraphics.getByRole("button", { name: "Next preview frame", exact: true })).toBeDisabled();
  // The walk wizard shows all eight affected assignments before anything is written; Cancel keeps the original.
  // The wizard sits under the stance list in the document; the inspector holds the selected stance and the bases.
  await characterGraphics.getByRole("button", { name: /Assign all walk directions/ }).click();
  const assignmentWizard = characterGraphics.getByRole("group", { name: "Walk assignment wizard" });
  await assignmentWizard.getByLabel("Walk filename template").fill("hero_walk_*.anm");
  await expect(assignmentWizard.locator("tbody tr")).toHaveCount(8);
  await expect(assignmentWizard).toContainText("hero_walk_SE.anm");
  await assignmentWizard.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(assignmentWizard).toHaveCount(0);
  await expect(southAnimation).toHaveValue(ANIMATION);
  // The numeric table and the drawing edit the same sprite-wide polygon pair; collision stays distinct.
  await characterInspector.getByRole("button", { name: "Activation polygon", exact: true }).click();
  // The point table is folded under Points in the inspector's Sprite bases (connected-editor mockup).
  await characterInspector.getByText("Points", { exact: true }).click();
  const activationPoints = characterInspector.getByRole("table", { name: "Activation polygon points" });
  const pointX = activationPoints.locator("tbody tr").first().locator("input").first();
  const pointY = activationPoints.locator("tbody tr").first().locator("input").nth(1);
  await pointX.fill("12");
  await pointX.blur();
  await pointX.focus();
  await pointX.press("ControlOrMeta+A");
  await pointX.press("-");
  // A concurrent accepted edit forces a rerender while X is in its incomplete negative-number state.
  await pointY.evaluate((input) => {
    const field = input as HTMLInputElement;
    field.value = "14";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(pointY).toHaveValue("14");
  await pointX.pressSequentially("12", { delay: 100 });
  await expect(pointX).toHaveValue("-12");
  await pointX.blur();
  await expect(characterGraphics.getByText(/Graphics change recorded\. Save the document to keep it\./)).toBeVisible();
  // A custom stance is created, undone, redone and deleted through the same registered commands.
  await stanceFamilies.getByRole("button", { name: "Custom", exact: true }).click();
  await characterGraphics.getByLabel("New custom stance name", { exact: true }).fill("Hex");
  await characterGraphics.getByRole("button", { name: "Add custom stance", exact: true }).click();
  await expect(characterGraphics.getByRole("option", { name: /^Hex/ })).toBeVisible();
  await page.locator("#undo").evaluate((button) => (button as HTMLButtonElement).click());
  await expect(characterGraphics.getByRole("option", { name: /^Hex/ })).toHaveCount(0);
  await page.locator("#redo").evaluate((button) => (button as HTMLButtonElement).click());
  await expect(characterGraphics.getByRole("option", { name: /^Hex/ })).toBeVisible();
  await characterGraphics.getByRole("option", { name: /^Hex/ }).click();
  await characterInspector.getByRole("button", { name: "Delete stance", exact: true }).click();
  await expect(characterGraphics.getByRole("option", { name: /^Hex/ })).toHaveCount(0);
  const characterAuthoring = page.getByRole("region", { name: "Character authoring" });
  await page.getByRole("tablist", { name: "Character sections" }).getByRole("tab", { name: "Overview" }).click();
  await characterAuthoring.getByLabel("Character name", { exact: true }).fill("Ada");
  await characterAuthoring.getByLabel("Character name", { exact: true }).blur();
  await characterAuthoring.getByLabel("Health (HP)", { exact: true }).fill("24");
  await characterAuthoring.getByLabel("Health (HP)", { exact: true }).blur();
  await expect(characterAuthoring.getByLabel("Character edit status")).toHaveText("Character change recorded. Save the document to keep it.");
  await saveActive(page, "Chrs/start.tem");
  await closeSaved(page, "Chrs/start.tem");
  await openFile(page, "Chrs/start.tem");
  await expect(characterAuthoring.getByLabel("Character name", { exact: true })).toHaveValue("Ada");
  await expect(characterAuthoring.getByLabel("Health (HP)", { exact: true })).toHaveValue("24");
  await page.getByRole("tablist", { name: "Character sections" }).getByRole("tab", { name: "Appearance" }).click();
  await expect(characterInspector.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file")).toHaveValue(ANIMATION);
  await expect(walkStances.getByRole("option", { name: /^South / })).toHaveAttribute("aria-selected", "true");
  await characterInspector.getByRole("button", { name: "Activation polygon", exact: true }).click();
  await characterInspector.getByText("Points", { exact: true }).click();
  await expect(characterInspector.getByRole("table", { name: "Activation polygon points" }).locator("tbody tr").first().locator("input").first()).toHaveValue("-12");
  const character = readCharacter(new BinaryReader(bytesOf(await readProjectFile(page, folder, "Chrs/start.tem"), "Chrs/start.tem")));
  if (!character.ok) throw new Error(character.error.message);
  expect(character.value.name).toBe("Ada");
  expect(character.value.movementAnimations?.[0]).toBe(ANIMATION);
  expect(character.value.vectorBases?.[1]?.points[0]?.x).toBe(-12);
  expect(character.value.vectorBases?.[1]?.points[0]?.y).toBe(14);

  // Item graphics: the documented item document is supplied; its sprite assignment is authored here.
  await openFile(page, ITEM);
  const itemGraphics = page.getByRole("region", { name: "item sprite graphics" });
  // 29.3: an item has walk, idle and custom stances and never character battle stances.
  await expect(itemGraphics.getByRole("listbox", { name: "Battle stances stances" })).toHaveCount(0);
  await expect(itemGraphics.getByRole("heading", { name: "Battle stances", exact: true })).toHaveCount(0);
  // An item shares the character's inspector shelf: the selected stance's assignment is edited there.
  const itemInspector = page.getByRole("complementary", { name: "Item inspector", exact: true });
  await itemInspector.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file").fill(ANIMATION);
  await itemInspector.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file").blur();
  await expect(itemGraphics.getByText(/Graphics change recorded\. Save the document to keep it\./)).toBeVisible();
  await saveActive(page, ITEM);
  await closeSaved(page, ITEM);
  await openFile(page, ITEM);
  await expect(itemInspector.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file")).toHaveValue(ANIMATION);
  const savedItem = readItem(new BinaryReader(bytesOf(await readProjectFile(page, folder, ITEM), ITEM)));
  if (!savedItem.ok) throw new Error(savedItem.error.message);
  expect(savedItem.value.movementAnimations?.[0]).toBe(ANIMATION);

  // Item capabilities (29.7): the chest becomes equipment and a usable item, keeping every stored role independent.
  const itemWorkspace = page.locator('.tkr-definition-workspace[aria-label="Item editor"]:visible');
  const itemTabs = itemWorkspace.getByRole("tablist", { name: "Item sections" });
  await itemTabs.getByRole("tab", { name: "Overview" }).click();
  await itemWorkspace.getByLabel("Item name", { exact: true }).fill("Chest of Holding");
  await itemWorkspace.getByLabel("Item name", { exact: true }).blur();
  await itemWorkspace.getByLabel("Buy price", { exact: true }).fill("1200");
  await itemWorkspace.getByLabel("Buy price", { exact: true }).blur();
  await itemWorkspace.getByRole("button", { name: "Equipable", exact: true }).click();
  await itemWorkspace.getByRole("button", { name: "Menu-usable", exact: true }).click();
  await itemTabs.getByRole("tab", { name: "Equipment" }).click();
  await itemWorkspace.getByLabel("Head slot", { exact: true }).check();
  await itemWorkspace.getByLabel("Accessory name", { exact: true }).fill("Belt");
  await itemWorkspace.getByLabel("Accessory name", { exact: true }).blur();
  await itemWorkspace.getByLabel("Health (HP)", { exact: true }).fill("12");
  await itemWorkspace.getByLabel("Health (HP)", { exact: true }).blur();
  await itemWorkspace.getByLabel("Character slot 1", { exact: true }).fill("Ada");
  await itemWorkspace.getByLabel("Character slot 1", { exact: true }).blur();
  await itemWorkspace.getByRole("button", { name: "Only listed characters", exact: true }).click();
  await saveActive(page, ITEM);
  await closeSaved(page, ITEM);
  await openFile(page, ITEM);
  expect(await itemTabs.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected")).toBe("true");
  const composed = readItem(new BinaryReader(bytesOf(await readProjectFile(page, folder, ITEM), ITEM)));
  if (!composed.ok) throw new Error(composed.error.message);
  expect([composed.value.equipable, composed.value.menuUsable, composed.value.boardUsable]).toEqual([1, 1, 1]);
  expect(composed.value.buyPrice).toBe(1200);
  expect(composed.value.equipSlots[1]).toBe(1);
  expect(composed.value.equipBonus[0]).toBe(12);
  expect(composed.value.usedBy).toBe(1);
  expect(composed.value.allowedCharacters[1]).toBe("Ada");

  // A board NPC: an item with only Board-usable on opens on Appearance and keeps its activation program.
  const npcPath = "Item/npc.itm";
  const npc = writeItem({ ...composed.value, equipable: 0, menuUsable: 0, boardUsable: 1, battleUsable: 0 });
  if (!npc.ok) throw new Error(npc.error.message);
  await writeProjectFile(page, folder, npcPath, [...npc.value]);
  await page.getByRole("button", { name: "Refresh Project Files", exact: true }).click();
  await openFile(page, npcPath);
  await expect(itemTabs.getByRole("tab", { name: "Appearance" })).toHaveAttribute("aria-selected", "true");
  await itemTabs.getByRole("tab", { name: "Board" }).click();
  await itemWorkspace.getByLabel("Activation program", { exact: true }).fill("Prg/start.prg");
  await itemWorkspace.getByLabel("Activation program", { exact: true }).blur();
  await itemWorkspace.getByLabel("Board program", { exact: true }).fill("Prg/start.prg");
  await itemWorkspace.getByLabel("Board program", { exact: true }).blur();
  await saveActive(page, npcPath);
  await closeSaved(page, npcPath);
  await openFile(page, npcPath);
  const authoredNpc = readItem(new BinaryReader(bytesOf(await readProjectFile(page, folder, npcPath), npcPath)));
  if (!authoredNpc.ok) throw new Error(authoredNpc.error.message);
  expect(authoredNpc.value.boardUsable).toBe(1);
  expect(authoredNpc.value.activationProgram).toBe("Prg/start.prg");

  // A saved board with same-version bytes this editor does not know must keep them through a targeted tile edit.
  const generatedBoard = decodeBoard(await readProjectFile(page, folder, START_BOARD), START_BOARD);
  const withResidue = writeBoard({ ...generatedBoard, residue: Uint8Array.from(RESIDUE) });
  if (!withResidue.ok) throw new Error(withResidue.error.message);
  await writeProjectFile(page, folder, START_BOARD, [...withResidue.value]);

  // Tiles and stamp brush on the start board: one cell typed from the keyboard, one painted from a chosen brush.
  await openFile(page, START_BOARD);
  const board = page.locator(".tkr-editor-pane:not([hidden]) .tkr-board");
  await expect(board).toBeVisible();
  await board.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
  await board.locator('[role="menuitemradio"][data-board-mode="tiles"]').click();
  const firstCell = board.getByRole("button", { name: /^Column 1, row 1: / });
  await firstCell.click();
  await firstCell.press("Enter");
  const tileField = board.locator(".tkr-board-cell-row input");
  await expect(tileField).toBeFocused();
  await page.keyboard.type("village.tst1");
  await expect(tileField).toHaveValue("village.tst1");
  await page.keyboard.press("Enter");
  await expect(board.getByRole("button", { name: "Column 1, row 1: village.tst1", exact: true })).toBeVisible();
  await board.locator('[data-browser-reference="village.tst2"] .tkr-tileset-browser-source').click();
  await board.getByRole("button", { name: /^Column 2, row 1: / }).click();
  await board.getByRole("button", { name: /^Paint village\.tst tile 2 here$/ }).click();
  await expect(board.getByRole("button", { name: "Column 2, row 1: village.tst2", exact: true })).toBeVisible();
  // The stamp is applied whole with the real board brush; the saved board carries all four authored cells.
  await openFile(page, START_BOARD);
  const stampBoard = page.locator(".tkr-editor-pane:not([hidden]) .tkr-board");
  await stampBoard.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
  await stampBoard.locator('[role="menuitemradio"][data-board-mode="tiles"]').click();
  await stampBoard.locator(".tkr-tileset-browser select").selectOption(STAMP);
  await stampBoard.locator('[data-browser-reference="acceptance-stamp.tbm"] .tkr-tileset-browser-source').click();
  await expect(stampBoard.locator(".tkr-board-brush-state")).toHaveText("Stamp: acceptance-stamp.tbm, 2 × 2 cells");
  await stampBoard.getByRole("button", { name: /^Column 4, row 2:/ }).press("Space");
  await saveActive(page, START_BOARD);
  await expect.poll(async () => {
    const saved = decodeBoard(asm(await readProjectFile(page, folder, START_BOARD)), START_BOARD);
    return [3 + saved.sizeX, 4 + saved.sizeX, 3 + saved.sizeX * 2, 4 + saved.sizeX * 2].map((index) => saved.lut[saved.tileMatrix[index]!]);
  }).toEqual(["village.tst1", "village.tst2", "village.tst1", "village.tst2"]);
  await closeSaved(page, START_BOARD);
  await openFile(page, START_BOARD);

  // Board objects: a sprite placed from the canvas and pointed at the supplied item definition.
  await board.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
  await board.locator('[role="menuitemradio"][data-board-mode="sprites"]').click();
  await board.locator('[data-tool="draw"]').click();
  const canvas = board.locator("canvas.tkr-board-canvas");
  await canvas.scrollIntoViewIfNeeded();
  const canvasBox = await canvas.boundingBox();
  if (canvasBox === null) throw new Error("the board canvas is not visible");
  await page.mouse.click(canvasBox.x + canvasBox.width / 2, canvasBox.y + canvasBox.height / 2);
  const inspector = page.locator(".tkr-board-inspector:visible");
  await expect(inspector.getByLabel("Stored slot", { exact: true })).toHaveValue("0");
  await inspector.getByLabel("Item definition", { exact: true }).fill("");
  await inspector.getByRole("button", { name: "Choose item", exact: true }).click();
  const picker = page.getByRole("dialog", { name: /Choose item/i });
  await picker.getByRole("option", { name: /chest\.itm/ }).click();
  await picker.getByRole("button", { name: /^Use .*chest\.itm/ }).click();
  await page.getByRole("button", { name: "Use it", exact: true }).click();
  await inspector.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(inspector.getByLabel("Item definition", { exact: true })).toHaveValue(/chest\.itm/);
  await saveActive(page, START_BOARD);
  await expect.poll(async () => {
    const savedBoard = decodeBoard(asm(await readProjectFile(page, folder, START_BOARD)), START_BOARD);
    return {
      residue: [...savedBoard.residue],
      tiles: savedBoard.lut.filter((reference) => reference === "village.tst1" || reference === "village.tst2"),
      sprite: savedBoard.sprites.some((sprite) => /chest\.itm/.test(sprite.itemFile)),
    };
  }).toEqual({ residue: RESIDUE, tiles: ["village.tst1", "village.tst2"], sprite: true });
  await closeSaved(page, START_BOARD);
  await expect(page.getByRole("tab", { name: START_BOARD, exact: true })).toHaveCount(0);

  // Cancelling the new-board dialog writes no board.
  const boardsBefore = await listFolder(page, folder, "Boards");
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Board…" }).click();
  const newBoard = page.getByRole("dialog", { name: "New board" });
  await newBoard.getByLabel("Name", { exact: true }).fill("discarded");
  await newBoard.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(newBoard).toHaveCount(0);
  expect(await listFolder(page, folder, "Boards")).toEqual(boardsBefore);

  // A width of 0 is refused in place: the inline problem is the one message shown, and nothing is written.
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Board…" }).click();
  const zeroWidth = page.getByRole("dialog", { name: "New board" });
  await zeroWidth.getByLabel("Name", { exact: true }).fill("zero");
  await zeroWidth.getByLabel("Width in tiles").fill("0");
  await zeroWidth.getByRole("button", { name: "Create board" }).click();
  await expect(zeroWidth.getByRole("alert")).toHaveText(/width must be a whole number/);
  await expect(zeroWidth.locator("form")).toHaveAttribute("novalidate", "");
  await zeroWidth.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(zeroWidth).toHaveCount(0);
  expect(await listFolder(page, folder, "Boards")).toEqual(boardsBefore);

  // A second board is made, imported once as a native scene, and edited natively; its first save replaces the board.
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Board…" }).click();
  const boardDialog = page.getByRole("dialog", { name: "New board" });
  await boardDialog.getByLabel("Name", { exact: true }).fill("field");
  await boardDialog.getByLabel("Width in tiles").fill("8");
  await boardDialog.getByLabel("Height in tiles").fill("8");
  await boardDialog.getByLabel("Layers").fill("2");
  await boardDialog.getByRole("button", { name: "Create board" }).click();
  const fieldBoard = page.locator(".tkr-editor-pane:not([hidden]) .tkr-board");
  await expect(fieldBoard).toBeVisible();
  // Two different tiles prove that a native edit can clear one without dropping the other.
  await fieldBoard.locator(".tkr-board-mode-menu > button").click(); // Board modes are a menu since #2978.
  await fieldBoard.locator('[role="menuitemradio"][data-board-mode="tiles"]').click();
  await fieldBoard.locator(".tkr-tileset-browser select").selectOption("Tiles/village.tst");
  await fieldBoard.locator('[data-browser-reference="village.tst1"] .tkr-tileset-browser-source').click();
  await fieldBoard.getByRole("button", { name: /^Column 1, row 1:/ }).click();
  await fieldBoard.getByRole("button", { name: /^Paint village\.tst tile 1 here$/ }).click();
  await fieldBoard.locator('[data-browser-reference="village.tst2"] .tkr-tileset-browser-source').click();
  await fieldBoard.getByRole("button", { name: /^Column 2, row 1:/ }).click();
  await fieldBoard.getByRole("button", { name: /^Paint village\.tst tile 2 here$/ }).click();
  await saveActive(page, FIELD_BOARD);

  // Edit board properties before converting it. Once built, the native scene owns the generated board.
  await fieldBoard.getByRole("button", { name: "Board Settings", exact: true }).click();
  const properties = inspector.locator(".tkr-board-properties");
  await properties.getByLabel("Start column", { exact: true }).fill("2");
  await properties.getByLabel("Start row", { exact: true }).fill("2");
  await properties.getByLabel("Start layer", { exact: true }).fill("1");
  await properties.getByRole("button", { name: "Apply player start", exact: true }).click();
  for (const direction of ["North", "South", "East", "West"]) {
    await properties.getByLabel(`${direction} link`, { exact: true }).fill("start.brd");
  }
  await properties.getByRole("button", { name: "Apply", exact: true }).click();
  await saveActive(page, FIELD_BOARD);
  await closeSaved(page, FIELD_BOARD);
  await openFile(page, FIELD_BOARD);
  await fieldBoard.getByRole("button", { name: "Board Settings", exact: true }).click();
  await expect(properties.getByLabel("North link", { exact: true })).toHaveValue("start.brd");
  const authoredFieldBoard = decodeBoard(await readProjectFile(page, folder, FIELD_BOARD), FIELD_BOARD);
  expect(authoredFieldBoard.properties.start).toMatchObject({ x: 48, y: 63, layer: 1 });
  expect(authoredFieldBoard.links).toEqual({ north: "start.brd", south: "start.brd", east: "start.brd", west: "start.brd" });
  const originalFieldBytes = bytesOf(await readProjectFile(page, folder, FIELD_BOARD), FIELD_BOARD);
  const originalFieldBoard = decodeBoard([...originalFieldBytes], FIELD_BOARD);
  expect(originalFieldBoard.lut[originalFieldBoard.tileMatrix[0]!]).toBe("village.tst1");
  expect(mainOf(await readProjectFile(page, folder, MAIN)).initBoard).toBe("start.brd");

  // Import and edit only the native scene. Neither import nor an unapproved build changes the runtime starting board.
  await page.locator(".tkr-board-actions > button").click(); // More board actions is a menu since #2978.
  await page.getByRole("menuitem", { name: "Import Board as Scene", exact: true }).dispatchEvent("click");
  const importReview = page.getByRole("dialog").filter({ hasText: `Import ${FIELD_BOARD} as a scene?` });
  await importReview.getByRole("button", { name: "Import as Scene", exact: true }).click();
  await expect(page.getByRole("tab", { name: FIELD_SCENE, exact: true })).toHaveAttribute("aria-selected", "true");
  const scene = page.getByRole("region", { name: "Scene terrain editor" });
  await scene.getByRole("radio", { name: "Manual empty" }).check();
  const sceneCell = scene.getByRole("button", { name: /^Cell 0, 0:/ }).first();
  await sceneCell.click();
  await expect(sceneCell).toHaveAccessibleName(/empty override/);
  expect(await readProjectFile(page, folder, FIELD_BOARD)).toEqual([...originalFieldBytes]);
  expect(mainOf(await readProjectFile(page, folder, MAIN)).initBoard).toBe("start.brd");

  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  const authorize = page.getByRole("dialog").filter({ hasText: "Generated outputs conflict with existing project files." });
  await authorize.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(await readProjectFile(page, folder, FIELD_BOARD)).toEqual([...originalFieldBytes]);
  expect(mainOf(await readProjectFile(page, folder, MAIN)).initBoard).toBe("start.brd");
  await page.getByRole("button", { name: "Save active editor", exact: true }).click();
  const authorizeAgain = page.getByRole("dialog").filter({ hasText: "Generated outputs conflict with existing project files." });
  await authorizeAgain.getByRole("button", { name: "Authorize listed outputs", exact: true }).click();
  await expect(page.getByText("Scene saved and board built.", { exact: true })).toBeVisible();
  const savedScene = new TextDecoder().decode(bytesOf(await readProjectFile(page, folder, FIELD_SCENE), FIELD_SCENE));
  expect(savedScene).toContain("tileOverrides:");
  const builtFieldBoard = decodeBoard(await readProjectFile(page, folder, FIELD_BOARD), FIELD_BOARD);
  expect([builtFieldBoard.sizeX, builtFieldBoard.sizeY, builtFieldBoard.sizeL]).toEqual([8, 8, 2]);
  expect(builtFieldBoard.tileMatrix.map((index) => builtFieldBoard.lut[index])).toEqual(
    Array.from({ length: 8 * 8 * 2 }, (_, index) => index === 1 ? "village.tst2" : ""),
  );
  expect(builtFieldBoard.properties.start).toEqual(originalFieldBoard.properties.start);
  expect(builtFieldBoard.links).toEqual(originalFieldBoard.links);

  // The board tab stayed open through the build: it shows the generated cells as a clean document, not the cells it read
  // before (#3773). The browser has no file watch, so this proves the build itself refreshed it.
  const fieldTab = page.getByRole("tab", { name: new RegExp(`^${FIELD_BOARD.replaceAll(".", "\\.")}(?:, unsaved changes)?$`) });
  await fieldTab.click();
  await expect(fieldBoard.getByRole("button", { name: "Column 1, row 1: empty", exact: true })).toBeVisible();
  await expect(fieldBoard.getByRole("button", { name: "Column 2, row 1: village.tst2", exact: true })).toBeVisible();
  await expect(fieldTab).toHaveAttribute("aria-label", FIELD_BOARD);

  // The scene-built board becomes the game's first board only through the separately confirmed main-file edit.
  await closeSaved(page, FIELD_BOARD);
  await openFile(page, FIELD_BOARD);
  await fieldBoard.getByRole("button", { name: "Board Settings", exact: true }).click();
  await expect(fieldBoard.getByRole("button", { name: "Column 1, row 1: empty", exact: true })).toBeVisible();
  await expect(fieldBoard.getByRole("button", { name: "Column 2, row 1: village.tst2", exact: true })).toBeVisible();
  await properties.getByRole("button", { name: "Set as initial board", exact: true }).click();
  const setInitial = page.getByRole("dialog").filter({ hasText: FIELD_BOARD });
  await setInitial.getByRole("button", { name: "Set initial board", exact: true }).click();
  await openFile(page, MAIN);
  await saveActive(page, MAIN);


  // RPGCode: replace the starter program with authored text through the real text editor.
  await openFile(page, PROGRAM);
  const editor = page.locator(".tkr-editor-pane:not([hidden]) .monaco-editor");
  await expect(editor).toBeVisible();
  await editor.locator(".view-line").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("// Authored in the browser host acceptance lane.");
  await page.keyboard.press("Enter");
  await page.keyboard.type(`mwin("${START_MARKER}")`);
  await page.keyboard.press("Enter");
  await page.keyboard.type("wait()");
  await page.keyboard.press("Enter");
  await page.keyboard.type("mwincls()");
  await expect(page.getByRole("region", { name: `Program ${PROGRAM}` }).getByRole("status")).toHaveText("Unsaved changes");
  await expect.poll(() => editorText(page)).toContain(START_MARKER);
  await saveActive(page, PROGRAM);
  await expect.poll(async () => new TextDecoder("latin1").decode(bytesOf(await readProjectFile(page, folder, PROGRAM), PROGRAM))).toContain(START_MARKER);

  // Reopen the whole project after a page reload; the saved values and the main file's links must still resolve.
  await page.reload();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game title")).toHaveValue("Authored Acceptance");
  const main = mainOf(await readProjectFile(page, folder, MAIN));
  expect(main.gameTitle).toBe("Authored Acceptance");
  expect(main.initBoard).toBe("field.brd");
  expect(main.startupPrg).toBe("start.prg");
  expect(main.initChar).toBe("start.tem");
  for (const [linked, name] of [["Boards", main.initBoard], ["Prg", main.startupPrg], ["Chrs", main.initChar]] as const) {
    expect(bytesOf(await readProjectFile(page, folder, `${linked}/${name}`), `${linked}/${name}`).byteLength).toBeGreaterThan(0);
  }
  await openFile(page, FIELD_BOARD);
  await openFile(page, PROGRAM);
  await expect.poll(() => editorText(page)).toContain(START_MARKER);
  await openFile(page, "Chrs/start.tem");
  await page.getByRole("tablist", { name: "Character sections" }).getByRole("tab", { name: "Appearance" }).click();
  await expect(characterInspector.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file")).toHaveValue(ANIMATION);

  // Export review: closing the reviewed panel releases nothing; accepting yields the archive and its descriptor.
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Package Game…" }).click();
  const packagePanel = page.getByRole("group", { name: "Package game" });
  await packagePanel.getByLabel("Release version").fill("1.0.0");
  await packagePanel.getByRole("button", { name: "Prepare package", exact: true }).click();
  await expect(page.locator(".tkr-files-package-status")).toContainText("Preflight passed");
  await packagePanel.getByRole("button", { name: "Close", exact: true }).click();
  await expect(packagePanel).toHaveCount(0);
  expect(downloads, "closing the review released no archive").toBe(0);

  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Package Game…" }).click();
  const acceptedPanel = page.getByRole("group", { name: "Package game" });
  await acceptedPanel.getByLabel("Release version").fill("1.0.0");
  await acceptedPanel.getByRole("button", { name: "Prepare package", exact: true }).click();
  await expect(page.locator(".tkr-files-package-status")).toContainText("Preflight passed");
  await acceptedPanel.getByLabel("I reviewed the included and excluded files.").check();
  const archiveWaiting = page.waitForEvent("download");
  await acceptedPanel.getByRole("button", { name: /^Download .+\.tpk$/ }).click();
  const archiveDownload = await archiveWaiting;
  const archiveName = archiveDownload.suggestedFilename();
  const archive = readFileSync(await archiveDownload.path());
  const descriptorWaiting = page.waitForEvent("download");
  await acceptedPanel.getByRole("button", { name: `Download ${archiveName}.json`, exact: true }).click();
  const descriptorDownload = await descriptorWaiting;
  const descriptor = readFileSync(await descriptorDownload.path());
  const descriptorRecord = JSON.parse(descriptor.toString("utf8")) as { readonly file?: string; readonly size?: number; readonly sha256?: string };
  expect(descriptorRecord.file).toBe(archiveName);
  expect(descriptorRecord.size).toBe(archive.byteLength);
  expect(descriptorRecord.sha256).toBe(await page.evaluate(async (bytes) => {
    const digest = await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes));
    return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  }, [...archive]));

  const archiveFiles = readZip(Uint8Array.from(archive), archiveName);
  if (!archiveFiles.ok) throw new Error(archiveFiles.error.message);
  const packagedField = archiveFiles.value.find((entry) => entry.path.toLowerCase() === "boards/field.brd");
  expect(packagedField, "the reviewed archive includes the scene-built runtime board").toBeDefined();
  expect([...packagedField!.bytes]).toEqual([...bytesOf(await readProjectFile(page, folder, FIELD_BOARD), FIELD_BOARD)]);
  const packagedBoard = decodeBoard([...packagedField!.bytes], "boards/field.brd");
  expect(packagedBoard.lut[packagedBoard.tileMatrix[1]!]).toBe("village.tst2");
  expect(packagedBoard.tileMatrix[0]).toBe(0);
  expect(packagedBoard.lut[packagedBoard.tileMatrix[0]!]).toBe("");

  // The player may not read the editor's source folder: remove it before the isolated run.
  await page.evaluate(async (name: string) => {
    await (await navigator.storage.getDirectory()).removeEntry(name, { recursive: true });
  }, folder);
  expect(await page.evaluate(async (name: string) => {
    try {
      await (await navigator.storage.getDirectory()).getDirectoryHandle(name);
      return true;
    } catch {
      return false;
    }
  }, folder)).toBe(false);

  // A fresh context with no OPFS source boots only the served archive, enters the authored board, and walks.
  const isolated = await browser.newContext();
  try {
    const playback = await isolated.newPage();
    await provePackagePlayback(playback, expect, {
      archiveName,
      archive: Uint8Array.from(archive),
      descriptor: Uint8Array.from(descriptor),
    }, {
      board: "boards/field.brd",
      startupKey: "Enter",
      start: { x: authoredFieldBoard.properties.start.x, y: authoredFieldBoard.properties.start.y },
      beforeStartupKey: async (playback, check) => {
        await check.poll(() => playback.evaluate(() => {
          const session = Reflect.get(window, "__session") as {
            readonly engine?: { drawList(): { readonly commands: readonly { readonly kind: string; readonly text?: string }[] } };
          } | undefined;
          const commands = session?.engine?.drawList().commands ?? [];
          return commands.filter((command) => command.kind === "text").map((command) => command.text ?? "").join(" ");
        }), { timeout: 15_000 }).toContain(START_MARKER);
      },
      movement: { key: "ArrowRight", axis: "x", direction: 1 },
    });
  } finally {
    await isolated.close();
  }
});

/** The Monaco text in line order, because Monaco recycles its line elements. */
function editorText(page: Page): Promise<string> {
  return page.locator(".tkr-editor-pane:not([hidden]) .monaco-editor .view-lines").evaluate((node) =>
    [...node.querySelectorAll<HTMLElement>(".view-line")]
      .sort((left, right) => parseFloat(left.style.top) - parseFloat(right.style.top))
      .map((line) => line.innerText.replace(/\u00a0/g, " "))
      .join("\n"));
}

/** Narrow a possibly absent read for assertions that only run after an explicit write. */
function asm(read: readonly number[] | null): readonly number[] {
  if (read === null) throw new Error("the project file is missing");
  return read;
}
