// The built-in `AssetDecoder<AudioInfo>` decoders for MIDI, WAV and compressed audio
// (docs/spec/engine/audio-media.md#audio-wav-midi-length, #audio-import-policy).
//
// Three sources of expected values, none sharing code with the decoders:
//   * the authored files of ticket 6.4 and the hand-worked lengths in their manifest
//     (`fixtures/audio/manifest.json`, built by `tools/fixtures/audio`, which imports nothing from core);
//   * the committed corpus table (`fixtures/audio-corpus.json`), measured by the oracle's independent
//     reader, checked against the fetched legacy games when they are present (G5 rule 4);
//   * bytes written here straight from the SMF and RIFF layouts, for the rules and the malformed cases.
//
// A decoder never throws for bad data (AD-18), so the tests assert on `ok` and on the error's offset
// and section rather than on exceptions.
import { test } from "node:test";
import { deepEqual, equal, ok } from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readVorbisModes } from "../src/formats/audio/vorbis-setup.ts";
import {
  AUDIO_COMPRESSED_SECTION,
  assembleDecoders,
  AUDIO_FLAC_ID,
  AUDIO_MIDI_ID,
  AUDIO_MP3_ID,
  AUDIO_OPUS_ID,
  AUDIO_PLUGIN,
  AUDIO_VORBIS_ID,
  AUDIO_WAV_ID,
  createAssetIndex,
  decodeAudioInfo,
  decodeAudioPlaybackInfo,
  decodeFlac,
  decodeMidi,
  decodeMp3,
  decodeOpus,
  decodeVorbis,
  decodeWav,
  detectFlac,
  detectMidi,
  detectMp3,
  detectOpus,
  detectVorbis,
  detectWav,
  FLAC_DECODER,
  MIDI_DECODER,
  midiLengthTicks,
  MP3_DECODER,
  OPUS_DECODER,
  PACKAGE_ROOT,
  VORBIS_DECODER,
  WAV_DECODER,
  wavLengthTicks,
} from "../src/index.ts";
import type {
  AssetResolver,
  AssetKey,
  AudioInfo,
  AudioInfoIsPlainData,
  FormatError,
  Logger,
  LogRecord,
  Result,
} from "../src/index.ts";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(testDir, "..", "..", "..");
const audioDir = join(testDir, "fixtures", "audio");
const SECTION = "docs/spec/engine/audio-media.md#audio-wav-midi-length";

// Compile-time only: the record is plain data (G1, AD-7).
const PLAIN: AudioInfoIsPlainData = { format: "x", lengthTicks: null, sampleRateHz: null, channels: null, bank: null };
equal(PLAIN.format, "x");

const RESOLVER: AssetResolver = { index: createAssetIndex([]), root: PACKAGE_ROOT };

function unwrap(result: Result<AudioInfo>): AudioInfo {
  if (!result.ok) {
    throw new Error(`expected ok, got: ${result.error.message} (offset ${result.error.offset})`);
  }
  return result.value;
}

function failure(result: Result<AudioInfo>): FormatError {
  if (result.ok) {
    throw new Error(`expected a FormatError, got ${JSON.stringify(result.value)}`);
  }
  return result.error;
}

/** The typed-error contract: a finite non-negative integer offset, the spec section, a message. */
function assertTyped(error: FormatError): void {
  ok(Number.isInteger(error.offset) && error.offset >= 0, `offset ${error.offset}`);
  if (error.section !== SECTION && error.section !== AUDIO_COMPRESSED_SECTION) throw new Error(`unexpected section ${error.section}`);
  ok(error.message.length > 0);
}

// ---------------------------------------------------------------------------------------------
// Writers: bytes straight from the layouts.

function le16(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff];
}
function le32(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}
function be16(value: number): number[] {
  return [(value >> 8) & 0xff, value & 0xff];
}
function be32(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}
function text(value: string): number[] {
  return [...value].map((c) => c.charCodeAt(0));
}

function chunk(id: string, body: readonly number[]): number[] {
  return [...text(id), ...le32(body.length), ...body, ...(body.length % 2 === 1 ? [0] : [])];
}

function riff(...chunks: number[][]): Uint8Array {
  const body = [...text("WAVE"), ...chunks.flat()];
  return Uint8Array.from([...text("RIFF"), ...le32(body.length), ...body]);
}

function setOggPageChecksum(bytes: number[] | Uint8Array, offset: number, length: number): void {
  let checksum = 0;
  for (let index = 0; index < length; index += 1) {
    const value = index >= 22 && index < 26 ? 0 : bytes[offset + index] ?? 0;
    checksum = (checksum ^ (value << 24)) >>> 0;
    for (let bit = 0; bit < 8; bit += 1) {
      checksum = (checksum & 0x8000_0000) !== 0
        ? ((checksum << 1) ^ 0x04c1_1db7) >>> 0
        : (checksum << 1) >>> 0;
    }
  }
  for (let byte = 0; byte < 4; byte += 1) bytes[offset + 22 + byte] = (checksum >>> (byte * 8)) & 255;
}

function recalculateOggChecksums(bytes: Uint8Array): void {
  for (let offset = 0; offset < bytes.length;) {
    if (offset + 27 > bytes.length) throw new Error("test fixture has a truncated Ogg page");
    const segmentCount = bytes[offset + 26] ?? 0;
    let payloadSize = 0;
    for (let index = 0; index < segmentCount; index += 1) payloadSize += bytes[offset + 27 + index] ?? 0;
    const pageLength = 27 + segmentCount + payloadSize;
    if (offset + pageLength > bytes.length) throw new Error("test fixture has a truncated Ogg page");
    setOggPageChecksum(bytes, offset, pageLength);
    offset += pageLength;
  }
}

function oggPagePackets(flags: number, granule: bigint, serial: number, sequence: number, packets: readonly (readonly number[])[]): number[] {
  const laces: number[] = [];
  const payload: number[] = [];
  for (const packet of packets) {
    for (let remaining = packet.length; remaining >= 255; remaining -= 255) laces.push(255);
    laces.push(packet.length % 255);
    payload.push(...packet);
  }
  const g = Array.from({ length: 8 }, (_, i) => Number((granule >> BigInt(i * 8)) & 255n));
  const page = [...text("OggS"), 0, flags, ...g, ...le32(serial), ...le32(sequence), 0, 0, 0, 0, laces.length, ...laces, ...payload];
  setOggPageChecksum(page, 0, page.length);
  return page;
}

function oggPage(flags: number, granule: bigint, serial: number, sequence: number, packet: readonly number[]): number[] {
  return oggPagePackets(flags, granule, serial, sequence, [packet]);
}
function oggPageSegments(flags: number, granule: bigint, serial: number, sequence: number, laces: readonly number[], payload: readonly number[]): number[] {
  const g = Array.from({ length: 8 }, (_, i) => Number((granule >> BigInt(i * 8)) & 255n));
  const page = [...text("OggS"), 0, flags, ...g, ...le32(serial), ...le32(sequence), 0, 0, 0, 0, laces.length, ...laces, ...payload];
  setOggPageChecksum(page, 0, page.length);
  return page;
}
interface OggPacketSpan {
  pageOffset: number;
  segmentIndex: number;
  serial: number;
  length: number;
  prefix: Uint8Array;
}

function collectOggPacketSpans(bytes: Uint8Array): OggPacketSpan[] {
  const packets: OggPacketSpan[] = [];
  let offset = 0;
  let packetOpen = false;
  let packetPage = 0;
  let packetSegment = 0;
  let packetSerial = 0;
  let packetLength = 0;
  let prefix = new Uint8Array(3);
  let prefixLength = 0;
  while (offset < bytes.length) {
    const segmentCount = bytes[offset + 26] ?? 0;
    const table = offset + 27;
    const data = table + segmentCount;
    let cursor = data;
    for (let segment = 0; segment < segmentCount; segment += 1) {
      const lace = bytes[table + segment] ?? 0;
      if (!packetOpen) {
        packetOpen = true;
        packetPage = offset;
        packetSegment = segment;
        packetSerial = ((bytes[offset + 14] ?? 0) | ((bytes[offset + 15] ?? 0) << 8) | ((bytes[offset + 16] ?? 0) << 16) | ((bytes[offset + 17] ?? 0) << 24)) >>> 0;
        packetLength = 0;
        prefix = new Uint8Array(3);
        prefixLength = 0;
      }
      packetLength += lace;
      for (let i = 0; i < lace && prefixLength < prefix.length; i += 1) prefix[prefixLength++] = bytes[cursor + i] ?? 0;
      cursor += lace;
      if (lace < 255) {
        packets.push({ pageOffset: packetPage, segmentIndex: packetSegment, serial: packetSerial, length: packetLength, prefix: prefix.subarray(0, prefixLength) });
        packetOpen = false;
      }
    }
    offset = cursor;
  }
  return packets;
}

function readLastOggGranule(bytes: Uint8Array): bigint {
  let offset = 0;
  let lastGranule = 0n;
  while (offset < bytes.length) {
    let granule = 0n;
    for (let i = 0; i < 8; i += 1) granule |= BigInt(bytes[offset + 6 + i] ?? 0) << BigInt(i * 8);
    lastGranule = granule;
    const segmentCount = bytes[offset + 26] ?? 0;
    const table = offset + 27;
    let payloadSize = 0;
    for (let i = 0; i < segmentCount; i += 1) payloadSize += bytes[table + i] ?? 0;
    offset = table + segmentCount + payloadSize;
  }
  return lastGranule;
}


function vorbisSetup(options: { orderedLengthGap?: boolean; overfullCodebook?: boolean; codebookEntries?: number; codebookDimensions?: number; codewordLength?: number; sparseCodebook?: boolean; floor0BookIndex?: number; floor1SubclassBook?: number; floor1Partitions?: number; floor1Dimensions?: number; floor1RangeBits?: number; floor1Points?: readonly number[]; residueClassbook?: number; residueClassifications?: number; residueType?: number; residueBegin?: number; residueEnd?: number; residueCascade?: boolean; residueVectorBook?: number; codebookLookupType?: number; mappingType?: number; mappingTime?: number; mappingFloor?: number; mappingResidue?: number; modeWindowType?: number; modeTransformType?: number; modeMapping?: number; framingBit?: number; longMode?: boolean } = {}): number[] {
  const bits: number[] = [];
  const put = (value: number, width: number): void => {
    for (let bit = 0; bit < width; bit += 1) bits.push((value >> bit) & 1);
  };
  const codebookDimensions = options.codebookDimensions ?? 1;
  const entries = options.orderedLengthGap ? 6 : options.overfullCodebook ? 3 : options.codebookEntries ?? 2;
  put(0, 8); put(0x564342, 24); put(codebookDimensions, 16); put(entries, 24);
  if (options.orderedLengthGap) { put(1, 1); put(0, 5); put(0, 3); put(2, 3); put(4, 3); }
  else {
    put(0, 1); put(options.sparseCodebook ? 1 : 0, 1);
    for (let entry = 0; entry < entries; entry += 1) {
      if (options.sparseCodebook) {
        const present = entry < entries - 1;
        put(present ? 1 : 0, 1);
        if (!present) continue;
      }
      put(options.codewordLength ?? 0, 5);
    }
  }
  const lookupType = options.codebookLookupType ?? 1;
  put(lookupType, 4);
  if (lookupType !== 0) {
    put(0, 32); put(0, 32); put(0, 4); put(0, 1);
    let lookupValues = entries * codebookDimensions;
    if (lookupType === 1) {
      lookupValues = 0;
      while ((lookupValues + 1) ** codebookDimensions <= entries) lookupValues += 1;
    }
    put(0, lookupValues);
  }
  put(0, 6); put(0, 16);
  put(0, 6);
  if (options.floor0BookIndex === undefined) {
    const partitions = options.floor1Partitions ?? 1;
    const dimensions = options.floor1Dimensions ?? 1;
    const rangeBits = options.floor1RangeBits ?? 2;
    put(1, 16); put(partitions, 5);
    for (let partition = 0; partition < partitions; partition += 1) put(0, 4);
    put(dimensions - 1, 3); put(0, 2);
    put(options.floor1SubclassBook ?? 0, 8); put(0, 2); put(rangeBits, 4);
    const points = options.floor1Points ?? Array.from({ length: partitions * dimensions }, (_, index) => index + 1);
    for (const point of points) put(point, rangeBits);
  } else {
    put(0, 16); put(1, 8); put(44100, 16); put(1, 16); put(1, 6); put(0, 8); put(0, 4); put(options.floor0BookIndex, 8);
  }
  const residueClassifications = options.residueClassifications ?? 1;
  put(0, 6); put(options.residueType ?? 0, 16); put(options.residueBegin ?? 0, 24); put(options.residueEnd ?? 0, 24); put(0, 24); put(residueClassifications - 1, 6); put(options.residueClassbook ?? 0, 8);
  for (let classification = 0; classification < residueClassifications; classification += 1) {
    const cascade = options.residueCascade && classification === 0;
    put(cascade ? 1 : 0, 3); put(0, 1);
  }
  if (options.residueCascade) put(options.residueVectorBook ?? 0, 8);
  put(0, 6); put(options.mappingType ?? 0, 16); put(1, 1); put(0, 4); put(0, 1); put(0, 2); put(options.mappingTime ?? 0, 8); put(options.mappingFloor ?? 0, 8); put(options.mappingResidue ?? 0, 8);
  const modeCount = options.longMode ? 2 : 1;
  put(modeCount - 1, 6);
  for (let mode = 0; mode < modeCount; mode += 1) {
    put(mode === 1 ? 1 : 0, 1);
    put(options.modeWindowType ?? 0, 16); put(options.modeTransformType ?? 0, 16); put(options.modeMapping ?? 0, 8);
  }
  put(options.framingBit ?? 1, 1);
  const bytes: number[] = [];
  for (let at = 0; at < bits.length; at += 8) {
    let byte = 0;
    for (let bit = 0; bit < 8 && at + bit < bits.length; bit += 1) byte |= (bits[at + bit] ?? 0) << bit;
    bytes.push(byte);
  }
  return bytes;
}

