"""Battle poses for the human roles (64x64 pictures, party facing west).

Poses are built from each person's west-facing standing cell with whole-pixel operations only:
shifts, row removal for crouching, a stepped lean, and a 90 degree turn for the fall. Raised
arms, weapons and effects are drawn on top with solid pixels. Hero and Mum keep their supplied
art untouched; their poses reuse the supplied standing frame.
"""
from PIL import Image, ImageDraw

W = H = 64
CELL_X = 16  # where the 32 px wide cell sits in the 64 px picture


def canvas():
    return Image.new("RGBA", (W, H), (0, 0, 0, 0))


def place(cell, dx=0, dy=0):
    c = canvas()
    c.alpha_composite(cell, (CELL_X + dx, dy)) if (CELL_X + dx) >= 0 and dy >= 0 else _paste_clipped(c, cell, CELL_X + dx, dy)
    return c


def _paste_clipped(c, cell, x, y):
    px = cell.load()
    cp = c.load()
    for j in range(cell.size[1]):
        for i in range(cell.size[0]):
            if px[i, j][3] and 0 <= x + i < W and 0 <= y + j < H:
                cp[x + i, y + j] = px[i, j]


def lean(cell, amount, top=41):
    """Shift rows above `top` sideways, most at the head: positive leans to the right (back, for west-facing)."""
    out = Image.new("RGBA", cell.size, (0, 0, 0, 0))
    src = cell.load()
    dst = out.load()
    for y in range(cell.size[1]):
        shift = round(amount * max(0, top - y) / top) if y < top else 0
        for x in range(cell.size[0]):
            p = src[x, y]
            if p[3] and 0 <= x + shift < cell.size[0]:
                dst[x + shift, y] = p
            elif p[3]:
                pass
    return out


def crouch(cell, rows, at=30):
    """Remove `rows` pixel rows at `at` and drop everything above, keeping the feet where they are."""
    out = Image.new("RGBA", cell.size, (0, 0, 0, 0))
    upper = cell.crop((0, 0, cell.size[0], at))
    lower = cell.crop((0, at + rows, cell.size[0], cell.size[1]))
    out.alpha_composite(upper, (0, rows))
    out.alpha_composite(lower, (0, at + rows))
    return out


def breathe(cell, top=40):
    """Sink the upper body one row, as a slow out-breath; it never moves anything above its start."""
    out = cell.copy()
    out.paste((0, 0, 0, 0), (0, 0, cell.size[0], top + 1))
    out.alpha_composite(cell.crop((0, 0, cell.size[0], top)), (0, 1))
    return out


def flash(img, amount=0.5):
    out = img.copy()
    px = out.load()
    for y in range(out.size[1]):
        for x in range(out.size[0]):
            r, g, b, a = px[x, y]
            if a:
                px[x, y] = (int(r + (255 - r) * amount), int(g + (255 - g) * amount), int(b + (255 - b) * amount), 255)
    return out


def lying(cell):
    """The standing cell turned 90 degrees clockwise so the figure lies on its back, feet towards the party."""
    t = cell.transpose(Image.ROTATE_270)  # 64 wide, 32 tall
    c = canvas()
    bbox = t.getbbox()
    px = t.load()
    # drop the lowest opaque row onto row 62
    dy = 62 - (bbox[3] - 1)
    for y in range(t.size[1]):
        for x in range(t.size[0]):
            if px[x, y][3] and 0 <= y + dy < H:
                c.putpixel((x, y + dy), px[x, y])
    return c


# ---- drawing on top -------------------------------------------------------------------------------
def arm(img, a, b, sleeve, skin, line, width=3):
    d = ImageDraw.Draw(img)
    d.line([a, b], fill=(*line, 255), width=width + 2)
    d.line([a, b], fill=(*sleeve, 255), width=width)
    hx, hy = b
    d.ellipse((hx - 2, hy - 2, hx + 1, hy + 1), fill=(*skin, 255), outline=(*line, 255))
    d.point((hx - 1, hy - 1), fill=(*skin, 255))
    d.point((hx, hy - 1), fill=(*skin, 255))
    d.point((hx - 1, hy), fill=(*skin, 255))
    d.point((hx, hy), fill=(*skin, 255))


def foil(img, hand, tip, guard=(222, 190, 90)):
    d = ImageDraw.Draw(img)
    d.line([hand, tip], fill=(30, 34, 52, 255), width=3)
    d.line([hand, tip], fill=(214, 222, 236, 255), width=1)
    gx, gy = hand
    d.line([(gx + 1, gy - 3), (gx + 1, gy + 3)], fill=(*guard, 255), width=1)
    d.point(tip, fill=(255, 255, 255, 255))


def broom(img, hand, tip):
    d = ImageDraw.Draw(img)
    d.line([hand, tip], fill=(40, 26, 20, 255), width=3)
    d.line([hand, tip], fill=(176, 126, 70, 255), width=1)
    x, y = tip
    d.rectangle((x - 3, y - 2, x + 1, y + 3), fill=(222, 190, 90, 255), outline=(40, 26, 20, 255))


def phone(img, hand, glow=(255, 120, 190)):
    x, y = hand
    d = ImageDraw.Draw(img)
    d.rectangle((x - 5, y - 6, x - 1, y + 1), fill=(36, 34, 52, 255), outline=(14, 12, 24, 255))
    d.rectangle((x - 4, y - 5, x - 2, y), fill=(*glow, 255))


