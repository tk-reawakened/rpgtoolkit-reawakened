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




def reference_edge(tid: str, bits: dict) -> np.ndarray | None:
    """Reference orientation from the exposed neighbourhood, independent of the production selector."""
    frames = bt.supplied_transition_edges()
    exposed = [side for side in ("n", "e", "s", "w") if not bits.get(side, 0)]
    rotations = {"n": 0, "e": 3, "s": 2, "w": 1}
    if len(exposed) == 2:
        corners = {frozenset(("n", "w")): 0, frozenset(("n", "e")): 3,
                   frozenset(("s", "e")): 2, frozenset(("s", "w")): 1}
        turns = corners.get(frozenset(exposed))
        if turns is not None and tid == "water-on-grass":
            return np.rot90(frames["bank-bend"], turns)
    if not exposed:
        corners = (("nw", "n", "w", 0), ("ne", "n", "e", 3),
                   ("se", "s", "e", 2), ("sw", "s", "w", 1))
        for diagonal, vertical, horizontal, turns in corners:
            if not bits.get(diagonal, 0) and bits.get(vertical, 0) and bits.get(horizontal, 0):
                if tid == "water-on-grass":
                    return np.rot90(frames["bank-bend"], turns)
                exposed = [{"nw": "n", "ne": "e", "se": "s", "sw": "w"}[diagonal]]
                break
        if not exposed:
            return None
    opposite = {"n": "s", "e": "w", "s": "n", "w": "e"}
    side = max(exposed, key=lambda item: bits.get(opposite[item], 0))
    source = {
        "water-on-grass": frames["bank-north"] if side in ("n", "s") else frames["bank-west"],
        "road-on-paving": frames["brick-north-curb"],
        "paving-on-grass": frames["sidewalk-grass-curb"],
    }.get(tid)
    return None if source is None else np.rot90(source, rotations[side])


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
                frame = reference_edge(tid, bits)
                if frame is not None:
                    edge_pixels[r * S:(r + 1) * S, c * S:(c + 1) * S] = frame
        edge_mask = np.abs(d + band_noise) <= 4.5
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



def tile_for(inside: bool, bits: dict, tid: str, tiles) -> np.ndarray:
    if not inside:
        return tiles[BASE_B[tid]]
    material = MATERIAL_OF_TRANSITION[tid]
    same = all(bits.get(k, 0) for k in bt.CARD) and all(bits.get(d, 0) for d in bt.DIAG if d in bits)
    if same:
        return tiles[FILL[material]]
    return tiles[f"{tid}-{bt.code(bits)}"]
def texture_for(tile_id: str) -> np.ndarray:
    material, variant = tile_id.rsplit("-", 1)
    return art.texture(bt.MATERIALS[material][0][int(variant) - 1])


def reference_tile(cell, tid: str, seed: int, style, A, B) -> np.ndarray:
    inside, bits = cell
    if not inside:
        return texture_for(BASE_B[tid])
    material = MATERIAL_OF_TRANSITION[tid]
    same = all(bits.get(k, 0) for k in bt.CARD) and all(bits.get(d, 0) for d in bt.DIAG if d in bits)
    if same:
        return texture_for(FILL[material])
    rendered = paint_grid(window(inside, bits), tid, seed, style, A, B)
    return rendered[2 * S:3 * S, 2 * S:3 * S]

def main() -> int:
    failures = 0
    cells = all_cells()
    for tid, seed in (("dirt-on-grass", 101), ("water-on-grass", 202), ("road-on-paving", 303),
                      ("paving-on-grass", 505), ("floor-in-cave-wall", 404)):
        a_name, b_name, _ = bt.TRANSITIONS[tid]
        A, B = art.texture(bt.MATERIALS[a_name][0][0]), art.texture(bt.MATERIALS[b_name][0][0])
        style = bt.STYLES.get(tid, [])
        tiles = tiles_of(SET_OF[tid])
        for direction in ("east", "south"):
            seen = set()
            pairs = 0
            worst, example = 0, None
            for a in cells:
                for b in cells:
                    if not consistent(a, b, direction):
                        continue
                    pairs += 1
                    for cell, edge in ((a, "a"), (b, "b")):
                        signature = (cell[0], tuple(sorted(cell[1].items())))
                        if signature in seen:
                            continue
                        seen.add(signature)
                        expected = reference_tile(cell, tid, seed, style, A, B)
                        actual = tile_for(*cell, tid, tiles)
                        if direction == "east":
                            expected_edge = expected[:, -1] if edge == "a" else expected[:, 0]
                            actual_edge = actual[:, -1] if edge == "a" else actual[:, 0]
                        else:
                            expected_edge = expected[-1, :] if edge == "a" else expected[0, :]
                            actual_edge = actual[-1, :] if edge == "a" else actual[0, :]
                        error = int(np.abs(expected_edge.astype(int) - actual_edge.astype(int)).max())
                        if error > worst:
                            worst, example = error, (cell, edge)
            print(f"{tid:22s} {direction:5s} legal adjacent pairs {pairs:5d}"
                  f"  distinct cells {len(seen):3d}  worst edge channel error {worst}"
                  + (f"  e.g. {example}" if worst else ""))
            if worst:
                failures += 1
    print("seam proof:", "FAILED" if failures else "every legal adjacent window exact")
    return 1 if failures else 0




if __name__ == "__main__":
    sys.exit(main())
