// Rebuilds the BASIC DEMO! title elements: writes the SVG sources to workbench/title-elements/svg/, rasterises each
// with headless Chromium (Playwright, already a repository dev dependency) to Bitmap/title/, and writes the editable
// layout and scroller data to Misc/title/.
//
//   pnpm install && node media/basic-demo/workbench/title-elements/build-title-elements.mjs
//
// The SVG files are the editable masters; the PNGs are what the game draws. Chromium's anti-aliasing can differ
// slightly between versions, so the committed PNG hashes are recorded in the family manifest rather than asserted
// from a rebuild.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { PAD, wordSvg } from "./logo-svg.mjs";
import { GLINT, VIEW, glintSheet, rainbowRim, rainbowWave, starLayer } from "./elements-svg.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const svgDir = join(here, "svg");
const bitmapDir = join(root, "Bitmap", "title");
const miscDir = join(root, "Misc", "title");
for (const dir of [svgDir, bitmapDir, miscDir]) mkdirSync(dir, { recursive: true });

const LOGO_SCALE = 0.92;
const basic = wordSvg("BASIC", { id: "basic", scale: LOGO_SCALE });
const demo = wordSvg("DEMO!", { id: "demo", scale: LOGO_SCALE });

const sources = [
  { name: "title-logo-basic", svg: basic.svg, width: basic.width, height: basic.height },
  { name: "title-logo-demo", svg: demo.svg, width: demo.width, height: demo.height },
  {
    name: "starfield-far",
    svg: starLayer({ title: "Far stars (tiles at 640x480)", seed: 0x51a1, stars: 120, size: 1, streakMin: 3, streakMax: 6, streakShare: 0.18, colors: ["#8c9bc9", "#6f7eab", "#b4c0e6"], alpha: [0.35, 0.7] }),
    width: VIEW.width,
    height: VIEW.height,
  },
  {
    name: "starfield-mid",
    svg: starLayer({ title: "Middle stars (tiles at 640x480)", seed: 0x51a2, stars: 54, size: 1, streakMin: 6, streakMax: 14, streakShare: 0.6, colors: ["#d7e0ff", "#aebfff", "#ffffff"], alpha: [0.55, 0.9] }),
    width: VIEW.width,
    height: VIEW.height,
  },
  {
    name: "starfield-near",
    svg: starLayer({ title: "Near stars (tiles at 640x480)", seed: 0x51a3, stars: 14, size: 2, streakMin: 14, streakMax: 30, streakShare: 0.8, colors: ["#ffffff", "#e6eeff", "#cfe1ff"], alpha: [0.75, 1] }),
    width: VIEW.width,
    height: VIEW.height,
  },
  { name: "rainbow-wave", svg: rainbowWave(), width: 640, height: 96 },
  { name: "rainbow-rim", svg: rainbowRim(), width: VIEW.width, height: VIEW.height },
  { name: "glint-sheet", svg: glintSheet(), width: GLINT.size * GLINT.scales.length, height: GLINT.size },
];

