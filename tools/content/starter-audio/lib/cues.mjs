// The nine BASIC DEMO! music cues (the title study among them is not shipped). Every note below was written for this project: melodies are entered by hand as
// note/beat strings, accompaniment is generated from chord lists and fixed patterns. Nothing is transcribed, sampled or
// derived from the approved reference MIDI/MP4 or from any other recording; the game-over cue borrows that MIDI's
// manner at the owner's request, as its own comment records, but none of its notes.
//
// Each cue loops (or, for the victory fanfare and the game-over cue, plays once) through the shipped TK-16 Classic SoundFont. Loops end on a
// bar line with every voice released before the end-of-track, because the player rebuilds its synth at the loop point.

import { Score, chord, pitch } from "./score.mjs";

const bassKey = (name) => pitch(name);



// ------------------------------------------------------------------ title
function title() {
  const s = new Score({ name: "BASIC DEMO! title", bpm: 136, bars: 32, key: "A minor", loop: true });
  s.voice("arpeggio", { channel: 0, program: 80, volume: 100, pan: 56 });
  s.voice("lead", { channel: 1, program: 82, volume: 90, pan: 70 });
  s.voice("bass", { channel: 2, program: 38, volume: 76, pan: 64 });
  s.voice("echo", { channel: 3, program: 80, volume: 44, pan: 104 });
  s.voice("pad", { channel: 4, program: 89, volume: 46, pan: 48, tailGap: 2 });
  s.voice("drums", { channel: 9, program: 0, volume: 62 });

  const p1 = [["A", "m"], ["F", "M"], ["C", "M"], ["G", "M"], ["A", "m"], ["F", "M"], ["D", "m"], ["E", "M"]];
  const p2 = [["F", "M"], ["G", "M"], ["A", "m"], ["A", "m"], ["F", "M"], ["G", "M"], ["C", "M"], ["E", "M"]];

  const sections = [p1, p1, p2, p1];
  const rootOctave = { A: 2, F: 2, C: 3, G: 2, D: 3, E: 2 };
  const up = [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 1, 2, 3];
  const run = [0, 2, 1, 3, 2, 4, 3, 5, 4, 3, 2, 4, 1, 3, 0, 2];


  sections.forEach((section, sIndex) => {
    section.forEach(([root, quality], i) => {
      const bar = sIndex * 8 + i;
      const tones = chord(`${root}3`, quality);
      // The arpeggio runs the whole cue; the upper run is busier in the second half of each section.
      s.arp("arpeggio", bar, tones, i % 2 === 0 ? up : run, { vel: sIndex === 0 ? 84 : 92 });
      const r = bassKey(`${root}${rootOctave[root]}`);
      if (sIndex > 0 || bar >= 2) {
        s.steps("bass", bar, [[0, r], [2, r], [4, r + 12], [6, r], [8, r], [10, r], [12, r + 12], [14, r + 7]], { dur: 0.4, vel: 96 });
      }
      if (sIndex > 0 || bar >= 2) for (const key of tones) s.add("pad", bar * 4, 3.9, key, 52);
    });
  });

  // Drums: hats from bar 4, everything from bar 6, fills closing each section.
  for (let bar = 4; bar < 32; bar += 1) {
    const full = bar >= 6;
    s.drums("drums", bar, {
      h: "x.x.x.x.x.x.x.x.",
      o: full ? "..o...o...o...o." : "................",
      k: full ? "x...x...x...x..." : "x.......x.......",
      s: full ? "....x.......x..." : "................",
    });
    if (bar % 8 === 7) {
      s.drums("drums", bar, { t: "............x.x.", T: "..............x.", C: "................" });
      if (bar === 15 || bar === 23) s.add("drums", bar * 4 + 3, 0.3, 49, 112);
    }
  }
  s.add("drums", 4 * 8, 0.5, 49, 100);
  s.add("drums", 4 * 16, 0.5, 49, 100);

  const melodyA = [
    "E5/1 A5/.5 G5/.5 E5/1 C5/1",
    "F5/1 A5/.5 G5/.5 F5/1 C5/1",
    "G5/1 E5/.5 G5/.5 C6/1.5 G5/.5",
    "B5/1 A5/.5 G5/.5 D5/2",
    "E5/1 A5/.5 B5/.5 C6/1 B5/.5 A5/.5",
    "A5/1 G5/.5 F5/.5 E5/1 F5/1",
    "D5/.5 F5/.5 A5/1 D6/1.5 C6/.5",
    "B5/1 G#5/1 E5/2",
  ];
  const melodyB = [
    "C6/.75 C6/.75 A5/.5 C6/1 A5/1",
    "D6/.75 D6/.75 B5/.5 D6/1 G5/1",
    "E6/1 C6/.5 E6/.5 A5/2",
    "C6/.5 B5/.5 A5/1 E5/2",
    "A5/.75 C6/.75 F6/.5 E6/1 C6/1",
    "D6/.75 B5/.75 G5/.5 B5/1 D6/1",
    "E6/1 G6/1 E6/.5 D6/.5 C6/1",
    "B5/.5 G#5/.5 B5/.5 E6/.5 G#6/.5 E6/.5 B5/.5 G#5/.5",
  ];
  const melodyC = [
    "A5/.5 A5/.5 C6/.5 A5/.5 E5/1 A5/1",
    "A5/.5 A5/.5 C6/.5 A5/.5 F5/1 A5/1",
    "G5/.5 G5/.5 C6/.5 G5/.5 E6/2",
    "D6/.5 B5/.5 G5/.5 B5/.5 D6/2",
    "C6/.5 E6/.5 A6/1 G6/1 E6/1",
    "F6/.5 E6/.5 C6/1 A5/1 C6/1",
    "D6/1 F6/.5 A6/.5 G6/1 F6/.5 E6/.5",
    "B5/1 G#5/1 B5/1 E6/1",
  ];
  melodyA.forEach((text, i) => s.melody("lead", (8 + i) * 4, text, { vel: 98 }));
  melodyB.forEach((text, i) => s.melody("lead", (16 + i) * 4, text, { vel: 100 }));
  melodyC.forEach((text, i) => s.melody("lead", (24 + i) * 4, text, { vel: 100 }));
  s.echo("lead", "echo", 0.75, 0.45);
  return s;
}

