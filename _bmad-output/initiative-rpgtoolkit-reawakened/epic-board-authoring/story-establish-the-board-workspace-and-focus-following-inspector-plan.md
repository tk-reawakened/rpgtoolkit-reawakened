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
| Delayed edit | Start an inspector action in A, then focus B before completion | A's captured project/document/view/object receives the result only if still valid. B never receives it. Closing A, deleting the object, or switching project refuses with a meaningful reason. |
| Different editor or hidden shelf | Focus a non-board, or hide/move and reopen the shelf | No stale editable board controls on non-board focus. Reopening follows the actual active view and does not reset its context. |

</frozen-after-approval>

## Code Map

- `packages/editor-ui/src/board-view.tsx`, `board-objects-view.tsx`, `board-properties-view.tsx` — reuse existing canvas, edit trackers and property providers; extract shared shelf content rather than mounting a second board editor.
- `packages/editor-model/src/board-editor.ts`, `board-document.ts`, `workspace.ts` — separate view state from the existing edit/undo authority. The current browser `tabs.ts` uses document keys; use the delivered 11.30 layout alongside workspace leases, with stable per-view identities for deliberate splits.
- `packages/editor-ui/src/command-scope.tsx`, `editor-commands.ts` — share the scope with the inspector and its originating view. Existing toolkit documentation names the `editor-model` command declaration site and allow-list policy.
- `packages/host-web/src/workbench.ts`, `packages/host-vscode/src/custom-editor.ts`, `document-bridge.ts`, `extension.ts`, `extensions/editor/package.json` — bind the same shelf through real active-view and close events; register a native contributed view in VS Code. Preserve compact view state across webview recreation without relying on new blanket context retention.

## Tasks & Acceptance

**Execution:**
- [ ] Rebase on the merged shared frame (#3755 / 11.30) and confirm Epic 12 (#1358) completion in the ticket store. Verify 11.22/11.23 and the 11.31 toolkit (#3750); do not start implementation against an unmerged provider.
- [ ] Add explicit live view/selection routing and edit-origin checks in `editor-model`; test focus, view teardown, shared undo and stale completion against actual changes to both documents, not the emitted target label.
- [ ] Compose the canvas, existing adjacent tools and focus-following shelf in `editor-ui`. Put board settings in the shelf, with the canvas still visible. Convert board actions via `command-scope.tsx` and shrink the command allow-list for converted controls; keep one keyboard dispatcher and non-board focus out of the board's command scope.
- [ ] Bind the workbench and contributed view through `host-web` and `host-vscode`; keep VS Code transport in its host bridge. Extend the browser board proofs and VS Code board-object proof to exercise the matrix in the real hosts.

**Acceptance Criteria:**
- Given either host and two real boards, the cases in the matrix pass by pointer and keyboard. Browsing, selection, and layout changes do not dirty either board. A shared-document split still saves and undoes through one model.
- Given a board settings visit, the board remains visible. Given normal and narrow panes, the creator can reach and reopen the inspector by keyboard without losing selection or mistaking a collapsed shelf for an empty selection.
- Given a real room in each host, record revision, host/version, viewport and theme for before/after evidence. Check light/dark and host high contrast; capture the active canvas, toolbar and inspector together. Use the mock as a comparison, not as acceptance evidence.

## Implementation Notes

## Plan Change Log

## Review Triage Log

## Verification

- Run focused model and command tests, `pnpm editor-ui-toolchain:test`, and the affected browser and VS Code board proof lanes. Perturb the stale-origin guard and confirm the real regression fails before restoring it. Preserve the actual data/undo and visual evidence in the implementation PR.
