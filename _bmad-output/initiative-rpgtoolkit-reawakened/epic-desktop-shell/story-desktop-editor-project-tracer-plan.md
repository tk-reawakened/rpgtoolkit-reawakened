---
type: feature
title: "Desktop editor project tracer"
status: draft
risk: high
ticket: 1
route: full
route_source: auto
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

- `packages/editor-model/src/workspace.ts` and `packages/editor-model/src/main-document.ts` — existing workspace and `.gam` lifecycle; do not parse or write `.gam` in Electron.
- `packages/editor-ui/src/mount.ts` and `packages/editor-ui/src/settings-view.tsx` — shared view registration and controls.
- `packages/platform-services/src/fs.ts` — project-relative file service, project identity and typed error results.
- `packages/host-web/src/index.ts` — evidence for composing shared editor services, not a dependency on browser folder handles.
- `packages/runner-desktop/src/main.ts` and `tools/browser/tests/desktop-parity.spec.ts` — existing Electron application and launch proof; the editor must not reuse the player's app or inherit its sandbox settings.

## Implementation Tasks

- [ ] `packages/host-desktop/` — add the separate main, preload, renderer and build entry; serve bundled assets only on the application origin. The main process owns the selected folder and the narrow filesystem authority.
- [ ] `packages/host-desktop/` — bind the desktop service to a single project identity and mount the shared settings document/view with the project and active document controls. Return honest unavailable results for unsupported operations.
- [ ] `pnpm-workspace.yaml`, `tsconfig.json`, and `package.json` — integrate the distinct package and narrow build/proof entry using repository conventions; keep the desktop player unchanged.
- [ ] `tools/browser/tests/` — exercise the real Electron editor with a temporary project, restart, exact bytes, and a refused save; verify a sibling project is unaffected.

## Verification

Run the scoped desktop type/build check and the new Electron project-tracer proof with one worker. Run the affected shared settings or file service tests only if their implementation changes. Do not claim packaged cross-platform support from a development launch.

## Dependency Handoff

11.1 (#1699) and 11.2 (#1700) supply the accepted contract and real `.gam` model. This slice unblocks secure desktop integration (#1759), then the desktop filesystem lifecycle (#1760) that [safe artwork publication #3858](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3858) needs.
