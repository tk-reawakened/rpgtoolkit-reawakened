#!/usr/bin/env python3
"""Adopt the 12 generated world props into a release atlas with anchors, footprints and walk-behind."""
from __future__ import annotations
import hashlib, json, re, sys
from pathlib import Path
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[5]
sys.path.insert(0, str(ROOT / "media/basic-demo/workbench/props-icons-effects/candidates/missing-props"))
from adopt import key_enclosed_background, matte  # noqa: E402

PROPS = [
    ("market-stall", "Market Stall", (64, 64), True), ("stone-well", "Stone Well", (48, 64), True),
    ("wooden-cart", "Wooden Cart", (64, 48), True), ("noticeboard", "Noticeboard", (48, 48), True),
    ("flower-planter", "Flower Planter", (48, 32), False), ("cafe-table", "Cafe Table", (64, 48), True),
    ("bicycle-rack", "Bicycle Rack", (64, 48), True), ("fruit-crate", "Fruit Crate", (40, 32), False),
    ("wooden-barrel", "Wooden Barrel", (32, 40), False), ("garden-arch", "Garden Arch", (48, 64), True),
    ("tool-shed", "Garden Tool Shed", (64, 64), True), ("laundry-line", "Laundry Line", (64, 48), True),
]


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def main():
    existing_path = HERE / "provenance.json"
    existing = json.loads(existing_path.read_text()) if existing_path.exists() else None
    raw_path = HERE / "props.raw.png"
    if existing:
        raw_output = existing.get("rawOutput", {})
        actual = sha(raw_path.read_bytes())
        if raw_output.get("sha256") != actual:
            raise SystemExit("props.raw.png changed since its provenance receipt; require a new independently verified receipt")
        output = raw_output.get("sessionOutput", {})
        if output.get("byteIdentical") and output.get("inlineImage", {}).get("sha256") != actual:
            raise SystemExit("props.raw.png does not match its recorded session inline-image digest")
        prompt = existing.get("executedCall", {}).get("launchPromptFile")
        if not prompt or not (HERE / prompt).is_file():
            raise SystemExit("props.raw.png receipt names a missing prompt file")
        for attachment in existing.get("attachments", []):
            path = ROOT / attachment["path"]
            if not path.is_file() or sha(path.read_bytes()) != attachment["sha256"]:
                raise SystemExit(f"props attachment missing or changed: {attachment['path']}")
    raw = Image.open(raw_path)
    bg = raw.convert("RGB").getpixel((2, 2))
    cut = key_enclosed_background(matte(raw, bg=bg, tolerance=14), bg=bg, tolerance=4)
    cw, ch = cut.width / 4, cut.height / 3
    cells = []
    for index, (ident, name, (tw, th), tall) in enumerate(PROPS):
        col, row = index % 4, index // 4
        cell = cut.crop((round(col * cw), round(row * ch), round((col + 1) * cw), round((row + 1) * ch)))
        binary = cell.getchannel("A").point(lambda v: 255 if v >= 110 else 0)
        alpha = binary.load()
        rows = [y for y in range(cell.height - 24) if sum(1 for x in range(cell.width) if alpha[x, y] > 0) > 2]
        cols = [x for x in range(cell.width) if sum(1 for y in range(cell.height - 24) if alpha[x, y] > 0) > 2]
        if not rows or not cols:
            raise SystemExit(f"{ident}: empty cell")
        bbox = (min(cols), min(rows), max(cols) + 1, max(rows) + 1)
        art = cell.crop(bbox)
        scale = min((tw - 2) / art.width, (th - 2) / art.height)
        size = (max(1, round(art.width * scale)), max(1, round(art.height * scale)))
        art = art.resize(size, Image.Resampling.BOX)
        alpha = art.getchannel("A").point(lambda v: 255 if v >= 110 else 0)
        art = art.convert("RGB").quantize(colors=32, dither=Image.Dither.NONE).convert("RGBA")
        art.putalpha(alpha)
        canvas = Image.new("RGBA", (tw, th), (0, 0, 0, 0))
        canvas.alpha_composite(art, ((tw - size[0]) // 2, th - 2 - size[1]))
        cells.append((ident, name, canvas, tall))
    # atlas: four 72-wide columns, 16-pixel rows
    columns, gap = 4, 8
    col_w = [max(c[2].width for c in cells[i::columns]) + gap for i in range(columns)]
    x_at = [8 + sum(col_w[:i]) for i in range(columns)]
    y_at, row_h, placed = 8, {}, {}
    rows = (len(cells) + columns - 1) // columns
    for row in range(rows):
        height = max(cells[row * columns + col][2].height for col in range(columns) if row * columns + col < len(cells))
        row_h[row] = height
        for col in range(columns):
            index = row * columns + col
            if index < len(cells): placed[cells[index][0]] = (x_at[col], y_at)
        y_at += height + gap
    atlas = Image.new("RGBA", (x_at[-1] + col_w[-1] + 8, y_at), (0, 0, 0, 0))
    assets, records = [], []
    for ident, name, image, tall in cells:
        x, y = placed[ident]
        atlas.alpha_composite(image, (x, y))
        w, h = image.size
        anchor = (w // 2, h - 2)
        bottom = image.crop((0, h - max(4, h // 8), w, h))
        cols = [px for px in range(w) if any(bottom.getpixel((px, py))[3] > 0 for py in range(bottom.height))]
        half = max(10, (max(cols) - min(cols) + 1) // 2) if cols else w // 3
        depth = 8 if h >= 48 else 5
        solid = [[-half, -depth], [half, -depth], [half, 0], [-half, 0]]
        entry = {"id": ident, "name": name, "category": "street-prop", "kind": "prop",
                 "source": "world-props-additions", "rect": [x, y, w, h], "anchor": anchor,
                 "solid_label": "Footprint", "solid": solid}
        if tall:
            top = image.getchannel("A").getbbox()[1] - anchor[1]
            entry["under"] = [[-anchor[0], top], [w - anchor[0], top], [w - anchor[0], -depth - 1], [-anchor[0], -depth - 1]]
            entry["under_label"] = "Walk-behind"
        assets.append(entry)
        records.append({"id": ident, "name": name, "size": [w, h], "rect": [x, y, w, h], "anchor": list(anchor),
                        "cells": [max(1, (w + 31) // 32), max(1, (h + 31) // 32)], "solid": True,
                        "walkBehind": tall})
    atlas.save(HERE / "world-props-additions.png", optimize=True)
    preview = atlas.resize((atlas.width * 2, atlas.height * 2), Image.Resampling.NEAREST)
    preview.convert("RGB").save(HERE / "world-props-additions-2x.png", optimize=True)
    (HERE / "atlas.json").write_text(json.dumps({"atlas": "world-props-additions.png", "size": list(atlas.size),
        "assets": records}, indent=2) + "\n")
    (HERE / "assets.json").write_text(json.dumps(assets, indent=2) + "\n")
    session_id = existing.get("executedCall", {}).get("session", "unknown (not recorded)") if existing else "unknown (not recorded)"
    provenance = {
        "candidate": "world-props-1", "status": "reference-conditioned additions; release candidate",
        "executedCall": {"session": session_id, "date": "2026-12-05",
            "tool": "image_gen.imagegen (Codex built-in)", "agentModel": "unknown (not recorded)",
            "imageBackend": "unknown (not recorded)", "parameters": {},
            "sessionLogRetention": "retained outside the repository; no private path recorded",
            "launchPromptFile": "props.prompt.txt"},
        "attachments": [{"path": p, "sha256": sha((ROOT / p).read_bytes())} for p in [
            "media/basic-demo/reference/street-props-a.png", "media/basic-demo/reference/street-props-b.png",
            "media/basic-demo/Bitmap/epic-33-street-props-atlas.png"]],
        "rawOutput": {"file": "props.raw.png", "sha256": sha((HERE / "props.raw.png").read_bytes()),
            "sessionOutput": {"inlineImage": None, "byteIdentical": False, "status": "unverified: no session output link is available"}},
        "terms": "OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (citation only)",
        "modifications": "4x3 grid split, background matte, BOX downscale to game cells, bottom-centre anchoring, 32-colour quantisation",
        "licence": "project dedication (CC0-1.0 only to the extent the project holds rights); clearance not established",
    }
    if existing:
        for key in ("executedCall", "attachments", "terms", "licence"):
            if key in existing:
                provenance[key] = existing[key]
        provenance["rawOutput"] = {**provenance["rawOutput"], **existing.get("rawOutput", {}),
            "file": provenance["rawOutput"]["file"], "sha256": provenance["rawOutput"]["sha256"]}
    (HERE / "provenance.json").write_text(json.dumps(provenance, indent=2) + "\n")
    print("adopted", len(cells), "props", atlas.size)


if __name__ == "__main__":
    main()
