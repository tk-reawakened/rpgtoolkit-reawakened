import { BinaryReader, readMainFile, writeMainFile } from "@tk-reawakened/core";
import type { expect as playwrightExpect, Frame, Page } from "@playwright/test";
import { openNativeQuickOpenFile } from "./native-quick-open.ts";

type Expect = typeof playwrightExpect;
export const LOOSE_SCENE_PROOF_PATH = "Quest/Boards/loose-proof.tkrscn";

export function looseSceneProofFiles(sourceMain: Uint8Array, character: Uint8Array): readonly { readonly path: string; readonly bytes: Uint8Array | string }[] {
  const parsed = readMainFile(new BinaryReader(sourceMain, "Main/example.gam"));
  if (!parsed.ok) throw new Error(`Could not read the VS Code loose-scene proof main: ${parsed.error.message}`);
  const characterPath = parsed.value.initChar;
  if (characterPath === "" || characterPath.startsWith("/") || characterPath.split("/").includes("..")) {
    throw new Error("The example main file does not name a contained initial character for the loose-scene proof.");
  }
  const main = writeMainFile({ ...parsed.value, projectPath: "", startupPrg: "", initBoard: "" });
  if (!main.ok) throw new Error(`Could not prepare the blank-project-path proof main: ${main.error.message}`);
  const scene = "contract: scene\nversion: 1.0.0-pre.2\nprojection: 2d\nsize: {width: 1, height: 1}\nfloors: [{id: ground}]\nstart: {x: 16, y: 31, floor: ground}\n";
  return [
    { path: "Quest/main/loose.gam", bytes: main.value },
    { path: `Quest/Chrs/${characterPath}`, bytes: character },
    { path: LOOSE_SCENE_PROOF_PATH, bytes: scene },
    { path: "Other/Main/loose.gam", bytes: main.value },
    { path: `Other/Chrs/${characterPath}`, bytes: character },
  ];
}

export async function runVscodeLooseSceneProof(page: Page, expect: Expect, workbenchUrl: string): Promise<void> {
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
  await openNativeQuickOpenFile(page, expect, LOOSE_SCENE_PROOF_PATH);

  let editor: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (await frame.getByRole("main", { name: "Native scene" }).isVisible().catch(() => false)) {
        editor = frame;
        return true;
      }
    }
    return false;
  }, { timeout: 30_000 }).toBe(true);
  if (editor === undefined) throw new Error("The loose-root native scene editor did not open.");
  await editor.getByRole("button", { name: "Play", exact: true }).click();

  let player: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (await frame.locator("#screen").count().catch(() => 0) > 0) {
        player = frame;
        return true;
      }
    }
    return false;
  }, { timeout: 30_000 }).toBe(true);
  if (player === undefined) throw new Error("The Quest scene did not open the shared player.");
  await expect.poll(async () => await player!.evaluate(() => {
    const live = Reflect.get(window, "__live") as { board?: string | null; error?: string } | undefined;
    if (live?.error !== undefined) throw new Error(live.error);
    return live?.board ?? null;
  }), { timeout: 15_000 }).toContain("boards/loose-proof.brd");
}
