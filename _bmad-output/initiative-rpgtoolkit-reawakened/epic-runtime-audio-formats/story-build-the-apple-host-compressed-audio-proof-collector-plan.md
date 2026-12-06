---
title: 'Build the Apple-host compressed-audio proof collector'
type: 'feature'
ticket: '7'
created: '2026-12-03'
status: 'in-progress'
baseline_revision: '9cceef62bfb66bd58ffc5b330c608130861bf8fb'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** #3673 has no reproducible way to collect compressed-audio evidence from real Apple hosts. The Android collector proves only Android WebView; Playwright WebKit cannot establish Safari or iOS behavior.

**Approach:** Add a proof-only collector path over the production shared player, with a machine-readable report that derives host identity from the running Safari/Capacitor environment and measures actual audio-worklet output. Keep #3673 blocked until operators run the collector on the required Apple hosts; this work must not claim host support or alter support policy.

## Boundaries & Constraints

**Always:** Preserve fixture provenance and production-player parity; derive browser/app, OS and WebKit/Safari identity from the live runtime; hash the built package/player/worklet and fixture bytes; use the existing user-gesture-gated sequence and proof-only audio observer where they can be reused. Fail closed on absent identity, mismatched artifacts, incomplete PCM periods, frame gaps, silence, wrong length/loop state, or an invalid-stream control that prepares/plays or is not silent. Report observed unsupported outcomes explicitly. Record exact runtime versions and machine-readable artifacts.

**Never:** Treat Android, Chromium, Playwright WebKit, supplied labels or inferred versions as Apple evidence. Inject fake page state, replace the production decoder/playback path, claim acoustic/speaker output from worklet PCM, change format/support policy, change #3673's blocked state, touch desktop audio tests or VS Code CSP, or alter legacy source.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Current Safari | Real macOS Safari at the documented support floor; operator starts the in-game sequence by gesture | Report identifies actual browser/OS/WebKit versions and artifact hashes; records seven fixture outcomes, 30-tick prepared lengths, loop flags and four complete measured PCM periods per supported output | Reject missing or contradictory runtime identity, provenance, output, or capture data |
| Older WebKit | Actual older host below the documented support floor | Record the actual host/version and require Ogg Opus and Vorbis to report `format.unsupported` with no prepared/play event. If either codec plays, retain the observation but mark this acceptance row failed; do not infer outcomes for other formats from the version | Reject absent/incorrect unsupported diagnostics; playback is observed evidence, never a pass for this row |
| Invalid Ogg control | Authored invalid fixture in the same real host run | Observe `format.unsupported`, no prepared/play outcome, and isolated complete silent PCM capture | Reject any prepared/play event, non-silent output, capture gap, or missing error |

</frozen-after-approval>

## Owner amendment: operator-attested evidence

The owner ruled on 2026-12-04 that operator-attested Apple-host evidence may establish a matrix row without capture-bound cryptographic identity or an independently exposed WebKit engine build. This supersedes only those identity requirements in the frozen intent and matrix; the fixture, provenance, PCM, unsupported-control, host-floor, and non-Apple rejection requirements remain unchanged. Keep operator statements separate from page-derived identity and label the result `operator-attested`, never cryptographically verified. Safari requires successful same-host active-page preflight and confirmation that the measured report is from that session; iOS requires attested device or simulator, OS, and app build. Record the original report SHA-256 and app/OS versions and builds. Never treat the AppleWebKit UA token as an engine build.

Implement the review as an explicit offline evidence step over the exact saved report and separately supplied operator inventory. Preserve the original report and its diagnostic-only acceptance status; validate the measured fixture data and exact report digest before issuing a separate attestation result. Missing or mismatched digest, failed Safari preflight, non-Apple or automated host, incomplete fixture/PCM evidence, invalid unsupported controls, or absent operator confirmation must not pass. Do not make a page-generated claim that operator identity was authenticated. Verify with focused valid and negative cases and the existing Chromium diagnostic regression. Record and review the operator's Safari run under this amended contract only after implementation lands; no unrun Apple row is implied.

## Code Map

