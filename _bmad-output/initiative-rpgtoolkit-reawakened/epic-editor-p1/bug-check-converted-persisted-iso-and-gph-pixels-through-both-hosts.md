---
id: 141
type: bug
title: "Check converted persisted ISO and GPH pixels through both hosts"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4501"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Check converted persisted ISO and GPH pixels through both hosts

## Description

ISO output checks only format/count after validating preview; GPH checks only the first opaque pixel and fixtures lack transparency.

## Acceptance Criteria

Verify: Reopen actual saved ISO and both GPH sizes, asserting independent asymmetric pixels and transparency through host publication.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding A3: `tools/browser/tests/editor-tileset-curation.spec.ts:337–344; tools/editor-vscode-test/curation-proof.ts`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4501
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `f15c43b8f` by PR #4473's proof corrections (`cef66a19f`, `1bf51670e`, `52808418e`, `b7205dcf3`). The issue has a CI-gated browser half and a packaged half that is not CI-executed (#4915).

- Browser half (CI-gated), `tools/browser/tests/editor-tileset-curation.spec.ts:303-437`: saved 16×16 and 32×32 GPH outputs are reopened and asserted with independent pixels and transparency (`:323`, `:361-362`, `:377`, `:437`), and the converted persisted ISO is reopened, asserted isometric with two tiles and checked pixels — source-mixed `(30, 1)`, opaque `(31, 0)` and transparent `(0, 0)` (`:428-435`).
- Packaged half, `tools/editor-vscode-test/curation-proof.ts:330-338` reopens both exported GPH sizes and asserts independent pixels plus `[0, 0, 0, 0]` transparency; `:871-877` reopens the converted ISO and asserts its asymmetric diamond pixels and transparency.
- Browser CI evidence: run [48398299277](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48398299277) at `2068fc808`, job `browser (editor-web)` 148650439820 success, log `editor-tileset-curation.spec.ts:303:1 › browser host exports and imports GPH tilesets and converts isometric inserts (47.5s)`.
- Packaged lane: no workflow sets `TKR_VSCODE_CURATION_PROOF` — see #4915.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `f15c43b8f` (2026-12-09) and issue #4501 closed as completed the same day. No product code change was required.
