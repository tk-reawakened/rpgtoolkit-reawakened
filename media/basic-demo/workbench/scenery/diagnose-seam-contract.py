#!/usr/bin/env python3
"""Reproduce the 47-state diagonal wildcard's whole-scene seam limitation.

This diagnostic is intentionally outside the normal build/gate. A nonzero exit
means the source painter needs different pixels for the same retained tile ID;
fixing that requires either a painter contract that makes the omitted diagonal
irrelevant or a tile-selection format that preserves it.
"""
from __future__ import annotations

import importlib.util
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("seam_check", HERE / "seam-check.py")
assert SPEC and SPEC.loader
seam = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(seam)

A = (True, {"n": 0, "e": 0, "s": 1, "w": 0})
NEIGHBORS = (
    (False, {"n": 0, "e": 0, "s": 0, "w": 1}),
    (False, {"n": 0, "e": 0, "s": 1, "w": 1, "sw": 1}),
)
CENTERS = ((1, 1), (1, 2))
CASES = (
    ("water-on-grass", 202),
    ("road-on-paving", 303),
    ("paving-on-grass", 505),
)


def source_pair(tid, seed, neighbor):
    board = np.zeros((3, 4), dtype=bool)
    known = np.zeros_like(board)
    for cell, (row, column) in zip((A, neighbor), CENTERS):
        inside, bits = cell
        local = seam.window(inside, bits)
        local_known = np.ones((3, 3), dtype=bool)
        for diagonal in seam.bt.DIAG:
            if diagonal not in bits:
                dr, dc = seam.bt.OFFSETS[diagonal]
                local_known[1 + dr, 1 + dc] = False
        rows = slice(row - 1, row + 2)
        columns = slice(column - 1, column + 2)
        overlap = known[rows, columns] & local_known
        if np.any(board[rows, columns][overlap] != local[overlap]):
            raise AssertionError("the selected reduced neighborhoods conflict")
        board[rows, columns][local_known] = local[local_known]
        known[rows, columns] |= local_known

    a_name, b_name = seam.REFERENCE_MATERIALS[tid]
    reference = seam.paint_grid(
        board,
        tid,
        seed,
        seam.bt.STYLES.get(tid, []),
        seam.texture_for(f"{a_name}-1"),
        seam.texture_for(f"{b_name}-1"),
    )
    return np.concatenate(
        [reference[2 * seam.S:3 * seam.S, (column + 1) * seam.S:(column + 2) * seam.S]
         for _, column in CENTERS],
        axis=1,
    )


def actual_pair(tid, neighbor):
    tiles = seam.tiles_of(seam.SET_OF[tid])
    return np.concatenate(
        [seam.tile_for(cell, tid, tiles, 1) for cell in (A, neighbor)],
        axis=1,
    )


