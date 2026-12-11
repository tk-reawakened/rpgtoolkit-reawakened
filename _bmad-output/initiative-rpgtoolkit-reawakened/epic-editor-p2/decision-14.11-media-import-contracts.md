---
type: decision
ticket: 14.11
tracker_id: "#1752"
epic: epic-editor-p2
status: proposed
created: '2026-12-11'
owner_decision: pending
---

# Decision 14.11 — media import contracts and tool licensing

**Status: proposed for the owner's ruling. Nothing here is approved or implemented.** This packet is an index and a decision summary for [ADR 0044](../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md), which remains the authoritative Proposed decision record. It adds no dependency, selects no converter, changes no contract text and promotes no dependent story. Compressed audio is already decided; the open questions are video, source retention, provenance, tool route, host scope and spec status.

## The decision, in one sentence

> Do you ratify ADR 0044's remaining recommendations — WebM/VP9 + Opus video, originals kept in an out-of-package recovery copy, an out-of-package provenance report, conversion deferred until an exact tool route is reviewed, the browser and Electron go-live hosts, and V1 kept pending verified video playback — or do you amend the video profile, adopt an author-installed converter, take browser conversion out of v1, or change the host scope?

## What is already decided — do not re-open

The owner decided Question 1 on 2026-11-29 (**Option D**): shipped games play **Ogg Opus, Ogg Vorbis, MP3 and FLAC natively from the author's original bytes** through the host decoder, with `lengthTicks` read from file headers in `core`; WAV and MIDI are unchanged; identical decoded samples across hosts are **not** a requirement ([ADR 0044:27-55](../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md), [audio-media.md:954](../../../docs/spec/engine/audio-media.md)). The matching spec text is an owner ruling, not a proposal ([audio-media.md:954-1010](../../../docs/spec/engine/audio-media.md), [audio-format-policy at :893](../../../docs/spec/engine/audio-media.md)). The runtime already has the decoder ids (`packages/core/src/formats/audio/model.ts:17-21`), the host-decode source (`packages/runner-web/src/host-audio.ts:221`) and the WAV/MIDI in-house parsers (`packages/synth/src/pcm.ts:48`). **14.12 / #1753 is therefore not gated by this decision.**

The "when and what must match" rule that makes Option D legitimate is already binding: game timing and `lengthTicks` must match, decoded samples may differ ([AGENTS.md:31](../../../AGENTS.md)).

## Compressed audio — option table (context, not an open question)

| | Option | What ships | Licence / G6 | Determinism | Verdict |
|---|---|---|---|---|---|
| A | Transcode every compressed input to WAV at import (the original F2) | A converter; WAV output replaces the source under the same name | Any FFmpeg-based route is covered by the tool tables below; shipping LGPL/GPL is blocked | Samples are the converter's, so identical only if tool, version and flags are pinned; lengths exact | Rejected by the owner |
| **B** | **Host-decoded playback of the original bytes (decided)** | No new dependency; the host's `decodeAudioData` | G6 not engaged by the decoder; no codec library ships | Timing exact from headers; decoded samples may differ per host | **Decided 2026-11-29** |
| C | Bundle a permissive in-house decoder for each format | A decoder per codec (e.g. an Apache-2.0/BSD decoder; `stb-vorbis` 0.0.6 is already shipped for SF3) | Direct dependencies need Blue Oak Bronze-or-better; notices required; ADR 0047 deliberately did **not** approve WASM codecs for game audio ([0047:31](../../../docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md)) | Samples can be made host-identical, at the cost of binary size and per-codec maintenance | Not chosen; remains a future option |
| D | WAV only; no compressed playback | Nothing new | No issue | Exact | Rejected: fails the beginner with MP3/Ogg assets |

Licence note for C: `stb-vorbis` is Apache-2.0 and is a **transitive** dependency of `spessasynth_core` ([THIRD_PARTY_NOTICES:80-83](../../../THIRD_PARTY_NOTICES)); promoting a decoder to a direct dependency moves it under the Bronze-or-better test ([guardrails.md:108-109](../../../docs/guardrails.md), [ADR 0034:21-25](../../../docs/adr/0034-tiered-dependency-licence-policy.md)).

