---
type: bug
title: "Candidate capture kept stale wind-up/contact screenshots on rerun"
tracker_id: "#4649"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4649"
---

# Candidate capture kept stale wind-up/contact screenshots on rerun

## Symptom and evidence

`candidate-attack-sequence.mjs` wrote `screen-windup.png` and `screen-contact.png` only when absent (`existsSync` guard), so a rerun with a changed clip could leave old stills. Fixed by deleting both at the start of each run and tracking first occurrence in memory.

## Acceptance

Every run overwrites both stills and asserts they were written in that run; a changed clip cannot leave a previous still.

## Status and ownership

Tracked by GitHub issue #4649 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
