---
title: "Establish the board workspace and focus-following inspector"
type: feature
ticket: 1
status: draft
route: full
route_source: auto
risk: high
context: ["docs/design/board-authoring.md", "docs/design/editor-design-language.md", "docs/editor-ecosystem/commands.md"]
---

<frozen-after-approval reason="Board workspace and inspector acceptance">

## Intent

Keep the scene visible while the creator inspects an object or edits board settings. Give two visible boards, or two views of one board, independent selections. A shared inspector follows the active view without starting a second document or undo history.

## Boundaries & Constraints

- Use the [connected-editor board walkthrough](../../../docs/design/connected-editor/README.md#boards-and-artwork) for visual intent and the [board focus contract](../../../docs/design/board-authoring.md#inspector-focus-contract) for behavior. Keep the board on a neutral stage, a compact tool row above it, and a distinct inspector beside it. Project navigation stays in the shared frame. Use the existing tileset and object tools; the new outline, sheet integration, linked definitions and interaction workflows belong to later stories.
- Web/PWA uses the shared workbench, not embedded prototype chrome. VS Code uses native tabs/groups and a contributed, relocatable inspector. Use shared semantic theme roles; the prototype's page framing, artwork and fixed shelf widths are not shipping requirements. At narrow widths, provide named collapse/reopen controls before squeezing the canvas.
- One document owns data, Save and undo. Each view owns selection and viewport. Existing Run Game and Test Board semantics stay intact. Declare board actions once as `board.*` commands; selection controls remain selection, not commands. Do not copy mock logic, add a docking library, or change board formats.

## I/O & Edge-Case Matrix

| Scenario | Given / when | Then |
| --- | --- | --- |
| Focus and auxiliary controls | Boards A and B are visible and each has a selection; focus B then its toolbar, outline, tileset or inspector | The shelf identifies B and its selection; auxiliary focus retains B. A's selection returns on refocus. |
| Same document split | Two views of one board have different selections; edit in one view, then undo in the other | Both see the same authored change and undo; neither adopts the other's selection or zoom. |
| Delayed edit | Start an inspector action in A, then focus B before completion | Only A's captured project/document/view/object can receive the result. Closing A, invalidating the object (including deletion or reorder in another view), or switching project refuses with a clear reason. The replacement record and undo history stay unchanged. |
| Idle shelf reconciliation | Delete the inspected object from another view or close the active board without an edit pending | The old selection clears or reconciles immediately. A reused slot cannot inherit it. On close, use the host's actual next active editor. |
| Other editor or shelf lifecycle | Open a background tab, focus native text or another non-board editor, or move, hide and recreate the inspector | The background open does not steal focus. Non-board focus has no stale editable board controls. Reopening follows the active view without resetting its context. |

</frozen-after-approval>

## Code Map

- `packages/editor-ui/src/board-view.tsx`, `board-objects-view.tsx`, `board-properties-view.tsx` — reuse existing canvas, edit trackers and property providers; extract shared shelf content rather than mounting a second board editor.
- `packages/editor-model/src/board-editor.ts`, `board-document.ts`, `workspace.ts` — separate view state from shared edits and undo. The browser currently keys tabs by document; use 11.30's layout and workspace leases, with unique live identities for deliberate splits. A legacy kind/slot is not stable identity after deletion or reorder: validate a session identity at the authoritative edit boundary or conservatively invalidate the stale target.
- `packages/editor-ui/src/command-scope.tsx`, `editor-commands.ts` — share the scope with the inspector and its originating view. Existing toolkit documentation names the `editor-model` command declaration site and allow-list policy.
- `packages/host-web/src/workbench.ts`, `packages/host-vscode/src/custom-editor.ts`, `document-bridge.ts`, `extension.ts`, `extensions/editor/package.json` — bind the same shelf through active-view and close events. In VS Code, register the contributed view and route through the extension host by live panel identity, not document URI or whichever webview last sent a message. Restore compact view state without adding blanket context retention.

## Tasks & Acceptance

**Execution:**
- [x] Build on the merged shared frame and the closed Epic 12 prerequisites.
- [x] Route actions to live views and validate edit origin; prove that independent selections share saved bytes and undo without letting a reused legacy slot receive the old edit.
- [x] Keep the canvas directly beneath its tools; open settings in a separate shelf. Route board actions through the command registry, including browser keyboard undo and redo.
- [x] Bind the shared shelf to both hosts. Use native VS Code editor groups and a relocatable inspector; prove the browser's split, linked return and pending edits with real files.

**Acceptance Criteria:**
- Given either host and two real boards, the cases in the matrix pass by pointer and keyboard. Browsing, selection, and layout changes do not dirty either board. A shared-document split still saves and undoes through one model.
- Given focus in the shelf, Save uses #2950's existing pending-edit and Save behavior for the originating board. In the browser, converted actions appear once in the focused command palette and leave when a non-board editor takes focus. Existing Run Game and Test Board routes still work; native VS Code palette parity is not added by this story.
- Given a board settings visit, the board remains visible. Given normal and narrow panes, the creator can reach and reopen the inspector by keyboard without losing selection or mistaking a collapsed shelf for an empty selection.
- Given a real room in each host, record revision, host/version, viewport and theme for before/after evidence. Check light/dark and host high contrast; capture the active canvas, toolbar and inspector together. Use the mock as a comparison, not as acceptance evidence.

## Implementation Notes

- The connected-editor reference made the canvas the first priority. Keep mode and drawing controls immediately above it; less common clipboard and file controls sit below. The browser reserves the same dock tracks when focus changes, and stacks the shelf below the board at narrow widths.
- In VS Code, use **View: Move View → Board Inspector → New Secondary Side Bar Entry** to place it on the right. Keep native editor groups and accessibility behavior rather than drawing a second set of host chrome.

## Plan Change Log

- Independent planning review tightened live-panel routing, legacy slot invalidation and the Save/command regression checks.

## Review Triage Log

- The independent browser and native reviews targeted delayed actions, split-only saves and visits, the scope of toolbar commands, and reopening native inspector sessions. Correctness fixes and reproductions are tracked in the implementation PR.

## Verification

- Run focused model and command tests, `pnpm editor-ui-toolchain:test`, and the affected browser and VS Code board proof lanes. Perturb the stale-origin guard and confirm the real regression fails before restoring it. Preserve the actual data/undo and visual evidence in the implementation PR.

- Chromium 156.0.8078.4: the existing shared frame placed the board canvas at approximately y=612 in a 1440×960 light viewport; the canvas-first workspace places it at y=275. Reviewed the real light and dark views, plus a 960×900 forced-colour viewport. The browser board properties and board objects proofs exercised actual files, including cancelling a project switch, reopening the same file and saving the split-only board.
- VS Code Web 1.148.0-insider, Chromium 156.0.8078.4: real native board properties and objects proofs passed, including same-board split, independent view selection, shared save/undo, and moving the inspector to the Secondary Side Bar. The after-design capture recorded eight screenshots (normal and 640px panes in light, dark, HC light and HC dark), with no measured violations.
- The origin-guard perturbation rejected a weak test result: removing its comparison made the stale edit erroneously succeed and the regression failed; restoring the guard made the same case pass.
