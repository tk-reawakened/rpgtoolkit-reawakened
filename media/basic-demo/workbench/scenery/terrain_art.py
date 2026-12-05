"""The 32x32 surface textures the terrain is painted from, and the tileable noise used for
the irregular edge bands.

The textures live in `materials/` and are produced by build-materials.py: supplied archive
tiles wherever the material already exists, and generated additions (recorded with their
service and terms) only for materials with no supplied design.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
from PIL import Image

S = 32
HERE = Path(__file__).resolve().parent


def texture(name: str) -> np.ndarray:
    return np.array(Image.open(HERE / "materials" / f"{name}.png").convert("RGB"))


def _smooth(t):
    return t * t * (3 - 2 * t)


def pnoise(grid: int, seed: int) -> np.ndarray:
    """Tileable value noise on a grid x grid lattice, 32x32, range 0..1."""
    rng = np.random.default_rng(seed)
    lat = rng.random((grid, grid))
    u = np.arange(S) * grid / S
    i = np.floor(u).astype(int)
    f = _smooth(u - i)
    i1 = (i + 1) % grid
    top = lat[np.ix_(i, i)] * (1 - f)[None, :] + lat[np.ix_(i, i1)] * f[None, :]
    bot = lat[np.ix_(i1, i)] * (1 - f)[None, :] + lat[np.ix_(i1, i1)] * f[None, :]
    return top * (1 - f)[:, None] + bot * f[:, None]


def tiled(arr: np.ndarray, height: int, width: int) -> np.ndarray:
    """Repeat a 32x32 texture (or a tile-shaped field) to an arbitrary size."""
    reps = (height // S + 1, width // S + 1) + ((1,) if arr.ndim == 3 else ())
    return np.tile(arr, reps)[:height, :width]