## Video — the open option table

V1 currently proposes transcoding `.avi`, `.mpg` and `.mov` on import to **WebM with VP9 video and Opus audio**, keeping the original logical name ([audio-media.md:2311-2333](../../../docs/spec/engine/audio-media.md)). The profile is still marked "pending owner review", and browser VP9/Opus support was "unverified" when V1 was written.

| | Option | Target profile | Decode evidence and host capability | Licence / patent | Consequences |
|---|---|---|---|---|---|
| **A** | **Convert on import to the open portable profile (V1 as written)** | WebM container, VP9 video, Opus audio | Disposable packaged probes on Chromium 156.0.8078.4, Electron 45.2.1 and a Pixel 3a API 33 AVD pass packaged playback (14/14, 14/14, 9/9) ([ADR 0044:18-24](../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md)); the browser tracer already checks `video/webm; codecs="vp9"` and Opus ([tracer.spec.ts:66-71](../../../tools/browser/tests/tracer.spec.ts)). Not yet live-player or physical-output proof | Open codecs; no per-unit patent licence for the target. The **converter** still needs a tool route (below) | Keeps files small, one decode path, no legacy codecs in the runner. Requires an import converter and a verified live-player proof |
| B | Convert on import to MP4 / H.264 + AAC | MP4 container | Widest decode; not probed by this repo | H.264/AAC carry patent and royalty questions; the repo does not settle them. Distributing an encoder is blocked by G6; an author-installed tool leaves the patent question with the author | Universally decodable, but adds a licensing decision the repo cannot make and a second test path |
| C | Play legacy `.avi`/`.mpg`/`.mov` in place | None (host decodes the original) | Depends on each host's legacy codec support; the runner host binds a `<video>` element and makes no codec promise ([video.ts:1-3](../../../packages/runner-web/src/video.ts)) | No conversion tool, but legacy codecs are uneven and often absent in Chromium/Electron | Simplest import, unreliable playback; fails the parity goal for cutscene games |
| D | Defer video import | None | — | — | No cutscene import; 14.13, 14.14's video half and 14.20 stay blocked |

**Determinism for video.** Video is presentation, never simulation state: the converted bytes are an import output, the runner reports `video.ended`, and no pixels or playhead enter core state ([audio-media.md:2311-2327](../../../docs/spec/engine/audio-media.md)). Reproducibility therefore means the provenance report pins the tool, version and flags; it does not require identical frames across hosts.

## Tool licensing — what the repo rules settle, and what they do not

| Question | Decided by | Answer |
|---|---|---|
| May we **bundle or link** an FFmpeg build? | [guardrails.md:109](../../../docs/guardrails.md) G6 rule 2 and [ADR 0034:25](../../../docs/adr/0034-tiered-dependency-licence-policy.md) | **No.** Copyleft of any strength (including LGPL) is blocked at every tier, direct or transitive, and no G6 exception may authorise it. The tested FFmpeg 9.0.1_1 build also enabled `--enable-gpl` ([ADR 0044:97-120](../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md)), so it is doubly inadmissible. |
| May we **invoke a user-installed** FFmpeg as a separate process? | [ADR 0012:70-79](../../../docs/adr/0012-headless-sessions-capture-and-mocks.md) | **Yes in principle, and it is outside G6**: the tool is not a package dependency, not vendored, not downloaded and not distributed; running it at arm's length over pipes and arguments does not combine it with our code. ADR 0012 is the MP4-export precedent, and ADR 0044 says it does not by itself approve the **import** policy. |
| May we bundle a **permissive** encoder/decoder stack (e.g. libvpx, libopus) or a permissive demuxer? | [guardrails.md:108-109](../../../docs/guardrails.md), [ADR 0034:21-25](../../../docs/adr/0034-tiered-dependency-licence-policy.md) | **Only after exact verification as direct dependencies**: Blue Oak Bronze-or-better, complete notices, no hidden copyleft. The candidate licences in ADR 0044 (libopus, libvpx, libvorbis, libFLAC = BSD-3-Clause) are marked **[UNVERIFIED]**, and no permissive demuxer for AVI/MPG/MOV is selected. |
| Who bears H.264/AAC patent obligations? | Not settled by this repo | If the owner chooses MP4, the repo cannot answer the patent question. Distributing an encoder is blocked anyway; an author-installed tool leaves the obligation with the author. This is an explicit owner choice, not an inference. |

