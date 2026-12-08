"""64 x 64 combat and interaction effect animations.

Effects use only fully opaque pixels. Every shape carries a dark outline, so
the bright centre reads on dark scenes and the outline reads on light scenes.
"""
from __future__ import annotations

from dataclasses import dataclass
from math import cos, pi, sin
from typing import Callable

from pixelkit import Sprite, hexcolor, star_points

SIZE = 64
FRAME_SECONDS = 0.07


@dataclass
class EffectSpec:
    id: str
    name: str
    purpose: str
    frames: int
    anchor: tuple[int, int]
    placement: str
    render: Callable[[int, int], Sprite]  # (frame, frame count) -> sprite
    tags: tuple[str, ...] = ()


EFFECTS: list[EffectSpec] = []


def effect(id, name, purpose, frames, anchor, placement, tags=()):
    def register(fn):
        EFFECTS.append(EffectSpec(id, name, purpose, frames, anchor, placement, fn, tuple(tags)))
        return fn
    return register


def eased(i: int, n: int) -> float:
    return i / max(1, n - 1)


def ring_poly(cx, cy, r_out, r_in, a0, a1, steps=24):
    outer = [(cx + r_out * cos(a0 + (a1 - a0) * k / steps), cy + r_out * sin(a0 + (a1 - a0) * k / steps)) for k in range(steps + 1)]
    inner = [(cx + r_in * cos(a1 - (a1 - a0) * k / steps), cy + r_in * sin(a1 - (a1 - a0) * k / steps)) for k in range(steps + 1)]
    return outer + inner


INK_VIOLET = hexcolor("#2b1f4a")
INK_GREEN = hexcolor("#123a2c")
INK_BLUE = hexcolor("#14284f")
INK_RED = hexcolor("#4a1620")
INK_BROWN = hexcolor("#3a2a22")


def taper_arc(cx, cy, radius, thick, a0, a1, steps=28):
    """A crescent along a circle arc, thickest in the middle and tapering to points."""
    outer, inner = [], []
    for k in range(steps + 1):
        u = k / steps
        a = a0 + (a1 - a0) * u
        t = thick * sin(pi * u) ** 0.8 / 2
        outer.append((cx + (radius + t) * cos(a), cy + (radius + t) * sin(a)))
        inner.append((cx + (radius - t) * cos(a), cy + (radius - t) * sin(a)))
    return outer + inner[::-1]


@effect("slash", "Blade slash", "Attack feedback: a crescent blade arc across the target.", 6, (32, 32), "Centre on the target.", ("attack",))
def slash(i, n):
    s = Sprite(SIZE, SIZE)
    a_start, a_end = 0.2, 1.32  # radians, sweeping down-left across the centre
    heads = (0.4, 0.75, 1.0, 1.0, 1.0, 1.0)
    tails = (0.0, 0.0, 0.0, 0.25, 0.55, 0.8)
    thicks = (11, 17, 17, 14, 10, 6)
    k = min(i, 5)
    head = a_start + (a_end - a_start) * heads[k]
    tail = a_start + (a_end - a_start) * tails[k]
    thick = thicks[k]
    s.poly(taper_arc(0, 0, 46, thick, tail, head), hexcolor("#5fb8f0"))
    s.poly(taper_arc(0, 0, 46, thick * 0.72, tail, head), hexcolor("#bff2ff"))
    s.poly(taper_arc(0, 0, 46, thick * 0.3, tail, head), hexcolor("#ffffff"))
    if k < 4:
        x, y = 46 * cos(head), 46 * sin(head)
        s.poly(star_points(x, y, 7, 2, 4), hexcolor("#ffffff"))
    s.outline(INK_VIOLET)
    return s


