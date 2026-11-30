---
title: "Validate deeper Vorbis metadata separately from duration parsing"
type: "story"
ticket: 6
created: "2026-11-30"
status: "in-progress"
baseline_revision: "4ab589d53b275aaff2dcc952200e1f585ccfc60f"
route: "full"
route_source: "auto"
risk: "medium"
review: ""
review_source: ""
lenses_ran: []
review_loop_iteration: 0
context: ["docs/guardrails.md", "docs/spec/engine/audio-media.md"]
---

<frozen-after-approval reason="user authorized implementation of Epic 32.6 #3718">

## Intent

**Problem:** #3671 intentionally reads only enough Vorbis setup data to derive duration, leaving malformed comments and semantically invalid codec setup unvalidated. This follow-up needs to reject metadata that a decoder cannot use without changing duration behavior.

**Approach:** Specify the bounded validation contract from Vorbis I, then extend the existing streaming Ogg packet walker to check comments and setup semantics, with independent valid streams and malformed cases.

## Boundaries & Constraints

**Always:** Keep `AudioInfo` sample/tick lengths, Ogg framing and packet-span rules unchanged. Return typed `FormatError` on malformed comments or unusable setup. Bound extra storage independently of untrusted lengths/counts; consume setup and comments in place. Test real independently encoded mono/stereo streams and representative semantic-reference failures.

**Never:** Decode audio samples/subframes, add codec dependencies, retain comment/setup payloads by declared length, alter the separate #3671 duration contract, or change playback/mixer behavior.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Valid Vorbis | Independently encoded mono/stereo streams with short/long modes and comments | Same frame/tick lengths as before | None |
| Bad comments | Truncated length/count/string, invalid UTF-8 or malformed `FIELD=value` | Typed `FormatError` | Never throw or allocate by declared size |
| Bad setup | Invalid codebook/floor/residue/mapping/mode fields or cross-reference | Typed `FormatError` | Never decode audio |

</frozen-after-approval>

## Code Map

- `docs/spec/engine/audio-media.md#audio-format-policy` and `#r-70-vorbis-duration-profile` -- existing Vorbis I scope boundary; add the validation contract first, in its own docs commit.
- `packages/core/src/formats/audio/ogg.ts` -- dispatches ordered Vorbis header packets and currently calls the duration-only setup walker; preserve granule and sample-span logic.
- `packages/core/src/formats/audio/vorbis-setup.ts` -- bounded LSB-first setup traversal; extend validation for field domains and references while preserving mode block-size output.
- `packages/core/test/format-audio.test.ts` -- current synthetic setup writer and duration assertions; add malformed-semantic mutations and independent-stream length regression coverage.
- `packages/core/src/formats/audio/model.ts` -- shared typed `audioError` helper and compressed diagnostic section.

## Tasks & Acceptance

**Execution:**
- [ ] `docs/spec/engine/audio-media.md` -- define comment encodings, setup semantic/ref checks, padding, and resource bounds from Vorbis I -- establish G7 contract before code.
- [ ] `packages/core/src/formats/audio/vorbis-setup.ts` and `ogg.ts` -- validate comment data and setup values/references in the existing streaming pass -- reject undecodable metadata while preserving duration.
- [ ] `packages/core/test/format-audio.test.ts` and compact independent fixture(s) -- cover standards-generated valid mono/stereo short/long streams, malformed comments, codebooks, floors, residues, mappings and modes, plus unchanged lengths -- prove behavior without codec runtime dependencies.

**Acceptance Criteria:**
- Given independently encoded mono/stereo Vorbis streams with short and long modes, when parsed, then existing frame and tick lengths are unchanged.
- Given malformed comment fields or semantically invalid setup values/references, when parsed, then the result is a typed `FormatError`, never an exception.
- Given large declared fields or counts, when validated, then no packet-sized copy or allocation proportional to those declarations occurs.
- Given valid existing #3671 duration fixtures and tests, when the focused audio tests run, then all retain their prior results.

## Implementation Notes

## Plan Change Log

## Review Triage Log

## Design Notes

The duration reader needs only mode flags, but a valid decoder also needs a coherent graph of codebooks, floors, residues, mappings and modes. Keep this validation pass in the same bit cursor and store only bounded metadata needed for later references; never synthesize coefficient vectors or audio samples.

## Verification

**Commands:**
- `node --test packages/core/test/format-audio.test.ts` -- focused Ogg/Vorbis parser and WAV/MIDI regression tests pass.
- `pnpm exec tsc -p packages/core/tsconfig.test.json` -- production and test types pass.
