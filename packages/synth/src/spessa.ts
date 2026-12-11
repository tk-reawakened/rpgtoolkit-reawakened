import { BasicMIDI, BasicSoundBank, MIDIMessage, SoundBankLoader, SpessaSynthProcessor, type MIDIMessageType } from "spessasynth_core";
import { err } from "@tk-reawakened/core";
import type { Result } from "@tk-reawakened/core";
import { midiLengthTicks } from "./midi.ts";
import { PatchRouter } from "./patch-router.ts";
import { bankPresetTable } from "./patch.ts";
import { opened } from "./source.ts";
import type { AudioSource, SourceEnv, SourceError, SourceVoice } from "./source.ts";
import type { BankRef } from "./protocol.ts";
import type { MidiSynth } from "./midi.ts";

/** Resolves once compressed SoundFont samples can be decoded; rejects if decoder initialization fails. */
export const soundFontDecoderReady: Promise<void> = BasicSoundBank.isSF3DecoderReady;

/** Inspect sample headers without decoding them; malformed banks fail closed until the decoder is ready. */
export function soundBankHasCompressedSamples(bytes: Uint8Array): boolean {
  try {
    return SoundBankLoader.fromArrayBuffer(asArrayBuffer(bytes)).samples.some((sample) => sample.isCompressed);
  } catch {
    return true;
  }
}

export interface SpessaSynthOptions {
  readonly bank?: Uint8Array | ArrayBuffer;
  readonly bankResolver?: (bank: BankRef) => Uint8Array | ArrayBuffer | null;
  readonly maxBufferSize?: number;
}

function asArrayBuffer(data: Uint8Array | ArrayBuffer): ArrayBuffer {
  if (data instanceof ArrayBuffer) return data;
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
}

/** One routed MIDI message and the second, from the file's start, at which the synth must apply it. */
interface ScheduledMessage {
  readonly time: number;
  readonly message: MIDIMessage;
}

class SpessaVoice implements SourceVoice {
  readonly lengthTicks: number;
  private readonly midi: BasicMIDI;
  private readonly bank: Uint8Array | ArrayBuffer;
  private readonly presets: ReadonlySet<string>;
  private readonly sampleRate: number;
  private readonly maxBufferSize: number;
  private readonly lengthFrames: number;
  private processor: SpessaSynthProcessor | null = null;
  private scheduled: readonly ScheduledMessage[] = [];
  private eventCursor = 0;
  private passOrigin = 0;
  private position = 0;
  private playing = false;
  private loop = false;
  private volumeValue = 100;
  private fadeFrom = 100;
  private fadeTarget = 100;
  private fadeFrames = 0;
  private fadeElapsed = 0;

