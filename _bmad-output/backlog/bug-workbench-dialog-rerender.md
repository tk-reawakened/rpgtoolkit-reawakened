---
id: 86
type: bug
title: "Workbench re-render drops a dialog mounted on the workbench element"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3364"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3364"
refined: true
hitl: false
risk: low
severity: P2
---

# Workbench re-render drops a dialog mounted on the workbench element

## Description

The browser workbench appended its modal dialogs to the same element that `mountShell` renders into. When the shell re-rendered, it replaced that element's children and took an open dialog with it, including one whose action was still running. The reviewed script workflow was fixed earlier by mounting on `document.body`; the new-board, recovery, asset-picker and preferences dialogs still used the workbench element.

## Evidence

- `packages/host-web/src/workbench.ts` mounted the new-board overlay, the recovery `<dialog>`, the asset picker and the preferences panel with `element.append(...)`.
- The script review in the same file already mounts on `doc.body` and survived the repro from #1741.
- A probe that pressed **Apply** in the script review saw the writes complete but `.tkr-script-workflow` was `null` and `reviewScripts()` never settled because the overlay had been removed with the shell's children.

## Cause

Appending a modal as a child of the shell's render root makes it part of the tree that the shell owns. A shell render replaces that tree, so the modal disappears even though its promise and focus state are still live. A modal belongs on the page body, outside the render root.

## Acceptance Criteria

1. **Dialogs mount on the page**
   **Given** the browser workbench opens New board, recovery, an asset picker or Editor preferences
   **When** the dialog is shown
   **Then** it is a child of `document.body`, not the workbench element.
2. **A render leaves an open dialog in place**
   **Given** the New board questions are open
   **When** the workbench refreshes its project tree and renders again
   **Then** the questions stay in the page and remain usable.
3. **Closing and focus are unchanged**
   **Given** any of the moved dialogs is closed or cancelled
   **When** it is dismissed
   **Then** it is removed from the page and focus returns to where it was.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3364
- implementation — `packages/host-web/src/workbench.ts`
- regressions — `tools/editor-vscode-test/test/new-board-hosts.test.ts`, `navigation-browser.test.ts`, `battle-data-browser.test.ts`
- related — #1741 (reviewed script workflow), #3363 (the first body-mounted dialog)

## Notes

- Decision (2026-12-06): move the remaining four workbench dialogs to `document.body`, matching the script review and the global fixed-position overlay stylesheet. The tests now query the page rather than the workbench element, and the new-board proof re-renders the tree with the questions open.
- Because the dialogs no longer disappear with the element, `dispose()` now closes the recovery dialog and cancels an open asset picker (resolving `{ chosen: false }`); the browser proof covers the picker case.
- Perturbation: restoring `element.append(overlay)` for New board makes the new regression fail; restoring the body mount makes it pass.
- No product behaviour other than modal lifetime and placement changes.
