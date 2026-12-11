---
type: feature
title: "Secure desktop process and service boundary"
status: done
tracker_id: "#1759"
tracker_status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1759"
risk: high
ticket: 2
route: full
route_source: auto
created: '2026-12-09'
baseline_revision: '21f1d3cc0c4e956d68c45f90c9d4ba04943491a3'
review: 'quick'
review_source: 'pinned'
lenses_ran: ['quick']
review_loop_iteration: 0
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Scope

Implement the main/preload/renderer trust boundary, restricted platform-services bridge and the ADR 0013 `app://` secure scheme with no service worker.

## Acceptance

Context isolation, sandbox and disabled renderer Node access apply; navigation, external URLs, IPC senders and input payloads are restricted; filesystem operations are scoped to authorised project roots with traversal and symlink escape refused.

## Verification

Drive allowed calls and adversarial IPC, traversal, external navigation and service worker attempts against the packaged application; check the G6 exception marker.

</frozen-after-approval>

## Code Map

- `packages/host-desktop/src/security.ts` -- the whole boundary as pure decisions: `EDITOR_ORIGIN`, `EDITOR_DOCUMENT_URL`, `CONTENT_SECURITY_POLICY`, `SECURITY_HEADERS`, `projectSegments`, `appAssetPath`, `isEditorDocumentUrl`, `isAllowedPermission`, `validateFsRequest`, and the path/payload bounds. No Electron or `fs` import, so the boundary is attacked in unit tests.
- `packages/host-desktop/src/main.ts` -- applies those decisions to the running window: the protocol handler serves only resolved assets with the policy header and refuses a service-worker destination; `webPreferences` pins context isolation, sandbox, no Node in the page, worker or subframe; `will-navigate`/`will-redirect`/`setWindowOpenHandler`/`will-attach-webview` keep the window on `app://editor/index.html`; the permission handlers grant only clipboard access; IPC checks the top frame's document URL and validates every file request.
- `packages/host-desktop/src/project-files.ts` -- reuses `projectSegments` for its project-relative check (the link, atomic-write and confinement rules of 15.1 are unchanged).
- `packages/host-desktop/app/index.html` -- the page's own policy meta now matches the served header.
- `packages/host-desktop/test/security.test.ts` -- the adversarial corpus for every pure decision.
- `tools/desktop/editor-app.ts` -- the one launch/end helper shared by the two Electron proofs.
- `tools/desktop/editor-security.spec.ts`, `tools/desktop/editor-security.config.mjs` -- the real-application security proof (`pnpm editor:security`).
- `.github/workflows/ci.yml` (desktop job) -- runs the unit boundary tests with the file-service tests and the proof beside the 15.1 tracer, under Xvfb on Linux.

## Tasks & Acceptance

**Execution:**
- [x] `packages/host-desktop/src/security.ts` -- pure sender, URL, permission, path and IPC-schema decisions with payload bounds (4096-byte path, 256 segments, 256 MiB per request).
- [x] `packages/host-desktop/src/main.ts` -- strict CSP as a response header on every `app://` response plus `nosniff` and `no-referrer`; the page meta matches; node/worker/subframe preferences pinned; navigation, redirect, new-window and webview refusals; clipboard-only permissions; top-frame sender check; `validateFsRequest` before any file operation; service-worker destination refused at the protocol handler.
- [x] `packages/host-desktop/src/project-files.ts` -- one shared path validator, so the IPC schema and the file service cannot drift.
- [x] `packages/host-desktop/test/security.test.ts` -- traversal and encoded variants, Windows drive/ADS/trailing-dot rules by platform parameter, `app://` asset escape, foreign origin, permission allowlist, every operation's happy path, unknown op, wrong types, extra/missing fields, foreign project, oversized bounded-read limit and oversized write, and the policy's forbidden directives.
- [x] `tools/desktop/editor-security.spec.ts` + `editor-security.config.mjs` -- seven real-application cases: no Node and only three bridge calls; served policy header; external navigation, non-document `app://` navigation and encoded traversal navigation refused; `window.open` denied; frames refused by policy; remote fetch and service-worker registration refused; geolocation denied while clipboard works; malformed/foreign/traversal/absolute/backslash/NUL/over-long IPC refused; symlink escape refused.
- [x] `tools/desktop/editor-tracer.spec.ts` -- uses the shared launch helper; its three 15.1 scenarios still pass.
- [x] `.github/workflows/ci.yml` -- the boundary unit tests and the proof run in the desktop lane on all three operating systems.

**Acceptance Criteria:** the frozen block above, plus:
- Given a page that tries Node, an external URL, a new window, a frame or a service worker, when it runs in the real editor, then each attempt is refused and the document URL is unchanged.
- Given the bound project, when a request is malformed, names another project, or names a path outside it (including through the `app://` URL encoding and a folder link), then the main process answers a typed refusal and touches no file outside the project.

## Implementation Notes

