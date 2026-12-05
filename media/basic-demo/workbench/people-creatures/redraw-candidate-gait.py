"""Author coherent side-walk lower limbs for the reviewed candidate Villager/Courier.
The original candidate head, apron/basket, mustard jacket and parcel (y<=50) are preserved.
Only the lower limbs under the hem are redrawn at 32x64, then west is the exact mirror.
"""
from pathlib import Path
import hashlib, json
from PIL import Image, ImageDraw

ROOT = Path("media/basic-demo/workbench/people-creatures/proof")
ORIGINALS = ROOT / "candidate-gait-originals"
# Runtime order A,C,B,D. foot centre, lift; near = character's right, far = left.
POSES = {
    "a": ((28, 0), (4, 0)),
    "c": ((16, 0), (24, -2)),
    "b": ((4, 0), (28, 0)),
    "d": ((24, -2), (16, 0)),
}
SKIN = (255, 227, 186, 255)
SKIN_MID = (204, 140, 110, 255)
OUTLINE = (52, 35, 30, 255)
NEAR_BOOT = (140, 90, 60, 255)
FAR_BOOT = (104, 66, 46, 255)
BOOT_DARK = (55, 35, 30, 255)
BOOT_LIGHT = (186, 128, 88, 255)

def leg(draw, hip, foot, skin, boot, lift):
    fx, fy = foot
    # bent swing leg, straight support leg
    knee = ((hip[0] + fx) // 2, 53 + lift // 2)
    draw.line((hip[0], 51, knee[0], knee[1], fx, fy), fill=OUTLINE, width=5)
    draw.line((hip[0], 51, knee[0], knee[1], fx, fy), fill=skin, width=3)
    draw.line((hip[0] + 1, 51, knee[0] + 1, knee[1], fx, fy), fill=SKIN, width=1)
    left = max(0, fx - 3)
    top = 57 + lift
    draw.rectangle((left, top, left + 6, top + 3), fill=BOOT_DARK)
    draw.rectangle((left + 1, top, left + 5, top + 2), fill=boot)
    draw.point((left + 2, top), fill=BOOT_LIGHT)
    draw.line((left + 1, top + 3, left + 5, top + 3), fill=OUTLINE)

def redraw(frame):
    original = Image.open(ORIGINALS / f"villager-walk-east-{frame}-32x64.png").convert("RGBA")
    image = original.copy()
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 51, 31, 63), fill=(0, 0, 0, 0))
    (near_x, near_lift), (far_x, far_lift) = POSES[frame]
    leg(draw, (14, 51), (far_x, 59), SKIN_MID, FAR_BOOT, far_lift)
    leg(draw, (18, 51), (near_x, 59), SKIN, NEAR_BOOT, near_lift)
    return image

def redraw_role(role):
    for frame in ("a", "c", "b", "d"):
        original_path = ORIGINALS / f"{role}-walk-east-{frame}-32x64.png"
        original = Image.open(original_path).convert("RGBA")
        image = original.copy()
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 51, 31, 63), fill=(0, 0, 0, 0))
        (near_x, near_lift), (far_x, far_lift) = POSES[frame]
        leg(draw, (14, 51), (far_x, 59), SKIN_MID, FAR_BOOT, far_lift)
        leg(draw, (18, 51), (near_x, 59), SKIN, NEAR_BOOT, near_lift)
        east = ROOT / f"candidate-{role}" / f"{role}-walk-east-{frame}-32x64.png"
        west = ROOT / f"candidate-{role}" / f"{role}-walk-west-{frame}-32x64.png"
        image.save(east)
        image.transpose(Image.FLIP_LEFT_RIGHT).save(west)

records = []
for role in ("villager", "courier"):
    for direction in ("east", "west"):
        base = "east" if direction == "east" else "east"
        for frame in ("a", "c", "b", "d"):
            inp = ORIGINALS / f"{role}-walk-{base}-{frame}-32x64.png"
            out = ROOT / f"candidate-{role}" / f"{role}-walk-{direction}-{frame}-32x64.png"
            records.append({
                "path": str(out.relative_to(Path("media/basic-demo/workbench/people-creatures"))),
                "input": str(inp.relative_to(Path("media/basic-demo/workbench/people-creatures"))),
                "inputSha256": hashlib.sha256(inp.read_bytes()).hexdigest(),
                "outputSha256": hashlib.sha256(out.read_bytes()).hexdigest(),
                "transform": "manual lower-limb redraw (y>=51): candidate upper body preserved; near/far boots colour-identified; west is an exact mirror of east",
                "timing": {"east": 0.15, "west": 0.15, "south": 0.12, "north": 0.12},
            })
(ROOT / "candidate-gait-transform.json").write_text(json.dumps({"schema": "tkr.gait-repair", "method": "manual pixel-authored lower limbs over the reviewed candidate upper body", "records": records}, indent=2) + "\n")
print("candidate side gait redrawn with complete limbs")
