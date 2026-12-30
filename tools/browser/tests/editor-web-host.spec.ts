import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { BinaryReader, createEmptyMainFile, decodeBoard, readCharacter, readMainFile, readPreVectorBoard, writeMainFile } from "@tk-reawakened/core";
import type { CheckpointGroup } from "@tk-reawakened/editor-model";
import { replayWizardProgress } from "@tk-reawakened/editor-vscode-test/history-proof";
import { evaluateStoredRead, readStoredBytes } from "./support/stored-file.ts";
import { expectSaved, expectUnsaved } from "./support/document-state.ts";

interface ProofWindow extends Window {
  __tkrCspViolations?: string[];
  __tkrTestFolder?: FileSystemDirectoryHandle;
  __tkrSlowReadStarted?: boolean;
  __tkrReleaseSlowRead?: () => void;
  __tkrResumeCreation?: () => void;
  __tkrDeleteTestFile?: (path: string) => Promise<void>;
  __tkrDenyFileRead?: (name: string, successfulReadsAllowed?: number) => void;
  __tkrWriteTestFile?: (path: string, bytes: readonly number[]) => Promise<void>;
  __tkrDenyFileWrite?: (name: string) => void;
  __tkrAllowFileWrite?: (name: string) => void;
}
type PickerInput = { readonly path: string; readonly bytes: readonly number[] };

const validMain = Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));
function sampleProjectFiles(): PickerInput[] {
  const files: PickerInput[] = [{ path: "Main/example.gam", bytes: validMain }];
  const walk = (directory: URL, prefix: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const child = new URL(`${entry.name}${entry.isDirectory() ? "/" : ""}`, directory);
      const path = `${prefix}${entry.name}`;
      if (entry.isDirectory()) walk(child, `${path}/`);
      else if (entry.isFile()) files.push({ path, bytes: Array.from(readFileSync(child)) });
    }
  };
  walk(new URL("../../../docs/spec/examples/game/Game/Example/", import.meta.url), "");
  return files;
}
const validCharacter = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/character/character_minor8.tem", import.meta.url)));
const validItem = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/item/item_minor7.itm", import.meta.url)));
const characterWorkspaceGif = Array.from(readFileSync(new URL("../../../packages/core/test/fixtures/authored/gif-anim89a.gif", import.meta.url)));

// Keep the action timeline when this intermittently stalls in CI (#2550).
test.use({ trace: "retain-on-failure" });

test("browser host mounts the shared settings view and keeps CSP quiet while editing a session copy", async ({ page }) => {
  await page.addInitScript(() => {
    window.addEventListener("securitypolicyviolation", (event) => {
      const target = window as ProofWindow;
      (target.__tkrCspViolations ??= []).push(event.effectiveDirective);
    });
  });
  await page.goto("/tools/browser/editor-web/index.html");
  await expect(page.getByRole("heading", { name: "RPG Toolkit editor" })).toBeAttached();
  await expect(page.locator("footer.tkr-web-statusbar").getByRole("status")).toBeVisible();
  await page.locator("#open-session").setInputFiles("docs/spec/examples/game/Main/example.gam");
  const title = page.getByLabel("Game title");
  await expect(title).toBeVisible();
  await expect(page.locator("#host-status").filter({ hasText: /as a session copy; changes stay in memory/ })).toBeVisible();
  // The open project's name leads the status bar and the window title.
  await expect(page.locator("footer.tkr-web-statusbar #project-name")).toHaveText(/\S/);
  await expect(page).toHaveTitle(new RegExp(`^${(await page.locator("#project-name").textContent())!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} — `));
  const nextTitle = `Browser host proof ${Date.now()}`;
  await title.fill(nextTitle);
  await page.getByLabel("Game title").press("Tab"); // leaving the field commits it (no Apply step)
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(title).toHaveValue(nextTitle);
  await expectSaved(page);
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrCspViolations ?? [])).toEqual([]);
});

test("Files focus keeps header and keyboard Save on the active document", async ({ page }) => {
  await installFolderPicker(page, [
    { path: "Main/example.gam", bytes: validMain },
    { path: "Chrs/ada.tem", bytes: validCharacter },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  const title = page.getByLabel("Game title");
  await expect(title).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const filesRow = page.getByRole("treeitem", { name: /^Chrs, folder/ });
  const savedTitle = async (): Promise<string> => {
    const stored = await readStoredBytes(page, { rootKey: "__tkrTestFolder", path: "Main/example.gam" }, { missingAttempts: 10 });
    if (stored === null) throw new Error("The saved main file is missing.");
    const parsed = readMainFile(new BinaryReader(stored));
    if (!parsed.ok) throw new Error(parsed.error.message);
    return parsed.value.gameTitle;
  };
  const edits = [
    { value: "Saved from the header", save: () => page.getByRole("button", { name: "Save", exact: true }).click() },
    { value: "Saved from Files focus", save: () => page.keyboard.press("ControlOrMeta+s") },
  ];
  for (const { value, save } of edits) {
    await title.fill(value);
    await page.getByLabel("Game title").press("Tab"); // leaving the field commits it (no Apply step)
    await filesRow.focus();
    await expect(filesRow).toBeFocused();
    await save();
    await expect.poll(savedTitle).toBe(value);
  }
  await expect(page.getByRole("tab", { name: "Chrs/ada.tem", exact: true })).toHaveCount(0);
});

test("Files Enter opens a tree row but activates the focused rename or menu button", async ({ page }) => {
  const characterPath = "Chrs/ada.tem";
  await installFolderPicker(page, [
    { path: "Main/example.gam", bytes: validMain },
    { path: characterPath, bytes: validCharacter },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Chrs, folder, closed", exact: true }).press("ArrowRight");
  const row = page.getByRole("treeitem", { name: /^ada\.tem, character editor/ });
  const characterTab = page.getByRole("tab", { name: characterPath, exact: true });

  await row.press("F2");
  const rename = page.getByRole("group", { name: `Rename ${characterPath}` });
  await rename.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(rename).toHaveCount(0);
  await expect(characterTab).toHaveCount(0);

  await row.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete Selected File…" }).press("Enter");
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText(`Delete ${characterPath}?`);
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(characterTab).toHaveCount(0);
  await row.press("Enter");
  await expect(characterTab).toBeVisible();
});

test("a character's name and stats are edited, left and returned to, saved and reopened by keyboard alone (#2959)", async ({ page }) => {
  const characterPath = "Chrs/ada.tem";
  await installFolderPicker(page, [
    { path: "Main/example.gam", bytes: validMain },
    { path: characterPath, bytes: validCharacter },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Chrs, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^ada\.tem, character editor/ }).press("Enter");
  const authoring = page.getByRole("region", { name: "Character authoring" });
  const name = authoring.getByLabel("Character name", { exact: true });
  const health = authoring.getByLabel("Health (HP)", { exact: true });
  const sections = page.getByRole("tablist", { name: "Character sections" });
  // The first view holds the name and stats; reach them from the section list with Tab.
  await sections.getByRole("tab", { name: "Overview" }).focus();
  await page.keyboard.press("Tab");
  await expect(name).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Keyboard Ada");
  await page.keyboard.press("Shift+Tab");
  await expect(sections.getByRole("tab", { name: "Overview" })).toBeFocused();
  // Leave for Appearance and come back; the edit and the document stay as they were.
  await page.keyboard.press("ArrowDown");
  await expect(sections.getByRole("tab", { name: "Appearance" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("group", { name: "Directional walk animations" })).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await expect(sections.getByRole("tab", { name: "Overview" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Keyboard Ada");
  // A refused number is explained at the field and the keyboard can correct it.
  await health.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("-");
  await page.keyboard.press("Tab");
  await expect(health).toHaveAttribute("aria-invalid", "true");
  await expect(health).toHaveAccessibleDescription(/Enter a number/);
  await health.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("88");
  await page.keyboard.press("Tab");
  await expect(health).not.toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("ControlOrMeta+s");
  const saved = async (): Promise<string> => {
    const bytes = await evaluateStoredRead(page, async () => {
      const root = (window as ProofWindow).__tkrTestFolder!;
      const file = await (await (await root.getDirectoryHandle("Chrs")).getFileHandle("ada.tem")).getFile();
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    });
    const character = readCharacter(new BinaryReader(Uint8Array.from(bytes), characterPath));
    if (!character.ok) throw new Error(character.error.message);
    return `${character.value.name}/${character.value.stats.hp}`;
  };
  await expect.poll(saved).toBe("Keyboard Ada/88");
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Close Tab/i }).click();
  await page.getByRole("treeitem", { name: /^ada\.tem, character editor/ }).press("Enter");
  await expect(name).toHaveValue("Keyboard Ada");
  await expect(health).toHaveValue("88");
  await expect(page.locator(".tkr-definition-header").getByRole("heading", { name: "Keyboard Ada", exact: true })).toBeVisible();
});

test("character inspector follows focused view through board and split transitions (#5191)", async ({ page }) => {
  const characterPath = "Chrs/ada.tem";
  const files = sampleProjectFiles();
  const board = files.find(({ path }) => path.toLowerCase().endsWith(".brd"));
  if (board === undefined) throw new Error("The sample project must include a board.");
  await installFolderPicker(page, [
    ...files,
    { path: characterPath, bytes: validCharacter },
    { path: "Bitmap/character-workspace.gif", bytes: characterWorkspaceGif },
    { path: "Misc/character-workspace.gif", bytes: characterWorkspaceGif },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const expand = async (path: string): Promise<void> => {
    for (const segment of path.split("/").slice(0, -1)) {
      const row = page.getByRole("treeitem", { name: new RegExp(`^${escapeRegex(segment)}, folder,`) });
      if (await row.getAttribute("aria-expanded") === "false") await row.press("ArrowRight");
    }
  };
  await expand(characterPath);
  const characterRow = page.getByRole("treeitem", { name: /^ada\.tem, character editor/ });
  await characterRow.press("Enter");
  const characterTab = page.getByRole("tab", { name: characterPath, exact: true });
  const characterInspector = page.getByRole("complementary", { name: "Character inspector", exact: true });
  await expect(characterInspector).toBeVisible();

  await expand(board.path);
  const boardName = board.path.split("/").at(-1)!;
  const boardRow = page.getByRole("treeitem", { name: new RegExp(`^${escapeRegex(boardName)}, board editor`) });
  await boardRow.press("Enter");
  const boardInspector = page.getByRole("complementary", { name: "Board inspector", exact: true });
  await expect(boardInspector).toBeVisible();
  await expect(characterInspector).toHaveCount(0);

  await characterTab.click();
  const primaryPane = page.locator(".tkr-editor-slot-primary");
  const characterSections = primaryPane.getByRole("tablist", { name: "Character sections" });
  const characterAppearance = page.getByRole("complementary", { name: "Character inspector", exact: true });
  const characterAuthoring = primaryPane.getByRole("region", { name: "Character authoring" });
  const profilePicture = characterAuthoring.getByLabel("Profile picture reference", { exact: true });
  await profilePicture.fill("character-workspace.gif");
  await profilePicture.blur();
  await expect(characterAuthoring.getByRole("img", { name: /^Profile picture/ })).toBeVisible();
  // The inspector names the file it inspects and, outside Appearance, shows the map sprite (connected-editor mockup).
  await expect(characterAppearance.locator(".tkr-character-inspector-target")).toHaveText(characterPath.split("/").at(-1)!);
  await expect(characterAppearance.getByRole("region", { name: "Map sprite", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 640, height: 900 });
  await expect(characterSections).toHaveCSS("flex-direction", "row");
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const section of ["Moves", "Equipment", "Progression", "Advanced"]) {
    await characterSections.getByRole("tab", { name: section, exact: true }).click();
    await expect(characterAppearance.getByRole("region", { name: "Map sprite", exact: true })).toBeVisible();
  }
  await characterAppearance.getByRole("button", { name: "Edit appearance" }).click();
  await expect(characterSections.getByRole("tab", { name: "Appearance", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(characterAppearance.getByRole("region", { name: "Assigned animation", exact: true })).toBeVisible();
  await expect(characterAppearance.getByRole("region", { name: "Map sprite", exact: true })).toHaveCount(0);
  const appearanceFieldset = characterAppearance.locator("fieldset").first();
  await expect(appearanceFieldset).toHaveCSS("display", "flex");
  const families = page.getByRole("group", { name: "Stance families" });
  // The new-stance form belongs to the Custom family; its draft survives a section change.
  await families.getByRole("button", { name: "Custom", exact: true }).click();
  const customNameDraft = primaryPane.getByLabel("New custom stance name", { exact: true });
  await customNameDraft.fill("Primary stance draft");
  await characterSections.getByRole("tab", { name: "Overview" }).click();
  await characterSections.getByRole("tab", { name: "Appearance" }).click();
  await expect(customNameDraft).toHaveValue("Primary stance draft");
  await families.getByRole("button", { name: "Idle", exact: true }).click();
  const idleStances = primaryPane.getByRole("listbox", { name: "Idle stances" });
  const idleSouth = idleStances.getByRole("option", { name: /^South / });
  await idleSouth.click();
  const idleAssignment = characterAppearance.getByRole("group", { name: "Directional idle animations" }).getByLabel("South animation file");
  await idleAssignment.fill("character-workspace.gif");
  await idleAssignment.blur();
  const preview = primaryPane.getByRole("group", { name: "Preview playback" });
  await expect(page.getByRole("img", { name: /frame 1 of 3/ })).toBeVisible();
  await preview.getByRole("button", { name: "Next preview frame" }).click();
  await expect(page.getByRole("img", { name: /frame 2 of 3/ })).toBeVisible();
  const polygonChoices = characterAppearance.getByRole("group", { name: "Choose a polygon to edit" });
  await polygonChoices.getByRole("button", { name: "Activation polygon", exact: true }).click();
  await characterSections.getByRole("tab", { name: "Overview" }).click();
  await characterSections.getByRole("tab", { name: "Appearance" }).click();
  await expect(idleSouth).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("img", { name: /frame 2 of 3/ })).toBeVisible();
  await expect(polygonChoices.getByRole("button", { name: "Activation polygon", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(characterAppearance.getByRole("region", { name: "Assigned animation", exact: true })).toBeVisible();
  await preview.getByRole("button", { name: "Play", exact: true }).click();
  await expect(preview.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

  await page.locator('[data-command="browser.splitView"]').click();
  const splitDocument = page.getByRole("combobox", { name: "Document in second pane", exact: true });
  const splitPane = page.locator(".tkr-editor-slot-split");
  await splitDocument.selectOption({ label: board.path });
  await splitPane.click({ position: { x: 200, y: 160 } });
  await expect(splitPane).toHaveAttribute("data-active-editor-pane", "true");
  await expect(boardInspector).toBeVisible();

  await splitDocument.selectOption({ label: characterPath });
  await splitPane.click({ position: { x: 200, y: 160 } });
  await expect(characterInspector).toBeVisible();
  await expect(boardInspector).toHaveCount(0);
  const splitSections = splitPane.getByRole("tablist", { name: "Character sections" });
  await splitSections.getByRole("tab", { name: "Appearance" }).click();
  const splitWalk = splitPane.getByRole("listbox", { name: "Walk stances" }).getByRole("option", { name: /^South / });
  await expect(splitWalk).toHaveAttribute("aria-selected", "true");
  await expect(splitPane.getByRole("group", { name: "Preview playback" }).getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await expect(characterAppearance.getByRole("group", { name: "Choose a polygon to edit" }).getByRole("button", { name: "Collision polygon", exact: true })).toHaveAttribute("aria-pressed", "true");
  await splitPane.getByRole("group", { name: "Stance families" }).getByRole("button", { name: "Custom", exact: true }).click();
  await expect(splitPane.getByLabel("New custom stance name", { exact: true })).toHaveValue("");
  await splitSections.getByRole("tab", { name: "Overview" }).click();
  const splitName = splitPane.getByRole("region", { name: "Character authoring" }).getByLabel("Character name", { exact: true });
  await splitName.fill("Split view Ada");
  await splitName.press("Tab");
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Save All/i }).click();
  const savedName = async (): Promise<string> => {
    const bytes = await readStoredBytes(page, { rootKey: "__tkrTestFolder", path: characterPath });
    if (bytes === null) throw new Error("The saved character is missing.");
    const parsed = readCharacter(new BinaryReader(Uint8Array.from(bytes), characterPath));
    if (!parsed.ok) throw new Error(parsed.error.message);
    return parsed.value.name;
  };
  await expect.poll(savedName).toBe("Split view Ada");
  await characterTab.click();
  await expect(idleSouth).toHaveAttribute("aria-selected", "true");
  await expect(preview.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(polygonChoices.getByRole("button", { name: "Activation polygon", exact: true })).toHaveAttribute("aria-pressed", "true");
  await splitDocument.selectOption({ label: board.path });

  await splitPane.click({ position: { x: 200, y: 160 } });
  await expect(boardInspector).toBeVisible();

  await characterTab.click();
  await expect(characterInspector).toBeVisible();
  await characterSections.getByRole("tab", { name: "Progression" }).click();
  await expect(characterAppearance.getByRole("region", { name: "Map sprite", exact: true })).toBeVisible();
  const levelUpProgram = page.getByRole("region", { name: "Character authoring" }).getByLabel("Level-up program", { exact: true });
  await levelUpProgram.fill("fireball.prg");
  await levelUpProgram.blur();
  const openProgram = page.getByRole("region", { name: "Character authoring" }).getByRole("button", { name: "Open level-up program", exact: true });
  await expect(openProgram).toBeEnabled();
  await openProgram.click();
  await expect(page.locator(".tkr-editor-pane:not([hidden]) .monaco-editor")).toContainText("Battle program for the Fireball special move.");
  await page.getByRole("button", { name: "Return to board", exact: true }).click();
  await expect(characterInspector).toBeVisible();
  await expect(characterSections.getByRole("tab", { name: "Progression" })).toHaveAttribute("aria-selected", "true");
  await characterSections.getByRole("tab", { name: "Appearance" }).click();
  await expect(idleSouth).toHaveAttribute("aria-selected", "true");
  await expect(preview.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await expect(polygonChoices.getByRole("button", { name: "Activation polygon", exact: true })).toHaveAttribute("aria-pressed", "true");
  await primaryPane.getByRole("group", { name: "Stance families" }).getByRole("button", { name: "Custom", exact: true }).click();
  await expect(customNameDraft).toHaveValue("Primary stance draft");
  await characterSections.getByRole("tab", { name: "Overview" }).click();
  const name = page.getByRole("region", { name: "Character authoring" }).getByLabel("Character name", { exact: true });
  await name.fill("Primary view Ada");
  await name.press("Tab");
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Save All/i }).click();
  await expect.poll(savedName).toBe("Primary view Ada");
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Close Tab/i }).click();
  await expect(characterTab).toHaveCount(0);
  await characterRow.press("Enter");
  await expect(page.getByRole("region", { name: "Character authoring" }).getByLabel("Character name", { exact: true })).toHaveValue("Primary view Ada");
  // A reopened character shows its portrait on Overview and its map sprite in the inspector.
  await expect(page.getByRole("region", { name: "Character authoring" }).getByRole("img", { name: /^Profile picture/ })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Character inspector", exact: true }).getByRole("region", { name: "Map sprite", exact: true })).toBeVisible();
});


test("move references work from the keyboard at a narrow width: names, picker, Open and Return, recovery (#5264)", async ({ page }, testInfo) => {
  const long = "a_very_long_special_move_file_name_without_any_place_to_break_the_line.spc";
  const files = sampleProjectFiles();
  const fireball = files.find((file) => file.path === "SpcMove/fireball.spc")!;
  await installFolderPicker(page, [...files, { path: `SpcMove/${long}`, bytes: fireball.bytes }]);
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Chrs, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^ada\.tem, character editor/ }).press("Enter");
  const authoring = page.getByRole("region", { name: "Character authoring" });
  const sections = page.getByRole("tablist", { name: "Character sections" });
  await sections.getByRole("tab", { name: "Moves" }).click();
  const slot = authoring.getByLabel("Special-move slot", { exact: true });
  const file = authoring.getByLabel("Special-move file", { exact: true });
  await slot.selectOption("2");
  await file.fill(long);
  await file.press("Enter"); // goes in at once; there is no Apply step

  // The whole name can be read, selected or not: it wraps inside its row and is not cut off.
  const row = authoring.getByRole("button", { name: "Select special-move slot 2", exact: true });
  for (const [other, pressed] of [["2", "true"], ["1", "false"]] as const) {
    await slot.selectOption(other);
    await expect(row).toHaveAttribute("aria-pressed", pressed);
    await expect(row).toContainText(long);
    await row.scrollIntoViewIfNeeded();
    const fits = await row.evaluate((button) => {
      const title = button.querySelector(".tkr-character-move-row-title")!;
      const range = document.createRange();
      range.selectNodeContents(title);
      const text = range.getBoundingClientRect();
      for (let box: Element | null = title; box !== null && !box.matches(".tkr-character-moves"); box = box.parentElement) {
        const edge = box.getBoundingClientRect();
        if (text.left < edge.left - 1 || text.right > edge.right + 1 || (box === button && text.bottom > edge.bottom + 1)) return false;
      }
      return text.right <= innerWidth && getComputedStyle(title).textOverflow !== "ellipsis";
    });
    expect(fits, `slot 2's name is whole while slot ${other} is selected`).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`moves-slot-${other}.png`) });
  }

  // Tab and Shift+Tab stay in the picker until it closes, and Escape goes back to the button.
  const choose = authoring.getByRole("button", { name: "Choose special-move file…", exact: true });
  await choose.press("Enter");
  const picker = page.locator(".tkr-picker-overlay");
  await expect(picker.getByRole("option", { name: "fireball.spc", exact: true })).toBeVisible();
  const inside = (): Promise<boolean> => picker.evaluate((overlay) => overlay.contains(document.activeElement));
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let press = 0; press < 12; press += 1) {
      await page.keyboard.press(key);
      expect(await inside(), `${key} ${press + 1} stays in the picker`).toBe(true);
    }
  }
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(choose).toBeFocused();

  // Open follows the file the character holds, and says so while another is typed. Return comes back to Open.
  await file.fill("heal.spc");
  await expect(authoring.getByText("Opens the current file: fireball.spc", { exact: true })).toBeVisible();
  await file.fill("fireball.spc");
  const open = authoring.getByRole("button", { name: "Open special-move file", exact: true });
  await open.press("Enter");
  await expect(page.locator(".tkr-battle-data-editor:visible")).toBeVisible();
  await expect(page.getByRole("tab", { name: /fireball\.spc/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Return to board", exact: true }).press("Enter");
  await expect(open).toBeFocused();
  await expect(file).toHaveValue("fireball.spc");

  // Two links followed from one character: each Return goes back to the control its own link was opened with (#5302).
  const moveTab = page.getByRole("tab", { name: /fireball\.spc/ });
  const activePane = page.locator('[data-active-editor-pane="true"]');
  const back = page.getByRole("button", { name: "Return to board", exact: true });
  await sections.getByRole("tab", { name: "Progression" }).click();
  const program = authoring.getByLabel("Level-up program", { exact: true });
  await program.fill("fireball.prg");
  await program.blur();
  const openProgram = authoring.getByRole("button", { name: "Open level-up program", exact: true });
  await expect(openProgram).toBeEnabled();
  await sections.getByRole("tab", { name: "Moves" }).click();
  await open.press("Enter");
  await expect(moveTab).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: /ada\.tem/ }).click();
  await sections.getByRole("tab", { name: "Progression" }).click();
  await openProgram.press("Enter");
  await expect(page.locator(".tkr-editor-pane:not([hidden]) .monaco-editor")).toBeVisible();
  await back.press("Enter");
  await expect(openProgram).toBeFocused();
  await sections.getByRole("tab", { name: "Moves" }).click();
  await back.press("Enter");
  await expect(open).toBeFocused();

  // Opened from the application menu, whose button is no place in the character, Return goes to the pane.
  await open.focus();
  await page.getByRole("button", { name: /Application menu$/ }).press("Enter");
  await page.getByRole("menuitem", { name: "Go", exact: true }).hover();
  await page.getByRole("menuitem", { name: /^Open Special-Move File/ }).click();
  await expect(moveTab).toHaveAttribute("aria-selected", "true");
  await back.press("Enter");
  await expect(page.getByRole("tab", { name: /ada\.tem/ })).toHaveAttribute("aria-selected", "true");
  await expect(activePane).toBeFocused();

  // An invalid value in another slot and section stops the save; one button leads to the field.
  await authoring.getByLabel("Minimum level", { exact: true }).fill("1.5");
  await slot.selectOption("2");
  await sections.getByRole("tab", { name: "Overview" }).click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("tab", { name: /ada\.tem, unsaved changes/ })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("move-problem.png") });
  await authoring.getByRole("button", { name: "Fix move slot 1", exact: true }).press("Enter");
  await expect(sections.getByRole("tab", { name: "Moves" })).toHaveAttribute("aria-selected", "true");
  await expect(slot).toHaveValue("1");
  const level = authoring.getByLabel("Minimum level", { exact: true });
  await expect(level).toBeFocused();
  await expect(level).toBeInViewport({ ratio: 1 });
  await level.fill("3");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("tab", { name: /ada\.tem$/ })).toBeVisible();
});

test("moves and equipment are edited beside their summaries, undone, and saved with sparse slot identity (#2965)", async ({ page }) => {
  const characterPath = "Chrs/ada.tem";
  await installFolderPicker(page, [
    { path: "Main/example.gam", bytes: validMain },
    { path: characterPath, bytes: validCharacter },
    { path: "SpcMove/fireball.spc", bytes: [1] },
    { path: "SpcMove/flare.spc", bytes: [1] },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Chrs, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^ada\.tem, character editor/ }).press("Enter");
  const authoring = page.getByRole("region", { name: "Character authoring" });
  const sections = page.getByRole("tablist", { name: "Character sections" });

  // Moves: the one stored move is a row, the empty slot 2 adds a second, and both keep their stored numbers.
  await sections.getByRole("tab", { name: "Moves" }).click();
  const moveList = authoring.getByRole("group", { name: "Configured special moves" });
  await expect(moveList.getByRole("button", { name: "Select special-move slot 1" })).toHaveAttribute("aria-pressed", "true");
  await expect(moveList).toContainText("Slot 1: fireball.spc");
  await expect(authoring.getByRole("status", { name: "Special-move unlock summary" })).toContainText("Any one unlocks");
  await expect(authoring.getByRole("status", { name: "Special-move reference status" })).toContainText("Found: SpcMove/fireball.spc");
  await authoring.getByLabel("Special-move slot", { exact: true }).selectOption("2");
  await authoring.getByLabel("Special-move file", { exact: true }).fill("SpcMove/flare.spc");
  await authoring.getByLabel("Minimum experience", { exact: true }).fill("500");
  await authoring.getByLabel("Minimum experience", { exact: true }).press("Enter");
  await expect(moveList).toContainText("Slot 2: flare.spc");
  await expect(authoring.getByRole("status", { name: "Special-move unlock summary" })).toContainText("experience at least 500");

  // Equipment: stored positions group separately from accessory names, and the summary follows each edit.
  await sections.getByRole("tab", { name: "Equipment" }).click();
  const equipment = authoring.locator(".tkr-character-equipment");
  await expect(equipment.getByRole("status", { name: "Equipment summary" })).toHaveText(
    "Wearable body slots: Head, Neck, Left hand, Right hand, Body, Legs. Named accessory positions: Accessory 1 (Ring).",
  );
  await authoring.getByLabel("Legs body slot used", { exact: true }).uncheck();
  await authoring.getByLabel("Accessory 2 slot name", { exact: true }).fill("Charm");
  await authoring.getByLabel("Accessory 2 slot name", { exact: true }).press("Tab");
  await expect(equipment.getByRole("status", { name: "Equipment summary" })).toHaveText(
    "Wearable body slots: Head, Neck, Left hand, Right hand, Body. Named accessory positions: Accessory 1 (Ring), Accessory 2 (Charm).",
  );

  // One Undo reverses the accessory name, not the unrelated body-slot edit.
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Undo(?:\b|$)/ }).click();
  await expect(equipment.getByRole("status", { name: "Equipment summary" })).toHaveText(
    "Wearable body slots: Head, Neck, Left hand, Right hand, Body. Named accessory positions: Accessory 1 (Ring).",
  );
  await authoring.getByLabel("Accessory 2 slot name", { exact: true }).fill("Charm");
  await authoring.getByLabel("Accessory 2 slot name", { exact: true }).press("Tab");

  await page.getByRole("button", { name: "Save", exact: true }).click();
  const saved = async (): Promise<string> => {
    const bytes = await evaluateStoredRead(page, async () => {
      const root = (window as ProofWindow).__tkrTestFolder!;
      const file = await (await (await root.getDirectoryHandle("Chrs")).getFileHandle("ada.tem")).getFile();
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    });
    const parsed = readCharacter(new BinaryReader(Uint8Array.from(bytes), characterPath));
    if (!parsed.ok) throw new Error(parsed.error.message);
    const character = parsed.value;
    return JSON.stringify({
      name: character.name,
      first: character.specialMoves[1],
      second: character.specialMoves[2],
      legs: character.bodySlots[6],
      accessories: character.accessorySlots.slice(1, 3),
    });
  };
  await expect.poll(saved).toBe(JSON.stringify({
    name: "Ada",
    first: { file: "fireball.spc", minExp: 0, minLevel: 1, condVar: "", condValue: "" },
    second: { file: "SpcMove/flare.spc", minExp: 500, minLevel: 0, condVar: "", condValue: "" },
    legs: 0,
    accessories: ["Ring", "Charm"],
  }));

  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: /Close Tab/i }).click();
  await page.getByRole("treeitem", { name: /^ada\.tem, character editor/ }).press("Enter");
  await sections.getByRole("tab", { name: "Moves" }).click();
  await expect(moveList).toContainText("Slot 2: flare.spc");
  await expect(moveList).toContainText("Slot 1: fireball.spc");
  await sections.getByRole("tab", { name: "Equipment" }).click();
  await expect(authoring.locator(".tkr-character-equipment").getByRole("status", { name: "Equipment summary" })).toHaveText(
    "Wearable body slots: Head, Neck, Left hand, Right hand, Body. Named accessory positions: Accessory 1 (Ring), Accessory 2 (Charm).",
  );
});