function ogg(codec: "opus" | "vorbis", channels = 1, granule = 48000n, rate = 44100, mappingFamily = 0, setup?: readonly number[], comments?: readonly number[]): Uint8Array {
  const head = codec === "opus"
    ? [...text("OpusHead"), 1, channels, ...le16(312), ...le32(44100), 0, 0, mappingFamily, ...(mappingFamily === 1 ? [1, channels === 2 ? 1 : 0, ...Array.from({ length: channels }, (_, i) => i)] : [])]
    : [1, ...text("vorbis"), 0, 0, 0, 0, channels, ...le32(rate), ...new Array<number>(12).fill(0), 0x66, 1];
  const pages = [oggPage(2, 0n, 9, 0, head)];
  if (codec === "opus") pages.push(
    oggPage(0, 0n, 9, 1, [...text("OpusTags"), ...le32(0), ...le32(0)]),
    oggPagePackets(4, granule, 9, 2, Array.from({ length: 100 }, () => [0])),
  );
  else {
    pages.push(
      oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...(comments ?? [...le32(0), ...le32(0), 1])]),
      oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...(setup ?? vorbisSetup())]),
    );
    const packetCount = Math.max(2, Number((granule + 31n) / 32n) + 1);
    const firstAudioIsFinal = packetCount === 2;
    pages.push(oggPagePackets(firstAudioIsFinal ? 4 : 0, firstAudioIsFinal ? granule : 32n, 9, 3, [[0], [0]]));
    let completed = 2;
    let sequence = 4;
    while (completed < packetCount) {
      const count = Math.min(255, packetCount - completed);
      const packets = Array.from({ length: count }, () => [0]);
      completed += count;
      const finalPage = completed === packetCount;
      const pageGranule = BigInt(completed - 1) * 32n;
      pages.push(oggPagePackets(finalPage ? 4 : 0, finalPage ? granule : pageGranule, 9, sequence, packets));
      sequence += 1;
    }
  }
  return Uint8Array.from(pages.flat());
}

function setLastOggGranule(bytes: Uint8Array, granule: bigint): void {
  let lastPage = -1;
  for (let at = 0; at <= bytes.length - 4; at += 1) {
    if (bytes[at] === 0x4f && bytes[at + 1] === 0x67 && bytes[at + 2] === 0x67 && bytes[at + 3] === 0x53) lastPage = at;
  }
  if (lastPage < 0) throw new Error("test fixture has no Ogg page");
  for (let byte = 0; byte < 8; byte += 1) bytes[lastPage + 6 + byte] = Number((granule >> BigInt(byte * 8)) & 255n);
  recalculateOggChecksums(bytes);
}

function setOggPageGranule(bytes: Uint8Array, pageIndex: number, granule: bigint): void {
  let offset = 0;
  let index = 0;
  while (offset < bytes.length) {
    const segmentCount = bytes[offset + 26] ?? 0;
    const table = offset + 27;
    let payloadSize = 0;
    for (let segment = 0; segment < segmentCount; segment += 1) payloadSize += bytes[table + segment] ?? 0;
    if (index === pageIndex) {
      for (let byte = 0; byte < 8; byte += 1) bytes[offset + 6 + byte] = Number((granule >> BigInt(byte * 8)) & 255n);
      recalculateOggChecksums(bytes);
      return;
    }
    offset = table + segmentCount + payloadSize;
    index += 1;
  }
  throw new Error(`test fixture has no Ogg page ${pageIndex}`);
}

interface FlacFrameOptions {
  blockSize?: number;
  frameNumber?: number;
  sampleRateCode?: number;
  explicitRate?: number;
  variableBlockingStrategy?: boolean;
}

function flacFrameHeader(channels: number, blockSize: number, frameNumber: number, sampleSizeCode = 0, sampleRateCode = 0, explicitRate = 1, variableBlockingStrategy = false): number[] {
  const encodedBlockSize = blockSize - 1;
  const header = [0xff, variableBlockingStrategy ? 0xf9 : 0xf8, 0x70 | sampleRateCode, ((channels - 1) << 4) | (sampleSizeCode << 1), frameNumber, (encodedBlockSize >>> 8) & 255, encodedBlockSize & 255];
  if (sampleRateCode === 12) header.push(explicitRate & 255);
  else if (sampleRateCode === 13 || sampleRateCode === 14) header.push((explicitRate >>> 8) & 255, explicitRate & 255);
  let crc = 0;
  for (const byte of header) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 0x80) !== 0 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return [...header, crc];
}

function flacFrame(channels: number, blockSize: number, frameNumber: number, sampleSizeCode: number, streamBits: number, options: FlacFrameOptions = {}): number[] {
  const sampleBytes = Math.ceil(streamBits / 8);
  const frame = [...flacFrameHeader(channels, blockSize, frameNumber, sampleSizeCode, options.sampleRateCode ?? 0, options.explicitRate ?? 1, options.variableBlockingStrategy ?? false)];
  for (let channel = 0; channel < channels; channel += 1) frame.push(0, ...new Array<number>(sampleBytes).fill(0));
  let crc = 0;
  for (const byte of frame) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x8005) & 0xffff : (crc << 1) & 0xffff;
  }
  return [...frame, (crc >>> 8) & 255, crc & 255];
}

function flac(rate: number, channels: number, frames: number, hasFrame = true, streamBits = 16, frameSampleSizeCode = 0, firstFrame: FlacFrameOptions = {}): Uint8Array {
  const blockSizes: number[] = [];
  if (hasFrame) {
    let remaining = frames === 0 ? 256 : frames;
    while (remaining > 0) {
      const blockSize = Math.min(65535, Math.max(16, remaining));
      blockSizes.push(blockSize);
      remaining -= Math.min(blockSize, remaining);
    }
  }
  const minimumBlockSize = blockSizes.length > 0 ? blockSizes[0] ?? 256 : 256;
  const maximumBlockSize = blockSizes.length > 0 ? Math.max(...blockSizes) : 256;
  const streamInfo = [
    (minimumBlockSize >>> 8) & 255, minimumBlockSize & 255,
    (maximumBlockSize >>> 8) & 255, maximumBlockSize & 255,
    ...new Array<number>(6).fill(0),
  ];
  const packed = (BigInt(rate) << 44n) | (BigInt(channels - 1) << 41n) | (BigInt(streamBits - 1) << 36n) | BigInt(frames);
  const stream = Array.from({ length: 8 }, (_, i) => Number((packed >> BigInt((7 - i) * 8)) & 255n));
  const audioFrames = blockSizes.flatMap((blockSize, index) => flacFrame(
    channels,
    index === 0 ? firstFrame.blockSize ?? blockSize : blockSize,
    index === 0 ? firstFrame.frameNumber ?? index : index,
    frameSampleSizeCode,
    streamBits,
    index === 0 ? firstFrame : {},
  ));
  return Uint8Array.from([...text("fLaC"), 0x80, 0, 0, 34, ...streamInfo, ...stream, ...new Array<number>(16).fill(0), ...audioFrames]);
}

function mp3(frames: number, trim: [number, number] | null = null, crc = false, encoder = "LAME"): Uint8Array {
  const physicalFrames = frames + (trim === null ? 0 : 1);
  const bytes = new Uint8Array(physicalFrames * 417);
  for (let i = 0; i < physicalFrames; i += 1) { bytes[i * 417] = 0xff; bytes[i * 417 + 1] = crc ? 0xfa : 0xfb; bytes[i * 417 + 2] = 0x90; bytes[i * 417 + 3] = 0; }
  if (trim !== null) {
    const xing = 36;
    for (const [i, char] of [...text("Xing")].entries()) bytes[xing + i] = char;
    bytes[xing + 7] = 1;
    bytes[xing + 11] = frames;
    const lame = xing + 12;
    for (const [i, char] of [...text(encoder)].entries()) bytes[lame + i] = char;
    bytes[lame + 21] = trim[0] >> 4;
    bytes[lame + 22] = ((trim[0] & 15) << 4) | (trim[1] >> 8);
    bytes[lame + 23] = trim[1] & 255;
  }
  return bytes;
}
function lowerVersionMp3(version: 2 | 25, frames: number, channels: 1 | 2): Uint8Array {
  const rate = version === 2 ? 22050 : 11025;
  const frameSize = Math.floor(72 * 80000 / rate);
  const versionLayerByte = version === 2 ? 0xf3 : 0xe3;
  const channelMode = channels === 1 ? 0xc0 : 0;
  const bytes = new Uint8Array(frames * frameSize);
  for (let i = 0; i < frames; i += 1) bytes.set([0xff, versionLayerByte, 0x90, channelMode], i * frameSize);
  return bytes;
}


function extensibleWav(bits: number, subtype: number, channels = 1, rate = 48000): Uint8Array {
  const align = channels * bits / 8;
  const fmt = [...le16(0xfffe), ...le16(channels), ...le32(rate), ...le32(rate * align), ...le16(align), ...le16(bits), ...le16(22), ...le16(bits), ...le32(0), ...le16(subtype), 0, 0, 0, 0, 16, 0, 128, 0, 0, 170, 0, 56, 155, 113];
  return riff(chunk("fmt ", fmt), chunk("data", new Array<number>(align * 48000).fill(0)));
}

interface FmtOptions {
  tag?: number;
  channels?: number;
  rate?: number;
  blockAlign?: number;
  bits?: number;
  samplesPerBlock?: number;
}

function fmtChunk(o: FmtOptions = {}): number[] {
  const tag = o.tag ?? 1;
  const channels = o.channels ?? 1;
  const bits = o.bits ?? 16;
  const blockAlign = o.blockAlign ?? (channels * bits) / 8;
  const body = [...le16(tag), ...le16(channels), ...le32(o.rate ?? 8000), ...le32(0), ...le16(blockAlign), ...le16(bits)];
  if (o.samplesPerBlock !== undefined) {
    body.push(...le16(2), ...le16(o.samplesPerBlock));
  }
  return chunk("fmt ", body);
}

function pcmWav(frames: number, o: FmtOptions = {}): Uint8Array {
  const channels = o.channels ?? 1;
  const bits = o.bits ?? 16;
  return riff(fmtChunk(o), chunk("data", new Array<number>(frames * channels * (bits / 8)).fill(0)));
}

