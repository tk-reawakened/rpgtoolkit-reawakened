"""Reconstruct the active Pip/Destiny/Shopkeeper rest cels from retained pre-matte sources.

Run from the repository root:
    python3 media/basic-demo/workbench/people-creatures/derive-rest-matte.py

Courier rest is a byte-identical copy of the published selected rest and is copied directly. The other three cels
were already on the shared baseline; this script applies the exact edge-matte predicate that produced the active
files, no resampling and no colour replacement.
"""
from pathlib import Path
import shutil
from PIL import Image

ROOT = Path("media/basic-demo")
SOURCE = ROOT / "workbench/people-creatures/proof/candidate-selected-battle/rest-source"
OUT = ROOT / "Bitmap/battle"
for role in ("pip", "destiny", "townsperson-shopkeeper"):
    for index in (1, 2):
        image = Image.open(SOURCE / f"{role}-rest-0{index}.png").convert("RGBA")
        pixels = image.load()
        for y in range(image.height):
            for x in range(image.width):
                r, g, b, a = pixels[x, y]
                if a and b > g + 20 and r > g + 10 and b > 60:
                    pixels[x, y] = (0, 0, 0, 0)
        image.save(OUT / role / f"rest-0{index}.png")
published = Path("content/library/people-creatures/files/Bitmap/battle/townsperson-courier/rest-01.png")
for index in (1, 2):
    shutil.copyfile(published, OUT / "townsperson-courier" / f"rest-0{index}.png")
print("reconstructed rest cels")