test("browser workbench opens, edits, saves, and reopens character and item sprite documents", async ({ page }, testInfo) => {
  const characterPath = "Chrs/ada.tem";
  const itemPath = "Item/chest.itm";
  await installFolderPicker(page, [
    { path: "Main/example.gam", bytes: validMain },
    { path: characterPath, bytes: validCharacter },
    { path: itemPath, bytes: validItem },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();

  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Chrs, folder, closed", exact: true }).press("ArrowRight");
  const character = page.getByRole("treeitem", { name: /ada\.tem, character editor/ });
  await character.dblclick();
  await expect(page.getByRole("tab", { name: characterPath, exact: true })).toBeVisible();
  // #2959 / 29.1: a character opens on its name and starting stats; the stances wait in Appearance.
  const authoring = page.getByRole("region", { name: "Character authoring" });
  const sections = page.getByRole("tablist", { name: "Character sections" });
  await expect(sections.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await expect(authoring.getByLabel("Character name", { exact: true })).toBeVisible();
  await expect(authoring.getByLabel("Health (HP)", { exact: true })).toBeVisible();
  await expect(page.getByRole("group", { name: "Directional walk animations" })).toBeHidden();
  await authoring.getByLabel("Character name", { exact: true }).fill("Ada");
  await authoring.getByLabel("Health (HP)", { exact: true }).fill("123");
  await sections.getByRole("tab", { name: "Appearance" }).click();
  const characterAnimation = page.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file");
  await characterAnimation.fill("Misc/ada_walk_s.anm");
  await sections.getByRole("tab", { name: "Advanced" }).click();
  await authoring.getByLabel("Experience variable").fill("ada_exp!");
  const progressionTab = sections.getByRole("tab", { name: "Progression" });
  await progressionTab.focus();
  await page.keyboard.press("Enter");
  await expect(progressionTab).toHaveAttribute("aria-selected", "true");
  await authoring.getByLabel("Maximum level (0 disables progression)").fill("42");
  await authoring.getByLabel("Maximum level (0 disables progression)").blur();
  await expectUnsaved(page);
  // 29.5 / #2966: the section previews the configured growth as a chart and an equivalent table.
  const preview = authoring.getByRole("table", { name: "Level progression preview table" });
  await expect(preview).toBeVisible();
  await expect(preview.locator("tbody tr")).toHaveCount(10);
  await expect(preview.locator("tbody tr").first()).toContainText("1");
  await expect(preview.locator("tbody tr").first()).toContainText("50");
  await expect(authoring.getByRole("img", { name: /Chart of the total experience needed/ })).toBeVisible();
  const previewRegion = authoring.getByRole("region", { name: "Level progression preview" });
  await previewRegion.scrollIntoViewIfNeeded();
  await previewRegion.screenshot({ path: testInfo.outputPath("character-progression-preview.png") });
  // Maximum level 0 disables advancement; the preview says so instead of drawing a chart.
  await authoring.getByLabel("Maximum level (0 disables progression)").fill("0");
  await authoring.getByLabel("Maximum level (0 disables progression)").blur();
  await expect(authoring.getByText("Level advancement is disabled")).toBeVisible();
  await expect(preview).toHaveCount(0);
  await authoring.getByLabel("Maximum level (0 disables progression)").fill("42");
  await authoring.getByLabel("Maximum level (0 disables progression)").blur();
  await expect(preview).toBeVisible();
  // #2609: the character editor opens its linked .prg and .spc files through the host's visit contract.
  await expect(authoring.getByLabel("Linked authoring availability")).toHaveCount(0);
  await expect(authoring.getByRole("button", { name: "Open level-up program", exact: true })).toHaveCount(1);
  await sections.getByRole("tab", { name: "Moves" }).click();
  await expect(authoring.getByRole("button", { name: "Open special-move file", exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Save All/i }).click();
  await expect(page.locator("#host-status")).toContainText("Saved 1 file.");
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Close Tab/i }).click();
  await character.dblclick();
  await expect(sections.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
  await expect(authoring.getByLabel("Character name", { exact: true })).toHaveValue("Ada");
  await expect(authoring.getByLabel("Health (HP)", { exact: true })).toHaveValue("123");
  await expect(page.locator(".tkr-definition-header").getByRole("heading", { name: "Ada", exact: true })).toBeVisible();
  await sections.getByRole("tab", { name: "Appearance" }).click();
  await expect(page.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file")).toHaveValue("Misc/ada_walk_s.anm");
  await sections.getByRole("tab", { name: "Advanced" }).click();
  await expect(authoring.getByLabel("Experience variable")).toHaveValue("ada_exp!");
  await sections.getByRole("tab", { name: "Progression" }).click();
  await expect(authoring.getByLabel("Maximum level (0 disables progression)")).toHaveValue("42");
  await expect(authoring.getByRole("table", { name: "Level progression preview table" })).toBeVisible();

  await page.getByRole("treeitem", { name: "Item, folder, closed", exact: true }).press("ArrowRight");
  const item = page.getByRole("treeitem", { name: /chest\.itm, item editor/ });
  await item.dblclick();
  await expect(page.getByRole("tab", { name: itemPath, exact: true })).toBeVisible();
  const itemAnimation = page.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file");
  await itemAnimation.fill("Misc/chest_walk_s.anm");
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Save All/i }).click();
  await expect(page.locator("#host-status")).toContainText("Saved 1 file.");
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Close Tab/i }).click();
  await item.dblclick();
  await expect(page.getByRole("group", { name: "Directional walk animations" }).getByLabel("South animation file")).toHaveValue("Misc/chest_walk_s.anm");
});

