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
    # near foot, far foot, near hip, far hip; (x, lift, role, step, loaded)
    "a": ((27, 0, "near", "heel", True), (3, 0, "far", "toe", False), (18, 14)),
    "c": ((15, 0, "near", "flat", True), (23, -2, "far", "swing", False), (17, 15)),
    "b": ((3, 0, "near", "toe", False), (27, 0, "far", "heel", True), (14, 18)),
    "d": ((23, -2, "near", "swing", False), (15, 0, "far", "flat", True), (15, 17)),
}
STYLE = {
    "villager": {"leg": (204, 140, 110, 255), "light": (255, 227, 186, 255), "knee": 2},
    "courier": {"leg": (70, 55, 45, 255), "light": (108, 84, 68, 255), "knee": 1},
}
OUTLINE = (52, 35, 30, 255)
NEAR_BOOT = (140, 90, 60, 255)
FAR_BOOT = (104, 66, 46, 255)
BOOT_DARK = (55, 35, 30, 255)
BOOT_LIGHT = (186, 128, 88, 255)
TIMING = {"east": 0.15, "west": 0.15, "south": 0.12, "north": 0.12}

def leg(draw, hip_x, foot_x, lift, colours, boot, role, swing, heel, loaded):
    knee_x = (hip_x + foot_x) // 2
    if loaded:
        knee_y = 54
        ankle_x, ankle_y = foot_x, 57 + lift
    else:
        knee_x = hip_x + (foot_x - hip_x) // 3
        knee_y = 52 + int(swing) * 2
        ankle_x, ankle_y = foot_x, 57 + lift
    leg_width = 4 if role == "near" else 3
    draw.line((hip_x, 51, knee_x, knee_y, ankle_x, ankle_y), fill=OUTLINE, width=leg_width + 2)
    draw.line((hip_x, 51, knee_x, knee_y, ankle_x, ankle_y), fill=colours["leg"], width=leg_width)
    draw.line((hip_x + (1 if role == "near" else -1), 51, knee_x, knee_y, ankle_x, ankle_y), fill=colours["light"], width=1)
    left = foot_x - (2 if role == "near" else 1)
    boot_right = left + (4 if role == "near" else 3)
    top = 57 + lift
    if heel == "heel":
        draw.rectangle((left, top, boot_right, top + 2), fill=BOOT_DARK)
        draw.rectangle((left + 1, top, boot_right, top + 1), fill=boot)
        draw.point((left + 1, top), fill=BOOT_LIGHT)
        draw.line((left + 1, top + 2, boot_right - 1, top + 2), fill=OUTLINE)
    elif heel == "toe":
        draw.rectangle((left, top + 1, boot_right, top + 3), fill=BOOT_DARK)
        draw.rectangle((left, top + 1, boot_right - 1, top + 2), fill=boot)
        draw.point((left + 3, top + 2), fill=BOOT_LIGHT)
        draw.line((left, top + 3, boot_right - 1, top + 3), fill=OUTLINE)
    else:
        draw.rectangle((left, top, boot_right, top + 3), fill=BOOT_DARK)
        draw.rectangle((left + 1, top, boot_right - 1, top + 2), fill=boot)
        draw.point((left + 1, top), fill=BOOT_LIGHT)
        draw.line((left + 1, top + 3, boot_right - 1, top + 3), fill=OUTLINE)


def redraw_role(role):
    colours = STYLE[role]
    for frame in ("a", "c", "b", "d"):
        original = Image.open(ORIGINALS / f"{role}-walk-east-{frame}-32x64.png").convert("RGBA")
        image = original.copy()
        draw = ImageDraw.Draw(image)
        draw.rectangle((0, 51, 31, 63), fill=(0, 0, 0, 0))
        (near_x, near_lift, near_role, near_step, near_loaded), (far_x, far_lift, far_role, far_step, far_loaded), hips = POSES[frame]
        leg(draw, hips[1], far_x, far_lift, colours, FAR_BOOT, far_role, far_step == "swing", far_step, far_loaded)
        leg(draw, hips[0], near_x, near_lift, colours, NEAR_BOOT, near_role, near_step == "swing", near_step, near_loaded)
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
clips = []
for role in ("villager", "courier"):
    for direction in ("east", "west"):
        inp = ORIGINALS / f"{role}-candidate-walk-{direction}.anm"
        out = ROOT / f"candidate-{role}" / f"candidate-walk-{direction}.anm"
        clips.append({
            "path": f"Misc/characters/{'townsperson-'+role}/walk-{direction}.anm",
            "input": str(inp.relative_to(Path("media/basic-demo/workbench/people-creatures"))),
            "inputSha256": hashlib.sha256(inp.read_bytes()).hexdigest(),
            "outputSha256": hashlib.sha256(out.read_bytes()).hexdigest(),
            "delay": 0.15,
        })
(ROOT / "candidate-gait-transform.json").write_text(json.dumps({"schema": "tkr.gait-repair", "method": "manual pixel-authored lower limbs over the reviewed candidate upper body", "records": records, "clips": clips}, indent=2) + "\n")
print("candidate side gait redrawn and clips retimed")
