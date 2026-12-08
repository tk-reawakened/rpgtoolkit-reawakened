"""Cut the generated scenery sheets into game-scale sprites and pack the atlases.

Requires Python 3.10+, Pillow, NumPy and SciPy. Run from this folder:

    python build-sprites.py

Inputs are the archived sheets in ../../reference/scenery/ (see provenance.json). The
background is the flat slate colour each sheet was prompted with; it is removed by
flood-filling from the sheet border, so enclosed dark art is never punched out. Each
sprite is then scaled to the width in spec.py with Lanczos on premultiplied colour,
alpha is made binary (0 or 255) and stray single pixels are dropped.
"""
from __future__ import annotations

import json
import hashlib
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

import layout
import spec

HERE = layout.HERE
REF = layout.REFERENCE / "scenery"
TOLERANCE = 16                            # max channel difference from the sheet background
GAP = 2                                   # transparent pixels between sprites in an atlas
ATLAS_WIDTH = 512

# Which atlas each sheet's sprites are packed into.
ATLAS_OF_SHEET = {
    "trees": "nature", "nature-small": "nature", "cave-props": "cave-dressing",
    "buildings": "buildings",
    "furniture-cottage": "furniture", "furniture-shop": "furniture", "furniture-home": "furniture",
    "openings": "building-parts",
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def foreground(rgb: np.ndarray) -> np.ndarray:
    """True where the sheet shows art: everything that is not background connected to the border."""
    border = np.concatenate([rgb[:6].reshape(-1, 3), rgb[-6:].reshape(-1, 3), rgb[:, :6].reshape(-1, 3), rgb[:, -6:].reshape(-1, 3)])
    bg = np.median(border, axis=0)
    near = np.abs(rgb.astype(int) - bg).max(axis=2) <= TOLERANCE
    labels, _ = ndimage.label(near)
    touching = np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))
    bgmask = np.isin(labels, touching[touching > 0])
    fg = ~bgmask
    fg = ndimage.binary_opening(fg, iterations=1)
    # Drop specks: components smaller than 150 px.
    labels, n = ndimage.label(fg)
    sizes = ndimage.sum(fg, labels, range(1, n + 1))
    keep = np.isin(labels, [i + 1 for i, s in enumerate(sizes) if s >= 150])
    return keep


def components(fg: np.ndarray, dilation: int, rows: int):
    """Reading-order components (merged by dilation) as (mask-of-region, bbox)."""
    grown = ndimage.binary_dilation(fg, iterations=dilation)
    labels, n = ndimage.label(grown)
    boxes = ndimage.find_objects(labels)
    items = []
    for i, box in enumerate(boxes, start=1):
        ys, xs = box
        items.append({"label": i, "cx": (xs.start + xs.stop) / 2, "cy": (ys.start + ys.stop) / 2, "box": box})
    # Split into rows at the largest vertical gaps between centres.
    items.sort(key=lambda it: it["cy"])
    cuts = []
    if rows > 1:
        gaps = sorted(range(1, len(items)), key=lambda k: items[k]["cy"] - items[k - 1]["cy"], reverse=True)[: rows - 1]
        cuts = sorted(gaps)
    ordered, start = [], 0
    for end in [*cuts, len(items)]:
        ordered.extend(sorted(items[start:end], key=lambda it: it["cx"]))
        start = end
    return labels, ordered


