"""Derive Courier's west walk from a separately generated side source.

The reviewed Courier walk sheet only supplies one profile; the west profile was previously an exact mirror of the
east cels. This uses the independent `source-walk-side-v2.png` generation instead, keeps the selected design and
writes four bounded 32x64 west cels on the shared baseline. It does not alter the selected east source.

Run from the repository root:
    python3 media/basic-demo/workbench/people-creatures/derive-courier-west.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path("media/basic-demo")
SOURCE = ROOT / "workbench/people-creatures/proof/candidate-courier/source-walk-side-v2.png"
OUT = ROOT / "Bitmap/characters/townsperson-courier"
CELL = (32, 64)
BASELINE = 62
COLUMNS = 4


def keyed(image):
    rgba = image.convert("RGBA")
    for point in ((0, 0), (rgba.width - 1, 0), (0, rgba.height - 1), (rgba.width - 1, rgba.height - 1)):
        ImageDraw.floodfill(rgba, point, (0, 0, 0, 0), thresh=40)
    return rgba


def resize(image, size):
    r, g, b, a = image.split()
    def mul(channel):
        return Image.composite(channel, Image.new("L", image.size, 0), a)
    pre = Image.merge("RGBA", (mul(r), mul(g), mul(b), a)).resize(size, Image.LANCZOS)
    sr, sg, sb, sa = pre.split()
    out = Image.new("RGBA", size, (0, 0, 0, 0))
    dest = out.load()
    alpha = sa.load()
    for y in range(size[1]):
        for x in range(size[0]):
            av = alpha[x, y]
            if av:
                dest[x, y] = (min(255, sr.getpixel((x, y)) * 255 // av), min(255, sg.getpixel((x, y)) * 255 // av),
                              min(255, sb.getpixel((x, y)) * 255 // av), 255 if av >= 128 else 0)
    return out


source = Image.open(SOURCE)
cell_width = source.width // COLUMNS
for index in range(COLUMNS):
    part = source.crop((index * cell_width, 0, (index + 1) * cell_width, source.height))
    part = keyed(part)
    box = part.getchannel("A").getbbox()
    if box is None:
        raise SystemExit(f"cell {index + 1} has no figure")
    figure = part.crop(box)
    factor = min(53 / figure.height, 30 / figure.width, 1.0)
    figure = resize(figure, (max(1, round(figure.width * factor)), max(1, round(figure.height * factor))))
    figure = figure.transpose(Image.FLIP_LEFT_RIGHT)
    frame = Image.new("RGBA", CELL, (0, 0, 0, 0))
    frame.alpha_composite(figure, ((CELL[0] - figure.width) // 2, BASELINE + 1 - figure.height))
    frame.save(OUT / f"west-0{index + 1}.png")
print("wrote west-01..04 from", SOURCE)
