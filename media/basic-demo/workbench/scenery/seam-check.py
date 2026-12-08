"""Verify legal cardinal pairs and omitted-diagonal invariance against an independent painter.

The blob-8 contract reduces each cell to 47 neighbourhood states; an omitted diagonal is
irrelevant rather than an empty cell. For both cardinal directions, merge compatible
transition and surrounding-material states into one partial source board. Independently
render the pair from each cell's 3x3 neighbourhood and compare both tiles with the shipped
atlas. Render again with the unassigned board cells inverted; pair output must not change.
The reference painter and source-orientation selector do not call the production painter
or selector. This checks tile outputs and pair composition, not arbitrary whole-scene
boundary continuity; diagnose-seam-contract.py records that separate limitation.

The exact (`blob-8-exact`) terrains are checked in full and gate the exit status: every packed
tile against an independently painted tile, then random boards. The reduced 47-state section
prints its known failures but does not decide the exit status.

Requires Python 3.10+, Pillow, NumPy and SciPy. Run from this folder:

    python seam-check.py
"""
from __future__ import annotations

import importlib.util
import json
import sys
from itertools import product
from functools import lru_cache
from pathlib import Path

import numpy as np
import yaml
from PIL import Image, ImageDraw
from scipy import ndimage

import slot_allocation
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
                    corner: str | None = None, target: int | None = None):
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
    if fixed_line and target is not None:
        target_edge = target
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



@lru_cache(maxsize=None)
def reference_canonical_curb(tid: str, side: str) -> tuple[int, tuple[int, ...]]:
    """Curb line and band of the situation where only `side` is exposed, measured on its own board."""
    removed = {"n": ("n", "nw", "ne"), "e": ("e", "ne", "se"), "s": ("s", "se", "sw"), "w": ("w", "nw", "sw")}[side]
    g = np.ones((3, 3), dtype=bool)
    for name in removed:
        g[EXACT_CELLS[name]] = False
    seed = EXACT_SEEDS[tid]
    pad = np.pad(g, 1, mode="edge")
    mask = ndimage.binary_erosion(np.kron(pad, np.ones((S, S), bool)),
                                  structure=bt.disc(bt.SHAPE["inset"]), border_value=1)
    smooth = ndimage.gaussian_filter(mask.astype(float), bt.SHAPE["sigma"])
    noise = np.tile(art.pnoise(4, seed), (5, 5)) + 0.5 * np.tile(art.pnoise(8, seed + 1), (5, 5))
    inside = smooth > 0.5 + bt.SHAPE["wobble"] * (noise - 0.75) * 2
    distance = np.where(inside, ndimage.distance_transform_edt(inside) - 0.5,
                        -(ndimage.distance_transform_edt(~inside) - 0.5))
    contour = distance + (art.tiled(art.pnoise(8, seed + 5), *distance.shape) - 0.5) * 1.4
    tile = contour[2 * S:3 * S, 2 * S:3 * S]
    vertical_side = side in ("w", "e")
    crossings = []
    for index in range(S):
        line = tile[index, :] if vertical_side else tile[:, index]
        found = np.flatnonzero((line[:-1] >= 0) != (line[1:] >= 0))
        if found.size:
            crossings.append(int(found[0] if side in ("w", "n") else found[-1]))
    spread = np.abs(tile)
    band = [i for i in range(S) if float(np.median(spread[:, i] if vertical_side else spread[i, :])) <= 4.5]
    return int(np.median(crossings)), tuple(band)


def reference_join_curbs(tile: np.ndarray, tid: str, pieces: list) -> None:
    """Join the horizontal and vertical curb of every convex corner into one mitred L, pixel by pixel."""
    for orientation_h, h_pixels, h_valid, h_side in pieces:
        for orientation_v, v_pixels, v_valid, v_side in pieces:
            if orientation_h != "horizontal" or orientation_v != "vertical":
                continue
            rows, columns = reference_canonical_curb(tid, h_side)[1], reference_canonical_curb(tid, v_side)[1]
            if not rows or not columns:
                continue
            row_edge = min(rows) if h_side == "n" else max(rows)
            column_edge = min(columns) if v_side == "w" else max(columns)
            for row in range(S):
                for column in range(S):
                    in_h = (row in rows and h_valid[row, column]
                            and (column >= column_edge if v_side == "w" else column <= column_edge))
                    in_v = (column in columns and v_valid[row, column]
                            and (row >= row_edge if h_side == "n" else row <= row_edge))
                    if in_h and in_v:
                        in_h, in_v = (True, False) if abs(column - column_edge) >= abs(row - row_edge) else (False, True)
                    if in_h:
                        tile[row, column] = h_pixels[row, column]
                    elif in_v:
                        tile[row, column] = v_pixels[row, column]


def paint_grid(g: np.ndarray, tid: str, seed: int, style, A, B, join: bool = False):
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
                straight_pieces = []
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
                        aligned, valid = reference_align(
                            frame, local_contour, axis, side,
                            target=reference_canonical_curb(tid, side)[0] if join else None)
                        if not bits[side]:
                            straight_pieces.append((axis.removeprefix("straight-"), aligned, valid, side))
                    local_pixels[valid] = aligned[valid]
                    local_valid[valid] = True
                edge_mask = (np.abs(local_contour) <= 4.5) & local_valid
                out_slice = out[row_slice, column_slice]
                out_slice[edge_mask] = local_pixels[edge_mask]
                if join:
                    reference_join_curbs(out_slice, tid, straight_pieces)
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




def material_variants(material: str, set_name: str, exact: bool = False) -> list[int]:
    spec = tileset_spec(set_name)
    tile_ids = {Path(item["tile"]).stem for item in spec["tiles"]}
    assets = MATERIAL_DATA["materials"][material]["tiles"]
    derived = MATERIAL_DATA.get("derived", {})
    appended = [index for index, asset in enumerate(assets, start=1)
                if asset in derived and f"{material}-{index}" in tile_ids]
    if appended and (exact or material not in bt.EXACT_ONLY_FILL):
        return appended
    if material in bt.EXACT_ONLY_FILL:
        return [1]
    return [index for index in range(1, len(assets) + 1)
            if f"{material}-{index}" in tile_ids]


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
        material = REFERENCE_MATERIALS[tid][0]
        tile_id = f"{material}-{variant}"
        return next(Path(item["tile"]).stem for item in rule["variants"]
                    if Path(item["tile"]).stem == tile_id)
    return Path(rule["use"]["tile"]).stem


