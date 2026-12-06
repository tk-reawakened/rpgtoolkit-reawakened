"""Per-person battle configuration and effects for the human roles."""
from pathlib import Path
from PIL import Image
import battle as B
import people
import cast

ARCHIVE = Path(__file__).resolve().parents[2]


def fx_lightning(img, i, c):
    x, y = c
    n = i + 1
    B.bolt(img, [(x - 6, y - 8), (x - 2, y - 3), (x - 5, y - 2), (x + 1, y + 5)], (255, 232, 80))
    if n >= 2:
        B.bolt(img, [(x + 6, y - 9), (x + 3, y - 4), (x + 7, y - 3), (x + 2, y + 4)], (255, 232, 80))
    if n >= 3:
        B.spark(img, x - 12, y - 2, (255, 255, 200), 2)
        B.spark(img, x + 13, y - 4, (255, 255, 200), 2)


def fx_aura(img, i, c):
    x, y = c
    for k in range(i + 1):
        B.spark(img, x - 10 + k * 8, y + 22 - k * 3, (255, 214, 96), 1)
        B.spark(img, x + 10 - k * 5, y + 30 + k * 2, (255, 244, 180), 1)
    B.ring(img, x + 1, y + 3, 6 + i * 2, (255, 214, 96))


def fx_heal(img, i, c):
    x, y = c
    pts = [(x - 7, y - 3), (x + 8, y - 6), (x - 2, y - 9)]
    for k in range(i + 1):
        B.plus(img, pts[k][0], pts[k][1], (120, 236, 150), big=False)
    B.ring(img, x + 1, y + 2, 5 + i, (160, 244, 190))


def fx_message(img, i, c):
    x, y = c
    for k in range(i + 1):
        B.spark(img, x - 9 + k * 8, y - 4 - k * 3, (255, 140, 200), 1)
    B.ring(img, x - 3, y + 2, 4 + i * 2, (255, 190, 226))


def fx_flare(img, i, c):
    x, y = c
    B.ring(img, x + 3, y + 3, 5 + i * 3, (255, 90, 60))
    B.ring(img, x + 3, y + 3, 7 + i * 3, (255, 190, 80))
    for k in range(i + 1):
        B.spark(img, x - 12 + k * 4, y + 14 - k * 5, (255, 96, 60), 1)
        B.spark(img, x + 16 - k * 4, y + 12 - k * 6, (255, 200, 90), 1)


def fx_coin(img, i, c):
    x, y = c
    for k in range(i + 1):
        B.spark(img, x - 8 + k * 7, y - 2 - k * 3, (255, 218, 90), 1)
    B.ring(img, x + 1, y + 3, 4 + i * 2, (255, 218, 90))


def fx_leaf(img, i, c):
    x, y = c
    for k in range(i + 1):
        B.spark(img, x - 8 + k * 7, y - 2 - k * 3, (120, 214, 110), 1)
    B.ring(img, x + 1, y + 3, 4 + i * 2, (170, 230, 150))


def fx_dash(img, i, c):
    x, y = c
    for k in range(i + 1):
        d = k * 3
        B.bolt(img, [(x + 18, y + 14 + d * 2), (x + 8, y + 14 + d * 2)], (120, 220, 250), (230, 250, 255))
        B.spark(img, x - 8 + k * 6, y - 2 - k * 3, (160, 232, 255), 1)


def _cell(path):
    return Image.open(path).convert("RGBA")


def humans():
    """Return a list of dicts: id, name, west standing cell, battle config."""
    out = []
    hero = ARCHIVE / "Bitmap" / "characters" / "hero" / "west-01.png"
    mum = ARCHIVE / "Bitmap" / "characters" / "mum" / "west-01.png"
    out.append(dict(id="hero", cell=_cell(hero), sleeve=(234, 221, 177), skin=(118, 160, 202), line=(14, 20, 30), weapon="foil", fx=fx_lightning, shoulder=(14, 31)))
    out.append(dict(id="mum", cell=_cell(mum), sleeve=(168, 108, 110), skin=(118, 160, 202), line=(26, 14, 22), weapon=None, fx=fx_aura, shoulder=(14, 31)))
    by_id = {c["id"]: c for c in cast.CAST}
    cfg = {
        "pip": dict(weapon=None, fx=fx_heal),
        "destiny": dict(weapon="phone", fx=fx_message),
        "darren": dict(weapon=None, fx=fx_flare),
        "townsperson-shopkeeper": dict(weapon="broom", fx=fx_coin),
        "townsperson-villager": dict(weapon=None, fx=fx_leaf),
        "townsperson-courier": dict(weapon="parcel", fx=fx_dash),
    }
    for sp in cast.CAST:
        k = cfg[sp["id"]]
        sl = (sp.get("sleeve_pal") or sp["top_pal"]).base
        out.append(dict(id=sp["id"], cell=people.draw(sp, "west", 0), sleeve=sl, skin=sp["skin_pal"].base,
                        line=sp["skin_pal"].line, shoulder=(15, 31), **k))
    return out
