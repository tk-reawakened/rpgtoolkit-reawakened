# Host video backdrop (proposed, pending owner review)

**Status: proposed (docs-first).** This page specifies an additive Reawakened seam so a game can present an approved video **underneath** engine-owned, usable UI. It does not change [playavi](../engine/rpgcode-functions.md) or any existing rule; the blocking full-screen player stays exactly as specified. No code implements this page yet; the implementation deltas are at the end.

## Why

The BASIC DEMO! title is a 2:03, 1254×1254, 30 fps H.264 video with its own audio mix (docs/design/basic-demo-title/README.md). Playing it through `playavi`/`playavismall` is unusable for a title: the command stops the game and its music, blocks until the end, cannot be skipped, and no script-drawn control can answer while it runs. Extracting every frame into an `.anm` is the other option and is unbounded: 3695 frames of the title art are about 2.6 GB decoded, and a host caches each decoded texture it has drawn. The title therefore needs a **presentation-only host surface**: the runner decodes and presents the video's own pixels and audio; `core` keeps running the deterministic game, the draw list and the author UI over it.

## Contract

`backdropVideo(string file [, object options]) -> void`

- `file` resolves in the project's `Media/` area like every other media reference (prefix and extension rules of [audio-media](audio-media.md#path-resolution)). Any host-supported video container is allowed; the runner decides what it can decode, as it does for audio codecs.
- `options`: `loop` (boolean, default `false`), `audio` (boolean, default `true`), `fit` (`"contain"` or `"cover"`, default `"contain"`), `mute` (boolean, default `false`).
- The call **never waits** and posts **one** host request `{ kind: "backdropVideo", asset, loop, audio, fit, mute }` in the normal request stream. Repeating the same values while a backdrop is active does nothing; different values replace it (the host stops the old video first).
- `backdropStop()` posts `{ kind: "backdropStop" }` and never waits. A script that ends, a `quitGame`, a game load, a board change caused by `load`, and `mainFile` all stop the active backdrop (see Lifecycle).
- Core stores **no** backdrop state, frame index, time, volume or asset: the request is presentation output like `quit` and `openUrl`, not a state section. Saves, state hashes, replays and goldens are byte-identical with or without a host that plays the video.

## Layers and input

| Plane | Owner | Content |
|---|---|---|
| 0 | runner | the video's own decoded pixels, scaled into the game rectangle by `fit` |
| 1 | core | the frame's draw list, including the author surface (`uiBegin`/`uiItem`/`uiEnd`) and every control |
| 2 | runner | the content window, letterbox margins and fallback controls |

- The runner presents Plane 0 only inside the **game rectangle** (Plane 1's logical rectangle scaled by the existing presentation rules); it never changes the logical size, camera or simulation coordinates.
- Plane 1 must be composited **over** Plane 0 with its own alpha: where the frame's draw list draws nothing, the video shows. A runner that cannot present an alpha Plane 1 must not implement this seam rather than painting the video opaque over the UI.
- Pointer, keyboard and gamepad input go to the engine exactly as without a backdrop. A pointer release over an author item still activates it; nothing about hit-testing changes. The runner must not put an interactive video element above the canvas.
- Audio: the video's own track plays through the host's audio path at the player's master volume when `audio` is true and `mute` is false, gated by the same user-gesture rule as engine audio (a video with audio never starts before the gesture). Engine music is independent: a game that uses the video's mix does not also start a music cue.

## Lifecycle

1. The request starts or replaces the backdrop at the next host frame. A two-frame grace is presentation timing only.
2. `backdropStop`, program end (`end`/`done`/`stop`), `quitGame`, `load`, `mainFile` and a board change caused by `load` stop it; stopping is silent and immediate.
3. A host that cannot decode the container or has no video surface **drops the request**, plays nothing and reports `host.backdrop-unsupported` (once per asset) as a located diagnostic; it must not substitute a still, a silent frame or a procedural animation.
4. A hidden document may pause presentation; a runner MUST NOT drive any simulation from video time.

## Determinism (G1, G3, G4)

- The seam is host presentation: `core` never reads video pixels, time or size, and no simulation step depends on them. The same inputs and seed produce the same state and draw list with or without playback; host video samples may differ between platforms, which is allowed here and is never promised in `core`.
- The draw list is still the only description of Plane 1. Accessibility trees, focus rings and activation claims are unaffected.
- A replay fixture records the `backdropVideo` request like any other host request; a recorder replaying it without a video surface is a valid replay (the backdrop is absent).

## Proof a delivery needs

- A runner-host proof (web at least) that the approved file plays while an author surface's items answer keyboard, pointer and gamepad, and that Plane 1 alpha lets the video show around drawn controls.
- A frame comparison at named times, including **0:46** (the note-reactive glints the owner called out) and the upper rainbow, between the approved MP4 decoded by the host and the supplied file's own frames (same asset hash), with no substitution.
- A headless proof that a program posting `backdropVideo`, drawing a surface, and activating an item produces the same state hash as the same program on a host that ignores the request.
- A proof that `end`, `quitGame` and `load` stop presentation, and that an unsupported host reports `host.backdrop-unsupported` once and runs the same simulation.

## Implementation delta (not yet done)

1. `packages/core/src/ports/requests.ts`: add `BackdropVideoRequest` and include it in `RunnerRequest`; `engine.ts`: emit it from the builtin without waiting (same pattern as `quit`), and stop on program end/quit/load.
2. A `backdropVideo`/`backdropStop` builtin beside the media commands; command catalogue and the function table row (docs already here).
3. `runner-harness`: answer the request with `null` (like `quit`) and expose the recorded requests so tests can assert them; a second session without a host proves the state-hash equality.
4. `runner-web`: a `<video>` element in Plane 0 under an alpha canvas, sized to the game rectangle, gesture-gated audio, start/stop on the requests, and documented codec limits; the existing `playavi` path is untouched.
5. Tests and proofs listed above; the title pack (currently `content-draft/basic-demo-title`, deliberately unembedded while its terms are unresolved) is the first consumer: its start-up program posts `backdropVideo("movies/BASIC-DEMO-Classic.mp4", { audio: true })`, draws only the panel and controls over it, and the draft carries the approved file under the same NOASSERTION record.

## Open questions for the owner

- `fit` for the approved 1254×1254 video in a 640×480 view: `contain` shows the whole approved frame with side margins; `cover` fills the view and crops. The title's own still uses a crop (art + panel), so the video may need its own `rect` option rather than a fit rule.
- Whether a host may start the video before the first engine frame while audio stays gated (the controls must be usable from the first frame either way).
- PWA/offline policy for the video asset if the title ever ships: it is data-bearing media and stays out of release embedding until its terms are recorded.
