---
id: 15
type: bug
tracker_id: "#5066"
title: "Desktop native Command Palette menu item missed in Ubuntu proof"
parent: epic-desktop-shell
covers: [CAP-18]
after: [14]
hitl: false
risk: low
severity: P3
---

# Desktop native Command Palette menu item missed in Ubuntu proof

## Description

One fresh Ubuntu 24.04/Xvfb desktop CI run did not show the Command Palette after dispatching the native View > Command Palette menu item. The proof timed out waiting for the overlay. This is a distinct symptom from the File > Close failures tracked in #5055. The cause is unknown; this CI occurrence does not establish that the product is broken or that the proof is wrong.

## Reproduction

1. Run the Ubuntu desktop proof in [CI run 49058073557](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49058073557).
2. In `tools/desktop/editor-menu.spec.ts`, the test `native application menu follows the command registry and saves through the shared workbench` reaches the native `view.commandPalette` dispatch after its save/close checks.
3. At line 487 it expects `.tkr-command-palette-overlay` to be visible.

Actual: the overlay was not found within the 5-second Playwright timeout; the Ubuntu desktop job [150903179457](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49058073557/job/150903179457) failed this test while its other 10 tests passed. Expected: the native menu command opens the visible palette.

The fresh CI run on the exact base commit `913e1c69f238d8d0a6a932be4d3a80d228f47939` completed green in [run 49057819243](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49057819243). No failed-job retry or rerun was made for this observation.

## Cause Hypothesis

The native command may not have reached or been accepted by the command-palette listener after the preceding editor interaction, or the proof may have observed the UI before it settled under the Ubuntu runner. Neither cause is established.

## Acceptance Criteria

1. **The native menu action works**
   **Given** the desktop editor is open with a project
   **When** the user chooses View > Command Palette from the native application menu
   **Then** the command palette becomes visible and can accept a command.
2. **The failure path is covered**
   **Given** the Ubuntu desktop proof
   **When** it exercises the native Command Palette menu action
   **Then** it asserts the palette appears through the real menu-command path and fails when that behavior is absent, without retries or a weakened timeout.
3. **Or: no product change is needed, with evidence**
   **Given** the recorded CI failure
   **When** the current code and proof path are investigated
   **Then** evidence explains why the product path already behaves as expected and what caused the CI observation; record that evidence here. This supersedes criteria 1 and 2.

## References

- Owning native-menu follow-up — #5050
- Desktop proof — `tools/desktop/editor-menu.spec.ts:487`
- Failed CI job — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49058073557/job/150903179457
- Green CI for base commit — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/49057819243

## Notes

- Evidence is one failed CI job and a green base-commit CI run; no ordinary-user reproduction has been established.
- Priority is P3 (low) based on the isolated CI-only observation; revisit if normal-use reproduction shows user impact.
- Keep the failure evidence. Do not rerun or retry a failed job to dismiss it.
