#!/usr/bin/env python3
"""Matte, crop and downscale one generated prop to the 32-pixel grid, then compare it at 1x with the supplied props."""
from __future__ import annotations

import json
from collections import deque
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
RAW = HERE / "market-stall.raw.png"
BG = (58, 66, 82)  # #3a4252, the requested plain background


def matte(image: Image.Image, bg=BG, tolerance: int = 18) -> Image.Image:
    image = image.convert("RGBA")
    width, height = image.size
    pixels = image.load()
    seen = bytearray(width * height)
    queue = deque()
    for x in range(width):
        queue.append((x, 0)); queue.append((x, height - 1))
    for y in range(height):
        queue.append((0, y)); queue.append((width - 1, y))
    while queue:
        x, y = queue.popleft()
        if not (0 <= x < width and 0 <= y < height):
            continue
        index = y * width + x
        if seen[index]:
            continue
        seen[index] = 1
        r, g, b, a = pixels[x, y]
        if abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2]) > tolerance * 3 or a == 0:
            continue
        pixels[x, y] = (r, g, b, 0)
        queue.extend(((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)))
    return image


def key_enclosed_background(image: Image.Image, bg=BG, tolerance: int = 10) -> Image.Image:
    """Remove every pixel that is the flat background, including gaps enclosed by the artwork."""
    width, height = image.size
    pixels = image.load()
    for y in range(height):
        for x in range(width):
            r, g, b, a = pixels[x, y]
            if a and abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2]) <= tolerance * 3:
                pixels[x, y] = (r, g, b, 0)
    return image


def drop_shadow(image: Image.Image) -> Image.Image:
    """Remove the flat contact shadow the generator baked in: low-saturation dark pixels touching transparency."""
    width, height = image.size
    pixels = image.load()
    queue = deque()
    for y in range(height):
        for x in range(width):
            if pixels[x, y][3] == 0:
                queue.append((x, y))
    while queue:
        x, y = queue.popleft()
        for nx, ny in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
            if not (0 <= nx < width and 0 <= ny < height):
                continue
            r, g, b, a = pixels[nx, ny]
            if a == 0:
                continue
            if max(r, g, b) - min(r, g, b) < 32 and b >= r - 3 and max(r, g, b) < 135:
                pixels[nx, ny] = (r, g, b, 0)
                queue.append((nx, ny))
    return image


def art_box(image: Image.Image) -> tuple[int, int, int, int]:
    """Bounding box of the coloured artwork: drop the flat bluish contact shadow below the feet."""
    width, height = image.size
    pixels = image.load()
    rows = []
    for y in range(height):
        count = 0
        for x in range(width):
            r, g, b, a = pixels[x, y]
            if a and max(r, g, b) - min(r, g, b) > 34 and max(r, g, b) > 70:
                count += 1
        rows.append(count)
    bottom = max(y for y, count in enumerate(rows) if count >= 8)
    left = width; right = 0
    for y in range(height):
        if not rows[y]:
            continue
        for x in range(width):
            r, g, b, a = pixels[x, y]
            if a and max(r, g, b) - min(r, g, b) > 34 and max(r, g, b) > 70:
                left = min(left, x); right = max(right, x)
    return (max(0, left - 1), 0, min(width, right + 2), min(height, bottom + 1))