- `tools/mobile/compressed-audio-proof-package.mjs` -- canonical seven fixtures, hashes, invalid Ogg bytes, 30-tick length, four-repeat duration, and gesture-gated package script. Reuse unchanged unless a host-neutral report boundary is required.
- `tools/mobile/host-audio-proof-instrumentation.mjs` and `tools/mobile/worklet-proof-observer.mjs` -- proof-only source instrumentation and actual worklet PCM observation; reuse exact source seams and keep instrumentation out of ordinary builds.
- `tools/mobile/compressed-audio-proof.mjs` -- strict current Android validator; inspect and factor only common assertions needed by Apple, preserving Android API/WebView checks.
- `tools/mobile/build.mjs` and `tools/mobile/player-bundle.mjs` -- same live player bundle, proof-only build transformation and asset packaging. The workspace already has `@capacitor/ios` as a dev dependency; no iOS platform project is tracked under `packages/runner-mobile`.
- `tools/mobile/proof.mjs` -- Android-only ADB, API-36, and native audio capture orchestration; do not route Apple runs through these Android-specific gates.
- `tools/mobile/test/compressed-audio-proof.test.mjs` -- focused validation and negative-control patterns to extend for host identity, provenance, and Apple evidence rejection.
- `_bmad-output/initiative-rpgtoolkit-reawakened/epic-runtime-audio-formats/discovery/mobile-webkit-compressed-audio-evidence.md` and the blocked #3673 plan -- normative host matrix and closure boundary; update only if the collector introduces a user-facing operator protocol or artifact contract.

## Tasks & Acceptance

**Execution:**
- [ ] Define the smallest proof-only Apple build/launch and report path using existing bundle, fixture, observer, and validation seams; distinguish macOS Safari from a Capacitor iOS WebView using live runtime facts.
- [ ] Implement machine-readable report generation and fail-closed host-neutral validation without weakening Android checks or adding caller-supplied host metadata.
- [ ] Add focused success and negative tests for artifact identity, seven fixture records, full-period PCM continuity/error, and invalid Ogg unsupported/silence behavior.
- [ ] Document the exact operator commands, gesture, required Safari/iOS versions, artifact collection locations, and required report outputs; keep #3673 blocked pending actual Apple runs.

**Acceptance Criteria:**
- Given a real eligible Apple host and verified proof build, when an operator runs the sequence, then the report contains runtime-derived host identity, exact artifact/fixture provenance, all seven observed format outcomes, actual 30-tick/loop behavior, and four complete PCM periods for every claimed playback result.
- Given stale/mismatched artifacts, a non-Apple host, missing runtime versions, gaps, silent supported output, invalid PCM error, or an invalid stream that prepares/plays or is not silent, when validation runs, then collection fails closed and emits no passing Apple result.
- Given a valid report from Android, Chromium, or Playwright WebKit, when the Apple acceptance is evaluated, then it cannot satisfy Safari or Capacitor iOS evidence.
- Given no physical Apple run, when this collector work is complete, then #3673 remains blocked and no Apple support/closure claim is made.

## Implementation Notes

- The frozen `Always` and acceptance clauses describe the target, not a guarantee that each diagnostic export contains every hash or exact runtime version. Apple host identity is fail-closed: Safari's Apple Events check is pre-capture only and the AppleWebKit UA token is not an engine version. On iOS, the page reports only the runtime Capacitor platform and raw user-agent string; no native identity plugins provide OS, app, browser, or engine versions. Keep operator inventory separate from page-derived identity. Current diagnostic reports cannot satisfy #3673 acceptance.
- Chromium unsupported-host reports now carry structured browser and OS identity fields; the compatibility AppleWebKit token is never exposed as an engine version.
- Player-lane CI prepares `fixtures/packages/demo.tpk` before running the mobile proof collector, so the proof harness has its required package input on a clean checkout.

## Plan Change Log
- Kept Apple acceptance unverified: no owner Apple device was available, and the collector deliberately fails closed when capture-bound Safari/independent engine identity is absent.


## Review Triage Log


## Verification

**Commands:**
- `node --test tools/mobile/test/compressed-audio-proof.test.mjs` -- expected: all focused collector and negative tests pass.
- `pnpm mobile:proof:test` -- expected: scoped mobile proof tests pass.
- `node tools/mobile/build.mjs` with the proof-only build inputs -- expected: only the intended instrumented player/worklet and fixture package are produced; ordinary production build remains unchanged.

**Executed in this worktree:**
- `pnpm mobile:proof:test` -- passed: 156 tests, 0 failures.
- `pnpm mobile:apple-proof:chromium` -- passed: seven fixture outputs, invalid control, export, and structured Chromium identity; Apple eligibility correctly remained `fail`.
- No Safari/iOS device run was performed; no Apple acceptance is claimed.

**Manual checks:**
- Inspect the Chromium report for structured browser/OS fields and non-Apple rejection; verify controlled snapshot delivery plus observed player/worklet load events produces verified executable identity, hashes remain outside `hostIdentity`, and unverified modes report resource observations without claiming executed bytes. On iOS, page identity remains only Capacitor platform and raw user-agent; keep operator inventory separate.
- No Apple host result is expected in this environment; do not claim an Apple run from build or unit-test output.
