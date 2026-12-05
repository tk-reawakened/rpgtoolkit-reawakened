"""Hand-composed chibi humans for the Epic 33 library (original procedural art).

Each person is a spec. `draw(spec, view, phase)` returns a 32x64 RGBA cell. Views are south, west,
east and north; east is the exact mirror of west. Phase 0 and 2 are standing, 1 and 3 are the two
steps of a four-frame walk. The last opaque row is y=62, the same baseline as the supplied Hero/Mum.
"""
from pixel import Mask, Pal, Sprite

INK = (22, 18, 34)
SKIN_EYE = (30, 24, 44)


def P(base, line=None, shade=None, light=None):
    return Pal(base, shade=shade, light=light, line=line or INK)


def skin_pal(base):
    return Pal(base, shade=tuple(int(v * 0.8) for v in base), light=tuple(min(255, int(v * 1.1 + 8)) for v in base),
               line=tuple(int(v * 0.42) for v in base))


# ------------------------------------------------------------------------------------------------
# hair and headwear: each returns nothing, paints into the sprite. `back` is painted before the head,
# `over` after the face.
# ------------------------------------------------------------------------------------------------

def hair_puffs(s, view, b, sp, layer):
    hp = P(sp["hair"], line=(14, 10, 20), light=(92, 66, 70), shade=(30, 20, 28))
    tie = P(sp["accent"], light=(255, 160, 200))
    if layer == "back":
        if view in ("south", "north"):
            s.part(Mask().ell(2, 5 + b, 29, 24 + b), hp)
        else:
            s.part(Mask().ell(9, 6 + b, 28, 26 + b), hp)
    else:
        if view == "south":
            s.part(Mask().ell(6, 7 + b, 25, 17 + b).sub(Mask().ell(10, 14 + b, 21, 25 + b)), hp)
            s.part(Mask().rect(9, 13 + b, 22, 15 + b).sub(Mask().ell(11, 15 + b, 20, 22 + b)), hp)
            s.part(Mask().ell(1, 6 + b, 7, 13 + b), hp).part(Mask().ell(24, 6 + b, 30, 13 + b), hp)
            s.part(Mask().rect(7, 12 + b, 8, 14 + b), tie).part(Mask().rect(23, 12 + b, 24, 14 + b), tie)
        elif view == "north":
            s.part(Mask().ell(3, 6 + b, 28, 25 + b), hp, inner=True)
            s.part(Mask().rect(15, 8 + b, 16, 24 + b), hp)
            s.part(Mask().ell(13, 21 + b, 19, 24 + b), tie)
            s.paint([(12, 14 + b), (19, 11 + b), (9, 18 + b), (22, 18 + b), (15, 20 + b)], (72, 52, 56))
        else:
            s.part(Mask().ell(11, 6 + b, 28, 25 + b), hp, inner=True)
            s.part(Mask().ell(6, 7 + b, 22, 15 + b), hp)
            s.part(Mask().rect(7, 13 + b, 11, 15 + b), hp)
            s.part(Mask().ell(22, 15 + b, 27, 20 + b), tie)
            s.paint([(16, 10 + b), (20, 12 + b), (24, 16 + b)], (72, 52, 56))