| | Tool route | What the editor does | G6 / licence consequence | Beginner cost |
|---|---|---|---|---|
| **A** | Author-installed exact tool, invoked as a separate process | Discovers an `ffmpeg` on `PATH` (or a configured path); converts; reports a clear missing-tool and unsupported-input error | Outside G6, per ADR 0012; the exact executable, build flags, version and notices still need review before selection; no tool is downloaded or shipped | Must install one tool; fails without it |
| B | Bundle a pinned encoder/decoder stack | Works with nothing installed | Every shipped artefact and transitive licence must pass G6 and notices; FFmpeg is excluded; a permissive demuxer/muxer must still be found or built | None, but the editor carries the converters |
| C | Defer conversion | Admission only; leave unconvertible inputs untouched and report them | Nothing ships | Video import unavailable until a later decision |

**ADR 0044's recorded recommendation is 5C** pending exact evidence. The owner may instead adopt **5A** on the strength of ADR 0012's arm's-length analysis, provided the exact build and intended use are reviewed and the editor never bundles or downloads it. The repo cannot choose between those for you.

## The remaining contract choices

| Question | Options (ADR 0044) | Recommendation | Why |
|---|---|---|---|
| 3. Source retention | A replace under the same name, recovery copy outside the package; B discard; C keep both in the package | **3A** | Keeps the one-name rule, keeps the package small, makes conversion reversible |
| 4. Provenance | A out-of-package report; B in-package report; C none | **4A** | F2 says the report is not game data; the package format needs no new file |
| 6. Host scope | A desktop only; B browser via FFmpeg.wasm; C both, browser deferred | **Browser + Electron go-live; VS Code Phase 2** | [ADR 0049:31-45](../../../docs/adr/0049-browser-editor-is-the-go-live-host.md) makes the browser the go-live editor; a desktop-only converter leaves the go-live host unable to import media. `ffmpeg.wasm` is LGPL/GPL and would fail G6 as a shipped component. Browser conversion is therefore a real open choice, not a formality |
| 7. Spec status | A ratify F1/F2 and V1 now; B ratify F2, keep V1 pending; C keep both pending | **7B** | Q1 already amended F1/F2; V1's VP9/Opus claim still needs live-player evidence before it is ratified |

## What each gated story does once ruled

