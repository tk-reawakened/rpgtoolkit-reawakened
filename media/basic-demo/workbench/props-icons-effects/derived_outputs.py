#!/usr/bin/env python3
"""Bind every derived icon, effect frame and prop atlas to reproducible lineage or a reviewed digest.

`build_icons_effects.py` publishes files it did not create in that run: split or cropped
derivatives of the generation receipts. Checking only the raw receipts (as the adopters do) says
nothing about the bytes actually shipped. This module reads `candidates/derived-outputs.json`,
which names each published derivative, its source receipt, and whether the current recipe
reproduces it (`reproduced`) or only its reviewed bytes are known (`reviewed-digest`). The
builder refuses to publish a derivative that is missing, unlisted, or changed.

    python3 derived_outputs.py --check      # verify digests and re-run the reproducible recipes
    python3 derived_outputs.py --update     # rewrite digests after an intentional, reviewed change

An entry may only become `reviewed-digest` with a written note: a generator never quietly drops a
lineage claim it cannot prove.
"""
from __future__ import annotations

import contextlib
import hashlib
import importlib.util
import io
import json
import shutil
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
CANDIDATES = HERE / "candidates"
MANIFEST = CANDIDATES / "derived-outputs.json"
SCHEMA = "tkr.derived-outputs"
EFFECTS = ["poison-recovery", "rune-seal", "sunburst-heal", "stun-stars", "focus-sparks", "bubble-burst", "blossom-bloom", "arcane-ward"]
LINEAGES = {"reproduced", "reviewed-digest"}

sys.path.insert(0, str(HERE.parent))
from publish_guard import PublishError  # noqa: E402


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _load(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _copy(root: Path, target: Path, relatives) -> None:
    for relative in relatives:
        source = root / relative
        destination = target / relative
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)


def _derive_chest(module, candidates: Path) -> bytes:
    """The treasure chest is one cell of the icon recipe, applied to its own 512x512 receipt."""
    from io import BytesIO

    from PIL import Image

    raw = Image.open(candidates / "icons-1" / "chest" / "chest.raw.png")
    background = raw.convert("RGB").getpixel((2, 2))
    cut = module.key_enclosed_background(module.matte(raw, bg=background, tolerance=14), bg=background, tolerance=4)
    art = cut.crop(cut.getbbox())
    scale = min(30 / art.width, 30 / art.height)
    size = (max(1, round(art.width * scale)), max(1, round(art.height * scale)))
    art = art.resize(size, Image.Resampling.BOX)
    alpha = art.getchannel("A").point(lambda value: 255 if value >= 110 else 0)
    art = art.convert("RGB").quantize(colors=32, dither=Image.Dither.NONE).convert("RGBA")
    art.putalpha(alpha)
    canvas = Image.new("RGBA", (32, 32), (0, 0, 0, 0))
    canvas.alpha_composite(art, ((32 - size[0]) // 2, (32 - size[1]) // 2))
    buffer = BytesIO()
    canvas.save(buffer, format="PNG", optimize=True)
    return buffer.getvalue()


def reproduce(candidates: Path) -> dict[str, bytes]:
    """Re-run each recorded recipe into a temporary copy; return relative path -> derived bytes."""
    outputs: dict[str, bytes] = {}
    with contextlib.redirect_stdout(io.StringIO()):
        _reproduce(candidates, outputs)
    return outputs


def _reproduce(candidates: Path, outputs: dict[str, bytes]) -> None:
    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary) / "icons-1"
        root.mkdir()
        _copy(candidates / "icons-1", root, ["icons.raw.png", "icons.prompt.txt", "chest/chest.raw.png", "chest/chest.prompt.txt"])
        module = _load(candidates / "icons-1" / "adopt_icons.py", "derived_adopt_icons")
        module.HERE = root
        module.main()
        for icon in module.NAMES:
            outputs[f"icons-1/icons/{icon}.png"] = (root / "icons" / f"{icon}.png").read_bytes()
        outputs["icons-1/icons/chest-treasure.png"] = _derive_chest(module, candidates)

    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary) / "effects-1"
        root.mkdir()
        receipt = json.loads((candidates / "effects-1" / "provenance.json").read_text())
        relatives = ["provenance.json"]
        for record in receipt["effects"]:
            relatives += [record["rawOutput"]["file"], record["executedCall"]["launchPromptFile"]]
        _copy(candidates / "effects-1", root, relatives)
        module = _load(candidates / "effects-1" / "adopt_effects.py", "derived_adopt_effects")
        module.HERE = root
        module.main()
        for effect in EFFECTS:
            for index in range(1, 7):
                relative = f"effects-1/effects/{effect}/{effect}-{index}.png"
                outputs[relative] = (root / "effects" / effect / f"{effect}-{index}.png").read_bytes()

    with tempfile.TemporaryDirectory() as temporary:
        root = Path(temporary) / "world-props-1"
        root.mkdir()
        _copy(candidates / "world-props-1", root, ["props.raw.png", "props.prompt.txt", "provenance.json"])
        module = _load(candidates / "world-props-1" / "adopt_props.py", "derived_adopt_props")
        module.HERE = root
        module.main()
        for name in ("world-props-additions.png", "assets.json"):
            outputs[f"world-props-1/{name}"] = (root / name).read_bytes()


