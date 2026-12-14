---
type: story
title: "Build a shared sectioned form for built-in and plugin fields"
parent: epic-editor-foundation
covers: [CAP-15, CAP-18]
after: []
tracker_id: "#5112"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5112"
hitl: true
risk: medium
---

# Build a shared sectioned form for built-in and plugin fields

## Description

Build a reusable sectioned form in shared editor-ui, using the owner's VS Code Settings screen as a visual reference for grouped fields, familiar controls, labels and explanations. Use .gam settings as its first built-in use and a controlled plugin-style declarative field group as an extensibility proof, while preserving specialist editors for work a form cannot express.

## Open design investigation

Compare reusable Preact/TSX component templates (using the accepted editor framework in ADR 0025), a data schema plus separate UI/presentation metadata, and a hybrid. Is a schema-driven approach actually simpler than TypeScript for built-in maintainers and plugin authors? YAML may be evaluated as a data-schema format, but is not the required or chosen format. Keep data validation and constraints distinct from presentation metadata such as labels, grouping, help and control choice.

Explore extensibility beyond a fixed control set: reusable form components and contributed controls for common needs, declarative composition, and specialist views or code-based editors when forms are insufficient. Home Assistant custom dashboard cards are inspiration only for an ecosystem that can register additional components; do not copy that system or infer a trust model from it. Evaluate registration, lifecycle and documentation for contributed components, versioning, usable no-code defaults, plugin-author complexity, runtime/build/distribution cost, cross-host viability, customization, and preservation of shared document/model command semantics. Preserve specialist code extensibility under the existing host policy; do not introduce trust tiers. These are investigation questions, not approval of a schema, API or implementation choice.
## Acceptance Criteria

Verify: The .gam settings editor uses the shared sectioned form and edits representative existing fields through the existing document/model command path; validation, undo/redo, save/reopen and loading the resulting game continue to work without losing authored data. A controlled plugin-style declarative field-group fixture renders through the shared path without bespoke UI or a changed trust/loading policy, while the design preserves specialist code-based editors for cases declarative forms cannot express. Labels, explanations, grouping, keyboard access and accessible names are usable in the browser-host proof and follow the shared editor design language. Before coding, the owner reviews an evaluation comparing Preact/TSX templates, a data schema with separate presentation metadata (including YAML as an option, not a requirement), and a hybrid. The evaluation covers plugin-author complexity; validation versus presentation metadata; registration, lifecycle, documentation and versioning of contributed controls; no-code defaults; customization; runtime/build/distribution and cross-host viability; and shared document/command semantics. It makes no schema, API or trust-tier decision.

## References

- parent — _bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-foundation/epic-editor-foundation.md
- docs/editor-ecosystem/extensions.md#owner-direction-shared-forms-2026-12-13
- docs/design/editor-design-language.md
- docs/design/captures/ux-review-2026-12/vscode-settings-form-reference.png (visual reference only)
- ADR 0024 (Proposed; this ticket does not approve its API or schema choices)
- docs/adr/0025-editor-ui-framework-preact-tsx.md (accepted UI framework; not a form representation decision)