interface MidiEvent {
  delta: number;
  bytes: readonly number[];
}

function vlq(value: number): number[] {
  const out = [value & 0x7f];
  let rest = Math.floor(value / 128);
  while (rest > 0) {
    out.unshift((rest & 0x7f) | 0x80);
    rest = Math.floor(rest / 128);
  }
  return out;
}

function track(events: readonly MidiEvent[]): number[] {
  const body = events.flatMap((e) => [...vlq(e.delta), ...e.bytes]);
  return [...text("MTrk"), ...be32(body.length), ...body];
}

function midi(type: number, division: number, tracks: readonly (readonly MidiEvent[])[]): Uint8Array {
  return Uint8Array.from([
    ...text("MThd"),
    ...be32(6),
    ...be16(type),
    ...be16(tracks.length),
    ...be16(division),
    ...tracks.flatMap((t) => track(t)),
  ]);
}

const END: MidiEvent = { delta: 0, bytes: [0xff, 0x2f, 0x00] };
function tempo(delta: number, micros: number): MidiEvent {
  return { delta, bytes: [0xff, 0x51, 0x03, (micros >> 16) & 0xff, (micros >> 8) & 0xff, micros & 0xff] };
}
function endAfter(delta: number): MidiEvent {
  return { delta, bytes: [0xff, 0x2f, 0x00] };
}
function cc(controller: number, value: number): MidiEvent {
  return { delta: 0, bytes: [0xb0, controller, value] };
}

test("compressed decoders report hand-counted samples and are selected by the registered header", () => {
  const cases = [
    [ogg("opus", 1, 48000n + 312n), OPUS_DECODER, AUDIO_OPUS_ID, "song.opus", 60],
    [ogg("opus", 2, 48000n + 312n, 44100, 1), OPUS_DECODER, AUDIO_OPUS_ID, "song.opus", 60],
    [ogg("opus", 1, 96312n), OPUS_DECODER, AUDIO_OPUS_ID, "cropped.opus", 60],
    [ogg("vorbis", 1, 48000n, 48000), VORBIS_DECODER, AUDIO_VORBIS_ID, "song.ogg", 60],
    [mp3(2), MP3_DECODER, AUDIO_MP3_ID, "song.mp3", 3],
    [flac(48000, 2, 96000), FLAC_DECODER, AUDIO_FLAC_ID, "song.flac", 120],
  ] as const;
  deepEqual(AUDIO_PLUGIN.decoders?.map((decoder) => decoder.id), [AUDIO_MIDI_ID, AUDIO_WAV_ID, AUDIO_OPUS_ID, AUDIO_VORBIS_ID, AUDIO_MP3_ID, AUDIO_FLAC_ID]);
  for (const [bytes, decoder, id, key, ticks] of cases) {
    ok(decoder.detect(bytes.subarray(0, 64)));
    equal(unwrap(decoder.decode(bytes, RESOLVER)).format, id);
    equal(unwrap(decoder.decode(bytes, RESOLVER)).lengthTicks, ticks);
    equal(decodeAudioInfo(AUDIO_PLUGIN.decoders ?? [], bytes, key as AssetKey, RESOLVER)?.format, id);
  }
  const opusMetadata = decodeAudioPlaybackInfo(ogg("opus"));
  if (opusMetadata === null || !opusMetadata.ok) throw new Error("expected Opus playback metadata");
  equal(opusMetadata.value.leadingDelayFrames, 312);
  equal(opusMetadata.value.trailingPaddingFrames, 0);
  equal(opusMetadata.value.encodedFrames, 48_000);
  deepEqual(Object.keys(opusMetadata.value.info).sort(), ["bank", "channels", "format", "lengthTicks", "sampleRateHz"]);

  const gaplessMp3 = decodeAudioPlaybackInfo(mp3(2, [529, 30]));
  if (gaplessMp3 === null || !gaplessMp3.ok) throw new Error("expected MP3 playback metadata");
  equal(gaplessMp3.value.leadingDelayFrames, 529);
  equal(gaplessMp3.value.trailingPaddingFrames, 30);
  equal(gaplessMp3.value.encodedFrames, 2_304);
  equal(gaplessMp3.value.info.lengthTicks, unwrap(decodeMp3(mp3(2, [529, 30]))).lengthTicks);
  const fixedBlockFlac = flac(48000, 2, 96000);
  equal((fixedBlockFlac[8]! << 8) | fixedBlockFlac[9]!, 65535);
  equal((fixedBlockFlac[10]! << 8) | fixedBlockFlac[11]!, 65535);
  const opusHead = Array.from(ogg("opus").subarray(28, 47));
  const opusTags = [...text("OpusTags"), ...le32(0), ...le32(0)];
  const endTrimmedOpus = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, opusTags),
    ...oggPagePackets(0, 47520n, 9, 2, Array.from({ length: 99 }, () => [0])),
    ...oggPagePackets(4, 47599n, 9, 3, [[0]]),
  ]);
  equal(unwrap(decodeOpus(endTrimmedOpus)).lengthTicks, 59);
  const firstPageTrimmedOpus = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, opusTags),
    ...oggPagePackets(4, 400n, 9, 2, [[0]]),
  ]);
  equal(unwrap(decodeOpus(firstPageTrimmedOpus)).lengthTicks, 1);
  const largeComment = new Array<number>(8192).fill(0x61);
  const largeTags = [...text("OpusTags"), ...le32(0), ...le32(1), ...le32(largeComment.length), ...largeComment];
  const largeTagOpus = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, largeTags),
    ...oggPagePackets(4, 400n, 9, 2, [[0]]),
  ]);
  equal(unwrap(decodeOpus(largeTagOpus)).lengthTicks, 1);
  assertTyped(failure(decodeOpus(Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, opusTags),
    ...oggPagePackets(4, 311n, 9, 2, [[0]]),
  ]))));
  const impossibleOpusGranule = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, opusTags),
    ...oggPagePackets(0, 480n, 9, 2, [[0]]),
    ...oggPagePackets(4, 961n, 9, 3, [[0]]),
  ]);
  assertTyped(failure(decodeOpus(impossibleOpusGranule)));
  const decreasingOpusGranule = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, opusTags),
    ...oggPagePackets(0, 48000n, 9, 2, Array.from({ length: 100 }, () => [0])),
    ...oggPagePackets(4, 24000n, 9, 3, [[0]]),
  ]);
  assertTyped(failure(decodeOpus(decreasingOpusGranule)));
  const nilEosOpus = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, opusTags),
    ...oggPagePackets(0, 480n, 9, 2, [[0]]),
    ...oggPagePackets(4, 961n, 9, 3, []),
  ]);
  equal(failure(decodeOpus(nilEosOpus)).message, "Ogg EOS page has no complete audio packet");
});

