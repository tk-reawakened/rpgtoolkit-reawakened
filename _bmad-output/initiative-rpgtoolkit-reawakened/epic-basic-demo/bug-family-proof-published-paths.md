---
type: bug
title: "Family proofs rename and move files instead of using published paths"
tracker_id: "#4570"
tracker_status: done
status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4570"
---

# Family proofs rename and move files instead of using published paths

## Symptom and evidence

The encounter and screen proofs mapped `Chrs/people/townsperson-shopkeeper.tem` to `Chrs/hero.tem` and `Enemy/creatures/wolf.ene` to `Enemy/wolf.ene`. The engine preserves subdirectories, so neither proof exercised the published copy. Fixed by staging the family at its manifest paths and answering by area+path (`starter-people-creatures.test.ts`).

## Acceptance

Both proofs use only published paths and fail when an alias path is requested. Verified fix: commit f7b6d8e on PR #4558.

## Status and ownership

Tracked by GitHub issue #4570 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.

## Verification

Delivered by PR #4750 (merge `72c6ea367f30cb36ed6b0ecf02e91fc2d13d0586`), re-verified on `origin/main` at `190f605d2`.

- Covering test: `packages/core/test/starter-people-creatures.test.ts:454-483` stages only the selected files at their manifest paths (`Chrs/people/<id>.tem`, `Enemy/creatures/<id>.ene`) and answers requests by exact published path, asserting `unanswered` is empty. Renames and basename aliasing are gone.

## Merge record

Closed by PR #4750 at `72c6ea367f30cb36ed6b0ecf02e91fc2d13d0586` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4570 closed as completed.
