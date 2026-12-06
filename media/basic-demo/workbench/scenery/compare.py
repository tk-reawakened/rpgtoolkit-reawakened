"""Build proof/style-comparison.png: the supplied artwork beside everything new, at game scale.

Run from this folder after the build scripts:

    python compare.py

The left half is the supplied archive (the source of truth for the look); the right half is
what this release adds. Both are shown at the shipped 32-pixel cell size, one-to-one.
"""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
MEDIA = HERE.parents[1]
OUT = HERE / "proof" / "style-comparison.png"
SPRITES = json.loads((HERE / "sprites.json").read_text())["sprites"]
CELL = 32
PAD = 12
LABEL = 14


def crop_from(atlas: Path, rect) -> Image.Image:
    image = Image.open(atlas).convert("RGBA")
    return image.crop((rect[0], rect[1], rect[0] + rect[2], rect[1] + rect[3]))


def tile_set(name: str) -> Image.Image:
    tile = Image.open(HERE / "materials" / f"{name}.png").convert("RGBA")
    out = Image.new("RGBA", (CELL * 3, CELL * 3))
    for y in range(3):
        for x in range(3):
            out.paste(tile, (x * CELL, y * CELL))
    return out


def sprite(name: str) -> Image.Image:
    meta = SPRITES[name]
    rel = Path(meta["atlas"])
    candidates = sorted((HERE.parents[3] / "content" / "library").glob(f"*/files/{rel.as_posix()}"))
    if not candidates:
        raise SystemExit(f"atlas not found for {name}: {rel}")
    return crop_from(candidates[0], meta["rect"])


def strip(items, title, width):
    """Lay a strip out with wrapping, so no item is ever cropped at the plate edge."""
    positions, x, row, row_height = [], PAD, 0, 0
    for label, image in items:
        cell_width = max(image.width, len(label) * 6)
        if x + cell_width > width - PAD:
            x, row, row_height = PAD, row + 1, 0
        positions.append((label, image, x, row))
        row_height = max(row_height, image.height)
        x += cell_width + PAD
    height = (row + 1) * (max(row_height, CELL * 3) + LABEL + PAD)
    out = Image.new("RGBA", (width, height), (28, 32, 44, 255))
    draw = ImageDraw.Draw(out)
    draw.text((PAD, 2), title, fill=(255, 220, 120, 255))
    tops, current = [], LABEL
    row_items = {}
    for _label, image, _x, item_row in positions:
        row_items.setdefault(item_row, []).append(image.height)
    for item_row in sorted(row_items):
        tops.append(current)
        current += max(max(row_items[item_row]), CELL * 3) + LABEL + PAD
    for label, image, x, item_row in positions:
        out.alpha_composite(image, (x, tops[item_row]))
        draw.text((x, tops[item_row] + max(image.height, CELL * 3) + 1), label, fill=(220, 220, 220, 255))
    return out


def terrain_tile(tile_id: str) -> Image.Image:
    terrain = json.loads((HERE / "terrain.json").read_text())["outdoor"]
    atlas_path = HERE.parents[3] / "content" / "library" / "terrain-outdoor" / "files" / terrain["file"]
    record = next(tile for tile in terrain["tiles"] if tile["id"] == tile_id)
    return crop_from(atlas_path, record["rect"])


def source_scene_pair() -> None:
    scenes = [("woodland route (compiled 1x, no overlays)", HERE / "proof" / "woodland-route-clean.png"),
              ("village green (compiled 1x, no overlays)", HERE / "proof" / "village-green-clean.png")]
    images = [(label, Image.open(path).convert("RGB")) for label, path in scenes]
    pad, label_h = 12, 20
    width = sum(image.width for _, image in images) + pad * 3
    height = max(image.height for _, image in images) + label_h + pad * 2
    pair = Image.new("RGB", (width, height), (28, 32, 44))
    draw = ImageDraw.Draw(pair)
    x = pad
    for label, image in images:
        draw.text((x, pad), label, fill=(255, 220, 120))
        pair.paste(image, (x, pad + label_h))
        x += image.width + pad
    pair.save(HERE / "proof" / "scene-fidelity-comparison.png")


