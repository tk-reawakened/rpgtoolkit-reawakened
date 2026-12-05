// The eighteen BASIC DEMO! sound effects, synthesised from formulas: oscillators, shaped noise from a fixed-seed
// xorshift generator, envelopes and two-pole filters. No recording, sample or third-party waveform is read.
// Output is mono 16-bit PCM at 44.1 kHz, normalised to a stated peak.

export const RATE = 44100;
const TAU = 2 * Math.PI;

/** Fixed-seed noise in -1..1 (xorshift32). A new generator per effect keeps every file independent. */
class Noise {
  constructor(seed) {
    this.state = seed >>> 0 || 1;
  }
  next() {
    let x = this.state;
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    this.state = x;
    return (x / 4294967296) * 2 - 1;
  }
}

/** RBJ biquad, one channel. kind: "lp" | "hp" | "bp". */
class Biquad {
  constructor(kind, hz, q = 0.707) {
    const w = (TAU * hz) / RATE;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    let b0, b1, b2;
    if (kind === "lp") [b0, b1, b2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
    else if (kind === "hp") [b0, b1, b2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2];
    else [b0, b1, b2] = [alpha, 0, -alpha];
    const a0 = 1 + alpha;
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
  run(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }
}

/** A phase-accumulating oscillator, so a changing frequency glides without clicks. */
class Osc {
  constructor() {
    this.phase = 0;
  }
  step(hz) {
    this.phase += hz / RATE;
    this.phase -= Math.floor(this.phase);
    return this.phase;
  }
}

const sine = (p) => Math.sin(TAU * p);
const square = (p, duty = 0.5) => (p < duty ? 1 : -1);
const triangle = (p) => 4 * Math.abs(p - 0.5) - 1;
const saw = (p) => 2 * p - 1;
/** Fast attack, exponential decay. */
const pluck = (t, decay, attack = 0.002) => (t < 0 ? 0 : t < attack ? t / attack : Math.exp(-(t - attack) / decay));
const hz = (note) => 440 * 2 ** ((note - 69) / 12);
const lerp = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));

/** Render `seconds` of the sample function, which receives (t, n). */
function render(seconds, fn) {
  const count = Math.round(seconds * RATE);
  const out = new Float64Array(count);
  for (let n = 0; n < count; n += 1) out[n] = fn(n / RATE, n);
  return out;
}

/** A bell-like partial set: fundamental, an octave, and an inharmonic partial that fades fastest. */
const bell = (osc, f, t, decay) =>
  (sine(osc[0].step(f)) + 0.35 * sine(osc[1].step(f * 2.01)) + 0.18 * sine(osc[2].step(f * 3.02))) * pluck(t, decay);

const bellSet = () => [new Osc(), new Osc(), new Osc()];

