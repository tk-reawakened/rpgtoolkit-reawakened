"""Collect the 32x32 surface textures the terrain is painted from.

Established artwork first. Every material that already exists in the supplied archive is
used exactly as supplied (its own 32-pixel tile, pixels unchanged apart from a two-pixel
wrap blend that lets the tile repeat), including the archive's extra variants. Only
materials with no supplied design (sand, wood floor, tile floor, cave floor, cave wall) are
generated, with the supplied art as reference images, and recorded as additions.

Requires Python 3.10+, Pillow, NumPy and SciPy. Run from this folder:

    python build-materials.py

Writes `materials/<name>.png` (32x32 RGB) and `materials.json`.
"""
from __future__ import annotations

import hashlib
import json
import zlib
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

HERE = Path(__file__).resolve().parent
REF = HERE.parents[1] / "reference" / "scenery"
SAMPLES = HERE.parents[1] / "workbench"
ARCHIVE = HERE.parents[1]                     # media/basic-demo
OUT = HERE / "materials"
OUTDOOR_MATERIALS = ("grass", "dirt", "sand", "stone", "water", "asphalt", "paving")
SEAM_VARIANTS = {"grass": 4, "paving": 2}


# Supplied 32-pixel tiles, by the archive's own grid names.
SUPPLIED = {
    "grass": ["grass", "grass-tufts", "white-flowers", "yellow-flowers"],
    "dirt": ["dirt-trail"],   # an edge tile: its interior is used as the fill (see INSIDE_CROP)
    "water": ["water-fill", "water-ripples"],
    "asphalt": ["asphalt-road"],
    "paving": ["brick-road", "sidewalk-slab"],
    "stone": ["pale-stone-fill"],
}
# Additions for materials with no supplied design; (sheet, square index) of the generated sheet.
GENERATED = {
    "sand": ("terrain-materials.png", 2),
    "wood-floor": ("terrain-materials.png", 7),
    "tile-floor": ("terrain-materials.png", 8),
    "cave-floor": ("terrain-materials.png", 9),
    "cave-wall": ("wall-materials.png", 2),
}
# Edge tiles in the archive carry grass fringes; their interior is what a fill needs.
INSIDE_CROP = {"dirt-trail": 0.44}
FRAME_SETS = {
    "terrain-samples": (SAMPLES / "terrain-samples" / "terrain-samples.grid.json", SAMPLES / "terrain-samples" / "atlas.png"),
    "house-ground": (SAMPLES / "house-ground" / "ground-samples.grid.json", SAMPLES / "house-ground" / "atlas.png"),
}
S = 32
SUPPLIED_BLEND = 2      # pixels cross-faded at each wrap edge of a supplied tile
GENERATED_BLEND = 0.22  # share of a generated square cross-faded before it is reduced


def opaque(image: Image.Image) -> np.ndarray:
    """RGB of a supplied tile: transparent pixels take their nearest opaque neighbour, never black."""
    arr = np.array(image.convert("RGBA"))
    mask = arr[..., 3] < 255
    if mask.any():
        rgb = arr[..., :3].astype(float)
        filled = np.where(mask[..., None], 0.0, rgb)
        weight = (~mask).astype(float)
        # Fill transparent areas from the nearest opaque pixel.
        _, (iy, ix) = ndimage.distance_transform_edt(mask, return_indices=True)
        return arr[iy, ix, :3]
    return arr[..., :3]


def wrap_blend(img: np.ndarray, width: int) -> np.ndarray:
    """Cross-fade the tile's last `width` pixels with its first `width`, so it repeats."""
    out = img.astype(float).copy()
    h, w = img.shape[:2]
    for i in range(width):
        t = (i + 1) / (width + 1)
        col = w - width + i
        out[:, col] = img[:, col] * (1 - t) + img[:, i] * t
        out[:, i] = img[:, i] * (1 - t) + img[:, col] * t
    for i in range(width):
        t = (i + 1) / (width + 1)
        row = h - width + i
        out[row, :] = out[row, :] * (1 - t) + out[i, :] * t
        out[i, :] = out[i, :] * (1 - t) + out[row, :] * t
    return np.clip(out, 0, 255).astype(np.uint8)


