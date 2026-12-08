"""Write the scenery family's released content: packs, tiles, tilesets, pack.json and the family manifest.

Requires Python 3.10+ and PyYAML (only to read the archived architecture pack). Run after
build-sprites.py and build-terrain.py, from this folder:

    python build-library.py

Everything it writes is generated and deterministic; edit spec.py, terrain_art.py or this
file, not the output.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sys
from io import BytesIO
from pathlib import Path

import yaml
from PIL import Image

import layout
import slot_allocation
import spec

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from publish_guard import Publication, PublishError, inspect_pack  # noqa: E402

HERE = layout.HERE
CONTENT = layout.CONTENT
ATLAS_STAGE_FLAG = "--atlas-stage"
PUBLISHED_OUTPUTS = HERE / "published-outputs.json"
# Every document below is written through this root: the real tree by default, the staging area
# while a publication is being prepared. Nothing under content/ is written until commit().
PACK_ROOT = CONTENT
ARCHIVE = HERE.parents[1]                       # media/basic-demo
ARCH_PACK = ARCHIVE / "packs" / "epic-33-architecture.tkrpack"
ARCH_ATLAS = ARCHIVE / "Bitmap" / "epic-33-architecture-atlas.png"
ARCH_PATH = "Bitmap/library/scenery/architecture-archive.png"
NATURE_ARCH_PATH = "Bitmap/library/scenery/nature-archive.png"
ARCH_COMBINED = ARCHIVE / "Bitmap" / "epic-33-combined-atlas.png"
TREE_ASSETS = {"autumn-oak", "dead-tree", "pine", "birch", "fruit-tree", "archive-deciduous-tree"}
ATTR_BEHIND = 4          # walk-behind also covers sprites that intersect the frame
SPRITES: dict = {}
TERRAIN: dict = {}


def pack_files(pack: str) -> Path:
    return PACK_ROOT / pack / "files"


def write(path: Path, text: str | bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode() if isinstance(text, str) else text)


# ------------------------------------------------------------------ geometry
def rects_for(item, w, h):
    """Resolve a spec geometry item to [(x0, y0, x1, y1)] in sprite pixels (top-left origin)."""
    kind = item[0]
    ay = h - 1
    if kind == "base":
        _, fx0, fx1, depth = item
        return [(round(fx0 * w), round(h * (1 - depth)), round(fx1 * w), ay)]
    if kind == "top":
        _, fx0, fx1, below = item
        return [(round(fx0 * w), 0, round(fx1 * w), round(h * (1 - below)))]
    if kind == "px":
        _, c0, depth, c1 = item
        return [(round((0.5 + c0) * w), ay - depth, round((0.5 + c1) * w), ay)]
    if kind == "rect":
        _, fx0, fy0, fx1, fy1 = item
        return [(round(fx0 * w), round(fy0 * h), round(fx1 * w), round(fy1 * h))]
    if kind == "px_posts":
        _, fl, fr, depth = item
        return [(0, ay - depth, round(fl * w), ay), (round(w - fr * w), ay - depth, w, ay)]
    raise ValueError(item)


def points(rect, anchor):
    x0, y0, x1, y1 = rect
    ax, ay = anchor
    return [[x0 - ax, y0 - ay], [x1 - ax, y0 - ay], [x1 - ax, y1 - ay], [x0 - ax, y1 - ay]]


def canopy_under(rect, anchor):
    """An eight-sided canopy outline inside the walk-behind box, so gaps over an actor stay visible."""
    x0, y0, x1, y1 = rect
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    rx, ry = (x1 - x0) * 0.44, (y1 - y0) * 0.44
    import math
    pts = []
    for step in range(8):
        angle = math.pi / 8 + step * math.pi / 4
        pts.append([round(cx + rx * math.cos(angle)) - anchor[0], round(cy + ry * math.sin(angle)) - anchor[1]])
    return pts


def fmt_points(pts):
    return "[" + ", ".join(f"[{x}, {y}]" for x, y in pts) + "]"


def vectors(lines, key, label, rects, anchor, attributes=None):
    if not rects:
        return
    lines.append(f"    {key}:")
    for i, r in enumerate(rects):
        suffix = f" {i + 1}" if len(rects) > 1 else ""
        lines.append(f"      - label: {label}{suffix}")
        lines.append("        closed: true")
        if attributes is not None:
            lines.append(f"        attributes: {attributes}")
        lines.append(f"        points: {fmt_points(points(r, anchor))}")


# existing archived assemblies: geometry authored in sprite pixels from the archived atlas (rects in the atlas)
EXISTING_BUILDINGS = {
    # id: (solid rects, under rects, door rect, entrance note); coordinates are sprite-local pixels
    "slate-porch-house": dict(
        role="Contemporary house",
        solid=[(12, 112, 104, 184), (104, 118, 200, 150), (200, 118, 282, 182), (104, 152, 150, 176), (200, 152, 216, 176)],
        under=[(8, 4, 284, 118)], door=(160, 146, 196, 178)),
    "awning-cafe": dict(
        role="Shop",
        solid=[(14, 96, 104, 152), (104, 96, 134, 120), (134, 96, 150, 152)],
        under=[(6, 4, 154, 96)], door=(106, 144, 134, 160)),
    "crested-civic-entrance": dict(
        role="School",
        solid=[(8, 110, 72, 196), (72, 110, 120, 140), (120, 110, 184, 196)],
        under=[(4, 6, 188, 110)], door=(76, 182, 116, 214)),
    "brick-cottage-garden": dict(
        role="Brick cottage",
        solid=[(14, 76, 100, 132), (100, 76, 148, 124), (148, 76, 236, 132)],
        under=[(6, 6, 252, 76)], door=(108, 122, 140, 146)),
    "timber-garage": dict(
        role="Garage",
        solid=[(12, 60, 150, 122)], under=[(4, 0, 156, 60)], door=None),
    "glass-bus-shelter": dict(
        role="Bus shelter",
        solid=[(4, 44, 12, 92), (12, 44, 82, 58), (82, 44, 92, 92)], under=[(0, 0, 96, 44)], door=None),
}


def sprite_assets(asset_list):
    out = []
    for a in asset_list:
        m = SPRITES[a.id]
        w, h = m["size"]
        out.append((a, m, w, h))
    return out


def asset_yaml(a, m, w, h, source):
    anchor = (w // 2, h - 1)
    x, y, rw, rh = m["rect"]
    lines = [f"  - id: {a.id}", f"    name: {json.dumps(a.name)}", f"    category: {json.dumps(a.category)}", f"    kind: {a.kind}",
             f"    anchor: {{x: {anchor[0]}, y: {anchor[1]}, snap: bottom-center}}", "    visuals:", f"      - {{source: {source}, rect: [{x}, {y}, {rw}, {rh}]}}"]
    solid = [r for item in a.solid for r in rects_for(item, w, h)]
    under = [r for item in a.under for r in rects_for(item, w, h)]
    vectors(lines, "solid", "Footprint", solid, anchor)
    if a.id in TREE_ASSETS and under:
        lines.append("    under:")
        for i, r in enumerate(under):
            lines.append(f"      - label: Canopy{i + 1}")
            lines.append("        closed: true")
            lines.append(f"        attributes: {ATTR_BEHIND}")
            lines.append(f"        points: {fmt_points(canopy_under(r, anchor))}")
    else:
        vectors(lines, "under", "Walk-behind", under, anchor, ATTR_BEHIND)
    return lines, {"anchor": list(anchor), "solid": [points(r, anchor) for r in solid], "under": [points(r, anchor) for r in under]}


def door_record(a, w, h):
    if a.door is None:
        return None
    anchor = (w // 2, h - 1)
    fx0, fy0, fx1, fy1 = a.door
    r = (round(fx0 * w), round(fy0 * h), round(fx1 * w), round(fy1 * h))
    return points(r, anchor)


def archive_nature_yaml():
    """The supplied nature crops, emitted unchanged with a footprint and canopy outline."""
    lines, records = [], []
    for asset, rect in zip(spec.ARCHIVE_NATURE, spec.ARCHIVE_NATURE_RECTS):
        w, h = rect[2], rect[3]
        anchor = (w // 2, h - 1)
        lines.extend([f"  - id: {asset.id}", f"    name: {json.dumps(asset.name)}", f"    category: {json.dumps(asset.category)}",
                      f"    kind: {asset.kind}", f"    anchor: {{x: {anchor[0]}, y: {anchor[1]}, snap: bottom-center}}", "    visuals:",
                      f"      - {{source: nature-archive, rect: [{rect[0]}, {rect[1]}, {w}, {h}]}}"])
        depth = 10 if h > 64 else max(4, h // 3)
        solid = [(w // 2 - max(4, w // 6), h - depth, w // 2 + max(4, w // 6), h - 1)]
        vectors(lines, "solid", "Footprint", solid, anchor)
        under = [(round(w * 0.06), 0, round(w * 0.94), h - depth - 2)] if h >= 32 else []
        if asset.id in ("archive-deciduous-tree",):
            lines.append("    under:")
            lines.append("      - label: Canopy")
            lines.append("        closed: true")
            lines.append(f"        attributes: {ATTR_BEHIND}")
            lines.append(f"        points: {fmt_points(canopy_under(under[0], anchor))}")
            under_points = [canopy_under(under[0], anchor)]
        else:
            vectors(lines, "under", "Walk-behind", under, anchor, ATTR_BEHIND)
            under_points = [points(r, anchor) for r in under]
        records.append({"id": asset.id, "name": asset.name, "category": asset.category,
                        "purpose": f"Supplied archive artwork, unchanged: {asset.purpose}", "kind": asset.kind, "placement": "floor",
                        "size": [w, h], "footprintCells": [-(-w // 32), -(-h // 32)], "rect": rect, "source": "nature-archive",
                        "anchor": list(anchor), "solid": [points(r, anchor) for r in solid], "under": under_points, "door": None})
    return lines, records


def pack_header(name, source_lines, grid=32, entrances=None):
    header = ["contract: asset-pack", "version: 1.0.0-pre.1"]
    if entrances:
        header.append("metadata:")
        header.append("  entrances:")
        for asset_id, points in entrances.items():
            header.append(f"    {asset_id}: {fmt_points(points)}")
    header += [f"name: {json.dumps(name)}", "projection: 2d", f"grid: {{tileWidth: {grid}, tileHeight: {grid}}}", "sources:", *source_lines, "assets:"]
    return header


def source_line(sid, path):
    return f"  - {{id: {sid}, file: {path}, transparent: {{mode: alpha}}}}"


def build_asset_pack(pack_id, filename, name, source_atlases, groups):
    """groups: list of (asset list, atlas id -> source id). Returns the manifest records."""
    entrances = {}
    for asset_list, _source in groups:
        for a in asset_list:
            if a.door is not None:
                m = SPRITES[a.id]
                points_ = door_record(a, *m["size"])
                if points_:
                    entrances[a.id] = points_
    lines = pack_header(name, [source_line(sid, layout.project_path(at) if at != "archive" else ARCH_PATH) for sid, at in source_atlases], entrances=entrances)
    records = []
    for asset_list, source in groups:
        for a, m, w, h in sprite_assets(asset_list):
            body, geom = asset_yaml(a, m, w, h, source)
            lines.extend(body)
            records.append({"id": a.id, "name": a.name, "category": a.category, "purpose": a.purpose, "kind": a.kind, "placement": a.placement,
                            "size": [w, h], "footprintCells": [-(-w // 32), -(-h // 32)], "rect": m["rect"], "source": source, **geom,
                            "door": door_record(a, w, h), **({"note": a.note} if a.note else {})})
    path = pack_files(pack_id) / "Bitmap" / "library" / "packs" / filename
    write(path, "\n".join(lines) + "\n")
    return records


def build_existing_buildings():
    existing = yaml.safe_load(ARCH_PACK.read_text())
    byid = {a["id"]: a for a in existing["assets"]}
    lines, records = [], []
    for aid, geo in EXISTING_BUILDINGS.items():
        a = byid[aid]
        ax, ay = a["anchor"]["x"], a["anchor"]["y"]
        x, y, w, h = a["visuals"][0]["rect"]
        lines.extend([f"  - id: {aid}", f"    name: {json.dumps(a['name'])}", f"    category: Buildings", "    kind: stamp",
                      f"    anchor: {{x: {ax}, y: {ay}, snap: bottom-center}}", "    visuals:", f"      - {{source: archive, rect: [{x}, {y}, {w}, {h}]}}"])
        vectors(lines, "solid", "Walls", geo["solid"], (ax, ay))
        vectors(lines, "under", "Roof walk-behind", geo["under"], (ax, ay), ATTR_BEHIND)
        door = points(geo["door"], (ax, ay)) if geo["door"] else None
        records.append({"id": aid, "name": a["name"], "category": "Buildings", "role": geo["role"], "purpose": f"{geo['role']}: archived building with authored collision, walk-behind and entrance.",
                        "kind": "stamp", "placement": "floor", "size": [w, h], "footprintCells": [-(-w // 32), -(-h // 32)], "rect": [x, y, w, h], "source": "archive",
                        "anchor": [ax, ay], "solid": [points(r, (ax, ay)) for r in geo["solid"]], "under": [points(r, (ax, ay)) for r in geo["under"]], "door": door})
    return lines, records


def archive_parts():
    """The archived modular pieces (roofs, walls, trim, fixtures) with geometry by category."""
    existing = yaml.safe_load(ARCH_PACK.read_text())
    lines, records = [], []
    for a in existing["assets"]:
        if a["category"] == "Buildings":
            continue
        ax, ay = a["anchor"]["x"], a["anchor"]["y"]
        x, y, w, h = a["visuals"][0]["rect"]
        solid, under, door = [], [], None
        cat = a["category"]
        if cat == "Roofs and chimneys":
            under = [(0, 0, w, h - 1)]
        elif cat == "Walls":
            solid = [(0, h - 32, w, h - 1)]
            under = [(0, 0, w, h - 32)]
        elif a["id"] in ("door-amber", "door-glass-double"):
            door = (round(0.15 * w), round(0.85 * h), round(0.85 * w), round(1.12 * h))
        lines.extend([f"  - id: {a['id']}", f"    name: {json.dumps(a['name'])}", f"    category: {json.dumps(cat)}", "    kind: prop",
                      f"    anchor: {{x: {ax}, y: {ay}, snap: bottom-center}}", "    visuals:", f"      - {{source: archive, rect: [{x}, {y}, {w}, {h}]}}"])
        vectors(lines, "solid", "Wall base", solid, (ax, ay))
        vectors(lines, "under", "Walk-behind", under, (ax, ay), ATTR_BEHIND)
        records.append({"id": a["id"], "name": a["name"], "category": cat, "purpose": f"Archived modular {cat.lower()} piece.", "kind": "prop",
                        "placement": "wall" if cat != "Roofs and chimneys" else "roof", "size": [w, h], "footprintCells": [-(-w // 32), -(-h // 32)], "rect": [x, y, w, h],
                        "source": "archive", "anchor": [ax, ay], "solid": [points(r, (ax, ay)) for r in solid], "under": [points(r, (ax, ay)) for r in under],
                        "door": points(door, (ax, ay)) if door else None})
    return lines, records


# ------------------------------------------------------------------ tiles and tilesets
def tile_path(set_id, tile_id):
    return f"Tiles/library/scenery/{set_id}/{tile_id}.tkrtle"


def write_tile(set_id, atlas_path, t, projection="2d"):
    x, y, w, h = t["rect"]
    lines = ["contract: tile", "version: 1.0.0-pre.1", f"tags: {json.dumps(t['tags'])}", f"name: {json.dumps(t['name'])}", f"projection: {projection}", f"role: {t['role']}",
             "visual:", "  transparent: {mode: alpha}", f"  sample: {{file: {atlas_path}, rect: [{x}, {y}, {w}, {h}]}}"]
    if t["solid"]:
        lines.append("solid:")
        for i, pts in enumerate(t["solid"]):
            lines.append(f"  - {{label: Blocked {i + 1}, closed: true, points: {fmt_points(pts)}}}")
    return "\n".join(lines) + "\n"


NEIGHBOURS = ("n", "e", "s", "w", "ne", "se", "sw", "nw")

# A terrain nested inside another counts as part of the outer terrain's surface (native-scene.md#nested-terrain):
# the paved square joins the road laid inside it, so the ring of paving around the road needs no tile overrides.
JOINS = {"paving-on-grass": ["road-on-paving"], "paving-on-grass-exact": ["road-on-paving-exact"]}


def write_tileset(set_id, pack, data, title, rows):
    atlas_path = data["file"]
    tiles = data["tiles"]
    paths = [tile_path(set_id, t["id"]) for t in tiles]
    for t, p in zip(tiles, paths):
        write(pack_files(pack) / p, write_tile(set_id, atlas_path, t))
    target = f"Tiles/library/scenery/{set_id}.tst"
    lines = ["contract: tileset", "version: 1.0.0-pre.2", f"name: {json.dumps(title)}", "expects: {projection: 2d, cellSize: [32, 32]}", "tiles:"]
    lines += [f"  - {{tile: {p}}}" for p in paths]
    byid = {t["id"]: p for t, p in zip(tiles, paths)}
    if data["terrains"]:
        lines.append("terrains:")
        for tid, info in data["terrains"].items():
            exact = bool(info.get("exact"))
            lines += [f"  - id: {tid}", f"    name: {json.dumps(tid.replace('-', ' ').capitalize())}",
                      f"    resolver: {{provider: builtin, id: neighbour-match, version: {'1.1.0' if exact else '1.0.0'}}}",
                      f"    neighbours: {'blob-8-exact' if exact else 'blob-8'}", "    coverage: complete", "    sync: independent"]
            if tid in JOINS:
                lines.append(f"    joins: [{', '.join(JOINS[tid])}]")
            lines.append("    rules:")
            for rule in info["rules"]:
                bits = rule["bits"]
                when = ", ".join(f"{k}: {'same' if bits[k] else 'other'}" for k in NEIGHBOURS if k in bits)
                lines.append(f"      - id: {rule['code']}")
                lines.append(f"        when: {{{when}}}")
                if rule.get("fill"):
                    fills = info["fillVariants"][rule["material"]]
                    lines.append("        variants:")
                    for tile_id in fills:
                        lines.append(f"          - {{tile: {byid[tile_id]}, weight: 1}}")
                elif exact:
                    lines.append(f"        use: {{tile: {byid[rule['tile']]}}}")
                else:
                    lines.append(f"        use: {{tile: {byid[tid + '-' + rule['code']]}}}")
    lines += ["outputBinding:", f"  target: {target}", "  detail: 1", "  slots:"]
    lines += [f"    - {{slot: {i + 1}, reserved: true}}" if row.get("retired") else f"    - {{slot: {i + 1}, tile: {tile_path(set_id, row['tile'])}}}"
              for i, row in enumerate(rows)]
    path = f"Tiles/library/scenery/{set_id}.tkrtst"
    write(pack_files(pack) / path, "\n".join(lines) + "\n")
    return path, paths


# ------------------------------------------------------------------ pack.json
PROJECT_SUPPLIED = {"id": "project-dedication", "spdx": "CC0-1.0",
    "statement": "Dedicated to the public domain under CC0 1.0 Universal by Jensen Chappell and the TK Reawakened project, to the extent the project holds rights. Supplied to the project by Jensen for Epic 33; the source sheets were made outside the recorded sessions and their upstream generator and service terms are not in the repository. The Codex session of 2026-12-03 (01a23e8c-1b72-7253-9891-d80229060632) records the sheets arriving as clipboard-pasted images, and media/basic-demo/README.md records the buildings as supplied after the Gemini design exploration. On 2026-12-07, asked how to treat the provisional NOASSERTION packs, the owner answered verbatim: \u201cAll the things we create should be CC0.\u201d Provider terms remain recorded as background and are not waived; this dedication does not identify an unrecorded generating account and does not warrant that no other rights exist."}
NATURE_SUPPLIED = {"id": "project-dedication", "spdx": "CC0-1.0",
    "statement": "Dedicated to the public domain under CC0 1.0 Universal by Jensen Chappell and the TK Reawakened project, to the extent the project holds rights. Supplied to the project by Jensen for Epic 33; the upstream generator and its service terms are not recorded in the repository. On 2026-12-07, asked how to treat the provisional NOASSERTION packs, the owner answered verbatim: \u201cAll the things we create should be CC0.\u201d Provider terms remain recorded as background and are not waived; this dedication does not identify an unrecorded generating account and does not warrant that no other rights exist."}
LICENCE = {"id": "cc0-1-0", "spdx": "CC0-1.0",
           "statement": "Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project holds rights in it. Images made with an AI image service are included on the service's output terms (see each source); whether copyright subsists in machine-generated output depends on the jurisdiction."}
PACK_VERSIONS = {
    "terrain-outdoor": "1.0.2",
    "terrain-cave": "1.0.0",
    "nature-plants": "1.0.1",
    "buildings": "1.0.0",
    "interiors": "1.0.0",
}
OPENAI_TERMS = "OpenAI Terms of Use (https://openai.com/policies/terms-of-use/), which assign the user the rights in the output the service holds, as between the user and OpenAI."
GOOGLE_TERMS = "Google Terms of Service (https://policies.google.com/terms?hl=en-US)."
SOURCES = {
    "ai-sheets": {"id": "ai-sheets", "method": "ai-assisted",
                  "tool": "OpenAI image generation through Codex CLI 0.166.0 (headless `codex exec`, image-generation tool); sheets then cut, scaled and packed with Python 3 Pillow 13.0.0, NumPy 2.5.5 and SciPy 1.18.1 (media/basic-demo/workbench/scenery/build-sprites.py)",
                  "terms": OPENAI_TERMS,
                  "inputs": ["media/basic-demo/reference/finished-buildings.png (supplied by Jensen after the Gemini exploration; style reference only, Google terms above)", "media/basic-demo/reference/scenery/*.png (the generated sheets, archived; prompts in media/basic-demo/workbench/scenery/prompts/ and session records in provenance.json)"],
                  "modifications": "Each object was separated from the flat sheet background and scaled with alpha-aware Lanczos to its authored game size. Binary alpha is retained; visible color is quantized at game resolution to a 64-color palette without a secondary pixelation pass. Sprites are packed into an atlas with no hand retouching. Collision, walk-behind and entrance outlines were authored here.",
                  "licence": "cc0-1-0"},
    "archive-architecture": {"id": "archive-architecture", "method": "imported",
                             "tool": "Google Gemini image generation (design exploration supplied by Jensen), cropped and scaled by the Epic 33 architecture atlas builder (PR #4126; media/basic-demo/workbench/street-atlas-source/build-atlases.py family)",
                             "terms": GOOGLE_TERMS,
                             "inputs": ["media/basic-demo/reference/finished-buildings.png", "media/basic-demo/reference/architecture-pieces.png", "media/basic-demo/Bitmap/epic-33-architecture-atlas.png (byte copy)"],
                             "modifications": "Byte copy of the archived atlas. The original generation prompts were not archived; only the tool, service terms and supplier are recorded. Collision, walk-behind and entrance outlines were authored for this release.",
                             "licence": "cc0-1-0"},
    "terrain-outdoor-source": {"id": "terrain-outdoor-source", "method": "imported",
                       "tool": "Python 3 with Pillow, NumPy and SciPy; build-materials.py and build-terrain.py in media/basic-demo/workbench/scenery",
                       "terms": "Supplied samples and edge frames carry the project's CC0 dedication for its own contribution to the extent it holds rights (owner direction, 2026-12-07); the upstream generator and service terms are not recorded and are not waived. Generated terrain squares carry the OpenAI image-generation record and terms.",
                       "inputs": ["media/basic-demo/workbench/terrain-samples/terrain-samples.grid.json and atlas.png", "media/basic-demo/workbench/house-ground/ground-samples.grid.json and atlas.png", "media/basic-demo/workbench/combined/atlas.json and media/basic-demo/Bitmap/epic-33-combined-atlas.png (combined supplied edge samples, including water-near-grass)", "media/basic-demo/reference/scenery/terrain-materials.png (generated squares)"],
                       "modifications": "Supplied ground samples are source textures with 2-pixel wrap blends. Water bank and curb frames from the supplied sample grids are oriented and aligned to generated contours without changing source pixels; bank bends are translated to meet both corner crossings. Straight curb treatments keep a fixed source edge. The combined atlas also supplies unchanged standalone edge tiles, including water-near-grass. Generated outdoor materials use a half-size roll and 0.22 periodic blend, BOX reduction to 32x32 and a 64-color palette. Append-only grass and paving fill variants retain the corresponding tile interiors while adopting source-derived shared-edge profiles; existing tile IDs and slots remain unchanged. Exact-mode terrains (named `*-exact`, `blob-8-exact`, 256 situations each) are appended after the earlier tiles and slots: each tile is painted from its true eight-neighbour window, the pixels two touching cells share are one line derived from the six cells around it, and a neighbour outside the painted material keeps the surrounding material's edge profile. The reduced 47-state terrains and their tiles are unchanged and remain the default. Wood offsets belong to the interior atlas, not this one.",
                       "licence": "project-dedication"},
    "terrain-cave-generated": {"id": "terrain-cave-generated", "method": "ai-assisted",
                       "tool": "Python 3 with Pillow, NumPy and SciPy; build-materials.py and build-terrain.py in media/basic-demo/workbench/scenery",
                       "terms": f"Generated material squares carry the {OPENAI_TERMS}",
                       "inputs": ["media/basic-demo/reference/scenery/terrain-materials.png and wall-materials.png (generated squares)"],
                       "modifications": "Generated cave floor and wall materials use a half-size roll and 0.22 periodic blend, BOX reduction to 32x32 and a 64-color palette. The floor-to-wall transition uses the authored depth/shadow treatment; this atlas uses no supplied bank or curb frames. Exact-mode terrains (named `*-exact`, `blob-8-exact`, 256 situations each) are appended after the earlier tiles and slots: each tile is painted from its true eight-neighbour window, the pixels two touching cells share are one line derived from the six cells around it, and a neighbour outside the painted material keeps the surrounding material's edge profile. The reduced 47-state terrains and their tiles are unchanged and remain the default.",
                       "licence": "cc0-1-0"},
    "terrain-interior-generated": {"id": "terrain-interior-generated", "method": "ai-assisted",
                       "tool": "Python 3 with Pillow, NumPy and SciPy; build-materials.py and build-terrain.py in media/basic-demo/workbench/scenery",
                       "terms": f"Generated material squares carry the {OPENAI_TERMS}",
                       "inputs": ["media/basic-demo/reference/scenery/terrain-materials.png (generated wood-floor and tile-floor squares)"],
                       "modifications": "Generated wood-floor and tile-floor materials use a half-size roll and 0.22 periodic blend, BOX reduction to 32x32 and a 64-color palette. Wood-floor has three horizontal offsets, 0, one-third and two-thirds, which keep plank rows aligned. No supplied bank or curb frames are used.",
                       "licence": "cc0-1-0"},
    "documents": {"id": "documents", "method": "procedural",
                  "tool": "media/basic-demo/workbench/scenery/build-library.py (Python 3, PyYAML)",
                  "terms": "Repository tooling; no third-party terms apply to the documents it writes.",
                  "inputs": ["media/basic-demo/workbench/scenery/spec.py", "media/basic-demo/workbench/scenery/sprites.json", "media/basic-demo/workbench/scenery/terrain.json"],
                  "modifications": "Generated pack, tile and tileset documents and notices.", "licence": "cc0-1-0"},
    "supplied-archive": {"id": "supplied-archive", "method": "imported",
                  "tool": "Byte copy of media/basic-demo/Bitmap/epic-33-combined-atlas.png (the supplied Epic 33 combined atlas) by media/basic-demo/workbench/scenery/build-library.py",
                  "terms": "Supplied to the project by Jensen for Epic 33. The upstream generator and its terms are not recorded in the repository; on 2026-12-07 the owner directed that all content the project creates is CC0, so the project dedicates its own contribution under CC0 1.0 to the extent it holds rights. Provider terms are not waived.",
                  "inputs": ["media/basic-demo/Bitmap/epic-33-combined-atlas.png"],
                  "modifications": "Byte copy; no pixels changed.",
                  "licence": "project-dedication"},
}


def source_for(pack, path):
    if path.startswith("Notices/") or path.endswith((".tkrpack", ".tkrtle", ".tkrtst")):
        return "documents"
    if path == ARCH_PATH:
        return "archive-architecture"
    if path == NATURE_ARCH_PATH:
        return "supplied-archive"
    name = Path(path).stem
    if name.startswith("terrain-"):
        return {"terrain-outdoor": "terrain-outdoor-source",
                "terrain-cave": "terrain-cave-generated",
                "interiors": "terrain-interior-generated"}[pack]
    return "ai-sheets"


def purpose_for(path):
    if path.endswith(".tkrpack"):
        return "Scene asset pack: placeable pieces with anchors, collision, walk-behind and entrance records."
    if path.endswith(".tkrtst"):
        return "Tileset: tile palette, terrain recipes and persistent output slots."
    if path.endswith(".tkrtle"):
        return "One standalone tile document."
    if path.startswith("Notices/"):
        return "Licence and provenance notice that travels with the copied files."
    if path == ARCH_PATH:
        return "Archived architecture atlas (reused, not regenerated)."
    return "Atlas image."


def write_notice(pack, title, sources):
    lines = [f"# {title}", "", f"Pack `{pack}` (release {PACK_VERSIONS[pack]}) of the BASIC DEMO starter library.", "", "## Licence", "", LICENCE["statement"], ""]
    if pack == "terrain-outdoor":
        lines += [PROJECT_SUPPLIED["statement"], ""]
    elif pack == "nature-plants":
        lines += [NATURE_SUPPLIED["statement"], ""]
    for sid in sources:
        s = SOURCES[sid]
        lines += [f"### {sid}", "", f"- Method: {s['method']}", f"- Tool: {s['tool']}", f"- Terms: {s['terms']}", f"- Inputs: {', '.join(s['inputs'])}", f"- Modifications: {s['modifications']}", ""]
    if pack == "terrain-outdoor":
        lines += ["## Supplied artwork and its record", "",
                  "This pack uses the supplied Epic 33 terrain samples as ground textures and as source frames "
                  "for shoreline and curb transitions. The original Codex session of 2026-12-03 "
                  "(01a23e8c-1b72-7253-9891-d80229060632) records street-and-masonry.png and "
                  "landscape-and-water.png arriving as clipboard-pasted images. The combined atlas also "
                  "supplies standalone edge tiles, including water-near-grass. No generation prompt or service "
                  "grant for those supplied sheets is in the repository; on 2026-12-07 the owner directed that "
                  "all content the project creates is CC0, so the project dedicates its own contribution under "
                  "CC0 1.0 to the extent it holds rights. Provider terms remain recorded as background and are "
                  "not waived; no independent clearance is claimed. The owner directed that this art is used, "
                  "not replaced; see provenance.json for the evidence.", ""]
    write(pack_files(pack) / "Notices" / f"{pack}.md", "\n".join(lines))


def write_pack_json(pack, kind="library", deps=None, notes=""):
    root = pack_files(pack)
    files = sorted((p for p in root.rglob("*") if p.is_file()), key=lambda p: p.relative_to(root).as_posix())
    used, records = set(), []
    for f in files:
        rel = f.relative_to(root).as_posix()
        src = source_for(pack, rel)
        used.add(src)
        data = f.read_bytes()
        records.append({"path": rel, "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(), "purpose": purpose_for(rel), "source": src})
    title, summary = layout.PACKS[pack]
    licences = [LICENCE]
    if pack == "terrain-outdoor":
        licences.append(PROJECT_SUPPLIED)
    elif pack == "nature-plants":
        licences.append(NATURE_SUPPLIED)
    doc = {"schema": "tkr.content-pack", "schemaVersion": 1, "id": pack, "version": PACK_VERSIONS[pack], "kind": kind, "title": title, "summary": summary,
           "dependsOn": deps or [],
           "compatibility": {"tileSize": 32, "actorCell": "32x64", "view": "640x480", "notes": notes},
           "licences": licences, "sources": [SOURCES[s] for s in SOURCES if s in used], "files": records}
    write(PACK_ROOT / pack / "pack.json", json.dumps(doc, indent=2) + "\n")
    return doc


def expected_atlases(pack: str) -> set[str]:
    """The atlases another builder publishes into this pack; the library only re-lists them."""
    paths = {layout.project_path(atlas) for atlas, owner in layout.ATLAS_PACK.items() if owner == pack}
    if pack == "buildings":
        paths.add(ARCH_PATH)
    if pack == "nature-plants":
        paths.add(NATURE_ARCH_PATH)
    return paths


def atlas_stage(argv: list[str]) -> Path | None:
    """The producer output root (`TKR_SCENERY_PACK_ROOT`), holding atlas bytes outside content/."""
    if ATLAS_STAGE_FLAG not in argv:
        return None
    index = argv.index(ATLAS_STAGE_FLAG)
    value = argv[index + 1] if index + 1 < len(argv) else ""
    if not value or value.startswith("--"):
        raise PublishError(f"{ATLAS_STAGE_FLAG} needs a directory produced with {layout.PACK_ROOT_ENV}")
    stage = Path(value)
    if stage.is_symlink() or not stage.is_dir():
        raise PublishError(f"{stage}: the atlas stage must be a real directory")
    return stage.resolve()


def validate_png(data: bytes, label: str) -> None:
    """Reject invalid media, including a JPEG renamed to .png, before any atlas is published."""
    try:
        with Image.open(BytesIO(data)) as image:
            if image.format != "PNG":
                raise ValueError(f"format is {image.format}, not PNG")
            image.verify()
        with Image.open(BytesIO(data)) as image:
            if image.format != "PNG":
                raise ValueError(f"format is {image.format}, not PNG")
            image.load()
    except Exception as problem:  # Pillow raises several identification/decoder errors
        raise PublishError(f"{label}: not a valid PNG ({problem})") from None


def terrain_atlas_paths() -> set[str]:
    owners = {"terrain-outdoor": "terrain-outdoor", "terrain-cave": "terrain-cave", "terrain-interior": "interiors"}
    return {f"{pack}/files/{layout.project_path(atlas)}" for atlas, pack in owners.items()}


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def refuse_symlinked_components(root: Path, path: Path, label: str) -> None:
    """Refuse a path reached through a symlinked ancestor (a linked stage pack, for example)."""
    try:
        relative = path.relative_to(root)
    except ValueError:
        raise PublishError(f"{label}: {path} is outside {root}") from None
    current = root
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise PublishError(f"{label}: {current} is a symlink")


def read_stage_record(stage: Path, producer: str, expected: set[str]) -> tuple[dict, bytes, dict[str, bytes]]:
    """Read one producer's stage record once; the returned bytes are what gets published."""
    record_path = stage / f"{producer}.stage.json"
    refuse_symlinked_components(stage, record_path, f"{producer} stage record")
    if record_path.is_symlink() or not record_path.is_file():
        raise PublishError(f"{producer}: stage record {record_path} is missing")
    try:
        record = json.loads(record_path.read_bytes())
    except (UnicodeDecodeError, json.JSONDecodeError) as problem:
        raise PublishError(f"{producer}: stage record is not valid JSON ({problem})") from None
    if record.get("schema") != "tkr.scenery-producer" or record.get("producer") != producer:
        raise PublishError(f"{producer}: stage record is not a tkr.scenery-producer document for this producer")
    name = f"{producer}.json"
    metadata = record.get("metadata") or {}
    if metadata.get("file") != name:
        raise PublishError(f"{producer}: stage record must name {name}, not {metadata.get('file')!r}")
    metadata_path = stage / name
    refuse_symlinked_components(stage, metadata_path, f"{producer} metadata")
    if metadata_path.is_symlink() or not metadata_path.is_file():
        raise PublishError(f"{producer}: staged metadata {metadata_path} is missing")
    metadata_bytes = metadata_path.read_bytes()
    if sha(metadata_bytes) != metadata.get("sha256"):
        raise PublishError(f"{producer}: staged metadata changed after the producer recorded it")
    atlases = record.get("atlases")
    if not isinstance(atlases, dict) or set(atlases) != expected:
        raise PublishError(f"{producer}: stage record does not list exactly this producer's atlases")
    atlas_bytes: dict[str, bytes] = {}
    for relative, info in atlases.items():
        path = stage / relative
        refuse_symlinked_components(stage, path, f"{producer} {relative}")
        if path.is_symlink() or not path.is_file():
            raise PublishError(f"{producer}: staged atlas {relative} is missing")
        data = path.read_bytes()
        if sha(data) != info.get("sha256") or len(data) != info.get("bytes"):
            raise PublishError(f"{producer}: staged atlas {relative} changed after the producer recorded it")
        validate_png(data, f"{producer} {relative}")
        atlas_bytes[relative] = data
    try:
        document = json.loads(metadata_bytes)
        assert isinstance(document, dict)
    except (UnicodeDecodeError, json.JSONDecodeError, AssertionError) as problem:
        raise PublishError(f"{producer}: staged metadata is not a JSON object ({problem})") from None
    return document, metadata_bytes, atlas_bytes