test("a native scene keeps an in-panel retry when its initial terrain inventory is invalid", async ({ page }) => {
  const scenePath = "Boards/roles-proof.tkrscn";
  const recipePath = "Tiles/roles.tkrtst";
  const scene = `contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: 2, height: 2}
floors: [{id: ground}]
terrainRegions:
  - id: water
    floor: ground
    terrain: {tileset: Tiles/roles.tkrtst, terrain: shore}
    coverage: {shape: tile-grid, spans: [[0, 0, 1]]}
start: {x: 16, y: 16, floor: ground}
`;
  const recipe = `contract: tileset
version: 1.0.0-pre.2
name: Roles
expects: {projection: 2d, cellSize: [32, 32]}
tiles: [{tile: Tiles/roles-water.tkrtle}]
terrains:
  - id: shore
    name: Shore
    resolver: {provider: builtin, id: neighbour-match, version: 1.0.0}
    neighbours: cardinal-4
    coverage: partial
    sync: independent
    rules: [{id: east, when: {e: same}, use: {tile: Tiles/roles-water.tkrtle}}]
outputBinding: {target: Tiles/roles.tst, detail: 1, slots: [{slot: 1, tile: Tiles/roles-water.tkrtle}]}
`;
  await installFolderPicker(page, [
    { path: "Main/example.gam", bytes: validMain },
    { path: recipePath, bytes: Array.from(new TextEncoder().encode("not a tileset\\n")) },
    { path: scenePath, bytes: Array.from(new TextEncoder().encode(scene)) },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Boards, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /roles-proof\.tkrscn/ }).dblclick();
  const retry = page.getByRole("button", { name: "Retry loading terrain assets", exact: true });
  await expect(retry).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Terrain asset inventory failed" })).toBeVisible();

  await page.evaluate(async ({ path, bytes }) => {
    const write = (window as ProofWindow).__tkrWriteTestFile;
    if (write === undefined) throw new Error("The test folder cannot replace its invalid tileset.");
    await write(path, bytes);
  }, { path: recipePath, bytes: Array.from(new TextEncoder().encode(recipe)) });
  await retry.click();
  await expect(retry).toBeHidden();
  await expect(page.getByRole("combobox", { name: "Tileset", exact: true })).toHaveValue(recipePath);
  await expect(page.getByRole("combobox", { name: "Terrain", exact: true })).toHaveValue("shore");
  await expect(page.getByRole("region", { name: "Native terrain roles" })).toContainText("Native terrain rules: Shore");
});

test("a newer browser open wins over a slow folder document read", async ({ page }) => {
  await installFolderPicker(page, [{ path: "Only.gam", bytes: validMain }], true, false, true);
  await page.goto("/tools/browser/editor-web/index.html");
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await page.waitForFunction(() => (window as ProofWindow).__tkrSlowReadStarted === true);
  try {
    await page.getByLabel("Open .gam session copy").setInputFiles("docs/spec/examples/versions/main/main_minor4.gam");
    await expect(page.getByLabel("Game title")).toBeVisible();
    await expect(page.locator("#host-status")).toContainText("main_minor4.gam");
    await expect(page.getByRole("region", { name: "Editor workbench" })).toHaveCount(1);
  } finally {
    await page.evaluate(() => (window as ProofWindow).__tkrReleaseSlowRead?.());
  }
  await expect(page.locator("#settings > section")).toHaveCount(1);
  await expect(page.locator("#host-status")).toContainText("main_minor4.gam");
});

test("selected game opening reports pending work, blocks competing opens, and recovers after a native read failure", async ({ page }) => {
  await installFolderPicker(page, [
    { path: "First.gam", bytes: validMain },
    { path: "Other.gam", bytes: validMain },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  const game = page.locator("#project-game");
  const open = page.getByRole("button", { name: "Open selected game", exact: true });
  await expect(open).toBeVisible();
  await game.selectOption("First.gam");

  // Hold the real native read, then remove the owned fixture entry so that the
  // eventual read fails natively rather than returning an invented error.
  await page.evaluate(() => {
    const original = FileSystemFileHandle.prototype.getFile;
    let held = false;
    const gate = new Promise<void>((release) => { (window as ProofWindow).__tkrReleaseSlowRead = release; });
    FileSystemFileHandle.prototype.getFile = async function () {
      if (!held && this.name === "First.gam") {
        held = true;
        (window as ProofWindow).__tkrSlowReadStarted = true;
        await gate;
        FileSystemFileHandle.prototype.getFile = original;
      }
      return original.call(this);
    };
  });
  await open.click();
  await page.waitForFunction(() => (window as ProofWindow).__tkrSlowReadStarted === true);
  try {
    await expect(page.locator("#host-status")).toContainText("Opening First.gam");
    for (const selector of ["#open-project", "#new-project", "#open-session", "#recent-project", "#reopen-project", "#project-game", "#open-selected-game"]) {
      await expect(page.locator(selector)).toBeDisabled();
    }
    await expect(game).toHaveValue("First.gam");
    await page.evaluate(async () => {
      const root = (window as ProofWindow).__tkrTestFolder;
      if (!root) throw new Error("The owned browser folder is missing.");
      await root.removeEntry("First.gam");
    });
  } finally {
    await page.evaluate(() => (window as ProofWindow).__tkrReleaseSlowRead?.());
  }
  await expect(open).toBeEnabled();
  await expect(game).toHaveValue("First.gam");
  await expect(page.locator("#host-status")).not.toContainText("Opening");
  await expect(page.locator("#host-status")).toContainText(/First\.gam|not found|could not be found/i);
  await expect(page.getByLabel("Game title")).toHaveCount(0);

  await page.evaluate(async (bytes) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const writable = await (await root.getFileHandle("First.gam", { create: true })).createWritable();
    await writable.write(new Uint8Array(bytes));
    await writable.close();
  }, validMain);
  await open.click();
  await expect(page.getByLabel("Game title")).toHaveValue("Example Game");
  await expect(page.locator("#host-status")).toContainText("First.gam");
  await expect(page.getByRole("button", { name: "Open project folder" })).toBeEnabled();
  const disk = await evaluateStoredRead(page, async () => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const file = await (await root.getFileHandle("First.gam")).getFile();
    return [...new Uint8Array(await file.arrayBuffer())];
  });
  expect(disk).toEqual(validMain);
});

test("browser workbench opens registered assets and packages a project through the reviewed UI", async ({ page }, testInfo) => {
  await installFolderPicker(page, sampleProjectFiles());
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();

  await page.getByRole("button", { name: "Files", exact: true }).click();
  const boards = page.getByRole("treeitem", { name: "Boards, folder, closed", exact: true });
  await boards.press("ArrowRight");
  const board = page.getByRole("treeitem", { name: "village.brd, board editor", exact: true });
  await board.dblclick();
  await expect(page.getByRole("tab", { name: "Boards/village.brd", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Package Game…" }).click();
  const packagePanel = page.getByRole("group", { name: "Package game" });
  await page.getByLabel("Release version").fill("1.0.0");
  const exclusions = packagePanel.getByText("Package exclusions", { exact: true });
  const exclusionText = packagePanel.getByText("Other main files", { exact: true });
  for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: testInfo.outputPath(`package-${width}.png`) });
  }
  await expect(exclusionText).toBeHidden();
  await exclusions.press("Enter");
  await expect(exclusionText).toBeVisible();
  await packagePanel.getByRole("button", { name: "Prepare package", exact: true }).press("Enter");
  await expect(packagePanel.getByRole("status")).toContainText("Ready to review");
  await packagePanel.getByRole("button", { name: "Close", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
  await page.getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Package Game…" }).click();
  await expect(page.getByLabel("Release version")).toHaveValue("1.0.0");
  await page.getByRole("button", { name: "Prepare package", exact: true }).click();
  const packageStatus = page.locator(".tkr-files-package-status");
  await expect(packageStatus).toContainText("Ready to review");
  await page.getByText("File inventory", { exact: true }).click();
  const inventory = page.locator(".tkr-files-package-result");
  await expect(inventory).toContainText("Main/example.gam");
  await expect(inventory).toContainText("Chrs/ada.tem");
  await expect(page.getByRole("button", { name: "Save package and descriptor…" })).toHaveCount(0);
  const packageName = "Example-Game.tpk";
  await expect(page.getByRole("button", { name: `Download ${packageName}`, exact: true })).toBeDisabled();
  await page.getByLabel("Files reviewed").check();
  const archiveDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: `Download ${packageName}`, exact: true }).click();
  const archiveDownload = await archiveDownloadPromise;
  const archiveBytes = readFileSync(await archiveDownload.path());
  const descriptorDownloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: `Download ${packageName}.json`, exact: true }).click();
  const descriptorDownload = await descriptorDownloadPromise;
  const descriptor = JSON.parse(readFileSync(await descriptorDownload.path(), "utf8")) as {
    file: string; size: number; sha256: string; title: string; version: string;
  };
  expect(archiveDownload.suggestedFilename()).toBe(packageName);
  expect(descriptorDownload.suggestedFilename()).toBe(`${packageName}.json`);
  expect(descriptor).toMatchObject({
    file: packageName,
    size: archiveBytes.byteLength,
    sha256: createHash("sha256").update(archiveBytes).digest("hex"),
    title: "Example Game",
    version: "1.0.0",
  });
  // Export is a normal download: the page never writes the package or descriptor into the project folder.
  const outputWasCreated = await page.evaluate(async () => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The browser folder test handle is missing.");
    for (const name of ["Example-Game.tpk", "Example-Game.tpk.json"]) {
      try {
        await root.getFileHandle(name);
        return true;
      } catch {
        // A missing file is the required result: nothing is written into the project.
      }
    }
    return false;
  });
  expect(outputWasCreated).toBe(false);
});

test("New Project explains why the BASIC DEMO is unavailable", async ({ page }) => {
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "New project…" }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await expect(wizard.getByLabel("BASIC DEMO! adventure")).toBeDisabled();
  await wizard.locator('summary[aria-describedby$="-starter-basic-demo-label"]').click();
  await expect(wizard).toContainText("Hero and Mum source terms are verified");
});

test("run setup and packaging recover from Cancel and unsaved work (#5272)", async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await installFolderPicker(page, sampleProjectFiles());
  await page.addInitScript(() => {
    // Hold the write of the setup file until the test releases it.
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    Reflect.set(window, "__releaseSetup", () => release());
    const create = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      if (this.name.includes("launch.json")) { Reflect.set(window, "__setupHeld", true); await held; }
      return create.call(this, options);
    };
  });
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  const title = page.getByLabel("Game title");
  await expect(title).toBeVisible({ timeout: 20_000 });
  const capture = async (name: string): Promise<void> => {
    for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
      await page.setViewportSize({ width, height });
      await page.screenshot({ path: testInfo.outputPath(`${name}-${width}.png`) });
    }
  };

  // Escape returns focus to the button that opened the form.
  const edit = page.getByRole("button", { name: "New run setup", exact: true });
  const form = page.getByRole("dialog", { name: "New run setup" });
  await edit.press("Enter");
  await form.getByRole("tab", { name: "Test board" }).click();
  await expect(form.getByText("Starts fresh", { exact: true })).toBeVisible();
  await expect(form.getByText("Choose party members", { exact: true })).toBeVisible();
  await capture("demo-run");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
  await expect(edit).toBeFocused();

  // A save that finishes after Cancel shows up in the list.
  const picker = page.getByRole("combobox", { name: "Run setup" });
  await edit.press("Enter");
  await form.getByRole("textbox", { name: "Setup name" }).fill("Late");
  await form.getByRole("button", { name: "Save Run Setup", exact: true }).press("Enter");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__setupHeld"))).toBe(true);
  await form.getByRole("button", { name: "Cancel", exact: true }).press("Enter");
  await expect(form).toHaveCount(0);
  await expect(picker.getByRole("option", { name: "Late", exact: true })).toHaveCount(0);
  await page.evaluate(() => { (Reflect.get(window, "__releaseSetup") as () => void)(); });
  await expect(picker.getByRole("option", { name: "Late", exact: true })).toHaveCount(1);

  // Packaging refuses unsaved work, names the document, saves nothing itself, and works after a save.
  const open = async (): Promise<void> => {
    await page.getByRole("button", { name: "Reawakened Editor Application menu", exact: true }).click();
    await page.getByRole("menuitem", { name: "File", exact: true }).click();
    await page.getByRole("menuitem", { name: "Package Game…" }).click();
  };
  await title.fill("Brookvale Two");
  await title.press("Tab");
  await open();
  const panel = page.getByRole("group", { name: "Package game" });
  await expect(panel.getByText("Exported as downloads", { exact: true })).toBeVisible();
  await panel.getByLabel("Release version").fill("1.0.0");
  await panel.getByRole("button", { name: "Prepare package", exact: true }).press("Enter");
  await expect(panel.getByRole("status")).toContainText(/\.gam/);
  await expect(panel.getByRole("status")).toContainText(/save/i);
  await expect(panel.locator(".tkr-files-package-result")).toHaveCount(0);
  await capture("demo-refused");
  await panel.getByRole("button", { name: "Close", exact: true }).press("Enter");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("tab", { name: /\.gam/ })).not.toContainText("•");
  await open();
  await panel.getByRole("button", { name: "Prepare package", exact: true }).press("Enter");
  await expect(panel.getByRole("status")).toHaveText("Ready to review", { timeout: 20_000 });
  await capture("demo-package");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();

  // The longer explanation is one command away.
  await page.keyboard.press("ControlOrMeta+Shift+P");
  await page.getByLabel("Search commands and files").fill(">Testing and packaging");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Testing and packaging your game" })).toBeVisible();
  await capture("demo-help");
});

test("creator Help works before opening a project and from each workbench topic offline", async ({ page, context }) => {
  await page.goto("/tools/browser/editor-web/index.html");
  await page.locator("#welcome-help summary").press("Enter");
  const create = page.getByRole("button", { name: "Create a project", exact: true });
  await create.press("Enter");
  const intro = page.getByRole("dialog", { name: "Create a project" });
  await expect(intro).toContainText("Starter contents");
  await intro.press("Escape");
  await expect(create).toBeFocused();

  await page.locator("#open-session").setInputFiles("docs/spec/examples/game/Main/example.gam");
  await expect(page.getByLabel("Game title")).toBeVisible();
  await context.setOffline(true);
  const menu = page.getByRole("button", { name: "Application menu" });
  for (const [topic, instruction] of [
    ["Create a project", "Create project"],
    ["Paint a board", "Choose brush"],
    ["Characters and townspeople", "Character name"],
    ["Make and use an item", "Menu HP change"],
    ["Events and dialogue", "Add Show message"],
    ["Visible enemy battles", "Activation program"],
    ["Saving and external file changes", "Save All"],
    ["Play your saved changes", "Run once"],
    ["Export and check a game", "Prepare package"],
  ] as const) {
    await menu.click();
    await page.getByRole("menuitem", { name: "Help", exact: true }).click();
    await page.getByRole("menuitem", { name: topic, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: topic, exact: true });
    await expect(dialog.getByRole("article")).toContainText(instruction);
    await dialog.getByRole("button", { name: "Close help" }).press("Enter");
    await expect(menu).toBeFocused();
  }
});

test("browser folder handle and identity survive reload and re-selection", async ({ page }) => {
  await installFolderPicker(page, [{ path: "Games/Only.gam", bytes: validMain }]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  const title = page.getByLabel("Game title");
  await expect(title).toBeVisible();
  await expect(page.locator("#host-status")).toContainText("Games/Only.gam");
  const identity = await page.locator("#recent-project").inputValue();
  expect(identity.length).toBeGreaterThan(0);
  await title.fill("Stable browser project");
  await page.getByLabel("Game title").press("Tab"); // leaving the field commits it (no Apply step)
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expectSaved(page);
  await page.reload();
  await waitForFolderPicker(page);
  await expect(page.getByLabel("Recent project")).toBeVisible();
  await page.getByRole("button", { name: "Reopen project" }).click();
  await expect(page.getByLabel("Game title")).toHaveValue("Stable browser project");
  await expect(page.locator("#host-status")).toContainText("Games/Only.gam");
  await expect(page.locator("#recent-project")).toHaveValue(identity);
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Open Project Folder/i }).click();
  await expect(page.getByLabel("Game title")).toHaveValue("Stable browser project");
  await expect(page.locator("#recent-project")).toHaveValue(identity);
});

