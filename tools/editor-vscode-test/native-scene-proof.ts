import { BinaryReader, readBoard, writeBoard } from "@tk-reawakened/core";
import { encodeScenePng } from "@tk-reawakened/editor-model";
import { NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES, NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH } from "./native-artwork-source-proof.ts";
import type { expect as playwrightExpect, Frame, Page } from "@playwright/test";
import { openNativeQuickOpenFile } from "./native-quick-open.ts";

type Expect = typeof playwrightExpect;
export const NATIVE_SCENE_PROOF_PATH = "Boards/terrain-proof.tkrscn";
/** The one line the proof rewrites: the same recipe with a single rule that covers every neighbourhood. */
export const NATIVE_SCENE_RULES_BEFORE = "rules: [{id: east, when: {e: same}, use: {tile: Tiles/roles-water.tkrtle}}]";
export const NATIVE_SCENE_RULES_AFTER = "rules: [{id: any, when: {}, use: {tile: Tiles/roles-water.tkrtle}}]";
/** A second scene, and the minimal recipe it reads, for the roles-refresh proof (#3533). */
export const NATIVE_ROLES_SCENE_PATH = "Boards/roles-proof.tkrscn";
export const NATIVE_SCENE_RECIPE = `contract: tileset
version: 1.0.0-pre.2
name: Roles
expects: {projection: 2d, cellSize: [32, 32]}
tiles: [{tile: Tiles/roles-water.tkrtle}, {tile: Tiles/roles-bank.tkrtle}]
terrains:
  - id: shore
    name: Shore
    resolver: {provider: builtin, id: neighbour-match, version: 1.0.0}
    neighbours: cardinal-4
    coverage: partial
    sync: independent
    ${NATIVE_SCENE_RULES_BEFORE}
outputBinding: {target: Tiles/roles.tst, detail: 1, slots: [{slot: 1, tile: Tiles/roles-water.tkrtle}, {slot: 2, tile: Tiles/roles-bank.tkrtle}]}
`;
export const NATIVE_ROLES_SCENE = `contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: 4, height: 3}
floors: [{id: ground}]
terrainRegions:
  - id: water
    floor: ground
    terrain: {tileset: Tiles/roles.tkrtst, terrain: shore}
    coverage: {shape: tile-grid, spans: [[0, 0, 2]]}
start: {x: 16, y: 31, floor: ground}
`;
const MANAGED_SCENE_PATH = "Boards/managed-proof.tkrscn";
const MANAGED_BOARD_PATH = "Boards/managed-proof.brd";
const MANAGED_TILESET_OUTPUT_PATH = "Tiles/managed-proof.tst";
const MANAGED_SOURCE_PATH = "Art/managed-proof.tkrart";
const MANAGED_TILE_PATH = "Tiles/managed-proof.tkrtle";
const MANAGED_TILESET_PATH = "Tiles/managed-proof.tkrtst";
const MANAGED_SOURCE = `contract: artwork-source
version: 1.0.0-pre.1
canvas: [32, 32]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: pixel, name: Pixel}]
frames:
  - id: still
    name: Still
    durationMs: 100
    cels: [{layer: ink, png: ${NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH}, offset: [0, 0]}]
    regions: [{region: pixel, rect: [0, 0, 32, 32]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
`;
const MANAGED_TILE = `contract: tile
version: 1.0.0-pre.1
name: Managed proof
projection: 2d
role: floor
visual: {transparent: {mode: alpha}, sample: {source: ${MANAGED_SOURCE_PATH}, frame: still, region: pixel}}
`;
const MANAGED_TILESET = `contract: tileset
version: 1.0.0-pre.2
name: Managed proof
expects: {projection: 2d, cellSize: [32, 32]}
tiles: [{tile: ${MANAGED_TILE_PATH}}]
terrains:
  - id: managed
    name: Managed
    resolver: {provider: builtin, id: neighbour-match, version: 1.0.0}
    neighbours: cardinal-4
    coverage: partial
    sync: independent
    rules: [{id: any, when: {}, use: {tile: ${MANAGED_TILE_PATH}}}]
outputBinding: {target: ${MANAGED_TILESET_OUTPUT_PATH}, detail: 1, slots: [{slot: 1, tile: ${MANAGED_TILE_PATH}}]}
`;
const MANAGED_SCENE = `contract: scene
version: 1.0.0-pre.2
projection: 2d
size: {width: 1, height: 1}
floors: [{id: ground}]
terrainRegions: [{id: patch, floor: ground, terrain: {tileset: ${MANAGED_TILESET_PATH}, terrain: managed}, coverage: {shape: tile-grid, spans: [[0, 0, 1]]}}]
start: {x: 16, y: 31, floor: ground}
`;
export const NATIVE_MANAGED_SCENE_PROOF_FIXTURE = {
  scenePath: MANAGED_SCENE_PATH,
  sourcePath: MANAGED_SOURCE_PATH,
  tilesetPath: MANAGED_TILESET_PATH,
  files: {
    [MANAGED_SCENE_PATH]: new TextEncoder().encode(MANAGED_SCENE),
    [MANAGED_SOURCE_PATH]: new TextEncoder().encode(MANAGED_SOURCE),
    [MANAGED_TILE_PATH]: new TextEncoder().encode(MANAGED_TILE),
    [MANAGED_TILESET_PATH]: new TextEncoder().encode(MANAGED_TILESET),
    [NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH]: NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES,
  },
};
const boardPath = "Boards/terrain-proof.brd";
export async function runVscodeNativeSceneProof(page: Page, expect: Expect, workbenchUrl: string, readBacking: (path: string) => Promise<Uint8Array>, writeBacking: (path: string, bytes: Uint8Array) => Promise<void>, readSceneInputManifests: () => Promise<readonly string[]>, original: Uint8Array): Promise<void> {
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
  const editor = async (): Promise<Frame> => {
    let found: Frame | undefined;
    await expect.poll(async () => {
      for (const frame of page.frames()) {
        if (!await frame.getByRole("main", { name: "Native scene" }).isVisible().catch(() => false)) continue;
        let visible = true;
        for (let ancestor: Frame | null = frame; ancestor !== null && ancestor.parentFrame() !== null; ancestor = ancestor.parentFrame()) {
          const element = await ancestor.frameElement().catch(() => null);
          if (element === null || !await element.isVisible().catch(() => false)) { visible = false; break; }
        }
        if (visible) { found = frame; return true; }
      }
      return false;
    }, { timeout: 30_000 }).toBe(true);
    if (found === undefined) throw new Error("The native scene terrain editor did not open");
    return found;
  };
  const command = async (title: string): Promise<void> => {
    await page.keyboard.press("ControlOrMeta+Shift+P");
    const widget = page.locator(".quick-input-widget");
    const input = widget.locator("input:visible");
    await expect(input).toHaveCount(1);
    await input.fill(`>${title}`);
    await page.getByRole("option", { name: new RegExp(`^${title}(?:,|$)`) }).first().click();
    await expect(widget).toBeHidden();
  };
  const assertBuiltBoard = async (expectedTile: number): Promise<void> => {
    await expect.poll(async () => {
      const bytes = await readBacking(boardPath).catch((error: unknown) => {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return null;
        throw error;
      });
      if (bytes === null) return null;
      const board = readBoard(new BinaryReader(bytes));
      return board.ok ? { first: board.value.tileMatrix[0], count: board.value.tileMatrix.length, start: board.value.properties.start } : null;
    }).toMatchObject({ first: expectedTile, count: 4, start: { x: 16, y: 31, layer: 1 } });
  };
  await openNativeQuickOpenFile(page, expect, NATIVE_SCENE_PROOF_PATH);
  const sceneTab = page.getByRole("tab").filter({ hasText: "terrain-proof.tkrscn" }).first();
  await expect(sceneTab).toBeVisible();
  let view: Frame;
  try { view = await editor(); }
  catch (cause) {
    const frames = await Promise.all(page.frames().map(async (frame) => ({
      url: new URL(frame.url()).pathname,
      status: await frame.locator("#root").innerText({ timeout: 500 }).catch(() => null),
    })));
    throw new Error(`Native terrain editor did not open: ${JSON.stringify(frames)}`, { cause });
  }
  await expect(view.getByRole("grid", { name: "Scene cells" })).toBeVisible();
  await view.getByRole("button", { name: "Preview build", exact: true }).click();
  await expect(view.getByRole("img", { name: "Compiled scene preview" })).toBeVisible();
  await expect(readBacking(boardPath)).rejects.toMatchObject({ code: "ENOENT" });
  await view.getByRole("radio", { name: "Manual empty" }).check();
  await view.getByRole("gridcell").first().getByRole("button").click();
  await expect(sceneTab).toHaveClass(/dirty/);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(sceneTab).not.toHaveClass(/dirty/);
  await expect.poll(async () => new TextDecoder().decode(await readBacking(NATIVE_SCENE_PROOF_PATH))).not.toBe(new TextDecoder().decode(original));
  await assertBuiltBoard(0);

  await view.getByRole("radio", { name: "Clear override" }).check();
  await view.getByRole("gridcell").first().getByRole("button").click();
  await expect(view.getByRole("gridcell").first().getByRole("button")).toHaveAccessibleName("Cell 0, 0: base");
  await expect(sceneTab).toHaveClass(/dirty/);
  await command("Test: Save All Workbench Editors");
  await expect(sceneTab).not.toHaveClass(/dirty/);
  await assertBuiltBoard(1);
  const savedScene = new TextDecoder().decode(await readBacking(NATIVE_SCENE_PROOF_PATH));
  expect(savedScene).toContain("tileOverrides");

  await view.getByRole("radio", { name: "Manual empty" }).check();
  await view.getByRole("gridcell").first().getByRole("button").click();
  await expect(sceneTab).toHaveClass(/dirty/);
  await view.getByRole("button", { name: "Play", exact: true }).click();
  const mainOption = page.getByRole("option", { name: /Main\/example\.gam/ });
  const rootOption = page.getByRole("option", { name: /Workspace root \(package layout\)/ });
  await expect.poll(async () => await mainOption.isVisible().catch(() => false) || await rootOption.isVisible().catch(() => false)).toBe(true);
  if (await mainOption.isVisible().catch(() => false)) await mainOption.click();
  await expect(rootOption).toBeVisible();
  await rootOption.click();
  await assertBuiltBoard(0);
  let player: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) if (await frame.locator("#screen").count().catch(() => 0) > 0) { player = frame; return true; }
    return false;
  }, { timeout: 30_000 }).toBe(true);
  if (player === undefined) throw new Error("The scene-play workbench frame did not open");
  await expect.poll(async () => await player!.evaluate(() => Reflect.get(window, "__live") as { board: string | null } | undefined)).toMatchObject({ board: expect.stringContaining("terrain-proof.brd") });

  await sceneTab.click();
  view = await editor();
  const sourceBeforeRecovery = await readBacking(NATIVE_SCENE_PROOF_PATH);
  const prior = readBoard(new BinaryReader(await readBacking(boardPath)));
  if (!prior.ok) throw new Error(prior.error.message);
  const outside = writeBoard({ ...prior.value, properties: { ...prior.value.properties, start: { x: 48, y: 31, layer: 1 } } });
  if (!outside.ok) throw new Error(outside.error.message);
  await writeBacking(boardPath, outside.value);
  const recoveryPath = "Boards/terrain-proof.recovered.tkrscn";
  const review = page.locator(".monaco-dialog-box").filter({ hasText: "Outside changes were found" });
  const saveNative = view.getByRole("button", { name: "Save", exact: true });
  await saveNative.click();
  await expect(review).toContainText(recoveryPath);
  await review.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(review).not.toBeVisible();
  await expect(readBacking(recoveryPath)).rejects.toMatchObject({ code: "ENOENT" });
  expect(new Uint8Array(await readBacking(boardPath))).toEqual(outside.value);
  expect(await readBacking(NATIVE_SCENE_PROOF_PATH)).toEqual(sourceBeforeRecovery);

  await saveNative.click();
  await expect(review).toContainText(recoveryPath);
  await review.getByRole("button", { name: "Write recovery scene", exact: true }).click();
  await expect.poll(async () => new TextDecoder().decode(await readBacking(recoveryPath).catch(() => new Uint8Array()))).toContain("version: 1.0.0-pre.2");
  expect(new Uint8Array(await readBacking(boardPath))).toEqual(outside.value);
  expect(await readBacking(NATIVE_SCENE_PROOF_PATH)).toEqual(sourceBeforeRecovery);
  const inputManifestsBefore = await readSceneInputManifests();
  const managedSceneBytes = NATIVE_MANAGED_SCENE_PROOF_FIXTURE.files[MANAGED_SCENE_PATH]!;
  const managedSourceBytes = NATIVE_MANAGED_SCENE_PROOF_FIXTURE.files[MANAGED_SOURCE_PATH]!;
  const managedTileBytes = NATIVE_MANAGED_SCENE_PROOF_FIXTURE.files[MANAGED_TILE_PATH]!;
  const managedTilesetBytes = NATIVE_MANAGED_SCENE_PROOF_FIXTURE.files[MANAGED_TILESET_PATH]!;
  for (const [path, bytes] of Object.entries(NATIVE_MANAGED_SCENE_PROOF_FIXTURE.files)) await writeBacking(path, bytes);
  await openNativeQuickOpenFile(page, expect, MANAGED_SCENE_PATH);
  const managedTab = page.getByRole("tab").filter({ hasText: "managed-proof.tkrscn" }).first();
  await expect(managedTab).toBeVisible();
  await expect(managedTab).toHaveAttribute("aria-selected", "true");
  const managedView = await editor();
  const managedEditor = managedView.getByRole("region", { name: "Scene terrain editor", exact: true });
  const previewStatus = managedEditor.getByRole("status", { name: "Scene preview status", exact: true });
  await expect(managedEditor.getByRole("grid", { name: "Scene cells" })).toBeVisible();
  await expect(previewStatus).toHaveText("");
  await managedEditor.getByRole("button", { name: "Preview build", exact: true }).click();
  await expect(previewStatus).toHaveText(/does not support safe bounded project reads/);
  await expect(managedEditor.getByRole("img", { name: "Compiled scene preview", exact: true })).toHaveCount(0);
  for (const action of ["Save", "Play"]) {
    const refusal = managedView.evaluate(() => new Promise<string>((resolve, reject) => {
      const onStatus = (event: MessageEvent) => {
        if (event.data?.type !== "status" || typeof event.data.message !== "string") return;
        if (!event.data.message.includes("does not support safe bounded project reads")) return;
        clearTimeout(timer);
        window.removeEventListener("message", onStatus);
        resolve(event.data.message);
      };
      const timer = setTimeout(() => {
        window.removeEventListener("message", onStatus);
        reject(new Error("The native scene action did not report its bounded-read refusal."));
      }, 10_000);
      window.addEventListener("message", onStatus);
    }));
    await managedView.getByRole("button", { name: action, exact: true }).click();
    expect(await refusal).toContain("does not support safe bounded project reads");
  }
  await expect(readBacking(MANAGED_BOARD_PATH)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(readBacking(MANAGED_TILESET_OUTPUT_PATH)).rejects.toMatchObject({ code: "ENOENT" });
  expect(await readBacking(MANAGED_SCENE_PATH)).toEqual(managedSceneBytes);
  expect(await readBacking(MANAGED_SOURCE_PATH)).toEqual(managedSourceBytes);
  expect(await readBacking(MANAGED_TILE_PATH)).toEqual(managedTileBytes);
  expect(await readBacking(MANAGED_TILESET_PATH)).toEqual(managedTilesetBytes);
  expect(await readBacking(NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH)).toEqual(NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES);
  expect(await readSceneInputManifests()).toEqual(inputManifestsBefore);
}

