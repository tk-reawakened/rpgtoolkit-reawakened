# #3673 — Mobile compressed-audio evidence

**Status:** Android API 36 proof passed in exact-head CI run [46788469918](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46788469918) on commit `2eb417fe0e00fce15a83a102032da35ecb0b1032`; the retained `mobile-android-api36-proof` artifact contains its exact package/APK and host identity. Capacitor iOS, current and older Safari/WebKit rows remain unproven and are blocked on missing Apple capture tooling as well as host access. No Apple result is inferred from Android. This document does not amend [ADR 0044](../../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md) or infer support from OS-version claims.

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
| Capacitor iOS, iOS/iPadOS 18.4+ | Same seven-format length/loop/unsupported matrix in the actual Capacitor app | Unproven; repository has no iOS run/capture/report path |
| Safari on macOS 15.4+ | Same seven-format length/loop/unsupported matrix in actual Safari | Unproven; repository has no Safari capture/report path |
| Safari on iOS/iPadOS 18.4+ | Supplemental only; if measured, report separately from Capacitor and macOS Safari | Unproven; optional, not a #3673 closure requirement |
| Capacitor iOS below 18.4 | Observe Opus and Vorbis rejection separately; record remaining formats independently | Unproven; no iOS run/capture/report path |
| Safari on macOS below 15.4 | Observe Opus and Vorbis rejection separately; record remaining formats independently | Unproven; no Safari capture/report path |
| Safari on iOS/iPadOS below 18.4 | Supplemental only; if measured, report separately from Capacitor iOS | Unproven; optional, not a #3673 closure requirement |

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

### Repository prerequisite before Apple operator runs

There is no current Apple collection method to hand to a device operator. `tools/mobile/proof.mjs` is an Android/ADB flow; its report and proof instrumentation are Android-specific. The `tools/browser/tests/live-player.spec.ts` AudioWorklet observer runs under Playwright and does not create an untouched report from Safari or a Capacitor iOS app. A manual Safari visit can show that a sound appears to play, but cannot satisfy this ticket's measured ready lengths, four-period PCM loop capture, source identity and unsupported/silence evidence. iOS Safari also cannot stand in for Capacitor iOS. Therefore Apple evidence is blocked on repository tooling, not merely on access to devices.

The required repository work is a supported Apple proof collector for macOS Safari and Capacitor iOS; it must capture host/app/OS versions, build and package hashes, per-format header and ready lengths, output rate, four measured loop periods, non-silence, explicit unsupported diagnostics plus silence, and emit a retained machine-readable report. Standalone iOS Safari capture is supplemental, not a closure requirement without an owner ruling. The collector must not change decoder policy, use page-state injection to manufacture results, or claim acoustic output without a separate physical-output measurement. Until the required collector and its host-specific execution paths exist, keep required Apple rows unproven and do not hand the earlier manual checklist to an operator as sufficient evidence.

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
