import type { AudioBankChoice } from "./audio-player.ts";
import { defineCommands, type CommandDefinition } from "./command-definitions.ts";

/**
 * The read-only audio player's commands (T-80, story 14.17; ADR 0038 as amended 2026-12-01).
 *
 * Every action the player offers is declared here once, in `editor-model` where the action needs no DOM. The view binds
 * the set to its current state; its buttons, its shortcuts and any host palette read the same definitions, so no
 * control holds its own copy of an action. A command with nothing to act on is disabled with the reason it cannot run.
 *
 * The player never changes the asset or the game settings: Play, Stop, Loop and the preview bank only affect what this
 * view's own audio output does. Choosing another SoundFont is a preview choice, never a `defaultSoundFont` edit.
 */
export interface AudioPlayerCommandContext {
  /** The asset is decoded and the chosen bank can play it; otherwise why not, in a sentence. */
  readonly canPlay: true | string;
  /** A sound this player started is playing or starting; otherwise why there is nothing to stop. */
  readonly canStop: true | string;
  /** The asset is decoded, so its loop setting can change; otherwise why it cannot. */
  readonly canLoop: true | string;
  readonly play: () => void;
  readonly stop: () => void;
  readonly toggleLoop: () => void;
  /** Choose the bank a MIDI file is previewed with. It changes only this player. */
  readonly selectBank: (key: string) => void;
  readonly close: () => void;
  /** In a SoundFont test, why a test note or a song cannot play now; absent when no bank is open. */
  readonly canTestBank?: true | string;
  /** Play a short note with one instrument of the open bank. */
  readonly testInstrument?: (key: string) => void;
  /** Play one of the project's MIDI songs through the open bank. */
  readonly playSong?: (key: string) => void;
  /** In a SoundFont test, why the open bank cannot become the game's default now; absent when no bank is open. */
  readonly canUseForGame?: true | string;
  /** Make the open bank the owning game's default, as one undoable game-settings edit. */
  readonly useForGame?: () => void;
}

export const AUDIO_PLAYER_COMMANDS = defineCommands<AudioPlayerCommandContext>([
  {
    id: "audioPlayer.play",
    icon: "play",
    label: "Play",
    description: "Plays the open sound from the beginning, replacing any sound already playing in this host. Technically, hands the file's own bytes to the host's audio output with the chosen SoundFont for a MIDI file, or plays the chosen project MIDI song through the open SoundFont while testing a bank, and reports the position and length from the file's header on the engine's 60 Hz tick; the asset and the game settings are never changed.",
    category: "Run",
    enabled: (player) => player.canPlay,
    run: (player) => player.play(),
  },
  {
    id: "audioPlayer.stop",
    icon: "stop",
    label: "Stop",
    description: "Stops the sound this player started and returns the position to the beginning. It does not change the asset.",
    category: "Run",
    enabled: (player) => player.canStop,
    run: (player) => player.stop(),
  },
  {
    id: "audioPlayer.toggleLoop",
    icon: "repeat",
    label: "Loop",
    description: "Turns looping on or off for this preview. A looped sound wraps from its end back to the beginning on the engine's 60 Hz tick; a one-shot sound stops by itself at its own length. The setting belongs to this view only and is never saved.",
    category: "Run",
    enabled: (player) => player.canLoop,
    run: (player) => player.toggleLoop(),
  },
  {
    id: "audioPlayer.close",
    label: "Close Audio Player",
    description: "Closes the read-only player and stops its sound. Nothing was changed, so there is nothing to save or discard.",
    category: "File",
    keys: "Escape",
    run: (player) => player.close(),
  },
]);

/**
 * One command per bank the player offers, in the `soundfont-layers` order it lists them (the game's default, each bank
 * in the project, then the bundled bank). A bank whose bytes are not a SoundFont is listed but disabled with the reason,
 * so the author is told rather than silently given different instruments. Choosing one changes only this preview.
 */
