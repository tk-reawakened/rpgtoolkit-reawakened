const encodeVlq = (value) => {
  const bytes = [value & 0x7f];
  for (let remaining = value >>> 7; remaining > 0; remaining >>>= 7) {
    bytes.unshift((remaining & 0x7f) | 0x80);
  }
  return bytes;
};

/** A two-second authored loop with a 125 ms SF3 note-on cadence for native capture windows. */
export function createCausalSf3ProofMidi() {
  const track = [
    ...encodeVlq(0), 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
    ...encodeVlq(0), 0xc0, 0x00,
  ];
  const notes = [60, 62, 64, 65, 67, 69, 71, 72];
  for (let index = 0; index < 16; index += 1) {
    const note = notes[index % notes.length];
    track.push(...encodeVlq(index === 0 ? 0 : 0), 0x90, note, 100);
    track.push(...encodeVlq(120), 0x80, note, 64);
  }
  track.push(...encodeVlq(0), 0xff, 0x2f, 0x00);
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0];
  const trackHeader = [0x4d, 0x54, 0x72, 0x6b,
    (track.length >>> 24) & 0xff, (track.length >>> 16) & 0xff, (track.length >>> 8) & 0xff, track.length & 0xff];
  return Uint8Array.from([...header, ...trackHeader, ...track]);
}