def load_stage(stage: Path) -> tuple[dict, dict, dict[str, bytes], dict[str, bytes]]:
    everything = {
        f"{pack}/files/{relative}"
        for pack in layout.PACKS
        for relative in expected_atlases(pack)
        if relative not in {ARCH_PATH, NATURE_ARCH_PATH}
    }
    terrain = terrain_atlas_paths()
    sprites_document, sprites_bytes, sprites_atlases = read_stage_record(stage, "sprites", everything - terrain)
    terrain_document, terrain_bytes, terrain_atlases = read_stage_record(stage, "terrain", terrain)
    try:
        sprites = sprites_document["sprites"]
        assert isinstance(sprites, dict)
        assert all(key in terrain_document for key in ("outdoor", "cave", "interior"))
    except (KeyError, AssertionError) as problem:
        raise PublishError(f"staged scenery metadata is malformed ({problem})") from None
    return sprites, terrain_document, {"sprites.json": sprites_bytes, "terrain.json": terrain_bytes}, {
        **sprites_atlases, **terrain_atlases}


def stage_atlas_inputs(pack: str, verified: dict[str, bytes]) -> dict[str, bytes]:
    allowed = expected_atlases(pack) - {ARCH_PATH, NATURE_ARCH_PATH}
    files = {relative: verified[f"{pack}/files/{relative}"] for relative in allowed
             if f"{pack}/files/{relative}" in verified}
    missing = sorted(allowed - set(files))
    if missing:
        raise PublishError(f"{pack}: the atlas stage is missing {', '.join(missing)}")
    return files


