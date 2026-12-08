// A tiny RGBA canvas for drawing the opening's interior art by rule. Every value is an integer and every random-looking
// value comes from a fixed hash of the coordinates, so the same recipe always produces the same bytes (G3's spirit).

import { deflateSync } from "node:zlib";

/** A deterministic value in 0..1 from three integers. */
export function hash01(x, y, seed = 0) {
  let key = Math.imul(x + 101, 0x1f123bb5) ^ Math.imul(y + 157, 0x05491333) ^ Math.imul(seed + 7, 0x6f5c3c13);
  key = Math.imul(key ^ (key >>> 16), 0x7feb352d);
  key = Math.imul(key ^ (key >>> 15), 0x846ca68b);
  return ((key ^ (key >>> 16)) >>> 0) / 4294967296;
}

export const mod = (n, m) => ((n % m) + m) % m;

/** `#rrggbb` text to `[r, g, b, 255]`. */
export function rgb(hex) {
  const value = parseInt(hex.replace("#", ""), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255, 255];
}

export function shade([r, g, b, a], amount) {
  const clamp = (value) => Math.max(0, Math.min(255, Math.round(value)));
  return [clamp(r + amount), clamp(g + amount), clamp(b + amount), a];
}

export class Canvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.rgba = new Uint8Array(width * height * 4);
  }

  set(x, y, colour) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    this.rgba.set(colour, (y * this.width + x) * 4);
  }

  get(x, y) {
    const at = (y * this.width + x) * 4;
    return [this.rgba[at], this.rgba[at + 1], this.rgba[at + 2], this.rgba[at + 3]];
  }

  rect(x, y, w, h, colour) {
    for (let j = y; j < y + h; j += 1) for (let i = x; i < x + w; i += 1) this.set(i, j, colour);
  }

  /** A one-pixel frame inside the rectangle. */
  frame(x, y, w, h, colour) {
    this.rect(x, y, w, 1, colour);
    this.rect(x, y + h - 1, w, 1, colour);
    this.rect(x, y, 1, h, colour);
    this.rect(x + w - 1, y, 1, h, colour);
  }

  /** A filled ellipse inscribed in the rectangle. */
  ellipse(x, y, w, h, colour) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    for (let j = y; j < y + h; j += 1) {
      for (let i = x; i < x + w; i += 1) {
        const dx = (i + 0.5 - cx) / (w / 2);
        const dy = (j + 0.5 - cy) / (h / 2);
        if (dx * dx + dy * dy <= 1) this.set(i, j, colour);
      }
    }
  }

  /** Paint `fn(x, y)` over a rectangle, skipping the pixels where it returns `null`. */
  paint(x, y, w, h, fn) {
    for (let j = y; j < y + h; j += 1) {
      for (let i = x; i < x + w; i += 1) {
        const colour = fn(i, j);
        if (colour !== null) this.set(i, j, colour);
      }
    }
  }
}

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

/** An RGBA PNG, only for the previews a person looks at while drawing; the project files are tilesets. */
export function encodePng(canvas) {
  const chunk = (type, data) => {
    const body = new Uint8Array(4 + data.length);
    body.set(Buffer.from(type, "ascii"));
    body.set(data, 4);
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(body, 4);
    view.setUint32(8 + data.length, crc32(body));
    return out;
  };
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, canvas.width);
  view.setUint32(4, canvas.height);
  header.set([8, 6, 0, 0, 0], 8);
  const stride = canvas.width * 4;
  const raw = new Uint8Array((stride + 1) * canvas.height);
  for (let row = 0; row < canvas.height; row += 1) raw.set(canvas.rgba.subarray(row * stride, (row + 1) * stride), row * (stride + 1) + 1);
  const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", new Uint8Array(deflateSync(raw, { level: 9 }))), chunk("IEND", new Uint8Array(0))];
  return Buffer.concat(parts);
}
