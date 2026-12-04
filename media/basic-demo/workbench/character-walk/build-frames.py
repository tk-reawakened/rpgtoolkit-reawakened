"""Slice the supplied Epic 33 chibi sheets and describe their walk and rest clips."""
from argparse import ArgumentParser
import json
from pathlib import Path
from shutil import copyfile

from PIL import Image

CEL_WIDTH = 32
CEL_HEIGHT = 64
STEPS = 4
DIRECTIONS = ("south", "west", "east", "north")
WALK_SECONDS = 0.15
ANCHOR = [16, 64]
CHARACTERS = ("hero", "mum")


def write_json(dest, data):
    dest.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def build(sources, archive):
    project_study = archive / "workbench" / "character-walk"
    project_study.mkdir(parents=True, exist_ok=True)
    clips = []
    for character in CHARACTERS:
        source = sources / f"{character}-chibi-walk-source.png"
        bitmap_dir = archive / "Bitmap" / "characters" / character
        bitmap_dir.mkdir(parents=True, exist_ok=True)
        with Image.open(source) as image:
            sheet = image.convert("RGBA")
        assert sheet.size == (STEPS * CEL_WIDTH, len(DIRECTIONS) * CEL_HEIGHT), source.name

        # The supplied sheet is already registered at native scale.
        # Individual cels are needed for the animation's image references.
        copyfile(source, bitmap_dir / "atlas.png")
        frames = {}
        for row, facing in enumerate(DIRECTIONS):
            names = []
            for column in range(STEPS):
                x, y = column * CEL_WIDTH, row * CEL_HEIGHT
                key = f"{facing}-{column + 1:02d}"
                cel = sheet.crop((x, y, x + CEL_WIDTH, y + CEL_HEIGHT))
                alpha = cel.getchannel("A")
                assert alpha.getextrema() == (0, 255), key
                assert alpha.getbbox()[3] == 63, key
                cel.save(bitmap_dir / f"{key}.png")
                frames[key] = {
                    "rect": [x, y, CEL_WIDTH, CEL_HEIGHT],
                    "pivot": ANCHOR,
                    "facing": facing,
                    "image": f"characters/{character}/{key}.png",
                }
                names.append(frames[key]["image"])
            clips.extend([
                {
                    "file": f"characters/{character}/walk-{facing}.anm",
                    "delay": WALK_SECONDS,
                    "frames": names,
                },
                {
                    "file": f"characters/{character}/idle-{facing}.anm",
                    "delay": WALK_SECONDS,
                    "frames": [names[0]],
                },
            ])
        write_json(project_study / f"{character}-atlas.json", {
            "format": "pixel-art-studio-packed-v1",
            "image": f"../../Bitmap/characters/{character}/atlas.png",
            "source": f"../../reference/{source.name}",
            "tile_size": 32,
            "size": list(sheet.size),
            "frames": frames,
        })
    write_json(project_study / "clips.json", {
        "canvas": [CEL_WIDTH, CEL_HEIGHT],
        "row_order": list(DIRECTIONS),
        "anchor": ANCHOR,
        "clips": clips,
    })


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("sources", type=Path)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    build(args.sources, args.archive)