def published_atlas_inputs(pack: str) -> dict[str, bytes]:
    folder = layout.CONTENT / pack
    if not folder.exists() and not folder.is_symlink():
        raise PublishError(f"{pack}: no published pack and no {ATLAS_STAGE_FLAG}; run the sprite and terrain builders into a stage with {layout.PACK_ROOT_ENV} and pass it here")
    snapshot = inspect_pack(layout.REPO, folder, pack)
    published = {path: digest for path, digest in snapshot.files.items() if path.startswith("Bitmap/library/scenery/")}
    missing = sorted(expected_atlases(pack) - set(published))
    if missing:
        raise PublishError(f"{pack}: published pack is missing its atlas {', '.join(missing)}")
    files = {}
    for relative in published:
        data = (folder / "files" / relative).read_bytes()
        validate_png(data, f"{pack} {relative}")
        files[relative] = data
    return files


def main() -> None:
    global PACK_ROOT
    global SPRITES, TERRAIN
    # Validate the published ledger and every proposed allocation before anything on disk changes.
    stage = atlas_stage(sys.argv)
    live_metadata: dict[str, bytes | None] = {}
    for name in ("sprites.json", "terrain.json"):
        path = HERE / name
        refuse_symlinked_components(layout.REPO, path, name)
        live_metadata[name] = path.read_bytes() if path.exists() else None
    metadata_bytes: dict[str, bytes] = {}
    stage_atlases: dict[str, bytes] = {}
    if stage is not None:
        SPRITES, TERRAIN, metadata_bytes, stage_atlases = load_stage(stage)
    else:
        missing_metadata = [name for name, data in live_metadata.items() if data is None]
        if missing_metadata:
            raise PublishError(f"{', '.join(missing_metadata)}: workbench metadata is missing; build it from an atlas stage")
        metadata_bytes = {name: data for name, data in live_metadata.items() if data is not None}
        SPRITES = json.loads(metadata_bytes["sprites.json"])["sprites"]
        TERRAIN = json.loads(metadata_bytes["terrain.json"])
    slots_file = HERE / "slots.json"
    slots_initial = slots_file.read_bytes() if slots_file.exists() else None
    ledger = slot_allocation.open_ledger(sys.argv)
    if slots_initial is not None and json.loads(slots_initial) != ledger:
        raise PublishError(f"{slots_file}: changed while it was read; refusing to merge an allocation into it")
    if not PUBLISHED_OUTPUTS.is_file() or PUBLISHED_OUTPUTS.is_symlink():
        raise PublishError(f"{PUBLISHED_OUTPUTS}: the published-output record is missing")
    record_initial = PUBLISHED_OUTPUTS.read_bytes()
    record = json.loads(record_initial)
    recorded_metadata = record.get("metadata") or {}
    for name, data in live_metadata.items():
        if data is not None and recorded_metadata.get(name) != sha(data):
            raise PublishError(f"{PUBLISHED_OUTPUTS}: {name} changed since the published metadata; rebuild from {ATLAS_STAGE_FLAG}")
    library_prior = record.get("outputs", {}).get("library.json", {}).get("sha256")
    if not isinstance(library_prior, str):
        raise PublishError(f"{PUBLISHED_OUTPUTS}: no recorded digest for library.json")
    allocations = slot_allocation.preflight(ledger, {key: TERRAIN[key]["tiles"] for key in slot_allocation.SETS})

    with Publication(layout.REPO, layout.CONTENT) as publication:
        # Preflight every pack before staging or replacing anything: each folder must match its own
        # pack.json byte for byte, with no symlinks and no unpublished handoff files inside it.
        atlas_bytes: dict[str, dict[str, bytes]] = {}
        for pack in layout.PACKS:
            atlas_bytes[pack] = stage_atlas_inputs(pack, stage_atlases) if stage is not None else published_atlas_inputs(pack)
            publication.stage_folder(layout.CONTENT / pack, pack, name=pack)
        if stage is None:
            # A no-stage rerun must pair the workbench metadata with the atlases actually published.
            recorded = record.get("atlases") or {}
            for pack, files in atlas_bytes.items():
                for relative, data in files.items():
                    key = f"{pack}/files/{relative}"
                    if recorded.get(key) != sha(data):
                        raise PublishError(f"{PUBLISHED_OUTPUTS}: published atlas {key} does not match the workbench metadata; rebuild from {ATLAS_STAGE_FLAG}")

        PACK_ROOT = publication.stage_root
        try:
            for pack, atlases in atlas_bytes.items():
                for relative, data in atlases.items():
                    target = PACK_ROOT / pack / "files" / relative
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(data)
            summary, tile_counts = build_documents(ledger, allocations, publication, slots_initial, record,
                                                   record_initial, metadata_bytes, atlas_bytes, live_metadata)
        finally:
            PACK_ROOT = CONTENT
        publication.commit()
    print(summary, tile_counts)


