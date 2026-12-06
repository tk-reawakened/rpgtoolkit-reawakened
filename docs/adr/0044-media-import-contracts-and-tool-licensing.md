# ADR 0044 — Media import contracts and tool licensing

* **Status:** Proposed (2026-11-24). A draft for the owner to answer. **Question 1 is decided (owner, 2026-11-29)**; the other questions are not. Every other numbered decision is a question with options, a recommendation and what it unblocks. Story 14.11 ([#1752](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1752), epic 14 parent [#1360](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1360)) stays unimplemented until the owner approves this.
* **Date:** 2026-11-24
* **Context documents:** [0008](0008-rpgcode-packages-and-trust-baseline.md), [0012](0012-headless-sessions-capture-and-mocks.md) (a precedent for user-installed FFmpeg in MP4 export, not a general converter ruling), [0034](0034-tiered-dependency-licence-policy.md) (G6 tiers), [0013](0013-desktop-shell-electron.md)
* **Does not reopen:** the selected Monaco editor and Electron desktop shell (ADR 0013), or the package format (packaging-and-paths.md). Question 1D is a candidate change to F1/F2 only; Question 2 and V1 (video) stay separate. Nothing here approves an ADR or dependency.
* **Decision packet:** This Proposed ADR is the owner decision checkpoint for 14.11. Recommendations and options below remain nonbinding. Audio evidence is in [the corrected #3669 playback report](../../_bmad-output/initiative-rpgtoolkit-reawakened/epic-runtime-audio-formats/discovery/runtime-audio-playback-evidence.md); packaged-video proof is a separate handoff. The verified disposable-probe evidence archive is `~/projects/rpgtoolkit-reawakened-raw-evidence/packaged-video-proof-43c03303/proof.tar.gz` (SHA-256 `ae4c43cf2a764c810d74dd163d6e37ac66e2bb2d697f139de0770b68853f6245`; checksum sidecar `proof.tar.gz.sha256`); it includes the summary inventory and raw reports, including earlier failed Chromium attempts.
* **Decided amendment (Question 1):** shipped games play Ogg Opus, Ogg Vorbis, MP3 and FLAC natively, as the original bytes, through the host's decoder. WAV and MIDI are unchanged. F1/F2 in [audio-media.md](../spec/engine/audio-media.md#audio-import-policy) are amended to match. Video remains a separate pending question.

## In plain terms

A beginner's game may hold MP3 songs, Ogg sound effects or `.avi` cutscenes. The game engine plays only a few formats, so something must convert those files **once, when the project is imported**. This ADR asks the owner five things. Which formats convert. Which video format is the target. Whether the original file is kept. Which converter tools the editor may use, and whether the author must install them. Where a player with a browser instead of the desktop app stands.

Technically: the converter is an authoring tool outside `core` and the runners. The original proposal writes WAV or WebM under the **original logical name**, so the game's references do not change. Question 1 is now decided: Opus, Vorbis, MP3 and FLAC audio stay compressed through packaging and play directly, so conversion is left for other formats and video. A conversion writes a provenance report outside game data. No converter or playback dependency ships unless it clears G6 ([ADR 0034](0034-tiered-dependency-licence-policy.md)).

Recommendations are the author's, not the owner's. Facts are from the repository. Anything inferred is marked **[INFERENCE]**. Converter licences not verified from the repository are marked **[UNVERIFIED]**.

## Context

* **Audio contract and evidence.** [audio-media.md](../spec/engine/audio-media.md) F2 is explicitly pending owner review: MP3, Ogg Vorbis, Opus and FLAC are import-time formats converted to WAV, 16-bit signed little-endian PCM, at source channel count/rate (resample only above 48 kHz); encoder delay/padding are removed for `lengthTicks`. F1 reports an unconverted file as silent with `media.asset-format`. The corrected #3669 report tested 12 packaged WAV/Opus pairs on Chromium, Electron and Android API 33 at 44.1/48 kHz, using native host decoding and a disposable probe adapter into the production PCM/cue source—not the unmodified player. Tick durations match; 44.1 kHz frame count is one short and 48 kHz counts are exact. It is the feasibility evidence for the host-decode route chosen in Question 1.
* **Disposable packaged-video evidence (not live V1 support):** A separate worker ran probes on pinned main `43c03303d04f310aa675a1bdd5788e230c18de56`: Chromium 156.0.8078.4, Electron 45.2.1, and a Pixel 3a API 33 AVD (Android 13). Final reports pass playback assertions: matching package/media hashes, trusted active-gesture playback, resolved `play()`, three distinct `requestVideoFrameCallback` frames, natural end at 3.008 s, and nonzero audio-graph signal under CSP; Chromium and Electron pass 14/14 assertions, Android passes 9/9. Fixture SHA-256 `5315d7949d94803a8078746a67093991290b132cd2de4e6af7183b276ac2f6b5`; TPK SHA-256 `ca4d79fb08954b306cd1cd0716fe85e6cd272a218894bad220891477ab7c56ac`; APK SHA-256 `c760064dd8da84784f3ce1dcc2ec34e5fe921ac58be3bbc56b804487ec1929c6`. Final reports: `browser-final-result.json`, `electron-final-result.json`, `android/result-2.json`. Full inventory, commands, CSP and host reports are in the verified archive `~/projects/rpgtoolkit-reawakened-raw-evidence/packaged-video-proof-43c03303/proof.tar.gz` (SHA-256 `ae4c43cf2a764c810d74dd163d6e37ac66e2bb2d697f139de0770b68853f6245`; sidecar `proof.tar.gz.sha256`). Earlier Chromium failures are preserved; the initial false negative was caused by incorrect harness event shape/order and frame-property assertions, corrected without product changes. **Limits:** disposable package-probe playback only; live session still answers `playVideo` with synthetic `video.ended`; PNG readback is not OS compositor/physical-screen proof; analyser signal is not speaker/audibility proof; Android API 33 only, no iOS or external devices. This evidence does not claim live-player V1 support or physical display/audio.
* **What the runtime consumes today.** `packages/synth/src/pcm.ts` parses WAV (`parseWav`, RIFF/WAVE) and rejects anything else with `format.unsupported`. This matches F1/F2: no MP3, Ogg or FLAC decoder ships. MIDI is handled by `packages/synth/src/midi.ts`. Video host interfaces and current runner behavior do not establish successful WebM playback. Legacy Toolkit 3.1.0 played MP3, Ogg and tracker files as looping music, and the final version played MIDI only (Q17 and M1); corpus evidence has 0 MP3/OGG files. E-104 (`display-input-audio.md`) says `.avi` is native and a rebuild may transcode on import.
* **Tool policy and package boundary.** ADR 0012's "never bundle, link or ship" language governs its MP4-export FFmpeg precedent; it does not decide media import converters. G6 ([guardrails.md](../guardrails.md), amended by ADR 0034) evaluates exact shipped dependencies. The corrected audio investigation found the tested FFmpeg 9.0.1_1 build enabled `--enable-gpl`, so it is not a shippable candidate under G6. Any future exact tool/artifact, flags, transitive licences, notices and applicable patent review must be established before selection; the libopus reference artifact/licence/notice/patent scope remains unverified. A package holds only `schema`, `main` and `index` and its seven-field sibling descriptor; a provenance report must stay outside package/game data.

## Questions

### 1. Audio import profile

Which audio formats should a shipped game play directly, and which inputs need conversion?

1. **Option A: convert all four to WAV, as proposed in F2.** MP3, Ogg Vorbis, Opus and FLAC convert. Every common source is covered, and a beginner's song plays whatever tool made it.
2. **Option B: MP3 and Ogg only.** Opus and FLAC stay unsupported (silent, F1). Fewer converter paths to verify. A FLAC or Opus song fails silently, which the beginner must be told about.
3. **Option C: WAV only.** No conversion. Every audio file must be re-exported by the author. Simplest and fully reversible, but it fails the beginner who has only MP3 files.
4. **Option D: play the compressed formats the browsers already play (owner decision, 2026-11-29).** WAV and MIDI are unchanged. Ogg Opus, Ogg Vorbis, MP3 and FLAC are shipped as the author's original bytes under their logical names and played natively. Nothing is re-encoded unless the author asks.

**Tradeoffs.** A makes every compressed song about ten times larger (F2, about 10 MB a minute stereo 16-bit) and re-encodes lossy audio. B and C leave common files unplayable. D keeps files small and untouched. Its cost is that decoded samples can differ slightly between hosts, which is not a requirement ([AGENTS.md, "What must be identical"](../../AGENTS.md)): game timing stays exact because `core` reads every length from the file's headers.

**Decision (owner, 2026-11-29): Option D.** The profile:

| Format | Detected by | `lengthTicks` from (integer, in `core`, no sample decoding) | Loops |
| --- | --- | --- | --- |
| Ogg Opus | `OggS` page with `OpusHead` | Final granule position minus pre-skip, at 48 kHz | Seamless. Recommended for new music and long tracks |
| FLAC (native stream, not Ogg FLAC) | `fLaC` | STREAMINFO total samples and sample rate; a total of 0 is an unknown length | Exact to the sample. Recommended when the author wants lossless |
| Ogg Vorbis | `OggS` page with `\x01vorbis` | Final granule position at the identification header's sample rate | Expected seamless; the build ticket proves the seam |
| MP3 (MPEG-1/2/2.5 Layer III) | Frame sync, after any ID3v2 tag | Frame count times samples per frame (Xing/Info frame count when present, else a frame walk), minus LAME delay and padding when tagged | Best effort; the import report notes it |
| WAV, MIDI | Unchanged (F1, F4) for 8/16-bit PCM, ADPCM and MIDI. WAV with 24/32-bit PCM or 32-bit float is newly admitted through the host's decoder | F4 (data bytes ÷ block align) | Exact |

* **Playback.** A runner decodes the original bytes with its platform's decoder (`decodeAudioData` in the browser hosts) at the mixer's output rate, fits the result to the header length (drop a recorded leading delay the decoder left in, then truncate or pad with silence), and plays it through the existing `PreparedPcm` / `openPrepared` voice. The mixer, voices, cues, saves and package format do not change. The headless runner plays these formats as length-only silent sources.
* **Hosts.** Chromium, Electron and Android WebView play all four. WebKit (Capacitor iOS, Safari) plays MP3 and FLAC, and Ogg Opus and Ogg Vorbis from iOS/iPadOS 18.4 and macOS Sequoia 15.4 ([WebKit, Safari 18.4](https://webkit.org/blog/16574/webkit-features-in-safari-18-4/)). Where a host cannot decode a file, the runner reports `format.unsupported` and plays silence, as F1 already requires; game state is unaffected.
* **Tests.** Length and loop-point checks per codec. Goldens of decoded samples are exact only for WAV and MIDI; compressed audio is compared by length and loop boundaries with a tolerance.

**Apple host evidence (owner ruling, 2026-12-04).** An operator-attested run may establish an Apple host matrix row without cryptographic capture-bound identity or an independently exposed WebKit engine build. Keep the actual output checks strict. Record the report hash, observed preflight and its limitations, and the operator-confirmed host, OS and app version/build together. On Safari, require a successful same-host active-page preflight and operator confirmation that the reported capture was made in that Safari session. On Capacitor iOS, record the operator-confirmed device or simulator, OS and app build separately from page observations. Do not treat an unverified user-agent token as an engine build, label Chromium as Safari, or claim that operator attestation authenticates the capture cryptographically. Incomplete, silent, mismatched or wrong-source output and failed unsupported controls still fail the applicable row. This changes evidence requirements only, not the supported host or codec policy.
* **Not decided here:** converting other inputs (AAC/`.m4a`, tracker modules, video) and which tools do it (Questions 2, 5 and 6). An optional "make this smaller" action converting WAV or FLAC to Opus is an editor feature for 14.12, never automatic.

**Unblocks:** the metadata and playback provider tickets below, and 14.12 (which now admits the four formats as they are instead of converting them).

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

**Tradeoffs.** A is simple and honest. B is powerful and expensive. C matches a staged rollout. Question 1 makes runtime `decodeAudioData` the playback decoder for compressed audio. The exact-length rule still holds because `core` takes every length from the file headers, not from the decoded buffer.

**Recommendation: defer host scope until packaged proof.** Electron desktop selection (ADR 0013) does not itself prove the converter or playback path works there. Browser and VS Code web, local VS Code desktop, remote extension host, and Electron are distinct capability environments; each proposed route needs evidence for process access, CSP, trust, packaging and failure behavior. No host route is approved by this packet.

**Unblocks:** 14.12, 14.13 and 14.14 only for the hosts proven and approved.

### 7. Status of the pending import rulings

F2 and V1 are headed "pending owner review". What is their status after this ADR?

1. **Option A: ratify F2 and V1 as written now.** The status markers come off. V1's browser claim stays marked unverified until epic 9 checks it.
2. **Option B: ratify F2 now; keep V1 pending until epic 9 verifies VP9 and Opus.** The audio rule is settled, and the video profile waits for evidence.
3. **Option C: keep both pending.** No change until the owner returns to them.

**Tradeoffs.** A is fastest. B keeps V1 honest about its unverified target. C leaves 14.12 and 14.13 with no settled contract.

**Recommendation: 7B.** Epic 9's verification is the evidence V1 asks for. Question 1's decision has already amended F1/F2's compressed-audio rules in audio-media.md; the remaining status markers there wait for this question. Mark this as the author's choice.

**Unblocks:** 14.12 (audio, under 7B) and 14.13 (video, after epic 9 under 7B).

Question 1's audio decision does not answer Question 2 or ratify V1, and Ogg Opus game-audio evidence does not count as WebM video evidence.

## Work placement for Question 1

This is a placement suggestion, not a change to the ticket store. Reuse Epic 6 and Epic 9 as providers and test seams; do not reopen baseline work or add a second importer, package writer or player. Codec and container handling stays in the `AudioInfo` header decoders and the runner's decode adapter; timing, cues and the mixer do not change. Fully decoded buffers cost the same memory as an equally long WAV does today, so they need no separate gate.

| Work | Proposed home and prerequisites | Acceptance evidence |
| --- | --- | --- |
| **1. Feasibility evidence** | **Existing evidence:** corrected audio report from #3669 is limited to its tested Chromium/Electron/Android API 33 packaged audio paths and probe adapter; it does not prove unmodified-player support. The separate packaged-video probe evidence is recorded above and remains distinct from game-audio evidence. | Video support needs packaged WebM/VP9/Opus proof on the claimed targets using the shipped CSP/runtime; it is disposable-probe evidence only, not live-player or physical-output proof. Audio direction requires live-player proof plus deterministic trim/timing/seek/loop and memory/startup budget evidence before support is advertised. Keep audio and video evidence separate; no codec, dependency or host route is selected here. |
| **2. Profile decision** | **Existing 14.11 / #1752:** decided (owner, 2026-11-29); see [Question 1](#1-audio-import-profile). F1/F2 amended. | Done. |
| **3. Metadata and deterministic timing** | **Epic 32 story 32.2.** Extend [6.5 / #431](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/431)'s `AssetDecoder<AudioInfo>` seam with `audio.opus`, `audio.vorbis`, `audio.mp3` and `audio.flac` header decoders; reuse [6.6 / #432](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/432)'s track timing and [6.16 / #442](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/442)'s headless cue proofs. | Each decoder detects its header, rejects malformed files with a `FormatError`, and derives `lengthTicks` by the Question 1 table with integer maths only. Small authored fixtures per codec, including an MP3 with and without a LAME tag and a FLAC with an unknown total. Existing WAV/MIDI results stay unchanged. |
| **4. Playback decode** | **Epic 32 story 32.3**, after 32.2; mobile and WebKit host proof is 32.4. Reuse [6.11 / #437](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/437)'s `AudioSource`, [6.12 / #438](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/438)'s prepared PCM voice, and the 9.5/9.18 host paths. | A host-decode source fits decoded samples to the header length and plays through the unchanged mixer in the live player. Per codec: `ready.lengthTicks` equals `AudioInfo`, and a looping clip wraps at the header length. One `decodeAudioData` check per codec on WebKit (iOS 18.4+ and macOS 15.4+). An unsupported host reports `format.unsupported`. |
| **5. Import and export** | **Existing [14.12 / #1753](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1753)** owns audio admission; its WAV-output plan is replaced by admitting the four Question 1 formats as they are. Its native playback proof uses both providers above. **Existing [14.14 / #1755](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1755)** consumes the approved audio and separate video providers and integrates with [12.9 / #1719](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1719) packaging. | Admitted compressed audio keeps its logical key and bytes; test that the emitted package entry's digest matches the source for pass-through, and matches the output of any author-requested conversion. Boot those exact package bytes and hear real playback. Repeated export does not transcode again; failures/cancellation preserve project bytes and recovery/report files stay outside the package. [14.10 / #1757](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1757) consumes the same end-to-end journey, not a duplicate codec matrix. |
| **6. Author recipes** | **Existing website [17.4 / #5](https://github.com/tk-reawakened/website/issues/5)** owns the written guide, with release walkthrough in [17.5 / #6](https://github.com/tk-reawakened/website/issues/6). 14.12/14.14 supply verified examples and host limits; 14.8's first-board tutorial and 14.5's WAV/MIDI audition do not own this codec or guide. [Community 29.2 / #9](https://github.com/tk-reawakened/website/issues/9) can link to a related discussion, not maintain a second recipe. | After verified support, walk a rights-cleared WAV master through [Audacity Opus Export](https://manual.audacityteam.org/man/opus_export_options.html), [opusenc](https://opus-codec.org/docs/opus-tools/opusenc.html), and [FFmpeg `libopus`](https://ffmpeg.org/ffmpeg-codecs.html#libopus-1) as user-installed authoring tools. Suggest variable bitrate as a starting point: 48–64 kb/s for mono voice or effects, 96–128 kb/s for stereo music. Keep the intended channel layout and the lossless master. These are listening-test suggestions, not format limits or dependency choices. |

[14.13 / #1754](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1754) remains video conversion only, after separately verified portable video playback through [9.3 / #928](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/928) and [9.6 / #931](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/931)'s video-host path. The current [runner spec](../spec/engine/runners.md#audio) records no VP9/WebM fixture; 9.3's browser boot is not itself that proof.

## What approval unblocks

| Story | Unblocked by |
| --- | --- |
| 14.12 Admit compressed audio without breaking references | Question 1 (decided). A later author-requested conversion would also need Questions 3–6 |
| 14.13 Convert legacy video to the portable playback profile | Questions 2, 3, 4, 5, 6, 7 (and epic 9 verification of the target) |
| 14.14 Connect media conversion to project import and package export | Questions 3, 4, 5, 6 |

Story 14.11 remains Proposed until the owner answers the remaining questions. Question 1 is decided and unblocks the audio provider work. Video evidence remains a separate prerequisite for any video-profile ruling.

## Owner decisions

**Question 1 (owner, 2026-11-29): Option D.** Shipped games play Ogg Opus, Ogg Vorbis, MP3 and FLAC natively from the original bytes through the host's decoder, with lengths from headers in `core`; WAV and MIDI are unchanged. Identical decoded samples across hosts are not a requirement. All other questions remain open.
