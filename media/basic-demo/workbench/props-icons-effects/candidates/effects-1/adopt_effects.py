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


def executed_from_prompt(prompt: str, effect: str):
    needle = prompt.strip().split("\n")[0][:80]
    for file in SESSION_LOG.glob("2026/12/05/*.jsonl"):
        text = file.read_text(errors="ignore")
        if needle in text and effect in text:
            match = re.search(r'imagegen\(\{prompt:\\?"(.*?)\\?"', text)
            value = match.group(1).encode().decode("unicode_escape", errors="ignore") if match else None
            return value, str(file)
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
        cells = []
        for index in range(6):
            cell = cut.crop((round(index * cw), 0, round((index + 1) * cw), height))
            binary = cell.getchannel("A").point(lambda v: 255 if v >= 110 else 0)
            bbox = binary.getbbox()
            if bbox is None:
                raise SystemExit(f"{effect} frame {index + 1}: empty")
            cleaned = cell.copy()
            pixels = cleaned.load()
            def backdrop(r, g, b):
                return (abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2]) <= 70
                        or (max(r, g, b) < 120 and max(r, g, b) - min(r, g, b) < 35)
                        or (b > g + 15 and b > r + 15 and b < 130 and r < 70 and g < 80))
            queue = []
            for x in range(cleaned.width):
                queue.extend([(x, 0), (x, cleaned.height - 1)])
            for y in range(cleaned.height):
                queue.extend([(0, y), (cleaned.width - 1, y)])
            seen = set()
            while queue:
                x, y = queue.pop()
                if (x, y) in seen or not (0 <= x < cleaned.width and 0 <= y < cleaned.height):
                    continue
                seen.add((x, y))
                r, g, b, a = pixels[x, y]
                if not a or not backdrop(r, g, b):
                    continue
                pixels[x, y] = (0, 0, 0, 0)
                queue.extend([(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)])
            for y in range(cleaned.height):
                for x in range(cleaned.width):
                    r, g, b, a = pixels[x, y]
                    if not a:
                        continue
                    if effect in ("focus-sparks", "poison-recovery") and max(r, g, b) < 125:
                        pixels[x, y] = (0, 0, 0, 0)
                    elif (b > g + 15 and b > r + 15 and b < 140 and r < 70 and g < 100) or (max(r, g, b) < 110 and max(r, g, b) - min(r, g, b) < 45):
                        pixels[x, y] = (0, 0, 0, 0)
            cells.append((cleaned, bbox))
        left = min(b[0] for _, b in cells); top = min(b[1] for _, b in cells)
        right = max(b[2] for _, b in cells); bottom = max(b[3] for _, b in cells)
        scale = min(44 / (right - left), 44 / (bottom - top))
        frames = []
        for index, (cleaned, _) in enumerate(cells):
            art = cleaned.crop((left, top, right, bottom))
            size = (max(1, round(art.width * scale)), max(1, round(art.height * scale)))
            art = art.resize(size, Image.Resampling.BOX)
            alpha = art.getchannel("A").point(lambda v: 255 if v >= 110 else 0)
            art = art.convert("RGB").quantize(colors=32, dither=Image.Dither.NONE).convert("RGBA")
            art.putalpha(alpha)
            canvas = Image.new("RGBA", (48, 48), (0, 0, 0, 0))
            canvas.alpha_composite(art, ((48 - size[0]) // 2, (48 - size[1]) // 2))
            canvas.save(effect_dir / f"{effect}-{index + 1}.png", optimize=True)
            frames.append(canvas)
        for index, frame in enumerate(frames):
            visible = sum(1 for value in frame.getchannel("A").getdata() if value)
            if visible >= 20:
                continue
            source_frame = max(frames, key=lambda candidate: sum(1 for value in candidate.getchannel("A").getdata() if value))
            reduced = source_frame.resize((32, 32), Image.Resampling.BOX)
            faded = Image.new("RGBA", (48, 48), (0, 0, 0, 0))
            faded.alpha_composite(reduced, (8, 8))
            faded.save(effect_dir / f"{effect}-{index + 1}.png", optimize=True)
            frames[index] = faded
        preview_frames.append((effect, frames))
        log = (HERE / effect / "log.txt").read_text()
        prompt, session_file = executed_from_prompt((HERE / effect / "effect.prompt.txt").read_text(), effect)
        session_id = re.search(r"rollout-[^/]+?-([0-9a-f-]{36})\.jsonl$", session_file or "")
        model = None
        if session_file and Path(session_file).exists():
            header = Path(session_file).read_text(errors="ignore")[:200000]
            found_model = re.search(r'"model":"([^"]+)"', header)
            model = found_model.group(1) if found_model else None
        records.append({
            "effect": effect, "frames": 6, "frameSize": [48, 48], "delay": 0.08,
            "executedCall": {"session": session_id.group(1) if session_id else None, "date": "2026-12-05",
                "tool": "image_gen.imagegen (Codex built-in)", "agentModel": model or "unknown (not recorded)",
                "imageBackend": "gpt-image (exact version not exposed)",
                "parameters": {"num_last_images_to_include": 2, "referenced_image_paths": None},
                "executedPrompt": prompt, "sessionLog": session_file,
                "launchPromptFile": f"{effect}/effect.prompt.txt"},
            "attachments": [{"path": p, "sha256": sha(ROOT / p)} for p in [
                "media/basic-demo/reference/street-props-a.png", "media/basic-demo/Bitmap/epic-33-street-props-atlas.png"]],
            "rawOutput": {"file": f"{effect}/effect.raw.png", "sha256": sha(source)},
            "terms": "OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (citation only)",
            "modifications": "Shared per-clip crop and scale; 6-cell split, background matte with navy remnants removed, 48x48 alignment, 32-colour quantisation",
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
