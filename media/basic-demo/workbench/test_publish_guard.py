#!/usr/bin/env python3
"""The publication guard refuses unowned content before it writes anything, and rolls back."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

WORKBENCH = Path(__file__).resolve().parent
import sys

sys.path.insert(0, str(WORKBENCH))
from publish_guard import Publication, PublishError, inspect_file, inspect_pack  # noqa: E402


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_pack(folder: Path, pack_id: str, files: dict[str, bytes]) -> None:
    (folder / "files").mkdir(parents=True)
    records = []
    for relative, data in files.items():
        target = folder / "files" / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        records.append({"path": relative, "sha256": hashlib.sha256(data).hexdigest()})
    document = {"schema": "tkr.content-pack", "schemaVersion": 1, "id": pack_id,
                "version": "1.0.0", "kind": "library", "files": records}
    (folder / "pack.json").write_text(json.dumps(document, indent=2) + "\n")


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


class PublicationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.library = self.root / "content" / "library"
        self.library.mkdir(parents=True)
        self.alpha = self.library / "alpha"
        self.beta = self.library / "beta"
        write_pack(self.alpha, "alpha", {"Bitmap/a.png": b"published alpha"})
        write_pack(self.beta, "beta", {"Bitmap/b.png": b"published beta"})
        self.addCleanup(self.temporary.cleanup)

    def stage(self, publication: Publication, pack: Path, pack_id: str, files: dict[str, bytes]) -> None:
        records = [{"path": name, "sha256": hashlib.sha256(data).hexdigest()} for name, data in files.items()]
        document = {"schema": "tkr.content-pack", "schemaVersion": 1, "id": pack_id,
                    "version": "1.0.0", "kind": "library", "files": records}
        payload = {"files/" + name: data for name, data in files.items()}
        payload["pack.json"] = (json.dumps(document, indent=2) + "\n").encode()
        publication.stage_bytes(pack, pack_id, payload)

    def test_unexpected_file_in_any_pack_refuses_before_any_write(self) -> None:
        (self.beta / "files" / "artist-handoff.psd").write_bytes(b"unpublished handoff")
        before = snapshot(self.library)
        replacement = {"Bitmap/a.png": b"replacement alpha"}
        with Publication(self.root, self.library) as publication:
            self.stage(publication, self.alpha, "alpha", replacement)
            self.stage(publication, self.beta, "beta", {"Bitmap/b.png": b"replacement beta"})
            with self.assertRaisesRegex(PublishError, "unexpected files artist-handoff.psd"):
                publication.commit()
        self.assertEqual(snapshot(self.library), before)

    def test_symlink_inside_a_pack_refuses_before_any_write(self) -> None:
        outside = self.root / "outside.png"
        outside.write_bytes(b"outside")
        target = self.beta / "files" / "Bitmap" / "b.png"
        target.unlink()
        target.symlink_to(outside)
        with Publication(self.root, self.library) as publication:
            self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
            self.stage(publication, self.beta, "beta", {"Bitmap/b.png": b"replacement beta"})
            with self.assertRaisesRegex(PublishError, "is a symlink"):
                publication.commit()
        self.assertTrue(target.is_symlink())
        self.assertEqual((self.alpha / "files" / "Bitmap" / "a.png").read_bytes(), b"published alpha")

    def test_changed_published_file_refuses_before_any_write(self) -> None:
        (self.beta / "files" / "Bitmap" / "b.png").write_bytes(b"edited by hand")
        with Publication(self.root, self.library) as publication:
            self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
            self.stage(publication, self.beta, "beta", {"Bitmap/b.png": b"replacement beta"})
            with self.assertRaisesRegex(PublishError, "changed since it was published"):
                publication.commit()
        self.assertEqual((self.alpha / "files" / "Bitmap" / "a.png").read_bytes(), b"published alpha")

    def test_pack_without_manifest_is_not_ours(self) -> None:
        orphan = self.library / "orphan"
        (orphan / "files").mkdir(parents=True)
        (orphan / "files" / "handoff.png").write_bytes(b"artist handoff")
        with Publication(self.root, self.library) as publication:
            self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
            self.stage(publication, orphan, "orphan", {"a.png": b"new"})
            with self.assertRaisesRegex(PublishError, "no pack.json"):
                publication.commit()
        self.assertEqual((orphan / "files" / "handoff.png").read_bytes(), b"artist handoff")

    def test_late_arrival_is_refused_and_completed_swaps_are_rolled_back(self) -> None:
        before_alpha = snapshot(self.alpha)
        late = self.beta / "files" / "late-handoff.txt"

        def arrive(path: Path) -> None:
            if path == self.beta:
                late.write_bytes(b"arrived during publication")

        with Publication(self.root, self.library) as publication:
            self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
            self.stage(publication, self.beta, "beta", {"Bitmap/b.png": b"replacement beta"})
            with self.assertRaisesRegex(PublishError, "unexpected files late-handoff.txt"):
                publication.commit(before_swap=arrive)
        self.assertEqual(snapshot(self.alpha), before_alpha)
        self.assertEqual(late.read_bytes(), b"arrived during publication")
        self.assertEqual((self.beta / "files" / "Bitmap" / "b.png").read_bytes(), b"published beta")

    def test_arrival_before_the_first_swap_writes_nothing(self) -> None:
        before_alpha = snapshot(self.alpha)
        before_beta = snapshot(self.beta)
        late = self.alpha / "files" / "arrived.txt"

        def arrive(path: Path) -> None:
            if path == self.alpha:
                late.write_bytes(b"arrived during publication")

        with Publication(self.root, self.library) as publication:
            self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
            self.stage(publication, self.beta, "beta", {"Bitmap/b.png": b"replacement beta"})
            with self.assertRaisesRegex(PublishError, "unexpected files arrived.txt"):
                publication.commit(before_swap=arrive)
        self.assertEqual(late.read_bytes(), b"arrived during publication")
        late.unlink()
        self.assertEqual(snapshot(self.alpha), before_alpha)
        self.assertEqual(snapshot(self.beta), before_beta)

    def test_install_failure_restores_the_original_pack(self) -> None:
        import publish_guard

        before = snapshot(self.alpha)
        calls = {"count": 0}
        original = publish_guard._replace

        def failing(source: Path, destination: Path) -> None:
            calls["count"] += 1
            if calls["count"] == 2:
                raise OSError("injected install failure")
            original(source, destination)

        with mock.patch.object(publish_guard, "_replace", failing):
            with Publication(self.root, self.library) as publication:
                self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
                with self.assertRaisesRegex(OSError, "injected install failure"):
                    publication.commit()
        self.assertEqual(snapshot(self.alpha), before)
        self.assertEqual(list(self.library.glob(".publish-*")), [])

    def test_install_and_restore_failure_retains_the_backup(self) -> None:
        import publish_guard

        calls = {"count": 0}
        original = publish_guard._replace

        def failing(source: Path, destination: Path) -> None:
            calls["count"] += 1
            if calls["count"] in {2, 3}:
                raise OSError("injected failure")
            original(source, destination)

        publication = Publication(self.root, self.library)
        self.addCleanup(lambda: shutil.rmtree(publication.stage_root, ignore_errors=True))
        with mock.patch.object(publish_guard, "_replace", failing):
            self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
            with self.assertRaisesRegex(PublishError, "backups retained"):
                publication.commit()
        self.assertTrue(publication.keep_stage)
        backups = list((publication.stage_root / "backup").iterdir())
        self.assertEqual(len(backups), 1)
        self.assertEqual((backups[0] / "files" / "Bitmap" / "a.png").read_bytes(), b"published alpha")
        self.assertFalse((self.alpha / "files" / "Bitmap" / "a.png").exists())

    def test_partial_backup_copy_never_restores_corrupt_bytes(self) -> None:
        import publish_guard

        target = self.library / "standalone.json"
        target.write_bytes(b"original bytes")
        original_copy = publish_guard.shutil.copy2

        def partial_copy(source: Path, destination: Path) -> None:
            Path(destination).write_bytes(Path(source).read_bytes()[:5])
            raise OSError("injected disk full")

        with mock.patch.object(publish_guard.shutil, "copy2", partial_copy):
            with Publication(self.root, self.library) as publication:
                publication.stage_file(target, b"new bytes", prior_sha256=hashlib.sha256(b"original bytes").hexdigest(),
                                        label="standalone.json")
                with self.assertRaisesRegex(OSError, "injected disk full"):
                    publication.commit()
        self.assertEqual(target.read_bytes(), b"original bytes")
        self.assertEqual(list(self.library.glob(".publish-*")), [])

    def test_handoff_added_to_a_swapped_pack_is_preserved(self) -> None:
        handoff = self.alpha / "files" / "handoff.txt"

        def arrive_and_break_beta(path: Path) -> None:
            if path == self.beta:
                handoff.write_bytes(b"artist handoff after the swap")
                (self.beta / "files" / "late.txt").write_bytes(b"arrived")

        publication = Publication(self.root, self.library)
        self.addCleanup(lambda: shutil.rmtree(publication.stage_root, ignore_errors=True))
        self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
        self.stage(publication, self.beta, "beta", {"Bitmap/b.png": b"replacement beta"})
        with self.assertRaisesRegex(PublishError, "changed destinations kept.*backups retained") as raised:
            publication.commit(before_swap=arrive_and_break_beta)
        self.assertIn(str(self.alpha), str(raised.exception))
        self.assertEqual(handoff.read_bytes(), b"artist handoff after the swap")
        self.assertEqual((self.alpha / "files" / "Bitmap" / "a.png").read_bytes(), b"replacement alpha")
        backups = [path for path in (publication.stage_root / "backup").iterdir() if path.name.startswith("pack-")]
        self.assertEqual(len(backups), 1)
        self.assertEqual((backups[0] / "pack.json").is_file(), True)
        self.assertEqual((self.beta / "files" / "Bitmap" / "b.png").read_bytes(), b"published beta")

    def test_edit_in_the_install_gap_is_not_lost(self) -> None:
        import publish_guard

        first = self.library / "first.json"
        second = self.library / "second.json"
        first.write_bytes(b"old first")
        second.write_bytes(b"old second")
        original_replace = publish_guard._replace
        calls = {"count": 0}

        def edit_after_first_install(source: Path, destination: Path) -> None:
            calls["count"] += 1
            if calls["count"] == 2:
                original_replace(source, destination)
                first.write_bytes(b"edited in the install gap")
                return
            if calls["count"] == 3:
                raise OSError("injected second standalone failure")
            original_replace(source, destination)

        publication = Publication(self.root, self.library)
        self.addCleanup(lambda: shutil.rmtree(publication.stage_root, ignore_errors=True))
        publication.stage_file(first, b"new first", prior_sha256=hashlib.sha256(b"old first").hexdigest(), label="first.json")
        publication.stage_file(second, b"new second", prior_sha256=hashlib.sha256(b"old second").hexdigest(), label="second.json")
        with mock.patch.object(publish_guard, "_replace", edit_after_first_install):
            with self.assertRaisesRegex(PublishError, "changed destinations kept.*backups retained"):
                publication.commit()
        self.assertEqual(first.read_bytes(), b"edited in the install gap")
        backups = [path for path in (publication.stage_root / "backup").iterdir() if path.name.startswith("file-")]
        self.assertIn(b"old first", [path.read_bytes() for path in backups])

    def test_edit_during_backup_copy_is_not_overwritten(self) -> None:
        import publish_guard

        target = self.library / "standalone.json"
        target.write_bytes(b"original")
        original_copy = publish_guard.shutil.copy2

        def copy_then_edit(source: Path, destination: Path) -> None:
            original_copy(source, destination)
            target.write_bytes(b"edited while its backup was copied")

        with mock.patch.object(publish_guard.shutil, "copy2", copy_then_edit):
            with Publication(self.root, self.library) as publication:
                publication.stage_file(target, b"new", prior_sha256=hashlib.sha256(b"original").hexdigest(),
                                        label="standalone.json")
                with self.assertRaisesRegex(PublishError, "changed after it was checked"):
                    publication.commit()
        self.assertEqual(target.read_bytes(), b"edited while its backup was copied")

    def test_uninspectable_swapped_pack_keeps_backup(self) -> None:
        dangling = self.alpha / "files" / "dangling"

        def add_dangling_and_break_beta(path: Path) -> None:
            if path == self.beta:
                dangling.symlink_to(self.root / "missing-target")
                (self.beta / "files" / "late.txt").write_bytes(b"arrived")

        publication = Publication(self.root, self.library)
        self.addCleanup(lambda: shutil.rmtree(publication.stage_root, ignore_errors=True))
        self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
        self.stage(publication, self.beta, "beta", {"Bitmap/b.png": b"replacement beta"})
        with self.assertRaisesRegex(PublishError, "changed destinations kept.*backups retained"):
            publication.commit(before_swap=add_dangling_and_break_beta)
        self.assertTrue(dangling.is_symlink())
        self.assertTrue(publication.keep_stage)
        backups = [path for path in (publication.stage_root / "backup").iterdir() if path.name.startswith("pack-")]
        self.assertEqual(len(backups), 1)
        self.assertEqual((backups[0] / "files" / "Bitmap" / "a.png").read_bytes(), b"published alpha")

    def test_edited_installed_standalone_file_is_kept(self) -> None:
        first = self.library / "first.json"
        second = self.library / "second.json"
        first.write_bytes(b"old first")
        second.write_bytes(b"old second")
        first_prior = hashlib.sha256(b"old first").hexdigest()
        second_prior = hashlib.sha256(b"old second").hexdigest()

        def edit_first_and_break_second(path: Path) -> None:
            if path == second:
                first.write_bytes(b"edited after install")
                second.write_bytes(b"edited destination")

        publication = Publication(self.root, self.library)
        self.addCleanup(lambda: shutil.rmtree(publication.stage_root, ignore_errors=True))
        publication.stage_file(first, b"new first", prior_sha256=first_prior, label="first.json")
        publication.stage_file(second, b"new second", prior_sha256=second_prior, label="second.json")
        with self.assertRaisesRegex(PublishError, "changed destinations kept.*backups retained"):
            publication.commit(before_swap=edit_first_and_break_second)
        self.assertEqual(first.read_bytes(), b"edited after install")
        backups = [path for path in (publication.stage_root / "backup").iterdir() if path.name.startswith("file-")]
        self.assertEqual(len(backups), 1)
        self.assertEqual(backups[0].read_bytes(), b"old first")

    def test_symlinked_ancestor_refuses_before_any_staging(self) -> None:
        outside = self.root / "outside"
        outside.mkdir()
        theme = self.root / "content" / "theme"
        theme.symlink_to(outside)
        with self.assertRaisesRegex(PublishError, "is a symlink"):
            inspect_pack(self.root, theme / "demo-theme-props", "demo-theme-props")
        with self.assertRaisesRegex(PublishError, "is a symlink"):
            inspect_file(self.root, theme / "clips.json", "clips.json")

        dangling = self.root / "content" / "library-link"
        dangling.symlink_to(self.root / "content" / "does-not-exist")
        with self.assertRaisesRegex(PublishError, "is a symlink"):
            Publication(self.root, dangling)
        self.assertEqual(list((self.root / "content").glob(".publish-*")), [])

    def test_standalone_file_needs_its_recorded_prior_bytes(self) -> None:
        target = self.library / "standalone.json"
        target.write_bytes(b"hand edited")
        prior = hashlib.sha256(b"originally published").hexdigest()
        with Publication(self.root, self.library) as publication:
            publication.stage_file(target, b"new", prior_sha256=prior, label="standalone.json")
            with self.assertRaisesRegex(PublishError, "changed since its previous published bytes"):
                publication.commit()
        self.assertEqual(target.read_bytes(), b"hand edited")

        with Publication(self.root, self.library) as publication:
            publication.stage_file(target, b"new", label="new.json")
            with self.assertRaisesRegex(PublishError, "not tied to a prior published record"):
                publication.commit()

        missing = self.library / "absent.json"
        with Publication(self.root, self.library) as publication:
            publication.stage_file(missing, b"new", prior_sha256=prior, label="absent.json")
            with self.assertRaisesRegex(PublishError, "recorded as published but is missing"):
                publication.commit()

        correct = self.library / "recorded.json"
        correct.write_bytes(b"originally published")
        with Publication(self.root, self.library) as publication:
            publication.stage_file(correct, b"new", prior_sha256=prior, label="recorded.json")
            publication.commit()
        self.assertEqual(correct.read_bytes(), b"new")

    def test_owned_pack_is_replaced_and_extra_content_outside_is_untouched(self) -> None:
        outside = self.library / "unrelated.txt"
        outside.write_text("another owner")
        with Publication(self.root, self.library) as publication:
            self.stage(publication, self.alpha, "alpha", {"Bitmap/a.png": b"replacement alpha"})
            self.stage(publication, self.beta, "beta", {"Bitmap/b.png": b"replacement beta"})
            publication.commit()
        self.assertEqual((self.alpha / "files" / "Bitmap" / "a.png").read_bytes(), b"replacement alpha")
        self.assertEqual((self.beta / "files" / "Bitmap" / "b.png").read_bytes(), b"replacement beta")
        self.assertEqual(outside.read_text(), "another owner")
        self.assertEqual(inspect_pack(self.root, self.alpha, "alpha").manifest_sha256 is not None, True)
        self.assertIsNone(inspect_pack(self.root, self.library / "absent", "absent").manifest_sha256)


if __name__ == "__main__":
    unittest.main()
