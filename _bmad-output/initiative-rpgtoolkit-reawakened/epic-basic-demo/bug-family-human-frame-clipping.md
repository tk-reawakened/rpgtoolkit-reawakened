---
type: bug
title: "Family human walk frames are clipped at the cell edge (hair/top)"
tracker_id: "#4662"
status: ready-for-dev
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4662"
---

# Family human walk frames are clipped at the cell edge (hair/top)

## Symptom and evidence

check-frames.py report: Destiny south bbox touches x=0/32; Darren and Pip west/east stepping frames reach y=0. Not covered by #4567 (creatures).

## Acceptance

Human silhouettes keep a 1 px margin at every phase and the family report passes.

## Status and ownership

Tracked by GitHub issue #4662; do not create another issue. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep open until fixed and verified; replacement art must pass the frame checker. Supplied art unchanged.
