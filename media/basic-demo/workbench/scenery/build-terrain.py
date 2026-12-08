"""Render the scenery terrain atlases: material tiles, 47-tile transition sets, interior walls.

Requires Python 3.10+, Pillow, NumPy and SciPy. Run from this folder:

    python build-terrain.py

Writes Bitmap/scenery/terrain-{outdoor,cave,interior}-atlas.png and terrain.json (tile
rectangles, collision outlines and terrain rules) for build-library.py.

How the seams are guaranteed. A transition tile is drawn from the 47-state blob-8
neighbourhood. The whole-scene edge painter replaces each outermost tile edge with a
canonical one-dimensional profile from the material on the other side of that edge.
Material variants share their base material's profiles, so variant selection cannot change
a join; all tile corners use one source-derived pixel. This boundary rule uses cardinal
states only, so omitted diagonals cannot change the shared profile. The independently
rendered seam proof checks every legal pair and the actual packed atlas output.
"""
from __future__ import annotations

import importlib.util
import json
import zlib
from functools import lru_cache
from itertools import product
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

import terrain_art as art
from terrain_art import S

import layout
import slot_allocation
import sys

HERE = layout.HERE
COLUMNS = 16
LIGHT = np.array([-0.7, -0.7])      # light comes from the upper left (x, y)

# --------------------------------------------------------------------- blob geometry
CARD = ("n", "e", "s", "w")
DIAG = {"ne": ("n", "e"), "se": ("s", "e"), "sw": ("s", "w"), "nw": ("n", "w")}
OFFSETS = {"n": (-1, 0), "e": (0, 1), "s": (1, 0), "w": (0, -1), "ne": (-1, 1), "se": (1, 1), "sw": (1, -1), "nw": (-1, -1)}


def situations():
    """The 47 reduced blob-8 situations: a diagonal only counts when both its cardinals are set."""
    out = []
    for card in product((0, 1), repeat=4):
        c = dict(zip(CARD, card))
        free = [d for d, (a, b) in DIAG.items() if c[a] and c[b]]
        for diag in product((0, 1), repeat=len(free)):
            bits = dict(c)
            bits.update(dict(zip(free, diag)))
            out.append(bits)
    return out


def code(bits) -> str:
    """Stable ID for a situation, e.g. n1e1s0w0-ne0 (diagonals only when they can matter)."""
    text = "".join(f"{k}{bits[k]}" for k in CARD)
    diag = "".join(f"-{k}{bits[k]}" for k in DIAG if k in bits)
    return text + diag


def window(bits, exact=False) -> np.ndarray:
    """Build the blob-8 window; reduced mode ignores a diagonal unless both cardinals are set,
    exact mode keeps every supplied bit."""
    g = np.ones((3, 3), bool)
    for name, (dr, dc) in OFFSETS.items():
        g[1 + dr, 1 + dc] = bool(bits.get(name, 0))
    if exact:
        return g
    for diagonal, (first, second) in DIAG.items():
        if not (bits.get(first, 0) and bits.get(second, 0)):
            dr, dc = OFFSETS[diagonal]
            g[1 + dr, 1 + dc] = False
    return g


DISC = ndimage.generate_binary_structure(2, 1)


def disc(r: int) -> np.ndarray:
    ys, xs = np.mgrid[-r:r + 1, -r:r + 1]
    return (xs * xs + ys * ys) <= r * r + 1


# One set of edge-shape parameters, shared by the tile painter and the seam proof.
SHAPE = {"inset": 5, "sigma": 5.6, "wobble": 0.16}


def shape(bits, seed, exact=False):
    inset, sigma, wobble = SHAPE["inset"], SHAPE["sigma"], SHAPE["wobble"]
    """Signed distance field (inside positive), lit factor and mask for the centre cell."""
    g = np.pad(window(bits, exact), 1, mode="edge")   # 5x5 cells
    m = np.kron(g, np.ones((S, S), bool))             # 160x160
    m = ndimage.binary_erosion(m, structure=disc(inset), border_value=1)
    f = ndimage.gaussian_filter(m.astype(float), sigma)
    noise = np.tile(art.pnoise(4, seed), (5, 5)) + 0.5 * np.tile(art.pnoise(8, seed + 1), (5, 5))
    mask = f > 0.5 + wobble * (noise - 0.75) * 2
    din = ndimage.distance_transform_edt(mask) - 0.5
    dout = ndimage.distance_transform_edt(~mask) - 0.5
    d = np.where(mask, din, -dout)
    gy, gx = np.gradient(ndimage.gaussian_filter(mask.astype(float), 1.5))
    mag = np.hypot(gx, gy) + 1e-6
    # Outward normal points away from the painted region; lit when it faces the light.
    lit = (-gx / mag) * LIGHT[0] + (-gy / mag) * LIGHT[1]
    c = slice(2 * S, 3 * S)
    return d[c, c], lit[c, c], mask[c, c]


def hash01(seed, w=S):
    rng = np.random.default_rng(seed)
    return rng.random((w, w))