test("browser Save As replaces its sole source tab, then reopening the source reads its original bytes", async ({ page }) => {
  await installFolderPicker(page, sampleProjectFiles());
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  const title = page.getByRole("textbox", { name: "Game title", exact: true });
  await expect(title).toBeVisible();
  await expect(title).toHaveValue("Example Game");
  await expect(page.getByRole("tab", { name: "Main/example.gam", exact: true })).toBeVisible();
  await title.fill("Saved as a copy");
  await page.getByLabel("Game title").press("Tab"); // leaving the field commits it (no Apply step)
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Save As/i }).click();
  const saveDialog = page.getByRole("dialog", { name: "Save Main/example.gam as" });
  await saveDialog.getByLabel("Save Main/example.gam as").fill("Main/copy.gam");
  await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#host-status")).toContainText("Main/copy.gam (saved as a copy of Main/example.gam)");
  await expect(page.getByRole("tab", { name: "Main/copy.gam", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Main/example.gam", exact: true })).toHaveCount(0);
  await expect(title).toHaveValue("Saved as a copy");

  await page.getByRole("button", { name: "Files", exact: true }).click();
  const main = page.getByRole("treeitem", { name: "Main, folder, closed", exact: true });
  await main.press("ArrowRight");
  await page.getByRole("treeitem").filter({ hasText: "example.gam" }).dblclick();
  await expect(page.getByRole("tab", { name: "Main/example.gam", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Main/copy.gam", exact: true })).toBeVisible();
  await expect(title).toHaveValue("Example Game");
});

test("browser Save As opens its copy when an unrelated game cannot be read", async ({ page }) => {
  await installFolderPicker(page, sampleProjectFiles());
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByRole("tab", { name: "Main/example.gam", exact: true })).toBeVisible();
  await page.evaluate(async (bytes) => {
    await (window as ProofWindow).__tkrWriteTestFile!("Main/Other.gam", bytes);
  }, validMain);
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Save As/i }).click();
  const dialog = page.getByRole("dialog", { name: "Save Main/example.gam as" });
  await dialog.getByLabel("Save Main/example.gam as").fill("Main/copy.gam");
  await page.evaluate(() => (window as ProofWindow).__tkrDenyFileRead!("Other.gam"));
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator("#host-status")).toContainText("Main/copy.gam (saved as a copy of Main/example.gam)");
  await expect(page.getByRole("tab", { name: "Main/copy.gam", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Main/example.gam", exact: true })).toHaveCount(0);
  const bytes = await evaluateStoredRead(page, async () => {
    const root = (window as ProofWindow).__tkrTestFolder!;
    const main = await root.getDirectoryHandle("Main");
    return Array.from(new Uint8Array(await (await (await main.getFileHandle("copy.gam")).getFile()).arrayBuffer()));
  });
  expect(bytes).toEqual(validMain);
});

test("browser folder open requires explicit selection when multiple nested games are found", async ({ page }) => {
  await installFolderPicker(page, [
    { path: "Games/First.gam", bytes: validMain },
    { path: "Nested/Second.gam", bytes: validMain },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  const selector = page.getByLabel("Game in project");
  await expect(selector).toBeVisible();
  await expect(selector.locator("option")).toHaveCount(2);
  await selector.selectOption("Nested/Second.gam");
  await page.getByRole("button", { name: "Open selected game" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await expect(page.locator("#host-status")).toContainText("Nested/Second.gam");
});

test("a project folder opens from the keyboard and carries no browser storage warning (#5253)", async ({ page }) => {
  await installFolderPicker(page, [
    { path: "Games/First.gam", bytes: validMain },
    { path: "Nested/Second.gam", bytes: validMain },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  const warning = page.locator("#browser-storage-warning");
  const open = page.getByRole("button", { name: "Open project folder" });
  for (let step = 0; step < 20 && !await open.evaluate((element) => element === document.activeElement); step += 1) await page.keyboard.press("Tab");
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  const selector = page.getByLabel("Game in project");
  await expect(selector).toBeVisible();
  // Tab reaches the choice and its button from where the folder was opened; no pointer is needed.
  for (let step = 0; step < 6 && !await selector.evaluate((element) => element === document.activeElement); step += 1) await page.keyboard.press("Tab");
  await expect(selector).toBeFocused();
  // Typing the name chooses it on every system; the arrow keys open the native list on macOS.
  await page.keyboard.type("Nested");
  await expect(selector).toHaveValue("Nested/Second.gam");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Open selected game" })).toBeFocused();
  await page.keyboard.press("Enter");
  const title = page.getByLabel("Game title");
  await expect(title).toBeVisible();
  await expect(page.locator("#host-status")).toContainText("Nested/Second.gam");
  // The files are on the creator's disk, so nothing here may be cleared by the browser.
  await expect(warning).toBeHidden();
  for (let step = 0; step < 60 && !await title.evaluate((element) => element === document.activeElement); step += 1) await page.keyboard.press("Tab");
  await expect(title).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Folder title");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(async () => {
    const stored = await readStoredBytes(page, { rootKey: "__tkrTestFolder", path: "Nested/Second.gam" }, { missingAttempts: 10 });
    const parsed = stored === null ? null : readMainFile(new BinaryReader(stored));
    return parsed?.ok === true ? parsed.value.gameTitle : null;
  }).toBe("Folder title");
  await expect(warning).toBeHidden();
});

test("opening another session replaces only the old view and a failed open preserves the current view", async ({ page }) => {
  await page.goto("/tools/browser/editor-web/index.html");
  const fileInput = page.locator("#open-session");
  await fileInput.setInputFiles("docs/spec/examples/game/Main/example.gam");
  const title = page.getByLabel("Game title");
  await expect(title).toBeVisible();
  await title.fill("Unsaved title from prior view");
  await expect(title).toHaveValue("Unsaved title from prior view");

  await fileInput.setInputFiles("docs/spec/examples/versions/main/main_minor4.gam");
  const confirmation = page.getByRole("dialog");
  await expect(confirmation).toContainText("Save the changes to example.gam before closing it?");
  await confirmation.getByRole("button", { name: "Don't Save", exact: true }).click();
  await expect(page.locator("#host-status")).toContainText("main_minor4.gam as a session copy; changes stay in memory");
  await expect(page.getByRole("tab", { name: "example.gam", exact: true })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "main_minor4.gam", exact: true })).toBeVisible();
  await expect(title).toHaveCount(1);
  await expect(title).toBeVisible();
  await expect(title).not.toHaveValue("Unsaved title from prior view");
  const currentTitle = await title.inputValue();

  await fileInput.setInputFiles({ name: "broken.gam", mimeType: "application/octet-stream", buffer: Buffer.from([1, 2, 3]) });
  await expect(page.locator("#host-status")).toHaveText(/^(?!Opening\b).*broken\.gam/);
  await expect(page.getByRole("tab", { name: "main_minor4.gam", exact: true })).toBeVisible();
  await expect(title).toBeVisible();
  await expect(title).toHaveValue(currentTitle);
});

test("overlapping slow folder and newer session opens keep only the latest project visible", async ({ page }) => {
  await installFolderPicker(page, [{ path: "Only.gam", bytes: validMain }], true, false, true);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await page.waitForFunction(() => (window as ProofWindow).__tkrSlowReadStarted === true);
  await page.getByLabel("Open .gam session copy").setInputFiles("docs/spec/examples/versions/main/main_minor4.gam");
  await expect(page.getByLabel("Game title")).toBeVisible();
  await expect(page.locator("#host-status")).toContainText("main_minor4.gam");
  await expect(page.getByRole("tab", { name: "main_minor4.gam", exact: true })).toBeVisible();
  await expect(page.getByRole("tab", { name: "Only.gam", exact: true })).toHaveCount(0);
});

test("a cancelled close during project switch keeps the dirty project and cleans the hidden candidate", async ({ page }) => {
  await installFolderPicker(page, [{ path: "Main/Only.gam", bytes: validMain }]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByLabel("Open .gam session copy").setInputFiles("docs/spec/examples/game/Main/example.gam");
  const title = page.getByLabel("Game title");
  await expect(title).toBeVisible();
  await title.fill("Unsaved project that must remain open");
  await page.getByLabel("Game title").press("Tab"); // leaving the field commits it (no Apply step)
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Open Project Folder/i }).click();
  const confirmation = page.getByRole("dialog");
  await expect(confirmation).toBeVisible();
  await confirmation.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(title).toHaveValue("Unsaved project that must remain open");
  await expect(page.locator("#host-status")).toContainText("is still open; Main/Only.gam was not opened.");
  await expect(page.getByRole("tab", { name: "Main/Only.gam", exact: true })).toHaveCount(0);
});

test("browser storage failure never exposes the picked folder as writable", async ({ page }) => {
  await installFolderPicker(page, [{ path: "Only.gam", bytes: validMain }], false);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.locator("#host-status")).toContainText("could not be registered");
  await page.getByLabel("Open .gam session copy").setInputFiles("docs/spec/examples/game/Main/example.gam");
  await expect(page.getByText(/session copy\. Changes stay in this browser session/)).toBeVisible();
});

test("browser recent projects do not open after the user denies restored-folder permission", async ({ page }) => {
  await installFolderPicker(page, [{ path: "Only.gam", bytes: validMain }], true, true);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Recent project")).toBeVisible();
  await page.getByRole("button", { name: "Reopen project" }).click();
  await expect(page.locator("#host-status")).toContainText("could not be reopened");
  await expect(page.getByLabel("Game title")).toHaveCount(0);
});
test("browser editor response header refuses cross-origin framing", async ({ page }) => {
  const response = await page.goto("/tools/browser/editor-web/index.html");
  expect(response).not.toBeNull();
  expect(response!.headers()["content-security-policy"]).toBe("frame-ancestors 'none'");
  expect(response!.headers()["x-frame-options"]).toBe("DENY");
  // Case-insensitive filesystems may serve the same editor under differently cased path segments.
  const alias = await page.request.get("/tools/browser/EDITOR-WEB/index.html");
  if (alias.ok()) {
    expect(alias.headers()["content-security-policy"]).toBe("frame-ancestors 'none'");
    expect(alias.headers()["x-frame-options"]).toBe("DENY");
  } else {
    expect(alias.status()).toBe(404);
  }

  // The embedding page must allow cross-origin frames, so the editor's response policy is what refuses the load.
  const port = new URL(page.url()).port;
  await page.goto("/health");
  const target = `http://localhost:${port}`;
  await page.evaluate((url) => {
    const iframe = document.createElement("iframe");
    iframe.id = "control";
    iframe.src = `${url}/health`;
    document.body.append(iframe);
  }, target);
  await expect(page.frameLocator("#control").locator("body")).toHaveText("ok");
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await page.evaluate((url) => {
    const iframe = document.createElement("iframe");
    iframe.src = `${url}/tools/browser/editor-web/index.html`;
    document.body.append(iframe);
  }, target);
  await expect.poll(() => consoleErrors.some((message) => message.includes(`frame-ancestors 'none'`))).toBe(true);
});

// This browser integration crosses a real WebGL/audio player boundary; a unit test cannot prove a live game reaches its board.
test("a saved folder game launches in the live player from the editor", async ({ page }) => {
  await page.addInitScript(() => {
    if (window.top === window || window.AudioContext === undefined) return;
    const original = window.AudioContext.prototype.resume;
    window.AudioContext.prototype.resume = function (this: AudioContext) {
      Reflect.set(window, "__tkrAudioResumeCalls", Number(Reflect.get(window, "__tkrAudioResumeCalls") ?? 0) + 1);
      return original.call(this);
    };
  });
  const root = fileURLToPath(new URL("../../../docs/spec/examples/game", import.meta.url));
  const files: PickerInput[] = [];
  const collect = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) collect(path);
      else files.push({ path: relative(root, path).replaceAll("\\", "/"), bytes: Array.from(readFileSync(path)) });
    }
  };
  collect(root);
  const startup = files.findIndex((file) => file.path === "Game/Example/Prg/start.prg");
  expect(startup).toBeGreaterThanOrEqual(0);
  files[startup] = { path: "Game/Example/Prg/start.prg", bytes: Array.from(new TextEncoder().encode('mwin("Ready")\nwait()\nmwincls()\nsend("village.brd",2,2,1)\nSave("editor-proof")\nwait()\n')) };
  // Observe the exact ArrayBuffer handed to IndexedDB before its transaction, independently of the later host read.
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (this.name === "blobs" && typeof key === "string" && key.includes("editor-proof") && value instanceof ArrayBuffer) {
        const size = value.byteLength;
        const digest = crypto.subtle.digest("SHA-256", value).then((result) => ({
          size,
          sha256: [...new Uint8Array(result)].map((byte) => byte.toString(16).padStart(2, "0")).join(""),
        }));
        Reflect.set(window, "__tkrPreSaveDigest", digest);
      }
      return original.call(this, value, key);
    };
  });
  await installFolderPicker(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByLabel("Game title").fill("Saved launch proof");
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const frame = page.frameLocator('iframe[title="Running game"]');
  await expect(frame.getByLabel("Game screen")).toBeVisible();
  // The workbench fills the viewport and clips its overflow, so the player must be shown on screen, not merely attached:
  // it opens in front, in its own "Running game" tab.
  await expect(page.getByRole("tab", { name: "Running game", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('iframe[title="Running game"]')).toBeInViewport({ ratio: 1 });
  // Run stays available while a game runs: pressing it again restarts from a new snapshot (ADR 0022 D8.4).
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeEnabled();
  const live = async () => frame.locator("#screen").evaluate(() => Reflect.get(window, "__live") as { tick: number; board: string | null; player: unknown; stateHash: string } | undefined);
  await expect.poll(async () => (await live())?.tick ?? 0, { timeout: 30000 }).toBeGreaterThan(30);
  await expect(page.locator('iframe[title="Running game"]')).toBeFocused();
  expect(await frame.locator("#screen").evaluate(() => Reflect.get(window, "__tkrAudioResumeCalls") ?? 0)).toBe(0);
  expect((await live())?.board).toBeNull();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await live())?.board, { timeout: 30000 }).toContain("village.brd");
  const playing = await live();
  expect(playing?.player).not.toBeNull();
  expect(playing?.stateHash).toBeTruthy();
  await expect(page.getByLabel("Run snapshot").locator("dd").filter({ hasText: /^[0-9a-f]{16}$/ })).toHaveCount(1);
  await expect(page.getByLabel("Current run")).toContainText("village.brd");
  await expect(page.getByLabel("Run snapshot")).toContainText("Main/example.gam");
  const saved = async () => frame.locator("#screen").evaluate(async () => {
    const host = Reflect.get(window, "__blobHost") as { list(area: string, id: string): Promise<readonly string[]>; read(area: string, id: string, path: string): Promise<Uint8Array | null> } | undefined;
    const session = Reflect.get(window, "__session") as { gameId: string } | undefined;
    if (host === undefined || session === undefined) return null;
    const path = (await host.list("saves", session.gameId)).find((name) => name.includes("editor-proof"));
    if (path === undefined) return null;
    const bytes = await host.read("saves", session.gameId, path);
    if (bytes === null) return null;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", Uint8Array.from(bytes)));
    return { gameId: session.gameId, path, size: bytes.length, sha256: [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("") };
  });
  await expect.poll(async () => (await saved())?.size ?? 0, { timeout: 30000 }).toBeGreaterThan(0);
  const firstSave = await saved();
  const preSave = await frame.locator("#screen").evaluate(async () => await Reflect.get(window, "__tkrPreSaveDigest") as { size: number; sha256: string } | undefined);
  expect(preSave).toBeDefined();
  expect(firstSave).toMatchObject(preSave!);
  await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
  // Do not execute Save in the next run: reading the same bytes proves they survived closing the first player.
  await page.evaluate(async () => {
    const picker = Reflect.get(window, "showDirectoryPicker") as () => Promise<FileSystemDirectoryHandle>;
    const root = await picker();
    const game = await (await root.getDirectoryHandle("Game")).getDirectoryHandle("Example");
    const programs = await game.getDirectoryHandle("Prg");
    const file = await programs.getFileHandle("start.prg");
    const writer = await file.createWritable();
    await writer.write(new TextEncoder().encode("wait()\n"));
    await writer.close();
  });
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(frame.getByLabel("Game screen")).toBeVisible();
  await expect.poll(async () => await saved(), { timeout: 30000 }).toEqual(firstSave);
  await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
});

test("a board-backed program runs its declared fixture in the real browser player", async ({ page }) => {
  const root = fileURLToPath(new URL("../../../docs/spec/examples/game", import.meta.url));
  const files: PickerInput[] = [];
  const collect = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) collect(path);
      else files.push({ path: relative(root, path).replaceAll("\\", "/"), bytes: Array.from(readFileSync(path)) });
    }
  };
  collect(root);
  files.push({ path: "Game/Example/Bitmap/window.png", bytes: Array.from(readFileSync(new URL("../../../media/cursors/tkr-arrow.png", import.meta.url))) });
  const startup = files.findIndex((file) => file.path === "Game/Example/Prg/start.prg");
  expect(startup).toBeGreaterThanOrEqual(0);
  files[startup] = { path: "Game/Example/Prg/start.prg", bytes: Array.from(new TextEncoder().encode('mwin("FIXTURE PROGRAM PROOF")\nwait()\n')) };
  await installFolderPicker(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "New run setup" }).click();
  const form = page.getByRole("dialog", { name: "New run setup" });
  await form.getByRole("tab", { name: "Test program" }).click();
  await form.getByRole("combobox", { name: "Program", exact: true }).selectOption("Game/Example/Prg/start.prg");
  await page.getByRole("combobox", { name: "Start board" }).selectOption("Game/Example/Boards/village.brd");
  await page.getByRole("listbox", { name: "Party", exact: true }).selectOption("Game/Example/Chrs/ada.tem");
  await page.getByRole("textbox", { name: "Font", exact: true }).fill("Liberation Sans");
  await page.getByRole("spinbutton", { name: "Font size" }).fill("18");
  await page.getByRole("combobox", { name: "Message window picture" }).selectOption("Game/Example/Bitmap/window.png");
  await form.getByRole("button", { name: "Test program", exact: true }).click();
  await expect(form).toHaveCount(0);
  const frame = page.frameLocator('iframe[title="Running game"]');
  const scene = async () => frame.locator("#screen").evaluate(() => {
    const session = Reflect.get(window, "__session") as { engine: { drawList(): { commands: Array<{ kind: string; text?: string; font?: { size: number }; source?: { asset?: string } }> } } } | undefined;
    const live = Reflect.get(window, "__live") as { board: string | null; stateHash: string; player: unknown } | undefined;
    const all = session?.engine.drawList().commands ?? [];
    const commands = all.filter((command) => command.kind === "text");
    return { live, text: commands.map((command) => command.text), sizes: commands.map((command) => command.font?.size),
      assets: all.filter((command) => command.kind === "blit").map((command) => command.source?.asset) };
  });
  await expect.poll(async () => (await scene()).text?.join(" ") ?? "", { timeout: 30_000 }).toContain("FIXTURE PROGRAM PROOF");
  await expect(page.locator('iframe[title="Running game"]')).toBeFocused();
  const result = await scene();
  expect(result.live?.board).toContain("village.brd");
  expect(result.live?.player).toEqual({ x: 16, y: 31 });
  expect(result.live?.stateHash).toBeTruthy();
  expect(result.sizes).toContain(18);
  expect(result.assets).toContain("game/example/bitmap/window.png");
  await expect(page.getByLabel("Run snapshot").locator("dd").filter({ hasText: /^[0-9a-f]{16}$/ })).toHaveCount(1);
  await expect(page.getByLabel("Run snapshot")).toContainText("Liberation Sans");
  await expect(page.getByLabel("Run snapshot")).toContainText("Game/Example/Bitmap/window.png");
  await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true }).click();
});

