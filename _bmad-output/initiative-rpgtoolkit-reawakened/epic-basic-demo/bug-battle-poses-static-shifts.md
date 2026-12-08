---
type: bug
title: "Human battle poses are static cel shifts, not readable action"
tracker_id: "#4575"
status: ready-for-dev
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4575"
---

# Human battle poses are static cel shifts, not readable action

## Symptom and evidence

`battle.py` leans/shifts/rotates the standing cel and draws an arm/effect without leg articulation; `Bitmap/battle/hero/fight-02.png`, `hero/die-03.png` and `pip/special-03.png` show the problem. A pixel-difference test cannot judge readability.

## Acceptance

Battle poses show weight transfer, a bent collapse and legible effects at 1x, reviewed on the real screen. The four-phase reference-guided attack in `proof/candidate-hero-attack4/` is the current candidate.

## Status and ownership

Tracked by GitHub issue #4575 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
