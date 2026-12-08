#!/usr/bin/env python3
"""Pixel-level and inventory checks for the props, icons, effects and vehicles packs.

Reads the finished files under `content/` (never the drawing code) and the family manifest.
Exit status is non-zero when any check fails.  Run:  python3 .../check.py [--json]
"""
from __future__ import annotations

import hashlib
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
CONTENT = ROOT / "content"
FAMILY = json.loads((CONTENT / "library" / "props-icons-effects.family.json").read_text())

failures: list[str] = []
facts: dict[str, object] = {}


def fail(message: str) -> None:
    failures.append(message)


def packs():
    for path in sorted(CONTENT.glob("*/*/pack.json")):
        yield path.parent, json.loads(path.read_text())


def luminance(rgb):
    def channel(v):
        v /= 255
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = rgb[:3]
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)


def contrast(a, b):
    la, lb = luminance(a), luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def pixels(image: Image.Image):
    return image.get_flattened_data() if hasattr(image, "get_flattened_data") else image


def alpha_mask(image: Image.Image):
    return image.getchannel("A").point(lambda v: 255 if v else 0)


# ---------------------------------------------------------------- pack integrity / provenance
ALL_FILES: dict[str, str] = {}
for folder, pack in packs():
    licence_ids = {lic["id"] for lic in pack["licences"]}
    source_ids = {src["id"] for src in pack["sources"]}
    for src in pack["sources"]:
        if src["licence"] not in licence_ids:
            fail(f"{pack['id']}: source {src['id']} names unknown licence {src['licence']}")
        if not src["modifications"]:
            fail(f"{pack['id']}: source {src['id']} has no modification record")
    for lic in pack["licences"]:
        if lic["spdx"] != "CC0-1.0" or "No third-party" not in lic["statement"]:
            fail(f"{pack['id']}: licence {lic['id']} is not the clean CC0 statement")
    paths = [f["path"] for f in pack["files"]]
    if paths != sorted(paths):
        fail(f"{pack['id']}: files not sorted")
    on_disk = {p.relative_to(folder / "files").as_posix() for p in (folder / "files").rglob("*") if p.is_file()}
    if on_disk != set(paths):
        fail(f"{pack['id']}: files on disk differ from pack.json: {sorted(on_disk ^ set(paths))[:5]}")
    for f in pack["files"]:
        data = (folder / "files" / f["path"]).read_bytes()
        if len(data) != f["bytes"] or hashlib.sha256(data).hexdigest() != f["sha256"]:
            fail(f"{pack['id']}: {f['path']} size/hash mismatch")
        if f["source"] not in source_ids:
            fail(f"{pack['id']}: {f['path']} has unknown source {f['source']}")
        if not re.match(r"^(Bitmap|Misc|Notices)/", f["path"]) or ".." in f["path"]:
            fail(f"{pack['id']}: illegal path {f['path']}")
        if not f["purpose"]:
            fail(f"{pack['id']}: {f['path']} has no purpose")
        key = f["path"]
        if key in ALL_FILES and ALL_FILES[key] != f["sha256"] and not key.startswith("Notices/"):
            fail(f"path collision with different bytes: {key}")
        ALL_FILES[key] = f["sha256"]
    if f"Notices/{pack['id']}.md" not in paths:
        fail(f"{pack['id']}: no notice file")
facts["files"] = len(ALL_FILES)

# ---------------------------------------------------------------- world props and vehicles
def check_atlas(pack_id, atlas_path, records, label):
    atlas = Image.open(CONTENT / "library" / pack_id / "files" / atlas_path).convert("RGBA")
    taken = []
    for r in records:
        x, y, w, h = r["rect"]
        if x < 0 or y < 0 or x + w > atlas.width or y + h > atlas.height:
            fail(f"{label} {r['id']}: rect outside atlas")
            continue
        for ox, oy, ow, oh in taken:
            if x < ox + ow and ox < x + w and y < oy + oh and oy < y + h:
                fail(f"{label} {r['id']}: rect overlaps another asset")
        taken.append((x, y, w, h))
        crop = atlas.crop((x, y, x + w, y + h))
        bbox = crop.getchannel("A").getbbox()
        if bbox is None:
            fail(f"{label} {r['id']}: empty")
            continue
        l, t, rr, b = bbox
        if l < 1 or t < 1 or rr > w - 1 or b > h - 1:
            fail(f"{label} {r['id']}: artwork touches its cell edge {bbox} in {w}x{h}")
        ax, ay = r["anchor"]
        if not (0 <= ax < w and 0 <= ay < h):
            fail(f"{label} {r['id']}: anchor outside rect")
        if b - 1 != ay:
            fail(f"{label} {r['id']}: baseline row {b - 1} != anchor row {ay}")
        alphas = set(pixels(crop.getchannel("A")))
        if not alphas <= {0, 255}:
            fail(f"{label} {r['id']}: semi-transparent pixels")
        if w % 32 or h % 32:
            fail(f"{label} {r['id']}: cell size not a multiple of 32")
    return atlas