def supplied_tiles(name: str) -> dict[str, np.ndarray]:
    frames_json, atlas_png = FRAME_SETS[name]
    frames = [f["name"] for f in json.loads(frames_json.read_text())["frames"]]
    atlas = opaque(Image.open(atlas_png))
    cols = atlas.shape[1] // S
    out = {}
    for i, frame in enumerate(frames):
        r, c = divmod(i, cols)
        out[frame] = atlas[r * S:(r + 1) * S, c * S:(c + 1) * S]
    return out


def squares(sheet: Path, count: int) -> list[np.ndarray]:
    """Split a generated sheet into its square patches (background is the flat slate fill)."""
    rgb = np.array(Image.open(sheet).convert("RGB")).astype(int)
    border = np.concatenate([rgb[:6].reshape(-1, 3), rgb[-6:].reshape(-1, 3), rgb[:, :6].reshape(-1, 3), rgb[:, -6:].reshape(-1, 3)])
    bg = np.median(border, axis=0)
    fg = ndimage.binary_closing(np.abs(rgb - bg).max(axis=2) > 20, np.ones((5, 5)))
    labels, n = ndimage.label(fg)
    boxes = ndimage.find_objects(labels)
    items = [(b, i + 1) for i, b in enumerate(boxes) if (b[0].stop - b[0].start) > 40 and (b[1].stop - b[1].start) > 40]
    if len(items) != count:
        raise SystemExit(f"{sheet.name}: expected {count} squares, found {len(items)}")
    items.sort(key=lambda it: (round((it[0][0].start + it[0][0].stop) / 2 / 200), it[0][1].start))
    out = []
    for (ys, xs), label in items:
        hit = labels[ys, xs] == label
        rel = np.where(hit)
        # Crop inside the square's own bounding box, then trim to the mask.
        y0 = ys.start + rel[0].min()
        y1 = ys.start + rel[0].max() + 1
        x0 = xs.start + rel[1].min()
        x1 = xs.start + rel[1].max() + 1
        side = min(y1 - y0, x1 - x0)
        cy = y0 + (y1 - y0 - side) // 2
        cx = x0 + (x1 - x0 - side) // 2
        out.append(rgb[cy:cy + side, cx:cx + side].astype(np.uint8))
    return out


