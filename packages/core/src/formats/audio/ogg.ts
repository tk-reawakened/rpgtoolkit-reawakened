import { AUDIO_COMPRESSED_SECTION, type AudioInfo } from "./model.ts";
import { err, type Result } from "../result.ts";
import { readVorbisModes } from "./vorbis-setup.ts";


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
const OPUS_SILK_DURATIONS = [480, 960, 1920, 2880] as const;
const OPUS_CELT_DURATIONS = [120, 240, 480, 960] as const;
export type OggPlaybackInfo = {
  readonly info: AudioInfo;
  readonly encodedFrames: number;
  readonly leadingDelayFrames: number;
  readonly trailingPaddingFrames: number;
  readonly retainedInfoFrameSamples: 0;
};
type OpusTagsState = "vendor-length" | "vendor" | "comment-count" | "comment-length" | "comment" | "done";
type VorbisCommentsState = "vendor-length" | "vendor" | "comment-count" | "comment-length" | "comment" | "framing" | "done";

export function detectOggCodec(header: Uint8Array, marker: string): boolean {
  if (!detectOgg(header) || header.length < 32 || marker.length < 4 || ((header[5] ?? 0) & 2) === 0) return false;
  const count = header[26] ?? 0;
  if (27 + count + 4 > header.length || count === 0) return false;
  let length = 0;
  for (let i = 0; i < count; i += 1) {
    const lace = header[27 + i] ?? 0;
    length += lace;
    if (lace < 255) break;
  }
  const payload = 27 + count;
  for (let i = 0; i < 4; i += 1) if (i >= length || header[payload + i] !== marker.charCodeAt(i)) return false;
  return true;
}

/** Reads Ogg page boundaries and compressed-audio headers without decoding samples. */
export function oggAudioInfo(bytes: Uint8Array, codec: "opus" | "vorbis", id: string): Result<AudioInfo> {
  const result = oggPlaybackInfo(bytes, codec, id);
  if (!result.ok) return result;
  return { ok: true, value: result.value.info, warnings: result.warnings };
}