# ----------------------------------------------------------------------- band styles
def align_edge_frame(frame: np.ndarray, contour: np.ndarray, axis: str, side: str,
                     fixed_line: bool = False, corner: str | None = None, target: int | None = None):
    """Align source pixels; corner arms choose the crossing nearest their own edge."""
    transposed = axis == "horizontal"
    source = frame.transpose(1, 0, 2) if transposed else frame
    distance = contour.T if transposed else contour
    changes = np.abs(np.diff(source.astype(np.int16), axis=1)).mean(axis=2)
    source_edges = changes.argmax(axis=1)
    if fixed_line:
        source_edge = int(changes.mean(axis=0).argmax())
        source_edges[:] = source_edge
    aligned = np.zeros_like(source)
    valid = np.zeros(distance.shape, dtype=bool)
    x_coords = np.arange(source.shape[1])
    crossings_by_row = []
    for row, values in enumerate(distance):
        crossings = np.flatnonzero((values[:-1] >= 0) != (values[1:] >= 0))
        if len(crossings):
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
        if crossing is None and target_edge is None:
            continue
        edge = target_edge if fixed_line else crossing
        if edge is None:
            continue
        source_x = x_coords + source_edges[row] - edge
        inside = (source_x >= 0) & (source_x < source.shape[1])
        aligned[row, inside] = source[row, source_x[inside]]
        valid[row, inside] = True
    if transposed:
        return aligned.transpose(1, 0, 2), valid.T
    return aligned, valid


def align_corner_frame(frame: np.ndarray, contour: np.ndarray, corner: str):
    """Translate an unchanged bend frame to match both contour crossings at its corner."""
    row = 0 if corner[0] == "n" else contour.shape[0] - 1
    column = 0 if corner[1] == "w" else contour.shape[1] - 1
    horizontal_changes = np.abs(np.diff(frame[row].astype(np.int16), axis=0)).mean(axis=1)
    vertical_changes = np.abs(np.diff(frame[:, column].astype(np.int16), axis=0)).mean(axis=1)
    source_x = int(horizontal_changes.argmax())
    source_y = int(vertical_changes.argmax())
    horizontal_crossings = np.flatnonzero(
        (contour[row, :-1] >= 0) != (contour[row, 1:] >= 0))
    vertical_crossings = np.flatnonzero(
        (contour[:-1, column] >= 0) != (contour[1:, column] >= 0))
    if not horizontal_crossings.size or not vertical_crossings.size:
        return np.zeros_like(frame), np.zeros(contour.shape, dtype=bool)
    target_x = int(horizontal_crossings[np.abs(horizontal_crossings - source_x).argmin()])
    target_y = int(vertical_crossings[np.abs(vertical_crossings - source_y).argmin()])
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


def corner_ownership(shape: tuple[int, int], corners: list[str]) -> np.ndarray:
    """Assign each pixel to its nearest selected corner, preventing corner overwrites."""
    h, w = shape
    rows, columns = np.mgrid[:h, :w]
    positions = {"nw": (0, 0), "ne": (0, w - 1),
                 "se": (h - 1, w - 1), "sw": (h - 1, 0)}
    distances = [(rows - positions[corner][0]) ** 2
                 + (columns - positions[corner][1]) ** 2 for corner in corners]
    return np.argmin(np.stack(distances), axis=0)


def join_straight_curbs(out, entries, canon, size, exposed):
    """Join each convex corner's two straight curbs into one L (exact mode only).

    A convex corner is a horizontal and a vertical curb on sides whose neighbour cell is outside
    the painted material. Each curb occupies the band `canon(side)` gives (the rows or columns of
    the single-sided situation's curb), so a corner tile's curbs sit exactly where its straight
    neighbours' do. The horizontal band runs from the vertical band's outer edge towards the
    tile's interior, the vertical band likewise, and the square where they overlap is cut along
    its diagonal so the two curbs meet in a mitre. Every pixel is a supplied-frame pixel.
    """
    horizontals = [(aligned, valid, side) for axis, side, aligned, valid in entries
                   if axis.endswith("horizontal") and side in exposed]
    verticals = [(aligned, valid, side) for axis, side, aligned, valid in entries
                 if axis.endswith("vertical") and side in exposed]
    r, c = np.mgrid[:size, :size]
    for aligned_h, valid_h, side_h in horizontals:
        for aligned_v, valid_v, side_v in verticals:
            rows, columns = canon(side_h)[1], canon(side_v)[1]
            if not len(rows) or not len(columns):
                continue
            r_outer = min(rows) if side_h == "n" else max(rows)
            c_outer = min(columns) if side_v == "w" else max(columns)
            h_cells = np.isin(r, rows) & ((c >= c_outer) if side_v == "w" else (c <= c_outer)) & valid_h
            v_cells = np.isin(c, columns) & ((r >= r_outer) if side_h == "n" else (r <= r_outer)) & valid_v
            horizontal_wins = np.abs(c - c_outer) >= np.abs(r - r_outer)
            take_h = h_cells & (~v_cells | horizontal_wins)
            take_v = v_cells & (~h_cells | ~horizontal_wins)
            out[take_h] = aligned_h[take_h]
            out[take_v] = aligned_v[take_v]