world = FAMILY["worldProps"]
atlas = check_atlas("props-world", "Bitmap/library/props/world-props.png", world, "prop")
distinct = [r for r in world if not r["variantOf"]]
if len(distinct) < 40:
    fail(f"only {len(distinct)} distinct world props (need 40)")
facts["worldPropsDistinct"] = len(distinct)
facts["worldPropsPlaceable"] = len(world)

# distinctness: no two distinct designs may share a silhouette or be colour swaps of each other
masks = {}
for r in distinct:
    x, y, w, h = r["rect"]
    crop = atlas.crop((x, y, x + w, y + h))
    masks[r["id"]] = (alpha_mask(crop), crop)
ids = list(masks)
closest = (0.0, None)
for i in range(len(ids)):
    for j in range(i + 1, len(ids)):
        a, ca = masks[ids[i]]
        b, cb = masks[ids[j]]
        if a.size != b.size:
            continue
        ap, bp = a.load(), b.load()
        inter = union = 0
        for yy in range(a.height):
            for xx in range(a.width):
                p, q = ap[xx, yy] > 0, bp[xx, yy] > 0
                inter += p and q
                union += p or q
        iou = inter / union if union else 0
        if iou > closest[0]:
            closest = (iou, (ids[i], ids[j]))
        if iou > 0.93:
            fail(f"props {ids[i]} and {ids[j]} have near-identical silhouettes (IoU {iou:.2f})")
facts["propsClosestSilhouetteIoU"] = {"iou": round(closest[0], 3), "pair": closest[1]}

# variants must differ from their base in pixels
for r in world:
    if not r["variantOf"]:
        continue
    base = next(b for b in world if b["id"] == r["variantOf"])
    x, y, w, h = r["rect"]
    bx, by, bw, bh = base["rect"]
    if atlas.crop((x, y, x + w, y + h)).tobytes() == atlas.crop((bx, by, bx + bw, by + bh)).tobytes():
        fail(f"variant {r['id']} is identical to {base['id']}")

# collision/walk-behind documented in tkrpack
tk = (CONTENT / "library" / "props-world" / "files" / "Bitmap/library/packs/props-world.tkrpack").read_text()
for r in world:
    block = tk.split(f"  - id: {r['id']}\n", 1)[1].split("\n  - id:", 1)[0]
    if r["collision"] and "solid:" not in block:
        fail(f"{r['id']}: collision flagged but no solid in pack")
    if not r["collision"] and "solid:" in block:
        fail(f"{r['id']}: solid present for a walkable decoration")
    if r["walkBehind"] != ("under:" in block):
        fail(f"{r['id']}: walk-behind flag disagrees with the pack")

veh = FAMILY["vehicleFrames"]
check_atlas("vehicles", "Bitmap/library/props/vehicles.png", veh, "vehicle")
designs = {v["design"] for v in veh}
if len(designs) != 5:
    fail(f"{len(designs)} vehicle designs (need 5)")
variants = {v["variant"] for v in veh if v["variantOf"]}
facts["vehicleDesigns"] = len(designs)
facts["vehicleColourVariants"] = len(variants)
by_variant = defaultdict(set)
for v in veh:
    by_variant[v["variant"]].add(v["facing"])
for variant, facings in by_variant.items():
    if facings != {"south", "north", "west", "east"}:
        fail(f"vehicle {variant} lacks views: {facings}")
vatlas = Image.open(CONTENT / "library" / "vehicles" / "files" / "Bitmap/library/props/vehicles.png").convert("RGBA")
for v in veh:
    if v["facing"] == "east":
        w_rect = next(x for x in veh if x["variant"] == v["variant"] and x["facing"] == "west")
        e = vatlas.crop((v["rect"][0], v["rect"][1], v["rect"][0] + v["rect"][2], v["rect"][1] + v["rect"][3]))
        west = vatlas.crop((w_rect["rect"][0], w_rect["rect"][1], w_rect["rect"][0] + w_rect["rect"][2], w_rect["rect"][1] + w_rect["rect"][3]))
        if e.tobytes() != west.transpose(Image.Transpose.FLIP_LEFT_RIGHT).tobytes():
            fail(f"vehicle {v['variant']} east is not the mirror of west")
