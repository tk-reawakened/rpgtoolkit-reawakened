# BASIC DEMO! title and music

**Draft, not released.** The owner's supplied artwork and music are the design, not references to replace. The draft title lives in [`content-draft/basic-demo-title`](../../../content-draft/basic-demo-title/pack.json), outside `content/` and the shipped catalog. It may be assembled explicitly with the Demo for review; its media is not offered to creators, bundled with the editor or enabled in normal starter installation while distribution terms are unresolved.

## What the player sees

The supplied still is visible before playback. The four controls are stationary and available without waiting for media. After a pointer or key gesture, the native player starts the full [approved animation and mix](../basic-demo-title/README.md) together, including the upper rainbow, moving stars and scroller, and the note-reactive glints at 0:46. Only the presentation crop and scale change. It repeats as one 2:03 stream: neither rainbow is an independent loop and there is no duplicate MIDI voice. The title doesn't depend on a video frame arriving before engine controls work.

- **New Game** ends the title, stops the video and boots `home.brd` and its enter program.
- **Continue** is available only when the stock picker can list a nonempty `saved/*.sav` name. The picker covers the art without taking the stream back to the beginning. Cancelling or a refused load returns to the title; a refused load explains that the save was left unchanged. A successful `load` returns `1` to the start-up calling thread, which exits immediately without clearing the restored board or its animations.
- **Settings** shows why it is unavailable until the shared Settings screen exists ([#1104](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1104)). Do not add a title-local preference store. The browser honours system reduced motion by showing the poster while the original audio remains gesture-gated; the shared in-game query ([#1102](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1102)) and Settings UI are separate.
- **Quit** asks the host to end the session and releases the backdrop. The host decides whether to close its window or return the player to its start.

The [author UI surface](../../spec/engine/accessibility.md#a11y-15) owns focus and keyboard, pointer and controller activation. The rectangles of the supplied buttons are New Game `(79,427,124,36)`, Continue `(214,427,114,36)`, Settings `(340,427,109,36)` and Quit `(459,427,100,36)`. When focus leaves New Game, the still's original New Game focus mark is covered with the unfocused button patch; the engine indicates the actual selection.

## Project files

| File | Purpose |
|---|---|
| `Media/movies/basic-demo-classic.mp4` | The full original H.264/AAC source, byte-identical. The host plays its video and audio together without waiting. |
| `Media/movies/basic-demo-poster.png` | Upper artwork from the supplied still, while video is not visible. |
| `Bitmap/title/title-panel.png` | Stationary panel and buttons from the same still. |
| `Bitmap/title/new-game-idle.png`, `Bitmap/title/dim.png` | Focus and unavailable-control artwork. |
| `Media/music/neon-classic-rebalanced.mid` | The original editable arrangement, byte-identical; not played in parallel with the MP4. |
| `Prg/title.prg` | Startup controls, panel and [video backdrop](../../spec/engine/video-backdrop.md). |
| `Notices/basic-demo-title.md` | Sources and terms that travel with an exported draft. |

`derive.mjs` first verifies the SHA-256 of the owner's supplied still, MP4 and MIDI. It copies the MP4 and MIDI without transformation. For the still it crops out the decorative window bar, scales the 1228×1154 composition once to 511×480 with Lanczos, then cuts whole rows for the 346-pixel poster and 134-pixel panel. The unfocused New Game button uses the supplied still's Continue border, expanded across the existing button, and New Game label pixels. The supplied files are never edited.

The host displays source pixels `(13,83,1228,832)` in the logical rectangle `(64,0,511,346)` behind engine drawing, with no overlay of the still's upper art. The former 15 fps threshold overlays are not a fallback: they left a faint stationary arc where the rainbow moved away, drifted 6.19/255 after the first loop, and lost the stars, scroller and reactive glints. Native decoding also avoids a decoded texture for each source frame. On a host that cannot play the video, the controls still work but the host must not substitute another animation or cue.

## Assembling and checking the draft

The Demo main file keeps `initBoard = home.brd` and `initChar = rowan.tem`. The explicitly assembled owner draft adds the title pack and sets `startupPrg = title.prg`. This uses the usual new-project, export and player paths. The [opening pack](opening-contract.md) and the published Demo starter do not embed the title.

```sh
node tools/content/basic-demo-title/derive.mjs
node tools/content/basic-demo-title/author.mjs --check
node --test tools/content/test/title-pack.test.mjs
node --test tools/editor-vscode-test/test/starter-title.test.ts
pnpm exec playwright test basic-demo-title.spec.ts
```

The focused tests cover source hashes and the catalog exclusion, stationary controls on the actual panel, the rendered save picker, cancellation, success and refusal, and a normal export played in isolation. The browser proof checks decoded 0:46 source pixels against the displayed upper art and tests decoded audio, gesture gating, reduced motion and the transition to the first board. Desktop and mobile share the video host and use their native browser codecs.

## Rights and related work

Jensen authorised public posting of the original design references. The draft records the still, MP4 and MIDI as `NOASSERTION`, not CC0. The [source record](../basic-demo-title/README.md#sources-and-permitted-use) names OpenAI image generation using the CORE-window reference, the Google Flow Music stems and the TinySoundFont render with the CC0 TK-16 bank. The animation tool and the applicable service terms are not verified. **The required release decision is a recorded determination of the service and source rights, plus Jensen's grant for distribution with the Demo, copying into creator projects, redistribution in exported games or theme installation as applicable.** This is neither clearance nor a finding of prohibition.

PR [#4553](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4553) has seven independently useful non-title music cues and eighteen effects reconciled byte-for-byte in `starter-audio`. Its procedural title and substitute `title.mid` are not part of this draft. Leave the PR open pending reconciliation in [#4750](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4750).