def paint(A, B, d, lit, style, seed, supplied_edge=None, canon=None, exposed=()):
    """Compose supplied straight and bend frames without changing their source pixels."""
    h, w = d.shape
    tex_a, tex_b = art.tiled(A, h, w).astype(float), art.tiled(B, h, w).astype(float)
    out = np.where((d >= 0)[..., None], tex_a, tex_b)
    noise = (art.tiled(art.pnoise(8, seed + 5), h, w) - 0.5) * 1.4
    dn = d + noise
    if supplied_edge is not None:
        corner_entries = [(axis, side) for _, axis, side in supplied_edge
                          if axis.startswith(("arm-", "corner-"))]
        corners = list(dict.fromkeys(side.split(":")[0] for _, side in corner_entries))
        owners = corner_ownership((h, w), corners) if corners else None
        gy, gx = np.gradient(dn)
        straights = []
        for edge_pixels, axis, side in supplied_edge:
            if axis.startswith("arm-"):
                corner, _ = side.split(":")
                anchor_side = corner[1] if axis == "arm-horizontal" else corner[0]
                baseline, baseline_valid = align_edge_frame(
                    edge_pixels, dn, axis.removeprefix("arm-"), anchor_side
                )
                aligned, valid = align_edge_frame(
                    edge_pixels, dn, axis.removeprefix("arm-"), anchor_side, corner=corner
                )
                # Keep shared tile borders on the stable side-selected alignment.
                aligned[[0, -1], :] = baseline[[0, -1], :]
                aligned[:, [0, -1]] = baseline[:, [0, -1]]
                valid[[0, -1], :] = baseline_valid[[0, -1], :]
                valid[:, [0, -1]] = baseline_valid[:, [0, -1]]
                orientation = np.abs(gy) >= np.abs(gx) if axis == "arm-horizontal" else np.abs(gx) > np.abs(gy)
                valid &= (owners == corners.index(corner)) & orientation
            elif axis.startswith("corner-"):
                corner = side
                aligned, valid = align_corner_frame(edge_pixels, dn, corner)
                turn_region = (np.minimum(np.abs(gx), np.abs(gy)) >= 0.2)
                valid &= (owners == corners.index(corner)) & turn_region
            elif axis is None:
                aligned, valid = edge_pixels, np.ones((h, w), dtype=bool)
            else:
                fixed_line = axis.startswith("straight-")
                aligned, valid = align_edge_frame(
                    edge_pixels, dn, axis.removeprefix("straight-"), side, fixed_line,
                    target=canon(side)[0] if canon is not None and fixed_line else None,
                )
            edge_mask = (np.abs(dn) <= 4.5) & valid
            out[edge_mask] = aligned[edge_mask]
            if axis is not None and axis.startswith("straight-"):
                straights.append((axis, side, aligned, valid))
        if canon is not None:
            join_straight_curbs(out, straights, canon, h, exposed)
        return out.astype(np.uint8)
    light = np.where(lit > 0.05, 1.0, 0.94)[..., None]
    for lo, hi, side, mul, add in style:
        sel = (dn >= lo) & (dn < hi)
        if not sel.any():
            continue
        base = tex_a if side == "A" else tex_b
        shaded = np.clip(base * mul * light + np.array(add, float), 0, 255)
        out[sel] = shaded[sel]
    return np.clip(out, 0, 255).astype(np.uint8)


def transition_edges(tid, bits):
    edges = supplied_transition_edges()
    exposed = [side for side in ("n", "e", "s", "w") if not bits.get(side, 0)]
    corner_turns = {"nw": 0, "ne": 3, "se": 2, "sw": 1}
    corner_sides = {"nw": ("n", "w"), "ne": ("n", "e"),
                    "se": ("s", "e"), "sw": ("s", "w")}
    adjacent = len(exposed) == 2 and (("n" in exposed or "s" in exposed)
                                      and ("e" in exposed or "w" in exposed))

    def corner_composition(corner: str, concave: bool):
        sides = corner_sides[corner]
        arms = []
        for side in sides:
            if side in ("n", "s"):
                frame = edges["bank-north"] if side == "n" else np.rot90(edges["bank-north"], 2)
                axis = "arm-horizontal"
            else:
                frame = edges["bank-west"] if side == "w" else np.fliplr(edges["bank-west"])
                axis = "arm-vertical"
            arms.append((frame, axis, f"{corner}:{side}"))
        role = "corner-concave" if concave else "corner-convex"
        bend = np.rot90(edges["bank-bend"], corner_turns[corner])
        return [*arms, (bend, role, corner)]

    if not exposed:
        missing_corners = [name for name in corner_turns if not bits.get(name, 0)
                           and bits.get({"nw": "n", "ne": "n", "se": "s", "sw": "s"}[name], 0)
                           and bits.get({"nw": "w", "ne": "e", "se": "e", "sw": "w"}[name], 0)]
        if not missing_corners:
            return None
        if tid == "water-on-grass":
            return [entry for corner in missing_corners
                    for entry in corner_composition(corner, concave=True)]
        exposed = list(dict.fromkeys(side for corner in missing_corners
                                     for side in corner_sides[corner]))

    if tid == "water-on-grass" and adjacent:
        corner = next(name for name, sides in corner_sides.items() if set(sides) == set(exposed))
        return corner_composition(corner, concave=False)

    result = []
    for side in exposed:
        if tid == "water-on-grass":
            if side in ("n", "s"):
                frame = edges["bank-north"] if side == "n" else np.rot90(edges["bank-north"], 2)
                axis = "horizontal"
            else:
                frame = edges["bank-west"] if side == "w" else np.fliplr(edges["bank-west"])
                axis = "vertical"
        elif tid == "road-on-paving":
            frame = edges["brick-south-curb"] if side == "s" else edges["brick-north-curb"]
            frame = np.rot90(frame, {"n": 0, "e": 3, "s": 2, "w": 1}[side])
            axis = "straight-horizontal" if side in ("n", "s") else "straight-vertical"
        elif tid == "paving-on-grass":
            frame = np.rot90(edges["sidewalk-grass-curb"],
                             {"n": 0, "e": 3, "s": 2, "w": 1}[side])
            axis = "straight-horizontal" if side in ("n", "s") else "straight-vertical"
        else:
            return None
        result.append((frame, axis, side))
    return result






