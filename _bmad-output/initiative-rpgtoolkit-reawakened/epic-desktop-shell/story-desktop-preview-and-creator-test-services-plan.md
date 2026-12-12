---
title: "Desktop preview and creator test services"
type: feature
ticket: 6
created: '2026-12-12'
status: done
baseline_revision: '82db9eef13a8d8df4760e4555b250ba6fc59d625'
review: 'quick'
review_source: 'pinned'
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

The desktop build emits the shared web runner and its bundled media, fonts, workers, and stock packs under a separate player tree. `app://player` has its own CSP; the editor admits only the exact `app://player/index.html` frame URL. A player may nominate `app://editor` as its parent only when its own origin is exactly `app://player`; every other runner origin remains bound to its own origin. The host and player use that same trusted origin for failures, and the host reports a bounded error if the ready handshake never arrives. The desktop lifecycle proof launches a saved game, edits its startup RPGCode through a second real editor window, proves the running game and frozen manifest stay unchanged, then proves the next run uses the new source. It edits a saved RPGCode expectation through the editor, verifies the prior report remains unchanged before rerun, then verifies the rerun identifies the changed source and shows the expected/actual failure details. It also launches the selected board-test setup through the desktop UI.

## Plan Change Log

None. Implementation remains within the frozen intent and acceptance.

## Review Triage Log

The two independent reviews of `e314f824f5d108d4110b347678f9738336687006` found origin-trust, error-routing, framing-scope and proof gaps; their fixes were independently re-reviewed at `d6e390603802c1787eb097399dfe38ee4867afc`. `story-15-4` reported no P0/P1/P2 and one P3: guard-denied readiness left the startup timeout armed. `epic15-audit` reported no P0/P1; the owner confirmed remaining findings were non-blocking. The timer cleanup and focused regression test landed in `f9af01ff5d3df233531755cd5aa0a992f82bdf6a`; the owner’s focused delta review reported no P0–P3 findings. The program-test fixture is distinct from game startup, and the CSP proof asserts the specific `frame-src app://player/index.html` violation via the existing `app://player/` alias. Test-only commits `f5809fe12506d8ed48e40b88a071d11951627a0f` and `14800740cefeac0f8424ae1aa45db6acd3071b21` enable and type the Linux SwiftShader fallback after CI identified missing WebGL2 in Ubuntu’s Electron test environment. The required gate passed on the final head (run #49027812991, 26 jobs). No follow-ups remain.

## Verification

- `pnpm editor:build` — passed; workspace TypeScript build and desktop editor/player bundle emitted.
- `pnpm exec playwright test --config tools/desktop/editor-lifecycle.config.mjs -g "desktop runs freeze saved game and RPGCode fixture revisions"` — passed, 1 test; real Electron game and program launches, editor UI startup-source save, frozen current run, changed next run, saved creator-test edit with visible expected/actual failure details, and board-test launch.
- `pnpm editor:security` — passed, 7 tests; exact preview frame URL, rejected alternate player path, and editor restrictions retained.
- `node --experimental-strip-types --test packages/runner-web/test/editor-parent-origin.test.ts packages/host-desktop/test/security.test.ts` — passed, 9 tests; restricted origin exception and host origin/path policies.
- `pnpm exec tsc -p packages/runner-web/tsconfig.app.json --noEmit` — passed.
- `node --experimental-strip-types --test packages/host-web/test/run-startup-guard.test.ts` — passed; guard-denied ready handshake clears its startup timeout.
- `pnpm exec tsc -p packages/host-web/tsconfig.test.json --noEmit` — passed.
- `pnpm editor:lifecycle --grep 'desktop runs freeze saved game and RPGCode fixture revisions'` — passed, 1 test; program test selects `fixture.prg`, distinct from `start.prg`.
- `pnpm editor:security` — passed, 7 tests; the `app://player/` alias is refused by the exact frame-src directive.
- `pnpm --filter @tk-reawakened/host-desktop typecheck:tests` — passed after adding the declaration for the shared GPU fallback helper.
- `pnpm editor:lifecycle --grep 'desktop runs freeze saved game and RPGCode fixture revisions|a player without WebGL reports launch failure to the desktop editor'` — passed, 2 tests after applying the existing Linux SwiftShader fallback in the desktop test launcher.
- `node --test tools/desktop/test/gpu-retry.test.mjs` — passed, 15 tests.
- Owner focused delta review of the production timer change — no P0–P3 findings at `f9af01ff5d3df233531755cd5aa0a992f82bdf6a`; no production changes followed. GitHub `gate` passed on final head `14800740cefeac0f8424ae1aa45db6acd3071b21` in run #49027812991 (26 jobs). No follow-up issues were opened.

References: [ADR 0013, two apps](../../../docs/adr/0013-desktop-shell-electron.md#decision), [ADR 0022, § D8 and D9](../../../docs/adr/0022-shared-editor-authoring-contracts.md#d8--launches-and-run-snapshots), [TOOL-5](../../../docs/spec/engine/rpgcode-tooling.md#tool-5), [ADR 0047](../../../docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md).
