#!/usr/bin/env python3
"""Publish the owner-supplied vehicle, street-prop and lighting art as release packs.

These are the established designs, used as supplied. Nothing is redrawn. The provenance
record states exactly what is known: the source sheets were supplied by the owner and were
generated with OpenAI's image tool in a recorded Codex session; the project dedicates its
own rights to the extent it holds them, and claims no third-party clearance it has not done.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[4]
MEDIA = ROOT / "media/basic-demo"
CONTENT = ROOT / "content/library"

OPENAI_TERMS = "OpenAI Terms of Use, https://openai.com/policies/terms-of-use/ (retrieved 2026-12-05; no signed agreement recorded)"
LICENCE = {
    "id": "project-dedication",
    "spdx": "CC0-1.0",
    "statement": (
        "Owner-supplied artwork for the BASIC DEMO project, preserved as supplied. Dedicated to the public domain "
        "under CC0 1.0 Universal only to the extent the project holds rights in it. The upstream generator, model "
        "and terms are not recorded in the archive and are unverified; the owner supplied these sheets for this "
        "project. No independent third-party clearance, copyright search or trademark review is claimed, and "
        "missing evidence is not presented as verified clearance."
    ),
}
SOURCE = {
    "id": "supplied-sheets",
    "method": "imported",
    "tool": None,
    "terms": None,
    "inputs": [
        "media/basic-demo/reference/cars-and-suv.png",
        "media/basic-demo/reference/shuttle-moped-bike.png",
        "media/basic-demo/reference/street-props-a.png",
        "media/basic-demo/reference/street-props-b.png",
        "media/basic-demo/reference/town-lighting.png",
    ],
    "modifications": (
        "Owner-supplied source sheets. Their upstream generator, model and terms are not recorded in the archive and "
        "are unverified; no per-sheet evidence establishes them. The archived build script cropped, matte-removed, "
        "scaled and recoloured body panels into the atlases and packs. Artwork preserved as supplied; no redraw, "
        "restyle or replacement. The original sheets are kept outside the release packs."
    ),
    "licence": "project-dedication",
}
GEOMETRY_SOURCE = {
    "id": "collision-authoring", "method": "manual", "tool": None, "terms": None, "inputs": [],
    "modifications": "Solid footprints derived from each supplied frame's bottom silhouette and ground-standing role; the artwork is unchanged and no anchor was moved.",
    "licence": "project-dedication",
}
NOTICE_SOURCE = {
    "id": "notice", "method": "manual", "tool": None, "terms": None, "inputs": [],
    "modifications": "Written by hand from this pack's recorded provenance.", "licence": "project-dedication",
}

PACKS = [
    ("archived-vehicles", "Owner-supplied Vehicles",
     "The five established vehicle designs (round teal hatchback, touring SUV, school shuttle, moped, rune bicycle) and seven colour variants, four parked views each, preserved as supplied.",
     "epic-33-vehicles-atlas.png", "epic-33-vehicles.tkrpack", "vehicles", "vehicles.png"),
    ("archived-street-props", "Owner-supplied Street Props",
     "The established street-prop set (solar bench, mailbox, potion vending machine, recycling bins, posts, road signs, hydrants), preserved as supplied.",
     "epic-33-street-props-atlas.png", "epic-33-street-props.tkrpack", "street-props", "street-props.png"),
    ("archived-lighting", "Owner-supplied Lighting",
     "The established lighting set (lamps, lanterns, signs, fixtures, string lights, traffic runes), preserved as supplied with their baked glows.",
     "epic-33-lighting-atlas.png", "epic-33-lighting.tkrpack", "lighting", "lighting.png"),
]


SOLID_DEPTH = {"vehicle": 10, "bench": 5, "vending": 4, "recycle": 4, "mailbox": 3, "hydrant": 3,
               "post": 2, "sign": 2, "lamp": 3, "lantern": 3, "pedestal": 4, "marker": 3, "traffic": 4}


def ground_standing(pack_id: str, asset_id: str) -> bool:
    if asset_id.startswith("wall-"):
        return False
    if pack_id != "archived-lighting":
        return True
    return bool(re.search(r"(lamp|lantern|pedestal|marker|traffic|signal)", asset_id))


def solid_depth(asset_id: str, pack_id: str) -> int:
    if pack_id == "archived-vehicles":
        return 10
    for key, depth in SOLID_DEPTH.items():
        if key in asset_id:
            return depth
    return 4


def add_solids(text: str, atlas_bytes: bytes, pack_id: str) -> str:
    """Insert a solid footprint derived from the supplied art's bottom silhouette; artwork untouched."""
    image = Image.open(io.BytesIO(atlas_bytes)).convert("RGBA")
    pixels = image.load()
    lines = text.splitlines()
    out: list[str] = []
    block: list[str] = []

    def flush() -> None:
        if not block:
            return
        asset_id = block[0].split("id:", 1)[1].strip()
        rect = None
        for line in block:
            match = re.search(r"rect: \[(\d+), (\d+), (\d+), (\d+)\]", line)
            if match:
                rect = tuple(int(value) for value in match.groups())
        if rect is None or not ground_standing(pack_id, asset_id) or any(line.strip() == "solid:" for line in block):
            out.extend(block)
            return
        x, y, w, h = rect
        anchor_match = None
        for line in block:
            anchor_match = re.search(r"anchor: \{x: (\d+), y: (\d+)", line) or anchor_match
        anchor_x = int(anchor_match.group(1)) if anchor_match else w // 2
        anchor_y = int(anchor_match.group(2)) if anchor_match else h - 1
        depth = solid_depth(asset_id, pack_id)
        band = range(max(0, h - 8), h)
        left, right = w, -1
        for row in band:
            for col in range(w):
                if pixels[x + col, y + row][3] > 0:
                    left = min(left, col); right = max(right, col)
        if right < 0:
            out.extend(block)
            return
        left_offset = max(-anchor_x + 1, left - anchor_x)
        right_offset = min(w - anchor_x - 1, right - anchor_x)
        out.extend(block)
        out.extend([
            "    solid:",
            "      - label: \"Footprint\"",
            "        closed: true",
            f"        points: [[{left_offset}, -{depth}], [{right_offset}, -{depth}], [{right_offset}, 0], [{left_offset}, 0]]",
        ])
        if h >= 64 and (pack_id in ("archived-vehicles", "archived-street-props") or (pack_id == "archived-lighting" and ground_standing(pack_id, asset_id))):
            art_top = art_left = None
            art_right = -1
            for row in range(h):
                for col in range(w):
                    if pixels[x + col, y + row][3] > 0:
                        if art_top is None:
                            art_top = row
                        art_left = col if art_left is None else min(art_left, col)
                        art_right = max(art_right, col)
            top_offset = (art_top if art_top is not None else 0) - anchor_y
            under_left = (art_left if art_left is not None else 0) - anchor_x
            under_right = (art_right if art_right is not None else w - 1) - anchor_x
            out.extend([
                "    under:",
                "      - label: \"Walk-behind\"",
                "        closed: true",
                f"        points: [[{under_left}, {top_offset}], [{under_right}, {top_offset}], [{under_right}, -{depth}], [{under_left}, -{depth}]]",
                "        attributes: 0",
            ])


    for line in lines:
        if line.startswith("  - id: "):
            flush(); block = [line]
        elif block:
            block.append(line)
        else:
            out.append(line)
    flush()
    return "\n".join(out) + "\n"


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def rewrite_pack(text: str, source_file: str) -> str:
    lines = []
    for line in text.splitlines():
        if line.strip().startswith("- {id:") and "file:" in line:
            prefix = line[: line.index("file:") + len("file:")]
            suffix = line[line.index(",", line.index("file:")) :]
            line = f'{prefix} {source_file}{suffix}'
        lines.append(line)
    return "\n".join(lines) + "\n"


