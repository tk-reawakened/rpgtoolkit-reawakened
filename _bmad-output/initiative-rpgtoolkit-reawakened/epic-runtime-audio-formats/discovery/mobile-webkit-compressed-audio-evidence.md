# #3673 — Mobile compressed-audio evidence

**Status:** Android API 36 proof passed in exact-head CI run [46788469918](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46788469918) on commit `2eb417fe0e00fce15a83a102032da35ecb0b1032`; its `mobile-android-api36-proof` artifact is the Android evidence. macOS/iOS current-WebKit and older-WebKit rows remain unproven pending Apple operator runs. No Apple result is inferred from Android. This document does not amend [ADR 0044](../../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md) or infer support from OS-version claims.

## Android API 36

The CI lane runs the shipped Capacitor player in its existing API 36 emulator. The package generator adds the seven authored host-audio fixtures to `demo.tpk`, preserves the SF3/MIDI capture fixture, and runs them through the board's entry script. That script parks on `wait()` until the harness presses `P`, which it does only after it has snapshotted the SF3 causal capture trace: an earlier 12-second timer start raced that capture, and its `mediaStop("music")` stopped the selected SF3 voice inside the capture window (CI run 46779593782). The proof observes the production PCM AudioWorklet after mixing. It checks each fixture's prepared length against the 30-tick header-derived duration, its loop cue, four captured output periods, non-silent output, exact repeat-boundary samples, and fixture identity. The invalid Ogg control must surface `format.unsupported` and must not produce a prepared voice or playback cue. The merged result is the exact-head CI run 46788469918 on commit `2eb417fe0e00fce15a83a102032da35ecb0b1032` (PR #3869).

The report is written to `artifacts/mobile-proof/readings.json` by `pnpm mobile:proof`. It records the exact package and APK SHA-256, Android release/API/ABI, device model, selected WebView provider/version, per-fixture hash/length/sample-rate/loop output, the invalid-media diagnostic, and a statement that the capture is **not Android speaker/acoustic evidence**. The separate SF3 native output-capture evidence remains independent and unchanged.

APK parity does not trust the proof APK's own record of its player. The verifier re-derives both player bundles from the checked-out sources with the same esbuild configuration the build uses (`tools/mobile/player-bundle.mjs`): the baseline APK's player must equal the ordinary bundle and the proof APK's running player must equal the bundle produced by the reviewed proof transformation, byte for byte. Decoder attribution uses the page-global request only on the host decoder's `OfflineAudioContext` path; a decode on any other live `AudioContext` gets no request identity, so its result cannot satisfy the selected load. The CI job uploads this report as `mobile-android-api36-proof`; the existing required-presence guard remains advisory about emulator infrastructure and fails closed only if a started lane omits or corrupts its report.

The proof is bounded: each loop capture stores only four source periods per active compressed fixture (at most 131,072 frames), and the in-page sequence stops each voice before loading the next. The report intentionally omits raw PCM. CI run 46788469918 passed the `mobile` proof: all seven formats captured 96,000 frames each, with maximum repeat error 0 and selected-PCM error 0; the invalid control reported `format.unsupported` with 26,240 silent frames and peak 0. The host was Android 16 API 36 x86_64 with WebView 133.0.6943.137. The PR summary does not expose the report's package/APK SHA-256 values here; use the retained `mobile-android-api36-proof` artifact for those exact identities. The result proves the Android WebView graph only, not speaker/acoustic output.

The local generated `demo.tpk` identity previously recorded in the plan (654,785 bytes; SHA-256 `eb05f371d0abe214b4b17ad46fb37ad3478c0d0e725df15123ba3376d1163413`) is a build-time artifact, not the package installed by CI. Do not substitute it for the artifact's package hash.

## Apple Safari / WebKit protocol — operator required

No Apple device or simulator was available in this run. The following rows remain **unproven** until a person supplies the specified host and executes the same fixture package in the shipped Web player. Do not substitute Android or desktop results.

| Host to exercise | Required evidence | Current result |
|---|---|---|
| Safari on macOS 15.4 or later | Mac model, macOS build, Safari version, WebKit build if exposed, output rate, all seven fixture hashes, header/ready lengths, loop-boundary output and unsupported-control result | Unproven — operator run required |
| Safari on iOS/iPadOS 18.4 or later | Device model, OS build, Safari/WebKit version, output rate, all seven fixture hashes, header/ready lengths, loop-boundary output and unsupported-control result | Unproven — operator run required |
| Safari/WebKit older than macOS 15.4 | Exact device/OS/browser/WebKit version; attempt Ogg Opus and Vorbis and capture `format.unsupported` plus silence; record MP3/FLAC/WAV separately | Unproven — operator run required |
| Safari/WebKit older than iOS/iPadOS 18.4 | Exact device/OS/browser/WebKit version; attempt Ogg Opus and Vorbis and capture `format.unsupported` plus silence; record MP3/FLAC/WAV separately | Unproven — operator run required |

For each Apple row, start from a clean packaged demo, confirm the package/APK-equivalent bundle hash, play each format through the actual shipped player and record the reported `lengthTicks`, output sample rate, and a loop capture spanning at least four header-derived periods. Include an invalid/undecodable media control and confirm that its failure is explicit and silent. Save the machine report and screenshots/logs with the row. An unsupported result is a host result, not a reason to alter core codec support. Older WebKit Ogg rejection must be observed; version numbers alone are not proof.
### Minimal Apple operator checklist

Use the same authored inputs and actual shipped `runner-web` player; do not use Playwright WebKit, Electron, Android, the SF3 bank proof, or an audio-only probe as Safari/iOS evidence. Pin the tested source revision and preserve the exact generated package and served player bundle. The proof sequence is the one in `tools/mobile/compressed-audio-proof-package.mjs`: seven fixtures in order, each with `loop: true`, a 30-tick expected header length, four repeat periods, then the invalid-Ogg control. It starts only after the player receives `P`.
From a clean checkout at the pinned revision, run `pnpm install --frozen-lockfile`, `node tools/mobile/sf3-proof-package.mjs --out /private/tmp/tkr-3673-apple-operator-package`, then `pnpm browser:build`. Hash the resulting `demo.tpk` and built `packages/runner-web/app` bundle before publishing both unchanged to one HTTPS origin reachable by the test device. Open `/packages/runner-web/app/index.html?package=<same-origin-path-to-demo.tpk>` on that origin. If the package builder, player or query route fails, stop and report it; do not substitute a different player or call the row passed. `pnpm browser:serve` is available for local inspection but its HTTP origin is not the device-run evidence host.

1. Prepare the package from the same revision as the deployed player, and retain the package bytes, package SHA-256, each fixture's SHA-256, and the report. Use the seven source fixtures listed below; the SHA-256 values are their expected source identities. Confirm the package contains those unchanged bytes plus `Media/mobile-invalid-audio.ogg` (`not-an-ogg-audio-stream\n`) and the `Prg/mobile-compressed-audio-proof.prg` sequence. The package and invalid control must match the report hashes.
2. On each host, open that package in the shipped `runner-web` player, allow audio from an explicit user gesture, press `P`, and record a complete result for every row (including failure and unsupported rows). Inspect with Safari Web Inspector if needed, but do not modify page state or use injected scripts as a substitute for the player.
3. Record actual device model, OS build, Safari version, WebKit build when available, source revision, player bundle hash, package hash/size, output sample rate, and capture method. Capture at least four full loop periods after playback is ready; report header and ready `lengthTicks`, loop cue, observed non-silent output and period boundaries. Save the untouched machine report plus console/inspector evidence and note any user-gesture or routing limitation.
4. Repeat on each current host and on each older host claimed: macOS Safari 15.4+; iOS/iPadOS Safari 18.4+; macOS/WebKit older than 15.4; and iOS/iPadOS/WebKit older than 18.4. A row on one platform cannot stand in for another.

| Fixture (package asset) | Source size | Expected source SHA-256 | Expected header/ready length on supported hosts | Current-floor expected result |
|---|---:|---|---:|---|
| Ogg Opus (`host-opus.ogg`) | 6,430 B | `8669f27a24790fbe96dcc2a8faacd2317476c00e50d58293b632be7a96df939c` | 30 ticks | Decode, loop for four periods, non-silent |
| Ogg Vorbis (`host-vorbis.ogg`) | 5,132 B | `9bcf2ab8a70acd2a51738b5c7fd1cb9dfdb01f9aa6f0a1066be3392f5599858e` | 30 ticks | Decode, loop for four periods, non-silent |
| MP3 (`host-mp3.mp3`) | 2,973 B | `1e944e3493e794cf4be0ddc6a3e979692ad147f3687e80dca695ef774d1bb0c9` | 30 ticks | Decode, loop for four periods, non-silent |
| FLAC (`host-flac.flac`) | 12,921 B | `adba46d41387a1485b1270e3ee1edfd430efae39f1524643acc932dba90d1700` | 30 ticks | Decode, loop for four periods, non-silent |
| WAV PCM24 (`host-pcm24.wav`) | 144,102 B | `3041b457df01d3e586a5e0ccaff871c3342c96e8a4a25472a3a16f76eca1367e` | 30 ticks | Decode, loop for four periods, non-silent |
| WAV PCM32 (`host-pcm32.wav`) | 192,102 B | `723e3937f7a57e177fbb3ef4bde786dff19465b11c8f13139b1183b6600f7022` | 30 ticks | Decode, loop for four periods, non-silent |
| WAV Float32 (`host-float32.wav`) | 192,092 B | `4af53077c462f1fc543026e6d0e4cc21b402cf2d92a4df3b31ba6b5db0619f52` | 30 ticks | Decode, loop for four periods, non-silent |

On older macOS and iOS/iPadOS WebKit, attempt Opus and Vorbis separately and require the actual `format.unsupported` diagnostic plus silence for each; do not infer rejection from a version number. Record MP3, FLAC and all WAV rows separately as observed success, unsupported, or failure; do not predetermine those results. Every host also runs the invalid-Ogg control, which must yield `format.unsupported` and silence. Keep unavailable hosts, incomplete captures, package/hash mismatches and any unexpected result explicitly **unproven**; do not change ADR 0044 support from this protocol alone.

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
