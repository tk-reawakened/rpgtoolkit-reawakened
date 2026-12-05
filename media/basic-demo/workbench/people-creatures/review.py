"""Write the review contact sheets into proof/ (PIL only; run after build.py).

- proof/world-scale.png: every new person and creature in its four directions, at the shipped 1x size and 3x.
- proof/battle-poses.png: the five battle stances of all eight people (including Hero and Mum) and six creatures at 2x.
"""
from pathlib import Path
from PIL import Image

ARCHIVE = Path(__file__).resolve().parents[2]
OUT = Path(__file__).resolve().parent / "proof"
PEOPLE = ["destiny", "pip", "darren", "townsperson-shopkeeper", "townsperson-villager", "townsperson-courier"]
CREATURES = ["slime", "bat", "beetle", "wolf", "wisp", "golem"]
STANCES = [("rest", 2), ("fight", 3), ("defend", 2), ("special", 3), ("die", 3)]
GROUND = (92, 118, 78, 255)
SKY = (60, 70, 120, 255)


def world_scale():
    rows = PEOPLE + CREATURES
    width = 4 * 96
    sheet = Image.new("RGBA", (width * len(rows), 192 + 8 + 64), GROUND)
    for index, ident in enumerate(rows):
        group = "characters" if ident in PEOPLE else "creatures"
        atlas = Image.open(ARCHIVE / "Bitmap" / group / ident / "atlas.png").convert("RGBA")
        standing = Image.new("RGBA", (4 * 32, 64), GROUND)
        for row in range(4):
            standing.alpha_composite(atlas.crop((0, row * 64, 32, row * 64 + 64)), (row * 32, 0))
        x = index * width
        sheet.alpha_composite(standing.resize((4 * 96, 192), Image.NEAREST), (x, 0))
        sheet.alpha_composite(standing, (x + 32, 200))
    sheet.save(OUT / "world-scale.png")


def style_side_by_side():
    """The supplied reference next to the new art, at the shipped size and at 3x, in one row order."""
    supplied = [("characters", "hero"), ("characters", "mum")]
    new = [("characters", i) for i in PEOPLE] + [("creatures", i) for i in CREATURES]
    width = 4 * 96
    sheet = Image.new("RGBA", (width * (len(supplied) + len(new)), 192 + 8 + 64), GROUND)
    for index, (group, ident) in enumerate(supplied + new):
        atlas = Image.open(ARCHIVE / "Bitmap" / group / ident / "atlas.png").convert("RGBA")
        standing = Image.new("RGBA", (4 * 32, 64), GROUND)
        for row in range(4):
            standing.alpha_composite(atlas.crop((0, row * 64, 32, row * 64 + 64)), (row * 32, 0))
        x = index * width
        sheet.alpha_composite(standing.resize((4 * 96, 192), Image.NEAREST), (x, 0))
        sheet.alpha_composite(standing, (x + 32, 200))
    sheet.save(OUT / "style-side-by-side.png")


def battle_poses():
    rows = ["hero", "mum"] + PEOPLE + CREATURES
    columns = sum(count for _, count in STANCES)
    sheet = Image.new("RGBA", (columns * 64 * 2, len(rows) * 64 * 2), SKY)
    for index, ident in enumerate(rows):
        atlas = Image.open(ARCHIVE / "Bitmap" / "battle" / ident / "atlas.png").convert("RGBA")
        col = 0
        for row, (_, count) in enumerate(STANCES):
            for frame in range(count):
                cell = atlas.crop((frame * 64, row * 64, frame * 64 + 64, row * 64 + 64)).resize((128, 128), Image.NEAREST)
                sheet.alpha_composite(cell, (col * 128, index * 128))
                col += 1
    sheet.save(OUT / "battle-poses.png")


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    world_scale()
    style_side_by_side()
    battle_poses()
    print("wrote proof/world-scale.png, proof/style-side-by-side.png and proof/battle-poses.png")
