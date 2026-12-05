"""Render the scenery terrain atlases: material tiles, 47-tile transition sets, interior walls.

Requires Python 3.10+, Pillow, NumPy and SciPy. Run from this folder:

    python build-terrain.py

Writes Bitmap/scenery/terrain-{outdoor,cave,interior}-atlas.png and terrain.json (tile
rectangles, collision outlines and terrain rules) for build-library.py.

How the seams are guaranteed. A transition tile is drawn from a 5x5-cell window of 'same'
bits around the tile (the eight neighbours, with the window edge replicated). The painted
region is that window eroded, blurred and thresholded with tile-periodic noise; every band
(shadow, lip, bank, curb) is a function of the signed distance to its edge. All of that is
local (under 16 px), so two neighbouring tiles compute identical pixels along their shared
edge. Where a tile shows the surrounding material it uses that material's base texture,
which every variant shares, so any variant may sit beside it.
"""
from __future__ import annotations

import importlib.util
import json
import zlib
from itertools import product
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

import terrain_art as art
from terrain_art import S

import layout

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


def window(bits) -> np.ndarray:
    g = np.ones((3, 3), bool)
    for name, (dr, dc) in OFFSETS.items():
        g[1 + dr, 1 + dc] = bool(bits.get(name, 0))
    return g


DISC = ndimage.generate_binary_structure(2, 1)


def disc(r: int) -> np.ndarray:
    ys, xs = np.mgrid[-r:r + 1, -r:r + 1]
    return (xs * xs + ys * ys) <= r * r + 1


# One set of edge-shape parameters, shared by the tile painter and the seam proof.
SHAPE = {"inset": 5, "sigma": 5.6, "wobble": 0.16}


def shape(bits, seed):
    inset, sigma, wobble = SHAPE["inset"], SHAPE["sigma"], SHAPE["wobble"]
    """Signed distance field (inside positive), lit factor and mask for the centre cell."""
    g = np.pad(window(bits), 1, mode="edge")          # 5x5 cells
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
def paint(A, B, d, lit, style, seed):
    """Base the cell on its material textures and shade the edge bands in place."""
    h, w = d.shape
    tex_a, tex_b = art.tiled(A, h, w).astype(float), art.tiled(B, h, w).astype(float)
    out = np.where((d >= 0)[..., None], tex_a, tex_b)
    dn = d + (art.tiled(art.pnoise(8, seed + 5), h, w) - 0.5) * 1.4   # irregular band edges
    light = np.where(lit > 0.05, 1.0, 0.94)[..., None]                # a touch darker away from the light
    for lo, hi, side, mul, add in style:
        sel = (dn >= lo) & (dn < hi)
        if not sel.any():
            continue
        base = tex_a if side == "A" else tex_b
        shaded = np.clip(base * mul * light + np.array(add, float), 0, 255)
        out[sel] = shaded[sel]
    return np.clip(out, 0, 255).astype(np.uint8)


# transition -> (painted material, surrounding material, which side blocks movement)
TRANSITIONS = {
    "dirt-on-grass": ("dirt", "grass", None),
    "water-on-grass": ("water", "grass", "A"),
    "road-on-paving": ("asphalt", "paving", None),
    "paving-on-grass": ("paving", "grass", None),
    "floor-in-cave-wall": ("cave-floor", "cave-wall", "B"),
}

# Fill variety: the share each variant gets when the matcher picks a fill tile.
WEIGHTS = {"grass": [4, 4, 1, 1], "paving": [4, 1], "water": [3, 1]}

# the material each transition paints (its fill rule uses that material's variants)
A_MATERIAL = {tid: a for tid, (a, _, _) in TRANSITIONS.items()}


# --------------------------------------------------------------------------- decor
MATERIALS = {  # id -> (variant texture names, role, solid)
    "grass": (["grass", "grass-tufts", "white-flowers", "yellow-flowers"], "floor", False),
    "dirt": (["dirt"], "floor", False),
    "sand": (["sand"], "floor", False),
    "stone": (["stone"], "floor", False),
    "water": (["water-fill", "water-ripples"], "floor", True),
    "asphalt": (["asphalt"], "floor", False),
    "paving": (["brick-road", "sidewalk-slab"], "floor", False),
    "wood-floor": (["wood-floor"], "floor", False),
    "tile-floor": (["tile-floor"], "floor", False),
    "cave-floor": (["cave-floor"], "floor", False),
    "cave-wall": (["cave-wall"], "wall", True),
}

