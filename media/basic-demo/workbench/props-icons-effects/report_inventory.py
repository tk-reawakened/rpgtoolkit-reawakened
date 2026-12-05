#!/usr/bin/env python3
"""Report the props family's inventory against the contract minimums.

Reads the family manifest's structured inventory and the real pack assets (native-data via
pack_assets.mjs). Prints provided/required counts and every gap. Exit 0 by default so it can be
run mid-story; --strict exits 1 while any required family is missing or unaudited.

Not an acceptance pass: it never invents a distinct-design count and never treats supplied art as
replaceable.
"""
from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
MANIFEST = ROOT / "content/library/archived-art.family.json"
family = json.loads(MANIFEST.read_text())
problems: list[str] = []

if family.get("schema") != "tkr.content-family" or family.get("schemaVersion") != 1:
    problems.append("family manifest stamp")
inventory = family.get("inventory")
if not isinstance(inventory, dict):
    problems.append("no structured inventory")
    inventory = {}

result = subprocess.run(["node", str(Path(__file__).with_name("pack_assets.mjs"))], cwd=ROOT, capture_output=True, text=True)
assets = json.loads(result.stdout) if result.returncode == 0 else None
if assets is None:
    problems.append("pack_assets.mjs failed: " + (result.stderr or "").strip()[:400])
    assets = {}

provided = inventory.get("provided", {})
for pack, entry in provided.items():
    actual = len(assets.get(pack, []))
    if actual != entry.get("assets"):
        problems.append(f"{pack}: manifest says {entry.get('assets')} assets, the pack has {actual}")

gaps = []
for requirement in inventory.get("requirements", []):
    status = requirement.get("status")
    family_name = requirement.get("family")
    if status not in {"met", "missing", "needs-audit"}:
        problems.append(f"{family_name}: unknown status {status}")
    if status != "met":
        gaps.append(requirement)
    if status == "met" and requirement.get("minimumDistinctDesigns") and requirement.get("providedDistinctDesigns") is not None:
        if requirement["providedDistinctDesigns"] < requirement["minimumDistinctDesigns"]:
            problems.append(f"{family_name}: marked met but below the minimum")

audit = inventory.get("audit")
if audit:
    print(f"audit: {audit.get('file')}")
    collision = audit.get("collision", {})
    solids = collision.get("solidVectors")
    solids_text = ", ".join(f"{k}={v}" for k, v in solids.items()) if isinstance(solids, dict) else solids
    print(f"- collision vectors: solid {solids_text}; under {collision.get('underVectors')}")
    anchors = audit.get("anchors", {})
    print(f"- anchors: {anchors.get('classification')} (max padding {anchors.get('maxPaddingPx')} px)")
    print(f"- lighting frames with partial alpha: {audit.get('lightingPartialAlphaFrames')}")

inputs = family.get("proofInputs", {})
print(f"- proof inputs: icons {len(inputs.get('icons', []))}, effects {len(inputs.get('effects', []))} ({'blocked' if len(inputs.get('icons', [])) == 0 or len(inputs.get('effects', [])) == 0 else 'declared'})")

proof = inventory.get("proofRequirements", {})
for key in ("inventory", "effects", "rights"):
    if not proof.get(key):
        problems.append(f"proofRequirements.{key} is missing")

print(f"packs: {', '.join(f'{pack}={len(assets.get(pack, []))}' for pack in provided) or 'none'}")
for row in inventory.get("requirements", []):
    print(f"- {row['family']}: {row['status']} (required {row.get('minimumDistinctDesigns') or row.get('minimumDistinct')}, provided {row.get('providedDistinctDesigns') if row.get('providedDistinctDesigns') is not None else row.get('providedDistinct')})")
if gaps:
    print("GAPS:")
    for gap in gaps:
        print(f"- {gap['family']}: {gap['status']} — {gap.get('note', '')}")
if problems:
    print("PROBLEMS:")
    for problem in problems:
        print(" -", problem)
else:
    print("inventory metadata consistent" + ("" if not gaps else "; required families still missing"))
if "--strict" in sys.argv:
    sys.exit(1 if problems or gaps else 0)
sys.exit(1 if problems else 0)