def tile_for(cell, tid: str, tiles, variant: int) -> np.ndarray:
    return tiles[selected_tile_id(cell, tid, variant)]


@lru_cache(maxsize=None)
def texture_for(tile_id: str) -> np.ndarray:
    material, variant = tile_id.rsplit("-", 1)
    asset = MATERIAL_DATA["materials"][material]["tiles"][int(variant) - 1]
    return np.array(Image.open(HERE / "materials" / f"{asset}.png").convert("RGB"))


@lru_cache(maxsize=None)
def source_edge_profiles(material: str) -> tuple[np.ndarray, np.ndarray]:
    """Derive canonical shared profiles from one material's first source tile."""
    source = texture_for(f"{material}-1").astype(np.uint16)
    horizontal = source[0].copy()
    vertical = source[:, 0].copy()
    corner = source_corner_pixel(material).astype(np.uint16)
    horizontal[0] = horizontal[-1] = corner
    vertical[0] = vertical[-1] = corner
    return horizontal.astype(np.uint8), vertical.astype(np.uint8)


@lru_cache(maxsize=None)
def source_corner_pixel(material: str) -> np.ndarray:
    """Select one exact source corner pixel from a material's first tile."""
    source = texture_for(f"{material}-1")
    endpoints = (source[0, 0], source[0, -1], source[-1, 0], source[-1, -1])
    return min(endpoints, key=lambda candidate: (
        sum(int(np.abs(candidate.astype(np.int32) - other.astype(np.int32)).sum())
            for other in endpoints),
        tuple(int(channel) for channel in candidate),
    )).copy()


def source_corner_material(bits: dict, corner: str, inside: str, outside: str) -> str:
    """Independent source-side version of the quadrant majority and NW tie break."""
    quadrants = {
        "nw": ("nw", "n", "w", True),
        "ne": ("n", "ne", True, "e"),
        "sw": ("w", True, "sw", "s"),
        "se": (True, "e", "s", "se"),
    }[corner]
    values = [bool(bits.get(value, 0)) if isinstance(value, str) else value for value in quadrants]
    count = sum(values)
    selected = values[0] if count == 2 else count > 2
    return inside if selected else outside


def source_edge_paint(tile: np.ndarray, edges: dict[str, str], cell, tid: str,
                      tile_id: str) -> np.ndarray:
    """Independently apply source-derived boundaries and material-specific corners."""
    result = tile.copy()
    for side, material in edges.items():
        horizontal, vertical = source_edge_profiles(material)
        if side == "n":
            result[0, :] = horizontal
        elif side == "s":
            result[-1, :] = horizontal
        elif side == "w":
            result[:, 0] = vertical
        else:
            result[:, -1] = vertical
    inside, bits = cell
    if inside and not is_fill(bits):
        inside_material, outside_material = REFERENCE_MATERIALS[tid]
        corners = {
            corner: source_corner_material(bits, corner, inside_material, outside_material)
            for corner in ("nw", "ne", "sw", "se")
        }
    else:
        material = tile_id.rsplit("-", 1)[0]
        corners = {corner: material for corner in ("nw", "ne", "sw", "se")}
    for corner, material in corners.items():
        y, x = {"nw": (0, 0), "ne": (0, -1), "sw": (-1, 0), "se": (-1, -1)}[corner]
        result[y, x] = source_corner_pixel(material)
    return result


def source_tile_edges(cell, tid: str, tile_id: str) -> dict[str, str]:
    inside, bits = cell
    if inside and not is_fill(bits):
        a_name, b_name = REFERENCE_MATERIALS[tid]
        return {side: a_name if bits[side] else b_name for side in bt.CARD}
    material = tile_id.rsplit("-", 1)[0]
    return {side: material for side in bt.CARD}


def joined_edge_errors(first: np.ndarray, second: np.ndarray, direction: str) -> int:
    axis = 1 if direction == "east" else 0
    a = np.take(first, -1, axis=axis)
    b = np.take(second, 0, axis=axis)
    return int(np.count_nonzero(np.any(a != b, axis=-1)))


def reference_tile(cell, tid: str, seed: int, style, A, B, variant: int, cache):
    """Render a tile from its authored 3x3 neighbourhood, independently of production."""
    key = (cell[0], tuple(sorted(cell[1].items())), variant)
    if key not in cache:
        inside, bits = cell
        tile_id = selected_tile_id(cell, tid, variant)
        if not inside or is_fill(bits):
            expected = texture_for(tile_id)
        else:
            rendered = paint_grid(window(inside, bits), tid, seed, style, A, B)
            expected = rendered[2 * S:3 * S, 2 * S:3 * S].copy()
        cache[key] = source_edge_paint(expected, source_tile_edges(cell, tid, tile_id), cell, tid, tile_id)
    return cache[key]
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




SCENE_PROOF_CASES = (
    ((False, False, False, False), "all outside"),
    ((True, False, False, False), "single inside"),
    ((True, False, False, True), "diagonal pair"),
    ((True, True, True, False), "three inside"),
)


def write_scene_proof(rows) -> None:
    scale, left, top, label_h, gap = 3, 126, 18, 18, 8
    panel = 2 * S * scale
    width = left + len(SCENE_PROOF_CASES) * (panel * 2 + gap)
    height = top + len(rows) * (label_h + panel + gap)
    proof = Image.new("RGB", (width, height), "#20242a")
    draw = ImageDraw.Draw(proof)
    for row_index, (tid, examples) in enumerate(rows):
        y = top + row_index * (label_h + panel + gap)
        draw.text((4, y + label_h), tid, fill="white")
        for column, (label, expected, actual) in enumerate(examples):
            x = left + column * (panel * 2 + gap)
            draw.text((x + 2, y), f"{label}: source", fill="white")
            draw.text((x + panel + 2, y), "packed atlas", fill="white")
            for image, offset in ((expected, 0), (actual, panel)):
                scaled = Image.fromarray(image.astype(np.uint8)).resize(
                    (panel, panel), Image.Resampling.NEAREST
                )
                proof.paste(scaled, (x + offset, y + label_h))
    path = HERE / "proof" / "edge-painter-scenes.png"
    proof.save(path)
    print(f"2x2 occupancy tile-assembly panels: {path.relative_to(HERE)} {proof.size}")


