"""Rebuild the active battle atlases from the exact loose cels named by their frame maps.

Run from the repository root:
    python3 media/basic-demo/workbench/people-creatures/rebuild-battle-atlases.py
"""
from pathlib import Path
import json
from PIL import Image

ARCHIVE = Path("media/basic-demo")
for ident in ("pip", "destiny", "townsperson-shopkeeper", "townsperson-courier"):
    map_path = ARCHIVE / "workbench/people-creatures/atlases" / f"{ident}-battle.json"
    data = json.loads(map_path.read_text())
    atlas = Image.new("RGBA", (192, 320), (0, 0, 0, 0))
    for entry in data["frames"].values():
        image = Image.open(ARCHIVE / "Bitmap" / entry["image"]).convert("RGBA")
        if image.size != (64, 64):
            raise SystemExit(f"{entry['image']}: expected 64x64, got {image.size}")
        x, y, width, height = entry["rect"]
        if (width, height) != (64, 64):
            raise SystemExit(f"{entry['image']}: unexpected rect {entry['rect']}")
        atlas.alpha_composite(image, (x, y))
    atlas.save(ARCHIVE / "Bitmap/battle" / ident / "atlas.png")
    print(ident)