def hair_messy(s, view, b, sp, layer):
    hp = P(sp["hair"], line=(96, 40, 20), light=(240, 170, 86), shade=(176, 86, 36))
    if layer == "back":
        return
    if view == "south":
        top = Mask().ell(6, 7 + b, 25, 17 + b)
        top.sub(Mask().ell(9, 13 + b, 22, 26 + b))
        top.rect(6, 13 + b, 9, 17 + b).rect(22, 13 + b, 25, 17 + b)
        top.poly([(8, 8 + b), (10, 4 + b), (13, 8 + b)]).poly([(13, 7 + b), (16, 3 + b), (19, 7 + b)])
        top.poly([(18, 8 + b), (22, 5 + b), (23, 9 + b)])
        s.part(top, hp, inner=True)
        s.part(Mask().poly([(10, 12 + b), (16, 11 + b), (14, 16 + b)]), hp)
        s.part(Mask().poly([(17, 12 + b), (22, 12 + b), (19, 16 + b)]), hp)
    elif view == "north":
        s.part(Mask().ell(5, 6 + b, 26, 22 + b).poly([(8, 8 + b), (10, 3 + b), (13, 8 + b)]).poly([(13, 7 + b), (16, 3 + b), (19, 7 + b)]).poly([(18, 8 + b), (22, 4 + b), (24, 9 + b)]), hp, inner=True)
        s.paint([(13, 14 + b), (18, 13 + b), (16, 19 + b)], (176, 86, 36))
    else:
        top = Mask().ell(8, 6 + b, 26, 22 + b)
        top.sub(Mask().ell(7, 14 + b, 18, 26 + b))
        top.poly([(10, 8 + b), (11, 3 + b), (15, 8 + b)]).poly([(15, 7 + b), (18, 2 + b), (21, 7 + b)]).poly([(20, 8 + b), (25, 5 + b), (26, 11 + b)])
        s.part(top, hp, inner=True)
        s.part(Mask().poly([(8, 11 + b), (14, 9 + b), (12, 15 + b)]), hp)


def hair_slick(s, view, b, sp, layer):
    hp = P(sp["hair"], line=(120, 90, 30), light=(255, 236, 150), shade=(196, 160, 70))
    if layer == "back":
        return
    if view == "south":
        top = Mask().ell(6, 6 + b, 25, 16 + b).sub(Mask().ell(8, 12 + b, 23, 26 + b))
        top.rect(6, 12 + b, 8, 16 + b).rect(23, 12 + b, 25, 16 + b)
        s.part(top, hp, inner=True)
        s.part(Mask().poly([(8, 8 + b), (13, 3 + b), (22, 5 + b), (24, 9 + b), (12, 10 + b)]), hp)
        s.paint([(11, 9 + b), (14, 6 + b), (18, 5 + b), (21, 7 + b)], (255, 240, 170))
    elif view == "north":
        s.part(Mask().ell(6, 6 + b, 25, 23 + b).poly([(9, 8 + b), (14, 3 + b), (22, 5 + b), (24, 9 + b)]), hp, inner=True)
        s.paint([(12, 12 + b), (19, 11 + b), (15, 18 + b)], (196, 160, 70))
    else:
        top = Mask().ell(9, 6 + b, 25, 23 + b).sub(Mask().ell(7, 14 + b, 17, 26 + b))
        s.part(top, hp, inner=True)
        s.part(Mask().poly([(7, 11 + b), (9, 6 + b), (16, 2 + b), (23, 4 + b), (25, 9 + b), (14, 10 + b)]), hp)
        s.paint([(12, 6 + b), (16, 4 + b), (20, 5 + b)], (255, 240, 170))


def hair_bald(s, view, b, sp, layer):
    hp = P(sp["hair"], line=(70, 70, 80), light=(214, 214, 220), shade=(150, 150, 162))
    if layer == "back":
        return
    if view == "south":
        s.part(Mask().rect(5, 16 + b, 8, 21 + b).rect(23, 16 + b, 26, 21 + b).dot((6, 15 + b), (7, 15 + b), (24, 15 + b), (25, 15 + b)), hp, inner=True)
        s.part(Mask().poly([(9, 10 + b), (16, 7 + b), (22, 10 + b), (16, 12 + b)]), hp, rim=False)
        s.paint([(13, 9 + b), (18, 9 + b)], (232, 232, 238))
    elif view == "north":
        s.part(Mask().ell(6, 14 + b, 25, 24 + b).sub(Mask().ell(9, 8 + b, 22, 18 + b)), hp, inner=True)
    else:
        s.part(Mask().ell(15, 13 + b, 25, 22 + b).sub(Mask().ell(9, 7 + b, 22, 17 + b)), hp, inner=True)


