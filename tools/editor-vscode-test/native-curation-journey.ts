import { createHash } from "node:crypto";
import { BinaryReader, readTileAnimation, readBoard, readTileset, type Tileset } from "@tk-reawakened/core";
import { readTileset as readNativeTileset } from "@tk-reawakened/native-data";
import type { expect as playwrightExpect, Locator } from "@playwright/test";
import {
  CURATION_NATIVE_ANIMATED, CURATION_NATIVE_ANIMATION, CURATION_NATIVE_BRUSH, CURATION_NATIVE_BRUSH_LEFT, CURATION_NATIVE_BRUSH_OUTPUT, CURATION_NATIVE_BRUSH_RIGHT,
  CURATION_NATIVE_COPY, CURATION_NATIVE_DUPLICATE, CURATION_NATIVE_OUTPUT, CURATION_NATIVE_SCENE, CURATION_NATIVE_TARGET, CURATION_NATIVE_TILE,
} from "./curation-fixture.ts";

type Expect = typeof playwrightExpect;
type ReadBacking = (path: string) => Promise<Uint8Array>;
function decodedTiles(bytes: Uint8Array, path: string): Tileset {
  const decoded = readTileset(bytes, path);
  if (!decoded.ok) throw new Error(decoded.error.message);
  return decoded.value;
}
function animationReference(outputStem: string, tilePath: string): string {
  const tileHash = createHash("sha256").update(tilePath.toLowerCase(), "utf8").digest("hex");
  return `${outputStem}.tile-${tileHash}.tan`;
}
async function confirmSaved(panel: Locator, expect: Expect): Promise<void> {
  await panel.getByRole("button", { name: "Confirm this review", exact: true }).click();
  try {
    await expect.poll(
      () => panel.getByRole("status").filter({ hasText: /^Curation saved\./ }).isVisible(),
      { timeout: 30_000, intervals: [100, 250, 500, 1_000], message: "Native curation publication completes" },
    ).toBe(true);
  } catch (error) {
    console.error("Native curation workbench at publication failure:\n", await panel.page().locator("body").ariaSnapshot());
    console.error("Native curation panel at publication failure:\n", await panel.ariaSnapshot());
    throw error;
  }
}

