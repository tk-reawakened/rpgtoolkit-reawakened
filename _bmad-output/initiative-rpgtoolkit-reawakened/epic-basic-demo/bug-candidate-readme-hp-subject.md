---
type: bug
title: "Candidate README said the Hero lost HP when the Slime was damaged"
tracker_id: "#4650"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4650"
---

# Candidate README said the Hero lost HP when the Slime was damaged

## Symptom and evidence

The README's continuous-proof bullet read "hero at full HP 30→24"; the recorded HP is the enemy Slime's. `enemyHp()` reads enemy actors and `sequence.json` records that drop. Fixed by naming the Slime and stating the Hero's HP does not change.

## Acceptance

README wording matches `sequence.json` and the captures, and names which fighter's HP moved.

## Status and ownership

Tracked by GitHub issue #4650 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
