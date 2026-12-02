import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const COMPRESSED_AUDIO_FIXTURES = [
  { format: "ogg-opus", file: "host-opus.ogg" },
  { format: "ogg-vorbis", file: "host-vorbis.ogg" },
  { format: "mp3", file: "host-mp3.mp3" },
  { format: "flac", file: "host-flac.flac" },
  { format: "wav-pcm24", file: "host-pcm24.wav" },
  { format: "wav-pcm32", file: "host-pcm32.wav" },
  { format: "wav-float32", file: "host-float32.wav" },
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
export const INVALID_AUDIO_BYTES = Buffer.from("not-an-ogg-audio-stream\n", "utf8");

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function addCompressedAudioProofAssets(files, root) {
  const fixtureDir = join(root, "tools", "browser", "fixtures", "host-audio");
  const fixtureRows = COMPRESSED_AUDIO_FIXTURES.map(({ format, file }) => {
    const asset = `Media/${file}`;
    if (files.has(asset)) throw new Error(`compressed-audio proof package already contains ${asset}`);
    const bytes = readFileSync(join(fixtureDir, file));
    files.set(asset, new Uint8Array(bytes));
    // The authored MP3 is one MPEG frame plus metadata; decodeHostAudio passes only its audio span to the host.
    const decoderInput = format === "mp3" ? bytes.subarray(237, 2973) : bytes;
    if (format === "mp3" && bytes.length !== 2973) throw new Error("compressed-audio MP3 fixture no longer has the approved decoder span [237,2973)");
    return {
      format,
      asset,
      sha256: sha256(bytes),
      size: bytes.length,
      decoderInputSha256: sha256(decoderInput),
      decoderInputSize: decoderInput.length,
      expectedLengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
    };
  });

  if (files.has(INVALID_AUDIO_ASSET)) throw new Error(`compressed-audio proof package already contains ${INVALID_AUDIO_ASSET}`);
  files.set(INVALID_AUDIO_ASSET, new Uint8Array(INVALID_AUDIO_BYTES));

  const scriptPath = "Prg/mobile-compressed-audio-proof.prg";
  if (files.has(scriptPath)) throw new Error(`compressed-audio proof package already contains ${scriptPath}`);
  const script = [
    'mobileCompressedAudioGate = ""',
    `while (mobileCompressedAudioGate != "${COMPRESSED_AUDIO_START_KEY}") {`,
    "  mobileCompressedAudioGate = wait()",
    "}",
    'mediaStop("music")',
    ...fixtureRows.flatMap(({ asset }) => [
      `mediaPlay("${asset}", { track: "music", loop: true })`,
      `threadSleep(getThreadId(), ${COMPRESSED_AUDIO_LOOP_SECONDS})`,
      'mediaStop("music")',
      "threadSleep(getThreadId(), 0.1)",
    ]),
    `mediaPlay("${INVALID_AUDIO_ASSET}", { track: "music", loop: true })`,
    "threadSleep(getThreadId(), 0.5)",
    'mediaStop("music")',
    "end()",
    "",
  ].join("\n");
  files.set(scriptPath, new TextEncoder().encode(script));

  return {
    fixtures: fixtureRows,
    invalid: { asset: INVALID_AUDIO_ASSET, sha256: sha256(INVALID_AUDIO_BYTES), size: INVALID_AUDIO_BYTES.length },
    scriptPath,
    sequence: {
      startKey: COMPRESSED_AUDIO_START_KEY,
      perFixtureSeconds: COMPRESSED_AUDIO_LOOP_SECONDS,
      cueStartLatencyMarginSeconds: COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS,
      interFixtureDelaySeconds: 0.1,
      invalidControlSeconds: 0.5,
      fixtureCount: fixtureRows.length,
      expectedLengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
      requiredRepeatCount: COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT,
    },
  };
}
