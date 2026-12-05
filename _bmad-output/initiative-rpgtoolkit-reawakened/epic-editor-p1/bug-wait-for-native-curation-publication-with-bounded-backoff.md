---
id: 166
type: bug
title: "Wait for asynchronous native curation publication with bounded backoff"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4526"
tracker_status: in-progress
status: in-progress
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
