---
type: bug
title: "Creature silhouettes are cropped by the 32 px world cell"
tracker_id: "#4567"
status: ready-for-dev
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4567"
---

# Creature silhouettes are cropped by the 32 px world cell

## Symptom and evidence

`Bitmap/creatures/wolf/west-01.png` and `east-01.png` have alpha bbox (0,31,32,63) with 16 opaque pixels on the cell edge (muzzle and tail cut); `bat/west-02.png`, `west-04.png` reach x=32 (wing); `beetle/west-01.png` reaches x=0 (antenna/mouthpart). `pixel.py` clips inside `Mask._draw` before `build.py` checks bounds.

## Acceptance

Every world frame keeps its body and outline inside 0..31 with a documented exception if any, and a test fails when a frame touches the cell edge unexpectedly.

## Status and ownership

Tracked by GitHub issue #4567 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
