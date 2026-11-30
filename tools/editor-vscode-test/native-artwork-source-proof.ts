import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import type { expect as playwrightExpect, Frame, Page } from "@playwright/test";
import { openNativeQuickOpenFile } from "./native-quick-open.ts";

type Expect = typeof playwrightExpect;
export const NATIVE_ARTWORK_SOURCE_PROOF_PATH = "Art/roof.tkrart";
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

function canonicalRgbaPng(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 255, 0, 0, 255]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export const NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES = canonicalRgbaPng();
export const NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH =
  `.tkr-artwork-pixels/${createHash("sha256").update(NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES).digest("hex")}.png`;

export const NATIVE_ARTWORK_SOURCE_FIXTURE = `# authored comment survives
contract: artwork-source
version: 1.0.0-pre.1
canvas: [4, 4]
layers: [{id: ink, name: Ink, visible: true, opacity: 255}] # layer comment survives
regions: [{id: bank, name: Bank}]
frames:
  - id: still
    name: Still
    durationMs: 200
    cels: [{layer: ink, png: ${NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH}, offset: [0, 0]}]
    regions: [{region: bank, rect: [0, 0, 4, 4]}]
    recipe:
      inputs:
        - sample: {managed: {source: Art/missing.tkrart, frame: ghost, region: absent}}
          offset: [0, 0]
    overrides: []
retired: {layers: [], frames: [], regions: []}
pluginData:
  vendor.example: {opaque: keep}
`;

interface Host {
  readBacking(path: string): Promise<Uint8Array>;
  writeBacking(path: string, bytes: Uint8Array): Promise<void>;
  withBackingWriteRefused(path: string, check: () => Promise<void>): Promise<void>;
  restart(page: Page): Promise<Page>;
}

