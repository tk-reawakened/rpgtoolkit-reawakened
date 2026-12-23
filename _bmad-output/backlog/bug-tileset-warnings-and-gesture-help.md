---
id: 138
type: bug
title: "Tileset warnings and gesture help miss the action or consequence"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#5267"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5267"
refined: false
hitl: false
risk: low
severity: P2
---

# Tileset warnings and gesture help miss the action or consequence

## Acceptance

- [ ] An autotile set with missing shapes says so while its section is closed, and a button goes to the list. Proof: `tools/browser/tests/editor-autotile.spec.ts`.
- [ ] The legacy autotile details are short, and Help explains the slot order.
- [ ] Shape tools say that one key press starts the shape and the next ends it. Proof: `tools/browser/tests/editor-artwork.spec.ts`.
- [ ] The shared tileset note says that saving updates boards. Proof: `tools/browser/tests/editor-artwork.spec.ts`.