def check_whole_scenes() -> int:
    """Assemble all 2x2 occupancy combinations from independently rendered tile samples."""
    failures = 0
    scene_count = 0
    proof_rows = []
    for tid, seed in (("dirt-on-grass", 101), ("water-on-grass", 202),
                      ("road-on-paving", 303), ("paving-on-grass", 505),
                      ("floor-in-cave-wall", 404)):
        proof_examples = []
        a_name, b_name = REFERENCE_MATERIALS[tid]
        style = bt.STYLES.get(tid, [])
        tiles = tiles_of(SET_OF[tid])
        tile_cache, reference_cache = {}, {}
        for occupancy in product((False, True), repeat=4):
            board = np.asarray(occupancy, dtype=bool).reshape(2, 2)
            padded = np.pad(board, 1, mode="edge")
            actual_rows, expected_rows = [], []
            for row in range(2):
                actual_row, expected_row = [], []
                for column in range(2):
                    center_row, center_column = row + 1, column + 1
                    bits = {
                        name: int(padded[center_row + dr, center_column + dc])
                        for name, (dr, dc) in bt.OFFSETS.items()
                    }
                    cell = (bool(board[row, column]), situation(bits))
                    if cell[0] and not is_fill(cell[1]):
                        variant = 1
                    else:
                        material = a_name if cell[0] else b_name
                        variants = material_variants(material, SET_OF[tid])
                        variant = variants[(row * 2 + column) % len(variants)]
                    actual = tile_for(cell, tid, tiles, variant)
                    expected = reference_tile(
                        cell, tid, seed, style,
                        texture_for(f"{a_name}-1"), texture_for(f"{b_name}-1"),
                        variant, reference_cache,
                    )
                    actual_row.append(actual)
                    expected_row.append(expected)
                actual_rows.append(actual_row)
                expected_rows.append(expected_row)
            actual_scene = np.concatenate(
                [np.concatenate(row, axis=1) for row in actual_rows], axis=0
            )
            expected_scene = np.concatenate(
                [np.concatenate(row, axis=1) for row in expected_rows], axis=0
            )
            for case, label in SCENE_PROOF_CASES:
                if occupancy == case:
                    proof_examples.append((label, expected_scene, actual_scene))
            scene_count += 1
            if not np.array_equal(actual_scene, expected_scene):
                failures += 1
            for row in range(2):
                failures += joined_edge_errors(
                    expected_rows[row][0], expected_rows[row][1], "east"
                )
            for column in range(2):
                failures += joined_edge_errors(
                    expected_rows[0][column], expected_rows[1][column], "south"
                )
        proof_rows.append((tid, proof_examples))
    write_scene_proof(proof_rows)
    print(f"2x2 occupancy tile assembly: {scene_count} cases, "
          f"{failures} output or shared-edge errors")
    return failures


def check_seam_compatible_sources() -> int:
    """Verify appended copies retain interiors, share their material edge, and leave originals intact."""
    failures = 0
    for set_name, material in ([("outdoor", m) for m in bt.SEAM_MATERIALS]
                               + [("cave", m) for m in bt.EXACT_ONLY_FILL]):
        tiles = tiles_of(set_name)
        assets = MATERIAL_DATA["materials"][material]["tiles"]
        derived = MATERIAL_DATA.get("derived", {})
        edge_profile = source_edge_profiles(material)
        corner = source_corner_pixel(material)
        for index, asset in enumerate(assets, start=1):
            tile_id = f"{material}-{index}"
            tile = texture_for(tile_id)
            record = derived.get(asset)
            if record is None:
                error = int(np.count_nonzero(tiles[tile_id] != tile))
                failures += int(error != 0)
                continue
            source_index = assets.index(record["from"]) + 1
            source = texture_for(f"{material}-{source_index}")
            horizontal, vertical = edge_profile
            failures += int(not np.array_equal(tile[1:-1, 1:-1], source[1:-1, 1:-1]))
            failures += int(not np.array_equal(tile[0, 1:-1], horizontal[1:-1]))
            failures += int(not np.array_equal(tile[-1, 1:-1], horizontal[1:-1]))
            failures += int(not np.array_equal(tile[1:-1, 0], vertical[1:-1]))
            failures += int(not np.array_equal(tile[1:-1, -1], vertical[1:-1]))
            failures += int(not np.all(tile[[0, 0, -1, -1], [0, -1, 0, -1]] == corner))
            failures += int(not np.array_equal(tiles[tile_id], tile))
    print(f"append-only source-preserving fill variants: {'FAILED' if failures else 'passed'}")
    return failures


# ----------------------------------------------------------------------------- exact mode
EXACT_ORDER = ("n", "e", "s", "w", "nw", "ne", "se", "sw")
EXACT_SEEDS = {"dirt-on-grass": 101, "water-on-grass": 202, "road-on-paving": 303,
               "paving-on-grass": 505, "floor-in-cave-wall": 404}
EXACT_CELLS = {"n": (0, 1), "e": (1, 2), "s": (2, 1), "w": (1, 0),
               "nw": (0, 0), "ne": (0, 2), "se": (2, 2), "sw": (2, 0)}
EXACT_WITNESS = HERE / "proof" / "exact-witness.json"


def exact_grid(mask: int) -> np.ndarray:
    """The 3x3 occupancy of one `blob-8-exact` situation; the centre cell is always inside."""
    g = np.zeros((3, 3), dtype=bool)
    g[1, 1] = True
    for index, name in enumerate(EXACT_ORDER):
        g[EXACT_CELLS[name]] = bool((mask >> index) & 1)
    return g