const browser = await chromium.launch();
try {
  for (const source of sources) {
    writeFileSync(join(svgDir, `${source.name}.svg`), source.svg);
    const page = await browser.newPage({ viewport: { width: source.width, height: source.height }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${source.svg}</body></html>`);
    await page.screenshot({ path: join(bitmapDir, `${source.name}.png`), omitBackground: true, clip: { x: 0, y: 0, width: source.width, height: source.height } });
    await page.close();
    console.log(`wrote Bitmap/title/${source.name}.png (${source.width}x${source.height})`);
  }
} finally {
  await browser.close();
}

// ---------------------------------------------------------------------------------------------------------------
// Layout and scroller data: ordinary editable resources a title program reads.

const boasts = [
  "We spent the entire budget on this screen.",
  "Several trees. One unforgettable experience.",
  "Featuring doors that go places.",
  "Dozens of colours. Almost as many ambitions.",
  "Your next masterpiece. Some assembly required.",
  "GREETINGS TO THE WORLD BUILDERS, TILE PUSHERS, AND EVERYONE WHO STARTED WITH ONE ROOM...",
];
writeFileSync(join(miscDir, "scroller.txt"), `${boasts.join("\n")}\n`);

// Centre the visible ink, not the canvas: the shadow and extrusion padding are asymmetric.
const logoX = (width, pad) => Math.round((VIEW.width - (width - pad.left - pad.right)) / 2) - pad.left;
const logoTop = 14;
const overlap = 6;
const layout = {
  $comment: "Editable defaults for the BASIC DEMO! title elements. Positions are in the 640x480 game view. The title program decides behaviour; these values are only where the elements are drawn when nothing is moving.",
  view: VIEW,
  layers: [
    { id: "starfield-far", file: "Bitmap/title/starfield-far.png", x: 0, y: 0, w: VIEW.width, h: VIEW.height, tiles: "both", role: "background", travel: { dx: -0.25, dy: 0 } },
    { id: "starfield-mid", file: "Bitmap/title/starfield-mid.png", x: 0, y: 0, w: VIEW.width, h: VIEW.height, tiles: "both", role: "background", travel: { dx: -0.6, dy: 0 } },
    { id: "rainbow-wave", file: "Bitmap/title/rainbow-wave.png", x: 0, y: 200, w: 640, h: 96, tiles: "horizontal", role: "wave", travel: { dx: -1.2, dy: 0 } },
    { id: "starfield-near", file: "Bitmap/title/starfield-near.png", x: 0, y: 0, w: VIEW.width, h: VIEW.height, tiles: "both", role: "foreground", travel: { dx: -1.4, dy: 0 } },
    { id: "title-logo-basic", file: "Bitmap/title/title-logo-basic.png", x: logoX(basic.width, PAD), y: logoTop, w: basic.width, h: basic.height, role: "logo" },
    { id: "title-logo-demo", file: "Bitmap/title/title-logo-demo.png", x: logoX(demo.width, PAD), y: logoTop + basic.height - overlap, w: demo.width, h: demo.height, role: "logo" },
    { id: "rainbow-rim", file: "Bitmap/title/rainbow-rim.png", x: 0, y: 0, w: VIEW.width, h: VIEW.height, role: "frame" },
  ],
  glints: {
    sheet: "Bitmap/title/glint-sheet.png",
    frameSize: GLINT.size,
    frames: GLINT.scales.length,
    note: "Frame 0 is the first, smallest sparkle; frame 3 the largest. Play frames 0..7 once per glint.",
    anchors: [
      { id: "basic-b-top", x: logoX(basic.width, PAD) + PAD.left + 6, y: logoTop + PAD.top + 4 },
      { id: "demo-bang", x: logoX(demo.width, PAD) + demo.width - PAD.right - 8, y: logoTop + basic.height - overlap + PAD.top + 74 },
    ],
  },
  wave: { periodPx: 320, amplitudePx: 24, tileWidthPx: 640, note: "The tile repeats every 640 px, so draw it at x and x + 640 while it travels." },
  rainbow: { stops: ["#ff4d6d", "#ffb13d", "#f4ee4a", "#43e69b", "#3ec9ff", "#8b6bff", "#ff5ad1"], note: "Hue order of the wave, rim and logo sheen, for script-drawn effects that should match." },
  music: { file: "Media/music/title.mid", bpm: 136, soundFont: "media/soundfonts/TK-16.sf2", loop: true },
  scroller: { file: "Misc/title/scroller.txt", y: 358, note: "One message per line. The last line is the greeting; the title program may show it last." },
  subtitle: { text: "The Main MacGuffin Is Missin\u2019!", note: "Stationary, drawn by the game's own text, with the New Game, Continue, Settings and Quit controls." },
  reducedMotion: { note: "With reduced motion, draw every layer once at its x/y with no travel and no glints; the composition stays readable." },
};
writeFileSync(join(miscDir, "title-elements.json"), `${JSON.stringify(layout, null, 2)}\n`);
console.log("wrote Misc/title/title-elements.json and scroller.txt");
