// Builds the chrome lettering SVG: an extruded dark body, a light-to-dark chrome face with a horizon band, bevel lines
// and a faint rainbow sheen. All paint is gradients and strokes, so the SVG scales to any size and every colour is an
// ordinary attribute a creator can edit.

import { GLYPH_HEIGHT, STROKE, layoutWord } from "./glyphs.mjs";

export const SKEW = -9; // degrees, italic lean
export const DEPTH = 13;
export { PAD }; // extrusion steps
const STEP_X = -0.55;
const STEP_Y = 1;
// Room for the extrusion and the blurred drop shadow around the face, per side.
const PAD = { left: 18, top: 16, right: 28, bottom: 36 };

/** One word as a standalone SVG document. Returns { svg, width, height }. */
export function wordSvg(word, { id = word.toLowerCase(), scale = 1 } = {}) {
  const { letters, width } = layoutWord(word);
  const lean = Math.tan((-SKEW * Math.PI) / 180) * GLYPH_HEIGHT;
  const extrudeX = Math.abs(STEP_X) * DEPTH;
  const left = PAD.left + extrudeX;
  // The skew moves the top right by `lean` and the bottom left by the same amount.
  const boxW = Math.ceil(PAD.left + extrudeX + lean + width + lean + PAD.right);
  const boxH = Math.ceil(PAD.top + GLYPH_HEIGHT + DEPTH * STEP_Y + PAD.bottom);
  const paths = letters.map((letter) => `<path transform="translate(${letter.x} 0)" d="${letter.path}"/>`).join("");
  const strokes = (extra = "") => `<g fill="none" stroke-linejoin="bevel" stroke-linecap="butt" ${extra}>${paths}</g>`;
  const top = 0;
  const bottom = GLYPH_HEIGHT;
  const copies = [];
  for (let i = DEPTH; i >= 1; i -= 1) {
    copies.push(`<g transform="translate(${(STEP_X * i).toFixed(2)} ${(STEP_Y * i).toFixed(2)})" stroke="url(#${id}-body)" stroke-width="${STROKE}">${strokes()}</g>`);
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(boxW * scale)}" height="${Math.round(boxH * scale)}" viewBox="0 0 ${boxW} ${boxH}">
  <title>${word} chrome lettering</title>
  <defs>
    <linearGradient id="${id}-chrome" gradientUnits="userSpaceOnUse" x1="0" y1="${top}" x2="0" y2="${bottom}">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="0.16" stop-color="#e8eefb"/>
      <stop offset="0.38" stop-color="#9eacc8"/>
      <stop offset="0.49" stop-color="#4b566f"/>
      <stop offset="0.5" stop-color="#1c2335"/>
      <stop offset="0.54" stop-color="#bfc9df"/>
      <stop offset="0.74" stop-color="#f4f7fd"/>
      <stop offset="1" stop-color="#8e9ab4"/>
    </linearGradient>
    <linearGradient id="${id}-body" gradientUnits="userSpaceOnUse" x1="0" y1="${top}" x2="0" y2="${bottom + DEPTH}">
      <stop offset="0" stop-color="#59647e"/>
      <stop offset="0.55" stop-color="#262d40"/>
      <stop offset="1" stop-color="#0b0e18"/>
    </linearGradient>
    <linearGradient id="${id}-sheen" gradientUnits="userSpaceOnUse" x1="${-lean}" y1="0" x2="${width}" y2="${GLYPH_HEIGHT}">
      <stop offset="0.00" stop-color="#ff4d6d"/>
      <stop offset="0.17" stop-color="#ffb13d"/>
      <stop offset="0.33" stop-color="#f4ee4a"/>
      <stop offset="0.50" stop-color="#43e69b"/>
      <stop offset="0.67" stop-color="#3ec9ff"/>
      <stop offset="0.83" stop-color="#8b6bff"/>
      <stop offset="1.00" stop-color="#ff5ad1"/>
    </linearGradient>
    <mask id="${id}-face" maskUnits="userSpaceOnUse" x="${-lean - 20}" y="-20" width="${width + lean + 40}" height="${GLYPH_HEIGHT + 40}">
      <g stroke="#fff" stroke-width="${STROKE}">${strokes()}</g>
    </mask>
    <filter id="${id}-shadow" x="-10%" y="-10%" width="125%" height="140%">
      <feGaussianBlur stdDeviation="3.2"/>
    </filter>
  </defs>
  <g transform="translate(${left + lean} 0)">
    <g transform="translate(0 ${PAD.top}) skewX(${SKEW})">
      <g opacity="0.55" filter="url(#${id}-shadow)" transform="translate(6 ${DEPTH + 5})" stroke="#000" stroke-width="${STROKE + 4}">${strokes()}</g>
      ${copies.join("\n      ")}
      <g stroke="#070a12" stroke-width="${STROKE + 6}">${strokes()}</g>
      <g stroke="url(#${id}-chrome)" stroke-width="${STROKE}">${strokes()}</g>
      <rect x="${-lean - 20}" y="-20" width="${width + lean + 40}" height="${GLYPH_HEIGHT + 40}" fill="url(#${id}-sheen)" opacity="0.34" mask="url(#${id}-face)" style="mix-blend-mode:screen"/>
      <g stroke="#ffffff" stroke-opacity="0.5" stroke-width="${(STROKE * 0.2).toFixed(1)}" transform="translate(-3.4 -3.4)">${strokes()}</g>
      <g stroke="#141a29" stroke-opacity="0.3" stroke-width="${(STROKE * 0.24).toFixed(1)}" transform="translate(4.2 4.2)">${strokes()}</g>
    </g>
  </g>
</svg>`;
  return { svg, width: Math.round(boxW * scale), height: Math.round(boxH * scale) };
}
