// The home interior, drawn by rule: a 20 by 15 grid of 32 px cells (640 by 480). Everything is plain geometry and fixed
// hashed texture, so the recipe is the whole source of the art. It is original work for this project.

import { Canvas, hash01, mod, rgb, shade } from "./canvas.mjs";

export const CELL = 32;
export const COLUMNS = 20;
export const ROWS = 15;

const C = {
  ceiling: rgb("#3a2a38"),
  crown: rgb("#8c6052"),
  crownDark: rgb("#5c3c34"),
  plaster: rgb("#ead9c2"),
  stripe: rgb("#f1e3cf"),
  rail: rgb("#c4967a"),
  panel: rgb("#5a9a98"),
  panelLight: rgb("#78b4ae"),
  panelDark: rgb("#3e7474"),
  skirting: rgb("#6e483a"),
  woodA: rgb("#b88454"),
  woodB: rgb("#a97748"),
  woodC: rgb("#c4915f"),
  seam: rgb("#85583a"),
  trim: rgb("#5c3e34"),
  trimLight: rgb("#8c6454"),
  white: rgb("#f6f2e8"),
  glassTop: rgb("#96cdeb"),
  glassBottom: rgb("#c4e4f4"),
  mauve: rgb("#8c628c"),
  mauveLight: rgb("#a67ca4"),
  mauveDark: rgb("#684468"),
  matTeal: rgb("#3fa0a0"),
  matDark: rgb("#2a7078"),
  matLight: rgb("#7cd0c4"),
  rugCream: rgb("#efe0bf"),
  rugOrange: rgb("#d98a44"),
  rugTeal: rgb("#4c9a9a"),
  leaf: rgb("#3e8a48"),
  leafLight: rgb("#68b45c"),
  leafDark: rgb("#2a6038"),
  pot: rgb("#b4623c"),
  potDark: rgb("#8a4428"),
  shelf: rgb("#7a5240"),
  fridge: rgb("#cfe6ee"),
  fridgeDark: rgb("#8fb0bc"),
  glow: rgb("#6ec6ff"),
  counter: rgb("#d8c8b0"),
  step: rgb("#c28c58"),
  riser: rgb("#8c5c3c"),
  dark: rgb("#2a1e2a"),
};

/** Darken (or lighten) a rectangle already on the canvas without touching its texture. */
function tint(canvas, x, y, w, h, amount) {
  for (let j = y; j < y + h; j += 1) {
    for (let i = x; i < x + w; i += 1) canvas.set(i, j, shade(canvas.get(i, j), amount));
  }
}

function drawFloor(canvas) {
  // Boards run left to right. A board is 8 px tall; its butt joint is at a fixed offset per row so a 32 px cell repeats.
  canvas.paint(32, 96, 576, 352, (x, y) => {
    const row = mod(y, 32) >> 3;
    const local = mod(y, 8);
    const joint = [5, 21, 13, 29][row];
    const along = mod(x - joint, 32);
    const base = [C.woodA, C.woodB, C.woodC, C.woodB][row];
    if (local === 7 || along === 0) return C.seam;
    const grain = hash01(mod(x, 32), mod(y, 32), 3);
    let colour = base;
    if (grain > 0.86) colour = shade(base, 12);
    else if (grain < 0.1) colour = shade(base, -10);
    if (local === 0) colour = shade(colour, 8);
    return colour;
  });
}

