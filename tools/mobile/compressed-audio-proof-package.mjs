import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS,
  COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
  COMPRESSED_AUDIO_FIXTURES,
  COMPRESSED_AUDIO_LOOP_SECONDS,
  COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT,
  COMPRESSED_AUDIO_START_KEY,
  INVALID_AUDIO_ASSET,
  INVALID_AUDIO_SHA256,
  INVALID_AUDIO_SIZE,
} from "./compressed-audio-proof-contract.mjs";
export {
  COMPRESSED_AUDIO_CUE_START_LATENCY_MARGIN_SECONDS,
  COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
  COMPRESSED_AUDIO_FIXTURES,
  COMPRESSED_AUDIO_LOOP_SECONDS,
  COMPRESSED_AUDIO_REQUIRED_REPEAT_COUNT,
  COMPRESSED_AUDIO_START_KEY,
  INVALID_AUDIO_ASSET,
  INVALID_AUDIO_SHA256,
  INVALID_AUDIO_SIZE,
} from "./compressed-audio-proof-contract.mjs";

export const INVALID_AUDIO_BYTES = Buffer.from("not-an-ogg-audio-stream\n", "utf8");
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function addCompressedAudioProofAssets(files, root) {
  const fixtureDir = join(root, "tools", "browser", "fixtures", "host-audio");
  const fixtureRows = COMPRESSED_AUDIO_FIXTURES.map((fixture) => {
    const { format, file } = fixture;
    const asset = `Media/${file}`;
    if (files.has(asset)) throw new Error(`compressed-audio proof package already contains ${asset}`);
    const bytes = readFileSync(join(fixtureDir, file));
    if (bytes.length !== fixture.size || sha256(bytes) !== fixture.sha256) {
      throw new Error(`${format} fixture bytes differ from their approved size/SHA-256 identity`);
    }
    files.set(asset, new Uint8Array(bytes));
    // This fixture contains two MPEG frames; the production decoder passes their demuxed span unchanged.
    const decoderInput = format === "mp3" ? bytes.subarray(237, 2973) : bytes;
    if (decoderInput.length !== fixture.decoderInputSize || sha256(decoderInput) !== fixture.decoderInputSha256) {
      throw new Error(`${format} decoder input differs from its approved size/SHA-256 identity`);
    }
    return {
      format,
      asset,
      sha256: fixture.sha256,
      size: fixture.size,
      decoderInputSha256: fixture.decoderInputSha256,
      decoderInputSize: fixture.decoderInputSize,
      expectedLengthTicks: COMPRESSED_AUDIO_EXPECTED_LENGTH_TICKS,
    };
  });

  if (sha256(INVALID_AUDIO_BYTES) !== INVALID_AUDIO_SHA256 || INVALID_AUDIO_BYTES.length !== INVALID_AUDIO_SIZE) {
    throw new Error("invalid-media control bytes differ from their approved size/SHA-256 identity");
  }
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
    invalid: { asset: INVALID_AUDIO_ASSET, sha256: INVALID_AUDIO_SHA256, size: INVALID_AUDIO_SIZE },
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
