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

The browser proof for clicking nonfocusable editor space during Run checks that the document body receives focus before the player finishes loading. It does not check the focus outcome after loading completes and the player reports Running or Stalled. Add a check that catches a late player focus handoff after the creator has moved on; no product change is implied by this proof gap.

## Reproduction

1. At revision `95f6ade352277efc8ebce1cccf5d89d8550e2bc7`, inspect the Chromium test `Run does not take focus after a nonfocusable editor click during launch` in `tools/browser/tests/editor-web-host.spec.ts`.
2. The test delays the player response, clicks nonfocusable editor space, checks that the page body is active, then releases the response and waits for the run to reach Running or Stalled.
3. Actual: after release, it never checks whether the iframe took focus. Expected: the completed proof checks that the iframe remains unfocused after the run starts.

## Cause Hypothesis

The test asserts focus only before player readiness is released. The separate keyboard-focus and visibility tests check focus after release, but this click case does not.

## Acceptance Criteria

1. **The click case proves focus remains in editor chrome after launch**
   **Given** the browser proof has delayed player readiness
   **When** it clicks nonfocusable editor space, releases the response, and waits for Running or Stalled
   **Then** it asserts that the running iframe is not focused and that the launch still completes.
2. **The new assertion detects a missing cancellation guard**
   **Given** the new click-case proof
   **When** the pointer-based focus-abandonment behavior is temporarily removed
   **Then** the post-release focus assertion fails; with the shipped behavior restored, the focused test file passes. Do not retain the perturbation or change product code.
3. **Or: no proof change is needed, with evidence**
   **Given** the existing click-case proof
   **When** the same delayed-launch interaction is traced and exercised
   **Then** evidence shows that the existing proof already checks the focus outcome after release, or that the test cannot distinguish a removed cancellation guard, and this ticket records why. This supersedes criteria 1 and 2.

## References

- Parent story — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5158
- Proof under review — `tools/browser/tests/editor-web-host.spec.ts`, test `Run does not take focus after a nonfocusable editor click during launch` (introduced in #5161)
- Focus handoff implementation — `packages/host-web/src/run.ts`, Running/Stalled state handling
- Review evidence — #5172; the assertion gap was present at `64deb554668e2cc3d5f2663391bd1a48c617d43a` and unchanged by fixture-only head `95f6ade352277efc8ebce1cccf5d89d8550e2bc7`
