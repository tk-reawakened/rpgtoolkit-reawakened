"""Turn a reference-guided generation into engine-ready 32x64 frames.

The model returns a painted raster on a flat background, not a cutout on the pixel grid. This tool keys the flat
background out, crops the figure, downscales with Lanczos on premultiplied alpha, plants the figure on the shared
baseline (last body row 62) and binarises alpha. It writes the frame plus a 4x preview and a small JSON record so the
derivation is reproducible.

Usage:
  python3 derive-frames.py SOURCE.png --out ../../Bitmap/characters/<id>/south-01.png [--preview PATH]
"""
from argparse import ArgumentParser
from pathlib import Path
import json

from PIL import Image

CELL = (32, 64)
BASELINE = 62


def premultiplied_resize(image: Image.Image, size):
    """Lanczos resize on premultiplied colour, then un-premultiply, so no dark or light fringe appears."""
    rgba = image.convert("RGBA")
    r, g, b, a = rgba.split()
    def mul(channel):
        return Image.composite(channel, Image.new("L", rgba.size, 0), a)
    pre = Image.merge("RGBA", (mul(r), mul(g), mul(b), a))
    small = pre.resize(size, Image.LANCZOS)
    sr, sg, sb, sa = small.split()
    alpha = sa.load()
    out = Image.new("RGBA", size, (0, 0, 0, 0))
    dest = out.load()
    for y in range(size[1]):
        for x in range(size[0]):
            av = alpha[x, y]
            if av == 0:
                continue
            # Undo the multiplication (values were multiplied by alpha/255).
            dest[x, y] = (min(255, sr.getpixel((x, y)) * 255 // av), min(255, sg.getpixel((x, y)) * 255 // av),
                          min(255, sb.getpixel((x, y)) * 255 // av), av)
    return out


def key_flat(image: Image.Image, tolerance: int = 26):
    """Make the flat background transparent, using the corner colour as the key."""
    rgba = image.convert("RGBA")
    if rgba.getchannel("A").getextrema()[0] < 255:
        return rgba  # already has transparency
    key = rgba.getpixel((0, 0))[:3]
    px = rgba.load()
    for y in range(rgba.height):
        for x in range(rgba.width):
            r, g, b, _ = px[x, y]
            if abs(r - key[0]) <= tolerance and abs(g - key[1]) <= tolerance and abs(b - key[2]) <= tolerance:
                px[x, y] = (0, 0, 0, 0)
    return rgba


def place(image: Image.Image, size=CELL, baseline=BASELINE):
    box = image.getchannel("A").getbbox()
    if box is None:
        raise SystemExit("the source has no opaque pixels after keying")
    figure = image.crop(box)
    scale = min(size[0] / figure.width, (baseline + 1) / figure.height)
    target = (max(1, round(figure.width * scale)), max(1, round(figure.height * scale)))
    small = premultiplied_resize(figure, target)
    alpha = small.getchannel("A").point(lambda v: 255 if v >= 128 else 0)
    small.putalpha(alpha)
    out = Image.new("RGBA", size, (0, 0, 0, 0))
    x = (size[0] - target[0]) // 2
    y = baseline + 1 - target[1]
    out.alpha_composite(small, (max(0, x), max(0, y)))
    return out


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--preview", type=Path)
    parser.add_argument("--tolerance", type=int, default=26)
    parser.add_argument("--cell", default="32x64", help="output cell, WxH")
    args = parser.parse_args()
    source = Image.open(args.source)
    width, height = (int(value) for value in args.cell.lower().split("x"))
    frame = place(key_flat(source, args.tolerance), size=(width, height))
    args.out.parent.mkdir(parents=True, exist_ok=True)
    frame.save(args.out)
    preview = args.preview or args.out.with_name(args.out.stem + "-4x.png")
    frame.resize((frame.width * 4, frame.height * 4), Image.NEAREST).save(preview)
    alpha = frame.getchannel("A")
    box = alpha.getbbox()
    record = {
        "source": str(args.source), "sourceSize": list(source.size), "out": str(args.out),
        "cell": [width, height], "baseline": BASELINE, "bbox": list(box) if box else None,
        "alphaValues": sorted(set(alpha.get_flattened_data())),
        "note": "Derived by derive-frames.py: flat key, crop, premultiplied Lanczos, binary alpha, baseline 62.",
    }
    args.out.with_suffix(".json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(record))


if __name__ == "__main__":
    main()
