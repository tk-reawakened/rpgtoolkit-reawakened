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
    """Make the connected flat background transparent, flood-filling from the four corners.

    A colour threshold alone would also erase figure parts close to the background colour (this hero is blue), so the
    key only spreads from the border.
    """
    rgba = image.convert("RGBA")
    if rgba.getchannel("A").getextrema()[0] < 255:
        return rgba  # already has transparency
    from PIL import ImageDraw
    for point in ((0, 0), (rgba.width - 1, 0), (0, rgba.height - 1), (rgba.width - 1, rgba.height - 1)):
        ImageDraw.floodfill(rgba, point, (0, 0, 0, 0), thresh=tolerance)
    return rgba


def block_size(image: Image.Image, limit: int = 12) -> int:
    """The chunky pixel period: the largest N whose cells (at some phase) each hold one colour."""
    rgba = image.convert("RGBA")
    px = rgba.load()
    best = 1
    for n in range(2, limit + 1):
        for dx in range(n):
            for dy in range(n):
                same = total = 0
                for y in range(dy, rgba.height, max(1, rgba.height // 60)):
                    for x in range(dx, rgba.width, max(1, rgba.width // 60)):
                        a = px[x, y]
                        if a[3] == 0:
                            continue
                        total += 1
                        if a == px[x - (x - dx) % n, y - (y - dy) % n]:
                            same += 1
                if total > 50 and same / total > 0.995:
                    best = n
                    break
            else:
                continue
            break
    return best


def reduce_blocks(image: Image.Image, n: int) -> Image.Image:
    """Crop to the block grid phase, then keep one pixel per N x N block."""
    rgba = image.convert("RGBA")
    px = rgba.load()
    best = None
    for dy in range(n):
        for dx in range(n):
            mismatches = 0
            for y in range(dy, rgba.height - n, max(1, rgba.height // 80)):
                for x in range(dx, rgba.width - n, max(1, rgba.width // 80)):
                    base = px[x, y]
                    for j in range(1, n):
                        if px[x, y + j] != base or px[x + j, y] != base:
                            mismatches += 1
            if best is None or mismatches < best[0]:
                best = (mismatches, dx, dy)
    _, dx, dy = best
    width = (rgba.width - dx) // n
    height = (rgba.height - dy) // n
    out = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    dest = out.load()
    for y in range(height):
        for x in range(width):
            dest[x, y] = px[dx + x * n, dy + y * n]
    return out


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


def place_native(image: Image.Image, size=CELL, baseline=BASELINE):
    """Place an already-pixel-grid figure without resampling, bottom-centre on the baseline."""
    box = image.getchannel("A").getbbox()
    if box is None:
        raise SystemExit("the reduced sheet has no opaque pixels")
    figure = image.crop(box)
    if figure.width > size[0] or figure.height > baseline + 1:
        raise SystemExit(f"the reduced figure is {figure.width}x{figure.height}, larger than the {size[0]}x{baseline + 1} cell")
    out = Image.new("RGBA", size, (0, 0, 0, 0))
    out.alpha_composite(figure, ((size[0] - figure.width) // 2, baseline + 1 - figure.height))
    return out


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--preview", type=Path)
    parser.add_argument("--tolerance", type=int, default=26)
    parser.add_argument("--cell", default="32x64", help="output cell, WxH")
    parser.add_argument("--split", type=int, default=1, help="the source holds N equal columns of figures (a sheet)")
    parser.add_argument("--fit-height", type=int, default=0,
                        help="scale every cell by one shared nearest-neighbour factor so the tallest figure is this many pixels")
    parser.add_argument("--pixel-block", type=int, default=0,
                        help="the source is chunky pixel art with N x N logical pixels: reduce by N with nearest instead of Lanczos")
    args = parser.parse_args()
    source = Image.open(args.source)
    width, height = (int(value) for value in args.cell.lower().split("x"))
    keyed = key_flat(source, args.tolerance)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    block = args.pixel_block
    parts = []
    for index in range(args.split):
        part = keyed if args.split == 1 else keyed.crop((index * keyed.width // args.split, 0, (index + 1) * keyed.width // args.split, keyed.height))
        if block > 0:
            detected = block_size(part)
            if detected < block:
                raise SystemExit(f"cell {index + 1} is not composed of {block}x{block} blocks (largest uniform block found: {detected})")
            part = reduce_blocks(part, block)
        box = part.getchannel("A").getbbox()
        parts.append(part.crop(box) if box else part)
    factor = 1.0
    if args.fit_height > 0:
        tallest = max(part.height for part in parts)
        widest = max(part.width for part in parts)
        factor = min(1.0, args.fit_height / tallest, (width - 4) / widest)
    records = []
    for index, part in enumerate(parts):
        if factor < 1.0:
            part = part.resize((max(1, round(part.width * factor)), max(1, round(part.height * factor))), Image.NEAREST)
        frame = place_native(part, size=(width, height)) if block > 0 else place(part, size=(width, height))
        out = args.out if args.split == 1 else args.out.with_name(f"{args.out.stem}-{index + 1}{args.out.suffix}")
        frame.save(out)
        preview = out.with_name(out.stem + "-4x.png") if args.split > 1 else (args.preview or out.with_name(out.stem + "-4x.png"))
        frame.resize((frame.width * 4, frame.height * 4), Image.NEAREST).save(preview)
        alpha = frame.getchannel("A")
        box = alpha.getbbox()
        records.append({
            "source": str(args.source), "sourceSize": list(source.size), "out": str(out), "cellIndex": index,
            "cell": [width, height], "baseline": BASELINE, "bbox": list(box) if box else None,
            "pixelBlock": block, "scale": round(factor, 4),
            "alphaValues": sorted(set(alpha.get_flattened_data())),
            "note": "Derived by derive-frames.py: flood-keyed background"
                    + (f", {block}x{block} block reduction" if block else "")
                    + (f", one nearest factor {factor:.3f} for the whole sheet" if factor < 1.0 else "")
                    + ", binary alpha, baseline 62.",
        })
        out.with_suffix(".json").write_text(json.dumps(records[-1], indent=2) + "\n", encoding="utf-8")
    print(json.dumps(records if args.split > 1 else records[0]))


if __name__ == "__main__":
    main()