/** Exercise the same real native receiving route in both hosts. */
export async function runNativeCurationCopyProof(scope: Locator, expect: Expect, readBacking: ReadBacking, saveScene: () => Promise<void>, assertBackingAbsent: (path: string) => Promise<void>): Promise<void> {
  const sceneView = scope.getByRole("region", { name: "Scene terrain editor", exact: true });
  await expect(sceneView).toBeVisible();
  await expect(sceneView.getByLabel("Native tileset to curate").locator(`option[value="${CURATION_NATIVE_BRUSH}"]`)).toHaveCount(0);
  const brushInventory = sceneView.getByRole("region", { name: "Native region brush", exact: true });
  await expect(brushInventory.getByLabel("Saved native tileset")).toHaveValue("");
  await sceneView.getByLabel("Native tileset to curate").selectOption(CURATION_NATIVE_ANIMATED);
  await expect(sceneView.getByLabel("Native tileset to curate")).toHaveValue(CURATION_NATIVE_ANIMATED);
  await sceneView.getByRole("button", { name: "Curate selected tileset", exact: true }).click();
  const nativePanel = scope.getByRole("region", { name: "Curate tilesets", exact: true });
  await expect(nativePanel).toBeVisible();
  await expect(nativePanel).toHaveCSS("display", "grid");
  await expect(nativePanel.getByRole("heading", { name: "Set A", exact: true })).toBeVisible();
  const animationBytes = await readBacking(CURATION_NATIVE_ANIMATION);
  const donorPaletteBefore = await readBacking(CURATION_NATIVE_ANIMATED);
  const nativeTargetBefore = await readBacking(CURATION_NATIVE_TARGET);
  const animatedReference = animationReference("curation-animated-output", CURATION_NATIVE_ANIMATION);
  const generatedPaths = [
    CURATION_NATIVE_OUTPUT, "Tiles/curation-animated-output.tst", `Tiles/${animatedReference}`, "Boards/curation-native.brd",
    `Tiles/${animationReference("curation-native-output", CURATION_NATIVE_COPY)}`,
    `Tiles/${animationReference("curation-native-output", CURATION_NATIVE_DUPLICATE)}`,
  ];
  const assertGeneratedOutputsAbsent = async (): Promise<void> => {
    for (const path of generatedPaths) await assertBackingAbsent(path);
  };
  await assertGeneratedOutputsAbsent();
  await nativePanel.getByLabel("Choose right tileset").selectOption(CURATION_NATIVE_TARGET);
  const nativeLeft = nativePanel.getByRole("region", { name: "Left tileset", exact: true });
  const nativeRight = nativePanel.getByRole("region", { name: "Right tileset", exact: true });
  await nativeLeft.getByRole("button", { name: CURATION_NATIVE_ANIMATION, exact: true }).click();
  await nativeRight.getByRole("button", { name: CURATION_NATIVE_TILE, exact: true }).click();
  await expect(nativeLeft.getByRole("button", { name: CURATION_NATIVE_ANIMATION, exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(nativeRight.getByRole("button", { name: CURATION_NATIVE_TILE, exact: true })).toHaveAttribute("aria-pressed", "true");
  await nativePanel.getByLabel("Insert position").fill("2");
  await nativePanel.getByLabel("Native transfer destination path").fill(CURATION_NATIVE_COPY);
  await nativePanel.getByRole("button", { name: "Insert from other set", exact: true }).click();
  await nativeRight.getByRole("button", { name: CURATION_NATIVE_COPY, exact: true }).click();
  await nativePanel.getByRole("button", { name: "Review", exact: true }).click();
  const nativeReview = nativePanel.getByRole("region", { name: "Review changes", exact: true });
  await expect(nativeReview).toContainText(CURATION_NATIVE_COPY);
  const nativeKnownUses = nativeReview.getByRole("heading", { name: "Known uses", exact: true }).locator("xpath=following-sibling::ul[1]");
  await expect(nativeKnownUses.getByText(/Boards\/curation-native\.tkrscn.*tilePalette\[1\]/)).toBeVisible();
  await expect(nativeKnownUses.getByText(/^Tiles\/curation-native-target\.tkrtst · outputBinding\.slots\[0\]: saved:/)).toBeVisible();
  await expect(nativeKnownUses.getByText(/^Tiles\/curation-native-target\.tkrtst · outputBinding\.slots\[0\]: unsaved:/)).toBeVisible();
  await nativeReview.getByLabel("I understand an external file created at this path during creation can be overwritten.").check();
  await confirmSaved(nativePanel, expect);
  expect(await readBacking(CURATION_NATIVE_COPY)).toEqual(animationBytes);
  expect(await readBacking(CURATION_NATIVE_ANIMATED)).toEqual(donorPaletteBefore);
  const targetAfterCopy = readNativeTileset(new TextDecoder().decode(await readBacking(CURATION_NATIVE_TARGET)));
  if (!targetAfterCopy.ok) throw new Error(`Could not reopen native palette: ${targetAfterCopy.problems.map((problem) => problem.message).join("; ")}`);
  expect(targetAfterCopy.tileset.tiles.map(({ tile }) => tile)).toEqual(["Tiles/curation-native-tile.tkrtle", CURATION_NATIVE_COPY]);
  expect(targetAfterCopy.tileset.outputBinding.slots.map((slot) => slot.slot)).toEqual([1, 2, 3, 4]);
  expect(await readBacking(CURATION_NATIVE_TARGET)).not.toEqual(nativeTargetBefore);
  await assertGeneratedOutputsAbsent();
  await nativeRight.getByRole("button", { name: CURATION_NATIVE_COPY, exact: true }).click();
  await nativePanel.getByLabel("New native path").fill(CURATION_NATIVE_DUPLICATE);
  await nativePanel.getByLabel("Insert position").fill("3");
  await nativePanel.getByRole("button", { name: "Duplicate native tile", exact: true }).click();
  await nativePanel.getByRole("button", { name: "Review", exact: true }).click();
  await nativePanel.getByRole("region", { name: "Review changes", exact: true }).getByLabel("I understand an external file created at this path during creation can be overwritten.").check();
  await confirmSaved(nativePanel, expect);
  expect(await readBacking(CURATION_NATIVE_DUPLICATE)).toEqual(animationBytes);
  const nativeTargetAfter = readNativeTileset(new TextDecoder().decode(await readBacking(CURATION_NATIVE_TARGET)));
  if (!nativeTargetAfter.ok) throw new Error(`Could not reopen native palette after duplicate: ${nativeTargetAfter.problems.map((problem) => problem.message).join("; ")}`);
  expect(nativeTargetAfter.tileset.tiles.map(({ tile }) => tile)).toEqual([
    "Tiles/curation-native-tile.tkrtle", CURATION_NATIVE_COPY, CURATION_NATIVE_DUPLICATE,
  ]);
  expect(nativeTargetAfter.tileset.outputBinding.slots.map((slot) => slot.slot)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  await assertGeneratedOutputsAbsent();
  await nativePanel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(sceneView).toBeVisible();
  await saveScene();
  const checkSavedAnimation = async (path: string, frames: readonly string[]) => {
    const animation = readTileAnimation(new BinaryReader(await readBacking(path), path));
    if (!animation.ok) throw new Error(`Could not reopen ${path}: ${animation.error.message}`);
    expect(animation.value.frames).toEqual(frames);
    expect(animation.value.speed).toBe(5);
  };
  await expect(async () => {
    const donorOutput = decodedTiles(await readBacking("Tiles/curation-animated-output.tst"), "Tiles/curation-animated-output.tst");
    expect(donorOutput.tiles.map((tile) => [...tile.pixels.slice(0, 3)])).toEqual([
      [23, 151, 71], [31, 63, 215], [207, 31, 47],
    ]);
    const nativeOutput = decodedTiles(await readBacking(CURATION_NATIVE_OUTPUT), CURATION_NATIVE_OUTPUT);
    expect(nativeOutput.tiles).toHaveLength(7);
    expect(nativeOutput.tiles.map((tile) => [...tile.pixels.slice(0, 3)])).toEqual([
      [207, 31, 47], [23, 151, 71], [31, 63, 215], [207, 31, 47],
      [23, 151, 71], [31, 63, 215], [207, 31, 47],
    ]);
    await checkSavedAnimation(`Tiles/${animationReference("curation-native-output", CURATION_NATIVE_COPY)}`, [
      "curation-native-output.tst4", "curation-native-output.tst2", "curation-native-output.tst4",
    ]);
    await checkSavedAnimation(`Tiles/${animationReference("curation-native-output", CURATION_NATIVE_DUPLICATE)}`, [
      "curation-native-output.tst7", "curation-native-output.tst5", "curation-native-output.tst7",
    ]);
    await checkSavedAnimation(`Tiles/${animatedReference}`, [
      "curation-animated-output.tst3", "curation-animated-output.tst1", "curation-animated-output.tst3",
    ]);
    const nativeBoardBytes = await readBacking("Boards/curation-native.brd");
    const nativeBoard = readBoard(new BinaryReader(nativeBoardBytes, "Boards/curation-native.brd"));
    if (!nativeBoard.ok) throw new Error(`Could not reopen generated native board: ${nativeBoard.error.message}`);
    expect(nativeBoard.value.tileMatrix.map((index) => nativeBoard.value.lut[index])).toEqual([
      "curation-native-output.tst1", animatedReference, "curation-native-output.tst1",
    ]);
  }).toPass({ timeout: 30_000, intervals: [100, 250, 500] });
}

/** Managed source preparation requires the host's genuine bounded reader. */
export async function runManagedCurationBrushProof(scope: Locator, expect: Expect, readBacking: ReadBacking, saveScene: () => Promise<void>): Promise<void> {
  const sceneView = scope.getByRole("region", { name: "Scene terrain editor", exact: true });
  const brushInventory = sceneView.getByRole("region", { name: "Native region brush", exact: true });
  const brushBefore = readNativeTileset(new TextDecoder().decode(await readBacking(CURATION_NATIVE_BRUSH)));
  if (!brushBefore.ok) throw new Error(`Could not reopen saved brush before reorder: ${brushBefore.problems.map((problem) => problem.message).join("; ")}`);
  const originalBrushSlots = brushBefore.tileset.outputBinding.slots;
  await sceneView.getByRole("button", { name: "Refresh terrain rules", exact: true }).click();
  await sceneView.getByLabel("Native tileset to curate").selectOption(CURATION_NATIVE_BRUSH);
  await sceneView.getByRole("button", { name: "Curate selected tileset", exact: true }).click();
  const brushPanel = scope.getByRole("region", { name: "Curate tilesets", exact: true });
  const brushSet = brushPanel.getByRole("region", { name: "Left tileset", exact: true });
  await brushSet.getByRole("button", { name: CURATION_NATIVE_BRUSH_LEFT, exact: true }).click();
  await brushPanel.getByLabel("Insert position").fill("2");
  await brushPanel.getByRole("button", { name: "Move", exact: true }).click();
  await brushPanel.getByRole("button", { name: "Review", exact: true }).click();
  await expect(brushPanel.getByRole("region", { name: "Review changes", exact: true })).toContainText(CURATION_NATIVE_BRUSH);
  await confirmSaved(brushPanel, expect);
  await brushPanel.getByRole("button", { name: "Cancel", exact: true }).click();
  await brushInventory.getByLabel("Saved native tileset").selectOption(CURATION_NATIVE_BRUSH);
  const savedBrush = readNativeTileset(new TextDecoder().decode(await readBacking(CURATION_NATIVE_BRUSH)));
  if (!savedBrush.ok) throw new Error(`Could not reopen saved brush after reorder: ${savedBrush.problems.map((problem) => problem.message).join("; ")}`);
  expect(savedBrush.tileset.tiles.map(({ tile }) => tile)).toEqual([CURATION_NATIVE_BRUSH_RIGHT, CURATION_NATIVE_BRUSH_LEFT]);
  expect(savedBrush.tileset.outputBinding.slots).toEqual(originalBrushSlots);
  await brushInventory.getByRole("button", { name: "Select brush", exact: true }).click();
  await expect(brushInventory.getByRole("img", { name: "Native region brush footprint 3 by 1", exact: true })).toBeVisible();
  await sceneView.getByRole("radio", { name: "Native region brush", exact: true }).check();
  await sceneView.getByRole("gridcell").first().getByRole("button").click();
  await brushInventory.getByRole("button", { name: "Stamp brush", exact: true }).click();
  await expect(brushInventory.getByRole("status")).toContainText("stamped");
  await saveScene();
  await expect.poll(async () => {
    const board = readBoard(new BinaryReader(await readBacking("Boards/curation-native.brd"), "Boards/curation-native.brd"));
    if (!board.ok) return [];
    return board.value.tileMatrix.map((index) => board.value.lut[index]);
  }, { timeout: 30_000, intervals: [100, 250, 500] }).toEqual([
    "curation-native-brush-output.tst1", animationReference("curation-animated-output", CURATION_NATIVE_ANIMATION), "curation-native-brush-output.tst2",
  ]);
  expect(new TextDecoder().decode(await readBacking(CURATION_NATIVE_SCENE))).toContain("tileOverrides");
  const stampedBoard = readBoard(new BinaryReader(await readBacking("Boards/curation-native.brd"), "Boards/curation-native.brd"));
  if (!stampedBoard.ok) throw new Error(`Could not reopen stamped board: ${stampedBoard.error.message}`);
  expect(stampedBoard.value.tileMatrix.map((index) => stampedBoard.value.lut[index])).toEqual([
    "curation-native-brush-output.tst1", animationReference("curation-animated-output", CURATION_NATIVE_ANIMATION), "curation-native-brush-output.tst2",
  ]);
  const brushOutput = decodedTiles(await readBacking(CURATION_NATIVE_BRUSH_OUTPUT), CURATION_NATIVE_BRUSH_OUTPUT);
  expect(brushOutput.tiles).toHaveLength(2);
  expect(brushOutput.tiles.map((tile) => [...tile.pixels.slice(0, 3)])).toEqual([[207, 31, 47], [31, 63, 215]]);
}
