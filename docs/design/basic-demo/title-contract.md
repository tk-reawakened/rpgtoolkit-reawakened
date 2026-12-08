# BASIC DEMO! title and music

**Released, with its media delivered on demand.** The owner's supplied artwork and music are the design, not references to replace. The title is the pack [`basic-demo-title`](../../../content/basic-demo/title/pack.json), in the release catalog and listed in `content/payload-index.json`. Its rights are recorded (see [Rights](#rights-and-related-work)): the media is dedicated under CC0 on the strength of the owner's recorded confirmations. The 44 MB MP4 is too large to embed in the editor's startup bundle, so it ships as a host payload under `dist/content/<pack id>/<path>`, copied by each host build after its size and SHA-256 are checked, and read only when the pack is installed ([release manifest](release-manifest.md#large-payloads-and-deferred-delivery)). The embedded module grew by about 1.6 MB (the manifest, notice and small files) rather than 60 MB. A host with the payload replaces the Demo item with the Demo plus the title, which sets `startupPrg = title.prg`; a host without it keeps the plain Demo. The pack is a library of resources and a program: it does not select itself as a game's start-up program, and choosing it belongs to the installer and integration lane.

## What the player sees

The supplied still is visible before playback. The four controls are stationary and available without waiting for media. After a pointer or key gesture, the native player starts the full [approved animation and mix](../basic-demo-title/README.md) together, including the upper rainbow, moving stars and scroller, and the note-reactive glints at 0:46. Only the presentation crop and scale change. It repeats as one 2:03 stream: neither rainbow is an independent loop and there is no duplicate MIDI voice. The title doesn't depend on a video frame arriving before engine controls work.

If the browser rejects playback because that gesture arrived before the movie was ready, the poster stays up and the live menu remains usable. A **Play** button (announced as **Play video**) appears in a reserved space next to Settings, without covering Settings or the artwork outside the menu row. It requests playback with a fresh gesture and disappears when the movie starts.

- **New Game** ends the title, stops the video and boots `home.brd` and its enter program.
- **Continue** is available only when the stock picker can list a name with the exact `saved/` prefix, a nonempty basename and the lowercase `.sav` suffix. The picker covers the art without taking the stream back to the beginning. Cancelling or a refused load returns to the title; a refused load explains that the save was left unchanged. A successful `load` returns `1` to the start-up calling thread, which exits immediately without clearing the restored board or its animations.
- **Settings** opens the Demo's own panel over the title, without restarting the video. It reads the [shared Settings model](../../spec/engine/accessibility.md#shared-settings-surface): Reduce Motion, Music Volume, Large Cursor, Focus Scale and Contrast. Activate toggles and choices to change them; **Quieter** and **Louder** adjust volume in the owner's steps, and **Reset to Defaults** uses the shared reset action. **Back** or cancel closes the panel and returns focus to Settings. The title and panel use the wider focus outline, large cursor bracket and high-contrast option as soon as they change, without changing hit targets or recoloring the source art. The panel has no separate preference store; changes carry into the game. Either the shared Reduce Motion option or the browser's system preference keeps the poster visible while the original mix can still play after a gesture.
- **Quit** asks the host to end the session and releases the backdrop. The host decides whether to close its window or return the player to its start.