// ------------------------------------------------------------------ town
function town() {
  const s = new Score({ name: "Hometown morning", bpm: 112, bars: 16, key: "C major", loop: true });
  s.voice("flute", { channel: 0, program: 73, volume: 100, pan: 64 });
  s.voice("guitar", { channel: 1, program: 24, volume: 74, pan: 38 });
  s.voice("bass", { channel: 2, program: 33, volume: 84, pan: 64 });
  s.voice("bell", { channel: 3, program: 11, volume: 62, pan: 92 });
  s.voice("drums", { channel: 9, program: 0, volume: 52 });
  const bars = [
    ["C", "M", "C3"], ["A", "m", "A2"], ["F", "M", "F2"], ["G", "M", "G2"],
    ["C", "M", "C3"], ["E", "m", "E2"], ["F", "M", "F2"], ["G", "M", "G2"],
    ["F", "M", "F2"], ["G", "M", "G2"], ["E", "m", "E2"], ["A", "m", "A2"],
    ["F", "M", "F2"], ["G", "M", "G2"], ["C", "M", "C3"], ["C", "M", "C3"],
  ];
  bars.forEach(([root, quality, low], bar) => {
    const r = bassKey(low);
    s.steps("bass", bar, [[0, r], [4, r + 7], [8, r], [12, r + 7]], { dur: 0.45, vel: 92 });
    const tones = chord(`${root}4`, quality);
    for (const step of [2, 6, 10, 14]) for (const key of tones) s.add("guitar", bar * 4 + step * 0.25, 0.3, key, 70);
    s.arp("bell", bar, chord(`${root}5`, quality), [0, 1, 2, 1], { step: 1, gate: 0.7, vel: bar >= 8 ? 66 : 56 });
    s.drums("drums", bar, { k: "x.......x.......", x: "....x.......x...", h: "x.x.x.x.x.x.x.x." });
  });
  const a = [
    "E5/.5 G5/.5 C6/1 B5/.5 G5/.5 E5/1",
    "A5/1 E5/.5 A5/.5 C6/1 B5/.5 A5/.5",
    "A5/.5 C6/.5 F6/1 E6/.5 C6/.5 A5/1",
    "G5/1.5 B5/.5 D6/1 B5/1",
    "E5/.5 G5/.5 C6/1 E6/1 D6/.5 C6/.5",
    "B5/1 G5/.5 B5/.5 E6/1.5 D6/.5",
    "C6/.5 A5/.5 F5/.5 A5/.5 C6/1 A5/1",
    "D6/1 B5/1 G5/1 r/1",
  ];
  const b = [
    "C6/1 A5/.5 C6/.5 F6/2",
    "D6/1 B5/.5 D6/.5 G6/2",
    "G6/1 E6/.5 G6/.5 E6/1 B5/1",
    "C6/1 A5/.5 C6/.5 E6/2",
    "A5/.5 C6/.5 F6/1 E6/1 C6/1",
    "D6/.5 B5/.5 G5/1 B5/.5 D6/.5 G6/1",
    "E6/1 C6/.5 E6/.5 G6/2",
    "C6/2 r/2",
  ];
  a.forEach((text, i) => s.melody("flute", i * 4, text, { vel: 94 }));
  b.forEach((text, i) => s.melody("flute", (8 + i) * 4, text, { vel: 96 }));
  return s;
}