@effect("impact-spark", "Impact spark", "Hit feedback: a spiky yellow burst for hits and blocked strikes.", 5, (32, 32), "Centre on the point of impact.", ("attack",))
def impact(i, n):
    s = Sprite(SIZE, SIZE)
    p = eased(i, n)
    r = 6 + 16 * (p ** 0.6)
    inner = r * (0.55 - 0.3 * p)
    pts = star_points(32, 32, r, max(2, inner), 8, -pi / 2)
    s.poly(pts, hexcolor("#f0702a"))
    pts2 = star_points(32, 32, r * 0.78, max(1.5, inner * 0.8), 8, -pi / 2 + pi / 8)
    s.poly(pts2, hexcolor("#f7c548"))
    s.poly(star_points(32, 32, r * 0.45, max(1, inner * 0.5), 8, -pi / 2), hexcolor("#fff3b0"))
    if p > 0.5:
        for k in range(6):
            a = k * pi / 3 + 0.4
            d = r * 1.05 + 4
            s.ellipse(round(32 + d * cos(a)) - 1, round(32 + d * sin(a)) - 1, round(32 + d * cos(a)) + 1, round(32 + d * sin(a)) + 1, hexcolor("#f7c548"))
    s.outline(INK_RED)
    return s


def bolt(s: Sprite, x_top: float, seed: int, widths: tuple[int, int]):
    pts = [(x_top, 5)]
    x = x_top
    for step in range(1, 7):
        x += ((seed * 7 + step * 11) % 15 - 7)
        x = max(20, min(44, x))
        pts.append((x, 5 + step * 8))
    pts.append((32 + (seed % 5 - 2), 52))
    s.line(pts, hexcolor("#f0c63e"), widths[0])
    s.line(pts, hexcolor("#fff7c4"), widths[1])
    return pts


@effect("lightning-strike", "Lightning strike", "Rowan's multi-target special: a jagged bolt that lands in a flash.", 6, (32, 52), "Anchor at the target's feet; repeat per target.", ("special", "attack"))
def lightning(i, n):
    s = Sprite(SIZE, SIZE)
    if i == 0:
        s.poly(star_points(32, 52, 7, 2, 6), hexcolor("#fff7c4"))
        bolt(s, 30, 3, (2, 1))
    elif i < n - 1:
        w = (6, 3) if i in (1, 2) else (4, 2)
        bolt(s, 32 - 2 + i, 3 + i, w)
        if i in (1, 2):
            bolt(s, 24, 9, (3, 1))
        burst = 10 - i
        s.poly(star_points(32, 52, burst, 3, 8), hexcolor("#f0c63e"))
        s.poly(star_points(32, 52, burst * 0.6, 2, 8, 0.4), hexcolor("#ffffff"))
    else:
        s.poly(star_points(32, 52, 6, 2, 8), hexcolor("#f0c63e"))
        for k in range(5):
            a = pi + k * pi / 4
            s.px(round(32 + 12 * cos(a)), round(52 + 8 * sin(a)), hexcolor("#fff7c4"))
    s.outline(INK_VIOLET)
    return s


@effect("heal-burst", "Healing burst", "Heal feedback: a green ring and rising plus sparkles.", 8, (32, 50), "Anchor at the target's feet.", ("heal",))
def heal(i, n):
    s = Sprite(SIZE, SIZE)
    p = eased(i, n)
    r = 6 + 16 * p
    if p < 0.85:
        t = 5 - 3 * p
        s.ellipse(round(32 - r), round(50 - r * 0.45), round(32 + r), round(50 + r * 0.45), hexcolor("#58d27a"))
        s.ellipse(round(32 - r + t), round(50 - r * 0.45 + t * 0.4), round(32 + r - t), round(50 + r * 0.45 - t * 0.4), (0, 0, 0, 0))
    for k, (dx, phase) in enumerate(((-14, 0.0), (0, 0.18), (13, 0.32), (-5, 0.5))):
        q = (p * 1.2 + phase) % 1.0
        y = 48 - 38 * q
        if q < 0.95:
            size = 5 if q < 0.7 else 3
            x = 32 + dx
            col = hexcolor("#d9ffe6") if k % 2 else hexcolor("#ffffff")
            s.rect(round(x - 1), round(y - size), round(x + 1), round(y + size), col)
            s.rect(round(x - size), round(y - 1), round(x + size), round(y + 1), col)
            s.px(round(x), round(y), hexcolor("#58d27a"))
    s.outline(INK_GREEN)
    return s


