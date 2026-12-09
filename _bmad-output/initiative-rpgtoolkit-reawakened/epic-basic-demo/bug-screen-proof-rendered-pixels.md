---
type: bug
title: "Real-screen proof's final assertion counted expected pixels, not rendered ones"
tracker_id: "#4571"
tracker_status: done
status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4571"
---

# Real-screen proof's final assertion counted expected pixels, not rendered ones

## Symptom and evidence

The last assertion checked `matching(...).opaque > 0`, which counts opaque pixels in the expected PNG and passes if the fighter vanished. Fixed by waiting for the command box and asserting the rendered slot matches a rest frame. Verified fix: commit f7b6d8e on PR #4558.

## Acceptance

The assertion compares rendered pixels after the attack and fails when the slot is blank or shows a different stance.

## Status and ownership

Tracked by GitHub issue #4571 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.

## Verification

Delivered by PR #4750 (merge `72c6ea367f30cb36ed6b0ecf02e91fc2d13d0586`), re-verified on `origin/main` at `190f605d2`.

- Covering test: `packages/core/test/starter-people-creatures.test.ts:575-598` plays the attack out, then asserts the rendered slot matches a rest frame again (`stanceMatch(... "rest", 2) > 0.95`) and that the command box returned, instead of counting opaque pixels in the expected PNG.

## Merge record

Closed by PR #4750 at `72c6ea367f30cb36ed6b0ecf02e91fc2d13d0586` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4571 closed as completed.
