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
from functools import lru_cache
from pathlib import Path

import numpy as np
import yaml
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
REFERENCE_MATERIALS = {
    "dirt-on-grass": ("dirt", "grass"),
    "water-on-grass": ("water", "grass"),
    "road-on-paving": ("asphalt", "paving"),
    "paving-on-grass": ("paving", "grass"),
    "floor-in-cave-wall": ("cave-floor", "cave-wall"),
}
MATERIAL_DATA = json.loads((HERE / "materials.json").read_text())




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




@lru_cache(maxsize=1)
def reference_frames() -> dict[str, np.ndarray]:
    """Decode authored sample pixels directly, not through the production atlas loader."""
    frames = {}
    sample_root = HERE.parents[1] / "workbench"
    for set_name, file_name in (("terrain-samples", "terrain-samples.grid.json"),
                                ("house-ground", "ground-samples.grid.json")):
        data = json.loads((sample_root / set_name / file_name).read_text())
        palette = {
            key: tuple(int(value[offset:offset + 2], 16) for offset in (1, 3, 5))
            for key, value in data["palette"].items()
        }
        for frame in data["frames"]:
            if frame["name"] in {"bank-north", "bank-west", "bank-bend",
                                 "brick-north-curb", "brick-south-curb",
                                 "sidewalk-grass-curb", "sidewalk-brick-curb"}:
                frames[frame["name"]] = np.asarray(
                    [[palette[pixel] for pixel in row] for row in frame["rows"]],
                    dtype=np.uint8,
                )
    return frames


