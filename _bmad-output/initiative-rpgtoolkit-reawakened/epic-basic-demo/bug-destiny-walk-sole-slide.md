---
type: bug
title: "Destiny walk: planted right sole slides 4 px between contact and passing"
tracker_id: "#4668"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4668"
---

# Destiny walk: planted right sole slides 4 px between contact and passing

## Symptom and evidence

The south walk candidate has smooth heads (0.99 px) but the planted right sole moves from x 15..21 (B) to x 11..16 (D)
in the derived frames, so the stance foot slides. A regenerated B/D sheet explicitly requesting one ground position still
produced 12..17 vs 10..15 (`walk-cadence.json`, solePairLeftDeltaPx.BtoD = -4).

## Acceptance

A walk sheet with solePairLeftDeltaPx.BtoD = 0 and head drift <= 1 px; keep the phone clearance. Keep open until fixed
and reviewed.

## Status and ownership

Tracked by GitHub issue #4668. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Candidate ANMs and the cadence
proof are committed with the limitation recorded, not claimed fixed.
