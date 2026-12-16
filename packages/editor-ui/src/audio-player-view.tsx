import { foldPath } from "@tk-reawakened/core";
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
  audioPlayerInstrumentCommandDefinitions,
  audioPlayerLoopNote,
  audioPlayerName,
  audioPlayerPatchGapText,
  audioPlayerPositionText,
  audioPlayerPositionTicks,
  audioPlayerSongCommandDefinitions,
  audioPlayerTestNoteMidi,
  AUDIO_GAME_SOUNDFONT_COMMANDS,
  AUDIO_PLAYER_COMMANDS,
  defineCommands,
  isSoundBank,
  isSoundBankAssetPath,
  type AudioBankChoice,
  type AudioBankTestEntry,
  type AudioPatchGap,
  type AudioPlayerAsset,
  type AudioPlayerBanksInput,
  type GameSoundFontOutcome,
} from "@tk-reawakened/editor-model";
import type { AudioOutputService, PlatformResult } from "@tk-reawakened/platform-services";
import { bankPresets, missingPatches, type BankPreset } from "@tk-reawakened/synth/patch";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { DocumentHeader, documentFolders } from "./document-header.tsx";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import type { AudioMidiSong } from "./audio-player-banks.ts";

/** The bytes of the file the player shows, or the host's reason it could not be read. */
export type AudioPlayerReadResult =
  | { readonly ok: true; readonly value: Uint8Array }
  | { readonly ok: false; readonly error: { readonly message: string } };

