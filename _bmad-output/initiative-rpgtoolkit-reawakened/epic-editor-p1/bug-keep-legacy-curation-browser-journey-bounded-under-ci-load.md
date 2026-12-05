---
id: 191
type: bug
title: "Keep legacy curation browser journey bounded under CI load"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4565"
tracker_status: in-progress
status: in-progress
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