def parcel(img, hand):
    x, y = hand
    d = ImageDraw.Draw(img)
    d.rectangle((x - 7, y - 6, x - 1, y), fill=(196, 150, 96, 255), outline=(70, 44, 28, 255))
    d.line([(x - 4, y - 6), (x - 4, y)], fill=(236, 220, 180, 255))
    d.line([(x - 7, y - 3), (x - 1, y - 3)], fill=(236, 220, 180, 255))


def spark(img, x, y, colour, size=1):
    d = ImageDraw.Draw(img)
    c = (*colour, 255)
    d.point((x, y), fill=c)
    for i in range(1, size + 1):
        for p in ((x + i, y), (x - i, y), (x, y + i), (x, y - i)):
            d.point(p, fill=c)


def bolt(img, pts, colour=(255, 236, 90), core=(255, 255, 220)):
    d = ImageDraw.Draw(img)
    d.line(pts, fill=(*colour, 255), width=3)
    d.line(pts, fill=(*core, 255), width=1)


def ring(img, cx, cy, r, colour, gaps=6):
    d = ImageDraw.Draw(img)
    d.arc((cx - r, cy - r, cx + r, cy + r), 0, 360, fill=(*colour, 255), width=1)


def plus(img, x, y, colour, big=False):
    d = ImageDraw.Draw(img)
    c = (*colour, 255)
    n = 2 if big else 1
    d.line([(x - n, y), (x + n, y)], fill=c)
    d.line([(x, y - n), (x, y + n)], fill=c)


def arc_guard(img, x, y0, y1, colour=(160, 214, 255), inner=(224, 244, 255)):
    d = ImageDraw.Draw(img)
    d.arc((x - 6, y0, x + 8, y1), 120, 240, fill=(*colour, 255), width=2)
    d.arc((x - 5, y0 + 1, x + 6, y1 - 1), 130, 230, fill=(*inner, 255), width=1)


# ---- poses -------------------------------------------------------------------------------------------
def humans_poses(cell, c):
    """Return {stance: [64x64 frames]} for the west-facing standing `cell` and config `c`."""
    sleeve, skin, line = c["sleeve"], c["skin"], c["line"]
    sh = c.get("shoulder", (15, 31))
    P = {}

    # rest: two quiet frames
    P["rest"] = [place(cell), place(breathe(cell))]

    # fight: wind-up, strike, recover
    def with_weapon(img, dx, handpos, tip, kind):
        if kind == "foil":
            foil(img, handpos, tip)
        elif kind == "broom":
            broom(img, handpos, tip)
        elif kind == "phone":
            phone(img, handpos)
        elif kind == "parcel":
            parcel(img, handpos)

    kind = c.get("weapon")
    f0 = place(lean(cell, 2), 1, 0)
    sx = CELL_X + 1 + sh[0]
    arm(f0, (sx, sh[1] + 2), (sx + 6, sh[1] - 6), sleeve, skin, line)
    with_weapon(f0, 1, (sx + 6, sh[1] - 6), (sx + 16, sh[1] - 18), kind)
    f1 = place(lean(cell, -2), -7, 0)
    sx = CELL_X - 7 + sh[0]
    arm(f1, (sx, sh[1] + 2), (sx - 11, sh[1] + 3), sleeve, skin, line)
    with_weapon(f1, -7, (sx - 11, sh[1] + 3), (sx - 19 if kind == "foil" else sx - 20, sh[1] + 2 if kind == "foil" else sh[1] - 1), kind)
    f2 = place(lean(cell, -1), -4, 0)
    sx = CELL_X - 4 + sh[0]
    arm(f2, (sx, sh[1] + 2), (sx - 8, sh[1] + 8), sleeve, skin, line)
    with_weapon(f2, -4, (sx - 8, sh[1] + 8), (sx - 20, sh[1] + 14), kind)
    P["fight"] = [f0, f1, f2]

    # defend: crouch behind a guard arc
    d0 = place(crouch(lean(cell, -1), 4))
    arm(d0, (CELL_X + sh[0] - 1, sh[1] + 6), (CELL_X + sh[0] - 9, sh[1] + 5), sleeve, skin, line)
    arc_guard(d0, CELL_X - 6, 22, 54)
    d1 = place(crouch(lean(cell, -2), 6), -1, 0)
    arm(d1, (CELL_X - 1 + sh[0] - 1, sh[1] + 8), (CELL_X - 1 + sh[0] - 10, sh[1] + 7), sleeve, skin, line)
    arc_guard(d1, CELL_X - 8, 22, 54)
    P["defend"] = [d0, d1]

    # special: arms up, effect builds
    s_frames = []
    for i in range(3):
        img = place(lean(cell, 1 if i else 0), 0, 0)
        reach = (-3 - i, -22 - 2 * i)
        arm(img, (CELL_X + sh[0] - 1, sh[1] + 1), (CELL_X + sh[0] + reach[0] - 1, sh[1] + reach[1] // 2 - 1), sleeve, skin, line)
        arm(img, (CELL_X + sh[0] + 2, sh[1] + 1), (CELL_X + sh[0] + reach[0] + 6, sh[1] + reach[1] // 2 - 2), sleeve, skin, line)
        c["fx"](img, i, (CELL_X + sh[0] + reach[0] + 2, sh[1] + reach[1] // 2 - 4))
        s_frames.append(img)
    P["special"] = s_frames

    # die: stagger, kneel, lie
    a0 = flash(place(lean(cell, 3), 3, 0), 0.35)
    a1 = place(crouch(lean(cell, 4), 13, 22), 5, 0)
    a2 = lying(cell)
    a2 = a2.transpose(Image.FLIP_LEFT_RIGHT) if False else a2
    P["die"] = [a0, a1, a2]
    return P
