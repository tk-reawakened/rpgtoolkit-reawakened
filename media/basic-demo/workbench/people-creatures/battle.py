"""Battle poses for the human roles (64x64 pictures, party facing west).

Each stance starts from the already chosen west standing and walking cells. The lower body comes
from a walking cel (front/back leg split), while the torso is leaned and shifted over those planted
feet. A crouch lowers only the upper body; the fall uses the widest walking stride before its quarter
turn, so the knees stay bent. Arms, weapons and effects are drawn on top with solid pixels, at chest
height rather than across the face. Hero and Mum keep their supplied walking art untouched; their
battle poses are derived from it.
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
def widest(walk):
    """The walking cel with the widest lower silhouette: the most front/back leg split."""
    def width(im):
        box = im.getchannel("A").crop((0, 52, im.width, im.height)).getbbox()
        return 0 if box is None else box[2] - box[0]
    return max(walk, key=width)


def weighted(cell, walk, cut, phase, lean_amount=0, dx=0, dy=0, crouch_rows=0):
    """Put the chosen legs under the torso, then lean or sink the torso over them.

    `cut` is the hip row. The lower body comes from walking cel `phase`; the upper body comes from
    `cell` and may lean, shift and sink. Nothing is scaled or rotated, and the feet stay on the cell.
    """
    out = canvas()
    upper = cell.crop((0, 0, cell.width, cut))
    if lean_amount:
        upper = lean(upper, lean_amount, top=cut)
    out.alpha_composite(upper, (CELL_X + dx, dy + crouch_rows))
    out.alpha_composite(walk[phase].crop((0, cut, walk[phase].width, walk[phase].height)), (CELL_X, cut))
    return out


def humans_poses(cell, c):
    """Return {stance: [64x64 frames]} for the west-facing standing `cell` and config `c`."""
    sleeve, skin, line = c["sleeve"], c["skin"], c["line"]
    sh = c.get("shoulder", (15, 31))
    walk = c.get("walk", [cell] * 4)
    cut = c.get("cut", 46)
    P = {}

    # rest: two quiet frames
    P["rest"] = [place(cell), place(breathe(cell))]

    def with_weapon(img, handpos, tip, kind):
        if kind == "foil":
            foil(img, handpos, tip)
        elif kind == "broom":
            broom(img, handpos, tip)
        elif kind == "phone":
            phone(img, handpos)
        elif kind == "parcel":
            parcel(img, handpos)

    kind = c.get("weapon")

    # fight: rear-loaded wind-up, a lunge over the forward leg, and a settle on the other leg.
    fight = []
    for phase, lean_amount, dx, hand, tip in (
        (1, 2, 0, (6, -6), (16, -18)),
        (0, -2, -1, (-11, 3), (-19, 2)),
        (2, -1, -1, (-8, 8), (-20, 14)),
    ):
        img = weighted(cell, walk, cut, phase, lean_amount, dx)
        sx = CELL_X + dx + sh[0] - 7
        hx, hy = sx + hand[0], sh[1] + hand[1]
        arm(img, (sx, sh[1] + 2), (hx, hy), sleeve, skin, line)
        with_weapon(img, (hx, hy), (max(4, sx + tip[0]), sh[1] + tip[1]), kind)
        fight.append(img)
    P["fight"] = fight

    # defend: braced strides with the torso sunk over bent knees and a low guard.
    defend = []
    for phase, rows, lean_amount, dx in ((0, 3, -1, -1), (2, 5, -2, -2)):
        img = weighted(cell, walk, cut, phase, lean_amount, dx, crouch_rows=rows)
        sx = CELL_X + dx + sh[0] - 7
        arm(img, (sx, sh[1] + 3 + rows), (sx - 7, sh[1] + 2 + rows), sleeve, skin, line)
        arc_guard(img, CELL_X - 5 + dx, 30 + rows, 58 + rows)
        defend.append(img)
    P["defend"] = defend

    # special: stable width, hands gather at chest height, effect beyond them and below the face.
    special = []
    for i in range(3):
        img = weighted(cell, walk, cut, 0, 1 if i else 0)
        sx = CELL_X + sh[0] - 7
        hand = (CELL_X + 3 - i * 2, sh[1] + 5)
        arm(img, (sx, sh[1] + 2), hand, sleeve, skin, line)
        arm(img, (sx + 5, sh[1] + 4), (hand[0] + 4, hand[1] + 2), sleeve, skin, line)
        c["fx"](img, i, (hand[0] + 1, hand[1]))
        special.append(img)
    P["special"] = special

    # die: hit reaction with the weight thrown back, a knee buckle, then a fall on the widest stride.
    a0 = flash(weighted(cell, walk, cut, 1, 3, 2), 0.35)
    a1 = weighted(cell, walk, cut, 0, 4, 2, crouch_rows=12)
    a2 = lying(widest(walk))
    P["die"] = [a0, a1, a2]
    return P
