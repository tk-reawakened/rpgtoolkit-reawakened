---
id: 166
type: bug
title: "Wait for asynchronous native curation publication with bounded backoff"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4526"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Wait for asynchronous native curation publication with bounded backoff

## Description

The packaged curation proof applied the default five-second locator deadline to asynchronous native publication. The real curator was still busy, not failed. Source inspection found no evidence of a re-entrant publication lock cycle.

## Acceptance Criteria

- Wait for the actual saved result using short polling slices with backoff and a finite overall deadline.
- Preserve consent, persistence, generated-output, pixel and unchanged-file assertions in both proof callers.
- On failure, report the real workbench and panel accessibility snapshots rather than hiding the awaiting surface.
- Pass the actual packaged and browser curation journeys after the change.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4526
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; `tools/editor-vscode-test/native-curation-journey.ts:21–32`.
- `bg_1105` failed at the five-second assertion; `bg_1106` passed the full packaged journey in 72.66 seconds including actual reloads and native publication.

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `tools/editor-vscode-test/native-curation-journey.ts:21-31` `confirmSaved` waits with bounded slices `intervals: [100, 250, 500, 1_000]` and a 30 s deadline, then prints the workbench and panel ARIA snapshots on failure.
- The packaged journey caller is `tools/editor-vscode-test/curation-proof.ts:8`; no CI job sets `TKR_VSCODE_CURATION_PROOF`, so the packaged caller is not CI-executed. The shared helper's browser caller does run in CI through `tools/browser/tests/editor-tileset-curation.spec.ts:514`. Lane gap: #4915 (`test-infra`).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4526 closed as completed the same day. No product code change was required.
