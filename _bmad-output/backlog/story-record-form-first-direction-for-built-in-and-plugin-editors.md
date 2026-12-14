---
type: story
title: "Record the shared form direction for built-in and plugin editors"
parent: none
covers: ["CAP-15", "CAP-18"]
after: []
hitl: false
risk: low
tracker_id: "#5110"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5110"
refined: true
---

# Record the shared form direction for built-in and plugin editors

## Description

Record the direction that built-in fields and future plugin-contributed fields can use one shared form capability, while the document and command path stays authoritative and specialist views remain available.

## Acceptance Criteria

1. **One form path serves built-in and plugin fields**
   **Given** the editor ecosystem proposal describes built-in and plugin contributions
   **When** a reader reviews its direction for forms
   **Then** it says that both built-in fields, including `.gam` settings, and plugin-contributed declarative fields can use the shared form capability
   **And** it keeps specialist views for work that a form does not express well
2. **The document remains authoritative**
   **Given** an authored value is shown in a shared form
   **When** the direction describes editing and saving it
   **Then** it leaves the value, validation, edits, undo and save with the existing document/model and command path
   **And** it does not introduce a second owner for authored data or persistence
3. **The direction does not freeze an API**
   **Given** the form and contribution APIs remain open
   **When** the planning page records the direction
   **Then** it labels the note as direction rather than an API decision
   **And** it leaves the schema, field vocabulary, controls, plugin loading or trust, validation execution, migrations, persistence details and host presentation open

## Boundaries

- Must not change: current editor APIs, plugin trust or loading policy, data formats, or document edit/save behavior.

## References

- editor contribution direction — `docs/editor-ecosystem/extensions.md`, "Owner direction: shared forms"
- shared document ownership — `docs/adr/0022-shared-editor-authoring-contracts.md`, D1-D3
- editor kinds and shared tools — `docs/editor-ecosystem/architecture.md`, "Layer 3: shared tools every kind gets"
- plugin editor proposal — `_bmad-output/initiative-rpgtoolkit-reawakened/research-editor-ux-for-beginners/flows/09-plugin-editors.md`