function drawWalls(canvas) {
  // Row 0: ceiling gap and crown moulding.
  canvas.rect(0, 0, 640, 32, C.ceiling);
  canvas.rect(0, 22, 640, 4, C.crown);
  canvas.rect(0, 26, 640, 6, C.crownDark);
  canvas.rect(0, 22, 640, 1, shade(C.crown, 24));
  // Row 1: papered upper wall, a faint stripe every 16 px.
  canvas.paint(0, 32, 640, 32, (x, y) => {
    const noise = hash01(mod(x, 32), mod(y, 32), 9) > 0.93 ? -5 : 0;
    return shade(mod(x, 32) < 2 || (mod(x, 32) >= 16 && mod(x, 32) < 18) ? C.stripe : C.plaster, noise);
  });
  // Row 2: chair rail, teal panelling and skirting.
  canvas.rect(0, 64, 640, 32, C.panel);
  canvas.rect(0, 64, 640, 4, C.rail);
  canvas.rect(0, 64, 640, 1, shade(C.rail, 22));
  canvas.rect(0, 68, 640, 2, shade(C.panelDark, 6));
  for (let cell = 0; cell < COLUMNS; cell += 1) {
    const x = cell * CELL;
    canvas.rect(x + 4, 72, 24, 14, C.panelLight);
    canvas.frame(x + 4, 72, 24, 14, C.panelDark);
    canvas.rect(x + 5, 73, 22, 1, shade(C.panelLight, 18));
  }
  canvas.rect(0, 88, 640, 8, C.skirting);
  canvas.rect(0, 88, 640, 1, shade(C.skirting, 28));
  // Side walls and the front edge are dark wood trim.
  canvas.paint(0, 96, 32, 384, (x, y) => (x === 31 ? C.trimLight : hash01(x, y >> 3, 5) > 0.9 ? shade(C.trim, 8) : C.trim));
  canvas.paint(608, 96, 32, 384, (x, y) => (x === 608 ? C.trimLight : hash01(x, y >> 3, 6) > 0.9 ? shade(C.trim, 8) : C.trim));
  canvas.paint(32, 448, 576, 32, (x, y) => (y === 448 ? C.trimLight : hash01(x >> 3, y, 7) > 0.9 ? shade(C.trim, 8) : C.trim));
  // Soft shadows where the floor meets the walls.
  for (let step = 0; step < 10; step += 1) {
    tint(canvas, 32, 96 + step, 576, 1, -Math.round(34 - step * 3.4));
    tint(canvas, 32 + step, 96, 1, 352, -Math.round(20 - step * 2));
    tint(canvas, 607 - step, 96, 1, 352, -Math.round(20 - step * 2));
    tint(canvas, 32, 447 - step, 576, 1, -Math.round(16 - step * 1.6));
  }
}

function drawWindow(canvas, cell) {
  const x = cell * CELL;
  canvas.rect(x, 32, 64, 64, C.white);
  canvas.paint(x + 4, 36, 56, 48, (px, py) => {
    const t = (py - 36) / 48;
    const base = [0, 1, 2].map((channel) => Math.round(C.glassTop[channel] + (C.glassBottom[channel] - C.glassTop[channel]) * t));
    const sun = mod(px - x + (py - 36), 28) < 3 ? 14 : 0;
    return shade([base[0], base[1], base[2], 255], sun);
  });
  canvas.rect(x + 30, 36, 4, 48, C.white);
  canvas.rect(x + 4, 58, 56, 3, C.white);
  canvas.rect(x - 2, 84, 68, 8, C.white);
  canvas.rect(x - 2, 90, 68, 2, shade(C.white, -34));
  canvas.frame(x, 32, 64, 54, shade(C.white, -26));
  // A cloud and a roof across the street.
  canvas.rect(x + 8, 44, 12, 4, C.white);
  canvas.rect(x + 12, 41, 10, 4, C.white);
  canvas.rect(x + 36, 70, 22, 12, rgb("#b2584a"));
  canvas.rect(x + 36, 70, 22, 2, rgb("#d27a66"));
}

function drawPictures(canvas) {
  // A framed landscape between the windows.
  const fx = 8 * CELL + 4;
  canvas.rect(fx, 38, 24, 20, C.trim);
  canvas.rect(fx + 2, 40, 20, 16, rgb("#9ed2ea"));
  canvas.rect(fx + 2, 48, 20, 8, rgb("#5ea45a"));
  canvas.rect(fx + 2, 46, 7, 2, rgb("#4a8a50"));
  canvas.rect(fx + 15, 43, 3, 3, rgb("#f4e29a"));
  canvas.frame(fx, 38, 24, 20, C.trimLight);
  // A green varsity pennant with a white C S.
  const px = 11 * CELL + 2;
  for (let column = 0; column < 28; column += 1) {
    const half = Math.round(8 - column * (8 / 28));
    canvas.rect(px + column, 46 - half, 1, half * 2 + 1, rgb("#3d7a4a"));
  }
  canvas.rect(px, 38, 28, 1, C.white);
  const glyphs = { C: ["111", "100", "100", "100", "111"], S: ["111", "100", "111", "001", "111"] };
  [["C", 3], ["S", 8]].forEach(([letter, offset]) => glyphs[letter].forEach((line, row) => [...line].forEach((bit, col) => bit === "1" && canvas.set(px + offset + col, 43 + row, C.white))));
}