const SOUNDS = {
  // -- navigation -------------------------------------------------------------------------------------------------
  "ui-move": () => {
    const o = new Osc();
    return render(0.07, (t) => square(o.step(1040), 0.25) * pluck(t, 0.018, 0.001) * 0.8);
  },
  "ui-confirm": () => {
    const o = new Osc();
    return render(0.17, (t) => square(o.step(t < 0.07 ? 660 : 990), 0.5) * (t < 0.07 ? pluck(t, 0.04) : pluck(t - 0.07, 0.06)));
  },
  "ui-cancel": () => {
    const o = new Osc();
    return render(0.17, (t) => triangle(o.step(t < 0.07 ? 740 : 494)) * (t < 0.07 ? pluck(t, 0.04) : pluck(t - 0.07, 0.07)));
  },
  "ui-denied": () => {
    const o = new Osc();
    const filter = new Biquad("lp", 900);
    return render(0.3, (t) => {
      const k = t % 0.15;
      const gate = Math.min(1, k / 0.004) * Math.min(1, Math.max(0, (0.12 - k) / 0.02));
      return filter.run(saw(o.step(t < 0.15 ? 138 : 116))) * gate * pluck(k, 0.12, 0.004);
    });
  },
  // -- quest events -----------------------------------------------------------------------------------------------
  "quest-update": () => {
    const notes = [659.25, 783.99, 987.77];
    const sets = notes.map(bellSet);
    return render(0.75, (t) =>
      notes.reduce((sum, f, i) => (t >= i * 0.12 ? sum + bell(sets[i], f, t - i * 0.12, 0.2) * 0.6 : sum), 0),
    );
  },
  "quest-complete": () => {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const sets = notes.map(bellSet);
    const chord = notes.map(() => new Osc());
    return render(1.4, (t) => {
      let v = 0;
      notes.forEach((f, i) => {
        if (t >= i * 0.1) v += square(sets[i][0].step(f), 0.35) * pluck(t - i * 0.1, 0.12) * 0.28;
      });
      if (t >= 0.42) {
        const k = t - 0.42;
        const vib = 1 + 0.004 * sine(5.5 * k);
        notes.forEach((f, i) => {
          v += (triangle(chord[i].step(f * vib)) * 0.4 + 0.12 * sine(chord[i].phase * 2)) * pluck(k, 0.42, 0.01);
        });
      }
      return v;
    });
  },
  // -- pickups ----------------------------------------------------------------------------------------------------
  "item-pickup": () => {
    const o = new Osc();
    return render(0.32, (t) => {
      const f = t < 0.08 ? lerp(880, 1318.5, t / 0.08) : 1318.5;
      const p = o.step(f);
      return (sine(p) + 0.3 * sine(p * 2 - Math.floor(p * 2))) * (t < 0.08 ? pluck(t, 0.2) : pluck(t - 0.08, 0.09)) * 0.8;
    });
  },
  "treasure-reward": () => {
    const run = [1046.5, 1174.66, 1318.51, 1567.98, 1760, 2093];
    const sets = run.map(() => new Osc());
    const chord = [bellSet(), bellSet(), bellSet()];
    const noise = new Noise(0x7ea5);
    const hp = new Biquad("hp", 6000);
    return render(1.1, (t) => {
      let v = 0;
      run.forEach((f, i) => {
        if (t >= i * 0.065) v += triangle(sets[i].step(f)) * pluck(t - i * 0.065, 0.1) * 0.35;
      });
      if (t >= 0.4) {
        [1046.5, 1318.51, 1567.98].forEach((f, i) => {
          v += bell(chord[i], f, t - 0.4, 0.3) * 0.4;
        });
      }
      const sparkle = hp.run(noise.next()) * (t % 0.09 < 0.004 ? 1 : 0) * pluck(t, 0.5) * 0.5;
      return v + sparkle;
    });
  },
  // -- doors and chests -------------------------------------------------------------------------------------------
  "door-open": () => {
    const o = new Osc();
    const vib = new Osc();
    const noise = new Noise(0xd00f);
    const band = new Biquad("bp", 950, 3);
    const click = new Biquad("hp", 2500);
    const thump = new Osc();
    return render(0.85, (t) => {
      const creak = t < 0.6 ? Math.min(1, t / 0.08) * Math.min(1, (0.6 - t) / 0.1) : 0;
      const f = (95 + 130 * Math.sin(Math.PI * Math.min(1, t / 0.6)) ** 1.2) * (1 + 0.04 * sine(vib.step(17)));
      let v = (band.run(saw(o.step(f))) * 1.4 + band.run(noise.next()) * 0.5) * creak;
      if (t >= 0.62) {
        const k = t - 0.62;
        v += click.run(noise.next()) * pluck(k, 0.004, 0.0005) * 1.2 + sine(thump.step(lerp(160, 90, k / 0.1))) * pluck(k, 0.05, 0.001) * 0.7;
      }
      return v;
    });
  },
  "door-close": () => {
    const o = new Osc();
    const noise = new Noise(0xc105e);
    const low = new Biquad("lp", 420);
    const click = new Biquad("hp", 2000);
    return render(0.4, (t) => {
      const f = lerp(150, 45, t / 0.14);
      return sine(o.step(f)) * pluck(t, 0.09, 0.001) * 1.1 + low.run(noise.next()) * pluck(t, 0.05, 0.001) * 1.4 + click.run(noise.next()) * pluck(t, 0.003, 0.0004) * 0.6;
    });
  },
  "chest-open": () => {
    const o = new Osc();
    const vib = new Osc();
    const noise = new Noise(0xc4e57);
    const band = new Biquad("bp", 1300, 3);
    const notes = [1046.5, 1318.51, 1567.98, 2093];
    const sets = notes.map(bellSet);
    const hp = new Biquad("hp", 7000);
    return render(1.15, (t) => {
      const creak = t < 0.34 ? Math.min(1, t / 0.05) * Math.min(1, (0.34 - t) / 0.08) : 0;
      const f = (150 + 150 * Math.min(1, t / 0.34)) * (1 + 0.05 * sine(vib.step(23)));
      let v = (band.run(saw(o.step(f))) * 1.1 + band.run(noise.next()) * 0.4) * creak;
      notes.forEach((f2, i) => {
        const start = 0.34 + i * 0.09;
        if (t >= start) v += bell(sets[i], f2, t - start, 0.28) * 0.42;
      });
      v += hp.run(noise.next()) * (t >= 0.34 && t % 0.07 < 0.003 ? 1 : 0) * pluck(t - 0.34, 0.4) * 0.4;
      return v;
    });
  },
  // -- footsteps: one short, quiet hit per surface ----------------------------------------------------------------
  "footstep-grass": () => {
    const noise = new Noise(0x6a55);
    const band = new Biquad("bp", 2400, 0.9);
    const soft = new Biquad("lp", 5200);
    return render(0.14, (t) => soft.run(band.run(noise.next())) * pluck(t, 0.032, 0.008) * 2.2);
  },
  "footstep-stone": () => {
    const noise = new Noise(0x57017e);
    const click = new Biquad("hp", 2800);
    const ring = new Biquad("bp", 1250, 6);
    const body = new Osc();
    return render(0.12, (t) => {
      const n = noise.next();
      return click.run(n) * pluck(t, 0.007, 0.0004) * 0.9 + ring.run(n) * pluck(t, 0.03, 0.0004) * 1.6 + sine(body.step(190)) * pluck(t, 0.02, 0.001) * 0.7;
    });
  },
  "footstep-wood": () => {
    const noise = new Noise(0x300d);
    const knock = new Biquad("bp", 480, 4);
    const knock2 = new Biquad("bp", 760, 5);
    const body = new Osc();
    return render(0.16, (t) => {
      const n = noise.next();
      return sine(body.step(lerp(135, 92, t / 0.05))) * pluck(t, 0.035, 0.001) * 1.0 + knock.run(n) * pluck(t, 0.04, 0.0006) * 1.5 + knock2.run(n) * pluck(t, 0.025, 0.0006) * 1.0;
    });
  },
  // -- combat -----------------------------------------------------------------------------------------------------
  "combat-hit": () => {
    const o = new Osc();
    const noise = new Noise(0x417);
    const lp = new Biquad("lp", 3200);
    return render(0.3, (t) => {
      const f = lerp(260, 70, t / 0.12);
      return lp.run(noise.next()) * pluck(t, 0.045, 0.001) * 1.2 + square(o.step(f), 0.4) * pluck(t, 0.07, 0.001) * 0.7;
    });
  },
  "combat-heal": () => {
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    const sets = notes.map(() => new Osc());
    const pad = notes.map(() => new Osc());
    const vib = new Osc();
    return render(1.0, (t) => {
      let v = 0;
      notes.forEach((f, i) => {
        const start = i * 0.085;
        if (t >= start) v += triangle(sets[i].step(f)) * pluck(t - start, 0.07) * 0.32;
      });
      if (t >= 0.3) {
        const k = t - 0.3;
        const wobble = 1 + 0.006 * sine(vib.step(6));
        [523.25, 783.99, 1046.5].forEach((f, i) => {
          v += sine(pad[i].step(f * wobble)) * pluck(k, 0.3, 0.05) * 0.3;
        });
      }
      return v;
    });
  },
  "combat-lightning": () => {
    const o = new Osc();
    const boom = new Osc();
    const noise = new Noise(0x11407);
    const hp = new Biquad("hp", 1800);
    const gate = new Noise(0x9a7e);
    let open = 0;
    return render(0.62, (t, n) => {
      if (n % 66 === 0) open = gate.next() > -0.2 ? 1 : 0;
      const sweep = saw(o.step(lerp(3200, 260, (t / 0.28) ** 0.7))) * pluck(t, 0.12, 0.001) * 0.5;
      const crackle = hp.run(noise.next()) * open * pluck(t, 0.17, 0.001) * 1.1;
      const thud = sine(boom.step(lerp(95, 45, t / 0.25))) * pluck(t, 0.14, 0.004) * 0.9;
      return sweep + crackle + thud;
    });
  },
  "combat-defeat": () => {
    const o = new Osc();
    const noise = new Noise(0xdefea7);
    const lp = new Biquad("lp", 1800);
    const wob = new Osc();
    return render(0.85, (t) => {
      const f = lerp(440, 52, (t / 0.7) ** 0.8) * (1 + 0.03 * sine(wob.step(11)));
      const amp = Math.max(0, 1 - t / 0.8);
      return lp.run(square(o.step(f), 0.45)) * amp * 0.9 + lp.run(noise.next()) * pluck(t, 0.08, 0.001) * 0.5;
    });
  },
};

