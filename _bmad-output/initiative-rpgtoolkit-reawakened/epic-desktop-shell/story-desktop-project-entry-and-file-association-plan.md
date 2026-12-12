---
title: "Desktop project entry and file association"
type: feature
ticket: 4
created: '2026-12-11'
status: in-progress
baseline_revision: 'fb1406baf7f69380203684bfbc7838e7ef585708'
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

## Owner-approved Association Decision

Use **A: OS-managed opt-in**. Declare `.gam` as an Alternate Editor in the macOS app bundle; keep the existing per-user Windows NSIS installer and let Explorer's Open With chooser let the user select the installed editor and choose Always; on Linux support the file-manager chooser only for AppImages whose integrated Desktop Entry exposes the association. The app and installer never change a default handler. Bare AppImage, Windows portable, and development builds report association as unsupported; project picker and drop remain available. Do not switch Windows to machine-wide installation or add per-user registry/MIME registration helpers. Package metadata and open-file delivery code may be changed; actual association selection/registration and installed OS proof are not authorized by this approval and require separate permission.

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

## Design Notes

The alternatives considered were explicit per-user registration helpers (not chosen: wider platform-specific install behavior) and automatic installer/default registration (not chosen: contrary to opt-in and could displace an existing handler). This approval covers package declarations and code that handles OS-launched paths, not actual OS registration or changing a user's associations. Those require separate authorization.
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
Independent 15.4 review was pinned at `b60626d1a2307cd7e12cad559db1d55336dcdfb8` against base `84973e11c065043f453bcc23d3dff0933c68c4d2`. Rebased against PR #5048 head `d76c11bad1ededcdfcc2a5d7d795218ed236d77f` (base remains unchanged).

