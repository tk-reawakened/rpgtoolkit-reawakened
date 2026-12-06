#!/usr/bin/env python3
"""Publish the reference-conditioned icon and effect families (story 33.5).

The artwork was produced with OpenAI's image tool from the supplied street-prop designs as style
references, then matted, scaled and quantised by the recorded scripts. Nothing supplied is replaced.
Every pack records the executed call, hashes of attachments and raw output, the prompt, the
modifications and the licence position; no clearance is claimed beyond the documented terms.

Publication is fail-closed: every derivative is checked against `candidates/derived-outputs.json`
(reproducible lineage or a reviewed digest), every destination pack must match its own `pack.json`
manifest byte for byte, and the complete replacement is staged off to the side and swapped in only
after all of that passes. A refusal writes nothing; an unexpected file, symlink, altered output or
handoff is left exactly where it is.
"""
from __future__ import annotations

import hashlib
import json
import struct
import subprocess
import sys
import zlib
from io import BytesIO
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
CONTENT = ROOT / "content" / "library"
THEME_CONTENT = ROOT / "content" / "theme"
CANDIDATES = HERE / "candidates"
ART_APPROVALS = CANDIDATES / "published-pixel-approvals.json"
VERSION = "1.0.0"
sys.path.insert(0, str(HERE.parent))
from publish_guard import Publication, PublishError, inspect_file, inspect_pack  # noqa: E402

import derived_outputs  # noqa: E402

LICENCE = {
    "id": "project-dedication",
    "spdx": "CC0-1.0",
    "statement": (
        "Reference-conditioned artwork for the BASIC DEMO project, made with OpenAI's image tool and "
        "published as part of this project. Dedicated to the public domain under CC0 1.0 Universal only "
        "to the extent the project holds rights in it. Upstream model output and terms are recorded where "
        "known; no independent third-party clearance, copyright search or trademark review is claimed, and "
        "missing evidence is not presented as verified clearance."
    ),
}
UNRESOLVED = {
    "id": "unresolved-terms",
    "spdx": "NOASSERTION",
    "statement": (
        "The generation terms for this artwork are not recorded: the session of the call that produced it "
        "records no governing terms, and the OpenAI terms URL cited elsewhere is a reference only, not asserted "
        "to govern it. No licence grant is asserted and clearance is unresolved; this pack does not claim the "
        "artwork is cleared for release. The project's CC0 dedication covers it only to the extent the project "
        "holds rights."
    ),
}
ICON_NAMES = {
    "potion-health": "Health Potion", "potion-magic": "Magic Potion", "potion-antidote": "Antidote",
    "herb-moonleaf": "Moonleaf", "herb-redcap": "Redcap Mushroom", "herb-sunbell": "Sunbell Flower",
    "lunch-packed": "Packed Lunch", "pendant-potential": "Potential Pendant", "mascot-trophy": "Mascot Trophy",
    "duck-rubber": "Rubber Duck", "key-brass": "Brass Key", "coins-gold": "Gold Coins",
    "foil-fencing": "Fencing Foil", "jacket-varsity": "Varsity Jacket", "shield-buckler": "Buckler",
    "shoes-running": "Running Shoes", "ring-silver": "Silver Ring", "action-attack": "Attack",
    "action-special": "Special", "action-lightning": "Lightning", "action-heal": "Heal",
    "action-support": "Support", "action-guard": "Guard", "action-run": "Run", "chest-treasure": "Treasure Chest",
}
ICON_GROUPS = {name: ("action" if name.startswith("action-") else "item") for name in ICON_NAMES}
EFFECTS = ["poison-recovery", "rune-seal", "sunburst-heal", "stun-stars", "focus-sparks", "bubble-burst", "blossom-bloom", "arcane-ward"]
EFFECT_NAMES = {
    "poison-recovery": "Poison Recovery", "rune-seal": "Rune Seal", "sunburst-heal": "Sunburst Heal",
    "stun-stars": "Stun Stars", "focus-sparks": "Focus Sparks", "bubble-burst": "Bubble Burst",
    "blossom-bloom": "Blossom Bloom", "arcane-ward": "Arcane Ward",
}
EFFECT_PURPOSE = {
    "poison-recovery": "status recovery", "rune-seal": "seal or bind", "sunburst-heal": "healing",
    "stun-stars": "stun", "focus-sparks": "focus or charge", "bubble-burst": "water or bubble",
    "blossom-bloom": "nature growth", "arcane-ward": "guard or ward",
}
FRAME_SECONDS = 0.08


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def png_bytes(image: Image.Image) -> bytes:
    out = BytesIO()
    image.save(out, format="PNG", optimize=True)
    return out.getvalue()


