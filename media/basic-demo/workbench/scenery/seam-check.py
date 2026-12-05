"""Verify legal cardinal pairs and omitted-diagonal invariance against an independent painter.

The blob-8 contract reduces each cell to 47 neighbourhood states; an omitted diagonal is
irrelevant rather than an empty cell. For both cardinal directions, merge compatible
transition and surrounding-material states into one partial source board. Independently
render the pair from each cell's 3x3 neighbourhood and compare both tiles with the shipped
atlas. Render again with the unassigned board cells inverted; pair output must not change.
The reference painter and source-orientation selector do not call the production painter
or selector. This checks tile outputs and pair composition, not arbitrary whole-scene
boundary continuity; diagnose-seam-contract.py records that separate limitation.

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




@lru_cache(maxsize=None)
def tiles_of(set_name):
    pack = "interiors" if set_name == "interior" else f"terrain-{set_name}"
    root = HERE.parents[3] / "content" / "library" / pack / "files"
    tiles = {}
    atlases = {}
    for item in tileset_spec(set_name)["tiles"]:
        tile_path = root / item["tile"]
        tile = yaml.safe_load(tile_path.read_text())
        sample = tile["visual"]["sample"]
        atlas_path = root / sample["file"]
        if atlas_path not in atlases:
            atlases[atlas_path] = np.array(Image.open(atlas_path).convert("RGB"))
        atlas = atlases[atlas_path]
        x, y, width, height = sample["rect"]
        tiles[tile_path.stem] = atlas[y:y + height, x:x + width]
    return tiles


SET_ROOT = {"interior": "interiors"}


@lru_cache(maxsize=1)
def source_root():
    return HERE.parents[3] / "content" / "library"


@lru_cache(maxsize=None)
def tileset_spec(set_name: str) -> dict:
    pack = SET_ROOT.get(set_name, f"terrain-{set_name}")
    spec_path = source_root() / pack / "files" / "Tiles" / "library" / "scenery" / f"terrain-{set_name}.tkrtst"
    return yaml.safe_load(spec_path.read_text())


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
    """Independent 3x3 source window under the reduced blob-8 contract."""
    g = np.zeros((3, 3), dtype=bool)
    g[1, 1] = inside
    for name in bt.CARD:
        dr, dc = bt.OFFSETS[name]
        g[1 + dr, 1 + dc] = bool(bits.get(name, 0))
    for diagonal, (first, second) in bt.DIAG.items():
        if bits.get(first, 0) and bits.get(second, 0):
            dr, dc = bt.OFFSETS[diagonal]
            g[1 + dr, 1 + dc] = bool(bits.get(diagonal, 0))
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


def reference_edges(tid: str, bits: dict) -> list[tuple[np.ndarray, str | None, str]] | None:
    """Select authored frames for each exposed side and corner."""
    frames = reference_frames()
    exposed = [side for side in ("n", "e", "s", "w") if not bits.get(side, 0)]
    corner_turns = {"nw": 0, "ne": 3, "se": 2, "sw": 1}
    corner_sides = {"nw": ("n", "w"), "ne": ("n", "e"),
                    "se": ("s", "e"), "sw": ("s", "w")}
    adjacent = len(exposed) == 2 and (("n" in exposed or "s" in exposed)
                                      and ("e" in exposed or "w" in exposed))

    def composition(corner: str, concave: bool):
        arms = []
        for side in corner_sides[corner]:
            if side in ("n", "s"):
                frame = frames["bank-north"] if side == "n" else np.rot90(frames["bank-north"], 2)
                axis = "arm-horizontal"
            else:
                frame = frames["bank-west"] if side == "w" else np.fliplr(frames["bank-west"])
                axis = "arm-vertical"
            arms.append((frame, axis, f"{corner}:{side}"))
        return [*arms, (np.rot90(frames["bank-bend"], corner_turns[corner]),
                        "corner-concave" if concave else "corner-convex", corner)]

    if not exposed:
        missing = [name for name in corner_turns if not bits.get(name, 0)
                   and bits.get({"nw": "n", "ne": "n", "se": "s", "sw": "s"}[name], 0)
                   and bits.get({"nw": "w", "ne": "e", "se": "e", "sw": "w"}[name], 0)]
        if not missing:
            return None
        if tid == "water-on-grass":
            return [entry for corner in missing for entry in composition(corner, True)]
        exposed = list(dict.fromkeys(side for corner in missing for side in corner_sides[corner]))

    if tid == "water-on-grass" and adjacent:
        corner = next(name for name, sides in corner_sides.items() if set(sides) == set(exposed))
        return composition(corner, False)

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
            axis = "straight-horizontal" if side in ("n", "s") else "straight-vertical"
        elif tid == "paving-on-grass":
            frame = np.rot90(frames["sidewalk-grass-curb"], rotations[side])
            axis = "straight-horizontal" if side in ("n", "s") else "straight-vertical"
        else:
            return None
        selected.append((frame, axis, side))
    return selected


def reference_align(frame: np.ndarray, contour: np.ndarray, axis: str, side: str,
                    corner: str | None = None):
    """Align a decoded source frame independently of the production painter."""
    transposed = axis.endswith("horizontal")
    fixed_line = axis.startswith("straight-")
    source = frame.transpose(1, 0, 2) if transposed else frame
    distance = contour.T if transposed else contour
    changes = np.abs(np.diff(source.astype(np.int16), axis=1)).mean(axis=2)
    source_edges = changes.argmax(axis=1)
    if fixed_line:
        source_edges[:] = int(changes.mean(axis=0).argmax())
    aligned = np.zeros_like(source)
    valid = np.zeros(distance.shape, dtype=bool)
    x_coords = np.arange(source.shape[1])
    crossings_by_row = []
    for row, values in enumerate(distance):
        crossings = np.flatnonzero((values[:-1] >= 0) != (values[1:] >= 0))
        if crossings.size:
            crossing = (crossings[np.abs(crossings - source_edges[row]).argmin()]
                        if corner else crossings[0] if side in ("w", "n") else crossings[-1])
            crossings_by_row.append(crossing)
        else:
            crossings_by_row.append(None)
    target_edge = (int(np.median([edge for edge in crossings_by_row if edge is not None]))
                   if fixed_line and any(edge is not None for edge in crossings_by_row) else None)
    for row, crossing in enumerate(crossings_by_row):
        edge = target_edge if fixed_line else crossing
        if edge is None:
            continue
        source_x = x_coords + source_edges[row] - edge
        inside = (source_x >= 0) & (source_x < source.shape[1])
        aligned[row, inside] = source[row, source_x[inside]]
        valid[row, inside] = True
    return (aligned.transpose(1, 0, 2), valid.T) if transposed else (aligned, valid)


def reference_align_corner(frame: np.ndarray, contour: np.ndarray, corner: str):
    """Translate source bend pixels to both contour crossings at one corner."""
    row = 0 if corner[0] == "n" else contour.shape[0] - 1
    column = 0 if corner[1] == "w" else contour.shape[1] - 1
    source_x = int(np.abs(np.diff(frame[row].astype(np.int16), axis=0)).mean(axis=1).argmax())
    source_y = int(np.abs(np.diff(frame[:, column].astype(np.int16), axis=0)).mean(axis=1).argmax())
    horizontal = np.flatnonzero((contour[row, :-1] >= 0) != (contour[row, 1:] >= 0))
    vertical = np.flatnonzero((contour[:-1, column] >= 0) != (contour[1:, column] >= 0))
    if not horizontal.size or not vertical.size:
        return np.zeros_like(frame), np.zeros(contour.shape, dtype=bool)
    target_x = int(horizontal[np.abs(horizontal - source_x).argmin()])
    target_y = int(vertical[np.abs(vertical - source_y).argmin()])
    rows = np.arange(frame.shape[0]) + source_y - target_y
    columns = np.arange(frame.shape[1]) + source_x - target_x
    valid_rows = (rows >= 0) & (rows < frame.shape[0])
    valid_columns = (columns >= 0) & (columns < frame.shape[1])
    valid = valid_rows[:, None] & valid_columns[None, :]
    aligned = np.zeros_like(frame)
    source_rows = np.broadcast_to(rows[:, None], valid.shape)
    source_columns = np.broadcast_to(columns[None, :], valid.shape)
    aligned[valid] = frame[source_rows[valid], source_columns[valid]]
    return aligned, valid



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
        contour = d + band_noise
        for tile_row in range(g.shape[0]):
            for tile_column in range(g.shape[1]):
                r, c = tile_row + 1, tile_column + 1
                bits = {
                    "n": int(pad[r - 1, c]), "e": int(pad[r, c + 1]),
                    "s": int(pad[r + 1, c]), "w": int(pad[r, c - 1]),
                    "ne": int(pad[r - 1, c + 1]), "se": int(pad[r + 1, c + 1]),
                    "sw": int(pad[r + 1, c - 1]), "nw": int(pad[r - 1, c - 1]),
                }
                for diagonal, (first, second) in bt.DIAG.items():
                    if not (bits[first] and bits[second]):
                        bits.pop(diagonal)
                references = reference_edges(tid, bits)
                if references is None:
                    continue
                row_slice = slice((tile_row + 1) * S, (tile_row + 2) * S)
                column_slice = slice((tile_column + 1) * S, (tile_column + 2) * S)
                local_contour = contour[row_slice, column_slice]
                local_pixels = out[row_slice, column_slice].astype(np.uint8).copy()
                local_valid = np.zeros((S, S), dtype=bool)
                corners = list(dict.fromkeys(
                    side.split(":")[0] for _, axis, side in references
                    if axis.startswith(("arm-", "corner-"))))
                if corners:
                    local_rows, local_columns = np.mgrid[:S, :S]
                    positions = {"nw": (0, 0), "ne": (0, S - 1),
                                 "se": (S - 1, S - 1), "sw": (S - 1, 0)}
                    owners = np.argmin(np.stack([
                        (local_rows - positions[name][0]) ** 2
                        + (local_columns - positions[name][1]) ** 2
                        for name in corners
                    ]), axis=0)
                gy, gx = np.gradient(local_contour)
                for frame, axis, side in references:
                    if axis.startswith("arm-"):
                        corner, _ = side.split(":")
                        anchor_side = corner[1] if axis == "arm-horizontal" else corner[0]
                        baseline, baseline_valid = reference_align(
                            frame, local_contour, axis.removeprefix("arm-"), anchor_side
                        )
                        aligned, valid = reference_align(
                            frame, local_contour, axis.removeprefix("arm-"), anchor_side,
                            corner=corner,
                        )
                        aligned[[0, -1], :] = baseline[[0, -1], :]
                        aligned[:, [0, -1]] = baseline[:, [0, -1]]
                        valid[[0, -1], :] = baseline_valid[[0, -1], :]
                        valid[:, [0, -1]] = baseline_valid[:, [0, -1]]
                        orientation = (np.abs(gy) >= np.abs(gx)
                                       if axis == "arm-horizontal" else np.abs(gx) > np.abs(gy))
                        valid &= (owners == corners.index(corner)) & orientation
                    elif axis.startswith("corner-"):
                        corner = side
                        aligned, valid = reference_align_corner(frame, local_contour, corner)
                        valid &= ((owners == corners.index(corner))
                                  & (np.minimum(np.abs(gx), np.abs(gy)) >= 0.2))
                    else:
                        aligned, valid = reference_align(frame, local_contour, axis, side)
                    local_pixels[valid] = aligned[valid]
                    local_valid[valid] = True
                edge_mask = (np.abs(local_contour) <= 4.5) & local_valid
                out_slice = out[row_slice, column_slice]
                out_slice[edge_mask] = local_pixels[edge_mask]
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

def check_interior_wood_seams() -> int:
    """Compare every mixed wood-floor join with the authored material tile edges."""
    tiles = tiles_of("interior")
    variants = [f"wood-floor-{index}" for index in (1, 2, 3)]
    sources = {tile_id: texture_for(tile_id) for tile_id in variants}
    failures = 0
    worst = 0
    for first in variants:
        for second in variants:
            for axis in (0, 1):
                actual_join = (np.take(tiles[first], -1, axis=axis).astype(int)
                               - np.take(tiles[second], 0, axis=axis).astype(int))
                source_join = (np.take(sources[first], -1, axis=axis).astype(int)
                               - np.take(sources[second], 0, axis=axis).astype(int))
                error = int(np.abs(actual_join - source_join).max())
                worst = max(worst, error)
                failures += int(error != 0)
    print(f"wood-floor mixed joins: {len(variants) ** 2 * 2} source-anchored join checks"
          f"  worst join pixel error {worst}")
    return failures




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


def merge_pair_board(a, b, direction: str, unknown_value: bool) -> tuple[np.ndarray, tuple]:
    """Merge two 47-state neighborhoods into one partial source board."""
    board = np.zeros((4, 4), dtype=bool)
    known = np.zeros_like(board)
    centers = ((1, 1), (1, 2)) if direction == "east" else ((1, 1), (2, 1))
    for cell, (row, column) in zip((a, b), centers):
        inside, bits = cell
        local = window(inside, bits)
        local_known = np.ones((3, 3), dtype=bool)
        for diagonal in bt.DIAG:
            if diagonal not in bits:
                dr, dc = bt.OFFSETS[diagonal]
                local_known[1 + dr, 1 + dc] = False
        rows = slice(row - 1, row + 2)
        columns = slice(column - 1, column + 2)
        overlap = known[rows, columns] & local_known
        if np.any(board[rows, columns][overlap] != local[overlap]):
            raise AssertionError(f"compatible {direction} states conflict in source board")
        board[rows, columns][local_known] = local[local_known]
        known[rows, columns] |= local_known
    board[~known] = unknown_value
    return board, centers


def source_context(board: np.ndarray, center: tuple[int, int]):
    """Read one cell from a joint board, then reduce it to the retained 47 states."""
    row, column = center
    local = board[row - 1:row + 2, column - 1:column + 2]
    bits = {
        name: int(local[1 + dr, 1 + dc])
        for name, (dr, dc) in bt.OFFSETS.items()
    }
    return bool(local[1, 1]), situation(bits)


def reference_pair(a, b, tid: str, seed: int, style, A, B, variants, direction: str,
                   cache, unknown_value: bool = False):
    """Paint a joined source board using only each cell's retained 47-state context."""
    board, centers = merge_pair_board(a, b, direction, unknown_value)
    tiles = [
        reference_tile(source_context(board, center), tid, seed, style, A, B, variant, cache)
        for center, variant in zip(centers, variants)
    ]
    return np.concatenate(tiles, axis=1 if direction == "east" else 0)




def main() -> int:
    failures = 0
    omitted_diagonal_differences = 0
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
                            alternate_pair = reference_pair(a, b, tid, seed, style, A, B,
                                                            (av, bv), direction, reference_cache,
                                                            unknown_value=True)
                            if not np.array_equal(expected_pair, alternate_pair):
                                omitted_diagonal_differences += 1
                            error = int(np.abs(actual_pair.astype(int) - expected_pair.astype(int)).max())
                            if error > worst:
                                worst, example = error, (a, b, (av, bv))
            print(f"{tid:22s} {direction:5s} legal adjacent pairs {pairs:5d}"
                  f"  rendered pair variants {len(rendered_pairs):4d}"
                  f"  worst independent tile pixel error {worst}"
                  + (f"  e.g. {example}" if worst else ""))
            if worst:
                failures += 1
    print(f"omitted-diagonal source-board differences: {omitted_diagonal_differences}")
    if omitted_diagonal_differences:
        failures += 1
    failures += check_interior_wood_seams()
    print("independent tile-output proof:", "FAILED" if failures else
          "all reduced-neighborhood tile outputs and mixed wood-floor joins match source references")
    return 1 if failures else 0




if __name__ == "__main__":
    sys.exit(main())
