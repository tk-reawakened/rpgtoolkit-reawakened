"""Six original creature designs for the Epic 33 library, drawn procedurally.

`draw(name, view, phase, k, size, pose, pp)` returns an RGBA image. Side views face west (left).
World actors use k=1 on a 32x64 cell; battle pictures use a larger k on a 64x64 cell with `pose`
set to one of rest, fight, defend, special, die and `pp` the frame within that pose.
"""
from pixel import Mask, Pal
from rig import Rig

INK = (22, 18, 34)
EYE = (28, 22, 40)
WHITE = (252, 250, 246)


def pal(base, line, shade=None, light=None):
    return Pal(base, shade=shade, light=light, line=line)


def st(pose, pp):
    """Battle-pose state shared by the creatures: forward shift (local units, + = towards the party),
    lift, squash factors and a flare amount."""
    s = dict(dx=0, dy=0, sx=1.0, sy=1.0, fx=0, down=0)
    if pose == "rest":
        s.update(sy=(1.0, 1.04)[pp % 2], dy=(0, 0)[pp % 2])
    elif pose == "fight":
        s.update(dx=(-2, 6, 4)[pp % 3], sx=(0.92, 1.12, 1.05)[pp % 3], sy=(1.06, 0.92, 0.97)[pp % 3], fx=(0, 1, 0)[pp % 3])
    elif pose == "defend":
        s.update(dx=(-2, -3)[pp % 2], sx=(0.9, 0.88)[pp % 2], sy=(0.88, 0.84)[pp % 2], fx=(2, 2)[pp % 2])
    elif pose == "special":
        s.update(dy=(0, 2, 3)[pp % 3], sx=(0.9, 0.96, 1.0)[pp % 3], sy=(1.1, 1.08, 1.0)[pp % 3], fx=(1, 2, 3)[pp % 3])
    elif pose == "die":
        s.update(down=(1, 2, 3)[pp % 3])
    return s


# ---------------------------------------------------------------------------------------------- slime
def slime(view, phase, k, size, pose, pp):
    r = Rig(*size, k)
    a = st(pose, pp) if pose else dict(dx=0, dy=0, sx=1.0, sy=1.0, fx=0, down=0)
    hop = {0: (1.1, 0.88, 0), 1: (0.9, 1.12, 3), 2: (1.0, 1.0, 0), 3: (0.9, 1.12, 3)}[phase]
    sx, sy, lift = (hop if not pose else (a["sx"], a["sy"], a["dy"]))
    body = pal((98, 206, 92), (30, 110, 70), shade=(54, 150, 76), light=(176, 240, 150))
    core = pal((70, 170, 116), (30, 110, 70), shade=(54, 140, 96), light=(120, 210, 150))
    dx = -a["dx"] / k if pose else 0
    if pose == "die":
        d = a["down"]
        heights = (0.8, 0.5, 0.28)[d - 1]
        widths = (1.1, 1.3, 1.45)[d - 1]
        rx, ry = 11 * widths, 8 * heights
        m = r.ell(0, ry - 0.5, rx, ry).both(r.rect(-30, 0, 30, 40))
        r.part(m, body)
        r.part(r.ell(-rx * 0.3, ry * 0.9, rx * 0.35, ry * 0.3), body, rim=False) if d == 1 else None
        if d >= 2:
            for ex, ey in ((rx * 0.55, ry * 1.1), (-rx * 0.6, ry * 0.9)):
                r.part(r.ell(ex, ey, 2.2, 2.2).both(r.rect(-40, 0, 40, 40)), body, rim=False)
            r.px(-rx * 0.45, ry * 0.8, EYE)
            r.px(-rx * 0.25, ry * 0.8, EYE)
        else:
            r.dot(-3, 8, EYE)
            r.dot(3, 8, EYE)
        r.dot(rx * 0.3, ry * 0.95, (176, 240, 150))
        return r.render()
    rx, ry = 11 * sx, 8.5 * sy
    cy = ry - 0.5 + lift
    m = r.ell(dx, cy, rx, ry)
    if not lift:
        m = m.both(r.rect(-40, 0, 40, 80))
    r.part(m, body)
    if view == "west":
        core_pos = (dx - 2, cy - 1)
    else:
        core_pos = (dx, cy - 1)
    r.part(r.ell(core_pos[0], core_pos[1], rx * 0.42, ry * 0.4), core, rim=False)
    r.part(r.ell(dx - rx * 0.45, cy + ry * 0.45, rx * 0.22, ry * 0.18), pal((190, 246, 170), (190, 246, 170), shade=(190, 246, 170), light=(230, 252, 220)), rim=False)
    if view == "south" or view == "west":
        ex = [-4, 4] if view == "south" else [-7, -2]
        for e in ex:
            r.dot(dx + e, cy + 1.5, EYE, 1.8)
            r.dot(dx + e, cy + 2.6, WHITE, 0.9)
        mouth = (-1, cy - 2.5) if view == "south" else (-5.5, cy - 2.5)
        r.px(mouth[0] + dx, mouth[1], (30, 90, 60))
        r.px(mouth[0] + dx + 1, mouth[1] - 0.6, (30, 90, 60))
        r.px(mouth[0] + dx + 2, mouth[1], (30, 90, 60))
        if a["fx"] > 0 and pose in ("fight", "special", "defend"):
            r.px(dx + ex[0] - 1, cy + 4.2, (30, 110, 70))
            r.px(dx + ex[-1] + 1, cy + 4.2, (30, 110, 70))
    else:
        r.part(r.ell(dx, cy + 3, 2.5, 1.5), pal((176, 240, 150), (176, 240, 150), shade=(176, 240, 150), light=(176, 240, 150)), rim=False)
    # drips and sparkle bits for special
    if pose == "special":
        for i, (bx, by) in enumerate(((-9, 17), (9, 15), (0, 20))):
            if i < a["fx"]:
                r.dot(bx, by, (255, 250, 150), 1.2)
    return r.render()