test("Vorbis comments validate incrementally and independent streams retain exact metadata", () => {
  const fixture = new Uint8Array(readFileSync(join(testDir, "fixtures", "vorbis", "ffmpeg-native-stereo.ogg")));
  const packets = collectOggPacketSpans(fixture);
  const setup = packets[2];
  ok(setup);
  const modes = readVorbisModes(fixture, setup.pageOffset, setup.segmentIndex, setup.serial, setup.length, 2);
  deepEqual(modes, [false, true]);
  const usedModes = new Set<number>();
  for (const packet of packets.slice(3)) {
    let mode = 0;
    for (let bit = 0; bit < 1; bit += 1) mode |= (((packet.prefix[(1 + bit) >> 3] ?? 0) >> ((1 + bit) & 7)) & 1) << bit;
    usedModes.add(mode);
  }
  ok(usedModes.has(1));
  equal(readLastOggGranule(fixture), 48000n);
  const stereo = unwrap(decodeVorbis(fixture));
  equal(stereo.channels, 2);
  equal(stereo.sampleRateHz, 48000);
  equal(stereo.lengthTicks, 60);

  const mono = unwrap(decodeVorbis(ogg("vorbis", 1, 48000n, 48000)));
  equal(mono.channels, 1);
  equal(mono.lengthTicks, 60);
  // Independently encoded, authored one-second mono transient signal (libvorbis).
  // ffmpeg -f lavfi -i "aevalsrc=if(lt(mod(n\,12000)\,8)\,0.9\,0.01*sin(2*PI*440*t)):s=48000:d=1" -ac 1 -c:a libvorbis -q:a 4 -map_metadata -1 output.ogg
  const independentMono = new Uint8Array(readFileSync(join(testDir, "fixtures", "vorbis", "libvorbis-mono-transients.ogg")));
  const monoPackets = collectOggPacketSpans(independentMono);
  const monoSetup = monoPackets[2];
  ok(monoSetup);
  const monoModes = readVorbisModes(independentMono, monoSetup.pageOffset, monoSetup.segmentIndex, monoSetup.serial, monoSetup.length, 1);
  ok(monoModes);
  const modeBits = Math.ceil(Math.log2(monoModes.length));
  const observedBlocks = new Set<boolean>();
  for (const packet of monoPackets.slice(3)) {
    let mode = 0;
    for (let bit = 0; bit < modeBits; bit += 1) mode |= (((packet.prefix[(1 + bit) >> 3] ?? 0) >> ((1 + bit) & 7)) & 1) << bit;
    ok(mode < monoModes.length);
    observedBlocks.add(monoModes[mode]!);
  }
  ok(observedBlocks.has(false), "independent mono fixture exercises short blocks");
  ok(observedBlocks.has(true), "independent mono fixture exercises long blocks");
  equal(readLastOggGranule(independentMono), 48000n);
  const independentMonoInfo = unwrap(decodeVorbis(independentMono));
  equal(independentMonoInfo.channels, 1);
  equal(independentMonoInfo.sampleRateHz, 48000);
  equal(independentMonoInfo.lengthTicks, 60);
  // FFmpeg's independent native encoder produced the committed 48 kHz stereo fixture.
  const vendor = text("independent encoder");
  const tag = [...text("TITLE=V"), 0xc3, 0xb6, ...text("rbis")];
  const validComments = [...le32(vendor.length), ...vendor, ...le32(2), ...le32(tag.length), ...tag, ...le32(tag.length), ...tag, 1];
  equal(unwrap(decodeVorbis(ogg("vorbis", 1, 48000n, 48000, 0, undefined, validComments))).lengthTicks, 60);
  const paddedComments = [...le32(0), ...le32(0), 1, 0xff, 0x80];
  equal(unwrap(decodeVorbis(ogg("vorbis", 1, 48000n, 48000, 0, undefined, paddedComments))).lengthTicks, 60);

  const malformedComments = [
    [...le32(0xffff_ffff)],
    [...le32(0), ...le32(0xffff_ffff)],
    [...le32(1), 0xff, ...le32(0), 1],
    [...le32(0), ...le32(1), ...le32(7), ...text("TITLE="), 0xff, 1],
    [...le32(0), ...le32(1), ...le32(5), ...text("TITLE"), 1],
    [...le32(0), ...le32(1), ...le32(2), ...text("=x"), 1],
    [...le32(0), ...le32(0)],
    [...le32(0), ...le32(0), 0],
  ];
  for (const comments of malformedComments) {
    assertTyped(failure(decodeVorbis(ogg("vorbis", 1, 48000n, 48000, 0, undefined, comments))));
  }
});
test("compressed metadata rejects unsupported channels, truncation, invalid rates and empty samples", () => {
  assertTyped(failure(decodeOpus(ogg("opus", 3))));
  const opusHead = Array.from(ogg("opus").subarray(28, 47));
  const overlongOpus = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, [...opusHead, 0, 0, 0, 0, 0]),
  ]);
  equal(failure(decodeOpus(overlongOpus)).message, "Ogg identification packet exceeds its format header length");
  assertTyped(failure(decodeOpus(ogg("opus", 1, 48000n, 44100, 2))));
  assertTyped(failure(decodeOpus(Uint8Array.from([...oggPage(2, 0n, 9, 0, opusHead), ...oggPage(4, 48000n, 9, 1, [0])]))));
  const validVorbis = ogg("vorbis", 1, 48000n, 48000);
  const paddedVorbis = ogg("vorbis", 1, 48000n, 48000, 0, [...vorbisSetup(), 0]);
  equal(unwrap(decodeVorbis(paddedVorbis)).lengthTicks, 60);
  const unequalBlockSizes = validVorbis.slice();
  unequalBlockSizes[56] = 0x76;
  recalculateOggChecksums(unequalBlockSizes);
  equal(unwrap(decodeVorbis(unequalBlockSizes)).lengthTicks, 60);
  const invalidZeroShortBlock = validVorbis.slice();
  invalidZeroShortBlock[56] = 0x60;
  recalculateOggChecksums(invalidZeroShortBlock);
  assertTyped(failure(decodeVorbis(invalidZeroShortBlock)));
  const reversedBlockSizes = validVorbis.slice();
  reversedBlockSizes[56] = 0x67;
  recalculateOggChecksums(reversedBlockSizes);
  assertTyped(failure(decodeVorbis(reversedBlockSizes)));
  const orderedGapVorbis = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ orderedLengthGap: true }));
  equal(unwrap(decodeVorbis(orderedGapVorbis)).lengthTicks, 60);
  const floor1Vorbis = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup());
  equal(unwrap(decodeVorbis(floor1Vorbis)).lengthTicks, 60);
  const floorWithScalarCodebook = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ codebookLookupType: 0 }));
  equal(unwrap(decodeVorbis(floorWithScalarCodebook)).lengthTicks, 60);
  const residueVectorCodebook = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ residueCascade: true }));
  equal(unwrap(decodeVorbis(residueVectorCodebook)).lengthTicks, 60);
  const scalarResidueClassbook = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ codebookLookupType: 0 }));
  equal(unwrap(decodeVorbis(scalarResidueClassbook)).lengthTicks, 60);
  for (const options of [
    { codebookEntries: 1 },
    { codebookEntries: 3, sparseCodebook: true },
    { residueClassifications: 2 },
    { floor1SubclassBook: 1 },
    { floor1Partitions: 9, floor1Dimensions: 7, floor1RangeBits: 7 },
  ]) {
    equal(unwrap(decodeVorbis(ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup(options)))).lengthTicks, 60);
  }
  const invalidSetupOptions = [
    { overfullCodebook: true },
    { codebookLookupType: 3 },
    { floor0BookIndex: 0, codebookLookupType: 0 },
    { residueType: 3 },
    { residueBegin: 1, residueEnd: 0 },
    { residueCascade: true, residueVectorBook: 1 },
    { mappingFloor: 1 },
    { mappingResidue: 1 },
    { modeWindowType: 1 },
    { modeTransformType: 1 },
    { modeMapping: 1 },
    { framingBit: 0 },
    { codewordLength: 1 },
    { residueClassifications: 3 },
    { residueClassifications: 2, codebookDimensions: 2 },
    { floor1Partitions: 8, floor1Dimensions: 8, floor1RangeBits: 7 },
  ];
  for (const options of invalidSetupOptions) {
    assertTyped(failure(decodeVorbis(ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup(options)))));
  }
  const invalidFloor1Book = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ floor1SubclassBook: 2 }));
  assertTyped(failure(decodeVorbis(invalidFloor1Book)));
  const invalidFloor1Sentinel = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ floor1SubclassBook: 255 }));
  assertTyped(failure(decodeVorbis(invalidFloor1Sentinel)));
  const independentFloorPosts = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ floor1Partitions: 2, floor1Points: [1, 2] }));
  equal(unwrap(decodeVorbis(independentFloorPosts)).lengthTicks, 60);
  const duplicateFloorOrigin = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ floor1Points: [0] }));
  assertTyped(failure(decodeVorbis(duplicateFloorOrigin)));
  const duplicateFloorEndpoint = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ floor1Points: [4] }));
  assertTyped(failure(decodeVorbis(duplicateFloorEndpoint)));
  const duplicateFloorPost = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ floor1Partitions: 2, floor1Points: [1, 1] }));
  assertTyped(failure(decodeVorbis(duplicateFloorPost)));
  const mappingPlaceholderVorbis = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ mappingTime: 1 }));
  equal(unwrap(decodeVorbis(mappingPlaceholderVorbis)).lengthTicks, 60);
  const unsupportedMappingVorbis = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ mappingType: 1 }));
  assertTyped(failure(decodeVorbis(unsupportedMappingVorbis)));
  const floor0Vorbis = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ floor0BookIndex: 0 }));
  equal(unwrap(decodeVorbis(floor0Vorbis)).lengthTicks, 60);
  const residueBookVorbis = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup({ residueClassbook: 0 }));
  equal(unwrap(decodeVorbis(residueBookVorbis)).lengthTicks, 60);
  const truncatedVorbisSetup = ogg("vorbis", 1, 48000n, 48000, 0, vorbisSetup().slice(0, 1));
  assertTyped(failure(decodeVorbis(truncatedVorbisSetup)));
  const impossibleVorbisGranule = validVorbis.slice();
  setLastOggGranule(impossibleVorbisGranule, 48001n);
  assertTyped(failure(decodeVorbis(impossibleVorbisGranule)));
  const backwardsVorbisGranule = validVorbis.slice();
  setLastOggGranule(backwardsVorbisGranule, 24000n);
  assertTyped(failure(decodeVorbis(backwardsVorbisGranule)));
  const multiPageVorbis = ogg("vorbis", 1, 96n, 48000);
  const validLastPacketTrim = multiPageVorbis.slice();
  setOggPageGranule(validLastPacketTrim, 4, 64n);
  equal(unwrap(decodeVorbis(validLastPacketTrim)).lengthTicks, 1);
  const overtrimmedLastPacket = multiPageVorbis.slice();
  setOggPageGranule(overtrimmedLastPacket, 4, 48n);
  assertTyped(failure(decodeVorbis(overtrimmedLastPacket)));
  for (const [codec, page, pageIndex] of [
    ["opus", ogg("opus"), 0],
    ["opus", ogg("opus"), 1],
    ["vorbis", validVorbis, 0],
    ["vorbis", validVorbis, 1],
    ["vorbis", validVorbis, 2],
  ] as const) {
    const badHeaderGranule = page.slice();
    setOggPageGranule(badHeaderGranule, pageIndex, 1n);
    assertTyped(failure(codec === "opus" ? decodeOpus(badHeaderGranule) : decodeVorbis(badHeaderGranule)));
  }
  // Short=512, long=4096; transitions span 1152, repeated long blocks span 2048.
  const vorbisHead = Array.from(validVorbis.subarray(28, 58));
  const longBlockHead = vorbisHead.slice();
  longBlockHead[28] = 0xc9;
  const longBlockPrefix = [
    ...oggPage(2, 0n, 9, 0, longBlockHead),
    ...oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...le32(0), ...le32(0), 1]),
    ...oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...vorbisSetup({ longMode: true })]),
    ...oggPagePackets(0, 1152n, 9, 3, [[0], [2]]),
  ];
  const longBlockVorbis = (finalGranule: bigint): Uint8Array => Uint8Array.from([
    ...longBlockPrefix,
    ...oggPagePackets(4, finalGranule, 9, 4, [[2]]),
  ]);
  equal(unwrap(decodeVorbis(longBlockVorbis(3200n))).lengthTicks, 4);
  assertTyped(failure(decodeVorbis(longBlockVorbis(4096n))));
  const splitLongBlockEos = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, longBlockHead),
    ...oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...le32(0), ...le32(0), 1]),
    ...oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...vorbisSetup({ longMode: true })]),
    ...oggPage(0, 512n, 9, 3, [2]),
    ...oggPage(4, 2048n, 9, 4, [2]),
  ]);
  equal(unwrap(decodeVorbis(splitLongBlockEos)).lengthTicks, 2);
  const longBlockVorbisWithIntermediatePage = (intermediateGranule: bigint, finalGranule: bigint): Uint8Array => Uint8Array.from([
    ...longBlockPrefix,
    ...oggPage(0, intermediateGranule, 9, 4, [0]),
    ...oggPage(4, finalGranule, 9, 5, [2]),
  ]);
  assertTyped(failure(decodeVorbis(longBlockVorbisWithIntermediatePage(2303n, 3456n))));
  equal(unwrap(decodeVorbis(longBlockVorbisWithIntermediatePage(2304n, 3456n))).lengthTicks, 4);
  const shortBlockPrefix = [
    ...oggPage(2, 0n, 9, 0, vorbisHead),
    ...oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...le32(0), ...le32(0), 1]),
    ...oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...vorbisSetup()]),
    ...oggPagePackets(0, 16n, 9, 3, [[0], [0]]),
  ];
  const shortBlockVorbisWithIntermediatePage = (intermediateGranule: bigint, finalGranule: bigint): Uint8Array => Uint8Array.from([
    ...shortBlockPrefix,
    ...oggPage(0, intermediateGranule, 9, 4, [0]),
    ...oggPage(4, finalGranule, 9, 5, [0]),
  ]);
  assertTyped(failure(decodeVorbis(shortBlockVorbisWithIntermediatePage(32n, 64n))));
  equal(unwrap(decodeVorbis(shortBlockVorbisWithIntermediatePage(48n, 64n))).lengthTicks, 1);
  assertTyped(failure(decodeVorbis(shortBlockVorbisWithIntermediatePage(48n, 81n))));
  const splitSecondPacket = (secondPageFlags: number, secondPageGranule: bigint, finalPage: number[]): Uint8Array => Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, vorbisHead),
    ...oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...le32(0), ...le32(0), 1]),
    ...oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...vorbisSetup()]),
    ...oggPageSegments(0, 0n, 9, 3, [1, 255], [0, ...new Array<number>(255).fill(0)]),
    ...oggPageSegments(secondPageFlags, secondPageGranule, 9, 4, [1], [0]),
    ...finalPage,
  ]);
  const validSplitSecondPacket = splitSecondPacket(1, 0n, oggPageSegments(4, 32n, 9, 5, [1], [0]));
  equal(unwrap(decodeVorbis(validSplitSecondPacket)).lengthTicks, 1);
  const noCompletedPacketPage = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, vorbisHead),
    ...oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...le32(0), ...le32(0), 1]),
    ...oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...vorbisSetup()]),
    ...oggPageSegments(0, -1n, 9, 3, [255], new Array<number>(255).fill(0)),
    ...oggPageSegments(1, 0n, 9, 4, [1], [0]),
    ...oggPageSegments(4, 32n, 9, 5, [1], [0]),
  ]);
  equal(unwrap(decodeVorbis(noCompletedPacketPage)).lengthTicks, 1);
  const completedPacketPageGranule = noCompletedPacketPage.slice();
  setOggPageGranule(completedPacketPageGranule, 3, 0n);
  assertTyped(failure(decodeVorbis(completedPacketPageGranule)));
  const onePageEosTrim = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, vorbisHead),
    ...oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...le32(0), ...le32(0), 1]),
    ...oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...vorbisSetup()]),
    ...oggPagePackets(4, 63n, 9, 3, [[0], [0], [0]]),
  ]);
  equal(unwrap(decodeVorbis(onePageEosTrim)).lengthTicks, 1);
  const packetThreeOnTrimmedPage = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, vorbisHead),
    ...oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...le32(0), ...le32(0), 1]),
    ...oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...vorbisSetup()]),
    ...oggPageSegments(0, 0n, 9, 3, [1, 255], [0, ...new Array<number>(255).fill(0)]),
    ...oggPageSegments(5, 16n, 9, 4, [1, 1], [0, 0]),
  ]);
  assertTyped(failure(decodeVorbis(packetThreeOnTrimmedPage)));
  const packetThreeAtTrimBoundary = packetThreeOnTrimmedPage.slice();
  setOggPageGranule(packetThreeAtTrimBoundary, 4, 32n);
  equal(unwrap(decodeVorbis(packetThreeAtTrimBoundary)).lengthTicks, 1);
  const packetThreeOnLeadingTrimPage = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, vorbisHead),
    ...oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...le32(0), ...le32(0), 1]),
    ...oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...vorbisSetup()]),
    ...oggPageSegments(0, 0n, 9, 3, [1, 255], [0, ...new Array<number>(255).fill(0)]),
    ...oggPageSegments(1, 8n, 9, 4, [1, 1], [0, 0]),
    ...oggPageSegments(4, 40n, 9, 5, [1], [0]),
  ]);
  assertTyped(failure(decodeVorbis(packetThreeOnLeadingTrimPage)));
  const truncatedVendorTags = [...text("OpusTags"), ...le32(0xffffffff)];
  assertTyped(failure(decodeOpus(Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, truncatedVendorTags),
    ...oggPage(4, 480n, 9, 2, [0]),
  ]))));
  const truncatedCommentTags = [...text("OpusTags"), ...le32(0), ...le32(1), ...le32(20), 65];
  assertTyped(failure(decodeOpus(Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, truncatedCommentTags),
    ...oggPage(4, 480n, 9, 2, [0]),
  ]))));
  const missingCommentCountTags = [...text("OpusTags"), ...le32(0)];
  assertTyped(failure(decodeOpus(Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, missingCommentCountTags),
    ...oggPage(4, 480n, 9, 2, [0]),
  ]))));
  const validComment = text("ARTIST=Example");
  const splitTags = [...text("OpusTags"), ...le32(240), ...new Array<number>(240).fill(65), ...le32(1), ...le32(validComment.length), ...validComment];
  const validSplitOpusTags = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPageSegments(0, -1n, 9, 1, [255], splitTags.slice(0, 255)),
    ...oggPageSegments(1, 0n, 9, 2, [splitTags.length - 255], splitTags.slice(255)),
    ...oggPagePackets(4, 480n, 9, 3, [[0]]),
  ]);
  equal(unwrap(decodeOpus(validSplitOpusTags)).lengthTicks, 1);
  const paddedTags = [...text("OpusTags"), ...le32(0), ...le32(0), 0xde, 0xad];
  const validPaddedTags = Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, paddedTags),
    ...oggPagePackets(4, 480n, 9, 2, [[0]]),
  ]);
  equal(unwrap(decodeOpus(validPaddedTags)).lengthTicks, 1);
  const opusTags = [...text("OpusTags"), ...le32(0), ...le32(0)];
  assertTyped(failure(decodeOpus(Uint8Array.from([...oggPage(2, 0n, 9, 0, opusHead), ...oggPagePackets(0, 0n, 9, 1, [opusTags, [0]])]))));
  assertTyped(failure(decodeOpus(Uint8Array.from([...oggPage(2, 0n, 9, 0, opusHead), ...oggPage(0, 0n, 9, 1, opusTags), ...oggPage(4, 48000n, 9, 2, [])]))));
  assertTyped(failure(decodeMp3(mp3(1).map((byte, index) => index === 2 ? 0x80 : byte))));
  equal(failure(decodeFlac(flac(192001, 1, 100))).message, "sample rate 192001 Hz is outside 1 to 192000");
  assertTyped(failure(decodeOpus(Uint8Array.from([...oggPage(2, 0n, 9, 0, opusHead), ...oggPage(0, 0n, 9, 2, opusTags), ...oggPage(4, 48000n, 9, 3, [0])]))));
  const vorbisComment = [3, ...text("vorbis"), ...le32(0), ...le32(0), 1];
  const vorbisSetupPacket = [5, ...text("vorbis"), ...vorbisSetup()];
  assertTyped(failure(decodeVorbis(Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, vorbisHead),
    ...oggPage(0, 0n, 9, 1, vorbisComment),
    ...oggPagePackets(0, 32n, 9, 2, [vorbisSetupPacket, [0]]),
    ...oggPage(4, 48000n, 9, 3, [0]),
  ]))));
  equal(failure(decodeFlac(flac(44100, 3, 100))).message, "3 channels are not supported; compressed audio needs 1 or 2");
  assertTyped(failure(decodeFlac(flac(44100, 1, 100, true, 16, 3))));
  equal(unwrap(decodeFlac(flac(44100, 1, 100, true, 32, 7))).lengthTicks, 1);
  const forbiddenFlacMetadata = flac(44100, 1, 100);
  forbiddenFlacMetadata[4] = 0;
  const flacWithForbiddenType = new Uint8Array(forbiddenFlacMetadata.length + 4);
  flacWithForbiddenType.set(forbiddenFlacMetadata.subarray(0, 42));
  flacWithForbiddenType.set([0xff, 0, 0, 0], 42);
  flacWithForbiddenType.set(forbiddenFlacMetadata.subarray(42), 46);
  equal(failure(decodeFlac(flacWithForbiddenType)).message, "FLAC metadata block type 127 is forbidden");
  for (const bitsPerSample of [1, 2, 3]) {
    equal(failure(decodeFlac(flac(44100, 1, 100, true, bitsPerSample, 0))).message, "invalid STREAMINFO bits per sample");
  }
  for (const bitsPerSample of [4, 32]) {
    equal(unwrap(decodeFlac(flac(44100, 1, 100, true, bitsPerSample, 0))).lengthTicks, 1);
  }
  const invalidFlacBlockSize = flac(44100, 1, 100, true, 16, 0, { blockSize: 65536 });
  assertTyped(failure(decodeFlac(invalidFlacBlockSize)));
  const invalidFlacRate = flac(44100, 1, 100, true, 16, 0, { sampleRateCode: 12, explicitRate: 0 });
  assertTyped(failure(decodeFlac(invalidFlacRate)));
  const streamInfoTooSmallForFirstBlock = flac(44100, 1, 100, true, 16, 0, { blockSize: 256 });
  streamInfoTooSmallForFirstBlock[10] = 1;
  streamInfoTooSmallForFirstBlock[11] = 0;
  const streamInfoTooSmallForFirstBlockError = failure(decodeFlac(streamInfoTooSmallForFirstBlock));
  equal(streamInfoTooSmallForFirstBlockError.message, "FLAC first frame exceeds STREAMINFO total sample count");
  equal(streamInfoTooSmallForFirstBlockError.section, AUDIO_COMPRESSED_SECTION);
  const firstFrameExceedsStreamInfoMaximum = flac(44100, 1, 256, true, 16, 0, { blockSize: 256 });
  firstFrameExceedsStreamInfoMaximum[8] = 0;
  firstFrameExceedsStreamInfoMaximum[9] = 128;
  firstFrameExceedsStreamInfoMaximum[10] = 0;
  firstFrameExceedsStreamInfoMaximum[11] = 128;
  equal(failure(decodeFlac(firstFrameExceedsStreamInfoMaximum)).message, "FLAC first frame exceeds STREAMINFO maximum block size");
  for (const [minimumBlockSize, maximumBlockSize] of [[101, 100], [15, 100], [16, 15]] as const) {
    const invalidBlockRange = flac(44100, 1, 100);
    invalidBlockRange[8] = minimumBlockSize >>> 8;
    invalidBlockRange[9] = minimumBlockSize & 0xff;
    invalidBlockRange[10] = maximumBlockSize >>> 8;
    invalidBlockRange[11] = maximumBlockSize & 0xff;
    assertTyped(failure(decodeFlac(invalidBlockRange)));
  }
  equal(unwrap(decodeFlac(flac(48000, 2, 1, true, 16, 0, { blockSize: 1 }))).lengthTicks, 1);
  const nonFinalBelowMinimum = flac(44100, 1, 116, false);
  nonFinalBelowMinimum[8] = 0;
  nonFinalBelowMinimum[9] = 100;
  nonFinalBelowMinimum[10] = 0;
  nonFinalBelowMinimum[11] = 100;
  const nonFinalFrameBytes = [
    ...flacFrame(1, 16, 0, 0, 16),
    ...flacFrame(1, 100, 1, 0, 16),
  ];
  const invalidNonFinalBlock = new Uint8Array(nonFinalBelowMinimum.length + nonFinalFrameBytes.length);
  invalidNonFinalBlock.set(nonFinalBelowMinimum);
  invalidNonFinalBlock.set(nonFinalFrameBytes, nonFinalBelowMinimum.length);
  assertTyped(failure(decodeFlac(invalidNonFinalBlock)));
  const explicitFlacRateMismatch = flac(44100, 1, 100, true, 16, 0, { sampleRateCode: 12, explicitRate: 48 });
  assertTyped(failure(decodeFlac(explicitFlacRateMismatch)));
  const explicitMatchingFlacRate = flac(44100, 1, 100, true, 16, 0, { sampleRateCode: 13, explicitRate: 44100 });
  equal(unwrap(decodeFlac(explicitMatchingFlacRate)).lengthTicks, 1);
  const nonzeroFirstFrameNumber = flac(44100, 1, 100, true, 16, 0, { frameNumber: 1 });
  assertTyped(failure(decodeFlac(nonzeroFirstFrameNumber)));
  const validVariableBlockingFlac = flac(44100, 1, 100, true, 16, 0, { variableBlockingStrategy: true });
  equal(unwrap(decodeFlac(validVariableBlockingFlac)).lengthTicks, 1);
  const nonzeroVariableFirstFrameNumber = flac(44100, 1, 100, true, 16, 0, { frameNumber: 1, variableBlockingStrategy: true });
  assertTyped(failure(decodeFlac(nonzeroVariableFirstFrameNumber)));
  const unknownLength = decodeFlac(flac(44100, 2, 0));
  ok(unknownLength.ok);
  if (unknownLength.ok) equal(unknownLength.value.lengthTicks, null);
  assertTyped(failure(decodeFlac(flac(44100, 2, 96000, false))));
  assertTyped(failure(decodeFlac(Uint8Array.from([...flac(44100, 1, 100, false), 0]))));
  const completeFlacFrame = flac(44100, 1, 100);
  const noFlacFrameBody = completeFlacFrame.slice(0, 42 + flacFrameHeader(1, 100, 0).length);
  assertTyped(failure(decodeFlac(noFlacFrameBody)));
  for (const [decode, bytes] of [
    [decodeOpus, ogg("opus").subarray(0, 35)],
    [decodeVorbis, ogg("vorbis").subarray(0, 38)],
    [decodeFlac, flac(44100, 1, 100).subarray(0, 32)],
  ] as const) assertTyped(failure(decode(bytes)));
});

