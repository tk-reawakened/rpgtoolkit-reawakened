"""Small pixel-art drawing kit for the Epic 33.5 props, icons and effects.

Everything is drawn without anti-aliasing on the final pixel grid so the
result stays crisp at the shipped 32-pixel scale. Light comes from the upper
left. Each sprite gets a coloured outline derived from its own fills.
"""
from __future__ import annotations

from colorsys import hls_to_rgb, rgb_to_hls
from math import cos, pi, sin

from PIL import Image, ImageDraw

Color = tuple[int, int, int, int]


def hexcolor(value: str, alpha: int = 255) -> Color:
    value = value.lstrip("#")
    return (int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16), alpha)


def tone(color: Color, lightness: float = 0.0, saturation: float = 1.0, hue: float = 0.0) -> Color:
    """Return `color` with HLS lightness added, saturation scaled and hue shifted (degrees)."""
    h, l, s = rgb_to_hls(color[0] / 255, color[1] / 255, color[2] / 255)
    h = (h + hue / 360) % 1
    l = max(0.0, min(1.0, l + lightness))
    s = max(0.0, min(1.0, s * saturation))
    r, g, b = hls_to_rgb(h, l, s)
    return (round(r * 255), round(g * 255), round(b * 255), color[3])


class Ramp:
    """Five-step material ramp from highlight to deep shadow."""

    def __init__(self, base: str | Color):
        base = hexcolor(base) if isinstance(base, str) else base
        self.base = base
        self.hi = tone(base, 0.22, 0.85, -4)
        self.light = tone(base, 0.11, 0.95, -2)
        self.dark = tone(base, -0.12, 1.05, 6)
        self.deep = tone(base, -0.24, 1.1, 10)


INK = hexcolor("#2a2233")
MATERIALS = {
    "wood": Ramp("#a8733f"),
    "wood_pale": Ramp("#cf9d62"),
    "wood_dark": Ramp("#74482a"),
    "stone": Ramp("#8d94a1"),
    "stone_warm": Ramp("#a59a8e"),
    "iron": Ramp("#4b5262"),
    "steel": Ramp("#a9b4c2"),
    "brass": Ramp("#d9a93a"),
    "red": Ramp("#c9484a"),
    "teal": Ramp("#38a69f"),
    "blue": Ramp("#4a7fd0"),
    "violet": Ramp("#8a5fc9"),
    "green": Ramp("#58a04a"),
    "leaf": Ramp("#4f9b52"),
    "cream": Ramp("#eee3c6"),
    "yellow": Ramp("#f0c63e"),
    "orange": Ramp("#e08a3a"),
    "pink": Ramp("#e57fa5"),
    "glass": Ramp("#9fd8e6"),
    "white": Ramp("#f2f2ee"),
    "black": Ramp("#38363f"),
    "straw": Ramp("#d9bf5e"),
    "cloth": Ramp("#d4c7a6"),
    "soil": Ramp("#6d4a33"),
    "ember": Ramp("#f0702a"),
}


