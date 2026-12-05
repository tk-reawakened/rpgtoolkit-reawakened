"""Verify every legal cardinal adjacency using an independent reference painter.

The blob-8 contract reduces each cell to 47 neighbourhood states; an omitted diagonal is
irrelevant rather than an empty cell. For both cardinal directions, pair all compatible
states for transition cells and surrounding-material cells. Independently render each
cell's 3x3 source neighbourhood, then compare the shared edge of that reference tile with
the shipped tile. The reference painter and source-orientation selector do not call the
production painter or selector.

Requires Python 3.10+, Pillow, NumPy and SciPy. Run from this folder:

    python seam-check.py
"""
from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

import terrain_art as art

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("build_terrain", HERE / "build-terrain.py")
bt = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bt)
S = bt.S
DATA = json.loads((HERE / "terrain.json").read_text())

SET_OF = {"dirt-on-grass": "outdoor", "water-on-grass": "outdoor", "road-on-paving": "outdoor",
          "paving-on-grass": "outdoor", "floor-in-cave-wall": "cave"}
BASE_B = {"dirt-on-grass": "grass-1", "water-on-grass": "grass-1", "road-on-paving": "paving-1",
          "paving-on-grass": "grass-1", "floor-in-cave-wall": "cave-wall-1"}
# FILL: per material, the first variant (the one transitions are drawn from)
FILL = {m: f"{m}-1" for m in ("grass", "dirt", "water", "asphalt", "paving", "cave-floor", "cave-wall")}
MATERIAL_OF_TRANSITION = {"dirt-on-grass": "dirt", "water-on-grass": "water", "road-on-paving": "asphalt",
                          "paving-on-grass": "paving", "floor-in-cave-wall": "cave-floor"}
# The fill rule picks among a material's variants; any of them may stand for the material here.
FILL = {"dirt": "dirt-1", "water": "water-1", "asphalt": "asphalt-1", "paving": "paving-1",
        "cave-floor": "cave-floor-1", "grass": "grass-1", "cave-wall": "cave-wall-1"}


def tiles_of(set_name):
    import layout
    data = DATA[set_name]
    atlas = np.array(Image.open(layout.atlas_file(f"terrain-{set_name}")).convert("RGB"))
    return {t["id"]: atlas[t["rect"][1]:t["rect"][1] + S, t["rect"][0]:t["rect"][0] + S] for t in data["tiles"]}


DIRS = ("n", "e", "s", "w", "ne", "se", "sw", "nw")


def situation(bits: dict) -> dict:
    """A reduced situation: only diagonals whose two cardinals are both present."""
    out = {k: int(bits[k]) for k in bt.CARD}
    for d, (a, b) in bt.DIAG.items():
        if out[a] and out[b]:
            out[d] = int(bits[d])
    return out


def all_cells():
    """Every reduced neighbourhood for both the terrain and its surrounding material."""
    return [(inside, situation(bits)) for inside in (True, False) for bits in bt.situations()]



def window(inside: bool, bits: dict) -> np.ndarray:
    g = np.zeros((3, 3), bool)
    g[1, 1] = inside
    for name, (dr, dc) in bt.OFFSETS.items():
        g[1 + dr, 1 + dc] = bool(bits.get(name, 0))
    return g


def consistent(a, b, direction: str) -> bool:
    """Check shared occupancy; an omitted diagonal is a wildcard, not an empty cell."""
    ai, ab = a
    bi, bb = b
    if direction == "east":
        return (ab.get("e", 0) == int(bi) and bb.get("w", 0) == int(ai)
                and ("ne" not in ab or ab["ne"] == bb.get("n", 0))
                and ("nw" not in bb or bb["nw"] == ab.get("n", 0))
                and ("se" not in ab or ab["se"] == bb.get("s", 0))
                and ("sw" not in bb or bb["sw"] == ab.get("s", 0)))
    return (ab.get("s", 0) == int(bi) and bb.get("n", 0) == int(ai)
            and ("se" not in ab or ab["se"] == bb.get("e", 0))
            and ("ne" not in bb or bb["ne"] == ab.get("e", 0))
            and ("sw" not in ab or ab["sw"] == bb.get("w", 0))
            and ("nw" not in bb or bb["nw"] == ab.get("w", 0)))