@effect("support-aura", "Support aura", "Buff feedback: gold-and-blue chevrons rising around an ally.", 8, (32, 50), "Anchor at the target's feet.", ("support",))
def support(i, n):
    s = Sprite(SIZE, SIZE)
    p = i / n  # a loop: the last frame is one step before the first
    for k, (dx, phase, col) in enumerate(((-16, 0.0, "#f0c63e"), (0, 0.34, "#7fb6ff"), (16, 0.67, "#f0c63e"))):
        q = (p * 1.0 + phase) % 1.0
        y = 40 - 30 * q
        x = 32 + dx
        size = 7 if q < 0.8 else 4
        for off in (0, 7):
            s.poly([(x - size, y + off + size), (x, y + off - 1), (x + size, y + off + size), (x + size, y + off + size + 3), (x, y + off + 3), (x - size, y + off + size + 3)], hexcolor(col))
        s.poly([(x - size + 2, y + size), (x, y + 1), (x + size - 2, y + size), (x + size - 2, y + size + 1), (x, y + 3), (x - size + 2, y + size + 1)], hexcolor("#ffffff"))
    ang = p * 2 * pi
    for k in range(3):
        a = ang + k * 2 * pi / 3
        s.poly(star_points(32 + 20 * cos(a), 38 + 9 * sin(a), 3, 1, 4), hexcolor("#ffffff"))
    s.outline(INK_BLUE)
    return s


@effect("guard-shield", "Guard flash", "Defence feedback: a shield glyph that flashes and shrinks away.", 6, (32, 32), "Centre on the guarding actor.", ("defend",))
def guard(i, n):
    s = Sprite(SIZE, SIZE)
    p = eased(i, n)
    k = 1.15 - 0.45 * p if i > 0 else 0.7
    cx, cy = 32, 32
    pts = [(cx - 14 * k, cy - 14 * k), (cx + 14 * k, cy - 14 * k), (cx + 14 * k, cy + 3 * k), (cx, cy + 18 * k), (cx - 14 * k, cy + 3 * k)]
    s.poly(pts, hexcolor("#5fb8f0"))
    s.poly([(cx - 10 * k, cy - 10 * k), (cx + 10 * k, cy - 10 * k), (cx + 10 * k, cy + 2 * k), (cx, cy + 13 * k), (cx - 10 * k, cy + 2 * k)], hexcolor("#bff2ff"))
    s.poly([(cx - 10 * k, cy - 10 * k), (cx, cy - 10 * k), (cx, cy + 13 * k), (cx - 10 * k, cy + 2 * k)], hexcolor("#ffffff"))
    s.rect(round(cx - 1 * k), round(cy - 8 * k), round(cx + 1 * k), round(cy + 9 * k), hexcolor("#5fb8f0"))
    if p < 0.7:
        r = 17 + 7 * p
        for a in range(8):
            ang = a * pi / 4 + 0.3
            s.poly(star_points(cx + r * cos(ang), cy + r * sin(ang), 3, 1, 4), hexcolor("#ffffff"))
    s.outline(INK_BLUE)
    return s


@effect("special-burst", "Special burst", "Special-move feedback: a rotating gold-and-violet star with orbiting sparks.", 8, (32, 32), "Centre on the actor or target.", ("special",))
def special(i, n):
    s = Sprite(SIZE, SIZE)
    p = eased(i, n)
    grow = 0.45 + 0.75 * (1 - abs(2 * p - 1) ** 2)
    s.poly(star_points(32, 32, 24 * grow, 6 * grow, 4, p * pi / 2 - pi / 2), hexcolor("#9a6ae0"))
    s.poly(star_points(32, 32, 19 * grow, 4.5 * grow, 4, p * pi / 2 - pi / 2), hexcolor("#f0c63e"))
    s.poly(star_points(32, 32, 11 * grow, 3 * grow, 4, p * pi / 2 - pi / 2 + pi / 4), hexcolor("#fff7c4"))
    for k in range(5):
        a = p * pi + k * 2 * pi / 5
        r = 26 * (0.6 + 0.4 * p)
        s.ellipse(round(32 + r * cos(a)) - 1, round(32 + r * sin(a)) - 1, round(32 + r * cos(a)) + 1, round(32 + r * sin(a)) + 1, hexcolor("#ffffff"))
    s.outline(INK_VIOLET)
    return s


