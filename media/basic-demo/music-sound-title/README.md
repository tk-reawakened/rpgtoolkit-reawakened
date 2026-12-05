# BASIC DEMO! music, sound and title elements

> **Superseded (owner ruling, 2026-12-05).** The approved title screen and audio are Jensen's existing creative
> decisions, not references to replace: the top rainbow must stay exactly as supplied and the chosen audio preserved.
> The title elements and `Media/music/title.mid` here are procedural studies, not the delivery, and must not be merged as
> such. See the plan's Delivery section for the faithful path being investigated.

Eight music cues, eighteen sound effects and the editable title elements for the starter game and its reusable library
([Epic 33.6, #4384](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4384)). Everything here is original,
dedicated under [CC0 1.0](../CC0-1.0.txt), and generated from the scripts in [`workbench/`](../workbench/). The
[manifest](manifest.json) lists every asset with its purpose, size, SHA-256, licence record and dependencies. The music
and effects are finished and checked; the title images are a [working drawing pending visual review](README.md#title-elements),
not approved art.

Files follow the project-relative layout used by the rest of [`media/basic-demo/`](../README.md): `Media/` for audio,
`Bitmap/title/` for images and `Misc/title/` for data.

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

The title cue follows the approved direction: energetic chiptune electronica at about 136 BPM, arpeggios in front,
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

## Title elements

> **Status: a working drawing, not approved art.** These layers are drawn procedurally (straight-segment letterforms,
> gradients, seeded stars). They carry the approved title's *ingredients* — stacked chrome lettering, a starfield, a
> rainbow wave and rim, glints, a boast scroller — but they do not yet match the approved keygen reference closely enough
> in weight, gloss and composition, and they have not been visually reviewed. Treat them as an editable starting point
> that a reviewer can accept, adjust or replace; do not present them as the finished title screen.

Editable, original elements for the 640×480 title: the BASIC and DEMO! chrome lettering, three parallax star layers that
tile in both directions, a rainbow wave that repeats every 640 px, a four-pixel rainbow rim, an eight-frame glint sheet,
and the scroller's boasts. [`Misc/title/title-elements.json`](../Misc/title/title-elements.json) places them and lists
the rainbow palette; [`Misc/title/scroller.txt`](../Misc/title/scroller.txt) holds one message per line.

Each image has an SVG master in [`workbench/title-elements/svg/`](../workbench/title-elements/svg/): change a colour,
a number or a letter shape there, rebuild, and the PNG follows. The lettering is drawn from this project's own
letter geometry ([`glyphs.mjs`](../workbench/title-elements/glyphs.mjs)); no font is involved. These are *elements*, not
the title screen: layout, motion, controls and reduced-motion behaviour belong to the title program (story 33.7).

[`reports/title-elements-composite.png`](reports/title-elements-composite.png) draws every layer once over black. It is a
fit check for a reviewer, not the title screen and not a visual approval: it has no menu, motion or input.

What a reference-matching pass would need, and why this slice does not do it: no image-generation capability is reachable
here. The only candidate, the Gemini CLI, on 2026-12-05 listed text models only in `models list`
(`gemini-2.5-pro`, `gemini-3.5-flash`, `gemini-3.1-flash-lite`) — no image model; there is no OpenAI image tool and no
API credential. Every earlier Epic 33 image arrived the same way: Jensen ran the OpenAI and Gemini chats himself and
supplied the files. Redrawing the approved still pixel for pixel is also not open to us — it is outside the CC0
dedication and was itself made from third-party footage and stems. So the honest choice is either an out-of-band
image-generation pass over the reference by Jensen, or a deliberate decision that a procedural lettering style is what
ships; either needs a human review of the result.

![Every title layer drawn once at 640×480](reports/title-elements-composite.png)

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
- **Release hygiene.** The same synth test checks every asset's size and hash against the manifest, that no asset has a
  third-party input, that no reference file (path or bytes) is in the release, and that the title cue shares no
  eight-interval note run with the supplied-stem MIDI on any channel.
- **Rebuild.** The test rebuilds every MIDI and WAV file from the scripts and compares bytes.
- **Title elements.** The wave's wrap column was compared with its neighbours (a difference no larger than between
  neighbouring interior columns); no star crosses a tile edge, so the star layers tile by construction; the composite was
  inspected by eye at 640×480.

**Not done, and not claimed:** nobody has listened to the cues yet. Level and loop correctness are measured, not
heard; the melodies, mix and instrument choices need a human ear before the audio is called finished creatively. The
title images are **not visually approved** and do not yet match the approved reference (see above). The PNGs were
rasterised with Chromium and are not asserted byte-for-byte from a rebuild (anti-aliasing can differ between Chromium
versions); their committed hashes are in the manifest.

## Rights and provenance

| Question | Answer |
| --- | --- |
| Creation method | Procedural. Music: hand-entered note/beat strings and chord lists in [`lib/cues.mjs`](../workbench/audio/lib/cues.mjs), written to Standard MIDI Files by [`lib/score.mjs`](../workbench/audio/lib/score.mjs). Effects: oscillators, shaped noise from a fixed-seed generator and envelopes in [`lib/sfx.mjs`](../workbench/audio/lib/sfx.mjs). Title images: SVG built by [`build-title-elements.mjs`](../workbench/title-elements/build-title-elements.mjs) from the project's own letter geometry and seeded star positions, rasterised with Chromium. |
| Tools and services | Claude (Anthropic) wrote the scripts and composed the cues in a coding session directed by Jensen Chappell; no generative audio or image model produced any asset bytes. Node.js runs the scripts. Chromium, driven by Playwright (a development dependency, never shipped), rasterises the SVG. The TK-16 SoundFont is used to *play* the MIDI and is not embedded in any file. |
| Applicable terms | Anthropic's [Commercial Terms of Service](https://www.anthropic.com/legal/commercial-terms) section B (read 2026-12-05) say the customer owns its Outputs and Anthropic assigns its rights in them. Which Anthropic terms govern the account this session used was not recorded here, so Jensen should confirm that the output assignment applies; the dedication below is made only "to the extent the project holds rights". Playwright and Chromium carry software licences for the software; neither claims rights in what it renders, on a reading of their licences that is not legal advice. |
| Inputs | None. No recording, sample, font, image, MIDI file or text from a third party was read into any asset. The only text is the starter concept's own boasts. |
| References looked at | The approved title still and the reference MIDI's file header (format and resolution) for direction only. The lettering is original geometry and was not traced; the reference's notes were not read when the cues were written, and the test above guards against shared melodic runs. |
| Modifications | None: every asset is an original, not an edit of another work. Levels were tuned by channel volume and velocity from measurements. |
| Release dedication | CC0 1.0 Universal, to the extent the project holds rights; see [`NOTICE.txt`](NOTICE.txt). Scripts are under the repository's MIT licence. |

### Why the approved recording is not released

The approved title animation, still and MIDI are [design references](../../../docs/design/basic-demo-title/README.md)
outside the CC0 dedication. The MIDI arranges supplied Flow Music stems with estimated lead lines, the still was made
from a screenshot of third-party software, and none of those source or tool terms has been verified for reuse. The
contract therefore asks for an original replacement rather than shipping different bytes under the approved name:
`Media/music/title.mid` and the lettering here are new works in the same energetic 136 BPM chiptune direction. They are
not the approved recording. The three reference files stay archived where they are and are listed under
`excludedFromRelease` in the manifest.

## Rebuilding

```bash
node media/basic-demo/workbench/audio/build-audio.mjs                    # MIDI and WAV (add --check to compare)
node media/basic-demo/workbench/title-elements/build-title-elements.mjs  # SVG, PNG and title data (needs Playwright's Chromium)
node media/basic-demo/music-sound-title/build-manifest.mjs               # manifest
node packages/synth/test/starter-audio-report.ts                         # level and loop measurements
node --test packages/synth/test/starter-audio.test.ts                    # the checks above
```

Per-cue loudness is set in [`workbench/audio/gains.mjs`](../workbench/audio/gains.mjs) from the measurements.
