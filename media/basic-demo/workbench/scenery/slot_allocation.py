"""Append-only slot allocation for the generated scenery tilesets.

A compiled board refers to a tile by its `.tst` slot number, so a slot must never change meaning
or move. `slots.json` records every slot ever allocated, in order. A tile that disappears keeps
its row as a reserved slot; a tile id that came back after retirement is refused rather than
reused; new tiles are appended. Exact-mode tile ids are chosen from the manifest too, so a
later art correction that splits or merges groups of identical tiles leaves existing ids and
slots in place.
"""
from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
MANIFEST = HERE / "slots.json"


def load(path: Path = MANIFEST) -> dict[str, list[dict]]:
    return json.loads(path.read_text()) if path.exists() else {}


def save(manifest: dict[str, list[dict]], path: Path = MANIFEST) -> None:
    path.write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")


def active_ids(rows: list[dict]) -> list[str]:
    return [row["tile"] for row in rows if not row.get("retired")]


def allocate(rows: list[dict], wanted: list[str]) -> list[dict]:
    """The new slot table: every earlier row kept in place, vanished tiles reserved, new tiles appended."""
    if len(set(wanted)) != len(wanted):
        raise ValueError("duplicate tile ids")
    known = {row["tile"]: row for row in rows}
    wanted_set = set(wanted)
    for row in rows:
        if row.get("retired") and row["tile"] in wanted_set:
            raise ValueError(f"{row['tile']} was retired and its slot is reserved; give the tile a new id")
    out = [{"tile": row["tile"], "retired": True} if row["tile"] not in wanted_set or row.get("retired")
           else {"tile": row["tile"]} for row in rows]
    out += [{"tile": tile} for tile in wanted if tile not in known]
    return out


def assign_ids(prefix: str, groups: list[list[tuple[int, str]]], rows: list[dict]) -> list[str]:
    """One tile id per group of identical tiles.

    A group is a list of (mask, preferred id) in mask order. It keeps the lowest-slot active id
    already allocated to any of its masks; otherwise it takes its first mask's id, suffixed
    `-v2`, `-v3`... when that id was ever used by a tile that no longer matches.
    """
    slot_of = {row["tile"]: index for index, row in enumerate(rows)}
    active = set(active_ids(rows))
    claimed: set[str] = set()
    chosen: list[str | None] = []
    for group in groups:
        candidates = sorted((tile for _, tile in group if tile in active and tile not in claimed),
                            key=lambda tile: slot_of[tile])
        if candidates:
            claimed.add(candidates[0])
            chosen.append(candidates[0])
        else:
            chosen.append(None)
    result: list[str] = []
    for group, tile in zip(groups, chosen):
        if tile is None:
            base = group[0][1]
            tile, version = base, 1
            while tile in slot_of or tile in claimed:
                version += 1
                tile = f"{base}-v{version}"
            claimed.add(tile)
        result.append(tile)
    return result
