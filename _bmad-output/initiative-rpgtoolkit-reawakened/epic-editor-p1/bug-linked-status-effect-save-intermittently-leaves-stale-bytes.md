---
id: 31
type: bug
title: "Linked status-effect save intermittently leaves stale bytes in VS Code browser test"
parent: epic-editor-p1
covers: [CAP-16]
after: [10]
refined: false
hitl: false
risk: medium
severity: P2
---

# Linked status-effect save intermittently leaves stale bytes in VS Code browser test

## Description

The linked status-effect editor browser test intermittently reads the original HP bytes after the form Save action instead of the edited signed value; base main passed while PR #3691 failed in unit (8), and the test path is unchanged by that PR.

## Reproduction

1. On the base `main` SHA `1fa61582d848ea490d6e751853fb0b727db95b71`, run unit (8): [run 46352254549](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46352254549), job `141628495180`, passed.
2. On PR #3691 at `a82abf694076a696b968358f3c42b7925d2c4d78`, run unit (8): [run 46387253280](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46387253280), job `141740732148`, failed at `tools/editor-vscode-test/test/battle-data-browser.test.ts:140`.
3. The test opens a linked status-effect document, edits HP from `2` to `-5`, presses the form Save, and compares the saved bytes. Actual bytes retained `2, 0`; expected edited bytes were `251, 255`. The test file is unchanged by #3691.

## Cause Hypothesis

There may be a timing or persistence race between the linked status-effect form, its Save action, and the memory-backed workbench file provider. The base-pass/PR-fail pair shows intermittency but does not establish the cause or a PR regression.

## Acceptance Criteria

1. **Resolve the observed stale-byte behavior.** Given the linked status-effect editor, when HP is edited and the form Save is used, then reopening the linked file returns the exact edited bytes.
2. **Keep a meaningful regression proof.** Given the targeted browser workbench test, when it is run repeatedly, then the byte-exact Save/reopen assertion remains enabled and catches an actual persistence failure without skips or weakened expectations.
3. **Or, record no-change evidence.** Given the failure reproduction, when the root cause is investigated, then either the actual save behavior is shown to be correct and the test-host race is proven, or a real defect is fixed; the issue records the evidence and CI runs.

## References

- parent — `_bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/epic-editor-p1.md` / Epic 13 issue #1359
- originating story — #1735 (13.10)
- observed during — PR #3691; the test path and editor code are unchanged by that PR
- Related but distinct native Save All/Close issues — #3385 and #3477