# transition -> (painted material, surrounding material, which side blocks movement)
TRANSITIONS = {
    "dirt-on-grass": ("dirt", "grass", None),
    "water-on-grass": ("water", "grass", "A"),
    "road-on-paving": ("asphalt", "paving", None),
    "paving-on-grass": ("paving", "grass", None),
    "floor-in-cave-wall": ("cave-floor", "cave-wall", "B"),
}
EDGE_SCOPES = {
    "outdoor": ("grass", "dirt", "sand", "stone", "water", "asphalt", "paving"),
    "cave": ("cave-floor", "cave-wall"),
}
MATERIAL_SCOPE = {
    material: scope for scope, materials in EDGE_SCOPES.items() for material in materials
}
EDGE_MATERIALS = {material for inside, outside, _ in TRANSITIONS.values()
                  for material in (inside, outside)}

# Fill variety: the share each variant gets when the matcher picks a fill tile.
WEIGHTS = {"grass": [4, 4, 1, 1], "paving": [4, 1], "water": [3, 1]}

# the material each transition paints (its fill rule uses that material's variants)
A_MATERIAL = {tid: a for tid, (a, _, _) in TRANSITIONS.items()}


# --------------------------------------------------------------------------- decor
MATERIALS = {  # id -> (variant texture names, role, solid)
    "grass": (["grass", "grass-tufts", "white-flowers", "yellow-flowers",
               "grass-seam-1", "grass-seam-2", "grass-seam-3", "grass-seam-4"], "floor", False),
    "dirt": (["dirt", "dirt-seam-1"], "floor", False),
    "sand": (["sand"], "floor", False),
    "stone": (["stone"], "floor", False),
    "water": (["water-fill", "water-ripples", "water-seam-1", "water-seam-2"], "floor", True),
    "asphalt": (["asphalt", "asphalt-seam-1"], "floor", False),
    "paving": (["brick-road", "sidewalk-slab", "paving-seam-1", "paving-seam-2"], "floor", False),
    "wood-floor": (["wood-floor", "wood-floor-2", "wood-floor-3"], "floor", False),
    "tile-floor": (["tile-floor"], "floor", False),
    "cave-floor": (["cave-floor", "cave-floor-seam-1"], "floor", False),
    "cave-wall": (["cave-wall", "cave-wall-seam-1"], "wall", True),
}
SEAM_MATERIALS = ("grass", "paving", "dirt", "water", "asphalt")
# Materials whose edge-compatible variant is only used by the exact (`blob-8-exact`) recipes: the
# reduced cave recipe keeps its original fill (slot 1) so existing cave scenes rebuild unchanged.
EXACT_ONLY_FILL = ("cave-floor", "cave-wall")

# Remaining transitions use an authored depth/shadow treatment where the archive has no edge.
STYLES = {
    "dirt-on-grass": [
        (0.0, 1.6, "A", 0.78, (0, 0, 0)),
        (1.6, 3.2, "A", 0.90, (0, 0, 0)),
        (-1.4, 0.0, "B", 0.66, (0, 6, 0)),
        (-2.9, -1.4, "B", 0.82, (0, 4, 0)),
    ],
    "floor-in-cave-wall": [
        (0.0, 3.0, "A", 0.45, (0, 0, 0)),
        (3.0, 6.0, "A", 0.72, (0, 0, 0)),
        (-2.5, 0.0, "B", 0.55, (0, 0, 0)),
        (-5.0, -2.5, "B", 0.80, (0, 0, 0)),
    ],
}

def coarse_rects(mask: np.ndarray, cell=4):
    """Cover a boolean 32x32 mask with rectangles on a coarse grid (>= half covered counts)."""
    n = S // cell
    grid = mask.reshape(n, cell, n, cell).mean(axis=(1, 3)) >= 0.5
    runs = []
    for r in range(n):
        c = 0
        while c < n:
            if grid[r, c]:
                e = c
                while e + 1 < n and grid[r, e + 1]:
                    e += 1
                runs.append([c, r, e + 1, r + 1])
                c = e + 1
            else:
                c += 1
    merged = []
    for run in runs:  # merge vertically identical runs
        for m in merged:
            if m[0] == run[0] and m[2] == run[2] and m[3] == run[1]:
                m[3] = run[3]
                break
        else:
            merged.append(list(run))
    return [[x0 * cell, y0 * cell, x1 * cell, y1 * cell] for x0, y0, x1, y1 in merged]