test("a board test starts a fresh selected board, party and position in the real browser player", async ({ page }, testInfo) => {
  const root = fileURLToPath(new URL("../../../docs/spec/examples/game", import.meta.url));
  const files: PickerInput[] = [];
  const collect = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) collect(path);
      else files.push({ path: relative(root, path).replaceAll("\\", "/"), bytes: Array.from(readFileSync(path)) });
    }
  };
  collect(root);
  const ada = files.find((file) => file.path === "Game/Example/Chrs/ada.tem");
  expect(ada).toBeDefined();
  files.push({ path: "Game/Example/Chrs/companion.tem", bytes: [...ada!.bytes] });
  const startup = files.findIndex((file) => file.path === "Game/Example/Prg/start.prg");
  expect(startup).toBeGreaterThanOrEqual(0);
  files[startup] = { path: "Game/Example/Prg/start.prg", bytes: Array.from(new TextEncoder().encode('mwin("SAVED STARTUP MUST NOT RUN")\n')) };
  await installFolderPicker(page, files);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  const setupPicker = page.getByRole("combobox", { name: "Run setup" });
  const originalSetups = await setupPicker.getByRole("option").allTextContents();
  await setupPicker.selectOption({ label: "Add setup…" });
  const form = page.getByRole("dialog", { name: "New run setup" });
  await expect(form.getByRole("textbox", { name: "Setup name" })).toHaveValue("");
  await expect(form.getByRole("tab", { name: "Run game", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(form.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(form.getByRole("tab", { name: "Run game", exact: true })).toBeFocused();
  for (const [width, height] of [[1440, 900], [1024, 768]] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: testInfo.outputPath(`run-${width}.png`) });
  }
  await page.keyboard.press("Tab");
  await expect(form.getByRole("button", { name: "Run once", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(form).toHaveCount(0, { timeout: 12_000 });
  await expect(setupPicker.getByRole("option")).toHaveText(originalSetups);
  await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true }).click();
  // A saved setup (ADR 0022 D8.7): made from "Add setup…", kept in .tkr/launch.json, and chosen for the Run button.
  await setupPicker.selectOption({ label: "Add setup…" });
  await form.getByRole("tab", { name: "Test board" }).click();
  await page.getByRole("spinbutton", { name: "Column" }).fill("2");
  await page.getByRole("spinbutton", { name: "Row" }).fill("2");
  const party = page.getByRole("listbox", { name: "Party", exact: true }).first();
  await party.selectOption("Game/Example/Chrs/companion.tem");
  await party.selectOption(["Game/Example/Chrs/ada.tem", "Game/Example/Chrs/companion.tem"]);
  await page.getByRole("spinbutton", { name: "Seed" }).fill("23");
  await form.getByRole("textbox", { name: "Setup name" }).fill("Village start");
  await form.getByRole("button", { name: "Save and run", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Run setup" })).toHaveValue("Village start");
  const savedSetups = await evaluateStoredRead(page, async () => {
    const picker = Reflect.get(window, "showDirectoryPicker") as () => Promise<FileSystemDirectoryHandle>;
    const file = await (await (await picker()).getDirectoryHandle(".tkr")).getFileHandle("launch.json");
    return JSON.parse(await (await file.getFile()).text()) as unknown;
  });
  expect(savedSetups).toEqual({
    version: 1,
    configurations: [{
      name: "Village start",
      kind: "board",
      seed: 23,
      start: { board: "Game/Example/Boards/village.brd", x: 2, y: 2, layer: 1 },
      party: ["Game/Example/Chrs/companion.tem", "Game/Example/Chrs/ada.tem"],
    }],
  });

  const frame = page.frameLocator('iframe[title="Running game"]');
  await expect(frame.getByLabel("Game screen")).toBeVisible();
  const scene = async () => frame.locator("#screen").evaluate(() => {
    const live = Reflect.get(window, "__live") as { board: string | null; player: unknown; stateHash: string } | undefined;
    const session = Reflect.get(window, "__session") as { engine: { drawList(): { commands: Array<{ kind: string; text?: string }> } } } | undefined;
    return { live, text: (session?.engine.drawList().commands ?? []).filter((command) => command.kind === "text").map((command) => command.text) };
  });
  await expect.poll(async () => (await scene()).live?.board ?? "", { timeout: 30_000 }).toContain("village.brd");
  const result = await scene();
  expect(result.live?.player).toEqual({ x: 48, y: 63 });
  expect(result.live?.stateHash).toBeTruthy();
  expect(result.text.join(" ")).not.toContain("SAVED STARTUP MUST NOT RUN");
  await expect(page.getByLabel("Run snapshot").locator("dd").filter({ hasText: /^[0-9a-f]{16}$/ })).toHaveCount(1);
  await expect(page.getByLabel("Run snapshot")).toContainText("Game/Example/Chrs/companion.tem, Game/Example/Chrs/ada.tem");
  await expect(page.getByLabel("Run snapshot")).toContainText("23");
  await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true }).click();
});

// The real browser page is held at the player load boundary to prove an edit during the handoff cannot start stale bytes.
test("an edit before the player handshake prevents a stale game from starting", async ({ page }) => {
  await installFolderPicker(page, [{ path: "Main/example.gam", bytes: validMain }]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  let observed!: () => void;
  let release!: () => void;
  const requested = new Promise<void>((resolve) => { observed = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/packages/runner-web/app/index.html?editor=1", async (route) => {
    observed();
    await gate;
    await route.continue();
  });
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await requested;
  // The player opens in its own tab; the game settings are one tab back.
  await page.getByRole("tab", { name: "Main/example.gam", exact: true }).click();
  await page.getByLabel("Game title").fill("Changed during player setup");
  await page.getByLabel("Game title").press("Tab"); // leaving the field commits it (no Apply step)
  release();
  await expect(page.getByLabel("Current run")).toContainText("changed while the run was being prepared");
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
});

test("Run does not take focus after a nonfocusable editor click during launch", async ({ page }) => {
  await installFolderPicker(page, sampleProjectFiles());
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  let observed!: () => void;
  let release!: () => void;
  const requested = new Promise<void>((resolve) => { observed = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/packages/runner-web/app/index.html?editor=1", async (route) => {
    observed();
    await gate;
    await route.continue();
  });
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await requested;
  const point = await page.evaluate(() => {
    for (let y = 0; y < innerHeight; y += 16) {
      for (let x = 0; x < innerWidth; x += 16) {
        const target = document.elementFromPoint(x, y);
        if (!(target instanceof HTMLElement) || target.closest("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])") !== null) continue;
        return { x, y };
      }
    }
    return null;
  });
  expect(point).not.toBeNull();
  await page.mouse.click(point!.x, point!.y);
  await expect.poll(() => page.evaluate(() => document.activeElement === document.body)).toBe(true);
  release();
  await expect(page.getByLabel("Current run").locator(".tkr-run-state")).toHaveText(/^(Running|Paused|Stalled)/);
  await expect(page.locator('iframe[title="Running game"]')).not.toBeFocused();
});

test("Run does not take focus back after keyboard focus moves during launch", async ({ page }) => {
  await installFolderPicker(page, sampleProjectFiles());
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  let observed!: () => void;
  let release!: () => void;
  const requested = new Promise<void>((resolve) => { observed = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/packages/runner-web/app/index.html?editor=1", async (route) => {
    observed();
    await gate;
    await route.continue();
  });
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await requested;
  await page.keyboard.press("Tab");
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  release();
  await expect(page.getByLabel("Current run").locator(".tkr-run-state")).toHaveText(/^(Running|Paused|Stalled)/);
  await expect(page.locator('iframe[title="Running game"]')).not.toBeFocused();
});

test("Run does not take focus back after the browser tab loses visibility during launch", async ({ page }) => {
  await installFolderPicker(page, sampleProjectFiles());
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  let observed!: () => void;
  let release!: () => void;
  const requested = new Promise<void>((resolve) => { observed = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/packages/runner-web/app/index.html?editor=1", async (route) => {
    observed();
    await gate;
    await route.continue();
  });
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await requested;
  // Headless Chromium keeps multiple pages visible, so emulate its visibility lifecycle while the player is still loading.
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  release();
  await expect(page.getByLabel("Current run").locator(".tkr-run-state")).toHaveText(/^(Running|Paused|Stalled)/);
  await expect(page.locator('iframe[title="Running game"]')).not.toBeFocused();
});

test("Run intent expires when a launch setup save is pending", async ({ page }) => {
  await installFolderPicker(page, sampleProjectFiles());
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "New run setup", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New run setup" });
  await form.getByRole("textbox", { name: "Setup name" }).fill("Delayed save");
  await page.evaluate(() => {
    const hold = Reflect.get(window, "__tkrHoldTestFileWrite") as (target: string) => void;
    hold("launch.json");
  });
  await form.getByRole("button", { name: "Save and run", exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const requested = Reflect.get(window, "__tkrTestFileWriteRequested") as (target: string) => boolean;
    return requested("launch.json");
  })).toBe(true);
  const point = await page.evaluate(() => {
    for (let y = 0; y < innerHeight; y += 16) {
      for (let x = 0; x < innerWidth; x += 16) {
        const target = document.elementFromPoint(x, y);
        if (!(target instanceof HTMLElement) || target.closest("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])") !== null) continue;
        return { x, y };
      }
    }
    return null;
  });
  expect(point).not.toBeNull();
  await page.mouse.click(point!.x, point!.y);
  await page.evaluate(() => {
    const release = Reflect.get(window, "__tkrReleaseTestFileWrite") as (target: string) => void;
    release("launch.json");
  });
  await expect(page.getByLabel("Current run").locator(".tkr-run-state")).toHaveText(/^(Running|Paused|Stalled)/);
  await expect(page.locator('iframe[title="Running game"]')).not.toBeFocused();
});

test("Escape cancels a pending setup-launch focus handoff after the setup closes", async ({ page }) => {
  await installFolderPicker(page, sampleProjectFiles());
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  let observed!: () => void;
  let release!: () => void;
  const requested = new Promise<void>((resolve) => { observed = resolve; });
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/packages/runner-web/app/index.html?editor=1", async (route) => {
    observed();
    await gate;
    await route.continue();
  });
  await page.getByRole("button", { name: "New run setup", exact: true }).click();
  const form = page.getByRole("dialog", { name: "New run setup" });
  await form.getByRole("textbox", { name: "Setup name" }).fill("Escape pending");
  await form.getByRole("button", { name: "Save and run", exact: true }).click();
  await requested;
  await expect(form).toHaveCount(0);
  await page.keyboard.press("Escape");
  release();
  await expect(page.getByLabel("Current run").locator(".tkr-run-state")).toHaveText(/^(Running|Paused|Stalled)/);
  await expect(page.locator('iframe[title="Running game"]')).not.toBeFocused();
});

