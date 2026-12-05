"""Author coherent 32 px side-walk lower limbs over reviewed candidate upper bodies.
Inputs are the committed pre-gait originals; outputs and clip delays are deterministic.
"""
from pathlib import Path
import hashlib, json, subprocess
from PIL import Image, ImageDraw

ROOT = Path("media/basic-demo/workbench/people-creatures/proof")
ORIGINALS = ROOT / "candidate-gait-originals"
# Runtime order A,C,B,D. Near = character right, far = left. Contact targets keep a transparent edge.
POSES = {
    "a": ((27, 0), (3, 0)),
    "c": ((15, 0), (23, -2)),
    "b": ((3, 0), (27, 0)),
    "d": ((23, -2), (15, 0)),
}
STYLE = {
    "villager": {"leg": (204, 140, 110, 255), "light": (255, 227, 186, 255)},
    "courier": {"leg": (70, 55, 45, 255), "light": (118, 92, 76, 255)},
}
OUTLINE = (52, 35, 30, 255)
NEAR_BOOT = (140, 90, 60, 255)
FAR_BOOT = (104, 66, 46, 255)
BOOT_DARK = (55, 35, 30, 255)
BOOT_LIGHT = (186, 128, 88, 255)
TIMING = {"east": 0.15, "west": 0.15, "south": 0.12, "north": 0.12}

def leg(draw, hip, foot_x, lift, colours, boot):
    foot_y = 59 + lift
    knee = ((hip[0] + foot_x) // 2, 53 + lift // 2)
    draw.line((hip[0], 51, knee[0], knee[1], foot_x, foot_y), fill=OUTLINE, width=5)
    draw.line((hip[0], 51, knee[0], knee[1], foot_x, foot_y), fill=colours["leg"], width=3)
    draw.line((hip[0] + 1, 51, knee[0] + 1, knee[1], foot_x, foot_y), fill=colours["light"], width=1)
    left = foot_x - 2
    top = 57 + lift
    draw.rectangle((left, top, left + 4, top + 3), fill=BOOT_DARK)
    draw.rectangle((left + 1, top, left + 3, top + 2), fill=boot)
    draw.point((left + 1, top), fill=BOOT_LIGHT)
    draw.line((left + 1, top + 3, left + 3, top + 3), fill=OUTLINE)

def redraw_role(role):
    colours = STYLE[role]
    for frame in ("a", "c", "b", "d"):
        original = Image.open(ORIGINALS / f"{role}-walk-east-{frame}-32x64.png").convert("RGBA")
        image = original.copy()
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 51, 31, 63), fill=(0, 0, 0, 0))
        (near_x, near_lift), (far_x, far_lift) = POSES[frame]
        leg(draw, (14, 51), far_x, far_lift, colours, FAR_BOOT)
        leg(draw, (18, 51), near_x, near_lift, colours, NEAR_BOOT)
        east = ROOT / f"candidate-{role}" / f"{role}-walk-east-{frame}-32x64.png"
        west = ROOT / f"candidate-{role}" / f"{role}-walk-west-{frame}-32x64.png"
        image.save(east)
        image.transpose(Image.FLIP_LEFT_RIGHT).save(west)

for role in ("villager", "courier"):
    redraw_role(role)
subprocess.run(["node", "media/basic-demo/workbench/people-creatures/retime-candidate-gait.mjs"], check=True)
records = []
for role in ("villager", "courier"):
    for direction in ("east", "west"):
        for frame in ("a", "c", "b", "d"):
            inp = ORIGINALS / f"{role}-walk-east-{frame}-32x64.png"
            out = ROOT / f"candidate-{role}" / f"{role}-walk-{direction}-{frame}-32x64.png"
            records.append({
                "path": str(out.relative_to(Path("media/basic-demo/workbench/people-creatures"))),
                "input": str(inp.relative_to(Path("media/basic-demo/workbench/people-creatures"))),
                "inputSha256": hashlib.sha256(inp.read_bytes()).hexdigest(),
                "outputSha256": hashlib.sha256(out.read_bytes()).hexdigest(),
                "transform": "manual lower-limb redraw (y>=51): candidate upper body preserved; near/far boots colour-identified; west mirrors east",
                "timing": TIMING,
            })
(ROOT / "candidate-gait-transform.json").write_text(json.dumps({"schema": "tkr.gait-repair", "method": "manual pixel-authored lower limbs over the reviewed candidate upper body", "records": records}, indent=2) + "\n")
print("candidate side gait redrawn and clips retimed")