// ------------------------------------------------------------------ woodland
function woodland() {
  const s = new Score({ name: "Woodland path", bpm: 96, bars: 16, key: "D dorian", loop: true });
  s.voice("harp", { channel: 0, program: 46, volume: 92, pan: 48 });
  s.voice("flute", { channel: 1, program: 73, volume: 94, pan: 72 });
  s.voice("pad", { channel: 2, program: 89, volume: 42, pan: 64, tailGap: 2.5 });
  s.voice("bass", { channel: 3, program: 32, volume: 72, pan: 64 });
  s.voice("drums", { channel: 9, program: 0, volume: 44 });
  const bars = [
    ["D", "m", "D3"], ["D", "m", "D3"], ["C", "M", "C3"], ["C", "M", "C3"],
    ["G", "M", "G2"], ["A", "m", "A2"], ["C", "M", "C3"], ["D", "m", "D3"],
    ["D", "m", "D3"], ["F", "M", "F2"], ["C", "M", "C3"], ["G", "M", "G2"],
    ["D", "m", "D3"], ["F", "M", "F2"], ["A", "m", "A2"], ["D", "m", "D3"],
  ];
  bars.forEach(([root, quality, low], bar) => {
    const tones = chord(`${root}3`, quality);
    s.arp("harp", bar, tones, [0, 1, 2, 3, 2, 1, 2, 1], { step: 0.5, gate: 0.9, vel: 74, accentEvery: 2 });
    for (const key of chord(`${root}4`, quality)) s.add("pad", bar * 4, 3.9, key, 48);
    const r = bassKey(low);
    s.steps("bass", bar, [[0, r, 1.8], [8, r + 7, 1.8]], { step: 0.25, vel: 78 });
    s.drums("drums", bar, { x: "....x.......x...", h: "x...x...x...x...", t: bar % 4 === 3 ? "............x.x." : "................" });
  });
  const a = [
    "A5/1.5 F5/.5 A5/1 D6/1", "C6/1 A5/.5 F5/.5 E5/2", "E5/1 G5/1 C6/1.5 B5/.5", "G5/3 r/1",
    "B5/1 D6/1 G6/1.5 F6/.5", "E6/1.5 C6/.5 A5/2", "G5/1 C6/1 E6/1 D6/.5 C6/.5", "D6/3 r/1",
  ];
  const b = [
    "D6/1 A5/.5 D6/.5 F6/2", "F6/1 C6/.5 F6/.5 A6/2", "G6/1 E6/.5 G6/.5 C6/2", "B5/1 D6/1 G6/2",
    "A5/.5 D6/.5 F6/1 E6/1 D6/1", "C6/1 F6/1 A6/1 G6/1", "E6/1 C6/1 A5/1 C6/1", "D6/2 A5/1 F5/1",
  ];
  a.forEach((text, i) => s.melody("flute", i * 4, text, { vel: 92 }));
  b.forEach((text, i) => s.melody("flute", (8 + i) * 4, text, { vel: 94 }));
  return s;
}

// ------------------------------------------------------------------ quiet interior
function interior() {
  const s = new Score({ name: "Quiet room", bpm: 76, bars: 16, key: "F major", loop: true });
  s.voice("epiano", { channel: 0, program: 4, volume: 88, pan: 48 });
  s.voice("pad", { channel: 1, program: 89, volume: 40, pan: 64, tailGap: 2.5 });
  s.voice("bell", { channel: 2, program: 11, volume: 70, pan: 80 });
  s.voice("bass", { channel: 3, program: 32, volume: 66, pan: 64 });
  const bars = [
    ["F", "M", "F2"], ["A", "m", "A2"], ["B", "M", "Bb2"], ["C", "M", "C3"],
    ["F", "M", "F2"], ["D", "m", "D3"], ["G", "m", "G2"], ["C", "M", "C3"],
    ["D", "m", "D3"], ["B", "M", "Bb2"], ["F", "M", "F2"], ["C", "M", "C3"],
    ["D", "m", "D3"], ["B", "M", "Bb2"], ["C", "M", "C3"], ["C", "M", "C3"],
  ];
  const names = ["F", "A", "Bb", "C", "F", "D", "G", "C", "D", "Bb", "F", "C", "D", "Bb", "C", "C"];
  bars.forEach(([, quality, low], bar) => {
    const root = names[bar];
    const tones = chord(`${root}3`, quality);
    s.arp("epiano", bar, tones, [0, 1, 2, 4, 2, 1, 2, 1], { step: 0.5, gate: 0.95, vel: 62, accentEvery: 2 });
    for (const key of chord(`${root}4`, quality)) s.add("pad", bar * 4, 3.9, key, 44);
    s.steps("bass", bar, [[0, bassKey(low), 3.4]], { vel: 70 });
  });
  const melody = [
    "C6/2 A5/1 C6/1", "E6/2 C6/1 A5/1", "D6/2 F6/1 D6/1", "E6/3 r/1",
    "A5/1 C6/1 F6/2", "D6/2 A5/1 F5/1", "Bb5/2 D6/1 Bb5/1", "G5/1 C6/1 E6/2",
    "F6/2 D6/2", "D6/1 F6/1 Bb5/2", "C6/2 A5/2", "G5/1 E5/1 G5/2",
    "A5/1 D6/1 F6/2", "F6/2 D6/2", "E6/2 G5/1 C6/1", "C6/2 r/2",
  ];
  melody.forEach((text, i) => s.melody("bell", i * 4, text, { vel: 78, legato: 0.95 }));
  return s;
}

