import sys
from PIL import Image
import battle, fighters
sc = 3
hs = fighters.humans()
ids = sys.argv[1:] or [h["id"] for h in hs]
sel = [h for h in hs if h["id"] in ids]
rows = []
img = Image.new("RGBA", (64 * sc * 13, 64 * sc * len(sel)), (60, 70, 120, 255))
for r, h in enumerate(sel):
    P = battle.humans_poses(h["cell"], h)
    col = 0
    for stance in ("rest", "fight", "defend", "special", "die"):
        for f in P[stance]:
            img.alpha_composite(f.resize((64 * sc, 64 * sc), Image.NEAREST), (col * 64 * sc, r * 64 * sc)); col += 1
img.save("/tmp/battle.png")