def rect_to_points(r):
    x0, y0, x1, y1 = r
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


PENDING_ATLASES: list = []


class Atlas:
    def __init__(self, name):
        self.name = name
        self.tiles = []

    def add(self, tile_id, name, img, role, solid_rects, tags, extra=None):
        self.tiles.append({"id": tile_id, "name": name, "img": img, "role": role, "solid": solid_rects, "tags": tags, **(extra or {})})

    def save(self):
        rows = (len(self.tiles) + COLUMNS - 1) // COLUMNS
        sheet = np.zeros((rows * S, COLUMNS * S, 4), np.uint8)
        records = []
        for i, t in enumerate(self.tiles):
            r, c = divmod(i, COLUMNS)
            sheet[r * S:(r + 1) * S, c * S:(c + 1) * S, :3] = t["img"]
            sheet[r * S:(r + 1) * S, c * S:(c + 1) * S, 3] = 255
            records.append({"id": t["id"], "name": t["name"], "rect": [c * S, r * S, S, S], "role": t["role"],
                            "solid": [rect_to_points(x) for x in t["solid"]], "tags": t["tags"],
                            **{k: v for k, v in t.items() if k not in ("id", "name", "img", "role", "solid", "tags")}})
        PENDING_ATLASES.append((layout.atlas_file(self.name), sheet))   # written by main() once everything validated
        return {"file": layout.project_path(self.name), "size": [COLUMNS * S, rows * S], "tiles": records}


FULL = [[0, 0, S, S]]


EDGE_FRAMES = ["bank-north", "bank-west", "bank-bend", "brick-north-curb", "brick-south-curb",
               "sidewalk-joint", "sidewalk-ends", "water-near-grass",
               "sidewalk-grass-curb", "sidewalk-brick-curb"]


def build_supplied_edges(atlas: Atlas, frames):
    import json as _json
    spec_ = importlib.util.spec_from_file_location("build_materials", HERE / "build-materials.py")
    bm = importlib.util.module_from_spec(spec_)
    spec_.loader.exec_module(bm)
    tiles = {}
    for set_name in ("terrain-samples", "house-ground"):
        tiles.update(bm.supplied_tiles(set_name))
    combined = _json.loads((bt_path("workbench/combined/atlas.json")).read_text())["frames"]
    for frame in frames:
        if frame in tiles:
            img = tiles[frame]
        elif frame in combined:
            rect = combined[frame]["rect"]
            img = np.array(Image.open(ATLAS_COMBINED).convert("RGB"))[rect[1]:rect[1] + 32, rect[0]:rect[0] + 32]
        else:
            continue
        role = "floor" if frame.startswith("bank") or frame == "water-near-grass" else "decorative"
        atlas.add(f"supplied-{frame}", f"Supplied {frame.replace('-', ' ')}", img, role, [], ["supplied-edge", frame])


@lru_cache(maxsize=1)
def supplied_transition_edges():
    spec_ = importlib.util.spec_from_file_location("build_materials", HERE / "build-materials.py")
    bm = importlib.util.module_from_spec(spec_)
    spec_.loader.exec_module(bm)
    tiles = {}
    for set_name in ("terrain-samples", "house-ground"):
        tiles.update(bm.supplied_tiles(set_name))
    return {name: tiles[name] for name in (
        "bank-north", "bank-west", "bank-bend", "brick-north-curb", "brick-south-curb",
        "sidewalk-grass-curb", "sidewalk-brick-curb",
    )}




def bt_path(relative: str):
    return (HERE.parents[1] / relative)


ATLAS_COMBINED = HERE.parents[1] / "Bitmap" / "epic-33-combined-atlas.png"


@lru_cache(maxsize=None)
def material_corner_pixel(mid: str) -> np.ndarray:
    """Choose an exact corner pixel from one material's authored source tile."""
    source = art.texture(MATERIALS[mid][0][0])
    endpoints = (source[0, 0], source[0, -1], source[-1, 0], source[-1, -1])
    return min(endpoints, key=lambda candidate: (
        sum(int(np.abs(candidate.astype(np.int32) - other.astype(np.int32)).sum())
            for other in endpoints),
        tuple(int(channel) for channel in candidate),
    )).copy()


@lru_cache(maxsize=None)
def material_edge_profiles(mid: str) -> tuple[np.ndarray, np.ndarray]:
    """Use one material's first source tile for its canonical edge profiles."""
    source = art.texture(MATERIALS[mid][0][0]).astype(np.uint16)
    horizontal = source[0].copy()
    vertical = source[:, 0].copy()
    corner = material_corner_pixel(mid)
    horizontal[0] = horizontal[-1] = corner
    vertical[0] = vertical[-1] = corner
    return horizontal.astype(np.uint8), vertical.astype(np.uint8)