def exact_vs_reduced() -> None:
    """Clean 1x compiled crops of the same boards: the reduced 47-state recipes beside the exact ones."""
    proof = HERE / "proof"
    crops = [("pond", "woodland-route", (730, 440, 1100, 680)), ("dirt path corner", "woodland-route", (140, 120, 520, 360)),
             ("paving square and road", "village-green", (90, 90, 450, 450)), ("cave room", "cave-room", (0, 0, 640, 448))]
    pad, label_h = 12, 20
    rows = []
    for label, board, box in crops:
        pair = []
        for column, name in (("reduced 47-state", f"{board}-reduced-clean.png"), ("exact blob-8-exact", f"{board}-clean.png")):
            path = proof / name
            if not path.exists():
                raise SystemExit(f"{path} is missing: run verify-scenery.mjs (and SCENERY_REDUCED=1 verify-scenery.mjs) first")
            image = Image.open(path).convert("RGB")
            pair.append((f"{label}: {column} (compiled .tst, 1x)", image.crop(box)))
        rows.append(pair)
    width = max(sum(image.width for _, image in pair) + pad * 3 for pair in rows)
    height = sum(max(image.height for _, image in pair) + label_h + pad for pair in rows) + pad
    sheet = Image.new("RGB", (width, height), (28, 32, 44))
    draw = ImageDraw.Draw(sheet)
    y = pad
    for pair in rows:
        x = pad
        for label, image in pair:
            draw.text((x, y), label, fill=(255, 220, 120))
            sheet.paste(image, (x, y + label_h))
            x += image.width + pad
        y += max(image.height for _, image in pair) + label_h + pad
    sheet.save(proof / "exact-vs-reduced.png")


def edge_pair(label: str, source_id: str, transition_id: str, transform=None):
    source = terrain_tile(source_id)
    if transform is not None:
        source = source.transpose(transform)
    source = source.resize((CELL * 3, CELL * 3), Image.Resampling.NEAREST)
    composed = terrain_tile(transition_id).resize((CELL * 3, CELL * 3), Image.Resampling.NEAREST)
    return [(f"{label}: supplied source", source), (f"{label}: composed transition", composed)]
def edge_turn(label: str, sources, transition_id: str):
    items = []
    for source_id, transform in sources:
        source = terrain_tile(source_id)
        if transform is not None:
            source = source.transpose(transform)
        items.append((f"{label}: supplied {source_id}",
                      source.resize((CELL * 3, CELL * 3), Image.Resampling.NEAREST)))
    composed = terrain_tile(transition_id).resize((CELL * 3, CELL * 3), Image.Resampling.NEAREST)
    items.append((f"{label}: composed turn", composed))
    return items




wood_variants = [("new wood floor variant 1", tile_set("wood-floor")),
                 ("new wood floor variant 2", tile_set("wood-floor-2")),
                 ("new wood floor variant 3", tile_set("wood-floor-3"))]
