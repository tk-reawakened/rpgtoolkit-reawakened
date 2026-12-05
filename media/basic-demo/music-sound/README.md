# BASIC DEMO! music and sound

Eight music cues and eighteen sound effects for the starter game and its reusable library
([Epic 33.6, #4384](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4384)), delivered as **audio only**.
Everything here is original, dedicated under [CC0 1.0](../CC0-1.0.txt), and generated from the scripts in
[`workbench/audio/`](../workbench/audio/). The [manifest](manifest.json) lists every asset with its purpose, size,
SHA-256, licence record and dependencies.

Files use the project-relative layout of the rest of [`media/basic-demo/`](../README.md): `Media/music/` and `Media/sfx/`.

**Not in this delivery:** the title-screen artwork and layout elements. They are a separate, still-provisional change,
and nothing here depends on them or on the aggregate content catalog.

## Using them without the demo

Copy a cue or effect into a project's `Media/` folder and play it with the ordinary audio commands. Nothing here depends
on the demo's programs, and nothing needs special audio settings:

```
mediaPlay("music/town.mid")                                    // music track; loops by default
mediaPlay("music/victory.mid", { loop: false })                // the fanfare plays once, so say so
mediaPlay("sfx/ui-confirm.wav", { track: "sfx", loop: false }) // one-shot effect
```

The cues are MIDI, so they sound through the player's SoundFont. The bundled default,
[`TK-16.sf2`](../../soundfonts/README.md) (Classic RPG), is what they were balanced against; the dependency is recorded
in the manifest. Choose another bank and the notes and timing stay the same but the instruments change.

## Music: eight cues

All eight were written for this project. Each loop ends on a bar line with every voice released before the end, so the
player's restart at the loop point is silent and the next pass begins at the first beat.

| File | Use | Tempo and key | Bars | Plays |
| --- | --- | --- | ---: | --- |
| `title.mid` | Title screen | 136 BPM, A minor | 32 | loops |
| `town.mid` | Hometown and school exterior | 112 BPM, C major | 16 | loops |
| `woodland.mid` | Woodland path | 96 BPM, D dorian | 16 | loops |
| `interior.mid` | Quiet interior (home, shop) | 76 BPM, F major | 16 | loops |
| `dungeon.mid` | Clubhouse, caves, dungeon | 84 BPM, C minor | 16 | loops |
| `battle.mid` | Ordinary battle | 164 BPM, E minor | 16 | loops |
| `boss.mid` | Boss battle | 148 BPM, D minor | 24 | loops |
| `victory.mid` | Victory fanfare | 132 BPM, C major | 8 | once |

The title cue follows the approved sound direction: energetic chiptune electronica at about 136 BPM, arpeggios in front,
with drums, bass and the lead's delayed echo set lower in the mix (channel volume, CC 7). It is **not** the approved
recording and not a transcription of it; see [why](#why-the-approved-recording-is-not-released).

## Sound: eighteen effects

Mono, 16-bit PCM, 44.1 kHz WAV, 0.07-1.4 seconds each. Footsteps and cursor sounds fire many times a second, so they
sit lower than one-off events.

| Group | Effects |
| --- | --- |
| Navigation | `ui-move`, `ui-confirm`, `ui-cancel`, `ui-denied` |
| Quest events | `quest-update` (message or objective), `quest-complete` |
| Pickups | `item-pickup`, `treasure-reward` |
| Doors and chests | `door-open`, `door-close`, `chest-open` |
| Footsteps (three surfaces) | `footstep-grass`, `footstep-stone`, `footstep-wood` |
| Combat | `combat-hit`, `combat-heal`, `combat-lightning`, `combat-defeat` |

## Checks that were run

- **Audio, through the shipped path.** [`starter-audio.test.ts`](../../../packages/synth/test/starter-audio.test.ts)
  decodes every file with the core `AudioInfo` decoders, renders MIDI through SpessaSynth with the bundled TK-16 Classic
  bank and WAV through the PCM source at the player's 48 kHz, and checks length agreement, no clipping, peak at or below
  -3 dBFS, the busiest 400 ms at -26 to -18 dBFS RMS, a silent loop seam or end (last 0.5 ms below -50 dBFS, and the
  step across the wrap no larger than the music's own), and that the restarted pass has the first pass's loudness shape.
  Measured values are in [`reports/audio-levels.json`](reports/audio-levels.json); regenerate with
  `node packages/synth/test/starter-audio-report.ts`.
- **Real engine playback.** [`starter-audio-engine.test.ts`](../../../packages/core/test/starter-audio-engine.test.ts)
  plays every cue and effect in a game that contains nothing else, through a one-line script. The engine resolves the
  file under `Media/`, decodes it with its built-in decoders, and the audio state must show it on `music` or `sfx`,
  looping exactly when the music does, at the manifest's length, with no diagnostic — so reuse is proved without the
  demo's programs.
- **Release hygiene.** The synth test checks every asset's size and hash against the manifest, that no asset has a
  third-party input, that no reference file (path or bytes) is in the release, and that the title cue shares no
  eight-interval note run with the supplied-stem MIDI on any channel.
- **Rebuild.** The test rebuilds every MIDI and WAV file from the scripts and compares bytes.

**Not done, and not claimed:** nobody has listened to the cues yet. Level and loop correctness are measured, not heard;
the melodies, mix and instrument choices need a human ear before the audio is called finished creatively. That is a
review step, not a defect in what is shipped.

## Rights and provenance

| Question | Answer |
| --- | --- |
| Creation method | Procedural. Music: hand-entered note/beat strings and chord lists in [`lib/cues.mjs`](../workbench/audio/lib/cues.mjs), written to Standard MIDI Files by [`lib/score.mjs`](../workbench/audio/lib/score.mjs). Effects: oscillators, shaped noise from a fixed-seed generator and envelopes in [`lib/sfx.mjs`](../workbench/audio/lib/sfx.mjs). |
| Tools and services | Claude (Anthropic) wrote the scripts and composed the cues in a coding session directed by Jensen Chappell; no generative audio model produced any asset bytes. Node.js runs the scripts. The TK-16 SoundFont is used to *play* the MIDI and is not embedded in any file. |
| Applicable terms | Anthropic's [Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms) section B (read 2026-12-05) say the customer owns its Outputs and Anthropic assigns its rights in them. Which Anthropic terms govern the account this session used was not recorded here, so Jensen should confirm that the output assignment applies; the dedication below is made only "to the extent the project holds rights". |
| Inputs | None. No recording, sample, font, image, MIDI file or text from a third party was read into any asset. |
| References looked at | The approved reference MIDI's file header (format and resolution) for direction only; its notes were not read when the cues were written, and the test above guards against shared melodic runs. The approved title still informed the *sound* direction only and contributes no bytes. |
| Modifications | None: every asset is an original, not an edit of another work. Levels were tuned by channel volume and velocity from measurements. |
| Release dedication | CC0 1.0 Universal, to the extent the project holds rights; see [`NOTICE.txt`](NOTICE.txt). Scripts are under the repository's MIT licence. |

### Why the approved recording is not released

The approved title animation, still and MIDI are [design references](../../../docs/design/basic-demo-title/README.md)
outside the CC0 dedication. The MIDI arranges supplied Flow Music stems with estimated lead lines, the still was made
from a screenshot of third-party software, and none of those source or tool terms has been verified for reuse. The
contract therefore asks for an original replacement rather than shipping different bytes under the approved name:
`Media/music/title.mid` is a new work in the same energetic 136 BPM chiptune direction. It is not the approved recording.
The three reference files stay archived where they are and are listed under `excludedFromRelease` in the manifest.

The approved title *look* is a separate, existing creative decision; the title-screen elements are delivered separately
and are still provisional. No audio asset depicts a character, place, ancestry or appearance, so none of them asserts
anything about the cast.

## Rebuilding

```bash
node media/basic-demo/workbench/audio/build-audio.mjs            # MIDI and WAV (add --check to compare)
node media/basic-demo/music-sound/build-manifest.mjs             # manifest
node packages/synth/test/starter-audio-report.ts                 # level and loop measurements
node --test packages/synth/test/starter-audio.test.ts            # the audio checks above
node --test packages/core/test/starter-audio-engine.test.ts      # real-engine playback
```

Per-cue loudness is set in [`workbench/audio/gains.mjs`](../workbench/audio/gains.mjs) from the measurements.
