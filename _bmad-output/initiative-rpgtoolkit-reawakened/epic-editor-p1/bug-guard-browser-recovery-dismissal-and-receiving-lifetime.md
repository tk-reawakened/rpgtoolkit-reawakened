---
id: 128
type: bug
title: "Guard browser recovery dismissal and receiving lifetime"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4488"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Guard browser recovery dismissal and receiving lifetime

## Description

Escape closes the dialog without registered cancellation and leaves raw-port confirmation authority alive, allowing invisible writes after dismissal.

## Acceptance Criteria

Verify: Intercept native cancel, dispatch guarded cancellation, and bind authority to the dialog lifetime; prove no hidden publication.

## Evidence

Final review of implementation checkpoint `9413e0d2c0`, finding S2: `packages/host-web/src/workbench.ts:1125–1137,1145–1147`.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4488
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction remains in story #1730's existing acceptance scope.
- Delivery: `feat/1730-tileset-curation-implementation`, merged [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `4a86967aa` by commit `d8d6f3e204b54e718672246ebae939bd3f66eddd`, carried in PR #4473.

- `node --test packages/host-web/test/tileset-curation-recovery.test.ts` -> 5 pass, 0 fail. The Escape case fails with `Missing registered review cancellation` when the `cancel` click-through is removed, and with `Missing receiving review disposal with its recovery owner` when the owner-close revocation is removed.
- `node --test packages/editor-model/test/checkpoint-groups.test.ts packages/editor-ui/test/tileset-curation-panel.test.ts` -> 82 pass, 0 fail.
- Issue #4488 closed as completed on 2026-12-09; no further code change was required.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified on `4a86967aa` (2026-12-09).