test("Opus code-2 packet lengths and MPEG emphasis reject reserved or truncated headers", () => {
  const opusHead = Array.from(ogg("opus").subarray(28, 47));
  const opusTags = [...text("OpusTags"), ...le32(0), ...le32(0)];
  const stream = (packet: number[]): Uint8Array => Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, opusTags),
    ...oggPage(4, 960n, 9, 2, packet),
  ]);
  assertTyped(failure(decodeOpus(stream([2]))));
  assertTyped(failure(decodeOpus(stream([2, 252]))));
  assertTyped(failure(decodeOpus(stream([2, 1]))));
  assertTyped(failure(decodeOpus(stream([2, 2, 0xaa]))));
  equal(unwrap(decodeOpus(stream([2, 0]))).lengthTicks, 1);
  equal(unwrap(decodeOpus(stream([2, 1, 0xaa, 0xbb]))).lengthTicks, 1);
  equal(unwrap(decodeOpus(stream([2, 252, 0, ...new Array<number>(252).fill(0xaa), 0xbb]))).lengthTicks, 1);
  const positiveOrigin = decodeAudioPlaybackInfo(Uint8Array.from([
    ...oggPage(2, 0n, 9, 0, opusHead),
    ...oggPage(0, 0n, 9, 1, opusTags),
    ...oggPage(0, 484n, 9, 2, [0]),
    ...oggPage(4, 964n, 9, 3, [0]),
  ]));
  ok(positiveOrigin?.ok);
  deepEqual([positiveOrigin.value.encodedFrames, positiveOrigin.value.leadingDelayFrames, positiveOrigin.value.trailingPaddingFrames], [960, 312, 0]);

  for (const emphasis of [0, 1, 3]) {
    const bytes = mp3(1);
    bytes[3] = emphasis;
    ok(decodeMp3(bytes).ok);
  }
  const reservedEmphasis = mp3(1);
  reservedEmphasis[3] = 2;
  assertTyped(failure(decodeMp3(reservedEmphasis)));
});

