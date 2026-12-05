"""Tiny pixel painter for the Epic 33 people and creatures family.

Every sprite is built from filled parts (sets of pixels). A part gets a base colour, a one-pixel
light rim along its top edge and a shade rim along its bottom and right edge. After all parts are
placed, a one-pixel outline is added around the silhouette, taking its colour from the neighbouring
part. Nothing here resamples or smooths: all alpha is 0 or 255.
"""
from PIL import Image, ImageDraw

CELL_W, CELL_H = 32, 64


class Mask:
    """A set of pixels with drawing helpers. Boxes are inclusive pixel boxes."""

    def __init__(self, pixels=None):
        self.p = set(pixels or ())

    def _draw(self, fn):
        img = Image.new("L", (224, 224), 0)
        fn(ImageDraw.Draw(img))
        w, h = img.size
        data = img.load()
        box = img.getbbox()
        if box:
            for y in range(box[1], box[3]):
                for x in range(box[0], box[2]):
                    if data[x, y]:
                        self.p.add((x - 48, y - 48))  # allow drawing outside the cell
        return self

    def _o(self, v):
        return v + 48

    def ell(self, x0, y0, x1, y1):
        o = self._o
        return self._draw(lambda d: d.ellipse((o(x0), o(y0), o(x1), o(y1)), fill=255))

    def rect(self, x0, y0, x1, y1):
        for y in range(y0, y1 + 1):
            for x in range(x0, x1 + 1):
                self.p.add((x, y))
        return self

    def poly(self, pts):
        o = self._o
        return self._draw(lambda d: d.polygon([(o(x), o(y)) for x, y in pts], fill=255))

    def line(self, a, b, w=1):
        o = self._o
        return self._draw(lambda d: d.line([(o(a[0]), o(a[1])), (o(b[0]), o(b[1]))], fill=255, width=w))

    def dot(self, *pts):
        self.p.update(pts)
        return self

    def sub(self, other):
        self.p -= other.p
        return self

    def both(self, other):
        self.p &= other.p
        return self

    def move(self, dx, dy):
        self.p = {(x + dx, y + dy) for x, y in self.p}
        return self

    def mirrored(self, axis2=31):
        """Mirror across the vertical axis (x -> axis2 - x), default the cell centre."""
        return Mask({(axis2 - x, y) for x, y in self.p})


def shade_of(c, f):
    return tuple(max(0, min(255, int(v * f))) for v in c)


class Pal:
    """base, shade, light and outline colours for one material."""

    def __init__(self, base, shade=None, light=None, line=None):
        self.base = base
        self.shade = shade or shade_of(base, 0.72)
        self.light = light or tuple(min(255, int(v * 1.18 + 14)) for v in base)
        self.line = line or shade_of(base, 0.38)


class Sprite:
    def __init__(self, line_default=(24, 20, 36)):
        self.px = {}
        self.line_default = line_default

    def part(self, mask, pal, rim=True, inner=False, keep=None):
        """Paint a mask. `inner` draws a full outline inside the part's own edge."""
        m = mask.p
        if keep is not None:
            m = m & keep.p
        for (x, y) in m:
            c = pal.base
            if rim:
                top = (x, y - 1) not in m
                bot = (x, y + 1) not in m or (x + 1, y) not in m
                if bot:
                    c = pal.shade
                elif top or (x - 1, y) not in m:
                    c = pal.light
            if inner and any(n not in m for n in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1))):
                c = pal.line
            self.px[(x, y)] = (c, pal.line)
        return self

    def paint(self, pixels, colour, line=None):
        """Place individual pixels (details such as eyes) keeping the outline colour beneath."""
        for pt in pixels:
            old = self.px.get(pt)
            self.px[pt] = (colour, line or (old[1] if old else self.line_default))
        return self

    def erase(self, mask):
        for pt in mask.p:
            self.px.pop(pt, None)
        return self

    def mirror_x(self):
        s = Sprite(self.line_default)
        s.px = {(31 - x, y): v for (x, y), v in self.px.items()}
        return s

    def render(self, outline=True, size=(CELL_W, CELL_H)):
        img = Image.new("RGBA", size, (0, 0, 0, 0))
        put = img.load()
        for (x, y), (c, _) in self.px.items():
            if 0 <= x < size[0] and 0 <= y < size[1]:
                put[x, y] = (*c, 255)
        if outline:
            adds = {}
            for (x, y), (_, ln) in self.px.items():
                for n in ((x, y + 1), (x - 1, y), (x + 1, y), (x, y - 1)):
                    if n not in self.px and n not in adds:
                        adds[n] = ln
            for (x, y), ln in adds.items():
                if 0 <= x < size[0] and 0 <= y < size[1]:
                    put[x, y] = (*ln, 255)
        return img


def flip(img):
    return img.transpose(Image.FLIP_LEFT_RIGHT)