# A band is (lo, hi, side, multiply, add): pixels whose signed distance falls in the band
# keep their material texture, scaled by `multiply` and lightened by `add`. d < 0 is the
# surrounding material, d > 0 the painted one. Nothing is a flat colour, so the supplied
# detail survives the edge.
STYLES = {
    "dirt-on-grass": [
        (0.0, 1.6, "A", 0.78, (0, 0, 0)),
        (1.6, 3.2, "A", 0.90, (0, 0, 0)),
        (-1.4, 0.0, "B", 0.66, (0, 6, 0)),
        (-2.9, -1.4, "B", 0.82, (0, 4, 0)),
    ],
    "water-on-grass": [
        (0.0, 2.2, "A", 1.35, (44, 62, 62)),
        (2.2, 5.5, "A", 0.82, (0, 8, 12)),
        (-2.2, 0.0, "B", 0.55, (34, 22, 10)),
        (-4.5, -2.2, "B", 0.78, (6, 4, 0)),
    ],
    "road-on-paving": [
        (0.0, 2.0, "A", 0.70, (0, 0, 8)),
        (-1.0, 0.0, "B", 1.08, (6, 6, 6)),
        (-4.0, -1.0, "B", 0.88, (0, 0, 0)),
        (-5.0, -4.0, "B", 0.70, (0, 0, 0)),
    ],
    "paving-on-grass": [
        (0.0, 1.5, "A", 0.72, (0, 0, 0)),
        (-1.2, 0.0, "B", 1.10, (8, 8, 8)),
        (-3.2, -1.2, "B", 0.66, (4, 8, 0)),
        (-4.6, -3.2, "B", 0.82, (0, 0, 0)),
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
        path = layout.atlas_file(self.name)
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(sheet, "RGBA").save(path, optimize=True)
        return {"file": layout.project_path(self.name), "size": [COLUMNS * S, rows * S], "tiles": records}


FULL = [[0, 0, S, S]]


# Supplied shoreline and kerb tiles from the archive's terrain-samples atlas, used unchanged
# so a creator can place the established edge treatment by hand instead of a tinted band.
EDGE_FRAMES = ["bank-north", "bank-west", "bank-bend", "brick-north-curb", "brick-south-curb",
               "sidewalk-joint", "sidewalk-ends", "water-near-grass"]


def build_supplied_edges(atlas: Atlas):
    import json as _json
    spec_ = importlib.util.spec_from_file_location("build_materials", HERE / "build-materials.py")
    bm = importlib.util.module_from_spec(spec_)
    spec_.loader.exec_module(bm)
    tiles = bm.supplied_tiles("terrain-samples")
    combined = _json.loads((bt_path("workbench/combined/atlas.json")).read_text())["frames"]
    for frame in EDGE_FRAMES:
        if frame in tiles:
            img = tiles[frame]
        elif frame in combined:
            rect = combined[frame]["rect"]
            img = np.array(Image.open(ATLAS_COMBINED).convert("RGB"))[rect[1]:rect[1] + 32, rect[0]:rect[0] + 32]
        else:
            continue
        role = "floor" if frame.startswith("bank") or frame == "water-near-grass" else "decorative"
        atlas.add(f"supplied-{frame}", f"Supplied {frame.replace('-', ' ')}", img, role, [], ["supplied-edge", frame])


def bt_path(relative: str):
    return (HERE.parents[1] / relative)


ATLAS_COMBINED = HERE.parents[1] / "Bitmap" / "epic-33-combined-atlas.png"


def build_materials(atlas: Atlas, ids):
    for mid in ids:
        names, role, solid = MATERIALS[mid]
        for v, name in enumerate(names):
            img = art.texture(name)
            atlas.add(f"{mid}-{v + 1}", f"{mid.replace('-', ' ').title()}", img, role, FULL if solid else [], ["material", mid])


def build_transition(atlas: Atlas, tid: str, seed: int):
    a_name, b_name, blocks = TRANSITIONS[tid]
    A, B = art.texture(MATERIALS[a_name][0][0]), art.texture(MATERIALS[b_name][0][0])
    rules = []
    for bits in situations():
        c = code(bits)
        if all(bits.values()) and len(bits) == 8:
            rules.append({"code": c, "bits": bits, "fill": True})   # the fill rule picks among the material's variants
            continue
        d, lit, mask = shape(bits, seed)
        img = paint(A, B, d, lit, STYLES[tid], seed)
        if blocks == "A":
            block = d >= 0
        elif blocks == "B":
            block = d < 0
        else:
            block = np.zeros((S, S), bool)
        rects = FULL if block.all() else coarse_rects(block)
        atlas.add(f"{tid}-{c}", f"{tid} {c}", img, "floor" if blocks != "B" or not block.all() else "wall", rects, ["transition", tid], {"situation": bits})
        rules.append({"code": c, "bits": bits})
    return {"a": A_MATERIAL[tid], "rules": rules}


def main() -> None:
    result = {}

    outdoor = Atlas("terrain-outdoor")
    build_materials(outdoor, ["grass", "dirt", "sand", "stone", "water", "asphalt", "paving"])
    build_supplied_edges(outdoor)
    terrains = {}
    for tid, seed in (("dirt-on-grass", 101), ("water-on-grass", 202), ("road-on-paving", 303), ("paving-on-grass", 505)):
        terrains[tid] = build_transition(outdoor, tid, seed)
    result["outdoor"] = {**outdoor.save(), "terrains": terrains}

    cave = Atlas("terrain-cave")
    build_materials(cave, ["cave-floor", "cave-wall"])
    cterr = {"floor-in-cave-wall": build_transition(cave, "floor-in-cave-wall", 404)}
    result["cave"] = {**cave.save(), "terrains": cterr}

    interior = Atlas("terrain-interior")
    build_materials(interior, ["wood-floor", "tile-floor"])
    result["interior"] = {**interior.save(), "terrains": {}}

    (HERE / "terrain.json").write_text(json.dumps(result, indent=1, sort_keys=True) + "\n")
    print({k: (len(v["tiles"]), v["size"]) for k, v in result.items()})


if __name__ == "__main__":
    main()
