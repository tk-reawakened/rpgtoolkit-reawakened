import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { createEmptyMainFile, newProjectMainFile, writeMainFile } from "@tk-reawakened/core";
import { applyMainSettings, buildNewBoard } from "@tk-reawakened/editor-model";
import { evaluateStoredRead } from "./support/stored-file.ts";
import { expectUnsaved } from "./support/document-state.ts";

const toneSeconds = 0.24;

function wav(): Uint8Array {
  const rate = 8_000;
  const samples = rate * toneSeconds;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  for (const [offset, tag] of [[0, "RIFF"], [8, "WAVEfmt "], [36, "data"]] as const) {
    bytes.set(Buffer.from(tag, "ascii"), offset);
  }
  for (const [offset, value] of [[4, bytes.length - 8], [16, 16], [24, rate], [28, rate * 2], [40, samples * 2]]) {
    view.setUint32(offset!, value!, true);
  }
  for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(offset!, value!, true);
  for (let i = 0; i < samples; i += 1) view.setInt16(44 + i * 2, Math.round(16_000 * Math.sin(2 * Math.PI * 440 * i / rate)), true);
  return bytes;
}

// Format 0, one middle C sounding for one beat.
const midiSeconds = 0.5; // The default MIDI tempo is 120 beats per minute.
const midi = new Uint8Array([77, 84, 104, 100, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 77, 84, 114, 107, 0, 0, 0, 12, 0, 144, 60, 100, 96, 128, 60, 0, 0, 255, 47, 0]);
interface AudioProofWindow extends Window {
  auditionGraph?: { readonly context: BaseAudioContext; readonly analyser: AnalyserNode };
}

async function signal(page: Page): Promise<{ time: number; peak: number }> {
  return page.evaluate(() => {
    const graph = (window as AudioProofWindow).auditionGraph;
    if (graph === undefined) return { time: 0, peak: 0 };
    const samples = new Float32Array(graph.analyser.fftSize);
    graph.analyser.getFloatTimeDomainData(samples);
    let peak = 0;
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
    return { time: graph.context.currentTime, peak };
  });
}