# ---------------------------------------------------------------------------------------------- bat
def bat(view, phase, k, size, pose, pp):
    r = Rig(*size, k)
    a = st(pose, pp) if pose else dict(dx=0, dy=0, sx=1.0, sy=1.0, fx=0, down=0)
    fur = pal((120, 82, 150), (44, 28, 70), shade=(84, 54, 110), light=(168, 128, 196))
    wing = pal((82, 56, 118), (36, 22, 58), shade=(60, 38, 92), light=(130, 94, 166))
    ear = pal((226, 150, 174), (120, 56, 84), shade=(190, 110, 140), light=(250, 190, 206))
    flap = {0: 1, 1: 0, 2: -1, 3: 0}[phase]
    if pose:
        flap = {"rest": (1, 0)[pp % 2], "fight": (-1, 1, -1)[pp % 3], "defend": 0, "special": (1, 1, 1)[pp % 3], "die": -1}[pose] if True else 0
    hover = 5 + (a["dy"] if pose else 0)
    dxs = -a["dx"] / k if pose else 0
    if pose == "die":
        d = a["down"]
        # fallen on its back, wings folded, feet up
        yb = (14, 8, 4)[d - 1]
        r.part(r.ell(0, yb + 2, 8, 5).both(r.rect(-40, 0, 40, 60)), fur)
        r.part(r.poly([(-9, yb), (-15, yb + 8 - d), (-6, yb + 5)]), wing)
        r.part(r.poly([(9, yb), (15, yb + 8 - d), (6, yb + 5)]), wing)
        r.part(r.rect(-3, yb + 6, -2, yb + 11 - d), fur)
        r.part(r.rect(2, yb + 6, 3, yb + 11 - d), fur)
        r.dot(-6.5, yb + 3, EYE, 1.2)
        r.px(-6, yb + 3, WHITE)
        return r.render()
    if view == "south":
        span = 14
        wy = {1: 20, 0: 13, -1: 6}[flap]
        for sgn in (-1, 1):
            r.part(r.poly([(sgn * 4, hover + 6), (sgn * span, wy + hover - 6 + 6), (sgn * (span - 2), wy + hover - 6), (sgn * (span - 6), wy + hover - 3), (sgn * (span - 9), wy + hover - 7), (sgn * 6, hover + 1)]), wing, inner=True)
        r.part(r.ell(dxs, hover + 5, 5, 6), fur)
        r.part(r.ell(dxs, hover + 12, 5, 4.5), fur)
        for sgn in (-1, 1):
            r.part(r.poly([(dxs + sgn * 2, hover + 14), (dxs + sgn * 5, hover + 20), (dxs + sgn * 5.5, hover + 13)]), fur)
            r.part(r.poly([(dxs + sgn * 3.2, hover + 14.3), (dxs + sgn * 4.8, hover + 18), (dxs + sgn * 5, hover + 14)]), ear, rim=False)
            r.part(r.rect(dxs + sgn * 2 - 0.5, 0, dxs + sgn * 2 + 0.5, hover + 0.5), fur, rim=False)
            r.part(r.rect(dxs + sgn * 2 - 1, 0, dxs + sgn * 2 + 1, 1), fur, rim=False)
        r.dot(dxs - 2.4, hover + 12.5, (255, 220, 90), 1.2)
        r.dot(dxs + 2.4, hover + 12.5, (255, 220, 90), 1.2)
        r.px(dxs - 2.4, hover + 12.5, EYE)
        r.px(dxs + 2.4, hover + 12.5, EYE)
        r.px(dxs - 1, hover + 10, WHITE)
        r.px(dxs + 1, hover + 10, WHITE)
    elif view == "north":
        span = 14
        wy = {1: 20, 0: 13, -1: 6}[flap]
        for sgn in (-1, 1):
            r.part(r.poly([(sgn * 4, hover + 6), (sgn * span, wy + hover - 6 + 6), (sgn * (span - 2), wy + hover - 6), (sgn * (span - 6), wy + hover - 3), (sgn * (span - 9), wy + hover - 7), (sgn * 6, hover + 1)]), wing, inner=True)
        r.part(r.ell(0, hover + 5, 5, 6), fur)
        r.part(r.ell(0, hover + 12, 5, 4.5), fur)
        for sgn in (-1, 1):
            r.part(r.poly([(sgn * 2, hover + 14), (sgn * 5, hover + 20), (sgn * 5.5, hover + 13)]), fur)
            r.part(r.rect(sgn * 2 - 1, 0, sgn * 2 + 1, hover + 0.5), fur, rim=False)
        r.part(r.rect(-0.5, hover + 1, 0.5, hover + 4), pal((84, 54, 110), (84, 54, 110), shade=(84, 54, 110), light=(84, 54, 110)), rim=False)
    else:  # west
        tipx, tipy = {1: (8, 24), 0: (16, 12), -1: (9, 4)}[flap]
        farw = pal((60, 38, 92), (36, 22, 58), shade=(48, 30, 76), light=(80, 52, 118))
        r.part(r.poly([(dxs + 1, hover + 9), (dxs + tipx - 3, hover + tipy + 2), (dxs + tipx + 1, hover + tipy - 3), (dxs + tipx - 3, hover + tipy - 5), (dxs + tipx - 4, hover + tipy - 9), (dxs + 6, hover + 3)]), farw)
        r.part(r.rect(dxs + 1, 0, dxs + 2.5, hover + 1), fur, rim=False)
        r.part(r.ell(dxs + 1, hover + 5.5, 5, 6), fur)
        r.part(r.ell(dxs - 3.5, hover + 12, 4.4, 4.2), fur)
        r.part(r.poly([(dxs - 1, hover + 14), (dxs, hover + 20), (dxs + 3, hover + 13)]), fur)
        r.part(r.poly([(dxs - 0.2, hover + 14.4), (dxs + 0.6, hover + 18), (dxs + 1.8, hover + 13.6)]), ear, rim=False)
        r.part(r.poly([(dxs - 7, hover + 11), (dxs - 10, hover + 9.5), (dxs - 6.5, hover + 9)]), fur)
        r.part(r.rect(dxs - 1, 0, dxs + 0.5, hover + 1), fur, rim=False)
        r.part(r.poly([(dxs - 1, hover + 10), (dxs + tipx, hover + tipy + 3), (dxs + tipx + 4, hover + tipy - 1), (dxs + tipx, hover + tipy - 4), (dxs + tipx - 1, hover + tipy - 8), (dxs + 4, hover + 2)]), wing, inner=True)
        r.dot(dxs - 5.5, hover + 12.5, (255, 220, 90), 1.2)
        r.px(dxs - 5.5, hover + 12.5, EYE)
        if a["fx"] and pose in ("fight",):
            r.px(dxs - 8.2, hover + 9.2, WHITE)
            r.px(dxs - 7.2, hover + 9.2, WHITE)
    if pose == "special":
        for i, (bx, by) in enumerate(((-13, 26), (13, 28), (0, 30))):
            if i < a["fx"]:
                r.dot(bx, by, (190, 130, 255), 1.2)
    return r.render()


