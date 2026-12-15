"""Slice the supplied Epic 33 chibi sheets, mirror Hero's broken west row from east, and describe walk/rest clips."""
from argparse import ArgumentParser
import json
from pathlib import Path

from PIL import Image

CEL_WIDTH = 32
CEL_HEIGHT = 64
STEPS = 4
DIRECTIONS = ("south", "west", "east", "north")
WALK_SECONDS = 0.15
ANCHOR = [16, 64]
CHARACTERS = ("hero", "mum")
FRAME_OFFSETS = {"north-04": (2, 4)}
MIRROR_ROWS = {("hero", "west"): "east"}


def write_json(dest, data):
    dest.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def build(sources, archive):
    project_study = archive / "workbench" / "character-walk"
    project_study.mkdir(parents=True, exist_ok=True)
    clips = []
    for character in CHARACTERS:
        source = sources / f"{character}-chibi-walk-corrected.png"
        bitmap_dir = archive / "Bitmap" / "characters" / character
        bitmap_dir.mkdir(parents=True, exist_ok=True)
        with Image.open(source) as image:
            sheet = image.convert("RGBA")
        assert sheet.size == (STEPS * CEL_WIDTH, len(DIRECTIONS) * CEL_HEIGHT), source.name

        # Keep native pixels, register the shifted north stride to the shared baseline,
        # and mirror Hero's west row from its clean east row.
        atlas = sheet.copy()
        frames = {}
        for row, facing in enumerate(DIRECTIONS):
            names = []
            mirror_source = MIRROR_ROWS.get((character, facing))
            source_row = row if mirror_source is None else DIRECTIONS.index(mirror_source)
            for column in range(STEPS):
                x, y = column * CEL_WIDTH, row * CEL_HEIGHT
                key = f"{facing}-{column + 1:02d}"
                sx, sy = column * CEL_WIDTH, source_row * CEL_HEIGHT
                cel = sheet.crop((sx, sy, sx + CEL_WIDTH, sy + CEL_HEIGHT))
                if mirror_source is not None:
                    cel = cel.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
                    atlas.paste(cel, (x, y))
                offset = FRAME_OFFSETS.get(key)
                if offset is not None:
                    left, top, right, bottom = cel.getchannel("A").getbbox()
                    dx, dy = offset
                    assert 0 <= left + dx < right + dx <= CEL_WIDTH, key
                    assert 0 <= top + dy < bottom + dy <= CEL_HEIGHT, key
                    aligned = Image.new("RGBA", cel.size)
                    aligned.paste(cel.crop((left, top, right, bottom)), (left + dx, top + dy))
                    cel = aligned
                    atlas.paste(cel, (x, y))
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
                if mirror_source is not None:
                    frames[key]["mirrored_from"] = f"{mirror_source}-{column + 1:02d}"
                if offset is not None:
                    frames[key]["source_offset"] = list(offset)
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
        atlas.save(bitmap_dir / "atlas.png")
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