def reference_edges(tid: str, bits: dict) -> list[tuple[np.ndarray, str | None, str | None]] | None:
    """Select supplied frames independently for every exposed side or corner."""
    frames = bt.supplied_transition_edges()
    exposed = [side for side in ("n", "e", "s", "w") if not bits.get(side, 0)]
    adjacent = len(exposed) == 2 and (("n" in exposed or "s" in exposed)
                                      and ("e" in exposed or "w" in exposed))
    if tid == "water-on-grass" and adjacent:
        corners = {frozenset(("n", "w")): 3, frozenset(("n", "e")): 2,
                   frozenset(("s", "e")): 1, frozenset(("s", "w")): 0}
        return [(np.rot90(frames["bank-bend"], corners[frozenset(exposed)]), None, None)]
    if not exposed:
        corners = (("nw", "n", "w", 1), ("ne", "n", "e", 0),
                   ("se", "s", "e", 3), ("sw", "s", "w", 2))
        for diagonal, vertical, horizontal, turns in corners:
            if not bits.get(diagonal, 0) and bits.get(vertical, 0) and bits.get(horizontal, 0):
                if tid == "water-on-grass":
                    return [(np.rot90(frames["bank-bend"], turns), None, None)]
                exposed = [{"nw": "n", "ne": "e", "se": "s", "sw": "w"}[diagonal]]
                break
        if not exposed:
            return None
    rotations = {"n": 0, "e": 3, "s": 2, "w": 1}
    selected = []
    for side in exposed:
        if tid == "water-on-grass":
            if side in ("n", "s"):
                frame = frames["bank-north"] if side == "n" else np.rot90(frames["bank-north"], 2)
                axis = "horizontal"
            else:
                frame = frames["bank-west"] if side == "w" else np.fliplr(frames["bank-west"])
                axis = "vertical"
        elif tid == "road-on-paving":
            frame = frames["brick-south-curb"] if side == "s" else frames["brick-north-curb"]
            frame = np.rot90(frame, rotations[side])
            axis = "horizontal" if side in ("n", "s") else "vertical"
        elif tid == "paving-on-grass":
            frame = np.rot90(frames["sidewalk-grass-curb"], rotations[side])
            axis = "horizontal" if side in ("n", "s") else "vertical"
        else:
            return None
        selected.append((frame, axis, side))
    return selected


def reference_align(frame: np.ndarray, contour: np.ndarray, axis: str, side: str):
    """Independently align a source edge to the outermost contour crossing."""
    source = frame if axis == "vertical" else frame.transpose(1, 0, 2)
    distance = contour if axis == "vertical" else contour.T
    changes = np.abs(np.diff(source.astype(np.int16), axis=1)).mean(axis=(0, 2))
    source_edge = int(changes.argmax())
    aligned = np.zeros_like(source)
    valid = np.zeros(distance.shape, dtype=bool)
    x_coords = np.arange(source.shape[1])
    for row, values in enumerate(distance):
        crossings = np.flatnonzero((values[:-1] >= 0) != (values[1:] >= 0))
        if crossings.size:
            edge = crossings[0] if side in ("w", "n") else crossings[-1]
            source_x = x_coords + source_edge - edge
            inside = (source_x >= 0) & (source_x < source.shape[1])
            aligned[row, inside] = source[row, source_x[inside]]
            valid[row, inside] = True
    return (aligned, valid) if axis == "vertical" else (aligned.transpose(1, 0, 2), valid.T)


