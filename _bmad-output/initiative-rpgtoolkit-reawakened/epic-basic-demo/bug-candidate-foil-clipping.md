---
type: bug
title: "Contact foil clipped at the sprite edge although the source held the full tip"
tracker_id: "#4643"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4643"
---

# Contact foil clipped at the sprite edge although the source held the full tip

## Symptom and evidence

At foot column 18 the contact bbox was (0,8)-(54,63): the blade ended at the cell edge. Fixed by regenerating a shorter, downward-angled thrust and using one shared foot column 25; contact bbox is now (2,12)-(61,63) with 2 px margins and body 50 px (others 52/53) in `proof/candidate-hero-attack4/`.

## Acceptance

No phase touches a cell edge at battle scale with one shared foot column; the margin is not obtained by sliding only the contact frame or shrinking the body.

## Status and ownership

Tracked by GitHub issue #4643 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
