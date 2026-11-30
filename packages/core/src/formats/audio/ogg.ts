import { AUDIO_COMPRESSED_SECTION, type AudioInfo } from "./model.ts";
import { err, type Result } from "../result.ts";


function ascii(bytes: ArrayLike<number>, at: number, text: string): boolean {
  if (at < 0 || at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i += 1) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}
function u16le(bytes: Uint8Array, at: number): number { return (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8); }
function u32le(bytes: Uint8Array, at: number): number { return ((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8) | ((bytes[at + 2] ?? 0) << 16) | ((bytes[at + 3] ?? 0) << 24)) >>> 0; }
function u64le(bytes: Uint8Array, at: number): bigint { let value = 0n; for (let i = 7; i >= 0; i -= 1) value = (value << 8n) | BigInt(bytes[at + i] ?? 0); return value; }

export function detectOgg(bytes: Uint8Array): boolean { return ascii(bytes, 0, "OggS"); }

const OPUS_HEADERS = ["OpusTags"];
const VORBIS_HEADERS = ["\u0003vorbis", "\u0005vorbis"];

export function detectOggCodec(header: Uint8Array, marker: string): boolean {
  if (!detectOgg(header) || header.length < 28 || ((header[5] ?? 0) & 2) === 0) return false;
  const count = header[26] ?? 0;
  if (27 + count > header.length || count === 0) return false;
  let length = 0;
  for (let i = 0; i < count; i += 1) {
    const lace = header[27 + i] ?? 0;
    length += lace;
    if (lace < 255) break;
  }
  const payload = 27 + count;
  for (let i = 0; i < marker.length; i += 1) if (i >= length || header[payload + i] !== marker.charCodeAt(i)) return false;
  return true;
}

