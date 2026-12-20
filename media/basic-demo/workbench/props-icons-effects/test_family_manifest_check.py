import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
CHECKER = Path(__file__).with_name("check_packs.py")
FAMILY = ROOT / "content" / "library" / "archived-art.family.json"
LIGHTING_PACK = ROOT / "content" / "library" / "archived-lighting" / "pack.json"


class FamilyManifestCheckTests(unittest.TestCase):
    def test_release_checker_rejects_family_byte_total_drift(self):
        family = json.loads(FAMILY.read_text())
        lighting_pack = json.loads(LIGHTING_PACK.read_text())
        expected_bytes = sum(record["bytes"] for record in lighting_pack["files"])
        entry = next(pack for pack in family["packs"] if pack["id"] == "archived-lighting")
        entry["bytes"] = expected_bytes + 1

        with tempfile.TemporaryDirectory() as directory:
            fixture = Path(directory) / "family.json"
            fixture.write_text(json.dumps(family))
            result = subprocess.run(
                [sys.executable, str(CHECKER), "--family-manifest", str(fixture), "--json"],
                cwd=ROOT,
                capture_output=True,
                text=True,
                check=False,
            )

        self.assertEqual(1, result.returncode, result.stderr)
        report = json.loads(result.stdout)
        self.assertIn(
            "family manifest disagrees with archived-lighting pack.json: bytes "
            f"{expected_bytes + 1} != pack byte total {expected_bytes}",
            report["failures"],
        )

    def test_missing_alternate_manifest_names_selected_path(self):
        with tempfile.TemporaryDirectory() as directory:
            missing = Path(directory) / "family.json"
            result = subprocess.run(
                [sys.executable, str(CHECKER), "--family-manifest", str(missing), "--json"],
                cwd=ROOT,
                capture_output=True,
                text=True,
                check=False,
            )

        self.assertEqual(1, result.returncode, result.stderr)
        report = json.loads(result.stdout)
        self.assertIn(f"family manifest missing: {missing}", report["failures"])


if __name__ == "__main__":
    unittest.main()