def paint_grid(g: np.ndarray, tid: str, seed: int, style, A, B):
    pad = np.pad(g, 1, mode="edge")
    m = np.kron(pad, np.ones((S, S), bool))
    m = ndimage.binary_erosion(m, structure=bt.disc(bt.SHAPE["inset"]), border_value=1)
    f = ndimage.gaussian_filter(m.astype(float), bt.SHAPE["sigma"])
    rows, cols = g.shape
    noise = np.tile(art.pnoise(4, seed), (rows + 2, cols + 2)) + 0.5 * np.tile(art.pnoise(8, seed + 1), (rows + 2, cols + 2))
    mask = f > 0.5 + bt.SHAPE["wobble"] * (noise - 0.75) * 2
    din = ndimage.distance_transform_edt(mask) - 0.5
    dout = ndimage.distance_transform_edt(~mask) - 0.5
    d = np.where(mask, din, -dout)
    gy, gx = np.gradient(ndimage.gaussian_filter(mask.astype(float), 1.5))
    mag = np.hypot(gx, gy) + 1e-6
    lit = (-gx / mag) * bt.LIGHT[0] + (-gy / mag) * bt.LIGHT[1]
    h, w = d.shape
    tex_a, tex_b = art.tiled(A, h, w).astype(float), art.tiled(B, h, w).astype(float)
    out = np.where((d >= 0)[..., None], tex_a, tex_b)
    band_noise = (art.tiled(art.pnoise(8, seed + 5), h, w) - 0.5) * 1.4
    if tid in ("water-on-grass", "road-on-paving", "paving-on-grass"):
        edge_pixels = out.astype(np.uint8).copy()
        edge_valid = np.zeros((h, w), dtype=bool)
        contour = d + band_noise
        for r in range(pad.shape[0]):
            for c in range(pad.shape[1]):
                bits = {
                    "n": int(pad[r - 1, c]) if r > 0 else 0,
                    "e": int(pad[r, c + 1]) if c + 1 < pad.shape[1] else 0,
                    "s": int(pad[r + 1, c]) if r + 1 < pad.shape[0] else 0,
                    "w": int(pad[r, c - 1]) if c > 0 else 0,
                    "ne": int(pad[r - 1, c + 1]) if r > 0 and c + 1 < pad.shape[1] else 0,
                    "se": int(pad[r + 1, c + 1]) if r + 1 < pad.shape[0] and c + 1 < pad.shape[1] else 0,
                    "sw": int(pad[r + 1, c - 1]) if r + 1 < pad.shape[0] and c > 0 else 0,
                    "nw": int(pad[r - 1, c - 1]) if r > 0 and c > 0 else 0,
                }
                references = reference_edges(tid, bits)
                if references is not None:
                    row_slice, column_slice = slice(r * S, (r + 1) * S), slice(c * S, (c + 1) * S)
                    for frame, axis, side in references:
                        if axis is None:
                            aligned, valid = frame, np.ones((S, S), dtype=bool)
                        else:
                            aligned, valid = reference_align(
                                frame, contour[row_slice, column_slice], axis, side
                            )
                        local_pixels = edge_pixels[row_slice, column_slice]
                        local_valid = edge_valid[row_slice, column_slice]
                        local_pixels[valid] = aligned[valid]
                        local_valid[valid] = True
        edge_mask = (np.abs(contour) <= 4.5) & edge_valid
        out[edge_mask] = edge_pixels[edge_mask]
        return out.astype(np.uint8)
    dn = d + band_noise
    light = np.where(lit > 0.05, 1.0, 0.94)[..., None]
    for lo, hi, side, mul, add in style:
        selected = (dn >= lo) & (dn < hi)
        if not selected.any():
            continue
        base = tex_a if side == "A" else tex_b
        shaded = np.clip(base * mul * light + np.array(add, float), 0, 255)
        out[selected] = shaded[selected]
    return np.clip(out, 0, 255).astype(np.uint8)



def is_fill(bits: dict) -> bool:
    return all(bits.get(k, 0) for k in bt.CARD) and all(bits.get(d, 0) for d in bt.DIAG if d in bits)


def material_variants(material: str) -> list[int]:
    return list(range(1, len(bt.MATERIALS[material][0]) + 1))


def selected_tile_id(cell, tid: str, variant: int) -> str:
    inside, bits = cell
    if not inside:
        return f"{bt.TRANSITIONS[tid][1]}-{variant}"
    material = MATERIAL_OF_TRANSITION[tid]
    if is_fill(bits):
        return f"{material}-{variant}"
    return f"{tid}-{bt.code(bits)}"


