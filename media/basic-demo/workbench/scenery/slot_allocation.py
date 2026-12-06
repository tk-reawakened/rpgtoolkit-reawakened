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


SETS = ("outdoor", "cave", "interior")
NEW_LEDGER_FLAG = "--new-ledger"


def load(path: Path = MANIFEST) -> dict[str, list[dict]]:
    """The ledger, or `{}` when the file does not exist (only `open_ledger` may rely on that)."""
    return json.loads(path.read_text()) if path.exists() else {}


def open_ledger(argv: list[str], path: Path = MANIFEST, sets: tuple[str, ...] = SETS) -> dict[str, list[dict]]:
    """The published ledger, validated; a generator must call this before changing any output.

    A missing ledger or a missing tileset in it is an error, because starting from nothing would
    renumber slots that boards already use. `--new-ledger` is the one explicit way to start a ledger.
    """
    bootstrap = NEW_LEDGER_FLAG in argv
    if not bootstrap and not path.exists():
        raise SystemExit(f"{path.name} is missing: the published slot ledger is required "
                         f"(pass {NEW_LEDGER_FLAG} only to start a brand-new one)")
    ledger = load(path)
    if bootstrap:
        # Starting a ledger is the one way a section may be absent: every section starts empty here,
        # so both entry points agree and the shared preflight accepts the whole proposal.
        ledger = {name: ledger.get(name, []) for name in sets}
    else:
        absent = [name for name in sets if name not in ledger]
        if absent:
            raise SystemExit(f"{path.name} has no entry for {', '.join(absent)}")
    for name, rows in ledger.items():
        try:
            validate(rows)
        except ValueError as problem:
            raise SystemExit(f"{path.name} ({name}) is malformed: {problem}") from None
    return ledger


def save(manifest: dict[str, list[dict]], path: Path = MANIFEST) -> None:
    path.write_text(json.dumps(manifest, indent=1, sort_keys=True) + "\n")


def active_ids(rows: list[dict]) -> list[str]:
    return [row["tile"] for row in rows if not row.get("retired")]


def family(tile: str) -> str:
    """The terrain an exact tile belongs to (its id up to `-exact-`)."""
    return tile.split("-exact-")[0]


def validate(rows: list[dict]) -> None:
    """Refuse a ledger with two rows for one tile, or two active rows of a terrain owning one mask.

    The tile check covers ordinary tiles too (they have no masks). Retired rows keep their last
    masks as history and may overlap anything.
    """
    seen: set[str] = set()
    for row in rows:
        if row["tile"] in seen:
            raise ValueError(f"tile {row['tile']} has more than one ledger row")
        seen.add(row["tile"])
    owner: dict[tuple[str, int], str] = {}
    for row in rows:
        if row.get("retired"):
            continue
        for mask in row.get("masks", ()):
            key = (family(row["tile"]), mask)
            if key in owner:
                raise ValueError(f"mask {mask} of {family(row['tile'])} is owned by active rows {owner[key]} and {row['tile']}")
            owner[key] = row["tile"]


def preflight(ledger: dict[str, list[dict]], proposed: dict[str, list[dict]]) -> dict[str, list[dict]]:
    """Check every proposed tileset allocation against the ledger; return the new slot tables.

    `proposed` maps each tileset to its tile records in palette order (`id`, optional `masks`), the
    same list the generator is about to emit. Both generators call this before changing any output,
    so a refusal leaves every generated file byte-identical. Exits with a clear message on refusal.
    """
    allocations = {}
    for name, tiles in proposed.items():
        if name not in ledger:
            raise SystemExit(f"slots.json has no entry for {name}")
        try:
            allocations[name] = allocate(ledger[name], [tile["id"] for tile in tiles],
                                         {tile["id"]: tile["masks"] for tile in tiles if "masks" in tile})
        except ValueError as problem:
            raise SystemExit(f"slot allocation for {name} refused: {problem}") from None
    return allocations