def generated_seamless(img: np.ndarray) -> np.ndarray:
    h, w, _ = img.shape
    shifted = np.roll(img, (h // 2, w // 2), axis=(0, 1)).astype(float)
    yy = np.minimum(np.arange(h), h - 1 - np.arange(h)) / (h / 2)
    xx = np.minimum(np.arange(w), w - 1 - np.arange(w)) / (w / 2)
    weight = np.clip(1 - np.minimum(yy[:, None], xx[None, :]) / GENERATED_BLEND, 0, 1)[..., None]
    return np.clip(shifted * (1 - weight) + img.astype(float) * weight, 0, 255).astype(np.uint8)


def generated_tile(img: np.ndarray) -> np.ndarray:
    """Preserve game-resolution pixels with a restrained 64-color palette."""
    base = Image.fromarray(img, "RGB").resize((S, S), Image.Resampling.BOX)
    return np.array(base.quantize(colors=64, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).convert("RGB"))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for old in OUT.glob("*.png"):
        old.unlink()
    manifest = {"supplied": {}, "generated": {}, "materials": {}}

    sets = {name: supplied_tiles(name) for name in FRAME_SETS}
    for sheet_name in ("terrain-materials.png", "wall-materials.png"):
        path = REF / sheet_name
        manifest["supplied"][sheet_name] = {"sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
    for name, (sheet, index) in GENERATED.items():
        count = 10 if sheet == "terrain-materials.png" else 6
        sq = squares(REF / sheet, count)[index]
        manifest["generated"][name] = {"sheet": sheet, "square": index,
                                       "prompt": f"prompts/{'terrain-materials' if sheet == 'terrain-materials.png' else 'wall-materials'}.txt"}
        seamless = generated_seamless(sq)
        shifts = [(0, 0), (0, seamless.shape[1] // 3), (0, 2 * seamless.shape[1] // 3)] if name == "wood-floor" else [(0, 0)]
        manifest["generated"][name]["derivation"] = {
            "periodicRoll": "half-size",
            "periodicBlendFraction": GENERATED_BLEND,
            "variantOffsetsX": [shift[1] for shift in shifts],
            "downsample": {"size": [S, S], "filter": "BOX"},
            "paletteColors": 64,
            "wrapBlendPixels": SUPPLIED_BLEND,
        }
        ids = []
        for variant, shift in enumerate(shifts, start=1):
            sample = np.roll(seamless, shift, axis=(0, 1))
            tile = wrap_blend(generated_tile(sample), SUPPLIED_BLEND)
            out_name = name if variant == 1 else f"{name}-{variant}"
            Image.fromarray(tile, "RGB").save(OUT / f"{out_name}.png")
            ids.append(out_name)
        manifest["generated"][name]["variants"] = ids
        manifest["materials"][name] = {"source": "generated", "variants": len(ids), "tiles": ids}

    for material, frames in SUPPLIED.items():
        ids = []
        for frame in frames:
            found = None
            for set_name, tiles in sets.items():
                if frame in tiles:
                    found = (set_name, tiles[frame])
                    break
            if found is None:
                raise SystemExit(f"supplied frame {frame!r} not found")
            set_name, img = found
            share = INSIDE_CROP.get(frame)
            if share is not None:
                side = max(4, int(S * share))
                y0 = (S - side) // 2
                img = np.array(Image.fromarray(img[y0:y0 + side, y0:y0 + side], "RGB").resize((S, S), Image.LANCZOS))
            tile = wrap_blend(img, SUPPLIED_BLEND)
            out_name = frame if len(frames) > 1 else material
            Image.fromarray(tile, "RGB").save(OUT / f"{out_name}.png")
            ids.append(out_name)
            manifest["supplied"][out_name] = {"set": set_name, "frame": frame, **({"derivation": f"interior {share:.0%} of the tile scaled to 32, then {SUPPLIED_BLEND}px wrap blend"} if share else {})}
        manifest["materials"][material] = {"source": "supplied", "variants": len(ids), "tiles": ids}

    # Append edge-compatible copies for terrain selection; supplied tiles above remain intact.
    manifest["derived"] = {}
    source_profiles = {}
    for material, record in manifest["materials"].items():
        source = np.array(Image.open(OUT / f"{record['tiles'][0]}.png").convert("RGB"), dtype=np.uint16)
        source_profiles[material] = (source[0].copy(), source[:, 0].copy())
    endpoints = [
        pixel
        for material in OUTDOOR_MATERIALS
        for pixel in (
            source_profiles[material][0][0], source_profiles[material][0][-1],
            source_profiles[material][1][0], source_profiles[material][1][-1],
        )
    ]
    corner = min(endpoints, key=lambda candidate: (
        sum(int(np.abs(candidate.astype(np.int32) - other.astype(np.int32)).sum())
            for other in endpoints),
        tuple(int(channel) for channel in candidate),
    )).copy()
    for material in OUTDOOR_MATERIALS:
        horizontal, vertical = source_profiles[material]
        horizontal[0] = horizontal[-1] = corner
        vertical[0] = vertical[-1] = corner
    for material, count in SEAM_VARIANTS.items():
        record = manifest["materials"][material]
        original_ids = record["tiles"].copy()
        horizontal, vertical = source_profiles[material]
        derived_ids = []
        for index, source_id in enumerate(original_ids, start=1):
            tile = np.array(Image.open(OUT / f"{source_id}.png").convert("RGB"))
            tile[0, :] = horizontal
            tile[-1, :] = horizontal
            tile[:, 0] = vertical
            tile[:, -1] = vertical
            tile[0, 0] = tile[0, -1] = tile[-1, 0] = tile[-1, -1] = corner
            derived_id = f"{material}-seam-{index}"
            Image.fromarray(tile, "RGB").save(OUT / f"{derived_id}.png")
            derived_ids.append(derived_id)
            manifest["derived"][derived_id] = {
                "from": source_id,
                "edgeProfiles": "canonical top row and left column from the first authored outdoor material tile",
                "corner": "selected exact authored outdoor edge pixel with minimum total RGB distance",
            }
        if len(derived_ids) != count:
            raise SystemExit(f"{material}: expected {count} seam variants, found {len(derived_ids)}")
        record["tiles"].extend(derived_ids)
        record["variants"] = len(record["tiles"])

    (HERE / "materials.json").write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")
    print({k: v["variants"] for k, v in manifest["materials"].items()})


if __name__ == "__main__":
    main()
