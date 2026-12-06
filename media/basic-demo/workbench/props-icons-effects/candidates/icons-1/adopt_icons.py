#!/usr/bin/env python3
"""Split the generated 6x4 icon sheet into 32x32 icons, matte them and record provenance."""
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

NAMES = [
    "potion-health", "potion-magic", "potion-antidote", "herb-moonleaf", "herb-redcap", "herb-sunbell",
    "lunch-packed", "pendant-potential", "mascot-trophy", "duck-rubber", "key-brass", "coins-gold",
    "foil-fencing", "jacket-varsity", "shield-buckler", "shoes-running", "ring-silver", "action-attack",
    "action-special", "action-lightning", "action-heal", "action-support", "action-guard", "action-run",
]
def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def validate_receipt(raw_path: Path, receipt: dict | None) -> None:
    if receipt is None:
        return
    records = [("", receipt)]
    if "chest" in receipt:
        records.append(("chest", receipt["chest"]))
    for prefix, record in records:
        output_record = record.get("rawOutput", {})
        path = raw_path if not prefix else HERE / output_record.get("file", "")
        actual = sha(path)
        if output_record.get("sha256") != actual:
            raise SystemExit(f"{path.relative_to(HERE)} changed since its provenance receipt; replace bytes only with a new independently verified receipt")
        output = output_record.get("sessionOutput", {})
        if output.get("byteIdentical") and output.get("inlineImage", {}).get("sha256") != actual:
            raise SystemExit(f"{path.relative_to(HERE)} does not match its recorded session inline-image digest")
        prompt = record.get("executedCall", {}).get("launchPromptFile")
        if not prompt or not (HERE / prompt).is_file():
            raise SystemExit(f"{path.relative_to(HERE)} receipt names a missing prompt file")
        for attachment in record.get("attachments", []):
            attachment_path = ROOT / attachment["path"]
            if not attachment_path.is_file() or sha(attachment_path) != attachment["sha256"]:
                raise SystemExit(f"attachment missing or changed: {attachment['path']}")


def main():
    receipt_path = HERE / "provenance.json"
    existing = json.loads(receipt_path.read_text()) if receipt_path.exists() else None
    raw_path = HERE / "icons.raw.png"
    validate_receipt(raw_path, existing)
    raw = Image.open(raw_path)
    bg = raw.convert("RGB").getpixel((2, 2))
    cut = key_enclosed_background(matte(raw, bg=bg, tolerance=14), bg=bg, tolerance=4)
    width, height = cut.size
    cw, ch = width / 6, height / 4
    out_dir = HERE / "icons"
    out_dir.mkdir(exist_ok=True)
    icons = {}
    for index, name in enumerate(NAMES):
        col, row = index % 6, index // 6
        cell = cut.crop((round(col * cw), round(row * ch), round((col + 1) * cw), round((row + 1) * ch)))
        bbox = cell.getbbox()
        if bbox is None:
            raise SystemExit(f"{name}: empty cell")
        art = cell.crop(bbox)
        scale = min(30 / art.width, 30 / art.height)
        size = (max(1, round(art.width * scale)), max(1, round(art.height * scale)))
        art = art.resize(size, Image.Resampling.BOX)
        alpha = art.getchannel("A").point(lambda v: 255 if v >= 110 else 0)
        art = art.convert("RGB").quantize(colors=32, dither=Image.Dither.NONE).convert("RGBA")
        art.putalpha(alpha)
        canvas = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
        canvas.alpha_composite(art, ((32 - size[0]) // 2, (32 - size[1]) // 2))
        canvas.save(out_dir / f"{name}.png", optimize=True)
        icons[name] = canvas
    for factor, file in ((1, "comparison-1x.png"), (3, "comparison-3x.png")):
        cell = 32 * factor + 12
        sheet = Image.new("RGBA", (6 * cell, 4 * cell), "#3b4254")
        draw = ImageDraw.Draw(sheet)
        for index, name in enumerate(NAMES):
            art = icons[name].resize((32 * factor, 32 * factor), Image.Resampling.NEAREST)
            x, y = (index % 6) * cell + 6, (index // 6) * cell + 6
            sheet.alpha_composite(art, (x, y))
            draw.text((x, y + 32 * factor + 1), name[:20], fill="white")
        sheet.convert("RGB").save(HERE / file, optimize=True)
    existing = json.loads((HERE / "provenance.json").read_text()) if (HERE / "provenance.json").exists() else None
    prior_call = existing.get("executedCall", {}) if existing else {}
    session = prior_call.get("session", "unknown (not recorded)")
    model = prior_call.get("agentModel", "unknown (not recorded)")
    prompt = prior_call.get("executedPrompt")
    record = {
        "candidate": "icons-1", "status": "draft candidates; not in a release pack",
        "executedCall": {"session": session, "date": "2026-12-05", "tool": "image_gen.imagegen (Codex built-in)",
            "agentModel": model, "imageBackend": "gpt-image (exact version not exposed)",
            "parameters": {}, "executedPrompt": prompt, "launchPromptFile": "icons.prompt.txt",
            "sessionLogRetention": "retained outside the repository; no private path recorded"},
        "attachments": [{"path": p, "sha256": sha(ROOT / p)} for p in [
            "media/basic-demo/reference/street-props-a.png", "media/basic-demo/reference/street-props-b.png",
            "media/basic-demo/Bitmap/epic-33-street-props-atlas.png"]],
        "rawOutput": {"file": "icons.raw.png", "sha256": sha(HERE / "icons.raw.png")},
        "terms": "OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (citation only)",
        "modifications": "grid split, background matte, BOX downscale to 32x32, centring, 32-colour quantisation",
        "licence": "project dedication (CC0-1.0 only to the extent the project holds rights); clearance not established",
        "icons": NAMES,
    }
    if existing:
        # Regeneration updates pixels, never overwrites curated call facts, lineage, terms or chest receipt.
        record.update({key: existing[key] for key in ("executedCall", "attachments", "terms", "licence") if key in existing})
        record["rawOutput"] = {**existing.get("rawOutput", {}), **record["rawOutput"]}
        if "chest" in existing:
            record["chest"] = existing["chest"]
    else:
        record["rawOutput"]["sessionOutput"] = {"inlineImage": None, "byteIdentical": False,
            "status": "unverified: no session output link is available"}
    (HERE / "provenance.json").write_text(json.dumps(record, indent=2) + "\n")
    print("wrote", len(icons), "icons")


if __name__ == "__main__":
    main()
