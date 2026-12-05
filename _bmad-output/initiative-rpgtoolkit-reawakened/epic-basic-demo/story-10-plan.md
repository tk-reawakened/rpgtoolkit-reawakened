---
type: feature
title: "Complete the woodland companion battles and ending"
ticket: 10
status: draft
risk: high
---

# Complete the woodland companion battles and ending

## Goal

Finish the woodland/clubhouse/display-room route, recruit Pip, configure two visible stock encounters and Darren’s boss, and return the mascot through the scope-creep ending.

## Acceptance

A reproducible complete playthrough uses stock Fight, Special, Items and Run, equipment, ally targeting and distinct attack/healing specials. No additional Defend action is assumed. Escape/defeat and save/load preserve the ruled encounter state, and every playable board plus the global setting explicitly disables random encounters. Use 7.11's stock battle UI, not 7.12's replacement fight program, and consume 34.4's stock-battle action/navigation integration.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Continue the same game-content lane after 9; own encounter scripts, enemies, moves and ending integration.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
