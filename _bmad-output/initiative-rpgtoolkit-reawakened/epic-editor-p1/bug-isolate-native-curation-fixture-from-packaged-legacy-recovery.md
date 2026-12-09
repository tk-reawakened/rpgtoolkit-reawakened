---
id: 151
type: bug
title: "Isolate the native curation fixture from the packaged legacy recovery restart"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4511"
tracker_status: done
status: done
hitl: false
risk: low
---

# Isolate the native curation fixture from the packaged legacy recovery restart

## Description

Installing the second native game before the legacy restart caused the strict main-file byte probe to reject the workspace, so the packaged proof never reached recovery.

## Acceptance Criteria

- Install the ordinary native fixture only when entering its native journey, after legacy restart and recovery.
- Keep managed fixtures separate and complete the real packaged curation journey.

## Evidence

bg_1079 observed two game files and a missing reload control. After moving fixture installation to the native boundary, bg_1080 performed the native restart and recovered the partial export.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4511
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by commits `fb6531248` and `b7205dcf3` carried in PR #4473. The packaged lane that runs this proof is not CI-executed; its lane gap is tracked in #4915.

- The ordinary native fixture is installed at the native journey boundary, after the legacy restart/recovery assertions: `tools/editor-vscode-test/curation-proof.ts:1049` calls `host.installNativeFixture()`, which is provided by `tools/editor-vscode-test/run.mjs:841-846` and writes only `nativeFixtures.ordinary`; the legacy proof's restart/recovery section precedes it.
- The managed fixture stays separate and is installed later, only for the managed-refusal proof: `curation-proof.ts:1070`, `run.mjs:847-850`.
- Not CI-gated: no workflow sets `TKR_VSCODE_CURATION_PROOF` — see #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4511 closed as completed the same day. No product code change was required.
