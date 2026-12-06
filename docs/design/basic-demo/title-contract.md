# BASIC DEMO! title and music

**Draft, not released.** The owner's supplied artwork and music are the design, not references to replace. The draft title lives in [`content-draft/basic-demo-title`](../../../content-draft/basic-demo-title/pack.json), outside `content/` and the shipped catalog. It may be assembled explicitly with the Demo for review; its media is not offered to creators, bundled with the editor or enabled in normal starter installation while distribution terms are unresolved.

## What the player sees

The supplied still is visible before playback. The four controls are stationary and available without waiting for media. After a pointer or key gesture, the native player starts the full [approved animation and mix](../basic-demo-title/README.md) together, including the upper rainbow, moving stars and scroller, and the note-reactive glints at 0:46. Only the presentation crop and scale change. It repeats as one 2:03 stream: neither rainbow is an independent loop and there is no duplicate MIDI voice. The title doesn't depend on a video frame arriving before engine controls work.

If the browser rejects playback because that gesture arrived before the movie was ready, the poster stays up and the live menu remains usable. A **Play video** button temporarily occupies the disabled Settings slot and requests playback with a fresh gesture. It disappears when the movie starts, revealing Settings again. It does not obscure any part of the art outside the existing menu.

- **New Game** ends the title, stops the video and boots `home.brd` and its enter program.
- **Continue** is available only when the stock picker can list a name with the exact `saved/` prefix, a nonempty basename and the lowercase `.sav` suffix. The picker covers the art without taking the stream back to the beginning. Cancelling or a refused load returns to the title; a refused load explains that the save was left unchanged. A successful `load` returns `1` to the start-up calling thread, which exits immediately without clearing the restored board or its animations.
- **Settings** shows why it is unavailable until the shared Settings screen exists ([#1104](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1104)). Do not add a title-local preference store. The browser honours system reduced motion by showing the poster while the original audio remains gesture-gated; the shared in-game query ([#1102](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1102)) and Settings UI are separate.
- **Quit** asks the host to end the session and releases the backdrop. The host decides whether to close its window or return the player to its start.

The [author UI surface](../../spec/engine/accessibility.md#a11y-15) owns focus and keyboard, pointer and controller activation. The game fits the video to the whole 640×480 viewport without stretching or clipping the rainbow. The full-width crop is about 434 pixels tall, leaving about 23 pixels of black above and below because the aspect ratios differ. The four live buttons sit **over the video inside the rainbow**, directly beneath the scrolling words, at x=16, 169, 322 and 475 and y=431 (148×19 each). Their centers are separated by 153 pixels, so the short row meets the target-spacing exception. The source window bar and everything beneath the rainbow, including the baked-in menu, are outside the crop.

## Project files

| File | Purpose |
|---|---|
| `Media/movies/basic-demo-classic.mp4` | The full original H.264/AAC source, byte-identical. The host plays its video and audio together without waiting. |
| `Media/movies/basic-demo-poster.png` | The matching upper art from the supplied still at source size, while video is not visible. |
| `Media/music/neon-classic-rebalanced.mid` | The original editable arrangement, byte-identical; not played in parallel with the MP4. |
| `Prg/title.prg` | Startup control overlay and [video backdrop](../../spec/engine/video-backdrop.md). |
| `Notices/basic-demo-title.md` | Sources and terms that travel with an exported draft. |

`derive.mjs` verifies the SHA-256 of the owner's supplied still, MP4 and MIDI. It copies the MP4 and MIDI without transformation and crops the poster to the same source pixel rectangle as the video without resampling. The live controls share their drawing and hit targets. The supplied files are never edited.

The host fits source `(13,83,1228,832)` proportionately within logical `(0,0,640,480)`, keeping the entire border. Only the four button rectangles overlay the moving image; there is no panel or mask behind them. The former 15 fps threshold overlays are not a fallback: they left a faint stationary arc, drifted after the first loop and lost the stars, scroller and reactive glints. Native decoding avoids a decoded texture for each source frame. If a host cannot play the video, the controls still work but the host must not substitute another animation or cue.

## Assembling and checking the draft

The Demo main file keeps `initBoard = home.brd` and `initChar = rowan.tem`. The explicitly assembled owner draft adds the title pack and sets `startupPrg = title.prg`. This uses the usual new-project, export and player paths. The [opening pack](opening-contract.md) and the published Demo starter do not embed the title.

```sh
node tools/content/basic-demo-title/derive.mjs
node tools/content/basic-demo-title/author.mjs --check
node --test tools/content/test/title-pack.test.mjs
node --test tools/editor-vscode-test/test/starter-title.test.ts
pnpm exec playwright test basic-demo-title.spec.ts
```

The focused tests cover source hashes and catalog exclusion, the stationary row, the rendered save picker, cancellation, success and refusal, and a normal export played in isolation. At 0:46 the browser proof compares the displayed image outside the four button rectangles, including the scroller and all sides of the rainbow, to a native frame from the original MP4. It also checks keyboard, controller and pointer navigation, gesture gating, audio, focus pause/resume, reduced motion, and the transition to the first board. Desktop and mobile share the video host and use their native browser codecs.

## Rights and related work

Jensen authorised public posting of the original design references. The draft records the still, MP4 and MIDI as `NOASSERTION`, not CC0. The [source record](../basic-demo-title/README.md#sources-and-permitted-use) names OpenAI image generation using the CORE-window reference, the Google Flow Music stems and the TinySoundFont render with the CC0 TK-16 bank. The animation tool and the applicable service terms are not verified. **The required release decision is a recorded determination of the service and source rights, plus Jensen's grant for distribution with the Demo, copying into creator projects, redistribution in exported games or theme installation as applicable.** This is neither clearance nor a finding of prohibition.

PR [#4553](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4553) has seven independently useful non-title music cues and eighteen effects reconciled byte-for-byte into the draft-only `content-draft/starter-audio` pack, which is deliberately outside the release catalog and embedded module because its governing account terms are not recorded. Its procedural title and substitute `title.mid` are not part of this draft. Leave the PR open pending reconciliation in [#4750](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4750).
