import {
  audioContentOf,
  audioPlayerAssetOf,
  audioPlayerAuthorBankNote,
  audioPlayerBankChoices,
  audioPlayerBankCommandDefinitions,
  audioPlayerBankOf,
  audioPlayerDefaultBankKey,
  audioPlayerDetailOf,
  audioPlayerEnded,
  audioPlayerName,
  audioPlayerPositionText,
  audioPlayerPositionTicks,
  AUDIO_PLAYER_COMMANDS,
  defineCommands,
  type AudioBankChoice,
  type AudioPlayerAsset,
  type AudioPlayerBanksInput,
} from "@tk-reawakened/editor-model";
import type { AudioOutputService } from "@tk-reawakened/platform-services";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

/** The bytes of the file the player shows, or the host's reason it could not be read. */
export type AudioPlayerReadResult =
  | { readonly ok: true; readonly value: Uint8Array }
  | { readonly ok: false; readonly error: { readonly message: string } };

/** What the read-only audio player shows: the file's own decode and this view's playback, never an edit. */
export interface AudioPlayerViewProps {
  /** The project-relative path of the audio file. */
  readonly path: string;
  /** Read the file's bytes. The player never writes; this is the only access it needs to the asset. */
  readonly readBytes: (path: string) => Promise<AudioPlayerReadResult>;
  /**
   * The banks this game offers for a MIDI preview, read by the host. Absent leaves only the bundled bank. Choosing one
   * changes only this view; the game's `defaultSoundFont` is never written.
   */
  readonly loadBanks?: () => Promise<AudioPlayerBanksInput>;
  /** The host's audio output. A host without one opens the player and explains why nothing plays. */
  readonly audioOutput: AudioOutputService | null;
  /** Close the player. Nothing was changed, so nothing is saved or discarded. */
  readonly onClose: () => void;
  /** The clock playback reads, in milliseconds. Tests inject one; a host leaves it out to use the page clock. */
  readonly now?: () => number;
}

type Load =
  | { readonly phase: "loading" }
  | { readonly phase: "ready"; readonly bytes: Uint8Array; readonly asset: AudioPlayerAsset }
  | { readonly phase: "failed"; readonly message: string };

const pageNow = (): number => (typeof performance === "undefined" ? 0 : performance.now());

/** One animation frame, or 0 where the host has none: the position then stays where the last frame left it. */
const scheduleFrame = (callback: () => void): number =>
  typeof requestAnimationFrame === "function" ? requestAnimationFrame(callback) : 0;

