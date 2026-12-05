"""Install the derived reference art into the archive family (not Hero/Mum) and rebuild archive atlases.

The pack builder reads candidate sources separately; this writes the archive family the tests and generic proof read.
Hero and Mum are never touched. Animation clips are written by write-reference-archive.mjs after the PNGs land.
"""
from hashlib import sha256
from pathlib import Path
import os
import json

from PIL import Image, ImageOps

if os.environ.get("TKR_PROMOTE_PROPOSALS") != "1":
    raise SystemExit("proposal tooling only: set TKR_PROMOTE_PROPOSALS=1 after independent identity review to write the archive")
ARCHIVE = Path("media/basic-demo")
PROOF = ARCHIVE / "workbench/people-creatures/proof"
DIR_ROWS = ["south", "west", "east", "north"]
STANCES = ["rest", "fight", "defend", "special", "die"]
ROLES = [
    ("destiny", "characters"), ("pip", "characters"), ("darren", "characters"),
    ("townsperson-shopkeeper", "characters"), ("townsperson-villager", "characters"), ("townsperson-courier", "characters"),
    ("slime", "creatures"), ("bat", "creatures"), ("beetle", "creatures"),
    ("wolf", "creatures"), ("wisp", "creatures"), ("golem", "creatures"),
]


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def compose(rows, cell, columns, destination):
    image = Image.new("RGBA", (cell[0] * columns, cell[1] * len(rows)))
    for row, frames in enumerate(rows):
        for column, frame in enumerate(frames):
            image.alpha_composite(frame, (column * cell[0], row * cell[1]))
    destination.parent.mkdir(parents=True, exist_ok=True)
    image.save(destination)


for role, folder in ROLES:
    source = PROOF / f"candidate-{role}"
    root = ARCHIVE / "Bitmap" / folder / role
    rows = []
    for direction in DIR_ROWS:
        frames = []
        for index, letter in enumerate("abcd", start=1):
            frame = Image.open(source / f"{role}-walk-{direction}-{letter}-32x64.png").convert("RGBA")
            if frame.size != (32, 64):
                raise SystemExit(f"{role} {direction} frame is {frame.size}")
            frame.save(root / f"{direction}-0{index}.png")
            frames.append(frame)
        rows.append(frames)
    compose(rows, (32, 64), 4, root / "atlas.png")

    battle_rows = []
    for stance in STANCES:
        frame = Image.open(source / f"{role}-battle-{stance}-64x64.png").convert("RGBA")
        if frame.size != (64, 64):
            raise SystemExit(f"{role} {stance} battle is {frame.size}")
        battle_rows.append([frame, frame, frame])
        for index in range(1, 4):
            frame.save(ARCHIVE / "Bitmap/battle" / role / f"{stance}-0{index}.png")
    compose(battle_rows, (64, 64), 3, ARCHIVE / "Bitmap/battle" / role / "atlas.png")
    if role == "darren":
        enemy_rows = []
        for stance in STANCES:
            frame = ImageOps.mirror(battle_rows[STANCES.index(stance)][0])
            enemy_rows.append([frame, frame, frame])
            for index in range(1, 4):
                frame.save(ARCHIVE / "Bitmap/battle/darren-enemy" / f"{stance}-0{index}.png")
        compose(enemy_rows, (64, 64), 3, ARCHIVE / "Bitmap/battle/darren-enemy/atlas.png")
        enemy_map = {"format": "pixel-art-studio-packed-v1", "image": "../../../Bitmap/battle/darren-enemy/atlas.png",
                     "tile_size": 64, "size": [192, 320], "frames": {}}
        for row, stance in enumerate(STANCES):
            for column in range(3):
                enemy_map["frames"][f"{stance}-0{column + 1}"] = {
                    "rect": [column * 64, row * 64, 64, 64], "pivot": [32, 64], "stance": stance,
                    "facing": "east", "image": f"battle/darren-enemy/{stance}-0{column + 1}.png",
                }
        (ARCHIVE / "workbench/people-creatures/atlases/darren-enemy-battle.json").write_text(json.dumps(enemy_map, indent=2) + "\n")

    world_map = {"format": "pixel-art-studio-packed-v1", "image": f"../../../Bitmap/{folder}/{role}/atlas.png",
                 "tile_size": 32, "size": [128, 256], "frames": {}}
    for row, direction in enumerate(DIR_ROWS):
        for column in range(4):
            world_map["frames"][f"{direction}-0{column + 1}"] = {
                "rect": [column * 32, row * 64, 32, 64], "pivot": [16, 64], "facing": direction,
                "image": f"{folder}/{role}/{direction}-0{column + 1}.png",
            }
    (ARCHIVE / "workbench/people-creatures/atlases" / f"{role}-world.json").write_text(json.dumps(world_map, indent=2) + "\n")

    battle_map = {"format": "pixel-art-studio-packed-v1", "image": f"../../../Bitmap/battle/{role}/atlas.png",
                  "tile_size": 64, "size": [192, 320], "frames": {}}
    for row, stance in enumerate(STANCES):
        for column in range(3):
            battle_map["frames"][f"{stance}-0{column + 1}"] = {
                "rect": [column * 64, row * 64, 64, 64], "pivot": [32, 64], "stance": stance,
                "facing": "west" if folder == "characters" else "east", "image": f"battle/{role}/{stance}-0{column + 1}.png",
            }
    (ARCHIVE / "workbench/people-creatures/atlases" / f"{role}-battle.json").write_text(json.dumps(battle_map, indent=2) + "\n")
    print(json.dumps({"role": role, "atlas": digest(root / "atlas.png")}))
