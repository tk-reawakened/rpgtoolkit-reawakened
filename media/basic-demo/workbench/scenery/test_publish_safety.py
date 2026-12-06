#!/usr/bin/env python3
"""Fail-closed publication tests for the scenery library builder.

Run with PyYAML available, e.g.:

    uv run --no-project --with pyyaml python media/basic-demo/workbench/scenery/test_publish_safety.py

Each case builds a mirror of the workbench and the five released packs, then runs the real
builder as a subprocess. A refusal must exit non-zero and leave every byte in the mirror,
including unpublished handoff files, exactly as it was.

The genuine-rebuild case takes about a second because it runs the complete documented pipeline
(873 outdoor tiles, 211 cave tiles, five pack manifests). A cut-down fixture would not prove that
ownership preflight accepts the published tree, which is the contract under test.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCENERY = Path(__file__).resolve().parent
REPO = SCENERY.parents[3]
PACKS = ("terrain-outdoor", "terrain-cave", "nature-plants", "buildings", "interiors")
SOURCES = ("build-library.py", "layout.py", "spec.py", "slot_allocation.py", "sprites.json", "terrain.json", "slots.json", "library.json")


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def snapshot(folder: Path) -> dict[str, tuple[str, str]]:
    found: dict[str, tuple[str, str]] = {}
    for current, directories, names in os.walk(folder, followlinks=False):
        for name in directories:
            entry = Path(current) / name
            if entry.is_symlink():
                found[entry.relative_to(folder).as_posix()] = ("link", os.readlink(entry))
        for name in names:
            entry = Path(current) / name
            relative = entry.relative_to(folder).as_posix()
            found[relative] = ("link", os.readlink(entry)) if entry.is_symlink() else ("file", sha(entry))
    return found


class SceneryPublicationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        library = self.root / "content" / "library"
        library.mkdir(parents=True)
        for pack in PACKS:
            shutil.copytree(REPO / "content" / "library" / pack, library / pack)
        archive = self.root / "media" / "basic-demo"
        for relative in ("packs/epic-33-architecture.tkrpack",
                         "Bitmap/epic-33-architecture-atlas.png",
                         "Bitmap/epic-33-combined-atlas.png"):
            target = archive / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(REPO / "media" / "basic-demo" / relative, target)
        workbench = archive / "workbench"
        (workbench / "scenery").mkdir(parents=True)
        shutil.copy2(SCENERY.parent / "publish_guard.py", workbench / "publish_guard.py")
        for name in SOURCES:
            shutil.copy2(SCENERY / name, workbench / "scenery" / name)
        self.library = library
        self.scenery = workbench / "scenery"
        self.builder = self.scenery / "build-library.py"

    def published(self) -> dict[str, tuple[str, str]]:
        return {"content/" + key: value for key, value in snapshot(self.root / "content").items()} | {
            "scenery/" + name: ("file", sha(self.scenery / name))
            for name in ("library.json", "slots.json")
        }

    def build(self) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, str(self.builder)], cwd=self.scenery,
                              capture_output=True, text=True, timeout=120)

    def assert_refused(self, pattern: str) -> None:
        before = self.published()
        result = self.build()
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn("refused:", result.stderr)
        self.assertRegex(result.stderr, pattern)
        self.assertEqual(self.published(), before)
        self.assertEqual(list(self.library.glob(".publish-*")), [])

    def test_genuine_rebuild_keeps_every_published_byte(self) -> None:
        before = self.published()
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.published(), before)
        self.assertEqual(list(self.library.glob(".publish-*")), [])

    def atlas_only(self, packs=PACKS) -> None:
        for pack in packs:
            folder = self.library / pack
            atlas_dir = folder / "files" / "Bitmap" / "library" / "scenery"
            atlases = {path.name: path.read_bytes() for path in atlas_dir.glob("*.png")}
            shutil.rmtree(folder)
            target = folder / "files" / "Bitmap" / "library" / "scenery"
            target.mkdir(parents=True)
            for name, data in atlases.items():
                (target / name).write_bytes(data)

    def test_clean_rebuild_from_atlas_only_packs(self) -> None:
        self.atlas_only()
        self.assertFalse((self.library / "buildings" / "pack.json").exists())
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        for pack in PACKS:
            self.assertTrue((self.library / pack / "pack.json").is_file(), pack)
        after = self.published()
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.published(), after)

    def test_unpublished_file_in_atlas_only_pack_refuses(self) -> None:
        self.atlas_only(("interiors",))
        handoff = self.library / "interiors" / "files" / "artist-handoff.psd"
        handoff.write_bytes(b"unpublished artist handoff")
        self.assert_refused("unexpected files artist-handoff.psd")
        self.assertEqual(handoff.read_bytes(), b"unpublished artist handoff")

    def test_unexpected_handoff_file_is_refused_before_any_write(self) -> None:
        handoff = self.library / "buildings" / "files" / "artist-handoff.psd"
        handoff.write_bytes(b"unpublished artist handoff")
        self.assert_refused("unexpected files artist-handoff.psd")
        self.assertEqual(handoff.read_bytes(), b"unpublished artist handoff")

    def test_symlink_destination_is_refused_before_any_write(self) -> None:
        outside = self.root / "outside.png"
        outside.write_bytes(b"outside")
        victim = self.library / "interiors" / "files" / "Bitmap" / "library" / "scenery" / "furniture.png"
        original = victim.read_bytes()
        victim.unlink()
        victim.symlink_to(outside)

        def restore() -> None:
            victim.unlink()
            victim.write_bytes(original)

        self.addCleanup(restore)
        self.assert_refused("is a symlink")
        self.assertTrue(victim.is_symlink())

    def test_changed_published_tile_is_refused_before_any_write(self) -> None:
        tiles = sorted((self.library / "terrain-cave" / "files" / "Tiles").rglob("*.tkrtle"))
        self.assertTrue(tiles)
        tiles[0].write_bytes(tiles[0].read_bytes() + b"\n")
        self.assert_refused("changed since it was published")

    def test_unexpected_entry_at_pack_root_is_refused(self) -> None:
        handoff = self.library / "nature-plants" / "artist-note.txt"
        handoff.write_text("keep me")
        self.addCleanup(handoff.unlink)
        self.assert_refused("unexpected entries artist-note.txt")


if __name__ == "__main__":
    unittest.main()