def expected_outputs() -> list[tuple[str, str]]:
    """Every derivative the builder publishes, with the source entry it must be bound to."""
    icons = [
        "potion-health", "potion-magic", "potion-antidote", "herb-moonleaf", "herb-redcap", "herb-sunbell",
        "lunch-packed", "pendant-potential", "mascot-trophy", "duck-rubber", "key-brass", "coins-gold",
        "foil-fencing", "jacket-varsity", "shield-buckler", "shoes-running", "ring-silver", "action-attack",
        "action-special", "action-lightning", "action-heal", "action-support", "action-guard", "action-run",
    ]
    bindings = [(f"icons-1/icons/{icon}.png", "icons") for icon in icons]
    bindings.append(("icons-1/icons/chest-treasure.png", "chest"))
    for effect in EFFECTS:
        bindings += [(f"effects-1/effects/{effect}/{effect}-{index}.png", f"effect:{effect}") for index in range(1, 7)]
    bindings += [("world-props-1/world-props-additions.png", "world-props"), ("world-props-1/assets.json", "world-props")]
    return bindings


def sources(candidates: Path) -> dict[str, dict]:
    """The receipt behind each source id, checked against the raw file it names."""
    receipts = {
        "icons": ("icons-1/provenance.json", None),
        "chest": ("icons-1/provenance.json", "chest"),
        "world-props": ("world-props-1/provenance.json", None),
    }
    receipts.update({f"effect:{effect}": ("effects-1/provenance.json", effect) for effect in EFFECTS})
    result: dict[str, dict] = {}
    for source, (receipt_name, key) in receipts.items():
        receipt_path = candidates / Path(receipt_name).parent / "provenance.json"
        document = json.loads(receipt_path.read_text())
        if key == "chest":
            record = document["chest"]
        elif key is None:
            record = document
        else:
            record = next(entry for entry in document["effects"] if entry["effect"] == key)
        raw = receipt_path.parent / record["rawOutput"]["file"]
        actual = sha256(raw.read_bytes())
        if actual != record["rawOutput"]["sha256"]:
            raise PublishError(f"{source}: {raw} changed since its provenance receipt")
        result[source] = {
            "receipt": Path(receipt_name).as_posix(),
            "receiptKey": key,
            "raw": raw.relative_to(candidates).as_posix(),
            "rawSha256": actual,
        }
    return result


def _receipt_record(document: dict, key: str | None) -> dict:
    if key == "chest":
        return document["chest"]
    if key is None:
        return document
    return next(entry for entry in document["effects"] if entry["effect"] == key)