edge_comparison = [
    *edge_pair("shoreline west", "supplied-bank-west",
               "water-on-grass-n1e1s1w0-ne0-se0"),
    *edge_pair("shoreline north", "supplied-bank-north",
               "water-on-grass-n0e1s1w1-se0-sw0"),
    *edge_pair("shoreline bend NW", "supplied-bank-bend", "water-on-grass-n0e1s1w0-se0"),
    *edge_pair("shoreline bend NE", "supplied-bank-bend", "water-on-grass-n0e0s1w1-sw0",
               Image.Transpose.ROTATE_270),
    *edge_pair("shoreline bend SE", "supplied-bank-bend", "water-on-grass-n1e0s0w1-nw0",
               Image.Transpose.ROTATE_180),
    *edge_pair("shoreline bend SW", "supplied-bank-bend", "water-on-grass-n1e1s0w0-ne0",
               Image.Transpose.ROTATE_90),
    *edge_pair("shoreline concave NE", "supplied-bank-bend",
               "water-on-grass-n1e1s1w1-ne0-se1-sw1-nw1",
               Image.Transpose.ROTATE_270),
    *edge_pair("brick curb west", "supplied-brick-north-curb",
               "road-on-paving-n1e1s1w0-ne0-se0", Image.Transpose.ROTATE_90),
    *edge_pair("brick curb south", "supplied-brick-south-curb",
               "road-on-paving-n1e1s0w1-ne0-nw0"),
    *edge_turn("brick curb NE turn", [
        ("supplied-brick-north-curb", None),
        ("supplied-brick-north-curb", Image.Transpose.ROTATE_270),
    ], "road-on-paving-n0e0s1w1-sw0"),
    *edge_pair("sidewalk curb west", "supplied-sidewalk-grass-curb",
               "paving-on-grass-n1e1s1w0-ne0-se0", Image.Transpose.ROTATE_90),
    *edge_turn("sidewalk curb NE turn", [
        ("supplied-sidewalk-grass-curb", None),
        ("supplied-sidewalk-grass-curb", Image.Transpose.ROTATE_270),
    ], "paving-on-grass-n0e0s1w1-sw0"),
]


supplied = [
    ("supplied grass", tile_set("grass")),
    ("supplied dirt", tile_set("dirt")),
    ("supplied water", tile_set("water-fill")),
    ("supplied paving", tile_set("brick-road")),
    ("supplied stone", tile_set("stone")),
    ("supplied cafe", crop_from(MEDIA / "Bitmap/epic-33-architecture-atlas.png", [256, 0, 160, 160])),
    ("supplied house", crop_from(MEDIA / "Bitmap/epic-33-architecture-atlas.png", [0, 160, 288, 192])),
    ("supplied wall", crop_from(MEDIA / "Bitmap/epic-33-architecture-atlas.png", [384, 416, 96, 96])),
]
added_terrain = [
    ("new sand", tile_set("sand")),
    *wood_variants,
    ("new tile floor", tile_set("tile-floor")),
    ("new cave floor", tile_set("cave-floor")),
    ("new cave wall", tile_set("cave-wall")),
]
added_art = [
    ("new cottage", sprite("timber-cottage")),
    ("new inn", sprite("stone-inn")),
    ("new clubhouse", sprite("clubhouse")),
    ("new cave mouth", sprite("cave-entrance")),
    ("new shelter", sprite("woodland-shelter")),
]
added_nature = [
    ("new pine", sprite("pine")),
    ("new birch", sprite("birch")),
    ("new autumn oak", sprite("autumn-oak")),
    ("new dead tree", sprite("dead-tree")),
    ("new boulder", sprite("boulder")),
]
added_furniture = [
    ("new fireplace", sprite("fireplace-stone")),
    ("new bookshelf", sprite("bookshelf-tall")),
    ("new bar", sprite("bar-counter-taps")),
    ("new bed", sprite("bed-single-quilt")),
    ("new fridge", sprite("fridge-green")),
]
width = 1240
strips = [
    strip(supplied, "SUPPLIED ARCHIVE ARTWORK (the source of truth for this style)", width),
    strip(added_terrain, "ADDED: surfaces with no supplied design (generated, reference-guided)", width),
    strip(added_art, "ADDED: new building assemblies, same scale and palette", width),
    strip(added_nature, "ADDED: trees and rocks", width),
    strip(edge_comparison, "SUPPLIED SHORE / CURB ART COMPOSED INTO GENERATED TRANSITIONS", width),
    strip(added_furniture, "ADDED: interior furnishings", width),
]
height = sum(image.height for image in strips)
plate = Image.new("RGBA", (width, height), (28, 32, 44, 255))
y = 0
for image in strips:
    plate.alpha_composite(image, (0, y))
    y += image.height
plate.convert("RGB").save(OUT)
print(OUT, plate.size)
source_scene_pair()
exact_vs_reduced()
