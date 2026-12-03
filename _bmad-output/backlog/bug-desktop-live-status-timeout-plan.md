---
title: "Desktop player probe can time out before initial live status"
ticket: 74
status: in-progress
baseline_revision: "49d95682d5c9e1f82be98f88a0a7b9c4fd5b29f6"
route: full
context: [AGENTS.md, docs/guardrails.md, _bmad-output/backlog/bug-desktop-live-status-timeout.md, packages/runner-desktop/app/player-live.ts, packages/runner-desktop/src/main.ts, tools/desktop/probe-input.mjs, tools/desktop/sf3-production.mjs, package.json]
---

## Goal

Make a missing initial `window.__live` status diagnosable in the packaged desktop probe without treating it as an audio result. Add opt-in, test-only stage tracing to the real player startup path and attach a bounded page/target snapshot to the existing timeout. Do not alter normal player behavior or infer the cause of the recorded run without stage evidence.

## Code Map

- `packages/runner-desktop/src/main.ts` builds the page URL and can enable tracing only for the probe's explicit test flag.
- `packages/runner-desktop/app/player-live.ts` owns the real sequence: launch info, package open/decode, bundled assets, WebGL, session creation, first advance, status publication.
- `tools/desktop/probe-input.mjs` launches the packaged app and currently reports only `the live page published no status` after 80 bounded polls.
- Add a small `tools/desktop/startup-diagnostics.mjs` helper and focused Node tests for the failure snapshot and error formatting.

## Design Notes

Pass a private startup-trace query flag only from the desktop probe. When present, the player records a short ordered list of startup stage names and elapsed offsets; with the flag absent it publishes no trace and performs no trace work. Cover each awaited startup boundary and the first successful live-status publication, and record startup/runtime errors separately. On readiness timeout, evaluate only page URL/readiness/title, live-status text/value, bridge method availability, and the trace; include target ID/type/URL and existing Electron log. Keep the original timeout failure, do not capture or claim audio evidence, and do not add retries or sleeps beyond the existing bounded poll.

## Tasks and Acceptance

1. Add opt-in stage trace to the actual desktop startup path, with no normal-run behavior change.
2. Make the probe include exact page and stage evidence when status remains absent; a null status must still fail before audio capture.
3. Test the formatter and timeout branch with deterministic stubs, including current stage, prior stages, renderer error, wrong-page snapshot, and the absence of any audio-success field.
4. Run the focused desktop tests, then one instrumented packaged Electron SF3 proof. If the prior failure does not recur, report that its original root remains unknown; keep the trace useful for the next occurrence.