def exact_mask_of(g: np.ndarray) -> int:
    return sum(int(g[EXACT_CELLS[name]]) << index for index, name in enumerate(EXACT_ORDER))


@lru_cache(maxsize=None)
def exact_reference_raw(tid: str, mask: int) -> np.ndarray:
    """Render the centre cell of the whole occupancy with the scene painter."""
    a_name, b_name = REFERENCE_MATERIALS[tid]
    rendered = paint_grid(exact_grid(mask), tid, EXACT_SEEDS[tid], bt.STYLES.get(tid, []),
                          texture_for(f"{a_name}-1"), texture_for(f"{b_name}-1"),
                          join=tid == "road-on-paving")
    return rendered[2 * S:3 * S, 2 * S:3 * S].copy()


def exact_reference_line(tid: str, g: np.ndarray, side: str) -> np.ndarray:
    """The row or column two touching cells share, derived from the six cells around it."""
    a_name, b_name = REFERENCE_MATERIALS[tid]
    horizontal = side in ("n", "s")
    if not g[EXACT_CELLS[side]]:
        return source_edge_profiles(b_name)[0 if horizontal else 1].copy()
    pair = {"n": g[0:2, :], "s": g[1:3, :], "w": g[:, 0:2], "e": g[:, 1:3]}[side]
    canonical = np.pad(pair, ((0, 1), (0, 0)) if horizontal else ((0, 0), (0, 1)), mode="edge")
    mask = exact_mask_of(canonical)
    if mask == 255:
        return source_edge_profiles(a_name)[0 if horizontal else 1].copy()
    rendered = exact_reference_raw(tid, mask)
    return (rendered[0, :] if horizontal else rendered[:, 0]).copy()


@lru_cache(maxsize=None)
def exact_reference_tile(tid: str, mask: int) -> np.ndarray:
    a_name, b_name = REFERENCE_MATERIALS[tid]
    g = exact_grid(mask)
    tile = exact_reference_raw(tid, mask).copy()
    tile[0, :] = exact_reference_line(tid, g, "n")
    tile[-1, :] = exact_reference_line(tid, g, "s")
    tile[:, 0] = exact_reference_line(tid, g, "w")
    tile[:, -1] = exact_reference_line(tid, g, "e")
    for (y, x), cells in {(0, 0): ((0, 0), (0, 1), (1, 0)), (0, -1): ((0, 2), (0, 1), (1, 2)),
                          (-1, -1): ((2, 2), (2, 1), (1, 2)), (-1, 0): ((2, 0), (2, 1), (1, 0))}.items():
        material = a_name if all(g[cell] for cell in cells) else b_name
        tile[y, x] = source_corner_pixel(material)
    return tile


def exact_rule_tile(tid: str, mask: int) -> str:
    """The tile id the packed `-exact` recipe chooses for one non-fill situation."""
    spec = tileset_spec(SET_OF[tid])
    terrain = next(record for record in spec["terrains"] if record["id"] == f"{tid}-exact")
    matches = [rule for rule in terrain["rules"]
               if all(((mask >> index) & 1) == int(rule["when"][name] == "same")
                      for index, name in enumerate(EXACT_ORDER))]
    if len(matches) != 1 or "use" not in matches[0]:
        raise AssertionError(f"{tid}-exact mask {mask}: {len(matches)} matching rules")
    return Path(matches[0]["use"]["tile"]).stem


def check_exact_terrains() -> int:
    """Check every exact situation against the independent painter, then random whole boards."""
    failures = 0
    witness = {}
    rng = np.random.default_rng(4700)
    for tid in EXACT_SEEDS:
        a_name, b_name = REFERENCE_MATERIALS[tid]
        tiles = tiles_of(SET_OF[tid])
        reference_ids = {}
        tile_errors = 0
        digests = {}
        for mask in range(255):
            expected = exact_reference_tile(tid, mask)
            actual = tiles[exact_rule_tile(tid, mask)]
            tile_errors += int(np.any(expected != actual))
            digests[str(mask)] = __import__("hashlib").sha256(expected.astype(np.uint8).tobytes()).hexdigest()
        a_fill = [tiles[f"{a_name}-{index}"] for index in material_variants(a_name, SET_OF[tid], exact=True)]
        b_fill = [tiles[f"{b_name}-{index}"] for index in material_variants(b_name, SET_OF[tid], exact=True)]
        join_errors = joins = scene_cells = scene_errors = 0
        for density in (0.3, 0.5, 0.7, 0.9):
            for _ in range(40):
                board = rng.random((8, 8)) < density
                padded = np.pad(board, 1, constant_values=False)
                images = {}
                for row in range(8):
                    for column in range(8):
                        window = padded[row:row + 3, column:column + 3]
                        if not window[1, 1]:
                            images[row, column] = b_fill[int(rng.integers(len(b_fill)))]
                        else:
                            mask = exact_mask_of(window)
                            images[row, column] = (a_fill[int(rng.integers(len(a_fill)))] if mask == 255
                                                   else exact_reference_tile(tid, mask))
                            if mask != 255:
                                scene_cells += 1
                                scene_errors += int(np.any(images[row, column] != tiles[exact_rule_tile(tid, mask)]))
                for row in range(8):
                    for column in range(8):
                        if column < 7:
                            joins += 1
                            join_errors += joined_edge_errors(images[row, column], images[row, column + 1], "east")
                        if row < 7:
                            joins += 1
                            join_errors += joined_edge_errors(images[row, column], images[row + 1, column], "south")
        print(f"{tid:22s} exact: 255 situations, tile pixel mismatches {tile_errors}; {scene_cells} board cells"
              f" and {joins} board joins, packed-tile mismatches {scene_errors}, shared-edge errors {join_errors}")
        failures += int(bool(tile_errors or scene_errors or join_errors))
        witness[f"{tid}-exact"] = {"tileset": f"Tiles/library/scenery/terrain-{SET_OF[tid]}.tkrtst",
                                   "tileSha256ByMask": digests}
    document = {"description": "SHA-256 of each independently painted 32x32 RGB tile (row-major, no alpha) for every "
                               "non-fill exact situation; bit order n e s w nw ne se sw. Produced by seam-check.py's "
                               "scene painter, not by the production tile painter.",
                "terrains": witness}
    EXACT_WITNESS.write_text(json.dumps(document, indent=1, sort_keys=True) + "\n")
    return failures


