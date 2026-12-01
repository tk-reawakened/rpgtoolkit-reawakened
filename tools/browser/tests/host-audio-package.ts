import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { BinaryReader, loadPackage, readBoard, writeBoard } from "@tk-reawakened/core";
import type { Page } from "@playwright/test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const formats = [
  "host-opus.ogg", "host-vorbis.ogg", "host-mp3.mp3", "host-flac.flac",
  "host-pcm24.wav", "host-pcm32.wav", "host-float32.wav",
] as const;

export type HostAudioFormat = typeof formats[number];
export const HOST_AUDIO_FORMATS: readonly HostAudioFormat[] = formats;

export const HOST_AUDIO_REFERENCE_TICKS = 30;
export const HOST_AUDIO_LOSSY_MAX_ERROR = 0.018;
export const HOST_AUDIO_MP3_MAX_ERROR = 0.015;
export const HOST_AUDIO_RESAMPLING_MAX_ERROR = 0.001;

export type HostAudioPcmReference = {
  readonly rate: number;
  readonly channels: number;
  readonly frames: number;
  readonly samples: readonly number[];
};

/** Read PCM24 source samples directly, then interpolate an exact-tick reference at the live output rate. */
export async function decodeAuthoredHostAudioReference(page: Page): Promise<HostAudioPcmReference> {
  const targetRate = await page.evaluate(() => window.__hostAudioProbe?.sampleRateHz ?? 0);
  if (!Number.isSafeInteger(targetRate) || targetRate <= 0) throw new Error(`invalid live audio sample rate ${targetRate}`);
  const bytes = readFileSync(join(root, "tools/browser/fixtures/host-audio/host-pcm24.wav"));
  if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("authored PCM reference is not a RIFF/WAVE file");
  }
  let channels = 0;
  let sourceRate = 0;
  let blockAlign = 0;
  let format = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataLength = 0;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const chunkId = bytes.toString("ascii", offset, offset + 4);
    const chunkLength = bytes.readUInt32LE(offset + 4);
    const chunkStart = offset + 8;
    if (chunkStart + chunkLength > bytes.length) throw new Error(`authored PCM reference has truncated ${chunkId} chunk`);
    if (chunkId === "fmt ") {
      format = bytes.readUInt16LE(chunkStart);
      channels = bytes.readUInt16LE(chunkStart + 2);
      sourceRate = bytes.readUInt32LE(chunkStart + 4);
      blockAlign = bytes.readUInt16LE(chunkStart + 12);
      bitsPerSample = bytes.readUInt16LE(chunkStart + 14);
      if (format === 0xfffe) {
        const pcmSubformat = Buffer.from([1, 0, 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113]);
        format = chunkLength >= 40 && bytes.readUInt16LE(chunkStart + 16) === 22
          && bytes.subarray(chunkStart + 24, chunkStart + 40).equals(pcmSubformat) ? 1 : 0;
      }
    } else if (chunkId === "data") {
      dataOffset = chunkStart;
      dataLength = chunkLength;
    }
    offset = chunkStart + chunkLength + (chunkLength & 1);
  }
  if (format !== 1 || bitsPerSample !== 24 || channels < 1 || sourceRate < 1 || blockAlign !== channels * 3
    || dataOffset < 0 || dataLength % blockAlign !== 0) {
    throw new Error("authored PCM reference must contain complete interleaved 24-bit PCM frames");
  }
  const sourceFrames = dataLength / blockAlign;
  if (sourceFrames !== Math.floor(sourceRate * HOST_AUDIO_REFERENCE_TICKS / 60)) {
    throw new Error(`authored PCM source has ${sourceFrames} frames, not ${HOST_AUDIO_REFERENCE_TICKS} ticks at ${sourceRate} Hz`);
  }
  const sourceSamples = new Array<number>(sourceFrames * channels);
  for (let index = 0; index < sourceSamples.length; index += 1) {
    const offset = dataOffset + index * 3;
    let sample = bytes[offset]! | (bytes[offset + 1]! << 8) | (bytes[offset + 2]! << 16);
    if ((sample & 0x800000) !== 0) sample -= 0x1000000;
    sourceSamples[index] = sample / 0x800000;
  }
  const frames = Math.floor(targetRate * HOST_AUDIO_REFERENCE_TICKS / 60);
  const samples = new Array<number>(frames * channels);
  for (let frame = 0; frame < frames; frame += 1) {
    const position = frame * sourceRate / targetRate;
    const first = Math.min(Math.floor(position), sourceFrames - 1);
    const second = Math.min(first + 1, sourceFrames - 1);
    const fraction = position - first;
    for (let channel = 0; channel < channels; channel += 1) {
      const a = sourceSamples[first * channels + channel] ?? 0;
      const b = sourceSamples[second * channels + channel] ?? 0;
      samples[frame * channels + channel] = a + (b - a) * fraction;
    }
  }
  return { rate: targetRate, channels, frames, samples };
}

export function maximumPcmError(actual: readonly number[], expected: readonly number[]): number {
  if (actual.length !== expected.length) return Number.POSITIVE_INFINITY;
  let maximum = 0;
  for (let index = 0; index < actual.length; index += 1) {
    maximum = Math.max(maximum, Math.abs((actual[index] ?? 0) - (expected[index] ?? 0)));
  }
  return maximum;
}

/** Return a wrong-leading-trim mutation of actual interleaved PCM. */
export function shiftPcmFrames(samples: readonly number[], channels: number, frames: number): number[] {
  if (!Number.isSafeInteger(channels) || channels < 1 || !Number.isSafeInteger(frames) || frames === 0) {
    throw new Error("PCM trim mutation requires positive integral channels and a nonzero integral shift");
  }
  const offset = Math.min(channels * Math.abs(frames), samples.length);
  const silence = new Array<number>(offset).fill(0);
  return frames > 0 ? samples.slice(offset).concat(silence) : silence.concat(samples.slice(0, samples.length - offset));
}

/** Build an actual distribution package through make-package, with one host-decode track as board music. */
export function makeHostAudioPackage(format: HostAudioFormat, variant: { readonly name: string; readonly bytes: Uint8Array } | null = null) {
  const name = `host-audio-${format.replaceAll(".", "-")}${variant === null ? "" : `-${variant.name}`}`;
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
    const assetBytes = variant?.bytes ?? new Uint8Array(readFileSync(join(root, "tools/browser/fixtures/host-audio", format)));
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
