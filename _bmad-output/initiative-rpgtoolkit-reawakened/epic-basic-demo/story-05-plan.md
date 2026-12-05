---
type: feature
title: "Finish reusable props icons and effects"
ticket: 5
status: draft
risk: medium
---

# Finish reusable props icons and effects

## Goal

Complete the contract’s vehicle, world-prop, item/action-icon and effect inventory while retaining useful archived variants and separating the Demo theme selection.

## Acceptance

A non-demo inventory and scene use the released props and icons at game size, and all advertised effects read correctly on light and dark backgrounds with valid bounds and provenance.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own prop/icon/effect sources and its per-family manifest; keep cast/scenery files with their owners.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
