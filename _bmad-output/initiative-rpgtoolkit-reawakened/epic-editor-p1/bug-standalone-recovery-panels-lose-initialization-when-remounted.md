---
id: 96
type: bug
title: "Standalone recovery panels lose initialization when remounted"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4455"
tracker_status: done
status: done
hitl: false
risk: high
---

# Standalone recovery panels lose initialization when remounted

## Description

Open a curator from VS Code History, switch tabs, then return. The standalone panel leaves `retainContextWhenHidden` off, so VS Code can recreate the iframe when it becomes visible again. The recreated webview waits for `tileset-curation-initialize`, but the host posts that message only once at panel creation. Use a webview-ready handshake that can restore the current review on remount, or explicitly retain the panel's context.

## Acceptance Criteria

Use a ready handshake or justified retained context to restore the current review when the webview becomes live again.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4455
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); this defect is within its existing acceptance scope.
- Review evidence: `packages/host-vscode/src/tileset-curation-panel.ts:14-26` in the uncommitted implementation based on `14fd5f8cc3db05eed45b47d9e3c634e08cd6b535`.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- A remounted webview's `ready` awaits the in-flight request and replays the initial request or `recovery-list` when a snapshot exists: `packages/host-vscode/src/tileset-curation-panel.ts:19-31`.
- Covering test: `packages/host-vscode/test/tileset-curation-host.test.ts:651` — "standalone curation waits for ready then remounts against the existing review". `node --test packages/host-vscode/test/tileset-curation-host.test.ts` -> 18 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4455 closed as completed the same day. No product code change was required.
