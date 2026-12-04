import type { expect as playwrightExpect, Frame, Page } from "@playwright/test";
import { NATIVE_MANAGED_SCENE_PROOF_FIXTURE } from "./native-scene-proof.ts";
import { openNativeQuickOpenFile } from "./native-quick-open.ts";

// Fast-test exception (#2322): packaged VS Code Web must exercise the real message bridge and
// its non-file provider's bounded-read refusal. Unit tests cannot prove that surface; each readiness wait is bounded to 30 s.
export async function runVscodeNativeRegionBrushProof(
  page: Page,
  expect: typeof playwrightExpect,
  workbenchUrl: string,
  readBacking: (path: string) => Promise<Uint8Array>,
  writeBacking: (path: string, bytes: Uint8Array) => Promise<void>,
  readEvents: () => readonly { readonly kind: "readFile" | "readDirectory"; readonly path: string }[],
): Promise<void> {
  const fixture = NATIVE_MANAGED_SCENE_PROOF_FIXTURE;
  for (const [path, bytes] of Object.entries(fixture.files)) await writeBacking(path, bytes);
  const invalidCommentBytes = new Uint8Array([...fixture.files[fixture.sourcePath]!, 10, 35, 32, 255, 10]);
  await writeBacking(fixture.sourcePath, invalidCommentBytes);
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 30_000 });
  const editor = async (name: string): Promise<Frame> => {
    let found: Frame | null = null;
    await expect.poll(async () => {
      for (const frame of page.frames()) {
        if (!await frame.getByRole("main", { name, exact: true }).isVisible().catch(() => false)) continue;
        let visible = true;
        for (let parent: Frame | null = frame; parent !== null && parent.parentFrame() !== null; parent = parent.parentFrame()) {
          const element = await parent.frameElement().catch(() => null);
          if (element === null || !await element.isVisible().catch(() => false)) { visible = false; break; }
        }
        if (visible) { found = frame; return true; }
      }
      return false;
    }, { timeout: 30_000 }).toBe(true);
    if (found === null) throw new Error(`${name} did not open in the packaged extension.`);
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
  await openNativeQuickOpenFile(page, expect, fixture.sourcePath);
  const invalidView = await editor("Native artwork source");
  await expect(invalidView.getByRole("status")).toContainText("The source is invalid");
  await expect(invalidView.getByRole("main", { name: "Native artwork source", exact: true })).toContainText("invalid UTF-8 bytes");
  const replacementCommentBytes = new TextEncoder().encode(`${new TextDecoder().decode(fixture.files[fixture.sourcePath])}# valid replacement character: \uFFFD\n`);
  await writeBacking(fixture.sourcePath, replacementCommentBytes);
  await command("File: Revert File");
  const artworkView = await editor("Native artwork source");
  await expect(artworkView.locator('svg[aria-label="Region map"]')).toHaveAttribute("viewBox", "0 0 32 32");
  await artworkView.getByRole("button", { name: "Select Pixel (pixel)", exact: true }).click();
  const creation = artworkView.getByRole("region", { name: "Native region brush", exact: true });
  await creation.getByLabel("Tileset file name (required)").fill("refused-brush");
  const readMainPaths = [...new Set(readEvents().filter(({ kind, path }) => kind === "readFile" && /\.gam$/i.test(path)).map(({ path }) => path.replace(/^\//, "")))];
  expect(readMainPaths).toHaveLength(1);
  const mainPath = readMainPaths[0]!;
  const validMainBytes = await readBacking(mainPath);
  await writeBacking(mainPath, new Uint8Array([0]));
  await creation.getByRole("button", { name: "Create brush", exact: true }).click();
  await expect(creation.getByRole("status")).toContainText("not inside a declared game project");
  await writeBacking(mainPath, validMainBytes);
  const sourceReads = (): number => readEvents().filter(({ kind, path }) => kind === "readFile" && path === `/${fixture.sourcePath}`).length;
  const sourceReadsBeforeRefusal = sourceReads();
  await creation.getByRole("button", { name: "Create brush", exact: true }).click();
  await expect(creation.getByRole("status")).toContainText("does not support safe bounded project reads");
  await expect(creation.getByRole("button", { name: "Use on board", exact: true })).toBeDisabled();
  expect(sourceReads()).toBe(sourceReadsBeforeRefusal);
  const plannedNativeFiles = [
    "Tiles/refused-brush.tkrtst",
    "Tiles/refused-brush/source.tkrart",
    "Tiles/refused-brush/cell-1-1.tkrtle",
    "Tiles/refused-brush.tst",
  ];
  for (const path of plannedNativeFiles) await expect(readBacking(path)).rejects.toMatchObject({ code: "ENOENT" });
  const originalSource = new TextDecoder().decode(fixture.files[fixture.sourcePath]);
  const externallyReloadedSource = originalSource.replace("rect: [0, 0, 32, 32]", "rect: [0, 0, 16, 32]");
  if (externallyReloadedSource === originalSource) throw new Error("The source fixture no longer contains the expected crop.");
  const externalBytes = new TextEncoder().encode(externallyReloadedSource);
  await writeBacking(fixture.sourcePath, externalBytes);
  await command("File: Revert File");
  const crop = artworkView.getByRole("group", { name: "pixel crop", exact: true });
  await expect(crop.getByLabel("Width", { exact: true })).toHaveValue("16");
  await artworkView.getByRole("button", { name: "Select Pixel (pixel)", exact: true }).click();
  const reloadedSourceReads = sourceReads();
  await creation.getByRole("button", { name: "Create brush", exact: true }).click();
  await expect(creation.getByRole("status")).toContainText("does not support safe bounded project reads");
  expect(sourceReads()).toBe(reloadedSourceReads);
  await expect(readBacking(fixture.sourcePath)).resolves.toEqual(externalBytes);
  const width = crop.getByLabel("Width", { exact: true });
  await width.fill("24");
  await crop.getByRole("button", { name: "Apply crop", exact: true }).click();
  await expect(width).toHaveValue("24");
  // The accepted edit is native-text dirty; only the in-memory region map changes.
  const acceptedMapCrop = artworkView.locator('[data-artwork-map-region="pixel"]');
  await expect(acceptedMapCrop).toHaveAttribute("x", "0");
  await expect(acceptedMapCrop).toHaveAttribute("y", "0");
  await expect(acceptedMapCrop).toHaveAttribute("width", "24");
  await expect(acceptedMapCrop).toHaveAttribute("height", "32");
  await command("Undo");
  await expect(crop.getByLabel("Width", { exact: true })).toHaveValue("16");
  await expect(acceptedMapCrop).toHaveAttribute("width", "16");
  await command("Redo");
  await expect(crop.getByLabel("Width", { exact: true })).toHaveValue("24");
  await expect(acceptedMapCrop).toHaveAttribute("width", "24");
  await openNativeQuickOpenFile(page, expect, fixture.scenePath);
  const sceneView = await editor("Native scene");
  const scene = sceneView.getByRole("region", { name: "Scene terrain editor", exact: true });
  const brush = scene.getByRole("region", { name: "Native region brush", exact: true });
  // Managed inventory refuses this provider. Scene brush controls are disabled; selection is not exercised.
  await expect(scene.getByRole("alert", { name: "Terrain rules unavailable" })).toContainText("bounded");
  await expect(brush.getByRole("button", { name: "Select brush", exact: true })).toBeDisabled();
  await expect(brush.getByRole("button", { name: "Stamp brush", exact: true })).toBeDisabled();
  await expect(brush.getByRole("img", { name: /Native region brush footprint/ })).toHaveCount(0);
  for (const [path, bytes] of Object.entries(fixture.files)) {
    if (path !== fixture.sourcePath) expect(await readBacking(path)).toEqual(bytes);
  }
  const screenshot = process.env.TKR_VSCODE_PROOF_SCREENSHOT;
  if (screenshot !== undefined) await page.screenshot({ path: screenshot });
}
