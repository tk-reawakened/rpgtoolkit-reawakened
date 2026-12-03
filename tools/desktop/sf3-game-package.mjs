import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BinaryReader,
  deriveGameId,
  derivePackageIdentity,
  loadPackage,
  readDistributionManifest,
  readMainFile,
  writeDistributionPackage,
  writeMainFile,
} from "@tk-reawakened/core";

const defaultTracks = ["music", "sfx", "ambience", "voice", "ui"].map((name) => ({ name, voiceCount: 1 }));

/** Build paired real game packages that play the same MIDI through the shipped player's configured-bank path. */
export function createSf3GamePackages(root) {
  const sourcePath = join(root, "fixtures", "packages", "demo.tpk");
  const source = loadPackage({ kind: "tpk", name: "demo.tpk", bytes: new Uint8Array(readFileSync(sourcePath)) });
  if (!source.ok) throw new Error(`could not read desktop demo package: ${source.error.message}`);
  const manifest = readDistributionManifest(source.value);
  if (!manifest.ok) throw new Error(`could not read desktop demo manifest: ${manifest.error.message}`);
  const files = source.value.files.filter((file) => file.path !== "manifest.json").map(({ path, bytes }) => ({ path, bytes }));
  const main = files.find((file) => file.path === manifest.value.main);
  if (main === undefined) throw new Error(`desktop demo package has no main file ${manifest.value.main}`);
  const parsed = readMainFile(new BinaryReader(main.bytes, main.path));
  if (!parsed.ok) throw new Error(`could not read desktop demo main file: ${parsed.error.message}`);
  const midiPath = files.find((file) => file.path.toLowerCase() === "media/vip - title2.mid");
  if (midiPath === undefined) throw new Error("desktop demo package has no startup MIDI asset");
  const midi = new Uint8Array(readFileSync(join(root, "packages", "core", "test", "fixtures", "audio", "files", "midi0-480-default-tempo.mid")));
  const sf3 = new Uint8Array(readFileSync(join(root, "packages", "synth", "test", "fixtures", "test-minimal.sf3")));
  const sf2 = new Uint8Array(readFileSync(join(root, "media", "soundfonts", "TK-16.sf2")));
  const directory = mkdtempSync(join(tmpdir(), "tkr-desktop-sf3-"));
  const banks = [
    { name: "sf3", bytes: sf3 },
    { name: "sf2", bytes: sf2 },
    { name: "missing", bytes: null },
  ];
  try {
    for (const bank of banks) {
      const audioSettings = parsed.value.audioSettings ?? { tracks: defaultTracks, voiceCap: 32, defaultSoundFont: null };
      const rewritten = writeMainFile({
        ...parsed.value,
        audioSettings: { ...audioSettings, defaultSoundFont: "media/game.sf2" },
      });
      if (!rewritten.ok) throw new Error(`could not write desktop demo audio settings: ${rewritten.error.message}`);
      const tree = files.filter((file) => bank.bytes !== null || file.path.toLowerCase() !== "media/game.sf2").map((file) => {
        if (file.path === main.path) return { path: file.path, bytes: rewritten.value };
        if (file.path === midiPath.path) return { path: file.path, bytes: midi };
        return file;
      });
      if (bank.bytes !== null) tree.push({ path: "media/game.sf2", bytes: bank.bytes });
      const packaged = writeDistributionPackage({
        files: tree,
        manifest: { schema: manifest.value.schema, main: manifest.value.main, index: tree.map((file) => file.path) },
      });
      if (!packaged.ok) throw new Error(`could not write ${bank.name.toUpperCase()} desktop game: ${packaged.error.message}`);
      const packagePath = join(directory, `${bank.name}.tpk`);
      writeFileSync(packagePath, packaged.value);
      const descriptor = {
        schema: 1,
        file: `${bank.name}.tpk`,
        sha256: createHash("sha256").update(packaged.value).digest("hex"),
        size: packaged.value.length,
        gameId: deriveGameId(rewritten.value, derivePackageIdentity(tree)),
        title: `Desktop ${bank.name.toUpperCase()} Audio Probe`,
        version: "1",
      };
      writeFileSync(`${packagePath}.json`, `${JSON.stringify(descriptor, null, 2)}\n`);
      bank.path = packagePath;
    }
    return { directory, sf3: banks[0].path, sf2: banks[1].path, missing: banks[2].path };
  } catch (error) {
    return { directory, error };
  }
}
