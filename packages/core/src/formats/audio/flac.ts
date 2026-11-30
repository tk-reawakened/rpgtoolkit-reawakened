import type { AssetDecoder } from "../registry/decoder.ts";
import type { Result } from "../result.ts";
import { AUDIO_COMPRESSED_SECTION, AUDIO_FLAC_ID, type AudioInfo, audioError as commonAudioError } from "./model.ts";

function audioError<T>(offset: number, message: string): Result<T> {
  return commonAudioError<T>(offset, message, AUDIO_COMPRESSED_SECTION);
}

function ascii(bytes: Uint8Array, at: number, text: string): boolean { for (let i = 0; i < text.length; i += 1) if (bytes[at + i] !== text.charCodeAt(i)) return false; return true; }
export function detectFlac(header: Uint8Array): boolean { return ascii(header, 0, "fLaC"); }
const FLAC_FRAME_RATES = [0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000] as const;
function firstFrameHeader(
  bytes: Uint8Array,
  offset: number,
  streamChannels: number,
  streamRate: number,
): { payloadStart: number; blockSize: number } | null {
  if (offset + 6 > bytes.length || bytes[offset] !== 0xff || ((bytes[offset + 1] ?? 0) & 0xfe) !== 0xf8) return null;
  const blockSizeCode = (bytes[offset + 2] ?? 0) >> 4;
  const sampleRateCode = (bytes[offset + 2] ?? 0) & 15;
  const channelAssignment = (bytes[offset + 3] ?? 0) >> 4;
  const sampleSizeCode = ((bytes[offset + 3] ?? 0) >> 1) & 7;
  if (blockSizeCode === 0 || sampleRateCode === 15 || channelAssignment > 10 || ((bytes[offset + 3] ?? 0) & 1) !== 0 || sampleSizeCode === 3) return null;
  const frameChannels = channelAssignment <= 7 ? channelAssignment + 1 : 2;
  if (frameChannels !== streamChannels) return null;
  let cursor = offset + 4;
  if (bytes[cursor] !== 0) return null;
  cursor += 1;
  let blockSize: number;
  if (blockSizeCode === 1) blockSize = 192;
  else if (blockSizeCode <= 5) blockSize = 144 * (1 << blockSizeCode);
  else if (blockSizeCode === 6) {
    if (cursor >= bytes.length) return null;
    blockSize = (bytes[cursor] ?? 0) + 1;
    cursor += 1;
  } else if (blockSizeCode === 7) {
    if (cursor + 2 > bytes.length) return null;
    const stored = ((bytes[cursor] ?? 0) << 8) | (bytes[cursor + 1] ?? 0);
    if (stored === 0xffff) return null;
    blockSize = stored + 1;
    cursor += 2;
  } else blockSize = 1 << blockSizeCode;
  let frameRate: number;
  if (sampleRateCode === 12) {
    if (cursor >= bytes.length || bytes[cursor] === 0) return null;
    frameRate = (bytes[cursor] ?? 0) * 1000;
    cursor += 1;
  } else if (sampleRateCode === 13 || sampleRateCode === 14) {
    if (cursor + 2 > bytes.length) return null;
    const explicitRate = ((bytes[cursor] ?? 0) << 8) | (bytes[cursor + 1] ?? 0);
    if (explicitRate === 0) return null;
    frameRate = sampleRateCode === 13 ? explicitRate : explicitRate * 10;
    cursor += 2;
  } else {
    frameRate = sampleRateCode === 0 ? streamRate : FLAC_FRAME_RATES[sampleRateCode] ?? 0;
  }
  if (frameRate !== streamRate) return null;
  let crc = 0;
  for (let i = offset; i < cursor; i += 1) {
    crc ^= bytes[i] ?? 0;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 0x80) !== 0 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
  }
  return bytes[cursor] === crc ? { payloadStart: cursor + 1, blockSize } : null;
}

