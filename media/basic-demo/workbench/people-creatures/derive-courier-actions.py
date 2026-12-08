"""Reconstruct the active Courier battle action cels from the retained reviewed sources.

Run from the repository root:
    python3 media/basic-demo/workbench/people-creatures/derive-courier-actions.py

Fight, defend and special use one fit per source bbox (<=60x44). Death uses one shared factor (44/53) for all three
poses, so the recoil/kneel/fall keep their source proportions relative to the selected 44px rest. Every frame is
thresholded, trimmed to its surviving opaque bbox, centred and planted with its lowest opaque row at row 62.
"""
from pathlib import Path
from PIL import Image

ROOT = Path("media/basic-demo")
SOURCE = ROOT / "workbench/people-creatures/proof/candidate-selected-battle/courier/action-source"
OUT = ROOT / "Bitmap/battle/townsperson-courier"
DEATH_FACTOR = 44 / 53


def resize(image, width, height):
    r, g, b, a = image.split()
    def mul(channel):
        return Image.composite(channel, Image.new("L", image.size, 0), a)
    pre = Image.merge("RGBA", (mul(r), mul(g), mul(b), a)).resize((width, height), Image.LANCZOS)
    sr, sg, sb, sa = pre.split()
    out = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    dest = out.load()
    alpha = sa.load()
    for y in range(height):
        for x in range(width):
            av = alpha[x, y]
            if av >= 128:
                dest[x, y] = (min(255, sr.getpixel((x, y)) * 255 // av), min(255, sg.getpixel((x, y)) * 255 // av),
                              min(255, sb.getpixel((x, y)) * 255 // av), 255)
    return out


for stance in ("fight", "defend", "special", "die"):
    count = 2 if stance == "defend" else 3
    for index in range(1, count + 1):
        source = Image.open(SOURCE / f"{stance}-0{index}.png").convert("RGBA")
        figure = source.crop(source.getchannel("A").getbbox())
        if stance == "die":
            factor = DEATH_FACTOR
        else:
            factor = min(60 / figure.width, 44 / figure.height)
        resized = resize(figure, max(1, round(figure.width * factor)), max(1, round(figure.height * factor)))
        figure = resized.crop(resized.getchannel("A").getbbox())
        frame = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
        frame.alpha_composite(figure, ((64 - figure.width) // 2, 63 - figure.height))
        frame.save(OUT / f"{stance}-0{index}.png")
print("reconstructed Courier action cels")