function cancelFrame(handle: number): void {
  if (handle !== 0 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(handle);
}

/** The bundled bank is always offered, so a view has a usable selection before the project's banks are read. */
const BUNDLED_ONLY = audioPlayerBankChoices({ author: null, project: [] });

/**
 * The read-only audio player (T-80, story 14.17; ADR 0038 as amended): a WAV or MIDI file plays, stops and loops with
 * the position and length read from its own header, in seconds and in the engine's 60 Hz ticks. A MIDI file can be
 * previewed against the game's default SoundFont, any bank in the project, or the bundled bank, in the
 * `soundfont-layers` order; choosing one changes only this view. The asset and the game settings are never written.
 *
 * The view is a command scope: every button and the Escape binding run a declared command, so the actions are reachable
 * the same way in every host and no control holds its own copy.
 */
export function AudioPlayerView({ path, readBytes, loadBanks, audioOutput, onClose, now = pageNow }: AudioPlayerViewProps) {
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [banks, setBanks] = useState<readonly AudioBankChoice[]>(BUNDLED_ONLY);
  const [bankKey, setBankKey] = useState(() => audioPlayerDefaultBankKey(BUNDLED_ONLY));
  const [loop, setLoop] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [positionTicks, setPositionTicks] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const made = useRef(0);
  /** A stop or a newer play invalidates an earlier play still starting, so it cannot start after the stop. */
  const playToken = useRef(0);
  const startedAt = useRef(0);
  /** Whether the sound now playing was started by this view, so closing or stopping leaves another view's sound alone. */
  const owned = useRef(false);
  const readRef = useRef(readBytes);
  readRef.current = readBytes;
  const banksLoaderRef = useRef(loadBanks);
  banksLoaderRef.current = loadBanks;
  const nowRef = useRef(now);
  nowRef.current = now;
  const outputRef = useRef(audioOutput);
  outputRef.current = audioOutput;
  const loadRef = useRef(load);
  loadRef.current = load;
  const banksRef = useRef(banks);
  banksRef.current = banks;
  const bankKeyRef = useRef(bankKey);
  bankKeyRef.current = bankKey;
  const loopRef = useRef(loop);
  loopRef.current = loop;
  const playingRef = useRef(false);
  playingRef.current = playing;

  useEffect(() => {
    const mine = ++made.current;
    playToken.current += 1;
    playingRef.current = false;
    owned.current = false;
    setPlaying(false);
    setPositionTicks(0);
    setNote(null);
    setLoop(false);
    loopRef.current = false;
    setLoad({ phase: "loading" });
    setBanks(BUNDLED_ONLY);
    setBankKey(audioPlayerDefaultBankKey(BUNDLED_ONLY));
    void readRef.current(path).then((result) => {
      if (mine !== made.current) return;
      if (!result.ok) {
        setLoad({ phase: "failed", message: `"${audioPlayerName(path)}" could not be read: ${result.error.message}` });
        return;
      }
      const format = audioContentOf(result.value);
      if (format === null) {
        setLoad({ phase: "failed", message: `"${audioPlayerName(path)}" is not a WAV or MIDI file: its first bytes are neither a WAV nor a MIDI header.` });
        return;
      }
      const decoded = audioPlayerAssetOf(format, result.value);
      if (!decoded.ok) {
        setLoad({ phase: "failed", message: `"${audioPlayerName(path)}" cannot be played: ${decoded.message}` });
        return;
      }
      setLoad({ phase: "ready", bytes: result.value, asset: decoded.value });
      const loader = banksLoaderRef.current;
      if (format !== "midi" || loader === undefined) return;
      void loader().then((input) => {
        if (mine !== made.current) return;
        const choices = audioPlayerBankChoices(input);
        setBanks(choices);
        setBankKey(audioPlayerDefaultBankKey(choices));
      }).catch(() => {
        if (mine === made.current) setNote("The project's SoundFonts could not be listed, so the bundled bank plays instead.");
      });
    });
  }, [path]);

  const ready = load.phase === "ready";
  const format = ready ? load.asset.format : null;
  const lengthTicks = ready ? load.asset.lengthTicks : null;

  // Position advances on the host's clock, so what it shows is the same for a given elapsed time on every host.
  useEffect(() => {
    if (!playing) return undefined;
    let handle = 0;
    let stopped = false;
    const advance = (): void => {
      if (stopped || !playingRef.current) return;
      const ticks = audioPlayerPositionTicks(nowRef.current() - startedAt.current, lengthTicks, loopRef.current);
      setPositionTicks(ticks);
      if (audioPlayerEnded(ticks, lengthTicks, loopRef.current)) {
        playingRef.current = false;
        owned.current = false;
        setPlaying(false);
        void outputRef.current?.stop();
        return;
      }
      handle = scheduleFrame(advance);
    };
    handle = scheduleFrame(advance);
    return () => {
      stopped = true;
      cancelFrame(handle);
    };
  }, [playing, lengthTicks]);

  // A player tab that goes away, or a project that closes, must not leave its sound running.
  useEffect(() => () => {
    playToken.current += 1;
    playingRef.current = false;
    if (owned.current) {
      owned.current = false;
      void outputRef.current?.stop();
    }
  }, []);

  const start = (): void => {
    const current = loadRef.current;
    if (current.phase !== "ready") return;
    const output = outputRef.current;
    if (output === null) {
      setNote("This host has no audio output, so the sound cannot play.");
      return;
    }
    const bank = audioPlayerBankOf(banksRef.current, bankKeyRef.current);
    if (bank.problem !== null) {
      setNote(bank.problem);
      return;
    }
    const token = ++playToken.current;
    startedAt.current = nowRef.current();
    playingRef.current = true;
    owned.current = true;
    setPlaying(true);
    setPositionTicks(0);
    setNote(null);
    void output.play(current.bytes, current.asset.format, { loop: loopRef.current, soundFont: bank.bytes }).then((result) => {
      // A stop, a newer play or a closed view invalidates this one; a sound the host still started is stopped again.
      if (token !== playToken.current) {
        if (result.ok) void output.stop();
        return;
      }
      if (!result.ok) {
        playingRef.current = false;
        owned.current = false;
        setPlaying(false);
        setNote(result.error.message);
      }
    });
  };

  const stop = (): void => {
    playToken.current += 1;
    const wasMine = owned.current;
    playingRef.current = false;
    owned.current = false;
    setPlaying(false);
    setPositionTicks(0);
    setNote(null);
    if (wasMine) void outputRef.current?.stop();
  };

  const toggleLoop = (): void => {
    const next = !loopRef.current;
    loopRef.current = next;
    setLoop(next);
    // A loop set at the start cannot change mid-sound in the host, so a playing sound restarts with the new setting.
    if (playingRef.current) start();
  };

  const selectBank = (key: string): void => {
    bankKeyRef.current = key;
    setBankKey(key);
    if (playingRef.current) start();
  };

  const selectedBank = audioPlayerBankOf(banks, bankKey);
  const canPlay: true | string = !ready
    ? "The file is still being read, or it cannot be played."
    : audioOutput === null
      ? "This host has no audio output."
      : selectedBank.problem ?? true;
  const canStop: true | string = playing ? true : "No sound from this player is playing.";
  const canLoop: true | string = ready ? true : "The file is still being read, or it cannot be played.";

  const commandSet = useMemo(
    () => defineCommands([
      ...AUDIO_PLAYER_COMMANDS.definitions,
      ...audioPlayerBankCommandDefinitions(format === "midi" ? banks : []),
    ]),
    [format, banks],
  );
  const commands = useEditorCommands(commandSet, {
    canPlay,
    canStop,
    canLoop,
    play: start,
    stop,
    toggleLoop,
    selectBank,
    close: onClose,
  });

  const name = audioPlayerName(path);
  const authorNote = format === "midi" ? audioPlayerAuthorBankNote(banks) : null;

  return (
    <CommandScope as="section" class="tkr-audio-player" aria-label={`${name} (read-only audio)`} commands={commands}>
      <header class="tkr-audio-player-header">
        <h2 class="tkr-audio-player-name">{name}</h2>
        <CommandButton command="audioPlayer.close" class="tkr-audio-player-close">Close</CommandButton>
      </header>
      {load.phase === "loading" ? <p class="tkr-audio-player-state" role="status">Reading {name}…</p> : null}
      {load.phase === "failed" ? <p class="tkr-audio-player-failure" role="alert">{load.message}</p> : null}
      {load.phase === "ready" ? (
        <div class="tkr-audio-player-body">
          <p class="tkr-audio-player-detail">{audioPlayerDetailOf(load.asset)}</p>
          <div class="tkr-audio-player-toolbar" role="toolbar" aria-label="Playback">
            <CommandButton command="audioPlayer.play" class="tkr-audio-player-play">Play</CommandButton>
            <CommandButton command="audioPlayer.stop" class="tkr-audio-player-stop">Stop</CommandButton>
            <CommandButton command="audioPlayer.toggleLoop" class="tkr-audio-player-loop" aria-pressed={loop}>Loop</CommandButton>
          </div>
          <p class="tkr-audio-player-position" role="status">
            {audioPlayerPositionText(positionTicks, load.asset.lengthTicks)}
          </p>
          {format === "midi" ? (
            <div class="tkr-audio-player-banks">
              <p id="tkr-audio-player-banks-label" class="tkr-audio-player-banks-label">SoundFont for this preview</p>
              <div role="radiogroup" aria-labelledby="tkr-audio-player-banks-label" class="tkr-audio-player-bank-options">
                {banks.map((choice, index) => (
                  <CommandButton
                    key={choice.key}
                    command={`audioPlayer.bank${index}`}
                    class={choice.key === bankKey ? "tkr-audio-player-bank tkr-audio-player-bank-current" : "tkr-audio-player-bank"}
                    role="radio"
                    aria-checked={choice.key === bankKey}
                    data-bank={choice.key}
                  >
                    {choice.label}
                  </CommandButton>
                ))}
              </div>
            </div>
          ) : null}
          {authorNote === null ? null : <p class="tkr-audio-player-note" role="note">{authorNote}</p>}
          {note === null ? null : <p class="tkr-audio-player-message" role="alert">{note}</p>}
        </div>
      ) : null}
    </CommandScope>
  );
}
