// The remaining title elements as SVG documents: starfield layers, the rainbow wave tile, the rainbow rim and the glint
// frames. Randomness is a fixed-seed generator, so a rebuild draws the same stars.

export const VIEW = { width: 640, height: 480 };

/** mulberry32: small deterministic generator. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const svgOpen = (w, h, title) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" shape-rendering="crispEdges">\n  <title>${title}</title>\n`;

/**
 * A starfield layer that tiles in both directions. `stars` points of `size` pixels, some drawn as horizontal streaks of
 * `streak` pixels (the direction the title scrolls them). A star that crosses an edge is drawn again on the far edge.
 */
export function starLayer({ title, seed, stars, size, streakMin, streakMax, streakShare, colors, alpha }) {
  const next = rng(seed);
  const out = [svgOpen(VIEW.width, VIEW.height, title)];
  for (let i = 0; i < stars; i += 1) {
    const x = Math.floor(next() * VIEW.width);
    const y = Math.floor(next() * VIEW.height);
    const color = colors[Math.floor(next() * colors.length)];
    const length = next() < streakShare ? Math.round(streakMin + next() * (streakMax - streakMin)) : size;
    const opacity = (alpha[0] + next() * (alpha[1] - alpha[0])).toFixed(2);
    for (const dx of [0, -VIEW.width]) {
      for (const dy of [0, -VIEW.height]) {
        const px = x + dx;
        const py = y + dy;
        if (px + length > 0 && py + size > 0) out.push(`  <rect x="${px}" y="${py}" width="${length}" height="${size}" fill="${color}" fill-opacity="${opacity}"/>`);
      }
    }
  }
  out.push("</svg>\n");
  return out.join("\n");
}

const hue = (turns) => `hsl(${Math.round(((turns % 1) + 1) % 1 * 360)} 100% 62%)`;

/** A wavy rainbow ribbon that repeats every 640 px: two sine periods, hue running once around the full width. */
export function rainbowWave({ width = 640, height = 96, amplitude = 24, periods = 2, thickness = 6 } = {}) {
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`, "  <title>Rainbow wave tile (repeats every 640 px)</title>"];
  const y = (x) => height / 2 + amplitude * Math.sin((2 * Math.PI * periods * x) / width);
  const segment = 4;
  out.push('  <defs><filter id="glow" x="-5%" y="-40%" width="110%" height="180%"><feGaussianBlur stdDeviation="4"/></filter></defs>');
  const lines = (stroke, op, color = null) => {
    const rows = [];
    for (let x = -12; x < width + 12; x += segment) {
      const x2 = x + segment;
      const turns = ((x + segment / 2) / width + 1) % 1;
      rows.push(`<line x1="${x}" y1="${y(x).toFixed(2)}" x2="${x2}" y2="${y(x2).toFixed(2)}" stroke="${color ?? hue(turns)}" stroke-width="${stroke}" stroke-linecap="round" stroke-opacity="${op}"/>`);
    }
    return rows.join("\n    ");
  };
  out.push(`  <g filter="url(#glow)">\n    ${lines(thickness * 3.4, 0.55)}\n  </g>`);
  out.push(`  <g>\n    ${lines(thickness, 1)}\n  </g>`);
  out.push(`  <g>\n    ${lines(thickness * 0.3, 0.75, "#ffffff")}\n  </g>`);
  out.push("</svg>\n");
  return out.join("\n");
}

/** The rainbow rim: hue runs once around a 4 px frame that follows the 640x480 view's edge. */
export function rainbowRim({ width = VIEW.width, height = VIEW.height, thickness = 4 } = {}) {
  const out = [svgOpen(width, height, "Rainbow rim (640x480 frame)")];
  const t = thickness;
  const perimeter = 2 * (width + height) - 4 * t;
  const block = 4;
  const colour = (distance) => hue(distance / perimeter);
  let d = 0;
  for (let x = 0; x < width; x += block) out.push(`  <rect x="${x}" y="0" width="${Math.min(block, width - x)}" height="${t}" fill="${colour(d + x)}"/>`);
  d += width;
  for (let y = t; y < height; y += block) out.push(`  <rect x="${width - t}" y="${y}" width="${t}" height="${Math.min(block, height - y)}" fill="${colour(d + y - t)}"/>`);
  d += height - t;
  for (let x = width - t - 1; x >= 0; x -= block) out.push(`  <rect x="${Math.max(0, x - block + 1)}" y="${height - t}" width="${Math.min(block, x + 1)}" height="${t}" fill="${colour(d + (width - t - x))}"/>`);
  d += width - t;
  for (let y = height - t - 1; y >= t; y -= block) out.push(`  <rect x="0" y="${Math.max(t, y - block + 1)}" width="${t}" height="${Math.min(block, y - t + 1)}" fill="${colour(d + (height - t - y))}"/>`);
  out.push("</svg>\n");
  return out.join("\n");
}

/** Four-point glint at progress `scale` (0..1) inside a size x size cell. */
function glint(size, scale, offset) {
  const c = size / 2;
  const long = (size / 2 - 1) * scale;
  const short = long * 0.55;
  const thin = Math.max(0.6, 2.2 * scale);
  const star = [
    [c, c - long], [c + thin, c - thin], [c + long, c], [c + thin, c + thin],
    [c, c + long], [c - thin, c + thin], [c - long, c], [c - thin, c - thin],
  ];
  const diagonal = [
    [c + short * 0.72, c - short * 0.72], [c + thin * 0.7, c], [c + short * 0.72, c + short * 0.72], [c, c + thin * 0.7],
    [c - short * 0.72, c + short * 0.72], [c - thin * 0.7, c], [c - short * 0.72, c - short * 0.72], [c, c - thin * 0.7],
  ];
  const points = (list) => list.map(([x, y]) => `${(x + offset).toFixed(2)},${y.toFixed(2)}`).join(" ");
  return `  <g>
    <circle cx="${c + offset}" cy="${c}" r="${(size * 0.42 * scale).toFixed(2)}" fill="url(#halo)"/>
    <polygon points="${points(diagonal)}" fill="#bcd7ff" fill-opacity="0.55"/>
    <polygon points="${points(star)}" fill="#ffffff"/>
    <circle cx="${c + offset}" cy="${c}" r="${(size * 0.07 * scale + 0.4).toFixed(2)}" fill="#ffffff"/>
  </g>`;
}

/** A horizontal sheet of glint frames, each `size` x `size`, growing then fading. */
export const GLINT = { size: 48, scales: [0.12, 0.38, 0.68, 1, 0.82, 0.56, 0.32, 0.1] };
export function glintSheet() {
  const { size, scales } = GLINT;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${size * scales.length}" height="${size}" viewBox="0 0 ${size * scales.length} ${size}">`];
  out.push("  <title>Glint frames: a four-point sparkle growing and fading</title>");
  out.push('  <defs><radialGradient id="halo"><stop offset="0" stop-color="#ffffff" stop-opacity="0.9"/><stop offset="1" stop-color="#9cc7ff" stop-opacity="0"/></radialGradient></defs>');
  scales.forEach((scale, i) => out.push(glint(size, scale, i * size)));
  out.push("</svg>\n");
  return out.join("\n");
}