def hair_bob(s, view, b, sp, layer):
    hp = P(sp["hair"], line=(60, 32, 20), light=(176, 112, 76), shade=(88, 48, 30))
    fl = P(sp["accent"], light=(255, 250, 220))
    if layer == "back":
        if view == "south":
            s.part(Mask().ell(5, 8 + b, 26, 26 + b), hp)
        elif view == "north":
            return
        else:
            s.part(Mask().ell(11, 8 + b, 26, 27 + b), hp)
        return
    if view == "south":
        s.part(Mask().ell(6, 7 + b, 25, 17 + b).sub(Mask().ell(9, 13 + b, 22, 26 + b)).rect(6, 12 + b, 9, 24 + b).rect(22, 12 + b, 25, 24 + b), hp, inner=True)
        s.part(Mask().poly([(9, 10 + b), (23, 10 + b), (23, 16 + b), (19, 14 + b), (13, 14 + b), (9, 16 + b)]), hp)
        s.part(Mask().ell(21, 8 + b, 25, 12 + b), fl)
        s.paint([(23, 10 + b)], (255, 224, 90))
    elif view == "north":
        s.part(Mask().ell(5, 7 + b, 26, 27 + b), hp, inner=True)
        s.paint([(11, 13 + b), (20, 12 + b), (15, 20 + b), (8, 22 + b), (23, 22 + b)], (120, 74, 48))
        s.part(Mask().ell(20, 8 + b, 24, 12 + b), fl)
    else:
        s.part(Mask().ell(13, 6 + b, 26, 26 + b), hp, inner=True)
        s.part(Mask().ell(7, 7 + b, 22, 16 + b), hp)
        s.part(Mask().rect(7, 12 + b, 11, 14 + b), hp)
        s.part(Mask().ell(18, 7 + b, 22, 11 + b), fl)


def hair_cap(s, view, b, sp, layer):
    hp = P(sp["hair"], line=(40, 28, 20), light=(88, 62, 46), shade=(40, 28, 22))
    cp = P(sp["cap"], line=(18, 24, 56), light=(110, 140, 220), shade=(34, 48, 108))
    if layer == "back":
        return
    if view == "south":
        s.part(Mask().rect(6, 13 + b, 8, 18 + b).rect(23, 13 + b, 25, 18 + b), hp)
        s.part(Mask().ell(6, 5 + b, 25, 16 + b).sub(Mask().rect(0, 15 + b, 31, 20 + b)), cp, inner=True)
        s.part(Mask().rect(7, 14 + b, 24, 15 + b), cp)
        s.part(Mask().rect(10, 16 + b, 21, 17 + b), P((24, 32, 80), line=(18, 24, 56), shade=(20, 24, 60), light=(34, 48, 108)))
        s.paint([(15, 9 + b), (16, 9 + b)], (240, 240, 250))
    elif view == "north":
        s.part(Mask().ell(6, 5 + b, 25, 22 + b).sub(Mask().rect(0, 20 + b, 31, 30 + b)), cp, inner=True)
        s.part(Mask().rect(7, 18 + b, 24, 22 + b), hp)
        s.part(Mask().rect(11, 16 + b, 20, 17 + b), P((24, 32, 80), line=(18, 24, 56), shade=(20, 24, 60), light=(34, 48, 108)))
    else:
        s.part(Mask().rect(17, 13 + b, 24, 21 + b), hp)
        s.part(Mask().ell(8, 5 + b, 25, 16 + b).sub(Mask().rect(0, 15 + b, 31, 20 + b)), cp, inner=True)
        s.part(Mask().poly([(9, 14 + b), (2, 16 + b), (3, 18 + b), (11, 16 + b)]), cp, inner=True)
        s.part(Mask().rect(9, 15 + b, 24, 16 + b), cp)


HAIR = {"puffs": hair_puffs, "messy": hair_messy, "slick": hair_slick, "bald": hair_bald, "bob": hair_bob, "cap": hair_cap}


# ------------------------------------------------------------------------------------------------
# body
# ------------------------------------------------------------------------------------------------

