---
id: 38
type: bug
tracker_id: "#5172"
title: "Prove a nonfocusable editor click prevents player focus handoff"
parent: epic-editor-foundation
covers: ["CAP-15", "CAP-18", "T-07"]
after: [36]
hitl: false
refined: true
risk: low
severity: P3
---

# Prove a nonfocusable editor click prevents player focus handoff

## Description

The Chromium proof already checks the click case after the run reaches Running or Stalled and asserts that the running-game iframe is not focused. The remaining P3 test-infrastructure gap is whether this proof detects a regression in pointer-based focus cancellation: two independent layers cancel pointer interaction, so a one-site mutation can leave the other layer masking the result. Prove the case against a dual-site pointer-cancellation mutation, or record existing evidence that meets the same bar. No product change is implied.

## Reproduction

1. At current `origin/main` revision `b7985718f8f79fbebaf7528f9a5c29f21d0c16c6`, inspect the Chromium test `Run does not take focus after a nonfocusable editor click during launch` in `tools/browser/tests/editor-web-host.spec.ts`.
2. The test delays the player response, clicks nonfocusable editor space, verifies the document body is focused, releases the response, waits for Running or Stalled, then asserts that the running-game iframe is not focused.
3. The issue's prior description says this post-release assertion is missing, but it is present. The unresolved evidence is whether the test fails when pointer-based focus cancellation is bypassed at both independent layers while other focus guards remain intact.

## Cause Hypothesis

The test's post-release focus assertion exists, but no recorded mutation result establishes that it detects loss of pointer-based focus cancellation. Bypassing only one layer is insufficient because the other may still prevent focus handoff.

## Acceptance Criteria

1. **The existing browser proof detects loss of pointer cancellation**
   **Given** the delayed-launch click case
   **When** pointer-down focus-abandonment handling is temporarily bypassed at both independent layers, while other focus guards and eligibility checks remain intact
   **Then** the case reaches Running or Stalled and fails at the post-release iframe-not-focused assertion. Do not retain the perturbation.
2. **The shipped proof still passes**
   **Given** the implementation and test restored
   **When** the same focused Chromium test is run
   **Then** the case passes and the run still reaches Running or Stalled. No product-code change ships.
3. **Or: the proof already meets both criteria**
   **Given** existing evidence for the exact delayed-launch click case
   **When** the evidence is checked against the dual-site mutation and restored implementation
   **Then** the mutation fails at the post-release focus assertion after Running or Stalled, and the restored case passes. Record the revision and command; without this evidence the ticket stays open.

## References

- Parent story — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5158
- Proof under review — `tools/browser/tests/editor-web-host.spec.ts`, test `Run does not take focus after a nonfocusable editor click during launch`; post-release focus assertion at `origin/main` `b7985718f8f79fbebaf7528f9a5c29f21d0c16c6`
- Independent pointer-cancellation sites — `packages/editor-ui/src/run-focus-intent.ts` and `packages/host-web/src/run.ts`
- Focus handoff handling — `packages/host-web/src/run.ts`, before the Running/Stalled state is reported
- Existing issue — #5172 remains open pending meaningful dual-site mutation evidence; this ticket was discovered while reviewing #5161
