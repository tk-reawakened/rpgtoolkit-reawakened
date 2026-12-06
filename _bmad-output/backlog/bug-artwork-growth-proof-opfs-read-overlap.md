---
id: 104
type: bug
title: "Browser artwork growth proof reads OPFS before the UI confirms both-file save"
parent: none
covers: []
after: []
assignee: ""
refined: true
hitl: false
risk: low
severity: P2
tracker_id: "#4810"
---

# Browser artwork growth proof reads OPFS before the UI confirms both-file save

## Description

The browser artwork proof reports a `NotReadableError` while reading `roof.tbm` from OPFS during the Grow sheet flow. The CI screenshot artifact shows the old 3 × 1 sheet and a disabled Grow button, so it captures growth still in progress; it does not show a successful growth or establish what happened after the failed read. The focused fixed proof separately passes after observing the both-files-written acknowledgment before reading the persisted bytes.

## Reproduction

1. Run the single cross-cell sheet-stroke browser proof in Chromium under CI load.
2. Open the sheet-growth flow and continue.
3. Actual: CI reports `NotReadableError` during the OPFS `roof.tbm` read. The attached `connected-sheet.png` screenshot shows the old 3 × 1 sheet with Grow disabled, not the completed state.
4. Expected: the proof waits for the both-files-written success acknowledgment before reading and asserting the persisted `roof.tbm` bytes.

## Cause Hypothesis

The OPFS read may overlap the write settling. The CI screenshot only shows that growth was still in progress when it was captured; it does not independently establish that the UI later reported success. The focused passing run after the wait reordering is separate positive evidence.

## Acceptance Criteria

1. **The browser proof observes successful persistence before reading OPFS**
   **Given** the sheet growth has been continued
   **When** the editor reports that both legacy files were written
   **Then** the proof reads `roof.tbm` and verifies its width and tile references without a read overlapping the write
2. **Existing artwork preservation assertions remain effective**
   **Given** the browser proof runs
   **When** it verifies the saved result
   **Then** it still checks the actual persisted bytes, TST contents, brush bytes, board bytes and pixels
3. **The proof does not hide a persistence failure**
   **Given** an OPFS read or parse fails
   **When** the proof runs
   **Then** the error fails the test without a catch or retry
4. **Or: no change is needed, with proof**
   **Given** the reproduction
   **When** it is run on the current code
   **Then** the expected behavior already holds, or the report was mistaken, with the evidence recorded in Notes — this supersedes 1–3

## References

- parent — none
- CI run — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47677878412, failed job 146171981997, screenshot artifact 16000380405
- bug report — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4810
