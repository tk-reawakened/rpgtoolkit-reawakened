"""Build the people-and-creatures family: world frames, battle frames, atlases and the clip list.

Usage:  python3 build.py            (from this folder; writes into the archive two levels up)
Then:   node write-animations.mjs   (needs Node 22+; reads packages/core/src through type stripping)

Everything is drawn from code in this folder. No source image or model output goes into any frame:
see the family manifest's `provenance` block.
"""
import json
from pathlib import Path

from PIL import Image

import battle
import cast
import creatures
import fighters
import people

ARCHIVE = Path(__file__).resolve().parents[2]
HERE = Path(__file__).resolve().parent
DIRECTIONS = ("south", "west", "east", "north")
STANCES = (("rest", 2, 0.35), ("fight", 3, 0.12), ("defend", 2, 0.25), ("special", 3, 0.2), ("die", 3, 0.3))
WALK_SECONDS = 0.15


def write_json(dest, data):
    dest.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def check_cell(img, size, label, grounded=True):
    alpha = img.getchannel("A")
    lo, hi = alpha.getextrema()
    assert hi == 255, f"{label}: empty"
    assert set(alpha.get_flattened_data()) <= {0, 255}, f"{label}: soft alpha"
    box = alpha.getbbox()
    assert box[0] >= 0 and box[2] <= size[0] and box[1] >= 0 and box[3] <= size[1], f"{label}: out of bounds"
    if grounded:
        assert box[3] == size[1] - 1, f"{label}: baseline {box[3]} not {size[1] - 1}"
    return box


def world_family(group, ident, frames_by_dir, written):
    """Save four-direction, four-step frames, a 128x256 atlas and its frame map."""
    out = ARCHIVE / "Bitmap" / group / ident
    out.mkdir(parents=True, exist_ok=True)
    atlas = Image.new("RGBA", (128, 256), (0, 0, 0, 0))
    frames = {}
    for row, facing in enumerate(DIRECTIONS):
        for col in range(4):
            img = frames_by_dir[facing][col]
            key = f"{facing}-{col + 1:02d}"
            check_cell(img, (32, 64), f"{ident} {key}", grounded=(col == 0))
            img.save(out / f"{key}.png")
            atlas.alpha_composite(img, (col * 32, row * 64))
            frames[key] = {"rect": [col * 32, row * 64, 32, 64], "pivot": [16, 64], "facing": facing, "image": f"{group}/{ident}/{key}.png"}
    atlas.save(out / "atlas.png")
    write_json(HERE / "atlases" / f"{ident}-world.json", {
        "format": "pixel-art-studio-packed-v1", "image": f"../../../Bitmap/{group}/{ident}/atlas.png",
        "tile_size": 32, "size": [128, 256], "frames": frames})
    clips = []
    for facing in DIRECTIONS:
        names = [frames[f"{facing}-{i:02d}"]["image"] for i in range(1, 5)]
        clips.append({"file": f"{group}/{ident}/walk-{facing}.anm", "canvas": [32, 64], "delay": WALK_SECONDS, "frames": names})
        clips.append({"file": f"{group}/{ident}/idle-{facing}.anm", "canvas": [32, 64], "delay": WALK_SECONDS, "frames": names[:1]})
    return clips


def battle_family(ident, poses, written, facing="west"):
    """Save 64x64 battle frames (3 columns x 5 rows atlas) and return their clips."""
    out = ARCHIVE / "Bitmap" / "battle" / ident
    out.mkdir(parents=True, exist_ok=True)
    atlas = Image.new("RGBA", (192, 320), (0, 0, 0, 0))
    frames = {}
    clips = []
    for row, (stance, count, delay) in enumerate(STANCES):
        names = []
        for i in range(count):
            img = poses[stance][i]
            key = f"{stance}-{i + 1:02d}"
            check_cell(img, (64, 64), f"{ident} battle {key}", grounded=stance in ("rest", "defend"))
            img.save(out / f"{key}.png")
            atlas.alpha_composite(img, (i * 64, row * 64))
            frames[key] = {"rect": [i * 64, row * 64, 64, 64], "pivot": [32, 64], "stance": stance, "facing": facing, "image": f"battle/{ident}/{key}.png"}
            names.append(frames[key]["image"])
        clips.append({"file": f"battle/{ident}/{stance}.anm", "canvas": [64, 64], "delay": delay, "frames": names})
    atlas.save(out / "atlas.png")
    write_json(HERE / "atlases" / f"{ident}-battle.json", {
        "format": "pixel-art-studio-packed-v1", "image": f"../../../Bitmap/battle/{ident}/atlas.png",
        "tile_size": 64, "size": [192, 320], "frames": frames})
    return clips


def main():
    (HERE / "atlases").mkdir(exist_ok=True)
    clips = []
    # new human roles: world actors
    for sp in cast.CAST:
        frames = {v: [people.draw(sp, v, ph) for ph in range(4)] for v in DIRECTIONS}
        clips += world_family("characters", sp["id"], frames, None)
    # creatures: world actors
    for name in creatures.CREATURES:
        frames = {v: [creatures.draw(name, v, ph) for ph in range(4)] for v in DIRECTIONS}
        clips += world_family("creatures", name, frames, None)
    # battle poses: humans face west (party side), creatures face east (enemy side)
    for h in fighters.humans():
        poses = battle.humans_poses(h["cell"], h)
        clips += battle_family(h["id"], poses, None, "west")
    for name in creatures.CREATURES:
        k = creatures.BATTLE_K[name]
        poses = {s: [creatures.draw(name, "east", 0, k, (64, 64), s, i) for i in range(c)] for s, c, _ in STANCES}
        clips += battle_family(name, poses, None, "east")
    # people who fight on the enemy side (Darren) face the party: mirror their frames
    darren = [h for h in fighters.humans() if h["id"] == "darren"][0]
    poses = battle.humans_poses(darren["cell"], darren)
    mirrored = {s: [f.transpose(Image.FLIP_LEFT_RIGHT) for f in fr] for s, fr in poses.items()}
    clips += battle_family("darren-enemy", mirrored, None, "east")
    clips = [c for c in clips]
    dup = [c["file"] for c in clips]
    assert len(dup) == len(set(dup))
    write_json(HERE / "clips.json", {"row_order": list(DIRECTIONS), "anchor": {"world": [16, 64], "battle": [32, 64]}, "clips": clips})
    print(len(clips), "clips")


if __name__ == "__main__":
    main()
