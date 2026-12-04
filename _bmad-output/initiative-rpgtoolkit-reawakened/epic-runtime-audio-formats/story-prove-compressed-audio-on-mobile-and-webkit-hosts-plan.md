---
title: 'Prove compressed audio on mobile and WebKit hosts'
type: 'feature'
ticket: '4'
created: '2026-12-01'
status: 'blocked'
baseline_revision: 'bbbf3dc2cbac629611fe018bcced809471eb0284'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['docs/guardrails.md', 'docs/adr/0044-media-import-contracts-and-tool-licensing.md', 'docs/spec/engine/audio-media.md', 'docs/spec/engine/runners.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Browser and Electron tests now exercise the production host-decoder path for the complete compressed-audio profile, but mobile/WebKit compatibility and loop timing still need platform evidence.

**Approach:** Reuse the authored host-audio package fixtures and the shipped Capacitor player to prove each format's header length and loop behavior on the Android API 36 emulator, retaining a reproducible artifact. Specify the Apple-device and older-WebKit evidence needed without claiming unavailable results.

## Boundaries & Constraints

**Always:** Preserve ADR 0044 host policy, original media bytes, header-derived `lengthTicks`, production cue/mixer behavior, and explicit `format.unsupported` outcomes. Record the exact APK, package, OS/WebView, output rate, fixture hashes, per-format readiness/loop observations, and failed or unrun rows. Distinguish emulator graph/output capture from physical speaker evidence.

**Never:** Change normative host support or fallback behavior without device evidence; treat the existing API 33 probe-only Opus adapter or SF3 bank playback as compressed game-audio proof; infer iOS/Safari results from Android or desktop; claim old WebKit rejection without executing it; alter core timing, package formats, audio contracts, or production codec support for test convenience.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Android supported profile | Shipped Capacitor APK on API 36; Opus, Vorbis, MP3, FLAC and supported high-depth WAV fixtures | Actual player reports header `lengthTicks`, plays non-silent output and repeats at the length-derived boundary; evidence identifies exact build and output rate | Record a codec as unsupported/failing rather than omit it or infer support |
| WebKit current | Safari/macOS 15.4+ and iOS/iPadOS 18.4+ player | Per-format length, loop and unsupported result recorded from actual host | Preserve unavailable device/simulator rows as unproven |
| WebKit older | Safari/WebKit older than the stated support floor | Ogg Opus/Vorbis produces `format.unsupported`; MP3/FLAC results recorded separately | Require observed diagnostic and silence; do not claim from version assumptions |
| Controls | Existing WAV/MIDI playback and invalid or undecodable media | WAV/MIDI unchanged; invalid decode produces explicit unsupported result and no unintended output | Keep controls and negative rows distinct from codec successes |

</frozen-after-approval>

## Code Map

- `tools/browser/tests/host-audio-package.ts` and `tools/browser/fixtures/host-audio/` -- existing make-package builder and authored seven-format fixtures; reuse rather than inventing a second codec corpus.
- `tools/browser/tests/live-player.spec.ts` -- production player assertions for prepared length, cue loop flag, sample onset and actual repeated output; portable reference for the mobile proof.
- `tools/mobile/proof.mjs` and `tools/mobile/native-audio-proof.mjs` -- existing shipped Capacitor attach, API/device metadata, APK identity, worklet/native-output capture and evidence report. Extend the focused audio proof without weakening the SF3 provenance checks.
- `tools/mobile/sf3-proof-package.mjs` -- current SF3/MIDI CI fixture package; its bank evidence is not compressed game-audio evidence.
- `.github/workflows/ci.yml` -- existing API 36 emulator lane builds and tests the shipped app and uploads `mobile-android-api36-proof`; extend that lane and retain the artifact.
- `_bmad-output/initiative-rpgtoolkit-reawakened/epic-runtime-audio-formats/story-play-compressed-audio-through-the-host-s-decoder-plan.md` -- #3672 playback contract and per-format browser/Electron acceptance.
- `docs/adr/0044-media-import-contracts-and-tool-licensing.md` -- binding host support floor and error policy; amend only after new host evidence and owner decision.

## Tasks & Acceptance

**Execution:**
- [x] `tools/mobile/compressed-audio-proof-package.mjs` and `tools/mobile/compressed-audio-proof.mjs` — package the seven authored fixtures and validate header lengths, looping non-silent PCM output across four periods, fixture/package/APK identity, and the invalid-media outcome.
- [x] `tools/mobile/proof.mjs` — wire the compressed sequence into the same shipped Android API 36 WebView session without weakening the existing SF3 provenance checks; runtime evidence is tracked separately below.
- [x] `tools/mobile/test/compressed-audio-proof.test.mjs` — test fixture identities, bounded package script, all seven format rows, missing/duplicate/tampered rows, bad lengths, incomplete/silent/drifting loops, and the unsupported control.
- [x] `.github/workflows/ci.yml` — confirmed the existing API 36 emulator lane builds the generated fixture package, runs `pnpm mobile:proof`, and uploads `readings.json`; the test file is already included in `pnpm mobile:proof:test`, so no workflow edit was necessary.
- [x] `_bmad-output/initiative-rpgtoolkit-reawakened/epic-runtime-audio-formats/discovery/mobile-webkit-compressed-audio-evidence.md` — record exact Android artifact provenance, separate Capacitor iOS/Safari rows, fixture identities, build/serve prerequisites, and the missing Apple capture-collector blocker; Apple results remain unproven.
- [x] Exact-head Android API 36 CI proof passed in run 46788469918 on `2eb417fe0e00fce15a83a102032da35ecb0b1032`; artifact `15561606947` records package/APK hashes and the 48 kHz four-period result.

**Acceptance Criteria:**
- Given the shipped Android APK on API 36, when each supported authored fixture is played and looped, then the artifact records its exact header and ready lengths, observed loop period/output, device/WebView version and package/APK hashes; an unsupported codec has an explicit diagnostic row.
- Given Apple devices or simulators and supported Safari/WebKit versions, when the same fixtures are tested, then each actual result is recorded; without those devices, those rows remain explicitly unproven and no Apple-host completion is claimed.
- Given an older WebKit host, when Ogg playback is attempted, then the recorded result proves the actual `format.unsupported` diagnostic and silence; absent that run, the normative support floor remains unchanged and the row is unproven.
- Given the existing SF3 mobile proof and browser/Electron coverage, when this proof is added, then their provenance, CSP, package, control and failure gates remain intact.

## Implementation Notes

The package helper embeds the seven authored browser fixtures unchanged and adds an invalid Ogg control plus a bounded board-entry script. The proof-only Worklet observer captures four PCM periods per prepared looping voice, calculates non-silence and period-to-period error, and reports only summaries. Validation requires one matching prepared/play/capture row per format, the header-derived frame count and `lengthTicks`, the matching 30-tick loop period, exact fixture/package/APK identity, Android API 36 and the selected WebView provider/version, and an explicit invalid-format diagnostic. The existing SF3 native-output capture and its independent provenance checks are preserved.

No production codec, audio contract, or normative host policy changed. Android API 36 is proven by exact-head CI run 46788469918 on commit `2eb417fe0e00fce15a83a102032da35ecb0b1032`; the uploaded artifact contains its exact package/APK and host metadata. Capacitor iOS and Safari on macOS remain unproven. Standalone iOS Safari is supplemental and is not required for #3673 closure absent an owner ruling.

The local generated `demo.tpk` (654,785 bytes; SHA-256 `eb05f371d0abe214b4b17ad46fb37ad3478c0d0e725df15123ba3376d1163413`) was not played on Android and is not the CI-installed package. Use artifact `15561606947` for the actual Android package identity.

## Operator wait state

**Blocked on Apple collector implementation and operator evidence:** the build workflow recognizes `blocked` but has no `awaiting-operator` status token, so the plan remains `blocked`. The proof-only Apple diagnostic collector is implemented on the unmerged `feat/3997-apple-host-audio-collector` branch; it is not the completed collector required to satisfy #3673, and Chromium harness results are not Apple evidence. Current collector reports are diagnostic-only: Safari's Apple Events check is pre-capture, reports `captureBoundToReport: false` and `verified: false`, and cannot pass host identity. Capacitor iOS reports native app/OS identity, but `DeviceInfo.webViewVersion` and the live `AppleWebKit/<version>` token are not accepted as independent WebKit engine identity; `webkitVersion` remains null. No Apple host has run. Further repository implementation is required for a genuine capture-bound Safari report and independent WebKit engine version on both Safari and Capacitor iOS. After that work is reviewed/merged, operators must retain real current/older Safari/macOS and Capacitor iOS reports; required rows remain unproven until both collector implementation and host evidence pass. Reports must preserve package/build/host metadata, fixture/decoder-input hashes and sizes, header-derived lengths, full-period PCM/loop measurements, and unsupported/error rows. See [host matrix and operator procedure](discovery/mobile-webkit-compressed-audio-evidence.md#apple-host-collector-and-operator-procedure). iOS Safari is supplemental only. This is not done and no required Apple row can be closed by the Android proof.
## Plan Change Log

- 2026-12-01 — added a bounded shipped-player compressed-audio proof, package metadata/fixture identity checks, output-loop validation, and the Apple/older-WebKit operator evidence protocol; left the Android runtime artifact pending CI and Apple results unproven.

## Review Triage Log


## Design Notes


## Verification

- `node --check` on the changed mobile `.mjs` modules and proof test — passed.
- `node --test tools/mobile/test/native-audio-cue.test.mjs tools/mobile/test/compressed-audio-proof.test.mjs` — passed, 43 tests, 0 failures.
- `node tools/mobile/sf3-proof-package.mjs --out /private/tmp/tkr-3673-mobile-proof-output` — passed; generated `demo.tpk` identity is recorded above.
- Fresh isolated-worktree `--validate-store` and `3673 --check-stock` preflight — passed before implementation.
- API 36 `pnpm mobile:proof` — not run locally (no ADB device/emulator); the existing hosted API 36 lane is the next verification gate.
- Apple Safari/WebKit and older-WebKit runs — unproven; require operator-provided Apple hosts.
