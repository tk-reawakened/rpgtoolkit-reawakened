---
id: 198
type: bug
title: "Board journey proof: the player can stay after Stop on a second board-test run"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5416"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5416"
refined: false
hitl: false
risk: low
severity: P2
---

# Board journey proof: the player can stay after Stop on a second board-test run

`tools/browser/tests/editor-board-journey.spec.ts`, "the real board test saves first, names a refused save": the `Running game` iframe was still attached 5 s after **Stop** on the second, successful run, in two `main` CI runs (51526814109, 51535645329). The refused-save check before it passed. The cause is not established; the spec now reports what the click reached and what the page showed.

## Acceptance

- [ ] The cause is named from a failure's report or CI's page snapshot.
- [ ] A proof fails without the fix and passes repeatedly with it; if only the test is wrong, the issue moves to P3 `test-infra`.