def verify(candidates: Path = CANDIDATES, expected: list[tuple[str, str]] | None = None,
           manifest_path: Path | None = None) -> dict[str, bytes]:
    """Refuse unless every published derivative is listed, bound to its receipt, and unchanged.

    Returns the exact bytes that were hashed for each expected path, so the publisher can build
    from that snapshot instead of reopening a file another process could have replaced.
    """
    manifest_path = manifest_path or candidates / "derived-outputs.json"
    if not manifest_path.is_file():
        raise PublishError(f"{manifest_path} is missing; derived outputs are not bound to any reviewed digest")
    document = json.loads(manifest_path.read_text())
    if document.get("schema") != SCHEMA or document.get("schemaVersion") != 1:
        raise PublishError(f"{manifest_path} is not a {SCHEMA} v1 document")
    recorded: dict[str, dict] = {}
    for entry in document.get("outputs", []):
        relative = entry.get("path")
        if not isinstance(relative, str) or relative in recorded:
            raise PublishError(f"{manifest_path} lists {relative!r} twice or without a path")
        recorded[relative] = entry
    declared = document.get("sources", {})
    for entry in recorded.values():
        if entry.get("lineage") not in LINEAGES:
            raise PublishError(f"{entry.get('path')}: lineage must be one of {sorted(LINEAGES)}")
        if entry.get("lineage") == "reviewed-digest" and not str(entry.get("note", "")).strip():
            raise PublishError(f"{entry['path']}: a reviewed digest needs a note saying why the recipe does not reproduce it")
        if entry.get("source") not in declared:
            raise PublishError(f"{entry.get('path')}: unknown source {entry.get('source')!r}")
    for source, info in declared.items():
        receipt = candidates / info["receipt"]
        if not receipt.is_file():
            raise PublishError(f"{source}: receipt {receipt} is missing")
        record = _receipt_record(json.loads(receipt.read_text()), info.get("receiptKey"))
        stored = record["rawOutput"]["sha256"]
        raw = candidates / info["raw"]
        if not raw.is_file() or sha256(raw.read_bytes()) != stored or stored != info["rawSha256"]:
            raise PublishError(f"{source}: {raw} does not match the receipt and the binding")
    verified: dict[str, bytes] = {}
    for relative, source in expected or expected_outputs():
        entry = recorded.get(relative)
        if entry is None:
            raise PublishError(f"{relative}: derived output is not bound to a reviewed digest")
        if entry.get("source") != source:
            raise PublishError(f"{relative}: bound to source {entry.get('source')!r}, expected {source!r}")
        path = candidates / relative
        if path.is_symlink() or not path.is_file():
            raise PublishError(f"{relative}: derived output is missing or not a regular file")
        data = path.read_bytes()
        if sha256(data) != entry.get("sha256") or len(data) != entry.get("bytes"):
            raise PublishError(f"{relative}: changed since its reviewed digest; replace it only through a reviewed derivation")
        verified[relative] = data
    return verified


def check(candidates: Path = CANDIDATES, manifest_path: Path | None = None) -> list[tuple[str, str]]:
    """Verify digests, then report which entries the current recipes reproduce."""
    manifest_path = manifest_path or candidates / "derived-outputs.json"
    verify(candidates, manifest_path=manifest_path)
    document = json.loads(manifest_path.read_text())
    derived = reproduce(candidates)
    report = []
    failures = []
    for entry in document["outputs"]:
        relative = entry["path"]
        if relative not in derived:
            continue
        reproduced = sha256(derived[relative]) == entry["sha256"]
        report.append((relative, "reproduced" if reproduced else "differs"))
        if entry["lineage"] == "reproduced" and not reproduced:
            failures.append(f"{relative}: declared reproduced, but the recipe produces different bytes")
    if failures:
        raise PublishError("; ".join(failures))
    return report


