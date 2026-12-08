---
id: 96
type: story
title: "Package provisional traditional character extras as an optional creator pack"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4733"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4733"
refined: true
hitl: false
risk: low
---

# Package provisional traditional character extras as an optional creator pack

## Context

PR #4558 preserves additional traditional/less-futuristic generated character variants. Owner direction is to keep them as creator-visible extras under distinct IDs, without replacing curated Demo identities. On 2026-12-07 the owner directed that all content the project creates is CC0; the pack records that dedication for the project's own contribution, with provider terms and the unrecorded generating account kept as background.

## Acceptance Criteria

1. Keep an optional `people-creatures-extras` library pack with distinct `extra-*` IDs, catalog-visible and not selected by the curated Demo theme.
2. Record the project's CC0 1.0 dedication for its own contribution to the extent it holds rights, together with per-source terms and lineage evidence. Do not claim independent clearance, do not waive provider terms, and do not warrant that no other rights exist.
3. Preserve source prompts, model/session records and digests outside the pack and link them from the pack notice.
4. Validate the pack with the existing content-pack validator and `content:generate`, and prove no Demo identity/source file is replaced.
5. Complete independent identity/style selection of eligible variants and visual review before curated integration. The rights decision is the owner's 2026-12-07 CC0 direction; visual review remains the authority.

## Verification

Run the content-pack/new-project tests, `content:generate --check`, and a focused install/plan check for `people-creatures-extras`. Confirm the pack remains optional and distinct from `basic-demo-opening` and `people-creatures`.