test("Run hands focus to the current game tab, then leaves it when the creator switches away", async ({ page }) => {
  await installFolderPicker(page, sampleProjectFiles());
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  const frame = page.locator('iframe[title="Running game"]');
  await expect(frame).toHaveCount(1);
  await expect(page.getByLabel("Current run").locator(".tkr-run-state")).toHaveText(/^(Running|Stalled)/);
  await expect(frame).toBeFocused();
  const mainTab = page.getByRole("tab", { name: "Main/example.gam", exact: true });
  const runTab = page.getByRole("tab", { name: "Running game", exact: true });
  await mainTab.click();
  await expect(mainTab).toHaveAttribute("aria-selected", "true");
  await expect(page.locator('iframe[title="Running game"]')).not.toBeFocused();
  await runTab.click();
  await expect(frame).toBeFocused();
  await mainTab.click();
  await expect(mainTab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(runTab).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(mainTab).toBeFocused();
  await expect(frame).not.toBeFocused();
});

test("on a short screen a failed New Project keeps its message and paths in view and retries from the keyboard", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 800, height: 360 });
  await installFolderPicker(page, []);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "New project…" }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Quest");
  await wizard.getByRole("button", { name: "Choose folder…" }).click();
  await expect(wizard.getByRole("status").filter({ hasText: /^TkrTest-/ })).toBeVisible();
  await page.evaluate(async () => {
    for (const name of ["Font", "Plugin"]) await (window as ProofWindow).__tkrWriteTestFile!(name, [1]);
  });
  await wizard.getByLabel("Game name").press("Enter");
  const failure = wizard.getByRole("group", { name: /conflicting paths were found/ });
  await expect(failure).toBeFocused();
  await expect(wizard.getByRole("alert")).toHaveCount(0);
  await expect(failure.getByText("conflicting paths were found")).toBeInViewport({ ratio: 1 });
  for (const path of ["Font", "Plugin"]) await expect(failure.getByRole("listitem").filter({ hasText: path })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath("new-project-failure-short.png") });
  await page.evaluate(async () => {
    for (const name of ["Font", "Plugin"]) await (window as ProofWindow).__tkrDeleteTestFile!(name);
  });
  await page.keyboard.press("Tab");
  await expect(wizard.getByRole("button", { name: "Create project" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Game title")).toHaveValue("Quest");
});

test("browser workbench creates a new project in the chosen folder, copies only the ticked starter contents, and opens its main file", async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    window.addEventListener("securitypolicyviolation", (event) => {
      const target = window as ProofWindow;
      (target.__tkrCspViolations ??= []).push(event.effectiveDirective);
    });
  });
  const bystander = [4, 2, 4, 2];
  await installFolderPicker(page, [{ path: "notes.txt", bytes: bystander }]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "New project…" }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await expect(wizard).toBeVisible();
  await wizard.getByLabel("Game name").fill("Quest");
  await expect(wizard.getByLabel("Main file")).toHaveValue("Quest.gam");
  await expect(wizard.getByLabel("Start-up program")).not.toBeChecked();
  await expect(wizard.getByLabel("System programs")).toBeDisabled();
  await expect(wizard.getByLabel("BASIC DEMO! music and sound effects")).not.toBeChecked();
  await wizard.getByLabel("Start-up program").check();
  await wizard.getByLabel("Empty start board").check();
  await wizard.getByLabel("Empty first character").check();
  await wizard.getByLabel("Default tiles").check();
  await wizard.getByRole("button", { name: "Choose folder…" }).click();
  await expect(wizard.getByRole("status").filter({ hasText: /^TkrTest-/ })).toBeVisible();
  const submit = wizard.getByRole("button", { name: "Create project" });
  await page.evaluate(() => (window as ProofWindow).__tkrWriteTestFile!("Font", [1]));
  await submit.click();
  const failure = wizard.getByRole("group", { name: /Font is a file/ });
  await expect(failure).toBeVisible();
  await expect(wizard.getByRole("progressbar")).toHaveCount(0);
  await expect(submit).toBeEnabled();
  await expect(failure).toBeFocused();
  await page.evaluate(() => (window as ProofWindow).__tkrDeleteTestFile!("Font"));
  // A folder that is already there is reused, so neither count includes it (#5408).
  await page.evaluate(async () => { await (window as ProofWindow).__tkrTestFolder!.getDirectoryHandle("Tiles", { create: true }); });
  // Delay real writes at the storage boundary; no timer or fabricated UI state.
  await page.evaluate(() => {
    const pause = () => new Promise<void>((resolve) => {
      const target = window as ProofWindow;
      target.__tkrResumeCreation = () => { delete target.__tkrResumeCreation; resolve(); };
    });
    const directory = FileSystemDirectoryHandle.prototype.getDirectoryHandle;
    FileSystemDirectoryHandle.prototype.getDirectoryHandle = async function (name, options) {
      if (options?.create && name === "Chrs") {
        FileSystemDirectoryHandle.prototype.getDirectoryHandle = directory;
        await pause();
      }
      return directory.call(this, name, options);
    };
    const writable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      if (this.name === "start.brd") {
        FileSystemFileHandle.prototype.createWritable = writable;
        await pause();
      }
      return writable.call(this, options);
    };
  });
  await wizard.getByLabel("Game name").press("Enter");
  const folders = wizard.getByRole("progressbar", { name: "Creating project folders…" });
  await expect(folders).toBeInViewport();
  await expect(folders).toHaveJSProperty("max", 14);
  const status = wizard.getByRole("status").filter({ hasText: "Creating project folders…" });
  await expect(status).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(status).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(status).toBeFocused();
  await expect(submit).toBeDisabled();
  await expect(wizard.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(wizard.getByLabel("Game name")).toBeDisabled();
  await page.waitForFunction(() => (window as ProofWindow).__tkrResumeCreation !== undefined);
  await expect(folders).toHaveJSProperty("value", 1);
  await expect(status).toContainText("1 of 14");
  await page.evaluate(() => (window as ProofWindow).__tkrResumeCreation!());
  const importing = wizard.getByRole("progressbar", { name: "Importing starter content…" });
  await expect(importing).toBeInViewport();
  await expect(importing).toHaveJSProperty("value", 1);
  await expect(importing).toHaveJSProperty("max", 4);
  await expect(wizard.getByText("1 of 4", { exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("starter-import.png") });
  await page.waitForFunction(() => (window as ProofWindow).__tkrResumeCreation !== undefined);
  await page.evaluate(() => (window as ProofWindow).__tkrResumeCreation!());
  await expect(page.getByLabel("Game title")).toHaveValue("Quest");
  await expect(wizard).toHaveCount(0);

  const plannedWrites = ["Prg/start.prg", "Boards/start.brd", "Chrs/start.tem", "Tiles/starter.tst", "Main/Quest.gam"];
  const disk = await evaluateStoredRead(page, async (expectedPaths) => {
    const root = (window as ProofWindow).__tkrTestFolder!;
    const found: string[] = [];
    const walk = async (directory: FileSystemDirectoryHandle, prefix: string): Promise<void> => {
      for await (const [name, handle] of directory.entries()) {
        if (handle.kind === "directory") {
          found.push(`${prefix}${name}/`);
          await walk(handle as FileSystemDirectoryHandle, `${prefix}${name}/`);
        } else found.push(`${prefix}${name}`);
      }
    };
    const readProjectFile = async (path: string): Promise<number[]> => {
      const parts = path.split("/");
      let directory = root;
      for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
      const file = await directory.getFileHandle(parts.at(-1)!);
      return [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
    };
    await walk(root, "");
    const historyDirectory = await root.getDirectoryHandle(".tkr-history");
    const groupsDirectory = await historyDirectory.getDirectoryHandle("groups");
    const groups: { readonly name: string; readonly record: CheckpointGroup; readonly progress: Record<string, string> }[] = [];
    for await (const [name, handle] of groupsDirectory.entries()) {
      if (handle.kind !== "file") continue;
      const file = await (handle as FileSystemFileHandle).getFile();
      const record = JSON.parse(await file.text()) as CheckpointGroup;
      const progressDirectory = await historyDirectory.getDirectoryHandle("progress");
      const groupProgress = await progressDirectory.getDirectoryHandle(record.id);
      const progress: Record<string, string> = {};
      for await (const [progressName, progressHandle] of groupProgress.entries()) {
        if (progressHandle.kind !== "file") continue;
        progress[progressName] = await (await (progressHandle as FileSystemFileHandle).getFile()).text();
      }
      groups.push({ name, record, progress });
    }
    const written: Record<string, number[]> = {};
    for (const path of expectedPaths) written[path] = await readProjectFile(path);
    const contents: Record<string, number[]> = {};
    const contentsDirectory = await historyDirectory.getDirectoryHandle("contents");
    for await (const [digest, handle] of contentsDirectory.entries()) {
      if (handle.kind !== "file") continue;
      const file = await (handle as FileSystemFileHandle).getFile();
      contents[digest] = [...new Uint8Array(await file.arrayBuffer())];
    }
    const notes = await (await root.getFileHandle("notes.txt")).getFile();
    return { found: found.sort(), notes: [...new Uint8Array(await notes.arrayBuffer())], groups, written, contents };
  }, plannedWrites);
  const authoredFiles = [
    "Bitmap/", "Bkrounds/", "Boards/", "Boards/start.brd", "Chrs/", "Chrs/start.tem", "Enemy/", "Font/", "Item/", "Main/", "Main/Quest.gam", "Media/", "Misc/", "Plugin/",
    "Prg/", "Prg/start.prg", "SpcMove/", "StatusE/", "Tiles/", "Tiles/starter.tst", "notes.txt",
  ];
  expect(disk.groups).toHaveLength(1);
  const groupFile = disk.groups[0]!;
  expect(groupFile.name).toBe(`${groupFile.record.id}.json`);
  expect(disk.found.filter((path) => !path.startsWith(".tkr-history/"))).toEqual(authoredFiles.sort());
  expect(disk.found).toContain(".tkr-history/groups/");
  expect(disk.found).toContain(`.tkr-history/groups/${groupFile.name}`);
  expect(disk.found).toContain(".tkr-history/contents/");
  expect(disk.notes).toEqual(bystander);
  expect(groupFile.record.schema).toBe(1);
  expect(groupFile.record.reason).toBe("before-wizard");
  expect(groupFile.record.name).toBe("New project");
  expect(groupFile.record.restores).toBeNull();
  expect(groupFile.record.uncovered).toEqual([]);
  expect(groupFile.record.files.map(({ path }) => path)).toEqual(plannedWrites);
  expect(groupFile.record.files.every((file) => file.before === null && file.status === "pending")).toBe(true);
  const files = await replayWizardProgress(groupFile.record, Object.keys(groupFile.progress), (name) => Promise.resolve(groupFile.progress[name] ?? null));
  expect(files.map(({ path }) => path)).toEqual(plannedWrites);
  expect(files.every((file) => file.before === null && file.status === "written")).toBe(true);
  expect(Object.keys(disk.written).sort()).toEqual([...plannedWrites].sort());
  expect(disk.written["Tiles/starter.tst"]?.length).toBeGreaterThan(0);
  expect(disk.written["Chrs/start.tem"]?.length).toBeGreaterThan(0);
  for (const item of files) {
    const bytes = new Uint8Array(disk.written[item.path] ?? []);
    const contents = new Uint8Array(disk.contents[item.after ?? ""] ?? []);
    const actualHash = createHash("sha256").update(bytes).digest("hex");
    expect(item.after).toBe(actualHash);
    expect(createHash("sha256").update(contents).digest("hex")).toBe(actualHash);
    expect([...contents]).toEqual([...bytes]);
  }
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New Board…" }).click();
  const newBoard = page.getByRole("dialog", { name: "New board" });
  await newBoard.getByLabel("Name", { exact: true }).fill("Meadow");
  await newBoard.getByLabel("Layers", { exact: true }).fill("2");
  await newBoard.getByRole("button", { name: "Create board" }).click();
  const tileOne = page.locator('[data-browser-reference="starter.tst1"] .tkr-tileset-browser-source');
  await expect(tileOne).toBeVisible();
  await tileOne.click();
  await expect(tileOne).toHaveAttribute("aria-pressed", "true");
  const canvas = page.locator("canvas.tkr-board-canvas");
  await canvas.click({ position: { x: 20, y: 20 } });
  const board = page.getByRole("region", { name: "Board", exact: true });
  await expectUnsaved(page);
  await board.getByLabel("Layer", { exact: true }).selectOption({ value: "1" });
  const cellGrid = board.getByRole("grid", { name: "Tiles on layer 2" });
  await expect(cellGrid).toHaveCSS("clip-path", "inset(50%)");
  const gridCell = cellGrid.getByRole("button", { name: /^Column 1, row 1:/ });
  await expect(gridCell).toHaveAttribute("tabindex", "0");
  await gridCell.press("ArrowRight");
  const secondCell = cellGrid.getByRole("button", { name: /^Column 2, row 1:/ });
  await expect(secondCell).toBeFocused();
  await expect(board.locator(".tkr-board-canvas")).toHaveCSS("outline-style", "solid");
  const boardCanvas = board.getByRole("img", { name: "The board as the engine draws it", exact: true });
  await boardCanvas.press("Space");
  await expect(boardCanvas).toBeFocused();
  await expect(secondCell).toHaveAccessibleName("Column 2, row 1: starter.tst1");
  await expect(board.locator(".tkr-board-layers-disclosure")).toHaveAttribute("open", ""); // Layers is an open section of the board shelf since #2978.
  const layer1 = board.getByRole("checkbox", { name: "Layer 1", exact: true });
  await layer1.uncheck();
  await expect(layer1).not.toBeChecked();
  await layer1.check();

  let properties = page.locator(".tkr-board-inspector:visible").locator(".tkr-board-properties");
  await properties.locator("summary").first().click();
  await properties.getByLabel("Start column", { exact: true }).fill("2");
  await properties.getByLabel("Start row", { exact: true }).fill("2");
  await properties.getByLabel("Start layer", { exact: true }).fill("1");
  await page.keyboard.press("Tab");
  await expect(properties.getByRole("status").filter({ hasText: "Player start marker" })).toHaveText(/column 2, row 2, layer 1/);
  await properties.getByRole("button", { name: "Set as initial board" }).click();
  const shelf = page.locator(".tkr-board-inspector:visible");
  const confirm = shelf.getByRole("dialog", { name: "Set initial board" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Set initial board", exact: true }).click();
  await expect(properties.getByRole("alert")).toHaveText("Initial board changed in the main game file. Save that file separately.");

  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expectSaved(page);
  await page.getByRole("tab", { name: /^Main\/Quest\.gam/ }).click();
  await expect(page.getByLabel("Initial board", { exact: true })).toHaveValue("Meadow.brd");
  await save.click();
  await expectSaved(page);

  const readFiles = () => evaluateStoredRead(page, async () => {
    const root = (window as ProofWindow).__tkrTestFolder!;
    const bytes = async (folder: string, name: string) => {
      const directory = await root.getDirectoryHandle(folder);
      const file = await (await directory.getFileHandle(name)).getFile();
      return [...new Uint8Array(await file.arrayBuffer())];
    };
    return { board: await bytes("Boards", "Meadow.brd"), main: await bytes("Main", "Quest.gam") };
  });
  const authored = await readFiles();
  expect(authored.board.length).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Close Boards/Meadow.brd" }).click();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const boardsFolder = page.getByRole("treeitem", { name: /^Boards,/ });
  if (await boardsFolder.getAttribute("aria-expanded") === "false") await boardsFolder.press("ArrowRight");
  await page.getByRole("treeitem", { name: /^Meadow\.brd,/ }).press("Enter");
  await expect(board.getByRole("button", { name: "Column 1, row 1: starter.tst1", exact: true })).toBeVisible();
  properties = page.locator(".tkr-board-inspector:visible").locator(".tkr-board-properties");
  await properties.locator("summary").first().click();
  await expect(properties.getByRole("status").filter({ hasText: "Player start marker" })).toHaveText(/column 2, row 2, layer 1/);
  await expect(page.locator("iframe[title='Running game']")).toHaveCount(0);

  await page.getByRole("button", { name: "New run setup", exact: true }).click();
  const setup = page.getByRole("dialog", { name: "New run setup" });
  await setup.getByRole("tab", { name: "Test board" }).click();
  await setup.getByRole("combobox", { name: "Board", exact: true }).selectOption({ value: "Boards/Meadow.brd" });
  await setup.getByRole("spinbutton", { name: "Column", exact: true }).fill("4");
  await setup.getByRole("spinbutton", { name: "Row", exact: true }).fill("3");
  await setup.getByRole("listbox", { name: "Party", exact: true }).first().selectOption("Chrs/start.tem");
  await setup.getByRole("button", { name: "Test board", exact: true }).click();
  const frame = page.frameLocator('iframe[title="Running game"]');
  const screen = frame.locator("#screen");
  const player = () => screen.evaluate(() => {
    const live = Reflect.get(window, "__live") as { board: string | null; player: unknown } | undefined;
    const session = Reflect.get(window, "__session") as { engine: { drawList(): { commands: Array<{ kind: string; text?: string }> } } } | undefined;
    return { live, text: (session?.engine.drawList().commands ?? []).filter((command) => command.kind === "text").map((command) => command.text).join(" ") };
  });
  await expect(frame.getByLabel("Game screen")).toBeVisible();
  await expect.poll(async () => (await player()).live?.board, { timeout: 30_000 }).toBe("boards/meadow.brd");
  expect((await player()).live?.player).toEqual({ x: 112, y: 95 });
  expect((await player()).text).not.toContain("Welcome to your new game!");
  const stop = page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true });
  await stop.click();
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
  expect(await readFiles()).toEqual(authored);

  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(screen).toBeVisible();
  await expect.poll(async () => (await player()).text, { timeout: 30_000 }).toContain("Welcome to your new game!");
  await screen.press("Enter");
  await expect.poll(async () => (await player()).live?.board, { timeout: 30_000 }).toBe("boards/meadow.brd");
  expect((await player()).live?.player).toEqual({ x: 48, y: 63 });
  await stop.click();
  await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
  expect(await readFiles()).toEqual(authored);
  await expect.poll(() => page.evaluate(() => (window as ProofWindow).__tkrCspViolations ?? [])).toEqual([]);
});
/** The sentence the wizard must show, computed from the pack manifest with its own formatting and none of the editor's code (#4861). */
function expectedMusicWrites(files: readonly { path: string; bytes: number }[]): string {
  const total = files.reduce((sum, file) => sum + file.bytes, 0);
  const shown = total < 1024 ? `${total} bytes` : total < 1024 * 1024 ? `${Math.round(total / 1024)} KB` : `${(total / (1024 * 1024)).toFixed(1)} MB`;
  const folders = new Map<string, number>();
  for (const file of files) folders.set(file.path.split("/")[0]!, (folders.get(file.path.split("/")[0]!) ?? 0) + 1);
  return `${files.length} files (${shown}) in ${[...folders].map(([folder, count]) => `${folder} (${count})`).join(", ")}.`;
}

test("browser workbench installs the music and sound effects the wizard offers, byte for byte, beside the author's own files", async ({ page }) => {
  const packRoot = fileURLToPath(new URL("../../../content/library/starter-audio/", import.meta.url));
  const manifest = JSON.parse(readFileSync(join(packRoot, "pack.json"), "utf8")) as { files: readonly { path: string; bytes: number; sha256: string }[] };
  const mine = [7, 7, 7];
  await installFolderPicker(page, [{ path: "Media/music/mine.mid", bytes: mine }]);
  await page.goto("/tools/browser/editor-web/index.html");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__tkrPickerReady"))).toBe(true);
  await page.getByRole("button", { name: "New project…" }).click();
  const wizard = page.getByRole("dialog", { name: "New project" });
  await wizard.getByLabel("Game name").fill("Quest");
  const music = wizard.getByLabel("BASIC DEMO! music and sound effects");
  await expect(music).toBeEnabled();
  await expect(wizard.locator(`#${await music.getAttribute("id")}-detail`)).toContainText(expectedMusicWrites(manifest.files));
  await expect(wizard.locator(`#${await music.getAttribute("id")}-detail`)).toContainText("Some source terms were not recorded");
  await music.check();
  await wizard.getByRole("button", { name: "Choose folder…" }).click();
  await expect(wizard.getByRole("status").filter({ hasText: /^TkrTest-/ })).toBeVisible();
  await wizard.getByRole("button", { name: "Create project" }).click();
  await expect(page.getByLabel("Game title")).toHaveValue("Quest");
  await expect(wizard).toHaveCount(0);

  const hashes = await evaluateStoredRead(page, async (paths) => {
    const root = (window as ProofWindow).__tkrTestFolder!;
    const read = async (path: string): Promise<{ hash: string; bytes: number[] }> => {
      const parts = path.split("/");
      let directory = root;
      for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part);
      const bytes = new Uint8Array(await (await (await directory.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer());
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      return { hash: [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join(""), bytes: [...bytes] };
    };
    const result: Record<string, string> = {};
    for (const path of paths) result[path] = (await read(path)).hash;
    return { result, mine: (await read("Media/music/mine.mid")).bytes };
  }, manifest.files.map((file) => file.path));
  for (const file of manifest.files) expect(hashes.result[file.path], file.path).toBe(file.sha256);
  expect(hashes.mine).toEqual(mine);
});

test("browser board upgrade rechecks changed game ownership and refuses a sibling outside the new Boards root", async ({ page }) => {
  const source = "Game/A/Boards/Region/Old.brd";
  const destination = "Game/A/Boards/Future/Copy.brd";
  const sourceBytes = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor4.brd", import.meta.url)));
  const mainA = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  const mainB = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A/Boards/Future" });
  expect(mainA.ok).toBe(true);
  expect(mainB.ok).toBe(true);
  if (!mainA.ok || !mainB.ok) throw new Error("Could not create owner fixtures.");
  await installFolderPicker(page, [
    { path: "Main/A.gam", bytes: Array.from(mainA.value) },
    { path: source, bytes: sourceBytes },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();

  for (const name of ["Game", "A", "Boards", "Region"]) {
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const folder = page.getByRole("treeitem", { name: `${name}, folder, closed`, exact: true });
    await folder.press("ArrowRight");
  }
  const board = page.getByRole("treeitem", { name: "Old.brd, board editor", exact: true });
  await board.dblclick();
  await expect(page.getByRole("tab", { name: source, exact: true })).toBeVisible();
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill("Convert active board from tile to pixel");
  await search.press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Choose copy destination…" }).click();
  const saveDialog = page.getByRole("dialog", { name: `Save ${source} as` });
  await saveDialog.getByRole("textbox").fill(destination);
  await page.evaluate(async (bytes) => {
    const write = (window as ProofWindow).__tkrWriteTestFile;
    if (write === undefined) throw new Error("The browser test folder writer is missing.");
    await write("B.gam", bytes);
  }, Array.from(mainB.value));
  await page.evaluate(() => {
    const denyRead = (window as ProofWindow).__tkrDenyFileRead;
    if (denyRead === undefined) throw new Error("The browser test read-denial hook is missing.");
    denyRead("B.gam", 1);
  });
  await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
  const refusal = page.getByRole("dialog").filter({ hasText: "Save the upgraded copy inside the source board's owning game." });
  await expect(refusal).toBeVisible();
  await refusal.getByRole("button", { name: "OK", exact: true }).click();
  const disk = await evaluateStoredRead(page, async ({ sourcePath, destinationPath }) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const sourceParts = sourcePath.split("/");
    let parent = root;
    for (const part of sourceParts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
    const sourceHandle = await parent.getFileHandle(sourceParts.at(-1)!);
    const actualSource = [...new Uint8Array(await (await sourceHandle.getFile()).arrayBuffer())];
    let destinationExists = false;
    try {
      const destinationParts = destinationPath.split("/");
      let destinationParent = root;
      for (const part of destinationParts.slice(0, -1)) destinationParent = await destinationParent.getDirectoryHandle(part);
      await destinationParent.getFileHandle(destinationParts.at(-1)!);
      destinationExists = true;
    } catch { destinationExists = false; }
    return { actualSource, destinationExists };
  }, { sourcePath: source, destinationPath: destination });
  expect(disk.actualSource).toEqual(sourceBytes);
  expect(disk.destinationExists).toBe(false);
  await page.evaluate(() => {
    const denyRead = (window as ProofWindow).__tkrDenyFileRead;
    if (denyRead === undefined) throw new Error("The browser test read-denial hook is missing.");
    denyRead("B.gam");
  });
  await page.keyboard.press("Control+Shift+P");
  const upgradeSearch = page.getByRole("combobox", { name: "Search commands and files" });
  await upgradeSearch.fill("Upgrade a pre-vector board");
  await upgradeSearch.press("Enter");
  const readFailure = page.getByRole("dialog").filter({ hasText: "Could not refresh game ownership: Could not read B.gam:" });
  await expect(readFailure).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await readFailure.getByRole("button", { name: "OK", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await waitForFolderPicker(page);
  await page.evaluate(() => {
    const denyRead = (window as ProofWindow).__tkrDenyFileRead;
    if (denyRead === undefined) throw new Error("The browser test read-denial hook is missing.");
    denyRead("B.gam");
  });
  await page.getByRole("button", { name: "Open project folder" }).click();
  await page.getByRole("combobox", { name: "Game in project" }).selectOption({ label: "Main/A.gam" });
  await page.getByRole("button", { name: "Open selected game" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  for (const name of ["Game", "A", "Boards", "Region"]) {
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await page.getByRole("treeitem", { name: `${name}, folder, closed`, exact: true }).press("ArrowRight");
  }
  await page.getByRole("treeitem", { name: "Old.brd, board editor", exact: true }).dblclick();
  await expect(page.getByRole("tab", { name: source, exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("browser board upgrade preserves loose Boards ownership while a declared game folder is absent", async ({ page }) => {
  const source = "Boards/Old.brd";
  const destination = "Boards/Copy.brd";
  const sourceBytes = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor4.brd", import.meta.url)));
  const main = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  expect(main.ok).toBe(true);
  if (!main.ok) throw new Error("Could not create owner fixture.");
  await installFolderPicker(page, [
    { path: "Main/A.gam", bytes: Array.from(main.value) },
    { path: source, bytes: sourceBytes },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.getByRole("treeitem", { name: "Boards, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: "Old.brd, board editor", exact: true }).dblclick();
  await expect(page.getByRole("tab", { name: source, exact: true })).toBeVisible();
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill("Convert active board from tile to pixel");
  await search.press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Choose copy destination…" }).click();
  const saveDialog = page.getByRole("dialog", { name: `Save ${source} as` });
  await saveDialog.getByRole("textbox").fill(destination);
  await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("tab", { name: destination, exact: true })).toBeVisible();
  await expect.poll(async () => evaluateStoredRead(page, async ({ path, original }) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) return false;
    try {
      const file = await root.getDirectoryHandle("Boards").then((folder) => folder.getFileHandle(path.split("/").at(-1)!));
      const bytes = [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
      return bytes.length > 0 && (bytes.length !== original.length || bytes.some((value, index) => value !== original[index]));
    } catch { return false; }
  }, { path: destination, original: sourceBytes })).toBe(true);
  const actualSource = await evaluateStoredRead(page, async () => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const folder = await root.getDirectoryHandle("Boards");
    const file = await folder.getFileHandle("Old.brd");
    return [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
  });
  expect(actualSource).toEqual(sourceBytes);
});
test("browser board upgrade uses live Main inventory after the originally selected Main is deleted", async ({ page }) => {
  const source = "Game/A/Region/Boards/Old.brd";
  const destination = "Game/A/Region/Boards/Copy.brd";
  const selectedSource = "Game/A/Boards/Initial/Before.brd";
  const selectedCopy = "Game/A/Boards/Initial/Copy.brd";
  const sourceBytes = Array.from(readFileSync(new URL("../../../docs/spec/examples/versions/board/board_minor4.brd", import.meta.url)));
  const mainA = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  const mainB = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A/Region" });
  expect(mainA.ok).toBe(true);
  expect(mainB.ok).toBe(true);
  if (!mainA.ok || !mainB.ok) throw new Error("Could not create owner fixtures.");
  await installFolderPicker(page, [
    { path: "A.gam", bytes: Array.from(mainA.value) },
    { path: "Main/B.gam", bytes: Array.from(mainB.value) },
    { path: selectedSource, bytes: sourceBytes },
    { path: source, bytes: sourceBytes },
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await page.getByRole("combobox", { name: "Game in project" }).selectOption({ label: "A.gam" });
  await page.getByRole("button", { name: "Open selected game" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  for (const name of ["Game", "A", "Boards", "Initial"]) {
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await page.getByRole("treeitem", { name: `${name}, folder, closed`, exact: true }).press("ArrowRight");
  }
  await page.getByRole("treeitem", { name: "Before.brd, board editor", exact: true }).dblclick();
  await expect(page.getByRole("tab", { name: selectedSource, exact: true })).toBeVisible();
  await page.keyboard.press("Control+Shift+P");
  const selectedSearch = page.getByRole("combobox", { name: "Search commands and files" });
  await selectedSearch.fill("Convert active board from tile to pixel");
  await selectedSearch.press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Choose copy destination…" }).click();
  const selectedSave = page.getByRole("dialog", { name: `Save ${selectedSource} as` });
  await selectedSave.getByRole("textbox").fill(selectedCopy);
  await selectedSave.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("tab", { name: selectedCopy, exact: true })).toBeVisible();
  await expect.poll(async () => evaluateStoredRead(page, async ({ path, original }) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) return false;
    try {
      const parts = path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
      const file = await parent.getFileHandle(parts.at(-1)!);
      const bytes = [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
      return bytes.length > 0 && (bytes.length !== original.length || bytes.some((value, index) => value !== original[index]));
    } catch { return false; }
  }, { path: selectedCopy, original: sourceBytes })).toBe(true);
  await page.evaluate(async () => {
    const remove = (window as ProofWindow).__tkrDeleteTestFile;
    if (remove === undefined) throw new Error("The browser test folder delete hook is missing.");
    await remove("A.gam");
  });
  for (const name of ["Region", "Boards"]) {
    await page.getByRole("treeitem", { name: `${name}, folder, closed`, exact: true }).press("ArrowRight");
  }
  await page.getByRole("treeitem", { name: "Old.brd, board editor", exact: true }).dblclick();
  await expect(page.getByRole("tab", { name: source, exact: true })).toBeVisible();
  await page.keyboard.press("Control+Shift+P");
  const search = page.getByRole("combobox", { name: "Search commands and files" });
  await search.fill("Convert active board from tile to pixel");
  await search.press("Enter");
  await page.getByRole("dialog").getByRole("button", { name: "Choose copy destination…" }).click();
  const saveDialog = page.getByRole("dialog", { name: `Save ${source} as` });
  await saveDialog.getByRole("textbox").fill(destination);
  await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("tab", { name: destination, exact: true })).toBeVisible();
  await expect.poll(async () => evaluateStoredRead(page, async ({ path, original }) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) return false;
    try {
      const parts = path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
      const file = await parent.getFileHandle(parts.at(-1)!);
      const bytes = [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
      return bytes.length > 0 && (bytes.length !== original.length || bytes.some((value, index) => value !== original[index]));
    } catch { return false; }
  }, { path: destination, original: sourceBytes })).toBe(true);
  const disk = await evaluateStoredRead(page, async ({ sourcePath, destinationPath }) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const read = async (path: string) => {
      const parts = path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
      const handle = await parent.getFileHandle(parts.at(-1)!);
      return [...new Uint8Array(await (await handle.getFile()).arrayBuffer())];
    };
    return { source: await read(sourcePath), destination: await read(destinationPath) };
  }, { sourcePath: source, destinationPath: destination });
  expect(disk.source).toEqual(sourceBytes);
  expect(disk.destination).not.toEqual(sourceBytes);
});

type BrowserPickerSetup = { readonly files: readonly PickerInput[]; readonly indexedDbAvailable: boolean; readonly denyPermission: boolean; readonly delayMainRead: boolean };

async function installFolderPicker(
  page: Page,
  files: readonly PickerInput[],
  indexedDbAvailable = true,
  denyPermission = false,
  delayMainRead = false,
): Promise<void> {
  const folderName = `TkrTest-${randomUUID()}`;
  await page.addInitScript(async ({ files: inputs, indexedDbAvailable: canPersist, denyPermission: deny, delayMainRead: delay, folderName: name }: BrowserPickerSetup & { readonly folderName: string }) => {
    let delayed = false;
    let armed = false;
    if (delay) {
      const originalGetFile = FileSystemFileHandle.prototype.getFile;
      const gate = new Promise<void>((release) => { (window as ProofWindow).__tkrReleaseSlowRead = release; });
      FileSystemFileHandle.prototype.getFile = async function () {
        if (armed && !delayed && this.name.toLowerCase().endsWith(".gam")) {
          delayed = true;
          (window as ProofWindow).__tkrSlowReadStarted = true;
          await gate;
        }
        return originalGetFile.call(this);
      };
    }
    const storage = await navigator.storage.getDirectory();
    const root = await storage.getDirectoryHandle(name, { create: true });
    for (const input of inputs) {
      const parts = input.path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
      if ((await file.getFile()).size > 0) continue;
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(input.bytes));
      await writable.close();
    }
    (window as ProofWindow).__tkrWriteTestFile = async (path, bytes) => {
      const parts = path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part, { create: true });
      const file = await parent.getFileHandle(parts.at(-1)!, { create: true });
      const writable = await file.createWritable();
      await writable.write(new Uint8Array(bytes));
      await writable.close();
    };
    (window as ProofWindow).__tkrDeleteTestFile = async (path) => {
      const parts = path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
      await parent.removeEntry(parts.at(-1)!);
    };
    const originalGetFile = FileSystemFileHandle.prototype.getFile;
    (window as ProofWindow).__tkrDenyFileRead = (target, successfulReadsAllowed = 0) => {
      let remainingSuccessfulReads = successfulReadsAllowed;
      Object.defineProperty(FileSystemFileHandle.prototype, "getFile", {
        configurable: true,
        value: async function (this: FileSystemFileHandle): Promise<File> {
          if (this.name === target) {
            if (remainingSuccessfulReads === 0) throw new DOMException("Permission denied", "NotAllowedError");
            remainingSuccessfulReads -= 1;
          }
          return originalGetFile.call(this);
        },
      });
    };
    const originalCreateWritable = FileSystemFileHandle.prototype.createWritable;
    const deniedWrites = new Set<string>();
    const writeGates = new Map<string, { requested: boolean; wait: Promise<void>; release: () => void }>();
    Reflect.set(window, "__tkrHoldTestFileWrite", (target: string) => {
      let release!: () => void;
      const gate = { requested: false, wait: new Promise<void>((resolve) => { release = resolve; }), release };
      writeGates.set(target, gate);
    });
    Reflect.set(window, "__tkrTestFileWriteRequested", (target: string) => writeGates.get(target)?.requested ?? false);
    Reflect.set(window, "__tkrReleaseTestFileWrite", (target: string) => {
      const gate = writeGates.get(target);
      if (gate !== undefined) {
        writeGates.delete(target);
        gate.release();
      }
    });
    Object.defineProperty(FileSystemFileHandle.prototype, "createWritable", {
      configurable: true,
      value: async function (this: FileSystemFileHandle, ...args: Parameters<typeof originalCreateWritable>) {
        if (deniedWrites.has(this.name)) throw new DOMException("Permission denied", "NotAllowedError");
        const gate = writeGates.get(this.name);
        if (gate !== undefined) {
          gate.requested = true;
          await gate.wait;
        }
        return originalCreateWritable.apply(this, args);
      },
    });
    (window as ProofWindow).__tkrDenyFileWrite = (target) => { deniedWrites.add(target); };
    (window as ProofWindow).__tkrAllowFileWrite = (target) => { deniedWrites.delete(target); };
    armed = true;

    if (!canPersist) {
      Object.defineProperty(indexedDB, "open", { configurable: true, value: () => { throw new DOMException("Storage blocked", "SecurityError"); } });
    }
    if (deny) {
      Object.defineProperty(FileSystemHandle.prototype, "requestPermission", { configurable: true, value: async () => "denied" });
    }
    Object.defineProperty(window, "showDirectoryPicker", { configurable: true, value: async () => root });
    (window as ProofWindow).__tkrTestFolder = root;
    Reflect.set(window, "__tkrPickerReady", true);
  }, { files, indexedDbAvailable, denyPermission, delayMainRead, folderName });
}

async function waitForFolderPicker(page: Page): Promise<void> {
  await page.waitForFunction(() => (window as ProofWindow).__tkrTestFolder !== undefined);
}

test("browser host upgrades the pinned original minor-2 board and runs its reopened pixel-coordinate copy", async ({ page }) => {
  const fixturePath = fileURLToPath(new URL("../../../fixtures/legacy/Caoquest/Boards/red.brd", import.meta.url));
  test.skip(!existsSync(fixturePath), "Run pnpm fixtures:fetch to use the pinned original minor-2 board; no source game files are committed.");
  const sourcePath = "Game/Example/Boards/red.brd";
  const copyPath = "Game/Example/Boards/red.upgraded.brd";
  const original = new Uint8Array(readFileSync(fixturePath));
  expect(createHash("sha256").update(original).digest("hex")).toBe("ef946b9671bcc83091e9264d8e318e1be05ce27c8fd4adc61fefaec31f813d62");
  const raw = readPreVectorBoard(new BinaryReader(original, sourcePath));
  expect(raw.ok).toBe(true);
  if (!raw.ok) throw new Error(raw.error.message);
  expect([raw.value.major, raw.value.minor, raw.value.sizeX, raw.value.sizeY, raw.value.sizeL]).toEqual([2, 2, 19, 14, 8]);
  expect(Object.fromEntries([...new Set(raw.value.tileMatrix.map((cell) => cell.tileType))].sort((a, b) => a - b)
    .map((type) => [type, raw.value.tileMatrix.filter((cell) => cell.tileType === type).length]))).toEqual({ 0: 2007, 1: 85, 2: 36 });
  expect(raw.value.programs).toHaveLength(501);
  expect(raw.value.programs.filter(({ file }) => file.length > 0)).toHaveLength(24);
  expect(raw.value.programs.slice(0, 2)).toMatchObject([
    { file: "warp00000002.prg", x: 17, y: 5, layer: 1 },
    { file: "talktored.prg", x: 9, y: 5, layer: 1 },
  ]);
  expect(raw.value.sprites).toHaveLength(11);
  expect(raw.value.sprites.filter(({ file }) => file.length > 0)).toHaveLength(2);
  expect(raw.value.sprites.filter(({ file }) => file.length > 0).slice(0, 2)).toMatchObject([
    { file: "gem.itm", x: 17, y: 3, layer: 1 },
    { file: "red.itm", x: 3, y: 7, layer: 1 },
  ]);
  expect(raw.value.tileMatrix.filter((cell) => cell.r !== 0 || cell.g !== 0 || cell.b !== 0)).toEqual([
    { lutIndex: 26, r: -26, g: -26, b: -26, tileType: 2 },
    { lutIndex: 5, r: -26, g: -26, b: -26, tileType: 2 },
  ]);

  // Board tile 7 uses tileset entry 6, under the fetched board's explicit (2, 2) runner start.
  const tileCount = 218;
  const tilesetBytes = new Uint8Array(6 + tileCount * 1024);
  const tilesetHeader = new DataView(tilesetBytes.buffer);
  tilesetHeader.setUint16(0, 20, true);
  tilesetHeader.setUint16(2, tileCount, true);
  tilesetHeader.setUint16(4, 3, true);
  for (let tile = 0; tile < tileCount; tile += 1) {
    for (let y = 0; y < 32; y += 1) {
      for (let x = 0; x < 32; x += 1) tilesetBytes[6 + tile * 1024 + y * 32 + x] = ((Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? 42 : 213);
    }
  }

  const scriptPath = "Game/Example/Prg/warp00000002.prg";
  const scriptBytes = Array.from(new TextEncoder().encode("// Authored sentinel; board coordinate upgrade must not rewrite this external script.\n"));
  const programFiles = [...new Set(raw.value.programs.map(({ file }) => file).filter((file) => file.length > 0))]
    .map((file) => ({ path: `Game/Example/Prg/${file}`, bytes: file === "warp00000002.prg" ? scriptBytes : [] }));
  const midi = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 4, 0, 0xff, 0x2f, 0];
  await installFolderPicker(page, [
    { path: "Main/example.gam", bytes: validMain },
    { path: sourcePath, bytes: Array.from(original) },
    { path: "Game/Example/Tiles/forest_set.tst", bytes: Array.from(tilesetBytes) },
    { path: "Game/Example/Chrs/ada.tem", bytes: Array.from(readFileSync(new URL("../../../docs/spec/examples/game/Game/Example/Chrs/ada.tem", import.meta.url))) },
    { path: "Game/Example/Item/gem.itm", bytes: validItem },
    { path: "Game/Example/Item/red.itm", bytes: validItem },
    { path: "Game/Example/Music/Town.mid", bytes: midi },
    ...programFiles,
  ]);
  await page.goto("/tools/browser/editor-web/index.html");
  await waitForFolderPicker(page);
  await page.getByRole("button", { name: "Open project folder" }).click();
  await expect(page.getByLabel("Game title")).toBeVisible();
  for (const name of ["Game", "Example", "Boards"]) {
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await page.getByRole("treeitem", { name: `${name}, folder, closed`, exact: true }).press("ArrowRight");
  }

  const openUpgrade = async () => {
    await page.keyboard.press("Control+Shift+P");
    const search = page.getByRole("combobox", { name: "Search commands and files" });
    await search.fill("Upgrade a pre-vector board");
    await search.press("Enter");
  };
  await openUpgrade();
  const boardPicker = page.getByRole("dialog").filter({ hasText: "Choose a board to upgrade" });
  await boardPicker.getByRole("button", { name: sourcePath, exact: true }).click();
  const cancelledPreview = page.getByRole("dialog").filter({ hasText: `Upgrade pre-vector board: ${sourcePath}?` });
  await expect(cancelledPreview).toContainText("19 × 14 tiles across 8 layer(s), 2128 stored tile cells, 32 vectors, 24 programs, 2 sprites, and 1 shading layer(s).");
  await cancelledPreview.getByRole("button", { name: "Cancel", exact: true }).click();
  const cancelledState = await evaluateStoredRead(page, async ({ sourceName, destinationName }) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const boards = await (await (await root.getDirectoryHandle("Game")).getDirectoryHandle("Example")).getDirectoryHandle("Boards");
    const sourceBytes = new Uint8Array(await (await (await boards.getFileHandle(sourceName)).getFile()).arrayBuffer());
    let destinationExists = false;
    try {
      await boards.getFileHandle(destinationName);
      destinationExists = true;
    } catch {
      // An absent destination is the expected cancellation result.
    }
    return { sourceBytes: [...sourceBytes], destinationExists };
  }, { sourceName: sourcePath.split("/").at(-1)!, destinationName: copyPath.split("/").at(-1)! });
  expect(cancelledState.sourceBytes).toEqual([...original]);
  expect(cancelledState.destinationExists).toBe(false);
  await openUpgrade();
  const acceptedPicker = page.getByRole("dialog").filter({ hasText: "Choose a board to upgrade" });
  await acceptedPicker.getByRole("button", { name: sourcePath, exact: true }).click();
  const preview = page.getByRole("dialog").filter({ hasText: `Upgrade pre-vector board: ${sourcePath}?` });
  await expect(preview).toContainText("19 × 14 tiles across 8 layer(s), 2128 stored tile cells, 32 vectors, 24 programs, 2 sprites, and 1 shading layer(s).");
  await expect(preview).toContainText("vector 1 points [32,0; 352,0; 352,32; 32,32]");
  await expect(preview).toContainText('program 1 "warp00000002.prg" points [512,128; 544,128; 544,160; 512,160]');
  await expect(preview).toContainText("sprite 1 gem.itm at 528,95, layer 1");
  await expect(preview).toContainText("shade records [16:0,0,0; 1:-26,-26,-26; 77:0,0,0; 1:-26,-26,-26]");
  await preview.getByRole("button", { name: "Choose copy destination…", exact: true }).click();
  const saveDialog = page.getByRole("dialog", { name: `Save ${sourcePath} as` });
  await saveDialog.getByRole("textbox").fill(copyPath);
  await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("tab", { name: copyPath, exact: true })).toBeVisible();

  const disk = await evaluateStoredRead(page, async ({ source, destination }) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const read = async (path: string) => {
      const parts = path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
      const file = await parent.getFileHandle(parts.at(-1)!);
      return [...new Uint8Array(await (await file.getFile()).arrayBuffer())];
    };
    return { source: await read(source), destination: await read(destination) };
  }, { source: sourcePath, destination: copyPath });
  expect(disk.source).toEqual([...original]);
  const decoded = decodeBoard(new Uint8Array(disk.destination));
  expect(decoded.ok).toBe(true);
  if (!decoded.ok) throw new Error(decoded.error.message);
  expect(decoded.value.layout).toBe("vector");
  expect(decoded.value.board).toMatchObject({
    coordType: 0,
    sizeX: 19,
    sizeY: 14,
    sizeL: 8,
    tileMatrix: expect.arrayContaining([1, 2, 6, 12]),
  });
  expect(decoded.value.board.tileMatrix.slice(0, 8)).toEqual([1, 2, 6, 6, 6, 12, 2, 6]);
  expect(decoded.value.board.vectors.length).toBe(32);
  expect(decoded.value.board.vectors[0]).toMatchObject({ type: 2, attributes: 1, closed: -1, points: [{ x: 32, y: 0 }, { x: 352, y: 0 }, { x: 352, y: 32 }, { x: 32, y: 32 }] });
  expect(decoded.value.board.programs).toHaveLength(24);
  expect(decoded.value.board.programs[0]).toMatchObject({ program: "warp00000002.prg", points: [{ x: 512, y: 128 }, { x: 544, y: 128 }, { x: 544, y: 160 }, { x: 512, y: 160 }] });
  expect(decoded.value.board.programs[1]).toMatchObject({ program: "talktored.prg", points: [{ x: 256, y: 128 }, { x: 288, y: 128 }, { x: 288, y: 160 }, { x: 256, y: 160 }] });
  expect(decoded.value.board.sprites).toMatchObject([
    { itemFile: "gem.itm", x: 528, y: 95, layer: 1 },
    { itemFile: "red.itm", x: 80, y: 223, layer: 1 },
  ]);
  expect(decoded.value.board.shadeLayers[0]?.records.slice(0, 5)).toEqual([
    { runCount: 16, r: 0, g: 0, b: 0 },
    { runCount: 1, r: -26, g: -26, b: -26 },
    { runCount: 77, r: 0, g: 0, b: 0 },
    { runCount: 1, r: -26, g: -26, b: -26 },
    { runCount: 171, r: 0, g: 0, b: 0 },
  ]);

  await page.getByRole("tab", { name: copyPath, exact: true }).click();
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Close Tab/i }).click();
  await expect(page.getByRole("tab", { name: copyPath, exact: true })).toHaveCount(0);
  await page.getByRole("treeitem").filter({ hasText: "red.upgraded.brd" }).dblclick();
  await expect(page.getByRole("tab", { name: copyPath, exact: true })).toBeVisible();
  await page.getByRole("treeitem", { name: "Prg, folder, closed", exact: true }).press("ArrowRight");
  await page.getByRole("treeitem", { name: /^warp00000002\.prg, program editor/ }).dblclick();
  const scriptEditor = page.locator(".monaco-editor");
  const readPathBytes = async (path: string): Promise<number[]> => await evaluateStoredRead(page, async (filePath) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const parts = filePath.split("/");
    let parent = root;
    for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
    return [...new Uint8Array(await (await (await parent.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer())];
  }, path);
  const pathExists = async (path: string): Promise<boolean> => await page.evaluate(async (filePath) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const parts = filePath.split("/");
    let parent = root;
    try {
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
      await parent.getFileHandle(parts.at(-1)!);
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return false;
      throw error;
    }
  }, path);
  const dismissScriptWriteFailure = async (): Promise<void> => {
    const failure = page.getByRole("dialog").filter({ hasText: "warp00000002.prg" });
    if (await failure.isVisible()) await failure.getByRole("button", { name: "OK", exact: true }).click();
  };
  const scriptBytesBeforeUpgrade = await readPathBytes(scriptPath);
  await page.evaluate((name) => (window as ProofWindow).__tkrDenyFileWrite?.(name), scriptPath.split("/").at(-1)!);
  const assertPendingScript = async (): Promise<void> => {
    await dismissScriptWriteFailure();
    await page.getByRole("tab", { name: scriptPath }).click();
    await dismissScriptWriteFailure();
    await expect(scriptEditor.locator(".view-lines")).toContainText("Pending authored edit");
    await expectUnsaved(page);
    expect(await readPathBytes(scriptPath)).toEqual(scriptBytesBeforeUpgrade);
    await page.getByRole("tab", { name: copyPath, exact: true }).click();
    await dismissScriptWriteFailure();
  };
  await page.getByRole("tab", { name: copyPath, exact: true }).click();

  const setupButton = page.getByRole("group", { name: "Run" }).getByRole("button", { name: "New run setup" });
  await setupButton.click();
  const setup = page.getByRole("dialog", { name: "New run setup" });
  await setup.getByRole("tab", { name: "Test board", exact: true }).click();
  await expect(setup.getByRole("combobox", { name: "Board", exact: true })).toHaveValue(copyPath);
  await setup.getByRole("spinbutton", { name: "Column", exact: true }).fill("2");
  await setup.getByRole("spinbutton", { name: "Row", exact: true }).fill("2");
  await setup.getByRole("listbox", { name: "Party", exact: true }).selectOption("Game/Example/Chrs/ada.tem");
  await setup.getByRole("button", { name: "Test board", exact: true }).click();
  const runner = page.frameLocator('iframe[title="Running game"]');
  await expect(runner.locator("#screen")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Running game"]');
    const live = (frame?.contentWindow as unknown as { __live?: { board: string | null } } | null)?.__live;
    return live?.board?.toLowerCase() ?? "";
  }), { timeout: 30_000 }).toContain("red.upgraded.brd");
  const run = await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Running game"]');
    return (frame?.contentWindow as unknown as { __live?: { player: { x: number; y: number } | null; stateHash: string } } | null)?.__live ?? null;
  });
  expect(run?.player).toEqual({ x: 48, y: 63 });
  expect(run?.stateHash).toMatch(/^[a-f0-9]{16}$/);
  const assertAuthoredTilePixels = async (): Promise<void> => {
    // The runner draws on its own frames, so a single read can land on a partly drawn buffer (#3504).
    // Re-read until both colours pass, within a bounded, backed-off window; the threshold is unchanged.
    await expect(async () => {
      const colors = await page.evaluate(() => {
        const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Running game"]');
        const screen = frame?.contentDocument?.querySelector<HTMLCanvasElement>("#screen");
        const gl = screen?.getContext("webgl2");
        if (!screen || !gl) return null;
        const width = gl.drawingBufferWidth;
        const height = gl.drawingBufferHeight;
        const pixels = new Uint8Array(width * height * 4);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let orange = 0;
        let olive = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          if (pixels[index] === 255 && pixels[index + 1] === 128 && pixels[index + 2] === 0) orange += 1;
          if (pixels[index] === 56 && pixels[index + 1] === 64 && pixels[index + 2] === 32) olive += 1;
        }
        return { orange, olive };
      });
      expect(colors?.orange, "the authored palette-42 tile pixels must be rendered").toBeGreaterThan(10_000);
      expect(colors?.olive, "the authored palette-213 tile pixels must be rendered").toBeGreaterThan(10_000);
    }).toPass({ timeout: 15_000, intervals: [100, 250, 500, 1_000] });
  };
  await assertAuthoredTilePixels();
  // This run has proved the upgraded board. Release it before the independent authoring checks:
  // rendering an inactive game throughout conversion competes with the editor on CI (#3597).
  const stopRun = async (): Promise<void> => {
    await page.getByRole("group", { name: "Run", exact: true }).getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.locator('iframe[title="Running game"]')).toHaveCount(0);
  };
  await stopRun();
  await page.getByRole("tab", { name: scriptPath }).click();
  await scriptEditor.locator(".view-line").first().click();
  await page.keyboard.press("Control+A");
  await page.keyboard.type("// Pending authored edit; cancellation and copy-write failure must leave it open.\n");
  await expect(scriptEditor.locator(".view-lines")).toContainText("Pending authored edit");
  await expectUnsaved(page);
  await dismissScriptWriteFailure();
  expect(await readPathBytes(scriptPath)).toEqual(scriptBytesBeforeUpgrade);
  await page.getByRole("tab", { name: copyPath, exact: true }).click();
  await dismissScriptWriteFailure();
  if (await page.locator(".tkr-board-actions > button").getAttribute("aria-expanded") !== "true") await page.locator(".tkr-board-actions > button").click(); // More board actions is a menu since #2978.
  await page.getByRole("menuitem", { name: "Convert Tile Coordinates", exact: true }).click();
  const coordinatePreview = page.getByRole("dialog").filter({ hasText: "Convert tile coordinates to pixels" });
  await expect(coordinatePreview).toBeVisible();
  await expect(coordinatePreview).toContainText("script coordinate unit to pixels");
  const cancelledPixelPath = "Game/Example/Boards/red.cancelled.brd";
  await coordinatePreview.getByRole("button", { name: "Choose copy destination…", exact: true }).click();
  const cancelledPixelDialog = page.getByRole("dialog", { name: `Save ${copyPath} as` });
  await expect(cancelledPixelDialog).toBeVisible();
  await cancelledPixelDialog.getByRole("textbox").fill(cancelledPixelPath);
  await cancelledPixelDialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("tab", { name: cancelledPixelPath, exact: true })).toHaveCount(0);
  expect(await pathExists(cancelledPixelPath)).toBe(false);
  if (await coordinatePreview.isVisible()) await coordinatePreview.getByRole("button", { name: "Cancel", exact: true }).click();
  await assertPendingScript();
  const reopenCoordinatePreview = async () => {
    if (!await coordinatePreview.isVisible()) {
      if (await page.locator(".tkr-board-actions > button").getAttribute("aria-expanded") !== "true") await page.locator(".tkr-board-actions > button").click(); // More board actions is a menu since #2978.
      await page.getByRole("menuitem", { name: "Convert Tile Coordinates", exact: true }).click();
    }
    await expect(coordinatePreview).toBeVisible();
  };
  await reopenCoordinatePreview();
  const failedPixelPath = "Game/Example/Boards/red.failed-write.brd";
  await page.evaluate((name) => (window as ProofWindow).__tkrDenyFileWrite?.(name), failedPixelPath.split("/").at(-1)!);
  await coordinatePreview.getByRole("button", { name: "Choose copy destination…", exact: true }).click();
  const failedPixelDialog = page.getByRole("dialog", { name: `Save ${copyPath} as` });
  await failedPixelDialog.getByRole("textbox").fill(failedPixelPath);
  await failedPixelDialog.getByRole("button", { name: "Save", exact: true }).click();
  const failedWriteNotice = page.getByRole("dialog").filter({ hasText: /Could not write .*red\.failed-write\.brd/ });
  await expect(failedWriteNotice).toBeVisible();
  await expect(failedWriteNotice).toContainText("A destination may remain");
  await expect(failedWriteNotice).toContainText("cannot prove that this write created it");
  await failedWriteNotice.getByRole("button", { name: "OK", exact: true }).click();
  expect(await pathExists(failedPixelPath)).toBe(true);
  expect(await readPathBytes(failedPixelPath)).toEqual([]);
  if (await coordinatePreview.isVisible()) await coordinatePreview.getByRole("button", { name: "Cancel", exact: true }).click();
  await assertPendingScript();
  expect(await readPathBytes(scriptPath)).toEqual(scriptBytesBeforeUpgrade);
  await page.evaluate((name) => (window as ProofWindow).__tkrAllowFileWrite?.(name), scriptPath.split("/").at(-1)!);
  await page.getByRole("tab", { name: scriptPath }).click();
  await page.keyboard.press("Control+S");
  await expectSaved(page);
  const savedScriptBytes = await readPathBytes(scriptPath);
  expect(new TextDecoder().decode(new Uint8Array(savedScriptBytes))).toContain("Pending authored edit");
  await page.getByRole("tab", { name: copyPath, exact: true }).click();
  await reopenCoordinatePreview();
  await coordinatePreview.getByRole("button", { name: "Choose copy destination…", exact: true }).click();
  const pixelCopyPath = "Game/Example/Boards/red.pixels.brd";
  const pixelSaveDialog = page.getByRole("dialog", { name: `Save ${copyPath} as` });
  await pixelSaveDialog.getByRole("textbox").fill(pixelCopyPath);
  await pixelSaveDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("tab", { name: pixelCopyPath, exact: true })).toBeVisible();

  await expect.poll(async () => {
    try {
      const savedBytes = await evaluateStoredRead(page, async (path) => {
        const root = (window as ProofWindow).__tkrTestFolder;
        if (!root) throw new Error("The owned browser folder is missing.");
        const parts = path.split("/");
        let parent = root;
        for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
        return [...new Uint8Array(await (await (await parent.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer())];
      }, pixelCopyPath);
      const saved = decodeBoard(new Uint8Array(savedBytes));
      return saved.ok ? saved.value.board.coordType & 4 : 0;
    } catch {
      return 0;
    }
  }, { timeout: 30_000 }).toBe(4);
  const pixelCopyBytes = await evaluateStoredRead(page, async (path) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const parts = path.split("/");
    let parent = root;
    for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
    return [...new Uint8Array(await (await (await parent.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer())];
  }, pixelCopyPath);
  const pixels = decodeBoard(new Uint8Array(pixelCopyBytes));
  expect(pixels.ok).toBe(true);
  if (!pixels.ok) throw new Error(pixels.error.message);
  expect(pixels.value.layout).toBe("vector");
  expect(pixels.value.board.coordType & 4).toBe(4);
  expect(pixels.value.board.sizeX).toBe(decoded.value.board.sizeX);

  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Close Tab/i }).click();
  await expect(page.getByRole("tab", { name: pixelCopyPath, exact: true })).toHaveCount(0);
  await page.getByRole("treeitem").filter({ hasText: "red.pixels.brd" }).dblclick();
  await expect(page.getByRole("tab", { name: pixelCopyPath, exact: true })).toBeVisible();
  await setupButton.click();
  const pixelSetup = page.getByRole("dialog", { name: "New run setup" });
  await pixelSetup.getByRole("tab", { name: "Test board", exact: true }).click();
  await expect(pixelSetup.getByRole("combobox", { name: "Board", exact: true })).toHaveValue(pixelCopyPath);
  await pixelSetup.getByRole("spinbutton", { name: "Column", exact: true }).fill("2");
  await pixelSetup.getByRole("spinbutton", { name: "Row", exact: true }).fill("2");
  await pixelSetup.getByRole("listbox", { name: "Party", exact: true }).selectOption("Game/Example/Chrs/ada.tem");
  await pixelSetup.getByRole("button", { name: "Test board", exact: true }).click();
  await expect(runner.locator("#screen")).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Running game"]');
    const live = (frame?.contentWindow as unknown as { __live?: { board: string | null } } | null)?.__live;
    return live?.board?.toLowerCase() ?? "";
  }), { timeout: 30_000 }).toContain("red.pixels.brd");
  const pixelRun = await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Running game"]');
    return (frame?.contentWindow as unknown as { __live?: { player: { x: number; y: number } | null; stateHash: string } } | null)?.__live ?? null;
  });
  expect(pixelRun?.player).toEqual({ x: 2, y: 2 });
  expect(pixelRun?.stateHash).toMatch(/^[a-f0-9]{16}$/);
  await assertAuthoredTilePixels();
  // Release the active runner before the final backing-store snapshot; its runtime file reads can hold the browser
  // provider's per-file read path while the proof is checking the persisted source, conversion copies, and script.
  await stopRun();
  const finalFiles = await evaluateStoredRead(page, async ({ source, upgraded, pixelCopy, script }) => {
    const root = (window as ProofWindow).__tkrTestFolder;
    if (!root) throw new Error("The owned browser folder is missing.");
    const read = async (path: string) => {
      const parts = path.split("/");
      let parent = root;
      for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
      return [...new Uint8Array(await (await (await parent.getFileHandle(parts.at(-1)!)).getFile()).arrayBuffer())];
    };
    return {
      source: await read(source),
      upgraded: await read(upgraded),
      pixelCopy: await read(pixelCopy),
      script: await read(script),
    };
  }, { source: sourcePath, upgraded: copyPath, pixelCopy: pixelCopyPath, script: scriptPath });
  expect(finalFiles.source).toEqual(disk.source);
  expect(finalFiles.upgraded).toEqual(disk.destination);
  expect(finalFiles.pixelCopy).toEqual(pixelCopyBytes);
  expect(finalFiles.script).toEqual(savedScriptBytes);
});
