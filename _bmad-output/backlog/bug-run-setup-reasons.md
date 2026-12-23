---
id: 140
type: bug
title: "Run setup gives untrue reasons and loses late results"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5293"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5293"
refined: false
hitl: false
risk: low
severity: P2
---

# Run setup gives untrue reasons and loses late results

Proof for every item: `packages/editor-ui/test/run-view.test.ts`.

## Acceptance

- [ ] Save and run says what is missing, not "Run in progress".
- [ ] While the form works, each action says whether it is saving, deleting or starting.
- [ ] A project that cannot be listed says so.
- [ ] Renaming the chosen setup and cancelling keeps it chosen.
- [ ] A save that fails after Cancel is reported in the header.
