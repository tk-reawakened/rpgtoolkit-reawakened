"""Compose the candidate review plate: 1x game slots and 3x detail, supplied art first."""
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE / "proof" / "candidate-hero-fight"
ARCHIVE = HERE.parents[1]
GROUND = (92, 118, 78, 255)

world = Image.open(ARCHIVE / "Bitmap" / "characters" / "hero" / "west-01.png").convert("RGBA")
rest = Image.open(OUT / "screen-rest-1x.png").convert("RGBA")
old = Image.open(OUT / "screen-old-1x.png").convert("RGBA")
new = Image.open(OUT / "screen-candidate-1x.png").convert("RGBA")

# The world sprite is 32x64; centre it in a 64x64 cell so the 1x row shares the battle slot size.
world_cell = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
world_cell.alpha_composite(world, (16, 0))

tiles = [("world", world_cell), ("rest", rest), ("old", old), ("candidate", new)]
pad, gap = 8, 6
width = len(tiles) * (64 + gap) + pad
one = Image.new("RGBA", (width, 64 + 2 * pad), GROUND)
three = Image.new("RGBA", (width * 3, 64 * 3 + 2 * pad), GROUND)
for index, (_, image) in enumerate(tiles):
    x = pad + index * (64 + gap)
    one.alpha_composite(image, (x, pad))
    three.alpha_composite(image.resize((192, 192), Image.NEAREST), ((x) * 3, pad))
plate = Image.new("RGBA", (max(one.width, three.width), one.height + three.height + gap), GROUND)
plate.alpha_composite(one, (0, 0))
plate.alpha_composite(three, (0, one.height + gap))
plate.save(OUT / "plate.png")
print(plate.size)
