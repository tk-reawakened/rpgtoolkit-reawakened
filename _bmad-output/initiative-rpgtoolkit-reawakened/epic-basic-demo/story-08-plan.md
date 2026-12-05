---
type: feature
title: "Implement the phone as the actual game menu"
ticket: 8
status: draft
risk: high
---

# Implement the phone as the actual game menu

## Goal

Present messages, quests, party, item use, equipment, save/load and settings through one editable phone UI over the existing game-state owners.

## Acceptance

Players open the phone through the normal in-world menu action and complete every phone action with supported input. Cancel and failed saves/loads retain correct state, and the real opening's message/objective plus inventory/equipment restore without a second store or a stock-menu visual detour. Settings invokes 34.7's documented presentation-independent model/action surface, not a setter invented around read-only `a11yPref`.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own phone resources/programs and its documented game-state reads; consume the real Destiny message/main-objective records delivered by 33.2, then let 33.9 extend them. Common assembly stays with the installer/integration lane. No later quest-content dependency is hidden inside this story's acceptance.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