test("editor auditions real WAV, SF3-in-SF2-named MIDI banks and Ogg Opus, and Stop silences each while looping", async ({ page }) => {
  const main = writeMainFile(applyMainSettings(newProjectMainFile(), { defaultSoundFont: "project.sf2" }));
  if (!main.ok) throw new Error("The proof main file must serialize");
  const board = buildNewBoard({ name: "audition", coordSystem: "2d", pixelCoordinates: false, width: 4, height: 3, layers: 1, backgroundImage: "", template: null });
  if (!board.ok) throw new Error(board.message);
  const bank = readFileSync(new URL("../../../packages/synth/test/fixtures/test-minimal.sf3", import.meta.url));
  const opus = readFileSync(new URL("../../../packages/editor-model/test/fixtures/audio/tiny.opus", import.meta.url));
  const files = Object.fromEntries(Object.entries({
    "Main/demo.gam": main.value,
    "Boards/audition.brd": board.bytes,
    "Media/tone.wav": wav(),
    "Media/theme.mid": midi,
    "Media/song.opus": opus,
    "Media/project.sf2": bank,
    "Media/unsupported.ogg": Uint8Array.of(0),
  }).map(([path, bytes]) => [path, Buffer.from(bytes).toString("base64")]));
  const folder = `Audition-${randomUUID()}`;
  const bundledRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/dist/TK-16.sf2")) bundledRequests.push(request.url());
  });
  await page.addInitScript(({ files, folder }) => {
    // Use the native worklet and output graph. The analyser is only a second connection observing real PCM.
    const NativeWorklet = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends NativeWorklet {
      constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
        super(context, name, options);
        if (name !== "tkr-pcm-processor") return;
        const analyser = context.createAnalyser();
        this.connect(analyser);
        (window as AudioProofWindow).auditionGraph = { context, analyser };
      }
    };
    let project: Promise<FileSystemDirectoryHandle> | undefined;
    Object.defineProperty(window, "showDirectoryPicker", { value: () => project ??= (async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
      for (const [path, bytes] of Object.entries(files)) {
        const [dir, file] = path.split("/");
        const parent = await root.getDirectoryHandle(dir!, { create: true });
        const stream = await (await parent.getFileHandle(file!, { create: true })).createWritable();
        await stream.write(Uint8Array.from(atob(bytes), (char) => char.charCodeAt(0)));
        await stream.close();
      }
      return root;
    })() });
  }, { files, folder });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const boards = page.getByRole("treeitem", { name: /^Boards, folder/ });
  if (await boards.getAttribute("aria-expanded") !== "true") await boards.dblclick();
  await page.getByRole("treeitem", { name: /^audition\.brd,/ }).dblclick();
  const properties = page.locator(".tkr-board-inspector:visible").locator(".tkr-board-properties");
  await properties.locator("summary").first().click();
  const field = properties.getByRole("textbox", { name: "Background music", exact: true });
  const group = properties.getByRole("group", { name: "Background music audition" });
  const play = group.getByRole("button", { name: "Play background music", exact: true });
  const stop = group.getByRole("button", { name: "Stop", exact: true });
  const loop = group.getByRole("checkbox", { name: "Loop playback" });
  const polling = { intervals: [25, 50, 75, 100], timeout: 7_000 };
  const audible = async (): Promise<void> => {
    await expect.poll(async () => (await signal(page)).peak, polling).toBeGreaterThan(0.002);
  };
  const silenceAfter = async (elapsed: number): Promise<void> => {
    const until = (await signal(page)).time + elapsed;
    await expect.poll(async () => {
      const sample = await signal(page);
      return sample.time >= until && sample.peak < 0.00001;
    }, polling).toBe(true);
  };

  await field.fill("tone.wav");
  await play.click();
  await audible();
  await silenceAfter(toneSeconds);

  await loop.check();
  await play.click();
  await audible();
  const afterThreePasses = (await signal(page)).time + toneSeconds * 3;
  await expect.poll(async () => {
    const sample = await signal(page);
    return sample.time >= afterThreePasses && sample.peak > 0.002;
  }, polling).toBe(true);
  await stop.click();
  await silenceAfter(toneSeconds);

  await field.fill("theme.mid");
  await play.click();
  await audible();
  const afterTwoMidiPasses = (await signal(page)).time + midiSeconds * 2;
  await expect.poll(async () => {
    const sample = await signal(page);
    return sample.time >= afterTwoMidiPasses && sample.peak > 0.002;
  }, { ...polling, message: "MIDI remains audible beyond its one-shot duration" }).toBe(true);
  await stop.click();
  let silentSince: number | null = null;
  await expect.poll(async () => {
    const { time, peak } = await signal(page);
    if (peak >= 0.00001) {
      silentSince = null;
      return false;
    }
    silentSince ??= time;
    return time - silentSince >= midiSeconds * 2;
  }, { ...polling, message: "Stop keeps MIDI silent across two expected loop periods" }).toBe(true);
  expect(bundledRequests, "MIDI played using the project's own bank without fetching the fallback").toEqual([]);

  // 14.16: an Ogg Opus file plays through the browser's own decoder, and Stop silences it.
  await field.fill("song.opus");
  await play.click();
  await audible();
  await stop.click();
  await silenceAfter(toneSeconds);

  await field.fill("unsupported.ogg");
  await play.click();
  await expect(group.getByRole("alert")).toHaveText('Audition plays WAV, MIDI, Ogg Opus, Ogg Vorbis, MP3 and FLAC files, judged by their contents. "unsupported.ogg" is not one of those. No decoder accepts these bytes: not WAV, MIDI, Ogg Opus, Ogg Vorbis, MP3 or FLAC.');
  // Leaving the field to press Play made its text part of the board; nothing is written until Save (#5016).
  await expectUnsaved(page);
  const onDisk = await evaluateStoredRead(page, async ({ folder, paths }) => {
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const digests: string[] = [];
    for (const path of paths) {
      const [dir, file] = path.split("/");
      const entry = await (await root.getDirectoryHandle(dir!)).getFileHandle(file!);
      const digest = await crypto.subtle.digest("SHA-256", await (await entry.getFile()).arrayBuffer());
      digests.push(Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""));
    }
    return digests;
  }, { folder, paths: Object.keys(files) });
  expect(onDisk).toEqual(Object.values(files).map((bytes) => createHash("sha256").update(bytes, "base64").digest("hex")));
});
test("a loose board auditions its root Media folder while a nested game Main is active", async ({ page }) => {
  const main = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  if (!main.ok) throw new Error("The proof main file must serialize");
  const board = buildNewBoard({ name: "loose-audition", coordSystem: "2d", pixelCoordinates: false, width: 4, height: 3, layers: 1, backgroundImage: "", template: null });
  if (!board.ok) throw new Error(board.message);
  const rootTone = wav();
  const gameTone = wav();
  gameTone.fill(0, 44);
  const files = Object.fromEntries(Object.entries({
    "Main/A.gam": main.value,
    "Boards/loose.brd": board.bytes,
    "Media/tone.wav": rootTone,
    "Game/A/Media/tone.wav": gameTone,
  }).map(([path, bytes]) => [path, Buffer.from(bytes).toString("base64")]));
  const folder = `Loose-Audition-${randomUUID()}`;
  await page.addInitScript(({ files, folder }) => {
    const NativeWorklet = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends NativeWorklet {
      constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
        super(context, name, options);
        if (name !== "tkr-pcm-processor") return;
        const analyser = context.createAnalyser();
        this.connect(analyser);
        (window as AudioProofWindow).auditionGraph = { context, analyser };
      }
    };
    let project: Promise<FileSystemDirectoryHandle> | undefined;
    Object.defineProperty(window, "showDirectoryPicker", { value: () => project ??= (async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
      for (const [path, encoded] of Object.entries(files)) {
        const parts = path.split("/");
        const file = parts.pop()!;
        let parent = root;
        for (const part of parts) parent = await parent.getDirectoryHandle(part, { create: true });
        const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
        const stream = await (await parent.getFileHandle(file, { create: true })).createWritable();
        await stream.write(bytes);
        await stream.close();
      }
      return root;
    })() });
  }, { files, folder });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const mainFolder = page.getByRole("treeitem", { name: /^Main, folder/ });
  if (await mainFolder.getAttribute("aria-expanded") !== "true") await mainFolder.dblclick();
  await page.getByRole("treeitem", { name: /^A\.gam,/ }).dblclick();
  await expect(page.getByRole("tab", { name: "Main/A.gam", exact: true })).toBeVisible();
  const boards = page.getByRole("treeitem", { name: /^Boards, folder/ });
  if (await boards.getAttribute("aria-expanded") !== "true") await boards.dblclick();
  await page.getByRole("treeitem", { name: /^loose\.brd,/ }).dblclick();
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: "View", exact: true }).hover();
  await page.getByRole("menuitem", { name: "Toggle Split Second View", exact: true }).click();
  const mirror = page.locator("#mirror");
  const mirrorProperties = mirror.locator(".tkr-board-properties");
  await expect(mirrorProperties).toBeVisible();
  await mirrorProperties.locator("summary").first().click();
  const mirrorField = mirrorProperties.getByRole("textbox", { name: "Background music", exact: true });
  await mirrorField.fill("tone.wav");
  const mirrorPlay = mirrorProperties.getByRole("group", { name: "Background music audition" })
    .getByRole("button", { name: "Play background music", exact: true });
  await mirrorPlay.click();
  await expect.poll(async () => (await signal(page)).peak, { intervals: [25, 50, 75, 100], timeout: 7_000 }).toBeGreaterThan(0.002);

  const properties = page.locator(".tkr-board-inspector:visible").locator(".tkr-board-properties");
  await properties.locator("summary").first().click();
  const field = properties.getByRole("textbox", { name: "Background music", exact: true });
  const play = properties.getByRole("group", { name: "Background music audition" }).getByRole("button", { name: "Play background music", exact: true });
  await field.fill("tone.wav");
  await play.click();
  await expect.poll(async () => (await signal(page)).peak, { intervals: [25, 50, 75, 100], timeout: 7_000 }).toBeGreaterThan(0.002);
});
test("Save As refreshes a newly created game's owner before its split audition", async ({ page }) => {
  const mainA = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "A" });
  const mainB = writeMainFile({ ...createEmptyMainFile(), major: 2, minor: 9, projectPath: "B" });
  if (!mainA.ok || !mainB.ok) throw new Error("The proof main files must serialize");
  const board = buildNewBoard({ name: "owner-audition", coordSystem: "2d", pixelCoordinates: false, width: 4, height: 3, layers: 1, backgroundImage: "", template: null });
  if (!board.ok) throw new Error(board.message);
  const quietTone = wav();
  quietTone.fill(0, 44);
  const files = Object.fromEntries(Object.entries({
    "Main/A.gam": mainA.value,
    "Main/B.gam": mainB.value,
    "Game/A/Boards/source.brd": board.bytes,
    "Game/A/Media/b-tone.wav": quietTone,
  }).map(([path, bytes]) => [path, Buffer.from(bytes).toString("base64")]));
  const folder = `Save-As-Audition-${randomUUID()}`;
  await page.addInitScript(({ files, folder }) => {
    const NativeWorklet = window.AudioWorkletNode;
    window.AudioWorkletNode = class extends NativeWorklet {
      constructor(context: BaseAudioContext, name: string, options?: AudioWorkletNodeOptions) {
        super(context, name, options);
        if (name !== "tkr-pcm-processor") return;
        const analyser = context.createAnalyser();
        this.connect(analyser);
        (window as AudioProofWindow).auditionGraph = { context, analyser };
      }
    };
    let project: Promise<FileSystemDirectoryHandle> | undefined;
    Object.defineProperty(window, "showDirectoryPicker", { value: () => project ??= (async () => {
      const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
      for (const [path, encoded] of Object.entries(files)) {
        const parts = path.split("/");
        const file = parts.pop()!;
        let parent = root;
        for (const part of parts) parent = await parent.getDirectoryHandle(part, { create: true });
        const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
        const stream = await (await parent.getFileHandle(file, { create: true })).createWritable();
        await stream.write(bytes);
        await stream.close();
      }
      return root;
    })() });
  }, { files, folder });
  await page.goto("/tools/browser/editor-web/index.html");
  await page.getByRole("button", { name: "Open project folder", exact: true }).click();
  await expect(page.getByLabel("Game in project")).toHaveValue("Main/A.gam");
  await page.getByRole("button", { name: "Open selected game", exact: true }).click();
  await page.getByRole("button", { name: "Files", exact: true }).click();
  const mainFolder = page.getByRole("treeitem", { name: /^Main, folder/ });
  if (await mainFolder.getAttribute("aria-expanded") !== "true") await mainFolder.dblclick();
  await page.getByRole("treeitem", { name: /^A\.gam,/ }).dblclick();
  await expect(page.getByRole("tab", { name: "Main/A.gam", exact: true })).toBeVisible();
  const gameFolder = page.getByRole("treeitem", { name: /^Game, folder/ });
  if (await gameFolder.getAttribute("aria-expanded") !== "true") await gameFolder.dblclick();
  const aFolder = page.getByRole("treeitem", { name: /^A, folder/ });
  if (await aFolder.getAttribute("aria-expanded") !== "true") await aFolder.dblclick();
  const boards = page.getByRole("treeitem", { name: /^Boards, folder/ });
  if (await boards.getAttribute("aria-expanded") !== "true") await boards.dblclick();
  await page.getByRole("treeitem", { name: /^source\.brd,/ }).dblclick();
  await expect(page.getByRole("tab", { name: "Game/A/Boards/source.brd", exact: true })).toBeVisible();
  expect(await page.evaluate(async (folder) => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder);
    const game = await project.getDirectoryHandle("Game");
    try {
      await game.getDirectoryHandle("B");
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return false;
      throw error;
    }
  }, folder)).toBe(false);
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: /Save As/i }).click();
  const saveDialog = page.getByRole("dialog");
  await saveDialog.getByRole("textbox").fill("Game/B/Boards/copy.brd");
  await saveDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Game/B/Boards/copy.brd", exact: true })).toBeVisible();
  await page.evaluate(async ({ folder, encoded }) => {
    const root = await navigator.storage.getDirectory();
    const project = await root.getDirectoryHandle(folder);
    const game = await project.getDirectoryHandle("Game", { create: true });
    const destination = await game.getDirectoryHandle("B");
    const media = await destination.getDirectoryHandle("Media", { create: true });
    const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const stream = await (await media.getFileHandle("b-tone.wav", { create: true })).createWritable();
    await stream.write(bytes);
    await stream.close();
  }, { folder, encoded: Buffer.from(wav()).toString("base64") });
  await expect(page.getByRole("tab", { name: "Game/A/Boards/source.brd", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Application menu" }).click();
  await page.getByRole("menuitem", { name: "View", exact: true }).hover();
  await page.getByRole("menuitem", { name: "Toggle Split Second View", exact: true }).click();
  const mirror = page.locator("#mirror");
  const properties = mirror.locator(".tkr-board-properties");
  await expect(properties).toBeVisible();
  await properties.locator("summary").first().click();
  const music = properties.getByRole("textbox", { name: "Background music", exact: true });
  await music.fill("b-tone.wav");
  await properties.getByRole("group", { name: "Background music audition" })
    .getByRole("button", { name: "Play background music", exact: true }).click();
  await expect.poll(async () => (await signal(page)).peak, { intervals: [25, 50, 75, 100], timeout: 7_000 }).toBeGreaterThan(0.002);
});
