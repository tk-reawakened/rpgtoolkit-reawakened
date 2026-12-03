---
id: 74
type: bug
title: "Desktop player probe can time out before initial live status"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#2005"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2005"
refined: false
hitl: false
risk: medium
severity: P2
---

# Desktop player probe can time out before initial live status

## Description

A packaged desktop probe can stop before it sees the player's first live status. One generated SF3 package completed the primary launch, then its same-bank control failed before SF3 capture on the next Electron launch. The probe must either observe a ready player or report meaningful evidence of the startup stage that did not complete. Missing live status must not be presented as an audio result.

## Reproduction

1. On macOS, use the packaged SF3 proof at branch head `fafed6132a6e185002605f0fd7a071cd8754d470` and run `pnpm desktop:sf3`.
2. The `SF3 under .sf2` run completes; the next `same-bank SF3 control` uses the same generated SF3 package.
3. The second Electron process exposes both debugging endpoints; the probe attaches to and focuses the app page.
4. The probe observes `window.__live ?? null` as null through 80 polls at 100 ms each, then exits before SF3 capture with `Error: the live page published no status`.
5. The captured Electron log contains debugger attachment, HID report-size warnings, and `ASR: No room in socket buffer: Broken pipe (32)`, but no renderer error. The occurrence record is https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2005#issuecomment-7393992560.

## Cause Hypothesis

The page publishes its first live status only after host launch information, package opening, and the first game advance. The recorded failure does not show which of those stages remained pending. It could be a delayed or stalled desktop startup, or the probe could be observing readiness incorrectly. The current evidence does not distinguish these possibilities.

## Acceptance Criteria

1. **The live player reaches the probe's readiness gate**
   **Given** a valid generated game package is opened in the packaged desktop player
   **When** the probe waits for the first live status
   **Then** it observes the actual game page's ready status before audio capture begins, or reports the specific startup stage that failed to complete
2. **Tests cover the condition found and fixed**
   **Given** the desktop readiness probe and its test suite
   **When** a ready page, a missing status, or a stalled startup stage is presented
   **Then** focused tests prove that readiness is accepted only for the actual live page and that a failure includes stage evidence without claiming audio success
3. **Or: no change is needed, with proof**
   **Given** the packaged reproduction
   **When** it is investigated with stage evidence
   **Then** the evidence identifies an external host condition or confirms that the probe was observing the wrong page, and proves no product or test change is needed

## References

- parent — none
- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2005
- occurrence record — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2005#issuecomment-7393992560

## Notes

- Open question: Which startup stage remained pending in the recorded run: page script load, launch-information IPC, package-open IPC, or the first session advance?
- Related observation: the separate #3740 investigation recorded `Starting live player…` before an audio measurement. This is a similar startup symptom only; the common root is not established.
- Decision: keep #2005 as a standalone backlog bug linked to its existing GitHub issue; do not create a duplicate GitHub issue. 2026-12-03.
