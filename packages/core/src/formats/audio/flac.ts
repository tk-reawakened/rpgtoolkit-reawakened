import type { AssetDecoder } from "../registry/decoder.ts";
import type { Result } from "../result.ts";
import { AUDIO_COMPRESSED_SECTION, AUDIO_FLAC_ID, type AudioInfo, audioError } from "./model.ts";

function ascii(bytes: Uint8Array, at: number, text: string): boolean { for (let i = 0; i < text.length; i += 1) if (bytes[at + i] !== text.charCodeAt(i)) return false; return true; }
export function detectFlac(header: Uint8Array): boolean { return ascii(header, 0, "fLaC"); }
export function decodeFlac(bytes: Uint8Array): Result<AudioInfo> {
  if (!detectFlac(bytes)) return audioError(0, "not a native FLAC stream");
  let offset = 4;
  let streamInfo: number | null = null;
  let final = false;
  while (!final) {
    if (offset + 4 > bytes.length) return audioError(offset, "truncated FLAC metadata header");
    const type = (bytes[offset] ?? 0) & 0x7f;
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
  const rate = ((bytes[at] ?? 0) << 12) | ((bytes[at + 1] ?? 0) << 4) | ((bytes[at + 2] ?? 0) >> 4);
  const channels = ((bytes[at + 2] ?? 0) >> 1 & 7) + 1;
  const frames = (BigInt((bytes[at + 3] ?? 0) & 0x0f) << 32n) | (BigInt(bytes[at + 4] ?? 0) << 24n) | (BigInt(bytes[at + 5] ?? 0) << 16n) | (BigInt(bytes[at + 6] ?? 0) << 8n) | BigInt(bytes[at + 7] ?? 0);
  if (channels > 2) return audioError(at + 2, `${channels} channels are not supported; compressed audio needs 1 or 2`);
  if (rate < 1 || rate > 192000) return audioError(at, `sample rate ${rate} Hz is outside 1 to 192000`);
  if (frames === 0n) return { ok: true, value: { format: AUDIO_FLAC_ID, lengthTicks: null, sampleRateHz: rate, channels, bank: null }, warnings: [] };
  const ticks = (120n * frames + BigInt(rate)) / (2n * BigInt(rate));
  if (ticks > BigInt(Number.MAX_SAFE_INTEGER)) return audioError(offset, "FLAC tick length exceeds the exact integer range");
  return { ok: true, value: { format: AUDIO_FLAC_ID, lengthTicks: Number(ticks > 1n ? ticks : 1n), sampleRateHz: rate, channels, bank: null }, warnings: [] };
}
export const FLAC_DECODER: AssetDecoder<AudioInfo> = { id: AUDIO_FLAC_ID, section: AUDIO_COMPRESSED_SECTION, extensions: ["flac"], detect: detectFlac, decode: (bytes) => decodeFlac(bytes) };