def face_front(s, sp, b):
    eye = SKIN_EYE
    style = sp.get("eyes", "dots")
    if style == "shades":
        s.part(Mask().rect(8, 17 + b, 23, 19 + b).dot((9, 20 + b), (22, 20 + b)).sub(Mask().dot((8, 17 + b), (23, 17 + b))), P((36, 40, 60), line=INK, light=(150, 190, 230), shade=(20, 22, 36)), rim=False, inner=True)
        s.paint([(10, 18 + b), (11, 18 + b), (19, 18 + b)], (170, 210, 240))
    else:
        for x in (11, 19):
            s.paint([(x, 18 + b), (x + 1, 18 + b), (x, 19 + b), (x + 1, 19 + b), (x, 20 + b), (x + 1, 20 + b)], eye)
            s.paint([(x, 18 + b)], (250, 250, 255))
        if style == "glasses":
            gp = (60, 50, 70)
            for x in (10, 18):
                s.paint([(x, 17 + b), (x + 1, 17 + b), (x + 2, 17 + b), (x, 21 + b), (x + 1, 21 + b), (x + 2, 21 + b), (x - 0, 18 + b), (x, 19 + b), (x, 20 + b), (x + 3, 18 + b), (x + 3, 19 + b), (x + 3, 20 + b)], gp)
            s.paint([(14, 18 + b), (15, 18 + b), (16, 18 + b), (17, 18 + b)], gp)
    brow = sp.get("brow")
    if brow:
        s.paint([(10, 16 + b), (11, 16 + b), (12, 16 + b), (19, 16 + b), (20, 16 + b), (21, 16 + b)], brow)
    mouth = sp.get("mouth", "smile")
    mc = sp.get("mouthc", (150, 60, 70))
    if mouth == "smile":
        s.paint([(14, 22 + b), (15, 23 + b), (16, 23 + b), (17, 22 + b)], mc)
    elif mouth == "grin":
        s.paint([(13, 22 + b), (14, 23 + b), (15, 23 + b), (16, 23 + b), (17, 23 + b), (18, 22 + b)], mc)
        s.paint([(14, 22 + b), (15, 22 + b), (16, 22 + b), (17, 22 + b)], (250, 245, 240))
    elif mouth == "smirk":
        s.paint([(14, 23 + b), (15, 23 + b), (16, 23 + b), (17, 22 + b), (18, 21 + b)], mc)
    elif mouth == "flat":
        s.paint([(14, 23 + b), (15, 23 + b), (16, 23 + b), (17, 23 + b)], mc)
    if sp.get("blush", True):
        s.paint([(9, 21 + b), (10, 21 + b), (21, 21 + b), (22, 21 + b)], sp["blushc"])
    for pt in sp.get("freckles", ()):
        s.paint([(pt[0], pt[1] + b)], sp["freckc"])


def face_side(s, sp, b):
    eye = SKIN_EYE
    style = sp.get("eyes", "dots")
    if style == "shades":
        s.part(Mask().rect(7, 17 + b, 14, 19 + b), P((36, 40, 60), line=INK, light=(150, 190, 230), shade=(20, 22, 36)), rim=False, inner=True)
        s.paint([(8, 18 + b), (9, 18 + b)], (170, 210, 240))
        s.paint([(15, 18 + b), (16, 18 + b), (17, 18 + b), (18, 18 + b)], (36, 40, 60))
    else:
        s.paint([(10, 18 + b), (11, 18 + b), (10, 19 + b), (11, 19 + b), (10, 20 + b), (11, 20 + b)], eye)
        s.paint([(10, 18 + b)], (250, 250, 255))
        if style == "glasses":
            gp = (60, 50, 70)
            s.paint([(9, 17 + b), (10, 17 + b), (11, 17 + b), (12, 17 + b), (9, 21 + b), (10, 21 + b), (11, 21 + b), (12, 21 + b), (9, 18 + b), (9, 19 + b), (9, 20 + b), (12, 18 + b), (12, 19 + b), (12, 20 + b), (13, 18 + b), (14, 18 + b), (15, 18 + b), (16, 18 + b)], gp)
    brow = sp.get("brow")
    if brow:
        s.paint([(9, 16 + b), (10, 16 + b), (11, 16 + b), (12, 16 + b)], brow)
    s.paint([(6, 20 + b)], sp["skin_pal"].base, line=sp["skin_pal"].line)
    mouth = sp.get("mouth", "smile")
    mc = sp.get("mouthc", (150, 60, 70))
    if mouth in ("smile", "grin"):
        s.paint([(8, 22 + b), (9, 23 + b), (10, 23 + b), (11, 22 + b)], mc)
    elif mouth == "smirk":
        s.paint([(8, 23 + b), (9, 23 + b), (10, 22 + b)], mc)
    else:
        s.paint([(8, 23 + b), (9, 23 + b), (10, 23 + b)], mc)
    if sp.get("blush", True):
        s.paint([(11, 21 + b), (12, 21 + b)], sp["blushc"])
    for pt in sp.get("freckles_side", ()):
        s.paint([(pt[0], pt[1] + b)], sp["freckc"])