/** The same validated header parse with codec-recorded leading trim for gapless host decoders. */
export function oggPlaybackInfo(bytes: Uint8Array, codec: "opus" | "vorbis", id: string): Result<OggPlaybackInfo> {
  const fail = (offset: number, message: string): Result<OggPlaybackInfo> => err({ offset, section: AUDIO_COMPRESSED_SECTION, message });
  let offset = 0;
  let serial: number | null = null;
  let expectedSequence = 0;
  let lastGranule: bigint | null = null;
  const maxIdentificationLength = codec === "opus" ? 23 : 30;
  const mandatoryHeaders = codec === "opus" ? OPUS_HEADERS : VORBIS_HEADERS;
  let identificationLength = 0;
  let identificationSeen = false;
  let mandatoryHeaderIndex = 0;
  const packetPrefix = new Uint8Array(maxIdentificationLength);
  let packetPrefixLength = 0;
  let packetLength = 0;
  let packetOpen = false;
  let setupStartPage = -1;
  let setupStartSegment = -1;
  let opusTagsPacketOpen = false;
  let opusTagsState: OpusTagsState = "vendor-length";
  let opusTagsFieldBytes = 0;
  let opusTagsFieldValue = 0;
  let opusTagsRemaining = 0;
  let opusTagsCommentsRemaining = 0;
  let vorbisCommentsPacketOpen = false;
  let vorbisCommentsState: VorbisCommentsState = "vendor-length";
  let vorbisCommentsFieldBytes = 0;
  let vorbisCommentsFieldValue = 0;
  let vorbisCommentsRemaining = 0;
  let vorbisCommentsCount = 0;
  let vorbisCommentHasEquals = false;
  let vorbisCommentNameBytes = 0;
  let vorbisUtf8Remaining = 0;
  let vorbisUtf8CodePoint = 0;
  let vorbisUtf8Minimum = 0;
  let vorbisModes: boolean[] | null = null;
  let shortBlockSize = 0;
  let longBlockSize = 0;
  let channelCount: number | null = null;
  let rate: number | null = null;
  let preSkip = 0;
  let firstPage = true;
  let eos = false;
  let continued = false;
  let completedAudioPackets = 0;
  let vorbisPacketsStarted = 0;
  let firstTwoPacketOverlap = 0n;
  let previousBlockSize = 0;
  let samplesThroughAudio = 0n;
  let lastVorbisPacketContribution = 0n;
  let initialPcmPosition: bigint | null = null;
  let previousOpusAudioGranule: bigint | null = null;
  let opusAudioStarted = false;
  let previousVorbisAudioGranule: bigint | null = null;
  let vorbisInitialOrigin: bigint | null = null;
  const resetOpusTags = (): void => {
    opusTagsState = "vendor-length";
    opusTagsFieldBytes = 0;
    opusTagsFieldValue = 0;
    opusTagsRemaining = 0;
    opusTagsCommentsRemaining = 0;
  };
  const consumeOpusTagsSpan = (bytes: Uint8Array, at: number, length: number): void => {
    let cursor = at;
    const end = at + length;
    while (cursor < end && opusTagsState !== "done") {
      if (opusTagsState === "vendor" || opusTagsState === "comment") {
        const skipped = Math.min(end - cursor, opusTagsRemaining);
        cursor += skipped;
        opusTagsRemaining -= skipped;
        if (opusTagsRemaining === 0) {
          if (opusTagsState === "vendor") opusTagsState = "comment-count";
          else {
            opusTagsCommentsRemaining -= 1;
            opusTagsState = opusTagsCommentsRemaining === 0 ? "done" : "comment-length";
          }
        }
        continue;
      }
      const byte = bytes[cursor] ?? 0;
      cursor += 1;
      opusTagsFieldValue |= byte << (opusTagsFieldBytes * 8);
      opusTagsFieldBytes += 1;
      if (opusTagsFieldBytes < 4) continue;
      const value = opusTagsFieldValue >>> 0;
      opusTagsFieldBytes = 0;
      opusTagsFieldValue = 0;
      if (opusTagsState === "vendor-length") {
        opusTagsRemaining = value;
        opusTagsState = value === 0 ? "comment-count" : "vendor";
      } else if (opusTagsState === "comment-count") {
        opusTagsCommentsRemaining = value;
        opusTagsState = value === 0 ? "done" : "comment-length";
      } else {
        opusTagsRemaining = value;
        if (value === 0) {
          opusTagsCommentsRemaining -= 1;
          opusTagsState = opusTagsCommentsRemaining === 0 ? "done" : "comment-length";
        } else opusTagsState = "comment";
      }
    }
  };
  const opusTagsComplete = (): boolean => opusTagsState === "done";
  const resetVorbisComments = (): void => {
    vorbisCommentsState = "vendor-length";
    vorbisCommentsFieldBytes = 0;
    vorbisCommentsFieldValue = 0;
    vorbisCommentsRemaining = 0;
    vorbisCommentsCount = 0;
    vorbisCommentHasEquals = false;
    vorbisCommentNameBytes = 0;
    vorbisUtf8Remaining = 0;
    vorbisUtf8CodePoint = 0;
    vorbisUtf8Minimum = 0;
  };
  const vorbisCommentsComplete = (): boolean => vorbisCommentsState === "done" && vorbisCommentsFieldBytes === 0;
  const acceptVorbisUtf8Byte = (byte: number): boolean => {
    if (vorbisUtf8Remaining === 0) {
      if (byte <= 0x7f) return true;
      if (byte >= 0xc2 && byte <= 0xdf) {
        vorbisUtf8Remaining = 1;
        vorbisUtf8CodePoint = byte & 0x1f;
        vorbisUtf8Minimum = 0x80;
        return true;
      }
      if (byte >= 0xe0 && byte <= 0xef) {
        vorbisUtf8Remaining = 2;
        vorbisUtf8CodePoint = byte & 0x0f;
        vorbisUtf8Minimum = 0x800;
        return true;
      }
      if (byte >= 0xf0 && byte <= 0xf4) {
        vorbisUtf8Remaining = 3;
        vorbisUtf8CodePoint = byte & 0x07;
        vorbisUtf8Minimum = 0x10000;
        return true;
      }
      return false;
    }
    if ((byte & 0xc0) !== 0x80) return false;
    vorbisUtf8CodePoint = (vorbisUtf8CodePoint << 6) | (byte & 0x3f);
    vorbisUtf8Remaining -= 1;
    return vorbisUtf8Remaining !== 0 ||
      (vorbisUtf8CodePoint >= vorbisUtf8Minimum && vorbisUtf8CodePoint <= 0x10ffff &&
        (vorbisUtf8CodePoint < 0xd800 || vorbisUtf8CodePoint > 0xdfff));
  };
  const consumeVorbisCommentsSpan = (span: Uint8Array, at: number, length: number): boolean => {
    const end = at + length;
    for (let cursor = at; cursor < end; cursor += 1) {
      const byte = span[cursor] ?? 0;
      if (vorbisCommentsState === "done") continue;
      if (vorbisCommentsState === "vendor" || vorbisCommentsState === "comment") {
        if (vorbisCommentsState === "comment" && !vorbisCommentHasEquals) {
          if (byte === 0x3d) {
            if (vorbisCommentNameBytes === 0) return false;
            vorbisCommentHasEquals = true;
          } else {
            if (byte < 0x20 || byte > 0x7d) return false;
            vorbisCommentNameBytes += 1;
          }
        } else if (!acceptVorbisUtf8Byte(byte)) return false;
        vorbisCommentsRemaining -= 1;
        if (vorbisCommentsRemaining === 0) {
          if (vorbisUtf8Remaining !== 0 || (vorbisCommentsState === "comment" && !vorbisCommentHasEquals)) return false;
          if (vorbisCommentsState === "vendor") vorbisCommentsState = "comment-count";
          else {
            vorbisCommentsCount -= 1;
            vorbisCommentsState = vorbisCommentsCount === 0 ? "framing" : "comment-length";
          }
        }
        continue;
      }
      if (vorbisCommentsState === "framing") {
        if ((byte & 1) === 0) return false;
        vorbisCommentsState = "done";
        continue;
      }
      vorbisCommentsFieldValue |= byte << (vorbisCommentsFieldBytes * 8);
      vorbisCommentsFieldBytes += 1;
      if (vorbisCommentsFieldBytes < 4) continue;
      const value = vorbisCommentsFieldValue >>> 0;
      vorbisCommentsFieldBytes = 0;
      vorbisCommentsFieldValue = 0;
      if (vorbisCommentsState === "vendor-length") {
        vorbisCommentsRemaining = value;
        vorbisUtf8Remaining = 0;
        vorbisCommentsState = value === 0 ? "comment-count" : "vendor";
      } else if (vorbisCommentsState === "comment-count") {
        vorbisCommentsCount = value;
        vorbisCommentsState = value === 0 ? "framing" : "comment-length";
      } else if (vorbisCommentsState === "comment-length") {
        if (value < 2) return false;
        vorbisCommentsRemaining = value;
        vorbisCommentHasEquals = false;
        vorbisCommentNameBytes = 0;
        vorbisUtf8Remaining = 0;
        vorbisCommentsState = "comment";
      }
    }
    return true;
  };

  while (offset < bytes.length) {
    const vorbisOriginAtPageStart = vorbisInitialOrigin;
    const previousVorbisGranuleAtPageStart = previousVorbisAudioGranule;
    const wasFirstPage = firstPage;
    const headerIndexAtPageStart = mandatoryHeaderIndex;
    if (eos || offset + 27 > bytes.length || !ascii(bytes, offset, "OggS")) return fail(offset, "truncated, trailing, or invalid Ogg page");
    const flags = bytes[offset + 5] ?? 0;
    if (bytes[offset + 4] !== 0 || (flags & 0xf8) !== 0 || ((flags & 1) !== 0) !== continued) return fail(offset + 4, "invalid Ogg version or packet continuation flags");
    const pageSerial = u32le(bytes, offset + 14);
    if (serial === null) serial = pageSerial;
    if (serial !== pageSerial) return fail(offset + 14, "chained or multiplexed Ogg streams are not supported");
    if (u32le(bytes, offset + 18) !== expectedSequence) return fail(offset + 18, "Ogg page sequence numbers are not consecutive");
    expectedSequence = (expectedSequence + 1) >>> 0;
    if (firstPage !== ((flags & 2) !== 0)) return fail(offset + 5, "invalid Ogg beginning-of-stream flag");
    const segmentCount = bytes[offset + 26] ?? 0;
    if (firstPage && (segmentCount !== 1 || (bytes[offset + 27] ?? 255) >= 255)) return fail(offset + 26, "Ogg beginning-of-stream page must contain only its complete identification packet");
    if (continued && segmentCount === 0) return fail(offset + 26, "continued Ogg packet is missing its lacing table");
    const table = offset + 27;
    const data = table + segmentCount;
    if (data > bytes.length) return fail(table, "truncated Ogg lacing table");
    let payloadSize = 0;
    for (let i = 0; i < segmentCount; i += 1) payloadSize += bytes[table + i] ?? 0;
    if (data + payloadSize > bytes.length) return fail(data, "truncated Ogg page payload");
    let cursor = data;
    let pageAudioSamples = 0;
    let pageAudioCompletions = 0;
    let pageStartsThirdVorbisPacket = false;
    let completesSecondVorbisPacket = false;
    for (let i = 0; i < segmentCount; i += 1) {
      const lace = bytes[table + i] ?? 0;
      if (!packetOpen) {
        opusTagsPacketOpen = codec === "opus" && identificationSeen && mandatoryHeaderIndex === 0;
        if (opusTagsPacketOpen) resetOpusTags();
        vorbisCommentsPacketOpen = codec === "vorbis" && identificationSeen && mandatoryHeaderIndex === 0;
        if (vorbisCommentsPacketOpen) resetVorbisComments();
        if (codec === "opus" && identificationSeen && mandatoryHeaderIndex === mandatoryHeaders.length) opusAudioStarted = true;
        packetOpen = true;
        if (codec === "vorbis" && identificationSeen && mandatoryHeaderIndex === mandatoryHeaders.length) {
          vorbisPacketsStarted += 1;
          if (vorbisPacketsStarted === 3) pageStartsThirdVorbisPacket = true;
        }
        if (codec === "vorbis" && identificationSeen && mandatoryHeaderIndex === 1) {
          setupStartPage = offset;
          setupStartSegment = i;
        }
      }
      const packetOffset = packetLength;
      packetLength += lace;
      if (opusTagsPacketOpen) {
        const payloadStart = Math.max(0, 8 - packetOffset);
        if (payloadStart < lace) consumeOpusTagsSpan(bytes, cursor + payloadStart, lace - payloadStart);
      }
      if (vorbisCommentsPacketOpen) {
        const payloadStart = Math.max(0, 7 - packetOffset);
        if (payloadStart < lace && !consumeVorbisCommentsSpan(bytes, cursor + payloadStart, lace - payloadStart)) return fail(cursor + payloadStart, "invalid Vorbis comment packet fields");
      }
      if (!identificationSeen) {
        identificationLength += lace;
        if (identificationLength > maxIdentificationLength) return fail(cursor, "Ogg identification packet exceeds its format header length");
        for (let j = 0; j < lace; j += 1) packetPrefix[packetPrefixLength++] = bytes[cursor + j] ?? 0;
      } else if (mandatoryHeaderIndex < mandatoryHeaders.length) {
        const marker = mandatoryHeaders[mandatoryHeaderIndex] ?? "";
        for (let j = 0; j < lace && packetPrefixLength < marker.length; j += 1) packetPrefix[packetPrefixLength++] = bytes[cursor + j] ?? 0;
      } else {
        for (let j = 0; j < lace && packetPrefixLength < 3; j += 1) packetPrefix[packetPrefixLength++] = bytes[cursor + j] ?? 0;
      }
      if (lace < 255) {
        if (!identificationSeen) {
          if (codec === "opus") {
            if (!ascii(packetPrefix, 0, "OpusHead")) return fail(data, "invalid Opus identification header");
            if (packetPrefix[8] !== 1) return fail(data, "unsupported Opus version");
            channelCount = packetPrefix[9] ?? 0;
            preSkip = u16le(packetPrefix, 10);
            rate = 48000;
            const mapping = packetPrefix[18] ?? 255;
            if (mapping === 0) {
              if (packetPrefixLength !== 19) return fail(data, "invalid Opus family 0 header length");
            } else if (mapping === 1) {
              const coupled = channelCount === 2 ? 1 : 0;
              if ((channelCount !== 1 && channelCount !== 2) || packetPrefixLength !== 21 + channelCount || packetPrefix[19] !== 1 || packetPrefix[20] !== coupled || packetPrefix[21] !== 0 || (channelCount === 2 && packetPrefix[22] !== 1)) return fail(data, "invalid Opus family 1 channel mapping");
            } else return fail(data, "unsupported Opus channel mapping family");
          } else {
            if (packetPrefixLength !== 30 || packetPrefix[0] !== 1 || !ascii(packetPrefix, 1, "vorbis") || u32le(packetPrefix, 7) !== 0 || packetPrefix[29] !== 1) return fail(data, "invalid Vorbis identification header");
            const blockSizes = packetPrefix[28] ?? 0;
            const shortExponent = blockSizes & 15;
            const longExponent = blockSizes >> 4;
            if (shortExponent < 6 || shortExponent > 13 || longExponent < 6 || longExponent > 13 || shortExponent > longExponent) return fail(data, "invalid Vorbis block-size exponents");
            shortBlockSize = 1 << shortExponent;
            longBlockSize = 1 << longExponent;
            channelCount = packetPrefix[11] ?? 0;
            rate = u32le(packetPrefix, 12);
          }
          identificationSeen = true;
          packetPrefixLength = 0;
        } else if (mandatoryHeaderIndex < mandatoryHeaders.length) {
          const marker = mandatoryHeaders[mandatoryHeaderIndex] ?? "";
          if (packetPrefixLength < marker.length || !ascii(packetPrefix, 0, marker)) return fail(cursor, "missing or invalid Ogg codec header packet");
          if (opusTagsPacketOpen && !opusTagsComplete()) return fail(cursor, "invalid or truncated OpusTags packet fields");
          if (vorbisCommentsPacketOpen && !vorbisCommentsComplete()) return fail(cursor, "invalid or truncated Vorbis comment packet fields");
          vorbisCommentsPacketOpen = false;
          mandatoryHeaderIndex += 1;
          if (codec === "opus" && mandatoryHeaderIndex === 1 && i !== segmentCount - 1) return fail(cursor, "OpusTags must finish its page");
          if (codec === "vorbis" && mandatoryHeaderIndex === 2) {
            if (i !== segmentCount - 1) return fail(cursor, "Vorbis setup header must finish its page");
            if (serial === null || setupStartPage < 0) return fail(cursor, "missing Vorbis setup packet position");
            vorbisModes = readVorbisModes(bytes, setupStartPage, setupStartSegment, serial, packetLength, channelCount ?? 0);
            if (vorbisModes === null) return fail(cursor, "invalid Vorbis setup header");
            if (packetLength === 0) return fail(cursor, "empty Vorbis setup header");
          }
          packetPrefixLength = 0;
        } else {
          if (packetLength === 0) return fail(cursor, "empty Ogg audio packet");
          if (codec === "opus") {
            const toc = packetPrefix[0] ?? 0;
            const configuration = toc >> 3;
            const duration = configuration < 12
              ? OPUS_SILK_DURATIONS[configuration & 3] ?? 0
              : configuration < 16
                ? ((configuration & 1) === 0 ? 480 : 960)
                : OPUS_CELT_DURATIONS[configuration & 3] ?? 0;
            const code = toc & 3;
            let frameLengthHeaderBytes = 0;
            let firstFrameLength = 0;
            if (code === 2) {
              if (packetLength < 2) return fail(cursor, "truncated Opus code-2 frame length");
              const firstLengthByte = packetPrefix[1] ?? 0;
              frameLengthHeaderBytes = firstLengthByte < 252 ? 1 : 2;
              if (packetLength < 1 + frameLengthHeaderBytes) return fail(cursor, "truncated Opus code-2 frame length");
              firstFrameLength = firstLengthByte < 252 ? firstLengthByte : firstLengthByte + 4 * (packetPrefix[2] ?? 0);
              const secondFrameLength = packetLength - 1 - frameLengthHeaderBytes - firstFrameLength;
              if (firstFrameLength > 1275 || secondFrameLength < 0 || secondFrameLength > 1275) return fail(cursor, "invalid Opus code-2 frame length");
            }
            const frameCount = code < 2 ? (code === 0 ? 1 : 2) : code === 2 ? 2 : (packetPrefix[1] ?? 0) & 0x3f;
            if (duration === 0 || frameCount < 1 || (code === 3 && packetLength < 2) || duration * frameCount > 5760) return fail(cursor, "invalid Opus audio packet framing");
            pageAudioSamples += duration * frameCount;
            samplesThroughAudio += BigInt(duration * frameCount);
            completedAudioPackets += 1;
          } else {
            if (vorbisModes === null || packetPrefixLength === 0 || ((packetPrefix[0] ?? 0) & 1) !== 0) return fail(cursor, "invalid Vorbis audio packet prefix");
            let modeWidth = 0;
            let modeRemainder = vorbisModes.length - 1;
            while (modeRemainder > 0) { modeWidth += 1; modeRemainder >>>= 1; }
            if (packetPrefixLength * 8 < 1 + modeWidth) return fail(cursor, "truncated Vorbis audio packet prefix");
            let mode = 0;
            for (let bit = 0; bit < modeWidth; bit += 1) mode |= (((packetPrefix[(1 + bit) >> 3] ?? 0) >> ((1 + bit) & 7)) & 1) << bit;
            if (mode >= vorbisModes.length) return fail(cursor, "invalid Vorbis audio mode");
            const longBlock = vorbisModes[mode] ?? false;
            if (packetPrefixLength * 8 < 1 + modeWidth + (longBlock ? 2 : 0)) return fail(cursor, "truncated Vorbis audio packet window flags");
            const blockSize = longBlock ? longBlockSize : shortBlockSize;
            if (completedAudioPackets > 0) {
              const contribution = (previousBlockSize + blockSize) / 4;
              samplesThroughAudio += BigInt(contribution);
              lastVorbisPacketContribution = BigInt(contribution);
              if (completedAudioPackets === 1) firstTwoPacketOverlap = BigInt(contribution);
            }
            previousBlockSize = blockSize;
            completedAudioPackets += 1;
            if (completedAudioPackets === 2) completesSecondVorbisPacket = true;
          }
          pageAudioCompletions += 1;
        }
        packetPrefixLength = 0;
        opusTagsPacketOpen = false;
        packetLength = 0;
        packetOpen = false;
      }
      cursor += lace;
    }
    continued = segmentCount > 0 && (bytes[table + segmentCount - 1] ?? 0) === 255;
    const granule = u64le(bytes, offset + 6);
    const noGranule = granule === 0xffff_ffff_ffff_ffffn;
    if (!noGranule && granule > 0x7fff_ffff_ffff_ffffn) return fail(offset + 6, "invalid negative Ogg granule position");
    eos = (flags & 4) !== 0;
    if (eos && noGranule) return fail(offset + 6, "final Ogg page is missing its granule position");
    if (!noGranule) lastGranule = granule;
    const completedHeaderPackets = mandatoryHeaderIndex - headerIndexAtPageStart;
    if (wasFirstPage && (noGranule || granule !== 0n)) return fail(offset + 6, "Ogg identification page must have granule position zero");
    if (completedHeaderPackets > 0 && (noGranule || granule !== 0n)) return fail(offset + 6, "Ogg header-completion page must have granule position zero");
    if (!wasFirstPage && !eos && completedHeaderPackets === 0 && pageAudioCompletions === 0 && !noGranule) return fail(offset + 6, "Ogg page without a completed packet must have no granule");
    if (pageAudioCompletions > 0 && noGranule) return fail(offset + 6, "Ogg audio page has no granule position");
    if (codec === "vorbis" && pageAudioCompletions > 0) {
      if (previousVorbisAudioGranule !== null && granule < previousVorbisAudioGranule) return fail(offset + 6, "Vorbis audio-page granule moved backwards");
      if (vorbisInitialOrigin !== null && !eos && granule !== vorbisInitialOrigin + samplesThroughAudio) return fail(offset + 6, "Vorbis non-EOS granule does not match the anchored PCM span");
      if (eos && vorbisOriginAtPageStart !== null && granule < vorbisOriginAtPageStart + samplesThroughAudio - lastVorbisPacketContribution) return fail(offset + 6, "Vorbis EOS granule trims beyond the final packet span");
      previousVorbisAudioGranule = granule;
    }
    if (codec === "opus" && opusAudioStarted) {
      if (pageAudioCompletions === 0) {
        if (eos) return fail(offset + 6, "Ogg EOS page has no complete audio packet");
        if (mandatoryHeaderIndex === mandatoryHeaders.length && !noGranule) return fail(offset + 6, "Opus page without a completed audio packet must have no granule");
      } else {
        if (noGranule) return fail(offset + 6, "Opus audio page has no granule position");
        if (initialPcmPosition === null) {
          const position = granule - BigInt(pageAudioSamples);
          if (position < 0n) {
            if (!eos || granule < BigInt(preSkip)) return fail(offset + 6, "Opus first audio page has an invalid initial PCM position");
            initialPcmPosition = 0n;
          } else initialPcmPosition = position;
        } else if (eos) {
          const previous = previousOpusAudioGranule ?? 0n;
          if (granule < previous || granule > previous + BigInt(pageAudioSamples)) return fail(offset + 6, "Opus EOS granule is outside the final page sample span");
        } else if (previousOpusAudioGranule === null || granule !== previousOpusAudioGranule + BigInt(pageAudioSamples)) {
          return fail(offset + 6, "Opus non-EOS granule does not continue the preceding audio page");
        }
        previousOpusAudioGranule = granule;
      }
    }
    if (codec === "vorbis" && completesSecondVorbisPacket && initialPcmPosition === null) {
      let position: bigint = granule - samplesThroughAudio;
      if (eos) {
        if (previousVorbisGranuleAtPageStart !== null) {
          if (previousVorbisGranuleAtPageStart > 0n) position = previousVorbisGranuleAtPageStart;
          else if (position > 0n) return fail(offset + 6, "Vorbis EOS anchor disagrees with the earlier packet-1 granule");
          else position = 0n;
        } else if (position < 0n) position = 0n;
        const origin = position > 0n ? position : 0n;
        const minimumGranule = origin + samplesThroughAudio - lastVorbisPacketContribution;
        if (granule < minimumGranule) return fail(offset + 6, "Vorbis EOS granule trims beyond the final packet span");
      } else if (previousVorbisGranuleAtPageStart !== null) {
        const expectedPreviousGranule = position > 0n ? position : 0n;
        if (previousVorbisGranuleAtPageStart !== expectedPreviousGranule) return fail(offset + 6, "Vorbis packet-1 page granule disagrees with the derived initial PCM origin");
      }
      if (position > 0n && pageStartsThirdVorbisPacket) return fail(offset + 6, "Vorbis nonzero initial position requires packet 3 to start on a fresh page");
      if (position < 0n && !eos && (-position > firstTwoPacketOverlap || pageStartsThirdVorbisPacket)) return fail(offset + 6, "Vorbis leading trim exceeds the overlap of the first two packets or packet 3 starts on the anchor page");
      initialPcmPosition = position > 0n ? position : 0n;
      vorbisInitialOrigin = position;
    }
    if (eos && pageAudioCompletions === 0) return fail(offset + 6, "Ogg EOS page has no complete audio packet");
    firstPage = false;
    offset = data + payloadSize;
  }
  if (offset !== bytes.length || !eos || continued || packetOpen || mandatoryHeaderIndex !== mandatoryHeaders.length || lastGranule === null || channelCount === null || rate === null || completedAudioPackets === 0 || initialPcmPosition === null) return fail(offset, "incomplete Ogg stream or missing final granule position");
  const finalOrigin = codec === "vorbis" ? vorbisInitialOrigin : initialPcmPosition;
  if (finalOrigin === null || lastGranule > finalOrigin + samplesThroughAudio) return fail(bytes.length, "final Ogg granule exceeds the decoded audio sample span");
  if (channelCount < 1 || channelCount > 2) return fail(0, `${channelCount} channels are not supported; compressed audio needs 1 or 2`);
  if (rate < 1 || rate > 192000) return fail(0, `sample rate ${rate} Hz is outside 1 to 192000`);
  const frames = lastGranule - initialPcmPosition - (codec === "opus" ? BigInt(preSkip) : 0n);
  if (frames <= 0n || frames > BigInt(Number.MAX_SAFE_INTEGER)) return fail(bytes.length, "audio sample frame count is outside the supported positive integer range");
  const ticks = (120n * frames + BigInt(rate)) / (2n * BigInt(rate));
  if (ticks > BigInt(Number.MAX_SAFE_INTEGER)) return fail(bytes.length, "audio tick length exceeds the exact integer range");
  const leadingDelay = codec === "opus" ? BigInt(preSkip) : vorbisInitialOrigin !== null && vorbisInitialOrigin < 0n ? -vorbisInitialOrigin : 0n;
  const streamOrigin = codec === "opus" ? initialPcmPosition : vorbisInitialOrigin;
  if (streamOrigin === null) return fail(bytes.length, "audio initial PCM origin is unavailable");
  const trailingPadding = streamOrigin + samplesThroughAudio - lastGranule;
  const encodedFrames = leadingDelay + frames + trailingPadding;
  if (leadingDelay < 0n || trailingPadding < 0n || encodedFrames > BigInt(Number.MAX_SAFE_INTEGER)) return fail(bytes.length, "audio trim metadata exceeds the exact integer range");
  return {
    ok: true,
    value: {
      info: { format: id, lengthTicks: Number(ticks > 1n ? ticks : 1n), sampleRateHz: rate, channels: channelCount, bank: null },
      encodedFrames: Number(encodedFrames),
      leadingDelayFrames: Number(leadingDelay),
      trailingPaddingFrames: Number(trailingPadding),
      retainedInfoFrameSamples: 0,
    },
    warnings: [],
  };
}
