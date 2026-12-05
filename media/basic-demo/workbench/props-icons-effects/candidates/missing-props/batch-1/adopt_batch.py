#!/usr/bin/env python3
"""Adopt the batch-1 generated props: matte, outline-preserving shadow cleanup, grid downscale, anchor, comparisons, provenance."""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

from PIL import Image, ImageDraw

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from adopt import art_box, downscale, key_enclosed_background, matte, trim_shadow_remnants  # noqa: E402

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[6]
ITEMS = [("stone-well", 3), ("wooden-cart", 3)]
SESSION_LOG = Path.home() / ".codex" / "sessions"


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def executed_call(session: str) -> tuple[str | None, str | None]:
    for file in SESSION_LOG.rglob(f"rollout-*{session}*.jsonl"):
        text = file.read_text(errors="ignore")
        match = re.search(r'imagegen\(\{prompt:\\?"(.*?)\\?"', text)
        if match:
            prompt = match.group(1).encode().decode("unicode_escape", errors="ignore")
            return prompt, str(file)
    return None, None


def zoom(image: Image.Image, factor: int) -> Image.Image:
    return image.resize((image.width * factor, image.height * factor), Image.Resampling.NEAREST)


def main():
    produced = {}
    for name, cells in ITEMS:
        raw = Image.open(HERE / f"{name}.raw.png")
        cut = trim_shadow_remnants(key_enclosed_background(matte(raw)))
        sprite = downscale(cut, cells)
        sprite.save(HERE / f"{name}-{cells}x{cells}.png", optimize=True)
        produced[name] = sprite
        log = Path(f"/tmp/gen-{name}.log").read_text()
        session = re.search(r"session ([0-9a-f-]+)", log).group(1)
        model = re.search(r"model ([^\s,]+)", log).group(1)
        prompt, session_file = executed_call(session)
        record = {
            "candidate": name, "status": "draft candidate; not in a release pack",
            "executedCall": {
                "session": session, "date": "2026-12-05", "tool": "image_gen.imagegen (Codex built-in)",
                "agentModel": model, "imageBackend": "gpt-image (exact version not exposed)",
                "parameters": {"num_last_images_to_include": 3, "referenced_image_paths": None, "transparent_background": False},
                "executedPrompt": prompt, "sessionLog": session_file,
                "launchPromptFile": f"{name}.prompt.txt",
            },
            "attachments": [
                {"path": p, "sha256": sha(ROOT / p)}
                for p in ["media/basic-demo/reference/street-props-a.png", "media/basic-demo/reference/street-props-b.png", "media/basic-demo/Bitmap/epic-33-street-props-atlas.png"]
            ],
            "rawOutput": {"file": f"{name}.raw.png", "sha256": sha(HERE / f"{name}.raw.png")},
            "terms": "OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (retrieved 2026-12-05; citation only, not proof of the governing agreement)",
            "modifications": "background matte including enclosed gaps; outline-preserving trim of bluish shadow remnants not adjacent to saturated art; contact-shadow crop; BOX downscale to the 32 px grid; 32-colour quantisation; lowest-opaque-pixel anchor",
            "licence": "project dedication (CC0-1.0 only to the extent the project holds rights); legal clearance is not established",
        }
        (HERE / f"{name}.provenance.json").write_text(json.dumps(record, indent=2) + "\n")
    atlas = Image.open(ROOT / "media/basic-demo/Bitmap/epic-33-street-props-atlas.png").convert("RGBA")
    frames = json.loads((ROOT / "media/basic-demo/workbench/street-props/atlas.json").read_text())["frames"]
    picks = ["solar-bench-front", "potion-vending-front", "hydrant-brass-front"]
    sprites = [(p, atlas.crop((*frames[p]["rect"][:2], frames[p]["rect"][0] + frames[p]["rect"][2], frames[p]["rect"][1] + frames[p]["rect"][3]))) for p in picks]
    for factor in (1, 2):
        cell = 128 * factor
        sheet = Image.new("RGBA", (len(sprites + list(produced.items())) * cell + 20, 140 * factor + 40), "#5a6b52")
        draw = ImageDraw.Draw(sheet)
        entries = [(p, s) for p, s in sprites] + [(n, s) for n, s in produced.items()]
        for index, (label, sprite) in enumerate(entries):
            img = zoom(sprite, factor)
            sheet.alpha_composite(img, (index * cell + (cell - img.width) // 2, 120 * factor + 20 - img.height))
            draw.text((index * cell + 6, 4), label, fill="white")
        sheet.convert("RGB").save(HERE / f"comparison-{factor}x.png", optimize=True)
    print("wrote", sorted(p.name for p in HERE.glob("*.png")))


if __name__ == "__main__":
    main()