def torso_mask(sp, view, b):
    tw = sp["tw"]
    if view in ("south", "north"):
        m = Mask().rect(16 - tw, 27 + b, 15 + tw, 40 + b).rect(17 - tw, 26 + b, 14 + tw, 26 + b)
        if sp.get("belly"):
            m.ell(16 - tw, 30 + b, 15 + tw, 44 + b)
    else:
        sw = sp.get("sw", 5)
        m = Mask().rect(16 - sw, 27 + b, 15 + sw, 40 + b).rect(17 - sw, 26 + b, 14 + sw, 26 + b)
        if sp.get("belly"):
            m.ell(16 - sw - 2, 30 + b, 15 + sw, 44 + b)
    return m


def draw(sp, view, phase):
    """Render one 32x64 cell of the person `sp` facing `view` at walk phase 0..3."""
    if view == "east":
        return draw(sp, "west", phase).transpose(0)  # FLIP_LEFT_RIGHT
    s = Sprite(INK)
    b = -1 if phase in (1, 3) else 0
    skin = sp["skin_pal"]
    top = sp["top_pal"]
    sleeve = sp.get("sleeve_pal", top)
    bottom = sp["bottom_pal"]
    shoe = sp["shoe_pal"]
    hair_fn = HAIR[sp["hair_style"]]
    tw = sp["tw"]
    dress = sp.get("dress")

    hair_fn(s, view, b, sp, "back")
    if sp.get("backpack") and view in ("west", "north", "south"):
        bp = sp["backpack_pal"]
        if view == "north":
            s.part(Mask().rect(9, 27 + b, 22, 41 + b).sub(Mask().dot((9, 27 + b), (22, 27 + b))), bp, inner=True)
            s.part(Mask().rect(12, 33 + b, 19, 38 + b), P(shade_c(bp.base, 0.85), line=bp.line), rim=True)
            s.paint([(15, 35 + b), (16, 35 + b)], (230, 210, 120))
        elif view == "west":
            s.part(Mask().rect(17, 28 + b, 24, 41 + b), bp, inner=True)
            s.part(Mask().rect(19, 33 + b, 23, 38 + b), P(shade_c(bp.base, 0.85), line=bp.line))
        else:
            s.part(Mask().rect(7, 28 + b, 8, 38 + b).rect(23, 28 + b, 24, 38 + b), bp)

    # ---- legs
    if view in ("south", "north"):
        lift_l = 2 if phase == 1 else 0
        lift_r = 2 if phase == 3 else 0
        y0 = 49 if dress else 40
        for x0, x1, lift in ((10, 14, lift_l), (17, 21, lift_r)):
            leg_pal = skin if dress == "skirt" else bottom
            s.part(Mask().rect(x0, y0, x1, 56 - lift), leg_pal)
            s.part(Mask().rect(x0 - 1, 58 - lift, x1 + 1, 61 - lift).rect(x0, 57 - lift, x1, 57 - lift), shoe)
            if sp.get("socks") and not dress:
                s.part(Mask().rect(x0, 51 - lift, x1, 56 - lift), sp["socks_pal"])
    else:
        step = {0: (-12, 12), 1: (0, 4), 2: (12, -12), 3: (-4, 0)}[phase]
        for who, shade_f in (("far", True), ("near", False)):
            dx = step[1] if who == "far" else step[0]
            hip = (16 if who == "near" else 15, 41 + b)
            lift = -2 if (phase == 1 and who == "far") or (phase == 3 and who == "near") else 0
            foot = (16 + dx, 56 + lift)
            lp = bottom if not dress == "skirt" else skin
            if shade_f:
                lp = Pal(shade_c(lp.base, 0.68), shade=shade_c(lp.shade, 0.68), light=lp.light, line=lp.line)
            s.part(Mask().line(hip, foot, 5), lp)
            sh = shoe if not shade_f else Pal(shade_c(shoe.base, 0.68), shade=shade_c(shoe.shade, 0.68), light=shoe.light, line=shoe.line)
            fx = foot[0]
            s.part(Mask().rect(fx - 2, 58 + lift, fx + 1, 61 + lift).rect(fx - 1, 57 + lift, fx, 57 + lift), sh)
            if sp.get("socks") and not dress:
                sx = round(hip[0] + (foot[0] - hip[0]) * 0.7)
                s.part(Mask().rect(sx - 1, 54 + lift, sx + 1, 55 + lift), sp["socks_pal"])

    # ---- torso and dress
    tmask = torso_mask(sp, view, b)
    if view in ("south", "north"):
        # arms first so the torso outline separates them
        swing = {0: (0, 0), 1: (1, -1), 2: (0, 0), 3: (-1, 1)}[phase]
        for side, dy in (("l", swing[0]), ("r", swing[1])):
            ax = 16 - tw - 3 if side == "l" else 15 + tw + 1
            s.part(Mask().rect(ax, 28 + b + dy, ax + 2, 37 + b + dy), sleeve)
            hand = Mask().ell(ax, 37 + b + dy, ax + 2, 40 + b + dy)
            if sp.get("long_sleeve", True) is False:
                s.part(Mask().rect(ax, 28 + b + dy, ax + 2, 32 + b + dy), sleeve)
                s.part(Mask().rect(ax, 33 + b + dy, ax + 2, 37 + b + dy), skin)
            s.part(hand, skin if not sp.get("gloves") else sp["gloves_pal"])
    s.part(tmask, top, inner=True)
    if view == "south":
        top_details_front(s, sp, b)
    elif view == "north":
        top_details_back(s, sp, b)
    else:
        top_details_side(s, sp, b, phase)
    if dress == "skirt":
        sk = sp["dress_pal"]
        s.part(Mask().poly([(16 - tw - 1, 38 + b), (15 + tw + 1, 38 + b), (15 + tw + 3, 51), (16 - tw - 3, 51)]) if view in ("south", "north")
               else Mask().poly([(10, 38 + b), (22, 38 + b), (24, 51), (8, 51)]), sk, inner=True)
        s.part(Mask().rect(0, 50, 31, 50).both(Mask().poly([(16 - tw - 3, 50), (15 + tw + 3, 50), (15 + tw + 3, 51), (16 - tw - 3, 51)]) if view in ("south", "north") else Mask().rect(8, 50, 24, 51)), P(sk.shade, line=sk.line))

    if view == "west":
        swing = {0: 0, 1: 3, 2: 0, 3: -3}[phase]
        a0 = (16, 29 + b)
        a1 = (16 + swing, 37 + b)
        s.part(Mask().line(a0, (a1[0], a1[1] - 1), 4).both(Mask().rect(0, 0, 31, 36 + b + 2)), sleeve)
        s.part(Mask().ell(a1[0] - 1, a1[1] - 1, a1[0] + 2, a1[1] + 2), skin if not sp.get("gloves") else sp["gloves_pal"])

    # ---- head
    head = Mask().ell(7, 9 + b, 24, 25 + b)
    s.part(head, skin, inner=True)
    if view == "south":
        s.part(Mask().rect(5, 17 + b, 6, 20 + b).rect(25, 17 + b, 26, 20 + b), skin)
        if sp.get("elf_ears"):
            s.part(Mask().poly([(6, 17 + b), (1, 14 + b), (6, 20 + b)]), skin).part(Mask().poly([(25, 17 + b), (30, 14 + b), (25, 20 + b)]), skin)
        face_front(s, sp, b)
    elif view == "west":
        s.part(Mask().ell(14, 17 + b, 18, 21 + b), skin)
        s.paint([(15, 19 + b), (16, 19 + b)], skin.shade)
        face_side(s, sp, b)
    HAIR[sp["hair_style"]](s, view, b, sp, "over")
    extras(s, sp, view, b, phase)
    return s.render()


