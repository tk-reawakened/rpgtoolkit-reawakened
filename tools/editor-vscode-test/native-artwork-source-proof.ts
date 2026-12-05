import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { expect as playwrightExpect, Frame, Page } from "@playwright/test";
import { artworkSourceCodec } from "@tk-reawakened/editor-model";
import { openNativeQuickOpenFile } from "./native-quick-open.ts";
import { drawNativeShape } from "./native-geometry-fixture.ts";

type Expect = typeof playwrightExpect;
export const NATIVE_ARTWORK_SOURCE_PROOF_PATH = "art/roof.tkrart";
function pngChunk(type: string, data: Buffer): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "ascii");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

function crc32(bytes: Buffer): number {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = (value & 1) === 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}

function canonicalRgbaPng(red: number, green: number, blue: number, alpha = 255): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(Buffer.from([0, red, green, blue, alpha]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export const NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES = canonicalRgbaPng(255, 0, 0);
export const NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH =
  `.tkr-artwork-pixels/${createHash("sha256").update(NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES).digest("hex")}.png`;
const SHADE_PAYLOAD_BYTES = canonicalRgbaPng(0, 0, 255, 128);
const SHADE_PAYLOAD_PATH =
  `.tkr-artwork-pixels/${createHash("sha256").update(SHADE_PAYLOAD_BYTES).digest("hex")}.png`;
const CHILD_PAYLOAD_BYTES = canonicalRgbaPng(0, 255, 0);
const CHILD_PAYLOAD_PATH =
  `.tkr-artwork-pixels/${createHash("sha256").update(CHILD_PAYLOAD_BYTES).digest("hex")}.png`;
const BASE_PAYLOAD_BYTES = canonicalRgbaPng(255, 255, 0);
const BASE_PAYLOAD_PATH =
  `.tkr-artwork-pixels/${createHash("sha256").update(BASE_PAYLOAD_BYTES).digest("hex")}.png`;
const NATIVE_ARTWORK_SOURCE_LINK_PATH = "art/outside.tkrart";
const NATIVE_ARTWORK_SOURCE_DEPENDENCIES = [
  {
    path: "art/trim.tkrart",
    bytes: new TextEncoder().encode(`contract: artwork-source
version: 1.0.0-pre.1
canvas: [4, 4]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: full, name: Full}]
frames:
  - id: base
    name: Base
    durationMs: 100
    cels: [{layer: ink, png: ${BASE_PAYLOAD_PATH}, offset: [0, 0]}]
    regions: [{region: full, rect: [0, 0, 4, 4]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
`),
  },
  {
    path: "art/roof-base.tkrart",
    bytes: new TextEncoder().encode(`contract: artwork-source
version: 1.0.0-pre.1
canvas: [4, 4]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}]
regions: [{id: full, name: Full}]
frames:
  - id: base
    name: Base
    durationMs: 100
    cels: [{layer: ink, png: ${CHILD_PAYLOAD_PATH}, offset: [0, 0]}]
    regions: [{region: full, rect: [0, 0, 4, 4]}]
    recipe:
      inputs:
        - sample: {source: art/trim.tkrart, frame: base, region: full}
          offset: [0, 0]
        - sample: {source: ${NATIVE_ARTWORK_SOURCE_LINK_PATH}, frame: outside, region: full}
          offset: [0, 0]
    overrides: []
retired: {layers: [], frames: [], regions: []}
`),
  },
];
const NATIVE_ARTWORK_SOURCE_CLOSURE_FILES = [
  ...NATIVE_ARTWORK_SOURCE_DEPENDENCIES,
  { path: NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH, bytes: NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES },
  { path: SHADE_PAYLOAD_PATH, bytes: SHADE_PAYLOAD_BYTES },
  { path: CHILD_PAYLOAD_PATH, bytes: CHILD_PAYLOAD_BYTES },
  { path: BASE_PAYLOAD_PATH, bytes: BASE_PAYLOAD_BYTES },
];

export const NATIVE_ARTWORK_SOURCE_FIXTURE = `# authored comment survives
contract: artwork-source
version: 1.0.0-pre.1
canvas: [4, 4]
layers:
  - {id: still, name: Ink, visible: true, opacity: 255} # layer comment survives
  - {id: shade, name: Shade, visible: true, opacity: 128}
regions:
  - {id: still, name: Bank}
frames:
  - id: still
    name: Still
    durationMs: 200
    cels:
      - {layer: still, png: ${NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH}, offset: [0, 0]}
      - {layer: shade, png: ${SHADE_PAYLOAD_PATH}, offset: [0, 0]}
    regions: [{region: still, rect: [0, 0, 4, 4]}]
    recipe:
      inputs:
        - sample: {source: art/roof-base.tkrart, frame: base, region: full}
          offset: [0, 0]
    overrides: []
  - id: alternate
    name: Alternate
    durationMs: 300
    cels:
      - {layer: still, png: ${NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH}, offset: [0, 0]}
      - {layer: shade, png: ${SHADE_PAYLOAD_PATH}, offset: [0, 0]}
    regions: [{region: still, rect: [0, 0, 4, 4]}]
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
pluginData:
  vendor.example:
    version: "1.0.0"
    data: {opaque: keep}
`;


interface Host {
  readBacking(path: string): Promise<Uint8Array>;
  readBackingIfPresent(path: string): Promise<Uint8Array | null>;
  writeBacking(path: string, bytes: Uint8Array): Promise<void>;
  withBackingWriteRefused(path: string, check: () => Promise<void>): Promise<void>;
  withCheckpointWriteRefused(check: () => Promise<void>): Promise<void>;
  withOutsideSymlink(path: string, check: () => Promise<void>): Promise<void>;
  readEvents(): readonly { readonly kind: "readFile" | "readDirectory"; readonly path: string }[];
  failedWriteEvents(): readonly { readonly kind: "write-failed"; readonly path: string }[];
  writeFailureDetails(): readonly { readonly kind: "write-failed"; readonly path: string; readonly code: string | null; readonly message: string }[];
  checkpointGroups(): Promise<readonly { readonly id: string; readonly name: string | null; readonly time: string; readonly files: readonly { readonly path: string; readonly before: string | null; readonly after: string | null }[] }[]>;
  pauseNativeRestoreRead(path: string): Promise<void>;
  resumeRead(): void;
  nativeRestoreReadEvents(): readonly { readonly kind: "readFile"; readonly path: string }[];
  restart(page: Page): Promise<Page>;
}

const stillRecord = (view: Frame, collection: "layers" | "frames" | "regions") =>
  view.getByRole("region", { name: `Artwork ${collection}` }).getByRole("group", { name: /\(still\)$/ });

async function assertUnaffectedNames(view: Frame, expect: Expect): Promise<void> {
  await expect(stillRecord(view, "frames").getByLabel("Name")).toHaveValue("Still");
  await expect(stillRecord(view, "regions").getByLabel("Name")).toHaveValue("Bank");
}

/** Prove the shipped VS Code host owns source edits, saved revision groups, payload restoration and refused writes. */
export async function runVscodeNativeArtworkSourceProof(
  initialPage: Page,
  expect: Expect,
  workbenchUrl: string,
  host: Host,
  original: Uint8Array,
): Promise<void> {
  let page = initialPage;
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
  const editor = async (): Promise<Frame> => {
    let found: Frame | undefined;
    await expect.poll(async () => {
      for (const frame of page.frames()) {
        if (await frame.getByRole("main", { name: "Native artwork source" }).isVisible().catch(() => false)) {
          found = frame;
          return true;
        }
      }
      return false;
    }, { timeout: 30_000 }).toBe(true);
    if (found === undefined) throw new Error("The native artwork source view did not open");
    return found;
  };
  const assertSavedArtworkSaveDoesNotClaimOutputFreshness = async (): Promise<void> => {
    const sourceView = (await editor()).getByRole("main", { name: "Native artwork source" });
    await expect(sourceView.getByRole("status").filter({ hasText: /^Artwork source saved\.$/ })).toBeVisible();
    await expect(sourceView).not.toContainText(/\b(?:current|fresh(?:ness)?|up[-\s]to[-\s]date)\b/i);
  };
  const inkLayer = async () => stillRecord(await editor(), "layers");
  const layerName = async () => (await inkLayer()).getByLabel("Name");
  const cropRegion = async () => stillRecord(await editor(), "frames").getByRole("group", { name: "still crop" });
  const command = async (title: string): Promise<void> => {
    await page.keyboard.press("ControlOrMeta+Shift+P");
    const widget = page.locator(".quick-input-widget");
    const input = widget.locator("input:visible");
    await expect(input).toHaveCount(1);
    await input.fill(`>${title}`);
    await page.getByRole("option", { name: new RegExp(`^${title}(?:,|$)`) }).click();
    await expect(widget).toBeHidden();
  };
  const historyPicker = async () => {
    await page.keyboard.press("ControlOrMeta+Shift+P");
    const commandWidget = page.locator(".quick-input-widget");
    const commandInput = commandWidget.locator("input:visible");
    await expect(commandInput).toHaveCount(1);
    await commandInput.fill(">RPG Toolkit: Document history");
    await page.getByRole("option", { name: /^RPG Toolkit: Document history(?:,|$)/ }).click();
    const picker = page.locator(".quick-input-widget");
    await expect(picker.getByRole("textbox", { name: "Restore a saved version or recovery group" })).toBeVisible();
    return picker;
  };
  const applyLayerName = async (value: string): Promise<void> => {
    const current = await editor();
    const layer = await inkLayer();
    await layer.getByLabel("Name").fill(value);
    await layer.getByLabel("Name").locator("xpath=..").getByRole("button", { name: "Apply", exact: true }).click();
    await expect(layer.locator("legend")).toContainText(value);
    await expect(current.getByText(/Unapplied field changes will not be saved/)).toHaveCount(0);
  };
  const save = async (): Promise<void> => {
    await (await editor()).getByRole("button", { name: "Save", exact: true }).click();
  };
  const path = NATIVE_ARTWORK_SOURCE_PROOF_PATH;
  const sourceText = new TextDecoder().decode(original);
  const grownText = sourceText.replace("canvas: [4, 4]", "canvas: [6, 5]");
  const expectedGrown = new TextEncoder().encode(grownText);
  const croppedText = sourceText.replace("rect: [0, 0, 4, 4]", "rect: [1, 0, 3, 4]");
  const expectedSaved = new TextEncoder().encode(croppedText.replace("name: Ink", 'name: "Saved Ink"'));
  const expectedRefused = new TextEncoder().encode(grownText.replace("name: Ink", 'name: "Refused Ink"'));
  const missingCreatedAfterCheckpoint = NATIVE_ARTWORK_SOURCE_DEPENDENCIES[0]!.bytes;
  await Promise.all(NATIVE_ARTWORK_SOURCE_CLOSURE_FILES.map(({ path: filePath, bytes }) => host.writeBacking(filePath, bytes)));
  await expect.poll(() => host.readBackingIfPresent(NATIVE_ARTWORK_SOURCE_LINK_PATH)).toBeNull();
  expect(new TextDecoder().decode(await host.readBacking("art/roof-base.tkrart"))).toContain(NATIVE_ARTWORK_SOURCE_LINK_PATH);
  await openNativeQuickOpenFile(page, expect, path);
  await expect(await layerName()).toHaveValue("Ink");
  const initialView = await editor();
  await expect(initialView.getByText(/2 cel\(s\).*1 recipe input\(s\)/)).toBeVisible();
  await expect(initialView.getByText("Named regions can be edited in this host; native pixel authoring is unavailable.", { exact: true })).toBeVisible();
  await expect(initialView.getByRole("button", { name: "Named regions", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(initialView.getByRole("button", { name: "Pixels", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(initialView.locator(".tkr-artwork-pixel-editor")).toHaveCount(0);
  const crop = await cropRegion();
  const map = initialView.locator('svg[aria-label="Region map"]');
  const mappedCrop = initialView.locator('[data-artwork-map-region="still"]');
  await expect(initialView.locator("[data-artwork-preview-status]")).toContainText("cannot safely stream artwork dependencies");
  await expect(initialView.locator("[data-artwork-pixels]")).toHaveCount(0);
  const geometryStyles = await map.evaluate((element) => ({
    map: getComputedStyle(element).display,
    geometry: getComputedStyle(element.closest(".tkr-artwork-source-workspace")!).display,
  }));
  expect(geometryStyles).toEqual({ map: "block", geometry: "grid" });
  await expect(map).toHaveAttribute("viewBox", "0 0 4 4");
  await initialView.getByRole("button", { name: "Edit selected crop", exact: true }).click();
  await expect(crop.getByLabel("X")).toBeFocused();
  await crop.getByLabel("X").fill("1");
  await crop.getByLabel("Width").fill("3");
  await crop.getByRole("button", { name: "Apply crop" }).click();
  await expect(crop.getByLabel("X")).toHaveValue("1");
  await expect(crop.getByLabel("Width")).toHaveValue("3");
  await expect(initialView.getByText(/Unapplied field changes will not be saved/)).toHaveCount(0);
  await expect(mappedCrop).toHaveAttribute("x", "1");
  await expect(mappedCrop).toHaveAttribute("width", "3");
  await command("Undo");
  await expect(crop.getByLabel("X")).toHaveValue("0");
  await expect(crop.getByLabel("Width")).toHaveValue("4");
  await expect(mappedCrop).toHaveAttribute("x", "0");
  await expect(mappedCrop).toHaveAttribute("width", "4");
  await command("Redo");
  await expect(crop.getByLabel("X")).toHaveValue("1");
  await expect(crop.getByLabel("Width")).toHaveValue("3");
  // All three records share an ID. Applying the layer name must leave the other two drafts pending.
  const layer = await inkLayer();
  const frame = stillRecord(initialView, "frames");
  const region = stillRecord(initialView, "regions");
  const layerInput = layer.getByLabel("Name");
  const frameInput = frame.getByLabel("Name");
  const regionInput = region.getByLabel("Name");
  await assertUnaffectedNames(initialView, expect);
  await layerInput.fill("Saved Ink");
  await frameInput.fill("Pending Frame");
  await regionInput.fill("Pending Region");
  await expect(layerInput).toHaveValue("Saved Ink");
  await expect(frameInput).toHaveValue("Pending Frame");
  await expect(regionInput).toHaveValue("Pending Region");
  await layerInput.locator("xpath=..").getByRole("button", { name: "Apply", exact: true }).click();
  await expect(layer.locator("legend")).toHaveText("Saved Ink (still)");
  await expect(frame.locator(":scope > legend")).toHaveText("Still (still)");
  await expect(region.locator("legend")).toHaveText("Bank (still)");
  await expect(frameInput).toHaveValue("Pending Frame");
  await expect(regionInput).toHaveValue("Pending Region");
  const saveButton = initialView.getByRole("button", { name: "Save", exact: true });
  await expect(saveButton).toBeDisabled();
  await expect.poll(() => host.readBacking(path)).toEqual(original);
  await initialView.getByRole("button", { name: "Discard unapplied changes", exact: true }).click();
  await expect(saveButton).toBeEnabled();
  await expect(layerInput).toHaveValue("Saved Ink");
  await assertUnaffectedNames(initialView, expect);
  await command("Undo");
  await expect(await layerName()).toHaveValue("Ink");
  await assertUnaffectedNames(initialView, expect);
  await command("Redo");
  await expect(await layerName()).toHaveValue("Saved Ink");
  await assertUnaffectedNames(initialView, expect);
  await expect.poll(() => host.readBacking(path)).toEqual(original);
  const existingCheckpointIds = new Set((await host.checkpointGroups()).map((group) => group.id));
  await initialView.getByRole("button", { name: "Focus selected region", exact: true }).click();
  await expect(map).toHaveAttribute("viewBox", "1 0 3 4");
  await expect(mappedCrop).toHaveAttribute("x", "1");
  await initialView.getByRole("button", { name: "Edit selected crop", exact: true }).click();
  await expect((await cropRegion()).getByLabel("X")).toBeFocused();
  await (await cropRegion()).getByLabel("X").press("ControlOrMeta+s");
  await expect.poll(() => host.readBacking(path)).toEqual(expectedSaved);
  await assertSavedArtworkSaveDoesNotClaimOutputFreshness();
  await command("View: Close Editor");
  await expect(page.getByRole("tab", { name: /roof\.tkrart/ })).toHaveCount(0);
  await openNativeQuickOpenFile(page, expect, path);
  const savedView = await editor();
  await expect(stillRecord(savedView, "layers").getByLabel("Name")).toHaveValue("Saved Ink");
  await assertUnaffectedNames(savedView, expect);
  const savedCrop = await cropRegion();
  await expect(savedCrop.getByLabel("X")).toHaveValue("1");
  await expect(savedCrop.getByLabel("Width")).toHaveValue("3");
  await expect(savedView.locator('[data-artwork-map-region="still"]')).toHaveAttribute("width", "3");
  await expect.poll(() => host.readBacking(path)).toEqual(expectedSaved);
  for (const { path: filePath, bytes } of NATIVE_ARTWORK_SOURCE_CLOSURE_FILES) {
    await expect.poll(() => host.readBacking(filePath)).toEqual(bytes);
  }

  // The saved revision group includes transitive sources, unique payloads, and the absent referenced source.
  const checkpointPrefix = `Previous saved artwork source revision: ${path}`;
  const isNewArtworkCheckpoint = (group: { readonly id: string; readonly name: string | null }): boolean =>
    !existingCheckpointIds.has(group.id) && group.name?.startsWith(checkpointPrefix) === true;
  await expect.poll(async () => (await host.checkpointGroups()).filter(isNewArtworkCheckpoint).length, { timeout: 30_000 }).toBeGreaterThan(0);
  const firstCheckpoint = (await host.checkpointGroups()).filter(isNewArtworkCheckpoint).sort((left, right) => left.time.localeCompare(right.time))[0];
  if (firstCheckpoint?.name === null || firstCheckpoint === undefined) throw new Error("The saved artwork source checkpoint group was not persisted.");
  const expectedCheckpointPaths = [path, ...NATIVE_ARTWORK_SOURCE_CLOSURE_FILES.map((file) => file.path), NATIVE_ARTWORK_SOURCE_LINK_PATH];
  expect(firstCheckpoint.files.map((file) => file.path).sort()).toEqual(expectedCheckpointPaths.sort());
  const missingSourceFile = firstCheckpoint.files.find((file) => file.path === NATIVE_ARTWORK_SOURCE_LINK_PATH);
  expect(missingSourceFile?.before).toBeNull();
  expect(missingSourceFile?.after).toBeNull();
  // Save a later source revision, then restore the first saved group through the existing History UI.
  const laterValue = new TextEncoder().encode(new TextDecoder().decode(expectedSaved).replace('name: "Saved Ink"', 'name: "Later Ink"'));
  await applyLayerName("Later Ink");
  await save();
  await expect.poll(() => host.readBacking(path)).toEqual(laterValue);
  await assertSavedArtworkSaveDoesNotClaimOutputFreshness();
  for (const { path: filePath, bytes } of NATIVE_ARTWORK_SOURCE_CLOSURE_FILES) {
    const modified = new Uint8Array([...bytes, 0x23, 0x20, 0x6c, 0x61, 0x74, 0x65, 0x72]);
    await host.writeBacking(filePath, modified);
  }
  await host.writeBacking(NATIVE_ARTWORK_SOURCE_LINK_PATH, missingCreatedAfterCheckpoint);
  const restorePicker = await historyPicker();
  const savedGroup = restorePicker.getByRole("option").filter({ hasText: firstCheckpoint.name }).filter({ hasText: "8 files" });
  await expect(savedGroup).toHaveCount(1);
  const nativeRestoreReadStart = host.nativeRestoreReadEvents().length;
  const nativeRestoreRead = host.pauseNativeRestoreRead(`/${path}`);
  try {
    await savedGroup.click();
    await nativeRestoreRead;
    expect(host.nativeRestoreReadEvents().slice(nativeRestoreReadStart)).toEqual([{ kind: "readFile", path: `/${path}` }]);
  } finally {
    host.resumeRead();
  }
  await expect(page.locator(".notifications-toasts")).toContainText(/Recovery group restored/i, { timeout: 30_000 });
  await expect(page.locator(".notifications-toasts")).toContainText(`${path}: restored (Restored)`);
  await expect.poll(() => host.readBacking(path)).toEqual(original);
  for (const { path: filePath, bytes } of NATIVE_ARTWORK_SOURCE_CLOSURE_FILES) {
    await expect.poll(() => host.readBacking(filePath)).toEqual(bytes);
  }
  // A later-created file is kept as uncertain; the named group has no evidence authorizing its deletion.
  await expect.poll(() => host.readBackingIfPresent(NATIVE_ARTWORK_SOURCE_LINK_PATH)).toEqual(missingCreatedAfterCheckpoint);
  const restoredInk = await inkLayer();
  await expect(restoredInk.locator("legend")).toContainText("Ink");
  await expect(restoredInk.getByLabel("Name")).toHaveValue("Ink");


  // Canvas dimensions are drafts until the registered Grow canvas command applies both together.
  const grownEditor = await editor();
  const canvasSize = grownEditor.getByRole("group", { name: "Canvas size" });
  const canvasWidth = canvasSize.getByRole("spinbutton", { name: "Canvas width" });
  const canvasHeight = canvasSize.getByRole("spinbutton", { name: "Canvas height" });
  const grownMap = grownEditor.locator('svg[aria-label="Region map"]');
  const grownCrop = grownEditor.locator('[data-artwork-map-region="still"]');
  await grownEditor.getByRole("button", { name: "Whole canvas", exact: true }).click();
  await expect(canvasWidth).toHaveValue("4");
  await expect(canvasHeight).toHaveValue("4");
  await canvasWidth.fill("6");
  await canvasHeight.fill("5");
  await expect(grownMap).toHaveAttribute("viewBox", "0 0 4 4");
  await expect((await editor()).getByText("Canvas 4 × 4 px")).toBeVisible();
  await expect.poll(() => host.readBacking(path)).toEqual(original);
  await canvasSize.getByRole("button", { name: "Grow canvas", exact: true }).click();
  await expect(grownMap).toHaveAttribute("viewBox", "0 0 6 5");
  await expect((await editor()).getByText("Canvas 6 × 5 px")).toBeVisible();
  await expect(grownCrop).toHaveAttribute("x", "0");
  await expect(grownCrop).toHaveAttribute("y", "0");
  await expect(grownCrop).toHaveAttribute("width", "4");
  await expect(grownCrop).toHaveAttribute("height", "4");
  await command("Undo");
  await expect(canvasWidth).toHaveValue("4");
  await expect(canvasHeight).toHaveValue("4");
  await expect(grownMap).toHaveAttribute("viewBox", "0 0 4 4");
  await command("Redo");
  await expect(canvasWidth).toHaveValue("6");
  await expect(canvasHeight).toHaveValue("5");
  await expect(grownMap).toHaveAttribute("viewBox", "0 0 6 5");
  await save();
  await expect.poll(() => host.readBacking(path)).toEqual(expectedGrown);
  for (const { path: filePath, bytes } of NATIVE_ARTWORK_SOURCE_CLOSURE_FILES) {
    await expect.poll(() => host.readBacking(filePath)).toEqual(bytes);
  }
  await command("View: Close Editor");
  await expect.poll(() => grownEditor.isDetached()).toBe(true);
  await openNativeQuickOpenFile(page, expect, path);
  const reopenedGrowth = await editor();
  const reopenedCanvasSize = reopenedGrowth.getByRole("group", { name: "Canvas size" });
  await expect(reopenedCanvasSize.getByRole("spinbutton", { name: "Canvas width" })).toHaveValue("6");
  await expect(reopenedCanvasSize.getByRole("spinbutton", { name: "Canvas height" })).toHaveValue("5");
  await expect(reopenedGrowth.locator('svg[aria-label="Region map"]')).toHaveAttribute("viewBox", "0 0 6 5");
  await expect.poll(() => host.readBacking(path)).toEqual(expectedGrown);
  for (const { path: filePath, bytes } of NATIVE_ARTWORK_SOURCE_CLOSURE_FILES) {
    await expect.poll(() => host.readBacking(filePath)).toEqual(bytes);
  }

  // The later scalar-write refusal must leave the already-grown TextDocument source authoritative.
  await expect(await layerName()).toHaveValue("Ink");

  // A real host write refusal leaves local text dirty and the old file authoritative; the host log proves the write was attempted.
  const refusedValue = expectedRefused;
  const failedWriteStart = host.failedWriteEvents().length;
  const failedDetailStart = host.writeFailureDetails().length;
  await host.withBackingWriteRefused(path, async () => {
    await applyLayerName("Refused Ink");
    await save();
    await expect.poll(() => host.readBacking(path)).toEqual(expectedGrown);
    await expect(await layerName()).toHaveValue("Refused Ink");
    await expect((await editor()).getByText(/VS Code could not save/i)).toBeVisible();
  });
  expect(host.failedWriteEvents().slice(failedWriteStart).some((event) => event.path.endsWith(`/${path}`))).toBe(true);
  const failedDetails = host.writeFailureDetails().slice(failedDetailStart);
  expect(failedDetails.some((event) => event.path.endsWith(`/${path}`) && event.code === "EACCES" && event.message.length > 0)).toBe(true);
  console.log(`Refused artwork source write evidence: ${JSON.stringify(failedDetails)}`);
  await save();
  await expect.poll(() => host.readBacking(path)).toEqual(refusedValue);
  await assertSavedArtworkSaveDoesNotClaimOutputFreshness();

  // A saved manifest reopens after a host restart; the proof does not claim unsaved-buffer recovery.
  page = await host.restart(page);
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
  const restartedEditor = await editor();
  const restartedCanvasSize = restartedEditor.getByRole("group", { name: "Canvas size" });
  await expect(restartedCanvasSize.getByRole("spinbutton", { name: "Canvas width" })).toHaveValue("6");
  await expect(restartedCanvasSize.getByRole("spinbutton", { name: "Canvas height" })).toHaveValue("5");
  const reopenedCrop = await cropRegion();
  await expect(reopenedCrop.getByLabel("X")).toHaveValue("0");
  await expect(reopenedCrop.getByLabel("Width")).toHaveValue("4");
  await expect.poll(() => host.readBacking(path)).toEqual(refusedValue);

  // Reopen the persisted source and prove its payload and unowned text survived.
  await command("View: Close Editor");
  await openNativeQuickOpenFile(page, expect, path);
  const reopened = await editor();
  await expect(await layerName()).toHaveValue("Refused Ink");
  await expect(reopened.getByText(/2 cel\(s\).*1 recipe input\(s\)/)).toBeVisible();
  const reopenedManifestCrop = await cropRegion();
  await expect(reopenedManifestCrop.getByLabel("X")).toHaveValue("0");
  await expect(reopenedManifestCrop.getByLabel("Width")).toHaveValue("4");
  const savedText = new TextDecoder().decode(await host.readBacking(path));
  expect(savedText).toBe(new TextDecoder().decode(refusedValue));
  for (const retained of ["art/roof-base.tkrart", "frame: base", "region: full", "vendor.example", "version: \"1.0.0\"", "opaque: keep", "# authored comment survives", "# layer comment survives"]) {
    expect(savedText).toContain(retained);
  }
  const baseText = new TextDecoder().decode(await host.readBacking("art/roof-base.tkrart"));
  expect(baseText).toContain("art/trim.tkrart");
  await expect.poll(() => host.readBacking(NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH)).toEqual(NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES);
  expect(baseText).toContain(NATIVE_ARTWORK_SOURCE_LINK_PATH);
  // Create through the shared view, then exercise native TextDocument Undo/Redo and actual close/reopen.
  await reopened.getByRole("button", { name: "Create whole-canvas region", exact: true }).click();
  const createdRegion = reopened.locator('[data-artwork-map-region^="region-"]');
  await expect(createdRegion).toHaveCount(1);
  const createdId = await createdRegion.getAttribute("data-artwork-map-region");
  if (createdId === null) throw new Error("The native creation did not retain a region ID.");
  await expect(createdRegion).toHaveAttribute("width", "6");
  await expect(createdRegion).toHaveAttribute("height", "5");
  await command("Undo");
  await expect(createdRegion).toHaveCount(0);
  await command("Redo");
  await expect(createdRegion).toHaveAttribute("data-artwork-map-region", createdId);
  await expect.poll(() => host.readBacking(path)).toEqual(refusedValue);
  await save();
  await assertSavedArtworkSaveDoesNotClaimOutputFreshness();
  const regionSavedValue = await host.readBacking(path);
  const originalArtwork = artworkSourceCodec.read(refusedValue, path);
  const createdArtwork = artworkSourceCodec.read(regionSavedValue, path);
  if (!originalArtwork.ok || !createdArtwork.ok) throw new Error("Native region creation must save a valid source.");
  expect(createdArtwork.value.artwork.frames.find((frame) => frame.id === "still")?.regions.find((region) => region.region === createdId)?.rect)
    .toEqual([0, 0, 6, 5]);
  expect({
    ...createdArtwork.value.artwork,
    regions: createdArtwork.value.artwork.regions.filter((region) => region.id !== createdId),
    frames: createdArtwork.value.artwork.frames.map((frame) => ({
      ...frame, regions: frame.regions.filter((region) => region.region !== createdId),
    })),
  }).toEqual(originalArtwork.value.artwork);
  await command("View: Close Editor");
  await expect.poll(() => reopened.isDetached()).toBe(true);
  await openNativeQuickOpenFile(page, expect, path);
  const regionReopened = await editor();
  await expect(regionReopened.locator(`[data-artwork-map-region="${createdId}"]`)).toHaveAttribute("width", "6");
  await expect(regionReopened.locator(`[data-artwork-map-region="${createdId}"]`)).toHaveAttribute("height", "5");
  await expect.poll(() => host.readBacking(path)).toEqual(regionSavedValue);
  await expect.poll(() => host.readBacking(NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH)).toEqual(NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES);

  // This provider cannot stream bounded project reads. Its real native tile view must not invent
  // 32x32 artwork, while geometry edits still persist through the authoritative TextDocument.
  const tilePath = "art/managed-roof.tkrtle";
  const managedSample = `sample: {source: ${path}, frame: still, region: ${createdId}}`;
  const managedTile = `# Preserve this managed artwork reference.\ncontract: tile\nversion: 1.0.0-pre.1\nname: Managed roof\nprojection: 2d\nrole: wall\nvisual: {transparent: {mode: alpha}, ${managedSample}}\n`;
  await host.writeBacking(tilePath, new TextEncoder().encode(managedTile));
  const geometryEditor = async (): Promise<Frame> => {
    let found: Frame | undefined;
    await expect.poll(async () => {
      for (const candidate of page.frames()) {
        if (await candidate.getByRole("region", { name: "Collision and walk-behind", exact: true }).isVisible().catch(() => false)) {
          found = candidate;
          return true;
        }
      }
      return false;
    }, { timeout: 20_000 }).toBe(true);
    if (found === undefined) throw new Error("The managed native tile geometry editor did not open.");
    return found;
  };
  await openNativeQuickOpenFile(page, expect, tilePath);
  const tileFrame = await geometryEditor();
  const tileView = tileFrame.getByRole("region", { name: "Collision and walk-behind", exact: true });
  await expect(tileView).toContainText(/preview unavailable/i);
  await expect(tileView).toContainText(/bounded|cannot safely stream/i);
  await expect(tileView).toContainText(/picture.*unknown/i);
  await expect(tileView.locator("svg rect").filter({ hasText: /^Picture frame$/ })).toHaveCount(0);
  await drawNativeShape(tileFrame, expect, "solid", "Managed rail", [[0, 1], [6, 1]]);
  await tileView.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(async () => new TextDecoder().decode(await host.readBacking(tilePath))).toContain("Managed rail");
  const savedManagedTile = await host.readBacking(tilePath);
  expect(new TextDecoder().decode(savedManagedTile)).toContain(managedSample);
  expect(new TextDecoder().decode(savedManagedTile)).toContain("# Preserve this managed artwork reference.");
  expect(await host.readBacking(path)).toEqual(regionSavedValue);
  expect(await host.readBacking(NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH)).toEqual(NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES);
  await command("View: Close Editor");
  await expect.poll(() => tileFrame.isDetached()).toBe(true);
  await openNativeQuickOpenFile(page, expect, tilePath);
  const tileReopened = (await geometryEditor()).getByRole("region", { name: "Collision and walk-behind", exact: true });
  await expect(tileReopened.locator('[data-tkr-shape="solid:0"]')).toContainText("Managed rail");
  await expect(tileReopened.locator("svg rect").filter({ hasText: /^Picture frame$/ })).toHaveCount(0);
  expect(await host.readBacking(tilePath)).toEqual(savedManagedTile);
  await command("View: Close Editor");
  await openNativeQuickOpenFile(page, expect, path);
  // A linked dependency is refused before its target is read; the prior saved source stays authoritative.
  const symlinkReadStart = host.readEvents().length;
  await host.withOutsideSymlink(NATIVE_ARTWORK_SOURCE_LINK_PATH, async () => {
    await applyLayerName("Link Refused Ink");
    await save();
    await expect.poll(() => host.readBacking(path)).toEqual(regionSavedValue);
    await expect(await layerName()).toHaveValue("Link Refused Ink");
    await expect(page.locator(".notifications-toasts")).toContainText(/save was cancelled/i);
    expect(host.readEvents().slice(symlinkReadStart).some((event) =>
      event.kind === "readFile" && event.path.endsWith(`/${NATIVE_ARTWORK_SOURCE_LINK_PATH}`),
    )).toBe(false);
  });
}

/** Prove an unavailable revision checkpoint refuses an artwork save on a fresh host. */
export async function runVscodeNativeArtworkCheckpointRefusalProof(
  initialPage: Page,
  expect: Expect,
  workbenchUrl: string,
  host: Host,
): Promise<void> {
  const page = initialPage;
  await Promise.all(NATIVE_ARTWORK_SOURCE_CLOSURE_FILES.map(({ path, bytes }) => host.writeBacking(path, bytes)));
  await page.goto(workbenchUrl, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
  await openNativeQuickOpenFile(page, expect, NATIVE_ARTWORK_SOURCE_PROOF_PATH);
  let found: Frame | undefined;
  await expect.poll(async () => {
    for (const frame of page.frames()) {
      if (await frame.getByRole("main", { name: "Native artwork source" }).isVisible().catch(() => false)) {
        found = frame;
        return true;
      }
    }
    return false;
  }, { timeout: 30_000 }).toBe(true);
  if (found === undefined) throw new Error("The native artwork source view did not open");
  const editorFrame = found;
  const layer = stillRecord(editorFrame, "layers");
  const layerName = layer.getByLabel("Name");
  await expect(layerName).toHaveValue("Ink");
  await layerName.fill("Checkpoint Refused Ink");
  await layerName.locator("xpath=..").getByRole("button", { name: "Apply", exact: true }).click();
  await expect(layer.locator("legend")).toContainText("Checkpoint Refused Ink");
  await expect(editorFrame.getByText(/Unapplied field changes will not be saved/)).toHaveCount(0);
  const savedBefore = await host.readBacking(NATIVE_ARTWORK_SOURCE_PROOF_PATH);
  const failureStart = host.writeFailureDetails().length;
  await host.withCheckpointWriteRefused(async () => {
    await stillRecord(editorFrame, "frames").getByRole("group", { name: "still crop" }).getByLabel("X").press("ControlOrMeta+s");
    await expect.poll(() => host.readBacking(NATIVE_ARTWORK_SOURCE_PROOF_PATH)).toEqual(savedBefore);
    await expect(layer.getByLabel("Name")).toHaveValue("Checkpoint Refused Ink");
    await expect(page.locator(".notifications-toasts")).toContainText(/save was cancelled/i);
  });
  expect(host.writeFailureDetails().slice(failureStart).some((event) => event.path.includes("/.tkr-history/groups/"))).toBe(true);
}

