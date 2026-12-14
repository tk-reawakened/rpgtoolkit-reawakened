---
id: 33
type: story
title: "Build a shared sectioned form for built-in and plugin fields"
parent: epic-editor-foundation
covers: [CAP-15, CAP-18]
after: [6, 31]
tracker_id: "#5112"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5112"
hitl: true
risk: medium
---

# Build a shared sectioned form for built-in and plugin fields

## Description

Build a reusable sectioned form in shared editor-ui, using the owner's VS Code Settings screen as a visual reference for grouped fields, familiar controls, labels and explanations, with .gam settings as its first built-in use and a controlled plugin-style field group as an extensibility check.

## Acceptance Criteria

Verify: The .gam settings editor uses the shared sectioned form and edits representative existing fields through the existing document/model command path; validation, undo/redo, save/reopen and loading the resulting game continue to work without losing authored data. A controlled plugin-style declarative field-group fixture renders through the same form path without bespoke UI, project-supplied executable code or a changed trust/loading policy. Labels, explanatory text, grouping, keyboard access and accessible names are usable in the browser-host proof and follow the shared editor design language. The owner reviews the implementation plan before coding, and no stable extension API is claimed or published by this ticket.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-foundation/epic-editor-foundation.md
- docs/editor-ecosystem/extensions.md#owner-direction-shared-forms-2026-12-13
- docs/design/editor-design-language.md
- docs/design/captures/ux-review-2026-12/vscode-settings-form-reference.png (visual reference only)
- ADR 0024 (Proposed; this ticket does not approve its API or schema choices)
