---
id: 114
type: bug
title: "Use ordinary checkpoint reads without requiring managed-art capabilities"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4474"
tracker_status: done
status: done
hitl: false
risk: high
---

# Use ordinary checkpoint reads without requiring managed-art capabilities

## Description

Ordinary confirmation and unchanged recovery prerequisites require readProjectBounded, so actual VS Code cannot confirm existing TST/ISO/GPH/native palette edits.

## Acceptance Criteria

Verify: Use size-checked ordinary reads for ordinary checkpoint content and closed-target rereads; keep managed artwork strictly bounded. Prove real-adapter confirmation, not merely donor loading.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding L1: `packages/editor-model/src/checkpoint-groups.ts:422–435,1115`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4474
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Fixed by commit `9413e0d2c0`, carried in PR #4473.

- Persisted-byte comparison uses size-checked ordinary reads (`statProject` + `readProject`): `packages/editor-model/src/checkpoint-groups.ts:424-436`; authority filtering no longer needs bounded art reads: `:1120-1124`.
- Covering test: `packages/editor-model/test/checkpoint-groups.test.ts:91`. `node --test packages/editor-model/test/checkpoint-groups.test.ts` -> 57 pass, 0 fail (590.9 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified already fixed on `14634a209` (2026-12-09) and issue #4474 closed as completed the same day. No product code change was required.
