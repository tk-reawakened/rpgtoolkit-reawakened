"""Derive the active world cels from retained selected sources.

Run from the repository root:
    python3 media/basic-demo/workbench/people-creatures/derive-world-cels.py

Exact candidate copies are copied directly. The two missing-walk additions (Pip east/west/north and Shopkeeper four
directions) were selected AI-generated cells; their selected raster is retained under
proof/candidate-selected-battle/world-selected and treated as the immutable selected artifact. They are not claimed
to be regenerated from the prompt sheet. Courier west is the retained candidate west cel shifted to the baseline; it
is honestly marked as a mirror of the candidate east profile, not a separately authored west walk. Standing idles
copy the selected standing references.
"""
from pathlib import Path
import shutil, subprocess, sys
from PIL import Image

ROOT = Path("media/basic-demo")
SELECTED = ROOT / "workbench/people-creatures/proof/candidate-selected-battle/world-selected"
PROOF = ROOT / "workbench/people-creatures/proof"


def copy(src, dst):
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)


def shift(src, dst, dy):
    image = Image.open(src).convert("RGBA")
    out = Image.new("RGBA", (32, 64), (0, 0, 0, 0))
    out.alpha_composite(image, (0, dy))
    out.save(dst)


for index, letter in enumerate("abcd", 1):
    copy(PROOF / f"candidate-pip/pip-walk-{'acbd'[index - 1]}-32x64.png", ROOT / f"Bitmap/characters/pip/south-0{index}.png")
    copy(PROOF / f"candidate-destiny/destiny-walk-{letter}-32x64.png", ROOT / f"Bitmap/characters/destiny/south-0{index}.png")
    for direction in ("west", "east", "north"):
        copy(PROOF / f"candidate-destiny/destiny-walk-{direction}-{letter}-32x64.png",
             ROOT / f"Bitmap/characters/destiny/{direction}-0{index}.png")
    copy(PROOF / f"candidate-courier/courier-walk-north-{letter}-32x64.png",
         ROOT / f"Bitmap/characters/townsperson-courier/north-0{index}.png")
    for direction in ("east", "west"):
        shift(PROOF / f"candidate-courier/courier-walk-{direction}-{letter}-32x64.png",
              ROOT / f"Bitmap/characters/townsperson-courier/{direction}-0{index}.png", 2)
    if index == 1:
        copy(PROOF / "candidate-courier/courier-front-32x64.png", ROOT / "Bitmap/characters/townsperson-courier/south-01.png")
    else:
        copy(PROOF / f"candidate-courier/courier-walk-south-{'abc'[index - 2]}-32x64.png",
             ROOT / f"Bitmap/characters/townsperson-courier/south-0{index}.png")

for role, directions in {"pip": ("east", "west", "north"), "townsperson-shopkeeper": ("south", "west", "east", "north")}.items():
    for direction in directions:
        for index in range(1, 5):
            copy(SELECTED / role / f"{direction}-0{index}.png", ROOT / f"Bitmap/characters/{role}/{direction}-0{index}.png")

for role, direction, source in [
    ("pip", "south", "candidate-pip/pip-front-v2-32x64.png"),
    ("destiny", "south", "candidate-destiny/destiny-front-32x64.png"),
    ("destiny", "east", "candidate-destiny/destiny-east-32x64.png"),
    ("destiny", "west", "candidate-destiny/destiny-west-32x64.png"),
    ("destiny", "north", "candidate-destiny/destiny-north-32x64.png"),
    ("townsperson-courier", "east", "candidate-courier/courier-east-32x64.png"),
    ("townsperson-courier", "west", "candidate-courier/courier-west-32x64.png"),
    ("townsperson-courier", "north", "candidate-courier/courier-north-32x64.png"),
]:
    copy(PROOF / source, ROOT / f"Bitmap/characters/{role}/idle-{direction}-01.png")

subprocess.run([sys.executable, "media/basic-demo/workbench/people-creatures/rebuild-world-atlases.py"], check=True)
print("reconstructed world cels")
