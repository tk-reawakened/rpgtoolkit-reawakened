// Per-cue levels, set from the measurements in music-sound-title/reports/audio-levels.json so that every cue sits at one
// loudness through the shipped TK-16 Classic path (loudest 400 ms window near -22 dBFS RMS, peaks below -5 dBFS).
// `volumeScale` multiplies the channel volumes (MIDI CC 7) after the loudest channel is set to 127 (so at most 1);
// `velocityScale` multiplies every note velocity (clamped to 127).
export const GAINS = {
  title: { volumeScale: 1, velocityScale: 1 },
  town: { volumeScale: 1, velocityScale: 1.18 },
  woodland: { volumeScale: 1, velocityScale: 1.15 },
  interior: { volumeScale: 1, velocityScale: 1.45 },
  dungeon: { volumeScale: 1, velocityScale: 1.12 },
  battle: { volumeScale: 1, velocityScale: 1 },
  boss: { volumeScale: 0.88, velocityScale: 1 },
  victory: { volumeScale: 1, velocityScale: 1 },
  "game-over": { volumeScale: 0.89, velocityScale: 1 }, // set here (not in music-sound-title): loudest 400 ms window -21.9 dBFS RMS, peak -10.2 dBFS through TK-16 Classic
};
