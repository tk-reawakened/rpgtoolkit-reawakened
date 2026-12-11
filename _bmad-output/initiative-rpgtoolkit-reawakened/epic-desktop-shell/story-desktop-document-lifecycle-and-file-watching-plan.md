---
title: 'Desktop document lifecycle and file watching'
type: 'feature'
ticket: 3
created: '2026-12-10'
status: 'built'
baseline_revision: '461b9902554f9787d732ebf570217c678e234844'
route: 'full'
route_source: 'auto'
risk: 'high'
review: 'quick'
review_source: 'pinned'
lenses_ran: ['quick']
review_loop_iteration: 0
context: ['{project-root}/docs/adr/0022-shared-editor-authoring-contracts.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The desktop editor cannot see changes another program makes (it declares no file watching), and "Save As" and "New …" ask for a typed path instead of showing the system's save window.

**Approach:** Watch the open project folder in the main process and feed the shared editor's existing external-change and conflict handling, and show a native save window confined to the project. The shared lifecycle (11.3) is reused, not copied.

## Boundaries & Constraints

**Always:** Every new request is checked in the main process (sender, exact fields, bound project), as in 15.2. Links are never followed. Failed or cancelled saves stay dirty. Unsaved work is never replaced without the user's choice. The editor UI stays the same build as the browser's.

**Never:** No new dependency. No backup or crash recovery (the `backup` capability stays off). No native menu (15.12), drag-and-drop or file association (15.4), workspace or settings work (15.5). No live refresh of the file tree or asset previews. No change to the window-close question (keep editing / discard).

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Behavior | Error Handling |
|---|---|---|---|
| Clean external edit | open document, no unsaved work | reloads to the new content | unreadable file: no change |
| Dirty external edit | unsaved work | conflict offered; both versions kept | save writes nothing until chosen |
| Own save | editor writes the file | no conflict, no reload | temporary files are not reported |
| External delete or rename | file or a parent folder | document under it raises the change; local content kept | later save does not silently recreate it |
| Save As in project | native window, a project path | written and opened under the new name | cancel writes nothing |
| Save As outside project | path outside the folder or through a link | refused with a message | document stays as it was |
| Project switch or window close | live watch | watch disposed; late events ignored | |
| Watch cannot start | system limit or permission | `watch` answers an error; save-time check still protects | |

</frozen-after-approval>

## Code Map

- `packages/editor-model/src/workspace.ts:445` -- `startWatching` already runs when `fileWatch` is declared; it matches only the exact path, so folder-level events miss documents. `checkExternal` / `resolveConflict` already do the rest; do not change them.
- `packages/host-web/src/index.ts:90,213,235` -- `FOLDER_CAPABILITIES` (already has `conflictReload`, `conflictAutoSave`), `ProjectFolderStorage`, `createStoredFolderProject`; `pageDialogs` at 121, `options.dialogs` at 256.
- `packages/host-desktop/src/services.ts` -- renderer file service; `watch` answers `unavailable`.
- `packages/host-desktop/src/{ipc,preload,main,security}.ts` -- channels, bridge, handlers, request validation.
- `packages/host-desktop/app/renderer.ts` -- `showProject`/`retire` own the project lifetime.
- `packages/platform-services/src/fs.ts` -- `watch` and `FileChange` contract.
- `tools/editor-vscode-test/conformance/{suite,web-host}.ts`, `test/game-settings-hosts.test.ts` -- shared host conformance.
- `tools/desktop/{editor-app,editor-tracer.spec}.ts` -- Electron proof helpers.

## Tasks & Acceptance

**Execution:**
- [x] `packages/host-desktop/src/project-watch.ts` -- new: watch a project root with `node:fs`, recursive on macOS and Windows, one watcher per folder on Linux (Node's recursive mode there can lose files replaced by rename); coalesce bursts; skip links and the editor's temporary files; dispose cleanly.
- [x] `packages/host-desktop/src/{ipc,preload,security,main}.ts` -- start/stop watch and change events; validated `pickSavePath` using `showSaveDialog`, returning only a project-relative path.
- [x] `packages/host-desktop/src/services.ts` -- real `watch` (filtered by path), declare `fileWatch`, native `pickSavePath` over the page dialogs.
- [x] `packages/host-web/src/index.ts` -- let a folder storage add capabilities; export the page dialogs if needed.
- [x] `packages/host-desktop/app/renderer.ts` -- pass the desktop dialogs into the project.
- [x] `packages/editor-model/src/workspace.ts` -- an event for a folder checks every open document under it; an event with no path checks all.
- [x] `packages/host-desktop/test/`, `packages/editor-model/test/` -- real temp-directory watch tests, request-validation cases, folder-event cases; add to the desktop CI lane.
- [x] `tools/editor-vscode-test/conformance/desktop-host.ts` -- run the shared suite over the desktop file service, with an injected watcher so it stays fast and deterministic.
- [x] `tools/desktop/editor-lifecycle.spec.ts` and CI -- real-window proof with the system save window stubbed.

**Acceptance Criteria:**
- Given the desktop host, when the shared conformance suite runs, then every case passes with none skipped.
- Given an open dirty document, when another program changes, renames or deletes it, then neither version is lost and the editor shows the change.
- Given the same file opened twice, then both views share one document.
- Given a refused write or a cancelled Save As, then the document remains dirty and the old bytes are unchanged.

## Implementation Notes

- Implemented directly in the session (no coding subagent).
- `host-desktop` gained a `./testing` entry (source, not built) so the conformance suite can run the desktop file service; `editor-vscode-test` depends on it (workspace link only).
- The watcher reports `changed` or `deleted` only; no consumer distinguishes `created`.
- The existing tracer typed into the page's save-path field; it now stubs the system save window.
- The conformance suite's "page host" assertion now covers the desktop host as well as the browser's.
- The real-watcher test repeats its first write until heard: a macOS watcher can miss a write made as it starts, which timed one case out in a loaded run.
- Page dialogs are delegated to method by method: spreading them drops class-based methods (caught by conformance).

## Plan Change Log

## Review Triage Log

| # | Finding | Verdict | Route | Evidence |
|---|---|---|---|---|
| 1 | Save window refused every path when the project folder is a drive or filesystem root | medium | patch | `relative()` stopped before comparing the root; fixed, with a root-folder test. |
| 2 | A clean document that reads unparseable bytes mid-write stays in conflict after valid bytes arrive | medium | defer | `#check` and `#raise` in `binary-document.ts` are unchanged shared code that watching hosts already run. |
| 3 | Lifecycle proof could swap the save-window answer before the cancelled window was asked for | low | patch | `saveAs` returns on the key press; the proof now waits for the first call and checks the file. |
| 4 | A rejected `bridge.watch` is not turned into a result | false | reject | The main handler returns results for every failure: `startWatching` catches the watcher's, and the checks before it do not throw. |
| 5 | Linux: a folder made after the watch starts that cannot be watched is dropped silently | low | reject | Real, but needs the system watcher limit and a new reporting path; the save-time check still protects the file. |
| 6 | "New program/font/animated tile": the system asks to replace, then the editor refuses an existing file | low | reject | Real, nothing is written; macOS and Windows always ask, so a fix needs the flow passed to the main process. |
| 7 | Desktop `watch` answers `ok` for an invalid path | low | reject | Real against the contract; the only caller passes `""`, and a path matching nothing reports nothing. |
| 8 | Folder-event test used a clean document, so keeping unsaved work was not asserted | low | patch | The test now edits first and asserts the title and dirty state survive. |

## Design Notes

The page's question dialog stays for yes/no questions: the platform contract allows either, and it keeps one tested path. Only the save window goes native, because a typed path is the visible gap. The system window asks about replacing a file and the editor asks again for a collision; leave both.

This branch is stacked on PR 4966 (15.2) and rebases onto `main` once that merges.

## Verification

**Commands:**
- `pnpm typecheck && pnpm lint && pnpm graph` -- clean.
- `node --test packages/host-desktop/test/*.test.ts` -- pass, each test under 1 s.
- `node --test tools/editor-vscode-test/test/game-settings-hosts.test.ts` -- pass with the desktop host added.
- `pnpm editor:build && pnpm editor:tracer && pnpm editor:security` and the new lifecycle proof -- pass.

**Manual checks:**
- On macOS, edit an open file in another program and use Save As from the system window.
