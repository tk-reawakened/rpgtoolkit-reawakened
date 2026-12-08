"""Registry and shared helpers for the world-prop drawings."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Callable

from pixelkit import MATERIALS as M, Ramp, Sprite, hexcolor


@dataclass
class PropSpec:
    id: str
    name: str
    category: str
    purpose: str
    size: tuple[int, int]
    draw: Callable[[Sprite], None]
    foot: tuple[int, int] | None  # (half width, depth) of the collision footprint; None = walkable decoration
    under: tuple[int, int] | None = None  # (half width, height above the base) walk-behind region
    kind: str = "prop"
    variant_of: str | None = None
    variant_note: str = ""
    tags: tuple[str, ...] = ()


REGISTRY: list[PropSpec] = []


def prop(id, name, category, purpose, size, foot, under=None, variant_of=None, variant_note="", tags=()):
    def register(fn):
        REGISTRY.append(PropSpec(id, name, category, purpose, size, fn, foot, under, "prop", variant_of, variant_note, tuple(tags)))
        return fn
    return register


def base_row(s: Sprite) -> int:
    """Last row of artwork: leaves room for the outline and a clear atlas margin."""
    return s.height - 3


def wooden_planks(s: Sprite, x0, y0, x1, y1, ramp: Ramp, horizontal=True, seams=1):
    s.rect(x0, y0, x1, y1, ramp.base)
    if horizontal:
        s.hline(x0, x1, y0, ramp.light)
        for y in range(y0 + 4, y1, 4):
            s.hline(x0, x1, y, ramp.dark)
        s.hline(x0, x1, y1, ramp.dark)
    else:
        s.vline(x0, y0, y1, ramp.light)
        for x in range(x0 + 4, x1, 4):
            s.vline(x, y0, y1, ramp.dark)
        s.vline(x1, y0, y1, ramp.dark)


def crate_block(s: Sprite, x0, y0, x1, y1, depth=4, ramp: Ramp = M["wood"], brace: Ramp = M["wood_dark"]):
    s.box(x0, y0, x1, y1, depth, M["wood_pale"], ramp)
    fy0 = y0 + depth
    s.rect(x0 + 1, fy0 + 1, x1 - 1, fy0 + 2, brace.base)
    s.rect(x0 + 1, y1 - 2, x1 - 1, y1 - 1, brace.base)
    s.rect(x0 + 1, fy0 + 1, x0 + 2, y1 - 1, brace.base)
    s.rect(x1 - 2, fy0 + 1, x1 - 1, y1 - 1, brace.base)
    s.line([(x0 + 2, fy0 + 3), (x1 - 2, y1 - 3)], brace.dark)
    s.line([(x0 + 2, y1 - 3), (x1 - 2, fy0 + 3)], brace.dark)


def flame(s: Sprite, cx, base_y, height, width, big=True):
    """A three-tone flame tongue rising from (cx, base_y)."""
    outer = [(cx - width, base_y), (cx - width + 1, base_y - height * 0.45), (cx - 1, base_y - height * 0.7),
             (cx, base_y - height), (cx + 1, base_y - height * 0.6), (cx + width - 1, base_y - height * 0.5),
             (cx + width, base_y)]
    s.poly(outer, M["ember"].base)
    inner = [(cx - width + 2, base_y), (cx - 1, base_y - height * 0.6), (cx + width - 2, base_y)]
    s.poly(inner, hexcolor("#f7c548"))
    core = [(cx - 1, base_y), (cx, base_y - height * 0.32), (cx + 1, base_y)]
    s.poly(core, hexcolor("#fff3b0"))
