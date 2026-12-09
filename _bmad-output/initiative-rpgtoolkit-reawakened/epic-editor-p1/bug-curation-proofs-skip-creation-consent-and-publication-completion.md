---
id: 86
type: bug
title: "Curation proofs skip creation consent and publication completion"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4445"
tracker_status: done
status: done
hitl: false
risk: high
---

# Curation proofs skip creation consent and publication completion

## Description

The browser proof exports to a new `curation-export-16.gph`, then clicks Confirm without checking the non-atomic creation acknowledgement. The button must remain disabled for this new target, so none of the export round-trip assertions run. The packaged partial-publication proof similarly omits this acknowledgement for its new GPH. Check each required consent in the corresponding review and wait for successful publication or the intended refusal before reading backing bytes.

## Acceptance Criteria

Acknowledge each new-file review explicitly and await successful publication or the intended refusal before reading persisted output.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4445
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `tools/browser/tests/editor-tileset-curation.spec.ts:184-191` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `2068fc808`, carried in PR #4473.

- The browser proof acknowledges each new-file review explicitly before confirming and waits for successful publication: `tools/browser/tests/editor-tileset-curation.spec.ts:315,369` check "I understand an external file created at this path during creation can be overwritten", and `confirmSaved` polls for `Curation saved.`.
- The packaged proof carries the same acknowledgement (`tools/editor-vscode-test/curation-proof.ts:313,329`), but no CI job runs that journey; the evidence above is the executed browser lane.
- CI lane: `browser (editor-web)` ran `pnpm browser:test` in run [48386186801](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48386186801) at `8cc11e8e1`, success. Log line: check `tools/browser/tests/editor-tileset-curation.spec.ts:303` "browser host exports and imports GPH tilesets and converts isometric inserts" (47.9 s). Proof files are byte-identical between `8cc11e8e1` and `2068fc808`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified on `2068fc808` (2026-12-09) and issue #4445 closed as completed the same day. No product code change was required.
