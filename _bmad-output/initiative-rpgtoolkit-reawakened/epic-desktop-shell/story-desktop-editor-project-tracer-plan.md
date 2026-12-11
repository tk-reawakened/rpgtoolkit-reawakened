---
type: feature
title: "Desktop editor project tracer"
status: done
tracker_id: "#1758"
tracker_status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1758"
risk: high
ticket: 1
route: full
route_source: auto
created: '2026-12-09'
baseline_revision: 'e02253abf3b0bd2d9c264f24edc453a5a562980b'
review: 'quick'
review_source: 'pinned'
lenses_ran: ['quick']
review_loop_iteration: 0
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Scope

Create the separate Electron editor and prove the smallest real project edit through shared Game Settings. Use the supported `.gam` title field, the existing document lifecycle, and the real project folder. This is the first step toward safe native artwork saves, not that feature.

## Boundaries

- Follow [ADR 0013](../../../docs/adr/0013-desktop-shell-electron.md#decision): a separate editor app, packaged local content on `app://`, and no service worker. Do not modify the distributed player or make it launch the editor.
- Use existing `editor-ui` styles and the Game Settings view rather than creating a desktop form. Project selection is host chrome; file access flows through `platform-services`. Do not implement the Connected Editor redesign or its artwork sheets in this tracer.
- Give the renderer no Node integration or path authority. Use context isolation and a sandboxed preload with named calls, main-side request validation, a folder chosen by the user, and no network or arbitrary IPC bridge. Refuse paths outside the selected project and bind in-flight operations to their original project.
- Do not promise watching, associations, release signing, or new PNG publication here. Those require the subsequent desktop and artwork stories.

## Acceptance

1. **Use a real project.** Given an authored project folder with a `.gam`, when the creator opens it in the new Electron editor, then Game Settings shows the title read from the actual file using the shared form.
2. **Save across restart.** Given an edited title, when the creator saves and restarts the editor, then the intended `.gam` has the exact expected saved bytes and reopening shows the changed title. Another file in the project remains untouched.
3. **Keep work on refusal.** Given a dirty title and a filesystem refusal, when the creator presses Save, then no success is displayed and the local edit remains available. A path outside the selected project cannot be read or written through the tracer.

</frozen-after-approval>

## Code Map

- `packages/editor-model/src/workspace.ts` -- `createDocumentWorkspace({ projectId, services: { fs, dialogs, capabilities } })`; `open(path)`, `document`, `pendingEdits(doc)`, `close`. Reuse; no `.gam` parsing in the host. It writes save history under the project (`.tkr-history`).
- `packages/editor-ui/src/mount.ts` -- `mount(el, { document, services, pendingEdits, nativeRegionBrushAuthoring: null })` picks `SettingsView` for a main file. Reuse unchanged.
- `packages/platform-services/src/{services,fs,result}.ts` -- `PlatformServices` contract; `bindProjectFileSystem` adds the project-bound calls; errors are values, never thrown, and never carry a host path.
- `packages/host-web/src/filesystem.ts` -- path validation and error mapping to mirror; do not import `host-web`.
- `packages/host-web/src/index.ts`, `workbench.ts` -- evidence for composition and CSS only.
- `packages/runner-desktop/src/main.ts` -- `app://` privileged scheme, `--user-data-dir`. Copy the pattern; do not edit or import the player, and do not inherit its sandbox settings.
- `packages/runner-desktop/tsconfig.json` -- noEmit, esbuild-built package shape to follow.
- `tools/browser/tests/desktop-parity.spec.ts`, `tools/desktop/electron-binary.mjs` -- how Playwright launches Electron.
- `.github/workflows/ci.yml` job `desktop` -- three-OS lane the proof can join.

## Tasks & Acceptance

**Execution:**
- [x] `packages/host-desktop/src/project-files.ts` -- Node-side filesystem confined to one chosen root: validate relative paths, refuse escapes including through symlinks, replace files atomically (temporary file then rename) -- main process owns the authority.
- [x] `packages/host-desktop/test/project-files.test.ts` -- round trip, `..`/absolute/symlink escape, failed write keeps previous bytes.
- [x] `packages/host-desktop/src/{main,preload,ipc}.ts` -- `app://` serving only the bundled renderer folder; sandboxed, context-isolated window; native folder picker (or `--project <dir>` from the command line); named IPC calls that validate sender and arguments and carry the project id.
- [x] `packages/host-desktop/app/{index.html,renderer.ts}` -- strict CSP; desktop `PlatformServices` with honest `unavailable`/missing capabilities; open folder, choose main file, mount shared Game Settings.
- [x] `tools/desktop/build-editor.mjs`, `package.json` (`editor:build`, `editor:run`, `editor:tracer`), lockfile -- esbuild into `packages/host-desktop/dist`.
- [x] `tools/desktop/editor-tracer.mjs` or `tools/browser/tests/desktop-editor.spec.ts`, plus `ci.yml` `desktop` job -- real Electron proof.

**Acceptance Criteria:** the three in the frozen block, plus:
- Given the player package, when this change is built, then `git diff` shows no change under `packages/runner-desktop`.
- Given the editor window, when page script tries Node access or a path outside the project, then it gets nothing but a typed refusal.

## Implementation Notes

- Implemented directly (the owner allowed subagents for review only).
- The Node file service refuses links outright rather than resolving them, so none can lead out of the project.
- The command bar is the shared `WorkbenchCommandBar`; `file.openProject` is bound from `PROJECT_OPEN_COMMANDS`. Preferences are honestly unavailable and Save As is a cancelled choice until 15.3/15.5.
- Registered the package in `tools/deps/edges.json` and the `editor-host` test group.

## Plan Change Log

## Review Triage Log

### Pass 1 (quick lens, 2026-12-09)

Verdicts: high 2, medium 7, low 2, false 0, maybe-false 0.

| Finding | Verdict | Route | Evidence / action |
|---|---|---|---|
| Toolbar Save and Cmd+S dead | high | patch | The shared bar connects only inside the workbench shells and an editor slot. Added them; proof now saves by keyboard and toolbar. |
| Close Tab leaves the view, later work lost unasked | high | patch | View now follows the active tab; proof covers it. |
| Keep editing selects the wrong game | medium | patch | Switching no longer rebuilds the project; selector follows the shown document. |
| Save changes file permissions | medium | patch | Mode restored with `chmod`; unit test. |
| Rename not durable | medium | patch | Parent folder synced (not on Windows). |
| Menu lists dead actions | medium | patch | Host registry lists only working commands. |
| Palette file choice silently ignored | medium | patch | Says that only main files open so far. |
| Game switch not a command | medium | patch | `file.openGame<n>` registered. |
| `ask` handler unvalidated | medium | patch | Shape, length and index checked. |
| Linux dev launch disables the sandbox | low | reject | The npm Electron has no SUID helper, so the window would not start; the app itself sets `sandbox: true`. Packaged launch is the packaging story. |
| File-link test could pass untested; proof not type-checked | low | patch | Early return allowed only on Windows; spec added to the package tsconfig. |

## Design Notes

`--project <dir>` is the command line's form of the user's folder choice, and lets the proof run without driving a native dialog; the page can never supply a root. Capabilities declared: `folderWrite`, `stableProjectHandle`, `conflictReload`, `conflictAutoSave`. No `fileWatch` until 15.3. Unsigned packaging (`.app`, `.exe`, AppImage) is a separate follow-on ticket.

## Verification

**Commands:**
- `pnpm typecheck` and `pnpm lint` -- clean
- `node --test packages/host-desktop/test/project-files.test.ts` -- pass, under 1 s each
- `pnpm editor:build && pnpm editor:tracer` -- edit, save, restart, exact bytes, refused save

## Merge record

Delivered by PR #4956 (merge commit `21f1d3cc0c4e956d68c45f90c9d4ba04943491a3`), 2026-12-10; issue #1758 closed as completed. CI run [48463447972](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48463447972) is green with all 26 checks, including the three-OS `desktop` lane. The browser editor flake found during review was filed as #4959. 15.5 is only partially delivered and stays open; 15.13 (#4952, unsigned packaging) was added by the same PR. Packaging and signing remain separate stories.

Evidence is the Verification section above: `pnpm typecheck` and `pnpm lint` clean; the `project-files` unit tests pass; `pnpm editor:build && pnpm editor:tracer` proves edit, save, restart, exact bytes and a refused save.