def build_documents(ledger, allocations, publication, slots_initial, record, record_initial,
                    metadata_bytes, atlas_bytes, live_metadata) -> tuple[dict, dict]:
    family = {}

    # nature and terrain ---------------------------------------------------------
    nature = [a for a in spec.NATURE if a.sheet != "cave-props"]
    cave = [a for a in spec.NATURE if a.sheet == "cave-props"]
    import shutil as _shutil
    _shutil.copyfile(ARCH_COMBINED, pack_files("nature-plants") / NATURE_ARCH_PATH)
    archive_lines, archive_records = archive_nature_yaml()
    header = pack_header("Scenery: trees, shrubs, rocks and flowers",
                         [source_line("nature", layout.project_path("nature")), source_line("nature-archive", NATURE_ARCH_PATH)])
    body = []
    gen_records = []
    for a, m, w, h in sprite_assets(nature):
        chunk, geom = asset_yaml(a, m, w, h, "nature")
        body += chunk
        gen_records.append({"id": a.id, "name": a.name, "category": a.category, "purpose": a.purpose, "kind": a.kind,
                            "placement": a.placement, "size": [w, h], "footprintCells": [-(-w // 32), -(-h // 32)],
                            "rect": m["rect"], "source": "nature", **geom, "door": None})
    write(pack_files("nature-plants") / "Bitmap/library/packs/scenery-nature.tkrpack", "\n".join(header + body + archive_lines) + "\n")
    family["nature"] = archive_records + gen_records

    family["caveDressing"] = build_asset_pack("terrain-cave", "scenery-cave-dressing.tkrpack", "Scenery: cave dressing", [("cave", "cave-dressing")], [(cave, "cave")])

    # buildings and parts ---------------------------------------------------------
    shutil.copyfile(ARCH_ATLAS, pack_files("buildings") / ARCH_PATH)
    old_lines, old_records = build_existing_buildings()
    new_lines = []
    new_records = []
    for a, m, w, h in sprite_assets(spec.NEW_BUILDINGS):
        body, geom = asset_yaml(a, m, w, h, "buildings")
        new_lines += body
        new_records.append({"id": a.id, "name": a.name, "category": a.category, "purpose": a.purpose, "kind": a.kind, "placement": "floor", "size": [w, h],
                            "footprintCells": [-(-w // 32), -(-h // 32)], "rect": m["rect"], "source": "buildings", **geom, "door": door_record(a, w, h),
                            **({"note": a.note} if a.note else {})})
    entrances = {record["id"]: record["door"] for record in new_records + old_records if record.get("door")}
    header = pack_header("Scenery: building assemblies", [source_line("buildings", layout.project_path("buildings")), source_line("archive", ARCH_PATH)], entrances=entrances)
    write(pack_files("buildings") / "Bitmap/library/packs/scenery-buildings.tkrpack", "\n".join(header + new_lines + old_lines) + "\n")
    family["buildings"] = new_records + old_records

    part_lines, part_records = archive_parts()
    opening_lines, opening_records = [], []
    for a, m, w, h in sprite_assets(spec.OPENINGS):
        body, geom = asset_yaml(a, m, w, h, "parts")
        opening_lines += body
        opening_records.append({"id": a.id, "name": a.name, "category": a.category, "purpose": a.purpose, "kind": a.kind, "placement": a.placement, "size": [w, h],
                                "footprintCells": [-(-w // 32), -(-h // 32)], "rect": m["rect"], "source": "parts", **geom, "door": door_record(a, w, h)})
    entrances = {record["id"]: record["door"] for record in opening_records if record.get("door")}
    header = pack_header("Scenery: building parts", [source_line("parts", layout.project_path("building-parts")), source_line("archive", ARCH_PATH)], entrances=entrances)
    write(pack_files("buildings") / "Bitmap/library/packs/scenery-building-parts.tkrpack", "\n".join(header + opening_lines + part_lines) + "\n")
    family["buildingParts"] = opening_records + part_records

    # interiors -------------------------------------------------------------------
    family["furniture"] = build_asset_pack("interiors", "scenery-furniture.tkrpack", "Scenery: interior furnishings", [("furniture", "furniture")], [(spec.FURNITURE, "furniture")])

    # tilesets --------------------------------------------------------------------
    sets = {}
    for key, pack, title in (("outdoor", "terrain-outdoor", "Outdoor terrain"), ("cave", "terrain-cave", "Cave terrain"), ("interior", "interiors", "Interior floors and walls")):
        data = TERRAIN[key]
        set_id = f"terrain-{key}"
        path, tile_paths = write_tileset(set_id, pack, data, title, allocations[key])
        sets[key] = {"pack": pack, "tileset": path, "tiles": len(tile_paths), "atlas": data["file"],
                     "terrains": {k: {"material": v["a"], "situations": len(v["rules"])} for k, v in data["terrains"].items()}}
    family["tilesets"] = sets
    staged_slots = publication.stage_root / "slots.json"
    slot_allocation.save({**ledger, **allocations}, staged_slots)
    slots_bytes = staged_slots.read_bytes()
    # slots.json is an input ledger, not owned output. Compare the allocation structurally so a
    # formatting-only edit is preserved, and rewrite only when the ledger actually changed.
    if slots_initial is None:
        publication.stage_file(HERE / "slots.json", slots_bytes, label="slots.json")
    elif json.loads(slots_bytes) != json.loads(slots_initial):
        publication.stage_file(HERE / "slots.json", slots_bytes,
                               prior_sha256=hashlib.sha256(slots_initial).hexdigest(),
                               label="slots.json (input ledger)")
    # Publish the producer metadata transactionally with the atlases and documents it describes.
    for name, data in metadata_bytes.items():
        path = HERE / name
        prior = live_metadata[name]
        publication.stage_file(path, data, prior_sha256=sha(prior) if prior is not None else None, label=name)
    record["metadata"] = {name: sha(data) for name, data in metadata_bytes.items()}
    # Hash the staged final atlases, including the archive copies this builder writes itself.
    atlases = {}
    for pack in layout.PACKS:
        for relative in sorted(expected_atlases(pack)):
            staged = PACK_ROOT / pack / "files" / relative
            if staged.is_file():
                atlases[f"{pack}/files/{relative}"] = sha(staged.read_bytes())
    record["atlases"] = dict(sorted(atlases.items()))
    library_path = HERE / "library.json"
    library_bytes = (json.dumps(family, indent=1, sort_keys=True) + "\n").encode()
    library_prior = record["outputs"]["library.json"]["sha256"]
    record["outputs"]["library.json"]["sha256"] = hashlib.sha256(library_bytes).hexdigest()
    record_bytes = (json.dumps(record, indent=2) + "\n").encode()
    if PUBLISHED_OUTPUTS.read_bytes() != record_initial:
        raise PublishError(f"{PUBLISHED_OUTPUTS}: changed while the build was running; refusing to overwrite it")
    publication.stage_file(library_path, library_bytes,
                           prior_sha256=library_prior,
                           label="library.json")
    publication.stage_file(PUBLISHED_OUTPUTS, record_bytes,
                           prior_sha256=hashlib.sha256(record_initial).hexdigest(),
                           label="published-outputs.json")

    # notices and pack.json ----------------------------------------------------------
    notes = {
        "terrain-outdoor": "Seamless on a 32-pixel grid. Transition sets assume the painted material sits on the surrounding one; every variant of a material shares its edge pixels.",
        "terrain-cave": "Cave floor, rock wall and a cave-room transition on a 32-pixel grid; dressing sprites are bottom-centre anchored.",
        "nature-plants": "Sprites for 32-pixel scenery; trees are 3 to 5 cells tall, footprints are authored per piece.",
        "buildings": "Stamps on a 32-pixel grid (5 to 9 cells wide). Entrances are recorded per piece in the family manifest; the player's feet touch the entrance rectangle just below the wall footprint.",
        "interiors": "Floors and walls on a 32-pixel grid; furniture sized for 32x64 actors.",
    }
    srcs = {
        "terrain-outdoor": ["terrain-outdoor-source", "documents"],
        "terrain-cave": ["terrain-cave-generated", "ai-sheets", "documents"],
        "nature-plants": ["ai-sheets", "documents", "supplied-archive"],
        "buildings": ["ai-sheets", "archive-architecture", "documents"],
        "interiors": ["terrain-interior-generated", "ai-sheets", "documents"],
    }
    for pack in layout.PACKS:
        write_notice(pack, layout.PACKS[pack][0], srcs[pack])
        write_pack_json(pack, notes=notes[pack])
    summary = {k: (len(v) if isinstance(v, list) else v) for k, v in family.items() if k != "tilesets"}
    return summary, {k: v["tiles"] for k, v in sets.items()}


if __name__ == "__main__":
    try:
        main()
    except PublishError as problem:
        raise SystemExit(f"refused: {problem}") from None