def tile_for(cell, tid: str, tiles, variant: int) -> np.ndarray:
    return tiles[selected_tile_id(cell, tid, variant)]


def texture_for(tile_id: str) -> np.ndarray:
    material, variant = tile_id.rsplit("-", 1)
    return art.texture(bt.MATERIALS[material][0][int(variant) - 1])


def reference_tile(cell, tid: str, seed: int, style, A, B, variant: int) -> np.ndarray:
    inside, bits = cell
    if not inside:
        return texture_for(f"{bt.TRANSITIONS[tid][1]}-{variant}")
    material = MATERIAL_OF_TRANSITION[tid]
    if is_fill(bits):
        return texture_for(f"{material}-{variant}")
    rendered = paint_grid(window(inside, bits), tid, seed, style, A, B)
    return rendered[2 * S:3 * S, 2 * S:3 * S]


def reference_pair(a, b, tid: str, seed: int, style, A, B, variants, direction: str, cache):
    """Render both legal neighbors independently, then join their reference tiles."""
    pair = []
    for cell, variant in ((a, variants[0]), (b, variants[1])):
        key = (cell[0], tuple(sorted(cell[1].items())), variant)
        if key not in cache:
            cache[key] = reference_tile(cell, tid, seed, style, A, B, variant)
        pair.append(cache[key])
    return np.concatenate(pair, axis=1 if direction == "east" else 0)

def main() -> int:
    failures = 0
    cells = all_cells()
    for tid, seed in (("dirt-on-grass", 101), ("water-on-grass", 202), ("road-on-paving", 303),
                      ("paving-on-grass", 505), ("floor-in-cave-wall", 404)):
        a_name, b_name, _ = bt.TRANSITIONS[tid]
        A, B = art.texture(bt.MATERIALS[a_name][0][0]), art.texture(bt.MATERIALS[b_name][0][0])
        style = bt.STYLES.get(tid, [])
        tiles = tiles_of(SET_OF[tid])
        tile_cache, reference_cache = {}, {}
        for direction in ("east", "south"):
            pairs = 0
            rendered_pairs = set()
            worst, example = 0, None
            for a in cells:
                for b in cells:
                    if not consistent(a, b, direction):
                        continue
                    pairs += 1
                    avs = (material_variants(a_name) if a[0] and is_fill(a[1])
                           else material_variants(b_name) if not a[0] else [1])
                    bvs = (material_variants(a_name) if b[0] and is_fill(b[1])
                           else material_variants(b_name) if not b[0] else [1])
                    for av in avs:
                        for bv in bvs:
                            pair_signature = (a[0], tuple(sorted(a[1].items())), av,
                                              b[0], tuple(sorted(b[1].items())), bv)
                            rendered_pairs.add(pair_signature)
                            actual_tiles = [tile_cache.get((cell[0], tuple(sorted(cell[1].items())), variant))
                                            for cell, variant in ((a, av), (b, bv))]
                            for index, (cell, variant) in enumerate(((a, av), (b, bv))):
                                if actual_tiles[index] is None:
                                    key = (cell[0], tuple(sorted(cell[1].items())), variant)
                                    actual_tiles[index] = tile_cache[key] = tile_for(cell, tid, tiles, variant)
                            actual_pair = np.concatenate(actual_tiles, axis=1 if direction == "east" else 0)
                            expected_pair = reference_pair(a, b, tid, seed, style, A, B,
                                                           (av, bv), direction, reference_cache)
                            error = int(np.abs(actual_pair.astype(int) - expected_pair.astype(int)).max())
                            if error > worst:
                                worst, example = error, (a, b, (av, bv))
            print(f"{tid:22s} {direction:5s} legal adjacent pairs {pairs:5d}"
                  f"  rendered joins {len(rendered_pairs):4d}  worst pixel channel error {worst}"
                  + (f"  e.g. {example}" if worst else ""))
            if worst:
                failures += 1
    print("seam proof:", "FAILED" if failures else "every legal two-cell reference join exact")
    return 1 if failures else 0




if __name__ == "__main__":
    sys.exit(main())