# Recorded reduced-mode limitation, from the committed #4729 painter: (worst tile pixel error, shared-edge errors).
KNOWN_REDUCED_PAIR_ERRORS: dict[tuple[str, str], tuple[int, int]] = {
    ("dirt-on-grass", "east"): (0, 912), ("dirt-on-grass", "south"): (0, 912),
    ("water-on-grass", "east"): (0, 912), ("water-on-grass", "south"): (0, 912),
    ("road-on-paving", "east"): (0, 496), ("road-on-paving", "south"): (0, 496),
    ("paving-on-grass", "east"): (0, 912), ("paving-on-grass", "south"): (0, 912),
    ("floor-in-cave-wall", "east"): (23, 288), ("floor-in-cave-wall", "south"): (23, 288),
}
KNOWN_REDUCED_SCENE_ERRORS = 156


def check_slot_allocation() -> int:
    """Split, merge, re-split and retire cases for the append-only slot table (slot_allocation.py)."""
    sa = slot_allocation
    failures = 0

    def expect(label: str, condition: bool) -> None:
        nonlocal failures
        if not condition:
            failures += 1
            print(f"slot allocation: {label} FAILED")

    def name_of(mask: int) -> str:
        return f"x-exact-{mask}"

    def generate(rows, groups):
        ids = sa.assign_ids(groups, rows, name_of, "x-exact-")
        return ids, sa.allocate(rows, ids, {tile: group for tile, group in zip(ids, groups)})

    def table(rows):
        return [(row["tile"], bool(row.get("retired")), row.get("masks")) for row in rows]

    ids, rows = generate([], [[1, 2], [5, 6]])
    expect("first allocation names groups by their first mask", ids == ["x-exact-1", "x-exact-5"])
    first = table(rows)
    again_ids, again = generate(rows, [[1, 2], [5, 6]])
    expect("identical regeneration changes nothing", again_ids == ids and table(again) == first)

    ids, rows = generate(rows, [[1], [2], [5, 6]])
    expect("split keeps the old id with its mask and adds one new id", ids == ["x-exact-1", "x-exact-2", "x-exact-5"])
    expect("split leaves earlier rows in place", [r[:2] for r in table(rows)[:len(first)]] == [r[:2] for r in first])
    split = table(rows)

    ids, rows = generate(rows, [[1, 2], [5, 6]])
    expect("merge keeps the lower slot", ids == ["x-exact-1", "x-exact-5"])
    expect("merge reserves the other slot in place", [r[:2] for r in table(rows)] == [("x-exact-1", False), ("x-exact-5", False), ("x-exact-2", True)])
    merged = table(rows)

    ids, rows = generate(rows, [[1], [2], [5, 6]])
    expect("re-split gives the returning mask a fresh versioned id", ids == ["x-exact-1", "x-exact-2-v2", "x-exact-5"])
    resplit = table(rows)
    expect("re-split changes no earlier row but its masks", [r[:2] for r in resplit[:len(merged)]] == [r[:2] for r in merged]
           and resplit[-1][:2] == ("x-exact-2-v2", False))

    for generation in range(3):
        ids, rows = generate(rows, [[1], [2], [5, 6]])
        expect(f"identical regeneration {generation + 1} after the re-split keeps ids and table",
               ids == ["x-exact-1", "x-exact-2-v2", "x-exact-5"] and table(rows) == resplit)

    try:
        sa.allocate(rows, ["x-exact-1", "x-exact-2", "x-exact-2-v2", "x-exact-5"])
        expect("retired id refused", False)
    except ValueError:
        pass
    ids, rows = generate(rows, [[1], [5, 6]])
    expect("a vanished group reserves its slot", [r["tile"] for r in rows if r.get("retired")] == ["x-exact-2", "x-exact-2-v2"])
    # a maximum matching comes first: no live slot is retired while another assignment keeps it
    held = [{"tile": "x-exact-A", "masks": [0, 1, 2]}, {"tile": "x-exact-B", "masks": [3]}]
    groups = [[0, 1, 3], [2]]
    ids, after = generate(held, groups)
    expect("maximum matching keeps both live slots", ids == ["x-exact-B", "x-exact-A"]
           and not any(row.get("retired") for row in after))
    for repeat in range(2):
        again_ids, again = generate(after, groups)
        expect(f"maximum matching is idempotent ({repeat + 1})", again_ids == ids and table(again) == table(after))
    ids, _ = generate([{"tile": "x-exact-A", "masks": [0, 1]}, {"tile": "x-exact-B", "masks": [2, 3]}], [[0, 1, 2], [3]])
    expect("among maximum matchings the larger overlap wins", ids == ["x-exact-A", "x-exact-B"])

    # tiers of the score: (1) as many live slots as possible, even with less overlap; (2) then more
    # shared masks; (3) then the lower slot. Each assertion fails when its own tier is broken.
    rows_one = [{"tile": "x-exact-A", "masks": [0, 1, 2, 3]}, {"tile": "x-exact-B", "masks": [4]}]
    ids, kept = generate(rows_one, [[0, 1, 2, 4], [3]])
    expect("two live slots with less overlap beat one slot with more",
           ids == ["x-exact-B", "x-exact-A"] and not any(row.get("retired") for row in kept))
    rows_two = [{"tile": "x-exact-A", "masks": [0, 1, 2]}, {"tile": "x-exact-B", "masks": [3, 4, 5]}]
    ids, _ = generate(rows_two, [[3, 4, 0], [5, 1, 2]])
    expect("equal cardinality: the option with more shared masks wins over the lower slot", ids == ["x-exact-B", "x-exact-A"])
    ids, kept = generate([{"tile": "x-exact-A", "masks": [0]}, {"tile": "x-exact-B", "masks": [1]}], [[0, 1]])
    expect("equal cardinality and overlap: the lower slot survives",
           ids == ["x-exact-A"] and [bool(row.get("retired")) for row in kept] == [False, True])
    real_weight = sa._edge_weight
    broken = {
        "overlap before cardinality": lambda matched, unit, span, shared, slot, group: shared * unit * 1000 + slot * span + group,
        "overlap ignored": lambda matched, unit, span, shared, slot, group: matched + slot * span + group,
        "slot preference reversed": lambda matched, unit, span, shared, slot, group: matched + shared * unit - slot * span + group,
    }
    for label, weight in broken.items():
        sa._edge_weight = weight
        try:
            outcomes = (generate(rows_one, [[0, 1, 2, 4], [3]])[0] == ["x-exact-B", "x-exact-A"],
                        generate(rows_two, [[3, 4, 0], [5, 1, 2]])[0] == ["x-exact-B", "x-exact-A"],
                        generate([{"tile": "x-exact-A", "masks": [0]}, {"tile": "x-exact-B", "masks": [1]}], [[0, 1]])[0] == ["x-exact-A"])
        finally:
            sa._edge_weight = real_weight
        expect(f"the tier tests detect a broken scorer ({label})", not all(outcomes))

    # a ledger in which two active rows of one terrain own a mask is refused before anything is rewritten
    broken = [{"tile": "x-exact-1", "masks": [1, 2]}, {"tile": "x-exact-3", "masks": [2, 3]}]
    snapshot = json.dumps(broken)
    for label, action in (("allocate", lambda: sa.allocate(broken, ["x-exact-1", "x-exact-3"])),
                          ("assign_ids", lambda: sa.assign_ids([[1], [2]], broken, name_of, "x-exact-"))):
        try:
            action()
            expect(f"duplicate active mask refused by {label}", False)
        except ValueError:
            pass
    expect("a refused ledger is left untouched", json.dumps(broken) == snapshot)
    history = [{"tile": "x-exact-1", "masks": [1, 2], "retired": True}, {"tile": "x-exact-3", "masks": [2, 3]}]
    try:
        ids, _ = generate(history, [[2, 3]])
        expect("retired history may overlap an active row", ids == ["x-exact-3"])
    except ValueError:
        expect("retired history may overlap an active row", False)
    try:
        sa.assign_ids([[1, 2], [2]], [], name_of, "x-exact-")
        expect("a mask in two groups refused", False)
    except ValueError:
        pass
    for label, rows in (("two rows for one ordinary tile", [{"tile": "wood-floor-1"}, {"tile": "wood-floor-1"}]),
                        ("two rows for one tile, one retired",
                         [{"tile": "wood-floor-1", "retired": True}, {"tile": "wood-floor-1"}])):
        try:
            sa.validate(rows)
            expect(f"{label} refused", False)
        except ValueError:
            pass
    other = [{"tile": "y-exact-1", "masks": [2]}, {"tile": "x-exact-1", "masks": [2]}]
    try:
        sa.validate(other)   # different terrains may share a mask number
    except ValueError:
        expect("different terrains may share a mask", False)
    print(f"append-only slot allocation (split, merge, re-split, repeat, maximum matching, ledger checks, retire): {'FAILED' if failures else 'passed'}")
    return failures


