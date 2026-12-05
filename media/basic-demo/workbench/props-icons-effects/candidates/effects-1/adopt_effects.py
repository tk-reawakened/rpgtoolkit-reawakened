#!/usr/bin/env python3
"""Split eight generated 6-frame strips into 48x48 effect frames and record provenance."""
from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
sys.path.insert(0, str(ROOT / "media/basic-demo/workbench/props-icons-effects/candidates/missing-props"))
from adopt import key_enclosed_background, matte  # noqa: E402

EFFECTS = ["poison-recovery", "rune-seal", "sunburst-heal", "stun-stars", "focus-sparks", "bubble-burst", "blossom-bloom", "arcane-ward"]
SESSION_LOG = Path.home() / ".codex" / "sessions"


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def executed(session: str):
    for file in SESSION_LOG.rglob(f"rollout-*{session}*.jsonl"):
        text = file.read_text(errors="ignore")
        match = re.search(r'imagegen\(\{prompt:\\?"(.*?)\\?"', text)
        if match:
            return match.group(1).encode().decode("unicode_escape", errors="ignore"), str(file)
    return None, None


def main():
    out_dir = HERE / "effects"
    out_dir.mkdir(exist_ok=True)
    records = []
    preview_frames = []
    for effect in EFFECTS:
        source = HERE / effect / "effect.raw.png"
        raw = Image.open(source)
        bg = raw.convert("RGB").getpixel((2, 2))
        cut = key_enclosed_background(matte(raw, bg=bg, tolerance=14), bg=bg, tolerance=4)
        width, height = cut.size
        cw = width / 6
        effect_dir = out_dir / effect
        effect_dir.mkdir(exist_ok=True)
        frames = []
        for index in range(6):
            cell = cut.crop((round(index * cw), 0, round((index + 1) * cw), height))
            bbox = cell.getbbox()
            if bbox is None:
                raise SystemExit(f"{effect} frame {index + 1}: empty")
            art = cell.crop(bbox)
            scale = min(44 / art.width, 44 / art.height)
            size = (max(1, round(art.width * scale)), max(1, round(art.height * scale)))
            art = art.resize(size, Image.Resampling.BOX)
            alpha = art.getchannel("A").point(lambda v: 255 if v >= 110 else 0)
            art = art.convert("RGB").quantize(colors=32, dither=Image.Dither.NONE).convert("RGBA")
            art.putalpha(alpha)
            canvas = Image.new("RGBA", (48, 48), (0, 0, 0, 0))
            canvas.alpha_composite(art, ((48 - size[0]) // 2, (48 - size[1]) // 2))
            canvas.save(effect_dir / f"{effect}-{index + 1}.png", optimize=True)
            frames.append(canvas)
        preview_frames.append((effect, frames))
        log = (HERE / effect / "log.txt").read_text()
        session = re.search(r"session ([0-9a-f-]+)", log)
        model = re.search(r"model ([^\s,]+)", log)
        prompt, session_file = executed(session.group(1)) if session else (None, None)
        records.append({
            "effect": effect, "frames": 6, "frameSize": [48, 48], "delay": 0.08,
            "executedCall": {"session": session.group(1) if session else None, "date": "2026-12-05",
                "tool": "image_gen.imagegen (Codex built-in)", "agentModel": model.group(1) if model else None,
                "imageBackend": "gpt-image (exact version not exposed)",
                "parameters": {"num_last_images_to_include": 2, "referenced_image_paths": None},
                "executedPrompt": prompt, "sessionLog": session_file,
                "launchPromptFile": f"{effect}/effect.prompt.txt"},
            "attachments": [{"path": p, "sha256": sha(ROOT / p)} for p in [
                "media/basic-demo/reference/street-props-a.png", "media/basic-demo/Bitmap/epic-33-street-props-atlas.png"]],
            "rawOutput": {"file": f"{effect}/effect.raw.png", "sha256": sha(source)},
            "terms": "OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (citation only)",
            "modifications": "6-cell split, background matte, BOX downscale, centring, 32-colour quantisation",
            "licence": "project dedication (CC0-1.0 only to the extent the project holds rights); clearance not established",
        })
    for factor, file in ((1, "comparison-1x.png"), (4, "comparison-4x.png")):
        cell = 48 * factor
        sheet = Image.new("RGB", (6 * cell + 8, len(EFFECTS) * (cell + 16) + 8), "#3b4254")
        draw = ImageDraw.Draw(sheet)
        for row, (effect, frames) in enumerate(preview_frames):
            for index, frame in enumerate(frames):
                sheet.paste(frame.resize((cell, cell), Image.Resampling.NEAREST), (4 + index * cell, 16 + row * (cell + 16)))
            draw.text((4, 2 + row * (cell + 16)), effect, fill="white")
        sheet.save(HERE / file, optimize=True)
    (HERE / "provenance.json").write_text(json.dumps({"candidate": "effects-1", "status": "draft candidates; not in a release pack", "effects": records}, indent=2) + "\n")
    print("wrote", len(EFFECTS), "animations")


if __name__ == "__main__":
    main()
