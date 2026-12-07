---
id: 105
type: bug
title: "mobile proof: Android WebView page target closes during the Wasm-provenance reload"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4809"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4809"
refined: true
hitl: false
risk: low
severity: P2
---

# mobile proof: Android WebView page target closes during the Wasm-provenance reload

## Description

CI run 47677878412 (`mobile` job 146173123655, #4750 head `fa0a110509`) failed in `installMobileWasmProvenance` when the Android WebView page/CDP target closed during the proof's deliberate `page.reload()`: `page.reload: Target page, context or browser has been closed`, with `response.body failed` just after the navigation commit. The failure happened before native SF3 capture, so the job reported `sf3CausalCapture: null`.

## Evidence

- The uploaded `mobile-android-api36-proof` artifact carries `failure-evidence.json`: lifecycle events `page-close`, `context-close`; no `page-crash`; app pid 2669 survived and the WebView sandboxed renderer 2746 was active.
- The same proof passed green on the previous head (run 47672915400) with the same cold-boot/`adb: device offline` attach retries and the same reload, so this is not an assertion difference.
- Android system logcat around the failure shows a heavily loaded cold boot (99% CPU, `kswapd`, an unrelated cellbroadcast ANR) but no app-level crash/ANR for `com.tkreawakened.player`, and the target was already closed before failure evidence was captured.
- The existing failure evidence did not classify the closure or record `pidof` separately from the lifecycle snapshot.

## Acceptance

- Failure evidence records the target/process sample taken in the reload catch **before any teardown**, using the existing `classifyProcess` semantics (running/absent/unknown) with the raw `pidof` result and its sample label; failures outside that catch record `webViewTargetClosure: unavailable` rather than inferring closure from Playwright cleanup.
- Diagnostics never replace or swallow the original failure: the proof still fails with the same error, and the artifact is uploaded as it is today (`if: always()`).
- Unit tests simulate still-open then intentional cleanup (pre-cleanup snapshot is not a closure), a replaced page retiring the old observer, a controlled close, a renderer crash, and absent/unknown pidof results; no emulator retry or recovery is added without first identifying the crash cause.

## Cause identified (second occurrence, CI run 47693422738, mobile job 146222047822, head 62c9e7203)

The diagnostics above captured the second occurrence (`failure-evidence.json`, artifact `mobile-android-api36-proof`):

- Pre-teardown sample: `page-close` and `context-close`, `pageCrashed: false`, `pageIsClosed: true`; the page was already reloading (`navigated to https://localhost/`, `response.body failed`).
- `adb shell pidof` in the same catch answered `adb: device offline` (exit 1), so `appProcessState: unknown`: the host adb transport had dropped. The first occurrence also showed repeated `adb: device offline` during the same boot.
- The device itself was fine: logcat shows the app (pid 2474) still serving `Capacitor: Handling local request` after the page closed, its WebView renderer (pid 2650) still logging audio output, a new `adbd host-18` session right after, and `dumpsys` later reports the same app as the top resumed activity. No crash, ANR or kill for `com.tkreawakened.player`.

So the Playwright target closed because the host-side adb/DevTools transport dropped, not because the WebView or app died. (The same mechanism for the first occurrence is consistent with its evidence but was not directly sampled.)

## Recovery (this change)

`installMobileWasmProvenance` now runs through `runWithClosedTargetRecovery` (`tools/mobile/proof-recovery.mjs`): exactly one recovery, and only when the target closed without a page crash **and** the app process after `adb wait-for-device` (30 s bound, plus a 15 s `pidof` poll) is the same pid recorded by the last successful attach. It then reattaches through the existing bounded `launchAndConnect` and redoes the setup, which reloads the page anyway. A crash, an open-target failure, a different/absent process, adb not returning, a failed reattach, or a second failure rethrows the original error. Both attempts and the decision are recorded in `readings.json`/`failure-evidence.json` as `provenanceTargetRecovery`, so a recovered pass is visible.

Verification: unit tests with scripted adb/process results cover each accept/refuse branch (mutation-checked). The real adb-drop path still needs an Android emulator run; none was available when this was written.
