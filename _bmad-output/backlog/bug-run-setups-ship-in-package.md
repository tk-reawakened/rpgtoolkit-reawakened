---
id: 136
type: bug
title: "Saved run setups are packaged and ship to players"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5288"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5288"
refined: false
hitl: false
risk: low
severity: P2
---

# Saved run setups are packaged and ship to players

## Acceptance

- [ ] A package leaves out everything under the project's `.tkr/` folder and lists it as excluded. Proof: `packages/editor-model/test/package-export.test.ts`.
- [ ] The check on the finished archive refuses a file under `.tkr/`. Proof: `packages/editor-model/test/document-history.test.ts`.
- [ ] The Help page and `docs/spec/formats/packaging-and-paths.md` say so.
