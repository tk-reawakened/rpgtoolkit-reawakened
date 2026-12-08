"""One-cell world props (32 x 32 and 32 x 64)."""
from __future__ import annotations

from pixelkit import MATERIALS as M, Sprite, hexcolor
from propkit import base_row, crate_block, flame, prop, wooden_planks


@prop("barrel-wood", "Wooden barrel", "Storage and cargo", "Iron-banded barrel for cellars, docks, shops and camps.", (32, 32), (9, 6))
def barrel(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.ellipse(7, b - 22, 24, b - 16, w.light)          # lid
    s.ellipse(9, b - 21, 22, b - 17, w.base)
    s.column(7, 24, b - 19, b - 2, w)
    for x in (6, 25):
        s.vline(x, b - 15, b - 6, w.dark if x == 25 else w.light)
    s.ellipse(7, b - 6, 24, b, w.dark)
    s.column(7, 24, b - 18, b - 3, w)
    for y in (b - 15, b - 7):
        s.hline(6, 25, y, M["iron"].base)
        s.hline(6, 25, y + 1, M["iron"].dark)
        s.hline(7, 12, y, M["iron"].light)
    for x in (12, 17, 21):
        s.vline(x, b - 14, b - 4, w.deep)
    s.line([(10, b - 19), (21, b - 19)], w.hi)
    s.outline()


@prop("crate-wood", "Wooden crate", "Storage and cargo", "Braced shipping crate; pushable-looking blocker for shops, docks and cellars.", (32, 32), (11, 8))
def crate(s: Sprite):
    b = base_row(s)
    crate_block(s, 4, b - 22, 27, b)
    s.outline()


@prop("crate-stack", "Stacked crates", "Storage and cargo", "Three crates stacked into a pyramid; a tall blocker for warehouses and streets.", (32, 64), (12, 8), under=(12, 22))
def crate_stack(s: Sprite):
    b = base_row(s)
    crate_block(s, 3, b - 19, 15, b, depth=4)
    crate_block(s, 16, b - 19, 28, b, depth=4)
    crate_block(s, 9, b - 40, 22, b - 20, depth=4)
    s.outline()


@prop("sack-pile", "Grain sacks", "Storage and cargo", "Two tied grain sacks for farms, shops and storerooms.", (32, 32), (11, 6))
def sacks(s: Sprite):
    b = base_row(s)
    c = M["cloth"]
    for cx, bottom, rx, ry in ((10, b, 8, 11), (21, b, 7, 9)):
        top = bottom - 2 * ry
        s.ellipse(cx - rx, top + 3, cx + rx, bottom, c.base)
        s.ellipse(cx - rx + 1, top + 4, cx + rx - 3, bottom - 3, c.light)
        s.ellipse(cx - rx + 3, top + 6, cx + rx - 3, bottom - 2, c.base)
        s.rect(cx - 2, top, cx + 2, top + 5, c.dark)
        s.poly([(cx - 4, top - 1), (cx, top + 3), (cx + 4, top - 1), (cx + 2, top + 4), (cx - 2, top + 4)], c.light)
        s.hline(cx - 2, cx + 2, top + 4, M["wood_dark"].base)
        s.line([(cx - rx + 2, bottom - 4), (cx + rx - 3, bottom - 3)], c.dark)
    s.outline()


@prop("hay-bale", "Hay bale", "Farm and camp", "Twine-tied hay bale for barns, fields and stables.", (32, 32), (12, 7))
def hay(s: Sprite):
    b = base_row(s)
    st = M["straw"]
    s.box(4, b - 17, 27, b, 5, st, st)
    for y in range(b - 11, b, 3):
        for x in range(6, 26, 4):
            s.hline(x, x + 2, y + (x % 3 == 0), st.dark)
    for x in range(6, 26, 3):
        s.px(x, b - 15 + (x % 2), st.hi)
    for x in (11, 20):
        s.vline(x, b - 17, b, M["wood_dark"].base)
        s.vline(x + 1, b - 12, b, M["wood_dark"].dark)
    s.outline()


@prop("pot-clay", "Clay pot", "Storage and cargo", "Glazed clay storage pot for kitchens, markets and ruins.", (32, 32), (7, 5))
def pot(s: Sprite):
    b = base_row(s)
    c = hexcolor("#c4693a")
    from pixelkit import Ramp
    r = Ramp(c)
    widths = [5, 6, 8, 9, 10, 10, 9, 8, 7, 6, 5, 4]
    top = b - len(widths) * 2 + 1
    for i, half in enumerate(widths):
        y = top + i * 2
        s.rect(16 - half, y, 16 + half - 1, y + 1, r.base)
        s.px(16 - half, y, r.light), s.px(16 - half, y + 1, r.light)
        s.px(16 + half - 1, y, r.dark), s.px(16 + half - 1, y + 1, r.dark)
    s.rect(11, top - 2, 20, top, r.light)
    s.rect(11, top, 20, top + 1, r.deep)
    s.hline(10, 21, top + 9, hexcolor("#f0d6a0"))
    s.hline(10, 21, top + 10, hexcolor("#a24e2a"))
    for x in range(11, 21, 2):
        s.px(x, top + 12, hexcolor("#f0d6a0"))
    s.outline()


@prop("cauldron", "Bubbling cauldron", "Fantasy and dungeon", "Three-legged iron cauldron with green brew; alchemy, witches and camps.", (32, 32), (11, 6))
def cauldron(s: Sprite):
    b = base_row(s)
    iron = M["iron"]
    for x in (7, 22):
        s.rect(x, b - 4, x + 2, b, iron.deep)
    s.rect(15, b - 3, 17, b, iron.deep)
    s.ellipse(4, b - 20, 27, b - 3, iron.base)
    s.ellipse(5, b - 19, 20, b - 8, iron.light)
    s.ellipse(8, b - 16, 26, b - 4, iron.base)
    s.ellipse(8, b - 12, 26, b - 3, iron.dark)
    s.ellipse(4, b - 24, 27, b - 15, iron.dark)
    s.ellipse(6, b - 23, 25, b - 17, hexcolor("#6fd05a"))
    s.ellipse(8, b - 22, 21, b - 18, hexcolor("#a6f08a"))
    for x, y, r in ((12, b - 22, 2), (19, b - 21, 1), (22, b - 24, 1)):
        s.ellipse(x - r, y - r, x + r, y + r, hexcolor("#d8ffb8"))
    s.hline(6, 25, b - 17, iron.hi)
    s.outline()


@prop("anvil", "Blacksmith anvil", "Workshops and trades", "Anvil on a timber stump for smithies and fantasy workshops.", (32, 32), (10, 6))
def anvil(s: Sprite):
    b = base_row(s)
    w = M["wood_dark"]
    s.column(8, 23, b - 10, b, w)
    s.ellipse(8, b - 13, 23, b - 8, w.light)
    s.ellipse(9, b - 12, 22, b - 9, w.base)
    st = M["iron"]
    s.poly([(6, b - 24), (26, b - 24), (28, b - 21), (26, b - 20), (21, b - 19), (21, b - 15), (24, b - 13), (8, b - 13), (11, b - 15), (11, b - 19), (6, b - 20)], st.base)
    s.hline(6, 26, b - 24, M["steel"].hi)
    s.hline(7, 25, b - 23, M["steel"].light)
    s.hline(11, 21, b - 14, st.deep)
    s.rect(12, b - 18, 20, b - 15, st.dark)
    s.outline()


def logs(s: Sprite, lit: bool):
    b = base_row(s)
    w = M["wood_dark"]
    char = hexcolor("#3a2b2b") if not lit else None
    for x in (5, 9, 13, 17, 21, 25):
        s.ellipse(x - 2, b - 4, x + 3, b, M["stone"].base)
        s.hline(x - 1, x + 1, b - 3, M["stone"].light)
    for (x0, y0, x1, y1) in ((6, b - 9, 25, b - 4), (6, b - 4, 25, b - 9)):
        ramp = w if lit else M["black"]
        s.line([(x0, y0), (x1, y1)], ramp.base, 4)
        s.line([(x0, y0 - 1), (x1, y1 - 1)], ramp.light, 1)
    s.ellipse(5, b - 8, 9, b - 4, M["wood_pale"].base)
    s.ellipse(22, b - 8, 26, b - 4, M["wood_pale"].base)
    if lit:
        flame(s, 16, b - 6, 17, 7)
        flame(s, 11, b - 6, 9, 4)
        flame(s, 21, b - 6, 10, 4)
    else:
        for x, y in ((12, b - 6), (16, b - 7), (20, b - 6), (14, b - 5)):
            s.px(x, y, hexcolor("#7d7683"))
            s.px(x + 1, y, hexcolor("#524c5a"))


@prop("campfire", "Campfire", "Camp and wilderness", "Stone-ringed campfire with lit and burnt-out variants.", (32, 32), (9, 5))
def campfire(s: Sprite):
    logs(s, True)
    s.outline()


@prop("campfire-out", "Burnt-out campfire", "Camp and wilderness", "The same campfire after it has burnt out.", (32, 32), (9, 5), variant_of="campfire", variant_note="Unlit state of the campfire.")
def campfire_out(s: Sprite):
    logs(s, False)
    s.outline()


def chest(s: Sprite, state: str):
    b = base_row(s)
    w, br = M["wood"], M["brass"]
    s.box(3, b - 12, 28, b, 4, M["wood_pale"], w)  # base body
    s.hline(4, 27, b - 4, w.dark)
    if state == "open":
        s.poly([(3, b - 13), (28, b - 13), (26, b - 24), (5, b - 24)], w.dark)
        s.poly([(6, b - 14), (25, b - 14), (24, b - 22), (7, b - 22)], w.deep)
        s.hline(5, 26, b - 24, w.light)
        s.rect(5, b - 12, 26, b - 10, hexcolor("#1e1620"))
        for x, y in ((8, b - 11), (12, b - 12), (16, b - 11), (20, b - 12), (23, b - 11)):
            s.ellipse(x - 2, y - 2, x + 2, y + 1, br.base)
            s.px(x - 1, y - 1, br.hi)
        s.rect(4, b - 13, 27, b - 12, br.base)
    else:
        s.box(3, b - 22, 28, b - 11, 3, M["wood_pale"], w)
    for cx, cy in ((3, b - 22), (28, b - 22)):
        s.px(cx, cy, (0, 0, 0, 0))
        s.rect(3, b - 22, 28, b - 20, w.light)
        s.hline(4, 27, b - 22, w.hi)
        s.hline(3, 28, b - 12, w.deep)
    for x in (7, 24):
        s.vline(x, b - 22 if state != "open" else b - 12, b, br.base)
        s.vline(x + 1, b - 22 if state != "open" else b - 12, b, br.dark)
    s.rect(3, b - 13, 28, b - 11, br.base) if state != "open" else None
    s.hline(3, 28, b - 13 if state != "open" else b - 12, br.light)
    s.rect(14, b - 15, 17, b - 9, br.light)
    if state == "locked":
        s.rect(15, b - 13, 16, b - 10, M["iron"].deep)
        s.rect(13, b - 18, 18, b - 14, M["iron"].base)
        s.hline(14, 17, b - 19, M["iron"].light)
        s.vline(14, b - 19, b - 15, M["iron"].light)
        s.vline(17, b - 19, b - 15, M["iron"].light)
    else:
        s.rect(15, b - 12, 16, b - 11, br.deep)
    s.outline()


@prop("chest-closed", "Treasure chest", "Treasure and quest", "Banded wooden chest; closed, open and locked states share one footprint.", (32, 32), (13, 6), tags=("chest", "theme", "quest"))
def chest_closed(s: Sprite):
    chest(s, "closed")


@prop("chest-open", "Treasure chest (open)", "Treasure and quest", "Opened chest showing gold, for after a reward is claimed.", (32, 32), (13, 6), variant_of="chest-closed", variant_note="Open state.", tags=("chest", "theme", "quest"))
def chest_open(s: Sprite):
    chest(s, "open")


@prop("chest-locked", "Treasure chest (locked)", "Treasure and quest", "Chest with an iron padlock for key-item puzzles.", (32, 32), (13, 6), variant_of="chest-closed", variant_note="Locked state.", tags=("chest",))
def chest_locked(s: Sprite):
    chest(s, "locked")


@prop("yoga-mat", "Yoga mat", "Home and training", "Unrolled yoga mat with a rolled end; floor decoration (walkable).", (32, 32), None, tags=("theme",))
def yoga_mat(s: Sprite):
    b = base_row(s)
    v = M["violet"]
    s.poly([(4, b - 6), (24, b - 10), (28, b - 4), (8, b), (4, b - 2)], v.base)
    s.poly([(4, b - 6), (24, b - 10), (25, b - 8), (6, b - 3)], v.light)
    s.line([(8, b), (28, b - 4)], v.dark, 1)
    s.ellipse(2, b - 8, 8, b - 1, v.dark)
    s.ellipse(3, b - 7, 6, b - 3, v.base)
    s.ellipse(4, b - 6, 5, b - 4, v.deep)
    for i in range(3):
        s.line([(10 + i * 5, b - 5 - i), (12 + i * 5, b - 2 - i)], v.light)
    s.outline()


@prop("trash-can", "Metal trash can", "Streets and town", "Lidded metal bin for streets, schools and alleys.", (32, 32), (8, 5))
def trash(s: Sprite):
    b = base_row(s)
    m = M["steel"]
    s.column(8, 23, b - 17, b, m)
    s.ellipse(7, b - 23, 24, b - 17, m.hi)
    s.ellipse(8, b - 22, 23, b - 18, m.light)
    s.rect(14, b - 25, 17, b - 23, M["iron"].base)
    s.hline(14, 17, b - 26, M["iron"].light)
    for x in (11, 15, 19):
        s.vline(x, b - 14, b - 3, m.dark)
    s.hline(8, 23, b - 5, m.deep)
    s.outline()


@prop("planter-box", "Flower planter", "Gardens and town", "Wooden window/garden planter with mixed flowers.", (32, 32), (12, 5))
def planter(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    for cx, top, col in ((8, b - 18, "#e8567a"), (15, b - 23, "#f0c63e"), (22, b - 17, "#9a6ae0"), (12, b - 14, "#ffffff"), (19, b - 15, "#f08a3a")):
        s.vline(cx, top + 3, b - 8, M["leaf"].base)
        for dx, dy in ((0, 0), (-2, 1), (2, 1), (0, 3), (0, -2)):
            s.px(cx + dx, top + dy, hexcolor(col))
        s.px(cx, top + 1, hexcolor("#f6e08a"))
        s.px(cx + 1, top + 5, M["leaf"].light)
        s.px(cx - 1, top + 6, M["leaf"].light)
    s.block(3, b - 10, 28, b, w)
    s.hline(4, 27, b - 10, M["soil"].base)
    s.hline(3, 28, b - 6, w.dark)
    s.outline()


@prop("gravestone", "Gravestone", "Graveyard and ruins", "Rounded stone marker with a cross; graveyards, ruins and ghost quests.", (32, 32), (9, 5))
def grave(s: Sprite):
    b = base_row(s)
    st = M["stone"]
    s.ellipse(6, b - 6, 25, b, M["soil"].base)
    s.poly([(9, b - 3), (9, b - 20), (11, b - 24), (16, b - 26), (21, b - 24), (23, b - 20), (23, b - 3)], st.base)
    s.vline(10, b - 21, b - 4, st.light)
    s.vline(22, b - 20, b - 4, st.dark)
    s.rect(15, b - 22, 16, b - 12, st.deep)
    s.rect(12, b - 19, 19, b - 18, st.deep)
    s.hline(9, 23, b - 3, st.dark)
    s.outline()


@prop("signpost-wood", "Wooden signpost", "Signs and markers", "Two-arrow wooden direction post for crossroads and trails.", (32, 64), (4, 4), under=(14, 26))
def signpost(s: Sprite):
    b = base_row(s)
    w = M["wood_dark"]
    s.column(14, 17, b - 50, b, w)
    for y, left in ((b - 46, True), (b - 32, False)):
        r = M["wood_pale"]
        if left:
            s.poly([(2, y + 5), (7, y), (26, y), (26, y + 10), (7, y + 10)], r.base)
            s.hline(7, 26, y, r.hi)
            s.hline(7, 26, y + 10, r.dark)
        else:
            s.poly([(5, y), (24, y), (29, y + 5), (24, y + 10), (5, y + 10)], r.base)
            s.hline(5, 24, y, r.hi)
            s.hline(5, 24, y + 10, r.dark)
        s.hline(9, 22, y + 4, r.dark)
        s.hline(9, 18, y + 6, r.dark)
    s.ellipse(11, b - 3, 20, b, M["soil"].base)
    s.outline()


@prop("mascot-trophy", "School mascot trophy", "Demo theme and quest items", "The ugly six-legged school mascot trophy on a brass plinth; the quest MacGuffin.", (32, 32), (8, 5), tags=("theme", "quest"))
def mascot(s: Sprite):
    b = base_row(s)
    br = M["brass"]
    s.block(7, b - 6, 24, b, M["wood_dark"])
    s.rect(9, b - 4, 22, b - 3, br.base)
    s.rect(8, b - 8, 23, b - 6, br.base)
    s.hline(8, 23, b - 8, br.hi)
    body = M["orange"]
    from pixelkit import Ramp
    mustard = Ramp("#d7a336")
    for x in (7, 11, 20, 24):
        s.line([(x, b - 11), (x + (-2 if x < 16 else 2), b - 9)], mustard.deep, 2)
    for x in (9, 22):
        s.line([(x, b - 12), (x + (-3 if x < 16 else 3), b - 14)], mustard.deep, 2)
    s.ellipse(8, b - 22, 23, b - 9, mustard.base)
    s.ellipse(9, b - 21, 18, b - 13, mustard.light)
    s.ellipse(10, b - 20, 14, b - 17, mustard.hi)
    s.poly([(10, b - 22), (11, b - 27), (14, b - 22)], mustard.dark)
    s.poly([(17, b - 22), (20, b - 27), (21, b - 22)], mustard.dark)
    for ex in (12, 19):
        s.ellipse(ex - 3, b - 20, ex + 2, b - 15, hexcolor("#fffaf0"))
        s.rect(ex - 1, b - 18, ex, b - 16, hexcolor("#2a2233"))
    s.hline(13, 18, b - 12, hexcolor("#7b3b2a"))
    s.px(15, b - 13, hexcolor("#fff2d6")), s.px(17, b - 13, hexcolor("#fff2d6"))
    s.outline()


@prop("training-dummy", "Fencing training dummy", "Home and training", "Straw-stuffed target dummy on a post for fencing and combat training.", (32, 64), (7, 5), under=(11, 28), tags=("theme",))
def dummy(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.column(14, 17, b - 40, b - 2, w)
    s.rect(7, b - 4, 24, b, w.dark)
    s.hline(7, 24, b - 4, w.light)
    s.rect(4, b - 36, 27, b - 32, w.dark)
    s.hline(4, 27, b - 36, w.light)
    sack = M["cloth"]
    s.ellipse(7, b - 40, 24, b - 14, sack.base)
    s.ellipse(8, b - 39, 17, b - 22, sack.light)
    s.ellipse(11, b - 34, 20, b - 24, M["red"].base)
    s.ellipse(13, b - 32, 18, b - 26, M["white"].base)
    s.ellipse(14, b - 31, 17, b - 27, M["red"].base)
    s.hline(8, 23, b - 20, sack.dark)
    s.ellipse(10, b - 51, 21, b - 39, sack.base)
    s.ellipse(11, b - 50, 17, b - 44, sack.hi)
    s.rect(11, b - 47, 14, b - 46, M["black"].base), s.rect(17, b - 47, 20, b - 46, M["black"].base)
    for x in (5, 25):
        for dy in (0, 1, 2):
            s.px(x - 1 + dy % 2, b - 34 + dy, M["straw"].base)
    s.line([(8, b - 40), (9, b - 43)], M["straw"].base), s.line([(22, b - 40), (23, b - 43)], M["straw"].base)
    s.outline()


@prop("fencing-rack", "Fencing rack", "Home and training", "Floor rack holding foils with a fencing mask; sports halls and the demo's hero.", (64, 32), (24, 5), tags=("theme",))
def fencing_rack(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.block(6, b - 8, 57, b - 5, w)
    s.rect(6, b - 5, 9, b, w.dark), s.rect(54, b - 5, 57, b, w.dark)
    s.rect(6, b - 22, 9, b - 8, w.base), s.rect(54, b - 22, 57, b - 8, w.base)
    s.hline(6, 57, b - 22, w.light)
    s.hline(6, 57, b - 15, w.dark)
    for i, x in enumerate((14, 21, 28, 35)):
        s.line([(x, b - 7), (x - 1, b - 22)], M["steel"].light)
        s.vline(x + 1, b - 20, b - 8, M["steel"].dark)
        s.ellipse(x - 3, b - 12, x + 3, b - 9, M["brass"].base)
        s.rect(x - 1, b - 9, x + 1, b - 7, M["red"].base if i % 2 else M["blue"].base)
    mask = M["steel"]
    s.ellipse(43, b - 22, 54, b - 8, mask.base)
    s.ellipse(44, b - 21, 49, b - 14, mask.hi)
    for x in range(45, 53, 2):
        s.vline(x, b - 20, b - 11, mask.dark)
    s.hline(44, 53, b - 15, mask.deep)
    s.outline()


@prop("wheelbarrow", "Wheelbarrow", "Farm and camp", "Single-wheel garden barrow with a load of earth.", (32, 32), (11, 6))
def barrow(s: Sprite):
    b = base_row(s)
    s.poly([(4, b - 16), (23, b - 16), (20, b - 6), (8, b - 6)], M["green"].base)
    s.poly([(4, b - 16), (23, b - 16), (22, b - 13), (5, b - 13)], M["green"].light)
    s.ellipse(5, b - 19, 22, b - 14, M["soil"].base)
    s.ellipse(7, b - 18, 20, b - 15, M["soil"].light)
    s.line([(22, b - 12), (29, b - 17)], M["wood"].base, 2)
    s.line([(8, b - 8), (3, b - 4)], M["wood"].base, 2)
    s.ellipse(18, b - 9, 27, b, M["iron"].base)
    s.ellipse(20, b - 7, 25, b - 2, M["steel"].light)
    s.px(22, b - 5, M["iron"].deep)
    s.rect(10, b - 6, 12, b, M["wood_dark"].base)
    s.outline()


@prop("beehive-skep", "Straw beehive", "Farm and camp", "Woven straw skep on a stand; farms and cottages.", (32, 32), (7, 5))
def beehive(s: Sprite):
    b = base_row(s)
    st = M["straw"]
    s.rect(6, b - 7, 25, b - 4, M["wood"].base)
    s.rect(8, b - 4, 10, b, M["wood_dark"].base), s.rect(21, b - 4, 23, b, M["wood_dark"].base)
    rows = [(8, 5), (10, 8), (10, 9), (9, 10), (7, 9)]
    for i, (half, h) in enumerate(((11, 6), (9, 5), (8, 5), (6, 4), (4, 3))):
        y = b - 8 - i * 4
        s.rect(16 - half, y - 3, 16 + half - 1, y, st.base if i % 2 else st.light)
        s.hline(16 - half, 16 + half - 1, y, st.dark)
    s.rect(11, b - 11, 15, b - 8, hexcolor("#2a2233"))
    s.ellipse(21, b - 26, 23, b - 24, M["yellow"].base)
    s.px(22, b - 25, M["black"].base)
    s.outline()


@prop("bedroll", "Camp bedroll", "Camp and wilderness", "Rolled-out blanket and pillow roll; walkable floor decoration for camps.", (32, 32), None)
def bedroll(s: Sprite):
    b = base_row(s)
    bl = M["blue"]
    s.poly([(4, b - 4), (22, b - 12), (29, b - 6), (11, b)], bl.base)
    s.poly([(4, b - 4), (22, b - 12), (24, b - 10), (7, b - 3)], bl.light)
    s.line([(11, b), (29, b - 6)], bl.dark)
    s.ellipse(21, b - 16, 28, b - 8, M["cream"].base)
    s.ellipse(22, b - 15, 26, b - 11, M["cream"].hi)
    for i in range(3):
        s.line([(9 + i * 5, b - 5 - i * 2), (12 + i * 5, b - 2 - i * 2)], bl.deep)
    s.outline()


@prop("crystal-cluster", "Glow crystal cluster", "Fantasy and dungeon", "Violet and cyan crystal cluster for caves and shrines; baked glow tips.", (32, 32), (9, 5), tags=("cave",))
def crystals(s: Sprite):
    b = base_row(s)
    s.ellipse(4, b - 6, 27, b, M["stone"].dark)
    s.ellipse(6, b - 6, 25, b - 2, M["stone"].base)
    for pts, ramp in (([(7, b - 3), (9, b - 16), (13, b - 4)], M["violet"]),
                      ([(12, b - 2), (16, b - 26), (21, b - 3)], M["violet"]),
                      ([(19, b - 3), (23, b - 18), (27, b - 3)], M["teal"]),
                      ([(10, b - 3), (12, b - 10), (15, b - 3)], M["teal"])):
        s.poly(pts, ramp.base)
        s.line([pts[0], pts[1]], ramp.hi)
        s.line([pts[1], pts[2]], ramp.dark)
        s.px(pts[1][0], pts[1][1], hexcolor("#ffffff"))
    s.outline()


@prop("newspaper-stand", "Newspaper stand", "Streets and town", "Coin-op newspaper box on legs for town streets.", (32, 32), (9, 5))
def news(s: Sprite):
    b = base_row(s)
    y = M["yellow"]
    s.rect(8, b - 5, 10, b, M["iron"].base), s.rect(21, b - 5, 23, b, M["iron"].base)
    s.block(6, b - 22, 25, b - 4, y)
    s.rect(9, b - 20, 22, b - 13, M["glass"].base)
    s.hline(9, 22, b - 20, M["glass"].hi)
    s.rect(11, b - 19, 20, b - 14, M["cream"].base)
    s.hline(12, 19, b - 18, M["black"].base), s.hline(12, 17, b - 16, M["black"].dark)
    s.rect(14, b - 11, 17, b - 9, M["iron"].dark)
    s.hline(7, 24, b - 5, y.deep)
    s.outline()


@prop("garden-gnome", "Garden gnome", "Gardens and town", "Smiling garden gnome in a red cap; a cosmetic street and garden prop.", (32, 32), (6, 4))
def gnome(s: Sprite):
    b = base_row(s)
    s.ellipse(11, b - 3, 21, b, M["stone"].base)
    s.rect(11, b - 14, 20, b - 3, M["blue"].base)
    s.rect(11, b - 14, 13, b - 3, M["blue"].light)
    s.rect(11, b - 9, 20, b - 8, M["black"].base)
    s.hline(15, 16, b - 9, M["brass"].base)
    s.ellipse(11, b - 20, 20, b - 12, hexcolor("#f0c7a0"))
    s.ellipse(12, b - 11, 19, b - 5, M["white"].base)
    s.rect(14, b - 17, 15, b - 16, M["black"].base), s.rect(17, b - 17, 18, b - 16, M["black"].base)
    s.px(16, b - 15, hexcolor("#e08a7a")), s.px(15, b - 15, hexcolor("#e08a7a"))
    s.poly([(10, b - 18), (16, b - 27), (22, b - 18)], M["red"].base)
    s.poly([(10, b - 18), (16, b - 27), (14, b - 18)], M["red"].light)
    s.hline(10, 21, b - 18, M["red"].dark)
    s.outline()


@prop("bbq-grill", "Kettle grill", "Streets and town", "Round red kettle grill on legs for picnics and town squares.", (32, 32), (9, 5))
def grill(s: Sprite):
    b = base_row(s)
    for x in (7, 22):
        s.line([(x + 1, b - 10), (x - 1 if x < 16 else x + 3, b)], M["iron"].base, 2)
    s.line([(15, b - 10), (15, b)], M["iron"].base, 2)
    s.ellipse(4, b - 22, 27, b - 8, M["red"].base)
    s.ellipse(5, b - 21, 17, b - 12, M["red"].light)
    s.ellipse(6, b - 20, 12, b - 15, M["red"].hi)
    s.hline(5, 26, b - 14, M["red"].dark)
    s.ellipse(4, b - 17, 27, b - 11, M["red"].dark)
    s.ellipse(5, b - 17, 26, b - 12, M["red"].base)
    s.rect(14, b - 25, 17, b - 22, M["iron"].base)
    s.ellipse(12, b - 27, 19, b - 24, M["wood"].base)
    s.outline()


@prop("cooler-box", "Picnic cooler", "Streets and town", "Red-and-white picnic cooler for camps, beaches and street scenes.", (32, 32), (10, 5))
def cooler(s: Sprite):
    b = base_row(s)
    s.block(4, b - 17, 27, b, M["red"])
    s.rect(4, b - 17, 27, b - 11, M["white"].base)
    s.hline(4, 27, b - 17, M["white"].hi)
    s.hline(4, 27, b - 11, M["red"].deep)
    s.hline(4, 27, b - 12, M["white"].dark)
    s.rect(11, b - 21, 20, b - 18, M["iron"].light)
    s.rect(12, b - 20, 19, b - 19, M["black"].base)
    s.rect(11, b - 9, 20, b - 4, M["cream"].base)
    s.line([(13, b - 8), (18, b - 5)], M["blue"].base)
    s.px(14, b - 6, M["yellow"].base)
    s.outline()


@prop("traffic-cone", "Traffic cone", "Streets and town", "Orange cone with reflective band; roadworks and barriers.", (32, 32), (6, 4))
def cone(s: Sprite):
    b = base_row(s)
    s.rect(7, b - 3, 24, b, M["black"].base)
    s.hline(7, 24, b - 3, M["black"].light)
    s.poly([(10, b - 3), (21, b - 3), (17, b - 26), (14, b - 26)], M["orange"].base)
    s.poly([(10, b - 3), (14, b - 3), (14, b - 26)], M["orange"].light)
    s.poly([(12, b - 13), (19, b - 13), (18, b - 17), (13, b - 17)], M["white"].base)
    s.line([(18, b - 4), (16, b - 25)], M["orange"].dark)
    s.outline()


@prop("sandwich-board", "A-frame sign", "Signs and markers", "Chalk-style A-frame sandwich board with a potion pictogram; shops and cafes.", (32, 32), (10, 4))
def sandwich(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.poly([(7, b), (10, b - 22), (21, b - 22), (24, b)], w.dark)
    s.poly([(9, b - 2), (11, b - 20), (20, b - 20), (22, b - 2)], M["black"].base)
    s.hline(11, 20, b - 20, M["black"].light)
    s.rect(13, b - 17, 18, b - 16, M["cream"].base)
    s.rect(14, b - 15, 17, b - 14, M["cream"].dark)
    s.ellipse(12, b - 13, 19, b - 5, M["pink"].base)
    s.ellipse(13, b - 12, 16, b - 8, M["pink"].hi)
    s.rect(14, b - 20, 17, b - 17, M["cream"].base)
    s.outline()


@prop("bicycle-rack", "Bicycle rack", "Streets and town", "Four-hoop metal bike rack for schools and shops.", (64, 32), (22, 3))
def bike_rack(s: Sprite):
    b = base_row(s)
    m = M["steel"]
    s.rect(6, b - 2, 57, b, M["iron"].base)
    for x in (10, 24, 38, 52):
        s.line([(x - 4, b - 2), (x - 4, b - 14), (x - 2, b - 18), (x + 3, b - 18), (x + 5, b - 14), (x + 5, b - 2)], m.base, 2)
        s.line([(x - 4, b - 14), (x - 2, b - 18), (x + 3, b - 18)], m.hi)
        s.vline(x + 5, b - 14, b - 3, m.dark)
    s.outline()


@prop("spellbook-lectern", "Spellbook lectern", "Fantasy and dungeon", "Wooden lectern with an open glowing book; libraries, shrines and wizard studies.", (32, 32), (8, 5))
def lectern(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.rect(11, b - 14, 20, b - 2, w.base)
    s.rect(11, b - 14, 12, b - 2, w.light)
    s.rect(8, b - 3, 23, b, w.dark)
    s.poly([(5, b - 17), (16, b - 14), (27, b - 17), (27, b - 25), (16, b - 22), (5, b - 25)], M["red"].dark)
    s.poly([(6, b - 18), (16, b - 15), (16, b - 22), (6, b - 24)], M["cream"].base)
    s.poly([(16, b - 15), (26, b - 18), (26, b - 24), (16, b - 22)], M["cream"].light)
    for y in (b - 21, b - 19):
        s.hline(8, 14, y, M["wood_dark"].light)
        s.hline(18, 24, y - 1, M["wood_dark"].light)
    for x, y in ((16, b - 25), (12, b - 27), (21, b - 26)):
        s.px(x, y, hexcolor("#b8f0ff")), s.px(x, y + 1, hexcolor("#6fc8e8"))
    s.outline()


@prop("water-trough", "Water trough", "Farm and camp", "Wooden animal trough filled with water; stables, farms and wells.", (64, 32), (24, 5))
def trough(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.rect(8, b - 5, 11, b, w.dark), s.rect(52, b - 5, 55, b, w.dark)
    s.box(4, b - 16, 59, b - 4, 7, M["wood_pale"], w)
    s.rect(6, b - 15, 57, b - 11, M["blue"].base)
    s.hline(6, 57, b - 15, M["glass"].hi)
    for x in (12, 26, 41, 49):
        s.hline(x, x + 3, b - 13, M["glass"].light)
    s.vline(18, b - 9, b - 5, w.dark), s.vline(32, b - 9, b - 5, w.dark), s.vline(46, b - 9, b - 5, w.dark)
    s.outline()
