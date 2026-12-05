---
type: bug
title: "Gathering story depends on a later woodland route"
ticket: 17
status: in-review
---

# Gathering story depends on a later woodland route

## Symptom and evidence

33.9 must collect three woodland herbs, but the route was owned by dependent 33.10.

Draft story-09-plan.md:13–17 and tickets.toml:118–121; creative concept:233–237. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Give 33.9 the linked woodland gathering route, all pickups and chest; leave encounters/progression to 33.10.

Independent re-review confirms 33.9 can complete its gathering acceptance using only its declared prerequisites.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
