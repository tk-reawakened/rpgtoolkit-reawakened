# #3673 — Mobile compressed-audio evidence

**Status:** Android API 36 proof passed in exact-head CI run [46788469918](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46788469918) on commit `2eb417fe0e00fce15a83a102032da35ecb0b1032`; the retained `mobile-android-api36-proof` artifact contains its exact package/APK and host identity. The Apple collector can gather real-player diagnostics, but it deliberately cannot issue passing Apple acceptance yet: Safari's identity observation is pre-capture only, and the collector has no independent WebKit engine version for either required Apple host. No Apple run is available here. Keep macOS Safari and Capacitor iOS unproven; do not infer either from Android, Chromium, Playwright, OS version, Safari app version, or a user-agent token. This document does not amend [ADR 0044](../../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md) or infer support from OS-version claims.

## Android API 36

The CI lane runs the shipped Capacitor player in its existing API 36 emulator. The package generator adds the seven authored host-audio fixtures to `demo.tpk`, preserves the SF3/MIDI capture fixture, and runs them through the board's entry script. That script parks on `wait()` until the harness presses `P`, which it does only after it has snapshotted the SF3 causal capture trace: an earlier 12-second timer start raced that capture, and its `mediaStop("music")` stopped the selected SF3 voice inside the capture window (CI run 46779593782). The proof observes the production PCM AudioWorklet after mixing. It checks each fixture's prepared length against the 30-tick header-derived duration, its loop cue, four captured output periods, non-silent output, exact repeat-boundary samples, and fixture identity. The invalid Ogg control must surface `format.unsupported` and must not produce a prepared voice or playback cue. The merged result is the exact-head CI run 46788469918 on commit `2eb417fe0e00fce15a83a102032da35ecb0b1032` (PR #3869).

The report is written to `artifacts/mobile-proof/readings.json` by `pnpm mobile:proof`. It records the exact package and APK SHA-256, Android release/API/ABI, device model, selected WebView provider/version, per-fixture hash/length/sample-rate/loop output, the invalid-media diagnostic, and a statement that the capture is **not Android speaker/acoustic evidence**. The separate SF3 native output-capture evidence remains independent and unchanged.

APK parity does not trust the proof APK's own record of its player. The verifier re-derives both player bundles from the checked-out sources with the same esbuild configuration the build uses (`tools/mobile/player-bundle.mjs`): the baseline APK's player must equal the ordinary bundle and the proof APK's running player must equal the bundle produced by the reviewed proof transformation, byte for byte. Decoder attribution uses the page-global request only on the host decoder's `OfflineAudioContext` path; a decode on any other live `AudioContext` gets no request identity, so its result cannot satisfy the selected load. The CI job uploads this report as `mobile-android-api36-proof`; the existing required-presence guard remains advisory about emulator infrastructure and fails closed only if a started lane omits or corrupts its report.

The proof is bounded: each loop capture stores only four source periods per active compressed fixture (at most 131,072 frames), and the in-page sequence stops each voice before loading the next. The report intentionally omits raw PCM. The passed mobile job in CI run 46788469918 captured four 24,000-frame periods at 48 kHz for each of the seven formats; each had 30 header/ready ticks, a positive peak, and zero repeat and selected-PCM error. The invalid control reported `format.unsupported`, was not prepared or played, and recorded 26,240 silent frames. Host: Android 16 API 36 x86_64, WebView 133.0.6943.137. Artifact [`mobile-android-api36-proof` (`15561606947`)](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46788469918/artifacts/15561606947): installed package SHA-256 `f71f859d530cac05c0eac7ea71af9cf27793182ce8e2bdd838179b49df7f9d51`; APK SHA-256 `cd32d77b4322fc03bb82da08d48989cae91067ae562cd1e6496401e44bd761fa`. This proves the Android WebView graph only, not speaker/acoustic output.

The local generated `demo.tpk` identity previously recorded in the plan (654,785 bytes; SHA-256 `eb05f371d0abe214b4b17ad46fb37ad3478c0d0e725df15123ba3376d1163413`) is a build-time artifact, not the package installed by CI. Do not substitute it for the artifact's package hash.

## Host matrix and evidence

Issue #3673 and the frozen approved plan require the shipped Capacitor Android and iOS players plus Safari on macOS. The WebKit version floors are macOS 15.4 and iOS/iPadOS 18.4. Standalone iOS/iPadOS Safari is a supplemental, separately reported host only; it does not satisfy or block #3673 closure without an owner ruling. Android's proof below establishes no Apple result.

| Host | Acceptance result | Evidence status |
|---|---|---|
| Capacitor Android, API 36 | Seven formats: 30 header/ready ticks, loop cue, four captured 24,000-frame periods at 48 kHz, positive peaks, repeat and selected-PCM error 0; invalid Ogg is `format.unsupported`, unprepared/unplayed, 26,240 silent frames | Proven by exact-head CI run [46788469918](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46788469918), [mobile job](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46788469918/job/143146807551), artifact [`mobile-android-api36-proof` (`15561606947`)](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46788469918/artifacts/15561606947). Android 16 API 36 x86_64; WebView 133.0.6943.137; package SHA-256 `f71f859d530cac05c0eac7ea71af9cf27793182ce8e2bdd838179b49df7f9d51`; APK SHA-256 `cd32d77b4322fc03bb82da08d48989cae91067ae562cd1e6496401e44bd761fa`. This is WebView graph output, not speaker/acoustic evidence. |
| Capacitor iOS, iOS/iPadOS 18.4+ | Same seven-format length/loop/unsupported matrix in the actual Capacitor app | Unproven; no real iOS run/report. The page reports only the runtime Capacitor platform and raw user-agent string; actual iOS, browser, and engine versions are unknown from the page. Keep operator device/OS/app inventory separate from runtime identity; Apple acceptance remains `fail` |
| Safari on macOS 15.4+ | Same seven-format length/loop/unsupported matrix in actual Safari | Unproven; no real Safari run/report. The collector can record a pre-capture Safari observation and PCM diagnostics, but does not bind Safari identity to the completed report or treat the AppleWebKit UA token as an engine version; Apple acceptance remains `fail` |
| Safari on iOS/iPadOS 18.4+ | Supplemental only; if measured, report separately from Capacitor and macOS Safari | Unproven; optional, not a #3673 closure requirement; Apple collector intentionally rejects standalone iOS Safari |
| Capacitor iOS below 18.4 | Observe Opus and Vorbis rejection separately; record remaining formats independently | Unproven; no real iOS run/report. Diagnostic outcomes cannot pass Apple acceptance without independent WKWebView engine identity |
| Safari on macOS below 15.4 | Observe Opus and Vorbis rejection separately; record remaining formats independently | Unproven; no real Safari run/report. Diagnostic outcomes cannot pass Apple acceptance without capture-bound Safari identity and independent WebKit engine version |
| Safari on iOS/iPadOS below 18.4 | Supplemental only; if measured, report separately from Capacitor iOS | Unproven; optional, not a #3673 closure requirement; Apple collector intentionally rejects standalone iOS Safari |

### Fixture identities and expected results

Each authored fixture has a 30-tick expected header and ready length. On hosts at the support floor, each must produce a loop cue, four full periods and non-silent output. Record the host's actual sample rate and measured loop output; do not assume it matches Android. Source SHA-256 values are the unchanged package-entry identities.

| Fixture | Size | SHA-256 | At/above support floor |
|---|---:|---|---|
| Ogg Opus (`host-opus.ogg`) | 6,430 B | `8669f27a24790fbe96dcc2a8faacd2317476c00e50d58293b632be7a96df939c` | 30 ticks; four looping periods; non-silent |
| Ogg Vorbis (`host-vorbis.ogg`) | 5,132 B | `9bcf2ab8a70acd2a51738b5c7fd1cb9dfdb01f9aa6f0a1066be3392f5599858e` | 30 ticks; four looping periods; non-silent |
| MP3 (`host-mp3.mp3`) | 2,973 B | `1e944e3493e794cf4be0ddc6a3e979692ad147f3687e80dca695ef774d1bb0c9` | 30 ticks; four looping periods; non-silent |
| FLAC (`host-flac.flac`) | 12,921 B | `adba46d41387a1485b1270e3ee1edfd430efae39f1524643acc932dba90d1700` | 30 ticks; four looping periods; non-silent |
| WAV PCM24 (`host-pcm24.wav`) | 144,102 B | `3041b457df01d3e586a5e0ccaff871c3342c96e8a4a25472a3a16f76eca1367e` | 30 ticks; four looping periods; non-silent |
| WAV PCM32 (`host-pcm32.wav`) | 192,102 B | `723e3937f7a57e177fbb3ef4bde786dff19465b11c8f13139b1183b6600f7022` | 30 ticks; four looping periods; non-silent |
| WAV Float32 (`host-float32.wav`) | 192,092 B | `4af53077c462f1fc543026e6d0e4cc21b402cf2d92a4df3b31ba6b5db0619f52` | 30 ticks; four looping periods; non-silent |

For every host, the invalid Ogg control must produce `format.unsupported` and silence. Below the applicable WebKit floor, Opus and Vorbis must each be attempted and each must actually report `format.unsupported` with silence; version alone is not evidence. Record MP3, FLAC and each WAV as observed success, unsupported or failure without predicting their older-host results.

### Apple-host collector and operator procedure

**Owner ruling, 2026-12-04:** Operator-attested Apple-host evidence may establish a matrix row without cryptographic capture-bound identity or an independently exposed WebKit build. Pair the exact report hash and preflight result with the operator's confirmation and actual host, OS, and app version/build; identify device versus simulator for iOS. Safari requires a successful active-page preflight and confirmation that the capture was made in that session. Capacitor iOS review additionally requires a retained native app artifact and its exact `artifactPath` and `bundleIdentifier`; the reviewer checks that artifact's bundle identity, version/build, and bundled web resources against the report. Keep operator inventory distinct from runtime observations, retain all fixture, provenance, PCM, and negative-control checks, and do not describe attestation as cryptographic authentication.

The collector measures the production player’s AudioWorklet output, not sound from a speaker. Automated browsers can collect and export diagnostics; those runs do not certify an Apple host. Standalone iOS Safari is not the Capacitor iOS player. Even on macOS, a successful Safari preflight identifies the browser before capture, not during it; a failed preflight leaves the browser unidentified. The `AppleWebKit/<version>` user-agent token is not an independently measured WebKit version. On iOS the page observes only the Capacitor platform and user agent, not the exact OS, app, or engine version. Record operator-supplied inventory separately. No Apple run is claimed here.

Build the proof package and player from the checked-out revision on the Mac that will run the host:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm fixtures:fetch
pnpm make-package fixtures/legacy/demo --closing-plan golden/closing/plan.json --game demo --out fixtures/packages/demo.tpk --title Demo
pnpm mobile:apple-proof
```

The build writes the proof package and build manifest to `artifacts/mobile-apple-proof/` and the proof-instrumented webDir to `packages/runner-mobile/dist/`. Preserve this exact webDir on the build Mac before another build or `cap sync` replaces it; Safari review reads the actual retained player, worklet, provenance, and package bytes from it. The report's `resourceObservations` identifies package, player, worklet, source, and fixture resources by recorded hashes and sizes; it also records observed decoder inputs, fixture events, readiness, sample rate, PCM captures, and unsupported/error/silence outcomes. Resource observations alone are not proof of executed bytes. Only a controlled immutable asset-snapshot run with actual execution, an observed player `load`, and an outgoing worklet `load` may report `assetDeliveryStatus: "controlled-loopback-fixture-snapshot"` and `executableIdentityStatus: "verified"`; only then do top-level player/worklet hashes bind those executable identities to the observations. The snapshot marker is a delivery declaration, not authentication for arbitrary origins. Keep executable hashes out of `hostIdentity`. A diagnostic build is not a production release or Apple acceptance.

For each macOS Safari version to be measured, run the server and Safari on that same Mac:

```sh
pnpm mobile:apple-proof:serve
```

Open that URL in real Safari, click **Start compressed audio proof**, press Enter until the board appears, then press **P**. Download the report. Record the report's SHA-256, successful preflight, and operator confirmation that the capture was made in that same Safari session. The `AppleWebKit` user-agent token is not an independently measured engine build.

Review the saved, **unaltered private report** offline from the repository root with:
For an iOS artifact, this command requires `python3` (standard-library `plistlib`) and `unzip` to inspect XML or binary app metadata and IPA contents.

```sh
node tools/mobile/review-apple-audio-attestation.mjs <report.json> <operator-attestation.json>
```

Create `operator-attestation.json` separately. It must contain `host` (`macos-safari` or `capacitor-ios`), `operator` (non-empty name/identifier), `confirmed` (`true`), `reportSha256` (lowercase SHA-256 of the exact report bytes), `osVersion` (exact numeric version), `osBuild` (exact OS build), `appVersion`, and `appBuild`. For `macos-safari`, also provide `buildDirectory` (path to the retained exact `packages/runner-mobile/dist` webDir used to serve the capture). For `capacitor-ios`, also provide `model`, `target` (`device` or `simulator`), `artifactPath` (path to the exact retained `.app`, `.xcarchive`, or `.ipa` built/run for this capture), and `bundleIdentifier` (the app's exact bundle identifier). The retained Safari build or iOS native artifact must match the report's bundled player, worklet, and package identities. Example iOS attestation:

```json
{
  "host": "capacitor-ios",
  "operator": "Operator Name",
  "confirmed": true,
  "reportSha256": "<64 lowercase hex characters>",
  "osVersion": "18.4",
  "osBuild": "<exact OS build>",
  "appVersion": "1.2.3",
  "appBuild": "456",
  "model": "iPhone model",
  "target": "device",
  "artifactPath": "/private/evidence/MyApp.ipa",
  "bundleIdentifier": "org.example.myapp"
}
```
For macOS Safari, omit `model`, `target`, `artifactPath`, and `bundleIdentifier`; set `buildDirectory` to the retained exact proof webDir (not a later rebuild). For example:

```json
{
  "host": "macos-safari",
  "operator": "Operator Name",
  "confirmed": true,
  "reportSha256": "<64 lowercase hex characters>",
  "osVersion": "15.4.1",
  "osBuild": "<exact OS build>",
  "appVersion": "26.1",
  "appBuild": "Safari 26.1",
  "buildDirectory": "/private/evidence/runner-mobile-dist"
}
```

Attestation records operator testimony; it is not cryptographic authentication or capture-bound host identity. Preserve the exact original private report bytes unchanged: redaction or any byte change alters its digest and invalidates the attestation. Retain the exact webDir for Safari or exact native artifact for iOS alongside the original report and attestation; do not rebuild or replace it before offline review. If sharing is needed, create separate sanitized copies of the report and attestation, including scrubbing sensitive local paths. Calculate and attest the report digest from the unmodified original, never the sanitized copy.

The offline CLI is run from the repository root and checks the original report against the operator attestation. For macOS Safari it reads the retained bytes identified by `buildDirectory`; for Capacitor iOS it opens `artifactPath` and verifies the native bundle identifier, version/build, expected player/worklet/package bytes, and original-source provenance recovered from the retained player and worklet records inside the app. `buildDirectory` must point to the exact retained webDir from which the capture was served, not a later build. `artifactPath` must identify the retained `.app`, `.xcarchive`, or `.ipa`; `bundleIdentifier` must be the app's actual bundle identifier, not a display name or guessed value. The report hash covers its exact bytes; changing whitespace, redacting fields, or re-serializing JSON requires a new digest and attestation and may remove evidence required for acceptance.


For each required Capacitor iOS version, from `packages/runner-mobile/` generate the native project once, sync the proof build, and open it in Xcode:

```sh
cd packages/runner-mobile
pnpm exec cap add ios
pnpm exec cap sync ios
pnpm exec cap open ios
```

In Xcode, run the app on the actual iPhone/iPad or iOS simulator being measured. Tap **Start compressed audio proof**; use a physical external keyboard to press Enter until the in-game board appears and press **P** to start the player sequence. Save the original report in the app's Documents directory, then use Xcode's **Devices and Simulators → Download Container** to retrieve it from `AppData/Documents/`. Retain the exact report bytes, matching built native app artifact (`.app`, `.xcarchive`, or exported `.ipa`), and operator attestation together as private review inputs. The app artifact must include the exact `player-mobile.original.js`, instrumented `player-mobile.js` and `audio-worklet.js`, `audio-worklet.provenance.json`, and `demo.tpk` from that build. Do not substitute an artifact from another build or a later rebuild: its bundle identity and resource/source-provenance hashes must agree with the attestation and report.

Record the exact iOS version and OS build, app version/build, model, and whether the target was a device or simulator in the attestation. Set `artifactPath` to the retained artifact's local path and `bundleIdentifier` to its actual app bundle identifier. From the repository root, review the exact private report and attestation:

```sh
node tools/mobile/review-apple-audio-attestation.mjs <original-report.json> <operator-attestation.json>
```

The CLI prints the review result or exits nonzero with a rejection. Keep the original report and artifact unchanged for audit/review. If sharing is needed, make a separate sanitized report copy and a separate sanitized attestation copy (including scrubbing the local artifact path); never use either sanitized copy as the attested review input. The page itself observes only the runtime Capacitor platform and raw user-agent string; it does not independently observe exact iOS, app, browser/WebView, or engine version. `webkitVersion` remains `null`; operator attestation is not cryptographic capture binding.
The acceptance target requires the exact package/player/worklet and original-source provenance hashes, all seven authored fixture identities, and a complete row per format with actual 30-tick header/ready lengths, output sample rate, observed `played`/`unsupported`/`failed` status, and exact decoder error if unsupported. A played row needs four complete non-silent loop periods with per-period sample counts and measured PCM errors; unsupported rows need no preparation/play event and complete isolated silence capture; invalid Ogg must report `format.unsupported`, no preparation/playback, and measured silence. At/above macOS 15.4 or iOS/iPadOS 18.4, all seven formats must play; below those floors, Ogg Opus and Vorbis must each be attempted and actually report `format.unsupported` plus silence, while other results are recorded individually, never inferred. This is the acceptance target, not a promise that every diagnostic export is complete: incomplete exports retain only observed events/PCM, are marked `collectionStatus: "incomplete"`, and must not close any unrun or partial row.
The matrix remains open until each required host has complete output and the operator-attested evidence described above is reviewed. No actual Apple run is claimed here.


### Reproducing the web fixture package (preparation only)

The following are the relevant clean-checkout prerequisites verified from the browser CI job and package builder. They prepare assets and a web player; they do **not** provide Apple capture evidence:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm fixtures:fetch
pnpm make-package fixtures/legacy/demo --closing-plan golden/closing/plan.json --game demo --out fixtures/packages/demo.tpk --title Demo
node tools/mobile/sf3-proof-package.mjs --out fixtures/mobile-audio-proof
pnpm browser:build
```

The proof package generator consumes built Core and `fixtures/packages/demo.tpk`; write its output under `fixtures/` so the browser server can serve it. `pnpm browser:build` writes runner bundles to `apps/browser/`; the actual page remains `packages/runner-web/app/index.html` and loads `/apps/browser/player.js` plus other `/apps/browser/` assets. Start `pnpm browser:serve` (loopback HTTP at `127.0.0.1:4173`) and, if a device can reach it, place an HTTPS reverse proxy in front of that listener. The resulting player URL is `/packages/runner-web/app/index.html?game=demo&package=fixtures/mobile-audio-proof/demo.tpk`. The server exposes only its configured repository roots. This can validate page/package delivery, not Apple acceptance.

### Evidence boundaries

- Browser/Electron host-audio tests are not mobile or Apple-host evidence.
- Android AudioWorklet capture proves post-mix samples from the shipped WebView graph; it cannot prove speaker output. Android native capture evidence for SF3 does not prove compressed game audio.
- The API 33 probe-only Opus adapter, SF3 playback, and synthetic validator tests are not compressed-game-audio platform proof.


## Implementation and reproduction

- Focused guard tests: `node --test tools/mobile/test/compressed-audio-proof.test.mjs tools/mobile/test/host-audio-proof-sender.test.mjs tools/mobile/test/native-audio-cue.test.mjs`.
- Package generation: `node tools/mobile/sf3-proof-package.mjs --out artifacts/mobile-sf3-proof`.
- Shipped API 36 device run: `MOBILE_AUDIO_FIXTURE_MANIFEST=artifacts/mobile-sf3-proof/proof.json MOBILE_APK_PARITY=artifacts/mobile-apk-parity/app-debug.apk pnpm mobile:proof` (the CI workflow also provides the native audio-capture APK and API 36 emulator).
- Full plan and frozen acceptance matrix: [#3673 implementation plan](../story-prove-compressed-audio-on-mobile-and-webkit-hosts-plan.md).
