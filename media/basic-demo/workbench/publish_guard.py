"""Publish generated content packs only over content this generator can prove it owns.

Every builder that writes `content/` first computes its complete replacement output off to the
side, then hands it here. `Publication.commit()` reads every destination, refuses anything it
cannot account for (a file the pack manifest does not list, a symlink, a partial or altered
file, a late arrival), and only then swaps the staged replacement into place. A refusal happens
before the first write; on a failed swap the finished swaps are rolled back.

Ownership rule for a pack folder: `pack.json` must carry the pack's own id, every file it lists
must exist byte-for-byte, and every file under `files/` must be listed. Nothing else is assumed
to be ours, so an artist handoff that was never published is never deleted.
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


def _refuse_symlinked_components(root: Path, path: Path, label: str) -> None:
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
        directories[:] = [name for name in directories]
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

    @property
    def exists(self) -> bool:
        return self.manifest_sha256 is not None


def inspect_pack(root: Path, folder: Path, pack_id: str) -> PackSnapshot:
    """Inspect an existing pack folder, refusing any content this generator cannot own."""
    label = f"{pack_id} ({folder})"
    if not folder.exists() and not folder.is_symlink():
        return PackSnapshot(folder, pack_id, None)
    _refuse_symlinked_components(root, folder, label)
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
        return PackSnapshot(folder, pack_id, None)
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
    if entries and not files.exists() and listed:
        raise PublishError(f"{label}: files/ is missing")
    for name, digest in listed.items():
        if name not in on_disk:
            raise PublishError(f"{label}: listed file {name} is missing")
        if on_disk[name] != digest:
            raise PublishError(f"{label}: {name} changed since it was published")
    extra = sorted(set(on_disk) - set(listed))
    if extra:
        raise PublishError(f"{label}: unexpected files {', '.join(extra)}; they are not in pack.json, so they are not ours")
    return PackSnapshot(folder, pack_id, sha256(manifest_bytes), dict(listed))


@dataclass(frozen=True)
class FileSnapshot:
    path: Path
    exists: bool
    sha256: str | None


def inspect_file(root: Path, path: Path, label: str) -> FileSnapshot:
    """A single published file: refuse a symlink or a non-regular file."""
    if not path.exists() and not path.is_symlink():
        return FileSnapshot(path, False, None)
    _refuse_symlinked_components(root, path, label)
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


@dataclass
class _FilePlan:
    destination: Path
    staged: Path


class Publication:
    """Stage replacement output, then swap it in only over destinations that are provably ours."""

    def __init__(self, root: Path, stage_parent: Path):
        self.root = root
        if not Path(stage_parent).is_dir():
            raise PublishError(f"{stage_parent}: the staging parent must already exist")
        self.stage_root = Path(tempfile.mkdtemp(prefix=".publish-", dir=stage_parent))
        self._folders: list[_FolderPlan] = []
        self._files: list[_FilePlan] = []
        self._counter = 0

    def _next(self) -> int:
        self._counter += 1
        return self._counter

    def stage_folder(self, destination: Path, pack_id: str, name: str | None = None) -> Path:
        """Return an empty folder to fill with the pack's complete replacement contents."""
        if any(plan.pack_id == pack_id for plan in self._folders):
            raise PublishError(f"{pack_id}: staged twice")
        index = self._next()
        if name is not None and (not name or "/" in name or name in {".", ".."}):
            raise PublishError(f"{pack_id}: invalid staging name {name!r}")
        staged = self.stage_root / (name or f"pack-{index}")
        staged.mkdir()
        self._folders.append(_FolderPlan(destination, pack_id, staged))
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

    def stage_file(self, destination: Path, data: bytes) -> None:
        index = self._next()
        staged = self.stage_root / f"file-{index}"
        staged.write_bytes(data)
        self._files.append(_FilePlan(destination, staged))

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

    def commit(self, before_swap=None) -> None:
        """Preflight every destination, then swap. Nothing is written before the first swap."""
        for plan in self._folders:
            self._validate_staged(plan)
        folder_snapshots = [inspect_pack(self.root, plan.destination, plan.pack_id) for plan in self._folders]
        file_snapshots = [inspect_file(self.root, plan.destination, str(plan.destination)) for plan in self._files]
        # Close the window between the first inspection and the first swap: if anything arrived in
        # any destination, refuse while nothing has been written.
        for plan, snapshot in zip(self._folders, folder_snapshots):
            if inspect_pack(self.root, plan.destination, plan.pack_id) != snapshot:
                raise PublishError(f"{plan.pack_id}: {plan.destination} changed while the publication was checked; nothing was replaced")
        for plan, snapshot in zip(self._files, file_snapshots):
            if inspect_file(self.root, plan.destination, str(plan.destination)) != snapshot:
                raise PublishError(f"{plan.destination}: changed while the publication was checked; nothing was replaced")
        backups = self.stage_root / "backup"
        backups.mkdir(exist_ok=True)
        finished: list[tuple[str, _FolderPlan | _FilePlan, Path | None]] = []

        def verify_folder(plan: _FolderPlan, snapshot: PackSnapshot) -> None:
            current = inspect_pack(self.root, plan.destination, plan.pack_id)
            if current != snapshot:
                raise PublishError(f"{plan.pack_id}: {plan.destination} changed after it was checked; nothing was replaced")

        try:
            for plan, snapshot in zip(self._folders, folder_snapshots):
                if before_swap is not None:
                    before_swap(plan.destination)
                verify_folder(plan, snapshot)
                backup = None
                if snapshot.exists:
                    backup = backups / f"pack-{self._next()}"
                    os.replace(plan.destination, backup)
                os.replace(plan.staged, plan.destination)
                finished.append(("folder", plan, backup))
            for plan, snapshot in zip(self._files, file_snapshots):
                if before_swap is not None:
                    before_swap(plan.destination)
                current = inspect_file(self.root, plan.destination, str(plan.destination))
                if current != snapshot:
                    raise PublishError(f"{plan.destination}: changed after it was checked; nothing was replaced")
                backup = None
                if snapshot.exists:
                    backup = backups / f"file-{self._next()}"
                    shutil.copy2(plan.destination, backup)
                os.replace(plan.staged, plan.destination)
                finished.append(("file", plan, backup))
        except BaseException:
            for kind, plan, backup in reversed(finished):
                try:
                    if kind == "folder":
                        if plan.destination.exists():
                            shutil.rmtree(plan.destination)
                        if backup is not None:
                            os.replace(backup, plan.destination)
                    else:
                        if plan.destination.exists():
                            plan.destination.unlink()
                        if backup is not None:
                            os.replace(backup, plan.destination)
                except OSError:
                    pass
            raise

    def close(self) -> None:
        shutil.rmtree(self.stage_root, ignore_errors=True)

    def __enter__(self) -> "Publication":
        return self

    def __exit__(self, *exc_info) -> None:
        self.close()
