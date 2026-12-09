---
id: 211
type: bug
title: "Resolve packaged curation proof stall after partial export refusal"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4787"
tracker_status: done
status: done
hitl: false
risk: medium
---

# Resolve packaged curation proof stall after partial export refusal

## Description and acceptance

Determine whether publication stalls or the packaged proof races the host after an injected partial-export write failure. Exercise the actual failure and recovery state through the packaged VS Code journey without weakening its assertions.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4787
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md)
- PR #4473 takeover run, `tools/editor-vscode-test/curation-proof.ts:227`; log `/tmp/tkr4473-preview-proof.log`.
- Epic #1359 has reached GitHub's native sub-issue limit; this issue is linked through this ticket.

## Merge record

Closed on PR #4473 merge at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); the closing comment records the green packaged `browser (editor-vscode)` curation/recovery proof on final head `036393a78`.
