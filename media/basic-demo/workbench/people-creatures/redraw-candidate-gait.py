"""Shift the reviewed candidate side-cel lower body for a 12 px planted contact.
The head, apron/basket, jacket/parcel and leg/boot art stay the candidate's own; only the
left/right lower halves move 2-3 px so the contact boots land at 4 and 28 in a 32 px cell.
"""
from pathlib import Path
from PIL import Image

ROOT = Path("media/basic-demo/workbench/people-creatures/proof")
BACKUP = Path("/tmp/candidate-gait-backup")
BACKUP.mkdir(parents=True, exist_ok=True)

for role in ("villager", "courier"):
    for direction in ("east", "west"):
        for frame in ("a", "b"):
            left_shift, right_shift = (-2, 3) if direction == "east" else (2, -3)
            if frame == "b":
                left_shift += -1 if direction == "east" else 1
                right_shift += 1 if direction == "east" else -1
            path = ROOT / f"candidate-{role}" / f"{role}-walk-{direction}-{frame}-32x64.png"
            original = Image.open(BACKUP / path.name).convert("RGBA") if (BACKUP / path.name).exists() else Image.open(path).convert("RGBA")
            if not (BACKUP / path.name).exists():
                original.save(BACKUP / path.name)
            image = original.copy()
            lower = original.crop((0, 50, 32, 64))
            image.paste((0, 0, 0, 0), (0, 50, 32, 64))
            if left_shift < 0:
                image.alpha_composite(lower.crop((-left_shift, 0, 16, 14)), (0, 50))
            else:
                image.alpha_composite(lower.crop((0, 0, 16 - left_shift, 14)), (left_shift, 50))
            if right_shift > 0:
                image.alpha_composite(lower.crop((16, 0, 32 - right_shift, 14)), (16 + right_shift, 50))
            else:
                image.alpha_composite(lower.crop((16 - right_shift, 0, 32, 14)), (16 + right_shift, 50))
            image.save(path)
print("candidate contact lower halves shifted")
