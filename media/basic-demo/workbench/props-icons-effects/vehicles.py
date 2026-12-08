"""Five original parked vehicles in four directions plus colour variants.

These replace the archived `epic-33-vehicles` art in the release: the archived
sheets have no recorded generating tool or terms, so they cannot be dedicated
under CC0 by us. The designs, names, view set and variant colours are kept, and
the archived files stay untouched in `media/basic-demo`.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from pixelkit import MATERIALS as M, Ramp, Sprite, hexcolor

FACINGS = ("south", "north", "west", "east")


@dataclass
class VehicleDesign:
    id: str
    name: str
    purpose: str
    size: tuple[int, int]
    base: str
    foot: tuple[int, int]  # footprint half-width and depth for the south/north view
    side_foot: tuple[int, int]
    variants: list[tuple[str, str, str]]  # (id, name, colour)
    draw: Callable[[Sprite, Ramp, str], None]
    tags: tuple[str, ...] = ()


DESIGNS: list[VehicleDesign] = []


def design(**kw):
    def register(fn):
        DESIGNS.append(VehicleDesign(draw=fn, **kw))
        return fn
    return register


GLASS = hexcolor("#a9dceb")
GLASS_HI = hexcolor("#e4f7fb")
GLASS_DARK = hexcolor("#5c93aa")
TYRE = hexcolor("#2a2631")
RIM = hexcolor("#b9c2cf")
HEAD = hexcolor("#fff3b0")
TAIL = hexcolor("#e0405a")


def wheel(s: Sprite, cx, cy, r):
    s.ellipse(cx - r, cy - r, cx + r, cy + r, TYRE)
    s.ellipse(cx - r + 2, cy - r + 2, cx + r - 2, cy + r - 2, RIM)
    s.ellipse(cx - r + 4, cy - r + 4, cx + r - 4, cy + r - 4, hexcolor("#6b7585"))
    s.px(cx, cy, hexcolor("#e8edf5"))
    s.px(cx - 1, cy - 1, hexcolor("#ffffff"))


def tyre_front(s: Sprite, x0, x1, y0, y1):
    s.rect(x0, y0, x1, y1, TYRE)
    s.hline(x0, x1, y0, hexcolor("#4a4655"))


def mirror_to_east(s: Sprite):
    return s.mirrored().image


# ---- hatchback ------------------------------------------------------------
@design(id="mums-hatchback", name="Mum's round hatchback", purpose="Small round, bubbly hatchback; the family car for suburbs and streets.",
        size=(96, 96), base="#38a69f", foot=(26, 12), side_foot=(36, 8),
        variants=[("plum-hatchback", "Plum hatchback", "#9a4aa8"), ("terracotta-hatchback", "Terracotta hatchback", "#cf6a4a")],
        tags=("theme",))
def hatchback(s: Sprite, c: Ramp, facing: str):
    g = 92
    if facing in ("west", "east"):
        s.ellipse(8, g - 36, 88, g - 5, c.dark)
        s.rect(10, g - 22, 86, g - 8, c.base)
        s.ellipse(8, g - 38, 70, g - 10, c.base)
        s.ellipse(24, g - 56, 80, g - 20, c.base)
        s.ellipse(26, g - 54, 62, g - 30, c.light)
        s.ellipse(30, g - 52, 44, g - 44, c.hi)
        s.poly([(30, g - 40), (34, g - 51), (60, g - 53), (72, g - 40)], GLASS)
        s.poly([(34, g - 51), (44, g - 52), (40, g - 40), (30, g - 40)], GLASS_HI)
        s.vline(51, g - 52, g - 40, c.dark), s.vline(52, g - 52, g - 40, c.deep)
        s.rect(10, g - 20, 86, g - 18, c.dark)
        s.rect(10, g - 12, 86, g - 8, c.deep)
        s.hline(14, 82, g - 24, c.hi)
        s.ellipse(8, g - 28, 16, g - 20, HEAD)
        s.px(10, g - 26, hexcolor("#ffffff"))
        s.rect(81, g - 28, 86, g - 21, TAIL)
        s.rect(40, g - 38, 41, g - 28, c.dark)
        s.rect(37, g - 31, 40, g - 30, c.hi)
        s.rect(60, g - 38, 61, g - 28, c.dark)
        s.rect(57, g - 31, 60, g - 30, c.hi)
        for cx in (26, 68):
            s.ellipse(cx - 11, g - 28, cx + 11, g - 6, TYRE) if False else None
            wheel(s, cx, g - 9, 9)
        s.hline(10, 86, g - 5, c.deep)
        s.hline(14, 82, g, (0, 0, 0, 0))
    else:
        back = facing == "north"
        s.ellipse(20, g - 56, 76, g - 26, c.base)
        s.ellipse(24, g - 54, 54, g - 34, c.light)
        s.ellipse(28, g - 52, 42, g - 44, c.hi)
        s.block(18, g - 38, 77, g - 10, c)
        s.rect(18, g - 38, 77, g - 36, c.light)
        s.poly([(26, g - 52), (32, g - 54), (64, g - 54), (70, g - 52), (73, g - 38), (23, g - 38)], GLASS)
        s.poly([(26, g - 52), (36, g - 54), (30, g - 38), (23, g - 38)], GLASS_HI)
        s.rect(23, g - 38, 73, g - 37, c.dark)
        if back:
            s.rect(21, g - 34, 29, g - 28, TAIL), s.rect(66, g - 34, 74, g - 28, TAIL)
            s.rect(40, g - 24, 56, g - 19, hexcolor("#f4f0e0")), s.hline(42, 54, g - 22, M["black"].base)
            s.hline(28, 68, g - 36, c.hi) if False else None
        else:
            s.ellipse(21, g - 34, 31, g - 26, HEAD), s.ellipse(64, g - 34, 74, g - 26, HEAD)
            s.rect(38, g - 26, 58, g - 20, hexcolor("#2d3340"))
            for x in range(40, 58, 3):
                s.vline(x, g - 25, g - 21, hexcolor("#5c6577"))
            s.rect(44, g - 36, 52, g - 34, hexcolor("#e8edf5"))
        s.rect(18, g - 16, 77, g - 12, c.dark)
        s.rect(20, g - 12, 75, g - 9, M["iron"].base)
        tyre_front(s, 20, 30, g - 10, g - 1), tyre_front(s, 65, 75, g - 10, g - 1)
        s.rect(22, g - 12, 28, g - 9, c.deep), s.rect(67, g - 12, 73, g - 9, c.deep)
    s.outline()


# ---- touring SUV ------------------------------------------------------------
@design(id="touring-suv", name="Touring SUV", purpose="Roof-racked touring SUV for roads, camps and the countryside.",
        size=(96, 96), base="#2f9aa5", foot=(26, 12), side_foot=(38, 9),
        variants=[("forest-touring-suv", "Forest touring SUV", "#3f8a4f"), ("navy-touring-suv", "Navy touring SUV", "#2f4a8a")])
def suv(s: Sprite, c: Ramp, facing: str):
    g = 92
    if facing in ("west", "east"):
        s.block(6, g - 34, 90, g - 8, c)
        s.poly([(8, g - 34), (26, g - 36), (34, g - 56), (80, g - 56), (88, g - 38), (88, g - 34)], c.base)
        s.poly([(34, g - 56), (80, g - 56), (86, g - 38), (28, g - 38)], c.light)
        s.poly([(36, g - 52), (50, g - 53), (49, g - 40), (31, g - 40)], GLASS)
        s.poly([(53, g - 53), (79, g - 52), (83, g - 40), (52, g - 40)], GLASS)
        s.poly([(36, g - 52), (42, g - 53), (36, g - 40), (31, g - 40)], GLASS_HI)
        s.rect(50, g - 54, 52, g - 38, c.dark)
        s.rect(34, g - 60, 82, g - 58, M["iron"].base)
        s.hline(34, 82, g - 61, M["steel"].hi)
        for x in (40, 58, 76):
            s.vline(x, g - 58, g - 55, M["iron"].base)
        s.rect(6, g - 24, 13, g - 18, HEAD)
        s.rect(86, g - 26, 90, g - 19, TAIL)
        s.rect(6, g - 15, 90, g - 8, c.dark)
        s.rect(6, g - 11, 90, g - 8, M["iron"].base)
        s.rect(40, g - 38, 41, g - 18, c.dark), s.rect(66, g - 38, 67, g - 18, c.dark)
        s.rect(36, g - 29, 39, g - 28, c.hi), s.rect(62, g - 29, 65, g - 28, c.hi)
        s.hline(8, 88, g - 34, c.hi)
        for cx in (24, 72):
            wheel(s, cx, g - 10, 10)
    else:
        back = facing == "north"
        s.block(18, g - 36, 78, g - 10, c)
        s.block(23, g - 56, 73, g - 36, c)
        s.rect(26, g - 54, 70, g - 38, GLASS)
        s.poly([(26, g - 54), (38, g - 54), (30, g - 38), (26, g - 38)], GLASS_HI)
        s.rect(24, g - 60, 72, g - 58, M["iron"].base)
        s.hline(24, 72, g - 61, M["steel"].hi)
        for x in (28, 47, 68):
            s.vline(x, g - 58, g - 56, M["iron"].base)
        if back:
            s.rect(21, g - 34, 29, g - 24, TAIL), s.rect(67, g - 34, 75, g - 24, TAIL)
            s.rect(38, g - 24, 58, g - 18, hexcolor("#f4f0e0")), s.hline(40, 56, g - 21, M["black"].base)
            s.rect(40, g - 32, 56, g - 30, c.dark)
        else:
            s.rect(21, g - 33, 31, g - 25, HEAD), s.rect(65, g - 33, 75, g - 25, HEAD)
            s.rect(36, g - 30, 60, g - 20, hexcolor("#2d3340"))
            for x in range(38, 60, 3):
                s.vline(x, g - 29, g - 21, hexcolor("#5c6577"))
        s.rect(18, g - 16, 78, g - 11, c.dark)
        s.rect(20, g - 12, 76, g - 9, M["iron"].base)
        tyre_front(s, 20, 31, g - 10, g - 1), tyre_front(s, 65, 76, g - 10, g - 1)
    s.outline()


# ---- school shuttle ---------------------------------------------------------
@design(id="school-shuttle", name="School shuttle", purpose="Yellow school shuttle bus for towns, schools and field trips.",
        size=(128, 96), base="#f0c63e", foot=(26, 12), side_foot=(54, 10),
        variants=[("blue-town-shuttle", "Blue town shuttle", "#3f7fcf")], tags=("theme",))
def shuttle(s: Sprite, c: Ramp, facing: str):
    g = 92
    stripe = M["black"]
    if facing in ("west", "east"):
        s.block(6, g - 56, 122, g - 10, c)
        s.rect(6, g - 56, 122, g - 52, c.light)
        s.hline(6, 122, g - 56, c.hi)
        s.rect(10, g - 50, 62, g - 36, GLASS)
        s.rect(66, g - 50, 118, g - 36, GLASS)
        for x in (24, 38, 52, 80, 94, 108):
            s.vline(x, g - 50, g - 36, c.dark)
        for x0 in (10, 66):
            s.poly([(x0, g - 50), (x0 + 12, g - 50), (x0 + 5, g - 36), (x0, g - 36)], GLASS_HI)
        s.rect(7, g - 50, 9, g - 28, GLASS_DARK) if False else None
        s.rect(62, g - 50, 65, g - 10, c.dark)
        s.rect(6, g - 30, 122, g - 28, stripe.base)
        s.rect(6, g - 24, 122, g - 23, stripe.base)
        s.rect(6, g - 14, 122, g - 10, c.dark)
        s.rect(6, g - 12, 122, g - 10, M["iron"].base)
        s.rect(6, g - 36, 14, g - 31, HEAD) if False else None
        s.rect(6, g - 40, 9, g - 30, HEAD)
        s.rect(119, g - 40, 122, g - 30, TAIL)
        s.rect(33, g - 58, 41, g - 56, M["white"].base) if False else None
        for cx in (26, 98):
            wheel(s, cx, g - 10, 11)
    else:
        back = facing == "north"
        s.block(33, g - 60, 95, g - 10, c)
        s.rect(33, g - 60, 95, g - 56, c.light)
        s.hline(33, 95, g - 60, c.hi)
        s.rect(36, g - 54, 92, g - 36, GLASS)
        s.poly([(36, g - 54), (50, g - 54), (42, g - 36), (36, g - 36)], GLASS_HI)
        s.vline(63, g - 54, g - 36, c.dark), s.vline(64, g - 54, g - 36, c.deep)
        s.rect(33, g - 30, 95, g - 28, stripe.base)
        if back:
            s.rect(37, g - 28, 47, g - 18, TAIL), s.rect(81, g - 28, 91, g - 18, TAIL)
            s.rect(54, g - 24, 74, g - 17, hexcolor("#f4f0e0")), s.hline(56, 72, g - 21, M["black"].base)
            s.rect(52, g - 56, 76, g - 50, c.dark) if False else None
        else:
            s.rect(37, g - 28, 49, g - 18, HEAD), s.rect(79, g - 28, 91, g - 18, HEAD)
            s.rect(54, g - 28, 74, g - 16, hexcolor("#2d3340"))
            for x in range(56, 74, 3):
                s.vline(x, g - 27, g - 17, hexcolor("#5c6577"))
        s.rect(33, g - 15, 95, g - 10, c.dark)
        s.rect(35, g - 12, 93, g - 9, M["iron"].base)
        tyre_front(s, 36, 48, g - 10, g - 1), tyre_front(s, 80, 92, g - 10, g - 1)
    s.outline()


# ---- red moped --------------------------------------------------------------
@design(id="red-moped", name="Moped", purpose="Small scooter-style moped for streets, couriers and teens.",
        size=(96, 64), base="#d6453d", foot=(8, 8), side_foot=(26, 6),
        variants=[("mint-moped", "Mint moped", "#5fd1b0")])
def moped(s: Sprite, c: Ramp, facing: str):
    g = 60
    if facing in ("west", "east"):
        wheel(s, 22, g - 8, 8), wheel(s, 74, g - 8, 8)
        s.poly([(30, g - 18), (64, g - 18), (70, g - 8), (28, g - 8)], c.base)
        s.poly([(30, g - 18), (64, g - 18), (66, g - 14), (30, g - 12)], c.light)
        s.poly([(60, g - 18), (66, g - 40), (72, g - 40), (76, g - 14), (70, g - 8), (66, g - 8)], c.base)
        s.poly([(60, g - 18), (66, g - 40), (69, g - 40), (66, g - 18)], c.light)
        s.rect(26, g - 28, 56, g - 22, hexcolor("#2d3340"))
        s.rect(26, g - 28, 56, g - 27, hexcolor("#5c6577"))
        s.line([(68, g - 40), (62, g - 46)], M["iron"].base, 3)
        s.rect(60, g - 48, 64, g - 44, M["steel"].base)
        s.ellipse(56, g - 44, 62, g - 36, HEAD)
        s.rect(14, g - 24, 28, g - 17, c.dark)
        s.rect(14, g - 24, 28, g - 22, c.base)
        s.rect(14, g - 20, 20, g - 18, TAIL)
        s.rect(34, g - 8, 52, g - 5, M["iron"].base)
        s.rect(32, g - 6, 38, g - 3, M["steel"].dark)
    else:
        back = facing == "north"
        s.rect(40, g - 34, 56, g - 6, c.base)
        s.rect(40, g - 34, 43, g - 6, c.light), s.rect(54, g - 34, 56, g - 6, c.dark)
        s.rect(28, g - 40, 68, g - 37, M["iron"].base)
        s.rect(24, g - 42, 30, g - 38, M["steel"].dark), s.rect(66, g - 42, 72, g - 38, M["steel"].dark)
        if back:
            s.rect(36, g - 26, 60, g - 20, hexcolor("#2d3340"))
            s.rect(42, g - 18, 54, g - 13, TAIL)
            s.rect(44, g - 11, 52, g - 7, hexcolor("#f4f0e0"))
        else:
            s.ellipse(41, g - 34, 55, g - 24, HEAD)
            s.rect(42, g - 20, 54, g - 14, c.dark)
            s.rect(44, g - 14, 52, g - 9, M["steel"].light)
        tyre_front(s, 44, 52, g - 12 if not back else g - 8, g - 1)
    s.outline()


# ---- rune bicycle -----------------------------------------------------------
@design(id="rune-bicycle", name="Rune bicycle", purpose="Pedal bicycle with a glowing rune plate; schools, towns and quests.",
        size=(96, 64), base="#58a04a", foot=(4, 6), side_foot=(26, 4),
        variants=[("plum-rune-bicycle", "Plum rune bicycle", "#8a4aa8")], tags=("theme",))
def bicycle(s: Sprite, c: Ramp, facing: str):
    g = 60
    rune = hexcolor("#7cf3ff")
    if facing in ("west", "east"):
        for cx in (20, 76):
            s.ellipse(cx - 14, g - 28, cx + 14, g, TYRE)
            s.ellipse(cx - 12, g - 26, cx + 12, g - 2, (0, 0, 0, 0))
            s.ellipse(cx - 2, g - 16, cx + 2, g - 12, RIM)
            for a in ((0, -11), (0, 11), (-11, 0), (11, 0), (-8, -8), (8, 8), (-8, 8), (8, -8)):
                s.line([(cx, g - 14), (cx + a[0], g - 14 + a[1])], hexcolor("#9aa4b4"))
        s.line([(20, g - 14), (40, g - 36), (62, g - 36), (76, g - 14)], c.base, 3)
        s.line([(40, g - 36), (48, g - 14), (20, g - 14)], c.base, 3)
        s.line([(62, g - 36), (48, g - 14)], c.dark, 3)
        s.line([(62, g - 36), (68, g - 46)], M["iron"].base, 3)
        s.line([(64, g - 46), (74, g - 46)], M["iron"].light, 2)
        s.line([(40, g - 36), (36, g - 42)], M["iron"].base, 3)
        s.rect(30, g - 46, 40, g - 43, M["black"].base)
        s.rect(44, g - 36, 56, g - 33, c.hi)
        s.ellipse(44, g - 18, 52, g - 10, M["steel"].light)
        s.rect(47, g - 12, 51, g - 6, M["iron"].base)
        s.rect(52, g - 34, 60, g - 28, rune)
        s.px(55, g - 31, hexcolor("#ffffff")), s.px(56, g - 30, hexcolor("#ffffff"))
        s.line([(50, g - 2), (47, g - 26)], M["steel"].dark) if False else None
    else:
        back = facing == "north"
        s.ellipse(41, g - 26, 55, g, TYRE)
        s.ellipse(44, g - 23, 52, g - 3, (0, 0, 0, 0)) if False else None
        s.rect(46, g - 24, 50, g - 2, hexcolor("#9aa4b4"))
        s.rect(46, g - 40, 50, g - 18, c.base)
        s.rect(46, g - 40, 47, g - 18, c.light)
        s.rect(28, g - 46, 68, g - 43, M["iron"].base)
        s.rect(26, g - 49, 32, g - 43, M["black"].base), s.rect(64, g - 49, 70, g - 43, M["black"].base)
        s.rect(44, g - 36, 52, g - 31, M["black"].base)
        if back:
            s.rect(45, g - 22, 51, g - 18, TAIL)
            s.rect(44, g - 30, 52, g - 25, rune)
        else:
            s.ellipse(45, g - 44, 51, g - 38, HEAD)
            s.rect(44, g - 30, 52, g - 25, rune)
    s.outline()


def render(designer: VehicleDesign, base_hex: str, facing: str) -> Sprite:
    s = Sprite(*designer.size)
    designer.draw(s, Ramp(base_hex), facing)
    if facing == "east":
        flipped = Sprite(*designer.size)
        s2 = Sprite(*designer.size)
        designer.draw(s2, Ramp(base_hex), "west")
        return s2.mirrored()
    return s
