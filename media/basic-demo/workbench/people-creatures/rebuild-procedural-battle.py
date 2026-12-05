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
    poses = battle.humans_poses(h["cell"], h)
    build.battle_family(h["id"], poses, "west")
    written.append(h["id"])
expected = set(TARGET)
if set(written) != expected:
    raise SystemExit(f"expected {sorted(expected)}, wrote {sorted(written)}")
print(f"rebuilt weighted battle poses for {', '.join(written)}")
