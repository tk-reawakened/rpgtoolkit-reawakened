---
id: 78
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

PR #4558 preserves additional traditional/less-futuristic generated character variants. Owner direction is to keep them as creator-visible extras under distinct IDs, without replacing curated Demo identities or claiming rights clearance.

## Acceptance Criteria

1. Keep an optional `people-creatures-extras` library pack with distinct `extra-*` IDs, catalog-visible and not selected by the curated Demo theme.
2. Keep `NOASSERTION`/provisional rights, per-source terms and lineage evidence; never claim release clearance.
3. Preserve source prompts, model/session records and digests outside the pack and link them from the pack notice.
4. Validate the pack with the existing content-pack validator and `content:generate`, and prove no Demo identity/source file is replaced.
5. Complete independent identity/style selection of eligible variants and a rights decision before any clearance claim or curated integration.

## Verification

Run the content-pack/new-project tests, `content:generate --check`, and a focused install/plan check for `people-creatures-extras`. Confirm the pack remains optional and distinct from `basic-demo-opening` and `people-creatures`.
