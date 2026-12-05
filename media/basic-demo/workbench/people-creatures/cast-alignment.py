"""Compose the native-size cast alignment from the current installed payload and archive sources.

The 1x sheet is the comparison: every image is pasted at exactly 32x64, no resampling. The 4x sheet is a separate
enlargement with labels so the same bytes can be inspected. The JSON records each source digest and the output digest.
"""
from hashlib import sha256
from pathlib import Path
import json

from PIL import Image, ImageDraw, ImageFont

ROOT = Path("media/basic-demo")
PACK = Path("content/library/people-creatures/files")
OUT = ROOT / "workbench/people-creatures/proof"
PACK_ROLES = {
    "townsperson-villager": "characters",
    "townsperson-courier": "characters",
    "beetle": "creatures",
    "wolf": "creatures",
    "wisp": "creatures",
    "golem": "creatures",
}
ROLES = [
    ("hero", "characters", "archive", "Hero"),
    ("mum", "characters", "archive", "Mum"),
    ("destiny", "characters", "archive", "Destiny"),
    ("pip", "characters", "archive", "Pip"),
    ("darren", "characters", "archive", "Darren"),
    ("townsperson-shopkeeper", "characters", "archive", "Shopkeeper"),
    ("townsperson-villager", "characters", "pack", "Villager"),
    ("townsperson-courier", "characters", "pack", "Courier"),
    ("slime", "creatures", "archive", "Slime"),
    ("bat", "creatures", "archive", "Bat"),
    ("beetle", "creatures", "pack", "Beetle"),
    ("wolf", "creatures", "pack", "Wolf"),
    ("wisp", "creatures", "pack", "Wisp"),
    ("golem", "creatures", "pack", "Golem"),
]
CELL = (32, 64)
PAD = 2
LABEL = 9


def digest(path: Path) -> str:
    return sha256(path.read_bytes()).hexdigest()


def load(role):
    name, folder, origin, _ = role
    if origin == "pack":
        path = PACK / "Bitmap" / folder / name / "south-01.png"
    else:
        path = ROOT / "Bitmap" / folder / name / "south-01.png"
    if not path.is_file():
        raise SystemExit(f"missing source: {path}")
    image = Image.open(path).convert("RGBA")
    if image.size != CELL:
        raise SystemExit(f"{path} is {image.size}, not the native {CELL}")
    return path, image


sources = []
images = []
for role in ROLES:
    path, image = load(role)
    sources.append({"id": role[0], "label": role[3], "origin": role[2], "path": path.as_posix(), "sha256": digest(path)})
    images.append(image)

columns = 7
rows = (len(images) + columns - 1) // columns
native = Image.new("RGBA", (columns * (CELL[0] + PAD) + PAD, rows * (CELL[1] + PAD) + PAD), (32, 36, 48, 255))
for index, image in enumerate(images):
    x = PAD + (index % columns) * (CELL[0] + PAD)
    y = PAD + (index // columns) * (CELL[1] + PAD)
    native.alpha_composite(image, (x, y))
native_path = OUT / "candidate-cast-alignment-1x.png"
native.save(native_path)

scale = 4
cell_w, cell_h = CELL[0] * scale, CELL[1] * scale
sheet = Image.new("RGBA", (columns * (cell_w + PAD) + PAD, rows * (cell_h + LABEL + PAD) + PAD), (32, 36, 48, 255))
draw = ImageDraw.Draw(sheet)
try:
    font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 9)
except OSError:
    font = ImageFont.load_default()
for index, image in enumerate(images):
    x = PAD + (index % columns) * (cell_w + PAD)
    y = PAD + (index // columns) * (cell_h + LABEL + PAD)
    sheet.alpha_composite(image.resize((cell_w, cell_h), Image.NEAREST), (x, y + LABEL))
    label = ROLES[index][3]
    width = draw.textlength(label, font=font)
    draw.text((x + (cell_w - width) / 2, y), label, fill=(226, 232, 244, 255), font=font)
sheet_path = OUT / "candidate-cast-alignment-4x.png"
sheet.save(sheet_path)

record = {
    "method": "native 1x alpha composite of the current installed pack bytes plus archive sources; separate 4x enlargement with labels",
    "cell": list(CELL),
    "nativeScale": 1,
    "outputs": {
        native_path.as_posix(): {"size": list(native.size), "sha256": digest(native_path)},
        sheet_path.as_posix(): {"size": list(sheet.size), "sha256": digest(sheet_path), "scale": scale},
    },
    "sources": sources,
}
(OUT / "candidate-cast-alignment.json").write_text(json.dumps(record, indent=2) + "\n")
print(json.dumps({"native": native.size, "sheet": sheet.size, "sources": len(sources)}))