def corner_material(bits: dict[str, int], corner: str, inside: str, outside: str) -> str:
    """Select the majority material around a corner; ties follow its NW quadrant."""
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


def normalize_material_edges(image: np.ndarray, mid: str) -> np.ndarray:
    """Give a derived variant its source material's shared boundary."""
    result = image.copy()
    horizontal, vertical = material_edge_profiles(mid)
    result[0, :] = horizontal
    result[-1, :] = horizontal
    result[:, 0] = vertical
    result[:, -1] = vertical
    corner = material_corner_pixel(mid)
    result[0, 0] = result[0, -1] = result[-1, 0] = result[-1, -1] = corner
    return result


def normalize_transition_edges(image: np.ndarray, tid: str, bits: dict[str, int]) -> np.ndarray:
    """Paint shared edges from adjacent materials and source-based corner pixels."""
    inside_material, outside_material, _ = TRANSITIONS[tid]
    result = image.copy()
    for side in CARD:
        material = inside_material if bits[side] else outside_material
        horizontal, vertical = material_edge_profiles(material)
        if side == "n":
            result[0, :] = horizontal
        elif side == "s":
            result[-1, :] = horizontal
        elif side == "w":
            result[:, 0] = vertical
        else:
            result[:, -1] = vertical
    for corner in ("nw", "ne", "sw", "se"):
        material = corner_material(bits, corner, inside_material, outside_material)
        y, x = {"nw": (0, 0), "ne": (0, -1), "sw": (-1, 0), "se": (-1, -1)}[corner]
        result[y, x] = material_corner_pixel(material)
    return result




def build_materials(atlas: Atlas, ids, variants=None):
    for mid in ids:
        names, role, solid = MATERIALS[mid]
        selected = range(len(names)) if variants is None or mid not in variants else variants[mid]
        for v in selected:
            img = art.texture(names[v])
            if names[v].startswith(f"{mid}-seam-"):
                img = normalize_material_edges(img, mid)
            atlas.add(f"{mid}-{v + 1}", f"{mid.replace('-', ' ').title()}", img, role, FULL if solid else [], ["material", mid])


def build_transition(atlas: Atlas, tid: str, seed: int):
    a_name, b_name, blocks = TRANSITIONS[tid]
    A, B = art.texture(MATERIALS[a_name][0][0]), art.texture(MATERIALS[b_name][0][0])
    rules = []
    for bits in situations():
        c = code(bits)
        if len(bits) == 8 and all(bits.values()):
            rules.append({"code": c, "bits": bits, "fill": True, "material": a_name})
            continue
        d, lit, mask = shape(bits, seed)
        edge = transition_edges(tid, bits)
        img = normalize_transition_edges(
            paint(A, B, d, lit, STYLES.get(tid, []), seed, edge), tid, bits
        )
        if blocks == "A":
            block = d >= 0
        elif blocks == "B":
            block = d < 0
        else:
            block = np.zeros((S, S), bool)
        rects = FULL if block.all() else coarse_rects(block)
        atlas.add(f"{tid}-{c}", f"{tid} {c}", img, "floor" if blocks != "B" or not block.all() else "wall", rects, ["transition", tid], {"situation": bits})
        rules.append({"code": c, "bits": bits})
    fill_variants = {}
    for material, (names, _, _) in MATERIALS.items():
        seam_ids = [f"{material}-{index}" for index, name in enumerate(names, start=1)
                    if name.startswith((f"{material}-seam-",)) and material not in EXACT_ONLY_FILL]
        fill_variants[material] = seam_ids or [f"{material}-{index}" for index in range(1, len(names) + 1)
                                                if material not in EXACT_ONLY_FILL or index == 1]
    return {"a": A_MATERIAL[tid], "fillVariants": fill_variants, "rules": rules}



# ------------------------------------------------------------------------- exact mode
# `blob-8-exact` keeps all eight neighbour bits, so a tile can depend on the diagonal cells the
# reduced 47-state model omits. Bit order is the tileset spec's: n e s w nw ne se sw.
EXACT_ORDER = ("n", "e", "s", "w", "nw", "ne", "se", "sw")
SEEDS = {"dirt-on-grass": 101, "water-on-grass": 202, "road-on-paving": 303,
         "paving-on-grass": 505, "floor-in-cave-wall": 404}
FILL_MASK = 255


def exact_bits(mask: int) -> dict[str, int]:
    return {name: (mask >> index) & 1 for index, name in enumerate(EXACT_ORDER)}


def exact_mask(bits: dict[str, int]) -> int:
    return sum(int(bits[name]) << index for index, name in enumerate(EXACT_ORDER))


def exact_code(bits: dict[str, int]) -> str:
    """Stable ID for an exact situation: the four cardinals, then the four diagonals."""
    return ("".join(f"{k}{bits[k]}" for k in CARD) + "-"
            + "".join(f"{k}{bits[k]}" for k in ("ne", "se", "sw", "nw")))


