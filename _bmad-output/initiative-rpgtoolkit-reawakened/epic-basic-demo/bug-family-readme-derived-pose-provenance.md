---
type: bug
title: "Family README claimed no image inputs for derived Hero/Mum battle poses"
tracker_id: "#4573"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4573"
---

# Family README claimed no image inputs for derived Hero/Mum battle poses

## Symptom and evidence

README said every new battle pose had no image inputs and was CC0, but `fighters.py` opens the supplied Hero/Mum west frames and the manifest marks those sources incomplete. Fixed by limiting the claim to the independently drawn cast/creatures and naming the derivative exception. Verified fix: commit a926e33 on PR #4558.

## Acceptance

Release-facing records distinguish independent art from supplied-art derivatives and never mark an incomplete source complete.

## Status and ownership

Tracked by GitHub issue #4573 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
