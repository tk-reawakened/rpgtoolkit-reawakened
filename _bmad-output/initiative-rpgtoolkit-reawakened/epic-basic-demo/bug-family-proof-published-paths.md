---
type: bug
title: "Family proofs rename and move files instead of using published paths"
tracker_id: "#4570"
status: in-review
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4570"
---

# Family proofs rename and move files instead of using published paths

## Symptom and evidence

The encounter and screen proofs mapped `Chrs/people/townsperson-shopkeeper.tem` to `Chrs/hero.tem` and `Enemy/creatures/wolf.ene` to `Enemy/wolf.ene`. The engine preserves subdirectories, so neither proof exercised the published copy. Fixed by staging the family at its manifest paths and answering by area+path (`starter-people-creatures.test.ts`).

## Acceptance

Both proofs use only published paths and fail when an alias path is requested. Verified fix: commit f7b6d8e on PR #4558.

## Status and ownership

Tracked by GitHub issue #4570 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.