def _validated_still_rgba_png(data: bytes) -> Image.Image:
    """Validate a non-animated, non-interlaced 8-bit RGBA PNG and decode all its pixels.

    Ancillary chunks and one suggested-palette PLTE before the image data are allowed; unknown
    critical chunks and APNG chunks are refused. Other colour types (for example a palette-optimised
    re-encode) are deliberately outside this profile: they are refused, so an artist reviews them."""
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("not a PNG")
    offset = 8
    chunk_index = 0
    saw_idat = False
    saw_plte = False
    idat_ended = False
    saw_iend = False
    while offset < len(data):
        if offset + 12 > len(data):
            raise ValueError("truncated PNG chunk")
        length = struct.unpack_from(">I", data, offset)[0]
        end = offset + 12 + length
        if end > len(data):
            raise ValueError("truncated PNG chunk data")
        kind = data[offset + 4:offset + 8]
        critical = not (kind[0] & 0x20)
        if critical and kind not in {b"IHDR", b"IDAT", b"IEND", b"PLTE"}:
            raise ValueError(f"unsupported critical PNG chunk {kind!r}")
        if kind == b"PLTE":
            palette = data[offset + 8:offset + 8 + length]
            entries = [palette[at:at + 3] for at in range(0, length, 3)]
            if saw_plte or saw_idat or not 3 <= length <= 768 or length % 3 or len(set(entries)) != len(entries):
                raise ValueError("invalid PNG PLTE")
            saw_plte = True
        if kind in {b"acTL", b"fcTL", b"fdAT"}:
            raise ValueError(f"animated PNG chunk {kind!r}")
        if chunk_index == 0:
            if kind != b"IHDR" or length != 13:
                raise ValueError("missing PNG IHDR")
            if data[offset + 16] != 8 or data[offset + 17] != 6 \
                    or data[offset + 18:offset + 21] != b"\x00\x00\x00":
                raise ValueError("PNG must be non-interlaced 8-bit RGBA")
        elif kind == b"IHDR":
            raise ValueError("duplicate PNG IHDR")
        if kind == b"IDAT":
            if idat_ended:
                raise ValueError("PNG IDAT chunks must be consecutive")
            saw_idat = True
        elif saw_idat:
            idat_ended = True
        expected_crc = struct.unpack_from(">I", data, end - 4)[0]
        if zlib.crc32(data[offset + 4:end - 4]) & 0xFFFFFFFF != expected_crc:
            raise ValueError("PNG chunk CRC mismatch")
        offset = end
        chunk_index += 1
        if kind == b"IEND":
            if length != 0 or not saw_idat or offset != len(data):
                raise ValueError("invalid PNG end")
            saw_iend = True
            break
    if not saw_iend:
        raise ValueError("PNG is missing IEND")
    with Image.open(BytesIO(data)) as image:
        if image.format != "PNG" or image.mode != "RGBA" or getattr(image, "n_frames", 1) != 1:
            raise ValueError("PNG is not a single-frame RGBA image")
        image.verify()
    with Image.open(BytesIO(data)) as image:
        image.load()
        if image.format != "PNG" or image.mode != "RGBA" or getattr(image, "n_frames", 1) != 1:
            raise ValueError("PNG is not a single-frame RGBA image")
        return image.copy()


def _pixel_approvals() -> tuple[dict[str, dict[str, str]], bytes]:
    """Read exact old/new SHA-256 approvals from the checked, regular ledger file."""
    ledger = inspect_file(ROOT, ART_APPROVALS, "published pixel approvals")
    if not ledger.exists:
        raise PublishError(f"{ART_APPROVALS}: published pixel approvals document is missing")
    raw = ART_APPROVALS.read_bytes()
    if sha(raw) != ledger.sha256:
        raise PublishError(f"{ART_APPROVALS}: changed while pixel approvals were read")
    try:
        document = json.loads(raw)
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise PublishError(f"{ART_APPROVALS}: cannot read pixel-change approvals") from error
    if not isinstance(document, dict) or document.get("schema") != "tkr.published-pixel-approvals" \
            or not isinstance(document.get("approvals"), dict):
        raise PublishError(f"{ART_APPROVALS}: invalid published pixel approvals document")
    approvals = document["approvals"]
    for path, approval in approvals.items():
        if not isinstance(path, str) or not isinstance(approval, dict) \
                or set(approval) != {"fromSha256", "toSha256", "note"} \
                or any(not isinstance(approval[key], str) or not approval[key].strip()
                       for key in ("fromSha256", "toSha256", "note")) \
                or any(len(approval[key]) != 64 or any(char not in "0123456789abcdef"
                       for char in approval[key]) for key in ("fromSha256", "toSha256")):
            raise PublishError(f"{ART_APPROVALS}: malformed approval for {path!r}")
    return approvals, raw


def preserve_published_png_bytes(
    path: Path, generated: bytes, *, published_bytes: bytes | None = None,
    approval: dict[str, str] | None = None,
) -> tuple[bytes, bool]:
    """Preserve bytes for identical pixels; a None snapshot means the pack was absent."""
    if published_bytes is None:
        return generated, False
    try:
        published = _validated_still_rgba_png(published_bytes)
        rebuilt = _validated_still_rgba_png(generated)
        same_pixels = published.size == rebuilt.size and published.tobytes() == rebuilt.tobytes()
    except (OSError, ValueError) as error:
        raise PublishError(f"{path}: cannot validate and compare still 8-bit RGBA PNG artwork") from error
    if same_pixels:
        return published_bytes, False
    old_digest, new_digest = sha(published_bytes), sha(generated)
    if approval and approval.get("fromSha256") == old_digest and approval.get("toSha256") == new_digest \
            and approval.get("note", "").strip():
        return generated, True
    raise PublishError(f"{path}: rebuilt pixels differ from published artwork; review the art change and approve exact old/new digests")




def records(files: dict[str, tuple[bytes, str, str]]) -> list[dict]:
    return [{"path": path, "bytes": len(data), "sha256": sha(data), "purpose": purpose, "source": source}
            for path, (data, purpose, source) in sorted(files.items())]


