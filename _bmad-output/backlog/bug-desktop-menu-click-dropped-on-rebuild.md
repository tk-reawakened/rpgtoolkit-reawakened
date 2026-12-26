---
id: 196
type: bug
title: "Desktop: a menu click on the command bar's own command is dropped if its registry is rebuilt just then"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5419"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5419"
refined: false
hitl: false
risk: low
severity: P3
---

# Desktop: a menu click on the command bar's own command is dropped if its registry is rebuilt just then

The bar's default registry is rebuilt when its inputs change identity, which opening a project does once. A native menu click published just before is refused without a message. Commands forwarded from another registry already survive it (#5263). The bar now keeps each of its own command objects until what the command acts on changes. Proof: `packages/editor-ui/test/shell.test.ts`.

## Acceptance

- [x] One of the bar's own unchanged commands still runs from a click published before the rebuild.
- [x] A command whose target changed is still refused.
