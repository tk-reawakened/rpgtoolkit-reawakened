import {
  audioBankProblemOf,
  isSoundBank,
  referencePath,
  reservedFolder,
  type AudioBankCandidate,
  type AudioPlayerBanksInput,
  type ProjectLayout,
} from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import { readProjectMainSettings } from "./board-audition.ts";

/** The host facts a bank preview is read from: one project, its owning game layout, and that game's main file. */
export interface AudioBankSource {
  readonly fs: Pick<FileSystemService, "readProject" | "list"> & Partial<Pick<FileSystemService, "readPrefix">>;
  readonly projectId: string;
  readonly layout: ProjectLayout;
  /** The owning game's main file, or `null` for a loose asset with no owning Main. */
  readonly main: string | null;
}

/** The conventional bank extensions. Bytes still decide whether a file is a bank; this only finds candidates cheaply. */
const BANK_EXTENSIONS = new Set([".sf2", ".sf3"]);

/** The first twelve bytes a SoundFont container needs; `isSoundBank` reads no more than this. */
const BANK_HEADER_BYTES = 12;

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot <= 0 ? "" : name.slice(dot).toLowerCase();
}

function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut < 0 ? path : path.slice(cut + 1);
}

/** The game's configured default bank, read and judged like any other bank, or `null` when the game sets none. */
async function authorCandidate(source: AudioBankSource): Promise<AudioBankCandidate | null> {
  if (source.main === null) return null;
  const settings = await readProjectMainSettings(source.fs, source.projectId, source.main);
  // A main file that cannot be read or parsed leaves the player on the bundled bank; the player's own note says so.
  if (!settings.ok) return null;
  const reference = settings.value.defaultSoundFont;
  if (reference === null) return null;
  const path = referencePath(source.layout, "media", reference);
  const bytes = await source.fs.readProject(source.projectId, path);
  if (!bytes.ok) {
    return {
      path,
      bytes: null,
      problem: audioBankProblemOf(path, null, `The game's default SoundFont "${baseName(reference)}" could not be read from the project.`),
    };
  }
  return { path, bytes: bytes.value, problem: audioBankProblemOf(path, bytes.value, null) };
}

/**
 * Every bank in the game's Media folder and its sub-folders, judged by content. A file named `.sf2` or `.sf3` is a
 * candidate even when its bytes are not a bank, so an invalid bank file is reported instead of silently disappearing; a
 * bank under another name is found by its `sfbk` header when the host can read a short prefix.
 */
async function projectCandidates(source: AudioBankSource): Promise<readonly AudioBankCandidate[]> {
  const root = reservedFolder(source.layout, "media");
  const found: AudioBankCandidate[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const folder = pending.pop()!;
    const listed = await source.fs.list(folder);
    // A project with no Media folder yet is an empty list, not a failure; the bundled bank is still offered.
    if (!listed.ok) continue;
    for (const entry of listed.value) {
      const path = `${folder}/${entry.name}`;
      if (entry.kind === "directory") {
        pending.push(path);
        continue;
      }
      if (entry.kind !== "file") continue;
      const named = BANK_EXTENSIONS.has(extensionOf(entry.name));
      let contentIsBank = false;
      if (source.fs.readPrefix !== undefined) {
        const prefix = await source.fs.readPrefix(path, BANK_HEADER_BYTES);
        contentIsBank = prefix.ok && isSoundBank(prefix.value);
      }
      if (!named && !contentIsBank) continue;
      const full = await source.fs.readProject(source.projectId, path);
      if (!full.ok) {
        found.push({ path, bytes: null, problem: audioBankProblemOf(path, null, `"${baseName(path)}" could not be read from the project.`) });
        continue;
      }
      found.push({ path, bytes: full.value, problem: audioBankProblemOf(path, full.value, null) });
    }
  }
  found.sort((a, b) => {
    const x = a.path.toLowerCase();
    const y = b.path.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return found;
}

/**
 * The banks a player offers for one game, in the `soundfont-layers` order the game resolves them: the game's default
 * (author) bank, each bank in the project, then the bundled bank the model adds. Reading the project never changes it.
 */
export async function loadAudioPlayerBanks(source: AudioBankSource): Promise<AudioPlayerBanksInput> {
  const [author, project] = await Promise.all([authorCandidate(source), projectCandidates(source)]);
  return { author, project };
}

/**
 * The bytes of the game's configured SoundFont when it is usable, for the asset picker's inline preview. It plays the
 * same bank the game would; a missing or invalid author bank gives `null`, so the host's bundled bank plays instead.
 */
export async function readAuthorSoundFont(source: AudioBankSource): Promise<Uint8Array | null> {
  const author = await authorCandidate(source);
  return author !== null && author.problem === null ? author.bytes : null;
}

/**
 * The project path the game's `defaultSoundFont` names, or `null` when the game sets none or the main file cannot be
 * read. The bank view compares this with the bank it has open, so an already-default bank is not written again.
 */
export async function readGameSoundFontPath(source: AudioBankSource): Promise<string | null> {
  if (source.main === null) return null;
  const settings = await readProjectMainSettings(source.fs, source.projectId, source.main);
  if (!settings.ok || settings.value.defaultSoundFont === null || settings.value.defaultSoundFont === "") return null;
  return referencePath(source.layout, "media", settings.value.defaultSoundFont);
}

/** One project MIDI song a SoundFont test can play through the opened bank. */
export interface AudioMidiSong {
  /** The project-relative path, which is also the command's stable key. */
  readonly path: string;
  /** The file's own name, for the song's command and its row. */
  readonly label: string;
}

/**
 * Every MIDI song in the game's Media folder and its sub-folders, in path order. The bytes decide playback when a song is
 * chosen; this only lists the extensions the player opens, so a `.mid` that holds other bytes is listed and then
 * reported rather than silently missing. Reading the folder never changes it.
 */
export async function listAudioPlayerMidiSongs(source: AudioBankSource): Promise<readonly AudioMidiSong[]> {
  const root = reservedFolder(source.layout, "media");
  const songs: AudioMidiSong[] = [];
  const pending = [root];
  while (pending.length > 0) {
    const folder = pending.pop()!;
    const listed = await source.fs.list(folder);
    // A game with no Media folder yet has no songs, not a failure; the player says there is nothing to test with.
    if (!listed.ok) continue;
    for (const entry of listed.value) {
      const path = `${folder}/${entry.name}`;
      if (entry.kind === "directory") pending.push(path);
      else if (entry.kind === "file") {
        const extension = extensionOf(entry.name);
        if (extension === ".mid" || extension === ".midi") songs.push({ path, label: entry.name });
      }
    }
  }
  songs.sort((a, b) => {
    const x = a.path.toLowerCase();
    const y = b.path.toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  });
  return songs;
}