/**
 * What each effect is for, how loud it should sit and whether it repeats. Footsteps and cursor sounds fire many
 * times a second, so they sit lower than one-off events; `peakDb` is the normalised sample peak.
 */
export const EFFECTS = [
  { id: "ui-move", group: "navigation", purpose: "Cursor or focus moves to the next entry in a menu or on the phone.", peakDb: -10 },
  { id: "ui-confirm", group: "navigation", purpose: "A choice is confirmed.", peakDb: -6 },
  { id: "ui-cancel", group: "navigation", purpose: "A screen or choice is backed out of.", peakDb: -7 },
  { id: "ui-denied", group: "navigation", purpose: "An action is refused (disabled entry, nothing to use, blocked save).", peakDb: -6 },
  { id: "quest-update", group: "quest", purpose: "A phone message arrives or the objective changes.", peakDb: -4 },
  { id: "quest-complete", group: "quest", purpose: "A quest or the whole adventure is completed.", peakDb: -3 },
  { id: "item-pickup", group: "pickup", purpose: "An ordinary item (herb, potion, lunch) is picked up.", peakDb: -5 },
  { id: "treasure-reward", group: "pickup", purpose: "A rare reward (chest pendant, equipment) is received.", peakDb: -3 },
  { id: "door-open", group: "door-chest", purpose: "A door opens before a board change.", peakDb: -5 },
  { id: "door-close", group: "door-chest", purpose: "A door shuts behind the party.", peakDb: -5 },
  { id: "chest-open", group: "door-chest", purpose: "A chest is opened.", peakDb: -4 },
  { id: "footstep-grass", group: "footstep", purpose: "One footfall on grass, soil or woodland floor.", peakDb: -14 },
  { id: "footstep-stone", group: "footstep", purpose: "One footfall on paving, road, tile or cave stone.", peakDb: -12 },
  { id: "footstep-wood", group: "footstep", purpose: "One footfall on a wooden floor or boards.", peakDb: -12 },
  { id: "combat-hit", group: "combat", purpose: "A basic attack lands.", peakDb: -4 },
  { id: "combat-heal", group: "combat", purpose: "A heal or support move restores an ally.", peakDb: -4 },
  { id: "combat-lightning", group: "combat", purpose: "A lightning special hits one or several targets.", peakDb: -3 },
  { id: "combat-defeat", group: "combat", purpose: "A fighter or enemy is knocked out.", peakDb: -4 },
];