  constructor(bytes: Uint8Array, bank: Uint8Array | ArrayBuffer, sampleRate: number, lengthTicks: number, maxBufferSize: number) {
    this.midi = BasicMIDI.fromArrayBuffer(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    this.bank = bank;
    this.presets = bankPresetTable(bank instanceof Uint8Array ? bank : new Uint8Array(bank));
    this.sampleRate = sampleRate;
    this.lengthTicks = lengthTicks;
    this.maxBufferSize = Math.max(32, maxBufferSize);
    this.lengthFrames = Math.max(1, Math.floor((lengthTicks * sampleRate + 30) / 60));
  }

  get ended(): boolean {
    return !this.loop && this.position >= this.lengthFrames;
  }

  start(positionTicks: number, loop: boolean): void {
    this.loop = loop;
    this.position = Math.max(0, Math.floor((positionTicks * this.sampleRate) / 60));
    if (this.loop) this.position %= this.lengthFrames;
    this.beginPass();
    this.skipTo(this.position);
    this.playing = !this.ended;
  }

  stop(): void { this.playing = false; }
  pause(): void { this.playing = false; }
  resume(): void { this.playing = !this.ended; }

  seek(positionTicks: number): void {
    this.position = Math.max(0, Math.floor((positionTicks * this.sampleRate) / 60));
    if (this.loop) this.position %= this.lengthFrames;
    this.beginPass();
    this.skipTo(this.position);
    this.playing = !this.ended;
  }

  setLoop(loop: boolean): void { this.loop = loop; }
  setVolume(volume: number): void { this.volumeValue = Math.max(0, Math.min(100, Math.round(volume))); this.fadeFrames = 0; }

  fade(fromVolume: number, targetVolume: number, durationTicks: number): void {
    this.fadeFrom = Math.max(0, Math.min(100, Math.round(fromVolume)));
    this.fadeTarget = Math.max(0, Math.min(100, Math.round(targetVolume)));
    this.fadeElapsed = 0;
    this.fadeFrames = Math.max(0, Math.round(durationTicks * this.sampleRate / 60));
    this.volumeValue = this.fadeFrames === 0 ? this.fadeTarget : this.fadeFrom;
  }

  render(left: Float32Array, right: Float32Array, frames: number): void {
    left.fill(0, 0, frames);
    right.fill(0, 0, frames);
    const processor = this.processor;
    if (processor === null) return;
    let offset = 0;
    while (offset < frames && this.playing) {
      if (this.ended) { this.playing = false; break; }
      const remaining = this.lengthFrames - this.position;
      const count = Math.min(frames - offset, remaining, this.maxBufferSize);
      const renderedLeft = left.subarray(offset, offset + count);
      const renderedRight = right.subarray(offset, offset + count);
      this.feed(processor.currentTime + count / this.sampleRate);
      processor.process(renderedLeft, renderedRight, 0, count);
      for (let i = 0; i < count; i++) {
        const gain = this.fadeFrames > 0
          ? (this.fadeFrom + (this.fadeTarget - this.fadeFrom) * Math.min(1, this.fadeElapsed / this.fadeFrames)) / 100
          : this.volumeValue / 100;
        renderedLeft[i] = (renderedLeft[i] ?? 0) * gain;
        renderedRight[i] = (renderedRight[i] ?? 0) * gain;
        if (this.fadeFrames > 0) {
          this.fadeElapsed += 1;
          if (this.fadeElapsed >= this.fadeFrames) { this.fadeFrames = 0; this.volumeValue = this.fadeTarget; }
        }
      }
      this.position += count;
      offset += count;
      if (this.position >= this.lengthFrames && this.loop) {
        this.position = 0;
        this.rewind(processor);
      } else if (this.position >= this.lengthFrames) {
        this.playing = false;
      }
    }
  }

  /** Builds the processor for a fresh pass and routes the file's messages for it. */
  private beginPass(): void {
    const processor = new SpessaSynthProcessor(this.sampleRate, {
      maxBufferSize: this.maxBufferSize,
      effectsEnabled: false,
      eventsEnabled: false,
    });
    processor.soundBankManager.addSoundBank(SoundBankLoader.fromArrayBuffer(asArrayBuffer(this.bank)), "tkr");
    this.processor = processor;
    this.scheduled = this.scheduleTimeline();
    this.eventCursor = 0;
    this.passOrigin = 0;
  }

  /**
   * Restarts the file at tick 0 on the synth that is already playing
   * (docs/spec/engine/audio-media.md#audio-midi-loop-wrap): voices in release keep
   * their envelope, voices still held are released here, and controller state
   * returns to its defaults as a fresh pass would have it.
   */
  private rewind(processor: SpessaSynthProcessor): void {
    // A pedal still down would hold notes instead of releasing them.
    for (let channel = 0; channel < 16; channel++) {
      processor.processMessage(new MIDIMessage(0, (0xb0 | channel) as MIDIMessageType, Uint8Array.of(64, 0)), 0, { time: 0 });
    }
    // noteOff skips voices already in release, so a fading tail is not restarted.
    for (let channel = 0; channel < 16; channel++) {
      for (let note = 0; note < 128; note++) processor.noteOff(channel, note);
    }
    processor.reset();
    this.passOrigin = processor.currentTime;
    this.scheduled = this.scheduleTimeline();
    this.eventCursor = 0;
  }

  /**
   * Routes the file's timeline for a pass in the owner's fallback order
   * (`patch.ts`). The router remembers each channel's bank and program, so a fresh
   * router per pass starts the pass from its initial state, as a fresh processor would.
   */
  private scheduleTimeline(): readonly ScheduledMessage[] {
    const router = new PatchRouter(this.presets);
    const scheduled: ScheduledMessage[] = [];
    for (const timeline of this.midi.timeline) {
      const event = this.midi.tracks[timeline.tr]?.events[timeline.ev];
      if (event === undefined) continue;
      const time = this.midi.midiTicksToSeconds(event.ticks);
      for (const message of router.route(event)) scheduled.push({ time, message });
    }
    return scheduled;
  }

  /** Applies every scheduled message this pass reaches `through` seconds, in file order. */
  private feed(through: number): void {
    const processor = this.processor;
    if (processor === null) return;
    const limit = this.loop ? this.lengthFrames / this.sampleRate : Infinity;
    while (this.eventCursor < this.scheduled.length) {
      const next = this.scheduled[this.eventCursor];
      if (next === undefined || next.time >= limit) return;
      const at = this.passOrigin + next.time;
      if (at > through) return;
      processor.processMessage(next.message, 0, { time: at });
      this.eventCursor += 1;
    }
  }

  private skipTo(frames: number): void {
    const processor = this.processor;
    if (processor === null || frames <= 0) return;
    const left = new Float32Array(this.maxBufferSize);
    const right = new Float32Array(this.maxBufferSize);
    let remaining = frames;
    while (remaining > 0) {
      const count = Math.min(remaining, this.maxBufferSize);
      this.feed(processor.currentTime + count / this.sampleRate);
      processor.process(left, right, 0, count);
      remaining -= count;
    }
  }
}

/** Synchronous SpessaSynth wrapper used by the runner-side source seam. */
export class SpessaSynthMidiSynth implements MidiSynth {
  readonly id = "spessasynth";
  private readonly options: SpessaSynthOptions;

  constructor(options: SpessaSynthOptions = {}) {
    this.options = options;
  }

  open(bytes: Uint8Array, env: SourceEnv): Result<SourceVoice, SourceError> {
    const bank = env.bank === null ? null : this.options.bankResolver?.(env.bank) ?? this.options.bank ?? null;
    if (bank === null) return err<SourceVoice, SourceError>({ code: "bank.unavailable", detail: "no SoundFont bytes are configured" });
    const length = midiLengthTicks(bytes);
    if (!length.ok) return err<SourceVoice, SourceError>(length.error);
    try {
      return opened<SourceVoice>(new SpessaVoice(bytes, bank, env.outputRateHz, length.value, this.options.maxBufferSize ?? 2048));
    } catch (error) {
      return err<SourceVoice, SourceError>({ code: "bank.invalid", detail: error instanceof Error ? error.message : String(error) });
    }
  }
}

export function createSpessaMidiSource(options: SpessaSynthOptions = {}): AudioSource {
  return {
    id: "audio.midi",
    extensions: ["mid", "midi", "kar"],
    detect: (header) => header.length >= 4 && String.fromCharCode(header[0] ?? 0, header[1] ?? 0, header[2] ?? 0, header[3] ?? 0) === "MThd",
    bank: "soundfont",
    open: (bytes, env) => new SpessaSynthMidiSynth(options).open(bytes, env),
  };
}
