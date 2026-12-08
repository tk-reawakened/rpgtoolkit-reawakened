"""Turn generated reference sheets into the candidate world and battle frames.

The model returns painted cells on magenta, not engine pixels. This derives every frame deterministically: key the
background, crop each equal cell, use one shared scale for the whole sheet so the walk does not bob, place on the
shared 32x64 / 64x64 baseline, binarise alpha and remove the magenta fringe. East is the reviewed generated side; west
is its exact mirror, which the family test requires. The source sheet, its digest and every output digest are recorded.
"""
from hashlib import sha256
from pathlib import Path
import json

from PIL import Image, ImageChops, ImageOps

ROOT = Path("media/basic-demo/workbench/people-creatures/proof")
DIRS = ["south", "east", "north", "west"]
STANCES = ["rest", "fight", "defend", "special", "die"]
ROLES = [
    ("destiny", "human"), ("pip", "human"), ("darren", "human"),
    ("townsperson-shopkeeper", "human"), ("townsperson-villager", "human"), ("townsperson-courier", "human"),
    ("slime", "creature"), ("bat", "creature"), ("beetle", "creature"),
    ("wolf", "creature"), ("wisp", "creature"), ("golem", "creature"),
]
CELL = (32, 64)
BATTLE = (64, 64)
BASELINE = 62


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def keyed(image):
    rgba = image.convert("RGBA")
    px = rgba.load()
    for y in range(rgba.height):
        for x in range(rgba.width):
            r, g, b, a = px[x, y]
            if a and min(r, b) - g > 140:
                px[x, y] = (0, 0, 0, 0)
    return rgba


