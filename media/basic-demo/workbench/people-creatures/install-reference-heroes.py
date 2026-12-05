"""Install the generated Hero/Mum battle cels without touching their supplied world sheets."""
from hashlib import sha256
from pathlib import Path
import os
import json

from PIL import Image

if os.environ.get("TKR_PROMOTE_PROPOSALS") != "1":
    raise SystemExit("proposal tooling only: set TKR_PROMOTE_PROPOSALS=1 after independent identity review to write the archive")
ARCHIVE = Path("media/basic-demo")
PROOF = ARCHIVE / "workbench/people-creatures/proof"
STANCES = ["rest", "fight", "defend", "special", "die"]
ROLES = {"hero": "west", "mum": "west"}

for role, facing in ROLES.items():
    source = PROOF / f"candidate-{role}"
    rows = []
    for stance in STANCES:
        frame = Image.open(source / f"{role}-battle-{stance}-64x64.png").convert("RGBA")
        if frame.size != (64, 64):
            raise SystemExit(f"{role} {stance} battle is {frame.size}")
        rows.append([frame, frame, frame])
        for index in range(1, 4):
            frame.save(ARCHIVE / "Bitmap/battle" / role / f"{stance}-0{index}.png")
    image = Image.new("RGBA", (192, 320))
    for row, frames in enumerate(rows):
        for column, frame in enumerate(frames):
            image.alpha_composite(frame, (column * 64, row * 64))
    image.save(ARCHIVE / "Bitmap/battle" / role / "atlas.png")
    mapping = {"format": "pixel-art-studio-packed-v1", "image": f"../../../Bitmap/battle/{role}/atlas.png",
               "tile_size": 64, "size": [192, 320], "frames": {}}
    for row, stance in enumerate(STANCES):
        for column in range(3):
            mapping["frames"][f"{stance}-0{column + 1}"] = {
                "rect": [column * 64, row * 64, 64, 64], "pivot": [32, 64], "stance": stance,
                "facing": facing, "image": f"battle/{role}/{stance}-0{column + 1}.png",
            }
    (ARCHIVE / "workbench/people-creatures/atlases" / f"{role}-battle.json").write_text(json.dumps(mapping, indent=2) + "\n")
    print(json.dumps({"role": role, "battle": sha256(image.tobytes()).hexdigest()[:12]}))
