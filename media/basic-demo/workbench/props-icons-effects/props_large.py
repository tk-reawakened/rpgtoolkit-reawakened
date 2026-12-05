"""Wide and tall world props (64 x 32, 64 x 64, 32 x 64)."""
from __future__ import annotations

from pixelkit import MATERIALS as M, Ramp, Sprite, hexcolor
from propkit import base_row, crate_block, flame, prop


@prop("bench-park", "Park bench", "Streets and town", "Wooden slat bench with iron ends for parks, stations and schools.", (64, 32), (24, 4))
def park_bench(s: Sprite):
    b = base_row(s)
    w, i = M["wood"], M["iron"]
    for x in (8, 51):
        s.rect(x, b - 12, x + 3, b, i.base)
        s.vline(x, b - 12, b, i.light)
        s.rect(x - 1, b - 22, x + 4, b - 20, i.base)
        s.vline(x + 1, b - 22, b - 12, i.base)
    for y in (b - 22, b - 18, b - 14):
        s.block(6, y, 57, y + 2, w)
    s.block(6, b - 10, 57, b - 7, M["wood_pale"])
    s.hline(6, 57, b - 7, w.dark)
    s.outline()


@prop("table-picnic", "Picnic table", "Streets and town", "Table with attached benches for parks, schoolyards and camps.", (64, 32), (24, 5))
def picnic(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.block(10, b - 24, 53, b - 18, M["wood_pale"])
    s.hline(10, 53, b - 24, M["wood_pale"].hi)
    for y in (b - 21,):
        s.hline(11, 52, y, w.dark)
    for x in (14, 46):
        s.line([(x, b - 17), (x - 6, b)], w.dark, 2)
        s.line([(x + 1, b - 17), (x + 7, b)], w.dark, 2)
    s.block(4, b - 12, 59, b - 8, w)
    s.hline(4, 59, b - 8, w.dark)
    s.block(16, b - 8, 47, b - 6, M["wood_dark"])
    s.outline()


@prop("notice-board", "Notice board", "Signs and markers", "Roofed cork notice board with pinned papers for towns, schools and guilds.", (64, 64), (22, 4), under=(26, 34))
def notice(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.rect(9, b - 40, 12, b, w.dark), s.rect(51, b - 40, 54, b, w.dark)
    s.vline(9, b - 40, b, w.light)
    s.block(6, b - 48, 57, b - 40, M["red"])
    s.poly([(4, b - 48), (31, b - 56), (59, b - 48)], M["red"].dark)
    s.poly([(6, b - 49), (31, b - 55), (57, b - 49)], M["red"].base)
    s.hline(6, 57, b - 40, M["red"].deep)
    s.block(10, b - 38, 53, b - 14, M["wood_pale"])
    s.rect(12, b - 36, 51, b - 16, hexcolor("#b98552"))
    s.hline(12, 51, b - 16, hexcolor("#8a5e38"))
    for (x0, y0, x1, y1, c) in ((14, b - 34, 24, b - 22, "#f5f0dd"), (27, b - 35, 36, b - 27, "#ffe99a"),
                                  (39, b - 34, 49, b - 20, "#f5f0dd"), (27, b - 25, 37, b - 18, "#cfeaf5")):
        s.rect(x0, y0, x1, y1, hexcolor(c))
        s.hline(x0, x1, y1, hexcolor("#c4b996"))
        s.px((x0 + x1) // 2, y0 + 1, M["red"].base)
        for k in range(2, y1 - y0 - 1, 3):
            s.hline(x0 + 2, x1 - 2 - (k % 2) * 2, y0 + k + 1, hexcolor("#7a7266"))
    s.outline()


@prop("stall-market", "Market stall", "Streets and town", "Striped-awning market stall with produce crates; markets, festivals and shops.", (64, 64), (24, 6), under=(26, 38))
def stall(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.rect(6, b - 40, 8, b, w.dark), s.rect(55, b - 40, 57, b, w.dark)
    s.box(4, b - 18, 59, b, 5, M["wood_pale"], w)
    s.hline(5, 58, b - 8, w.dark)
    for x, col in zip(range(8, 56, 8), ("#e8567a", "#f0c63e", "#58a04a", "#f08a3a", "#8a5fc9", "#e8567a")):
        for dx, dy in ((0, 0), (3, 1), (1, 2), (4, 3)):
            s.ellipse(x + dx - 1, b - 24 + dy, x + dx + 2, b - 21 + dy, hexcolor(col))
            s.px(x + dx, b - 24 + dy, hexcolor("#ffffffaa".replace("aa", "")))
    s.rect(8, b - 19, 55, b - 18, w.deep)
    for i, x in enumerate(range(4, 60, 8)):
        c = M["red"] if i % 2 == 0 else M["white"]
        s.poly([(x, b - 46), (x + 8, b - 46), (x + 9, b - 38), (x - 1, b - 38)], c.base)
        s.rect(x + 1, b - 38, x + 7, b - 36, c.dark)
        s.px(x + 4, b - 35, c.dark)
    s.poly([(4, b - 46), (13, b - 54), (50, b - 54), (59, b - 46)], M["red"].dark)
    s.poly([(5, b - 46), (13, b - 53), (50, b - 53), (58, b - 46)], M["red"].base)
    for x in range(14, 52, 8):
        s.line([(x, b - 53), (x - 3, b - 46)], M["white"].base, 3)
    s.hline(13, 50, b - 54, M["red"].light)
    s.outline()


@prop("fountain-stone", "Stone fountain", "Streets and town", "Two-tier stone fountain with animated-look water; plazas and courtyards.", (64, 64), (24, 12), under=(8, 26))
def fountain(s: Sprite):
    b = base_row(s)
    st = M["stone"]
    wt = hexcolor("#6bc4e8")
    s.ellipse(4, b - 26, 59, b, st.dark)
    s.ellipse(4, b - 28, 59, b - 3, st.light)
    s.ellipse(7, b - 25, 56, b - 5, wt)
    s.ellipse(11, b - 22, 52, b - 9, hexcolor("#92dcf5"))
    s.ellipse(14, b - 19, 49, b - 12, wt)
    for x, y in ((18, b - 16), (40, b - 14), (45, b - 18), (23, b - 12)):
        s.hline(x, x + 4, y, hexcolor("#d8f6ff"))
    s.column(27, 36, b - 36, b - 12, st)
    s.ellipse(18, b - 42, 45, b - 30, st.light)
    s.ellipse(20, b - 40, 43, b - 31, wt)
    s.ellipse(23, b - 38, 40, b - 33, hexcolor("#92dcf5"))
    s.column(29, 34, b - 52, b - 36, st)
    s.ellipse(27, b - 55, 36, b - 50, st.hi)
    for dx in (-8, 0, 8):
        s.line([(31 + dx // 3, b - 54), (31 + dx, b - 44)], hexcolor("#d8f6ff"))
    s.px(30, b - 58, hexcolor("#d8f6ff")), s.px(33, b - 58, hexcolor("#d8f6ff"))
    s.outline()


@prop("well-stone", "Stone well", "Farm and camp", "Roofed stone well with bucket and rope; villages and farms.", (64, 64), (14, 8), under=(20, 30))
def well(s: Sprite):
    b = base_row(s)
    st, w = M["stone_warm"], M["wood"]
    s.rect(14, b - 36, 17, b - 10, w.dark), s.rect(46, b - 36, 49, b - 10, w.dark)
    s.vline(14, b - 36, b - 10, w.light)
    s.ellipse(12, b - 24, 51, b, st.dark)
    s.ellipse(12, b - 26, 51, b - 3, st.base)
    s.rect(12, b - 14, 51, b - 8, st.base)
    for x in range(14, 50, 7):
        s.vline(x, b - 25, b - 3, st.dark)
    s.ellipse(17, b - 24, 46, b - 12, hexcolor("#1f2a3a"))
    s.ellipse(19, b - 22, 44, b - 14, hexcolor("#2b4a66"))
    s.ellipse(12, b - 26, 51, b - 20, st.light) if False else None
    s.line([(32, b - 38), (32, b - 24)], M["cream"].dark)
    s.block(28, b - 24, 36, b - 17, w)
    s.hline(28, 36, b - 24, M["brass"].base)
    s.rect(11, b - 38, 52, b - 35, w.base)
    s.hline(11, 52, b - 38, w.hi)
    s.poly([(7, b - 36), (32, b - 54), (57, b - 36)], M["red"].dark)
    s.poly([(9, b - 37), (32, b - 52), (55, b - 37)], M["red"].base)
    s.poly([(9, b - 37), (32, b - 52), (30, b - 37)], M["red"].light)
    s.hline(7, 57, b - 36, M["red"].deep)
    s.outline()


@prop("cart-wooden", "Wooden cart", "Farm and camp", "Two-handled wooden hand cart with a big wheel; markets, farms and roads.", (64, 32), (24, 6))
def cart(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.line([(40, b - 10), (58, b - 15)], w.dark, 2)
    s.line([(40, b - 7), (58, b - 12)], w.base, 2)
    s.poly([(4, b - 23), (46, b - 23), (42, b - 7), (8, b - 7)], w.base)
    s.hline(4, 46, b - 23, w.hi)
    s.hline(5, 45, b - 24, w.light)
    for x in (11, 20, 29, 38):
        s.vline(x, b - 21, b - 9, w.dark)
    s.hline(7, 43, b - 9, w.dark)
    for x, y in ((12, b - 23), (20, b - 25), (28, b - 23), (36, b - 24)):
        s.ellipse(x - 3, y - 2, x + 3, y + 2, M["leaf"].base)
        s.px(x - 1, y - 1, M["leaf"].hi)
    s.ellipse(22, b - 15, 38, b + 0, M["wood_dark"].base)
    s.ellipse(24, b - 13, 36, b - 2, M["wood_pale"].base)
    s.ellipse(27, b - 10, 33, b - 5, M["iron"].base)
    s.line([(30, b - 13), (30, b - 2)], M["wood_dark"].base)
    s.line([(24, b - 8), (36, b - 8)], M["wood_dark"].base)
    s.outline()


@prop("tent-camp", "Camp tent", "Camp and wilderness", "Teal A-frame tent with a dark entrance and guy ropes; camps and festivals.", (64, 64), (22, 6), under=(18, 30))
def tent(s: Sprite):
    b = base_row(s)
    t = M["teal"]
    s.poly([(5, b), (32, b - 44), (59, b)], t.dark)
    s.poly([(7, b), (32, b - 42), (33, b)], t.base)
    s.poly([(7, b), (32, b - 42), (20, b)], t.light)
    s.poly([(32, b - 42), (33, b - 42), (57, b), (33, b)], t.dark)
    s.poly([(22, b), (32, b - 24), (42, b)], M["black"].base)
    s.poly([(25, b), (32, b - 18), (39, b)], hexcolor("#14111a"))
    s.line([(32, b - 44), (22, b)], M["cream"].base)
    s.line([(32, b - 44), (42, b)], M["cream"].dark)
    s.hline(5, 59, b, t.deep)
    s.rect(31, b - 49, 32, b - 44, M["wood"].base)
    s.poly([(33, b - 50), (41, b - 48), (33, b - 46)], M["red"].base)
    s.line([(5, b - 1), (3, b - 2)], M["cream"].dark), s.line([(59, b - 1), (61, b - 2)], M["cream"].dark)
    s.outline()


@prop("scarecrow", "Scarecrow", "Farm and camp", "Straw-hatted scarecrow on a post; fields and spooky harvest scenes.", (32, 64), (5, 4), under=(12, 28))
def scarecrow(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    s.column(14, 17, b - 44, b, w)
    s.rect(5, b - 33, 26, b - 30, w.base)
    s.hline(5, 26, b - 33, w.light)
    s.poly([(9, b - 35), (22, b - 35), (24, b - 14), (7, b - 14)], hexcolor("#c4553a"))
    for y in range(b - 33, b - 15, 4):
        s.hline(8, 23, y, hexcolor("#8a2f2f"))
    for x in range(9, 23, 4):
        s.vline(x, b - 35, b - 14, hexcolor("#8a2f2f"))
    s.poly([(7, b - 14), (24, b - 14), (22, b - 10), (9, b - 10)], M["blue"].dark)
    for x, side in ((6, -1), (25, 1)):
        for k in range(3):
            s.line([(x, b - 32), (x + side * (2 + k), b - 28 + k * 2)], M["straw"].base)
    s.ellipse(9, b - 49, 22, b - 36, hexcolor("#e8c898"))
    s.px(12, b - 44, M["black"].base), s.px(18, b - 44, M["black"].base)
    s.hline(12, 18, b - 40, M["black"].base)
    s.rect(7, b - 51, 24, b - 49, M["straw"].dark)
    s.poly([(11, b - 50), (14, b - 58), (18, b - 58), (21, b - 50)], M["straw"].base)
    s.hline(11, 21, b - 51, M["red"].base)
    s.outline()


@prop("statue-fencer", "Fencer statue", "Streets and town", "Stone statue of a duelist with raised foil on a plinth; plazas, schools and clubhouses.", (32, 64), (10, 6), under=(10, 30), tags=("theme",))
def statue(s: Sprite):
    b = base_row(s)
    st = M["stone"]
    s.block(5, b - 12, 26, b, st)
    s.rect(7, b - 14, 24, b - 12, st.light)
    s.hline(6, 25, b - 6, st.dark)
    s.rect(11, b - 20, 20, b - 14, st.dark)
    s.rect(11, b - 36, 20, b - 20, st.base)
    s.rect(11, b - 36, 13, b - 20, st.light)
    s.rect(18, b - 36, 20, b - 20, st.dark)
    s.ellipse(12, b - 47, 19, b - 37, st.base)
    s.ellipse(12, b - 47, 15, b - 42, st.light)
    s.line([(11, b - 34), (7, b - 28)], st.base, 3)
    s.line([(20, b - 34), (26, b - 42)], st.base, 3)
    s.line([(26, b - 42), (29, b - 58)], M["steel"].hi, 1)
    s.line([(25, b - 41), (28, b - 41)], M["brass"].base)
    s.hline(12, 19, b - 20, st.deep)
    s.hline(10, 21, b - 46, st.hi)
    s.outline()


@prop("banner-pole", "School banner pole", "Signs and markers", "Tall pole with a pennant flag; schools, guild halls and festival grounds.", (32, 64), (4, 4), under=(14, 28))
def banner(s: Sprite):
    b = base_row(s)
    s.column(14, 16, b - 54, b, M["iron"])
    s.ellipse(11, b - 4, 20, b, M["stone"].base)
    s.ellipse(13, b - 58, 17, b - 53, M["brass"].base)
    s.poly([(17, b - 52), (28, b - 46), (17, b - 36)], M["teal"].base)
    s.poly([(17, b - 52), (28, b - 46), (23, b - 49)], M["teal"].light)
    s.poly([(17, b - 36), (28, b - 46), (23, b - 43)], M["teal"].dark)
    s.poly(__import__("pixelkit").star_points(22, b - 44, 4, 1.6, 5), M["yellow"].base)
    s.outline()


@prop("brazier-standing", "Standing brazier", "Camp and wilderness", "Iron bowl brazier with a high flame; halls, shrines and camps (baked light).", (32, 64), (8, 5), under=(10, 24))
def brazier(s: Sprite):
    b = base_row(s)
    i = M["iron"]
    for x0, x1 in ((7, 14), (24, 17)):
        s.line([(x0 + 3, b - 26), (x1 if x1 < 16 else x1, b)], i.base, 2)
    s.line([(16, b - 26), (16, b)], i.base, 2)
    s.rect(9, b - 4, 22, b - 2, i.dark)
    s.poly([(4, b - 32), (27, b - 32), (22, b - 22), (9, b - 22)], i.base)
    s.poly([(4, b - 32), (27, b - 32), (26, b - 30), (5, b - 30)], i.light)
    s.hline(9, 22, b - 22, i.deep)
    s.ellipse(5, b - 35, 26, b - 29, hexcolor("#5a2b20"))
    flame(s, 16, b - 31, 24, 9)
    flame(s, 10, b - 31, 11, 4)
    flame(s, 22, b - 31, 13, 4)
    s.outline()


@prop("umbrella-table", "Cafe umbrella table", "Streets and town", "Round table with a striped umbrella and two chairs; cafes, patios and plazas.", (64, 64), (16, 6), under=(26, 34))
def umbrella(s: Sprite):
    b = base_row(s)
    s.rect(31, b - 44, 32, b - 8, M["iron"].base)
    for x in (12, 45):
        s.block(x, b - 14, x + 6, b - 11, M["wood"])
        s.rect(x, b - 11, x + 1, b, M["wood_dark"].base), s.rect(x + 5, b - 11, x + 6, b, M["wood_dark"].base)
        s.rect(x if x < 30 else x + 5, b - 22, x + 1 if x < 30 else x + 6, b - 14, M["wood_dark"].base)
    s.ellipse(14, b - 14, 49, b - 4, M["white"].dark)
    s.ellipse(14, b - 17, 49, b - 7, M["white"].base)
    s.ellipse(17, b - 15, 44, b - 9, M["white"].hi)
    s.rect(30, b - 7, 33, b - 2, M["iron"].base)
    s.rect(26, b - 3, 37, b, M["iron"].dark)
    s.poly([(2, b - 34), (32, b - 56), (61, b - 34)], M["blue"].dark)
    for i, (x0, x1) in enumerate(((2, 14), (14, 26), (26, 38), (38, 50), (50, 61))):
        c = M["white"] if i % 2 else M["blue"]
        s.poly([(32, b - 56), (x0, b - 34), (x1, b - 34)], c.base)
    s.hline(2, 61, b - 34, M["blue"].deep)
    for x in range(5, 60, 8):
        s.ellipse(x - 2, b - 35, x + 3, b - 32, M["blue"].base if (x // 8) % 2 else M["white"].dark)
    s.px(32, b - 58, M["brass"].base)
    s.outline()


@prop("fridge-drinks", "Potion drinks fridge", "Shops and cafes", "Glass-door drinks fridge stocked with glowing potion bottles; the demo shop's signature fixture.", (32, 64), (11, 6), under=(12, 30), tags=("theme",))
def fridge(s: Sprite):
    b = base_row(s)
    s.block(5, b - 52, 26, b, M["white"])
    s.rect(5, b - 52, 26, b - 46, M["teal"].base)
    s.hline(5, 26, b - 52, M["teal"].hi)
    s.hline(5, 26, b - 46, M["teal"].deep)
    s.rect(8, b - 44, 23, b - 7, M["black"].deep)
    s.rect(9, b - 43, 22, b - 8, hexcolor("#d8f2f4"))
    for y in (b - 31, b - 19):
        s.hline(9, 22, y, M["steel"].dark)
    cols = ("#e8567a", "#6fd05a", "#4a7fd0", "#f0c63e", "#a06ae0")
    for r, y in enumerate((b - 41, b - 29, b - 17)):
        for k, x in enumerate((11, 15, 19)):
            c = hexcolor(cols[(r * 2 + k) % 5])
            s.rect(x, y + 3, x + 2, y + 9, c)
            s.rect(x + 1, y, x + 1, y + 2, M["cream"].dark)
            s.px(x, y + 4, tone_light(c))
    s.rect(22, b - 40, 22, b - 14, M["steel"].light)
    s.rect(7, b - 3, 10, b, M["iron"].dark), s.rect(21, b - 3, 24, b, M["iron"].dark)
    s.outline()


def tone_light(c):
    from pixelkit import tone
    return tone(c, 0.3)


@prop("lockers-school", "School lockers", "Schools and offices", "Row of blue metal lockers with vents and handles; schools, gyms and clubhouses.", (32, 64), (12, 5), under=(14, 32), tags=("theme",))
def lockers(s: Sprite):
    b = base_row(s)
    bl = M["blue"]
    s.block(4, b - 52, 27, b, bl)
    s.vline(15, b - 52, b, bl.deep)
    s.vline(16, b - 52, b, bl.light)
    for x0 in (6, 18):
        for y in (b - 49, b - 30):
            for k in range(3):
                s.hline(x0 + 1, x0 + 7, y + k * 2, bl.deep)
        s.rect(x0 + 6, b - 24, x0 + 7, b - 18, M["steel"].base)
        s.px(x0 + 6, b - 24, M["steel"].hi)
    s.hline(4, 27, b - 4, bl.deep)
    s.hline(4, 27, b - 28, bl.deep)
    s.rect(9, b - 12, 11, b - 8, bl.dark)
    s.outline()


@prop("ladder-wood", "Wooden ladder", "Workshops and trades", "Free-standing wooden ladder with a rope tie; barns, wells, cellars and building sites.", (32, 64), (9, 3), under=(11, 30))
def ladder(s: Sprite):
    b = base_row(s)
    w = M["wood"]
    for x in (7, 22):
        s.rect(x, b - 52, x + 2, b, w.base)
        s.vline(x, b - 52, b, w.light), s.vline(x + 2, b - 52, b, w.dark)
    for y in range(b - 46, b - 2, 8):
        s.rect(9, y, 21, y + 1, w.dark)
        s.hline(9, 21, y - 1, w.light)
    s.rect(8, b - 3, 24, b - 1, M["wood_dark"].base) if False else None
    s.hline(21, 23, b - 54, M["cream"].dark)
    s.outline()


@prop("marker-rune-stone", "Rune marker stone", "Fantasy and dungeon", "Carved stone obelisk with softly glowing runes; shrines, ruins and trail markers.", (32, 64), (8, 5), under=(10, 30))
def rune_stone(s: Sprite):
    b = base_row(s)
    st = M["stone"]
    s.poly([(7, b), (9, b - 40), (16, b - 50), (23, b - 40), (25, b)], st.base)
    s.poly([(7, b), (9, b - 40), (16, b - 50), (16, b)], st.light)
    s.poly([(16, b - 50), (23, b - 40), (25, b), (16, b)], st.dark)
    s.hline(7, 25, b - 1, st.deep)
    glow = hexcolor("#6fe8f0")
    for pts in (((16, b - 40), (16, b - 32)), ((12, b - 36), (20, b - 36)), ((13, b - 28), (19, b - 20)), ((19, b - 28), (13, b - 20)), ((16, b - 17), (16, b - 11))):
        s.line(list(pts), glow)
    s.px(16, b - 44, hexcolor("#d8ffff"))
    s.outline()


def mascot_case(s: Sprite, filled: bool):
    b = base_row(s)
    w = M["wood"]
    s.block(6, b - 20, 57, b, w)
    s.hline(6, 57, b - 20, M["wood_pale"].hi)
    s.rect(9, b - 17, 54, b - 3, w.dark)
    s.rect(11, b - 15, 52, b - 5, w.base)
    s.vline(31, b - 17, b - 3, w.deep)
    s.rect(7, b - 22, 56, b - 20, M["brass"].base)
    s.rect(8, b - 48, 55, b - 22, M["glass"].base)
    s.rect(10, b - 46, 53, b - 24, hexcolor("#bfe9f2"))
    s.poly([(12, b - 46), (22, b - 46), (14, b - 24), (10, b - 24)], hexcolor("#e8fbff"))
    s.poly([(26, b - 46), (30, b - 46), (22, b - 24), (18, b - 24)], hexcolor("#d3f1f7"))
    s.rect(8, b - 48, 55, b - 47, M["brass"].base)
    s.rect(8, b - 48, 9, b - 22, M["brass"].light), s.rect(54, b - 48, 55, b - 22, M["brass"].dark)
    s.rect(10, b - 29, 53, b - 24, w.dark)
    s.rect(24, b - 29, 39, b - 24, M["red"].dark)
    if filled:
        mustard = Ramp("#d7a336")
        for x in (24, 28, 35, 39):
            s.line([(x, b - 36), (x + (-2 if x < 31 else 2), b - 31)], mustard.deep, 2)
        s.ellipse(25, b - 43, 38, b - 30, mustard.base)
        s.ellipse(26, b - 42, 33, b - 35, mustard.light)
        s.poly([(26, b - 43), (27, b - 47), (30, b - 43)], mustard.dark)
        s.poly([(33, b - 43), (36, b - 47), (38, b - 43)], mustard.dark)
        for ex in (28, 35):
            s.ellipse(ex - 2, b - 41, ex + 1, b - 37, hexcolor("#fffaf0"))
            s.px(ex, b - 39, hexcolor("#2a2233"))
        s.hline(29, 34, b - 33, hexcolor("#7b3b2a"))
    else:
        s.rect(27, b - 33, 36, b - 30, w.deep)
    s.outline()


@prop("case-mascot-display", "Mascot display case", "Demo theme and quest items", "School trophy case holding the mascot; the quest's return point.", (64, 64), (24, 6), under=(26, 34), tags=("theme", "quest"))
def case_filled(s: Sprite):
    mascot_case(s, True)


@prop("case-mascot-empty", "Mascot display case (empty)", "Demo theme and quest items", "The same trophy case with the mascot missing, for the start of the quest.", (64, 64), (24, 6), under=(26, 34), variant_of="case-mascot-display", variant_note="Empty state before the mascot is returned.", tags=("theme", "quest"))
def case_empty(s: Sprite):
    mascot_case(s, False)


@prop("phone-box", "Magic phone box", "Streets and town", "Glass-and-teal phone kiosk with a faint glow; town streets and fantasy-modern scenes.", (32, 64), (10, 6), under=(12, 34), tags=("theme",))
def phone_box(s: Sprite):
    b = base_row(s)
    t = M["teal"]
    s.block(6, b - 54, 25, b, t)
    s.rect(5, b - 56, 26, b - 52, t.light)
    s.hline(5, 26, b - 56, t.hi)
    s.rect(9, b - 51, 22, b - 49, M["white"].base)
    s.rect(11, b - 50, 20, b - 50, M["teal"].deep)
    s.rect(9, b - 46, 22, b - 6, M["glass"].base)
    s.rect(10, b - 45, 21, b - 7, hexcolor("#c9f0f6"))
    for y in (b - 36, b - 26, b - 16):
        s.hline(9, 22, y, t.base)
    s.vline(15, b - 46, b - 6, t.base), s.vline(16, b - 46, b - 6, t.dark)
    s.rect(18, b - 34, 20, b - 28, M["black"].base)
    s.px(19, b - 32, hexcolor("#6fe8f0"))
    s.hline(6, 25, b - 4, t.dark)
    s.outline()


@prop("dumpster", "Green dumpster", "Streets and town", "Green wheeled dumpster with a hinged lid; alleys and loading areas.", (64, 32), (24, 6))
def dumpster(s: Sprite):
    b = base_row(s)
    g = M["green"]
    s.rect(8, b - 3, 12, b, M["black"].base), s.rect(50, b - 3, 54, b, M["black"].base)
    s.block(4, b - 22, 59, b - 3, g)
    s.poly([(2, b - 26), (61, b - 26), (59, b - 22), (4, b - 22)], g.light)
    s.hline(2, 61, b - 26, g.hi)
    s.rect(5, b - 21, 58, b - 19, g.dark)
    for x in (16, 28, 40, 52):
        s.vline(x, b - 18, b - 5, g.dark)
    s.hline(4, 59, b - 5, g.deep)
    s.rect(14, b - 14, 24, b - 9, M["white"].base)
    s.line([(16, b - 12), (22, b - 12)], g.base)
    s.px(18, b - 11, g.dark), s.px(20, b - 11, g.dark)
    s.outline()