def build_pack(pack_id: str, title: str, summary: str, compatibility: dict, sources: list[dict],
               files: dict[str, tuple[bytes, str, str]]) -> dict[str, bytes]:
    """The complete pack folder (project paths under files/, plus pack.json) as staged bytes."""
    files = dict(files)
    notice_path = f"Notices/{pack_id}.md"
    lines = [f"# {title} ({pack_id} {VERSION})", "", summary, "", "## Licence", ""]
    licences = [LICENCE] + ([UNRESOLVED] if any(source["licence"] == UNRESOLVED["id"] for source in sources) else [])
    for licence in licences:
        label = f"**{licence['spdx']}**" if licence is LICENCE else f"**{licence['spdx']}** ({licence['id']})"
        lines.append(f"- {label} — {licence['statement']}")
    lines += ["", "## How it was made", ""]
    for source in sources:
        tool = source["tool"] or "none"
        lines.append(f"- **{source['id']}** ({source['method']}; tool: {tool}) — {source['modifications']}")
        if source["terms"]:
            lines.append(f"  - Tool terms: {source['terms']}")
        lines.append(f"  - Inputs: {', '.join(source['inputs']) if source['inputs'] else 'none'}")
    lines += ["", "## Scale", "", compatibility["notes"], ""]
    files[notice_path] = ("\n".join(lines).encode(), "Licence and provenance notice that travels with the copied files.", "notice")
    pack = {
        "schema": "tkr.content-pack", "schemaVersion": 1, "id": pack_id, "version": VERSION,
        "kind": "library", "title": title, "summary": summary, "dependsOn": [],
        "compatibility": compatibility, "licences": licences, "sources": sources,
        "files": records(files),
    }
    output = {f"files/{path}": data for path, (data, _, _) in files.items()}
    output["pack.json"] = (json.dumps(pack, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    return output


CANDIDATE_ROOT = "media/basic-demo/workbench/props-icons-effects/candidates"


def generated_source(source_id: str, provenance: dict, what: str, folder: str, licence: dict = LICENCE) -> dict:
    """Describe one generated asset from its receipt: real prompt/raw-output paths, hashes and terms."""
    call = provenance["executedCall"]
    prompt = CANDIDATES / folder / call["launchPromptFile"]
    raw = CANDIDATES / folder / provenance["rawOutput"]["file"]
    if not prompt.is_file() or not raw.is_file():
        raise SystemExit(f"{source_id}: receipt names missing files {prompt} / {raw}")
    raw_sha = sha(raw.read_bytes())
    if raw_sha != provenance["rawOutput"]["sha256"]:
        raise SystemExit(f"{source_id}: {raw} does not match its receipt sha256")
    session_output = provenance["rawOutput"].get("sessionOutput", {})
    byte_identical = session_output.get("byteIdentical") is True
    inline_image = session_output.get("inlineImage")
    if byte_identical and (not isinstance(inline_image, dict) or inline_image.get("sha256") != raw_sha):
        raise SystemExit(f"{source_id}: byte-identical claim does not match the recorded inline-image digest")
    if byte_identical:
        raw_label, raw_note = "raw output", " (byte-identical to the session's inline output image)"
    else:
        raw_label = "retained resized source image"
        raw_note = " (not byte-identical to the session's output image; its lineage and hash link to the session output are unverified)"
    return {
        "id": source_id, "method": "ai-assisted",
        "tool": (f"OpenAI image generation through Codex built-in image_gen.imagegen; agent model {call['agentModel']}; "
                 f"image backend {call['imageBackend']}"),
        "terms": provenance["terms"],
        "inputs": [f"{attachment['path']} (sha256 {attachment['sha256']})" for attachment in provenance["attachments"]],
        "modifications": (
            f"{what} Session {call['session']} ({call['date']}) was launched with the prompt file "
            f"{CANDIDATE_ROOT}/{folder}/{call['launchPromptFile']}; the image call it made is recorded in "
            f"{CANDIDATE_ROOT}/{folder}/provenance.json; {raw_label} "
            f"{CANDIDATE_ROOT}/{folder}/{provenance['rawOutput']['file']} sha256 {provenance['rawOutput']['sha256']}{raw_note}. {provenance['modifications']}. "
            "The supplied designs were style references only; no supplied pixel is copied or redrawn."
        ),
        "licence": licence["id"],
    }


def main() -> None:
    icon_provenance = json.loads((CANDIDATES / "icons-1" / "provenance.json").read_text())
    effect_provenance = json.loads((CANDIDATES / "effects-1" / "provenance.json").read_text())
    manifest = json.loads((CANDIDATES / "derived-outputs.json").read_text())
    guard_lineage = next(entry["lineage"] for entry in manifest["outputs"]
                         if entry["path"] == "icons-1/icons/action-guard.png")
    guard_reviewed = guard_lineage == "reviewed-digest"
    reviewed_icon = {"id": "reviewed-icon", "method": "manual", "tool": None, "terms": None,
                     "inputs": ["the published icon bytes recorded in candidates/derived-outputs.json"], "licence": LICENCE["id"],
                     "modifications": "The Guard icon (action-guard.png) is published from its reviewed bytes: the recorded icon recipe does not reproduce them, so no derivation from the raw sheet is claimed and its origin is not established. The other 23 grid icons are the 6x4 grid split, and the treasure chest comes from its own recorded call."}
    icon_sources = [
        generated_source("generated-icons", icon_provenance, "24 icons in one sheet.", "icons-1"),
        generated_source("generated-chest", icon_provenance["chest"], "The treasure chest icon in a separate call.", "icons-1", UNRESOLVED),
        {"id": "icon-split", "method": "manual", "tool": "Pillow (see candidates/icons-1/adopt_icons.py)",
         "terms": "MIT-CMU (Pillow)", "inputs": ["the raw generated sheets"], "licence": LICENCE["id"],
         "modifications": "6x4 grid split, background matte, BOX downscale to 32x32, centring, 32-colour quantisation."},
        *([reviewed_icon] if guard_reviewed else []),
        {"id": "notice", "method": "manual", "tool": None, "terms": None, "inputs": [],
         "modifications": "Written by hand from this pack's recorded provenance.", "licence": LICENCE["id"]},
    ]
    effect_sources = []
    for record in effect_provenance["effects"]:
        effect_sources.append(generated_source(f"generated-effect-{record['effect']}", record,
            f"The {record['effect']} six-frame strip from its own recorded call.", "effects-1"))
    effect_sources += [
        {"id": "effect-split", "method": "manual", "tool": "Pillow (see candidates/effects-1/adopt_effects.py)",
         "terms": "MIT-CMU (Pillow)", "inputs": ["the eight raw strips"], "licence": LICENCE["id"],
         "modifications": "Shared per-clip origin/scale, 6-cell split, background matte, 48x48 alignment, 32-colour quantisation."},
        {"id": "anm-writer", "method": "procedural", "tool": "TK Reawakened writeAnimation through write-animations.mjs",
         "terms": "Repository code licence; the writer places no terms on the clips it writes.",
         "inputs": ["the effect frame PNGs in this pack"], "licence": LICENCE["id"],
         "modifications": "Frames sequenced into RPGTLKIT ANIM clips at 0.08 s per frame, transparent key magenta."},
        {"id": "notice", "method": "manual", "tool": None, "terms": None, "inputs": [],
         "modifications": "Written by hand from this pack's recorded provenance.", "licence": LICENCE["id"]},
    ]

    # Every published derivative must be bound to its receipt and to reproduced or reviewed bytes.
    verified = derived_outputs.verify(CANDIDATES, expected=[
        *[(f"icons-1/icons/{icon}.png", "chest" if icon == "chest-treasure" else "icons") for icon in ICON_NAMES],
        *[(f"effects-1/effects/{effect}/{effect}-{index}.png", f"effect:{effect}")
          for effect in EFFECTS for index in range(1, 7)],
        ("world-props-1/world-props-additions.png", "world-props"),
        ("world-props-1/assets.json", "world-props"),
    ])

    initial_pack_snapshots = {
        "traditional-extras": inspect_pack(ROOT, CONTENT / "traditional-extras", "traditional-extras"),
        "world-props-additions": inspect_pack(ROOT, CONTENT / "world-props-additions", "world-props-additions"),
    }
    icon_files: dict[str, tuple[bytes, str, str]] = {}
    icon_records = []
    for icon, name in ICON_NAMES.items():
        data = verified[f"icons-1/icons/{icon}.png"]
        path = f"Bitmap/library/icons/{icon}.png"
        if icon == "action-guard" and guard_reviewed:
            source = "reviewed-icon"
        else:
            source = "generated-chest" if icon == "chest-treasure" else "generated-icons"
        icon_files[path] = (data, f"{name} icon (32x32) for a {ICON_GROUPS[icon]} slot.", source)
        icon_records.append({"id": icon, "name": name, "group": ICON_GROUPS[icon],
                             "file": f"content/library/item-icons/files/{path}",
                             "size": [32, 32], "itemSource": f"{icon}.itm in candidates/icons-1/inventory_check.mjs"})
    icon_contents = build_pack(
        "item-icons", "Reference-conditioned Item and Action Icons",
        f"{len(icon_records)} distinct 32x32 item, equipment, action and menu icons, conditioned on the supplied street-prop designs. The Treasure Chest icon's generation terms are unverified (NOASSERTION): its clearance is unresolved and this pack does not claim it is cleared for release.",
        {"tileSize": 32, "actorCell": None, "view": "640x480",
         "notes": "32x32 icons for display at 32 pixels in a 640x480 view; they also read at whole-number 2x. Keep the dark outline when scaling."},
        icon_sources, icon_files)

    effect_files: dict[str, tuple[bytes, str, str]] = {}
    effect_records = []
    clips = []
    for effect in EFFECTS:
        frame_dir = CANDIDATES / "effects-1" / "effects" / effect
        names = sorted(frame_dir.glob("*.png"))
        if len(names) != 6:
            raise SystemExit(f"{effect}: expected 6 frames, found {len(names)}")
        frame_refs = []
        for index, frame in enumerate(names, start=1):
            data = verified[f"effects-1/effects/{effect}/{effect}-{index}.png"]
            path = f"Bitmap/library/effects/{effect}/{effect}-{index:02d}.png"
            effect_files[path] = (data, f"{EFFECT_NAMES[effect]} frame {index} of 6 (48x48).", f"generated-effect-{effect}")
            frame_refs.append(f"library/effects/{effect}/{effect}-{index:02d}.png")
        clips.append({"file": f"library/effects/{effect}.anm", "delay": FRAME_SECONDS, "frames": frame_refs})
        effect_records.append({"id": effect, "name": EFFECT_NAMES[effect], "purpose": EFFECT_PURPOSE[effect],
                               "frames": 6, "size": [48, 48], "anchor": [24, 44], "placement": "actor or target centre",
                               "frameSeconds": FRAME_SECONDS,
                               "clip": f"content/library/combat-effects/files/Misc/library/effects/{effect}.anm",
                               "frameFiles": [f"content/library/combat-effects/files/Bitmap/{n}" for n in frame_refs]})
    clips_spec = {"canvas": [48, 48], "clips": clips}
    clips_bytes = (json.dumps(clips_spec, indent=2) + "\n").encode()

    # -------- additional reference-conditioned world props
    prop_candidate = CANDIDATES / "world-props-1"
    prop_assets = json.loads(verified["world-props-1/assets.json"])
    prop_provenance = json.loads((prop_candidate / "provenance.json").read_text())
    prop_atlas = verified["world-props-1/world-props-additions.png"]
    prop_pack_path = "Bitmap/library/packs/world-props-additions.tkrpack"
    prop_atlas_path = "Bitmap/library/props/world-props-additions.png"

    def tkrpack(name: str, source_id: str, atlas_path: str, assets: list[dict]) -> str:
        lines = ["contract: asset-pack", "version: 1.0.0-pre.1", f"name: {json.dumps(name)}",
                 "projection: 2d", "grid: {tileWidth: 32, tileHeight: 32}", "sources:",
                 f"  - {{id: {source_id}, file: {atlas_path}, transparent: {{mode: alpha}}}}", "assets:"]
        for asset in assets:
            lines += [f"  - id: {asset['id']}", f"    name: {json.dumps(asset['name'])}",
                      f"    category: {json.dumps(asset['category'])}", f"    kind: {asset['kind']}",
                      f"    anchor: {{x: {asset['anchor'][0]}, y: {asset['anchor'][1]}, snap: bottom-center}}",
                      f"    visuals: [{{source: {asset['source']}, rect: {json.dumps(asset['rect'])}}}]"]
            if asset.get("solid"):
                if asset["id"] == "garden-arch":
                    lines += ["    solid:", "      - label: \"Left post\"", "        closed: true",
                              "        points: [[-24, -8], [-17, -8], [-17, 0], [-24, 0]]",
                              "      - label: \"Right post\"", "        closed: true",
                              "        points: [[17, -8], [24, -8], [24, 0], [17, 0]]"]
                else:
                    lines += ["    solid:", f"      - label: {json.dumps(asset['solid_label'])}", "        closed: true",
                              f"        points: {json.dumps(asset['solid'])}"]
            if asset.get("under"):
                lines += ["    under:", f"      - label: {json.dumps(asset['under_label'])}", "        closed: true",
                          f"        points: {json.dumps(asset['under'])}", "        attributes: 0"]
        return "\n".join(lines) + "\n"

    prop_sources = [
        generated_source("generated-world-props", prop_provenance,
                         "Twelve additional market-street props in one 4x3 sheet, conditioned on the supplied street designs.", "world-props-1"),
        {"id": "prop-split", "method": "manual", "tool": "Pillow (see candidates/world-props-1/adopt_props.py)",
         "terms": "MIT-CMU (Pillow)", "inputs": ["the raw 4x3 sheet"], "licence": LICENCE["id"],
         "modifications": "Grid split with speck-trimmed matte, BOX downscale, bottom-centre anchoring, 32-colour quantisation; collision footprints and walk-behind derived from the adopted alpha."},
        {"id": "notice", "method": "manual", "tool": None, "terms": None, "inputs": [],
         "modifications": "Written by hand from this pack's recorded provenance.", "licence": LICENCE["id"]},
    ]
    # Traditional (less futuristic) pieces are creator-facing extras, not part of the Demo's modern-fantasy theme.
    # They keep the released sheet's exact pixels and provenance, cropped into their own atlas and pack.
    extras_ids = ["stone-well", "wooden-cart"]
    sheet = Image.open(BytesIO(prop_atlas)).convert("RGBA")
    extras_assets = [asset for asset in prop_assets if asset["id"] in extras_ids]
    modern_assets = [asset for asset in prop_assets if asset["id"] not in extras_ids]
    extras_atlas_path = "Bitmap/library/props/traditional-extras.png"
    extras_pack_path = "Bitmap/library/packs/traditional-extras.tkrpack"
    extras_canvas = Image.new("RGBA", (8 + sum(asset["rect"][2] + 8 for asset in extras_assets), 8 + max(asset["rect"][3] for asset in extras_assets) + 8), (0, 0, 0, 0))
    placed_extras: list[dict] = []
    cursor = 8
    for asset in extras_assets:
        x, y, w, h = asset["rect"]
        extras_canvas.paste(sheet.crop((x, y, x + w, y + h)), (cursor, 8))
        placed_extras.append({**asset, "rect": [cursor, 8, w, h], "source": "generated-world-props"})
        cursor += w + 8
    modern_sheet = sheet.copy()
    for asset in extras_assets:
        x, y, w, h = asset["rect"]
        modern_sheet.paste((0, 0, 0, 0), (x, y, x + w, y + h))
    pixel_approvals, approval_bytes = _pixel_approvals()
    used_approvals: set[str] = set()

    def published_atlas(pack_id: str, relative: str) -> tuple[Path, bytes | None]:
        snapshot = initial_pack_snapshots[pack_id]
        path = CONTENT / pack_id / "files" / relative
        if not snapshot.present:
            return path, None
        digest = snapshot.files.get(relative)
        if digest is None:
            raise PublishError(f"{pack_id}: existing pack does not publish atlas {relative}")
        data = path.read_bytes()
        if sha(data) != digest:
            raise PublishError(f"{pack_id}: published atlas changed while its checked snapshot was read")
        return path, data

    approval_key = f"traditional-extras/files/{extras_atlas_path}"
    extras_path, extras_published_bytes = published_atlas("traditional-extras", extras_atlas_path)
    extras_atlas, approval_used = preserve_published_png_bytes(
        extras_path, png_bytes(extras_canvas), published_bytes=extras_published_bytes,
        approval=pixel_approvals.get(approval_key))
    if approval_used:
        used_approvals.add(approval_key)
    approval_key = f"world-props-additions/files/{prop_atlas_path}"
    modern_path, modern_published_bytes = published_atlas("world-props-additions", prop_atlas_path)
    modern_atlas, approval_used = preserve_published_png_bytes(
        modern_path, png_bytes(modern_sheet), published_bytes=modern_published_bytes,
        approval=pixel_approvals.get(approval_key))
    if approval_used:
        used_approvals.add(approval_key)

    prop_files = {
        prop_atlas_path: (modern_atlas, "Atlas of the ten modern reference-conditioned props.", "generated-world-props"),
        prop_pack_path: (tkrpack("Additional Street Props", "generated-world-props", prop_atlas_path, [{**asset, "source": "generated-world-props"} for asset in modern_assets]).encode(),
                         "Scene asset pack with anchors, footprints and walk-behind.", "prop-split"),
    }
    prop_sources = [
        generated_source("generated-world-props", prop_provenance,
                         "Ten modern market-street props from a twelve-prop 4x3 sheet, conditioned on the supplied street designs. The sheet's well and cart cells are cleared here and published separately as the traditional-extras pack.", "world-props-1"),
        *prop_sources[1:],
    ]
    prop_contents = build_pack("world-props-additions", "Reference-conditioned Additional Street Props",
               "Ten market-street props (stall, noticeboard, planter, cafe table, bicycle rack, crate, barrel, arch, tool shed, laundry line) conditioned on the supplied designs.",
               {"tileSize": 32, "actorCell": "32x64", "view": "640x480",
                "notes": "32-pixel cells, 32x64 actors, 640x480 view; bottom-centre anchors. Put a tall prop and its under vector together on a tile-free objects layer above the ground-tile layer, with the actor on that layer (E-30)."},
               prop_sources, prop_files)

    extras_sources = [
        generated_source("generated-world-props", prop_provenance,
                         "Two traditional props (a stone well and a wooden cart) kept from the twelve-prop 4x3 sheet; their pixels are copied unchanged into this pack's own atlas.", "world-props-1"),
        {"id": "extras-split", "method": "manual", "tool": "Pillow (see candidates/world-props-1/adopt_props.py)",
         "terms": "MIT-CMU (Pillow)", "inputs": ["media/basic-demo/workbench/props-icons-effects/candidates/world-props-1/world-props-additions.png (the retained pre-split twelve-prop atlas, sha256 9300fa263f5faf4e3f9f04be8541a1579951680c428e33263f72aa68f7df06d4)"], "licence": LICENCE["id"],
         "modifications": "The well and cart cells are cropped without recolouring or resampling into a new atlas; their collision footprints and walk-behind are unchanged."},
        {"id": "notice", "method": "manual", "tool": None, "terms": None, "inputs": [],
         "modifications": "Written by hand from this pack's recorded provenance.", "licence": LICENCE["id"]},
    ]
    extras_files = {
        extras_atlas_path: (extras_atlas, "Atlas of the two traditional extras.", "generated-world-props"),
        extras_pack_path: (tkrpack("Traditional Street Extras", "generated-world-props", extras_atlas_path, placed_extras).encode(),
                           "Scene asset pack with anchors, footprints and walk-behind.", "extras-split"),
    }
    extras_contents = build_pack("traditional-extras", "Traditional Street Extras",
               "Two less futuristic props (a stone well and a wooden cart) for creators who want a traditional look; they are not part of the BASIC DEMO theme.",
               {"tileSize": 32, "actorCell": "32x64", "view": "640x480",
                "notes": "32-pixel cells, 32x64 actors, 640x480 view; bottom-centre anchors. Put a tall prop and its under vector together on a tile-free objects layer above the ground-tile layer, with the actor on that layer (E-30). Optional extras, not selected by the BASIC DEMO theme."},
               extras_sources, extras_files)

    family_path = CONTENT / "archived-art.family.json"
    if not family_path.is_file() or family_path.is_symlink():
        raise PublishError(f"{family_path}: the family manifest must already exist as a regular file")
    family_initial = family_path.read_bytes()

    with Publication(ROOT, CONTENT) as publication:
        for pack_id, snapshot in initial_pack_snapshots.items():
            publication.expect_pack_snapshot(snapshot)
        # Billboards must be staged before they can be counted; nothing in content/ is touched yet.
        def destination(pack_id: str) -> Path:
            return (THEME_CONTENT if pack_id == "demo-theme-props" else CONTENT) / pack_id

        publication.stage_bytes(destination("item-icons"), "item-icons", icon_contents)
        # The effect pack embeds .anm clips written by the project's animation writer, from a spec staged off-tree.
        scratch = publication.stage_root / "anim"
        spec_path = publication.stage_root / "clips.json"
        spec_path.write_bytes(clips_bytes)
        subprocess.run(["node", str(HERE / "write-animations.mjs"), str(scratch), str(spec_path)], cwd=ROOT, check=True)
        for clip in clips:
            data = (scratch / "Misc" / clip["file"]).read_bytes()
            effect_files[f"Misc/{clip['file']}"] = (data, f"Animation clip for {Path(clip['file']).stem} (6 frames, {FRAME_SECONDS} s each).", "anm-writer")
        effect_contents = build_pack(
            "combat-effects", "Reference-conditioned Combat and Interaction Effects",
            f"{len(effect_records)} animated 48x48 effects as frames and .anm clips, conditioned on the supplied street-prop designs.",
            {"tileSize": 32, "actorCell": "32x64", "view": "640x480",
             "notes": "48x48 frames played at 0.08 s per frame over or beside a 32x64 actor; alpha edges and a dark rim keep them legible on light and dark scenes."},
            effect_sources, effect_files)
        effect_stage = publication.stage_bytes(destination("combat-effects"), "combat-effects", effect_contents)
        prop_stage = publication.stage_bytes(destination("world-props-additions"), "world-props-additions", prop_contents)
        extras_stage = publication.stage_bytes(destination("traditional-extras"), "traditional-extras", extras_contents)

        # -------- demo theme selection: names only, no image bytes
        staged_world_props = prop_stage / "files" / prop_pack_path
        staged_extras = extras_stage / "files" / extras_pack_path
        asset_dump = subprocess.run(["node", str(HERE / "pack_assets.mjs"), str(staged_world_props), str(staged_extras)],
                                    cwd=ROOT, capture_output=True, text=True, check=True)
        assets = json.loads(asset_dump.stdout)
        staged_packs = {
            "item-icons": icon_contents, "combat-effects": effect_contents,
            "world-props-additions": prop_contents, "traditional-extras": extras_contents,
        }
        theme_files: dict[str, tuple[bytes, str, str]] = {}
        theme = {
            "schema": "tkr.theme-selection", "schemaVersion": 1, "theme": "BASIC DEMO",
            "note": "A selection over released packs. It copies no artwork; the Demo's current screens remain the reference for presentation. Installed prop stamp collections are the complete released pack documents; the named vehicle and prop lists are recommendations, not an editor filter.",
            "dependsOn": [
                {"id": "archived-vehicles", "version": "1.0.6"}, {"id": "archived-street-props", "version": "1.0.6"},
                {"id": "archived-lighting", "version": "1.0.6"}, {"id": "world-props-additions", "version": VERSION},
                {"id": "item-icons", "version": VERSION}, {"id": "combat-effects", "version": VERSION},
            ],
            "vehicles": [asset["id"] for asset in assets.get("archived-vehicles", []) if asset["id"].startswith(("mums-hatchback", "touring-suv"))],
            "props": [asset["id"] for asset in assets.get("archived-street-props", []) + assets.get("archived-lighting", []) + assets.get("world-props-additions", []) if any(token in asset["id"] for token in ("solar-bench", "potion-vending", "hydrant", "mailbox", "rune-lamp", "marker-", "market-stall", "garden-arch", "noticeboard"))],
            "icons": [icon["id"] for icon in icon_records if icon["id"] in {"potion-health", "potion-magic", "potion-antidote", "herb-moonleaf", "herb-redcap", "herb-sunbell", "lunch-packed", "pendant-potential", "mascot-trophy", "chest-treasure", "action-attack", "action-heal"}],
            "effects": [effect["id"] for effect in effect_records],
            "cast": ["Hero", "Mum"],
        }
        theme_files["Media/demo-theme-props.json"] = (json.dumps(theme, indent=2).encode(), "The Demo's named selection over the released packs; contains no image data.", "selection")
        theme_sources = [{"id": "selection", "method": "manual", "tool": None, "terms": None,
                          "inputs": [f"the five released packs at the versions in dependsOn"],
                          "modifications": "Names of existing assets only; no image is copied, cropped or recoloured.",
                          "licence": LICENCE["id"]},
                         {"id": "notice", "method": "manual", "tool": None, "terms": None, "inputs": [],
                          "modifications": "Written by hand from this pack's recorded provenance.", "licence": LICENCE["id"]}]
        notice_lines = ["# BASIC DEMO Theme Props (demo-theme-props " + VERSION + ")", "",
            "The Demo's selection over the released vehicle, street-prop, lighting, icon and effect packs.", "",
            "## Licence", "", f"- **{LICENCE['spdx']}** — {LICENCE['statement']}", "",
            "## How it was made", "", "- **selection** (manual) — names of existing assets only; no image is copied.", "",
            "## Scale", "", "The selected packs keep their own 32-pixel-cell, 32x64-actor, 640x480 scale.", ""]
        theme_files["Notices/demo-theme-props.md"] = ("\n".join(notice_lines).encode(), "Licence and provenance notice for the selection.", "notice")

        def dependency_files(pack_id: str) -> list[str]:
            if pack_id in staged_packs:
                return [entry["path"] for entry in json.loads(staged_packs[pack_id]["pack.json"])["files"]]
            folder = destination(pack_id)
            manifest = json.loads((folder / "pack.json").read_text())
            return [entry["path"] for entry in manifest["files"]]

        selected_icons = {f"Bitmap/library/icons/{icon['id']}.png" for icon in icon_records
                          if icon["id"] in set(theme["icons"])}
        selected_effects = set()
        for effect in effect_records:
            if effect["id"] in set(theme["effects"]):
                selected_effects.update(path for path in dependency_files("combat-effects")
                                        if f"library/effects/{effect['id']}/" in f"/{path}" or path.endswith(f"effects/{effect['id']}.anm"))
        selection = {
            "archived-vehicles": [path for path in dependency_files("archived-vehicles") if path.endswith(".png")],
            "archived-street-props": [path for path in dependency_files("archived-street-props") if path.endswith(".png")],
            "archived-lighting": [path for path in dependency_files("archived-lighting") if path.endswith(".png")],
            "world-props-additions": [path for path in dependency_files("world-props-additions") if path.endswith(".png")],
            "item-icons": [path for path in dependency_files("item-icons") if path in selected_icons],
            "combat-effects": [path for path in dependency_files("combat-effects") if path in selected_effects],
        }
        authoring = {
            pack_id: [path for path in dependency_files(pack_id) if path.endswith(".tkrpack")]
            for pack_id in ("archived-vehicles", "archived-street-props", "archived-lighting", "world-props-additions")
        }
        theme_pack = {
            "schema": "tkr.content-pack", "schemaVersion": 1, "id": "demo-theme-props", "version": VERSION,
            "kind": "theme", "title": "BASIC DEMO Theme Props", "summary": theme["note"],
            "dependsOn": [{"id": entry["id"], "version": entry["version"]} for entry in theme["dependsOn"]],
            "compatibility": {"tileSize": 32, "actorCell": "32x64", "view": "640x480",
                              "notes": "The selected packs keep their own 32-pixel-cell, 32x64-actor, 640x480 scale."},
            "licences": [LICENCE], "sources": theme_sources, "files": records(theme_files),
            "selection": selection,
            "authoring": authoring,
        }
        theme_output = {f"files/{path}": data for path, (data, _, _) in theme_files.items()}
        theme_output["pack.json"] = (json.dumps(theme_pack, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
        publication.stage_bytes(destination("demo-theme-props"), "demo-theme-props", theme_output)

        family = json.loads(family_initial)
        family["packs"] = [entry for entry in family["packs"] if entry["id"] not in {"world-props-additions", "traditional-extras", "item-icons", "combat-effects", "demo-theme-props"}]
        for pack_id in ("world-props-additions", "traditional-extras", "item-icons", "combat-effects", "demo-theme-props"):
            contents = theme_output if pack_id == "demo-theme-props" else staged_packs[pack_id]
            pack = json.loads(contents["pack.json"])
            family["packs"].append({"id": pack_id, "version": VERSION, "kind": pack["kind"],
                                    "files": len(pack["files"]), "bytes": sum(f["bytes"] for f in pack["files"])})
        family["packs"].sort(key=lambda entry: entry["id"])
        family["inventory"]["provided"]["world-props-additions"] = {"assets": len(modern_assets), "note": "reference-conditioned additional street props"}
        family["inventory"]["provided"]["traditional-extras"] = {"assets": len(placed_extras), "note": "traditional extras kept outside the Demo theme"}
        family["inventory"]["provided"]["item-icons"] = {"assets": len(icon_records), "note": "reference-conditioned 32x32 icons"}
        family["inventory"]["provided"]["combat-effects"] = {"assets": len(effect_records), "note": "reference-conditioned 6-frame animations"}
        for requirement in family["inventory"]["requirements"]:
            if requirement["family"] == "worldProps":
                requirement.update({"providedDistinctDesigns": 43, "status": "met",
                                    "note": "Audited 31 distinct supplied designs (street 11: hydrant, mailbox, three posts, vending, recycling colour pair, three signs, bench; lighting 20: single/twin pairs counted once per shape) plus 12 released reference-conditioned additions (10 modern in world-props-additions, 2 traditional in traditional-extras). Collision footprints and walk-behind are authored for the additions; the supplied packs keep their supplied collision authoring.",
                                    "evidence": "archived-art.family.json inventory plus the world-props-additions pack"})
            elif requirement["family"] == "itemActionIcons":
                requirement.update({"providedDistinct": len(icon_records), "status": "met",
                                    "evidence": "released item-icons pack; every icon rendered from real inventory stacks in the light/dark proof"})
            elif requirement["family"] == "demoTheme":
                requirement.update({"providedDistinct": len(theme["icons"]) + len(theme["effects"]), "status": "met",
                                    "evidence": "content/theme/demo-theme-props selects released assets by name and copies no artwork"})
            elif requirement["family"] == "combatEffects":
                requirement.update({"providedDistinct": len(effect_records), "status": "met",
                                    "evidence": "released combat-effects pack; every clip decoded and rendered on light and dark scenes in the playback proof"})
        family["missingInventory"]["itemActionIcons"] = "released"
        family["missingInventory"]["additionalWorldProps"] = "released: twelve reference-conditioned additions (ten modern, two traditional extras outside the Demo theme)"
        family["missingInventory"]["combatEffects"] = "released"
        family["missingInventory"]["demoTheme"] = "released as a selection over the released packs; final theme presentation remains 33.11's integration"
        family["proofInputs"]["icons"] = icon_records
        family["proofInputs"]["effects"] = effect_records
        family["proofInputs"]["note"] = "Every icon and effect declared here is decoded and rendered by verify_family_proofs.mjs; the source item program is media/basic-demo/workbench/props-icons-effects/candidates/icons-1/inventory_check.mjs."
        family_bytes = (json.dumps(family, indent=2) + "\n").encode()

        # Standalone outputs carry their own prior record: a hand-edited clips.json is refused,
        # and the family manifest is never overwritten if it changed while the build ran.
        record_path = CANDIDATES / "published-outputs.json"
        if not record_path.is_file() or record_path.is_symlink():
            raise PublishError(f"{record_path}: the published-output record is missing")
        record_initial = record_path.read_bytes()
        record = json.loads(record_initial)
        prior = record.get("outputs", {}).get("clips.json", {}).get("sha256")
        if not isinstance(prior, str):
            raise PublishError(f"{record_path}: no recorded digest for clips.json")
        record["outputs"]["clips.json"]["sha256"] = sha(clips_bytes)
        record_bytes = (json.dumps(record, indent=2) + "\n").encode()
        if family_path.read_bytes() != family_initial:
            raise PublishError(f"{family_path}: changed while the build was running; refusing to overwrite it")
        if used_approvals:
            approval_document = json.loads(approval_bytes)
            approval_document["approvals"] = {
                key: value for key, value in approval_document["approvals"].items() if key not in used_approvals
            }
            remaining_approvals = (json.dumps(approval_document, indent=2) + "\n").encode()
            publication.stage_file(ART_APPROVALS, remaining_approvals,
                                   prior_sha256=sha(approval_bytes), label="published pixel approvals",
                                   require_exact_prior=True)
        publication.stage_file(HERE / "clips.json", clips_bytes, prior_sha256=prior, label="clips.json")
        publication.stage_file(record_path, record_bytes, prior_sha256=sha(record_initial), label="published-outputs.json")
        publication.stage_file(family_path, family_bytes, prior_sha256=sha(family_initial), label="archived-art.family.json")
        publication.commit()
    print(f"wrote item-icons ({len(icon_records)} icons) and combat-effects ({len(effect_records)} effects)")


if __name__ == "__main__":
    try:
        main()
    except PublishError as problem:
        raise SystemExit(f"refused: {problem}") from None
