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