// ------------------------------------------------------------------ dungeon
function dungeon() {
  const s = new Score({ name: "Beneath the hall", bpm: 84, bars: 16, key: "C minor", loop: true });
  s.voice("drone", { channel: 0, program: 48, volume: 66, pan: 50, tailGap: 2.5 });
  s.voice("bell", { channel: 1, program: 14, volume: 72, pan: 96 });
  s.voice("bass", { channel: 2, program: 38, volume: 86, pan: 64 });
  s.voice("ocarina", { channel: 3, program: 79, volume: 70, pan: 36 });
  s.voice("drums", { channel: 9, program: 0, volume: 66 });
  const bars = [
    ["C", "m", "C2"], ["C", "m", "C2"], ["A", "M", "Ab2"], ["A", "M", "Ab2"],
    ["F", "m", "F2"], ["C", "m", "C2"], ["G", "M", "G2"], ["G", "M", "G2"],
    ["C", "m", "C2"], ["D", "M", "Db2"], ["C", "m", "C2"], ["D", "M", "Db2"],
    ["A", "M", "Ab2"], ["B", "M", "Bb2"], ["G", "M", "G2"], ["G", "M", "G2"],
  ];
  const names = ["C", "C", "Ab", "Ab", "F", "C", "G", "G", "C", "Db", "C", "Db", "Ab", "Bb", "G", "G"];
  bars.forEach(([, quality, low], bar) => {
    const r = bassKey(low);
    const root = names[bar];
    for (const key of [r + 12, r + 19]) s.add("drone", bar * 4, 3.9, key, 54);
    s.steps("bass", bar, [[0, r, 1.2], [6, r, 0.9], [8, r + 12, 0.5]], { vel: 90 });
    s.arp("bell", bar, chord(`${root}5`, quality), [0, null, 2, null], { step: 1, gate: 0.9, vel: bar % 2 === 0 ? 58 : 46 });
    s.drums("drums", bar, { k: "x.....x.........", t: bar % 2 === 1 ? "........x.x....." : "................" });
  });
  s.melody("ocarina", 2 * 4, "Eb5/2 C6/1 Bb5/1 Ab5/4", { vel: 72, legato: 0.98 });
  s.melody("ocarina", 6 * 4, "D6/1 B5/1 G5/2 F5/2 G5/2", { vel: 72, legato: 0.98 });
  s.melody("ocarina", 10 * 4, "C6/2 Db6/2 G5/4", { vel: 72, legato: 0.98 });
  s.melody("ocarina", 14 * 4, "Bb5/2 Ab5/2 G5/3 r/1", { vel: 72, legato: 0.98 });
  return s;
}

