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
}

export const AUDIO_PLAYER_COMMANDS = defineCommands<AudioPlayerCommandContext>([
  {
    id: "audioPlayer.play",
    label: "Play",
    description: "Plays the open sound from the beginning, replacing any sound already playing in this host. Technically, hands the file's own bytes to the host's audio output with the chosen SoundFont for a MIDI file, and reports the position and length from the file's header on the engine's 60 Hz tick; the asset and the game settings are never changed.",
    category: "Run",
    enabled: (player) => player.canPlay,
    run: (player) => player.play(),
  },
  {
    id: "audioPlayer.stop",
    label: "Stop",
    description: "Stops the sound this player started and returns the position to the beginning. It does not change the asset.",
    category: "Run",
    enabled: (player) => player.canStop,
    run: (player) => player.stop(),
  },
  {
    id: "audioPlayer.toggleLoop",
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
