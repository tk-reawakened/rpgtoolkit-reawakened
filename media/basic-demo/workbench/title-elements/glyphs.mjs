// Original stacked-lettering glyphs for the BASIC DEMO! title, drawn for this project as centre-line strokes on a
// normalised 0..1 box. Corners are cut at 45 degrees rather than rounded. The shapes are this project's own geometry:
// no font file, outline, trace or reference image is read.

/** path: centre-line path in 0..1 box coordinates; width: advance in design units. */
export const GLYPHS = {
  B: { width: 96, path: "M0,0 H.72 L1,.17 V.31 L.72,.5 H0 M0,.5 H.78 L1,.68 V.83 L.78,1 H0 V0" },
  A: { width: 104, path: "M0,1 L.5,0 L1,1 M.2,.68 H.8" },
  S: { width: 92, path: "M1,.17 L.86,0 H.14 L0,.17 V.33 L.14,.5 H.86 L1,.67 V.83 L.86,1 H.14 L0,.83" },
  I: { width: 64, path: "M.5,0 V1 M.08,0 H.92 M.08,1 H.92" },
  C: { width: 92, path: "M1,.17 L.86,0 H.14 L0,.17 V.83 L.14,1 H.86 L1,.83" },
  D: { width: 96, path: "M0,0 V1 H.6 L1,.75 V.25 L.6,0 H0" },
  E: { width: 84, path: "M1,0 H0 V1 H1 M0,.5 H.8" },
  M: { width: 112, path: "M0,1 V0 L.5,.62 L1,0 V1" },
  O: { width: 96, path: "M.14,0 H.86 L1,.17 V.83 L.86,1 H.14 L0,.83 V.17 Z" },
  "!": { width: 56, path: "M.5,0 V.6 M.5,.9 V1" },
};

export const GLYPH_HEIGHT = 124;
export const STROKE = 24;
export const GAP = 4;

/** Scale a normalised path into design units inside a glyph box inset by half the stroke width. */
export function scalePath(path, width, height = GLYPH_HEIGHT, stroke = STROKE) {
  const inset = stroke / 2;
  const w = width - stroke;
  const h = height - stroke;
  return path.replace(/([MLHVZ])([^MLHVZ]*)/g, (_, cmd, args) => {
    const nums = args.trim() === "" ? [] : args.trim().split(/[ ,]+/).map(Number);
    if (cmd === "H") return `H${(inset + nums[0] * w).toFixed(2)}`;
    if (cmd === "V") return `V${(inset + nums[0] * h).toFixed(2)}`;
    if (cmd === "Z") return "Z";
    const out = [];
    for (let i = 0; i < nums.length; i += 2) out.push(`${(inset + nums[i] * w).toFixed(2)},${(inset + nums[i + 1] * h).toFixed(2)}`);
    return `${cmd}${out.join(" ")}`;
  });
}

/** Layout one word: [{ char, x, path }] and the word's width in design units. */
export function layoutWord(word) {
  let x = 0;
  const letters = [];
  for (const char of word) {
    const glyph = GLYPHS[char];
    if (glyph === undefined) throw new Error(`no glyph for ${char}`);
    letters.push({ char, x, path: scalePath(glyph.path, glyph.width) });
    x += glyph.width + GAP;
  }
  return { letters, width: x - GAP };
}
