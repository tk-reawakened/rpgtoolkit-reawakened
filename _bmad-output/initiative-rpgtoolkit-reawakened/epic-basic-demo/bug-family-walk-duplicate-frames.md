---
type: bug
title: "Family walk clips advertise four frames but repeat the same pose at frames 1 and 3"
tracker_id: "#4663"
status: ready-for-dev
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4663"
---

# Family walk clips advertise four frames but repeat the same pose at frames 1 and 3

## Symptom and evidence

check-frames.py --walk: 01 == 03 for every procedural human direction; wolf south repeats all four (#4568).

## Acceptance

Each advertised walk frame differs from its neighbour, or the cycle is documented as two poses with matching manifest/tests.

## Status and ownership

Tracked by GitHub issue #4663; do not create another issue. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep open until fixed and verified; replacement art must pass the frame checker. Supplied art unchanged.
