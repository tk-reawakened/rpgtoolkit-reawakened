---
type: feature
title: "Ship Blank and Demo across installed editor hosts"
ticket: 12
status: draft
risk: high
---

# Ship Blank and Demo across installed editor hosts

## Goal

Bundle the complete catalog with each shipped editor and finish Blank/Demo creation plus PWA offline-cache readiness without copying the whole library into projects.

## Acceptance

Installed PWA and VS Code distributions create Blank and the full playable Demo with networking disabled and selected contents matching the preview. Interrupt caching on a pack unused by the Demo: offline readiness stays false, retry verifies the entire release against its manifest, and that independent pack then imports offline. Quota failures remain explicit and recoverable. Any shipped desktop editor passes the same journey through its own provider.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own distribution/cache wiring and host creation acceptance after shared installer; all editor actions use the CommandRegistry.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