| Priority | Finding | Current disposition |
|---|---|---|
| P0 | Renderer digest/open-error typing and desktop bridge fixture | The original typing/fixture errors are resolved. CI on pre-fix head `0edf25d` found one remaining `TS2322` in the drag-event test helper; commit `d76c11bad1` preserves its event-name literal union. `pnpm --filter @tk-reawakened/host-desktop typecheck:tests` passes locally; corrected-head CI #48941309510 passes. |
| P0 | Linux tracer project ID and chooser fixtures | The path-containment proof now uses `initialProject().value.project.id`; chooser and multiple-game fixtures use eligible `Main/*.gam` files. The current Linux desktop CI job passes; focused game-choice/drop proofs pass locally. |
| P0 | Linked folder granted as project root | Candidate entry checks `lstat` and refuses a symlink before granting authority. A lifecycle proof verifies the old project remains editable and savable after refusal; it passes locally. |
| P1 | Edits during asynchronous project activation | The outgoing workbench is made inert before awaiting activation; edits made before the transition are checked after candidate preparation. Warm-entry field-draft and Keep Editing/save proofs pass locally. |
| P1 | Candidate workspace refusal after retiring the old project | The candidate's main is opened through its workspace and its tab is confirmed before active authority changes or the old workbench retires. Candidate-removal proof passes locally; case-conflict/sibling refusal proof passes in Linux CI (skipped locally on case-insensitive macOS). |
| P1 | Finder open-file with no window | The ready-state handler recreates/focuses a window before delivery. The no-window Finder-event proof passes locally. |
| P1 | Linux file URL passed as a literal path | Local `file:` URLs normalize with `fileURLToPath`; the URL/argument unit tests pass locally. |
| P2 | Bare AppImage claimed as integrated; untrusted drop accepted; exact `.gam` scanning unrelated folders | Association guidance requires an installed matching Desktop Entry; preload requires a trusted drop; exact-file launch lists only its parent `Main` directory. Unit tests and focused launch/drop tests pass locally. |
| P2 | Invalid review-plan frontmatter | The malformed delimiter is removed; the frontmatter is valid. The owner-approved frozen section and `baseline_revision` remain unchanged. |
| P0 | Discarded, superseded, or closed-window candidate could still activate after an asynchronous digest read | Activation now rechecks the current staged candidate, window owner, and latest generation after the read and before changing authority. Lifecycle proofs cover discard during activation, two concurrent activations where the later candidate alone commits, and a request from the closed window being rejected after Finder reopens the app. |
| P1 | Exact Finder open could starve behind the initial multi-game chooser | The renderer subscribes to native notices before requesting the initial project and buffers notices until the initial candidate is queued. The exact-open lifecycle test proves it preempts the chooser and opens the requested game. |
| P1 | Retiring an old same-root adapter could stop the replacement's watch | Each watch registration owns a lease; retiring the old adapter releases only its lease. The lifecycle test switches mains in one root, edits the new main, and observes the update. |
| P2 | AppImage `Hidden=true` entry was incorrectly reported as association support | Association detection now rejects hidden desktop entries; the project-entry unit test covers the disabled entry. |
| P3 (`test-infra`) | Toolkit layout proof asserted the title but not assets under the declared layout | The lifecycle proof now creates a board-path marker under `Game/demo/Boards`, validates the main's declared `Game/demo` layout, and lists that marker through the project file interface. |
| P0 | Desktop conformance watch fixture returned `undefined` despite the required string watch lease | The fixture now returns a unique lease ID and releases only that ID on unwatch; the conformance TypeScript project is included in focused verification. |
| P0 | Concurrent activation proof called the raw IPC method but expected the renderer title to change without a notice | The proof now asserts the actual authority outcome: only the winning candidate accepts a write and creates its marker; the renderer title is not asserted by this IPC-level test. |
| P2 | Staging and invalid activation requests could advance a shared generation before their candidate was proven usable, cancelling a valid in-flight switch | Staging and failed activation no longer invalidate other candidates; concurrently pending activation requests settle by order, and only the newest valid request commits. A lifecycle proof covers a later digest mismatch while a valid switch is pending. |
| P2 | A same-candidate activation could commit an earlier digest after a later read found changed content; invalidated or discarded pending requests could also keep earlier requests waiting | Activation requests are tracked by candidate lease; candidate cleanup/reverification retires its pending requests and wakes waiters. Starting verification clears the cached validation before yielding; versioned snapshots prevent a delayed old read from invalidating a newer result. After every read the handler checks its lease, validation generation, and superseded order before interpreting the read result. Gated-read tests cover a same-candidate read error while a newer activation is pending and retry after a different candidate fails. |
| P2 | The activation lifecycle proofs checked only success booleans and did not prove that the original active project lost write authority | Proofs now assert the winning handle identity, exact superseded/changed-main error codes, and `permission-denied` for writes to both the losing candidate and original project after the winning switch. |
| P3 (`test-infra`) | Back-to-back lifecycle IPC calls do not force their filesystem rereads to overlap, so the race proofs could pass serially | `ActivationArbiter.run` is the exact coordinator called by main-process activation and is covered by deferred-read tests that force overlap; lifecycle proofs separately check concrete authority/reply outcomes. |
| P3 | An older reread could report a changed-main error after a newer candidate had already committed | The handler now checks the committed request order immediately after its reread and returns the superseded rejection before interpreting a read error or digest mismatch. The lifecycle proof asserts the exact superseded error; the arbiter unit test asserts older requests are superseded after a newer commit. |
| P2 | A matching AppImage desktop entry with `Hidden=true` could still be reported as an available association | Already addressed: the desktop-entry parser rejects hidden entries, and the association test rewrites a matching entry with `Hidden=true` and asserts it is not available. |
| P3 (`test-infra`) | The Toolkit layout lifecycle proof checked the title without proving the declared asset folder | The proof now asserts the parsed `Game/demo` project folder, lists a marker from its declared `Boards` directory, and then opens the exact main file. |

Not complete: no installed OS association was selected or changed; that proof still requires separate explicit authorization. The early macOS `open-file` queue path is implemented but has no isolated installed-OS proof. Keep #1761 open until authorized association proof is recorded. Corrected-head CI run #48941309510 completed successfully with all checks green. PR #5048 remains open and has no recorded reviews.