def check_generator_preflight(mutate=None) -> int:
    """The generators must refuse a missing or malformed slot ledger before changing any output.

    Runs both generators in a throw-away copy of the repository. On a fresh checkout both must accept
    `--new-ledger` in order, write the committed outputs and a complete ledger, and then run without
    the flag; without it a missing ledger is refused. Malformed cases (two active rows owning one mask,
    an ordinary tile retired while its allocation still wants it, two rows for one ordinary tile) must
    be refused before any output changes.
    Each refusal must exit non-zero and leave every generated file byte-identical; a clean run must
    succeed and reproduce the committed files. `mutate(sandbox_scenery_dir)` is a test hook.
    """
    import hashlib
    import shutil
    import subprocess
    import tempfile

    repo = HERE.parents[3]
    failures = 0
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp) / "repo"
        shutil.copytree(repo / "media" / "basic-demo", root / "media" / "basic-demo",
                        ignore=shutil.ignore_patterns("__pycache__", "proof"))
        shutil.copytree(repo / "content" / "library", root / "content" / "library")
        scenery = root / "media" / "basic-demo" / "workbench" / "scenery"
        if mutate:
            mutate(scenery)

        def snapshot() -> dict[str, str]:
            files = [path for path in (root / "content" / "library").rglob("*") if path.is_file()]
            files += [scenery / name for name in ("terrain.json", "library.json", "slots.json") if (scenery / name).exists()]
            return {str(path.relative_to(root)): (hashlib.sha256(path.read_bytes()).hexdigest(), path.stat().st_mtime_ns)
                    for path in files}

        def run(script: str, *args: str) -> subprocess.CompletedProcess:
            return subprocess.run([sys.executable, script, *args], cwd=scenery, capture_output=True, text=True)

        def digests() -> dict[str, str]:
            return {key: value[0] for key, value in snapshot().items()}

        def expected_slots(rows: list[dict]) -> list[tuple[int, str | None]]:
            """The (numbered slot, tile id) pairs a ledger section must produce; retired rows reserved."""
            return [(index + 1, None if row.get("retired") else row["tile"]) for index, row in enumerate(rows)]

        def slots_of(pack: str, name: str) -> list[tuple[int, str | None]]:
            """The emitted tileset's (explicit slot number, tile id or None) pairs, in file order."""
            path = (root / "content" / "library" / pack / "files" / "Tiles" / "library" / "scenery"
                    / f"{name}.tkrtst")
            document = yaml.safe_load(path.read_text())
            return [(slot["slot"], None if slot.get("reserved") else Path(slot["tile"]).stem)
                    for slot in document["outputBinding"]["slots"]]

        def expect(label: str, condition: bool) -> None:
            nonlocal failures
            if not condition:
                failures += 1
                print(f"generator preflight: {label} FAILED")

        ledger_path = scenery / "slots.json"
        good = ledger_path.read_text()
        committed = snapshot()
        committed_digests = digests()

        with tempfile.TemporaryDirectory() as empty:
            missing = Path(empty) / "slots.json"
            try:
                slot_allocation.open_ledger([], missing)
                expect("a missing ledger is refused without the flag", False)
            except SystemExit:
                pass
            expect("the bootstrap flag starts every section empty",
                   slot_allocation.open_ledger([slot_allocation.NEW_LEDGER_FLAG], missing)
                   == {name: [] for name in slot_allocation.SETS})

        # A brand-new ledger is started only on request: every section present, no retired rows, and
        # each slot numbers the tile the generator emits. A later unflagged run changes nothing.
        ledger_path.unlink()
        for script in ("build-terrain.py", "build-library.py"):
            result = run(script, slot_allocation.NEW_LEDGER_FLAG)
            expect(f"{script} accepts {slot_allocation.NEW_LEDGER_FLAG} on a fresh checkout", result.returncode == 0)
        started = json.loads(ledger_path.read_text()) if ledger_path.exists() else None
        expect("bootstrap writes every section",
               started is not None and sorted(started) == sorted(slot_allocation.SETS))
        expect("bootstrap starts with no retired row",
               started is not None and not any(row.get("retired") for rows in started.values() for row in rows))
        expect("bootstrap slots number their tiles", started is not None and all(
            slots_of(pack, name) == expected_slots(started[key])
            for key, pack, name in (("outdoor", "terrain-outdoor", "terrain-outdoor"),
                                    ("cave", "terrain-cave", "terrain-cave"),
                                    ("interior", "interiors", "terrain-interior"))))
        bootstrapped = digests()
        for script in ("build-terrain.py", "build-library.py"):
            expect(f"{script} needs no flag once the ledger is published", run(script).returncode == 0)
        expect("an unflagged run after the bootstrap rewrites the same bytes and ledger",
               digests() == bootstrapped and json.loads(ledger_path.read_text()) == started)

        # A published ledger that already carries a retired row keeps it, in place, as a reserved slot;
        # this does not depend on a fresh bootstrap being able to recreate history.
        seeded = json.loads(good)
        legacy, suffix = "wood-floor-legacy-1", 1
        used = {row["tile"] for rows in seeded.values() for row in rows}
        while legacy in used:
            suffix += 1
            legacy = f"wood-floor-legacy-{suffix}"
        seeded["interior"].append({"tile": legacy, "retired": True})
        ledger_path.write_text(json.dumps(seeded))
        for script in ("build-terrain.py", "build-library.py"):
            expect(f"{script} accepts a ledger with a retired row", run(script).returncode == 0)
        kept = json.loads(ledger_path.read_text())
        expect("a retired row keeps its position and the active rows keep theirs",
               kept["interior"][:len(seeded["interior"])] == seeded["interior"]
               and kept["interior"][len(seeded["interior"]):] == [])
        expect("the retired row keeps a reserved slot after the active rows",
               slots_of("interiors", "terrain-interior") == expected_slots(seeded["interior"])
               and slots_of("interiors", "terrain-interior")[-1] == (len(seeded["interior"]), None))
        with_retired = digests()
        reruns = [run(script).returncode for script in ("build-terrain.py", "build-library.py")]
        expect("a second run over a ledger with a retired row succeeds", reruns == [0, 0])
        expect("a second run over a ledger with a retired row rewrites the same bytes",
               digests() == with_retired and json.loads(ledger_path.read_text()) == kept)

        # A partial ledger recovers under the flag: the present sections keep their rows, the absent one
        # starts empty, and every slot numbers its tile.
        partial_ledger = json.loads(good)
        partial_ledger.pop("interior")
        ledger_path.write_text(json.dumps(partial_ledger))
        for script in ("build-terrain.py", "build-library.py"):
            expect(f"{script} recovers a partial ledger under the flag",
                   run(script, slot_allocation.NEW_LEDGER_FLAG).returncode == 0)
        recovered = json.loads(ledger_path.read_text())
        expect("recovery keeps the present sections",
               all(recovered[name][:len(rows)] == rows for name, rows in partial_ledger.items()))
        expect("recovery starts the absent section",
               sorted(recovered) == sorted(slot_allocation.SETS) and len(recovered["interior"]) > 0
               and slots_of("interiors", "terrain-interior") == expected_slots(recovered["interior"]))
        expect("recovery keeps the present sections' slots", all(
            slots_of(pack, name) == expected_slots(recovered[key])
            for key, pack, name in (("outdoor", "terrain-outdoor", "terrain-outdoor"),
                                    ("cave", "terrain-cave", "terrain-cave"))))
        ledger_path.write_text(good)

        def with_duplicate(tileset: str) -> str:
            document = json.loads(good)
            active = [row for row in document[tileset] if not row.get("retired") and row.get("masks")]
            first = active[0]
            second = next(row for row in active[1:]
                          if row["tile"].split("-exact-")[0] == first["tile"].split("-exact-")[0])
            second["masks"] = sorted({*second["masks"], first["masks"][0]})
            return json.dumps(document)

        # The refusal fixture must retire an ordinary tile the current interior recipe actually emits
        # and that is active in the published ledger: in a legitimate retired history slot 1 may already
        # be reserved, or its tile may no longer be emitted.
        emitted_interior = [tile["id"] for tile in
                            json.loads((scenery / "terrain.json").read_text())["interior"]["tiles"]]
        published_interior = {row["tile"]: row for row in json.loads(good)["interior"]}
        wanted_ordinary = next(
            tile for tile in emitted_interior
            if published_interior.get(tile) is not None
            and not published_interior[tile].get("retired")
            and not published_interior[tile].get("masks"))
        forbidden = json.loads(good)
        next(row for row in forbidden["interior"] if row["tile"] == wanted_ordinary)["retired"] = True
        duplicate = json.loads(good)
        duplicate["interior"].append(dict(published_interior[wanted_ordinary]))
        partial = json.loads(good)
        del partial["interior"]          # a published ledger must name every tileset

        cases = [("no ledger", None, ("build-terrain.py", "build-library.py")),
                 ("two active rows own a mask (outdoor)", with_duplicate("outdoor"), ("build-terrain.py", "build-library.py")),
                 ("two active rows own a mask (cave, after the outdoor atlas was built)", with_duplicate("cave"),
                  ("build-terrain.py", "build-library.py")),
                 ("an ordinary retired id is wanted again (last tileset)", json.dumps(forbidden), ("build-terrain.py", "build-library.py")),
                 ("two ledger rows for one ordinary tile", json.dumps(duplicate), ("build-terrain.py", "build-library.py")),
                 ("the ledger has no interior section", json.dumps(partial), ("build-terrain.py", "build-library.py"))]
        for label, text, scripts in cases:
            for script in scripts:
                if text is None:
                    ledger_path.unlink()
                else:
                    ledger_path.write_text(text)
                before = snapshot()
                result = run(script)
                after = snapshot()
                expect(f"{script} refuses ({label})", result.returncode != 0)
                expect(f"{script} leaves every output byte-identical ({label})", after == before)
                ledger_path.write_text(good)
        for script in ("build-terrain.py", "build-library.py"):
            result = run(script)
            expect(f"{script} succeeds with the published ledger", result.returncode == 0)
        expect("a clean run reproduces the committed outputs",
               {key: value[0] for key, value in snapshot().items()} == {key: value[0] for key, value in committed.items()})

        # The generator-level link for exact terrains: every exact rule's tile is an active ledger row
        # whose recorded masks are exactly that rule's neighbourhoods, and the emitted tilesets list the
        # ledger's numbered slots.
        terrain_doc = json.loads((scenery / "terrain.json").read_text())
        ledger_doc = json.loads(ledger_path.read_text())
        order = ("n", "e", "s", "w", "nw", "ne", "se", "sw")
        masks_by_section: dict[str, dict[str, set[int]]] = {}
        for key in ("outdoor", "cave"):
            for info in terrain_doc[key]["terrains"].values():
                if not info.get("exact"):
                    continue
                for rule in info["rules"]:
                    if "tile" in rule:
                        masks_by_section.setdefault(key, {}).setdefault(rule["tile"], set()).add(
                            sum(1 << index for index, name in enumerate(order) if rule["bits"][name]))
        # A tile id is scoped to its tileset: a retired row in one section never stands in for a tile
        # an exact recipe in another section chooses (a synthetic cross-section duplicate must not shadow it).
        rows_by_section = {key: {row["tile"]: row for row in rows} for key, rows in ledger_doc.items()}
        expect("every exact tile the recipes choose is an active ledger row in its own section", all(
            tile in rows_by_section.get(key, {})
            and not rows_by_section[key][tile].get("retired")
            for key, tiles in masks_by_section.items() for tile in tiles))
        expect("exact ledger masks are exactly the rule neighbourhoods", all(
            sorted(rows_by_section[key].get(tile, {}).get("masks", [])) == sorted(masks)
            for key, tiles in masks_by_section.items() for tile, masks in tiles.items()))
        expect("the emitted tilesets list the ledger's numbered slots", all(
            slots_of(pack, name) == expected_slots(ledger_doc[key])
            for key, pack, name in (("outdoor", "terrain-outdoor", "terrain-outdoor"),
                                    ("cave", "terrain-cave", "terrain-cave"),
                                    ("interior", "interiors", "terrain-interior"))))
    print(f"generator preflight (missing or malformed ledger changes nothing): {'FAILED' if failures else 'passed'}")
    return failures



