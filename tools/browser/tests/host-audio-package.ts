import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { BinaryReader, decodeAudioPlaybackInfo, loadPackage, readBoard, writeBoard } from "@tk-reawakened/core";
import type { Page } from "@playwright/test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const formats = [
  "host-opus.ogg", "host-vorbis.ogg", "host-mp3.mp3", "host-flac.flac",
  "host-pcm24.wav", "host-pcm32.wav", "host-float32.wav",
] as const;

export type HostAudioFormat = typeof formats[number];
export const HOST_AUDIO_FORMATS: readonly HostAudioFormat[] = formats;

/** Decode a fixture independently in the host, then fit it to the file header's tick-derived playback length. */
export async function decodeExpectedHostPcm(page: Page, assetBytes: Uint8Array) {
  const decoded = decodeAudioPlaybackInfo(assetBytes);
  if (decoded === null || !decoded.ok || decoded.value.info.lengthTicks === null) throw new Error("fixture has no fixed playback metadata");
  const playback = decoded.value;
  return page.evaluate(async ({ bytes, meta }) => {
    const context = new AudioContext();
    const encoded = Uint8Array.from(bytes);
    const decodedAudio = await context.decodeAudioData(encoded.buffer as ArrayBuffer);
    const sourceRate = meta.sampleRateHz ?? context.sampleRate;
    const outputFrames = (frames: number): number => Math.floor(frames * context.sampleRate / sourceRate);
    const withDelay = Math.min(
      Math.abs(decodedAudio.length - outputFrames(meta.encodedFrames)),
      Math.abs(decodedAudio.length - outputFrames(meta.encodedFrames - meta.trailingPaddingFrames)),
    );
    const withoutDelay = Math.min(
      Math.abs(decodedAudio.length - outputFrames(meta.encodedFrames - meta.leadingDelayFrames)),
      Math.abs(decodedAudio.length - outputFrames(meta.encodedFrames - meta.leadingDelayFrames - meta.trailingPaddingFrames)),
    );
    const delayFrames = meta.leadingDelayFrames > 0 && withDelay < withoutDelay
      ? Math.min(outputFrames(meta.leadingDelayFrames), decodedAudio.length)
      : 0;
    const expectedFrames = Math.max(1, Math.floor((meta.lengthTicks * context.sampleRate + 30) / 60));
    const samples = new Array<number>(expectedFrames * meta.channels).fill(0);
    const copiedFrames = Math.min(expectedFrames, Math.max(0, decodedAudio.length - delayFrames));
    const left = decodedAudio.getChannelData(0);
    const right = meta.channels === 2 ? decodedAudio.getChannelData(1) : left;
    for (let frame = 0; frame < copiedFrames; frame += 1) {
      samples[frame * meta.channels] = left[frame + delayFrames] ?? 0;
      if (meta.channels === 2) samples[frame * 2 + 1] = right[frame + delayFrames] ?? 0;
    }
    const rate = context.sampleRate;
    await context.close();
    return { rate, channels: meta.channels, samples };
  }, {
    bytes: Array.from(assetBytes),
    meta: {
      channels: playback.info.channels,
      sampleRateHz: playback.info.sampleRateHz,
      lengthTicks: playback.info.lengthTicks,
      encodedFrames: playback.encodedFrames,
      leadingDelayFrames: playback.leadingDelayFrames,
      trailingPaddingFrames: playback.trailingPaddingFrames,
    },
  });
}

/** Build an actual distribution package through make-package, with one host-decode track as board music. */
export function makeHostAudioPackage(format: HostAudioFormat) {
  const name = `host-audio-${format.replaceAll(".", "-")}`;
  const directory = mkdtempSync(join(tmpdir(), `${name}-`));
  const packagePath = join(directory, `${name}.tpk`);
  try {
    const loaded = loadPackage({ kind: "tpk", name: "demo.tpk", bytes: new Uint8Array(readFileSync(join(root, "fixtures/packages/demo.tpk"))) });
    if (!loaded.ok) throw new Error(loaded.error.message);
    const files = loaded.value.files.filter((file) => file.path !== "manifest.json").map(({ path, bytes }) => ({ path, bytes }));
    const boardIndex = files.findIndex((file) => file.path === "Boards/start.brd");
    if (boardIndex < 0) throw new Error("demo package is missing Boards/start.brd");
    const board = readBoard(new BinaryReader(files[boardIndex]!.bytes, "Boards/start.brd"));
    if (!board.ok) throw new Error(board.error.message);
    const updated = writeBoard({ ...board.value, properties: { ...board.value.properties, backgroundMusic: `Media/${format}` } });
    if (!updated.ok) throw new Error(updated.error.message);
    files[boardIndex] = { path: "Boards/start.brd", bytes: updated.value };
    const assetBytes = new Uint8Array(readFileSync(join(root, "tools/browser/fixtures/host-audio", format)));
    files.push({ path: `Media/${format}`, bytes: assetBytes });
    const pathKeys = new Set<string>();
    for (const file of files) {
      const key = file.path.normalize("NFC").toLowerCase();
      if (pathKeys.has(key)) throw new Error(`case-colliding or duplicate package path: ${file.path}`);
      pathKeys.add(key);
    }
    for (const file of files) {
      const destination = join(directory, file.path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, file.bytes);
    }
    execFileSync(process.execPath, [join(root, "tools/make-package/run.mjs"), directory, "--out", packagePath, "--title", name, "--version", "1"], { cwd: root, stdio: "pipe" });
    return {
      name: basename(packagePath),
      packagePath,
      packageBytes: new Uint8Array(readFileSync(packagePath)),
      descriptor: JSON.parse(readFileSync(`${packagePath}.json`, "utf8")) as Record<string, unknown>,
      cleanup: () => rmSync(directory, { recursive: true, force: true }),
      assetBytes,
    };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
