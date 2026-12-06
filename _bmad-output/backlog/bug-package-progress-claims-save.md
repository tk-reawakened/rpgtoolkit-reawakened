---
id: 88
type: bug
title: "Package progress claims to save open documents when it does not"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3604"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3604"
refined: true
hitl: false
risk: low
severity: P2
---

# Package progress claims to save open documents when it does not

## Description

Pressing **Prepare package** in the browser Game Settings package dialog showed `Saving open documents and checking the package…`. The package preflight does not save: it checks for unsaved or buffered work and refuses with a message such as `<path>: the editor still holds edits. Packaging does not save it for you.` The progress copy could make an author believe their changes were persisted.

## Evidence

- `packages/editor-ui/src/package-game-view.tsx` set the message before awaiting `onPackage`.
- The real preflight in `packages/host-vscode/src/package-preflight.ts` settles the live main editor and refuses when work is unsettled; it never calls `workspace.saveAll()`.
- The shell already renders the final refusal under the same status paragraph, so the progress text is the only claim that a save happens.

## Cause

The progress message was written for an earlier design that saved open documents before packaging. The current preflight explicitly refuses unsaved work instead.

## Acceptance Criteria

1. **Progress describes the check**
   **Given** the author presses **Prepare package**
   **When** the preflight is still running
   **Then** the status says it is checking for unsaved work and preparing the package, and does not say it is saving.
2. **A held preflight can be observed**
   **Given** a package action that has not settled
   **When** the shell renders the progress status
   **Then** the test can assert the exact copy before releasing the action.
3. **The refusal still replaces the progress**
   **Given** the held action resolves with a refusal
   **When** the shell settles
   **Then** the refusal message replaces the progress status.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3604
- implementation — `packages/editor-ui/src/package-game-view.tsx`
- regression — `packages/editor-ui/test/shell.test.ts`
- preflight — `packages/host-vscode/src/package-preflight.ts`
- related — #3535 (reviewed setup lifecycle)

## Notes

- Decision (2026-12-06): use `Checking for unsaved work and preparing the package…`; no product workflow changes.
- The regression holds `onPackage` unresolved, asserts the progress copy, then resolves a refusal and asserts the status replaced it. Reverting the copy to `Saving open documents…` fails the test.