# vehicle designs must be mutually distinct designs (different silhouettes per view)
sig = {}
for v in veh:
    if v["variantOf"] is None and v["facing"] == "west":
        x, y, w, h = v["rect"]
        sig[v["design"]] = vatlas.crop((x, y, x + w, y + h)).getchannel("A").getbbox()
if len(set(sig.values())) != 5:
    fail("vehicle designs share a silhouette box")
# colour variants must actually recolour (pixels differ from the base design)
for v in veh:
    if v["variantOf"] and v["facing"] == "west":
        base = next(b for b in veh if b["variant"] == v["variantOf"] and b["facing"] == "west")
        a = vatlas.crop((v["rect"][0], v["rect"][1], v["rect"][0] + v["rect"][2], v["rect"][1] + v["rect"][3]))
        b = vatlas.crop((base["rect"][0], base["rect"][1], base["rect"][0] + base["rect"][2], base["rect"][1] + base["rect"][3]))
        if a.tobytes() == b.tobytes():
            fail(f"variant {v['variant']} is not recoloured")

# ---------------------------------------------------------------- icons
icon_dir = CONTENT / "library" / "item-icons" / "files" / "Bitmap" / "library" / "icons"
icons = FAMILY["icons"]
if len(icons) < 24:
    fail(f"{len(icons)} icons (need 24)")
facts["icons"] = len(icons)
hashes = {}
icon_masks = {}
for ic in icons:
    img = Image.open(CONTENT / "library" / "item-icons" / "files" / ic["file"]).convert("RGBA")
    if img.size != (32, 32):
        fail(f"icon {ic['id']} is {img.size}")
    bbox = img.getchannel("A").getbbox()
    if bbox is None or bbox[0] < 1 or bbox[1] < 1 or bbox[2] > 31 or bbox[3] > 31:
        fail(f"icon {ic['id']} touches its edge: {bbox}")
    alphas = set(pixels(img.getchannel("A")))
    if not alphas <= {0, 255}:
        fail(f"icon {ic['id']} has partial alpha")
    opaque = sum(1 for a in pixels(img.getchannel("A")) if a)
    coverage = opaque / 1024
    if not 0.15 <= coverage <= 0.85:
        fail(f"icon {ic['id']} coverage {coverage:.2f} outside 0.15-0.85")
    colours = {p[:3] for p in pixels(img) if p[3]}
    if len(colours) < 5:
        fail(f"icon {ic['id']} has only {len(colours)} colours")
    digest = hashlib.sha256(img.tobytes()).hexdigest()
    if digest in hashes:
        fail(f"icons {ic['id']} and {hashes[digest]} are identical")
    hashes[digest] = ic["id"]
    icon_masks[ic["id"]] = alpha_mask(img)
# colour-swap check: no two icons share a silhouette
iou_worst = (0.0, None)
keys = list(icon_masks)
for i in range(len(keys)):
    for j in range(i + 1, len(keys)):
        ap, bp = icon_masks[keys[i]].load(), icon_masks[keys[j]].load()
        inter = union = 0
        for yy in range(32):
            for xx in range(32):
                p, q = ap[xx, yy] > 0, bp[xx, yy] > 0
                inter += p and q
                union += p or q
        iou = inter / union
        if iou > iou_worst[0]:
            iou_worst = (iou, (keys[i], keys[j]))
        if iou > 0.9:
            fail(f"icons {keys[i]} and {keys[j]} share a silhouette (IoU {iou:.2f})")
facts["iconsClosestSilhouetteIoU"] = {"iou": round(iou_worst[0], 3), "pair": iou_worst[1]}
required_icons = {"potion-health", "herb-moonleaf", "herb-redcap", "herb-sunbell", "lunch-packed", "pendant-potential", "mascot-trophy"}
if not required_icons <= {i["id"] for i in icons}:
    fail("missing demo icons: herbs, lunch, potion, pendant or mascot")
required_props = {"chest-closed", "chest-open", "mascot-trophy", "case-mascot-display"}
if not required_props <= {r["id"] for r in world}:
    fail("missing demo props: chest or mascot")
herbs = [i for i in icons if i["id"].startswith("herb-")]
if len(herbs) < 3:
    fail("fewer than three distinct herbs")

# ---------------------------------------------------------------- effects
DARK, LIGHT = (16, 20, 28), (233, 230, 214)
effects = FAMILY["effects"]
if len(effects) < 8:
    fail(f"{len(effects)} effects (need 8)")
