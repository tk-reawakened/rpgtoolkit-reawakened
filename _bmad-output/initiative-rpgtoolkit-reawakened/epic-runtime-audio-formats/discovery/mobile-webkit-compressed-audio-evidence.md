# #3673 — Mobile compressed-audio evidence

**Status:** Android API 36 proof is implemented but has not yet been run in this checkout. Apple Safari/WebKit and older-WebKit rows are unproven and require operator-provided Apple hardware/software. This document does not amend [ADR 0044](../../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md) or infer support from OS-version claims.

## Android API 36

The CI lane runs the shipped Capacitor player in its existing API 36 emulator. The package generator adds the seven authored host-audio fixtures to `demo.tpk`, preserves the SF3/MIDI capture fixture, and runs them through the board's entry script. That script parks on `wait()` until the harness presses `P`, which it does only after it has snapshotted the SF3 causal capture trace: an earlier 12-second timer start raced that capture, and its `mediaStop("music")` stopped the selected SF3 voice inside the capture window (CI run 46779593782). The proof observes the production PCM AudioWorklet after mixing. It checks each fixture's prepared length against the 30-tick header-derived duration, its loop cue, four captured output periods, non-silent output, exact repeat-boundary samples, and fixture identity. The invalid Ogg control must surface `format.unsupported` and must not produce a prepared voice or playback cue.

The report is written to `artifacts/mobile-proof/readings.json` by `pnpm mobile:proof`. It records the exact package and APK SHA-256, Android release/API/ABI, device model, selected WebView provider/version, per-fixture hash/length/sample-rate/loop output, the invalid-media diagnostic, and a statement that the capture is **not Android speaker/acoustic evidence**. The separate SF3 native output-capture evidence remains independent and unchanged.

APK parity does not trust the proof APK's own record of its player. The verifier re-derives both player bundles from the checked-out sources with the same esbuild configuration the build uses (`tools/mobile/player-bundle.mjs`): the baseline APK's player must equal the ordinary bundle and the proof APK's running player must equal the bundle produced by the reviewed proof transformation, byte for byte. Decoder attribution uses the page-global request only on the host decoder's `OfflineAudioContext` path; a decode on any other live `AudioContext` gets no request identity, so its result cannot satisfy the selected load. The CI job uploads this report as `mobile-android-api36-proof`; the existing required-presence guard remains advisory about emulator infrastructure and fails closed only if a started lane omits or corrupts its report.

The proof is bounded: each loop capture stores only four source periods per active compressed fixture (at most 131,072 frames), and the in-page sequence stops each voice before loading the next. The report intentionally omits raw PCM. No CI artifact or result is claimed here until a run produces the report.

The fixture package generator was exercised locally but not on Android: generated `demo.tpk` is 654,785 bytes with SHA-256 `eb05f371d0abe214b4b17ad46fb37ad3478c0d0e725df15123ba3376d1163413`. The CI report must identify the exact package and APK it actually installs; this local package hash is not a device result.

## Apple Safari / WebKit protocol — operator required

No Apple device or simulator was available in this run. The following rows remain **unproven** until a person supplies the specified host and executes the same fixture package in the shipped Web player. Do not substitute Android or desktop results.

| Host to exercise | Required evidence | Current result |
|---|---|---|
| Safari on macOS 15.4 or later | Mac model, macOS build, Safari version, WebKit build if exposed, output rate, all seven fixture hashes, header/ready lengths, loop-boundary output and unsupported-control result | Unproven — operator run required |
| Safari on iOS/iPadOS 18.4 or later | Device model, OS build, Safari/WebKit version, output rate, all seven fixture hashes, header/ready lengths, loop-boundary output and unsupported-control result | Unproven — operator run required |
| Safari/WebKit older than macOS 15.4 / iOS 18.4 | Exact device/OS/browser/WebKit version; attempt Ogg Opus and Vorbis and capture `format.unsupported` plus silence; record MP3/FLAC/WAV separately | Unproven — operator run required |

For each Apple row, start from a clean packaged demo, confirm the package/APK-equivalent bundle hash, play each format through the actual shipped player and record the reported `lengthTicks`, output sample rate, and a loop capture spanning at least four header-derived periods. Include an invalid/undecodable media control and confirm that its failure is explicit and silent. Save the machine report and screenshots/logs with the row. An unsupported result is a host result, not a reason to alter core codec support. Older WebKit Ogg rejection must be observed; version numbers alone are not proof.

## Evidence boundaries and operator handoff

- Browser/Electron host-audio tests already exercise the production host decoder on the seven fixtures. They are not mobile or Apple-host evidence.
- The Android AudioWorklet loop capture proves post-mix samples produced by the shipped WebView graph; it cannot prove what a speaker emitted. The separate Android `AudioPlaybackCapture` lane proves native capture routing only for its SF3 fixture, not the seven compressed fixtures.
- The API 33 probe-only Opus adapter, SF3 playback, and synthetic validator tests are not compressed-game-audio platform proof.
- The operator must provide a current and an older Apple host if the corresponding matrix rows are to close. Until then, preserve the ADR 0044 support floor and keep those rows unproven.

## Implementation and reproduction

- Focused guard tests: `node --test tools/mobile/test/compressed-audio-proof.test.mjs tools/mobile/test/host-audio-proof-sender.test.mjs tools/mobile/test/native-audio-cue.test.mjs`.
- Package generation: `node tools/mobile/sf3-proof-package.mjs --out artifacts/mobile-sf3-proof`.
- Shipped API 36 device run: `MOBILE_AUDIO_FIXTURE_MANIFEST=artifacts/mobile-sf3-proof/proof.json MOBILE_APK_PARITY=artifacts/mobile-apk-parity/app-debug.apk pnpm mobile:proof` (the CI workflow also provides the native audio-capture APK and API 36 emulator).
- Full plan and frozen acceptance matrix: [#3673 implementation plan](../story-prove-compressed-audio-on-mobile-and-webkit-hosts-plan.md).
