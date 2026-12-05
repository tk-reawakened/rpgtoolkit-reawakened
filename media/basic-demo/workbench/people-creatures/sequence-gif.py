"""Compose the full-screen attack capture into a small GIF and drop the intermediate frames."""
from pathlib import Path
from PIL import Image

FOLDER = Path(__file__).resolve().parent / "proof" / "candidate-hero-attack4"
frames = sorted((FOLDER / "sequence-frames").glob("tick-*.png"))
if not frames:
    raise SystemExit("no captured frames; run candidate-attack-sequence.mjs first")
images = [Image.open(path).convert("RGB") for path in frames]
images[0].save(FOLDER / "sequence.gif", save_all=True, append_images=images[1:], duration=100, loop=0, optimize=True)
print(f"wrote {FOLDER / 'sequence.gif'} from {len(images)} frames")