@effect("pickup-glint", "Pickup glint", "Interaction feedback: a twinkle for pickups, chests and inspected objects.", 6, (32, 32), "Centre on the object.", ("interaction",))
def glint(i, n):
    s = Sprite(SIZE, SIZE)
    p = eased(i, n)
    size = (4, 12, 20, 16, 10, 5)[i % 6]
    s.poly(star_points(32, 32, size, max(1.5, size * 0.2), 4), hexcolor("#ffffff"))
    if size > 6:
        s.poly(star_points(32, 32, size * 0.6, max(1.2, size * 0.14), 4, -pi / 4), hexcolor("#bff2ff"))
    for k, (dx, dy, delay) in enumerate(((-18, -10, 1), (16, -14, 2), (14, 14, 3), (-14, 12, 4))):
        q = (i - delay) % 6
        if 0 <= i - delay <= 3:
            sz = (2, 4, 3, 1)[i - delay]
            s.poly(star_points(32 + dx, 32 + dy, sz + 1, 1, 4), hexcolor("#fff7c4"))
    s.outline(INK_BLUE)
    return s


@effect("run-dust", "Dust puffs", "Escape feedback: kicked-up dust puffs for running away or landing.", 6, (32, 52), "Anchor at the actor's feet.", ("run",))
def dust(i, n):
    s = Sprite(SIZE, SIZE)
    p = i / n
    for k, (dx, dy, r0, delay) in enumerate(((-12, 0, 5, 0.0), (4, 2, 6, 0.1), (16, -1, 4, 0.2), (-2, -4, 4, 0.3))):
        q = max(0.0, min(1.0, (p - delay) / (1 - delay)))
        if q <= 0 and p < delay:
            continue
        r = r0 + 7 * q
        x = 32 + dx * (0.6 + 0.8 * q)
        y = 50 + dy - 12 * q
        if q >= 0.98:
            continue
        s.ellipse(round(x - r), round(y - r), round(x + r), round(y + r), hexcolor("#d8c8a8"))
        s.ellipse(round(x - r + 1), round(y - r + 1), round(x + r - 3), round(y + r - 3), hexcolor("#f3e8d0"))
        s.ellipse(round(x - r + 2), round(y - r + 2), round(x - 1), round(y - 1), hexcolor("#ffffff")) if r > 6 else None
    s.outline(INK_BROWN)
    return s


@effect("poison-bubbles", "Poison bubbles", "Status feedback: green bubbles rising and popping over an afflicted actor.", 6, (32, 56), "Anchor at the actor's feet; loop while poisoned.", ("status",))
def poison(i, n):
    s = Sprite(SIZE, SIZE)
    for k, (dx, phase, r) in enumerate(((-14, 0.0, 5), (2, 0.33, 7), (15, 0.66, 4), (-4, 0.5, 3))):
        q = (i / n + phase) % 1.0
        y = 54 - 46 * q
        x = 32 + dx + 3 * sin(q * 2 * pi)
        if q > 0.9:
            for a in range(4):
                ang = a * pi / 2 + pi / 4
                s.px(round(x + (r + 2) * cos(ang)), round(y + (r + 2) * sin(ang)), hexcolor("#d8ffb8"))
            continue
        s.ellipse(round(x - r), round(y - r), round(x + r), round(y + r), hexcolor("#7bd05a"))
        s.ellipse(round(x - r + 1), round(y - r + 1), round(x + r - 1), round(y + r - 1), hexcolor("#a6f08a"))
        s.ellipse(round(x - r + 2), round(y - r + 2), round(x - r + 3 + r // 3), round(y - r + 3 + r // 3), hexcolor("#ffffff"))
    s.outline(INK_GREEN)
    return s
