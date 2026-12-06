"""Check a set of animation frames for the invariants the starter family advertises.

Fails (exit 1) on: non-binary alpha, a frame off the shared baseline, a figure touching the cell edge (clipping),
an empty frame, or two consecutive frames of a walk clip that are identical. Prints a compact report for every input.

Usage:
  python3 check-frames.py 'Bitmap/characters/hero/*.png' --cell 32x64 [--min-body 48] [--allow-edge]
  python3 check-frames.py 'proof/candidate-mum-yoga/project/Bitmap/characters/mum/yoga-tree-01.png' --cell 32x64
"""
from argparse import ArgumentParser
from collections import defaultdict
from pathlib import Path
import hashlib
import sys

from PIL import Image


def body_top(alpha, width, height, min_width=6):
    box = alpha.getbbox()
    if box is None:
        return None
    for y in range(box[1], box[3]):
        if sum(1 for x in range(box[0], box[2]) if alpha.getpixel((x, y))) >= min_width:
            return y
    return box[1]


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("patterns", nargs="+")
    parser.add_argument("--cell", default="32x64")
    parser.add_argument("--baseline", type=int, default=62)
    parser.add_argument("--min-body", type=int, default=0, help="minimum body height (weapon excluded)")
    parser.add_argument("--allow-edge", action="store_true")
    parser.add_argument("--allow-lift", action="store_true", help="skip the baseline check (a hopping or floating frame)")
    parser.add_argument("--walk", action="store_true", help="consecutive frames of one direction must differ")
    args = parser.parse_args()
    width, height = (int(value) for value in args.cell.lower().split("x"))
    files = sorted({path for pattern in args.patterns for path in Path().glob(pattern)})
    problems = []
    hashes = defaultdict(list)
    for path in files:
        image = Image.open(path).convert("RGBA")
        if image.size != (width, height):
            problems.append(f"{path}: cell {image.size} != {width}x{height}")
            continue
        alpha = image.getchannel("A")
        values = set(alpha.get_flattened_data())
        if not values <= {0, 255}:
            problems.append(f"{path}: soft alpha ({len(values - {0, 255})} non-binary values)")
        box = alpha.getbbox()
        if box is None:
            problems.append(f"{path}: empty frame")
            continue
        if not args.allow_lift and box[3] - 1 != args.baseline:
            problems.append(f"{path}: bottom {box[3] - 1} != baseline {args.baseline}")
        if not args.allow_edge and (box[0] == 0 or box[2] == width or box[1] == 0):
            problems.append(f"{path}: touches the cell edge (bbox {box})")
        top = body_top(alpha, width, height)
        body = args.baseline + 1 - top if top is not None else 0
        if body < args.min_body:
            problems.append(f"{path}: body {body}px < {args.min_body}px")
        digest = hashlib.sha256(image.tobytes()).hexdigest()
        hashes[digest].append(str(path))
        print(f"{path}: bbox {box} body {body}px alpha {sorted(values)}")
    if args.walk:
        for digest, group in hashes.items():
            if len(group) > 1:
                problems.append(f"identical frames: {', '.join(group)}")
    if problems:
        print("\nFAIL")
        for line in problems:
            print(" - " + line)
        return 1
    print(f"\nOK: {len(files)} frames, cell {width}x{height}, baseline {args.baseline}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
