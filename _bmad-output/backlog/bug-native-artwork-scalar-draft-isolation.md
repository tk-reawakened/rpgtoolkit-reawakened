---
id: 70
type: bug
title: "Native artwork name drafts leak between layers, frames and regions"
parent: none
covers: []
after: []
tracker_id: "#3971"
refined: true
hitl: false
risk: medium
severity: P2
---

# Native artwork name drafts leak between layers, frames and regions

## Description

A valid native artwork source can give a layer, frame and region the same ID. Editing one name then shows that draft in the other records' name fields. Applying one can discard the other drafts. Each record's input and acknowledgement must remain independent. Editing and applying one field at a time is a workaround.

## Reproduction

1. Open a valid native artwork source with a layer, frame and region all using ID `shared`, named `Ink`, `Still` and `Bank` respectively.
2. In the source inspector, enter `Layer draft`, `Frame draft` and `Region draft` in their separate Name fields without applying them.
3. Actual: the fields share the most recently entered draft. Expected: each field retains its own text.
4. Apply the layer name. Actual: the other name drafts disappear with the shared draft entry. Expected: only the layer changes; the frame and region inputs remain unapplied, and Save remains blocked.

## Cause Hypothesis

Draft and acknowledgement bookkeeping appears to treat record IDs as globally unique. The native format gives layers, frames and regions separate ID namespaces.

## Acceptance Criteria

1. **Names remain independent across namespaces**
   **Given** the valid same-ID source from the reproduction,
   **When** distinct name drafts are entered and one is applied,
   **Then** only that record changes, the other accepted names stay unchanged, and their unapplied inputs remain available.
2. **Late acknowledgements preserve current input**
   **Given** an edit awaiting acknowledgement and drafts in the other namespaces,
   **When** newer input is entered before the response arrives,
   **Then** neither the newer input nor another record's draft is cleared. This holds whether the accepted snapshot arrives before or with the acknowledgement.
3. **Save, discard and history retain their existing meaning**
   **Given** accepted edits and remaining unapplied fields,
   **When** Save, discard, Undo/Redo and save/reopen are exercised,
   **Then** Save refuses unapplied fields, discard does not change accepted names, history changes only its target record, and saved bytes differ only at the deliberately edited values. Existing PNG bytes stay unchanged.
4. **Tests catch the reported condition**
   **Given** the focused tests and actual browser and packaged VS Code editors,
   **When** the same-ID reproduction is exercised,
   **Then** it fails on the reported behavior and passes on the fix. Controlled tests also cover late acknowledgements and newer input without sleeps.
5. **Or: no change is needed, with proof**
   **Given** the reproduction,
   **When** it runs on the current code,
   **Then** the expected behavior already holds, or the report is mistaken, with evidence recorded in Notes. This supersedes criteria 1–4.

## Boundaries

- Keep valid IDs, labels, record order and the separate native namespaces unchanged.
- Keep the existing source inspector layout, actions, geometry drafts, pending-edit convention and TextDocument authority.
- Do not add pixel drawing, PNG publication, placements or a file-format change.
- This bug does not complete #2322 or reopen the deferred new-payload work.

## References

- defect — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3971
- source — docs/spec/formats/native-artwork-source.md, Stamp, path, identity and records
- editor contract — docs/editor-features.md, Native editable artwork source
- design — docs/design/connected-editor/README.md, Boards and artwork

## Notes

- Risk: medium. A wrong fix can apply an unintended name to another record; pixel payloads are not edited.
- Assumption: keep this as a standalone bug linked to #3971 rather than changing the unfinished scope of #2322.
