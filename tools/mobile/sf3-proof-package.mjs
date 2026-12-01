import { createCausalSf3ProofMidi } from "./sf3-proof-midi.mjs";
import { addCompressedAudioProofAssets } from "./compressed-audio-proof-package.mjs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BinaryReader,
  MAIN_AUDIO_BUILTIN_TRACKS,
  deriveGameId,
  derivePackageIdentity,
  loadPackage,
  readBoard,
  readDistributionManifest,
  readMainFile,
  writeBoard,
  writeDistributionPackage,
  writeMainFile,
} from "@tk-reawakened/core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sourcePackagePath = join(root, "fixtures", "packages", "demo.tpk");
const outIndex = process.argv.indexOf("--out");
if (outIndex >= 0 && process.argv[outIndex + 1] === undefined) throw new Error("--out requires a directory");
const outputDirectory = resolve(root, outIndex >= 0 ? process.argv[outIndex + 1] : "artifacts/mobile-sf3-proof");
mkdirSync(outputDirectory, { recursive: true });
const packagePath = join(outputDirectory, "demo.tpk");
const descriptorPath = `${packagePath}.json`;
const loaded = loadPackage({ kind: "tpk", name: "demo.tpk", bytes: new Uint8Array(readFileSync(sourcePackagePath)) });
if (!loaded.ok) throw new Error(`demo package loads: ${loaded.error.message}`);
const parsedManifest = readDistributionManifest(loaded.value);
if (!parsedManifest.ok) throw new Error(`demo manifest parses: ${parsedManifest.error.message}`);
const files = new Map(loaded.value.files
  .filter((file) => file.path !== "manifest.json")
  .map((file) => [file.path, file.bytes]));
const mainPath = parsedManifest.value.main;
const mainBytes = files.get(mainPath);
const boardBytes = files.get("Boards/start.brd");
if (mainBytes === undefined || boardBytes === undefined) throw new Error("demo package contains its main file and start board");
const main = readMainFile(new BinaryReader(mainBytes, mainPath));
if (!main.ok) throw new Error(`demo main file parses: ${main.error.message}`);
const board = readBoard(new BinaryReader(boardBytes, "Boards/start.brd"));
if (!board.ok) throw new Error(`demo start board parses: ${board.error.message}`);

const bankPath = "Media/test-minimal.sf3";
const bankBytes = new Uint8Array(readFileSync(join(root, "packages", "synth", "test", "fixtures", "test-minimal.sf3")));
const midiBytes = createCausalSf3ProofMidi();
const compressedAudio = addCompressedAudioProofAssets(files, root);
const writtenMain = writeMainFile({
  ...main.value,
  audioSettings: {
    tracks: MAIN_AUDIO_BUILTIN_TRACKS.map((name) => ({ name, voiceCount: 8 })),
    voiceCap: 16,
    defaultSoundFont: bankPath,
  },
});
if (!writtenMain.ok) throw new Error(`SF3 audio settings serialize: ${writtenMain.error.message}`);
const writtenBoard = writeBoard({
  ...board.value,
  properties: { ...board.value.properties, backgroundMusic: "test.mid", enterPrg: compressedAudio.scriptPath },
});
if (!writtenBoard.ok) throw new Error(`SF3 test music cue serializes: ${writtenBoard.error.message}`);
files.set(mainPath, writtenMain.value);
files.set("Boards/start.brd", writtenBoard.value);
files.set(bankPath, bankBytes);
files.set("Media/test.mid", midiBytes);
const tree = [...files].map(([path, bytes]) => ({ path, bytes }));
const packed = writeDistributionPackage({
  files: tree,
  manifest: { schema: parsedManifest.value.schema, main: mainPath, index: tree.map((file) => file.path) },
});
if (!packed.ok) throw new Error(`SF3 demo package serializes: ${packed.error.message}`);
const identity = derivePackageIdentity(tree);
const packageSha256 = createHash("sha256").update(packed.value).digest("hex");
const bankSha256 = createHash("sha256").update(bankBytes).digest("hex");
const midiSha256 = createHash("sha256").update(midiBytes).digest("hex");
const gameId = deriveGameId(writtenMain.value, identity);
const descriptor = {
  schema: 1,
  file: "demo.tpk",
  sha256: packageSha256,
  size: packed.value.length,
  gameId,
  title: "Demo SF3 native playback proof",
  version: "1",
};
const evidence = {
  schema: 1,
  package: { file: "demo.tpk", sha256: packageSha256, size: packed.value.length, gameId },
  soundFont: { file: bankPath, sha256: bankSha256, size: bankBytes.length },
  midi: { file: "Media/test.mid", sha256: midiSha256, size: midiBytes.length },
  compressedAudio,
};
writeFileSync(packagePath, packed.value);
writeFileSync(descriptorPath, `${JSON.stringify(descriptor, null, 2)}\n`);
writeFileSync(join(outputDirectory, "proof.json"), `${JSON.stringify(evidence, null, 2)}\n`);
console.log(JSON.stringify(evidence));