test("Vorbis packet-1 page granule agrees with the packet-2 derived origin", () => {
  const head = Array.from(ogg("vorbis").subarray(28, 58));
  const headers = [
    oggPage(2, 0n, 9, 0, head),
    oggPage(0, 0n, 9, 1, [3, ...text("vorbis"), ...le32(0), ...le32(0), 1]),
    oggPage(0, 0n, 9, 2, [5, ...text("vorbis"), ...vorbisSetup()]),
  ];
  const stream = (firstGranule: bigint, anchorGranule: bigint, finalGranule = 32n): Uint8Array => Uint8Array.from([
    ...headers.flat(),
    ...oggPage(0, firstGranule, 9, 3, [0]),
    ...oggPage(0, anchorGranule, 9, 4, [0]),
    ...oggPage(4, finalGranule, 9, 5, [0]),
  ]);
  equal(unwrap(decodeVorbis(stream(0n, 32n, 64n))).lengthTicks, 1);
  equal(unwrap(decodeVorbis(stream(0n, 16n, 48n))).lengthTicks, 1);
  const negativeOrigin = decodeAudioPlaybackInfo(stream(0n, 16n, 48n));
  ok(negativeOrigin?.ok);
  deepEqual([negativeOrigin.value.encodedFrames, negativeOrigin.value.leadingDelayFrames, negativeOrigin.value.trailingPaddingFrames], [64, 16, 0]);
  const positiveOrigin = decodeAudioPlaybackInfo(stream(4n, 36n, 68n));
  ok(positiveOrigin?.ok);
  equal(positiveOrigin.value.leadingDelayFrames, 0);
  equal(positiveOrigin.value.encodedFrames, 64);
  equal(unwrap(decodeVorbis(stream(4n, 36n, 68n))).lengthTicks, 1);
  assertTyped(failure(decodeVorbis(stream(1n, 16n, 48n))));
  assertTyped(failure(decodeVorbis(stream(0n, 36n, 68n))));
});

test("MP3 frame counts and optional LAME/FFmpeg encoder delay and padding use exact sample arithmetic", () => {
  equal(unwrap(decodeMp3(mp3(2))).lengthTicks, 3);
  const untrimmed = mp3(20, [0, 0]);
  untrimmed.fill(0, 48, 52);
  const tagged = mp3(20, [576, 576]);
  equal(unwrap(decodeMp3(tagged)).lengthTicks, 30); // 23040 - 1152 samples = 0.496 s
  const vbriInfoFrame = mp3(2);
  vbriInfoFrame.set(text("VBRI"), 36);
  vbriInfoFrame.set(be16(1), 40);
  vbriInfoFrame.set(be16(0), 42);
  vbriInfoFrame.set(be16(100), 44);
  vbriInfoFrame.set(be32(vbriInfoFrame.length), 46);
  vbriInfoFrame.set(be32(1), 50);
  vbriInfoFrame.set(be16(1), 54);
  vbriInfoFrame.set(be16(1), 56);
  vbriInfoFrame.set(be16(2), 58);
  vbriInfoFrame.set(be16(1), 60);
  vbriInfoFrame.set(be16(417), 62);
  equal(unwrap(decodeMp3(vbriInfoFrame)).lengthTicks, 2);
  const vbriSizeOnly = vbriInfoFrame.slice();
  vbriSizeOnly.set(be32(0), 50);
  equal(unwrap(decodeMp3(vbriSizeOnly)).lengthTicks, 2);
  const vbriEntryWidthTooLarge = vbriInfoFrame.slice();
  vbriEntryWidthTooLarge.set(be16(5), 58);
  assertTyped(failure(decodeMp3(vbriEntryWidthTooLarge)));
  const vbriTablePastFrame = vbriInfoFrame.slice();
  vbriTablePastFrame.set(be16(100), 54);
  vbriTablePastFrame.set(be16(4), 58);
  assertTyped(failure(decodeMp3(vbriTablePastFrame)));
  const emptyVbriInfo = mp3(2);
  emptyVbriInfo.set(text("VBRI"), 36);
  emptyVbriInfo.set(be16(1), 40);
  equal(unwrap(decodeMp3(emptyVbriInfo)).lengthTicks, 3);
  equal(unwrap(decodeMp3(mp3(20, [576, 576], false, "Lavf"))).lengthTicks, 30);
  equal(unwrap(decodeMp3(mp3(20, [576, 576], false, "Lavc"))).lengthTicks, 30);
  equal(unwrap(decodeMp3(untrimmed)).lengthTicks, 31); // 23040 samples = 0.522 s
  equal(unwrap(decodeMp3(mp3(20, [576, 576], true))).lengthTicks, 30);
  const truncatedInfoTag = new Uint8Array(104);
  for (const at of [0, 52]) truncatedInfoTag.set([0xff, 0xf3, 0x20, 0xc0], at);
  truncatedInfoTag.set(text("Xing"), 13);
  truncatedInfoTag.set(text("Lavf"), 21);
  equal(failure(decodeMp3(truncatedInfoTag)).message, "truncated Xing encoder information record");
  const inconsistentCount = mp3(2, [0, 0]);
  inconsistentCount.set([0, 0, 0, 3], 44);
  assertTyped(failure(decodeMp3(inconsistentCount)));
  const embeddedTag = mp3(1);
  text("TAG").forEach((byte, index) => { embeddedTag[289 + index] = byte; });
  equal(unwrap(decodeMp3(embeddedTag)).lengthTicks, 2);
  const trailingTag = new Uint8Array(417 + 128);
  trailingTag.set(mp3(1));
  trailingTag.set(text("TAG"), 417);
  equal(unwrap(decodeMp3(trailingTag)).lengthTicks, 2);
  const id3v24Header = [...text("ID3"), 4, 0, 0x10, 0, 0, 0, 0];
  const id3v24Footer = [...text("3DI"), 4, 0, 0x10, 0, 0, 0, 0];
  const validId3v24TaggedMp3 = Uint8Array.from([...id3v24Header, ...id3v24Footer, ...mp3(1)]);
  equal(unwrap(decodeMp3(validId3v24TaggedMp3)).lengthTicks, 2);
  const missingId3v24Footer = Uint8Array.from([...id3v24Header, ...new Array<number>(10).fill(0), ...mp3(1)]);
  const missingId3v24FooterError = failure(decodeMp3(missingId3v24Footer));
  assertTyped(missingId3v24FooterError);
  equal(missingId3v24FooterError.section, AUDIO_COMPRESSED_SECTION);
  const mismatchedId3v24Footer = validId3v24TaggedMp3.slice();
  mismatchedId3v24Footer[15] = 0;
  assertTyped(failure(decodeMp3(mismatchedId3v24Footer)));
  assertTyped(failure(decodeMp3(new Uint8Array([...text("ID3"), 4, 0, 0, 0, 0, 0, 0, 0, 4]))));
  const id3TaggedMp3 = (version: 2 | 3 | 4, revision: number, flags: number): Uint8Array => Uint8Array.from([
    ...text("ID3"), version, revision, flags, 0, 0, 0, 0, ...mp3(1),
  ]);
  for (const version of [2, 3, 4] as const) {
    equal(unwrap(decodeMp3(id3TaggedMp3(version, 0, 0))).lengthTicks, 2);
    assertTyped(failure(decodeMp3(id3TaggedMp3(version, 0xff, 0))));
  }
  for (const [version, reservedFlag] of [[2, 0x20], [2, 0x01], [3, 0x10], [3, 0x01], [4, 0x08], [4, 0x01]] as const) {
    assertTyped(failure(decodeMp3(id3TaggedMp3(version, 0, reservedFlag))));
  }
});
test("MPEG-2 and MPEG-2.5 MP3 headers report hand-counted duration metadata", () => {
  const cases = [
    [lowerVersionMp3(2, 3, 2), 22050, 2, 5],
    [lowerVersionMp3(25, 3, 1), 11025, 1, 9],
  ] as const;
  // Three 576-sample frames produce 5 ticks at 22,050 Hz and 9 at 11,025 Hz.
  for (const [bytes, rate, channels, ticks] of cases) {
    const info = unwrap(decodeMp3(bytes));
    equal(info.lengthTicks, ticks);
    equal(info.sampleRateHz, rate);
    equal(info.channels, channels);
  }
});

test("24/32-bit PCM, 32-bit float and extensible WAV headers retain whole-frame lengths", () => {
  for (const [bits, subtype, channels] of [[24, 1, 1], [32, 1, 2], [32, 3, 2]] as const) {
    const result = unwrap(decodeWav(extensibleWav(bits, subtype, channels)));
    equal(result.lengthTicks, 60);
    equal(result.channels, channels);
    equal(result.sampleRateHz, 48000);
  }
  equal(unwrap(decodeWav(pcmWav(48000, { bits: 24, rate: 48000 }))).lengthTicks, 60);
  equal(unwrap(decodeWav(pcmWav(48000, { bits: 32, rate: 48000 }))).lengthTicks, 60);
  equal(unwrap(decodeWav(riff(fmtChunk({ tag: 3, bits: 32, rate: 48000 }), chunk("data", new Array<number>(192000).fill(0))))).lengthTicks, 60);
  assertTyped(failure(decodeWav(extensibleWav(32, 6))));
  const oversizedExt = extensibleWav(24, 1);
  oversizedExt[36] = 23;
  assertTyped(failure(decodeWav(oversizedExt)));
  assertTyped(failure(decodeWav(extensibleWav(16, 17))));
  assertTyped(failure(decodeWav(extensibleWav(8, 1))));
  assertTyped(failure(decodeWav(extensibleWav(16, 1))));
  equal(unwrap(decodeWav(pcmWav(48000, { bits: 8, rate: 48000 }))).lengthTicks, 60);
  equal(unwrap(decodeWav(pcmWav(48000, { bits: 16, rate: 48000 }))).lengthTicks, 60);
});

// ---------------------------------------------------------------------------------------------
// Detection and the registry.

test("detect recognises each format's own header and nothing else", () => {
  ok(detectWav(pcmWav(1)));
  ok(!detectWav(midi(0, 480, [[END]])));
  ok(!detectWav(Uint8Array.from(text("RIFF"))));
  ok(!detectWav(Uint8Array.from([...text("RIFF"), 0, 0, 0, 0, ...text("AVI ")])));
  ok(detectMidi(midi(0, 480, [[END]])));
  ok(!detectMidi(pcmWav(1)));
  ok(!detectMidi(Uint8Array.from(text("MTh"))));
  ok(!detectMidi(new Uint8Array(0)));
  ok(!detectOpus(ogg("vorbis")));
  ok(!detectVorbis(ogg("opus")));
  ok(detectMp3(mp3(1)));
  ok(detectMp3(Uint8Array.from([...text("ID3"), 4, 0, 0, 0, 0, 0, 0, 0, 0])));
  ok(detectFlac(flac(44100, 1, 1)));
  ok(!detectFlac(new Uint8Array(0)));
});

test("the audio pack registers all built-in audio decoders through PluginDefinition.decoders", () => {
  deepEqual(AUDIO_PLUGIN.decoders?.map((d) => d.id), [AUDIO_MIDI_ID, AUDIO_WAV_ID, AUDIO_OPUS_ID, AUDIO_VORBIS_ID, AUDIO_MP3_ID, AUDIO_FLAC_ID]);
  equal(AUDIO_PLUGIN.commands.length, 0);
  const records: LogRecord[] = [];
  const logger: Logger = {
    debug: (r) => void records.push(r),
    info: (r) => void records.push(r),
    warn: (r) => void records.push(r),
    error: (r) => void records.push(r),
  };
  const registry = assembleDecoders([AUDIO_PLUGIN], logger);
  equal(records.length, 0);

  const wav = pcmWav(4);
  const mid = midi(0, 480, [[END]]);
  equal(registry.byExtension("WAV"), WAV_DECODER);
  equal(registry.byExtension("mid"), MIDI_DECODER);
  equal(registry.byExtension("midi"), MIDI_DECODER);
  equal(registry.byExtension("ogg"), VORBIS_DECODER);
  equal(registry.byHeader(wav), WAV_DECODER);
  equal(registry.byHeader(mid), MIDI_DECODER);
  equal(registry.resolve("xyz", wav), WAV_DECODER);
  equal(registry.resolve("xyz", mid), MIDI_DECODER);
  equal(registry.resolve("ogg", ogg("opus")), VORBIS_DECODER);
  equal(registry.byHeader(ogg("opus")), OPUS_DECODER);
  equal(registry.byHeader(ogg("vorbis")), VORBIS_DECODER);
  equal(registry.resolve("unknown", ogg("opus")), OPUS_DECODER);
  equal(registry.resolve("unknown", ogg("vorbis")), VORBIS_DECODER);

  for (const decoder of [WAV_DECODER, MIDI_DECODER]) {
    equal(decoder.section, SECTION);
    ok(decoder.id.startsWith("audio."));
  }
  const decoded = unwrap(WAV_DECODER.decode(wav, RESOLVER));
  equal(decoded.format, AUDIO_WAV_ID);
});

