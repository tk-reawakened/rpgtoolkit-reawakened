---
id: 197
type: bug
title: "content-validator rebuild tests miss inputs the rebuild script gained"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4863"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4863"
refined: false
hitl: false
risk: low
severity: P3
---

# content-validator rebuild tests miss inputs the rebuild script gained

`tools/content/test/content-validator.test.mjs` runs `rebuild-reviewed-archive.sh` in a scratch tree with stubbed tools. The script gained a hashed input (`media/basic-demo/SpcMove`) and a second `node` writer (`write-special-moves.mjs`); the test gained neither, and no CI lane ran it.

## Acceptance

- [ ] The scratch tree holds every hashed input and the expected steps match the script.
- [ ] The required `checks` job runs the file, so the next added input fails there.
