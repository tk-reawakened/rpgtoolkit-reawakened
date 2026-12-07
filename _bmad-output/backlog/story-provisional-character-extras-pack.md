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

The draft consolidation PR #4750 (PR #4558, which first carried them, was closed without merging) preserves additional traditional/less-futuristic generated character variants. Owner direction is to keep them as creator-visible extras under distinct IDs, without replacing curated Demo identities or claiming rights clearance. AI-generated assets are acceptable to the owner, and his recorded statement (“all that was made by me and my AI tooling. so yes CC0 is fine”) is his CC0 grant for his own contribution and AI tooling. The remaining blockers are listed in `media/basic-demo/workbench/people-creatures/proof/reference/EXTRAS.md` (Rights record).

## Acceptance Criteria

1. Keep an optional `people-creatures-extras` library pack with distinct `extra-*` IDs, catalog-visible and not selected by the curated Demo theme.
2. Keep `NOASSERTION`/provisional rights, per-source terms and lineage evidence; never claim release clearance.
3. Preserve source prompts, model/session records and digests outside the pack and link them from the pack notice.
4. Validate the pack with the existing content-pack validator and `content:generate`, and prove no Demo identity/source file is replaced.
5. Complete independent identity/style selection of eligible variants and a rights decision before any clearance claim or curated integration. The rights decision needs the account and plan that ran the 24 generations (and authority to dedicate its output if it is not the owner's), the tool and account behind the supplied Hero/Mum sheets, and a maintainer decision to ship on the owner's CC0 statement and OpenAI's output assignment.

## Verification

Run the content-pack/new-project tests, `content:generate --check`, and a focused install/plan check for `people-creatures-extras`. Confirm the pack remains optional and distinct from `basic-demo-opening` and `people-creatures`.