def write_manifest(candidates: Path = CANDIDATES, manifest_path: Path | None = None,
                   approvals: dict[str, str] | None = None,
                   derived: dict[str, bytes] | None = None) -> None:
    """Rewrite digests from the reviewed files; a changed reviewed digest needs a new approval.

    `approvals` maps a relative path to the new approval note. Carrying an old note onto changed
    bytes would launder one review into another, so that is refused. `derived` is a test seam: the
    recipe output per path, instead of re-running the adopters.
    """
    manifest_path = manifest_path or candidates / "derived-outputs.json"
    approvals = approvals or {}
    previous = json.loads(manifest_path.read_text())["outputs"] if manifest_path.is_file() else []
    previous_by_path = {entry["path"]: entry for entry in previous}
    derived = derived if derived is not None else reproduce(candidates)
    outputs = []
    for relative, source in expected_outputs():
        path = candidates / relative
        data = path.read_bytes()
        digest = sha256(data)
        reproduced = relative in derived and sha256(derived[relative]) == digest
        old = previous_by_path.get(relative, {})
        changed = old.get("sha256") != digest
        prior_approval = old.get("approvalNote")
        if prior_approval is None and old.get("lineage") == "reviewed-digest":
            # A reviewed-digest note is also an approval of that digest; keep it if the recipe
            # catches up to the same unchanged bytes.
            prior_approval = old.get("note")
        # An approval is bound to the digest it approved: changing bytes that a previous review
        # accepted (reviewed or approved) needs a fresh note, even if the recipe now reproduces them.
        replacing_reviewed = old.get("lineage") == "reviewed-digest" and changed
        replacing_approved = prior_approval is not None and changed
        fresh_approval = replacing_reviewed or replacing_approved
        if fresh_approval:
            note = approvals.get(relative, "").strip()
            if not note:
                raise PublishError(
                    f"{relative}: previously reviewed or approved bytes changed; --update needs a new "
                    "explicit approval note even if the recipe now reproduces them")
            note = note if note.startswith("reviewed digest:") else f"reviewed digest: {note}"
        if reproduced:
            entry = {"path": relative, "source": source, "bytes": len(data), "sha256": digest,
                     "lineage": "reproduced"}
            approval = note if fresh_approval else (prior_approval if not changed else None)
            if approval:
                entry["approvalNote"] = approval
        else:
            needs_approval = old.get("lineage") != "reviewed-digest" or changed
            if needs_approval and not fresh_approval:
                note = approvals.get(relative, "").strip()
                if not note:
                    raise PublishError(
                        f"{relative}: reviewed bytes {'changed' if changed else 'are new'}; "
                        "--update needs a new explicit approval note for them")
                note = note if note.startswith("reviewed digest:") else f"reviewed digest: {note}"
            elif not needs_approval:
                note = old.get("note") or ""
                if not note:
                    raise PublishError(f"{relative}: a reviewed digest needs a note")
            entry = {"path": relative, "source": source, "bytes": len(data), "sha256": digest,
                     "lineage": "reviewed-digest", "note": note}
        outputs.append(entry)
    document = {
        "schema": SCHEMA,
        "schemaVersion": 1,
        "note": "Every derivative published by build_icons_effects.py. `reproduced` means the recorded recipe produces these exact bytes; `reviewed-digest` binds reviewed bytes when no current recipe reproduces them, and a change needs a new approval note.",
        "sources": sources(candidates),
        "outputs": outputs,
    }
    manifest_path.write_text(json.dumps(document, indent=2) + "\n")


if __name__ == "__main__":
    arguments = sys.argv[1:]
    if arguments == ["--check"]:
        for relative, status in check():
            print(f"{status:10} {relative}")
    elif arguments and arguments[0] == "--update":
        approvals: dict[str, str] = {}
        rest = arguments[1:]
        while rest:
            if len(rest) >= 4 and rest[0] == "--approve-reviewed" and rest[2] == "--approval-note":
                approvals[rest[1]] = rest[3]
                rest = rest[4:]
            else:
                raise SystemExit("use --update [--approve-reviewed <path> --approval-note <text>]...")
        write_manifest(approvals=approvals)
        print("updated", MANIFEST)
    else:
        raise SystemExit(__doc__)
