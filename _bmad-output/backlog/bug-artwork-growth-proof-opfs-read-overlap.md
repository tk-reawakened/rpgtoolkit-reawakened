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

The browser artwork proof can fail with a `NotReadableError` while reading `roof.tbm` from OPFS immediately after the Grow sheet confirmation. The editor later reports that both legacy files were written, and the screenshot shows the successful UI state. The proof should wait for that success acknowledgment before reading the persisted bytes, while keeping all existing persisted-artwork and rendering assertions.

## Reproduction

1. Run the single cross-cell sheet-stroke browser proof in Chromium under CI load.
2. Grow the sheet and press **Continue**.
3. The proof begins reading `roof.tbm` from OPFS before checking the UI message that confirms both legacy files were written.
4. Actual: the OPFS read can reject with `NotReadableError` while the write is settling, although the editor subsequently reports success.
5. Expected: observe the both-files-written success message before reading and asserting the persisted `roof.tbm` bytes.

## Cause Hypothesis

The proof reads OPFS while the save operation may still be completing. Its first persisted-byte poll begins before the UI confirms both writes have completed.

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
