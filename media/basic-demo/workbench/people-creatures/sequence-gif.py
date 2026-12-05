"""Compose the full-screen attack capture into a small GIF and drop the intermediate frames.

The capture script samples every 4 engine ticks (60 Hz), so one GIF frame is ~67 ms. Passing a different
--ticks keeps the playback honest if the sampling cadence changes.
"""
from argparse import ArgumentParser
from pathlib import Path
from PIL import Image

FOLDER = Path(__file__).resolve().parent / "proof" / "candidate-hero-attack4"
frames = sorted((FOLDER / "sequence-frames").glob("tick-*.png"))
if not frames:
    raise SystemExit("no captured frames; run candidate-attack-sequence.mjs first")
images = [Image.open(path).convert("RGB") for path in frames]
parser = ArgumentParser(description=__doc__)
parser.add_argument("--ticks", type=int, default=4, help="engine ticks between captured frames (default 4)")
args = parser.parse_args()
duration = round(args.ticks * 1000 / 60)
images[0].save(FOLDER / "sequence.gif", save_all=True, append_images=images[1:], duration=duration, loop=0, optimize=True)
print(f"wrote {FOLDER / 'sequence.gif'} from {len(images)} frames at {duration} ms/frame ({args.ticks} ticks)")
