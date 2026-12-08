# Host video backdrop

A game can play a video behind its own controls without waiting for the video. This is a Reawakened presentation feature; it does not change the blocking `playavi` or `playavismall` commands.

## Commands

<a id="commands"></a>

`backdropVideo(string file [, object options]) -> void` presents a video beneath the game's drawing. `file` and `poster` are looked up in the active project's indexed Media folder; the explicit `Media/` prefix is optional. A missing video reports `host.backdrop-unsupported` once per asset, and a missing optional poster does not prevent playback. The host chooses how to decode the original container. The options object accepts:

| Option | Default | Meaning |
|---|---|---|
| `loop` | `0` | `1` repeats the whole video, with its own audio, after the end. At `0` the last frame stays visible until stopped. |
| `audio` | `1` | `0` plays without sound; `1` uses the original audio track, not an engine music voice. |
| `fit` | `"contain"` | `"contain"` fits the source inside the destination without distortion; `"cover"` fills it, clipping at its edges. |
| `rect` | whole logical screen | `{x,y,w,h}` in logical game pixels; the destination is clipped to the game rectangle. |
| `crop` | whole video | `{x,y,w,h}` in source pixels; selects an area from every decoded frame, before fitting it. A source crop outside the decoded image is not presented. |
| `poster` | none | A project Media image shown in the destination until the first playing frame or while the host suppresses motion. The poster shows the already-cropped composition and is not cropped again. |
| `retry` | runner-chosen placement | `{x,y,w,h}` in logical game pixels for the browser's playback retry button. Use an area reserved by the game's controls so the retry does not cover the art or other actions. |

Flags are RPGCode numbers `0` or `1`. Rectangles use nonnegative whole coordinates and positive whole sizes. Wrong types, unrecognized options and invalid rectangles report a located argument error without changing presentation. The command never waits. Repeating the same declaration from the same thread does not reload or rewind it. A different declaration replaces it. `backdropStop()` immediately removes the current backdrop, including its audio, and never waits.

## Lifetime and presentation

- One backdrop at a time. It belongs to the issuing thread, and disappears at thread completion, successful game load/recovery, `mainFile`, quit or session close. A failed load does not change it. If a script wants a static picture during a modal, it may draw one over the backdrop and clear it afterward without restarting the source.
- The runner reads a plain, read-only declaration from the engine. Active presentation is not a save field or part of the draw list; the deterministic command effect is recorded in the normal VM audit, including where the audit is saved or hashed. No video pixels, media metadata, playhead time, or result are sent back to the simulation. With the same input, a runner without a video surface gets the same game state and draw list.
- The native video covers only its destination in the game rectangle. It is below the normal draw list, including author UI, text, focus indicators and modal canvases. Only transparent game pixels reveal it. The video itself cannot take focus, accept pointer input or appear as another control in the accessibility tree. Margins and presentation scale are unchanged.
- A runner need not decode any frames in advance or store a texture per frame. Browser-based players use one inline native video stream and release its source on replacement/stop. Asset reads and decoder initialization do not stall engine ticks. A runner without an alpha-capable presentation surface or with an unreadable/undecodable asset reports `host.backdrop-unsupported` once per asset and does not substitute another video.
- Sound never starts before the player's pointer/key gesture. An audible source starts from its beginning after that gesture to keep music and motion together. It follows the game's master and music volume. A headless runner has no audio. When either the [shared Reduce Motion preference](accessibility.md#shared-settings-surface) or the browser's system reduced-motion preference is on, the poster stays visible; the same source can play its audio after the gesture. Turning the shared option off cannot override a system preference for reduced motion.
- A browser may deny `play()` when the player's gesture happened before the movie was ready. In that case the poster and game controls stay usable; the host offers a keyboard- and pointer-activatable **Play video** button that directly requests playback in that gesture. If the author declares a `retry` rectangle, the host fits the button entirely inside it. It takes precedence over fallback touch controls only where they overlap it. Gestures that start on the button never reach gameplay. A game press is cancelled when the pointer crosses the button, even if the host still directs the touch events to the starting element or the pointer returns to the original game action before release. The button goes away when playback starts or the backdrop is removed. If it had focus when playback started, focus returns to the game's focusable canvas.
- A browser pauses image and sound when the game window loses focus or its document becomes hidden, even if ticking is suspended. Returning to the visible, focused player resumes the same media position subject to the gesture and reduced-motion rules; a completed, non-looping clip stays completed.

## BASIC DEMO! title

The [approved MP4](../../design/basic-demo-title/README.md) already contains the whole 30 fps rainbow, stars, scroller, glints and mix in sync. Use its unchanged bytes, not extracted loops or simultaneously played MIDI. Fit the original upper rectangle `(13,83,1228,832)` to the whole logical game screen with aspect ratio preserved: the complete rainbow rim stays visible and neither the window bar nor the baked lower buttons enter the crop. The live controls overlay the video just beneath the scrolling words, inside the rainbow border. Black bars are allowed only where the aspect ratio requires them. The supplied still supplies a matching poster. This composition is released with the title pack under the owner's recorded CC0 dedication; the [title contract](../../design/basic-demo/title-contract.md#rights-and-related-work) records the rights and provider caveats.

A delivery needs a native-player proof of the source playing while author controls answer, a frame check including 0:46 and a check that navigation removes the backdrop without changing save or board behavior. No frame-size or decoder assumptions belong in core.