def shade_c(c, f):
    return tuple(max(0, min(255, int(v * f))) for v in c)


def top_details_front(s, sp, b):
    style = sp.get("top_style", "tee")
    tw = sp["tw"]
    dp = sp.get("detail_pal")
    if style == "jacket":
        s.part(Mask().rect(15, 27 + b, 16, 40 + b), sp["inner_pal"])
        s.paint([(15, 28 + b), (16, 28 + b)], sp["inner_pal"].light)
        s.paint([(15, 39 + b), (16, 39 + b)], sp["top_pal"].line)
        s.part(Mask().rect(16 - tw, 37 + b, 15 + tw, 40 + b), sp["trim_pal"]) if sp.get("trim_pal") else None
    elif style == "hoodie":
        s.part(Mask().ell(11, 26 + b, 20, 30 + b), sp["detail_pal"])
        s.paint([(14, 31 + b), (14, 33 + b), (17, 31 + b), (17, 33 + b)], sp["detail_pal"].light)
        s.part(Mask().rect(11, 36 + b, 20, 39 + b), sp["detail_pal"], rim=False)
    elif style == "vest":
        s.part(Mask().rect(16 - tw, 27 + b, 15 + tw, 40 + b).sub(Mask().rect(13, 27 + b, 18, 40 + b)), sp["top_pal"])
        s.part(Mask().rect(13, 27 + b, 18, 40 + b), sp["inner_pal"], rim=False)
        s.paint([(15, 28 + b), (16, 28 + b)], sp["inner_pal"].line)
    elif style == "apron":
        s.part(Mask().rect(11, 30 + b, 20, 41 + b), sp["detail_pal"], inner=True)
        s.paint([(12, 31 + b), (19, 31 + b)], sp["detail_pal"].line)
        s.part(Mask().rect(13, 36 + b, 18, 39 + b), P(sp["detail_pal"].shade, line=sp["detail_pal"].line))
    elif style == "dress":
        s.part(Mask().rect(12, 27 + b, 19, 28 + b), sp["detail_pal"])
        s.paint([(15, 30 + b), (16, 30 + b), (15, 34 + b), (16, 34 + b)], sp["detail_pal"].light)
    elif style == "letterman":
        s.part(Mask().rect(15, 27 + b, 16, 40 + b), sp["inner_pal"])
        s.part(Mask().rect(16 - tw, 38 + b, 15 + tw, 40 + b), sp["trim_pal"])
        patch = sp["letter_pal"].base
        d = [(10, 31), (11, 31), (12, 32), (12, 33), (12, 34), (11, 35), (10, 35), (10, 32), (10, 33), (10, 34)]
        s.part(Mask().rect(9, 30 + b, 13, 36 + b), sp["letter_pal"], rim=False)
        s.paint([(10 + dx, 31 + b + dy) for dx, dy in ((0, 0), (0, 1), (0, 2), (0, 3), (0, 4), (1, 0), (2, 1), (2, 2), (2, 3), (1, 4))], sp["letter_ink"])
    else:
        s.paint([(14, 27 + b), (15, 27 + b), (16, 27 + b), (17, 27 + b)], sp["top_pal"].shade)
        if sp.get("detail_pal") is not None:
            s.part(Mask().rect(12, 33 + b, 19, 34 + b), sp["detail_pal"], rim=False)
    if sp.get("scarf"):
        sc = sp["scarf_pal"]
        s.part(Mask().rect(10, 26 + b, 21, 28 + b), sc, inner=True)
        s.part(Mask().rect(18, 29 + b, 21, 35 + b), sc, inner=True)
        s.paint([(19, 31 + b), (20, 31 + b), (19, 33 + b), (20, 33 + b)], sc.shade)
    if sp.get("strap"):
        s.part(Mask().line((11, 27 + b), (20, 38 + b), 2), sp["strap_pal"])


