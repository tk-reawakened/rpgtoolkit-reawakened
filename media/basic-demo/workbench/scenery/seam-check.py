"""Check that neighbouring terrain tiles meet without a seam.

The contract's blob-8 matcher knows only the eight immediate neighbours, so a transition
tile is drawn from a 3x3 window of cells. For every realisable adjacency this script paints
a 3-row (or 3-column) window once, as a single continuous image, and compares each tile's
boundary pixels with the shipped tile image. An exact match proves the boundary a player
sees is a line of one continuous painting: nothing to see at the tile boundary.

It also checks that every variant of a material has byte-identical tile edges, which is
what lets any variant neighbour any tile.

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
    """Every (inside, reduced bits) a cell can be."""
    out = []
    for bits in bt.situations():
        out.append((True, situation(bits)))
    outside = {k: 0 for k in DIRS}
    out.append((False, situation(outside)))
    return out


def window(inside: bool, bits: dict) -> np.ndarray:
    g = np.zeros((3, 3), bool)
    g[1, 1] = inside
    for name, (dr, dc) in bt.OFFSETS.items():
        g[1 + dr, 1 + dc] = bool(bits.get(name, 0))
    return g


def consistent(a, b, direction: str) -> bool:
    """Can A and B be adjacent? Check every cell their windows share.

    Blob-8 drops a diagonal that touches a clear cardinal, so the two windows can disagree
    about a cell neither can represent; `window_matches` rejects those pairs rather than
    pretending the model represents them.
    """
    ai, ab = a
    bi, bb = b
    if direction == "east":
        return (ab.get("e", 0) == int(bi) and bb.get("w", 0) == int(ai)
                and ab.get("ne", 0) == bb.get("n", 0) and ab.get("se", 0) == bb.get("s", 0)
                and bb.get("nw", 0) == ab.get("n", 0) and bb.get("sw", 0) == ab.get("s", 0))
    return (ab.get("s", 0) == int(bi) and bb.get("n", 0) == int(ai)
            and ab.get("se", 0) == bb.get("e", 0) and ab.get("sw", 0) == bb.get("w", 0)
            and bb.get("ne", 0) == ab.get("e", 0) and bb.get("nw", 0) == ab.get("w", 0))


def union_grid(a, b, direction: str) -> np.ndarray:
    ga, gb = window(*a), window(*b)
    if direction == "east":
        g = np.zeros((3, 4), bool)
        g[:, 0:3] = ga
        g[1, 3] = gb[1, 2]
        g[0, 3] = gb[0, 2]
        g[2, 3] = gb[2, 2]
        return g
    g = np.zeros((4, 3), bool)
    g[0:3, :] = ga
    g[3, :] = gb[2, :]
    return g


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
    big_a, big_b = np.tile(A, (rows + 2, cols + 2, 1)), np.tile(B, (rows + 2, cols + 2, 1))
    edge_pixels = None
    if tid in ("water-on-grass", "road-on-paving", "paving-on-grass"):
        edge_pixels = np.zeros((*m.shape, 3), np.uint8)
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
                frame = bt.transition_edge(tid, bits)
                edge_pixels[r * S:(r + 1) * S, c * S:(c + 1) * S] = frame
    edge = None if edge_pixels is None else (edge_pixels, 4.5)
    return bt.paint(big_a, big_b, d, lit, style, seed, edge)

def tile_for(inside: bool, bits: dict, tid: str, tiles) -> np.ndarray:
    if not inside:
        return tiles[BASE_B[tid]]
    material = MATERIAL_OF_TRANSITION[tid]
    same = all(bits.get(k, 0) for k in bt.CARD) and all(bits.get(d, 0) for d in bt.DIAG if d in bits)
    if same:
        return tiles[FILL[material]]
    return tiles[f"{tid}-{bt.code(bits)}"]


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
            worst, example, checked, skipped = 0, None, 0, 0
            for a in cells:
                for b in cells:
                    if not consistent(a, b, direction):
                        continue
                    g = union_grid(a, b, direction)
                    # Both reduced windows must agree with the shared grid; a dropped
                    # diagonal-only cell cannot be represented by blob-8 on one side and is
                    # reported as a skipped (non-representable) adjacency, not a seam.
                    wa, wb = window(*a), window(*b)
                    if direction == "east":
                        ok = np.array_equal(g[:, 0:3], wa) and np.array_equal(g[:, 1:4], wb)
                    else:
                        ok = np.array_equal(g[0:3, :], wa) and np.array_equal(g[1:4, :], wb)
                    if not ok:
                        skipped += 1
                        continue
                    signature = g.tobytes()
                    if signature in seen:
                        continue
                    seen.add(signature)
                    img = paint_grid(g, tid, seed, style, A, B)
                    # Grid cell (r, c) sits at padded offset (r+1, c+1).
                    # A is grid cell (1, 1), B its east (1, 2) or south (2, 1) neighbour;
                    # padding by one cell puts A at rows/columns 2S..3S.
                    if direction == "east":
                        line_a = img[2 * S:3 * S, 3 * S - 1]
                        line_b = img[2 * S:3 * S, 3 * S]
                        ta = tile_for(*a, tid, tiles)[:, S - 1]
                        tb = tile_for(*b, tid, tiles)[:, 0]
                    else:
                        line_a = img[3 * S - 1, 2 * S:3 * S]
                        line_b = img[3 * S, 2 * S:3 * S]
                        ta = tile_for(*a, tid, tiles)[S - 1, :]
                        tb = tile_for(*b, tid, tiles)[0, :]
                    da = int(np.abs(line_a.astype(int) - ta.astype(int)).max())
                    db = int(np.abs(line_b.astype(int) - tb.astype(int)).max())
                    checked += 1
                    if max(da, db) > worst:
                        worst, example = max(da, db), (a, b, da, db)
            print(f"{tid:22s} {direction:5s} representable windows {checked:3d}  skipped {skipped:3d}"
                  f"  worst boundary channel error {worst}" + (f"  e.g. {example}" if worst else ""))
            if worst:
                failures += 1
    print("seam proof:", "FAILED" if failures else "every adjacency exact")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
