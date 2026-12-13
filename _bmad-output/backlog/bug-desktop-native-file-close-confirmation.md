---
id: 114
type: bug
title: "Desktop native File > Close must confirm unsaved work"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5055"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5055"
refined: true
hitl: false
risk: low
severity: P2
---

# Desktop native File > Close must confirm unsaved work

## Description

The Ubuntu desktop editor's native File > Close command failed to show the unsaved-work confirmation in two CI runs. The root cause is unknown; this ticket tracks the observable behavior, not a presumed implementation defect.

## Reproduction

- Issue #5055 documents PR #5053 run 49010889969, Ubuntu desktop job 150755137064.
- Reproduced in PR #5062 run 49046504955, Ubuntu desktop job 150865661992: `tools/desktop/editor-menu.spec.ts:443-446` invoked native `file.close` after changing the title; expected one dialog within five seconds, received zero.
The focused real Electron proof passed once and then 5/5 repeated Xvfb runs locally; those runs do not explain the CI failures. No root cause has been established.

## Acceptance Criteria

1. **Dirty close asks before closing**
   **Given** an open desktop workbench with a document whose unsaved title change is observable
   **When** the user chooses File > Close from the native menu
   **Then** the unsaved-work confirmation appears before the document closes.
2. **Cancel preserves the document and change**
   **Given** the native close confirmation is open
   **When** the user chooses Cancel
   **Then** the document remains open and the unsaved title change remains present.
3. **The real desktop proof guards both outcomes**
   **Given** the desktop native-menu proof on Ubuntu/Xvfb
   **When** it exercises dirty File > Close and Cancel
   **Then** it asserts the confirmation appears and Cancel preserves the open document and edit, without weakening either assertion.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5055
- failed job — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49046504955/job/150865661992
- earlier occurrence — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49010889969/job/150755137064
- test — `tools/desktop/editor-menu.spec.ts`
- observed behavior — native `file.close` confirmation in `tools/desktop/editor-menu.spec.ts`
