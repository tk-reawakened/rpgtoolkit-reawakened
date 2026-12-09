---
id: 92
type: bug
title: "The curator has no accessible region for its host entry points"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4451"
tracker_status: done
status: done
hitl: false
risk: high
---

# The curator has no accessible region for its host entry points

## Description

Both new end-to-end proofs find the open curator with `getByRole('region', { name: 'Curate tilesets' })`. The panel renders a `CommandScope` with its default `div` element; `aria-label` alone does not give a `div` a region role. The first panel visibility assertion fails even after the curator opens. Render the scope as a labelled section, or use a matching accessible root and locator.

## Acceptance Criteria

Expose the labelled curator as an accessible region and reach it through role-based browser and packaged locators.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4451
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-ui/src/tileset-curation-panel.tsx:234-234` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- The curator root is a labelled section: `<CommandScope as="section" ... aria-label="Curate tilesets">` at `packages/editor-ui/src/tileset-curation-panel.tsx:328`.
- Browser proof locates it by role and asserts visibility, grid display and the Set A heading: `tools/browser/tests/editor-tileset-curation.spec.ts:167-169`.
- CI evidence: run [48394407636](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48394407636) on `main` at `99a5aada0`, job `browser (editor-web)` [148637143404](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48394407636/job/148637143404) -> success (2026-12-09T20:34:16Z). The spec and panel are byte-identical between that SHA and `origin/main`.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4451 closed as completed the same day. No product code change was required.
