---
id: 59
type: bug
title: "GPH and ISO insertions omit the required pre-insertion preview"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4418"
tracker_status: done
status: done
hitl: false
risk: medium
---

# GPH and ISO insertions omit the required pre-insertion preview

## Description

Wildcard imports insert resolved files immediately into the draft. The public protocol has no ordered decoded preview and explicit accept/cancel step; converted ISO insertion needs the same gate.

## Acceptance Criteria

Show decoded ordered matches or converted ISO pixels before staging; cancel leaves draft unchanged and acceptance is one Undo step.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4418
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); correction R16 is within its existing acceptance scope.
- Review evidence: `tileset-curation.ts:283–301` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` at `99a5aada06f7ec98e575e16d202c5bda5d54ca84`, carried in PR #4473.

- Guard: `packages/editor-model/src/tileset-curation.ts:399-403` routes GPH/ISO insertions through a preview branch that leaves the draft unchanged until the preview is accepted.
- Covering test: `packages/editor-ui/test/tileset-curation-panel.test.ts:686,733,755` (*GPH insertion previews ordered decoded pages…*, *accepting a GPH preview creates one undoable draft operation*, *TST-to-ISO transfer previews converted diamond pixels before acceptance*) — 3 pass, 0 fail; whole file 25 pass, 0 fail (1.27 s).

## Merge record

Fixed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); verified fixed on `99a5aada06f7ec98e575e16d202c5bda5d54ca84` (2026-12-09) and issue #4418 closed as completed the same day. No product code change was required.
