"""Where the scenery family's files live (one owner for every path).

Released content follows the shared pack layout of docs/design/basic-demo/release-manifest.md:
`content/library/<pack>/pack.json` plus `files/` laid out exactly as in a project.
"""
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


def pack_files(pack: str) -> Path:
    """Where a producer writes pack files; `TKR_SCENERY_PACK_ROOT` redirects it to an atlas stage."""
    base = os.environ.get(PACK_ROOT_ENV)
    return (Path(base) if base else CONTENT) / pack / "files"


def atlas_file(atlas: str) -> Path:
    return pack_files(ATLAS_PACK[atlas]) / project_path(atlas)