def premultiplied(image, size):
    rgba = image.convert("RGBA")
    r, g, b, a = rgba.split()
    pre = Image.merge("RGBA", (ImageChops.multiply(r, a), ImageChops.multiply(g, a),
                               ImageChops.multiply(b, a), a))
    small = pre.resize(size, Image.LANCZOS)
    sr, sg, sb, sa = small.split()
    out = Image.new("RGBA", size)
    dest, alpha = out.load(), sa.load()
    for y in range(size[1]):
        for x in range(size[0]):
            av = alpha[x, y]
            if av >= 128:
                dest[x, y] = (min(255, sr.getpixel((x, y)) * 255 // av), min(255, sg.getpixel((x, y)) * 255 // av),
                              min(255, sb.getpixel((x, y)) * 255 // av), 255)
    return out


def cell_crop(sheet, index, columns, rows):
    part = sheet.crop((index % columns * sheet.width // columns, index // columns * sheet.height // rows,
                       (index % columns + 1) * sheet.width // columns, (index // columns + 1) * sheet.height // rows))
    box = part.getchannel("A").getbbox()
    return part.crop(box) if box else part


def keep_components(image, minimum=6):
    """Remove tiny disconnected fragments caused by a pose touching its source cell edge."""
    alpha = image.getchannel("A")
    seen = set()
    components = []
    width, height = image.size
    for y in range(height):
        for x in range(width):
            if alpha.getpixel((x, y)) == 0 or (x, y) in seen:
                continue
            stack = [(x, y)]
            seen.add((x, y))
            members = []
            while stack:
                cx, cy = stack.pop()
                members.append((cx, cy))
                for ny in range(max(0, cy - 1), min(height, cy + 2)):
                    for nx in range(max(0, cx - 1), min(width, cx + 2)):
                        if alpha.getpixel((nx, ny)) and (nx, ny) not in seen:
                            seen.add((nx, ny))
                            stack.append((nx, ny))
            components.append(members)
    if not components:
        return image
    kept = max(components, key=len)
    for members in components:
        if members is kept or len(members) >= minimum:
            continue
        for x, y in members:
            image.putpixel((x, y), (0, 0, 0, 0))
    return image


def clean_edge(image):
    px = image.load()
    for y in range(image.height):
        for x in range(image.width):
            r, g, b, a = px[x, y]
            if a and min(r, b) - g > 55:
                px[x, y] = (0, 0, 0, 0)
    box = image.getchannel("A").getbbox()
    return image.crop(box) if box else image


def place(part, factor, size=CELL, minimum=6):
    target = (max(1, round(part.width * factor)), max(1, round(part.height * factor)))
    small = keep_components(clean_edge(premultiplied(part, target)), minimum)
    out = Image.new("RGBA", size)
    x = (size[0] - small.width) // 2
    out.alpha_composite(small, (x, BASELINE + 1 - small.height))
    return out


def world_frames(role):
    source = ROOT / "reference" / role / "world-source.png"
    sheet = keyed(Image.open(source))
    cells = [cell_crop(sheet, index, 4, 4) for index in range(16)]
    height = max(cell.height for cell in cells)
    width = max(cell.width for cell in cells)
    factor = min(56 / height, 30 / width)
    south = [place(cells[i], factor) for i in range(4)]
    east = [place(cells[4 + i], factor) for i in range(4)]
    north = [place(cells[8 + i], factor) for i in range(4)]
    west = [ImageOps.mirror(frame) for frame in east]
    return {"south": south, "east": east, "north": north, "west": west}, source


def battle_frames(role):
    source = ROOT / "reference" / role / "battle-source.png"
    sheet = keyed(Image.open(source))
    cells = [cell_crop(sheet, index, 5, 1) for index in range(5)]
    factor = min(52 / cells[0].height, 58 / max(cell.width for cell in cells), 58 / max(cell.height for cell in cells))
    frames = {stance: place(cells[index], factor, BATTLE, minimum=300) for index, stance in enumerate(STANCES)}
    rest_height = frames["rest"].getchannel("A").getbbox()[3] - frames["rest"].getchannel("A").getbbox()[1]
    die = frames["die"]
    box = die.getchannel("A").getbbox()
    height = box[3] - box[1]
    if height > rest_height * 0.74:
        figure = die.crop(box)
        target_height = max(1, int(rest_height * 0.70))
        target_width = max(1, round(figure.width * target_height / figure.height))
        small = figure.resize((target_width, target_height), Image.LANCZOS)
        small.putalpha(small.getchannel("A").point(lambda value: 255 if value >= 128 else 0))
        die = Image.new("RGBA", BATTLE)
        die.alpha_composite(small, ((BATTLE[0] - target_width) // 2, BASELINE + 1 - target_height))
        frames["die"] = die
    return frames, source


def main():
    import sys
    only = set(sys.argv[1:])
    manifest = {"roles": []}
    for role, kind in ROLES:
        if only and role not in only:
            continue
        if not (ROOT / "reference" / role / "world-source.png").exists() or not (ROOT / "reference" / role / "battle-source.png").exists():
            console.log if False else None
            continue
        world, world_source = world_frames(role)
        battle, battle_source = battle_frames(role)
        out = ROOT / "reference" / role / "derived"
        out.mkdir(parents=True, exist_ok=True)
        record = {"role": role, "kind": kind, "worldSource": {"path": world_source.as_posix(), "sha256": digest(world_source)},
                  "battleSource": {"path": battle_source.as_posix(), "sha256": digest(battle_source)}, "frames": []}
        for direction in DIRS:
            for index, frame in enumerate(world[direction]):
                path = out / f"{role}-walk-{direction}-{'abcd'[index]}-32x64.png"
                frame.save(path)
                record["frames"].append({"path": path.as_posix(), "sha256": digest(path), "cell": list(CELL), "direction": direction, "frame": index + 1})
        for stance, frame in battle.items():
            path = out / f"{role}-battle-{stance}-64x64.png"
            frame.save(path)
            record["frames"].append({"path": path.as_posix(), "sha256": digest(path), "cell": list(BATTLE), "stance": stance})
        (out / "reference-derivation.json").write_text(json.dumps(record, indent=2) + "\n")
        manifest["roles"].append(record)
        print(json.dumps({"role": role, "world": [world[d][0].getchannel("A").getbbox() for d in DIRS], "battle": {s: frame.getchannel("A").getbbox() for s, frame in battle.items()}}))
    (ROOT / "reference" / "derivation.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
