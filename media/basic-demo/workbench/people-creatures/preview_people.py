import sys
from PIL import Image
import people, cast
from importlib import reload

def sheet(chars, scale=6, out="/tmp/people-preview.png"):
    views = ["south", "west", "east", "north"]
    rows = []
    W = 32 * scale
    img = Image.new("RGBA", (W * 4 * len(chars) // 1 if False else W * 4 * 1, 64 * scale * len(chars)), (92, 118, 78, 255))
    for r, sp in enumerate(chars):
        for c, v in enumerate(views):
            f = people.draw(sp, v, 0).resize((W, 64 * scale), Image.NEAREST)
            img.alpha_composite(f, (c * W, r * 64 * scale))
    img.save(out)

if __name__ == "__main__":
    names = sys.argv[1:] or [c["id"] for c in cast.CAST]
    chars = [c for c in cast.CAST if c["id"] in names]
    sheet(chars, scale=int(6 if len(chars) <= 2 else 4))
