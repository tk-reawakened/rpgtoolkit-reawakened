---
type: bug
title: "Candidate attack GIF encoded 100 ms frames though frames were sampled every 4 ticks"
tracker_id: "#4648"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4648"
---

# Candidate attack GIF encoded 100 ms frames though frames were sampled every 4 ticks

## Symptom and evidence

`sequence.gif` was built from frames sampled every 4 engine ticks (60 Hz -> ~67 ms) but encoded at 100 ms, playing ~1.5x slow. `candidate-attack-sequence.mjs` samples `step % 4 === 0`; `sequence-gif.py` used `duration=100`.

## Acceptance

The GIF frame duration equals the sampling cadence (67 ms for 4 ticks) or the file is clearly labelled as slowed; the README states the cadence. Fixed by deriving the duration from `--ticks` and noting it in the README.

## Status and ownership

Tracked by GitHub issue #4648 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