def allocate(rows: list[dict], wanted: list[str], masks: dict[str, list[int]] | None = None) -> list[dict]:
    """The new slot table: every earlier row kept in place, vanished tiles reserved, new tiles appended.

    `masks` records, for each tile that stands for a group of neighbourhoods, which ones; a row keeps
    its last masks once retired so its history stays readable. The ledger is validated before and after.
    """
    validate(rows)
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
    validate(out)
    return out


def _assignment(weights: list[list[int]]) -> list[int]:
    """Maximum-weight assignment (Hungarian algorithm, integers only): column chosen for each row.

    `weights` is square. Deterministic: scans in index order and keeps the first optimum found.
    """
    n = len(weights)
    cost = [[-value for value in row] for row in weights]
    u, v = [0] * (n + 1), [0] * (n + 1)
    owner, way = [0] * (n + 1), [0] * (n + 1)
    for row in range(1, n + 1):
        owner[0] = row
        column = 0
        slack = [float("inf")] * (n + 1)
        used = [False] * (n + 1)
        while True:
            used[column] = True
            current, best, best_column = owner[column], float("inf"), 0
            for j in range(1, n + 1):
                if used[j]:
                    continue
                reduced = cost[current - 1][j - 1] - u[current] - v[j]
                if reduced < slack[j]:
                    slack[j], way[j] = reduced, column
                if slack[j] < best:
                    best, best_column = slack[j], j
            for j in range(n + 1):
                if used[j]:
                    u[owner[j]] += best
                    v[j] -= best
                else:
                    slack[j] -= best
            column = best_column
            if owner[column] == 0:
                break
        while column:
            previous = way[column]
            owner[column] = owner[previous]
            column = previous
    result = [0] * n
    for column in range(1, n + 1):
        result[owner[column] - 1] = column - 1
    return result


def _edge_weight(matched_edge: int, unit: int, span: int, shared: int, slot_rank: int, group_rank: int) -> int:
    """Weight of one group-row edge: matched first, then shared masks, then lower slot, then earlier group."""
    return matched_edge + shared * unit + slot_rank * span + group_rank


def assign_ids(groups: list[list[int]], rows: list[dict], name_of, prefix: str) -> list[str]:
    """One tile id per group of identical tiles, stable across regenerations.

    A row remembers the neighbourhood masks it last stood for, so identity follows the masks and
    not the id's spelling. Groups are matched to the active rows of this terrain (`prefix`) that share
    a mask with them by a maximum matching, so no live slot is retired while another assignment keeps
    it; among those, the most shared masks, then the lower slot, then the earlier group. A group
    without a row gets `name_of(first mask)`, suffixed `-v2`, `-v3`... while that name was ever used,
    so a retired id is never reused and the same input never produces a new id.
    """
    validate(rows)
    seen: set[int] = set()
    for group in groups:
        if seen & set(group):
            raise ValueError("a mask belongs to two groups")
        seen |= set(group)
    slot_of = {row["tile"]: index for index, row in enumerate(rows)}
    candidates = [(row["tile"], set(row.get("masks", ()))) for row in rows
                  if not row.get("retired") and row["tile"].startswith(prefix)]
    size = max(len(groups), len(candidates), 1)
    most = max((len(held) for _, held in candidates), default=0) + 1
    # tie term of an edge: prefer the lower slot, then the earlier group; the sum over any matching
    # stays below one unit of overlap, and one unit of overlap stays below a matched edge.
    span = len(groups) + 1
    tie = (len(rows) + 1) * span
    unit = size * tie + 1
    matched_edge = size * most * unit + 1
    weights = [[0] * size for _ in range(size)]
    for index, group in enumerate(groups):
        for position, (tile, held) in enumerate(candidates):
            shared = len(set(group) & held)
            if shared:
                weights[index][position] = _edge_weight(matched_edge, unit, span, shared,
                                                        len(rows) - slot_of[tile], len(groups) - index)
    assignment = _assignment(weights)
    chosen: dict[int, str] = {}
    claimed: set[str] = set()
    for index in range(len(groups)):
        position = assignment[index]
        if position < len(candidates) and weights[index][position] > 0:
            chosen[index] = candidates[position][0]
            claimed.add(candidates[position][0])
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