@lru_cache(maxsize=None)
def canonical_curb(tid: str, side: str) -> tuple[int, list[int]]:
    """The curb line and band of the situation with only `side` exposed (the straight edge).

    The line is the median crossing of the contour, taken the way the straight-frame aligner takes it;
    the band is the rows (or columns) within 4.5 pixels of the contour in most columns (rows).
    """
    mask = FILL_MASK & ~{"n": 1 | 16 | 32, "e": 2 | 32 | 64, "s": 4 | 64 | 128, "w": 8 | 16 | 128}[side]
    d, _, _ = shape(exact_bits(mask), SEEDS[tid], exact=True)
    dn = d + (art.tiled(art.pnoise(8, SEEDS[tid] + 5), S, S) - 0.5) * 1.4
    lines = dn.T if side in ("n", "s") else dn      # one row of samples per curb position
    crossings = []
    for samples in lines:
        found = np.flatnonzero((samples[:-1] >= 0) != (samples[1:] >= 0))
        if found.size:
            crossings.append(found[0] if side in ("w", "n") else found[-1])
    band = np.flatnonzero(np.median(np.abs(dn), axis=1 if side in ("n", "s") else 0) <= 4.5)
    return int(np.median(crossings)), [int(i) for i in band]


@lru_cache(maxsize=None)
def exact_raw(tid: str, mask: int) -> tuple[np.ndarray, np.ndarray]:
    """Paint one exact situation's tile (unnormalised edges) and its signed distance field."""
    a_name, b_name, _ = TRANSITIONS[tid]
    A, B = art.texture(MATERIALS[a_name][0][0]), art.texture(MATERIALS[b_name][0][0])
    bits = exact_bits(mask)
    d, lit, _ = shape(bits, SEEDS[tid], exact=True)
    img = paint(A, B, d, lit, STYLES.get(tid, []), SEEDS[tid], transition_edges(tid, bits),
                canon=(lambda side: canonical_curb(tid, side)) if tid == "road-on-paving" else None,
                exposed={side for side in CARD if not bits[side]})
    return img, d


def shared_line(tid: str, side: str, bits: dict[str, int]) -> np.ndarray:
    """The pixels both cells share along one tile side, a function of the six cells that touch it.

    Both cells derive the same line: it is the first row (or column) of the lower (or right)
    cell painted with the rows beyond the pair repeated. A neighbour outside the painted
    material keeps the surrounding material's profile, so every surrounding-material variant joins.
    """
    a_name, b_name, _ = TRANSITIONS[tid]
    horizontal = side in ("n", "s")
    if not bits[side]:
        h, v = material_edge_profiles(b_name)
        return (h if horizontal else v).copy()
    if side == "n":
        q = {"n": bits["n"], "nw": bits["nw"], "ne": bits["ne"], "w": bits["w"], "e": bits["e"],
             "s": 1, "sw": bits["w"], "se": bits["e"]}
    elif side == "s":
        q = {"n": 1, "nw": bits["w"], "ne": bits["e"], "w": bits["sw"], "e": bits["se"],
             "s": 1, "sw": bits["sw"], "se": bits["se"]}
    elif side == "w":
        q = {"w": bits["w"], "nw": bits["nw"], "sw": bits["sw"], "n": bits["n"], "s": bits["s"],
             "e": 1, "ne": bits["n"], "se": bits["s"]}
    else:
        q = {"w": 1, "nw": bits["n"], "sw": bits["s"], "n": bits["ne"], "s": bits["se"],
             "e": 1, "ne": bits["ne"], "se": bits["se"]}
    mask = exact_mask(q)
    if mask == FILL_MASK:
        h, v = material_edge_profiles(a_name)
        return (h if horizontal else v).copy()
    img, _ = exact_raw(tid, mask)
    return (img[0, :] if horizontal else img[:, 0]).copy()


def exact_tile(tid: str, mask: int) -> np.ndarray:
    """One exact situation's final tile: painted interior, shared lines and quad-owned corners."""
    a_name, b_name, _ = TRANSITIONS[tid]
    bits = exact_bits(mask)
    img = exact_raw(tid, mask)[0].copy()
    img[0, :] = shared_line(tid, "n", bits)
    img[-1, :] = shared_line(tid, "s", bits)
    img[:, 0] = shared_line(tid, "w", bits)
    img[:, -1] = shared_line(tid, "e", bits)
    quads = {"nw": ("nw", "n", "w"), "ne": ("ne", "n", "e"), "se": ("se", "s", "e"), "sw": ("sw", "s", "w")}
    for corner, cells in quads.items():
        material = a_name if all(bits[c] for c in cells) else b_name
        y, x = {"nw": (0, 0), "ne": (0, -1), "sw": (-1, 0), "se": (-1, -1)}[corner]
        img[y, x] = material_corner_pixel(material)
    return img


