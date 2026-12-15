// A tiny deterministic score builder and Standard MIDI File writer for the BASIC DEMO! music cues.
// Everything here is plain arithmetic on integers: the same script always writes the same bytes.

export const PPQ = 480;
const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "C#4" -> 61. Middle C is C4 = 60. */
export function pitch(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (m === null) throw new Error(`bad note name ${name}`);
  return 12 * (Number(m[3]) + 1) + LETTER[m[1]] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
}

const QUALITY = {
  M: [0, 4, 7],
  m: [0, 3, 7],
  7: [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  M7: [0, 4, 7, 11],
  dim: [0, 3, 6],
  dim7: [0, 3, 6, 9],
  sus4: [0, 5, 7],
  5: [0, 7, 12],
};

/** chord("A3", "m") -> [57, 60, 64] */
export function chord(root, quality = "M") {
  const base = pitch(root);
  const shape = QUALITY[quality];
  if (shape === undefined) throw new Error(`bad chord quality ${quality}`);
  return shape.map((step) => base + step);
}

const DRUM = { k: 36, s: 38, c: 39, h: 42, o: 46, C: 49, t: 45, T: 47, u: 50, r: 51, x: 37, b: 56 };

/** One voice of the arrangement: a MIDI channel with its own program, volume and pan. */
export class Score {
  /**
   * @param {{ bpm: number, bars: number, beatsPerBar?: number, name: string, key: string, loop: boolean }} meta
   */
  constructor(meta) {
    this.meta = { beatsPerBar: 4, ...meta };
    this.totalBeats = this.meta.bars * this.meta.beatsPerBar;
    /** @type {Map<string, { channel: number, program: number, volume: number, pan: number, tailGap: number, notes: { beat: number, dur: number, key: number, vel: number }[] }>} */
    this.voices = new Map();
  }

  voice(name, { channel, program, volume, pan = 64, tailGap = 0.125 }) {
    this.voices.set(name, { channel, program, volume, pan, tailGap, notes: [] });
    return this;
  }

  add(name, beat, dur, key, vel = 96) {
    const voice = this.voices.get(name);
    if (voice === undefined) throw new Error(`unknown voice ${name}`);
    if (beat < 0 || beat >= this.totalBeats) throw new Error(`${this.meta.name}/${name}: note at beat ${beat} is outside the cue (${this.totalBeats} beats)`);
    voice.notes.push({ beat, dur, key, vel: Math.max(1, Math.min(127, Math.round(vel))) });
  }

  /**
   * Notation: "A4/1 C5/.5 r/.5 E5/2". Each token is a note name (or r for a rest) and a length in beats.
   * Returns the beat after the last token. `tie` shortens nothing; `legato` is the sounding fraction of each note.
   */
  melody(name, startBeat, text, { vel = 96, transpose = 0, legato = 0.92, accent = 0 } = {}) {
    let beat = startBeat;
    let index = 0;
    for (const token of text.trim().split(/\s+/)) {
      const [what, length] = token.split("/");
      const dur = Number(length);
      if (!(dur > 0)) throw new Error(`bad token ${token}`);
      if (what !== "r") {
        const strong = Number.isInteger(beat) && index % 2 === 0;
        this.add(name, beat, dur * legato, pitch(what) + transpose, vel + (strong ? accent : 0));
      }
      beat += dur;
      index += 1;
    }
    return beat;
  }

  /** A sixteen-step bar of arpeggio over `tones` (low to high). `pattern` indexes into tones plus the octave above. */
  arp(name, bar, tones, pattern, { step = 0.25, vel = 92, gate = 0.8, accentEvery = 4 } = {}) {
    const extended = [...tones, ...tones.map((tone) => tone + 12)];
    const start = bar * this.meta.beatsPerBar;
    pattern.forEach((slot, i) => {
      if (slot === null) return;
      this.add(name, start + i * step, step * gate, extended[slot % extended.length] ?? tones[0], vel + (i % accentEvery === 0 ? 8 : 0));
    });
  }

  /** One bar of steps: bass("bass", bar, [[0, 36], ...]) with each pair [stepIndex, key]. */
  steps(name, bar, events, { step = 0.25, dur = 0.22, vel = 100 } = {}) {
    const start = bar * this.meta.beatsPerBar;
    for (const [index, key, length, strength] of events) this.add(name, start + index * step, length ?? dur, key, strength ?? vel);
  }

  /** Drums from grid strings, one character per step: "x" 100, "X" 120, "g" 45 ghost, "." rest. */
  drums(name, bar, grids, { step = 0.25 } = {}) {
    const start = bar * this.meta.beatsPerBar;
    for (const [kind, grid] of Object.entries(grids)) {
      const key = DRUM[kind];
      if (key === undefined) throw new Error(`bad drum ${kind}`);
      [...grid].forEach((cell, i) => {
        if (cell === ".") return;
        const vel = cell === "X" ? 120 : cell === "g" ? 44 : cell === "m" ? 72 : 100;
        this.add(name, start + i * step, 0.2, key, vel);
      });
    }
  }

  /** Copy a voice's notes delayed by `delay` beats at a fraction of their velocity, dropping what would fall past the end. */
  echo(from, to, delay, scale) {
    const source = this.voices.get(from).notes;
    for (const note of source) {
      const beat = note.beat + delay;
      if (beat < this.totalBeats - 0.5) this.add(to, beat, note.dur, note.key, note.vel * scale);
    }
  }

  /** The cue as a type 1 Standard MIDI File. */
  toMidi({ volumeScale = 1, velocityScale = 1 } = {}) {
    const total = Math.round(this.totalBeats * PPQ);
    // The written channel volumes fix the mix; they are scaled so the loudest channel sits at CC 7 = 127 and
    // `volumeScale` (at most 1) then sets the cue's overall level.
    const loudest = Math.max(...[...this.voices.values()].map((voice) => voice.volume));
    const norm = (127 / loudest) * Math.min(1, volumeScale);
    const tracks = [];
    const meta = [];
    meta.push(...metaText(0x03, this.meta.name));
    meta.push(...delta(0), 0xff, 0x51, 0x03, ...be(Math.round(60_000_000 / this.meta.bpm), 3));
    meta.push(...delta(0), 0xff, 0x58, 0x04, this.meta.beatsPerBar, 2, 24, 8);
    meta.push(...metaText(0x01, `key ${this.meta.key}`));
    meta.push(...delta(total), 0xff, 0x2f, 0x00);
    tracks.push(meta);
    for (const [name, voice] of this.voices) {
      const events = [];
      const ch = voice.channel;
      const setup = [];
      setup.push([0, 0xb0 | ch, 7, Math.max(0, Math.min(127, Math.round(voice.volume * norm)))]);
      setup.push([0, 0xb0 | ch, 10, voice.pan]);
      if (ch !== 9) setup.push([0, 0xc0 | ch, voice.program]);
      for (const message of setup) events.push({ tick: message[0], order: 0, bytes: message.slice(1) });
      const limit = total - Math.round(voice.tailGap * PPQ);
      for (const note of voice.notes) {
        const on = Math.round(note.beat * PPQ);
        let off = Math.min(Math.round((note.beat + note.dur) * PPQ), limit);
        if (on >= limit) continue;
        if (off <= on) off = on + 1;
        events.push({ tick: on, order: 2, bytes: [0x90 | ch, note.key, Math.max(1, Math.min(127, Math.round(note.vel * velocityScale)))] });
        events.push({ tick: off, order: 1, bytes: [0x80 | ch, note.key, 0] });
      }
      events.sort((a, b) => a.tick - b.tick || a.order - b.order || a.bytes[1] - b.bytes[1]);
      const out = [];
      out.push(...metaText(0x03, name));
      let at = 0;
      for (const event of events) {
        out.push(...delta(event.tick - at), ...event.bytes);
        at = event.tick;
      }
      out.push(...delta(total - at), 0xff, 0x2f, 0x00);
      tracks.push(out);
    }
    const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, ...be(tracks.length, 2), ...be(PPQ, 2)];
    const body = tracks.flatMap((bytes) => [0x4d, 0x54, 0x72, 0x6b, ...be(bytes.length, 4), ...bytes]);
    return Uint8Array.from([...header, ...body]);
  }
}

function be(value, bytes) {
  const out = [];
  for (let i = bytes - 1; i >= 0; i -= 1) out.push(Math.floor(value / 2 ** (8 * i)) & 0xff);
  return out;
}

function delta(value) {
  if (!Number.isInteger(value) || value < 0) throw new Error(`bad delta ${value}`);
  const parts = [value & 0x7f];
  let rest = Math.floor(value / 128);
  while (rest > 0) {
    parts.unshift((rest & 0x7f) | 0x80);
    rest = Math.floor(rest / 128);
  }
  return parts;
}

function metaText(kind, text) {
  const bytes = [...new TextEncoder().encode(text)];
  return [...delta(0), 0xff, kind, ...delta(bytes.length), ...bytes];
}