def main() -> int:
    reports = []
    rows = []
    for tid, seed in CASES:
        if not all(seam.consistent(A, neighbor, "east") for neighbor in NEIGHBORS):
            raise AssertionError(f"{tid} counterexample neighborhoods must be legal")
        tile_ids = [seam.selected_tile_id(A, tid, 1) for _ in NEIGHBORS]
        sources = [source_pair(tid, seed, neighbor) for neighbor in NEIGHBORS]
        compiled = [actual_pair(tid, neighbor) for neighbor in NEIGHBORS]
        source_a = [scene[:, :seam.S] for scene in sources]
        compiled_a = [scene[:, :seam.S] for scene in compiled]
        source_difference = np.abs(source_a[0].astype(np.int16) - source_a[1].astype(np.int16))
        changed = np.any(source_difference != 0, axis=2)
        count = int(np.count_nonzero(changed))
        maximum = int(source_difference.max())
        source_edge_difference = np.abs(
            source_a[0][:, -1].astype(np.int16) - source_a[1][:, -1].astype(np.int16)
        )
        source_edge_changed_rows = np.flatnonzero(
            np.any(source_edge_difference != 0, axis=1)
        ).tolist()
        compiled_edge_errors = []
        for source, asset in zip(sources, compiled):
            edge_source = source[:, seam.S - 1:seam.S + 1].astype(np.int16)
            edge_asset = asset[:, seam.S - 1:seam.S + 1].astype(np.int16)
            edge_difference = np.abs(edge_source - edge_asset)
            compiled_edge_errors.append({
                "shared_boundary_pixel_errors": int(
                    np.count_nonzero(np.any(edge_difference != 0, axis=2))
                ),
                "max_rgb_delta": int(edge_difference.max()),
            })
        reports.append({
            "transition": tid,
            "seed": seed,
            "shared_tile_id_for_a": tile_ids[0],
            "same_a_tile_id": tile_ids[0] == tile_ids[1],
            "source_a_differing_pixels": count,
            "source_a_max_rgb_delta": maximum,
            "source_a_east_edge_differing_rows": source_edge_changed_rows,
            "compiled_a_is_one_asset": all(np.array_equal(compiled_a[0], tile)
                                            for tile in compiled_a[1:]),
            "source_a_matches_compiled_pixels": [
                int(np.count_nonzero(np.all(source == asset, axis=2)))
                for source, asset in zip(source_a, compiled_a)
            ],
            "source_scene_vs_compiled_shared_boundary": compiled_edge_errors,
        })
        diff_panel = np.zeros_like(sources[0])
        diff_panel[:, :seam.S] = np.where(changed[..., None], (255, 0, 0), source_a[0])
        rows.append((tid, [
            sources[0], sources[1], compiled[0], compiled[1], diff_panel,
        ]))

    wood_failures = seam.check_interior_wood_seams()
    labels = (
        "Source: B.S=0", "Source: B.S=1, B.SW=1",
        "Compiled: B.S=0", "Compiled: B.S=1, B.SW=1", "Source A diff (red)",
    )
    scale, label_h, row_label_w, gap = 4, 24, 120, 8
    panel_w, image_h = 64 * scale, 32 * scale
    proof = Image.new(
        "RGB",
        (row_label_w + len(labels) * panel_w, len(rows) * (label_h + image_h + gap)),
        "#20242a",
    )
    draw = ImageDraw.Draw(proof)
    for column, label in enumerate(labels):
        draw.text((row_label_w + column * panel_w + 4, 5), label, fill="white")
    for row_index, (tid, images) in enumerate(rows):
        top = row_index * (label_h + image_h + gap)
        draw.text((4, top + label_h), tid, fill="white")
        for column, image in enumerate(images):
            scaled = Image.fromarray(image.astype(np.uint8)).resize(
                (panel_w, image_h), Image.Resampling.NEAREST
            )
            proof.paste(scaled, (row_label_w + column * panel_w, top + label_h))

    proof_path = HERE / "proof" / "seam-contract-counterexample.png"
    proof_path.parent.mkdir(parents=True, exist_ok=True)
    proof.save(proof_path)
    report = {
        "diagnostic": "47-state omitted diagonal whole-scene seam counterexamples",
        "a_state": {"inside": A[0], "bits": A[1]},
        "legal_east_neighbors": [
            {"inside": neighbor[0], "bits": neighbor[1]} for neighbor in NEIGHBORS
        ],
        "transitions": reports,
        "mixed_wood_floor": {"source_anchored_joins": 18, "failures": wood_failures},
        "proof": str(proof_path.relative_to(HERE)),
        "normal_gate": "not invoked by the standard scenery build or checks",
    }
    report_path = HERE / "proof" / "seam-contract-counterexample.json"
    report_path.write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))
    if any(item["same_a_tile_id"] and item["source_a_differing_pixels"]
           for item in reports):
        print("INCOMPATIBLE: retained tile IDs need different whole-scene source outputs")
        return 1
    print("No counterexample detected")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
