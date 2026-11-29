# ADR 0044 — Media import contracts and tool licensing

* **Status:** Proposed (2026-11-24). A draft for the owner to answer; **nothing here is decided**. Every numbered decision is a question with options, a recommendation and what it unblocks. Story 14.11 ([#1752](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1752), epic 14 parent [#1360](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1360)) stays unimplemented until the owner approves this.
* **Date:** 2026-11-24
* **Context documents:** [0008](0008-rpgcode-packages-and-trust-baseline.md), [0012](0012-headless-sessions-capture-and-mocks.md) (a precedent for user-installed FFmpeg in MP4 export, not a general converter ruling), [0034](0034-tiered-dependency-licence-policy.md) (G6 tiers), [0013](0013-desktop-shell-electron.md)
* **Does not reopen:** the selected Monaco editor and Electron desktop shell (ADR 0013), or the package format (packaging-and-paths.md). Question 1D is a candidate change to F1/F2 only; Question 2 and V1 (video) stay separate. Nothing here approves an ADR or dependency.
* **Decision packet:** This Proposed ADR is the owner decision checkpoint for 14.11. Recommendations and options below remain nonbinding. Audio evidence is in [the corrected #3669 playback report](../../_bmad-output/initiative-rpgtoolkit-reawakened/epic-runtime-audio-formats/discovery/runtime-audio-playback-evidence.md); packaged-video proof is a separate handoff. The verified disposable-probe evidence archive is `~/projects/rpgtoolkit-reawakened-raw-evidence/packaged-video-proof-43c03303/proof.tar.gz` (SHA-256 `ae4c43cf2a764c810d74dd163d6e37ac66e2bb2d697f139de0770b68853f6245`; checksum sidecar `proof.tar.gz.sha256`); it includes the summary inventory and raw reports, including earlier failed Chromium attempts.
* **Proposed amendment:** WAV + Ogg Opus remains a candidate only, not an owner decision. See [Question 1](#1-audio-import-profile); video remains a separate pending question.

## In plain terms

A beginner's game may hold MP3 songs, Ogg sound effects or `.avi` cutscenes. The game engine plays only a few formats, so something must convert those files **once, when the project is imported**. This ADR asks the owner five things. Which formats convert. Which video format is the target. Whether the original file is kept. Which converter tools the editor may use, and whether the author must install them. Where a player with a browser instead of the desktop app stands.

Technically: the converter is an authoring tool outside `core` and the runners. The original proposal writes WAV or WebM under the **original logical name**, so the game's references do not change. Question 1D asks whether audio can also stay compressed through packaging and play directly. A conversion writes a provenance report outside game data. No converter or playback dependency ships unless it clears G6 ([ADR 0034](0034-tiered-dependency-licence-policy.md)).

Recommendations are the author's, not the owner's. Facts are from the repository. Anything inferred is marked **[INFERENCE]**. Converter licences not verified from the repository are marked **[UNVERIFIED]**.

## Context

* **Audio contract and evidence.** [audio-media.md](../spec/engine/audio-media.md) F2 is explicitly pending owner review: MP3, Ogg Vorbis, Opus and FLAC are import-time formats converted to WAV, 16-bit signed little-endian PCM, at source channel count/rate (resample only above 48 kHz); encoder delay/padding are removed for `lengthTicks`. F1 reports an unconverted file as silent with `media.asset-format`. The corrected #3669 report tested 12 packaged WAV/Opus pairs on Chromium, Electron and Android API 33 at 44.1/48 kHz, using native host decoding and a disposable probe adapter into the production PCM/cue source—not the unmodified player. Tick durations match; 44.1 kHz frame count is one short and 48 kHz counts are exact. This is bounded evidence, not approval of native Opus playback or a codec.
* **Disposable packaged-video evidence (not live V1 support):** A separate worker ran probes on pinned main `43c03303d04f310aa675a1bdd5788e230c18de56`: Chromium 156.0.8078.4, Electron 45.2.1, and a Pixel 3a API 33 AVD (Android 13). Final reports pass playback assertions: matching package/media hashes, trusted active-gesture playback, resolved `play()`, three distinct `requestVideoFrameCallback` frames, natural end at 3.008 s, and nonzero audio-graph signal under CSP; Chromium and Electron pass 14/14 assertions, Android passes 9/9. Fixture SHA-256 `5315d7949d94803a8078746a67093991290b132cd2de4e6af7183b276ac2f6b5`; TPK SHA-256 `ca4d79fb08954b306cd1cd0716fe85e6cd272a218894bad220891477ab7c56ac`; APK SHA-256 `c760064dd8da84784f3ce1dcc2ec34e5fe921ac58be3bbc56b804487ec1929c6`. Final reports: `browser-final-result.json`, `electron-final-result.json`, `android/result-2.json`. Full inventory, commands, CSP and host reports are in the verified archive `~/projects/rpgtoolkit-reawakened-raw-evidence/packaged-video-proof-43c03303/proof.tar.gz` (SHA-256 `ae4c43cf2a764c810d74dd163d6e37ac66e2bb2d697f139de0770b68853f6245`; sidecar `proof.tar.gz.sha256`). Earlier Chromium failures are preserved; the initial false negative was caused by incorrect harness event shape/order and frame-property assertions, corrected without product changes. **Limits:** disposable package-probe playback only; live session still answers `playVideo` with synthetic `video.ended`; PNG readback is not OS compositor/physical-screen proof; analyser signal is not speaker/audibility proof; Android API 33 only, no iOS or external devices. This evidence does not claim live-player V1 support or physical display/audio.
* **What the runtime consumes today.** `packages/synth/src/pcm.ts` parses WAV (`parseWav`, RIFF/WAVE) and rejects anything else with `format.unsupported`. This matches F1/F2: no MP3, Ogg or FLAC decoder ships. MIDI is handled by `packages/synth/src/midi.ts`. Video host interfaces and current runner behavior do not establish successful WebM playback. Legacy Toolkit 3.1.0 played MP3, Ogg and tracker files as looping music, and the final version played MIDI only (Q17 and M1); corpus evidence has 0 MP3/OGG files. E-104 (`display-input-audio.md`) says `.avi` is native and a rebuild may transcode on import.
* **Tool policy and package boundary.** ADR 0012's "never bundle, link or ship" language governs its MP4-export FFmpeg precedent; it does not decide media import converters. G6 ([guardrails.md](../guardrails.md), amended by ADR 0034) evaluates exact shipped dependencies. The corrected audio investigation found the tested FFmpeg 9.0.1_1 build enabled `--enable-gpl`, so it is not a shippable candidate under G6. Any future exact tool/artifact, flags, transitive licences, notices and applicable patent review must be established before selection; the libopus reference artifact/licence/notice/patent scope remains unverified. A package holds only `schema`, `main` and `index` and its seven-field sibling descriptor; a provenance report must stay outside package/game data.

## Questions

### 1. Audio import profile

Which audio formats should a shipped game play directly, and which inputs need conversion?

1. **Option A: convert all four to WAV, as proposed in F2.** MP3, Ogg Vorbis, Opus and FLAC convert. Every common source is covered, and a beginner's song plays whatever tool made it.
2. **Option B: MP3 and Ogg only.** Opus and FLAC stay unsupported (silent, F1). Fewer converter paths to verify. A FLAC or Opus song fails silently, which the beginner must be told about.
3. **Option C: WAV only.** No conversion. Every audio file must be re-exported by the author. Simplest and fully reversible, but it fails the beginner who has only MP3 files.
4. **Option D: WAV + Ogg Opus (owner-approved direction for Q1; exact profile not approved).** Keep WAV and existing MIDI playback unchanged. The owner wants native Ogg Opus game audio to reduce shipped game size for long recorded tracks where authors do not want MIDI. Admitted Opus bytes pass through import/export byte-for-byte under the original logical key; they are not transcoded. This direction is gated on live-player proof, deterministic trim/timing/seek/loop behavior, and meeting startup and memory budgets. No mandatory streaming, external codec, automatic lossy default, host scope, exact stream/layout or other question is approved here; the exact profile and F1/F2 remain pending.

**Tradeoffs.** A converts more, costs more decoder work, and needs the gapless frame-count rule for each format. B is the middle path. C removes the converter for audio entirely. Size: a converted song is far larger than its MP3 (F2, about 10 MB a minute stereo 16-bit). Corpus evidence is 0 MP3/OGG files, so the cost is for future games only.

**Owner-approved direction (2026-11-29):** pursue WAV + native Ogg Opus, with WAV and MIDI behavior unchanged and admitted Opus passed through byte-for-byte. This supersedes the prior WAV-only recommendation for Q1. Advertised support remains gated on live-player proof, deterministic trim/timing/seek/loop, and measured memory/startup budgets. This is a direction only: it does not approve the exact profile or revise/ratify F1/F2; it implies no mandatory streaming, external codec, automatic lossy default, host scope, or resolution of the other ADR questions.

**Unblocks:** Direction for 14.12 planning only. Implementation and advertised support remain blocked pending exact profile/F1/F2 approval, the live-player and deterministic behavior proofs, memory/startup budget evidence, and the still-open tool/host and related decisions.

### 2. Video import profile

What does a converted cutscene look like?

1. **Option A: WebM, VP9 video and Opus audio (V1 as written).** Open codecs, no patent licence fee for the target. Browser support is **unverified** until epic 9 checks it.
2. **Option B: H.264 video and AAC audio in MP4.** Decodes almost everywhere. V1 rejects it for patent encumbrance ("an author may still choose it if epic 9 verifies support"). Patent position needs owner review.
3. **Option C: both, chosen per project.** The importer writes WebM by default and offers MP4 when the author asks for it.

**Tradeoffs.** A is open and the repo already leans on it. B is more widely decodable but carries patent questions the repo does not settle. C adds a second test path and a setting that beginners must understand.

**Recommendation: 2A.** It matches V1, and epic 9 must verify browser support before the importer exists. Mark this as the author's choice. If epic 9 finds VP9 or Opus unsupported on a target, the owner must choose between B and an amended profile.

**Unblocks:** 14.13 (video conversion).

### 3. Logical names and the original file

When a file is converted, what happens to the original?

1. **Option A: replace under the same name; keep the original in a recovery copy in the project folder.** Game data reads the same name. The author can restore the source. The recovery copy is never packed into the game package.
2. **Option B: replace under the same name; discard the original.** Smallest project. An error in the converter cannot be undone without re-importing the source the author kept elsewhere.
3. **Option C: keep the original in the package beside the converted copy.** Nothing is lost, but the package grows and the game references two files of one name.

**Tradeoffs.** A is reversible and keeps the package small. B is simpler but unrecoverable if the author deletes the source. C breaks the one-name rule that F2 and V1 both rely on.

**Recommendation: 3A.** It keeps F2's name rule and a reversible copy, with the recovery copy outside the package. Mark this as the author's choice.

**Unblocks:** 14.12, 14.13 and 14.14 (integration with project import and package export).

### 4. Provenance report

Where does the record of each conversion go?

1. **Option A: a report file in the project folder, outside the package.** It lists the original name, the original and output SHA-256, delay trimmed and resampling, as F2 requires. The package is unchanged.
2. **Option B: a report inside the package.** Travels with the game. Adds a file the engine must ignore, which is a new contract.
3. **Option C: no report.** Simplest. The author cannot audit a conversion later.

**Recommendation: 4A.** F2 says the report is "not game data". Keeping it outside the package means the package format needs no new file. Mark this as the author's choice.

**Unblocks:** 14.12 and 14.13.

### 5. Which converters, and who installs them

Which tools may the editor call, and does the author install them?

1. **Option A: author-installed tool (candidate only).** The editor may discover an FFmpeg installed by the author and report a clear missing-tool error. ADR 0012 is a precedent for a separate MP4-export path, not approval of this policy or of any FFmpeg build. The exact executable, build flags and licence still need review; no tested build is approved here.
2. **Option B: bundle a pinned encoder and decoder with the editor.** The beginner needs nothing installed. Each shipped tool/artifact and its transitive dependencies must be pinned and reviewed against G6 and applicable notices/patents before selection.
3. **Option C: defer conversion pending a separate tool decision.** No converter is selected or shipped until a viable route is demonstrated.

**Candidate tools.** These are candidates only. No dependency is selected or added here.

| Tool | Role | Licence (as I understand it) | Status |
| --- | --- | --- | --- |
| FFmpeg | decode and encode audio and video, both directions | LGPL-2.1-or-later by default; GPL when GPL-only components are enabled, so the build flags decide | [UNVERIFIED] for the build the owner would use |
| libopus | Opus encode and decode | BSD-3-Clause | [UNVERIFIED] |
| libvpx | VP9 encode | BSD-3-Clause | [UNVERIFIED] |
| libvorbis | Ogg Vorbis decode | BSD-3-Clause | [UNVERIFIED] |
| libFLAC | FLAC decode | BSD-3-Clause (library) | [UNVERIFIED] |

**Tradeoffs.** A asks beginners to install a tool and may fail when unavailable; B removes that step but makes the editor carry each converter and its G6 review; C leaves conversion blocked. The exact FFmpeg probe build had `--enable-gpl`, so it is not an admissible candidate as tested. A different build is not presumed equivalent. No tool, version, build flags, dependency, or licence is selected by this packet.

**Candidate recommendation: 5C pending exact evidence and owner choice.** ADR 0012 does not settle this import policy. The owner may choose a user-installed tool only after its exact build and intended use are reviewed, approve a bundled tool only after G6 review, or leave conversion blocked. This packet makes no licence determination.

**Unblocks:** 14.12, 14.13 and 14.14 only after a supported tool route is established.

### 6. Browser versus desktop

Can a browser-hosted editor convert media?

1. **Option A: desktop only.** A browser-hosted editor shows "Converting media needs the desktop editor" and keeps the original file. Honest, and it needs no new dependency.
2. **Option B: browser conversion through a WebAssembly build of FFmpeg.** Works everywhere. It adds a large dependency that must clear G6 and changes memory use. Not selected here.
3. **Option C: both, with the browser path deferred.** Desktop ships first. The browser path is ruled later.

**Tradeoffs.** A is simple and honest. B is powerful and expensive. C matches a staged rollout. [INFERENCE] Browser `decodeAudioData` is rejected in F2 because its delay and padding differ by browser, so it cannot serve as the converter for the exact-length rule.

**Recommendation: defer host scope until packaged proof.** Electron desktop selection (ADR 0013) does not itself prove the converter or playback path works there. Browser and VS Code web, local VS Code desktop, remote extension host, and Electron are distinct capability environments; each proposed route needs evidence for process access, CSP, trust, packaging and failure behavior. No host route is approved by this packet.

**Unblocks:** 14.12, 14.13 and 14.14 only for the hosts proven and approved.

### 7. Status of the pending import rulings

F2 and V1 are headed "pending owner review". What is their status after this ADR?

1. **Option A: ratify F2 and V1 as written now.** The status markers come off. V1's browser claim stays marked unverified until epic 9 checks it.
2. **Option B: ratify F2 now; keep V1 pending until epic 9 verifies VP9 and Opus.** The audio rule is settled, and the video profile waits for evidence.
3. **Option C: keep both pending.** No change until the owner returns to them.

**Tradeoffs.** A is fastest. B keeps V1 honest about its unverified target. C leaves 14.12 and 14.13 with no settled contract.

**Recommendation: 7B.** Epic 9's verification is the evidence V1 asks for. This draft does **not** edit audio-media.md. Whoever applies the owner's answer edits the status markers there. Mark this as the author's choice.

**Unblocks:** 14.12 (audio, under 7B) and 14.13 (video, after epic 9 under 7B).

**With the owner-approved Q1 direction:** retain WAV and MIDI unchanged and pursue native Ogg Opus passthrough byte-for-byte for admitted Opus. This supersedes the prior WAV-only recommendation, but does not approve an exact stream/layout, host scope, tool, or other open question. F1/F2 remain pending; advertised support requires live-player proof, deterministic trim/timing/seek/loop evidence, and memory/startup budget evidence. No mandatory streaming, external codec, or automatic lossy default is implied. This does not answer Question 2, ratify V1, or count Ogg Opus game-audio proof as WebM video evidence.

## Proposed work placement for 1D

This is a placement suggestion, not a change to the ticket store or a production-ready build plan. The owner has approved the direction to pursue native Ogg Opus game audio for long recorded tracks where authors do not want MIDI, while leaving WAV/MIDI unchanged and requiring admitted Opus to pass through byte-for-byte. The exact profile and F1/F2 are still pending. Advertised support and implementation remain gated on live-player proof, deterministic trim/timing/seek/loop behavior, memory/startup budget evidence, and resolution of applicable tool/host decisions. Reuse Epic 6 and Epic 9 as providers and test seams; do not reopen baseline work or add a second importer, package writer, or player.

**Suggested boundary to test, not a ruling.** Can WAV and Ogg Opus share the existing `AudioInfo` for format-neutral timing and reuse `PreparedPcm` / `openPrepared` or the existing `AudioSource` seam for playback? Keep codec and container handling in the format probe and decode adapters, not in the timing or playback controls. Use the long-track measurements before deciding whether full decoded PCM buffers are affordable. This does not propose a new file container, data shape, public plugin framework, or extensibility-only work.

| Work | Proposed home and prerequisites | Acceptance evidence |
| --- | --- | --- |
| **1. Feasibility evidence** | **Existing evidence:** corrected audio report from #3669 is limited to its tested Chromium/Electron/Android API 33 packaged audio paths and probe adapter; it does not prove unmodified-player support. The separate packaged-video probe evidence is recorded above and remains distinct from game-audio evidence. | Video support needs packaged WebM/VP9/Opus proof on the claimed targets using the shipped CSP/runtime; it is disposable-probe evidence only, not live-player or physical-output proof. Audio direction requires live-player proof plus deterministic trim/timing/seek/loop and memory/startup budget evidence before support is advertised. Keep audio and video evidence separate; no codec, dependency or host route is selected here. |
| **2. Profile direction and decision** | **Existing 14.11 / #1752:** owner-approved direction (2026-11-29) is native Ogg Opus for long recorded tracks where authors do not want MIDI, with WAV/MIDI unchanged and admitted Opus passed through byte-for-byte. | Convert direction into an exact profile only after live-player proof, deterministic trim/timing/seek/loop proof, and startup/memory budget evidence. Owner has not approved an exact stream/layout, host scope, mandatory streaming, external codec, automatic lossy default, tool route, F1/F2 text or the other open ADR decisions. Keep normative spec pending until a later explicit ruling. |
| **3. Metadata and deterministic timing** | **New Epic 14 provider ticket, not filed**, after 14.11 approval and spec update. Extend [6.5 / #431](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/431)'s `AssetDecoder<AudioInfo>` seam; reuse [6.6 / #432](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/432)'s track timing and [6.16 / #442](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/442)'s headless cue proofs. | Detect admitted bytes by header, reject malformed or out-of-profile files, and derive 60 Hz length from the playable frame count (48 kHz granule minus pre-skip, respecting end trim) without decoding samples in core. Prove exact tick boundary, seek/loop/finish and replay cases independently of device callbacks. Existing WAV/MIDI metadata, cue and golden results stay unchanged. |
| **4. Playback decode and sinks** | **New Epic 14 provider ticket, not filed**, after the metadata contract. Reuse [6.11 / #437](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/437)'s `AudioSource`, [6.12 / #438](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/438)'s PCM voice where appropriate, and the 9.5/9.18 host paths. | Feed correctly trimmed samples through existing cue and mixer controls using the path supported by the spike's long-track evidence. Prove both the real AudioWorklet and any supported fallback, not just decode-ahead or a fake sink. Verify core/PCM length agreement, actual samples through start/seek/loop/stop, no added gap at the wrap, and unchanged audible WAV/MIDI behavior in the affected paths. |
| **5. Import and export** | **Existing [14.12 / #1753](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1753)** owns audio admission and conversion; revise its current WAV-output plan only after approval. Its native Opus proof uses both providers above. **Existing [14.14 / #1755](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1755)** consumes the approved audio and separate video providers and integrates with [12.9 / #1719](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1719) packaging. | Admitted Opus keeps its logical key and bytes; test that the emitted package entry's digest matches the source for pass-through and matches the approved compressed output for any conversion to Opus. Boot those exact package bytes and hear real playback. Repeated export does not transcode again; failures/cancellation preserve project bytes and recovery/report files stay outside the package. [14.10 / #1757](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1757) consumes the same end-to-end journey, not a duplicate codec matrix. |
| **6. Author recipes** | **Existing website [17.4 / #5](https://github.com/tk-reawakened/website/issues/5)** owns the written guide, with release walkthrough in [17.5 / #6](https://github.com/tk-reawakened/website/issues/6). 14.12/14.14 supply verified examples and host limits; 14.8's first-board tutorial and 14.5's WAV/MIDI audition do not own this codec or guide. [Community 29.2 / #9](https://github.com/tk-reawakened/website/issues/9) can link to a related discussion, not maintain a second recipe. | After verified support, walk a rights-cleared WAV master through [Audacity Opus Export](https://manual.audacityteam.org/man/opus_export_options.html), [opusenc](https://opus-codec.org/docs/opus-tools/opusenc.html), and [FFmpeg `libopus`](https://ffmpeg.org/ffmpeg-codecs.html#libopus-1) as user-installed authoring tools. Suggest variable bitrate as a starting point: 48–64 kb/s for mono voice or effects, 96–128 kb/s for stereo music. Keep the intended channel layout and the lossless master. These are listening-test suggestions, not format limits or dependency choices. |

[14.13 / #1754](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1754) remains video conversion only, after separately verified portable video playback through [9.3 / #928](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/928) and [9.6 / #931](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/931)'s video-host path. The current [runner spec](../spec/engine/runners.md#audio) records no VP9/WebM fixture; 9.3's browser boot is not itself that proof.

## What approval unblocks

| Story | Unblocked by |
| --- | --- |
| 14.12 Convert imported audio without breaking references | Questions 1, 3, 4, 5, 6, 7 |
| 14.13 Convert legacy video to the portable playback profile | Questions 2, 3, 4, 5, 6, 7 (and epic 9 verification of the target) |
| 14.14 Connect media conversion to project import and package export | Questions 3, 4, 5, 6 |

Story 14.11 remains Proposed/draft until the owner approves the complete ADR. The owner has approved only the Q1 direction to pursue native Ogg Opus for long recorded tracks where authors do not want MIDI, with WAV/MIDI unchanged and admitted Opus passed through byte-for-byte. This does not approve an exact profile, host, converter or dependency; does not revise or ratify F1/F2; and does not authorize advertised support or implementation. Live-player proof, deterministic trim/timing/seek/loop, memory/startup budget evidence and remaining decisions are still gates. Video evidence remains a separate prerequisite for any video-profile ruling.

## Owner decisions

**Owner-confirmed (2026-11-29): Q1 direction only.** Pursue native Ogg Opus game audio to reduce shipped size for long recorded tracks when authors do not want MIDI; keep WAV and MIDI unchanged and pass admitted Opus through byte-for-byte. Do not treat this as approval of an exact profile or of the full ADR. F1/F2 and all other unanswered questions remain pending.
