#!/usr/bin/env python3
"""Build the Epic 33.5 props, icons, effects and vehicles content packs.

Run from anywhere:  python3 media/basic-demo/workbench/props-icons-effects/build.py
Needs Pillow and, for the `.anm` clips, Node plus `pnpm exec tsc -b packages/core` (the same
prerequisite as the character clip writer). Output goes to `content/library/` and
`content/theme/`; previews go to `previews/` beside this script.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import PIL
from PIL import Image, ImageDraw

import effects as fx
import icons as ic
import props_large  # noqa: F401  (registers props)
import props_small  # noqa: F401
import propkit
import vehicles as vh
from pixelkit import Sprite, checker, hexcolor, zoom

ROOT = HERE.parents[3]
CONTENT = ROOT / "content"
VERSION = "1.0.0"
PACK_DIRS = {
    "props-world": CONTENT / "library" / "props-world",
    "item-icons": CONTENT / "library" / "item-icons",
    "combat-effects": CONTENT / "library" / "combat-effects",
    "vehicles": CONTENT / "library" / "vehicles",
    "demo-theme-props": CONTENT / "theme" / "demo-theme-props",
}
FAMILY_MANIFEST = CONTENT / "library" / "props-icons-effects.family.json"

ATLAS_COLUMNS = 16  # 16 cells of 32 px = 512 px wide atlases
WORLD_ATLAS = "Bitmap/library/props/world-props.png"
VEHICLE_ATLAS = "Bitmap/library/props/vehicles.png"
WORLD_PACK = "Bitmap/library/packs/props-world.tkrpack"
VEHICLE_PACK = "Bitmap/library/packs/vehicles.tkrpack"
THEME_PACK = "Bitmap/library/packs/demo-theme-props.tkrpack"

LICENCE_ID = "cc0-1.0"
LICENCE_STATEMENT = (
    "Dedicated to the public domain under CC0 1.0 Universal by the TK Reawakened project, to the extent the project "
    "holds rights in it. No third-party artwork, sample or model-generated image was used as input."
)
PILLOW_TERMS = (
    "Pillow is distributed under the MIT-CMU licence (https://github.com/python-pillow/Pillow/blob/main/LICENSE), "
    "which places no terms on images it writes."
)
SCRIPT_TOOL = (
    f"Python 3 with Pillow {PIL.__version__}; drawing scripts in media/basic-demo/workbench/props-icons-effects "
    "(written with AI assistance; the scripts contain all of the artwork)"
)
ANIM_TOOL = (
    "TK Reawakened animation writer (writeAnimation in packages/core, repository code licence) run by "
    "media/basic-demo/workbench/props-icons-effects/write-animations.mjs"
)

# ------------------------------------------------------------------ layout helpers


def layout(sizes: list[tuple[str, int, int]], columns: int = ATLAS_COLUMNS):
    """First-fit placement on a 32 px cell grid. Returns ((width, height), {id: (x, y)})."""
    used: set[tuple[int, int]] = set()
    placed: dict[str, tuple[int, int]] = {}
    rows = 0
    for key, w, h in sizes:
        cw, ch = w // 32, h // 32
        for index in range(100000):
            cy, cx = divmod(index, columns)
            if cx + cw > columns:
                continue
            cells = {(cx + dx, cy + dy) for dx in range(cw) for dy in range(ch)}
            if cells.isdisjoint(used):
                used |= cells
                placed[key] = (cx * 32, cy * 32)
                rows = max(rows, cy + ch)
                break
    return (columns * 32, rows * 32), placed


def png_bytes(image: Image.Image) -> bytes:
    import io

    buffer = io.BytesIO()
    image.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


class PackWriter:
    def __init__(self, pack_id: str):
        self.pack_id = pack_id
        self.root = PACK_DIRS[pack_id] / "files"
        self.files: dict[str, tuple[bytes, str, str]] = {}  # path -> (bytes, purpose, source)

    def add(self, path: str, data: bytes, purpose: str, source: str) -> None:
        assert path not in self.files, path
        self.files[path] = (data, purpose, source)

    def clean(self) -> None:
        if PACK_DIRS[self.pack_id].exists():
            shutil.rmtree(PACK_DIRS[self.pack_id])

    def write_files(self) -> None:
        for path, (data, _, _) in self.files.items():
            destination = self.root / path
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(data)

    def file_records(self):
        return [
            {"path": path, "bytes": len(data), "sha256": sha256(data), "purpose": purpose, "source": source}
            for path, (data, purpose, source) in sorted(self.files.items())
        ]


# ------------------------------------------------------------------ tkrpack text


def quoted(text: str) -> str:
    return json.dumps(text, ensure_ascii=False)


def footprint(foot, anchor_y_offset=0):
    half, depth = foot
    return [[-half, -depth], [half, -depth], [half, 0], [-half, 0]]


def under_region(sprite: Sprite, anchor, foot):
    bbox = sprite.image.getchannel("A").getbbox()
    left, top, right, _ = bbox
    ax, _ = anchor
    depth = foot[1] if foot else 0
    return [[left - ax, top - anchor[1]], [right - ax, top - anchor[1]], [right - ax, -depth - 1], [left - ax, -depth - 1]]


def tkrpack_text(name: str, sources: list[tuple[str, str]], assets: list[dict]) -> str:
    lines = [
        "contract: asset-pack",
        "version: 1.0.0-pre.1",
        f"name: {quoted(name)}",
        "projection: 2d",
        "grid: {tileWidth: 32, tileHeight: 32}",
        "sources:",
    ]
    for source_id, file in sources:
        lines.append(f"  - {{id: {source_id}, file: {file}, transparent: {{mode: alpha}}}}")
    lines.append("assets:")
    for a in assets:
        lines += [
            f"  - id: {a['id']}",
            f"    name: {quoted(a['name'])}",
            f"    category: {quoted(a['category'])}",
            f"    kind: {a.get('kind', 'prop')}",
            f"    anchor: {{x: {a['anchor'][0]}, y: {a['anchor'][1]}, snap: bottom-center}}",
            f"    visuals: [{{source: {a['source']}, rect: {json.dumps(a['rect'])}}}]",
        ]
        if a.get("solid"):
            lines += [
                "    solid:",
                f"      - label: {quoted(a['solid_label'])}",
                "        closed: true",
                f"        points: {json.dumps(a['solid'])}",
            ]
        if a.get("under"):
            lines += [
                "    under:",
                f"      - label: {quoted(a['under_label'])}",
                "        closed: true",
                f"        points: {json.dumps(a['under'])}",
                "        attributes: 4",
            ]
    return "\n".join(lines) + "\n"


# ------------------------------------------------------------------ asset builders


def align_baseline(sprite: Sprite) -> None:
    """Shift the artwork vertically so its last opaque row is the anchor row (height - 2) in every view."""
    bbox = sprite.image.getchannel("A").getbbox()
    shift = (sprite.height - 1) - bbox[3]
    if shift:
        moved = Image.new("RGBA", sprite.image.size)
        moved.alpha_composite(sprite.image, (0, shift))
        sprite.image = moved


def build_world_props():
    specs = sorted(propkit.REGISTRY, key=lambda p: (p.category, p.id))
    sprites = {}
    for spec in specs:
        s = Sprite(*spec.size)
        spec.draw(s)
        align_baseline(s)
        sprites[spec.id] = s
    size, placed = layout([(p.id, p.size[0], p.size[1]) for p in specs])
    atlas = Image.new("RGBA", size)
    assets = []
    records = []
    for spec in specs:
        x, y = placed[spec.id]
        s = sprites[spec.id]
        atlas.alpha_composite(s.image, (x, y))
        w, h = spec.size
        anchor = (w // 2, h - 2)
        record = {
            "id": spec.id,
            "name": spec.name,
            "category": spec.category,
            "purpose": spec.purpose,
            "kind": "prop",
            "rect": [x, y, w, h],
            "anchor": list(anchor),
            "cells": [w // 32, h // 32],
            "variantOf": spec.variant_of,
            "variantNote": spec.variant_note or None,
            "tags": list(spec.tags),
            "collision": bool(spec.foot),
            "walkBehind": bool(spec.under),
        }
        entry = {
            "id": spec.id, "name": spec.name, "category": spec.category, "kind": "prop",
            "source": "props-world", "rect": [x, y, w, h], "anchor": anchor,
            "solid_label": "Footprint", "under_label": "Walk-behind",
        }
        if spec.foot:
            entry["solid"] = footprint(spec.foot)
        if spec.under:
            entry["under"] = under_region(s, anchor, spec.foot)
        assets.append(entry)
        records.append(record)
    return specs, atlas, assets, records, sprites


def build_vehicles():
    sprites = {}
    items = []
    for d in vh.DESIGNS:
        for vid, vname, colour in [(d.id, d.name, d.base), *d.variants]:
            for facing in vh.FACINGS:
                key = f"{vid}-{facing}"
                sprites[key] = vh.render(d, colour, facing)
                align_baseline(sprites[key])
                items.append((key, d, vid, vname, colour, facing))
    size, placed = layout([(k, d.size[0], d.size[1]) for k, d, *_ in items])
    atlas = Image.new("RGBA", size)
    assets, records = [], []
    for key, d, vid, vname, colour, facing in items:
        x, y = placed[key]
        atlas.alpha_composite(sprites[key].image, (x, y))
        w, h = d.size
        anchor = (w // 2, h - 2)
        foot = d.foot if facing in ("south", "north") else d.side_foot
        assets.append({
            "id": key, "name": f"{vname} {facing}", "category": d.name, "kind": "prop",
            "source": "vehicles", "rect": [x, y, w, h], "anchor": anchor,
            "solid_label": "Vehicle footprint", "solid": footprint(foot),
        })
        records.append({
            "id": key, "design": d.id, "variant": vid, "name": f"{vname} {facing}", "facing": facing,
            "colour": colour, "rect": [x, y, w, h], "anchor": list(anchor), "cells": [w // 32, h // 32],
            "variantOf": None if vid == d.id else d.id, "purpose": d.purpose,
        })
    return atlas, assets, records, sprites


# ------------------------------------------------------------------ pack documents


def licences():
    return [{"id": LICENCE_ID, "spdx": "CC0-1.0", "statement": LICENCE_STATEMENT}]


def pack_json(pack_id, title, summary, kind, depends, compat, sources, writer: PackWriter):
    return {
        "schema": "tkr.content-pack",
        "schemaVersion": 1,
        "id": pack_id,
        "version": VERSION,
        "kind": kind,
        "title": title,
        "summary": summary,
        "dependsOn": depends,
        "compatibility": compat,
        "licences": licences(),
        "sources": sources,
        "files": writer.file_records(),
    }


def notice(pack: dict) -> str:
    lines = [f"# {pack['title']} ({pack['id']} {pack['version']})", "", pack["summary"], "", "## Licence", ""]
    for lic in pack["licences"]:
        lines.append(f"- **{lic['spdx']}** — {lic['statement']}")
    lines += ["", "## How it was made", ""]
    for src in pack["sources"]:
        tool = src["tool"] or "none"
        lines.append(f"- **{src['id']}** ({src['method']}; tool: {tool}) — {src['modifications']}")
        if src["terms"]:
            lines.append(f"  - Tool terms: {src['terms']}")
        lines.append(f"  - Inputs: {', '.join(src['inputs']) if src['inputs'] else 'none'}")
    lines += ["", "## Scale", "", f"Made for {pack['compatibility']['notes']}", ""]
    return "\n".join(lines)


def source_script(source_id="drawing-script", what=""):
    return {
        "id": source_id, "method": "procedural", "tool": SCRIPT_TOOL, "terms": PILLOW_TERMS, "inputs": [],
        "modifications": what, "licence": LICENCE_ID,
    }


def source_notice():
    return {
        "id": "notice", "method": "manual", "tool": None, "terms": None, "inputs": [],
        "modifications": "Written by hand for this pack from the pack's own metadata.", "licence": LICENCE_ID,
    }


def finalize_pack(writer: PackWriter, pack: dict):
    """Add the notice, then write files + pack.json (the notice's own hash is recorded last)."""
    body = notice(pack).encode()
    writer.add(f"Notices/{pack['id']}.md", body, "Licence and provenance notice that travels with the copied files.", "notice")
    pack["files"] = writer.file_records()
    writer.write_files()
    (PACK_DIRS[writer.pack_id] / "pack.json").write_text(json.dumps(pack, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


# ------------------------------------------------------------------ main


def previews(world_sprites, specs, icon_sprites, effect_frames, vehicle_sprites):
    out = HERE / "previews"
    out.mkdir(exist_ok=True)
    # World props at 2x on grass-coloured and neutral backgrounds.
    cols = 7
    cell_w, label_h = 144 + 16, 18
    rows = [specs[i:i + cols] for i in range(0, len(specs), cols)]
    heights = [max(p.size[1] for p in r) * 2 + label_h + 8 for r in rows]
    sheet = Image.new("RGBA", (cols * cell_w, sum(heights)), "#5a6b52")
    d = ImageDraw.Draw(sheet)
    y = 0
    for r, h in zip(rows, heights):
        for i, p in enumerate(r):
            x = i * cell_w + 8
            sheet.alpha_composite(zoom(world_sprites[p.id].image, 2), (x, y + h - label_h - 4 - p.size[1] * 2))
            d.text((x, y + h - label_h), p.id, fill="white")
        y += h
    sheet.convert("RGB").save(out / "world-props-2x.png", optimize=True)
    # Icons at game size (1x) and 3x.
    ids = list(icon_sprites)
    cols = 11
    rowsn = (len(ids) + cols - 1) // cols
    for zf, name in ((1, "icons-1x.png"), (3, "icons-3x.png")):
        cell = 32 * zf + 8
        sheet = Image.new("RGBA", (cols * cell, rowsn * cell), "#3b4254")
        for i, key in enumerate(ids):
            sheet.alpha_composite(zoom(icon_sprites[key].image, zf), ((i % cols) * cell + 4, (i // cols) * cell + 4))
        sheet.convert("RGB").save(out / name, optimize=True)
    # Effects on dark and light at 2x.
    mx = max(len(f) for f in effect_frames.values())
    rowh = 64 * 2
    dark = Image.new("RGBA", (mx * rowh, len(effect_frames) * rowh), "#10141c")
    light = Image.new("RGBA", (mx * rowh, len(effect_frames) * rowh), "#e9e6d6")
    for r, (key, frames) in enumerate(effect_frames.items()):
        for i, frame in enumerate(frames):
            z = zoom(frame.image, 2)
            dark.alpha_composite(z, (i * rowh, r * rowh))
            light.alpha_composite(z, (i * rowh, r * rowh))
    both = Image.new("RGB", (dark.width * 2 + 8, dark.height), "#808080")
    both.paste(dark.convert("RGB"), (0, 0))
    both.paste(light.convert("RGB"), (dark.width + 8, 0))
    both.save(out / "effects-light-dark-2x.png", optimize=True)
    # Vehicles.
    w = 128 * 4 * 1
    sheet = Image.new("RGBA", (w + 16, sum(d_.size[1] + 12 for d_ in vh.DESIGNS)), "#5a6b52")
    y = 0
    for d_ in vh.DESIGNS:
        for i, facing in enumerate(vh.FACINGS):
            sheet.alpha_composite(vehicle_sprites[f"{d_.id}-{facing}"].image, (8 + i * 128, y))
        y += d_.size[1] + 12
    sheet.convert("RGB").save(out / "vehicles-1x.png", optimize=True)


def main():
    # -------- world props
    specs, atlas, world_assets, world_records, world_sprites = build_world_props()
    writer = PackWriter("props-world")
    writer.clean()
    writer.add(WORLD_ATLAS, png_bytes(atlas), f"Atlas of {len(specs)} world props on a 32 px cell grid.", "drawing-script")
    pack_text = tkrpack_text("Starter World Props", [("props-world", WORLD_ATLAS)], world_assets)
    writer.add(WORLD_PACK, pack_text.encode(), "Scene asset pack: anchors, footprints and walk-behind regions for every prop.", "drawing-script")
    world_pack = pack_json(
        "props-world", "Starter World Props",
        f"{len(specs) - sum(1 for p in specs if p.variant_of)} distinct world props ({len(specs)} placeable states) with collision footprints and walk-behind regions.",
        "library", [],
        {"tileSize": 32, "actorCell": "32x64", "view": "640x480",
         "notes": "32-pixel cells and 32x64 actors at a 640x480 view; 1x1, 1x2, 2x1 and 2x2 cell props with bottom-centre anchors. Do not mix with other scales without resizing."},
        [source_script("drawing-script", "Every prop is drawn pixel by pixel from shape primitives, outlined, packed on a 32 px grid, and given an anchor, footprint and walk-behind region."),
         source_notice()],
        writer)
    finalize_pack(writer, world_pack)

    # -------- vehicles
    v_atlas, v_assets, v_records, v_sprites = build_vehicles()
    writer = PackWriter("vehicles")
    writer.clean()
    writer.add(VEHICLE_ATLAS, png_bytes(v_atlas), "Atlas of five vehicle designs, their colour variants and four parked views each.", "drawing-script")
    writer.add(VEHICLE_PACK, tkrpack_text("Starter Vehicles", [("vehicles", VEHICLE_ATLAS)], v_assets).encode(),
               "Scene asset pack: one prop per vehicle view with anchor and ground footprint.", "drawing-script")
    veh_pack = pack_json(
        "vehicles", "Starter Vehicles",
        f"Five vehicle designs (hatchback, SUV, shuttle, moped, bicycle) with {sum(len(d.variants) for d in vh.DESIGNS)} colour variants and four views each.",
        "library", [],
        {"tileSize": 32, "actorCell": "32x64", "view": "640x480",
         "notes": "Parked vehicles on a 32-pixel grid: 3x3 cells for the cars, 4x3 for the shuttle and 3x2 for the moped and bicycle, bottom-centre anchors."},
        [source_script("drawing-script", "Five original vehicle designs drawn procedurally in south, north, west and east views; the east view mirrors the west. Colour variants re-draw the same design with another body colour."),
         source_notice()],
        writer)
    finalize_pack(writer, veh_pack)

    # -------- icons
    icon_sprites = {}
    writer = PackWriter("item-icons")
    writer.clean()
    icon_records = []
    for spec in ic.ICONS:
        s = Sprite(32, 32, pad=4)
        spec.draw(s)
        centred = Sprite(32, 32)
        centred.image = s.centered(32, 32)
        s = centred
        icon_sprites[spec.id] = s
        path = f"Bitmap/library/icons/{spec.id}.png"
        writer.add(path, png_bytes(s.image), f"{spec.name} icon (32x32). {spec.purpose}", "drawing-script")
        icon_records.append({"id": spec.id, "name": spec.name, "group": spec.group, "purpose": spec.purpose,
                             "file": path, "size": [32, 32], "tags": list(spec.tags)})
    icon_pack = pack_json(
        "item-icons", "Starter Item and Action Icons",
        f"{len(ic.ICONS)} distinct 32x32 item, equipment, action and menu icons, one PNG each.",
        "library", [],
        {"tileSize": 32, "actorCell": None, "view": "640x480",
         "notes": "32x32 icons drawn for display at 32 pixels in a 640x480 view; they also read at 2x. Keep a 1-pixel dark outline when scaling by whole numbers only."},
        [source_script("drawing-script", "Each icon is drawn pixel by pixel on a 32x32 canvas with a derived one-pixel outline, then saved as its own PNG."),
         source_notice()],
        writer)
    finalize_pack(writer, icon_pack)

    # -------- effects: frames first, then .anm through the project writer
    effect_frames = {}
    writer = PackWriter("combat-effects")
    writer.clean()
    clips = []
    effect_records = []
    for spec in fx.EFFECTS:
        frames = [spec.render(i, spec.frames) for i in range(spec.frames)]
        effect_frames[spec.id] = frames
        names = []
        for i, frame in enumerate(frames, start=1):
            path = f"Bitmap/library/effects/{spec.id}-{i:02d}.png"
            writer.add(path, png_bytes(frame.image), f"{spec.name} frame {i} of {spec.frames} (64x64).", "drawing-script")
            names.append(f"library/effects/{spec.id}-{i:02d}.png")
        clips.append({"file": f"library/effects/{spec.id}.anm", "delay": fx.FRAME_SECONDS, "frames": names})
        effect_records.append({"id": spec.id, "name": spec.name, "purpose": spec.purpose, "frames": spec.frames,
                               "size": [fx.SIZE, fx.SIZE], "anchor": list(spec.anchor), "placement": spec.placement,
                               "frameSeconds": fx.FRAME_SECONDS, "animation": f"Misc/library/effects/{spec.id}.anm",
                               "frameFiles": [f"Bitmap/{n}" for n in names], "tags": list(spec.tags)})
    clip_spec = {"canvas": [fx.SIZE, fx.SIZE], "clips": clips}
    (HERE / "clips.json").write_text(json.dumps(clip_spec, indent=2) + "\n", encoding="utf-8")
    scratch = HERE / ".anm-scratch"
    subprocess.run(["node", str(HERE / "write-animations.mjs"), str(scratch)], cwd=ROOT, check=True)
    for clip in clips:
        anm = (scratch / "Misc" / clip["file"]).read_bytes()
        writer.add(f"Misc/{clip['file']}", anm, f"Animation clip for {Path(clip['file']).stem} ({len(clip['frames'])} frames, {fx.FRAME_SECONDS} s each).", "anm-writer")
    shutil.rmtree(scratch)
    fx_pack = pack_json(
        "combat-effects", "Starter Combat and Interaction Effects",
        f"{len(fx.EFFECTS)} animated effects (attack, impact, lightning, heal, support, guard, special, pickup, escape, status) as frames and .anm clips.",
        "library", [],
        {"tileSize": 32, "actorCell": "32x64", "view": "640x480",
         "notes": "64x64 frames (2x2 cells) played at 0.07 s per frame over a 32x64 actor; fully opaque pixels with a dark outline so they read on light and dark scenes."},
        [source_script("drawing-script", "Each frame is drawn pixel by pixel from shape primitives with an explicit outline colour; there is no partial transparency."),
         {"id": "anm-writer", "method": "procedural", "tool": ANIM_TOOL, "terms": "Repository code licence (MIT); the writer places no terms on the clips it writes.",
          "inputs": ["the frame PNGs in this pack"], "modifications": "Frames sequenced into RPGTLKIT ANIM clips with a magenta colour key as the character clips use.", "licence": LICENCE_ID},
         source_notice()],
        writer)
    finalize_pack(writer, fx_pack)

    # -------- demo theme selection (kind theme)
    theme_props = [a for a, r in zip(world_assets, world_records) if "theme" in r["tags"]]
    theme_vehicles = [a for a, r in zip(v_assets, v_records) if r["design"] in {d.id for d in vh.DESIGNS if "theme" in d.tags}
                      and r["variant"] == r["design"]]
    theme_assets = []
    for a in theme_props:
        theme_assets.append({**a, "source": "props-world"})
    for a in theme_vehicles:
        theme_assets.append({**a, "source": "vehicles"})
    theme_icons = [i["id"] for i in icon_records if "theme" in i["tags"]]
    theme_effects = ["slash", "impact-spark", "lightning-strike", "heal-burst", "support-aura", "pickup-glint"]
    writer = PackWriter("demo-theme-props")
    writer.clean()
    theme_pack_text = tkrpack_text("BASIC DEMO Theme Props",
                                   [("props-world", WORLD_ATLAS), ("vehicles", VEHICLE_ATLAS)], theme_assets)
    writer.add(THEME_PACK, theme_pack_text.encode(), "Curated scene asset pack: the BASIC DEMO's props and vehicles, drawn from the library atlases.", "selection")
    selection = {
        "props": [a["id"] for a in theme_props], "vehicles": [a["id"] for a in theme_vehicles],
        "icons": theme_icons, "effects": theme_effects,
    }
    theme_pack = pack_json(
        "demo-theme-props", "BASIC DEMO Theme: Props, Icons and Effects",
        "The BASIC DEMO's curated selection from the props, vehicles, icon and effect libraries; it adds no new artwork.",
        "theme",
        [{"id": "props-world", "version": VERSION}, {"id": "vehicles", "version": VERSION},
         {"id": "item-icons", "version": VERSION}, {"id": "combat-effects", "version": VERSION}],
        {"tileSize": 32, "actorCell": "32x64", "view": "640x480",
         "notes": "The same 32-pixel scale as the library packs it selects from. Icons and effects chosen: " + ", ".join(theme_icons + theme_effects) + "."},
        [{"id": "selection", "method": "manual", "tool": None, "terms": None,
          "inputs": ["props-world, vehicles, item-icons and combat-effects packs"],
          "modifications": "A hand-curated list of existing library assets; no image data is copied or changed.", "licence": LICENCE_ID},
         source_notice()],
        writer)
    finalize_pack(writer, theme_pack)

    # -------- family manifest (asset-level enumeration)
    family = {
        "schema": "tkr.content-family",
        "schemaVersion": 1,
        "family": "props-icons-effects",
        "story": "33.5",
        "issue": 4383,
        "release": VERSION,
        "note": "Per-family manifest for the reusable props, vehicles, icons and effects. It enumerates every released asset; the packs' pack.json files carry sizes, hashes and licence records for the files.",
        "packs": [
            {"id": "props-world", "kind": "library", "version": VERSION, "dependsOn": []},
            {"id": "vehicles", "kind": "library", "version": VERSION, "dependsOn": []},
            {"id": "item-icons", "kind": "library", "version": VERSION, "dependsOn": []},
            {"id": "combat-effects", "kind": "library", "version": VERSION, "dependsOn": []},
            {"id": "demo-theme-props", "kind": "theme", "version": VERSION,
             "dependsOn": ["props-world", "vehicles", "item-icons", "combat-effects"]},
        ],
        "inventory": {
            "worldProps": {"distinctDesigns": len([r for r in world_records if not r["variantOf"]]), "placeableAssets": len(world_records), "required": 40},
            "vehicles": {"distinctDesigns": len(vh.DESIGNS), "colourVariants": sum(len(d.variants) for d in vh.DESIGNS),
                         "viewsPerVehicle": 4, "required": 5},
            "icons": {"distinct": len(icon_records), "required": 24},
            "effects": {"distinct": len(effect_records), "required": 8},
        },
        "worldProps": world_records,
        "vehicles": [
            {"design": d.id, "name": d.name, "purpose": d.purpose, "views": list(vh.FACINGS),
             "baseColour": d.base,
             "variants": [{"id": vid, "name": vname, "colour": colour} for vid, vname, colour in d.variants],
             "frames": [r["id"] for r in v_records if r["design"] == d.id]}
            for d in vh.DESIGNS
        ],
        "vehicleFrames": v_records,
        "icons": icon_records,
        "effects": effect_records,
        "themeSelection": selection,
        "archivedPreserved": {
            "note": "Archived by PR #4126 and left untouched in media/basic-demo. Not released: their source sheets have no recorded generating tool or terms, so they cannot be dedicated under CC0 by this project. The released vehicles above are original redraws of the same five designs and variant colours.",
            "files": [
                "media/basic-demo/Bitmap/epic-33-vehicles-atlas.png", "media/basic-demo/packs/epic-33-vehicles.tkrpack",
                "media/basic-demo/workbench/vehicles/atlas.json", "media/basic-demo/workbench/vehicles/sampling.json",
                "media/basic-demo/reference/cars-and-suv.png", "media/basic-demo/reference/shuttle-moped-bike.png",
                "media/basic-demo/Bitmap/epic-33-street-props-atlas.png", "media/basic-demo/packs/epic-33-street-props.tkrpack",
                "media/basic-demo/Bitmap/epic-33-lighting-atlas.png", "media/basic-demo/packs/epic-33-lighting.tkrpack",
            ],
            "designs": ["mums-hatchback (teal) + plum, terracotta", "touring-suv (teal) + forest, navy",
                        "school-shuttle (yellow) + blue", "red-moped + mint", "rune-bicycle (green) + plum"],
            "releaseStatus": "provenance-incomplete",
        },
    }
    FAMILY_MANIFEST.write_text(json.dumps(family, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    previews(world_sprites, specs, icon_sprites, effect_frames, v_sprites)
    print("world props:", len(specs), "distinct", family["inventory"]["worldProps"]["distinctDesigns"])
    print("vehicles:", len(v_records), "frames;", "icons:", len(icon_records), "effects:", len(effect_records))
    print("wrote", FAMILY_MANIFEST.relative_to(ROOT))


if __name__ == "__main__":
    main()
