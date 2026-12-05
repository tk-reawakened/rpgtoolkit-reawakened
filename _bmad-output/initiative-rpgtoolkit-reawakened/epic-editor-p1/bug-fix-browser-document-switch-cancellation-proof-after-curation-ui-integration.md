---
id: 190
type: bug
title: "Fix browser document-switch cancellation proof after curation UI integration"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4564"
tracker_status: in-progress
status: in-progress
hitl: false
risk: medium
---

# Fix browser document-switch cancellation proof after curation UI integration

## Evidence and acceptance

CI run 47527321613 unit shard 4 job 145696767387, lines 3878–3883: web-shell-cancel.test.ts:73 cannot find Cancel on first dialog. Preserve actual dirty original/candidate cleanup and target the correct dialog by meaning.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4564
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473, CI run 47527321613. Epic #1359 has reached GitHub's native sub-issue limit.
