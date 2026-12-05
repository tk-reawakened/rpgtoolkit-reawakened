---
type: feature
title: "Deliver cleared music sound and title elements"
ticket: 6
status: draft
risk: medium
---

# Deliver cleared music sound and title elements

## Goal

Deliver the eight cues and eighteen effects while preserving the already-chosen title audio and artwork. Use existing artwork rather than generating substitutes; additional art may follow the same designs where needed.

## Acceptance

All release assets have verified source and applicable rights records, audible loop and level checks in the shipped audio path, and no uncleared material enters a release pack. Preserve the approved title audio and the exact upper rainbow artwork; unresolved rights block the affected use, not license a replacement.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own music/sound/title-element sources and rights records plus the per-family manifest. Verify the approved assets' source terms before release; do not silently replace the owner's chosen title or audio.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
