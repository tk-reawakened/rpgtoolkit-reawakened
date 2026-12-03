---
title: 'Desktop SF3 production-game proof'
type: 'feature'
ticket: '5'
created: '2026-12-03'
status: 'in-progress'
baseline_revision: '6c1b232a7186bf5c89503b613a5faae32b6370ee'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: [docs/guardrails.md, docs/spec/engine/runners.md, docs/spec/engine/audio-media.md, docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md]
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Epic 32's existing Electron `app://` SF3 probe synthesizes a bank through a probe-created graph instead of loading SF3 through a shipped desktop game's production path. It therefore does not prove the desktop player can play an SF3 game.

**Approach:** Add a focused test that builds two temporary game packages from an existing game: one with the compressed SF3 fixture stored under `.sf2`, and one with the real uncompressed bundled SF2. Launch each through the existing Electron player probe, observe cues and the player-created AudioWorklet graph, and require non-silent output. Preserve the existing policy and keep platform/device claims limited to observed evidence.

**Always:** Use the production desktop player's game-package loading, core cue path, PcmSink, and shipped worklet; exercise the real bundled decoder with a package-embedded SF3 bank. Pair it with SF2 as a regression control. Verify the unchanged app CSP and bundled-decoder build gate. Use temporary artifacts only.

**Never:** Relax CSP, add `'unsafe-eval'`, change VS Code CSP or #3706 files, alter goldens, claim physical-speaker or mobile/iOS evidence, commit generated games, or synthesize `setBank` messages directly into a test-created audio graph.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| SF3 production path | Package containing compressed SF3 bytes at `media/game.sf2`, selected as the game's default bank, plus a MIDI asset that requests it | The real desktop player reports the package's `soundfont.set` and MIDI play cue; its production worklet graph renders non-silent output; the shipped bundled decoder is the only permitted Wasm source | Fail with package, cue, graph, and audio evidence; do not treat a booted/ticking game as playback |
| Paired SF2 control | Same package/game MIDI path with the bundled uncompressed TK-16 bank | Production graph renders non-silent output and the paired cue names the selected bank | Fail if SF2 playback regresses or uses a different game path |
| Security negative control | Same desktop page with intended CSP | `'unsafe-eval'` remains absent, `new Function` is blocked, and the worklet comes from the app's own origin | Fail closed on policy drift or fallback graph |

</frozen-after-approval>

## Code Map

- `tools/desktop/probe-input.mjs` already launches the built Electron player with a real `.tpk`, connects via CDP, and owns bounded cleanup. Reuse this launch path; add only a focused production-audio mode.
- `tools/desktop/probe-csp.mjs` currently imports the SF3 test bank and posts a synthetic `setBank` message to a test-created graph; it is evidence of the gap, not the target implementation.
- `packages/runner-desktop/app/player-live.ts` builds the actual live session from `openPackage`; its cue observer is an existing test seam.
- `packages/runner-web/src/live-session.ts` creates the production `PcmSink` and graph; `audio-sink.ts` connects `tkr-pcm-processor` to `AudioContext.destination`.
- `tools/desktop/build.mjs` and ADR 0047 already gate the shipped player/worklet bundle to the reviewed bundled decoder and require no CSP broadening.
- `packages/synth/test/fixtures/test-minimal.sf3`, the default MIDI fixture, and `media/soundfonts/TK-16.sf2` provide the compressed bank, same MIDI stimulus, and paired uncompressed control. `tools/desktop` CI already builds and runs the player on macOS, Windows, and Linux/Xvfb.

## Tasks & Acceptance

**Execution:**
- [x] Add temporary packaged-game generation for paired SF3-under-`.sf2` and SF2 fixtures, deriving the default bank and MIDI start from the real game package format.
- [x] Add a CDP-driven production-audio mode that reloads the real player with passive graph observation, checks the actual game cues and non-silent production output, and rejects CSP/security drift.
- [x] Wire the focused proof into the desktop CI matrix without changing the VS Code lane or any golden.

**Acceptance Criteria:**
- Given the generated SF3 game package, when the shipped Electron player opens and runs it, then the recorded selected bank and MIDI cues come from that game and non-silent output comes from the production AudioWorklet graph.
- Given the paired SF2 game package, when the same player path runs, then the production graph also renders non-silent output with the selected uncompressed bank.
- Given either run, when the desktop CSP and worklet are inspected, then only the existing app origin and `'wasm-unsafe-eval'` policy apply, JavaScript eval stays blocked, and decoder provenance is limited to the bundled build output.
- Given the desktop CI matrix, when it runs the proof, then each configured desktop OS records a passing SF3/SF2 pair; no mobile, VS Code, or physical-speaker result is inferred.

## Implementation Notes
The runner temporarily instruments the built same-origin worklet to report exact received bank/MIDI bytes, selected-voice mute acknowledgement, and runtime decoder bytes from the page and worklet realms; it restores the original worklet in `finally`. The same-origin `new Function` probe exists only in ignored desktop build output and is removed with the temporary packages. No CSP or VS Code policy was changed.


## Verification

**Commands:**
- `pnpm desktop:audio-probe:test` -- PASS (19 tests).
- `pnpm desktop:build` -- PASS; desktop player/worklet output passed the bundled-decoder assertion.
- `pnpm desktop:sf3` -- PASS locally on macOS; the SF3 and SF2 packages used identical MIDI bytes, received and accepted their exact distinct bank bytes in the production worklet, produced distinct non-silent PCM fingerprints, and produced page/worklet runtime decoder bytes matching the approved digest. The selected voice's acknowledged mute at volume 0 reduced measured PCM in both runs. Existing app CSP, blocked inline/eval controls, and app-origin worklet were observed. Digital output is not physical-speaker evidence.
- `pnpm exec eslint tools/desktop/probe-input.mjs tools/desktop/sf3-production.mjs tools/desktop/sf3-game-package.mjs tools/desktop/sf3-game-package.test.mjs tools/desktop/sf3.mjs tools/desktop/worklet-proof-observer.mjs tools/desktop/sf3-proof-contract.mjs tools/desktop/sf3-proof-contract.test.mjs` -- PASS.
- Desktop matrix CI -- pending PR.
