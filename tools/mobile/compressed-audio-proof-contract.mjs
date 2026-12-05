export const COMPRESSED_AUDIO_FIXTURES = [
  { format: "ogg-opus", file: "host-opus.ogg", sha256: "8669f27a24790fbe96dcc2a8faacd2317476c00e50d58293b632be7a96df939c", size: 6430,
    decoderInputSha256: "8669f27a24790fbe96dcc2a8faacd2317476c00e50d58293b632be7a96df939c", decoderInputSize: 6430 },
  { format: "ogg-vorbis", file: "host-vorbis.ogg", sha256: "9bcf2ab8a70acd2a51738b5c7fd1cb9dfdb01f9aa6f0a1066be3392f5599858e", size: 5132,
    decoderInputSha256: "9bcf2ab8a70acd2a51738b5c7fd1cb9dfdb01f9aa6f0a1066be3392f5599858e", decoderInputSize: 5132 },
  { format: "mp3", file: "host-mp3.mp3", sha256: "1e944e3493e794cf4be0ddc6a3e979692ad147f3687e80dca695ef774d1bb0c9", size: 2973,
    decoderInputSha256: "a69ceb76bd04332eecbcf60fe9e67364b5d391caba0cd34d3ac3e2bf8b0085ff", decoderInputSize: 2736 },
  { format: "flac", file: "host-flac.flac", sha256: "adba46d41387a1485b1270e3ee1edfd430efae39f1524643acc932dba90d1700", size: 12921,
    decoderInputSha256: "adba46d41387a1485b1270e3ee1edfd430efae39f1524643acc932dba90d1700", decoderInputSize: 12921 },
  { format: "wav-pcm24", file: "host-pcm24.wav", sha256: "3041b457df01d3e586a5e0ccaff871c3342c96e8a4a25472a3a16f76eca1367e", size: 144102,
    decoderInputSha256: "3041b457df01d3e586a5e0ccaff871c3342c96e8a4a25472a3a16f76eca1367e", decoderInputSize: 144102 },
  { format: "wav-pcm32", file: "host-pcm32.wav", sha256: "723e3937f7a57e177fbb3ef4bde786dff19465b11c8f13139b1183b6600f7022", size: 192102,
    decoderInputSha256: "723e3937f7a57e177fbb3ef4bde786dff19465b11c8f13139b1183b6600f7022", decoderInputSize: 192102 },
  { format: "wav-float32", file: "host-float32.wav", sha256: "4af53077c462f1fc543026e6d0e4cc21b402cf2d92a4df3b31ba6b5db0619f52", size: 192092,
    decoderInputSha256: "4af53077c462f1fc543026e6d0e4cc21b402cf2d92a4df3b31ba6b5db0619f52", decoderInputSize: 192092 },
];

export const COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS = 30;
export const COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT = 4;
export const COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS = 2;
export const COMPRESSED_AUDIO_LOOP_SECONDS = COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS / 60
  * COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT + COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS;
// The sequence starts only when the harness presses this key after it has snapshotted the SF3 causal capture trace.
// A timer start raced that capture: its `mediaStop("music")` could stop the selected SF3 voice mid-window (#3673).
export const COMPRESSED_AUDIO_START_KEY = "P";
export const INVALID_AUDIO_ASSET = "Media/mobile-invalid-audio.ogg";
export const INVALID_AUDIO_SHA256 = "5a61ada82cfcf4ddad34ce7bf9290b42f45bf955249172e3b30463133a6e12ab";
export const INVALID_AUDIO_SIZE = 24;
