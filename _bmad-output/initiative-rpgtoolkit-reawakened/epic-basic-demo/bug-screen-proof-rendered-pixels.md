---
type: bug
title: "Real-screen proof's final assertion counted expected pixels, not rendered ones"
tracker_id: "#4571"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4571"
---

# Real-screen proof's final assertion counted expected pixels, not rendered ones

## Symptom and evidence

The last assertion checked `matching(...).opaque > 0`, which counts opaque pixels in the expected PNG and passes if the fighter vanished. Fixed by waiting for the command box and asserting the rendered slot matches a rest frame. Verified fix: commit f7b6d8e on PR #4558.

## Acceptance

The assertion compares rendered pixels after the attack and fails when the slot is blank or shows a different stance.

## Status and ownership

Tracked by GitHub issue #4571 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