/** Prove the shipped VS Code host owns source edits, conflicts, saves, refused writes and saved revision restore. */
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
  const layerName = async () => (await editor()).getByRole("region", { name: "Artwork layers" }).getByLabel("Name");
  const command = async (title: string): Promise<void> => {
    await page.keyboard.press("ControlOrMeta+Shift+P");
    const widget = page.locator(".quick-input-widget");
    const input = widget.locator("input:visible");
    await expect(input).toHaveCount(1);
    await input.fill(`>${title}`);
    await page.getByRole("option", { name: new RegExp(`^${title}(?:,|$)`) }).click();
    await expect(widget).toBeHidden();
  };
  const applyLayerName = async (value: string): Promise<void> => {
    const current = await editor();
    const layers = current.getByRole("region", { name: "Artwork layers" });
    await layers.getByLabel("Name").fill(value);
    await layers.getByLabel("Name").locator("xpath=..").getByRole("button", { name: "Apply" }).click();
    await expect(await layerName()).toHaveValue(value);
  };
  const save = async (): Promise<void> => {
    await (await editor()).getByRole("button", { name: "Save", exact: true }).click();
  };
  const path = NATIVE_ARTWORK_SOURCE_PROOF_PATH;
  const expectedSaved = new TextEncoder().encode(new TextDecoder().decode(original).replace("name: Ink", 'name: "Saved Ink"'));
  await openNativeQuickOpenFile(page, expect, path);
  await expect(await layerName()).toHaveValue("Ink");
  const initialView = await editor();
  await expect(initialView.getByText(/1 cel\(s\).*1 recipe input/)).toBeVisible();
  await applyLayerName("Saved Ink");
  await command("Undo");
  await expect(await layerName()).toHaveValue("Ink");
  await command("Redo");
  await expect(await layerName()).toHaveValue("Saved Ink");
  await save();
  await expect.poll(() => host.readBacking(path)).toEqual(expectedSaved);

  // A real host write refusal leaves local text dirty and the old file authoritative; retry succeeds.
  const refusedValue = new TextEncoder().encode(new TextDecoder().decode(expectedSaved).replace('name: "Saved Ink"', 'name: "Refused Ink"'));
  await host.withBackingWriteRefused(path, async () => {
    await applyLayerName("Refused Ink");
    await save();
    await expect.poll(() => host.readBacking(path)).toEqual(expectedSaved);
    await expect(await layerName()).toHaveValue("Refused Ink");
  });
  await save();
  await expect.poll(() => host.readBacking(path)).toEqual(refusedValue);

  // A saved manifest reopens after a host restart; the proof does not claim unsaved-buffer recovery.
  page = await host.restart(page);
  await expect(page.locator(".monaco-workbench")).toBeVisible({ timeout: 60_000 });
  await editor();
  await expect(await layerName()).toHaveValue("Refused Ink");
  await expect.poll(() => host.readBacking(path)).toEqual(refusedValue);

  // Reopen the persisted source and prove its payload and unowned text survived.
  await command("View: Close Editor");
  await openNativeQuickOpenFile(page, expect, path);
  const reopened = await editor();
  await expect(await layerName()).toHaveValue("Refused Ink");
  await expect(reopened.getByText(/1 cel\(s\).*1 recipe input/)).toBeVisible();
  await expect.poll(() => host.readBacking(path)).toEqual(refusedValue);
  const savedText = new TextDecoder().decode(await host.readBacking(path));
  for (const retained of ["Art/missing.tkrart", "frame: ghost", "region: absent", "vendor.example", "opaque: keep", "# authored comment survives", "# layer comment survives"]) {
    expect(savedText).toContain(retained);
  }
  await expect.poll(() => host.readBacking(NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH)).toEqual(NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES);

  // The generic BinaryDocument route detects a changed file at save time in this host, which does not claim live file watching.
  const diskVersion = (name: string): Uint8Array => new TextEncoder().encode(new TextDecoder().decode(refusedValue).replace('"Refused Ink"', `"${name}"`));
  await applyLayerName("Local Ink");
  const external = diskVersion("External Ink");
  await host.writeBacking(path, external);
  await save();
  const conflict = (await editor()).getByRole("alert");
  await expect(conflict).toBeVisible({ timeout: 30_000 });
  await expect(conflict).toContainText("Nothing was saved");
  await expect(await layerName()).toHaveValue("Local Ink");
  await expect.poll(() => host.readBacking(path)).toEqual(external);
  await conflict.getByRole("button", { name: "Keep my version" }).click();
  await expect(conflict).toBeHidden();
  const keptLocal = diskVersion("Local Ink");
  await save();
  await expect.poll(() => host.readBacking(path)).toEqual(keptLocal);

  // The first real save created a manual history entry whose exact source bytes can be restored.
  await page.keyboard.press("ControlOrMeta+Shift+P");
  const commandWidget = page.locator(".quick-input-widget");
  const commandInput = commandWidget.locator("input:visible");
  await expect(commandInput).toHaveCount(1);
  await commandInput.fill(">RPG Toolkit: Document history");
  const historyCommand = page.getByRole("option", { name: /^RPG Toolkit: Document history(?:,|$)/ });
  await expect(historyCommand).toHaveCount(1);
  await historyCommand.click();
  const historyPicker = page.locator(".quick-input-widget");
  await expect(historyPicker.getByRole("textbox", { name: "Restore a saved version or recovery group" })).toBeVisible();
  const savedDigest = createHash("sha256").update(expectedSaved).digest("hex").slice(0, 12);
  const savedRevision = historyPicker.getByRole("option").filter({ hasText: "saved" }).filter({ hasText: savedDigest });
  await expect(savedRevision).toHaveCount(1);
  await savedRevision.click();
  const restoreReport = page.getByRole("dialog", { name: /Info: Restored/ });
  await expect(restoreReport).toBeVisible({ timeout: 30_000 });
  await expect(restoreReport).toContainText(path);
  const restoredSource = new TextDecoder().decode(await host.readBacking(path));
  if (restoredSource !== new TextDecoder().decode(expectedSaved)) throw new Error(`History restored unexpected source bytes: ${restoredSource}`);
  await expect(await layerName()).toHaveValue("Saved Ink");
  await expect.poll(() => host.readBacking(NATIVE_ARTWORK_SOURCE_PAYLOAD_PATH)).toEqual(NATIVE_ARTWORK_SOURCE_PAYLOAD_BYTES);
}

