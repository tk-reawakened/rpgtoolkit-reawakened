---
title: "Desktop project entry and file association"
type: feature
ticket: 4
created: '2026-12-11'
status: draft
baseline_revision: '84973e11c065043f453bcc23d3dff0933c68c4d2'
route: full
route_source: auto
risk: high
review_loop_iteration: 0
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

Creators can open the intended game in the desktop editor from the native picker, a file-manager drop, or an OS association they explicitly choose. All three routes use the same project switch. A rejected or cancelled request leaves the open project usable, including edits not yet applied to the document.

## Boundaries & Constraints

The desktop main process alone grants project file access. Native paths never cross into the page; the page cannot submit an arbitrary path for access. Validate the selected main before switching, grant only its project root, and never follow links outside that root. Keep the shared workbench, document lifecycle, and command registry. The editor alone handles `.gam` project entry; do not claim every document kind, archives, or player files. Do not change the player, 15.12's native menus, app identity, installer scope, signing, or updater.

## I/O & Edge-Case Matrix

| Given / when | Then |
|---|---|
| The folder picker or a file-manager drop supplies an eligible folder | Open its one readable game, or let the creator pick which game before switching. |
| A drop or association supplies one `.gam` under `Main/` | Open that exact game, even with siblings; validate its documented loose or Toolkit layout relative to the directory containing `Main/`. For another location, direct the creator to the folder picker rather than guessing a broader root. |
| The path is missing, unreadable, invalid, linked, outside authority, or a drop has multiple paths | Explain the refusal and leave both the existing workbench and its file/watch authority in place. Do not intercept asset drops in editing surfaces. |
| A candidate is selected while documents or field drafts are dirty | Offer Keep Editing or Discard Changes. Picker/chooser cancellation, refusal, and validation failures leave edits and disk untouched. Commit one authorized switch at a time; recheck the candidate and unsaved state before activation. |
| The OS opens a main before the window is ready, or while the editor is already open | Deliver it once to the same switch flow. A warm launch must not create a second editor for the same profile or bypass the dirty prompt. |

</frozen-after-approval>

## Code Map

- `packages/host-desktop/src/main.ts` — `useProject` currently switches authority immediately; separate candidate validation from activation. Keep `--project`, `fromEditor`, `createProjectFiles`, project watch lifetime and the window-close guard.
- `packages/host-desktop/src/{ipc,preload,security}.ts` — named calls and sender/argument checks. Capture trusted drops in the isolated preload using `webUtils.getPathForFile`. Expose only project-relative choices and one-use candidate IDs, bound to the editor window.
- `packages/host-desktop/app/renderer.ts` — `openFolder`, `showProject`, `offerGames`, `hasUnsavedWork`, `retire`, and the existing `file.openProject` command. Keep its ID for 15.12. Register an association guidance command, not a native-menu action.
- `packages/editor-model/src/{kinds,reserved-folders}.ts` — derive project extensions from the `main` kind and reuse declared/loose layout rules; other kinds remain unaffected. `tools/desktop/{package-editor.mjs,editor-package.json}` own the installed editor artifacts.

## Tasks & Acceptance

- [ ] Main/IPC: stage and validate each candidate without replacing active authority; make native picker and trusted drop converge on the same activation. Queue early macOS `open-file` and handle packaged Windows/Linux file arguments and second-instance delivery.
- [ ] Renderer: confirm the chosen candidate and dirty transition, then activate and mount using the existing workbench. Keep a project on refusal, including when a candidate disappears between selection and activation.
- [ ] Packaging: implement only the approved association mechanism below. The command gives the next OS step or explains unsupported/unavailable; it never reports an association merely because guidance was shown.
- [ ] Prove all matrix rows. Given an authorized installed test environment and an explicitly selected OS association, opening the file from the system file manager launches or focuses the editor and opens that exact game. Record actual platform/artifact results; a simulated launch does not satisfy this clause.

## Open Questions

**Approve the association mechanism and supported artifact scope.** Recommended **A: use the OS's chooser, never set a default from the app or installer.** macOS declares the registered main kind in the app bundle as an Alternate Editor; Finder's Open With / Get Info owns the user's choice. Windows keeps its existing per-user NSIS installer; Explorer's Open With lets the user choose the installed editor executable and opt into Always. Do not use electron-builder's built-in NSIS associations: its v26 docs require machine-wide installation. On Linux, use the file manager's Open With / default choice only where the AppImage has an integrated Desktop Entry and the OS offers it. Bare AppImage, Windows portable and development builds explain that association is unsupported; picker and drop still work.

**B: add explicit per-user registration helpers.** Add Windows candidate registration and Linux Desktop Entry/MIME integration behind user consent, with ownership-aware removal and upgrade tests. This widens installation behavior and needs a larger proof matrix. **C: use automatic installer/default registration.** Not recommended: it conflicts with opt-in and risks changing an existing `.gam` handler; it would need a separate owner ruling.

**Checkpoint:** The owner selects A or B (including the stated artifact scope) and then approves this plan to proceed. Record that choice in the frozen block before setting `ready-for-dev`. Approval covers repository changes and isolated non-registering proofs only. Installed association testing needs separate permission identifying the disposable OS/profile and restoration method; no changes to the working machine's associations.

## Verification

- `pnpm editor:build`; focused `node --test packages/host-desktop/test/project-entry.test.ts`; `pnpm editor:lifecycle` and targeted Playwright entry proof in `tools/desktop/editor-project-entry.spec.ts` using `editor-app.ts` and a temporary profile. Cover both layouts, cancellation/refusal, dirty field drafts, sandbox path authority, and cold/warm delivery.
- Inspect packaged metadata without installing. In an authorized isolated OS profile, record prior handler, opt in through the OS, verify cold and warm file-manager launch, verify no takeover without opt-in, and restore the handler/profile. 15.7 records cross-platform measurements; report unproved and unsupported targets separately.

## References

- #1761 (CAP-18, T-82); prerequisite #1760 merged in #4993; parallel menu #4950; platform measurements #1764.
- `docs/spec/formats/packaging-and-paths.md#loose-folder`; ADR 0013 decisions 2–4; ADR 0022; ADR 0026 decision 7; ADR 0038.
- [Electron launch events](https://www.electronjs.org/docs/latest/api/app#event-open-file-macos), [preload file paths](https://www.electronjs.org/docs/latest/api/web-utils), [electron-builder v26 file associations](https://www.electron.build/v26/docs/api/app-builder-lib.Interface.FileAssociation).

## Implementation Notes

## Plan Change Log

## Review Triage Log
