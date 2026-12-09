---
id: 98
type: bug
title: "Uncompressed GPH diagnostics do not identify the bad sample line"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4457"
tracker_status: done
status: done
hitl: false
risk: high
---

# Uncompressed GPH diagnostics do not identify the bad sample line

## Description

A complete 16×16 uncompressed GPH followed by a 257th sample is refused, but the error offset is set to the first sample rather than the extra token, and the session displays only the message, which contains no line. The author sees the file and count but cannot locate the bad input. Report the first extra token's physical line (or end-of-input for missing samples) in the displayed diagnostic, as the RLE branch already does.

## Acceptance Criteria

Display the first extra token’s physical line or the missing-sample end-of-input line together with the offending file.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4457
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/editor-model/src/tileset-curation-legacy.ts:403-405` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- The token parser reports the physical end-of-input line for a missing sample/token: `packages/editor-model/src/tileset-curation-legacy.ts:396-399`.
- Covering test: `packages/editor-model/test/tileset-curation-legacy.test.ts:246` — "uncompressed GPH diagnostics locate the extra token or physical end of input". `node --test packages/editor-model/test/tileset-curation-legacy.test.ts` -> 14 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4457 closed as completed the same day. No product code change was required.