facts["effects"] = len(effects)
worst = {"dark": (9.9, None), "light": (9.9, None)}
effect_dir = CONTENT / "library" / "combat-effects" / "files"
for ef in effects:
    anm = effect_dir / ef["animation"]
    if not anm.is_file() or anm.read_bytes()[:13] != b"RPGTLKIT ANIM":
        fail(f"{ef['id']}: animation missing or not an RPGTLKIT ANIM file")
    if len(ef["frameFiles"]) != ef["frames"]:
        fail(f"{ef['id']}: frame count mismatch")
    peak = {"dark": 0.0, "light": 0.0}
    for index, frame_path in enumerate(ef["frameFiles"]):
        img = Image.open(effect_dir / frame_path).convert("RGBA")
        if img.size != (64, 64):
            fail(f"{ef['id']} frame {index + 1}: size {img.size}")
        alpha = img.getchannel("A")
        if not set(pixels(alpha)) <= {0, 255}:
            fail(f"{ef['id']} frame {index + 1}: partial alpha")
        bbox = alpha.getbbox()
        if bbox is None:
            fail(f"{ef['id']} frame {index + 1}: empty frame")
            continue
        if bbox[0] < 1 or bbox[1] < 1 or bbox[2] > 63 or bbox[3] > 63:
            fail(f"{ef['id']} frame {index + 1}: artwork touches the canvas edge {bbox}")
        pix = [p for p in pixels(img) if p[3]]
        if len(pix) < 8:
            fail(f"{ef['id']} frame {index + 1}: only {len(pix)} visible pixels")
            continue
        # Light scene: the outline touches the background, so boundary pixels must contrast strongly.
        w_, h_ = img.size
        data = img.load()
        edge = []
        for yy in range(h_):
            for xx in range(w_):
                if data[xx, yy][3] == 0:
                    continue
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = xx + dx, yy + dy
                    if not (0 <= nx < w_ and 0 <= ny < h_) or data[nx, ny][3] == 0:
                        edge.append(data[xx, yy])
                        break
        edge_share = sum(1 for p in edge if contrast(p, LIGHT) >= 3.0) / len(edge)
        body_share = sum(1 for p in pix if contrast(p, DARK) >= 2.5) / len(pix)
        peak["light"] = max(peak["light"], edge_share)
        peak["dark"] = max(peak["dark"], body_share)
        if edge_share < 0.85:
            fail(f"{ef['id']} frame {index + 1}: only {edge_share:.0%} of its outline reaches 3:1 on the light scene")
        if body_share < 0.35 and len(pix) >= 20:
            fail(f"{ef['id']} frame {index + 1}: only {body_share:.0%} of its pixels reach 2.5:1 on the dark scene")
    for name in ("dark", "light"):
        if peak[name] < worst[name][0]:
            worst[name] = (peak[name], ef["id"])
    if len({tuple(pixels(Image.open(effect_dir / p).convert("RGBA"))) for p in ef["frameFiles"]}) < ef["frames"]:
        fail(f"{ef['id']}: duplicate frames")
facts["effectsWeakestBodyShareOnDark"] = [round(worst["dark"][0], 2), worst["dark"][1]]
facts["effectsWeakestOutlineShareOnLight"] = [round(worst["light"][0], 2), worst["light"][1]]

# ---------------------------------------------------------------- theme separation
theme = json.loads((CONTENT / "theme" / "demo-theme-props" / "pack.json").read_text())
theme_ids = {f["path"] for f in theme["files"]}
if any(p.startswith(("Bitmap/library/icons/", "Bitmap/library/effects/", "Misc/")) for p in theme_ids):
    fail("theme pack copies library artwork")
selected = FAMILY["themeSelection"]
for key, universe in (("icons", {i["id"] for i in icons}), ("effects", {e["id"] for e in effects}), ("props", {r["id"] for r in world})):
    if not set(selected[key]) <= universe:
        fail(f"theme selects unknown {key}")
facts["themeSelection"] = {k: len(v) for k, v in selected.items()}
if "demo-theme-props" in theme["dependsOn"]:
    fail("theme depends on itself")

# ---------------------------------------------------------------- archived vehicles preserved
for rel in FAMILY["archivedPreserved"]["files"]:
    if not (ROOT / rel).is_file():
        fail(f"archived file missing: {rel}")

report = {"ok": not failures, "failures": failures, "facts": facts}
if "--json" in sys.argv:
    print(json.dumps(report, indent=2))
else:
    for key, value in facts.items():
        print(f"{key}: {value}")
    print("FAIL" if failures else "OK")
    for message in failures:
        print(" -", message)
sys.exit(1 if failures else 0)