def build():
    for pack_id, title, summary, atlas, pack_file, source_id, atlas_name in PACKS:
        root = CONTENT / pack_id
        files_dir = root / "files"
        files_dir.mkdir(parents=True, exist_ok=True)
        atlas_bytes = (MEDIA / "Bitmap" / atlas).read_bytes()
        pack_text = rewrite_pack(
            (MEDIA / "packs" / pack_file).read_text(encoding="utf-8"),
            f"Bitmap/library/props/{atlas_name}",
        )
        pack_text = add_solids(pack_text, atlas_bytes, pack_id)
        files = {
            f"Bitmap/library/props/{atlas_name}": (atlas_bytes, "Atlas of the owner-supplied assets, preserved as supplied.", "supplied-sheets"),
            f"Bitmap/library/packs/{pack_file}": (pack_text.encode(), "Scene asset pack (anchors and footprints) for the supplied atlas.", "supplied-sheets"),
        }
        notice = (
            f"# {title}\n\n{summary}\n\n## Licence\n\n- **CC0-1.0 (project dedication)** — {LICENCE['statement']}\n\n"
            "## How it was made\n\n"
            f"- **{SOURCE['id']}** ({SOURCE['method']}; tool: {SOURCE['tool'] or 'none recorded'}) — {SOURCE['modifications']}\n"
            f"  - Tool terms: {SOURCE['terms'] or 'none recorded'}\n"
            f"- **{GEOMETRY_SOURCE['id']}** ({GEOMETRY_SOURCE['method']}; tool: none recorded) — {GEOMETRY_SOURCE['modifications']}\n"
            "  - Inputs (reference/source sheets, not redistributed in this pack):\n"
            + "".join(f"    - {path}\n" for path in SOURCE["inputs"])
            + "\n## Scale\n\nMade for 32-pixel cells and 32x64 actors at a 640x480 view.\n"
        )
        files[f"Notices/{pack_id}.md"] = (notice.encode(), "Licence and provenance notice that travels with the copied files.", "notice")
        records = [
            {"path": path, "bytes": len(data), "sha256": sha(data), "purpose": purpose, "source": source}
            for path, (data, purpose, source) in sorted(files.items())
        ]
        manifest = {
            "schema": "tkr.content-pack", "schemaVersion": 1, "id": pack_id, "version": "1.0.6",
            "kind": "library", "title": title, "summary": summary, "dependsOn": [],
            "compatibility": {"tileSize": 32, "actorCell": "32x64", "view": "640x480",
                              "notes": "32-pixel cells, 32x64 actors, 640x480 view; bottom-centre anchors. Place a prop and its under vector on the same tile-free objects layer above the ground-tile layer, with the actor on that layer (E-30)."},
            "licences": [LICENCE], "sources": [SOURCE, GEOMETRY_SOURCE, NOTICE_SOURCE], "files": records,
        }
        (root / "pack.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        for path, (data, _, _) in files.items():
            destination = files_dir / path
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)
        print(pack_id, len(records), "files")


if __name__ == "__main__":
    build()
