"""Derive Darren north/south walk cels from the committed raw reference sheet.

The source is `proof/reference/darren-ns/source.png`; this script does not read the existing archive cels.
Key: magenta score `min(r,b)-g > 140`. Grid: 2 rows x 4 columns. One shared Lanczos factor across all eight cels.
Placement: centred horizontally in 32x64, bottom row 62 (bbox bottom 63 exclusive). Alpha binary at 128.
"""
from pathlib import Path
import hashlib
import json

from PIL import Image

PROOF = Path("media/basic-demo/workbench/people-creatures/proof/reference/darren-ns")
ARCHIVE = Path("media/basic-demo/Bitmap/characters/darren")
source = Image.open(PROOF / "source.png").convert("RGBA")
px = source.load()
for y in range(source.height):
    for x in range(source.width):
        r, g, b, a = px[x, y]
        if a and min(r, b) - g > 140:
            px[x, y] = (0, 0, 0, 0)
cells = []
for row in range(2):
    for col in range(4):
        part = source.crop((col * source.width // 4, row * source.height // 2,
                            (col + 1) * source.width // 4, (row + 1) * source.height // 2))
        box = part.getchannel("A").getbbox()
        cells.append(part.crop(box))
factor = min(56 / max(c.height for c in cells), 30 / max(c.width for c in cells))
records = {"source": {"path": (PROOF / "source.png").as_posix(), "sha256": hashlib.sha256((PROOF / "source.png").read_bytes()).hexdigest()},
           "prompt": {"path": (PROOF / "prompt.txt").as_posix(), "sha256": hashlib.sha256((PROOF / "prompt.txt").read_bytes()).hexdigest()},
           "key": "min(r,b)-g > 140", "grid": "2x4", "scale": factor, "cell": [32, 64], "baseline": 62,
           "alphaThreshold": 128, "frames": {}}
for row, direction in enumerate(["south", "north"]):
    records["frames"][direction] = []
    for col in range(4):
        part = cells[row * 4 + col]
        target = (max(1, round(part.width * factor)), max(1, round(part.height * factor)))
        small = part.resize(target, Image.LANCZOS)
        small.putalpha(small.getchannel("A").point(lambda v: 255 if v >= 128 else 0))
        out = Image.new("RGBA", (32, 64))
        out.alpha_composite(small, ((32 - small.width) // 2, 63 - small.height))
        path = ARCHIVE / f"{direction}-0{col + 1}.png"
        out.save(path)
        records["frames"][direction].append({"path": path.as_posix(), "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                                             "placement": [int((32 - small.width) / 2), int(63 - small.height)]})
(PROOF / "derivation.json").write_text(json.dumps(records, indent=2) + "\n")
print(json.dumps({"scale": factor, "frames": {d: len({f['sha256'] for f in fs}) for d, fs in records['frames'].items()}}))