def top_details_back(s, sp, b):
    style = sp.get("top_style", "tee")
    tw = sp["tw"]
    if style == "letterman":
        s.part(Mask().rect(16 - tw, 38 + b, 15 + tw, 40 + b), sp["trim_pal"])
        s.part(Mask().rect(10, 29 + b, 21, 36 + b), sp["letter_pal"], rim=False)
        s.paint([(10 + dx + 3, 30 + b + dy) for dx, dy in ((0, 0), (0, 1), (0, 2), (0, 3), (0, 4), (0, 5), (1, 0), (2, 1), (3, 2), (3, 3), (2, 4), (1, 5))], sp["letter_ink"])
    elif style == "jacket":
        s.part(Mask().rect(16 - tw, 38 + b, 15 + tw, 40 + b), sp["trim_pal"]) if sp.get("trim_pal") else None
        s.paint([(15, 28 + b), (16, 28 + b)], sp["top_pal"].shade)
    elif style == "hoodie":
        s.part(Mask().ell(9, 26 + b, 22, 34 + b), sp["detail_pal"], rim=False)
        s.paint([(11, 29 + b), (20, 29 + b)], sp["detail_pal"].light)
    elif style == "apron":
        s.part(Mask().rect(14, 29 + b, 17, 30 + b), sp["detail_pal"])
        s.part(Mask().rect(9, 34 + b, 22, 35 + b), sp["detail_pal"])
        s.part(Mask().rect(14, 36 + b, 17, 40 + b), sp["detail_pal"])
    elif style == "dress":
        s.part(Mask().rect(13, 33 + b, 18, 35 + b), sp["detail_pal"])
        s.paint([(15, 34 + b)], sp["detail_pal"].light)
    elif style == "vest":
        s.part(Mask().rect(16 - tw, 27 + b, 15 + tw, 40 + b), sp["top_pal"], inner=True)
        s.paint([(15, 28 + b), (16, 28 + b), (15, 39 + b), (16, 39 + b)], sp["top_pal"].shade)
    if sp.get("scarf"):
        sc = sp["scarf_pal"]
        s.part(Mask().rect(10, 26 + b, 21, 28 + b), sc, inner=True)
    if sp.get("strap"):
        s.part(Mask().line((20, 27 + b), (11, 38 + b), 2), sp["strap_pal"])


