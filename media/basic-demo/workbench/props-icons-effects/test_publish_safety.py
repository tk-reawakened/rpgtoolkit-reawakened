#!/usr/bin/env python3
"""Fail-closed publication tests for the props/icons/effects builder.

Each test runs the real builder against a mirror workspace (its own content/, scripts and
candidate art, with node_modules linked read-only). A refusal must leave every published byte
exactly as it was, including unrelated packs, clips.json and the family manifest.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

WORKBENCH = Path(__file__).resolve().parent
REPO = WORKBENCH.parents[3]
RETIRED_PACKS = ("archived-vehicles", "archived-street-props", "archived-lighting")


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def load_builder():
    sys.path.insert(0, str(WORKBENCH))
    spec = importlib.util.spec_from_file_location("builder_under_test", WORKBENCH / "build_icons_effects.py")
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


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


class PropsPublicationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.temporary = tempfile.TemporaryDirectory()
        root = Path(cls.temporary.name)
        cls.root = root
        (root / "node_modules").symlink_to(REPO / "node_modules")
        mirror = root / "media" / "basic-demo" / "workbench" / "props-icons-effects"
        mirror.mkdir(parents=True)
        shutil.copytree(WORKBENCH / "candidates", mirror / "candidates")
        for name in ("write-animations.mjs", "pack_assets.mjs"):
            shutil.copy2(WORKBENCH / name, mirror / name)
        shutil.copy2(WORKBENCH / "clips.json", mirror / "clips.json")
        references = ["media/basic-demo/reference/street-props-a.png",
                      "media/basic-demo/reference/street-props-b.png",
                      "media/basic-demo/Bitmap/epic-33-street-props-atlas.png"]
        for relative in references:
            target = root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(REPO / relative, target)
        library = root / "content" / "library"
        library.mkdir(parents=True)
        for pack in (*RETIRED_PACKS, "item-icons", "combat-effects", "world-props-additions", "traditional-extras"):
            shutil.copytree(REPO / "content" / "library" / pack, library / pack)
        shutil.copy2(REPO / "content" / "library" / "archived-art.family.json", library / "archived-art.family.json")
        shutil.copytree(REPO / "content" / "theme" / "demo-theme-props", root / "content" / "theme" / "demo-theme-props")

        module = load_builder()
        module.HERE = mirror
        module.ROOT = root
        module.CONTENT = library
        module.THEME_CONTENT = root / "content" / "theme"
        module.CANDIDATES = mirror / "candidates"
        cls.module = module
        cls.mirror = mirror
        cls.library = library
        cls.addClassCleanup(cls.temporary.cleanup)

    def published(self) -> dict[str, tuple[str, str]]:
        return {"content/" + key: value for key, value in snapshot(self.root / "content").items()} | {
            "workbench/clips.json": ("file", sha(self.mirror / "clips.json")),
            "workbench/published-outputs.json": ("file", sha(self.mirror / "candidates" / "published-outputs.json")),
        }

    def assert_refused(self, pattern: str) -> None:
        before = self.published()
        with self.assertRaisesRegex(self.module.PublishError, pattern):
            self.module.main()
        self.assertEqual(self.published(), before)
        self.assertEqual(list((self.library).glob(".publish-*")), [])

    def test_genuine_rebuild_keeps_every_published_byte(self) -> None:
        before = self.published()
        self.module.main()
        self.assertEqual(self.published(), before)
        self.assertEqual(list(self.library.glob(".publish-*")), [])
        self.assertTrue((self.library / "item-icons" / "pack.json").is_file())
        self.assertTrue((self.root / "content" / "theme" / "demo-theme-props" / "pack.json").is_file())

    def test_rebuild_preserves_approved_png_bytes_across_encoders(self) -> None:
        from io import BytesIO
        from PIL import Image

        before = self.published()
        original_encoder = self.module.png_bytes

        def alternate_encoder(image: Image.Image) -> bytes:
            output = BytesIO()
            image.save(output, format="PNG", compress_level=0)
            return output.getvalue()

        self.module.png_bytes = alternate_encoder
        self.addCleanup(setattr, self.module, "png_bytes", original_encoder)
        self.module.main()
        self.assertEqual(self.published(), before)

    def test_pixel_changed_published_atlas_requires_review(self) -> None:
        from PIL import Image

        atlas = self.library / "world-props-additions" / "files" / "Bitmap" / "library" / "props" / "world-props-additions.png"
        original = atlas.read_bytes()
        image = Image.open(atlas).convert("RGBA")
        pixel = image.getpixel((0, 0))
        image.putpixel((0, 0), (pixel[0] ^ 255, pixel[1] ^ 255, pixel[2] ^ 255, pixel[3] ^ 255))
        image.save(atlas, format="PNG")
        self.addCleanup(atlas.write_bytes, original)
        self.assert_refused("rebuilt pixels differ from published artwork; review the art change")

    def test_unexpected_handoff_file_is_refused_before_any_write(self) -> None:
        handoff = self.library / "traditional-extras" / "files" / "artist-handoff.psd"
        handoff.write_bytes(b"unpublished artist handoff")
        self.addCleanup(handoff.unlink)
        self.assert_refused("unexpected files artist-handoff.psd")
        self.assertEqual(handoff.read_bytes(), b"unpublished artist handoff")

    def test_symlink_destination_is_refused_before_any_write(self) -> None:
        outside = self.root / "outside-icon.png"
        outside.write_bytes(b"not an icon")
        victim = self.library / "item-icons" / "files" / "Bitmap" / "library" / "icons" / "potion-health.png"
        original = victim.read_bytes()
        victim.unlink()
        victim.symlink_to(outside)

        def restore() -> None:
            victim.unlink()
            victim.write_bytes(original)

        self.addCleanup(restore)
        self.assert_refused("is a symlink")
        self.assertTrue(victim.is_symlink())

    def test_altered_derived_icon_is_refused_before_any_write(self) -> None:
        from PIL import Image

        icon = self.mirror / "candidates" / "icons-1" / "icons" / "potion-health.png"
        original = icon.read_bytes()
        image = Image.open(icon).convert("RGBA")
        image.putpixel((0, 0), (1, 2, 3, 255))
        image.save(icon, format="PNG", optimize=True)
        self.addCleanup(icon.write_bytes, original)
        self.assert_refused("changed since its reviewed digest")
        self.assertNotEqual(icon.read_bytes(), original)

    def test_hand_edited_clips_json_is_refused_before_any_write(self) -> None:
        clips = self.mirror / "clips.json"
        original = clips.read_bytes()
        edited = original.replace(b'"canvas": [\n    48,\n    48\n  ]', b'"canvas": [\n    47,\n    48\n  ]')
        self.assertNotEqual(edited, original)
        clips.write_bytes(edited)
        self.addCleanup(clips.write_bytes, original)
        self.assert_refused("changed since its previous published bytes")
        self.assertEqual(clips.read_bytes(), edited)

    def test_publishes_the_verified_snapshot_not_a_swapped_file(self) -> None:
        from PIL import Image

        import derived_outputs

        icon = self.mirror / "candidates" / "icons-1" / "icons" / "potion-health.png"
        original = icon.read_bytes()
        image = Image.open(icon).convert("RGBA")
        image.putpixel((0, 0), (9, 9, 9, 255))
        swapped = self.mirror / "candidates" / "icons-1" / "icons" / "swapped.png"
        image.save(swapped, format="PNG")
        swapped_bytes = swapped.read_bytes()
        swapped.unlink()
        real_verify = derived_outputs.verify

        def verify_then_swap(*args, **kwargs):
            result = real_verify(*args, **kwargs)
            icon.write_bytes(swapped_bytes)
            return result

        published_icon = self.library / "item-icons" / "files" / "Bitmap" / "library" / "icons" / "potion-health.png"
        derived_outputs.verify = verify_then_swap
        self.addCleanup(setattr, derived_outputs, "verify", real_verify)
        self.addCleanup(icon.write_bytes, original)
        self.module.main()
        self.assertEqual(published_icon.read_bytes(), original)
        self.assertEqual(icon.read_bytes(), swapped_bytes)

    def test_changed_reviewed_digest_needs_a_new_approval(self) -> None:
        import derived_outputs

        candidates = self.mirror / "candidates"
        manifest = candidates / "derived-outputs.json"
        original_manifest = manifest.read_bytes()
        icon = candidates / "icons-1" / "icons" / "action-guard.png"
        original_icon = icon.read_bytes()
        changed = original_icon + b"\x00"
        icon.write_bytes(changed)
        self.addCleanup(icon.write_bytes, original_icon)
        self.addCleanup(manifest.write_bytes, original_manifest)
        derived = {}
        for relative, _source in derived_outputs.expected_outputs():
            data = (candidates / relative).read_bytes()
            derived[relative] = original_icon if relative.endswith("action-guard.png") else data
        with self.assertRaisesRegex(self.module.PublishError, "explicit approval note"):
            derived_outputs.write_manifest(candidates, manifest, derived=derived)
        self.assertEqual(manifest.read_bytes(), original_manifest)
        derived_outputs.write_manifest(candidates, manifest, derived=derived,
                                       approvals={"icons-1/icons/action-guard.png": "owner approved new Guard pixels"})
        entry = next(item for item in json.loads(manifest.read_text())["outputs"]
                     if item["path"] == "icons-1/icons/action-guard.png")
        self.assertEqual(entry["sha256"], hashlib.sha256(changed).hexdigest())
        self.assertEqual(entry["note"], "reviewed digest: owner approved new Guard pixels")

    def test_replacing_reviewed_bytes_needs_approval_even_if_reproduced(self) -> None:
        import derived_outputs

        candidates = self.mirror / "candidates"
        manifest = candidates / "derived-outputs.json"
        original_manifest = manifest.read_bytes()
        icon = candidates / "icons-1" / "icons" / "action-guard.png"
        original_icon = icon.read_bytes()
        replacement = original_icon + b"\x00"
        icon.write_bytes(replacement)
        self.addCleanup(icon.write_bytes, original_icon)
        self.addCleanup(manifest.write_bytes, original_manifest)
        derived = {}
        for relative, _source in derived_outputs.expected_outputs():
            derived[relative] = replacement if relative.endswith("action-guard.png") else (candidates / relative).read_bytes()
        with self.assertRaisesRegex(self.module.PublishError, "even if the recipe now reproduces"):
            derived_outputs.write_manifest(candidates, manifest, derived=derived)
        derived_outputs.write_manifest(candidates, manifest, derived=derived,
                                       approvals={"icons-1/icons/action-guard.png": "owner approved the reproduced Guard"})
        entry = next(item for item in json.loads(manifest.read_text())["outputs"]
                     if item["path"] == "icons-1/icons/action-guard.png")
        self.assertEqual(entry["lineage"], "reproduced")
        self.assertEqual(entry["approvalNote"], "reviewed digest: owner approved the reproduced Guard")
        derived_outputs.write_manifest(candidates, manifest, derived=derived)
        again = next(item for item in json.loads(manifest.read_text())["outputs"]
                     if item["path"] == "icons-1/icons/action-guard.png")
        self.assertEqual(again["approvalNote"], "reviewed digest: owner approved the reproduced Guard")
        # A different reproducible replacement is new bytes, so the old approval must not carry over.
        replacement2 = replacement + b"\x01"
        icon.write_bytes(replacement2)
        derived["icons-1/icons/action-guard.png"] = replacement2
        with self.assertRaisesRegex(self.module.PublishError, "previously reviewed or approved bytes changed"):
            derived_outputs.write_manifest(candidates, manifest, derived=derived)
        derived_outputs.write_manifest(candidates, manifest, derived=derived,
                                       approvals={"icons-1/icons/action-guard.png": "owner approved the second replacement"})
        latest = next(item for item in json.loads(manifest.read_text())["outputs"]
                      if item["path"] == "icons-1/icons/action-guard.png")
        self.assertEqual(latest["sha256"], hashlib.sha256(replacement2).hexdigest())
        self.assertEqual(latest["approvalNote"], "reviewed digest: owner approved the second replacement")

    def test_notice_follows_the_manifest_lineage(self) -> None:
        candidates = self.mirror / "candidates"
        manifest = candidates / "derived-outputs.json"
        original_manifest = manifest.read_bytes()
        document = json.loads(original_manifest)
        entry = next(item for item in document["outputs"] if item["path"] == "icons-1/icons/action-guard.png")
        entry["lineage"] = "reproduced"
        entry.pop("note", None)
        manifest.write_text(json.dumps(document, indent=2) + "\n")
        before = self.published()
        affected = [self.library / "item-icons" / "files" / "Notices" / "item-icons.md",
                    self.library / "item-icons" / "pack.json",
                    self.library / "archived-art.family.json"]
        saved = {path: path.read_bytes() for path in affected}
        try:
            self.module.main()
            notice = (self.library / "item-icons" / "files" / "Notices" / "item-icons.md").read_text()
            pack = json.loads((self.library / "item-icons" / "pack.json").read_text())
            self.assertNotIn("reviewed-icon", notice)
            self.assertNotIn("reviewed bytes", notice)
            source = next(item["source"] for item in pack["files"]
                          if item["path"] == "Bitmap/library/icons/action-guard.png")
            self.assertEqual(source, "generated-icons")
        finally:
            manifest.write_bytes(original_manifest)
            for path, data in saved.items():
                path.write_bytes(data)
        self.assertEqual(self.published(), before)

    def test_review_note_survives_recipe_catching_up(self) -> None:
        import derived_outputs

        candidates = self.mirror / "candidates"
        manifest = candidates / "derived-outputs.json"
        original_manifest = manifest.read_bytes()
        icon = candidates / "icons-1" / "icons" / "action-guard.png"
        original_icon = icon.read_bytes()
        self.addCleanup(icon.write_bytes, original_icon)
        self.addCleanup(manifest.write_bytes, original_manifest)
        document = json.loads(original_manifest)
        entry = next(item for item in document["outputs"] if item["path"] == "icons-1/icons/action-guard.png")
        self.assertEqual(entry["lineage"], "reviewed-digest")
        historical = entry["note"]
        derived = {}
        for relative, _source in derived_outputs.expected_outputs():
            data = (candidates / relative).read_bytes()
            derived[relative] = data  # the recipe now reproduces every current byte
        derived_outputs.write_manifest(candidates, manifest, derived=derived)
        caught_up = next(item for item in json.loads(manifest.read_text())["outputs"]
                         if item["path"] == "icons-1/icons/action-guard.png")
        self.assertEqual(caught_up["lineage"], "reproduced")
        self.assertEqual(caught_up["approvalNote"], historical)
        replacement = original_icon + b"\x02"
        icon.write_bytes(replacement)
        derived["icons-1/icons/action-guard.png"] = replacement
        with self.assertRaisesRegex(self.module.PublishError, "previously reviewed or approved bytes changed"):
            derived_outputs.write_manifest(candidates, manifest, derived=derived)
        derived_outputs.write_manifest(candidates, manifest, derived=derived,
                                       approvals={"icons-1/icons/action-guard.png": "owner approved after the review"})
        latest = next(item for item in json.loads(manifest.read_text())["outputs"]
                      if item["path"] == "icons-1/icons/action-guard.png")
        self.assertEqual(latest["approvalNote"], "reviewed digest: owner approved after the review")

    def test_derived_outputs_are_bound_and_honest(self) -> None:
        import derived_outputs

        candidates = self.mirror / "candidates"
        manifest = json.loads((candidates / "derived-outputs.json").read_text())
        derived_outputs.verify(candidates)
        lineages = {entry["path"]: entry["lineage"] for entry in manifest["outputs"]}
        self.assertEqual(len(lineages), 75)
        self.assertEqual(lineages["icons-1/icons/action-guard.png"], "reviewed-digest")
        self.assertIn("reviewed digest", next(
            entry["note"] for entry in manifest["outputs"] if entry["path"] == "icons-1/icons/action-guard.png"))
        self.assertEqual({value for value in lineages.values()}, {"reproduced", "reviewed-digest"})


if __name__ == "__main__":
    unittest.main()
