"""Publish generated content packs only over content this generator can prove it owns.

Every builder that writes `content/` first computes its complete replacement output off to the
side, then hands it here. `Publication.commit()` reads every destination, refuses anything it
cannot account for (a file the pack manifest does not list, a symlink or symlinked ancestor, a
partial or altered file, a late arrival), and only then swaps the staged replacement into place.
A refusal happens before the first write; on a failed swap the finished swaps are rolled back, and
a backup that cannot be restored is retained rather than deleted.

Ownership rules: a pack folder must match its own `pack.json` byte-for-byte with no unlisted or
symlinked entry; a standalone file must either be new or match the prior bytes the caller records
for it. Nothing else is assumed to be ours, so an artist handoff that was never published is never
deleted.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
from dataclasses import dataclass, field
from pathlib import Path, PurePosixPath


class PublishError(RuntimeError):
    """A destination is not provably ours, so nothing has been written."""


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _replace(source: Path, destination: Path) -> None:
    """The one rename seam; tests inject a failure at an exact swap step."""
    os.replace(source, destination)


def _refuse_symlinked_components(root: Path, path: Path, label: str) -> None:
    """Check every component below the workspace root, including dangling ancestors."""
    try:
        relative = path.relative_to(root)
    except ValueError:
        raise PublishError(f"{label}: {path} is outside the workspace root {root}") from None
    current = root
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise PublishError(f"{label}: {current} is a symlink; refusing to write through it")


def _relative(path: str) -> bool:
    candidate = PurePosixPath(path)
    return bool(path) and "\\" not in path and not candidate.is_absolute() and ".." not in candidate.parts \
        and candidate.as_posix() == path


def _scan_tree(folder: Path, label: str) -> dict[str, str]:
    """Every regular file under `folder`, relative POSIX path -> sha256; symlinks are refused."""
    found: dict[str, str] = {}
    for current, directories, names in os.walk(folder, followlinks=False):
        current_path = Path(current)
        for name in sorted(directories):
            entry = current_path / name
            if entry.is_symlink():
                raise PublishError(f"{label}: {entry.relative_to(folder).as_posix()}/ is a symlink")
        for name in sorted(names):
            entry = current_path / name
            relative = entry.relative_to(folder).as_posix()
            if entry.is_symlink():
                raise PublishError(f"{label}: {relative} is a symlink")
            if not entry.is_file():
                raise PublishError(f"{label}: {relative} is not a regular file")
            found[relative] = sha256_file(entry)
    return found


@dataclass(frozen=True)
class PackSnapshot:
    """What a pack folder held when it was inspected; equal snapshots mean nothing changed."""

    folder: Path
    pack_id: str
    manifest_sha256: str | None
    files: dict[str, str] = field(default_factory=dict)
    present: bool = False

    @property
    def exists(self) -> bool:
        return self.present


def inspect_pack(root: Path, folder: Path, pack_id: str) -> PackSnapshot:
    """Inspect an existing pack folder, refusing any content this generator cannot own."""
    label = f"{pack_id} ({folder})"
    _refuse_symlinked_components(root, folder, label)
    if not folder.exists() and not folder.is_symlink():
        return PackSnapshot(folder, pack_id, None)
    if folder.is_symlink() or not folder.is_dir():
        raise PublishError(f"{label}: destination is not a directory")
    entries = sorted(os.listdir(folder))
    unexpected = [name for name in entries if name not in {"pack.json", "files"}]
    if unexpected:
        raise PublishError(f"{label}: unexpected entries {', '.join(unexpected)}; move them out first, or publish them in the pack manifest")
    manifest = folder / "pack.json"
    if manifest.is_symlink():
        raise PublishError(f"{label}: pack.json is a symlink")
    if not manifest.exists():
        leftovers = _scan_tree(folder, label)
        if leftovers:
            raise PublishError(f"{label}: no pack.json, so {', '.join(sorted(leftovers))} cannot be shown to be ours")
        if entries:
            raise PublishError(f"{label}: no pack.json; refusing to replace {folder}")
        return PackSnapshot(folder, pack_id, None, present=True)
    if not manifest.is_file():
        raise PublishError(f"{label}: pack.json is not a regular file")
    manifest_bytes = manifest.read_bytes()
    try:
        document = json.loads(manifest_bytes)
    except (UnicodeDecodeError, json.JSONDecodeError) as problem:
        raise PublishError(f"{label}: pack.json is not valid JSON ({problem})") from None
    if not isinstance(document, dict) or document.get("schema") != "tkr.content-pack":
        raise PublishError(f"{label}: pack.json is not a tkr.content-pack document")
    if document.get("id") != pack_id:
        raise PublishError(f"{label}: pack.json names pack {document.get('id')!r}, not {pack_id!r}")
    listed: dict[str, str] = {}
    records = document.get("files")
    if not isinstance(records, list):
        raise PublishError(f"{label}: pack.json has no files list")
    for record in records:
        if not isinstance(record, dict):
            raise PublishError(f"{label}: pack.json has a malformed files entry")
        name, digest = record.get("path"), record.get("sha256")
        if not isinstance(name, str) or not _relative(name):
            raise PublishError(f"{label}: pack.json lists an invalid path {name!r}")
        if not isinstance(digest, str) or len(digest) != 64:
            raise PublishError(f"{label}: pack.json lists no sha256 for {name}")
        if name in listed:
            raise PublishError(f"{label}: pack.json lists {name} twice")
        listed[name] = digest
    files = folder / "files"
    if files.is_symlink():
        raise PublishError(f"{label}: files/ is a symlink")
    on_disk = _scan_tree(files, label) if files.exists() else {}
    for name, digest in listed.items():
        if name not in on_disk:
            raise PublishError(f"{label}: listed file {name} is missing")
        if on_disk[name] != digest:
            raise PublishError(f"{label}: {name} changed since it was published")
    extra = sorted(set(on_disk) - set(listed))
    if extra:
        raise PublishError(f"{label}: unexpected files {', '.join(extra)}; they are not in pack.json, so they are not ours")
    return PackSnapshot(folder, pack_id, sha256(manifest_bytes), dict(listed), present=True)


def inspect_atlas_staging(root: Path, folder: Path, pack_id: str, allowed: set[str]) -> dict[str, str] | None:
    """A manifest-less pack folder that holds only named atlas inputs from a sibling builder.

    `build-sprites.py` and `build-terrain.py` write their atlases before `pack.json` exists, so a
    first library build has no manifest to compare. That is acceptable only while every file under
    `files/` is one of the expected atlases: any other file is an unowned handoff and refuses.
    Returns None when the folder does not exist, and raises when a pack.json is present (the caller
    must use the strict inspector).
    """
    label = f"{pack_id} ({folder})"
    _refuse_symlinked_components(root, folder, label)
    if not folder.exists() and not folder.is_symlink():
        return None
    if folder.is_symlink() or not folder.is_dir():
        raise PublishError(f"{label}: destination is not a directory")
    entries = sorted(os.listdir(folder))
    if "pack.json" in entries:
        return None
    unexpected = [name for name in entries if name != "files"]
    if unexpected:
        raise PublishError(f"{label}: unexpected entries {', '.join(unexpected)}; they are not part of a published pack")
    files = folder / "files"
    if files.is_symlink():
        raise PublishError(f"{label}: files/ is a symlink")
    on_disk = _scan_tree(files, label) if files.exists() else {}
    extra = sorted(set(on_disk) - allowed)
    if extra:
        raise PublishError(f"{label}: unexpected files {', '.join(extra)}; a pack without pack.json may hold only its expected atlases")
    return on_disk


@dataclass(frozen=True)
class FileSnapshot:
    path: Path
    exists: bool
    sha256: str | None


def inspect_file(root: Path, path: Path, label: str) -> FileSnapshot:
    """A single published file: refuse a symlinked ancestor, a symlink or a non-regular file."""
    _refuse_symlinked_components(root, path, label)
    if not path.exists() and not path.is_symlink():
        return FileSnapshot(path, False, None)
    if path.is_symlink():
        raise PublishError(f"{label}: {path} is a symlink")
    if not path.is_file():
        raise PublishError(f"{label}: {path} is not a regular file")
    return FileSnapshot(path, True, sha256_file(path))


@dataclass
class _FolderPlan:
    destination: Path
    pack_id: str
    staged: Path
    atlas_only_allowed: set[str] | None = None


@dataclass
class _FilePlan:
    destination: Path
    staged: Path
    prior_sha256: str | None
    label: str


@dataclass
class _Undo:
    destination: Path
    backup: Path | None
    was_directory: bool
    installed: bool = False


class Publication:
    """Stage replacement output, then swap it in only over destinations that are provably ours."""

    def __init__(self, root: Path, stage_parent: Path):
        self.root = root
        parent = Path(stage_parent)
        _refuse_symlinked_components(self.root, parent, "staging parent")
        if not parent.is_dir():
            raise PublishError(f"{stage_parent}: the staging parent must already exist and be a directory")
        self.stage_root = Path(tempfile.mkdtemp(prefix=".publish-", dir=parent))
        self._folders: list[_FolderPlan] = []
        self._files: list[_FilePlan] = []
        self._counter = 0
        self.keep_stage = False

    def _next(self) -> int:
        self._counter += 1
        return self._counter

    def stage_folder(self, destination: Path, pack_id: str, name: str | None = None,
                     atlas_only_allowed: set[str] | None = None) -> Path:
        """Return an empty folder to fill with the pack's complete replacement contents.

        `atlas_only_allowed` names the inputs a first build may find without a pack.json (the
        atlases a sibling builder wrote); any other file still refuses.
        """
        if any(plan.pack_id == pack_id for plan in self._folders):
            raise PublishError(f"{pack_id}: staged twice")
        index = self._next()
        if name is not None and (not name or "/" in name or name in {".", ".."}):
            raise PublishError(f"{pack_id}: invalid staging name {name!r}")
        staged = self.stage_root / (name or f"pack-{index}")
        staged.mkdir()
        self._folders.append(_FolderPlan(destination, pack_id, staged, atlas_only_allowed))
        return staged

    def stage_bytes(self, destination: Path, pack_id: str, files: dict[str, bytes]) -> Path:
        staged = self.stage_folder(destination, pack_id)
        for name, data in files.items():
            if not _relative(name):
                raise PublishError(f"{pack_id}: refusing to stage invalid path {name!r}")
            target = staged / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        return staged

    def stage_file(self, destination: Path, data: bytes, *, prior_sha256: str | None = None,
                   label: str | None = None) -> None:
        """Stage a standalone file. A replacement must name the bytes it expects to replace."""
        index = self._next()
        staged = self.stage_root / f"file-{index}"
        staged.write_bytes(data)
        self._files.append(_FilePlan(destination, staged, prior_sha256, label or str(destination)))

    def _inspect_destination(self, plan: _FolderPlan) -> PackSnapshot:
        if plan.atlas_only_allowed is not None:
            atlases = inspect_atlas_staging(self.root, plan.destination, plan.pack_id, plan.atlas_only_allowed)
            if atlases is not None:
                return PackSnapshot(plan.destination, plan.pack_id, None, dict(atlases), present=True)
        return inspect_pack(self.root, plan.destination, plan.pack_id)

    def _validate_staged(self, plan: _FolderPlan) -> None:
        """The replacement must itself be a complete pack: no symlinks, and a matching manifest."""
        if not plan.staged.is_dir() or plan.staged.is_symlink():
            raise PublishError(f"{plan.pack_id}: staged replacement is not a directory")
        on_disk = _scan_tree(plan.staged, f"{plan.pack_id} staged")
        manifest = plan.staged / "pack.json"
        if not manifest.is_file():
            raise PublishError(f"{plan.pack_id}: staged replacement has no pack.json")
        try:
            document = json.loads(manifest.read_bytes())
        except (UnicodeDecodeError, json.JSONDecodeError) as problem:
            raise PublishError(f"{plan.pack_id}: staged pack.json is not valid JSON ({problem})") from None
        if not isinstance(document, dict) or document.get("schema") != "tkr.content-pack" or document.get("id") != plan.pack_id:
            raise PublishError(f"{plan.pack_id}: staged pack.json is not this pack's manifest")
        listed = {}
        for record in document.get("files", []):
            name = record.get("path") if isinstance(record, dict) else None
            if not isinstance(name, str) or not _relative(name) or name in listed:
                raise PublishError(f"{plan.pack_id}: staged pack.json has an invalid path {name!r}")
            listed[name] = record.get("sha256")
        actual = {}
        for name, digest in on_disk.items():
            if name == "pack.json":
                continue
            if not name.startswith("files/"):
                raise PublishError(f"{plan.pack_id}: staged replacement has an unexpected entry {name}")
            actual[name[len("files/"):]] = digest
        if listed != actual:
            raise PublishError(f"{plan.pack_id}: staged files do not match the staged pack.json")

    def _check_file_prior(self, plan: _FilePlan, snapshot: FileSnapshot) -> None:
        """A standalone file is ours only when it is new or still holds its recorded prior bytes."""
        new_sha = sha256_file(plan.staged)
        if plan.prior_sha256 is None:
            if snapshot.exists and snapshot.sha256 != new_sha:
                raise PublishError(f"{plan.label}: exists but is not tied to a prior published record")
            return
        if not snapshot.exists:
            raise PublishError(f"{plan.label}: is recorded as published but is missing")
        if snapshot.sha256 not in {plan.prior_sha256, new_sha}:
            raise PublishError(f"{plan.label}: changed since its previous published bytes")

    def commit(self, before_swap=None) -> None:
        """Preflight every destination, then swap. Nothing is written before the first swap."""
        for plan in self._folders:
            self._validate_staged(plan)
        folder_snapshots = [self._inspect_destination(plan) for plan in self._folders]
        file_snapshots = [inspect_file(self.root, plan.destination, plan.label) for plan in self._files]
        for plan, snapshot in zip(self._files, file_snapshots):
            self._check_file_prior(plan, snapshot)
        # Close the window between the first inspection and the first swap: if anything arrived in
        # any destination, refuse while nothing has been written.
        for plan, snapshot in zip(self._folders, folder_snapshots):
            if self._inspect_destination(plan) != snapshot:
                raise PublishError(f"{plan.pack_id}: {plan.destination} changed while the publication was checked; nothing was replaced")
        for plan, snapshot in zip(self._files, file_snapshots):
            if inspect_file(self.root, plan.destination, plan.label) != snapshot:
                raise PublishError(f"{plan.label}: changed while the publication was checked; nothing was replaced")
        backups = self.stage_root / "backup"
        backups.mkdir(exist_ok=True)
        finished: list[_Undo] = []

        def verify_folder(plan: _FolderPlan, snapshot: PackSnapshot) -> None:
            if self._inspect_destination(plan) != snapshot:
                raise PublishError(f"{plan.pack_id}: {plan.destination} changed after it was checked; nothing was replaced")

        def verify_file(plan: _FilePlan, snapshot: FileSnapshot) -> None:
            if inspect_file(self.root, plan.destination, plan.label) != snapshot:
                raise PublishError(f"{plan.label}: changed after it was checked; nothing was replaced")

        try:
            for plan, snapshot in zip(self._folders, folder_snapshots):
                if before_swap is not None:
                    before_swap(plan.destination)
                verify_folder(plan, snapshot)
                undo = _Undo(plan.destination, None, was_directory=True)
                finished.append(undo)
                if snapshot.exists:
                    undo.backup = backups / f"pack-{self._next()}"
                    _replace(plan.destination, undo.backup)
                _replace(plan.staged, plan.destination)
                undo.installed = True
            for plan, snapshot in zip(self._files, file_snapshots):
                if before_swap is not None:
                    before_swap(plan.destination)
                verify_file(plan, snapshot)
                undo = _Undo(plan.destination, None, was_directory=False)
                finished.append(undo)
                if snapshot.exists:
                    undo.backup = backups / f"file-{self._next()}"
                    shutil.copy2(plan.destination, undo.backup)
                _replace(plan.staged, plan.destination)
                undo.installed = True
        except BaseException as failure:
            retained: list[Path] = []
            for undo in reversed(finished):
                try:
                    if undo.installed and (undo.destination.exists() or undo.destination.is_symlink()):
                        if undo.was_directory:
                            shutil.rmtree(undo.destination)
                        else:
                            undo.destination.unlink()
                    if undo.backup is not None and undo.backup.exists():
                        _replace(undo.backup, undo.destination)
                except OSError:
                    if undo.backup is not None and undo.backup.exists():
                        retained.append(undo.backup)
            if retained:
                self.keep_stage = True
                names = ", ".join(str(path) for path in retained)
                raise PublishError(
                    f"rollback could not restore {names}; the backups are retained under {self.stage_root}"
                ) from failure
            raise

    def close(self) -> None:
        if not self.keep_stage:
            shutil.rmtree(self.stage_root, ignore_errors=True)

    def __enter__(self) -> "Publication":
        return self

    def __exit__(self, *exc_info) -> None:
        self.close()
