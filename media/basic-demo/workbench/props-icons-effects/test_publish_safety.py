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
        shutil.copy2(WORKBENCH / "candidates" / "published-pixel-approvals.json",
                     mirror / "candidates" / "published-pixel-approvals.json")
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
        module.ART_APPROVALS = mirror / "candidates" / "published-pixel-approvals.json"
        module.derived_outputs.CANDIDATES = mirror / "candidates"
        module.derived_outputs.MANIFEST = mirror / "candidates" / "derived-outputs.json"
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

        pack = self.library / "world-props-additions"
        atlas = pack / "files" / "Bitmap" / "library" / "props" / "world-props-additions.png"
        manifest = pack / "pack.json"
        original, original_manifest = atlas.read_bytes(), manifest.read_bytes()
        image = Image.open(atlas).convert("RGBA")
        pixel = image.getpixel((0, 0))
        image.putpixel((0, 0), (pixel[0] ^ 255, pixel[1] ^ 255, pixel[2] ^ 255, pixel[3] ^ 255))
        image.save(atlas, format="PNG")
        changed = atlas.read_bytes()
        document = json.loads(original_manifest)
        record = next(item for item in document["files"] if item["path"] == "Bitmap/library/props/world-props-additions.png")
        record["sha256"] = hashlib.sha256(changed).hexdigest()
        record["bytes"] = len(changed)
        manifest.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n")
        self.addCleanup(atlas.write_bytes, original)
        self.addCleanup(manifest.write_bytes, original_manifest)
        self.assert_refused("rebuilt pixels differ from published artwork; review the art change")


    def test_png_reuse_rejects_animation_bit_depth_and_bad_crc(self) -> None:
        import struct
        import zlib
        from io import BytesIO
        from PIL import Image

        atlas = self.library / "world-props-additions" / "files" / "Bitmap/library/props/world-props-additions.png"
        original = atlas.read_bytes()

        def chunk(kind: bytes, data: bytes) -> bytes:
            body = kind + data
            return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

        signature = b"\x89PNG\r\n\x1a\n"
        ihdr_rgba8 = chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 6, 0, 0, 0))
        idat = chunk(b"IDAT", zlib.compress(bytes((0, 0, 0, 0, 0))))
        iend = chunk(b"IEND", b"")
        apng = signature + ihdr_rgba8 + chunk(b"acTL", struct.pack(">II", 2, 0)) + idat + iend
        rgba16 = signature + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 16, 6, 0, 0, 0)) \
            + chunk(b"IDAT", zlib.compress(bytes(9))) + iend
        unknown_critical = signature + ihdr_rgba8 + chunk(b"ABCD", b"\x00") + idat + iend
        corrupted = bytearray(signature + ihdr_rgba8 + idat + iend)
        corrupted[len(signature) + len(ihdr_rgba8) + len(idat) - 1] ^= 1
        generation = BytesIO()
        Image.new("RGBA", (1, 1), (0, 0, 0, 0)).save(generation, format="PNG")
        self.addCleanup(atlas.write_bytes, original)
        for label, invalid in (("APNG", apng), ("16-bit RGBA", rgba16),
                               ("unknown critical chunk", unknown_critical), ("bad CRC", bytes(corrupted))):
            with self.subTest(label=label):
                atlas.write_bytes(invalid)
                with self.assertRaisesRegex(self.module.PublishError, "cannot validate and compare"):
                    self.module.preserve_published_png_bytes(atlas, generation.getvalue(), published_bytes=invalid)

    def test_pixel_change_requires_matching_old_new_digest_approval(self) -> None:
        from PIL import Image

        atlas = self.library / "world-props-additions" / "files" / "Bitmap/library/props/world-props-additions.png"
        original = atlas.read_bytes()
        image = Image.open(atlas).convert("RGBA")
        pixel = image.getpixel((0, 0))
        image.putpixel((0, 0), (pixel[0] ^ 255, pixel[1], pixel[2], pixel[3]))
        changed = self.module.png_bytes(image)
        old_digest, new_digest = hashlib.sha256(original).hexdigest(), hashlib.sha256(changed).hexdigest()
        self.addCleanup(atlas.write_bytes, original)
        approval = {"fromSha256": old_digest, "toSha256": new_digest, "note": "reviewed color change"}
        with self.assertRaisesRegex(self.module.PublishError, "approve exact old/new digests"):
            self.module.preserve_published_png_bytes(
                atlas, changed, published_bytes=original, approval={**approval, "fromSha256": "0" * 64})
        accepted, consumed = self.module.preserve_published_png_bytes(
            atlas, changed, published_bytes=original, approval=approval)
        self.assertEqual(accepted, changed)
        self.assertTrue(consumed)
        atlas.write_bytes(changed)
        replay = image.copy()
        pixel = replay.getpixel((1, 0))
        replay.putpixel((1, 0), (pixel[0], pixel[1] ^ 255, pixel[2], pixel[3]))
        later_change = self.module.png_bytes(replay)
        with self.assertRaisesRegex(self.module.PublishError, "approve exact old/new digests"):
            self.module.preserve_published_png_bytes(atlas, later_change, published_bytes=changed, approval=approval)

    def test_absent_pack_snapshot_uses_generated_bytes_without_reopening_path(self) -> None:
        from io import BytesIO
        from PIL import Image

        path = self.library / "missing-pack" / "files" / "absent.png"
        generated = BytesIO()
        Image.new("RGBA", (1, 1), (1, 2, 3, 4)).save(generated, format="PNG")
        generated_bytes = generated.getvalue()
        temporary = BytesIO()
        Image.new("RGBA", (1, 1), (4, 3, 2, 1)).save(temporary, format="PNG")
        path.parent.mkdir(parents=True)
        path.write_bytes(temporary.getvalue())
        try:
            self.assertEqual(
                self.module.preserve_published_png_bytes(path, generated_bytes, published_bytes=None),
                (generated_bytes, False))
        finally:
            path.unlink()
            path.parent.rmdir()
            path.parent.parent.rmdir()

    def test_ancillary_png_chunks_are_accepted_and_original_bytes_kept(self) -> None:
        import struct
        import zlib

        atlas = self.library / "world-props-additions" / "files" / "Bitmap/library/props/world-props-additions.png"
        plain = atlas.read_bytes()
        body = b"tEXt" + b"Comment\x00reviewed"
        text = struct.pack(">I", len(body) - 4) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
        insert_at = 8 + 12 + 13  # after the signature and IHDR chunk
        annotated = plain[:insert_at] + text + plain[insert_at:]
        self.assertEqual(
            self.module.preserve_published_png_bytes(atlas, plain, published_bytes=annotated), (annotated, False))

    def test_suggested_palette_chunk_is_accepted_only_when_legal(self) -> None:
        import struct
        import zlib

        atlas = self.library / "world-props-additions" / "files" / "Bitmap/library/props/world-props-additions.png"
        plain = atlas.read_bytes()

        def plte(entries: bytes) -> bytes:
            body = b"PLTE" + entries
            return struct.pack(">I", len(entries)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

        after_ihdr = 8 + 12 + 13
        idat_start = plain.index(b"IDAT") - 4
        after_first_idat = idat_start + 12 + struct.unpack_from(">I", plain, idat_start)[0]
        legal = plain[:after_ihdr] + plte(bytes(range(9))) + plain[after_ihdr:]
        repeated = plain[:after_ihdr] + plte(bytes(6)) + plain[after_ihdr:]  # equal RGB entries are legal PNG
        for accepted in (legal, repeated):
            self.assertEqual(
                self.module.preserve_published_png_bytes(atlas, plain, published_bytes=accepted), (accepted, False))
        invalid = {
            "empty": plain[:after_ihdr] + plte(b"") + plain[after_ihdr:],
            "partial triplet": plain[:after_ihdr] + plte(b"\x00\x01\x02\x03") + plain[after_ihdr:],
            "over 256 entries": plain[:after_ihdr] + plte(bytes(771)) + plain[after_ihdr:],
            "after IDAT": plain[:after_first_idat] + plte(bytes(range(9))) + plain[after_first_idat:],
            "second PLTE": plain[:after_ihdr] + plte(bytes(range(9))) + plte(bytes(range(9, 18))) + plain[after_ihdr:],
        }
        for label, data in invalid.items():
            with self.subTest(label=label):
                with self.assertRaisesRegex(self.module.PublishError, "cannot validate and compare"):
                    self.module.preserve_published_png_bytes(atlas, plain, published_bytes=data)

    def test_clean_builder_run_publishes_a_missing_traditional_extras_pack(self) -> None:
        pack = self.library / "traditional-extras"
        saved = {key: path.read_bytes() for key, path in (
            ("clips", self.mirror / "clips.json"),
            ("record", self.mirror / "candidates" / "published-outputs.json"),
            ("ledger", self.mirror / "candidates" / "published-pixel-approvals.json"))}
        backup = self.root / "content-before-clean-run"
        shutil.copytree(self.root / "content", backup, symlinks=True)

        def restore() -> None:
            shutil.rmtree(self.root / "content")
            shutil.copytree(backup, self.root / "content", symlinks=True)
            shutil.rmtree(backup)
            (self.mirror / "clips.json").write_bytes(saved["clips"])
            (self.mirror / "candidates" / "published-outputs.json").write_bytes(saved["record"])
            (self.mirror / "candidates" / "published-pixel-approvals.json").write_bytes(saved["ledger"])

        self.addCleanup(restore)
        published = (pack / "files" / "Bitmap/library/props/traditional-extras.png").read_bytes()
        shutil.rmtree(pack)
        self.module.main()
        rebuilt = (pack / "files" / "Bitmap/library/props/traditional-extras.png").read_bytes()
        self.assertTrue((pack / "pack.json").is_file())
        self.assertEqual(self.module._validated_still_rgba_png(rebuilt).tobytes(),
                         self.module._validated_still_rgba_png(published).tobytes())
        manifest = json.loads((pack / "pack.json").read_bytes())
        listed = {record["path"]: record["sha256"] for record in manifest["files"]}
        self.assertEqual(listed["Bitmap/library/props/traditional-extras.png"], hashlib.sha256(rebuilt).hexdigest())

    def test_approval_revocation_cannot_self_authorize_staged_art(self) -> None:
        from publish_guard import Publication, PublishError

        atlas = self.library / "world-props-additions" / "files/Bitmap/library/props/world-props-additions.png"
        ledger = self.mirror / "candidates/published-pixel-approvals.json"
        original_art, original_ledger = atlas.read_bytes(), ledger.read_bytes()
        staged_art = original_art + b"approved output"
        approved = json.loads(original_ledger)
        approved["approvals"]["world-props-additions/files/Bitmap/library/props/world-props-additions.png"] = {
            "fromSha256": hashlib.sha256(original_art).hexdigest(),
            "toSha256": hashlib.sha256(staged_art).hexdigest(),
            "note": "reviewed update",
        }
        approved_bytes = (json.dumps(approved, indent=2) + "\n").encode()
        consumed = json.loads(approved_bytes)
        consumed["approvals"] = {}
        consumed_bytes = (json.dumps(consumed, indent=2) + "\n").encode()
        ledger.write_bytes(approved_bytes)
        self.addCleanup(atlas.write_bytes, original_art)
        self.addCleanup(ledger.write_bytes, original_ledger)

        with Publication(self.root, self.library) as publication:
            publication.stage_file(atlas, staged_art, prior_sha256=hashlib.sha256(original_art).hexdigest(),
                                   label="published artwork")
            publication.stage_file(ledger, consumed_bytes, prior_sha256=hashlib.sha256(approved_bytes).hexdigest(),
                                   label="published pixel approvals", require_exact_prior=True)
            ledger.write_bytes(consumed_bytes)
            with self.assertRaisesRegex(PublishError, "changed since its previous published bytes"):
                publication.commit()
        self.assertEqual(atlas.read_bytes(), original_art)
        self.assertEqual(ledger.read_bytes(), consumed_bytes)

    def test_valid_pack_swap_after_pixel_read_is_not_overwritten(self) -> None:

        pack = self.library / "traditional-extras"
        atlas = pack / "files" / "Bitmap/library/props/traditional-extras.png"
        manifest = pack / "pack.json"
        original_atlas, original_manifest = atlas.read_bytes(), manifest.read_bytes()
        before = self.published()
        real_preserve = self.module.preserve_published_png_bytes
        swapped_atlas: bytes | None = None

        def preserve_then_install_new_pack(path: Path, generated: bytes, **kwargs) -> bytes:
            nonlocal swapped_atlas
            result = real_preserve(path, generated, **kwargs)
            if swapped_atlas is None:
                from PIL import Image

                image = Image.open(atlas).convert("RGBA")
                pixel = image.getpixel((0, 0))
                image.putpixel((0, 0), (pixel[0], pixel[1], pixel[2] ^ 255, pixel[3]))
                image.save(atlas, format="PNG")
                swapped_atlas = atlas.read_bytes()
                document = json.loads(manifest.read_bytes())
                record = next(item for item in document["files"] if item["path"] == "Bitmap/library/props/traditional-extras.png")
                record["sha256"] = hashlib.sha256(swapped_atlas).hexdigest()
                record["bytes"] = len(swapped_atlas)
                manifest.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n")
            return result

        self.module.preserve_published_png_bytes = preserve_then_install_new_pack
        self.addCleanup(setattr, self.module, "preserve_published_png_bytes", real_preserve)
        self.addCleanup(atlas.write_bytes, original_atlas)
        self.addCleanup(manifest.write_bytes, original_manifest)
        with self.assertRaisesRegex(self.module.PublishError, "changed since the artwork snapshot was read"):
            self.module.main()
        self.assertEqual(atlas.read_bytes(), swapped_atlas)
        after = self.published()
        changed_keys = {
            "content/library/traditional-extras/files/Bitmap/library/props/traditional-extras.png",
            "content/library/traditional-extras/pack.json",
        }
        self.assertEqual({key: value for key, value in after.items() if key not in changed_keys},
                         {key: value for key, value in before.items() if key not in changed_keys})
    def test_rebuild_preserves_original_png_bytes_after_same_pixel_reencode(self) -> None:
        from io import BytesIO
        from PIL import Image

        atlas = self.library / "world-props-additions" / "files" / "Bitmap/library/props/world-props-additions.png"
        original = atlas.read_bytes()
        before = self.published()
        alternate = BytesIO()
        Image.open(atlas).convert("RGBA").save(alternate, format="PNG", compress_level=0)
        alternate_bytes = alternate.getvalue()
        self.assertNotEqual(alternate_bytes, original)
        real_preserve = self.module.preserve_published_png_bytes
        observed = False

        def reencode_then_restore(path: Path, generated: bytes, **kwargs) -> tuple[bytes, bool]:
            nonlocal observed
            if path == atlas and not observed:
                observed = True
                path.write_bytes(alternate_bytes)
                try:
                    return real_preserve(path, generated, **kwargs)
                finally:
                    path.write_bytes(original)
            return real_preserve(path, generated, **kwargs)

        self.module.preserve_published_png_bytes = reencode_then_restore
        self.addCleanup(setattr, self.module, "preserve_published_png_bytes", real_preserve)
        self.addCleanup(atlas.write_bytes, original)
        self.module.main()
        self.assertTrue(observed)
        self.assertEqual(self.published(), before)

    def test_pixel_approval_ledger_is_consumed_once(self) -> None:
        from PIL import Image

        pack = self.library / "world-props-additions"
        atlas = pack / "files/Bitmap/library/props/world-props-additions.png"
        manifest = pack / "pack.json"
        ledger = self.mirror / "candidates/published-pixel-approvals.json"
        original_atlas, original_manifest, original_ledger = atlas.read_bytes(), manifest.read_bytes(), ledger.read_bytes()
        source = Image.open(self.mirror / "candidates/world-props-1/world-props-additions.png").convert("RGBA")
        assets = json.loads((self.mirror / "candidates/world-props-1/assets.json").read_text())
        generated_image = source.copy()
        for asset in assets:
            if asset["id"] in {"stone-well", "wooden-cart"}:
                x, y, width, height = asset["rect"]
                generated_image.paste((0, 0, 0, 0), (x, y, x + width, y + height))
        generated = self.module.png_bytes(generated_image)
        image = Image.open(atlas).convert("RGBA")
        pixel = image.getpixel((0, 0))
        image.putpixel((0, 0), (pixel[0] ^ 255, pixel[1], pixel[2], pixel[3]))
        changed = self.module.png_bytes(image)
        document = json.loads(original_manifest)
        record = next(item for item in document["files"] if item["path"] == "Bitmap/library/props/world-props-additions.png")
        record["sha256"], record["bytes"] = hashlib.sha256(changed).hexdigest(), len(changed)
        changed_manifest = (json.dumps(document, ensure_ascii=False, indent=2) + "\n").encode()
        key = "world-props-additions/files/Bitmap/library/props/world-props-additions.png"
        approvals = json.loads(original_ledger)
        approvals["approvals"][key] = {
            "fromSha256": hashlib.sha256(changed).hexdigest(),
            "toSha256": hashlib.sha256(generated).hexdigest(),
            "note": "Reviewed pixel update",
        }
        approved = (json.dumps(approvals, indent=2) + "\n").encode()
        self.addCleanup(atlas.write_bytes, original_atlas)
        self.addCleanup(manifest.write_bytes, original_manifest)
        self.addCleanup(ledger.write_bytes, original_ledger)
        atlas.write_bytes(changed)
        manifest.write_bytes(changed_manifest)
        ledger.write_bytes(approved)
        self.module.main()
        self.assertEqual(atlas.read_bytes(), generated)
        self.assertNotIn(key, json.loads(ledger.read_bytes())["approvals"])

        consumed_ledger, after_success = ledger.read_bytes(), self.published()
        atlas.write_bytes(changed)
        manifest.write_bytes(changed_manifest)
        self.assert_refused("rebuilt pixels differ from published artwork")
        self.assertEqual(ledger.read_bytes(), consumed_ledger)
        self.assertEqual(self.published(), after_success | {
            "content/library/world-props-additions/files/Bitmap/library/props/world-props-additions.png":
                ("file", hashlib.sha256(changed).hexdigest()),
            "content/library/world-props-additions/pack.json":
                ("file", hashlib.sha256(changed_manifest).hexdigest()),
        })


    def test_approval_ledger_symlink_is_refused_before_publication(self) -> None:
        ledger = self.mirror / "candidates/published-pixel-approvals.json"
        external = self.root / "external-approvals.json"
        original = ledger.read_bytes()
        external.write_bytes(original)
        ledger.unlink()
        ledger.symlink_to(external)
        self.addCleanup(ledger.write_bytes, original)
        self.addCleanup(ledger.unlink)
        self.assert_refused("is a symlink")

    def test_missing_published_atlas_in_existing_pack_is_refused(self) -> None:
        pack = self.library / "traditional-extras"
        atlas = pack / "files/Bitmap/library/props/traditional-extras.png"
        manifest = pack / "pack.json"
        original_atlas, original_manifest = atlas.read_bytes(), manifest.read_bytes()
        document = json.loads(original_manifest)
        document["files"] = [record for record in document["files"]
                             if record["path"] != "Bitmap/library/props/traditional-extras.png"]
        manifest.write_text(json.dumps(document, ensure_ascii=False, indent=2) + "\n")
        atlas.unlink()
        self.addCleanup(atlas.write_bytes, original_atlas)
        self.addCleanup(manifest.write_bytes, original_manifest)
        self.assert_refused("existing pack does not publish atlas")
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
