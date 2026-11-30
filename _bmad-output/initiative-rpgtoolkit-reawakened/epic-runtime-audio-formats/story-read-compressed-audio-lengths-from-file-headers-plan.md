---
title: 'Read compressed audio lengths from file headers'
type: 'feature'
ticket: 2
created: '2026-11-29'
status: 'built'
baseline_revision: 'd843204cda1b7b038115ead9ba6d58858cefe7ee'
route: 'full'
route_source: 'pinned'
risk: 'high'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: ['AGENTS.md', 'docs/guardrails.md', 'docs/spec/engine/audio-media.md', 'docs/adr/0044-media-import-contracts-and-tool-licensing.md']
---

<frozen-after-approval reason="user authorized autonomous Epic 32 delivery; ticket criteria and its approved audio profile constrain intent">

## Intent

**Problem:** The core recognizes only WAV and MIDI duration metadata, so games cannot use the compressed audio profile selected in ADR 0044 without making timing device-dependent.

**Approach:** Add deterministic, header-only AudioInfo decoders for Ogg Opus, Ogg Vorbis, MP3 Layer III, and native FLAC, and extend the WAV length decoder to the admitted 24/32-bit PCM and 32-bit IEEE-float layouts.

## Boundaries & Constraints

**Always:** Derive playable frame counts and 60 Hz lengthTicks from file headers using exact integer arithmetic; return FormatError for malformed or unsupported files; use compact authored byte fixtures with independently hand-counted samples and exercise the existing header registry. Keep WAV/MIDI behavior unchanged. Document the accepted framing and malformed-input bounds in the normative spec first.

**Never:** Decode compressed samples, add codec dependencies, change audio playback/mixer/save/package behavior, weaken existing tests, create a generated binary fixture/oracle dependency, consult legacy source, or accept extension alone as proof of a decoder.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Compressed audio headers | Valid mono/stereo Opus, Vorbis, MPEG-1/2/2.5 Layer III and native FLAC streams with independently known sample counts | Format id, header channel count/rate, hand-derived lengthTicks | Typed FormatError for unsupported channels, bad frames/rate, or malformed/truncated structure |
| MP3 gapless metadata | Xing/Info MPEG Layer III frame with and without LAME delay/padding | Subtract both trim fields only when a complete valid LAME record exists | Malformed advertised counts or incomplete trim is FormatError |
| FLAC unknown total | STREAMINFO with zero total samples | `lengthTicks: null`, preserve rate and channel metadata | No error; zero total is the contract's unknown-length case |
| Extended PCM WAV | 24/32-bit PCM, 32-bit IEEE float, including PCM and float extensible subtypes | Length from data bytes / block align and the F4 integer rule | Typed FormatError for unsupported subtype, malformed extension, bad alignment/rate, zero frames |
| Registry dispatch | Valid fixtures, recognized IDs, extension and first-64-byte header rules | Match correct registered built-in decoder; extension cannot select malformed/other format | Malformed identified header remains unsupported, without exception |
| Baseline | Existing authored and fetched WAV/MIDI corpus and committed goldens | Existing lengths, channels, format IDs, MIDI bank metadata, and WAV/MIDI goldens unchanged | Any regression fails the focused audio module/golden check |

</frozen-after-approval>

## Code Map

- `docs/spec/engine/audio-media.md#audio-import-policy`, `#audio-wav-midi-length`, `#audio-format-policy` — normative profile, exact length equations, detection contract. Accepted codec documentation and supported WAV layouts were clarified first; Ogg page boundaries and frame/tag offsets follow public format standards (RFC 3533, RFC 7845, RFC 9639, Vorbis I, MPEG Layer III).
- `packages/core/src/formats/audio/wav.ts` — existing RIFF chunk parser and exact `wavLengthTicks`; extend only the WAV subtype/sample-width branches.
- `packages/core/src/formats/audio/model.ts`, `packages/core/src/formats/audio/index.ts`, `packages/core/src/formats/audio/plugin.ts` — shared ids/error helpers and built-in registration/exports; add four decoder registrations without disturbing WAV/MIDI order.
- `packages/core/src/audio/info.ts` — existing 64-byte header candidate dispatch; verify no extra dispatch surface or extension fallback is needed.
- `packages/core/test/format-audio.test.ts` — hand-authored RIFF/SMF test writers, registration/dispatch and existing baseline assertions; add compact independent Ogg, MP3, FLAC and extended-WAV writers and malformed-input coverage here.
- `packages/core/test/fixtures/audio` / `tools/fixtures/audio` — prior fixtures and independent oracle boundary; do not replace or modify the MIDI/WAV corpus.

## Tasks & Acceptance

**Execution:**
- [ ] `docs/spec/engine/audio-media.md` -- define header validation, sample-count, size, extension-subtype, and overflow rules before implementation -- normative spec owns G7.
- [ ] `packages/core/src/formats/audio/ogg.ts`, `opus.ts`, `vorbis.ts`, `mp3.ts`, `flac.ts` -- parse bounded container/header structures, derive ticks through shared integer math, reject malformed data using `audioError`, never retain decoded samples -- implements approved profile.
- [ ] `packages/core/src/formats/audio/wav.ts` -- add PCM 24/32, float32, and validated extensible PCM/float length layouts, keeping existing 8/16 PCM and ADPCM unchanged -- implements F4.
- [ ] `packages/core/src/formats/audio/model.ts`, `index.ts`, `plugin.ts` -- reserve ids, export and register codecs after built-in WAV/MIDI decoders -- integrates with the existing extension/header dispatch.
- [ ] `packages/core/test/format-audio.test.ts` -- add independent exact frame/trim calculations, positive/negative decoder and dispatch cases; rerun all tests in this module -- proves behavior and baseline invariance.