class Sprite:
    """A transparent RGBA canvas with pixel primitives (all coordinates inclusive)."""

    def __init__(self, width: int, height: int, pad: int = 0):
        """`pad` adds a transparent border all round; drawing coordinates stay relative to the unpadded area."""
        self.pad = pad
        self.width = width + 2 * pad
        self.height = height + 2 * pad
        self.image = Image.new("RGBA", (self.width, self.height), (0, 0, 0, 0))
        self.draw = ImageDraw.Draw(self.image)

    # -- primitives -----------------------------------------------------
    def px(self, x: int, y: int, color: Color) -> None:
        x, y = x + self.pad, y + self.pad
        if 0 <= x < self.width and 0 <= y < self.height:
            self.image.putpixel((x, y), color)

    def rect(self, x0: int, y0: int, x1: int, y1: int, color: Color) -> None:
        if x1 < x0 or y1 < y0:
            return
        o = self.pad
        self.draw.rectangle((x0 + o, y0 + o, x1 + o, y1 + o), fill=color)

    def poly(self, points, color: Color) -> None:
        o = self.pad
        self.draw.polygon([(round(x) + o, round(y) + o) for x, y in points], fill=color)

    def ellipse(self, x0: int, y0: int, x1: int, y1: int, color: Color) -> None:
        o = self.pad
        self.draw.ellipse((x0 + o, y0 + o, x1 + o, y1 + o), fill=color)

    def line(self, points, color: Color, width: int = 1) -> None:
        o = self.pad
        self.draw.line([(round(x) + o, round(y) + o) for x, y in points], fill=color, width=width)

    def hline(self, x0: int, x1: int, y: int, color: Color) -> None:
        self.rect(x0, y, x1, y, color)

    def vline(self, x: int, y0: int, y1: int, color: Color) -> None:
        self.rect(x, y0, x, y1, color)

    # -- shaded shapes --------------------------------------------------
    def block(self, x0: int, y0: int, x1: int, y1: int, ramp: Ramp, bevel: bool = True) -> None:
        """A flat front-facing block with a light top-left edge and dark bottom-right edge."""
        self.rect(x0, y0, x1, y1, ramp.base)
        if bevel and x1 - x0 >= 2 and y1 - y0 >= 2:
            self.hline(x0, x1, y0, ramp.light)
            self.vline(x0, y0, y1, ramp.light)
            self.hline(x0, x1, y1, ramp.dark)
            self.vline(x1, y0 + 1, y1, ramp.dark)

    def box(self, x0: int, y0: int, x1: int, y1: int, depth: int, ramp: Ramp,
            front: Ramp | None = None) -> None:
        """A 3/4-view box: lit top face of `depth` rows over a front face."""
        front = front or ramp
        self.block(x0, y0 + depth, x1, y1, front)
        self.rect(x0, y0, x1, y0 + depth - 1, ramp.light)
        self.hline(x0, x1, y0, ramp.hi)

    def column(self, x0: int, x1: int, y0: int, y1: int, ramp: Ramp) -> None:
        """A vertical round form shaded left (lit) to right (shadow)."""
        span = x1 - x0 + 1
        steps = (ramp.hi, ramp.light, ramp.base, ramp.dark, ramp.deep)
        for i in range(span):
            t = i / max(1, span - 1)
            index = 0 if t < 0.12 else 1 if t < 0.32 else 2 if t < 0.62 else 3 if t < 0.88 else 4
            self.vline(x0 + i, y0, y1, steps[index])

    def disc(self, cx: int, cy: int, rx: int, ry: int, ramp: Ramp, lit: bool = True) -> None:
        self.ellipse(cx - rx, cy - ry, cx + rx, cy + ry, ramp.base)
        if lit and rx >= 3 and ry >= 2:
            self.ellipse(cx - rx + 1, cy - ry + 1, cx + rx - 2, cy + ry - 2, ramp.light)
            self.ellipse(cx - rx + 2, cy - ry + 2, cx + rx - 3, cy + ry - 3, ramp.base)

    # -- finishing ------------------------------------------------------
    def outline(self, ink: Color | None = None, darken: float = 0.34) -> "Sprite":
        """Add a one-pixel outline on transparent pixels next to artwork."""
        src = self.image.copy()
        pix = src.load()
        out = self.image.load()
        for y in range(self.height):
            for x in range(self.width):
                if pix[x, y][3] > 0:
                    continue
                best = None
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < self.width and 0 <= ny < self.height and pix[nx, ny][3] == 255:
                        best = pix[nx, ny]
                        break
                if best is None:
                    continue
                if ink is not None:
                    out[x, y] = ink
                else:
                    out[x, y] = tone(best, -darken, 1.0)[:3] + (255,)
        return self

    def centered(self, width: int, height: int) -> Image.Image:
        """The artwork's bounding box centred on a `width` x `height` canvas (raises if it does not fit with a 1 px margin)."""
        bbox = self.image.getchannel("A").getbbox()
        art = self.image.crop(bbox)
        if art.width > width - 2 or art.height > height - 2:
            raise ValueError(f"artwork {art.size} does not fit {width}x{height} with a margin")
        out = Image.new("RGBA", (width, height))
        out.alpha_composite(art, ((width - art.width) // 2, (height - art.height) // 2))
        return out

    def mirrored(self) -> "Sprite":
        copy = Sprite(self.width, self.height)
        copy.image = self.image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        copy.draw = ImageDraw.Draw(copy.image)
        return copy


def star_points(cx: float, cy: float, outer: float, inner: float, points: int = 4, turn: float = -pi / 2):
    result = []
    for i in range(points * 2):
        radius = outer if i % 2 == 0 else inner
        angle = turn + i * pi / points
        result.append((cx + radius * cos(angle), cy + radius * sin(angle)))
    return result


def checker(size: tuple[int, int], a: str, b: str, cell: int = 4) -> Image.Image:
    image = Image.new("RGBA", size)
    d = ImageDraw.Draw(image)
    ca, cb = hexcolor(a), hexcolor(b)
    for y in range(0, size[1], cell):
        for x in range(0, size[0], cell):
            d.rectangle((x, y, x + cell - 1, y + cell - 1), fill=ca if (x // cell + y // cell) % 2 == 0 else cb)
    return image


def zoom(image: Image.Image, factor: int) -> Image.Image:
    return image.resize((image.width * factor, image.height * factor), Image.Resampling.NEAREST)
