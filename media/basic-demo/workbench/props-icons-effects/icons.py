"""32 x 32 item, action and menu icons."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from pixelkit import MATERIALS as M, Ramp, Sprite, hexcolor, star_points, tone


@dataclass
class IconSpec:
    id: str
    name: str
    group: str  # item | equipment | action | menu
    purpose: str
    draw: Callable[[Sprite], None]
    tags: tuple[str, ...] = ()


ICONS: list[IconSpec] = []


def icon(id, name, group, purpose, tags=()):
    def register(fn):
        ICONS.append(IconSpec(id, name, group, purpose, fn, tuple(tags)))
        return fn
    return register


def flask(s: Sprite, liquid: str, shape: str):
    glass = M["glass"]
    liq = Ramp(liquid)
    if shape == "round":
        s.ellipse(6, 13, 25, 29, glass.dark)
        s.ellipse(7, 14, 24, 28, liq.base)
        s.ellipse(8, 15, 16, 22, liq.light)
        s.ellipse(9, 16, 12, 19, liq.hi)
        s.rect(13, 6, 18, 14, glass.base)
        s.rect(13, 6, 14, 14, glass.hi)
        s.rect(12, 5, 19, 7, glass.light)
        s.ellipse(8, 22, 23, 27, liq.dark) if False else None
        s.hline(10, 22, 26, liq.dark)
        s.rect(13, 2, 18, 5, M["wood_pale"].base)
        s.rect(13, 2, 14, 5, M["wood_pale"].hi)
        s.px(21, 17, hexcolor("#ffffff"))
        s.px(21, 18, hexcolor("#ffffff"))
    else:
        s.poly([(12, 6), (19, 6), (19, 13), (25, 27), (24, 29), (7, 29), (6, 27), (12, 13)], glass.dark)
        s.poly([(13, 7), (18, 7), (18, 14), (23, 27), (8, 27), (13, 14)], glass.base)
        s.poly([(10, 21), (22, 21), (24, 27), (8, 27)], liq.base)
        s.poly([(10, 21), (22, 21), (23, 24), (9, 24)], liq.light)
        s.hline(10, 22, 21, liq.hi)
        s.rect(13, 3, 18, 6, M["wood_pale"].base)
        s.rect(13, 3, 14, 6, M["wood_pale"].hi)
        s.px(14, 10, hexcolor("#ffffff")), s.px(14, 11, hexcolor("#ffffff"))
        s.px(19, 24, hexcolor("#ffffff"))


@icon("potion-health", "Health potion", "item", "Restores HP; the demo's starting potion.", ("theme",))
def potion_health(s):
    flask(s, "#e0405a", "round")
    s.outline()


@icon("potion-magic", "Magic potion", "item", "Restores special-move points.")
def potion_magic(s):
    flask(s, "#4a7fe0", "tall")
    s.outline()


@icon("potion-antidote", "Antidote", "item", "Cures status ailments: a squat green vial with a white cross label.")
def potion_antidote(s):
    g = Ramp("#5ccf6a")
    glass = M["glass"]
    s.rect(11, 3, 20, 6, M["wood_pale"].base)
    s.rect(11, 3, 12, 6, M["wood_pale"].hi)
    s.rect(12, 7, 19, 11, glass.base)
    s.rect(12, 7, 13, 11, glass.hi)
    s.block(4, 12, 27, 28, glass)
    s.rect(6, 15, 25, 26, g.base)
    s.rect(6, 15, 25, 17, g.light)
    s.rect(6, 24, 25, 26, g.dark)
    s.rect(13, 17, 18, 24, M["white"].base)
    s.rect(15, 18, 16, 23, M["red"].base)
    s.rect(14, 20, 17, 21, M["red"].base)
    s.px(8, 14, hexcolor("#ffffff"))
    s.outline()


@icon("herb-moonleaf", "Moonleaf sprig", "item", "Pale healing herb (gathering quest herb 1).", ("theme", "quest"))
def herb_moonleaf(s):
    g = M["leaf"]
    s.line([(16, 29), (16, 12)], g.dark, 2)
    for (x, y, dx, dy) in ((16, 11, 0, -1), (15, 18, -1, 0), (17, 22, 1, 0)):
        pass
    s.poly([(16, 3), (22, 9), (20, 16), (16, 17), (12, 16), (10, 9)], hexcolor("#c8f0d0"))
    s.poly([(16, 3), (22, 9), (20, 16), (16, 17)], hexcolor("#a6e0b4"))
    s.line([(16, 5), (16, 16)], g.base)
    s.poly([(15, 22), (6, 16), (5, 21), (10, 25)], hexcolor("#b8e8c0"))
    s.poly([(15, 22), (6, 16), (8, 20)], hexcolor("#d8f8dc"))
    s.poly([(17, 25), (26, 19), (27, 24), (22, 28)], hexcolor("#a6e0b4"))
    s.poly([(17, 25), (26, 19), (24, 24)], hexcolor("#c8f0d0"))
    s.outline()


@icon("herb-redcap", "Redcap mushroom", "item", "Red-capped woodland herb (gathering quest herb 2).", ("theme", "quest"))
def herb_redcap(s):
    s.poly([(12, 16), (20, 16), (21, 28), (11, 28)], M["cream"].base)
    s.poly([(12, 16), (15, 16), (15, 28), (11, 28)], M["cream"].hi)
    s.poly([(20, 16), (21, 28), (18, 28), (18, 16)], M["cream"].dark)
    s.ellipse(4, 4, 27, 20, M["red"].base)
    s.rect(4, 12, 27, 18, M["red"].base)
    s.ellipse(5, 5, 17, 14, M["red"].light)
    s.ellipse(7, 6, 11, 9, M["red"].hi)
    s.rect(4, 18, 27, 19, M["red"].dark)
    for x, y in ((11, 8), (19, 7), (23, 13), (14, 14), (8, 14)):
        s.ellipse(x - 1, y - 1, x + 1, y + 1, M["white"].base)
    s.outline()


@icon("herb-sunbell", "Sunbell flower", "item", "Golden bell flower (gathering quest herb 3).", ("theme", "quest"))
def herb_sunbell(s):
    y = M["yellow"]
    s.line([(16, 29), (16, 14)], M["leaf"].dark, 2)
    s.poly([(16, 24), (8, 19), (7, 24), (11, 27)], M["leaf"].base)
    s.poly([(16, 20), (24, 16), (25, 21), (21, 24)], M["leaf"].light)
    for (cx, cy, rx, ry) in ((10, 11, 4, 5), (22, 11, 4, 5), (16, 8, 4, 6)):
        s.ellipse(cx - rx, cy - ry, cx + rx, cy + ry, y.base)
    s.ellipse(8, 6, 11, 11, y.hi)
    s.ellipse(14, 3, 17, 8, y.hi)
    s.ellipse(13, 10, 19, 16, M["orange"].base)
    s.ellipse(14, 11, 17, 14, M["orange"].light)
    s.px(15, 12, hexcolor("#fff3b0"))
    s.outline()


@icon("lunch-packed", "Packed Lunch", "item", "Mum's packed lunch: a lunchbox with fruit; heals a little HP.", ("theme", "quest"))
def lunch(s):
    b = M["blue"]
    s.line([(11, 11), (11, 6), (13, 4), (19, 4), (21, 6), (21, 11)], M["iron"].base, 2)
    s.block(3, 11, 28, 28, b)
    s.rect(3, 11, 28, 15, b.light)
    s.hline(3, 28, 15, b.deep)
    s.hline(3, 28, 16, b.dark)
    s.rect(13, 14, 18, 18, M["brass"].base)
    s.rect(14, 15, 17, 17, M["brass"].light)
    s.ellipse(21, 19, 27, 27, M["red"].base)
    s.ellipse(22, 20, 24, 22, M["red"].hi)
    s.px(24, 18, M["leaf"].base)
    s.rect(6, 21, 17, 27, M["cream"].base)
    s.hline(6, 17, 23, M["yellow"].base)
    s.hline(6, 17, 25, M["leaf"].base)
    s.outline()


@icon("pendant-potential", "Pendant of Slightly More Potential", "equipment", "Accessory that boosts the wearer's special-move points; the side-path chest reward.", ("theme", "quest"))
def pendant(s):
    s.line([(5, 3), (11, 12), (16, 15), (21, 12), (27, 3)], M["brass"].dark, 2)
    s.line([(5, 3), (11, 12), (16, 15)], M["brass"].light, 1)
    s.poly([(16, 14), (23, 20), (16, 28), (9, 20)], M["brass"].base)
    s.poly([(16, 14), (9, 20), (16, 28)], M["brass"].light)
    s.poly([(16, 17), (20, 20), (16, 25), (12, 20)], M["violet"].base)
    s.poly([(16, 17), (12, 20), (16, 25)], M["violet"].light)
    s.px(14, 19, hexcolor("#ffffff")), s.px(15, 18, hexcolor("#ffffff"))
    s.outline()


@icon("mascot-trophy", "School mascot", "item", "The stolen six-legged school mascot (quest item).", ("theme", "quest"))
def mascot_icon(s):
    mustard = Ramp("#d7a336")
    for x in (6, 9, 22, 25):
        s.line([(x, 24), (x + (-2 if x < 16 else 2), 29)], mustard.deep, 2)
    for x in (7, 24):
        s.line([(x, 17), (x + (-3 if x < 16 else 3), 20)], mustard.deep, 2)
    s.ellipse(6, 8, 25, 27, mustard.base)
    s.ellipse(7, 9, 18, 20, mustard.light)
    s.ellipse(8, 10, 13, 14, mustard.hi)
    s.poly([(7, 11), (8, 2), (14, 9)], mustard.dark)
    s.poly([(17, 9), (23, 2), (24, 11)], mustard.dark)
    for ex in (12, 20):
        s.ellipse(ex - 4, 11, ex + 3, 19, hexcolor("#fffaf0"))
        s.rect(ex - 1, 14, ex + 1, 17, hexcolor("#2a2233"))
    s.hline(12, 20, 24, hexcolor("#7b3b2a"))
    s.px(14, 23, hexcolor("#fff2d6")), s.px(18, 23, hexcolor("#fff2d6"))
    s.outline()


@icon("duck-rubber", "Rubber duck", "equipment", "A trusted colleague. Excellent listener. Accessory icon.", ("theme",))
def duck(s):
    y = M["yellow"]
    s.ellipse(4, 14, 27, 29, y.base)
    s.ellipse(5, 15, 17, 24, y.light)
    s.poly([(22, 17), (29, 14), (27, 20)], y.dark)
    s.ellipse(12, 3, 25, 17, y.base)
    s.ellipse(13, 4, 19, 10, y.hi)
    s.poly([(24, 9), (30, 11), (24, 13)], M["orange"].base)
    s.px(21, 8, M["black"].base), s.px(21, 9, M["black"].base)
    s.line([(8, 25), (22, 25)], y.dark)
    s.outline()


@icon("key-brass", "Brass key", "item", "Opens locked doors and chests.")
def key(s):
    br = M["brass"]
    s.ellipse(3, 3, 15, 15, br.base)
    s.ellipse(6, 6, 12, 12, hexcolor("#00000000"))
    s.ellipse(5, 5, 13, 13, br.dark)
    s.ellipse(6, 6, 12, 12, (0, 0, 0, 0))
    s.ellipse(4, 4, 12, 12, br.light) if False else None
    s.line([(12, 12), (27, 27)], br.base, 4)
    s.line([(12, 11), (26, 25)], br.light, 1)
    s.rect(22, 24, 24, 28, br.dark), s.rect(25, 22, 28, 25, br.dark)
    s.outline()


@icon("coins-gold", "Gold coins", "item", "Currency pile.")
def coins(s):
    g = M["yellow"]
    for (x, y) in ((4, 20), (15, 21), (10, 15)):
        s.ellipse(x, y, x + 12, y + 7, M["brass"].dark)
        s.ellipse(x, y - 3, x + 12, y + 3, g.base)
        s.ellipse(x + 2, y - 2, x + 9, y + 1, g.light)
        s.px(x + 5, y - 2, hexcolor("#fff7c4"))
    s.poly(star_points(22, 8, 4, 1.4, 4), hexcolor("#fff7c4"))
    s.outline()


@icon("foil-fencing", "Fencing foil", "equipment", "Light fencing blade (hero's starting weapon).", ("theme",))
def foil(s):
    s.line([(26, 4), (11, 19)], M["steel"].dark, 3)
    s.line([(26, 4), (11, 19)], M["steel"].hi, 1)
    s.line([(25, 5), (12, 18)], M["white"].base, 1)
    s.poly([(7, 17), (14, 24), (12, 26), (5, 19)], M["brass"].base)
    s.line([(7, 17), (14, 24)], M["brass"].hi)
    s.line([(9, 23), (5, 27)], M["red"].dark, 3)
    s.ellipse(2, 26, 6, 29, M["brass"].base)
    s.outline()


@icon("jacket-varsity", "Varsity jacket", "equipment", "Computer Science varsity jacket (hero's starting armour).", ("theme",))
def jacket(s):
    t, cr = M["teal"], M["cream"]
    s.poly([(10, 5), (22, 5), (28, 10), (28, 28), (23, 28), (23, 14), (22, 28), (10, 28), (9, 14), (9, 28), (4, 28), (4, 10)], t.base)
    s.rect(4, 10, 9, 28, cr.base)
    s.rect(23, 10, 28, 28, cr.base)
    s.vline(4, 10, 27, cr.light), s.vline(28, 10, 27, cr.dark)
    s.hline(4, 9, 22, t.dark), s.hline(23, 28, 22, t.dark)
    s.poly([(10, 5), (16, 14), (22, 5), (19, 4), (16, 7), (13, 4)], t.dark)
    s.line([(16, 14), (16, 28)], t.deep)
    s.rect(11, 12, 15, 18, M["yellow"].base)
    s.rect(11, 12, 12, 18, M["yellow"].hi)
    s.rect(11, 12, 15, 13, M["yellow"].dark) if False else None
    s.px(13, 14, M["red"].dark), s.px(13, 15, M["red"].dark), s.px(14, 16, M["red"].dark)
    s.hline(10, 22, 27, t.deep)
    s.outline()


@icon("shield-buckler", "Buckler", "equipment", "Round buckler shield.")
def buckler(s):
    br = M["brass"]
    s.ellipse(2, 2, 29, 29, M["iron"].dark)
    s.ellipse(4, 4, 27, 27, M["blue"].base)
    s.ellipse(5, 5, 20, 20, M["blue"].light)
    s.ellipse(6, 6, 12, 12, M["blue"].hi)
    s.ellipse(11, 11, 20, 20, br.base)
    s.ellipse(12, 12, 17, 17, br.light)
    s.px(13, 13, hexcolor("#fff7c4"))
    s.outline()


@icon("shoes-running", "Running shoes", "equipment", "Light shoes that improve footwork.")
def shoes(s):
    s.poly([(3, 10), (13, 8), (14, 13), (22, 16), (29, 22), (29, 27), (3, 27)], M["white"].base)
    s.poly([(3, 10), (13, 8), (14, 13), (4, 16)], M["white"].hi)
    s.rect(3, 24, 29, 28, M["orange"].base)
    s.rect(3, 24, 29, 25, M["orange"].light)
    s.poly([(10, 14), (22, 18), (26, 22), (8, 22)], M["blue"].base)
    s.poly([(10, 14), (22, 18), (22, 19), (9, 16)], M["blue"].light)
    for x in (9, 12, 15):
        s.line([(x, 11), (x + 4, 15)], M["cream"].dark)
    s.outline()


@icon("ring-silver", "Silver ring", "equipment", "Accessory ring with a blue stone.")
def ring(s):
    s.ellipse(5, 9, 26, 29, M["steel"].dark)
    s.ellipse(7, 11, 24, 27, M["steel"].light)
    s.ellipse(10, 14, 21, 24, (0, 0, 0, 0))
    s.ellipse(9, 14, 22, 26, (0, 0, 0, 0))
    s.poly([(16, 2), (22, 7), (16, 13), (10, 7)], M["blue"].base)
    s.poly([(16, 2), (10, 7), (16, 13)], M["blue"].hi)
    s.px(14, 6, hexcolor("#ffffff"))
    s.outline()


@icon("action-attack", "Attack", "action", "Basic Fight command: a crossed blade slash.")
def attack(s):
    s.line([(5, 27), (26, 6)], M["steel"].dark, 4)
    s.line([(5, 26), (25, 6)], M["steel"].hi, 1)
    s.line([(27, 27), (6, 6)], M["steel"].base, 4)
    s.line([(26, 27), (7, 6)], M["white"].base, 1)
    s.poly([(9, 22), (11, 24), (7, 28), (5, 26)], M["brass"].base)
    s.poly([(23, 22), (25, 24), (27, 28), (25, 26)], M["brass"].base)
    s.line([(27, 4), (29, 2)], M["red"].base, 2)
    s.px(16, 16, M["red"].base)
    s.outline()


@icon("action-special", "Special", "action", "Special command: a bright four-point star.")
def special(s):
    s.poly(star_points(16, 16, 12, 4, 4), M["yellow"].base)
    s.poly(star_points(16, 16, 10, 3.2, 4), M["yellow"].light)
    s.poly(star_points(16, 16, 6, 2.5, 4), hexcolor("#fff7c4"))
    s.poly(star_points(24, 7, 4, 1.4, 4), M["violet"].base)
    s.poly(star_points(7, 24, 3, 1.1, 4), M["blue"].base)
    s.outline()


@icon("action-lightning", "Lightning", "action", "Rowan's multi-target lightning Special.")
def lightning(s):
    y = M["yellow"]
    s.poly([(18, 3), (7, 17), (14, 17), (11, 28), (25, 12), (17, 12), (22, 3)], y.base)
    s.poly([(18, 3), (7, 17), (14, 17), (16, 14)], y.hi)
    s.poly([(17, 12), (25, 12), (11, 28), (13, 20)], y.dark)
    s.outline()


@icon("action-heal", "Heal", "action", "Restorative Special: a green cross with sparkle.")
def heal(s):
    g = M["green"]
    s.poly([(11, 3), (20, 3), (20, 11), (28, 11), (28, 20), (20, 20), (20, 28), (11, 28), (11, 20), (3, 20), (3, 11), (11, 11)], g.base)
    s.poly([(11, 3), (20, 3), (20, 11), (11, 11)], g.light)
    s.rect(3, 11, 11, 13, g.light), s.rect(20, 18, 28, 20, g.dark), s.rect(11, 26, 20, 28, g.dark)
    s.rect(12, 5, 14, 9, g.hi)
    s.poly(star_points(25, 6, 4, 1.3, 4), hexcolor("#fff7c4"))
    s.outline()


@icon("action-support", "Support", "action", "Support Special: an upward buff arrow over a small shield.")
def support(s):
    b = M["blue"]
    s.poly([(4, 14), (16, 3), (28, 14), (21, 14), (21, 20), (11, 20), (11, 14)], M["yellow"].base)
    s.poly([(4, 14), (16, 3), (16, 14), (11, 14), (11, 20)], M["yellow"].light) if False else None
    s.poly([(4, 14), (16, 3), (16, 14)], M["yellow"].light)
    s.poly([(10, 21), (22, 21), (22, 27), (16, 30), (10, 27)], b.base)
    s.poly([(10, 21), (16, 21), (16, 30), (10, 27)], b.light)
    s.outline()


@icon("action-guard", "Guard", "action", "Guarding/defending status: a kite shield.")
def guard(s):
    r, br = M["red"], M["brass"]
    s.poly([(5, 4), (27, 4), (27, 17), (16, 29), (5, 17)], br.dark)
    s.poly([(7, 6), (25, 6), (25, 16), (16, 26), (7, 16)], r.base)
    s.poly([(7, 6), (16, 6), (16, 26), (7, 16)], r.light)
    s.rect(14, 8, 17, 22, br.base)
    s.rect(9, 12, 22, 14, br.base)
    s.outline()


@icon("action-run", "Run", "action", "Run command: a winged boot with speed lines.")
def run(s):
    s.poly([(9, 6), (16, 6), (16, 16), (25, 20), (27, 26), (8, 26)], M["brown"].base if "brown" in M else M["wood"].base)
    s.poly([(9, 6), (16, 6), (16, 12), (10, 12)], M["wood"].light)
    s.rect(8, 24, 27, 27, M["wood_dark"].base)
    s.poly([(3, 12), (9, 8), (8, 14)], M["white"].base)
    s.poly([(2, 17), (9, 12), (8, 19)], M["white"].dark)
    for y in (4, 9, 15):
        pass
    s.hline(1, 5, 22, M["cream"].base), s.hline(1, 7, 25, M["cream"].dark), s.hline(2, 6, 28, M["cream"].base)
    s.outline()


@icon("action-items", "Items", "action", "Items command and inventory: a satchel with a potion.")
def items_bag(s):
    t = M["wood"]
    s.poly([(7, 12), (25, 12), (28, 29), (4, 29)], t.base)
    s.poly([(7, 12), (13, 12), (11, 29), (4, 29)], t.light)
    s.poly([(24, 12), (25, 12), (28, 29), (25, 29)], t.dark)
    s.poly([(7, 12), (25, 12), (24, 18), (8, 18)], t.dark)
    s.line([(9, 12), (9, 5), (22, 5), (22, 12)], M["wood_dark"].base, 2)
    s.rect(14, 15, 18, 20, M["brass"].base)
    s.ellipse(11, 21, 21, 29, M["red"].base)
    s.ellipse(12, 22, 16, 26, M["red"].hi)
    s.outline()


@icon("action-equip", "Equipment", "action", "Equipment screen: a helmet with a plume.")
def equip(s):
    st = M["steel"]
    s.ellipse(4, 8, 27, 29, st.base)
    s.rect(4, 19, 27, 29, st.base)
    s.ellipse(5, 9, 17, 22, st.light)
    s.ellipse(7, 10, 12, 15, st.hi)
    s.rect(4, 26, 27, 29, st.dark)
    s.rect(9, 17, 22, 22, M["black"].deep)
    s.rect(15, 17, 16, 28, M["black"].deep)
    s.poly([(16, 9), (20, 2), (28, 4), (24, 10)], M["red"].base)
    s.poly([(16, 9), (20, 2), (22, 7)], M["red"].light)
    s.outline()


@icon("menu-messages", "Messages", "menu", "Phone Messages tile: a speech bubble.")
def messages(s):
    b = M["teal"]
    s.poly([(4, 4), (28, 4), (28, 21), (18, 21), (10, 29), (11, 21), (4, 21)], b.dark)
    s.poly([(5, 5), (27, 5), (27, 20), (17, 20), (12, 25), (12, 20), (5, 20)], b.base)
    s.poly([(5, 5), (27, 5), (27, 8), (5, 8)], b.light)
    for y, x1 in ((10, 22), (13, 18), (16, 21)):
        s.hline(8, x1, y, M["white"].base)
    s.outline()


@icon("menu-quests", "Quests", "menu", "Phone Quests tile: a scroll with an exclamation mark.")
def quests(s):
    c = M["cream"]
    s.rect(7, 4, 24, 26, c.base)
    s.rect(7, 4, 10, 26, c.dark)
    s.ellipse(4, 2, 12, 8, M["wood_pale"].base)
    s.ellipse(4, 22, 12, 28, M["wood_pale"].base)
    s.ellipse(5, 3, 8, 5, M["wood_pale"].hi)
    s.rect(14, 8, 18, 17, M["red"].base)
    s.rect(14, 8, 15, 17, M["red"].light)
    s.rect(14, 20, 18, 24, M["red"].base)
    s.outline()


@icon("menu-party", "Party", "menu", "Phone Party tile: two heads.")
def party(s):
    for cx, cy, body, skin in ((11, 11, "#4a7fd0", "#f0c7a0"), (21, 13, "#e57fa5", "#e8b48a")):
        r = Ramp(body)
        s.ellipse(cx - 5, cy + 4, cx + 5, cy + 17, r.base)
        s.ellipse(cx - 5, cy - 6, cx + 5, cy + 4, hexcolor(skin))
        s.ellipse(cx - 5, cy - 7, cx + 5, cy, tone(hexcolor(skin), -0.35, 1.0))
        s.ellipse(cx - 4, cy - 4, cx + 4, cy + 4, hexcolor(skin))
        s.px(cx - 2, cy, M["black"].base), s.px(cx + 2, cy, M["black"].base)
        s.px(cx - 1, cy + 2, hexcolor("#c2705a")), s.px(cx, cy + 2, hexcolor("#c2705a"))
    s.outline()


@icon("menu-save", "Save and Load", "menu", "Phone Save/Load tile: a floppy-disk card.")
def save(s):
    b = M["blue"]
    s.poly([(7, 5), (22, 5), (27, 10), (27, 27), (7, 27)], b.base)
    s.poly([(7, 5), (22, 5), (27, 10), (27, 12), (7, 12)], b.light)
    s.rect(11, 5, 21, 12, M["steel"].light)
    s.rect(17, 6, 20, 10, b.dark)
    s.rect(10, 17, 24, 26, M["cream"].base)
    s.hline(12, 22, 20, M["blue"].base), s.hline(12, 22, 23, M["blue"].base)
    s.outline()


@icon("menu-settings", "Settings", "menu", "Phone Settings tile: a gear.")
def settings(s):
    st = M["steel"]
    import math
    for i in range(8):
        a = i * math.pi / 4
        x, y = 16 + 10 * math.cos(a), 16 + 10 * math.sin(a)
        s.ellipse(round(x) - 3, round(y) - 3, round(x) + 3, round(y) + 3, st.base)
    s.ellipse(5, 5, 26, 26, st.base)
    s.ellipse(6, 6, 18, 18, st.light)
    s.ellipse(7, 7, 11, 11, st.hi)
    s.ellipse(10, 10, 21, 21, (0, 0, 0, 0))
    s.ellipse(11, 11, 20, 20, M["iron"].dark)
    s.ellipse(12, 12, 19, 19, (0, 0, 0, 0))
    s.outline()


@icon("interact-hand", "Interact", "action", "Interaction prompt: an open hand.")
def hand(s):
    sk = Ramp("#f0c7a0")
    for x, top in ((8, 6), (13, 3), (18, 4), (23, 8)):
        s.rect(x, top, x + 3, 19, sk.base)
        s.vline(x, top, 19, sk.light), s.vline(x + 3, top, 19, sk.dark)
    s.poly([(3, 16), (8, 12), (10, 20), (7, 25)], sk.base)
    s.rect(8, 16, 26, 28, sk.base)
    s.rect(8, 16, 10, 28, sk.light)
    s.hline(8, 26, 27, sk.dark)
    s.outline()


@icon("status-poison", "Poison", "action", "Poison status: a green drop with bubbles.")
def poison(s):
    g = Ramp("#7bd05a")
    s.poly([(16, 2), (24, 14), (26, 20), (22, 27), (16, 29), (10, 27), (6, 20), (8, 14)], g.base)
    s.poly([(16, 2), (8, 14), (6, 20), (10, 27), (14, 28), (12, 16)], g.light)
    s.ellipse(10, 17, 14, 21, g.hi)
    s.ellipse(17, 20, 21, 24, g.dark)
    s.ellipse(15, 12, 17, 14, g.hi)
    s.outline()
