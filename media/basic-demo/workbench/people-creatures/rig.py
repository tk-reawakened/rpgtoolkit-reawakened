"""Local-coordinate drawing rig for creatures: x runs right of the cell centre, y runs up from the baseline.

A sprite drawn with scale k=1 is a world actor (32x64 cell); k near 1.7 gives the bigger battle picture
(64x64 cell). All creatures face west (left) in side views; a battle enemy mirrors the result to face the party.
"""
from pixel import Mask, Pal, Sprite


class Rig:
    def __init__(self, w, h, k, line=(22, 18, 34)):
        self.w, self.h, self.k = w, h, k
        self.x0 = w // 2
        self.y0 = h - 2  # local y=0 is the line under the last body row; the outline lands on h-2
        self.s = Sprite(line)

    def X(self, x):
        return int(round(self.x0 + x * self.k))

    def Y(self, y):
        return int(round(self.y0 - y * self.k))

    def ell(self, cx, cy, rx, ry):
        return Mask().ell(self.X(cx - rx), self.Y(cy + ry), max(self.X(cx - rx), self.X(cx + rx) - 1), self.Y(cy - ry) - 1)

    def rect(self, x0, y0, x1, y1):
        left, top = self.X(x0), self.Y(y1)
        return Mask().rect(left, top, max(left, self.X(x1) - 1), max(top, self.Y(y0) - 1))

    def poly(self, pts):
        return Mask().poly([(self.X(x), self.Y(y)) for x, y in pts])

    def line(self, a, b, w=1):
        return Mask().line((self.X(a[0]), self.Y(a[1])), (self.X(b[0]), self.Y(b[1])), max(1, int(round(w * self.k))))

    def part(self, mask, pal, **kw):
        self.s.part(mask, pal, **kw)
        return self

    def dot(self, x, y, colour, size=1):
        n = max(1, int(round(size * self.k)))
        px = [(self.X(x) + i, self.Y(y) - j) for i in range(n) for j in range(n)]
        self.s.paint(px, colour)
        return self

    def px(self, x, y, colour):
        self.s.paint([(self.X(x), self.Y(y))], colour)
        return self

    def render(self, view=None):
        return self.s.render(size=(self.w, self.h))
