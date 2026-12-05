"""Compose the Mum yoga candidate plate: supplied Mum beside the pose at 1x and 8x."""
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE / "proof" / "candidate-mum-yoga"
ARCHIVE = HERE.parents[1]
GROUND = (92, 118, 78, 255)

supplied = Image.open(ARCHIVE / "Bitmap" / "characters" / "mum" / "south-01.png").convert("RGBA")
pose = Image.open(OUT / "mum-yoga-32x64.png").convert("RGBA")
strip = Image.new("RGBA", (32 * 2 + 16, 64 + 16), GROUND)
strip.alpha_composite(supplied, (8, 8))
strip.alpha_composite(pose, (8 + 40, 8))
zoom = Image.new("RGBA", (32 * 8 * 2 + 24, 64 * 8), GROUND)
zoom.alpha_composite(supplied.resize((256, 512), Image.NEAREST), (8, 0))
zoom.alpha_composite(pose.resize((256, 512), Image.NEAREST), (272, 0))
plate = Image.new("RGBA", (max(strip.width, zoom.width), strip.height + zoom.height + 8), GROUND)
plate.alpha_composite(strip, (0, 0))
plate.alpha_composite(zoom, (0, strip.height + 8))
plate.save(OUT / "plate.png")
print("wrote plate.png")