| Story | Gated by | What it builds once ruled | What remains deferred |
|---|---|---|---|
| [#1753](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1753) 14.12 — admit compressed audio | **Nothing in this packet** (Q1 decided) | Admits Opus/Vorbis/MP3/FLAC and 24/32-bit or float WAV as original bytes under logical names, reports unsupported audio, notes best-effort MP3 loops, exposes one admission service | Author-requested "make this smaller" conversion (needs tool route) |
| [#1754](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1754) 14.13 — convert legacy video | Q2, Q3, Q4, Q5, Q6, Q7, plus live-player video proof | Converts `.avi`/`.mpg`/`.mov` to the approved profile through host services, preserving logical names, recovery copies and provenance; failures/cancel preserve inputs | Hosts not proven; codecs outside the profile |
| [#1755](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1755) 14.14 — conversion wiring | Q1 (audio, done) + Q3–Q6 for video | Integrates admission and conversion with project import and 12.9 package export, staging/recovery, SoundFont bundling, ICOP/ICMT warnings, no legacy MIDI pack | Anything needing an unapproved converter |
| [#3674](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3674) 14.16 — audition compressed audio | **Nothing in this packet** (Q1 + 32.3) | Plays/stops/loops the admitted compressed formats in audition and the player; unsupported files get the capability message | — |
| [#3675](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3675) 14.17 — listen with any SoundFont | **Nothing in this packet** (14.5 + 32.5) | Read-only audio player tab and picker playback for WAV/MIDI/compressed assets with bank selection | VS Code host (Phase 2, P2.2) |
| [#3678](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3678) 14.20 — view video read-only | **Q2/Q7** (approved profile) + 14.13 | Adds video to the T-83 viewer: a portable-profile clip plays/stops read-only; unsupported or legacy codecs report why | Legacy in-place playback |
| [#3679](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3679) 14.21 — test a SoundFont | **Nothing in this packet** (14.17 + 32.5) | Opens an SF2/SF3 read-only, lists instruments, plays a test note and project MIDI through the bank | — |
| [#3680](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3680) 14.22 — use a selected SoundFont | **Nothing in this packet** (14.21 + 11.6) | Registered command setting `defaultSoundFont` with undo/save and a current-default marker | — |

## What stays deferred regardless of this ruling

- AAC/`.m4a`, tracker modules, Ogg FLAC, more than two channels, and SPC/NSF/GBS/SID/VGM audio ([audio-media.md:906-911](../../../docs/spec/engine/audio-media.md)).
- Author-requested conversion of already-admitted audio (e.g. WAV/FLAC to Opus) — an editor feature after a tool route exists.
- VS Code editor, player and audio host work: Phase 2, P2.2/P2.5 ([ADR 0049](../../../docs/adr/0049-browser-editor-is-the-go-live-host.md)).
- Mobile/physical-output proof, browser `play()`-denial edge cases, and any host not covered by live-player evidence.
- H.264/AAC patent review unless the owner selects option B.

## Approval checklist

- [ ] **Video profile:** A (WebM/VP9 + Opus), B (MP4/H.264 + AAC), C (legacy in place) or D (defer).
- [ ] **V1 status:** ratify now, or keep pending until live-player/physical-output evidence (recommended: pending).
- [ ] **Source retention:** recovery copy outside the package (3A), discard (3B), or keep both in-package (3C).
- [ ] **Provenance:** out-of-package report (4A), in-package report (4B), or none (4C); confirm the recorded fields (originals, output SHA-256, delay trimmed, resampling, tool/version/flags).
- [ ] **Tool route:** author-installed exact reviewed tool (5A), bundled permissive stack after G6 review (5B), or defer (5C).
- [ ] **Host scope:** confirm browser + Electron go-live; browser conversion in or out of v1; VS Code Phase 2.
- [ ] **Spec status:** which of F1/V1's pending markers may be lifted (7A/7B/7C).
- [ ] **Scope confirmation:** #1753, #3674, #3675, #3679 and #3680 may proceed without waiting for this ruling; #1754, #1755 (video half) and #3678 wait for it.
- [ ] **Deferrals:** confirm the list above, including AAC, trackers, >2 channels and VS Code hosts.

## Evidence index

| Claim | Source |
|---|---|
| ADR 0044 is the Proposed decision record; Q1 decided, Q2–Q7 open | [ADR 0044:1-8](../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md), [:176-178](../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md) |
| Audio profile, per-format length rules, host matrix | [ADR 0044:27-55](../../../docs/adr/0044-media-import-contracts-and-tool-licensing.md), [audio-media.md:954](../../../docs/spec/engine/audio-media.md) |
| G6: copyleft blocked at every tier; no exception may authorise it | [guardrails.md:105-115](../../../docs/guardrails.md), [ADR 0034:25](../../../docs/adr/0034-tiered-dependency-licence-policy.md) |
| User-installed FFmpeg at arm's length is outside G6 | [ADR 0012:70-79](../../../docs/adr/0012-headless-sessions-capture-and-mocks.md) |
| WASM codecs for game audio were not approved by ADR 0047 | [ADR 0047:31](../../../docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md) |
| Browser is the go-live editor host; VS Code is Phase 2 | [ADR 0049:31-45](../../../docs/adr/0049-browser-editor-is-the-go-live-host.md) |
| Current runtime: host-decode audio path and WAV/MIDI parsers | `packages/runner-web/src/host-audio.ts:221`, `packages/synth/src/pcm.ts:48` |
| Video host is a `<video>` binding with no codec promise | `packages/runner-web/src/video.ts:1-3` |
| Packaged video probe results (disposable, not live-player) | ADR 0044:18-24; archive named there |