/** What the read-only audio player shows: the file's own decode and this view's playback, never an edit. */
export interface AudioPlayerViewProps {
  /** The project-relative path of the audio file or SoundFont bank. */
  readonly path: string;
  /** Read the file's bytes. The player never writes; this is the only access it needs to the asset. */
  readonly readBytes: (path: string) => Promise<AudioPlayerReadResult>;
  /**
   * The banks this game offers for a MIDI preview, read by the host. Absent leaves only the bundled bank. Choosing one
   * changes only this view; the game's `defaultSoundFont` is never written.
   */
  readonly loadBanks?: () => Promise<AudioPlayerBanksInput>;
  /**
   * The project's MIDI songs, read by the host, so a SoundFont opened here can be tested against them. Absent leaves the
   * bank's instruments and test notes but no songs to play through it.
   */
  readonly listMidiSongs?: () => Promise<readonly AudioMidiSong[]>;
  /**
   * The project path the owning game's `defaultSoundFont` currently names, or `null` when it sets none. A bank that is
   * already this path is not written again.
   */
  readonly gameDefaultBank?: string | null;
  /**
   * Make the open bank the owning game's default through the game-settings document. Absent where the host cannot reach
   * that document: the command is then disabled with the reason. It never writes the bank file.
   */
  readonly useAsGameSoundFont?: (path: string) => Promise<GameSoundFontOutcome>;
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
  | { readonly phase: "bank"; readonly bytes: Uint8Array; readonly instruments: readonly BankPreset[] }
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

/** An instrument's own name, or its bank and program when the SoundFont names it nothing. */
function instrumentLabel(preset: { readonly name: string; readonly bank: number; readonly program: number }): string {
  const name = preset.name.trim();
  return name === "" ? `bank ${preset.bank}, program ${preset.program}` : name;
}

/**
 * The read-only audio player (T-80, stories 14.17, 14.21 and 14.16; ADR 0038 as amended): a WAV, MIDI, Ogg Opus, Ogg
 * Vorbis, MP3 or FLAC file plays, stops and loops with the position and length read from its own header, in seconds and
 * in the engine's 60 Hz ticks. A MIDI file can be previewed against the game's default SoundFont, any bank in the
 * project, or the bundled bank, in the `soundfont-layers` order; choosing one changes only this view.
 *
 * Opening a SoundFont bank instead tests the bank: it lists the bank's own instruments, plays a short test note for any
 * of them, and plays any of the project's MIDI songs through it, switching songs without losing the bank. A song the
 * bank lacks a preset for still plays its documented substitute, and the player names the gap. The asset and the game
 * settings are never written.
 *
 * The view is a command scope: every button and the Escape binding run a declared command, so the actions are reachable
 * the same way in every host and no control holds its own copy.
 */
export function AudioPlayerView({ path, readBytes, loadBanks, listMidiSongs, gameDefaultBank, useAsGameSoundFont, audioOutput, onClose, now = pageNow }: AudioPlayerViewProps) {
  const [load, setLoad] = useState<Load>({ phase: "loading" });
  const [defaultBank, setDefaultBank] = useState<string | null>(gameDefaultBank ?? null);
  const [banks, setBanks] = useState<readonly AudioBankChoice[]>(BUNDLED_ONLY);
  const [bankKey, setBankKey] = useState(() => audioPlayerDefaultBankKey(BUNDLED_ONLY));
  const [songs, setSongs] = useState<readonly AudioMidiSong[]>([]);
  const [songPath, setSongPath] = useState<string | null>(null);
  const [songLengthTicks, setSongLengthTicks] = useState<number | null>(null);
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
  const songsLoaderRef = useRef(listMidiSongs);
  songsLoaderRef.current = listMidiSongs;
  const gameDefaultBankRef = useRef(gameDefaultBank);
  gameDefaultBankRef.current = gameDefaultBank;
  const useForGameRef = useRef(useAsGameSoundFont);
  useForGameRef.current = useAsGameSoundFont;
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
  const songsRef = useRef(songs);
  songsRef.current = songs;
  const songPathRef = useRef(songPath);
  songPathRef.current = songPath;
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
    setSongs([]);
    setSongPath(null);
    songPathRef.current = null;
    setSongLengthTicks(null);
    setDefaultBank(gameDefaultBankRef.current ?? null);
    void readRef.current(path).then((result) => {
      if (mine !== made.current) return;
      if (!result.ok) {
        setLoad({ phase: "failed", message: `"${audioPlayerName(path)}" could not be read: ${result.error.message}` });
        return;
      }
      // The bytes decide: a `sfbk` container is a SoundFont whatever it is named, and a valid one is tested, not played.
      if (isSoundBank(result.value)) {
        setLoad({ phase: "bank", bytes: result.value, instruments: bankPresets(result.value) });
        const songsLoader = songsLoaderRef.current;
        if (songsLoader === undefined) return;
        void songsLoader().then((list) => {
          if (mine !== made.current) return;
          setSongs(list);
          if (list.length > 0) {
            songPathRef.current = list[0]!.path;
            setSongPath(list[0]!.path);
          }
        }).catch(() => {
          if (mine === made.current) setNote("The project's MIDI songs could not be listed, so the bank cannot be tested with them.");
        });
        return;
      }
      if (isSoundBankAssetPath(path) && audioContentOf(result.value) === null) {
        setLoad({
          phase: "failed",
          message: `"${audioPlayerName(path)}" is not a SoundFont bank: its bytes are not a RIFF sfbk container.`,
        });
        return;
      }
      const decoded = audioPlayerAssetOf(result.value);
      if (!decoded.ok) {
        setLoad({ phase: "failed", message: `"${audioPlayerName(path)}" cannot be played: ${decoded.message}` });
        return;
      }
      setLoad({ phase: "ready", bytes: result.value, asset: decoded.value });
      const loader = banksLoaderRef.current;
      if (decoded.value.format !== "midi" || loader === undefined) return;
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
  const bankMode = load.phase === "bank";
  const lengthTicks = load.phase === "ready" ? load.asset.lengthTicks : load.phase === "bank" ? songLengthTicks : null;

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

  /** Start one sound with the same token/ownership rules every play path shares, and report a host refusal. */
  const beginPlayback = (start: () => Promise<PlatformResult<void>>, token: number): void => {
    startedAt.current = nowRef.current();
    playingRef.current = true;
    owned.current = true;
    setPlaying(true);
    setPositionTicks(0);
    void start().then((result) => {
      // A stop, a newer play or a closed view invalidates this one; a sound the host still started is stopped again.
      if (token !== playToken.current) {
        if (result.ok) void outputRef.current?.stop();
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

  /** Play the chosen project MIDI song through the open bank, naming any preset the bank lacks first. */
  const startSong = async (): Promise<void> => {
    const request = ++playToken.current;
    const current = loadRef.current;
    if (current.phase !== "bank") return;
    const output = outputRef.current;
    if (output === null) {
      setNote("This host has no audio output, so the bank cannot be tested.");
      return;
    }
    const song = songsRef.current.find((candidate) => candidate.path === songPathRef.current);
    if (song === undefined) {
      setNote("This game's Media folder has no MIDI song to play through the bank.");
      return;
    }
    const mine = made.current;
    const read = await readRef.current(song.path);
    // A Stop or a newer play during the read wins; this one must not start after it.
    if (mine !== made.current || request !== playToken.current) return;
    if (!read.ok) {
      setNote(`"${song.label}" could not be read: ${read.error.message}`);
      return;
    }
    if (audioContentOf(read.value) !== "midi") {
      setNote(`"${song.label}" is not a MIDI file: its first bytes are not a MIDI header.`);
      return;
    }
    const decoded = audioPlayerAssetOf(read.value);
    if (!decoded.ok) {
      setNote(`"${song.label}" cannot be played: ${decoded.message}`);
      return;
    }
    const gaps: readonly AudioPatchGap[] = missingPatches(read.value, current.bytes).map((decision) => ({
      percussion: decision.request.percussion,
      bank: decision.request.bank,
      program: decision.request.program,
      substitute: decision.resolution.kind === "silent" ? null : { bank: decision.resolution.bank, program: decision.resolution.program },
    }));
    const gapText = audioPlayerPatchGapText(gaps);
    setSongLengthTicks(decoded.value.lengthTicks);
    setSongPath(song.path);
    songPathRef.current = song.path;
    setNote(gapText === null ? `Playing "${song.label}" through the open SoundFont.` : `Playing "${song.label}" through the open SoundFont. ${gapText}`);
    beginPlayback(() => output.play(read.value, "midi", { loop: loopRef.current, soundFont: current.bytes }), request);
  };

  /** Play a short middle C with one instrument of the open bank. */
  const testInstrument = (key: string): void => {
    const current = loadRef.current;
    if (current.phase !== "bank") return;
    const output = outputRef.current;
    if (output === null) {
      setNote("This host has no audio output, so the instrument cannot be heard.");
      return;
    }
    const instrument = current.instruments[Number(key)];
    if (instrument === undefined) return;
    const midi = audioPlayerTestNoteMidi(instrument.bank, instrument.program);
    const decoded = audioPlayerAssetOf(midi);
    if (!decoded.ok) {
      setNote(`The test note could not be built: ${decoded.message}`);
      return;
    }
    setSongLengthTicks(decoded.value.lengthTicks);
    setNote(`Test note for ${instrumentLabel(instrument)} plays through the open SoundFont.`);
    beginPlayback(() => output.play(midi, "midi", { loop: false, soundFont: current.bytes }), ++playToken.current);
  };

  /** Choose and play one of the project's songs through the open bank; the bank stays selected. */
  const playSong = (key: string): void => {
    if (!songsRef.current.some((song) => song.path === key)) return;
    setSongPath(key);
    songPathRef.current = key;
    void startSong();
  };

  /** Make the open bank the owning game's default; the host applies it through the game-settings document. */
  const useForGame = (): void => {
    const current = loadRef.current;
    const apply = useForGameRef.current;
    if (current.phase !== "bank" || apply === undefined) return;
    const mine = made.current;
    void apply(path).then((outcome) => {
      if (mine !== made.current) return;
      if (outcome.status === "applied") setDefaultBank(path);
      setNote(outcome.message);
    }).catch(() => {
      if (mine === made.current) setNote("The game's SoundFont setting could not be changed in this host.");
    });
  };

  const start = (): void => {
    if (loadRef.current.phase === "bank") {
      void startSong();
      return;
    }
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
    setNote(null);
    beginPlayback(() => output.play(current.bytes, current.asset.format, { loop: loopRef.current, soundFont: bank.bytes }), ++playToken.current);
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
  const canPlay: true | string = bankMode
    ? audioOutput === null
      ? "This host has no audio output."
      : songs.length === 0
        ? "This game's Media folder has no MIDI song to play through the bank."
        : true
    : !ready
      ? "The file is still being read, or it cannot be played."
      : audioOutput === null
        ? "This host has no audio output."
        : selectedBank.problem ?? true;
  const canStop: true | string = playing ? true : "No sound from this player is playing.";
  const canLoop: true | string = ready || bankMode ? true : "The file is still being read, or it cannot be played.";
  const alreadyDefault = bankMode && defaultBank !== null && foldPath(defaultBank) === foldPath(path);
  const canUseForGame: true | string = !bankMode
    ? "No SoundFont is open to use."
    : useAsGameSoundFont === undefined
      ? "This host cannot change the game's SoundFont here."
      : alreadyDefault
        ? "This SoundFont is already the game's default."
        : true;

  const instrumentEntries = useMemo<readonly AudioBankTestEntry[]>(
    () => load.phase === "bank" ? load.instruments.map((preset, index) => ({ key: String(index), label: instrumentLabel(preset) })) : [],
    [load],
  );
  const songEntries = useMemo<readonly AudioBankTestEntry[]>(
    () => bankMode ? songs.map((song) => ({ key: song.path, label: song.label })) : [],
    [bankMode, songs],
  );
  const commandSet = useMemo(
    () => defineCommands([
      ...AUDIO_PLAYER_COMMANDS.definitions,
      ...audioPlayerBankCommandDefinitions(format === "midi" ? banks : []),
      ...audioPlayerInstrumentCommandDefinitions(instrumentEntries),
      ...audioPlayerSongCommandDefinitions(songEntries),
      ...(bankMode ? AUDIO_GAME_SOUNDFONT_COMMANDS.definitions : []),
    ]),
    [format, banks, bankMode, instrumentEntries, songEntries],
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
    ...(bankMode ? {
      canTestBank: audioOutput === null ? "This host has no audio output." : true,
      testInstrument,
      playSong,
      canUseForGame,
      useForGame,
    } : {}),
  });

  const name = audioPlayerName(path);
  const formatNote = format === "midi" ? audioPlayerAuthorBankNote(banks) : format === null ? null : audioPlayerLoopNote(format);

  return (
    <CommandScope as="section" class="tkr-audio-player" aria-label={`${name} (read-only audio)`} commands={commands}>
      <DocumentHeader class="tkr-audio-player-header" icon="audio" trail={["Audio", ...documentFolders(path)]} title={name} titleClass="tkr-audio-player-name">
        <CommandButton command="audioPlayer.close" class="tkr-audio-player-close">Close</CommandButton>
      </DocumentHeader>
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
          {formatNote === null ? null : <p class="tkr-audio-player-note" role="note">{formatNote}</p>}
          {note === null ? null : <p class="tkr-audio-player-message" role="alert">{note}</p>}
        </div>
      ) : null}
      {load.phase === "bank" ? (
        <div class="tkr-audio-player-body">
          <p class="tkr-audio-player-detail">
            {`SoundFont bank · ${load.instruments.length} ${load.instruments.length === 1 ? "instrument" : "instruments"}`}
          </p>
          {alreadyDefault ? <p class="tkr-audio-player-note" role="note">This is the game's default SoundFont.</p> : null}
          <div class="tkr-audio-player-toolbar" role="group" aria-label="Game default">
            <CommandButton command="audioPlayer.useForGame" class="tkr-audio-player-use-for-game">Use for the Game</CommandButton>
          </div>
          <div class="tkr-audio-player-banks">
            <p id="tkr-audio-player-instruments-label" class="tkr-audio-player-banks-label">Instruments</p>
            <div role="group" aria-labelledby="tkr-audio-player-instruments-label" class="tkr-audio-player-bank-options tkr-audio-player-instrument-options">
              {instrumentEntries.map((entry, index) => (
                <CommandButton key={entry.key} command={`audioPlayer.instrument${index}`} class="tkr-audio-player-instrument">
                  {`Test ${entry.label}`}
                </CommandButton>
              ))}
            </div>
          </div>
          <div class="tkr-audio-player-banks">
            <p id="tkr-audio-player-songs-label" class="tkr-audio-player-banks-label">Project MIDI songs</p>
            {songs.length === 0 ? (
              <p class="tkr-audio-player-note" role="note">This game's Media folder has no MIDI song to play through the bank.</p>
            ) : (
              <div role="radiogroup" aria-labelledby="tkr-audio-player-songs-label" class="tkr-audio-player-bank-options">
                {songEntries.map((entry, index) => (
                  <CommandButton
                    key={entry.key}
                    command={`audioPlayer.song${index}`}
                    class={entry.key === songPath ? "tkr-audio-player-song tkr-audio-player-bank-current" : "tkr-audio-player-song"}
                    role="radio"
                    aria-checked={entry.key === songPath}
                  >
                    {entry.label}
                  </CommandButton>
                ))}
              </div>
            )}
          </div>
          <div class="tkr-audio-player-toolbar" role="toolbar" aria-label="Playback">
            <CommandButton command="audioPlayer.play" class="tkr-audio-player-play">Play</CommandButton>
            <CommandButton command="audioPlayer.stop" class="tkr-audio-player-stop">Stop</CommandButton>
            <CommandButton command="audioPlayer.toggleLoop" class="tkr-audio-player-loop" aria-pressed={loop}>Loop</CommandButton>
          </div>
          {lengthTicks === null ? null : (
            <p class="tkr-audio-player-position" role="status">{audioPlayerPositionText(positionTicks, lengthTicks)}</p>
          )}
          {note === null ? null : <p class="tkr-audio-player-message" role="alert">{note}</p>}
        </div>
      ) : null}
    </CommandScope>
  );
}
