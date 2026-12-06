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
import json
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
SOURCES = ("build-library.py", "layout.py", "spec.py", "slot_allocation.py", "sprites.json", "terrain.json",
           "slots.json", "library.json", "published-outputs.json")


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
            for name in ("library.json", "slots.json", "published-outputs.json")
        }

    def build(self, *arguments: str) -> subprocess.CompletedProcess:
        return subprocess.run([sys.executable, str(self.builder), *arguments], cwd=self.scenery,
                              capture_output=True, text=True, timeout=120)

    def assert_refused(self, pattern: str, *arguments: str) -> None:
        before = self.published()
        result = self.build(*arguments)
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

    def atlas_stage(self) -> Path:
        """The producer stage: atlas bytes outside content/, as build-sprites/terrain would write."""
        stage = self.root / "atlas-stage"
        for pack in PACKS:
            atlas_dir = self.library / pack / "files" / "Bitmap" / "library" / "scenery"
            target = stage / pack / "files" / "Bitmap" / "library" / "scenery"
            target.mkdir(parents=True, exist_ok=True)
            for path in atlas_dir.glob("*.png"):
                if path.name in {"architecture-archive.png", "nature-archive.png"}:
                    continue
                (target / path.name).write_bytes(path.read_bytes())
        for name in ("sprites.json", "terrain.json"):
            (stage / name).write_bytes((self.scenery / name).read_bytes())
        self.write_stage_records(stage)
        return stage

    def write_stage_records(self, stage: Path) -> None:
        terrain = json.loads((stage / "terrain.json").read_text())
        all_paths = {path.relative_to(stage).as_posix() for path in stage.rglob("*.png")}
        project_to_stage = {relative.split("/files/", 1)[1]: relative for relative in all_paths}
        terrain_paths = {project_to_stage[terrain[key]["file"]] for key in ("outdoor", "cave", "interior")}
        sprites_paths = all_paths - terrain_paths
        for producer, metadata in (("sprites", "sprites.json"), ("terrain", "terrain.json")):
            paths = sprites_paths if producer == "sprites" else terrain_paths
            record = {"schema": "tkr.scenery-producer", "producer": producer,
                      "metadata": {"file": metadata, "sha256": sha(stage / metadata)},
                      "atlases": {relative: {"sha256": sha(stage / relative),
                                             "bytes": (stage / relative).stat().st_size}
                                  for relative in sorted(paths)}}
            (stage / f"{producer}.stage.json").write_text(json.dumps(record, indent=2) + "\n")

    def rehash_stage_atlas(self, stage: Path, relative: str, producer: str) -> None:
        record_path = stage / f"{producer}.stage.json"
        record = json.loads(record_path.read_text())
        record["atlases"][relative] = {"sha256": sha(stage / relative),
                                       "bytes": (stage / relative).stat().st_size}
        record_path.write_text(json.dumps(record, indent=2) + "\n")

    def test_clean_rebuild_from_a_producer_stage(self) -> None:
        stage = self.atlas_stage()
        for pack in PACKS:
            shutil.rmtree(self.library / pack)
        self.assertFalse((self.library / "buildings").exists())
        result = self.build("--atlas-stage", str(stage))
        self.assertEqual(result.returncode, 0, result.stderr)
        for pack in PACKS:
            self.assertTrue((self.library / pack / "pack.json").is_file(), pack)
        after = self.published()
        result = self.build("--atlas-stage", str(stage))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.published(), after)

    def test_changed_valid_atlas_is_published_from_the_stage(self) -> None:
        from PIL import Image

        stage = self.atlas_stage()
        relative = "terrain-outdoor/files/Bitmap/library/scenery/terrain-outdoor.png"
        atlas = stage / relative
        image = Image.open(atlas).convert("RGBA")
        image.putpixel((0, 0), (7, 8, 9, 255))
        image.save(atlas, format="PNG", optimize=True)
        changed = atlas.read_bytes()
        self.rehash_stage_atlas(stage, relative, "terrain")
        result = self.build("--atlas-stage", str(stage))
        self.assertEqual(result.returncode, 0, result.stderr)
        published = self.library / "terrain-outdoor" / "files" / "Bitmap" / "library" / "scenery" / "terrain-outdoor.png"
        self.assertEqual(published.read_bytes(), changed)

    def test_corrupt_staged_atlas_is_refused(self) -> None:
        stage = self.atlas_stage()
        relative = "terrain-outdoor/files/Bitmap/library/scenery/terrain-outdoor.png"
        atlas = stage / relative
        corrupted = bytearray(atlas.read_bytes())
        corrupted[len(corrupted) // 2] ^= 0xFF
        atlas.write_bytes(bytes(corrupted))
        self.rehash_stage_atlas(stage, relative, "terrain")
        self.assert_refused("not a valid PNG", "--atlas-stage", str(stage))
        self.assertEqual((self.library / "terrain-outdoor" / "files" / "Bitmap" / "library" / "scenery"
                          / "terrain-outdoor.png").read_bytes(),
                         (REPO / "content" / "library" / "terrain-outdoor" / "files" / "Bitmap" / "library"
                          / "scenery" / "terrain-outdoor.png").read_bytes())

    def test_mismatched_stage_metadata_is_refused(self) -> None:
        stage = self.atlas_stage()
        sprites = stage / "sprites.json"
        sprites.write_bytes(sprites.read_bytes() + b" ")
        self.assert_refused("staged metadata changed after the producer recorded it", "--atlas-stage", str(stage))

    def test_manifestless_live_pack_with_atlas_name_is_refused(self) -> None:
        stage = self.atlas_stage()
        (self.library / "buildings" / "pack.json").unlink()
        crafted = self.library / "buildings" / "files" / "Bitmap" / "library" / "scenery" / "buildings.png"
        crafted.write_bytes(b"attacker bytes")
        before = self.published()
        result = self.build("--atlas-stage", str(stage))
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertRegex(result.stderr, "no pack.json")
        self.assertEqual(self.published(), before)
        self.assertEqual(crafted.read_bytes(), b"attacker bytes")

    def test_real_sprite_writer_requires_and_uses_an_external_stage(self) -> None:
        import shutil

        mirror = self.root / "producer-mirror"
        scenery = mirror / "media" / "basic-demo" / "workbench" / "scenery"
        scenery.mkdir(parents=True)
        for name in ("build-sprites.py", "layout.py", "spec.py"):
            shutil.copy2(SCENERY / name, scenery / name)
        reference = mirror / "media" / "basic-demo" / "reference"
        reference.symlink_to(REPO / "media" / "basic-demo" / "reference")
        live_library = mirror / "content" / "library"
        stage = self.root / "writer-stage"
        stage.mkdir()

        refused = subprocess.run([sys.executable, str(scenery / "build-sprites.py")], cwd=scenery,
                                 capture_output=True, text=True, timeout=300)
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("refusing to write released packs", refused.stderr)
        self.assertFalse(live_library.exists())

        environment = {**os.environ, "TKR_SCENERY_PACK_ROOT": str(stage)}
        written = subprocess.run([sys.executable, str(scenery / "build-sprites.py")], cwd=scenery,
                                 env=environment, capture_output=True, text=True, timeout=300)
        self.assertEqual(written.returncode, 0, written.stderr)
        self.assertTrue((stage / "sprites.stage.json").is_file())
        self.assertTrue((stage / "sprites.json").is_file())
        self.assertTrue(list(stage.glob("*/files/Bitmap/library/scenery/*.png")))
        self.assertFalse(live_library.exists())

    def test_hand_edited_library_manifest_is_refused(self) -> None:
        library = self.scenery / "library.json"
        original = library.read_bytes()
        edited = original + b"\n"
        library.write_bytes(edited)
        self.addCleanup(library.write_bytes, original)
        self.assert_refused("changed since its previous published bytes")
        self.assertEqual(library.read_bytes(), edited)

    def test_reformatted_slot_ledger_is_preserved(self) -> None:
        slots = self.scenery / "slots.json"
        original = slots.read_bytes()
        import json

        reformatted = (json.dumps(json.loads(original), indent=4) + "\n").encode()
        self.assertNotEqual(reformatted, original)
        slots.write_bytes(reformatted)
        self.addCleanup(slots.write_bytes, original)
        result = self.build()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(slots.read_bytes(), reformatted)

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