/** Reads Ogg page boundaries and headers without interpreting compressed packets. */
export function oggAudioInfo(bytes: Uint8Array, codec: "opus" | "vorbis", id: string): Result<AudioInfo> {
  const fail = (offset: number, message: string): Result<AudioInfo> => err({ offset, section: AUDIO_COMPRESSED_SECTION, message });
  let offset = 0;
  let serial: number | null = null;
  let lastGranule: bigint | null = null;
  const maxIdentificationLength = codec === "opus" ? 23 : 30;
  const mandatoryHeaders = codec === "opus" ? OPUS_HEADERS : VORBIS_HEADERS;
  let identificationLength = 0;
  let identification: Uint8Array | null = null;
  let mandatoryHeaderIndex = 0;
  let packet: number[] = [];
  let channelCount: number | null = null;
  let rate: number | null = null;
  let preSkip = 0;
  let firstPage = true;
  let eos = false;
  let continued = false;
  while (offset < bytes.length) {
    if (eos || offset + 27 > bytes.length || !ascii(bytes, offset, "OggS")) return fail(offset, "truncated, trailing, or invalid Ogg page");
    const flags = bytes[offset + 5] ?? 0;
    if (bytes[offset + 4] !== 0 || (flags & 0xf8) !== 0 || ((flags & 1) !== 0) !== continued) return fail(offset + 4, "invalid Ogg version or packet continuation flags");
    const pageSerial = u32le(bytes, offset + 14);
    if (serial === null) serial = pageSerial;
    if (serial !== pageSerial) return fail(offset + 14, "chained or multiplexed Ogg streams are not supported");
    if (firstPage !== ((flags & 2) !== 0)) return fail(offset + 5, "invalid Ogg beginning-of-stream flag");
    const segmentCount = bytes[offset + 26] ?? 0;
    if (continued && segmentCount === 0) return fail(offset + 26, "continued Ogg packet is missing its lacing table");
    const table = offset + 27;
    const data = table + segmentCount;
    if (data > bytes.length) return fail(table, "truncated Ogg lacing table");
    let payloadSize = 0;
    for (let i = 0; i < segmentCount; i += 1) payloadSize += bytes[table + i] ?? 0;
    if (data + payloadSize > bytes.length) return fail(data, "truncated Ogg page payload");
    let cursor = data;
    for (let i = 0; i < segmentCount; i += 1) {
      const lace = bytes[table + i] ?? 0;
      if (!identification) {
        identificationLength += lace;
        if (identificationLength > maxIdentificationLength) return fail(cursor, "Ogg identification packet exceeds its format header length");
        for (let j = 0; j < lace; j += 1) packet.push(bytes[cursor + j] ?? 0);
      } else if (mandatoryHeaderIndex < mandatoryHeaders.length) {
        const marker = mandatoryHeaders[mandatoryHeaderIndex] ?? "";
        for (let j = 0; j < lace && packet.length < marker.length; j += 1) packet.push(bytes[cursor + j] ?? 0);
      }
      if (lace < 255) {
        if (!identification) {
          const header = Uint8Array.from(packet);
          if (!ascii(header, 0, "OpusHead") && codec === "opus") return fail(data, "invalid Opus identification header");
          if (codec === "opus") {
            if (header[8] !== 1) return fail(data, "unsupported Opus version");
            channelCount = header[9] ?? 0;
            preSkip = u16le(header, 10);
            rate = 48000;
            const mapping = header[18] ?? 255;
            if (mapping === 0) {
              if (header.length !== 19) return fail(data, "invalid Opus family 0 header length");
            } else if (mapping === 1) {
              const coupled = channelCount === 2 ? 1 : 0;
              if ((channelCount !== 1 && channelCount !== 2) || header.length !== 21 + channelCount || header[19] !== 1 || header[20] !== coupled || header[21] !== 0 || (channelCount === 2 && header[22] !== 1)) return fail(data, "invalid Opus family 1 channel mapping");
            } else {
              return fail(data, "unsupported Opus channel mapping family");
            }
          } else {
            if (header.length !== 30 || header[0] !== 1 || !ascii(header, 1, "vorbis") || u32le(header, 7) !== 0 || header[29] !== 1) return fail(data, "invalid Vorbis identification header");
            channelCount = header[11] ?? 0;
            rate = u32le(header, 12);
          }
          identification = header;
          packet = [];
        } else if (mandatoryHeaderIndex < mandatoryHeaders.length) {
          const marker = mandatoryHeaders[mandatoryHeaderIndex] ?? "";
          if (!ascii(packet, 0, marker)) return fail(cursor, "missing or invalid Ogg codec header packet");
          mandatoryHeaderIndex += 1;
          packet = [];
        }
      }
      cursor += lace;
    }
    continued = segmentCount > 0 && (bytes[table + segmentCount - 1] ?? 0) === 255;
    const granule = u64le(bytes, offset + 6);
    eos = (flags & 4) !== 0;
    if (eos && granule === 0xffff_ffff_ffff_ffffn) return fail(offset + 6, "final Ogg page is missing its granule position");
    if (granule !== 0xffff_ffff_ffff_ffffn) lastGranule = granule;
    firstPage = false;
    offset = data + payloadSize;
  }
  if (offset !== bytes.length || !eos || continued || packet.length > 0 || mandatoryHeaderIndex !== mandatoryHeaders.length || lastGranule === null || channelCount === null || rate === null) return fail(offset, "incomplete Ogg stream or missing final granule position");
  if (channelCount < 1 || channelCount > 2) return fail(0, `${channelCount} channels are not supported; compressed audio needs 1 or 2`);
  if (codec === "opus" && channelCount > 2) return fail(9, "multistream Opus is not supported");
  if (rate < 1 || rate > 192000) return fail(0, `sample rate ${rate} Hz is outside 1 to 192000`);
  const frames = lastGranule - BigInt(preSkip);
  if (frames <= 0n || frames > BigInt(Number.MAX_SAFE_INTEGER)) return fail(bytes.length, "audio sample frame count is outside the supported positive integer range");
  const ticks = (120n * frames + BigInt(rate)) / (2n * BigInt(rate));
  if (ticks > BigInt(Number.MAX_SAFE_INTEGER)) return fail(bytes.length, "audio tick length exceeds the exact integer range");
  return { ok: true, value: { format: id, lengthTicks: Number(ticks > 1n ? ticks : 1n), sampleRateHz: rate, channels: channelCount, bank: null }, warnings: [] };
}