def downscale(image: Image.Image, cells: int) -> Image.Image:
    bbox = art_box(image)
    art = image.crop(bbox)
    target = cells * 32
    scale = min((target - 2) / art.width, (target - 2) / art.height)
    size = (max(1, round(art.width * scale)), max(1, round(art.height * scale)))
    small = art.resize(size, Image.Resampling.BOX)
    # Keep the silhouette, quantise colour to a compact palette, then centre on the cell canvas.
    alpha = small.getchannel("A").point(lambda v: 255 if v >= 110 else 0)
    rgb = small.convert("RGB")
    quant = rgb.quantize(colors=32, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert("RGBA")
    quant.putalpha(alpha)
    canvas = Image.new("RGBA", (target, target), (0, 0, 0, 0))
    canvas.alpha_composite(quant, ((target - size[0]) // 2, 0))
    # Anchor row: the lowest opaque foot pixel sits on target - 2, matching the pack's bottom-centre anchors.
    opaque = canvas.getchannel("A").getbbox()
    if opaque is not None:
        moved = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
        moved.alpha_composite(canvas, (0, target - 2 - (opaque[3] - 1)))
        canvas = moved
    return canvas


def zoom(image: Image.Image, factor: int) -> Image.Image:
    return image.resize((image.width * factor, image.height * factor), Image.Resampling.NEAREST)


def supplied_frames() -> dict[str, tuple[int, int, int, int]]:
    atlas = json.loads((ROOT / "media/basic-demo/workbench/street-props/atlas.json").read_text())
    return {key: tuple(frame["rect"]) for key, frame in atlas["frames"].items()}


def main():
    raw = Image.open(RAW)
    cut = drop_shadow(key_enclosed_background(matte(raw)))
    cut.save(HERE / "market-stall-matted.png", optimize=True)
    sizes = {}
    for cells in (2, 3):
        sprite = downscale(cut, cells)
        sprite.save(HERE / f"market-stall-{cells}x{cells}.png", optimize=True)
        sizes[cells] = sprite
    # Comparison at 1x and 2x on the grass-green review background, beside supplied street props.
    atlas = Image.open(ROOT / "media/basic-demo/Bitmap/epic-33-street-props-atlas.png").convert("RGBA")
    frames = supplied_frames()
    picks = ["solar-bench-front", "potion-vending-front", "recycle-green-front", "sign-stop", "hydrant-brass-front"]
    sprites = [(pick, atlas.crop((x, y, x + w, y + h))) for pick, (x, y, w, h) in ((p, frames[p]) for p in picks)]
    for factor in (1, 2):
        cell = 128 * factor
        sheet = Image.new("RGBA", (len(picks) * cell + 220 * factor, 140 * factor + 40), "#5a6b52")
        draw = ImageDraw.Draw(sheet)
        for index, (pick, sprite) in enumerate(sprites):
            img = zoom(sprite, factor)
            sheet.alpha_composite(img, (index * cell + (cell - img.width) // 2, 100 * factor + 20 - img.height))
            draw.text((index * cell + 6, 4), pick, fill="white")
        stall = zoom(sizes[3], factor)
        x = len(picks) * cell + 20 * factor
        sheet.alpha_composite(stall, (x, 120 * factor + 20 - stall.height))
        draw.text((x, 4), "generated market stall (3x3)", fill="white")
        sheet.convert("RGB").save(HERE / f"comparison-{factor}x.png", optimize=True)
    record = {
        "candidate": "market-stall",
        "status": "draft candidate; not in a release pack",
        "source": "OpenAI Codex built-in image_gen, reference-guided",
        "session": "01a24694-2ef0-7c20-b1ff-b7401bd924ec",
        "agentModel": "gpt-6.1-terra",
        "references": ["media/basic-demo/reference/street-props-a.png", "media/basic-demo/reference/street-props-b.png", "media/basic-demo/Bitmap/epic-33-street-props-atlas.png"],
        "prompt": "market-stall.prompt.txt",
        "terms": "OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (retrieved 2026-12-05)",
        "modifications": "background matte, crop, BOX downscale to the 32 px grid, 32-colour quantisation; see adopt.py",
        "inputs": "the attached supplied street-prop sheets and atlas, used as visual references; not redistributed",
        "licence": "project dedication (CC0-1.0 only to the extent the project holds rights); no independent clearance claimed",
    }
    (HERE / "provenance.json").write_text(json.dumps(record, indent=2) + "\n")
    print("wrote", sorted(p.name for p in HERE.glob("*.png")))


if __name__ == "__main__":
    main()