test("an AudioInfo has every key and survives a JSON round trip unchanged", () => {
  for (const bytes of [pcmWav(100, { rate: 8000 }), midi(0, 480, [[endAfter(1920)]])]) {
    const decoder = detectWav(bytes) ? WAV_DECODER : MIDI_DECODER;
    const result = decoder.decode(bytes, RESOLVER);
    const info = unwrap(result);
    deepEqual(Object.keys(info), ["format", "lengthTicks", "sampleRateHz", "channels", "bank"]);
    deepEqual(JSON.parse(JSON.stringify(info)), info);
  }
});

// ---------------------------------------------------------------------------------------------
// The length rules, hand-worked from F4.

test("the WAV length rule is exact: half a tick rounds up and the minimum is one", () => {
  equal(wavLengthTicks(8000, 8000), 60); // 1 s
  equal(wavLengthTicks(4000, 8000), 30); // (480000 + 8000) / 16000 = 30.5
  equal(wavLengthTicks(200, 8000), 2); // exactly 1.5 ticks rounds up
  equal(wavLengthTicks(1, 8000), 1); // 0.5075 floors to 0, raised to 1
  equal(wavLengthTicks(1, 192000), 1);
  // Odd rates from the corpus: 22255 Hz and 12025 Hz.
  equal(wavLengthTicks(22255, 22255), 60);
  equal(wavLengthTicks(12025, 12025), 60);
  // A frame count that would round the wrong way in floating point seconds.
  equal(wavLengthTicks(1_000_000_000, 44100), 1360544); // 22675.7369... s = 1360544.2 ticks
  equal(wavLengthTicks(0xffff_ffff, 1), 0xffff_ffff * 60);
});

test("the MIDI length rule is exact: the spec example, half ticks, and the overflow guard", () => {
  equal(midiLengthTicks(960_000_000, 480), 120); // d = 480, tempo 500000, 1920 ticks: 2 s
  equal(midiLengthTicks(0, 480), 1);
  equal(midiLengthTicks(950_000_000, 480), 119); // 118.75 rounds up
  equal(midiLengthTicks(240_000_000, 480), 30); // 30.5 floors to 30
  equal(midiLengthTicks(Number.MAX_SAFE_INTEGER, 480), null);
  equal(midiLengthTicks(Number.MAX_SAFE_INTEGER, 1), null);
  ok(midiLengthTicks(1_000_000_000_000, 480) !== null);
});

// ---------------------------------------------------------------------------------------------
// The authored files of ticket 6.4 against their hand-worked facts.

interface AuthoredFile {
  file: string;
  kind: "wav" | "midi";
  bytes: number;
  channels?: number;
  rate?: number;
  lengthTicks: number;
  bank?: { dialect: "gm" | "gs" | "xg"; bankSelect: boolean };
}

const manifest = JSON.parse(readFileSync(join(audioDir, "manifest.json"), "utf8")) as { files: AuthoredFile[] };

function decodeFile(bytes: Uint8Array): Result<AudioInfo> {
  const decoder = detectWav(bytes) ? WAV_DECODER : MIDI_DECODER;
  return decoder.decode(bytes, RESOLVER);
}

test("every authored file's AudioInfo equals the oracle's hand-worked length", () => {
  equal(manifest.files.length, 17);
  equal(manifest.files.filter((f) => f.kind === "wav").length, 9);
  equal(manifest.files.filter((f) => f.kind === "midi").length, 8);
  for (const entry of manifest.files) {
    const bytes = new Uint8Array(readFileSync(join(audioDir, entry.file)));
    equal(bytes.length, entry.bytes, `${entry.file} size`);
    const info = unwrap(decodeFile(bytes));
    if (entry.kind === "wav") {
      deepEqual(
        info,
        { format: "audio.wav", lengthTicks: entry.lengthTicks, sampleRateHz: entry.rate, channels: entry.channels, bank: null },
        entry.file,
      );
    } else {
      ok(entry.bank !== undefined);
      deepEqual(
        info,
        {
          format: "audio.midi",
          lengthTicks: entry.lengthTicks,
          sampleRateHz: null,
          channels: null,
          bank: { kind: "soundfont", dialect: entry.bank.dialect, bankSelect: entry.bank.bankSelect },
        },
        entry.file,
      );
    }
  }
});

test("the ADPCM codecs count frames from the fact chunk, else whole blocks", () => {
  const frames = (name: string): number | undefined => manifest.files.find((f) => f.file === `files/${name}`)?.lengthTicks;
  equal(frames("msadpcm-mono-8000.wav"), 15);
  equal(frames("msadpcm-mono-8000-fact.wav"), 14);
  equal(frames("ima-adpcm-stereo-8000.wav"), 8);
});

// ---------------------------------------------------------------------------------------------
// WAV: supported layouts and refusals.

test("PCM 8 and 16 bit, mono and stereo, count frames by block align", () => {
  deepEqual(unwrap(decodeWav(pcmWav(8000, { bits: 8 }))), {
    format: "audio.wav",
    lengthTicks: 60,
    sampleRateHz: 8000,
    channels: 1,
    bank: null,
  });
  const stereo = unwrap(decodeWav(pcmWav(44100, { bits: 16, channels: 2, rate: 44100 })));
  equal(stereo.lengthTicks, 60);
  equal(stereo.channels, 2);
  equal(stereo.sampleRateHz, 44100);
  equal(unwrap(decodeWav(pcmWav(96000, { rate: 192000 }))).lengthTicks, 30);
});

test("chunk order does not matter, odd chunks are padded, and the first fmt and data win", () => {
  const data = chunk("data", new Array<number>(160).fill(0));
  const info = unwrap(decodeWav(riff(chunk("LIST", text("INFOabc")), data, fmtChunk({ rate: 8000 }), chunk("data", [1, 2]))));
  equal(info.lengthTicks, 1); // 80 frames at 8000 Hz: (9600 + 8000) / 16000 = 1.1
});

test("an ADPCM file needs the samples-per-block word unless nothing else is read", () => {
  const data = chunk("data", new Array<number>(512).fill(0));
  const ima = unwrap(decodeWav(riff(fmtChunk({ tag: 0x11, bits: 4, blockAlign: 256, samplesPerBlock: 505 }), data)));
  equal(ima.lengthTicks, 8); // 2 blocks x 505 = 1010 frames: (121200 + 8000) / 16000 = 8.075 -> 8
  const ms = unwrap(decodeWav(riff(fmtChunk({ tag: 2, bits: 4, blockAlign: 256, samplesPerBlock: 500 }), chunk("fact", le32(1900)), data)));
  equal(ms.lengthTicks, 14);

  const short = failure(decodeWav(riff(fmtChunk({ tag: 0x11, bits: 4, blockAlign: 256 }), data)));
  assertTyped(short);
  const zero = failure(decodeWav(riff(fmtChunk({ tag: 0x11, bits: 4, blockAlign: 256, samplesPerBlock: 0 }), data)));
  assertTyped(zero);
  const wrongBits = failure(decodeWav(riff(fmtChunk({ tag: 2, bits: 8, blockAlign: 256, samplesPerBlock: 500 }), data)));
  assertTyped(wrongBits);
});

test("unsupported WAV codecs and layouts are typed errors", () => {
  const cases: [string, Uint8Array][] = [
    ["a-law", riff(fmtChunk({ tag: 6, bits: 8 }), chunk("data", [0, 0]))],
    ["mu-law", riff(fmtChunk({ tag: 7, bits: 8 }), chunk("data", [0, 0]))],
    ["mp3 inside wav", riff(fmtChunk({ tag: 0x55, bits: 0, blockAlign: 1 }), chunk("data", [0, 0]))],
    ["three channels", pcmWav(4, { channels: 3 })],
    ["zero channels", riff(fmtChunk({ channels: 0, blockAlign: 2 }), chunk("data", [0, 0]))],
    ["rate 0", pcmWav(4, { rate: 0 })],
    ["rate above 192000", pcmWav(4, { rate: 192001 })],
    ["block align 0", riff(fmtChunk({ blockAlign: 0 }), chunk("data", [0, 0]))],
    ["block align not a frame", riff(fmtChunk({ blockAlign: 3 }), chunk("data", [0, 0, 0]))],
    ["no frames", pcmWav(0)],
    ["a frame short", riff(fmtChunk({ channels: 2 }), chunk("data", [0, 0, 0]))],
  ];
  for (const [name, bytes] of cases) {
    const result = decodeWav(bytes);
    ok(!result.ok, name);
    assertTyped(failure(result));
  }
});

test("malformed and truncated WAV bytes are typed errors, never exceptions", () => {
  assertTyped(failure(decodeWav(new Uint8Array(0))));
  assertTyped(failure(decodeWav(Uint8Array.from(text("RIFF")))));
  assertTyped(failure(decodeWav(Uint8Array.from([...text("RIFX"), ...le32(4), ...text("WAVE")]))));
  assertTyped(failure(decodeWav(riff(chunk("data", [0, 0])))));
  assertTyped(failure(decodeWav(riff(fmtChunk()))));
  assertTyped(failure(decodeWav(riff(chunk("fmt ", new Array<number>(15).fill(0)), chunk("data", [0, 0])))));
  assertTyped(failure(decodeWav(midi(0, 480, [[END]]))));

  // Every cut of an authored PCM file before its first sample frame is an error; a cut inside the
  // sample data is the data length that is present, with a warning.
  const bytes = new Uint8Array(readFileSync(join(audioDir, "files", "pcm16-stereo-8000.wav")));
  const dataStart = bytes.length - 1600;
  for (let cut = 0; cut < dataStart + 4; cut += 1) {
    const result = decodeWav(bytes.subarray(0, cut));
    ok(!result.ok, `cut at ${cut}`);
    assertTyped(failure(result));
  }
  const partial = decodeWav(bytes.subarray(0, dataStart + 40));
  ok(partial.ok);
  if (partial.ok) {
    equal(partial.value.lengthTicks, 1); // 10 frames at 8000 Hz
    equal(partial.warnings.length, 1);
  }
  const whole = decodeWav(bytes);
  ok(whole.ok);
  if (whole.ok) equal(whole.warnings.length, 0);
});

test("a data chunk that declares more than the file holds counts the bytes present", () => {
  const body = [...fmtChunk({ rate: 8000 }), ...text("data"), ...le32(0xffff_ffff), ...new Array<number>(16000).fill(0)];
  const info = unwrap(decodeWav(Uint8Array.from([...text("RIFF"), ...le32(body.length + 4), ...text("WAVE"), ...body])));
  equal(info.lengthTicks, 60); // 8000 frames
});

// ---------------------------------------------------------------------------------------------
// MIDI: lengths, the tempo map and the bank scan.

test("a type 0 file's length is its end-of-track at the default tempo", () => {
  const info = unwrap(decodeMidi(midi(0, 480, [[{ delta: 0, bytes: [0x90, 60, 100] }, endAfter(1920)]])));
  equal(info.lengthTicks, 120);
  deepEqual(info.bank, { kind: "soundfont", dialect: "gm", bankSelect: false });
  equal(info.sampleRateHz, null);
  equal(info.channels, null);
});

