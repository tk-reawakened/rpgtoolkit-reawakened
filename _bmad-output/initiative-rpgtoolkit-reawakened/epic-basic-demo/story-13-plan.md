---
type: feature
title: "Prove creator edits in the exact exported game"
ticket: 13
status: draft
risk: high
---

# Prove creator edits in the exact exported game

## Goal

Exercise title/dialogue/map edits, usable-item behaviour, enemy combat data and visible-encounter script edits through real authoring surfaces and isolated exported playback.

## Acceptance

In each shipped editor a creator saves and reopens representative edits, launches the reopened project through normal Run and observes each change, then observes them again in the exact exported archive without source-project or engine-repository access. Item behaviour, enemy combat data and encounter membership remain separately observable in both routes.

The [production contract](../../../docs/design/basic-demo/starter-contract.md) is binding for this story's part of E1–E6. Do not reduce the manifest, substitute a fake screen, infer licence clearance, or bypass an unfinished provider to claim completion.

## Ownership and handoff

Own creator-edit acceptance evidence, not replacement item/enemy tools; unavailable provider acceptance blocks this story.

## Prerequisites

The entry's exact `after` list is authoritative. Rebaseline providers before starting; an in-review prerequisite is not permission to merge its consumer ahead of the actual provider. The [inception proposal](discovery/inception-proposal.md) records provider evidence and conditional host checks.

## Verification approach

Use focused tests of the changed behaviour and callers, authored data from the contract, and paced real-host proofs for changed UI. Every new test stays under the one-second rule or records the required exception. For high-risk file/state changes, independent review and failure-path host proof are the additional gate. No test or host proof has run for this unimplemented story.

## Design authority

Jensen authorized autonomous recommendations, design decisions, publication and reviewed merges during inception. No creative approval checkpoint is pending; unavailable credentials, reuse rights or genuinely unsupported provider contracts remain explicit blockers, not permission for a fallback.