function drawStairs(canvas) {
  const x = 32;
  canvas.rect(x, 32, 64, 96, C.dark);
  for (let step = 0; step < 6; step += 1) {
    const top = 120 - step * 11;
    canvas.rect(x + 4, top, 56, 3, shade(C.step, step * 3));
    canvas.rect(x + 4, top + 3, 56, 8, shade(C.riser, step * 3 - 6));
  }
  canvas.rect(x, 64, 5, 64, C.trim);
  canvas.rect(x + 59, 64, 5, 64, C.trim);
  canvas.rect(x, 64, 1, 64, C.trimLight);
  canvas.rect(x + 4, 56, 56, 8, shade(C.dark, 14));
  tint(canvas, x, 124, 64, 4, -26);
}

function drawMat(canvas) {
  const x = 4 * CELL;
  const y = 7 * CELL;
  canvas.rect(x + 2, y + 2, 60, 94, C.matDark);
  canvas.rect(x + 4, y + 4, 56, 90, C.matTeal);
  canvas.rect(x + 28, y + 6, 8, 86, C.matLight);
  canvas.paint(x + 4, y + 4, 56, 90, (px, py) => (hash01(px, py, 11) > 0.94 ? C.matLight : null));
  canvas.frame(x + 4, y + 4, 56, 90, shade(C.matDark, 8));
}

function drawRug(canvas) {
  const x = 9 * CELL;
  const y = 8 * CELL;
  canvas.rect(x, y, 160, 96, C.rugOrange);
  canvas.rect(x + 6, y + 6, 148, 84, C.rugCream);
  canvas.frame(x + 10, y + 10, 140, 76, C.rugOrange);
  for (let step = 0; step < 4; step += 1) canvas.frame(x + 56 + step * 4, y + 24 + step * 4, 48 - step * 8, 48 - step * 8, step % 2 === 0 ? C.rugTeal : C.rugCream);
  canvas.paint(x, y, 160, 96, (px, py) => ((px + py) % 5 === 0 && hash01(px, py, 13) > 0.75 ? shade(canvas.get(px, py), -10) : null));
  for (let fringe = 0; fringe < 160; fringe += 4) canvas.rect(x + fringe, y + 96, 2, 3, C.rugCream);
}

function drawSofa(canvas) {
  const x = 8 * CELL;
  const y = 3 * CELL;
  tint(canvas, x - 2, y + 54, 100, 14, -24);
  canvas.rect(x, y, 96, 36, C.mauveDark);
  canvas.rect(x + 4, y + 3, 88, 28, C.mauve);
  for (let cushion = 0; cushion < 2; cushion += 1) {
    canvas.rect(x + 10 + cushion * 40, y + 6, 36, 22, C.mauveLight);
    canvas.frame(x + 10 + cushion * 40, y + 6, 36, 22, C.mauve);
  }
  canvas.rect(x, y + 32, 96, 28, C.mauve);
  canvas.rect(x + 14, y + 34, 68, 22, C.mauveLight);
  canvas.rect(x + 48, y + 34, 1, 22, C.mauve);
  canvas.rect(x, y + 30, 14, 30, C.mauveDark);
  canvas.rect(x + 82, y + 30, 14, 30, C.mauveDark);
  canvas.rect(x + 2, y + 30, 10, 3, C.mauveLight);
  canvas.rect(x + 84, y + 30, 10, 3, C.mauveLight);
  canvas.rect(x + 4, y + 60, 6, 3, C.trim);
  canvas.rect(x + 86, y + 60, 6, 3, C.trim);
  // A phone-shaped blue cushion, because the phone is a plot device.
  canvas.rect(x + 56, y + 38, 12, 14, rgb("#4c78c4"));
  canvas.frame(x + 56, y + 38, 12, 14, rgb("#2e4a88"));
}

