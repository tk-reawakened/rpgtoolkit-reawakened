---
id: 181
type: bug
title: "Keep live draft and external-text guards after curation discard"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4541"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Keep live draft and external-text guards after curation discard

## Description

Parent review caught a path-scoped exception that bypassed savedRefusal whenever current bytes matched disk after a previous discard. It ignored new held gestures and authoritative external text, and addressed a dirty-state symptom rather than the binary Revert cause.

## Acceptance Criteria

- Remove the eligibility exception. Fix the actual reverted dirty state, then prove new held drafts and externally authoritative text still refuse structural curation after an earlier discard.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4541
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473; `packages/editor-model/src/tileset-curation.ts:140–153 (uncommitted #4531 correction, snapshot 3544)`.
- [Explicit discard and authoritative-buffer contract](../../../docs/spec/editor/tileset-curation.md#confirmation-failure-and-recovery).

## Verification

Already fixed on `origin/main` at `190f605d2`, carried in PR #4473.

- Covering tests: `packages/editor-model/test/tileset-curation.test.ts:480` ("a newly held draft after accepted discard still blocks curation review") registers a held draft after an earlier discard and asserts review refuses with `/changed|pending edits/i`; `:498` asserts an authoritative host text buffer still refuses at the eligibility boundary after a discard.
- The path-scoped eligibility exception is gone; unrelated later staged work still refuses at `packages/editor-model/src/tileset-curation.ts:822`.
- Same run: 119 pass, 0 fail (1478 ms).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `origin/main` at `190f605d2` (2026-12-09) and issue #4541 closed as completed. No product code change was required.
