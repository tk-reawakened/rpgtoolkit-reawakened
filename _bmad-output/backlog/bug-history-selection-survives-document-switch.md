---
id: 127
type: bug
title: "Reset History selection on document switch and surface restore"
parent: none
covers: ["CAP-15", "CAP-18"]
after: []
assignee: ""
tracker_id: "#5271"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5271"
refined: false
hitl: false
risk: medium
severity: P2
---

# Reset History selection on document switch and surface restore

GitHub parent #5245. Follow-up from merged PR #5256.

## Acceptance

- [ ] After switching documents, no action applies to the previous document's version, including its rows while the next timeline loads and a preview that arrives late.
- [ ] Cancel returns focus to the action that asked.
- [ ] Restore and delete sit above the preview, and a checkpoint says how many files its restore replaces.