def main() -> int:
    failures = 0
    omitted_diagonal_differences = 0
    cells = all_cells()
    reduced_pairs: dict[tuple[str, str], tuple[int, int]] = {}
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
            worst, example, shared_edge_errors = 0, None, 0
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
                            expected_tiles = [
                                reference_tile(cell, tid, seed, style, A, B, variant, reference_cache)
                                for cell, variant in ((a, av), (b, bv))
                            ]
                            shared_edge_errors += joined_edge_errors(
                                expected_tiles[0], expected_tiles[1], direction
                            )
                            error = int(np.abs(actual_pair.astype(int) - expected_pair.astype(int)).max())
                            if error > worst:
                                worst, example = error, (a, b, (av, bv))
            print(f"{tid:22s} {direction:5s} legal adjacent pairs {pairs:5d}"
                  f"  rendered pair variants {len(rendered_pairs):4d}"
                  f"  worst independent tile pixel error {worst}"
                  f"  source shared-edge pixel errors {shared_edge_errors}"
                  + (f"  e.g. {example}" if worst else ""))
            reduced_pairs[(tid, direction)] = (worst, shared_edge_errors)
    print(f"omitted-diagonal differences after reduced-state sampling: {omitted_diagonal_differences}")
    failures += int(omitted_diagonal_differences != 0)
    failures += check_seam_compatible_sources()
    failures += check_interior_wood_seams()
    failures += check_slot_allocation()
    failures += check_generator_preflight()
    reduced_scene_errors = check_whole_scenes()
    exact_failures = check_exact_terrains()
    # The reduced 47-state terrains have a known, recorded limitation (#4700, #4730). It is pinned to
    # exact counts, so any other change in either direction fails here and the baseline must be
    # updated deliberately; every other check above still gates.
    drift = [f"{key}: {value} (recorded {KNOWN_REDUCED_PAIR_ERRORS.get(key)})"
             for key, value in reduced_pairs.items() if value != KNOWN_REDUCED_PAIR_ERRORS.get(key)]
    if reduced_scene_errors != KNOWN_REDUCED_SCENE_ERRORS:
        drift.append(f"2x2 scenes: {reduced_scene_errors} (recorded {KNOWN_REDUCED_SCENE_ERRORS})")
    print("reduced 47-state terrains: known limitation",
          "DRIFTED: " + "; ".join(drift) if drift else "unchanged from the recorded baseline (not accepted; #4700, #4730)")
    print("exact (blob-8-exact) terrains:", "FAILED" if exact_failures else
          "every situation's packed tile, every board join and random boards match the independent painter")
    return 1 if (failures or drift or exact_failures) else 0




if __name__ == "__main__":
    sys.exit(main())
