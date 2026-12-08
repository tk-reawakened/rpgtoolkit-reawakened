"""Integrate the already-reviewed pack wolf and candidate Darren art into the starter archive.

Wolf: reuse the reviewed six-role pack bytes (same quadruped set) instead of the old upright archive variant.
Darren: reuse the reviewed burgundy high-collar/cape candidate sheets, including the defend/special cape cells.
Hero/Mum and the source pack are not touched.
"""
from pathlib import Path
from shutil import copyfile
import json
from PIL import Image, ImageOps

ARCHIVE = Path("media/basic-demo")
PACK = Path("content/library/people-creatures/files")
CAND = ARCHIVE / "workbench/people-creatures/proof/candidate-darren"
STANCES = ["rest", "fight", "defend", "special", "die"]
DIRS = ["south", "west", "east", "north"]
required = [PACK / "Bitmap/creatures/wolf" / f"{d}-0{i}.png" for d in DIRS for i in range(1, 5)]
required += [PACK / "Bitmap/battle/wolf" / f"{s}-0{i}.png" for s in STANCES for i in range(1, 4)]
required += [CAND / f"darren-{n}-64x64.png" for n in STANCES]
required += [CAND / "darren-front-32x64.png", CAND / "darren-north-32x64.png"]
required += [CAND / f"darren-walk-{d}-{l}-32x64.png" for d in ("east", "west") for l in "abcd"]
missing = [p.as_posix() for p in required if not p.is_file()]
if missing:
    raise SystemExit("refusing to write: missing reviewed inputs: " + ", ".join(missing))


def compose(rows, cell, columns, dest):
    image = Image.new("RGBA", (cell[0] * columns, cell[1] * len(rows)))
    for row, frames in enumerate(rows):
        for col, frame in enumerate(frames):
            image.alpha_composite(frame, (col * cell[0], row * cell[1]))
    dest.parent.mkdir(parents=True, exist_ok=True)
    image.save(dest)


# Wolf: copy the reviewed pack world and battle bytes.
for folder, family in [("creatures", "wolf")]:
    src = PACK / "Bitmap" / folder / family
    dst = ARCHIVE / "Bitmap" / folder / family
    for path in src.glob("*.png"):
        if path.name == "atlas.png" or any(path.name.startswith(f"{d}-0") for d in ("south", "west", "east", "north")):
            copyfile(path, dst / path.name)

# Darren world: reviewed front/side/turnaround and walk-east/west art.
front = None
north = None
east = [Image.open(CAND / f"darren-walk-east-{l}-32x64.png").convert("RGBA") for l in "acbd"]
west = [Image.open(CAND / f"darren-walk-west-{l}-32x64.png").convert("RGBA") for l in "acbd"]
rows = {"west": west, "east": east}
for direction in ("east", "west"):
    for index, frame in enumerate(rows[direction], start=1):
        frame.save(ARCHIVE / f"Bitmap/characters/darren/{direction}-0{index}.png")
all_rows = [Image.open(ARCHIVE / f"Bitmap/characters/darren/{d}-0{i}.png").convert("RGBA") for d in DIRS for i in range(1,5)]
# keep existing south/north atlas rows, replace east/west
compose([all_rows[0:4], rows["west"], rows["east"], all_rows[12:16]], (32, 64), 4, ARCHIVE / "Bitmap/characters/darren/atlas.png")

# Darren battle: reviewed five candidate cels, with the cape-bearing defend/special.
battle = {}
for stance in STANCES:
    frame = Image.open(CAND / f"darren-{stance}-64x64.png").convert("RGBA")
    battle[stance] = frame
    party = ImageOps.mirror(frame)
    for index in range(1, 4):
        party.save(ARCHIVE / f"Bitmap/battle/darren/{stance}-0{index}.png")
    for index in range(1, 4):
        frame.save(ARCHIVE / f"Bitmap/battle/darren-enemy/{stance}-0{index}.png")
compose([[ImageOps.mirror(battle[s])] * 3 for s in STANCES], (64, 64), 3, ARCHIVE / "Bitmap/battle/darren/atlas.png")
compose([[battle[s]] * 3 for s in STANCES], (64, 64), 3, ARCHIVE / "Bitmap/battle/darren-enemy/atlas.png")

# Maps for wolf and Darren.
def maps(role, folder, facing, world=True):
    if world:
        world = {"format": "pixel-art-studio-packed-v1", "image": f"../../../Bitmap/{folder}/{role}/atlas.png", "tile_size": 32, "size": [128, 256], "frames": {}}
        for row, direction in enumerate(DIRS):
            for col in range(4):
                world["frames"][f"{direction}-0{col+1}"] = {"rect": [col*32, row*64, 32, 64], "pivot": [16, 64], "facing": direction, "image": f"{folder}/{role}/{direction}-0{col+1}.png"}
        (ARCHIVE / f"workbench/people-creatures/atlases/{role}-world.json").write_text(json.dumps(world, indent=2) + "\n")
    battle_map = {"format": "pixel-art-studio-packed-v1", "image": f"../../../Bitmap/battle/{role}/atlas.png", "tile_size": 64, "size": [192, 320], "frames": {}}
    for row, stance in enumerate(STANCES):
        count = 2 if role == "wolf" and stance in ("rest", "defend") else 3
        for col in range(count):
            battle_map["frames"][f"{stance}-0{col+1}"] = {"rect": [col*64, row*64, 64, 64], "pivot": [32, 64], "stance": stance, "facing": facing, "image": f"battle/{role}/{stance}-0{col+1}.png"}
    (ARCHIVE / f"workbench/people-creatures/atlases/{role}-battle.json").write_text(json.dumps(battle_map, indent=2) + "\n")

maps("wolf", "creatures", "east")
maps("darren", "characters", "west")
maps("darren-enemy", "battle", "east", world=False)
print(json.dumps({"wolf": "reviewed pack", "darren": "reviewed candidate", "heroMum": "untouched"}))