def reference_edges(tid: str, bits: dict) -> list[tuple[np.ndarray, str | None, str | None]] | None:
    """Select supplied frames independently for every exposed side or corner."""
    frames = reference_frames()
    exposed = [side for side in ("n", "e", "s", "w") if not bits.get(side, 0)]
    corner_turns = {"nw": 0, "ne": 3, "se": 2, "sw": 1}
    corner_sides = {"nw": ("n", "w"), "ne": ("n", "e"),
                    "se": ("s", "e"), "sw": ("s", "w")}
    adjacent = len(exposed) == 2 and (("n" in exposed or "s" in exposed)
                                      and ("e" in exposed or "w" in exposed))
    if not exposed:
        missing = [name for name in corner_turns if not bits.get(name, 0)
                   and bits.get({"nw": "n", "ne": "n", "se": "s", "sw": "s"}[name], 0)
                   and bits.get({"nw": "w", "ne": "e", "se": "e", "sw": "w"}[name], 0)]
        if not missing:
            return None
        if tid == "water-on-grass":
            return [(np.rot90(frames["bank-bend"], corner_turns[name]), "corner",
                     "w" if name in ("nw", "sw") else "e") for name in missing]
        exposed = list(dict.fromkeys(side for name in missing for side in corner_sides[name]))
    if tid == "water-on-grass" and adjacent:
        corner = next(name for name, sides in corner_sides.items() if set(sides) == set(exposed))
        side = "w" if corner in ("nw", "sw") else "e"
        return [(np.rot90(frames["bank-bend"], corner_turns[corner]), "corner", side)]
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
    """Independently align a supplied edge to the contour crossing on each scan line."""
    transposed = axis == "horizontal"
    source = frame.transpose(1, 0, 2) if transposed else frame
    distance = contour.T if transposed else contour
    source_edges = np.abs(np.diff(source.astype(np.int16), axis=1)).mean(axis=2).argmax(axis=1)
    aligned = np.zeros_like(source)
    valid = np.zeros(distance.shape, dtype=bool)
    x_coords = np.arange(source.shape[1])
    for row, values in enumerate(distance):
        crossings = np.flatnonzero((values[:-1] >= 0) != (values[1:] >= 0))
        if crossings.size:
            edge = crossings[0] if side in ("w", "n") else crossings[-1]
            source_x = x_coords + source_edges[row] - edge
            inside = (source_x >= 0) & (source_x < source.shape[1])
            aligned[row, inside] = source[row, source_x[inside]]
            valid[row, inside] = True
    return (aligned.transpose(1, 0, 2), valid.T) if transposed else (aligned, valid)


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
        r = c = 2
        bits = {
            "n": int(pad[r - 1, c]),
            "e": int(pad[r, c + 1]),
            "s": int(pad[r + 1, c]),
            "w": int(pad[r, c - 1]),
            "ne": int(pad[r - 1, c + 1]),
            "se": int(pad[r + 1, c + 1]),
            "sw": int(pad[r + 1, c - 1]),
            "nw": int(pad[r - 1, c - 1]),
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


@lru_cache(maxsize=None)
def tileset_spec(set_name: str) -> dict:
    root = HERE.parents[3] / "content" / "library" / f"terrain-{set_name}" / "files"
    spec_path = root / "Tiles" / "library" / "scenery" / f"terrain-{set_name}.tkrtst"
    return yaml.safe_load(spec_path.read_text())


def material_variants(material: str, set_name: str) -> list[int]:
    tile_ids = [Path(item["tile"]).stem for item in tileset_spec(set_name)["tiles"]]
    return [variant for variant in range(1, 10) if f"{material}-{variant}" in tile_ids]


def selected_tile_id(cell, tid: str, variant: int) -> str:
    inside, bits = cell
    set_name = SET_OF[tid]
    spec = tileset_spec(set_name)
    terrain = next(record for record in spec["terrains"] if record["id"] == tid)
    if not inside:
        material = REFERENCE_MATERIALS[tid][1]
        return next(Path(item["tile"]).stem for item in spec["tiles"]
                    if Path(item["tile"]).stem == f"{material}-{variant}")
    rule = next(rule for rule in terrain["rules"]
                if all(bits.get(name, 0) == int(value == "same")
                       for name, value in rule.get("when", {}).items()))
    if is_fill(bits):
        return Path(rule["variants"][variant - 1]["tile"]).stem
    return Path(rule["use"]["tile"]).stem


def tile_for(cell, tid: str, tiles, variant: int) -> np.ndarray:
    return tiles[selected_tile_id(cell, tid, variant)]


@lru_cache(maxsize=None)
def texture_for(tile_id: str) -> np.ndarray:
    material, variant = tile_id.rsplit("-", 1)
    asset = MATERIAL_DATA["materials"][material]["tiles"][int(variant) - 1]
    return np.array(Image.open(HERE / "materials" / f"{asset}.png").convert("RGB"))




def reference_tile(cell, tid: str, seed: int, style, A, B, variant: int, cache):
    """Render one tile from its authored 3x3 neighbourhood, independently of production."""
    key = (cell[0], tuple(sorted(cell[1].items())), variant)
    if key not in cache:
        inside, bits = cell
        if not inside or is_fill(bits):
            expected = texture_for(selected_tile_id(cell, tid, variant))
        else:
            rendered = paint_grid(window(inside, bits), tid, seed, style, A, B)
            expected = rendered[2 * S:3 * S, 2 * S:3 * S].copy()
        cache[key] = expected
    return cache[key]


def reference_pair(a, b, tid: str, seed: int, style, A, B, variants, direction: str, cache):
    """Compare a legal neighbor pair while preserving each tile's authored local window."""
    tiles = [reference_tile(cell, tid, seed, style, A, B, variant, cache)
             for cell, variant in zip((a, b), variants)]
    return np.concatenate(tiles, axis=1 if direction == "east" else 0)


def main() -> int:
    failures = 0
    cells = all_cells()
    for tid, seed in (("dirt-on-grass", 101), ("water-on-grass", 202), ("road-on-paving", 303),
                      ("paving-on-grass", 505), ("floor-in-cave-wall", 404)):
        a_name, b_name = REFERENCE_MATERIALS[tid]
        A = texture_for(f"{a_name}-1")
        B = texture_for(f"{b_name}-1")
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
                    avs = (material_variants(a_name, SET_OF[tid]) if a[0] and is_fill(a[1])
                           else material_variants(b_name, SET_OF[tid]) if not a[0] else [1])
                    bvs = (material_variants(a_name, SET_OF[tid]) if b[0] and is_fill(b[1])
                           else material_variants(b_name, SET_OF[tid]) if not b[0] else [1])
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
                  f"  rendered pair variants {len(rendered_pairs):4d}"
                  f"  worst independent tile pixel error {worst}"
                  + (f"  e.g. {example}" if worst else ""))
            if worst:
                failures += 1
    print("independent tile proof:", "FAILED" if failures else
          "every legal pair's tiles match the source-based reference")
    return 1 if failures else 0




if __name__ == "__main__":
    sys.exit(main())