- The boundary moved from inline checks in `main.ts`/`project-files.ts` into `security.ts` so the same decision is exercised by a unit test and by the real window. `main.ts` still owns the effects (dialog, files, protocol), not the rules.
- The policy is now a header (`default-src 'none'`; `worker-src`/`child-src`/`frame-src`/`frame-ancestors` `'none'`; no `unsafe-*`; no remote source) and the page meta repeats it for defence in depth. `frame-ancestors` is header-only, as browsers ignore it in a meta.
- Sender validation now requires `event.senderFrame.parent === null` as well as the document URL. `nodeIntegrationInSubFrames` is explicitly off, so the frame check and the policy agree.
- `appAssetPath` decodes the URL path before checking segments, so `%2f`, `%5c`, `%00` and double-encoded variants cannot become separators or a hidden `..`; the WHATWG parser's own dot-segment folding can only land inside the renderer folder, which the returned path still verifies.
- Link refusal is 15.1's rule, kept: the file service never follows a link and refuses any existing segment that is one. The new Electron case proves a folder link out of the project is refused through the whole IPC path.
- The 256 MiB per-request bound is an IPC payload budget, not a filesystem limit; it exists so a compromised renderer cannot make the main process copy an unbounded buffer. Normal editor documents are far smaller.
- Linux development launch still sets `ELECTRON_DISABLE_SANDBOX` in `tools/desktop/run-editor.mjs` and the proofs, because the npm Electron binary has no SUID helper; the application itself pins `sandbox: true`. Launching the packaged application without that switch is story 15.13's proof, deliberately not claimed here.
- No dependency was added or upgraded; `electron` remains the ADR 0013 G6 exception already marked inline in `main.ts`.

## Plan Change Log

- 2026-12-09: plan replaced the draft with the built form after #4956 (15.1) merged to main; the base moved from `feat/1762-desktop-workbench` to `main` at `21f1d3cc0`. Frozen scope, acceptance and verification are unchanged from the draft.

## Review Triage Log

### Implementation-time quick pass (no independent reviewer yet)

| Finding | Verdict | Route | Evidence / action |
|---|---|---|---|
| CSP existed only as a page meta | high | patch | Header added for every `app://` response; proof reads it from the document response. |
| Sender check accepted any `app://editor/` path and any frame | high | patch | `isEditorDocumentUrl` plus top-frame requirement; unit and proof cases. |
| IPC accepted extra fields and an unbounded write | medium | patch | Exact-field schema, typed errors, 256 MiB payload bound; unit and proof cases. |
| `app://` serving relied on `resolve`/`startsWith` only | medium | patch | Decoded-segment resolver with encoded-separator/NUL/drive refusals; unit cases. |
| Service worker prevention was only "we do not register one" | low | patch | `worker-src 'none'` plus a protocol-handler destination refusal; proof registers and is refused. |

## Verification

**Commands and results:**
- `pnpm typecheck` -- clean (11.7 s).
- `pnpm lint` -- clean (34.2 s).
- `pnpm graph` -- `no dependency violations found (1551 modules, 7775 dependencies cruised)`; no package edge changed.
- `node tools/no-skips/run.mjs --verify-groups` -- `verified 25 test groups: 616 files`.
- `node --test packages/host-desktop/test/security.test.ts` -- 7 pass, 149 ms total; every test under 2 ms (owner fast-test rule).
- `node --test packages/host-desktop/test/project-files.test.ts` -- 8 pass, 169 ms.
- `pnpm editor:build && xvfb-run -a pnpm editor:security` -- 7 pass, 4.9 s; Electron launch is the only cost above a second.
- `xvfb-run -a pnpm editor:tracer` -- 3 pass, 13.1 s; the shared launch helper changed no 15.1 behaviour.
- Perturbation: removing the `..` segment refusal fails 2 unit tests; making `isEditorDocumentUrl` accept every URL fails the navigation proof case. Both were restored and re-run green.

## Merge record

Delivered by PR #4966 (merge commit `0be1accd0df672b2697f5c672e00cb39fbd66a33`), 2026-12-10; issue #1759 closed as completed. CI run [48473192206](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48473192206) was green with all 26 checks, including the three-OS `desktop` lane and the real-Electron `editor:security` proof. After `main` advanced, the same head merged it and re-ran as [48700404933](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/48700404933): the required `gate` and every `desktop` and `desktop-editor-package` job pass on ubuntu-24.04, macos-15 and windows-2022; one non-required `browser (editor-vscode)` job fails identically on `main` and is filed as #5008. The Windows fixture-separator fix (a native fixture root in the boundary unit test) is what made the desktop lane green. Unrelated editor-web flakes found during the work were filed as #4959 and #4968.

Evidence is the Verification section above: `pnpm typecheck` and `pnpm lint` clean; the boundary and file-service unit tests pass; `pnpm editor:security` proves the seven real-application cases; `pnpm editor:tracer` shows 15.1 unchanged.