/**
 * Exercise inventory ordering through the actual VS Code custom-editor provider and webview: initial failure is superseded
 * by a saved success before readiness, then successful reads are superseded by failures after readiness and disposal.
 */
type ReadResultGate = { readonly reached: Promise<void>; readonly completed: Promise<void>; release(): void };
export async function runVscodeTerrainRoleRefreshProof(
  page: Page,
  expect: Expect,
  workbenchUrl: string,
  readBacking: (path: string) => Promise<Uint8Array>,
  writeBacking: (path: string, bytes: Uint8Array) => Promise<void>,
  pauseReadResult: (path: string) => ReadResultGate,
  readEvents: () => readonly { readonly kind: string; readonly path: string }[],
): Promise<void> {
  const recipePath = "Tiles/roles.tkrtst";
  const originalRecipe = await readBacking(recipePath);
  const recipeReads = (): number => readEvents().filter(({ kind, path }) => kind === "readFile" && path === `/${recipePath}`).length;
  // A read gate holds the first read of the recipe from any reader. Saving the recipe makes every open scene editor,
  // including one an earlier proof left open, read it again: at once on save, then about 250 ms after the file-change
  // event. Arm a gate only once those reads have stopped, so it catches the read this proof starts next (#3685).
  const pauseRecipeRead = async (): Promise<ReadResultGate> => {
    const settledFor = 1_000;
    const deadline = Date.now() + 15_000;
    let seen = recipeReads();
    let quietSince = Date.now();
    while (Date.now() - quietSince < settledFor) {
      if (Date.now() > deadline) throw new Error("Reads of the terrain recipe did not settle before arming a read gate");
      await page.waitForTimeout(100);
      const now = recipeReads();
      if (now !== seen) { seen = now; quietSince = Date.now(); }
    }
    return pauseReadResult(`/${recipePath}`);
  };
  const saveRecipeHeader = async (header: string): Promise<void> => {
    await openNativeQuickOpenFile(page, expect, recipePath);
    const tab = page.getByRole("tab").filter({ hasText: "roles.tkrtst" }).first();
    await expect(tab).toBeVisible();
    await page.locator(".monaco-editor:visible .view-lines").first().click();
    await page.keyboard.press("ControlOrMeta+p");
    const goTo = page.locator(".quick-input-widget input:visible");
    await expect(goTo).toHaveCount(1);
    await goTo.fill(":1");
    await page.keyboard.press("Enter");
    await expect(page.locator(".quick-input-widget")).toBeHidden({ timeout: 10_000 });
    await page.keyboard.press("End");
    await page.keyboard.press("Shift+Home");
    await page.keyboard.insertText(header);
    await expect(tab).toHaveClass(/dirty/);
    await page.keyboard.press("ControlOrMeta+s");
    await expect(tab).not.toHaveClass(/dirty/);
    await expect.poll(async () => new TextDecoder().decode(await readBacking(recipePath)).startsWith(`${header}\n`)).toBe(true);
  };
  const rolesScene = async (): Promise<Frame> => {
    let found: Frame | undefined;
    await expect.poll(async () => {
      for (const frame of page.frames()) {
        const parent = frame.parentFrame();
        if (parent === null) continue;
        const element = await frame.frameElement().catch(() => null);
        if (element === null || !await element.isVisible().catch(() => false)) continue;
        if (await frame.getByRole("button", { name: /^Cell 3, 2:/ }).isVisible().catch(() => false)) { found = frame; return true; }
      }
      return false;
    }, { timeout: 30_000 }).toBe(true);
    if (found === undefined) throw new Error("The roles-proof scene is not showing");
    return found;
  };

  await saveRecipeHeader("not a tileset");
  const startupFailure = await pauseRecipeRead();
  try {
    await openNativeQuickOpenFile(page, expect, NATIVE_ROLES_SCENE_PATH);
    await startupFailure.reached;
    // Repair the recipe through its real VS Code editor while the startup inventory still holds the malformed bytes.
    await saveRecipeHeader("contract: tileset");
    await page.getByRole("tab").filter({ hasText: "roles-proof.tkrscn" }).first().click();
    let view = await rolesScene();
    const tileset = view.getByRole("combobox", { name: "Tileset", exact: true });
    const terrain = view.getByRole("combobox", { name: "Terrain", exact: true });
    await expect(tileset.getByRole("option", { name: "Tiles/roles.tkrtst", exact: true })).toHaveCount(1, { timeout: 15_000 });
    await tileset.selectOption({ label: "Tiles/roles.tkrtst" });
    await terrain.selectOption({ label: "Shore" });
    const recoveredRoles = view.getByRole("region", { name: "Native terrain roles" });
    await expect(recoveredRoles).toContainText("Native terrain rules: Shore", { timeout: 15_000 });
    startupFailure.release();
    await startupFailure.completed;
    await page.waitForTimeout(500);
    await expect(recoveredRoles).toContainText("Native terrain rules: Shore");
    await expect(view.getByRole("alert", { name: "Terrain rules unavailable" })).toHaveCount(0);
  } finally {
    startupFailure.release();
  }

  // A newer failure after readiness must clear roles even when a previous successful response completes last.
  let view = await rolesScene();
  const refreshDuringFailure = view.getByRole("button", { name: "Refresh terrain rules", exact: true });
  const staleSuccess = await pauseRecipeRead();
  await refreshDuringFailure.click();
  try {
    await staleSuccess.reached;
    await saveRecipeHeader("not a tileset");
    await page.getByRole("tab").filter({ hasText: "roles-proof.tkrscn" }).first().click();
    view = await rolesScene();
    const unavailable = view.getByRole("alert", { name: "Terrain rules unavailable" });
    await expect(unavailable).toContainText(/roles\.tkrtst|tileset/i);
    await expect(view.getByRole("region", { name: "Native terrain roles" })).toHaveCount(0);
    staleSuccess.release();
    await staleSuccess.completed;
    await page.waitForTimeout(500);
    await expect(view.getByRole("region", { name: "Native terrain roles" })).toHaveCount(0);
    await expect(unavailable).toContainText(/roles\.tkrtst|tileset/i);
  } finally {
    staleSuccess.release();
  }

  // Disposal while a real read is held must prevent its late result from reaching the closed webview.
  view = await rolesScene();
  const disposedRead = await pauseRecipeRead();
  await view.getByRole("button", { name: "Refresh terrain rules", exact: true }).click();
  try {
    await disposedRead.reached;
    await page.getByRole("tab").filter({ hasText: "roles-proof.tkrscn" }).first().click();
    await page.keyboard.press("ControlOrMeta+w");
    await expect(page.getByRole("tab").filter({ hasText: "roles-proof.tkrscn" })).toHaveCount(0);
    disposedRead.release();
    await disposedRead.completed;
    await page.waitForTimeout(500);
  } finally {
    disposedRead.release();
  }

  await writeBacking(recipePath, originalRecipe);
  await openNativeQuickOpenFile(page, expect, NATIVE_ROLES_SCENE_PATH);
  view = await rolesScene();
  const tileset = view.getByRole("combobox", { name: "Tileset", exact: true });
  const terrain = view.getByRole("combobox", { name: "Terrain", exact: true });
  await expect(tileset.getByRole("option", { name: "Tiles/roles.tkrtst", exact: true })).toHaveCount(1, { timeout: 15_000 });
  await tileset.selectOption({ label: "Tiles/roles.tkrtst" });
  await terrain.selectOption({ label: "Shore" });
  const recoveredRoles = view.getByRole("region", { name: "Native terrain roles" });
  const manualTile = view.getByRole("combobox", { name: "Manual tile", exact: true });
  await expect(recoveredRoles).toContainText("Native terrain rules: Shore", { timeout: 15_000 });
  await expect(view.getByRole("alert", { name: "Terrain rules unavailable" })).toHaveCount(0);
  await expect(view.getByRole("status").filter({ hasText: "roles.tkrtst" })).toHaveCount(0);
  await expect(manualTile).toBeEnabled();
  await expect(manualTile).toHaveValue("0");
  await manualTile.selectOption({ label: "Tiles/roles-water.tkrtle" });
  await view.getByRole("radio", { name: "Manual tile", exact: true }).check();
  await view.getByRole("button", { name: /^Cell 0, 0:/ }).click();
  await expect(view.getByRole("button", { name: /^Cell 0, 0:.*roles-water\.tkrtle/ })).toBeVisible();
  await view.getByRole("radio", { name: "Clear override", exact: true }).check();
  await view.getByRole("button", { name: /^Cell 0, 0:/ }).click();
  const roles = view.getByRole("region", { name: "Native terrain roles" });
  await expect(roles).toContainText("Native terrain rules: Shore");
  await expect(roles).toContainText("Four neighbours, partial coverage: 8 of 16 neighbourhoods have a tile");

  // A build of the partial recipe: the cell with only its west neighbour has no rule, and that failure is shown.
  await view.getByRole("button", { name: "Preview build", exact: true }).click();
  await expect(view.getByRole("status").filter({ hasText: "No tile rule matches ground at (1, 0)" })).toBeVisible();

  // The recipe is edited and saved through the workbench while the scene stays open.
  await openNativeQuickOpenFile(page, expect, "Tiles/roles.tkrtst");
  const recipeTab = page.getByRole("tab").filter({ hasText: "roles.tkrtst" }).first();
  await expect(recipeTab).toBeVisible();
  // Replace only the rules line, in one insertion, so auto-indent and bracket pairing cannot change the document: the cursor
  // goes to line 13 and the selection runs from its first character to its end.
  await page.locator(".monaco-editor:visible .view-lines").first().click();
  // "Go to line" is the one navigation that cannot land elsewhere: line 13 is the rules line of the recipe.
  await page.keyboard.press("ControlOrMeta+p");
  const goTo = page.locator(".quick-input-widget input:visible");
  await expect(goTo).toHaveCount(1);
  await goTo.fill(":13");
  await page.keyboard.press("Enter");
  await expect(page.locator(".quick-input-widget")).toBeHidden({ timeout: 10_000 });
  // End, then Shift+Home, selects from the line's first character to its end; the replacement has no break, so nothing is auto-indented.
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.insertText(NATIVE_SCENE_RULES_AFTER);
  await expect(recipeTab).toHaveClass(/dirty/);
  // Wait out the typing pause (250 ms) so its read has already happened, on the bytes still on disk: only the save is left
  // that can bring the new recipe in, so removing the save hook makes this proof fail instead of passing on the pause.
  await page.waitForTimeout(1_000);
  expect(new TextDecoder().decode(await readBacking("Tiles/roles.tkrtst"))).toContain(NATIVE_SCENE_RULES_BEFORE);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(recipeTab).not.toHaveClass(/dirty/);
  await expect.poll(async () => new TextDecoder().decode(await readBacking("Tiles/roles.tkrtst"))).toContain(NATIVE_SCENE_RULES_AFTER);

  // Back on the scene: the saved recipe's roles are what the panel reports, and the old build is no longer shown as current.
  await page.getByRole("tab").filter({ hasText: "roles-proof.tkrscn" }).first().click();
  view = await rolesScene();
  const rolesAgain = view.getByRole("region", { name: "Native terrain roles" });
  await expect(rolesAgain).toContainText("Four neighbours, partial coverage: 16 of 16 neighbourhoods have a tile", { timeout: 15_000 });
  await expect(rolesAgain).toContainText("Every neighbourhood has a tile");
  await expect(rolesAgain).not.toContainText("Missing role assignments");
  await expect(view.getByRole("status").filter({ hasText: "No tile rule matches ground" })).toHaveCount(0);
  await view.getByRole("button", { name: "Preview build", exact: true }).click();
  const previewImage = view.getByRole("img", { name: "Compiled scene preview" });
  await expect(previewImage).toBeVisible({ timeout: 15_000 });
  const countColour = (red: number, green: number, blue: number): Promise<number> => previewImage.evaluate((element, rgb) => {
    const canvas = element as HTMLCanvasElement;
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("The scene preview has no 2D canvas context.");
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === rgb[0] && pixels[i + 1] === rgb[1] && pixels[i + 2] === rgb[2] && pixels[i + 3] === 255) count += 1;
    }
    return count;
  }, [red, green, blue]);
  await expect.poll(() => countColour(20, 80, 160), { message: "the first preview contains the original water pixels" }).toBeGreaterThan(0);
  const imagePath = "Tiles/roles-sheet.png";
  const originalImage = await readBacking(imagePath);
  try {
    const changedPixels = new Uint8Array(64 * 32 * 4);
    for (let offset = 0; offset < changedPixels.length; offset += 4) changedPixels.set([30, 160, 60, 255], offset);
    await writeBacking(imagePath, encodeScenePng({ w: 64, h: 32, rgba: changedPixels }));
    // External writes bypass the virtual provider, so explicitly deliver its corresponding filesystem event.
    await page.keyboard.press("ControlOrMeta+Shift+P");
    const command = page.locator(".quick-input-widget");
    const input = command.locator("input:visible");
    await expect(input).toHaveCount(1);
    await input.fill(">Test: Notify Scene Image Changed");
    await expect(page.getByRole("option", { name: /^Test: Notify Scene Image Changed(?:,|$)/ }).first()).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(command).toBeHidden();
    await expect(previewImage).toHaveCount(0, { timeout: 15_000 });
    await view.getByRole("button", { name: "Preview build", exact: true }).click();
    await expect(previewImage).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => countColour(30, 160, 60), { message: "the rebuilt preview contains the changed source pixels" }).toBeGreaterThan(0);
    expect(await countColour(20, 80, 160)).toBe(0);
  } finally {
    await writeBacking(imagePath, originalImage);
  }
  const rolesTab = page.getByRole("tab").filter({ hasText: "roles-proof.tkrscn" }).first();
  await rolesTab.click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect(rolesTab).not.toHaveClass(/dirty/);
}