function drawShelf(canvas) {
  const x = 12 * CELL;
  canvas.rect(x, 32, 64, 96, C.shelf);
  canvas.frame(x, 32, 64, 96, C.trim);
  for (let level = 0; level < 4; level += 1) {
    const y = 36 + level * 22;
    canvas.rect(x + 4, y + 18, 56, 3, C.trim);
    const books = ["#c4503c", "#4c78a8", "#d6b04a", "#5c9a5c", "#8a5aa0", "#e0e0d0"];
    let at = x + 5;
    for (let book = 0; book < 8; book += 1) {
      const width = 4 + ((book * 5 + level * 3) % 4);
      const height = 12 + ((book * 7 + level) % 6);
      if (at + width > x + 60) break;
      canvas.rect(at, y + 18 - height, width, height, rgb(books[(book + level * 2) % books.length]));
      canvas.rect(at, y + 18 - height, 1, height, shade(rgb(books[(book + level * 2) % books.length]), 26));
      at += width + 1;
    }
  }
  canvas.rect(x + 22, 36 + 66 - 14 + 2, 20, 2, C.shelf);
  tint(canvas, x - 2, 124, 68, 6, -22);
}

function drawFridge(canvas) {
  const x = 17 * CELL;
  canvas.rect(x + 2, 40, 28, 88, C.fridgeDark);
  canvas.rect(x + 4, 42, 24, 84, C.fridge);
  canvas.rect(x + 4, 74, 24, 2, C.fridgeDark);
  canvas.rect(x + 24, 52, 2, 14, C.fridgeDark);
  canvas.rect(x + 24, 84, 2, 20, C.fridgeDark);
  // The glass door shows potion bottles, glowing blue.
  canvas.rect(x + 7, 78, 14, 42, rgb("#1d3c58"));
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      canvas.rect(x + 8 + col * 4, 84 + row * 12, 3, 8, col === 1 ? rgb("#e86a8a") : C.glow);
      canvas.rect(x + 8 + col * 4, 83 + row * 12, 3, 1, C.white);
    }
  }
  tint(canvas, x, 124, 34, 6, -24);
  const cx = 18 * CELL;
  canvas.rect(cx, 80, 32, 48, C.counter);
  canvas.rect(cx, 80, 32, 5, shade(C.counter, 26));
  canvas.rect(cx, 96, 32, 32, rgb("#a8845c"));
  canvas.frame(cx + 3, 100, 26, 24, rgb("#7e5e3e"));
  canvas.rect(cx + 8, 66, 16, 14, rgb("#e8e8e0"));
  canvas.rect(cx + 24, 70, 4, 6, rgb("#e8e8e0"));
  tint(canvas, cx, 124, 32, 6, -22);
}

function drawPlant(canvas) {
  const x = 16 * CELL;
  tint(canvas, x + 2, 216, 28, 8, -26);
  canvas.rect(x + 6, 196, 20, 24, C.pot);
  canvas.rect(x + 4, 192, 24, 6, C.potDark);
  canvas.rect(x + 6, 198, 20, 2, shade(C.pot, 28));
  canvas.rect(x + 8, 214, 16, 6, C.potDark);
  // Foliage, in the cell above the pot so a walker can pass behind it.
  const leaves = [[16, 150, 12], [8, 156, 10], [22, 156, 10], [16, 140, 9], [10, 142, 8], [24, 144, 8], [16, 164, 9]];
  for (const [lx, ly, radius] of leaves) canvas.ellipse(x + lx - radius, ly - radius + 22, radius * 2, radius * 2, C.leaf);
  for (const [lx, ly, radius] of leaves) canvas.ellipse(x + lx - radius + 2, ly - radius + 21, Math.max(2, radius * 2 - 6), Math.max(2, radius * 2 - 7), C.leafLight);
  canvas.paint(x, 160, 32, 32, (px, py) => (hash01(px, py, 17) > 0.9 && canvas.get(px, py)[1] > 100 ? C.leafDark : null));
  canvas.rect(x + 15, 186, 3, 10, C.leafDark);
}

