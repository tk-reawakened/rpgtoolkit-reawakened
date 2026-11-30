/**
 * The built-in audio pack: the `AssetDecoder<AudioInfo>` decoders registered
 * through `PluginDefinition.decoders` (docs/spec/engine/audio-media.md#audio-info-seam,
 * #audio-format-policy).
 *
 * The original MIDI and WAV decoders register first; the compressed
 * candidates follow in stable order so they can reuse the existing registry.
 */

import type { PluginDefinition } from "../../script/plugin.ts";
import { FLAC_DECODER } from "./flac.ts";
import { MIDI_DECODER } from "./midi.ts";
import { MP3_DECODER } from "./mp3.ts";
import { OPUS_DECODER } from "./opus.ts";
import { VORBIS_DECODER } from "./vorbis.ts";
import { WAV_DECODER } from "./wav.ts";

/** The plugin id of the built-in audio pack. */
export const AUDIO_PLUGIN_ID = "audio";

/** The built-in audio decoders in header-dispatch tie-break order. */
export const AUDIO_PLUGIN: PluginDefinition = {
  id: AUDIO_PLUGIN_ID,
  version: "1.0.0",
  commands: [],
  decoders: [MIDI_DECODER, WAV_DECODER, OPUS_DECODER, VORBIS_DECODER, MP3_DECODER, FLAC_DECODER],
};