**Acceptance Criteria:**
- Given authored valid samples for each compressed format and each added WAV layout, when the registered decoders parse them, then the resulting AudioInfo lengths equal independently hand-counted frame counts rounded by F4.
- Given a complete MP3 Xing/Info count and LAME delay/padding, when parsed, then both are removed; without the LAME marker, the frame count is untrimmed.
- Given malformed/truncated headers, unsupported codec/channel layouts, zero rate, rate above 192000 Hz, frames less than or equal to zero (except unknown-total FLAC), or integer overflow, when decoded, then the decoder returns a typed FormatError and never throws.
- Given FLAC STREAMINFO total samples zero, when decoded, then AudioInfo lengthTicks is null.
- Given an extension/header mismatch or header beyond the 64-byte dispatch window, when registry lookup runs, then only the qualifying magic-header decoder is considered.
- Given the existing WAV/MIDI authored corpus and goldens, when the focused regression tests and golden comparison run, then prior AudioInfo fields, bank data and output are unchanged.

## Implementation Notes

- **Owner-directed scope ruling (6.3/R-70, 2026-11-30):** Vorbis setup is traversed with bounded reads only to retain mode block-size flags needed for sample-span calculations. This duration reader does not validate Vorbis comment content or deeper codebook/floor/residue/mapping semantics, and it does not decode packets. Structure needed for safe traversal or mode selection remains validated. This ruling does not relax the separate OpusTags length-field checks required by the Opus profile (#3717). Deeper Vorbis validation is separate follow-up #3718.
- **Rejected alternative:** full Vorbis comment and setup-semantic validation in this ticket. It would make a duration-only reader a codec validator without affecting its sample-span result.
- **FLAC profile note:** RFC 9639 Appendix C.8 permits frame properties to change; this reader uses STREAMINFO's single rate, requires an explicit first-frame rate to match it, and does not scan later frame headers. Variable-property streams are therefore outside this profile. A known STREAMINFO total sample count must also be at least the first frame's block size.

## Review Triage Log

| Finding | Triage |
| --- | --- |
| Ogg identification packet could cause avoidable allocation. | The previous path already rejected packets longer than the fixed 23/30-byte identification header, so arbitrary packet-sized growth was not possible; it still retained a dynamic number array and copied it. The reader now uses one fixed 30-byte prefix buffer and a separate packet-length counter. The overlong-identification regression remains in `format-audio.test.ts`. |
| VBRI TOC extends past the first MPEG frame. | Confirmed and fixed: a recognized table with an invalid width or extent now returns `FormatError`; regressions cover both cases. Tracked by existing #3693. |
| FLAC EOF immediately after CRC-8 accepted with zero complete frames. | Confirmed on the reported older SHA; current code rejects an empty first-frame payload, and the focused metadata test covers the CRC-valid header with no frame body. |
| FLAC metadata block type 127. | Confirmed and fixed in PR #3691: the parser rejects type 127 before skipping metadata; `format-audio.test.ts` builds a valid STREAMINFO followed by a zero-length type-127 block and asserts a typed error. Tracked by #3723. |
| FLAC STREAMINFO bits per sample outside 4–32. | Confirmed and fixed in PR #3691: the parser validates 4–32 without decoding samples; tests reject 1–3 and accept boundary depths 4/32 inherited by frame sample-size code 0. Tracked by #3724. |
| OpusTags byte-by-byte payload scan. | Confirmed and fixed in PR #3691: vendor/comment payloads are skipped by their declared spans while bounded length fields remain parsed; existing malformed-tag checks and a large valid-comment duration regression cover behavior. Tracked by #3726. |
| Opus duration lookup-array allocation per packet. | Confirmed and fixed in PR #3691: immutable SILK/CELT sample-duration tables are shared at module scope; existing packet/granule tests retain their results. Tracked by #3727. |
| MP3 frame-record allocation per MPEG frame. | Confirmed and fixed in PR #3691: one scratch header is reused and the first header is snapshotted once; existing MPEG-1/2/2.5, Xing/LAME, and VBRI tests retain behavior. Tracked by #3728. |
| Vorbis setup/comment validation exceeds duration needs. | Accepted the owner-directed R-70 scope: bounded structural traversal only to reach mode block-size flags; deeper setup semantics requested by #3708/#3713 remain open and are tracked by follow-up #3718. This does not relax the distinct OpusTags length checks required by the Opus profile (#3717). PR #3691 does not claim to fix #3708/#3713. |
| Vorbis setup packet padding after the framing bit. | Confirmed: Vorbis I §§1.1.3, 2.1.8 and 4.2.4 permit padded packets and complete setup decoding at the framing bit. The duration reader must retain the framing-bit check and ignore any remaining packet tail; tracked by #3722. |
| Mixed-mode Vorbis coverage, FLAC total-vs-maximum isolation, and compressed diagnostic sections. | Confirmed by independent review at `18ddb57`; fixed with an intermediate short-mode granule assertion, a FLAC total-sample error assertion under a valid block-size maximum, and compressed-section errors for direct MP3/FLAC decoders. Focused verification and re-review of the corrected head remain required. |
| Audio-media item 4 sentence fragment. | Already corrected before this implementation; current spec text includes “A reply with no bytes is silence plus the diagnostic `asset.missing`”. |
| Plan ticket metadata shape. | `tickets.py find` confirms `ticket: 2` is the plan ID for `32.2`; `type: feature` and `status: built` match the repository conventions. |
| Browser editor `NotReadableError` and battle-data browser flake. | Existing #3349 and #3719 respectively track these unrelated CI findings; no unrelated base defect was changed here. |