test("type 1 tracks merge their tempo events by absolute tick; tempo carries past a shorter track", () => {
  const tempoTrack = [tempo(120, 400000), tempo(240, 1000000), endAfter(120)]; // ends at 480
  const noteTrack = [{ delta: 0, bytes: [0x90, 60, 100] }, endAfter(720)];
  // 120 x 500000 + 240 x 400000 + 360 x 1000000 = 516000000 at division 240: 129.5 floors to 129.
  equal(unwrap(decodeMidi(midi(1, 240, [tempoTrack, noteTrack]))).lengthTicks, 129);
});

test("a tempo event at or after the end of the file changes nothing", () => {
  equal(unwrap(decodeMidi(midi(0, 480, [[endAfter(1920), tempo(0, 1)]]))).lengthTicks, 120);
  // A tempo event exactly on the end tick is past the last segment.
  equal(unwrap(decodeMidi(midi(0, 480, [[tempo(1920, 1), endAfter(0)]]))).lengthTicks, 120);
});

test("two tempo events on one tick: the later event wins", () => {
  const a = [tempo(0, 250000), endAfter(960)];
  const b = [tempo(0, 1000000), endAfter(0)];
  // Track b's event comes later in walk order and wins: 960 ticks at 1000000 is 2 s (120 ticks) at 480 PPQN.
  equal(unwrap(decodeMidi(midi(1, 480, [a, b]))).lengthTicks, 120);
  equal(unwrap(decodeMidi(midi(1, 480, [b, a]))).lengthTicks, 30);
});

test("an empty file is one tick and a file with no end-of-track ends at its last event", () => {
  equal(unwrap(decodeMidi(midi(0, 480, [[END]]))).lengthTicks, 1);
  equal(unwrap(decodeMidi(midi(0, 480, [[]]))).lengthTicks, 1);
  equal(unwrap(decodeMidi(midi(0, 480, [[{ delta: 1920, bytes: [0x90, 60, 100] }]]))).lengthTicks, 120);
  equal(unwrap(decodeMidi(midi(0, 480, []))).lengthTicks, 1);
});

test("running status, meta events, system-exclusive and every channel message are walked", () => {
  const events: MidiEvent[] = [
    { delta: 0, bytes: [0x90, 60, 100] },
    { delta: 10, bytes: [62, 100] }, // running status
    { delta: 10, bytes: [0xc1, 5] },
    { delta: 10, bytes: [0xd1, 5] },
    { delta: 10, bytes: [0xe1, 0, 64] },
    { delta: 10, bytes: [0xa1, 60, 5] },
    { delta: 10, bytes: [0xff, 0x03, 0x04, ...text("name")] },
    { delta: 10, bytes: [0xf7, 0x02, 0x01, 0x02] },
    { delta: 0, bytes: [0xff, 0x51, 0x02, 0x01, 0x02] }, // not a three-byte tempo: ignored
    endAfter(1920 - 70),
  ];
  equal(unwrap(decodeMidi(midi(0, 480, [events]))).lengthTicks, 120);
});

test("the bank scan: gm by default, gs and xg from system-exclusive data, bank select from CC0 and CC32", () => {
  const sysex = (...data: number[]): MidiEvent => ({ delta: 0, bytes: [0xf0, data.length + 1, ...data, 0xf7] });
  const bank = (events: MidiEvent[]): unknown => unwrap(decodeMidi(midi(0, 480, [[...events, endAfter(10)]]))).bank;
  deepEqual(bank([]), { kind: "soundfont", dialect: "gm", bankSelect: false });
  deepEqual(bank([sysex(0x7e, 0x7f, 0x09, 0x01)]), { kind: "soundfont", dialect: "gm", bankSelect: false });
  deepEqual(bank([sysex(0x41, 0x10, 0x42, 0x12)]), { kind: "soundfont", dialect: "gs", bankSelect: false });
  deepEqual(bank([sysex(0x43, 0x10, 0x4c, 0x00)]), { kind: "soundfont", dialect: "xg", bankSelect: false });
  deepEqual(bank([sysex(0x41, 0x10, 0x42, 0x12), sysex(0x43, 0x10, 0x4c, 0x00)]), { kind: "soundfont", dialect: "xg", bankSelect: false });
  deepEqual(bank([cc(0, 1)]), { kind: "soundfont", dialect: "gm", bankSelect: true });
  deepEqual(bank([cc(32, 3)]), { kind: "soundfont", dialect: "gm", bankSelect: true });
  deepEqual(bank([cc(0, 0), cc(32, 0)]), { kind: "soundfont", dialect: "gm", bankSelect: false });
  deepEqual(bank([cc(7, 100)]), { kind: "soundfont", dialect: "gm", bankSelect: false });
  // A three-byte system-exclusive body whose third byte is the terminator, not a model byte.
  deepEqual(bank([sysex(0x43, 0x4c)]), { kind: "soundfont", dialect: "gm", bankSelect: false });
});

test("chunks of another type between tracks are skipped", () => {
  const base = midi(1, 480, [[tempo(0, 500000), endAfter(0)], [endAfter(1920)]]);
  const firstTrackEnd = 14 + track([tempo(0, 500000), endAfter(0)]).length; // MThd and the first track
  const alien = [...text("XFIH"), ...be32(3), 1, 2, 3];
  const bytes = Uint8Array.from([...base.subarray(0, firstTrackEnd + 0), ...alien, ...base.subarray(firstTrackEnd)]);
  equal(unwrap(decodeMidi(bytes)).lengthTicks, 120);
});

test("unsupported MIDI files are typed errors: type 2, SMPTE, zero division, overflow", () => {
  assertTyped(failure(decodeMidi(midi(2, 480, [[END]]))));
  assertTyped(failure(decodeMidi(midi(0, 0xe728, [[END]])))); // -25 fps, 40 ticks per frame
  assertTyped(failure(decodeMidi(midi(0, 0, [[END]]))));
  // 2^24 - 1 microseconds per quarter over ~4.5e8 ticks passes 2^53 / 12.
  assertTyped(failure(decodeMidi(midi(0, 1, [[tempo(0, 0xffffff), endAfter(0x0fffffff), endAfter(0x0fffffff), endAfter(0x0fffffff)]]))));
});

test("malformed and truncated MIDI bytes are typed errors, never exceptions", () => {
  assertTyped(failure(decodeMidi(new Uint8Array(0))));
  assertTyped(failure(decodeMidi(Uint8Array.from(text("MThd")))));
  assertTyped(failure(decodeMidi(Uint8Array.from([...text("MThd"), ...be32(2), 0, 0, 0, 1, 0, 1, 0xe7, 0x28]))));
  assertTyped(failure(decodeMidi(pcmWav(4))));
  // A declared track that is not there.
  assertTyped(failure(decodeMidi(Uint8Array.from([...text("MThd"), ...be32(6), ...be16(0), ...be16(1), ...be16(480)]))));
  // A running-status byte with no status before it.
  assertTyped(failure(decodeMidi(midi(0, 480, [[{ delta: 0, bytes: [0x40, 0x40] }, END]]))));
  // A status that is not valid inside a track.
  assertTyped(failure(decodeMidi(midi(0, 480, [[{ delta: 0, bytes: [0xf8] }, END]]))));
  // A five-byte delta time.
  const fiveByte = Uint8Array.from([...midi(0, 480, [[]]).subarray(0, 14), ...text("MTrk"), ...be32(8), 0x81, 0x80, 0x80, 0x80, 0x00, 0xff, 0x2f, 0x00]);
  assertTyped(failure(decodeMidi(fiveByte)));
  // Cuts inside each event kind, with the chunk length patched so the cut is inside the track.
  for (const bytes of [
    [0x90, 60],
    [0xc0],
    [0xff, 0x51, 0x03, 1],
    [0xff, 0x2f],
    [0xf0, 0x05, 1, 2],
    [0xff],
  ]) {
    assertTyped(failure(decodeMidi(midi(0, 480, [[{ delta: 0, bytes }]]))));
  }
  // A delta time with no event after it.
  assertTyped(failure(decodeMidi(midi(0, 480, [[{ delta: 5, bytes: [] }]]))));

  // Every strict prefix of every authored MIDI file is an error: the header and each chunk length are checked.
  for (const entry of manifest.files.filter((f) => f.kind === "midi")) {
    const bytes = new Uint8Array(readFileSync(join(audioDir, entry.file)));
    for (let cut = 0; cut < bytes.length; cut += 1) {
      const result = decodeMidi(bytes.subarray(0, cut));
      ok(!result.ok, `${entry.file} cut at ${cut}`);
      assertTyped(failure(result));
    }
  }
});

test("random bytes and mutated authored files decode to a value or a typed error, never an exception", () => {
  let seed = 0x2545f491;
  const next = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const files = manifest.files.map((f) => new Uint8Array(readFileSync(join(audioDir, f.file))));
  let decoded = 0;
  for (let round = 0; round < 3000; round += 1) {
    const source = files[next() % files.length];
    ok(source !== undefined);
    const bytes = Uint8Array.from(source);
    for (let edits = 1 + (next() % 4); edits > 0; edits -= 1) {
      bytes[next() % bytes.length] = next() & 0xff;
    }
    for (const decoder of [WAV_DECODER, MIDI_DECODER]) {
      const result = decoder.decode(bytes, RESOLVER);
      if (result.ok) {
        decoded += 1;
        ok(result.value.lengthTicks === null || (Number.isInteger(result.value.lengthTicks) && result.value.lengthTicks >= 1));
      } else {
        assertTyped(result.error);
      }
    }
  }
  ok(decoded > 0);
  for (let round = 0; round < 500; round += 1) {
    const bytes = new Uint8Array(next() % 96);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = next() & 0xff;
    equal(typeof decodeWav(bytes).ok, "boolean");
    equal(typeof decodeMidi(bytes).ok, "boolean");
  }
});

// ---------------------------------------------------------------------------------------------
// The fetched corpus against the committed table.

interface CorpusRow {
  path: string;
  kind: "wav" | "midi";
  sha256: string;
  codec?: string;
  lengthTicks: number;
  channels?: number;
  rate?: number;
  dialect?: "gm" | "gs" | "xg";
  bankSelect?: boolean;
}

const table = JSON.parse(readFileSync(join(testDir, "fixtures", "audio-corpus.json"), "utf8")) as { files: CorpusRow[] };
const corpusRoot = join(repoRoot, "fixtures", "legacy");

test("the corpus table lists every committed pin: 171 MIDI and 66 WAV, 3 of them ADPCM", () => {
  equal(table.files.filter((f) => f.kind === "midi").length, 171);
  equal(table.files.filter((f) => f.kind === "wav").length, 66);
  equal(table.files.filter((f) => f.kind === "midi" && f.dialect === "xg").length, 23);
  equal(table.files.filter((f) => f.kind === "midi" && f.dialect === "gs").length, 1);
  equal(table.files.filter((f) => f.kind === "midi" && f.bankSelect === true).length, 29);
  equal(table.files.filter((f) => f.kind === "wav" && f.codec?.endsWith("adpcm")).length, 3);
});

test("every fetched corpus file decodes to its table row, and no other audio file is present", () => {
  if (!existsSync(corpusRoot)) {
    return; // fetched at test time (G5 rule 4); `pnpm test:strict` runs after `pnpm fixtures:fetch`.
  }
  const present = readdirSync(corpusRoot, { recursive: true })
    .filter((name) => /\.(mid|wav)$/i.test(name))
    .sort();
  deepEqual(present, table.files.map((f) => f.path));
  for (const row of table.files) {
    const bytes = new Uint8Array(readFileSync(join(corpusRoot, row.path)));
    const result = decodeFile(bytes);
    const info = unwrap(result);
    equal(info.lengthTicks, row.lengthTicks, `${row.path} length`);
    if (row.kind === "wav") {
      equal(info.format, "audio.wav");
      equal(info.channels, row.channels, `${row.path} channels`);
      equal(info.sampleRateHz, row.rate, `${row.path} rate`);
      equal(info.bank, null);
    } else {
      equal(info.format, "audio.midi");
      deepEqual(info.bank, { kind: "soundfont", dialect: row.dialect, bankSelect: row.bankSelect }, `${row.path} bank`);
    }
  }
});
