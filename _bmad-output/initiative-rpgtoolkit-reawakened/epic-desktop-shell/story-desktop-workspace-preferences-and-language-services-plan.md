---
title: "Desktop workspace preferences and language services"
type: feature
ticket: 5
created: '2026-12-12'
status: built
baseline_revision: 'fadf7a2e7b2afa9a1e943df4b0f3b8dff63db8ca'
route: full
route_source: auto
risk: high
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

Creators can return to a recent desktop project, see their editor preferences, and edit a program from Game or Files with the shared Monaco and RPGCode language tools. Reuse the workbench already delivered on December 9; add desktop integration and verify it across a real restart.

## Boundaries & Constraints

**Always:** Preserve one document and undo history per project-relative identity ([ADR 0022 D1/D2/D6](../../../docs/adr/0022-shared-editor-authoring-contracts.md#d1--document-identity); [TOOL-10](../../../docs/spec/engine/rpgcode-tooling.md#tool-10)). Keep native paths and project authority in Electron main; recent entries are not grants. Keep `script-src 'self'`, sandbox, context isolation, no Node in the renderer, no remote/blob workers or service worker. Apply only the standalone Monaco permission in [ADR 0029](../../../docs/adr/0029-monaco-csp-style-src.md#decision).

**Never:** Add a preference schema, parser, Monaco-owned document store, or desktop editing UI. Do not change browser/VS Code behavior, player, OS file associations or installer settings. The merged 15.4 implementation (#5048) supplies project entry; #1761 stays open for installed-platform validation at epic end. 11.4, 11.5 and 11.7 landed via #2288, #2289 and #2708.

## I/O & Edge-Case Matrix

| Given | When | Then |
|---|---|---|
| A recent entry with an exact main in a multi-game folder | Reopen after restart | Open that game through the same validated staging path, with its original project handle. |
| A missing main, linked or replaced root identity, or dirty active project | Reopen is refused or cancelled | Explain why without switching authority or losing edits; reject unknown IDs. |
| Two roots have the same relative program path | Switch roots or dispose an abandoned candidate | Do not apply the old project’s diagnostics or retain its worker session. |

</frozen-after-approval>

## Code Map

- `packages/host-desktop/app/renderer.ts`: `prepareProject`, `showCandidate` and `retire` already mount and dispose the shared workbench. `file.reopenProject` is disabled.
- `packages/host-web/src/index.ts`: `createStoredFolderProject` accepts `codeEditor`, `languageWorkerUrl`, and `userSettings`; `webUserStorage` already defaults to the page’s local storage. `settings.ts`, `workbench.ts` and `language.ts` own settings, layout and worker sessions.
- `packages/host-desktop/src/main.ts`: `stageFolder`, `activateProject`, `projectIdForRoot` and `serve` own validation, stable IDs and the application origin. `services.ts` currently reports only the active project as recent.
- `tools/browser/bundles.mjs` and `tools/browser/editor-web/monaco-entry.ts` build the pinned Monaco surface, classic workers and Codicons. `tools/desktop/editor-app.ts` launches Electron with an isolated profile.

## Tasks & Acceptance

**Execution:**
- [ ] `tools/browser/bundles.mjs`, `tools/desktop/build-editor.mjs`, `packages/host-desktop/app/{renderer.ts,index.html}` — reuse worker build inputs, bundle shared Monaco with its CSS/font, pass the surface and RPGCode worker URL to the shared project factory, and use existing disposal paths.
- [ ] `packages/host-desktop/src/{security.ts,main.ts}` and `packages/host-desktop/app/index.html` — align header and meta policy for local Monaco styles/font and packaged dedicated workers; keep network, service-worker and navigation restrictions. Serve the packaged font with the correct MIME type and check it ships with existing notices.
- [ ] `packages/host-desktop/src/{main.ts,ipc.ts,preload.ts,services.ts}` and `packages/host-desktop/app/{renderer.ts,index.html}` — store bounded recents under the app profile only after activation; main keeps native paths and exact mains, renderer uses handles and the registered Reopen command. Reopen via existing verify/activate and dirty-work checks. Update directly affected bridge fixtures.
- [ ] `tools/desktop/editor-tracer.spec.ts`, `tools/desktop/editor-security.spec.ts`, and focused desktop unit tests — add restart, isolation and refusal scenarios. Keep all negative security coverage; pin the ADR’s narrow allowance rather than suppressing policy assertions.

**Acceptance Criteria:**
- Given an authored `.prg`, when Game and Files both open it, then both routes show one tab and the same edit and undo history in Monaco.
- Given an invalid script, when the creator corrects it, then live RPGCode diagnostics appear and clear in the correct document. Both packaged workers run locally; policy errors and silent fallback fail the proof.
- Given a user preference changed in the shared Preferences view, when the process quits and the same profile reopens the project from Recents, then the preference persists and the same program identity and diagnostics work without changing authored game bytes for the preference.

## Implementation Notes

## Plan Change Log

## Review Triage Log

- Owner approval (2026-12-12): plan approved; implementation, verification, independent review, and PR/merge authorized. Review metadata remains unset until code review runs.
- Round 1 (2026-12-12), fixed:
  - Monaco's emitted `renderer.css` was never linked, so the editor, widgets and marker decorations ran unstyled. `index.html` now links it, and the workspace proof reads the live stylesheet, widget layer, font and a generated error-decoration pseudo-element.
  - An explicitly chosen folder was refused when the filesystem reported no stable identity, and a failed recents write rejected the switch. Identity now gates only a Recents reopen, and remembering a project is best-effort after the switch. A lifecycle proof plants a directory at `recent-projects.json` and still opens the chosen project and the bare editor.
  - `file.reopenProject` was bound once, so the Palette kept "choose a recent project" after a selection. Host commands rebind when the list or selection changes; the tracer switches through the button and the Palette.
  - The workspace proof pooled worker URLs across two processes and asserted only the summary. It now captures workers and warnings per window, requires no worker-fallback warning, and asserts real markers and styling.
  - Missing coverage added: a second recent project opened through the controls, the unsaved-work prompt on that switch, a missing recorded folder, and cross-root document identity.
- Round 1 (2026-12-12), not a defect: the language client stays connected for `LANGUAGE_IDLE_MS` (5 s) after its last lease. It is the documented tab-switch behaviour, bounded, keyed by project main, and diagnostics stay scoped to their URIs; closing the application ends it at once. No retain of a closed project survives that window.
- Round 1 (2026-12-12), stale base: reports that the branch deleted `workbench.ts` active-tab layout (#4944/#5052) and epic-15 tracking (#5050) were the branch sitting on `fadf7a2e7`. After rebasing onto `origin/main`, those files and the ticket store are byte-identical to `main`.
- Merged (2026-12-12): PR #5054 at merge commit `c42f3025f`; issue #1762 closed and its Project item is done. The required CI gate passed on `4b5a66d80`. That run also exposed a conformance stub missing the two new bridge calls, fixed in `4b5a66d80`. Desktop platform validation for #1761 stays deferred to epic end.

## Verification

- `pnpm editor:build` — emits Monaco, CSS/font and both classic workers for `app://editor`.
- `pnpm editor:tracer --grep "workspace preferences and language services"` — real restart, same document and preference, diagnostics and local worker evidence.
- `pnpm editor:security --grep "strict policy|remote fetches|named bridge calls"` — only approved permissions; unknown/foreign access still refused.
- Run the changed desktop unit files with `node --experimental-strip-types --test`, then obtain independent review of the exact diff. Required CI remains the merge gate.
- Round 1 results: `pnpm editor:build`; the whole `tools/desktop/editor-tracer.spec.ts` file (9 passed, 1 pre-existing skip); the broken-profile lifecycle test; the CSP/page security pair; `node --test packages/host-desktop/test/recent-projects.test.ts packages/editor-model/test/command-definitions.test.ts` (9 passed); `tsc -p packages/host-desktop/tsconfig.json`; `eslint` on the changed files. Required CI passed the whole `gate` on `4b5a66d80` before merge.