def scale_sprite(rgb: np.ndarray, alpha: np.ndarray, width: int) -> Image.Image:
    ys, xs = np.where(alpha)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    rgba = np.dstack([rgb[y0:y1, x0:x1], (alpha[y0:y1, x0:x1] * 255).astype(np.uint8)])
    img = Image.fromarray(rgba, "RGBA")
    height = max(1, round(img.height * width / img.width))
    small = img.convert("RGBa").resize((width, height), Image.LANCZOS).convert("RGBA")
    arr = np.array(small)
    solid = arr[..., 3] >= 128
    # Binary alpha, then remove one-pixel islands.
    solid = ndimage.binary_opening(solid, structure=np.ones((2, 2)), iterations=1) | ndimage.binary_dilation(
        ndimage.binary_opening(solid, structure=np.ones((2, 2))), iterations=1) & solid
    labels, n = ndimage.label(solid, structure=np.ones((3, 3)))
    if n:
        sizes = ndimage.sum(solid, labels, range(1, n + 1))
        solid = np.isin(labels, [i + 1 for i, s in enumerate(sizes) if s >= 6])
    arr[..., 3] = np.where(solid, 255, 0)
    arr[~solid, :3] = 0
    ys, xs = np.where(solid)
    arr = arr[ys.min(): ys.max() + 1, xs.min(): xs.max() + 1]
    img = Image.fromarray(arr, "RGBA")
    small_array = np.array(img)
    visible = small_array[..., 3] >= 128
    palette_pixels = small_array[..., :3][visible]
    palette_image = Image.fromarray(palette_pixels.reshape(1, -1, 3), "RGB").quantize(
        colors=64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    rgb_array = np.array(Image.fromarray(small_array[..., :3], "RGB").quantize(
        palette=palette_image, dither=Image.Dither.NONE).convert("RGB"))
    rgb_array[~visible] = 0
    rgb = Image.fromarray(rgb_array, "RGB")
    alpha = img.getchannel("A").point(lambda value: 255 if value >= 128 else 0)
    return Image.merge("RGBA", (*rgb.split(), alpha))


def pack(images: dict[str, Image.Image]):
    """Shelf-pack tallest first; returns ({id: (x, y)}, (width, height))."""
    order = sorted(images, key=lambda k: (-images[k].height, k))
    x = y = shelf = 0
    placed = {}
    for key in order:
        w, h = images[key].size
        if x + w > ATLAS_WIDTH:
            x, y, shelf = 0, y + shelf + GAP, 0
        placed[key] = (x, y)
        x += w + GAP
        shelf = max(shelf, h)
    height = y + shelf
    height = (height + 7) // 8 * 8
    return placed, (ATLAS_WIDTH, height)


def publish_stage(atlases: dict[str, dict], sheets: dict[str, Image.Image], meta: dict) -> None:
    """Write the atlases, metadata and stage record; the one publication step of this producer."""
    atlas_paths = []
    for atlas in sorted(sheets):
        target = layout.atlas_file(atlas)
        layout.assert_safe(target)
        target.parent.mkdir(parents=True, exist_ok=True)
        sheets[atlas].save(target, optimize=True)
        atlas_paths.append(target)
    metadata = layout.metadata_path("sprites.json")
    metadata.write_text(json.dumps({"atlases": atlases, "sprites": meta}, indent=1, sort_keys=True) + "\n")
    layout.write_stage_record("sprites", metadata, atlas_paths)


def main() -> None:
    layout.producer_root()   # refuse an unsafe/no stage before scanning any input
    by_sheet: dict[str, list[spec.Asset]] = {}
    for asset in spec.ALL_SPRITES:
        by_sheet.setdefault(asset.sheet, []).append(asset)

    sprites: dict[str, Image.Image] = {}
    meta: dict[str, dict] = {}
    for sheet, assets in by_sheet.items():
        filename, expected, dilation, rows = spec.SHEETS[sheet]
        path = REF / filename
        rgb = np.array(Image.open(path).convert("RGB"))
        fg = foreground(rgb)
        labels, ordered = components(fg, dilation, rows)
        if len(ordered) != expected:
            raise SystemExit(f"{sheet}: expected {expected} objects, found {len(ordered)}")
        for asset in assets:
            comp = ordered[asset.index]
            region = (labels == comp["label"]) & fg
            # One pixel of source-art erosion removes the blended background halo.
            region = ndimage.binary_erosion(region, iterations=1)
            sprite = scale_sprite(rgb, region, asset.width)
            sprites[asset.id] = sprite
            ys, xs = np.where(region)
            meta[asset.id] = {
                "sheet": filename,
                "sheetSha256": sha256(path),
                "sourceRect": [int(xs.min()), int(ys.min()), int(xs.max() - xs.min() + 1), int(ys.max() - ys.min() + 1)],
                "size": list(sprite.size),
                "scale": round(sprite.width / (xs.max() - xs.min() + 1), 4),
            }

    atlases: dict[str, dict] = {}
    atlas_sheets: dict[str, Image.Image] = {}
    for atlas in sorted(set(ATLAS_OF_SHEET.values())):
        ids = [a.id for a in spec.ALL_SPRITES if ATLAS_OF_SHEET[a.sheet] == atlas]
        placed, size = pack({i: sprites[i] for i in ids})
        sheet = Image.new("RGBA", size, (0, 0, 0, 0))
        for i, (x, y) in placed.items():
            sheet.paste(sprites[i], (x, y))
            meta[i]["atlas"] = layout.project_path(atlas)
            meta[i]["rect"] = [x, y, *sprites[i].size]
        atlas_sheets[atlas] = sheet
        atlases[atlas] = {"file": layout.project_path(atlas), "size": list(size), "sprites": len(ids)}

    publish_stage(atlases, atlas_sheets, meta)
    print({k: v["sprites"] for k, v in atlases.items()}, {k: v["size"] for k, v in atlases.items()})


if __name__ == "__main__":
    try:
        main()
    except layout.ProducerRootError as problem:
        raise SystemExit(f"refused: {problem}") from None
