#!/usr/bin/env python3
"""Adopt the batch-1 generated props: matte, outline-preserving shadow cleanup, grid downscale, anchor, comparisons, provenance."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

from PIL import Image, ImageDraw

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from adopt import art_box, downscale, key_enclosed_background, matte, trim_shadow_remnants  # noqa: E402

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[6]
ITEMS = [("stone-well", 3), ("wooden-cart", 3)]
SESSION_LOG = Path.home() / ".codex" / "sessions"


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()



def assert_opacity(name: str, raw: Image.Image, cut: Image.Image) -> None:
    """Meaningful pixel assertions: interior shaft opaque, true background gap transparent, rim mostly opaque."""
    raw_px = raw.convert("RGB").load(); cut_px = cut.load(); width, height = raw.size
    bg = raw_px[2, 2]
    def distance(c): return abs(c[0] - bg[0]) + abs(c[1] - bg[1]) + abs(c[2] - bg[2])
    if name == "stone-well":
        shaft = (width // 2, int(height * 0.86))
        if distance(raw_px[shaft]) < 30:
            shaft = next((x, y) for y in range(int(height * 0.75), int(height * 0.95), 3) for x in range(width // 2 - 40, width // 2 + 40, 3) if distance(raw_px[x, y]) > 50)
        if cut_px[shaft][3] != 255:
            raise SystemExit(f"{name}: shaft sample {shaft} lost opacity")
        gap = next(((x, y) for y in range(int(height * 0.45), int(height * 0.75), 2) for x in range(width // 2 - 60, width // 2 + 60, 2) if distance(raw_px[x, y]) <= 3), None)
        if gap is not None and cut_px[gap][3] != 0:
            raise SystemExit(f"{name}: background gap {gap} is not transparent")
    if name == "wooden-cart":
        iron = [(x, y) for y in range(int(height * 0.45), int(height * 0.9), 2) for x in range(0, width // 2, 2)
                if distance(raw_px[x, y]) > 25 and abs(raw_px[x, y][0] - raw_px[x, y][1]) < 18 and abs(raw_px[x, y][2] - raw_px[x, y][1]) < 18 and 35 <= max(raw_px[x, y]) <= 110]
        if iron:
            opaque = sum(1 for point in iron if cut_px[point][3] == 255)
            if opaque / len(iron) < 0.95:
                raise SystemExit(f"{name}: far-wheel rim samples only {opaque}/{len(iron)} opaque")
    print(f"{name}: opacity assertions passed")


def drop_small_islands(image: Image.Image, minimum: int = 6) -> Image.Image:
    """Remove detached specks smaller than `minimum` pixels; keeps the well's interior and cart rim."""
    from collections import deque
    width, height = image.size
    pixels = image.load()
    seen = bytearray(width * height)
    for y in range(height):
        for x in range(width):
            if seen[y * width + x] or pixels[x, y][3] == 0:
                continue
            queue = deque([(x, y)]); component = []
            seen[y * width + x] = 1
            while queue:
                cx, cy = queue.popleft(); component.append((cx, cy))
                for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
                    if 0 <= nx < width and 0 <= ny < height and not seen[ny * width + nx] and pixels[nx, ny][3] > 0:
                        seen[ny * width + nx] = 1; queue.append((nx, ny))
            if len(component) < minimum:
                for cx, cy in component:
                    r, g, b, _ = pixels[cx, cy]; pixels[cx, cy] = (r, g, b, 0)
    return image


def zoom(image: Image.Image, factor: int) -> Image.Image:
    return image.resize((image.width * factor, image.height * factor), Image.Resampling.NEAREST)


def main():
    produced = {}
    for name, cells in ITEMS:
        raw = Image.open(HERE / f"{name}.raw.png")
        bg = raw.convert("RGB").getpixel((2, 2))
        cut = drop_small_islands(key_enclosed_background(matte(raw, bg=bg, tolerance=12), bg=bg, tolerance=3))
        assert_opacity(name, raw, cut)
        sprite = downscale(cut, cells)
        sprite.save(HERE / f"{name}-{cells}x{cells}.png", optimize=True)
        produced[name] = sprite
        # Provenance manifests are kept separately from sprite conversion; this script never rewrites them.
    atlas = Image.open(ROOT / "media/basic-demo/Bitmap/epic-33-street-props-atlas.png").convert("RGBA")
    frames = json.loads((ROOT / "media/basic-demo/workbench/street-props/atlas.json").read_text())["frames"]
    picks = ["solar-bench-front", "potion-vending-front", "hydrant-brass-front"]
    sprites = [(p, atlas.crop((*frames[p]["rect"][:2], frames[p]["rect"][0] + frames[p]["rect"][2], frames[p]["rect"][1] + frames[p]["rect"][3]))) for p in picks]
    for factor in (1, 2):
        cell = 128 * factor
        sheet = Image.new("RGBA", (len(sprites + list(produced.items())) * cell + 20, 140 * factor + 40), "#5a6b52")
        draw = ImageDraw.Draw(sheet)
        entries = [(p, s) for p, s in sprites] + [(n, s) for n, s in produced.items()]
        for index, (label, sprite) in enumerate(entries):
            img = zoom(sprite, factor)
            sheet.alpha_composite(img, (index * cell + (cell - img.width) // 2, 120 * factor + 20 - img.height))
            draw.text((index * cell + 6, 4), label, fill="white")
        sheet.convert("RGB").save(HERE / f"comparison-{factor}x.png", optimize=True)
    print("wrote", sorted(p.name for p in HERE.glob("*.png")))


if __name__ == "__main__":
    main()
