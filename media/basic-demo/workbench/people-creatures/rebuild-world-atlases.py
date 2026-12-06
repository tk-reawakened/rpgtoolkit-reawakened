"""Rebuild the active world atlases and frame maps from the exact loose cels the clips use.

Run from the repository root:
    python3 media/basic-demo/workbench/people-creatures/rebuild-world-atlases.py
"""
from pathlib import Path
import json
from PIL import Image

ARCHIVE = Path("media/basic-demo")
DIRS = ("south", "west", "east", "north")
for ident in ("pip", "destiny", "townsperson-shopkeeper", "townsperson-courier"):
    folder = ARCHIVE / "Bitmap/characters" / ident
    atlas = Image.new("RGBA", (128, 256), (0, 0, 0, 0))
    for row, facing in enumerate(DIRS):
        for col in range(4):
            image = Image.open(folder / f"{facing}-0{col + 1}.png").convert("RGBA")
            if image.size != (32, 64):
                raise SystemExit(f"{ident} {facing}-0{col + 1}: expected 32x64, got {image.size}")
            atlas.alpha_composite(image, (col * 32, row * 64))
    atlas.save(folder / "atlas.png")
    path = ARCHIVE / "workbench/people-creatures/atlases" / f"{ident}-world.json"
    data = json.loads(path.read_text())
    data["frames"] = {
        f"{facing}-0{col + 1}": {
            "rect": [col * 32, row * 64, 32, 64], "pivot": [16, 64], "facing": facing,
            "image": f"characters/{ident}/{facing}-0{col + 1}.png",
        }
        for row, facing in enumerate(DIRS) for col in range(4)
    }
    path.write_text(json.dumps(data, indent=2) + "\n")
    print(ident)
