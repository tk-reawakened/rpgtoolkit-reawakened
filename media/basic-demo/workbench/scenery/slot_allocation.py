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


def allocate(rows: list[dict], wanted: list[str], masks: dict[str, list[int]] | None = None) -> list[dict]:
    """The new slot table: every earlier row kept in place, vanished tiles reserved, new tiles appended.

    `masks` records, for each tile that stands for a group of neighbourhoods, which ones; a row keeps
    its last masks once retired so its history stays readable.
    """
    if len(set(wanted)) != len(wanted):
        raise ValueError("duplicate tile ids")
    masks = masks or {}
    known = {row["tile"]: row for row in rows}
    wanted_set = set(wanted)
    for row in rows:
        if row.get("retired") and row["tile"] in wanted_set:
            raise ValueError(f"{row['tile']} was retired and its slot is reserved; give the tile a new id")
    out = []
    for row in rows:
        kept = dict(row)
        if row["tile"] not in wanted_set or row.get("retired"):
            kept["retired"] = True
        elif row["tile"] in masks:
            kept["masks"] = masks[row["tile"]]
        out.append(kept)
    for tile in wanted:
        if tile not in known:
            out.append({"tile": tile, **({"masks": masks[tile]} if tile in masks else {})})
    return out


def assign_ids(groups: list[list[int]], rows: list[dict], name_of, prefix: str) -> list[str]:
    """One tile id per group of identical tiles, stable across regenerations.

    A row remembers the neighbourhood masks it last stood for, so identity follows the masks and
    not the id's spelling. Each group takes the active row of this terrain (`prefix`) that shares the
    most masks with it (ties: the lower slot, then the earlier group); rows and groups are used once.
    A group without a row gets `name_of(first mask)`, suffixed `-v2`, `-v3`... while that name was
    ever used, so a retired id is never reused and the same input never produces a new id.
    """
    slot_of = {row["tile"]: index for index, row in enumerate(rows)}
    candidates = [(row["tile"], set(row.get("masks", ()))) for row in rows
                  if not row.get("retired") and row["tile"].startswith(prefix)]
    pairs = sorted(((-len(set(group) & held), slot_of[tile], index, tile)
                    for index, group in enumerate(groups) for tile, held in candidates if set(group) & held))
    chosen: dict[int, str] = {}
    claimed: set[str] = set()
    for _, _, index, tile in pairs:
        if index not in chosen and tile not in claimed:
            chosen[index] = tile
            claimed.add(tile)
    result: list[str] = []
    for index, group in enumerate(groups):
        tile = chosen.get(index)
        if tile is None:
            base = name_of(group[0])
            tile, version = base, 1
            while tile in slot_of or tile in claimed:
                version += 1
                tile = f"{base}-v{version}"
            claimed.add(tile)
        result.append(tile)
    return result
