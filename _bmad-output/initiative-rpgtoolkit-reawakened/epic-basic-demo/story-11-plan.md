---
type: feature
title: "Offer the full offline catalog and safe selected imports"
ticket: 11
status: draft
risk: high
---

# Offer the full offline catalog and safe selected imports

## Goal

Extend the shared content installer with all released library families and the separate theme, including previewed dependency-complete additions to existing projects and explicit version adoption.

## Acceptance

Offline creators import only selected dependency-complete content. Theme-only import into Blank contains no mascot/story programs, startup changes or unrelated families and is usable in a different scene. A separately activated Demo boots from a formerly Blank project using its complete launch configuration, including initial character, board and program, while all other pre-existing files stay unchanged. Conflict/cancel, partial failure and explicit updates preserve the documented safeguards; successful import alone is not proof of successful activation.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own aggregate catalog and final shared installer changes; content families supply immutable manifests rather than editing this integration concurrently.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