/** Mono 16-bit samples for one effect: a 1 ms fade in, a 12 ms fade out and a normalised peak. */
export function renderEffect(effect) {
  const make = SOUNDS[effect.id];
  if (make === undefined) throw new Error(`no synthesiser for ${effect.id}`);
  const raw = make();
  const fadeIn = Math.round(0.001 * RATE);
  const fadeOut = Math.round(0.012 * RATE);
  let peak = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (i < fadeIn) raw[i] *= i / fadeIn;
    const left = raw.length - 1 - i;
    if (left < fadeOut) raw[i] *= left / fadeOut;
    peak = Math.max(peak, Math.abs(raw[i]));
  }
  const scale = (10 ** (effect.peakDb / 20) * 32767) / peak;
  const pcm = new Int16Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(raw[i] * scale)));
  return pcm;
}

/** A canonical 44-byte-header PCM WAV. */
export function wavBytes(pcm) {
  const data = pcm.length * 2;
  const out = new Uint8Array(44 + data);
  const view = new DataView(out.buffer);
  const tag = (offset, text) => [...text].forEach((c, i) => (out[offset + i] = c.charCodeAt(0)));
  tag(0, "RIFF");
  view.setUint32(4, 36 + data, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, data, true);
  pcm.forEach((sample, i) => view.setInt16(44 + i * 2, sample, true));
  return out;
}
