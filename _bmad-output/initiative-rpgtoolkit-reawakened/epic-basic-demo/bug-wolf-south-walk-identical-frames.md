---
type: bug
title: "Wolf south walk clip is four identical frames"
tracker_id: "#4568"
status: ready-for-dev
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4568"
---

# Wolf south walk clip is four identical frames

## Symptom and evidence

md5 of `Bitmap/creatures/wolf/south-01..04.png` is `abbea779c692f0146095382b4ed5f95e` for all four, so `Misc/creatures/wolf/walk-south.anm` slides instead of stepping. The south branch of `wolf()` multiplies its only phase offset by zero.

## Acceptance

The south walk has visibly different steps, and a test checks each advertised walk clip contains a meaningful frame difference.

## Status and ownership

Tracked by GitHub issue #4568 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
