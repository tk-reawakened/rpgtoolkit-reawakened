---
title: "Desktop preview and creator test services"
type: feature
ticket: 6
created: '2026-12-12'
status: in-progress
baseline_revision: '82db9eef13a8d8df4760e4555b250ba6fc59d625'
route: full
route_source: auto
risk: high
context: [docs/guardrails.md, docs/adr/0013-desktop-shell-electron.md, docs/adr/0022-shared-editor-authoring-contracts.md, docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md]
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

Desktop creators need to run the game they are editing and test either a program with its own fixture or saved RPGCode cases, without later authoring edits changing an active run. Embed the existing runner and connect the shared launch and saved-test paths to desktop project documents.

## Boundaries & Constraints

**Always:** Save first, use one frozen set of saved bytes per run, show the snapshot and real result, and surface failures. Keep the four D8 modes distinct. The preview uses the shared runner; TOOL-5 cases use the existing creator-test framework. Preview receives only prepared snapshots, not a filesystem bridge. Keep Electron's top-level project-file privileges and ordinary editor's strict script policy.

**Never:** Add a second runner, alternate test API, native project path exposure, JS `unsafe-eval`, or a `sys_test.prg` write. No standalone player or cross-platform packaging validation redesign; 15.4/15.7 are outside this story.

## I/O & Edge-Case Matrix

| Scenario | Input | Observable result |
|---|---|---|
| Normal game | Saved game with distinct initial program bytes | Real runner boots and reports run kind, saved manifest and state; later authoring changes cannot affect that run |
| Program test | Declared program and fixture with distinct revision | Real fixture run produces its expected result and identifies the program hash and fixture |
| Saved tests | Authored passing and failing RPGCode fixture revisions | Real results and failure detail appear; each report identifies its saved input, and the old report does not change when the editor changes |
| Preview isolation | The bundled child and a non-preview frame URL | Only the bundled preview can be framed; it cannot use the editor bridge or call the editor's origin |

</frozen-after-approval>

## Checkpoint and dependencies

Recorded 2026-12-12: the owner explicitly delegated autonomous judgment and continuation through the high-risk plan checkpoint for #1763. Accepted on that delegation, not by a separate owner review; exact-head independent code review and the required gate still apply. No older frozen block existed. 15.5 `c42f3025f` is on the baseline; 11.8 / #1706 and 11.9 / #1707 are closed, and their implementation PRs #2290 and #2830 are merged ancestors (`faafd71756f277aab5b0804723dc03c643ae4346`, `25a0ca46178ee5651f0eceee847abb622848e70b`).

## Code Map

- `packages/host-desktop/app/renderer.ts:prepareProject` instantiates `createStoredFolderProject` over the authorized desktop storage. Configure the bundled game player here; `host-web/src/workbench.ts:createWorkbench` already owns the run status, stop/tab lifecycle and creator-test controller.
- `packages/host-web/src/index.ts:createStoredFolderProject` declares launch capabilities; `run.ts:createWebRunService` uses `platform-services/src/run.ts:prepareRun` and the existing `MessageChannel`. Give the built-in desktop player an explicit origin without weakening browser same-origin behavior; filter both directions by exact runtime origin and source window.
- `tools/desktop/build-editor.mjs`, `tools/browser/bundles.mjs`, and `packages/runner-web/app/main.ts` supply the shared player page, runner/workers and stock resources. Emit the desktop preview assets separately from the privileged editor resources.
- `packages/host-desktop/src/main.ts` / `security.ts`: serve only the preview tree on a dedicated app origin, permit one exact frame URL from the editor and keep the top-frame IPC guard. Use the existing player decoder CSP allowance only on the isolated preview. No new IPC.
- `packages/editor-ui/src/creator-tests-controller.ts` already snapshots saved files and runs the actual framework. Prove desktop storage exercises it without implementing another service.

## Tasks & Acceptance

- [x] In `tools/desktop/editor-lifecycle.spec.ts`, drive real game and program fixture launches from the desktop UI, comparing hashes and an observable runner result across a later edit and a new launch.
- [x] In the same proof, run saved RPGCode fixture revisions, showing success, visible assertion failure and per-revision provenance.
- [x] Bundle the shared player and connect the existing desktop/workbench launch surface. Prove the preview's separate origin and no editor bridge in the real Electron application.
- [x] Keep the existing desktop security proof's negative framing and no-JS-eval assertions; replace only the blanket frame-source assertion with the exact new scope and add unit coverage for rejected frame URLs and preview-asset paths.

**Acceptance:** Given a saved desktop project, when the creator runs normal game, a program fixture or saved cases, then the existing real engine reports the selected mode and saved inputs or a visible failure, and later editing does not change the active run or previous saved-test report.

## Implementation Notes

The desktop build now emits the shared web runner and its bundled media, fonts, workers, and stock packs under a separate player tree. `app://player` receives its own narrow CSP and is the only frame source admitted by the editor. The first real launch exposed a cross-origin handshake assumption in the shared player: it accepted and replied only to `location.origin`. The host now supplies its exact editor origin when the configured player origin differs; the player verifies that origin and the parent window before transferring the existing private `MessagePort`. The desktop test proves the player origin is `app://player`, has no `tkrEditor` bridge, boots a saved game, retains its frozen manifest after an authoring edit, then runs an updated program fixture with its exact SHA-256 and visible result. The same proof runs the saved creator-test fixture once passing and once with a deliberate wrong expectation; the old report/provenance remain unchanged until rerun, and the new report shows the failure and new source revision.

## Plan Change Log

None. Implementation remains within the frozen intent and acceptance.

## Review Triage Log

Pending exact-head independent review by `story-15-4` and `epic15-audit`; the owner has required that merge wait for both verdicts.

## Verification

- `pnpm editor:build` — passed; workspace TypeScript build and desktop editor/player bundle emitted.
- `pnpm exec playwright test --config tools/desktop/editor-lifecycle.config.mjs -g "desktop runs freeze saved game and RPGCode fixture revisions"` — passed, 1 test; real Electron game and program launches, separate player origin/no editor bridge, frozen manifest, exact program hash/result, passing and failing saved-test revisions.
- `pnpm editor:security` — passed, 7 tests; negative framing and editor restrictions retained.
- `node --test packages/host-desktop/test/security.test.ts` — passed, 8 tests; host/origin/path policy assertions.
- `pnpm --filter @tk-reawakened/host-desktop typecheck:tests` — passed.
- `pnpm --filter @tk-reawakened/runner-web typecheck:tests` — passed.
- Independent review and GitHub `gate` must cover the exact PR head before merge.

References: [ADR 0013, two apps](../../../docs/adr/0013-desktop-shell-electron.md#decision), [ADR 0022, § D8 and D9](../../../docs/adr/0022-shared-editor-authoring-contracts.md#d8--launches-and-run-snapshots), [TOOL-5](../../../docs/spec/engine/rpgcode-tooling.md#tool-5), [ADR 0047](../../../docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md).
