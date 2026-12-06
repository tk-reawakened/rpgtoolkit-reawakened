---
type: bug
title: "Mum yoga candidate: no real opening mat-scene proof yet"
tracker_id: "#4658"
status: blocked
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4658"
---

# Mum yoga candidate: no real opening mat-scene proof yet

## Symptom and evidence

The candidate is proven only in a 1x/8x plate. The opening content (`Boards/home.brd`, `Item/mum.itm`, `Prg/mum.prg`) lives on `feat/4380-starter-opening`; cross-branch copies are prohibited and wiring waits for the reviewed candidate on main.

## Acceptance

After merge, StarterOpening wires the staged `yoga-tree.anm` + frame on the mat and captures the home board at 640x480 with the pose visible and Mum's clips byte-identical. Blocked on that integration, not on art production.

## Status and ownership

Tracked by GitHub issue #4658; do not create another issue. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep open until verified and merged. Supplied owner art is not replaced or edited.
