---
id: 211
type: bug
title: "Resolve packaged curation proof stall after partial export refusal"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4787"
tracker_status: in-progress
status: in-progress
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