// ------------------------------------------------------------------ ordinary battle
function battle() {
  const s = new Score({ name: "Ordinary battle", bpm: 164, bars: 16, key: "E minor", loop: true });
  s.voice("lead", { channel: 0, program: 82, volume: 92, pan: 70 });
  s.voice("arpeggio", { channel: 1, program: 80, volume: 82, pan: 40 });
  s.voice("bass", { channel: 2, program: 38, volume: 86, pan: 64 });
  s.voice("echo", { channel: 3, program: 80, volume: 40, pan: 100 });
  s.voice("drums", { channel: 9, program: 0, volume: 64 });
  const bars = [
    ["E", "m", "E2", "E"], ["E", "m", "E2", "E"], ["C", "M", "C3", "C"], ["D", "M", "D3", "D"],
    ["E", "m", "E2", "E"], ["E", "m", "E2", "E"], ["C", "M", "C3", "C"], ["B", "M", "B2", "B"],
    ["A", "m", "A2", "A"], ["E", "m", "E2", "E"], ["C", "M", "C3", "C"], ["D", "M", "D3", "D"],
    ["A", "m", "A2", "A"], ["B", "M", "B2", "B"], ["E", "m", "E2", "E"], ["E", "m", "E2", "E"],
  ];
  bars.forEach(([, quality, low, root], bar) => {
    const r = bassKey(low);
    s.steps("bass", bar, [[0, r], [2, r], [4, r + 12], [6, r], [8, r], [10, r], [12, r + 12], [14, r + 7]], { dur: 0.4, vel: 96 });
    s.arp("arpeggio", bar, chord(`${root}4`, quality), [0, 1, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1, 2, 1, 2, 3], { vel: 74 });
    s.drums("drums", bar, { k: "x...x...x..xx...", s: "....x.......x...", h: "x.x.x.x.x.x.x.xx", o: "..o...o...o...o." });
    if (bar % 4 === 3) s.drums("drums", bar, { t: "............x.x.", T: "..............xx" });
  });
  const lead = [
    "E5/.5 E5/.5 G5/.5 E5/.5 B5/1 A5/.5 G5/.5", "E5/.5 E5/.5 G5/.5 B5/.5 E6/2",
    "C6/.5 C6/.5 B5/.5 C6/.5 G5/1 E5/1", "D6/.5 D6/.5 C6/.5 D6/.5 F#6/2",
    "E5/.5 E5/.5 G5/.5 E5/.5 B5/1 A5/.5 G5/.5", "G5/.5 B5/.5 E6/.5 G6/.5 F#6/1 E6/1",
    "E6/.5 D6/.5 C6/.5 B5/.5 C6/2", "B5/.5 D#6/.5 F#6/1 D#6/.5 B5/.5 F#5/1",
    "A5/1 C6/.5 B5/.5 A5/1 E5/1", "G5/1 B5/.5 A5/.5 G5/1 E5/1",
    "C6/1 E6/.5 D6/.5 C6/1 G5/1", "D6/1 F#6/.5 E6/.5 D6/1 A5/1",
    "A5/.5 C6/.5 E6/.5 A6/.5 G6/1 E6/1", "F#6/.5 D#6/.5 B5/.5 D#6/.5 F#6/2",
    "E6/1 B5/.5 G5/.5 E5/.5 G5/.5 B5/1", "E5/.5 G5/.5 B5/.5 E6/.5 E6/1 r/1",
  ];
  lead.forEach((text, i) => s.melody("lead", i * 4, text, { vel: 98 }));
  s.echo("lead", "echo", 0.5, 0.4);
  return s;
}

// ------------------------------------------------------------------ boss
function boss() {
  const s = new Score({ name: "Regional manager of darkness", bpm: 148, bars: 24, key: "D minor", loop: true });
  s.voice("brass", { channel: 0, program: 61, volume: 80, pan: 48 });
  s.voice("lead", { channel: 1, program: 82, volume: 90, pan: 76 });
  s.voice("bass", { channel: 2, program: 38, volume: 92, pan: 64 });
  s.voice("organ", { channel: 3, program: 19, volume: 50, pan: 64, tailGap: 1 });
  s.voice("arpeggio", { channel: 4, program: 80, volume: 70, pan: 30 });
  s.voice("drums", { channel: 9, program: 0, volume: 68 });
  const s1 = [["D", "m", "D3"], ["D", "m", "D3"], ["B", "M", "Bb2"], ["A", "M", "A2"], ["D", "m", "D3"], ["D", "m", "D3"], ["G", "m", "G2"], ["A", "M", "A2"]];
  const s2 = [["D", "m", "D3"], ["B", "M", "Bb2"], ["G", "m", "G2"], ["A", "M", "A2"], ["D", "m", "D3"], ["B", "M", "Bb2"], ["C", "M", "C3"], ["A", "M", "A2"]];
  const s3 = [["G", "m", "G2"], ["G", "m", "G2"], ["D", "m", "D3"], ["D", "m", "D3"], ["B", "M", "Bb2"], ["B", "M", "Bb2"], ["A", "M", "A2"], ["A", "M", "A2"]];
  const flat = { B: "Bb" }; // the table writes the B-flat chords as "B" with a low "Bb2" bass note
  [s1, s2, s3].forEach((section, sIndex) => {
    section.forEach(([root, quality, low], i) => {
      const bar = sIndex * 8 + i;
      const r = bassKey(low);
      const rootName = flat[root] ?? root;
      const slot = [];
      for (let beat = 0; beat < 4; beat += 1) slot.push([beat * 4, r], [beat * 4 + 1, r], [beat * 4 + 2, r + 12], [beat * 4 + 3, r]);
      s.steps("bass", bar, slot, { dur: 0.2, vel: 98 });
      const tones = chord(`${rootName}4`, quality);
      if (sIndex < 2) {
        for (const [at, dur] of [[0, 1], [1.5, 0.5], [2, 1], [3.5, 0.5]]) for (const key of tones) s.add("brass", bar * 4 + at, dur * 0.9, key, 82);
      }
      for (const key of chord(`${rootName}3`, quality)) s.add("organ", bar * 4, 3.9, key, 62);
      s.arp("arpeggio", bar, chord(`${rootName}4`, quality), [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3, 2, 1, 2, 3], { vel: 68 });
      s.drums("drums", bar, { k: "x..xx..xx..xx.x.", s: "....x.......x...", h: "xxxxxxxxxxxxxxxx", C: bar % 8 === 0 ? "x..............." : "................" });
      if (bar % 4 === 3) s.drums("drums", bar, { t: "............xxxx", u: "..............xx" });
    });
  });
  const lead = [
    "D5/1 D5/.5 F5/.5 A5/1 G5/.5 F5/.5", "E5/1 F5/1 D5/2", "Bb5/1 A5/.5 G5/.5 F5/1 D5/1", "C#6/1 E6/1 A5/2",
    "D6/1 A5/.5 D6/.5 F6/1 E6/.5 D6/.5", "C6/1 D6/1 A5/2", "G5/1 Bb5/.5 D6/.5 G6/1 F6/.5 D6/.5", "E6/1 C#6/1 A5/.5 C#6/.5 E6/1",
    "A5/.5 A5/.5 D6/1 F6/1 A6/1", "F6/.5 F6/.5 Bb5/1 D6/1 F6/1", "G6/.5 F6/.5 D6/1 Bb5/1 G5/1", "A5/.5 C#6/.5 E6/1 A6/2",
    "D6/.5 F6/.5 A6/1 G6/.5 F6/.5 E6/.5 D6/.5", "D6/.5 F6/.5 A6/1 F6/1 D6/1", "E6/.5 G6/.5 C6/1 E6/1 G6/1", "C#6/.5 E6/.5 A5/1 E6/1 C#6/1",
    "D6/2 Bb5/1 G5/1", "G5/1 Bb5/1 D6/2", "F6/2 D6/1 A5/1", "A5/1 D6/1 F6/2",
    "D6/2 F6/1 D6/1", "Bb5/1 D6/1 F6/2", "E6/1 C#6/1 A5/1 E5/1", "C#6/.5 E6/.5 A6/.5 E6/.5 C#6/.5 E6/.5 A5/1",
  ];
  lead.forEach((text, i) => s.melody("lead", i * 4, text, { vel: 98 }));
  return s;
}

