---
type: bug
title: "Candidate proofs did not show hold timing, the hit moment or return to rest continuously"
tracker_id: "#4640"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4640"
---

# Candidate proofs did not show hold timing, the hit moment or return to rest continuously

## Symptom and evidence

The one-frame candidate saved three slot crops; the four-phase candidate listed order only. `candidate-attack-sequence.mjs` now samples the full 640x480 screen every tick: rest, phases 1-2-3-4, holds 12/12/12/6 ticks, damage at tick 58 during the attack with contact following, command box and rest returning. Evidence in `proof/candidate-hero-attack4/` (sequence.gif, key screens, sequence.json).

## Acceptance

A continuous full-screen capture proves order, per-phase holds, when damage lands relative to the sequence, and the return to rest, with assertions that fail if any is missing.

## Status and ownership

Tracked by GitHub issue #4640 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
