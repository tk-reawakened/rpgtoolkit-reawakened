---
id: 190
type: bug
title: "Fix browser document-switch cancellation proof after curation UI integration"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4564"
tracker_status: done
status: done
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

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering test: `tools/editor-vscode-test/test/web-shell-cancel.test.ts:10` ("cancelling a browser document switch unregisters only its candidate and preserves the dirty shown document") now targets the cancellation dialog by meaning and preserves the real dirty original/candidate cleanup.
- Green on `main`: CI run [48413150098](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48413150098), job `unit (4)` 148696398817 at `90213985b`, reports the test passing (1024.7 ms in the runner; 709 ms locally).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4564 closed as completed. No product code change was required.
