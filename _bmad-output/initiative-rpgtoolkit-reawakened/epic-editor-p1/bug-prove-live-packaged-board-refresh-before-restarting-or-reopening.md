---
id: 140
type: bug
title: "Prove live packaged board refresh before restarting or reopening"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4500"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Prove live packaged board refresh before restarting or reopening

## Description

Restart clears the cache before the only pixel assertion, and manually opening the board after Return to board hides a wrong return target.

## Acceptance Criteria

Verify: Check the original warm frame after publication and the actual returned frame before any restart/manual navigation.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A2: `tools/editor-vscode-test/curation-proof.ts:178–184`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4500
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed in code on `origin/main` at `f15c43b8f` by PR #4473's proof corrections (`cef66a19f` onward). The packaged lane that runs this proof is not CI-executed; its lane gap is tracked in #4915.

- The original warm frame is asserted after publication and before the restart: `tools/editor-vscode-test/curation-proof.ts:254` reads board pixel `[31, 177, 83, 255]`; `:255` restarts.
- The actual returned frame is asserted before any other navigation: `:297-301` reopens the board through the native Quick Open helper (`openBoard`), asserts the visible canvas pixel `[31, 177, 83, 255]`, and asserts the board file is byte-identical to `boardBefore`.
- Not CI-gated: no workflow sets `TKR_VSCODE_CURATION_PROOF` — see #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4500 closed as completed the same day. No product code change was required.