// ------------------------------------------------------------------ victory (plays once)
function victory() {
  const s = new Score({ name: "Excessive fanfare", bpm: 132, bars: 8, key: "C major", loop: false });
  s.voice("brass", { channel: 0, program: 61, volume: 88, pan: 50, tailGap: 1 });
  s.voice("lead", { channel: 1, program: 82, volume: 92, pan: 72, tailGap: 1 });
  s.voice("bass", { channel: 2, program: 38, volume: 84, pan: 64, tailGap: 1 });
  s.voice("arpeggio", { channel: 3, program: 80, volume: 66, pan: 40, tailGap: 1 });
  s.voice("bell", { channel: 4, program: 11, volume: 72, pan: 96, tailGap: 1 });
  s.voice("drums", { channel: 9, program: 0, volume: 68 });
  const bars = [["C", "M", "C3"], ["F", "M", "F2"], ["G", "M", "G2"], ["C", "M", "C3"], ["A", "m", "A2"], ["F", "M", "F2"], ["G", "M", "G2"], ["C", "M", "C3"]];
  bars.forEach(([root, quality, low], bar) => {
    const r = bassKey(low);
    s.steps("bass", bar, bar === 7 ? [[0, r, 3]] : [[0, r], [2, r], [4, r + 12], [6, r], [8, r], [10, r], [12, r + 12], [14, r + 7]], { dur: 0.4, vel: 96 });
    if (bar < 7) s.arp("arpeggio", bar, chord(`${root}4`, quality), [0, 1, 2, 3, 2, 1, 2, 3, 0, 1, 2, 3, 2, 1, 2, 3], { vel: 70 });
    for (const [at, dur] of bar === 7 ? [[0, 3]] : [[0, 0.9], [1.5, 0.4], [2, 0.9], [3.5, 0.4]]) {
      for (const key of chord(`${root}4`, quality)) s.add("brass", bar * 4 + at, dur, key, 84);
    }
    if (bar < 7) {
      s.drums("drums", bar, { k: "x...x...x...x...", s: "....x.......x...", h: "x.x.x.x.x.x.x.x." });
    }
  });
  s.drums("drums", 0, { C: "x..............." });
  s.drums("drums", 7, { C: "x...............", k: "x...............", t: "................" });
  s.add("drums", 7 * 4 + 0.25, 0.4, 47, 90);
  const lead = [
    "G5/.5 G5/.5 G5/.5 C6/1.5 E6/1", "F6/.5 F6/.5 F6/.5 A6/1.5 F6/1", "G6/.5 G6/.5 G6/.5 D6/1 B5/.5 G5/1", "C6/1 E6/1 G6/2",
    "A5/.5 C6/.5 E6/.5 A6/.5 G6/1 E6/1", "F6/.5 A6/.5 C7/1 A6/1 F6/1", "G5/.5 B5/.5 D6/.5 G6/.5 B6/2", "C7/3 r/1",
  ];
  lead.forEach((text, i) => s.melody("lead", i * 4, text, { vel: 100, legato: 0.96 }));
  s.melody("bell", 7 * 4, "C6/.5 E6/.5 G6/.5 C7/.5 G6/.5 E6/.5 C6/.5 r/.5", { vel: 80 });
  return s;
}

