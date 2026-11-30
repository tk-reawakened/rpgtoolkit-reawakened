import type { AssetDecoder } from "../registry/decoder.ts";
import type { Result } from "../result.ts";
import { AUDIO_COMPRESSED_SECTION, AUDIO_VORBIS_ID, type AudioInfo } from "./model.ts";
import { detectOggCodec, oggAudioInfo } from "./ogg.ts";
export function detectVorbis(header: Uint8Array): boolean { return detectOggCodec(header, "\u0001vorbis"); }
export function decodeVorbis(bytes: Uint8Array): Result<AudioInfo> {
  return oggAudioInfo(bytes, "vorbis", AUDIO_VORBIS_ID);
}
export const VORBIS_DECODER: AssetDecoder<AudioInfo> = {
  id: AUDIO_VORBIS_ID, section: AUDIO_COMPRESSED_SECTION, extensions: ["ogg"], detect: detectVorbis,
  decode: (bytes) => decodeVorbis(bytes),
};