export function audioPlayerBankCommandDefinitions(banks: readonly AudioBankChoice[]): readonly CommandDefinition<AudioPlayerCommandContext>[] {
  return banks.map((bank, index) => ({
    id: `audioPlayer.bank${index}`,
    label: `Play with ${bank.label}`,
    description: `Previews this MIDI file through ${bank.label}. It changes only this player's SoundFont, never the game's default setting or any file.`,
    category: "Run" as const,
    enabled: () => bank.problem === null ? true : bank.problem,
    run: (player: AudioPlayerCommandContext) => player.selectBank(bank.key),
  }));
}

/** One instrument or song a SoundFont test offers, named for its command. */
export interface AudioBankTestEntry {
  /** Stable identity within this player: the instrument's index or the song's project path. */
  readonly key: string;
  readonly label: string;
}

/**
 * One command per instrument the open bank lists, in the bank's own order. Each plays a short middle C with that
 * instrument through the host's audio output, so the author hears the preset before a song uses it. Nothing is written.
 */
export function audioPlayerInstrumentCommandDefinitions(instruments: readonly AudioBankTestEntry[]): readonly CommandDefinition<AudioPlayerCommandContext>[] {
  return instruments.map((instrument, index) => ({
    id: `audioPlayer.instrument${index}`,
    label: `Test ${instrument.label}`,
    description: `Plays a short middle C with ${instrument.label} from the SoundFont open in this player, so the instrument can be heard on its own. Technically, sends a one-note MIDI file that selects this preset's bank and program to the host's audio output with the open bank's bytes; the note lasts 15 engine ticks (a quarter of a second at 120 beats per minute). The bank and the game settings are never changed.`,
    category: "Run" as const,
    enabled: (player) => player.canTestBank ?? "No SoundFont is open to test.",
    run: (player) => player.testInstrument?.(instrument.key),
  }));
}

/**
 * One command per project MIDI song, in file order. Each plays the song through the SoundFont open in this player, which
 * stays selected, so the author can switch songs and hear the same bank; Stop and Loop act on whatever this player
 * started. A song whose programs the bank lacks is still played, and the player says which preset substitutes.
 */
export function audioPlayerSongCommandDefinitions(songs: readonly AudioBankTestEntry[]): readonly CommandDefinition<AudioPlayerCommandContext>[] {
  return songs.map((song, index) => ({
    id: `audioPlayer.song${index}`,
    label: `Play ${song.label}`,
    description: `Plays the project MIDI song ${song.label} through the SoundFont open in this player, replacing any sound this player already started; the SoundFont stays selected for the next song. A preset the bank lacks plays its documented substitute, and the player says which. Nothing is written to the song, the bank or the game settings.`,
    category: "Run" as const,
    enabled: (player) => player.canTestBank ?? "No SoundFont is open to test.",
    run: (player) => player.playSong?.(song.key),
  }));
}

/**
 * The command that makes the open bank the game's default (T-80, story 14.22). It is listed in the palette wherever this
 * player is focused, and the bank view also shows it as a button. The change is an ordinary `defaultSoundFont` edit of
 * the game-settings document, so it is undoable and is written only when that document is saved.
 */
export const AUDIO_GAME_SOUNDFONT_COMMANDS = defineCommands<AudioPlayerCommandContext>([
  {
    id: "audioPlayer.useForGame",
    label: "Use this SoundFont for the Game",
    description: "Makes this SoundFont the game's default, so the game's MIDI plays with its own instruments in the editor and in the game. Technically, records the bank's path inside the owning game's Media folder as the defaultSoundFont setting in the main game file, as one undoable edit of the game-settings document; that file is written only when you save it, and Undo returns the previous default. The bank file itself is never changed. A bank whose bytes are not a RIFF sfbk container is refused, and a bank already set as the default is not written again.",
    category: "Edit",
    enabled: (player) => player.canUseForGame ?? "No SoundFont is open to use.",
    run: (player) => player.useForGame?.(),
  },
]);