// ------------------------------------------------------------------ game over (plays once)
// Written to sit beside the owner's title theme: at his request (2026-12-14) it takes that MIDI's manner — B harmonic
// minor at 136 BPM, square-wave lead with a dotted echo, sparkling upper runs, the octave-pumping synth bass and a
// chromatic bass climb — but no melody, run or bass line is copied from it. Shape, also the owner's: it opens on the
// deflating trombone ("womp womp womp"), swells up a lament bass (B A# A G# G F#) to a full-band B minor, sinks back
// down and ends on the same trombone, a held B minor and one coin-slot glint. One tempo throughout; the swell and the
// slow-down come from note lengths, velocities and how many voices play.
function gameOver() {
  const s = new Score({ name: "Budget exhausted", bpm: 136, bars: 13, key: "B minor", loop: false });
  s.voice("runs", { channel: 0, program: 80, volume: 96, pan: 40 });
  s.voice("lead", { channel: 1, program: 80, volume: 100, pan: 70 });
  s.voice("echo", { channel: 2, program: 80, volume: 46, pan: 100 });
  s.voice("bass", { channel: 3, program: 38, volume: 88, pan: 64, tailGap: 1 });
  s.voice("brass", { channel: 4, program: 61, volume: 78, pan: 52, tailGap: 1 });
  s.voice("trombone", { channel: 5, program: 57, volume: 84, pan: 76, tailGap: 1 });
  s.voice("bell", { channel: 6, program: 11, volume: 60, pan: 96, tailGap: 1 });
  s.voice("drums", { channel: 9, program: 0, volume: 66 });

  /** A G major stab on the downbeat, then the trombone lets the air out onto a held B: bars `bar` and `bar + 1`. */
  const womp = (bar, vel) => {
    s.add("bass", bar * 4, 0.5, pitch("G1"), vel + 10);
    for (const key of chord("G3", "M")) s.add("brass", bar * 4, 0.5, key, vel + 4);
    s.melody("trombone", bar * 4 + 1, "D4/1 C#4/1 C4/1", { vel, legato: 0.88 });
    s.melody("trombone", (bar + 1) * 4, "B3/3", { vel: vel - 4, legato: 1 });
  };
  const pump = (r) => [[0, r], [2, r + 12], [3, r], [4, r], [6, r + 7], [8, r], [10, r + 12], [11, r], [12, r], [14, r + 7]];
  const onBeats = (r) => [[0, r], [4, r + 12], [6, r], [8, r], [12, r + 7]];
  const quarters = (down) => (down ? [3, null, null, null, 2, null, null, null, 1, null, null, null, 0, null, null, null] : [0, null, null, null, 1, null, null, null, 2, null, null, null, 3, null, null, null]);
  const eighths = (down) => (down ? [3, null, 2, null, 1, null, 0, null, 2, null, 1, null, 0, null, 1, null] : [0, null, 1, null, 2, null, 3, null, 1, null, 2, null, 3, null, 4, null]);
  const rise = [0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 3, 4, 5, 4];
  const fall = [5, 4, 3, 2, 1, 0, 4, 3, 2, 1, 0, 3, 2, 1, 0, 2];

  // Bars 0-1: womp womp womp, cold.
  womp(0, 90);
  s.drums("drums", 0, { k: "x..............." });
  s.add("bass", 1 * 4, 3.8, pitch("B1"), 80);
  for (const name of ["D4", "F#4", "B4"]) s.add("brass", 1 * 4, 3.8, pitch(name), 56);
  s.arp("runs", 1, chord("B5", "m"), quarters(false), { vel: 56, gate: 0.6 });
  s.drums("drums", 1, { r: "m.......m......." });

  // Bars 2-6: the swell, down the lament bass while everything else climbs and fills in.
  const swell = [["F#", "M", "A#1"], ["D", "M", "A1"], ["G#", "dim7", "G#1"], ["G", "M", "G1"], ["F#", "M", "F#1"]];
  swell.forEach(([root, quality, low], i) => {
    const bar = 2 + i;
    const r = bassKey(low);
    const tones = chord(`${root}5`, quality);
    if (bar < 4) {
      s.arp("runs", bar, tones, eighths(false), { vel: 64 + i * 8 });
      s.steps("bass", bar, onBeats(r), { dur: 0.4, vel: 86 + i * 4 });
      s.drums("drums", bar, { k: "x.......x.......", h: "x...x...x...x...", s: bar === 3 ? "............x.x." : "................" });
    } else {
      s.arp("runs", bar, tones, rise, { vel: 76 + (bar - 4) * 5 });
      s.steps("bass", bar, pump(r), { dur: 0.22, vel: 100 });
      s.drums("drums", bar, { k: "x.....x.x.....x.", s: "....x.......x...", h: "x.x.x.x.x.x.x.x.", o: "..............o." });
    }
  });
  s.drums("drums", 4, { C: "x..............." });
  s.drums("drums", 6, { u: "........x.x.....", T: "............x.x." });

  // Bar 7: one more try. The bass climbs chromatically to the dominant, the runs climb the scale, the snare rolls up.
  s.steps("bass", 7, ["B1", "C2", "C#2", "D2", "D#2", "E2", "F2", "F#2"].map((name, i) => [i * 2, pitch(name)]), { dur: 0.42, vel: 100 });
  s.melody("runs", 7 * 4, "B5/.5 C#6/.5 D6/.5 E6/.5 F#6/.5 G6/.5 A#6/.5 B6/.5", { vel: 86, legato: 0.8 });
  s.drums("drums", 7, { s: "gggggmmmmxxxxXXX", k: "x.......x......." });

  // Bar 8: the top of the swell, a full-band B minor, and the runs start tumbling back down.
  s.drums("drums", 8, { C: "X...............", k: "x.....x.x.....x.", s: "....x.......x...", h: "x.x.x.x.x.x.x.x." });
  for (const key of chord("B3", "m")) s.add("brass", 8 * 4, 1.4, key, 100);
  s.steps("bass", 8, pump(bassKey("B1")), { dur: 0.22, vel: 104 });
  s.arp("runs", 8, chord("B5", "m"), fall, { vel: 90 });

  // Bars 9-10: back down. Eighths, then quarters; the snare and hats drop away.
  s.arp("runs", 9, chord("E5", "m"), eighths(true), { vel: 72 });
  s.steps("bass", 9, onBeats(bassKey("E1")), { dur: 0.4, vel: 90 });
  s.drums("drums", 9, { k: "x.......x.......", h: "x...x...x...x..." });
  s.arp("runs", 10, chord("F#5", "7"), quarters(true), { vel: 60, gate: 0.6 });
  s.add("bass", 10 * 4, 3.8, bassKey("F#1"), 84);
  s.drums("drums", 10, { k: "x...............", r: "x.......m......." });

  // Bars 11-12: womp womp womp again, the last B minor held, one coin-slot glint.
  womp(11, 96);
  s.drums("drums", 11, { C: "x...............", k: "x..............." });
  s.add("runs", 11 * 4, 0.5, pitch("B6"), 84);
  s.add("bass", 12 * 4, 3, pitch("B1"), 96);
  for (const name of ["D4", "F#4", "B4"]) s.add("brass", 12 * 4, 3, pitch(name), 70);
  s.drums("drums", 12, { k: "x..............." });
  s.melody("bell", 12 * 4 + 1, "B5/.5 F#6/.5 B6/1", { vel: 70 });

  // The lead enters with the swell (bar 2), peaks at bar 8 and fades out by bar 10.
  const lead = [
    [2, "C#5/2 A#4/1 F#4/1", 76], [3, "D5/1.5 C#5/.5 A4/2", 84],
    [4, "G#5/.5 B5/.5 D6/.5 F6/.5 E6/1 D6/1", 92], [5, "D6/1.5 B5/.5 G5/1 B5/1", 96], [6, "A#5/1 C#6/1 F#6/2", 100],
    [7, "C#6/2 E6/2", 100], [8, "B6/1.5 A#6/.5 B6/.5 F#6/.5 D6/1", 104],
    [9, "G6/1.5 F#6/.5 E6/1 B5/1", 88], [10, "A#5/2 C#6/1 E5/1", 74],
  ];
  for (const [bar, text, vel] of lead) s.melody("lead", bar * 4, text, { vel });
  s.echo("lead", "echo", 0.75, 0.55);
  return s;
}

/**
 * The cue table. `gain` scales the channel volumes (MIDI CC 7) so cues sit at one loudness in the shipped player;
 * it was set from the measurements in reports/audio-levels.json and is checked there.
 */
export const CUES = [
  { id: "title", build: title, gain: 1, role: "Title screen" },
  { id: "town", build: town, gain: 1, role: "Hometown and school exterior" },
  { id: "woodland", build: woodland, gain: 1, role: "Woodland path" },
  { id: "interior", build: interior, gain: 1, role: "Quiet interior (home, shop)" },
  { id: "dungeon", build: dungeon, gain: 1, role: "Dungeon, clubhouse and caves" },
  { id: "battle", build: battle, gain: 1, role: "Ordinary battle" },
  { id: "boss", build: boss, gain: 1, role: "Boss battle" },
  { id: "victory", build: victory, gain: 1, role: "Victory fanfare" },
  { id: "game-over", build: gameOver, gain: 1, role: "Game over" },
];
