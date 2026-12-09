---
id: 95
type: bug
title: "Declared workspace-root games are rejected by curation"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4454"
tracker_status: done
status: done
hitl: false
risk: high
---

# Declared workspace-root games are rejected by curation

## Description

A valid `Main/*.gam` with an empty project path owns the workspace-root `Boards/` and `Tiles/` folders according to `projectLayoutOwnerForDocumentPath`. The VS Code factory rejects that owner solely because `projectFolder` is empty, even though schema 4 explicitly accepts it. Opening a board in such a declared game cannot start legacy curation; distinguish an absent or invalid game declaration from its valid empty folder spelling.

## Acceptance Criteria

Distinguish a valid empty project-folder spelling from a missing game declaration; allow declared root-layout legacy and native curation.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4454
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/host-vscode/src/custom-editor.ts:1045-1049` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- The owning project is resolved from the reserved `Main` folder only, including an explicitly selected main: `packages/host-vscode/src/custom-editor.ts:22-37`.
- Covering test: `packages/host-vscode/test/history-lifecycle.test.ts:878` — "custom editor curation recognizes an explicitly declared root layout but not an invalid Main". `node --test packages/host-vscode/test/history-lifecycle.test.ts` -> 70 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4454 closed as completed the same day. No product code change was required.