The [author UI surface](../../spec/engine/accessibility.md#a11y-15) owns focus and keyboard, pointer and controller activation. The game fits the video to the whole 640×480 viewport without stretching or clipping the rainbow. The full-width crop is about 434 pixels tall, leaving about 23 pixels of black above and below because the aspect ratios differ. The four live buttons sit **over the video inside the rainbow** at x=16, 169, 322 and 475 and y=431. Settings is 77 pixels wide; the other three buttons are 148 pixels wide. All are 19 pixels tall and meet the target-spacing exception. The optional retry occupies the non-intersecting 66-pixel slot at x=404. The source window bar and everything beneath the rainbow, including the baked-in menu, are outside the crop.

The Settings panel sits above the fallback touch controls at 320×240. Its rows leave the visible direction, confirm and cancel buttons independently tappable.

## Project files

| File | Purpose |
|---|---|
| `Media/movies/basic-demo-classic.mp4` | The full original H.264/AAC source, byte-identical. The host plays its video and audio together without waiting. |
| `Media/movies/basic-demo-poster.png` | The matching upper art from the supplied still at source size, while video is not visible. |
| `Media/music/neon-classic-rebalanced.mid` | The original editable arrangement, byte-identical; not played in parallel with the MP4. |
| `Prg/title.prg` | Startup control overlay and [video backdrop](../../spec/engine/video-backdrop.md). |
| `Notices/basic-demo-title.md` | Sources and terms that travel with an exported game. |

`derive.mjs` verifies the SHA-256 of the owner's supplied still, MP4 and MIDI. It copies the MP4 and MIDI without transformation and crops the poster to the same source pixel rectangle as the video without resampling. The live controls share their drawing and hit targets. The supplied files are never edited.

The host fits source `(13,83,1228,832)` proportionately within logical `(0,0,640,480)`, keeping the entire border. With the main menu open, only the menu controls overlay the moving image; there is no panel or mask behind them. The former 15 fps threshold overlays are not a fallback: they left a faint stationary arc, drifted after the first loop and lost the stars, scroller and reactive glints. Native decoding avoids a decoded texture for each source frame. If a host cannot play the video, the controls still work but the host must not substitute another animation or cue.

## Assembling and checking the draft

The Demo main file keeps `initBoard = home.brd` and `initChar = rowan.tem`. A project that adds the title pack also sets `startupPrg = title.prg`. This uses the usual new-project, export and player paths (the tests assemble it the same way). The [opening pack](opening-contract.md) and the published Demo starter do not embed the title by default.

```sh
node tools/content/basic-demo-title/derive.mjs
node tools/content/basic-demo-title/author.mjs --check
node --test tools/content/test/title-pack.test.mjs
node --test tools/editor-vscode-test/test/starter-title.test.ts
pnpm exec playwright test basic-demo-title.spec.ts
```

The focused tests cover source hashes and catalog exclusion, the stationary row, the shared Settings actions and focus return, the rendered save picker, cancellation, success and refusal, and a normal export played in isolation. At 0:46 the browser proof compares the displayed image outside the four button rectangles, including the scroller and all sides of the rainbow, to a native frame from the original MP4. It also checks keyboard, controller and pointer navigation, gesture gating, audio, focus pause/resume, both sources of reduced motion, and the transition to the first board. Desktop and mobile share the video host and use their native browser codecs.

## Rights and related work

The owner confirmed on 2026-12-06 that all of these were made by him with his own AI tooling and that CC0 is fine, and that the Flow Music song was made on the “Flow music plus plan” (both verbatim in the [owner confirmation record](../basic-demo-title/README.md#sources-and-permitted-use)). In the Epic 33 session the same day he further confirmed that ChatGPT created the title MP4, that the applicable service terms permit him to dedicate the title material under CC0, and that his CC0 grant stands for all of it, including the Flow Music Plus music. These are **owner confirmations, recorded as such**; the project relies on them. This record cites only the specific provider statements quoted here, does not set out the complete provider terms and does not adjudicate how they apply; they are recorded as background and have not been independently verified. The still's OpenAI terms (individual and business, effective 2026-01-01) assign OpenAI's interest, if any, and no third-party expression is identified. Google lists commercial-use rights for Flow Music Plus and says it does not claim ownership of generated content; an earlier project review also noted a Google restriction on using the services' output to develop machine-learning models, which the owner's confirmation covers. The pack therefore records the licence as CC0-1.0 (owner dedication, to the extent he holds rights) for the still, animation and MIDI, and MIT for the program; every copy of the media remains byte-identical to the supplied files. The generation details for the MP4 (prompts, model, date) were not supplied and are not claimed.

PR [#4553](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4553) has seven independently useful non-title music cues and eighteen effects reconciled byte-for-byte in the released `content/library/starter-audio` pack. The cues are authored notes and chords and the effects are synthesized without samples; Anthropic's consumer and commercial terms assign Anthropic's interest, if any, to the user, and those files are covered by the project's existing dedication. The exact account route is recorded as unverified; that alone is not a restriction. Its procedural title and substitute `title.mid` are not part of this draft. The library's eighth cue is different in kind: `Media/music/title-theme.mid` is a byte-identical copy of this page's supplied MIDI under the owner's dedication recorded above, so the title music is reusable on its own while the Demo keeps playing it from the title pack. Leave the PR open until [#4750](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4750) is reviewed.
