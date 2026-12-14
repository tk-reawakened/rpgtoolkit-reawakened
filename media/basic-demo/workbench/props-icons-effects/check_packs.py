#!/usr/bin/env python3
"""Check only the packs this family owns. Unrelated packs in content/ are ignored by design (#4582).

Schema and path rules mirror docs/design/basic-demo/release-manifest.md as written; when the 33.2
shared validator (packages/editor-model/src/content-pack.ts) is on main, that becomes the schema
authority and this file keeps the byte/provenance checks.

Usage: python3 .../check_packs.py [--json]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
CONTENT = ROOT / "content" / "library"
PACK_IDS = ["archived-vehicles", "archived-street-props", "archived-lighting", "world-props-additions", "traditional-extras", "item-icons", "combat-effects"]
FAMILY = CONTENT / "archived-art.family.json"
parser = argparse.ArgumentParser()
parser.add_argument("--json", action="store_true")
parser.add_argument("--family-manifest", type=Path, default=FAMILY,
                    help="check family metadata from this file instead of the repository manifest")
args = parser.parse_args()
FOLDERS = {"Tiles", "Boards", "Chrs", "SpcMove", "Bkrounds", "Media", "Prg", "Font", "Item", "Enemy",
           "Bitmap", "StatusE", "Misc", "Plugin", "Notices"}
failures: list[str] = []
facts: dict[str, object] = {}
WORKBENCH = Path(__file__).resolve().parent
CANDIDATES = WORKBENCH / "candidates"
PRIVATE_MARKERS = ("/" + "Users/", "/" + "private/tmp/", "/" + "var/folders/")


def check_no_private_paths() -> None:
    for candidate in CANDIDATES.rglob("*"):
        if not candidate.is_file() or candidate.suffix.lower() in {".png", ".jpg", ".jpeg", ".gif", ".webp"}:
            continue
        try:
            text = candidate.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        if any(marker in text for marker in PRIVATE_MARKERS):
            fail(f"candidate artifact exposes a private workstation path: {candidate.relative_to(ROOT)}")
        if candidate.name == "log.txt":
            if not text.startswith("Evidence-only excerpt;"):
                fail(f"candidate log is not an evidence-only excerpt: {candidate.relative_to(ROOT)}")
            if "failed to load skill" in text or "skills context budget" in text:
                fail(f"candidate log contains operator skill inventory: {candidate.relative_to(ROOT)}")




def fail(message: str) -> None:
    failures.append(message)
check_no_private_paths()


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


manifests = {}
pack_bytes_by_id: dict[str, int] = {}
for pack_id in PACK_IDS:
    path = CONTENT / pack_id / "pack.json"
    if not path.is_file():
        fail(f"{pack_id}: pack.json missing")
        continue
    pack = json.loads(path.read_text())
    manifests[pack_id] = pack
    if pack.get("schema") != "tkr.content-pack" or pack.get("schemaVersion") != 1:
        fail(f"{pack_id}: wrong schema stamp")
    if pack.get("id") != pack_id or pack.get("kind") != "library":
        fail(f"{pack_id}: id/kind mismatch")
    if not isinstance(pack.get("version"), str) or not pack["version"].count(".") == 2:
        fail(f"{pack_id}: version is not major.minor.patch")
    licence_ids = {lic["id"] for lic in pack.get("licences", [])}
    source_ids = {src["id"] for src in pack.get("sources", [])}
    for src in pack.get("sources", []):
        if src.get("licence") not in licence_ids:
            fail(f"{pack_id}: source {src.get('id')} names unknown licence")
        if src.get("method") not in {"procedural", "manual", "ai-assisted", "imported"}:
            fail(f"{pack_id}: source {src.get('id')} has an unknown method")
        if not src.get("modifications"):
            fail(f"{pack_id}: source {src.get('id')} has no modification note")
        if src.get("method") == "ai-assisted" and not src.get("tool"):
            fail(f"{pack_id}: AI-assisted source {src.get('id')} has no tool record")
        if src.get("method") == "ai-assisted":
            # Every recorded prompt / raw-output path must be a real file, and the raw hash must match.
            import re
            match = re.search(r"launched with the prompt file (\S+); the image call it made is recorded in (\S+); (?:raw output|retained resized source image) (\S+) sha256 ([0-9a-f]{64})", src.get("modifications", ""))
            if not match:
                fail(f"{pack_id}: AI-assisted source {src.get('id')} does not name its prompt and raw output")
            else:
                prompt_file, raw_file, raw_hash = (ROOT / match.group(1)), (ROOT / match.group(3)), match.group(4)
                receipt = json.loads((ROOT / match.group(2)).read_text())
                records = [receipt] + receipt.get("effects", []) + ([receipt["chest"]] if "chest" in receipt else [])
                record = next((r for r in records if r.get("rawOutput", {}).get("sha256") == raw_hash), None)
                session_output = record["rawOutput"].get("sessionOutput", {}) if record is not None else {}
                identical = session_output.get("byteIdentical") is True
                says_identical = "sha256 " + match.group(4) + " (byte-identical to the session's inline output image)" in src["modifications"]
                if record is None or "sessionOutput" not in record["rawOutput"]:
                    fail(f"{pack_id}: source {src.get('id')} has no receipt record of how its image relates to the session output")
                elif identical and (not isinstance(session_output.get("inlineImage"), dict) or session_output["inlineImage"].get("sha256") != raw_hash):
                    fail(f"{pack_id}: source {src.get('id')} byte-identical claim disagrees with the recorded inline-image digest")
                elif identical != says_identical or (not identical and "retained resized source image" not in src["modifications"]) or (not identical and "unverified" not in src["modifications"]):
                    fail(f"{pack_id}: source {src.get('id')} labels its image differently from its receipt (byteIdentical={identical})")
                if record is not None and any(token in json.dumps(record) for token in (*PRIVATE_MARKERS, "sessionLog\"")):
                    fail(f"{pack_id}: source {src.get('id')} receipt exposes a private workstation path")
                if not prompt_file.is_file():
                    fail(f"{pack_id}: source {src.get('id')} prompt path does not exist: {match.group(1)}")
                if not raw_file.is_file() or sha(raw_file.read_bytes()) != raw_hash:
                    fail(f"{pack_id}: source {src.get('id')} raw output missing or hash mismatch: {match.group(3)}")
    if any(token in path.read_text() for token in PRIVATE_MARKERS):
        fail(f"{pack_id}: pack.json exposes a private workstation path")
    paths = [f["path"] for f in pack.get("files", [])]
    if paths != sorted(paths):
        fail(f"{pack_id}: files are not sorted")
    if len(set(paths)) != len(paths):
        fail(f"{pack_id}: duplicate file paths")
    on_disk = {p.relative_to(CONTENT / pack_id / "files").as_posix()
               for p in (CONTENT / pack_id / "files").rglob("*") if p.is_file()}
    if on_disk != set(paths):
        fail(f"{pack_id}: on-disk files differ from the manifest: {sorted(on_disk ^ set(paths))[:5]}")
    for record in pack.get("files", []):
        path = record["path"]
        parts = path.split("/")
        if path.startswith("/") or "\\" in path or ".." in parts or "." in parts or len(parts) < 2:
            fail(f"{pack_id}: illegal path {path}")
        elif parts[0] not in FOLDERS:
            fail(f"{pack_id}: path {path} is outside a reserved folder")
        if record.get("source") not in source_ids:
            fail(f"{pack_id}: {path} names unknown source")
        if not record.get("purpose"):
            fail(f"{pack_id}: {path} has no purpose")
        data = (CONTENT / pack_id / "files" / path).read_bytes()
        if len(data) != record["bytes"] or sha(data) != record["sha256"]:
            fail(f"{pack_id}: {path} size/hash mismatch")
    if f"Notices/{pack_id}.md" not in paths:
        fail(f"{pack_id}: no notice file")
    pack_bytes = sum(record["bytes"] for record in pack["files"])
    pack_bytes_by_id[pack_id] = pack_bytes
    facts[pack_id] = {"files": len(paths), "bytes": pack_bytes}

family_path = args.family_manifest
family = json.loads(family_path.read_text()) if family_path.is_file() else None
if family is None:
    fail(f"family manifest missing: {family_path}")
else:
    entries = family.get("packs", [])
    ids = [p["id"] for p in entries if p.get("kind") == "library"]
    if sorted(ids) != sorted(PACK_IDS):
        fail(f"family manifest library packs {ids} != {PACK_IDS}")
    for entry in entries:
        manifest = manifests.get(entry["id"])
        if manifest is None and entry["id"] == "demo-theme-props":
            theme_path = ROOT / "content" / "theme" / "demo-theme-props" / "pack.json"
            manifest = json.loads(theme_path.read_text()) if theme_path.is_file() else None
        if manifest is not None:
            pack_bytes = pack_bytes_by_id.get(entry["id"])
            if pack_bytes is None:
                pack_bytes = sum(record["bytes"] for record in manifest["files"])
                pack_bytes_by_id[entry["id"]] = pack_bytes
            if entry["version"] != manifest["version"]:
                fail(f"family manifest disagrees with {entry['id']} pack.json: version mismatch")
            if entry["files"] != len(manifest["files"]):
                fail(f"family manifest disagrees with {entry['id']} pack.json: file-count mismatch")
            if entry.get("bytes") != pack_bytes:
                fail(
                    f"family manifest disagrees with {entry['id']} pack.json: "
                    f"bytes {entry.get('bytes')!r} != pack byte total {pack_bytes}"
                )
    theme_path = ROOT / "content" / "theme" / "demo-theme-props" / "pack.json"
    theme = json.loads(theme_path.read_text()) if theme_path.is_file() else None
    if theme is None:
        fail("demo-theme-props pack.json missing")
    else:
        for dependency in theme.get("dependsOn", []):
            if not isinstance(dependency, dict) or not isinstance(dependency.get("id"), str) or not isinstance(dependency.get("version"), str):
                fail(f"theme dependency is not a versioned object: {dependency!r}")
    for pack_id in ("item-icons", "combat-effects", "world-props-additions", "traditional-extras"):
        pack = manifests.get(pack_id)
        if pack is None:
            continue
        for source in pack.get("sources", []):
            if source.get("method") == "ai-assisted":
                if not source.get("tool") or "None" in source.get("tool", ""):
                    fail(f"{pack_id}: {source.get('id')} has no verified tool/model record")
                if "session" not in source.get("modifications", "").lower():
                    fail(f"{pack_id}: {source.get('id')} has no executed session in its modification record")
    provenance = family.get("suppliedArtProvenance", {})
    for key in ("handoff", "upstream", "licence", "openLegalQuestion"):
        if not provenance.get(key):
            fail(f"family manifest provenance lacks {key}")

# The scene packs must still parse and contain their atlas crops (native-data, the project's own reader).
result = subprocess.run(["node", str(Path(__file__).with_name("check_tkrpack.mjs"))], cwd=ROOT,
                        capture_output=True, text=True)
if result.returncode != 0:
    fail("tkrpack/art check failed: " + (result.stderr or result.stdout).strip()[:800])
else:
    facts["tkrpack"] = result.stdout.strip()

report = {"ok": not failures, "failures": failures, "facts": facts}
if args.json:
    print(json.dumps(report, indent=2))
else:
    for key, value in facts.items():
        print(f"{key}: {json.dumps(value)}")
    print("OK" if not failures else "FAIL")
    for message in failures:
        print(" -", message)
sys.exit(1 if failures else 0)