# ---------------------------------------------------------------------------------------------- beetle
def beetle(view, phase, k, size, pose, pp):
    r = Rig(*size, k)
    a = st(pose, pp) if pose else dict(dx=0, dy=0, sx=1.0, sy=1.0, fx=0, down=0)
    shell = pal((184, 66, 44), (74, 22, 24), shade=(132, 44, 38), light=(238, 118, 80))
    dark = pal((60, 46, 58), (22, 16, 30), shade=(42, 30, 44), light=(98, 76, 92))
    leg = pal((62, 44, 50), (22, 16, 30), shade=(62, 44, 50), light=(62, 44, 50))
    step = {0: 0, 1: 1, 2: 0, 3: -1}[phase] if not pose else 0
    dxs = -a["dx"] / k if pose else 0
    low = 0
    if pose == "die":
        d = a["down"]
        # flipped on its back, legs in the air
        r.part(r.ell(0, 5, 11, 5).both(r.rect(-40, 0, 40, 60)), pal((92, 72, 70), (22, 16, 30), shade=(66, 50, 52), light=(132, 108, 100)))
        r.part(r.ell(0, 4, 8, 3), pal((120, 96, 92), (22, 16, 30), shade=(92, 72, 70), light=(160, 132, 124)), rim=False)
        for i, lx in enumerate((-8, -4, 0, 4, 8)):
            tilt = (2, 0, -1)[d - 1]
            r.part(r.line((lx, 8), (lx + (lx // 4) + tilt, (16, 12, 9)[d - 1]), 1.2), leg, rim=False)
        r.part(r.ell(-12, 4, 3, 3), dark, rim=False)
        return r.render()
    crouch = 1 if pose == "defend" else 0
    if view == "west":
        for i, lx in enumerate((-6, -1, 5)):
            off = step if i % 2 == 0 else -step
            r.part(r.line((lx, 5), (lx + off * 2 - 1, 0), 1.4), leg, rim=False)
        for i, lx in enumerate((-4, 2, 7)):
            off = -step if i % 2 == 0 else step
            r.part(r.line((lx, 5), (lx + off * 2 + 1, 0), 1.4), leg, rim=False)
        if pose == "special":
            wingp = pal((246, 236, 200), (120, 96, 70), shade=(214, 200, 160), light=(255, 252, 232))
            lift = 3 + 3 * a["fx"]
            r.part(r.poly([(dxs - 1, 15), (dxs + 8, 15 + lift), (dxs + 17, 12 + lift), (dxs + 12, 14)]), wingp)
            r.part(r.poly([(dxs + 3, 15), (dxs + 13, 11 + lift), (dxs + 20, 8 + lift // 2), (dxs + 13, 11)]), wingp)
        r.part(r.ell(dxs + 3, 9 - crouch, 12, 8 - crouch).both(r.rect(-40, 3, 40, 60)), shell)
        r.part(r.rect(dxs - 7, 4, dxs - 6, 14), pal((74, 22, 24), (74, 22, 24), shade=(74, 22, 24), light=(74, 22, 24)), rim=False)
        for sx_, sy_ in ((0, 11), (6, 12), (3, 8)):
            r.part(r.ell(dxs + sx_, sy_ - crouch, 1.6, 1.6), pal((250, 214, 120), (250, 214, 120), shade=(250, 214, 120), light=(250, 214, 120)), rim=False)
        r.part(r.ell(dxs - 11, 7 - crouch, 5, 4.5), dark)
        r.dot(dxs - 12.5, 8 - crouch, (255, 220, 90), 1.1)
        r.part(r.poly([(dxs - 15, 6 - crouch), (dxs - 17.5 - a["fx"] * 1.5, 4 - crouch), (dxs - 14, 4.5 - crouch)]), dark, rim=False)
        r.part(r.line((dxs - 12, 11 - crouch), (dxs - 17, 16), 1), leg, rim=False)
        r.part(r.line((dxs - 10, 12 - crouch), (dxs - 14, 17), 1), leg, rim=False)
    elif view == "south":
        for i, (lx, ly) in enumerate(((-8, 3), (-9, 6), (8, 3), (9, 6))):
            off = step if i < 2 else -step
            r.part(r.line((lx * 0.6, 6), (lx + off, ly - 3 + 0), 1.4), leg, rim=False)
        for i, ly in enumerate((0, 3)):
            pass
        r.part(r.ell(dxs, 9, 11, 8).both(r.rect(-40, 3, 40, 60)), shell)
        r.part(r.ell(dxs, 5, 5, 4), dark)
        r.dot(dxs - 2.5, 6.5, (255, 220, 90), 1.2)
        r.dot(dxs + 2.5, 6.5, (255, 220, 90), 1.2)
        r.part(r.poly([(dxs - 4, 3.5), (dxs - 6, 1), (dxs - 3, 2.5)]), dark, rim=False)
        r.part(r.poly([(dxs + 4, 3.5), (dxs + 6, 1), (dxs + 3, 2.5)]), dark, rim=False)
        r.part(r.line((dxs - 2, 9), (dxs - 5, 16), 1), leg, rim=False)
        r.part(r.line((dxs + 2, 9), (dxs + 5, 16), 1), leg, rim=False)
        for sx_, sy_ in ((-6, 12), (6, 12), (0, 14)):
            r.part(r.ell(sx_, sy_, 1.8, 1.8), pal((250, 214, 120), (250, 214, 120), shade=(250, 214, 120), light=(250, 214, 120)), rim=False)
    else:
        for i, (lx, ly) in enumerate(((-8, 3), (-9, 6), (8, 3), (9, 6))):
            off = step if i < 2 else -step
            r.part(r.line((lx * 0.6, 6), (lx + off, ly - 3 + 0), 1.4), leg, rim=False)
        r.part(r.ell(dxs, 9, 11, 8).both(r.rect(-40, 2, 40, 60)), shell)
        r.part(r.rect(-0.6, 2, 0.6, 17), pal((74, 22, 24), (74, 22, 24), shade=(74, 22, 24), light=(74, 22, 24)), rim=False)
        for sx_, sy_ in ((-5, 11), (5, 11), (-6, 7), (6, 7), (-2.5, 15), (2.5, 15)):
            r.part(r.ell(sx_, sy_, 1.6, 1.6), pal((250, 214, 120), (250, 214, 120), shade=(250, 214, 120), light=(250, 214, 120)), rim=False)
    if pose == "special":
        for i, (bx, by) in enumerate(((-14, 20), (-4, 24), (8, 21))):
            if i < a["fx"]:
                r.dot(bx, by, (255, 200, 80), 1.3)
    return r.render()


# ---------------------------------------------------------------------------------------------- wolf
def flick(step):
    return step


def wolf(view, phase, k, size, pose, pp):
    r = Rig(*size, k)
    a = st(pose, pp) if pose else dict(dx=0, dy=0, sx=1.0, sy=1.0, fx=0, down=0)
    fur = pal((126, 140, 164), (40, 46, 70), shade=(88, 100, 126), light=(176, 190, 212))
    belly = pal((204, 212, 226), (110, 120, 146), shade=(170, 180, 198), light=(236, 240, 248))
    ear = pal((226, 150, 174), (60, 44, 70), shade=(190, 120, 140), light=(246, 190, 206))
    step = {0: 0, 1: 1, 2: 0, 3: -1}[phase] if not pose else 0
    dxs = -a["dx"] / k if pose else 0
    if pose == "die":
        d = a["down"]
        ly = (9, 5, 3)[d - 1]
        r.part(r.ell(2, ly + 1, 13, 4 + (3 - d)).both(r.rect(-40, 0, 40, 60)), fur)
        r.part(r.ell(-12, ly, 5.5, 4.5).both(r.rect(-40, 0, 40, 60)), fur)
        r.part(r.poly([(-14, ly + 3), (-15, ly + 8 - d), (-11, ly + 4)]), fur)
        r.part(r.line((14, ly + 1), (21, ly + 4 - d), 3), fur)
        r.px(-12.5, ly + 0.8, EYE)
        r.px(-12.5, ly + 0.2, EYE)
        r.part(r.line((-6, ly - 3), (-8, 0), 2.2), fur, rim=False)
        r.part(r.line((8, ly - 3), (12, 0), 2.2), fur, rim=False)
        return r.render()
    crouch = 2 if pose == "defend" else 0
    if view == "west":
        far = pal((92, 104, 130), (40, 46, 70), shade=(70, 80, 104), light=(120, 134, 160))
        legs = [(-7, -step), (11, step), (-3, step), (7, -step)]
        for i, (lx, off) in enumerate(legs):
            pp_ = far if i in (0, 1) else fur
            top = 13 - crouch
            r.part(r.line((lx + dxs, top), (lx + dxs + off * 2.5, 1.5), 3), pp_, rim=False)
            r.part(r.rect(lx + dxs + off * 2.5 - 3, 0, lx + dxs + off * 2.5 + 1.5, 2), pp_, rim=False)
        tail_up = 2 if pose in ("fight", "special") else 0
        r.part(r.poly([(dxs + 12, 18 - crouch), (dxs + 21, 22 + tail_up + flick(step)), (dxs + 23, 17 + tail_up), (dxs + 13, 14 - crouch)]), fur)
        r.part(r.ell(dxs + 3, 16 - crouch, 11.5, 5.5), fur)
        r.part(r.ell(dxs - 5, 16 - crouch, 6, 6.2), fur)
        r.part(r.ell(dxs + 2, 13.5 - crouch, 9, 2.2), belly, rim=False)
        hy = 21 - crouch + (1 if a["fx"] and pose == "fight" else 0)
        r.part(r.ell(dxs - 11, hy, 4.6, 4.3), fur)
        r.part(r.poly([(dxs - 13, hy + 1), (dxs - 20, hy - 2.5), (dxs - 19.5, hy - 4.5), (dxs - 12, hy - 3)]), fur)
        r.part(r.poly([(dxs - 12.5, hy + 3), (dxs - 12, hy + 9), (dxs - 8, hy + 3)]), fur)
        r.part(r.poly([(dxs - 12.1, hy + 3.5), (dxs - 11.9, hy + 7), (dxs - 9.5, hy + 3.5)]), ear, rim=False)
        r.part(r.poly([(dxs - 9, hy + 3), (dxs - 7.5, hy + 8), (dxs - 5, hy + 2.5)]), far)
        r.dot(dxs - 12.5, hy + 1, (255, 216, 90), 1.1)
        r.px(dxs - 12.5, hy + 1, EYE)
        r.px(dxs - 20, hy - 2.5, EYE)
        if a["fx"] >= 1 and pose in ("fight", "special"):
            r.px(dxs - 17.5, hy - 5, WHITE)
            r.px(dxs - 15.5, hy - 4.6, WHITE)
    elif view == "south":
        for sgn in (-1, 1):
            off = step * sgn
            r.part(r.rect(sgn * 5 - 2, 0, sgn * 5 + 2, 11), fur, rim=True)
            r.part(r.rect(sgn * 5 - 2.5 + off * 0, 0, sgn * 5 + 2.5, 2), fur, rim=False)
        r.part(r.ell(dxs, 12, 8, 8), fur)
        r.part(r.ell(dxs, 9, 4, 5), belly, rim=False)
        r.part(r.ell(dxs, 21, 6, 5.5), fur)
        for sgn in (-1, 1):
            r.part(r.poly([(dxs + sgn * 2, 24), (dxs + sgn * 5.5, 31), (dxs + sgn * 6.5, 23)]), fur)
            r.part(r.poly([(dxs + sgn * 3.2, 24.3), (dxs + sgn * 5.4, 28.5), (dxs + sgn * 5.6, 24)]), ear, rim=False)
        r.part(r.ell(dxs, 18.5, 3, 2.5), belly, rim=False)
        r.px(dxs, 19.3, EYE)
        r.px(dxs - 1, 19.3, EYE)
        for sgn in (-1, 1):
            r.dot(dxs + sgn * 3, 22, (255, 216, 90), 1.1)
            r.px(dxs + sgn * 3, 22, EYE)
    else:
        for sgn in (-1, 1):
            r.part(r.rect(sgn * 5 - 2, 0, sgn * 5 + 2, 11), fur)
        r.part(r.ell(0, 12, 8, 8), fur)
        r.part(r.line((0, 12), (3 + step, 22), 3.2), fur)
        r.part(r.ell(0, 21, 6, 5.5), fur)
        for sgn in (-1, 1):
            r.part(r.poly([(sgn * 2, 24), (sgn * 5.5, 31), (sgn * 6.5, 23)]), fur)
    if pose == "special":
        for i, (bx, by) in enumerate(((-20, 30), (-14, 34), (-26, 26))):
            if i < a["fx"]:
                r.part(r.ell(bx + dxs, by, 2.5 - i * 0.4, 2.5 - i * 0.4).sub(r.ell(bx + dxs, by, 1.2, 1.2)), pal((236, 240, 255), (236, 240, 255), shade=(236, 240, 255), light=(236, 240, 255)), rim=False)
    return r.render()


# ---------------------------------------------------------------------------------------------- wisp
def wisp(view, phase, k, size, pose, pp):
    r = Rig(*size, k)
    a = st(pose, pp) if pose else dict(dx=0, dy=0, sx=1.0, sy=1.0, fx=0, down=0)
    flame = pal((150, 226, 238), (40, 80, 150), shade=(100, 180, 224), light=(214, 250, 252))
    core = pal((228, 250, 252), (228, 250, 252), shade=(190, 240, 248), light=(252, 254, 255))
    flick = (0, 1, 0, -1)[phase] if not pose else (0, 1)[pp % 2]
    dxs = -a["dx"] / k if pose else 0
    hv = 5 + (a["dy"] if pose else 0) + (flick if not pose else 0)
    if pose == "die":
        d = a["down"]
        # shrinks and breaks into sparks
        rr = (6, 4, 2)[d - 1]
        r.part(r.ell(0, 8 + (3 - d) * 2, rr, rr), flame)
        pts = ((-9, 14), (8, 17), (-6, 22), (10, 9), (-12, 8), (3, 24))
        for i, (px_, py_) in enumerate(pts):
            if i < 6 - (d - 1) * 2:
                r.dot(px_, py_ + (d - 1), (214, 250, 252), 1.2)
        return r.render()
    sx, sy = (a["sx"], a["sy"]) if pose else (1.0, 1.0)
    body = r.ell(dxs, hv + 10, 8 * sx, 9 * sy)
    body = body.p
    tip = r.poly([(dxs - 5, hv + 14), (dxs + 1 + flick, hv + 27 + (a["fx"] and 2) , ), (dxs + 6, hv + 14)]).p if True else set()
    mask = Mask(body | tip)
    r.part(mask, flame)
    tail = r.poly([(dxs - 6, hv + 4), (dxs + flick * 2, 0), (dxs + 6, hv + 4)])
    r.part(tail, flame, rim=True)
    r.part(r.ell(dxs, hv + 9, 4.5 * sx, 5 * sy), core, rim=False)
    side = -2 if view == "west" else 0
    if view != "north":
        for e in ((-2.5, 2.5) if view == "south" else (-6, -2)):
            r.dot(dxs + e, hv + 10, EYE, 1.4)
            r.px(dxs + e, hv + 11, WHITE)
        r.px(dxs - 1 + side, hv + 6.5, (40, 80, 150))
        r.px(dxs + side, hv + 6.2, (40, 80, 150))
    else:
        r.part(r.ell(dxs, hv + 10, 2.2, 3), pal((190, 240, 248), (190, 240, 248), shade=(190, 240, 248), light=(190, 240, 248)), rim=False)
    if pose in ("special", "fight") and a["fx"]:
        for i, (bx, by) in enumerate(((-14, 18), (14, 20), (-10, 28), (11, 8))):
            if i < a["fx"] + 1:
                r.dot(dxs + bx, by, (214, 250, 252), 1.2)
    return r.render()


# ---------------------------------------------------------------------------------------------- golem
def golem(view, phase, k, size, pose, pp):
    r = Rig(*size, k)
    a = st(pose, pp) if pose else dict(dx=0, dy=0, sx=1.0, sy=1.0, fx=0, down=0)
    rock = pal((142, 140, 150), (44, 42, 60), shade=(96, 94, 112), light=(192, 190, 200))
    deep = pal((108, 106, 120), (44, 42, 60), shade=(80, 78, 96), light=(150, 148, 160))
    moss = pal((94, 164, 84), (40, 90, 54), shade=(64, 124, 70), light=(150, 210, 120))
    glow = (255, 190, 70)
    step = {0: 0, 1: 1, 2: 0, 3: -1}[phase] if not pose else 0
    dxs = -a["dx"] / k if pose else 0
    low = 2 if pose == "defend" else 0
    if pose == "die":
        d = a["down"]
        # collapse into a heap of blocks
        heap = (22, 12, 6)[d - 1]
        r.part(r.ell(0, 5, 13 + (d - 1) * 3, 5).both(r.rect(-50, 0, 50, 60)), deep)
        for i, (bx, by, bw) in enumerate(((-8, 2, 4), (4, 3, 5), (-2, 7, 4), (9, 2, 3), (-12, 1, 3))):
            if i < 3 + d:
                r.part(r.rect(bx, by, bx + bw, by + bw - 1), rock if i % 2 else deep)
        if d == 1:
            r.part(r.rect(-5, 9, 5, 18), rock)
            r.part(r.rect(-3.5, 19, 3.5, 24), rock)
            r.dot(-1.5, 21.5, glow, 1)
        r.part(r.ell(3, 7, 3, 2), moss, rim=False)
        return r.render()
    if view == "south" or view == "north":
        for sgn in (-1, 1):
            off = step * sgn
            r.part(r.rect(sgn * 6 - 3.5, 0, sgn * 6 + 3.5, 12 - low + (1 if off else 0)), deep)
            r.part(r.rect(sgn * 6 - 4, 0, sgn * 6 + 4, 3), rock)
        r.part(r.rect(dxs - 9, 11 - low, dxs + 9, 25 - low), rock)
        r.part(r.rect(dxs - 7, 13 - low, dxs + 7, 17 - low), deep, rim=False)
        arm_lift = (a["fx"] * 3) if pose in ("special",) else 0
        for sgn in (-1, 1):
            ay = 7 + (4 if pose == "defend" else 0) - low
            r.part(r.rect(dxs + sgn * 10 - 3 + (sgn > 0) * 0, ay + arm_lift, dxs + sgn * 10 + 3 + (sgn > 0) * 0, 25 - low + arm_lift), deep)
            r.part(r.rect(dxs + sgn * 10 - 4, ay - 3 + arm_lift, dxs + sgn * 10 + 4, ay + 2 + arm_lift), rock)
        r.part(r.rect(dxs - 5, 25 - low, dxs + 5, 32 - low), rock)
        if view == "south":
            r.dot(dxs - 2.5, 29 - low, glow, 1.2)
            r.dot(dxs + 2.5, 29 - low, glow, 1.2)
            r.part(r.rect(dxs - 3, 26 - low, dxs + 3, 26 - low), deep, rim=False)
        else:
            r.part(r.rect(dxs - 4, 26 - low, dxs + 4, 31 - low), deep, rim=False)
        r.part(r.rect(dxs - 8, 21 - low, dxs - 1, 25 - low), moss, rim=False)
        r.part(r.ell(dxs + 5, 8 - low, 3, 2), moss, rim=False)
    else:
        for i, (lx, off) in enumerate(((-3, step), (3, -step))):
            pp_ = deep if i == 0 else rock
            r.part(r.rect(lx - 3.5 + off * 2, 0, lx + 3.5 + off * 2, 12 - low), pp_)
            r.part(r.rect(lx - 5 + off * 2, 0, lx + 4 + off * 2, 3), pp_)
        r.part(r.rect(dxs - 7, 11 - low, dxs + 7, 25 - low), rock)
        r.part(r.rect(dxs - 5, 13 - low, dxs + 5, 17 - low), deep, rim=False)
        fwd = (a["fx"] * 4) if pose == "fight" else 0
        ax = dxs - 4 - fwd
        ay = 12 + (3 if pose == "special" else 0) + (a["fx"] * 2 if pose == "special" else 0) - low
        r.part(r.line((dxs, 21 - low), (ax, ay), 5.5), rock)
        r.part(r.rect(ax - 4, ay - 4, ax + 3, ay + 1), deep)
        r.part(r.rect(dxs - 4, 25 - low, dxs + 4, 32 - low), rock)
        r.dot(dxs - 3.5, 29 - low, glow, 1.2)
        r.part(r.rect(dxs - 3, 21 - low, dxs + 4, 25 - low), moss, rim=False)
        r.part(r.ell(dxs + 6, 14 - low, 2.5, 2), moss, rim=False)
    if pose == "special":
        for i, (bx, by) in enumerate(((-12, 30), (12, 28), (0, 36))):
            if i < a["fx"]:
                r.dot(bx, by, glow, 1.3)
    return r.render()


CREATURES = {"slime": slime, "bat": bat, "beetle": beetle, "wolf": wolf, "wisp": wisp, "golem": golem}
BATTLE_K = {"slime": 1.8, "bat": 1.3, "beetle": 1.25, "wolf": 1.1, "wisp": 1.5, "golem": 1.6}


def draw(name, view, phase=0, k=1.0, size=(32, 64), pose=None, pp=0):
    from PIL import Image
    if view == "east":
        return draw(name, "west", phase, k, size, pose, pp).transpose(Image.FLIP_LEFT_RIGHT)
    img = CREATURES[name](view, phase, k, size, pose, pp)
    box = img.getbbox()
    if box and box[3] > size[1] - 1:  # keep the outline on the last row, never below it
        shifted = Image.new("RGBA", img.size, (0, 0, 0, 0))
        shifted.alpha_composite(img, (0, size[1] - 1 - box[3]))
        img = shifted
    return img
