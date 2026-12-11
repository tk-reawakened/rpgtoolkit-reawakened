---
title: "Derive editor manifests from the kind registry and share status markup"
type: refactor
ticket: 2495
status: done
baseline_revision: 0eb1b9922
risk: medium
---

## Intent

ADR 0026 decision 7 says host manifests are produced from the document-kind registry, and its story 12.1, 12.8 and 13.20 notes record that the work was deferred each time a new kind arrived. The registry now has 20 kinds and five hand-maintained lists repeat what it already knows: the VS Code extension manifest's `customEditors` and `onCustomEditor:*` activation events (22 entries), `VIEW_TYPES` (7) and `DOCUMENT_KINDS_BY_VIEW_TYPE` (7 keys over 12 kinds) in `host-vscode`, and the `titles` map in `editor-ui/src/mount.ts` (19 labels). The settings, board and tile-bitmap views also each carry their own copy of the read-only note, save state, host-capability note and "changed on disk" conflict group.

Give the registry one projection that states which editor view each kind belongs to, derive both hosts from it, generate the VS Code manifest from it with a check that fails on drift, and render the status/conflict group once for all three views. No behaviour changes, no new user actions, and no new rows in the ADR 0038 command allow-list.

## Acceptance

- Every registered kind names exactly one editor view. `pnpm typecheck` fails when a kind omits it, and `editorViewProblems` reports a kind whose view is not in the view table.
- Adding a kind that names an existing editor view flows into that view's manifest selectors with no hand edit to the table, the generator, or a host list; a test proves this with a fixture kind.
- `extensions/editor/package.json` `customEditors` and `onCustomEditor:*` activation events are generated from the projection, and `node tools/editor-manifests/generate.mjs --check` fails when the file is edited by hand. The generated entries are byte-identical in content to the ones the extension ships today (selector order may follow registry order).
- `VIEW_TYPES` and `DOCUMENT_KINDS_BY_VIEW_TYPE` in `host-vscode` are derived from the projection; no host keeps its own list of view types or of which kinds a view type may dirty.
- The short tab and palette titles in `editor-ui/src/mount.ts` stay as they are. They are a separate, deliberately shorter presentation vocabulary ("Tileset", "Program", "Move"), and deriving them from `kind.label` would change text a person sees, so that cleanup waits for its own ticket.
- Views that are browser-only or served by the host's text editor (`tile-animation`, `program`) are declared in the projection with no VS Code custom editor, so the check can tell "deliberately none" from "forgotten".
- One `DocumentStatus` component renders the read-only note, save state and conflict group for the settings, board and tile-bitmap views with their existing class names; the three views' existing tests pass unchanged.
- The ADR 0038 command-check allow-list stays at one file and nine controls; the shared component adds no own-action controls.

## Verification

- `pnpm typecheck`, `pnpm lint`, `node --test packages/editor-model/test/*.test.ts packages/editor-ui/test/*.test.ts` and `node --test packages/host-vscode/test/custom-editor-events.test.ts` pass.
- `pnpm editor-ui-toolchain:test` passes and `node tools/editor-ui-toolchain/command-check.mjs` still reports `visual-event-pane.tsx` 9 as the only row.
- `node tools/editor-manifests/generate.mjs --check` exits 0, and a hand edit to a generated `displayName` makes it exit 1.
- `pnpm command-docs:check` passes unchanged (no command was added, renamed or removed).
- Negative controls, each reverted after being observed red: removing a kind's `editorView` fails `tsc -b packages/editor-model`; deleting the `font` row from the view table fails `editor-model/test/editor-manifests.test.ts` and the generator check; adding a fixture kind with an existing view id appears in that view without a table edit.
- The browser specs that open a board, the game settings and a tile bitmap still pass.

## Code Map

- `packages/editor-model/src/kinds.ts` owns `DOCUMENT_KINDS`; each `DocumentKind` gains a required `editorView`.
- New `packages/editor-model/src/editor-manifests.ts` holds `EDITOR_VIEWS` (view id, VS Code custom-editor view type and display name, provider class) and the `editorViewManifests` / `editorViewProblems` projections. It imports nothing at runtime, so a tool can read it after `tsc -b`.
- `packages/host-vscode/src/{custom-editor,extension}.ts` consume the projection; `editor-ui` already reads `DOCUMENT_KINDS` for what it needs and keeps its own short titles.
- New `packages/editor-ui/src/document-status.tsx` renders the shared status and conflict group; `settings-view.tsx`, `board-view.tsx` and `tile-bitmap-view.tsx` call it with their existing prefixes and command ids.
- New `tools/editor-manifests/generate.mjs` writes and checks the extension manifest, wired into `pnpm build` the way `tools/content/generate.mjs` is.
- ADR 0026's implementation notes record the resolution of decision 7.

## Dependencies and decisions

ADR 0026 decision 7 is the authority, with the architecture page's rule that no host lists kinds by hand. ADR 0049 keeps the VS Code host out of the go-live release but not out of the repository: this change adds no VS Code feature, it only stops the manifest and the host lists from being maintained by hand. ADR 0038 governs the shared component: every control it renders stays a declared command, so the views keep their `defineCommands` sets and the component only renders buttons by command id.

## Merge record

Merged in [#5027](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/5027) as `ba3a3bdeca984ca556d76e7f7ec4878bbbebce38`, closing #2495. No BMAD `[[entry]]` exists for this ticket, so no `tracker_status` was written.

Landing also exposed a pre-existing, unrelated defect in the shared command menu: Escape does not dismiss an open menu while focus is still on its toggle, which makes the `browser (editor-web)` lane flaky at `editor-board-import.spec.ts:146`. It reproduced on unmodified `main` at `0eb1b9922` and is tracked separately as [#5029](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5029) (P2).
