---
type: feature
title: "Implement the extravagant editable title screen"
ticket: 7
status: draft
risk: high
---

# Implement the extravagant editable title screen

## Goal

Use the approved title and audio, retaining the upper rainbow exactly as created, with only minimal necessary adaptation elsewhere. Deliver usable game resources with real New Game, Continue, Settings and host-appropriate Quit actions and shared preferences.

## Acceptance

Compare the running upper rainbow with the approved animation in normal-motion mode; the lower controls remain live and are outside the exact-match comparison. Verify the chosen arrangement and mix through the shipped audio path, and check the static reduced-motion presentation separately. On shipped players all controls work immediately. Continue is disabled without candidate saves; corrupt-only and incompatible-only candidates are clearly refused on activation without deleting saves or trapping the title. No validity probe loads into live state. Volume, gesture-gated audio and readable shared reduced-motion composition work. Settings invokes 34.7's documented presentation-independent model/action surface over the shared owner; this handoff must exist before implementation, and `a11yPref` remains read-only.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own title resources/programs only; common project assembly and startup selection stay with the installer/integration lane.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
