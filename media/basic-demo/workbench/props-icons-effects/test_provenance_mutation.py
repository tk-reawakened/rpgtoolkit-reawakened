#!/usr/bin/env python3
"""Ensure adopters reject changed raw assets before creating or replacing outputs."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import shutil
import tempfile
import unittest
from pathlib import Path

WORKBENCH = Path(__file__).resolve().parent
ROOT = WORKBENCH.parents[3]
CANDIDATES = WORKBENCH / "candidates"


def load_adopter(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def mutate(path: Path) -> None:
    data = bytearray(path.read_bytes())
    data[-1] ^= 1
    path.write_bytes(data)


class RawReplacementTests(unittest.TestCase):
    def assert_rejected_before_writes(self, module, receipt: Path, outputs: list[Path]) -> None:
        before = receipt.read_bytes()
        with self.assertRaisesRegex(SystemExit, "changed since its provenance receipt"):
            module.main()
        self.assertEqual(receipt.read_bytes(), before)
        for output in outputs:
            self.assertFalse(output.exists(), output)

    def test_icon_sheet_and_chest_changes_are_rejected_before_adoption(self) -> None:
        module = load_adopter("test_adopt_icons", CANDIDATES / "icons-1" / "adopt_icons.py")
        for relative in ("icons.raw.png", "chest/chest.raw.png"):
            with self.subTest(raw=relative), tempfile.TemporaryDirectory() as temp:
                candidate = Path(temp)
                receipt = candidate / "provenance.json"
                shutil.copy2(CANDIDATES / "icons-1" / "provenance.json", receipt)
                for copy_relative in ("icons.raw.png", "chest/chest.raw.png"):
                    source = CANDIDATES / "icons-1" / copy_relative
                    target = candidate / copy_relative
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(source, target)
                for copy_relative in ("icons.prompt.txt", "chest/chest.prompt.txt"):
                    source = CANDIDATES / "icons-1" / copy_relative
                    target = candidate / copy_relative
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(source, target)
                mutate(candidate / relative)
                module.HERE = candidate
                outputs = [candidate / "icons", candidate / "comparison-1x.png", candidate / "comparison-3x.png"]
                self.assert_rejected_before_writes(module, receipt, outputs)

    def test_last_effect_change_is_rejected_before_batch_writes(self) -> None:
        module = load_adopter("test_adopt_effects", CANDIDATES / "effects-1" / "adopt_effects.py")
        with tempfile.TemporaryDirectory() as temp:
            candidate = Path(temp)
            receipt = candidate / "provenance.json"
            source_root = CANDIDATES / "effects-1"
            shutil.copy2(source_root / "provenance.json", receipt)
            receipt_before = receipt.read_bytes()
            for record in json.loads(receipt.read_text())["effects"]:
                for relative in (record["rawOutput"]["file"], record["executedCall"]["launchPromptFile"]):
                    source = source_root / relative
                    target = candidate / relative
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(source, target)

            shutil.copytree(source_root / "effects", candidate / "effects")
            for preview in ("comparison-1x.png", "comparison-4x.png"):
                shutil.copy2(source_root / preview, candidate / preview)
            sentinel = b"must remain untouched by a failed batch"
            sentinel_path = candidate / "effects" / "poison-recovery" / "poison-recovery-1.png"
            sentinel_path.write_bytes(sentinel)
            before = {
                path.relative_to(candidate): path.read_bytes()
                for path in [*(candidate / "effects").rglob("*"), candidate / "comparison-1x.png", candidate / "comparison-4x.png"]
                if path.is_file()
            }
            mutate(candidate / "arcane-ward" / "effect.raw.png")
            module.HERE = candidate
            with self.assertRaisesRegex(SystemExit, "arcane-ward: raw output changed since its provenance receipt"):
                module.main()
            self.assertEqual(receipt.read_bytes(), receipt_before)
            after = {
                path.relative_to(candidate): path.read_bytes()
                for path in [*(candidate / "effects").rglob("*"), candidate / "comparison-1x.png", candidate / "comparison-4x.png"]
                if path.is_file()
            }
            self.assertEqual(after[sentinel_path.relative_to(candidate)], sentinel)
            self.assertEqual(after, before)


    def test_props_change_is_rejected_before_adoption(self) -> None:
        module = load_adopter("test_adopt_props", CANDIDATES / "world-props-1" / "adopt_props.py")
        with tempfile.TemporaryDirectory() as temp:
            candidate = Path(temp)
            receipt = candidate / "provenance.json"
            shutil.copy2(CANDIDATES / "world-props-1" / "provenance.json", receipt)
            target = candidate / "props.raw.png"
            shutil.copy2(CANDIDATES / "world-props-1" / "props.raw.png", target)
            mutate(target)
            module.HERE = candidate
            outputs = [candidate / "world-props-additions.png", candidate / "atlas.json", candidate / "assets.json"]
            self.assert_rejected_before_writes(module, receipt, outputs)

    def test_redaction_manifest_hashes_every_listed_artifact(self) -> None:
        record = json.loads((CANDIDATES / "redaction-record.json").read_text())
        entries = record["redactedInventory"]["entries"]
        self.assertEqual(len(entries), record["redactedInventory"]["files"])
        self.assertEqual(len({entry["path"] for entry in entries}), len(entries))
        for entry in entries:
            path = ROOT / entry["path"]
            self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), entry["redactedSha256"])
        canonical = "".join(
            f"{entry['path']}\t{entry['originalSha256']}\t{entry['redactedSha256']}\n"
            for entry in sorted(entries, key=lambda item: item["path"])
        ).encode()
        self.assertEqual(hashlib.sha256(canonical).hexdigest(), record["redactedInventory"]["sha256"])


if __name__ == "__main__":
    unittest.main()
