---
type: bug
title: "Wolf south walk clip is four identical frames"
tracker_id: "#4568"
tracker_status: done
status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4568"
---

# Wolf south walk clip is four identical frames

## Symptom and evidence

md5 of `Bitmap/creatures/wolf/south-01..04.png` is `abbea779c692f0146095382b4ed5f95e` for all four, so `Misc/creatures/wolf/walk-south.anm` slides instead of stepping. The south branch of `wolf()` multiplies its only phase offset by zero.

## Acceptance

The south walk has visibly different steps, and a test checks each advertised walk clip contains a meaningful frame difference.

## Status and ownership

Tracked by GitHub issue #4568 (see `remote`); do not create another issue for it. Unlisted BMad leaf: no entry in the shared `tickets.toml`. Keep this leaf and the issue open until the fix is independently verified and merged. Supplied owner art is not replaced or edited.

## Verification

Delivered by PR #4750 (merge `72c6ea367f30cb36ed6b0ecf02e91fc2d13d0586`), re-verified on `origin/main` at `190f605d2`.

- The four south frames are now distinct: md5 `de497fb0...`, `a45634ea...`, `4c0054bb...`, `a7bae906...`.
- Covering test: `packages/core/test/starter-people-creatures.test.ts:256-264` asserts each advertised walk clip (wolf south/west/east/north) contains at least three cels that differ by >= 8 pixels. `node --test packages/core/test/starter-people-creatures.test.ts` -> 14 pass, 0 fail (2555 ms).

## Merge record

Closed by PR #4750 at `72c6ea367f30cb36ed6b0ecf02e91fc2d13d0586` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4568 closed as completed.
