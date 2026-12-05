"""Rebuild only the defective procedural human battle poses (#4575).

The reviewed Darren and Villager battle art is authoritative and is not written here. Hero and Mum
keep their supplied walking frames; their new battle frames are derived from those frames. The four
other procedural roles use their own already chosen west walking cels. Stance clips keep the same
file names, frame counts and delays, so no `.anm` needs rewriting.

Run from the repository root, then rebuild the manifest:
  python3 media/basic-demo/workbench/people-creatures/rebuild-procedural-battle.py
  python3 media/basic-demo/workbench/people-creatures/build_manifest.py
"""
from pathlib import Path
import sys

from PIL import Image

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import battle
import build
import fighters

TARGET = ("hero", "mum", "pip", "destiny", "townsperson-shopkeeper", "townsperson-courier")

written = []
for h in fighters.humans():
    if h["id"] not in TARGET:
        continue
    root = build.ARCHIVE / "Bitmap" / "battle" / h["id"]
    saved_rest = {name: (root / name).read_bytes() for name in ("rest-01.png", "rest-02.png")}
    poses = battle.humans_poses(h["cell"], h)
    build.battle_family(h["id"], poses, "west")
    # The quiet rest cels are chosen originals, not a defective acted stance: keep them and only re-cut the atlas.
    for name, data in saved_rest.items():
        (root / name).write_bytes(data)
    atlas = Image.new("RGBA", (192, 320), (0, 0, 0, 0))
    for row, (stance, count, _) in enumerate(build.STANCES):
        for column in range(count):
            atlas.alpha_composite(Image.open(root / f"{stance}-{column + 1:02d}.png").convert("RGBA"), (column * 64, row * 64))
    atlas.save(root / "atlas.png")
    written.append(h["id"])
expected = set(TARGET)
if set(written) != expected:
    raise SystemExit(f"expected {sorted(expected)}, wrote {sorted(written)}")
print(f"rebuilt weighted battle poses for {', '.join(written)}")
