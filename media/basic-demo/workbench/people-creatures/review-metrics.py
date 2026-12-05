"""Measure a sprite's proportions for the side-by-side review gate.

Reports the bounding box, total height, and an estimate of the head: the widest run near the top, ended at the first
narrow row (the neck). Head height and width are given as fractions of the figure's height, so the supplied chibi and a
candidate can be compared without eyeballing.

Usage: python3 review-metrics.py FRAME.png [FRAME.png ...]
"""
from argparse import ArgumentParser
from pathlib import Path

from PIL import Image


def rows(image: Image.Image):
    alpha = image.convert("RGBA").getchannel("A")
    box = alpha.getbbox()
    if box is None:
        raise SystemExit("empty frame")
    left, top, right, bottom = box
    profile = []
    for y in range(top, bottom):
        xs = [x for x in range(left, right) if alpha.getpixel((x, y)) > 0]
        profile.append((y, (min(xs), max(xs), len(xs)) if xs else None))
    return box, profile


def head_estimate(profile):
    """The head: from the first row to the first narrow row below a wide crown (the neck)."""
    widths = [(y, span[2] if span else 0, span) for y, span in profile]
    tallest = max(width for _, width, _ in widths)
    crown = [y for y, width, _ in widths if width >= tallest * 0.55]
    if not crown:
        return None
    neck = None
    for (y, width, _) in widths:
        if y <= crown[0]:
            continue
        if width <= tallest * 0.35:
            neck = y
            break
    if neck is None:
        return None
    head_rows = [span for y, width, span in widths if crown[0] <= y < neck]
    width = max(span[1] - span[0] + 1 for span in head_rows)
    return {"top": crown[0], "neck": neck, "height": neck - crown[0], "width": width}


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("frames", nargs="+", type=Path)
    args = parser.parse_args()
    for path in args.frames:
        image = Image.open(path)
        box, profile = rows(image)
        total = box[3] - box[1]
        head = head_estimate(profile)
        print(f"{path.name}: cell {image.width}x{image.height} bbox {box} total-height {total}px")
        if head is None:
            print("  head estimate: not found")
            continue
        print(f"  head: rows {head['top']}..{head['neck']} = {head['height']}px "
              f"({head['height'] / total:.0%} of height), width {head['width']}px "
              f"({head['width'] / total:.0%} of height)")
        widths = " ".join(str(span[2] if span else 0) for _, span in profile[::4])
        print(f"  row widths (every 4th row): {widths}")


if __name__ == "__main__":
    main()
