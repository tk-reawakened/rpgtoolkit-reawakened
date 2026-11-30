import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { BinaryReader, loadPackage, readBoard, writeBoard } from "@tk-reawakened/core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const formats = [
  "host-opus.ogg", "host-vorbis.ogg", "host-mp3.mp3", "host-flac.flac",
  "host-pcm24.wav", "host-pcm32.wav", "host-float32.wav",
] as const;

export type HostAudioFormat = typeof formats[number];
export const HOST_AUDIO_FORMATS: readonly HostAudioFormat[] = formats;

/** Build an actual distribution package through make-package, with one host-decode track as board music. */
export function makeHostAudioPackage(format: HostAudioFormat) {
  const name = `host-audio-${format.replaceAll(".", "-")}`;
  const directory = mkdtempSync(join(tmpdir(), `${name}-`));
  const packagePath = join(directory, `${name}.tpk`);
  try {
    const loaded = loadPackage({ kind: "tpk", name: "demo.tpk", bytes: new Uint8Array(readFileSync(join(root, "fixtures/packages/demo.tpk"))) });
    if (!loaded.ok) throw new Error(loaded.error.message);
    const files = loaded.value.files.filter((file) => file.path !== "manifest.json").map(({ path, bytes }) => ({ path, bytes }));
    const boardIndex = files.findIndex((file) => file.path === "Boards/start.brd");
    if (boardIndex < 0) throw new Error("demo package is missing Boards/start.brd");
    const board = readBoard(new BinaryReader(files[boardIndex]!.bytes, "Boards/start.brd"));
    if (!board.ok) throw new Error(board.error.message);
    const updated = writeBoard({ ...board.value, properties: { ...board.value.properties, backgroundMusic: `media/${format}` } });
    if (!updated.ok) throw new Error(updated.error.message);
    files[boardIndex] = { path: "Boards/start.brd", bytes: updated.value };
    files.push({ path: `media/${format}`, bytes: new Uint8Array(readFileSync(join(root, "tools/browser/fixtures/host-audio", format))) });
    for (const file of files) {
      const destination = join(directory, file.path);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, file.bytes);
    }
    execFileSync(process.execPath, [join(root, "tools/make-package/run.mjs"), directory, "--out", packagePath, "--title", name, "--version", "1"], { cwd: root, stdio: "pipe" });
    return {
      name: basename(packagePath),
      packagePath,
      packageBytes: new Uint8Array(readFileSync(packagePath)),
      descriptor: JSON.parse(readFileSync(`${packagePath}.json`, "utf8")) as Record<string, unknown>,
      cleanup: () => rmSync(directory, { recursive: true, force: true }),
    };
  } catch (error) {
    rmSync(directory, { recursive: true, force: true });
    throw error;
  }
}