def build_exact_transition(atlas: Atlas, tid: str, ledger_rows: list[dict]):
    """Append one tile per distinct exact situation (identical tiles are shared).

    Tile ids come from slots.json (slot_allocation.assign_ids) so a later art correction that
    splits or merges groups of identical tiles keeps the ids and slots already shipped.
    """
    a_name, _, blocks = TRANSITIONS[tid]
    rules, groups, tiles = [], {}, {}
    for mask in range(256):
        bits = exact_bits(mask)
        c = exact_code(bits)
        if mask == FILL_MASK:
            rules.append({"code": c, "bits": bits, "fill": True, "material": a_name})
            continue
        img = exact_tile(tid, mask)
        d = exact_raw(tid, mask)[1]
        block = d >= 0 if blocks == "A" else d < 0 if blocks == "B" else np.zeros((S, S), bool)
        rects = FULL if block.all() else coarse_rects(block)
        wall = bool(blocks == "B" and block.all())
        key = (img.tobytes(), json.dumps(rects), wall)
        groups.setdefault(key, []).append(mask)
        tiles.setdefault(key, (img, rects, bits, wall))
        rules.append({"code": c, "bits": bits, "key": key})
    keys = list(groups)
    ids = slot_allocation.assign_ids([groups[k] for k in keys], ledger_rows,
                                     lambda mask: f"{tid}-exact-{exact_code(exact_bits(mask))}", f"{tid}-exact-")
    id_of = dict(zip(keys, ids))
    for key in keys:
        img, rects, bits, wall = tiles[key]
        atlas.add(id_of[key], f"{tid} exact {id_of[key].removeprefix(tid + '-exact-')}", img,
                  "wall" if wall else "floor", rects, ["transition", tid, "exact"],
                  {"situation": bits, "masks": groups[key]})
    for rule in rules:
        if "key" in rule:
            rule["tile"] = id_of[rule.pop("key")]
    fill_variants = {}
    for material, (names, _, _) in MATERIALS.items():
        seam_ids = [f"{material}-{index}" for index, name in enumerate(names, start=1)
                    if name.startswith((f"{material}-seam-",))]
        fill_variants[material] = seam_ids or [f"{material}-{index}" for index in range(1, len(names) + 1)]
    return {"a": a_name, "exact": True, "fillVariants": fill_variants, "rules": rules}



def main() -> None:
    layout.producer_root()   # refuse an unsafe/no stage before scanning any input
    ledger = slot_allocation.open_ledger(sys.argv)   # before any output changes; every section present
    result = {}

    outdoor = Atlas("terrain-outdoor")
    base_variants = {"grass": range(4), "dirt": range(1), "water": range(2),
                     "asphalt": range(1), "paving": range(2)}
    build_materials(outdoor, ["grass", "dirt", "sand", "stone", "water", "asphalt", "paving"], base_variants)
    build_supplied_edges(outdoor, EDGE_FRAMES[:8])
    terrains = {}
    for tid, seed in (("dirt-on-grass", 101), ("water-on-grass", 202), ("road-on-paving", 303), ("paving-on-grass", 505)):
        terrains[tid] = build_transition(outdoor, tid, seed)
    build_supplied_edges(outdoor, EDGE_FRAMES[8:])
    build_materials(outdoor, ["grass", "paving"], {"grass": range(4, 8), "paving": range(2, 4)})
    build_materials(outdoor, ["dirt", "water", "asphalt"],
                    {"dirt": range(1, 2), "water": range(2, 4), "asphalt": range(1, 2)})
    for tid in ("dirt-on-grass", "water-on-grass", "road-on-paving", "paving-on-grass"):
        terrains[f"{tid}-exact"] = build_exact_transition(outdoor, tid, ledger["outdoor"])
    result["outdoor"] = {**outdoor.save(), "terrains": terrains}

    cave = Atlas("terrain-cave")
    build_materials(cave, ["cave-floor", "cave-wall"], {"cave-floor": range(1), "cave-wall": range(1)})
    cterr = {"floor-in-cave-wall": build_transition(cave, "floor-in-cave-wall", 404)}
    build_materials(cave, ["cave-floor", "cave-wall"], {"cave-floor": range(1, 2), "cave-wall": range(1, 2)})
    cterr["floor-in-cave-wall-exact"] = build_exact_transition(cave, "floor-in-cave-wall", ledger["cave"])
    result["cave"] = {**cave.save(), "terrains": cterr}

    interior = Atlas("terrain-interior")
    build_materials(interior, ["wood-floor"], {"wood-floor": [0]})
    build_materials(interior, ["tile-floor"])
    build_materials(interior, ["wood-floor"], {"wood-floor": [1, 2]})
    result["interior"] = {**interior.save(), "terrains": {}}

    # Every proposed allocation is checked against the ledger before the first atlas is written, so a
    # refusal (a retired id wanted again, say) leaves all outputs untouched even though the library
    # generator would catch it too.
    slot_allocation.preflight(ledger, {name: result[name]["tiles"] for name in slot_allocation.SETS})
    for path, sheet in PENDING_ATLASES:
        layout.assert_safe(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(sheet, "RGBA").save(path, optimize=True)
    metadata = layout.metadata_path("terrain.json")
    metadata.write_text(json.dumps(result, indent=1, sort_keys=True) + "\n")
    layout.write_stage_record("terrain", metadata, [path for path, _sheet in PENDING_ATLASES])
    print({k: (len(v["tiles"]), v["size"]) for k, v in result.items()})


if __name__ == "__main__":
    try:
        main()
    except layout.ProducerRootError as problem:
        raise SystemExit(f"refused: {problem}") from None
