---
title: 'Play compressed audio through the host decoder'
type: 'feature'
ticket: '3'
created: '2026-11-30'
status: 'in-progress'
baseline_revision: '4ab589d53b275aaff2dcc952200e1f585ccfc60f'
route: 'full'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['docs/guardrails.md', 'docs/spec/engine/audio-media.md', 'docs/spec/engine/runners.md', 'docs/adr/0044-media-import-contracts-and-tool-licensing.md', 'docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Epic 32.2 (#3671) now supplies deterministic compressed-format lengths, but the live browser and Electron players still cannot realize those assets as audio.

**Approach:** Decode original supported bytes with the host's `decodeAudioData` at the mixer's rate, apply header-derived duration and leading-trim rules, then render with the existing prepared PCM voice. Keep cue timing and headless behavior deterministic, and leave legacy WAV/MIDI playback intact.

## Boundaries & Constraints

**Always:** Follow G1–G7 and the accepted ADR 0044 playback profile; preserve bytes, header-derived `lengthTicks`, cue state/hash, loop boundaries, and `format.unsupported` for undecodable data. Use only host decoding for compressed game audio.

**Never:** Add a bundled codec or change AudioInfo, the audio protocol, mixer, saves, package format, or SoundFont policy. Do not require the browser CSP to forbid all WebAssembly: accepted ADR 0047 supersedes #3672's older sentence “no WebAssembly runs under the browser CSP.” The browser may run bundled G6-cleared WebAssembly for SF3; ADR 0044 still requires the host decoder for game audio. Keep this distinction explicit in tests and PR text.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Supported compressed | Opus, Vorbis, MP3 or FLAC bytes; live browser/Electron context | Decode at output rate; trim only header-recorded leading delay; fit to header `lengthTicks`; ready length equals core metadata; loop wraps there | No codec-specific bundled decoder |
| Extended WAV | 24/32-bit PCM or 32-bit float WAV | Use host decoder and existing prepared PCM renderer; reported length follows AudioInfo | Invalid/unsupported bytes report `format.unsupported` |
| Host cannot decode | Valid media unsupported by platform | No samples; deterministic cue state remains unchanged | Emit `format.unsupported` |
| Existing formats | Legacy PCM/ADPCM WAV or MIDI | Existing source and bank path retain output and timing | Existing errors unchanged |
| Headless | Same package/cues without a host audio device | Length-only silent sources; same cue stream and hash | No host decoder required |

</frozen-after-approval>

## Code Map

- `packages/core/src/formats/audio/` -- #3671's header-only format detection and AudioInfo; source of the authoritative `lengthTicks`, channels and rate.
- `packages/synth/src/source.ts`, `pcm.ts` -- synchronous `AudioSource` seam, `PreparedPcm`, `openPrepared`, and frame/tick behavior; preserve these contracts.
- `packages/runner-web/src/audio-sink.ts` -- live worklet/ScriptProcessor transport and ready/error handling. PR #3710 also edits this file; isolate additions and rebase/resolve against its exact head.
- `packages/runner-web/src/audio-worklet.ts` -- worklet-owned `PcmSink`; a prepared host decode must reach this renderer without adding a codec there.
- `packages/runner-web/src/live-session.ts` -- shared browser/Electron session and AudioContext; the live graph is connected here.
- `packages/runner-web/test/audio-sink.test.ts`, audio format fixtures, browser-player tests and desktop probe -- focused source/error/timing plus shipped-host evidence.
- `docs/adr/0044-media-import-contracts-and-tool-licensing.md` §1 and `docs/spec/engine/audio-media.md#audio-import-policy` -- normative host-decode, trim, fit, loop, unsupported and headless rules. `docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md` and `docs/spec/engine/runners.md#csp-and-banks` supersede only the ticket's blanket no-Wasm assertion.

## Tasks & Acceptance

**Execution:**
- [ ] Add a host decode/preparation path for supported compressed and extended WAV files. Route decoded samples through prepared PCM and the shared live renderer; make completion/error ordering safe for stop/replacement and preserve length from AudioInfo.
- [ ] Add focused tests for format selection, header length, trim, pad/truncate, loop wrap, decode rejection, and unchanged WAV/MIDI behavior; add a headless cue/hash assertion.
- [ ] Add packaged browser and Electron acceptance for all six codec/WAV classes, ready lengths, onset and loop boundary. Do not assert globally that no Wasm instantiates; link ADR 0047 and prove the game-audio path is `decodeAudioData`.
- [ ] Record any PR #3710 file overlap and resolve only after inspecting its exact current head; do not overwrite its CSP/SF3 changes.

**Acceptance Criteria:**
- Given a make-package browser or Electron player and supported Opus/Vorbis/MP3/FLAC/24-bit PCM/32-bit PCM/float WAV bytes, when the live player loads and loops each, then `ready.lengthTicks` equals the header AudioInfo and output begins at the authored onset and wraps at that length.
- Given an unsupported host decode, when the asset loads, then the runner emits `format.unsupported` and plays silence without changing cue state/hash.
- Given the same game run headlessly, when the cue sequence advances, then its cue stream/hash are unchanged and no host decode is required.
- Given legacy WAV/MIDI inputs, when rendered through the original source path, then their output and reported lengths remain unchanged.
- Given the browser CSP and ADR 0047, when all packaged host tests run, then compressed game audio is decoded by the host API while any permitted WebAssembly is restricted to bundled, G6-cleared dependencies; no text-eval or external module loading is enabled.

## Implementation Notes


## Plan Change Log


## Review Triage Log


## Design Notes

The worklet is the renderer, but `decodeAudioData` belongs to the host `AudioContext`; transfer its already-decoded PCM to the worklet and keep the main-thread mirror ready/error flow authoritative. Use the header-derived tick duration for both the prepared voice's sample extent and its ready result. Never infer missing duration from a codec decoder's duration alone.

## Verification

**Commands:**
- Focused synth/runner tests for touched source and caller behavior -- expected: passing.
- `pnpm make-package` plus `pnpm test:browser`/targeted Playwright and `pnpm desktop:build`/targeted Electron probe -- expected: real live-player ready, onset, loop, and failure evidence.
