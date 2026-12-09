---
id: 45
type: bug
title: "Curation checkpoint locking can deadlock native authoring"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4404"
tracker_status: done
status: done
hitl: false
risk: high
---

# Curation checkpoint locking can deadlock native authoring

## Description

Curation enters the checkpoint queue before taking project locks; native creation and retry take those locks before the queue. Overlap can leave each operation waiting for the other.

## Acceptance Criteria

Coordinate both operations without sleeps and prove both finish with project-lock-first ordering.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4404
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R01 is within its existing acceptance scope.
- Review evidence: `checkpoint-groups.ts:1382–1387` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.
- Delivery: `feat/1730-tileset-curation-implementation`, merged [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `fb09467bf` by commit `9413e0d2c0` (*feat(editor): add tileset curation and guarded publication*), carried in PR #4473.

- Curation takes the project and scene locks before the serial queue: `packages/editor-model/src/checkpoint-groups.ts:1512-1517`.
- Native creation takes the same locks before `createOnly`: `packages/editor-model/src/native-region-brush-create.ts:208,243`; creation retry/apply uses the same order at `checkpoint-groups.ts:1482-1486`.
- Queue actions acquire no project or scene lock (`checkpoint-groups.ts:338-346`), so the acquisition order is tileset lock → scene lock → serial queue and no cycle is constructible.
- `node --test packages/editor-model/test/checkpoint-groups.test.ts` -> 57 pass, 0 fail (0.57 s); regeneration partners `native-region-brush-create`, `tileset-curation-project`, `tileset-curation-recovery` -> 68 pass, 0 fail (1.05 s). `pnpm typecheck` and `pnpm lint` pass.
- Negative control: inverting `prepareCuration` to `serial(() => withTilesetProjectWriteLock(...))` makes the focus test deadlock (killed at a 3 s bound). With the bounded wait in this change, the inversion instead **fails in about 1.0 s** with `LockOrderInversion`-style message; restored, the test passes in about 6 ms.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `fb09467bf` (2026-12-09) and issue #4404 closed as completed the same day. No product code change was required; a follow-up bounded its regression test and documented the ordering.
