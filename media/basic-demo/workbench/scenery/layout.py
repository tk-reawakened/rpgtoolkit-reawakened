"""Where the scenery family's files live (one owner for every path).

Released content follows the shared pack layout of docs/design/basic-demo/release-manifest.md:
`content/library/<pack>/pack.json` plus `files/` laid out exactly as in a project.
"""
import hashlib
import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
CONTENT = REPO / "content" / "library"
REFERENCE = HERE.parents[1] / "reference"

# pack id -> title, summary
PACKS = {
    "terrain-outdoor": ("Outdoor terrain", "Seven outdoor ground materials with seamless 47-tile transitions for dirt paths, ponds and roads."),
    "terrain-cave": ("Cave terrain and dressing", "Cave floor and rock wall with a seamless 47-tile cave-room transition, plus nine stalagmite, crystal, mushroom and mine pieces."),
    "nature-plants": ("Trees, shrubs, rocks and flowers", "Six trees, three shrubs, a fern, six rocks and logs and four flowers, each with a trunk or footprint and walk-behind canopy."),
    "buildings": ("Buildings and building parts", "Eleven building assemblies with placed collision, walk-behind and entrances, plus modular roofs, walls, doors, windows and trim."),
    "interiors": ("Interiors", "Wood and tile floors and 36 furnishings for modern shops, homes, cottages and inns, paired with the building pack's wall, roof and trim modules."),
}

# atlas id -> pack id; the project path of every released atlas
ATLAS_PACK = {
    "nature": "nature-plants",
    "cave-dressing": "terrain-cave",
    "buildings": "buildings",
    "building-parts": "buildings",
    "furniture": "interiors",
    "terrain-outdoor": "terrain-outdoor",
    "terrain-cave": "terrain-cave",
    "terrain-interior": "interiors",
}


def project_path(atlas: str) -> str:
    return f"Bitmap/library/scenery/{atlas}.png"


PACK_ROOT_ENV = "TKR_SCENERY_PACK_ROOT"


class ProducerRootError(RuntimeError):
    """A producer tried to write released packs or an unsafe stage, so nothing was written."""


def _safe_path(root: Path, relative: str) -> Path:
    current = root
    for part in Path(relative).parts:
        current = current / part
        if current.is_symlink():
            raise ProducerRootError(f"{current} is a symlink; refusing to write through it")
    return current


def producer_root() -> Path:
    """The stage root a producer may write; released content is never a producer target."""
    value = os.environ.get(PACK_ROOT_ENV)
    if not value:
        raise ProducerRootError(
            f"refusing to write released packs: set {PACK_ROOT_ENV} to a stage directory outside content/")
    root = Path(value)
    if root.is_symlink():
        raise ProducerRootError(f"{root} is a symlink; refusing to write through it")
    if not root.exists() or not root.is_dir():
        raise ProducerRootError(f"{root}: the atlas stage must be an existing directory")
    resolved = root.resolve()
    content = CONTENT.resolve()
    if resolved == content or content in resolved.parents:
        raise ProducerRootError(f"{resolved} is inside the released content; choose a stage outside content/")
    return resolved


def pack_files(pack: str) -> Path:
    """Where a producer writes pack files; always an external stage."""
    return _safe_path(producer_root(), f"{pack}/files")


def atlas_file(atlas: str) -> Path:
    return _safe_path(pack_files(ATLAS_PACK[atlas]), project_path(atlas))


def metadata_path(name: str) -> Path:
    return _safe_path(producer_root(), name)


def assert_safe(path: Path) -> None:
    """Re-check an already-resolved output path immediately before writing it."""
    root = producer_root()
    try:
        relative = path.relative_to(root)
    except ValueError:
        raise ProducerRootError(f"{path} is outside the producer stage {root}") from None
    _safe_path(root, relative.as_posix())


def write_stage_record(producer: str, metadata: Path, atlases: list[Path]) -> Path:
    """Bind this producer's metadata and atlas bytes so the consumer can reject mixed runs."""
    root = producer_root()
    record = {
        "schema": "tkr.scenery-producer",
        "producer": producer,
        "metadata": {"file": metadata.name, "sha256": hashlib.sha256(metadata.read_bytes()).hexdigest()},
        "atlases": {},
    }
    for path in atlases:
        data = path.read_bytes()
        relative = path.relative_to(root).as_posix()
        record["atlases"][relative] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
    target = _safe_path(root, f"{producer}.stage.json")
    target.write_text(json.dumps(record, indent=2, sort_keys=True) + "\n")
    return target
