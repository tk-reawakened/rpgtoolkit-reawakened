---
id: 165
type: bug
title: "Resolve the native hot-exit conflict before continuing the curation proof"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4525"
tracker_status: done
status: done
hitl: false
risk: low
---

# Resolve the native hot-exit conflict before continuing the curation proof

## Description

The packaged proof reopens an unsaved recovered TST and immediately opens the curator, skipping the mandatory Keep my version / disk-version recovery choice. The curator correctly refuses the unresolved conflict; its pending-buffer control is absent. Evidence: bg1101 / local://749.log timeout at curation-proof.ts:312; RecoveryDocument.checkExternal always reports conflict until explicit resolution (document-backup.ts:223–233). Drive the real Keep my version button, observe the conflict disappear while the buffer stays unsaved, then exercise real curator discard and confirm unchanged disk bytes. Do not bypass or weaken production recovery guards.

## Acceptance Criteria

- The packaged proof chooses Keep my version through the real tileset editor after native restart.
- It observes conflict resolution without publishing the unsaved buffer.
- Curator discard then completes through real native Revert, with clean state, original pixels and unchanged persisted bytes.
- The complete packaged journey passes without weakening production conflict or authority guards.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md
- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4525
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- Delivery: draft [PR #4473](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4473).

## Verification

Already fixed on `origin/main` at `190f605d2` by PR #4473's correction commits, carried in merge `d543fb529`.

- `tools/editor-vscode-test/curation-proof.ts:452-456` reads the real "Changed on disk" group, clicks "Keep my version", asserts the group is hidden and the buffer remains "Unsaved changes" without saving.
- `tools/editor-vscode-test/curation-proof.ts:686-687` then exercises the curator's "Discard accepted buffer" and asserts persisted bytes still equal `beforeTstRefusal`.
- The packaged proof is not executed by CI (`TKR_VSCODE_CURATION_PROOF` is unset; only `tools/editor-vscode-test/run.mjs:138` reads it), so this is inspected code proof. Lane gap: #4915 (`test-infra`).

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified already fixed on `origin/main` at `190f605d2` (2026-12-09) and issue #4525 closed as completed the same day. No product code change was required.
