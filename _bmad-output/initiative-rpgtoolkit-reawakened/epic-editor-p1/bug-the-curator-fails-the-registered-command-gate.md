---
id: 106
type: bug
title: "The curator fails the registered-command gate"
parent: epic-editor-p1
after: [5]
refined: true
tracker_id: "#4465"
tracker_status: done
status: done
hitl: false
risk: medium
---

# The curator fails the registered-command gate

## Description

The tile-selection button dispatches its registered selection command but lacks the command-check selection classification. The joined command gate reports one prohibited own-action control in the new panel.

## Acceptance Criteria

Classify this actual row selection without adding an allowlist exception. The command guard and panel selection/command tests must pass.

## References

- https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4465
- [Approved curation plan](story-tileset-curation-and-single-tile-conversion-plan.md); part of #1730's implementation.
- Evidence: packages/editor-ui/src/tileset-curation-panel.tsx:266–268; joined command-check output.

## Verification

Already fixed on `origin/main` (`2068fc808`; the current tip `14634a20` is the docs-only #4909 merge) by PR #4473 (merge `d543fb529`), which carried `9413e0d2c` (*feat(editor): add tileset curation and guarded publication*).

- The tile-selection button dispatches the registered selection command and is classified for the gate: `packages/editor-ui/src/tileset-curation-panel.tsx:305-306`.
- Covering test: `tools/editor-ui-toolchain/test/command-check.test.mjs:9` — "the editor-ui tree matches the allow-list exactly". `node --test tools/editor-ui-toolchain/test/command-check.test.mjs` -> 5 pass, 0 fail.

## Merge record

Closed by PR #4473 at `d543fb529c9861f6ba32784da50038bdc9e0f6b7` (2026-12-08); re-verified at `2068fc808` (2026-12-09) and issue #4465 closed as completed the same day. No product code change was required.
