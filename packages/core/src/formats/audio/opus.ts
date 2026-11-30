import type { AssetDecoder } from "../registry/decoder.ts";
import type { Result } from "../result.ts";
import { AUDIO_COMPRESSED_SECTION, AUDIO_OPUS_ID, type AudioInfo } from "./model.ts";
import { detectOggCodec, oggAudioInfo } from "./ogg.ts";

export function detectOpus(header: Uint8Array): boolean { return detectOggCodec(header, "OpusHead"); }
export function decodeOpus(bytes: Uint8Array): Result<AudioInfo> {
  return oggAudioInfo(bytes, "opus", AUDIO_OPUS_ID);
}
export const OPUS_DECODER: AssetDecoder<AudioInfo> = {
  id: AUDIO_OPUS_ID, section: AUDIO_COMPRESSED_SECTION, extensions: ["opus"], detect: detectOpus,
  decode: (bytes) => decodeOpus(bytes),
};