function drawSideTable(canvas) {
  const x = 7 * CELL;
  tint(canvas, x + 2, 154, 28, 8, -24);
  canvas.rect(x + 12, 100, 8, 3, rgb("#f4d27a"));
  canvas.rect(x + 8, 103, 16, 12, rgb("#f7e4a8"));
  canvas.rect(x + 8, 103, 16, 2, rgb("#fff4cc"));
  canvas.rect(x + 15, 115, 2, 10, C.trim);
  canvas.rect(x + 4, 126, 24, 4, C.shelf);
  canvas.rect(x + 4, 126, 24, 1, shade(C.shelf, 30));
  canvas.rect(x + 6, 130, 20, 22, rgb("#9a6c4c"));
  canvas.frame(x + 8, 133, 16, 8, rgb("#6e4a34"));
  canvas.rect(x + 14, 136, 4, 2, rgb("#d6b04a"));
  canvas.rect(x + 6, 152, 4, 4, C.trim);
  canvas.rect(x + 22, 152, 4, 4, C.trim);
}

function drawFencingKit(canvas) {
  // A fencing bag and mask by the stairs, where a school fencer drops them.
  const x = 3 * CELL;
  tint(canvas, x + 2, 154, 28, 6, -24);
  canvas.rect(x + 2, 128, 26, 24, rgb("#34485c"));
  canvas.rect(x + 2, 128, 26, 3, rgb("#4e6880"));
  canvas.rect(x + 12, 124, 6, 5, rgb("#34485c"));
  canvas.rect(x + 2, 140, 26, 2, rgb("#d6b04a"));
  canvas.ellipse(x + 18, 138, 14, 16, rgb("#c8ccd0"));
  canvas.ellipse(x + 20, 140, 10, 12, rgb("#8e949a"));
  for (let line = 0; line < 4; line += 1) canvas.rect(x + 21, 142 + line * 2, 8, 1, rgb("#c8ccd0"));
}

/** Draw the room and return its pixels as a 640 by 480 canvas. */
export function drawHome() {
  const canvas = new Canvas(COLUMNS * CELL, ROWS * CELL);
  drawFloor(canvas);
  drawWalls(canvas);
  drawWindow(canvas, 4);
  drawWindow(canvas, 14);
  drawPictures(canvas);
  drawStairs(canvas);
  drawRug(canvas);
  drawMat(canvas);
  drawSofa(canvas);
  drawShelf(canvas);
  drawFridge(canvas);
  drawPlant(canvas);
  drawSideTable(canvas);
  drawFencingKit(canvas);
  return canvas;
}

const rectangle = (left, top, right, bottom) => [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom }, { x: left, y: bottom }];

/**
 * The room's boundaries in board pixels. Solid footprints sit where things touch the floor, not on their painted height,
 * so a person can stand against a wall's painted face. The plant's foliage is the one walk-behind region.
 */
export const SOLID_REGIONS = [
  ["North wall", rectangle(0, 0, 640, 98)],
  ["West wall", rectangle(0, 0, 32, 480)],
  ["East wall", rectangle(608, 0, 640, 480)],
  ["South wall", rectangle(0, 448, 640, 480)],
  ["Stairs", rectangle(32, 64, 96, 128)],
  ["Sofa", rectangle(256, 104, 352, 160)],
  ["Bookshelf", rectangle(384, 96, 448, 128)],
  ["Fridge and counter", rectangle(544, 96, 608, 128)],
  ["Plant pot", rectangle(516, 198, 540, 222)],
  ["Side table", rectangle(228, 124, 252, 158)],
  ["Fencing bag and mask", rectangle(98, 124, 126, 156)],
];

// The plant stands in front of the wall; with no under-vector the player draws over it cleanly instead of the
// promoted redraw painting floor over the sprite (#4606).
export const UNDER_REGIONS = [];

/** Where the player appears, and Mum's feet, both in board pixels. */
export const PLAYER_START = { x: 320, y: 400 };
export const MUM_POSITION = { x: 160, y: 288 };
