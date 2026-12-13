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

The Ubuntu desktop editor's native File > Close command can leave unsaved work without showing the confirmation dialog. CI reproduced this twice: after editing the Game title, the native menu command was invoked, but the expected confirmation did not appear. The failure is consistent with the desktop renderer receiving native-menu commands but dispatching only `file.openProject` and `file.reopenProject` into its command registry.

## Reproduction

- Issue #5055 documents PR #5053 run 49010889969, Ubuntu desktop job 150755137064.
- Reproduced in PR #5062 run 49046504955, Ubuntu desktop job 150865661992: `tools/desktop/editor-menu.spec.ts:443-446` invoked native `file.close` after changing the title; expected one dialog within five seconds, received zero.
- In the main-process renderer, the native-menu listener at `packages/host-desktop/app/renderer.ts` handles `file.openProject` and `file.reopenProject` only; the shared command registry also owns `file.close`.

## Acceptance Criteria

1. **Native File > Close runs the registered close action**
   **Given** an open desktop workbench with unsaved document changes
   **When** the user chooses File > Close from the native menu
   **Then** the registered `file.close` command runs and the unsaved-work confirmation appears before the document is closed.
2. **Cancel preserves work**
   **Given** the native close confirmation is open
   **When** the user chooses Cancel
   **Then** the document remains open with its unsaved changes intact.
3. **All registered native commands route through the registry**
   **Given** a native-menu invocation for a currently registered command
   **When** it is delivered to the desktop renderer
   **Then** it dispatches through `CommandRegistry`, respecting existing revision and blocking-modal guards.
4. **The real desktop proof is regression-sensitive**
   **Given** the desktop native-menu proof
   **When** native `file.close` dispatch is removed
   **Then** the dirty-workbench scenario fails because the expected confirmation is absent; with the fix, it passes without weakening assertions.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5055
- failed job — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49046504955/job/150865661992
- earlier occurrence — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49010889969/job/150755137064
- test — `tools/desktop/editor-menu.spec.ts`
- likely implementation — `packages/host-desktop/app/renderer.ts`
