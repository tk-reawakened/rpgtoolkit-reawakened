---
type: bug
title: "Theme-only reuse is absent from starter acceptance"
ticket: 21
status: in-review
---

# Theme-only reuse is absent from starter acceptance

## Symptom and evidence

A working Demo and unrelated generic-pack scene do not prove the separate theme works without its story.

Draft discovery/inception-proposal.md:78 and story-11-plan.md:17 versus Epic33 E4. Found during independent review of the unmerged inception draft on branch `docs/4036-epic-33-inception`; these are planning defects, not claims that an unimplemented game failed at runtime.

## Correction and proof

Install only the theme into Blank; prove its dependency closure excludes story/startup and unrelated families and supports a different scene.

Independent re-review confirms a separately executable theme-only acceptance case.

The inception PR fixes this plan defect. The future implementation and provider issues remain open; closing this bug must not close their feature acceptance.