export function decodeFlac(bytes: Uint8Array): Result<AudioInfo> {
  if (!detectFlac(bytes)) return audioError(0, "not a native FLAC stream");
  let offset = 4;
  let streamInfo: number | null = null;
  let final = false;
  while (!final) {
    if (offset + 4 > bytes.length) return audioError(offset, "truncated FLAC metadata header");
    const type = (bytes[offset] ?? 0) & 0x7f;
    if (type === 127) return audioError(offset, "FLAC metadata block type 127 is forbidden");
    final = ((bytes[offset] ?? 0) & 0x80) !== 0;
    const size = ((bytes[offset + 1] ?? 0) << 16) | ((bytes[offset + 2] ?? 0) << 8) | (bytes[offset + 3] ?? 0);
    if (offset + 4 + size > bytes.length) return audioError(offset, "truncated FLAC metadata block");
    if (type === 0) {
      if (streamInfo !== null || offset !== 4 || size !== 34) return audioError(offset, "FLAC STREAMINFO must be the first unique 34-byte metadata block");
      streamInfo = offset + 4;
    }
    offset += 4 + size;
  }
  if (streamInfo === null) return audioError(4, "FLAC stream has no STREAMINFO block");
  if (offset === bytes.length) return audioError(offset, "FLAC stream has no audio frame after metadata");
  const at = streamInfo + 10;
  const minBlockSize = ((bytes[streamInfo] ?? 0) << 8) | (bytes[streamInfo + 1] ?? 0);
  const maxBlockSize = ((bytes[streamInfo + 2] ?? 0) << 8) | (bytes[streamInfo + 3] ?? 0);
  if (minBlockSize < 16 || maxBlockSize < 16 || minBlockSize > maxBlockSize) return audioError(streamInfo, "invalid STREAMINFO block-size range");
  const bitsPerSample = ((((bytes[at + 2] ?? 0) & 1) << 4) | (((bytes[at + 3] ?? 0) >> 4) & 0x0f)) + 1;
  if (bitsPerSample < 4) return audioError(at + 2, "invalid STREAMINFO bits per sample");
  const rate = ((bytes[at] ?? 0) << 12) | ((bytes[at + 1] ?? 0) << 4) | ((bytes[at + 2] ?? 0) >> 4);
  const channels = ((bytes[at + 2] ?? 0) >> 1 & 7) + 1;
  const frames = (BigInt((bytes[at + 3] ?? 0) & 0x0f) << 32n) | (BigInt(bytes[at + 4] ?? 0) << 24n) | (BigInt(bytes[at + 5] ?? 0) << 16n) | (BigInt(bytes[at + 6] ?? 0) << 8n) | BigInt(bytes[at + 7] ?? 0);
  if (channels > 2) return audioError(at + 2, `${channels} channels are not supported; compressed audio needs 1 or 2`);
  if (rate < 1 || rate > 192000) return audioError(at, `sample rate ${rate} Hz is outside 1 to 192000`);
  const firstFrame = firstFrameHeader(bytes, offset, channels, rate);
  if (firstFrame === null) return audioError(offset, "invalid FLAC first audio-frame header");
  if (firstFrame.blockSize > maxBlockSize) return audioError(offset, "FLAC first frame exceeds STREAMINFO maximum block size");
  if (firstFrame.payloadStart >= bytes.length) return audioError(bytes.length, "FLAC first audio frame has no payload");
  if (frames > 0n && BigInt(firstFrame.blockSize) > frames) return audioError(offset, "FLAC first frame exceeds STREAMINFO total sample count");
  if (frames > BigInt(firstFrame.blockSize) && firstFrame.blockSize < minBlockSize) return audioError(offset, "FLAC non-final first frame is below STREAMINFO minimum block size");
  if (frames === 0n) return { ok: true, value: { format: AUDIO_FLAC_ID, lengthTicks: null, sampleRateHz: rate, channels, bank: null }, warnings: [] };
  const ticks = (120n * frames + BigInt(rate)) / (2n * BigInt(rate));
  if (ticks > BigInt(Number.MAX_SAFE_INTEGER)) return audioError(offset, "FLAC tick length exceeds the exact integer range");
  return { ok: true, value: { format: AUDIO_FLAC_ID, lengthTicks: Number(ticks > 1n ? ticks : 1n), sampleRateHz: rate, channels, bank: null }, warnings: [] };
}
export const FLAC_DECODER: AssetDecoder<AudioInfo> = { id: AUDIO_FLAC_ID, section: AUDIO_COMPRESSED_SECTION, extensions: ["flac"], detect: detectFlac, decode: (bytes) => decodeFlac(bytes) };
