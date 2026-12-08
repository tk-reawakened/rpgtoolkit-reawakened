---
type: bug
title: "Content pack accepts a missing distributable notice"
ticket: bug-content-pack-accepts-a-missing-distributable-notice
tracker_id: "#4580"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4580"
status: in-review
---

# Content pack accepts a missing distributable notice

## Symptom, evidence and acceptance

**Symptom.** `packages/editor-model/src/content-pack.ts:201-209` never requires `Notices/<pack-id>.md`; the `small()` fixture is a notice-free pack that parses and plans, while `packStarter` tells the creator the notice is copied. Ordinary export should contain it.

**Proves the fix.** Require the exact notice path for every manifest and assert the exported archive contains it.


## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
