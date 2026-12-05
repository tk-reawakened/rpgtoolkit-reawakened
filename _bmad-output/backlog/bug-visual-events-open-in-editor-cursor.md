---
id: 77
type: bug
title: "VS Code visual-events proof fails to observe script cursor location"
parent: none
covers: []
after: []
assignee: ""
refined: false
hitl: false
risk: medium
severity: P2
tracker_id: "#3729"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3729"
---

# VS Code visual-events proof fails to observe script cursor location

## Description

The required VS Code Web editor proof has failed to observe the cursor location after “Open in editor” on two CI runs. One failure missed the second location; the newer failure missed the first. A focused macOS run passed once, so the issue does not yet establish whether source navigation, editor focus, or proof observation is wrong.

## Reproduction

1. Run the workflow’s **VS Code web editor acceptance proof** against its example-game workspace with `TKR_VSCODE_VISUAL_EVENTS_PROOF=1`.
2. The proof opens Visual events and invokes “Open in editor” for two opaque source blocks.
3. CI run #46428158418 passed the first location check, then failed to show `Ln 6, Col 1` within five seconds after the second action. CI run #47447043843 failed to show `Ln 1, Col 1` within five seconds after the first action.
4. Expected: after each action, the native text editor is focused at the corresponding source location. Actual: the CI proof could not observe the expected status-bar item; that does not establish the editor’s focus or caret state. The same focused proof passed once on macOS, which is not a Linux reproduction and does not explain either failure.

## Cause Hypothesis

The navigation action may not consistently return focus to the native editor, or the proof may observe the status bar before the editor settles. The cause is not established; diagnose both product behavior and proof timing.

## Acceptance Criteria

1. **Open in editor preserves and focuses the existing document**
   **Given** a Visual events pane and an existing `.prg` document with multiple opaque source blocks
   **When** either the first or last “Open in editor” action is activated
   **Then** navigation focuses and reveals the exact corresponding block in that same document, not a copy or a new document. It performs no rewrite or save and leaves source bytes/revision, the pre-existing dirty state, and Undo/Redo history unchanged; the native editor’s visible cursor location matches the target.
2. **The required browser proof protects navigation and preservation**
   **Given** the VS Code Web visual-events proof with clean and already-dirty existing `.prg` states
   **When** it activates both “Open in editor” actions
   **Then** it verifies native-editor focus and each exact cursor location; confirms navigation neither changes source bytes/revision nor saves, leaves a clean document clean and an already-dirty document dirty, and preserves existing Undo/Redo ordering including an available Redo; and the required `browser (editor-vscode)` CI lane passes after the fix without skipping the proof or weakening those checks.
3. **Cause is diagnosed without bypassing navigation criteria**
   **Given** the two CI failures and one focused macOS pass
   **When** the discrepancy is diagnosed
   **Then** evidence establishes whether product behavior or proof/CI observation is wrong. If the proof alone is at fault, product code may remain unchanged, but the correction must still satisfy criteria 1 and 2 and pass the required CI lane. This criterion does not replace or waive criteria 1 or 2; a local pass or skipped lane alone does not resolve the issue.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3729, original report and navigation requirement
- approved 14.2 plan — `_bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p2/story-build-a-runnable-visual-event-tracer-plan.md#L37` and `#L64`, same-document navigation with no rewrite, save, new document, or undo entry
- older CI job — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46428158418/job/141880621644, second-location timeout after first location passed
- current CI report — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3729#issuecomment-7427483565, first-location failure; tab selection does not establish focus or caret location
- current CI job — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47447043843/job/145439546530
- comparator evidence — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3729#issuecomment-7427589710, one successful focused macOS run

## Notes

- Assumption: this is a standalone backlog bug, outside Epic 30; the failing run’s code was unchanged from its base and the issue predates this documentation-only PR.
- Risk rationale: medium, because a faulty navigation change could break returning to source, while a weakened proof could hide that regression.
- Severity: P2 is provisional; a failed CI observation alone does not confirm user-facing impairment or a workaround.
- Evidence: the focused proof passed once on macOS; this does not explain the CI failures or prove the issue is a flake.
- Open question: determine whether native-editor focus/navigation or proof observation timing causes the CI discrepancy.
