---
id: 191
type: bug
title: "Keep legacy curation browser journey bounded under CI load"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4565"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Keep legacy curation browser journey bounded under CI load

## Evidence and acceptance

CI run 47527321613 browser editor-web job 145696767378 lines 561–587: legacy curation full journey timed out at 120s during final confirm after other concurrent browser work. Diagnose trace/evidence and split or reduce scenario/pacing rather than masking an actual failure or merely increasing timeout.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4565
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473, CI run 47527321613. Epic #1359 has reached GitHub's native sub-issue limit.

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Green on `main`: CI run [48413150098](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48413150098), job `browser (editor-web)` 148696399214 at `90213985b`, with the bounded legacy journey passing:
  - `tools/browser/tests/editor-tileset-curation.spec.ts:160` -> 26.8 s
  - `:303` -> 48.6 s
  - `:439` -> 24.9 s
  - `:514` -> 19.9 s
- The scenario is split/paced rather than merely raising the timeout, so the final confirm no longer collides with concurrent browser work.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4565 closed as completed. No product code change was required.