def top_details_side(s, sp, b, phase):
    style = sp.get("top_style", "tee")
    if style in ("jacket", "letterman") and sp.get("trim_pal"):
        s.part(Mask().rect(11, 38 + b, 21, 40 + b), sp["trim_pal"])
    elif style == "apron":
        s.part(Mask().rect(9, 33 + b, 14, 41 + b), sp["detail_pal"], inner=True)
        s.part(Mask().rect(15, 33 + b, 21, 34 + b), sp["detail_pal"])
    elif style == "hoodie":
        s.part(Mask().ell(15, 26 + b, 22, 31 + b), sp["detail_pal"])
    if sp.get("scarf"):
        sc = sp["scarf_pal"]
        s.part(Mask().rect(11, 26 + b, 21, 28 + b), sc, inner=True)
        s.part(Mask().rect(17, 29 + b, 21, 35 + b), sc, inner=True)
    if sp.get("strap"):
        s.part(Mask().line((12, 27 + b), (19, 38 + b), 2), sp["strap_pal"])


def extras(s, sp, view, b, phase):
    for name in sp.get("extras", ()):
        EXTRAS[name](s, sp, view, b, phase)


def ex_satchel(s, sp, view, b, phase):
    bag = sp["bag_pal"]
    if view == "south":
        s.part(Mask().rect(19, 34 + b, 24, 41 + b), bag, inner=True)
        s.paint([(21, 36 + b), (22, 36 + b)], (240, 210, 120))
    elif view == "north":
        s.part(Mask().rect(7, 34 + b, 12, 41 + b), bag, inner=True)
    else:
        s.part(Mask().rect(13, 34 + b, 19, 41 + b), bag, inner=True)
        s.paint([(15, 36 + b), (16, 36 + b)], (240, 210, 120))


def ex_moustache(s, sp, view, b, phase):
    c = sp["stache"]
    if view == "south":
        s.paint([(12, 21 + b), (13, 21 + b), (14, 21 + b), (17, 21 + b), (18, 21 + b), (19, 21 + b), (11, 22 + b), (20, 22 + b)], c)
        s.paint([(15, 21 + b), (16, 21 + b)], c)
    elif view == "west":
        s.paint([(7, 21 + b), (8, 21 + b), (9, 21 + b), (10, 21 + b), (7, 22 + b)], c)


def ex_sunglasses_glint(s, sp, view, b, phase):
    pass


EXTRAS = {"satchel": ex_satchel, "moustache": ex_moustache, "glint": ex_sunglasses_glint}
