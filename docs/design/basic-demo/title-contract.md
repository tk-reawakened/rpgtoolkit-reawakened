# BASIC DEMO! title screen and music contract

Status: **draft delivery boundary for story 33.7, not release content.** The pack lives in `content-draft/basic-demo-title`, outside `content/`, and is deliberately **not embedded** in `content/catalog.json` or the generated bundle: its supplied media has no recorded distribution terms, so nothing of it is distributed with the editor, even unwired. Written 2026-12-05 under Jensen's delegated inception authority. It refines the [production contract](starter-contract.md) and does not change a decision recorded there; where this page is more specific it binds the implementation.

## In plain words

The Demo's first screen is meant to be the owner's own title: his still, his rainbow animation and his music. A **draft, unreleased** content pack (`content-draft/basic-demo-title`) holds the picture, two short animation loops cut from his video, the MIDI, and a start-up program that draws them and runs four buttons on the buttons the still already draws. The still is not re-drawn or recoloured (one scale into the 640×480 view), and the music is the supplied MIDI byte for byte. The **motion is not exact**: the loops are 15 fps samples with a change threshold, so faint remains of the still's arc can show beside the source arc and the loops drift after the first pass; the scroller travel, star travel and note-reactive glints are not carried. Exact playback needs the [host video backdrop](../../spec/engine/video-backdrop.md) seam (proposed, not implemented) or a bounded full-frame store, which is measured below and not available today.

The controls are usable from the first frame and never move. New Game starts the Demo's first board, Continue lists saved games and loads the chosen one through the ordinary `load`, Settings is visibly unavailable until the shared settings screen exists, and Quit asks the host to close the game. The upper rainbow is the one thing measured against the approved animation — currently an approximation (rim mean 0.22/255 over the first cycle at source frames, drift 6.19/255 when the loop repeats, ghosting where the threshold drops vacated pixels); it is **not** yet an exact reproduction. The lower panel and its buttons are the playable part and are not compared pixel for pixel.

Reduced motion is **not implemented yet**: the engine has no `a11yPref` command and no reduced-motion preference (`#1102`, `#1104`). The title therefore always animates, and the exact change to make when that provider lands is recorded below. Nothing here invents a title-local preference store: the production contract forbids one.

The rights of the owner's supplied work are **unresolved and unresolved is not a finding either way**. The pack records the real sources and their missing terms instead of asserting a clearance or a prohibition, and the supplied files are never edited.

The native playback cutover is specified in [Host video backdrop](../../spec/engine/video-backdrop.md#basic-demo-title): keep the approved video and mix intact, move the upper art behind the normal draw list, and draw the stationary panel above it. The transient backdrop is not a save field. All of the original pixels within the art crop—including where the rainbow has moved away—come from the same source track at its original cadence. Do not retain the extracted loops as a fallback.

## The pack (draft, not released)

`content-draft/basic-demo-title/` — id `basic-demo-title`, kind `library`, version `1.0.0` ([pack.json](../../../content-draft/basic-demo-title/pack.json)). `tools/content/generate.mjs` scans `content/`, so this draft is never embedded and never in the catalog; enabling it for release is a separate decision after the terms in Rights are recorded. It is a library pack, not a `demo` pack, because only one pack may set the game's launch fields and those stay with the Demo pack (the integration lane). Its files:

| Path | What it is |
|---|---|
| `Bitmap/title/title-base.png` | The chosen still, cropped and scaled once to 511×480 (see Derivation). |
| `Bitmap/title/rainbow-rim/rainbow-rim-000…105.png` | One cycle of the rainbow rim, 106 pictures at 15 frames per second. |
| `Bitmap/title/rainbow-wave/rainbow-wave-000…292.png` | One cycle of the rainbow wave, 293 pictures at 15 frames per second. |
| `Misc/title/rainbow-rim.anm` | Plays the rim cycle: 4 ticks per picture, looping. |
| `Misc/title/rainbow-wave.anm` | Plays the wave cycle: 4 ticks per picture, looping. |
| `Bitmap/title/new-game-idle.png` | The New Game button without the still's focus mark (see Controls). |
| `Bitmap/title/dim.png` | One solid black square for dimming a control that cannot be used. |
| `Media/music/neon-classic-rebalanced.mid` | The chosen music, byte-for-byte the supplied MIDI. |
| `Prg/title.prg` | The start-up program: picture, music, motion and the four controls. |
| `Notices/basic-demo-title.md` | The licences and sources that travel with the game. |

Rebuild and check with:

```bash
node tools/content/basic-demo-title/derive.mjs            # media from the supplied files
node tools/content/basic-demo-title/author.mjs --check     # manifest and notice match the files
node tools/content/basic-demo-title/verify-rainbow.mjs      # compare the rainbow with the animation
node --test tools/content/test/title-pack.test.mjs          # provenance
node --test tools/editor-vscode-test/test/starter-title.test.ts  # the runtime, controls and export
```

`derive.mjs` records the supplied inputs' SHA-256. A changed input is a new owner decision, not a rebuild, and the tool refuses it.

## Launch wiring (precise delta for integration; not applied while the pack is draft)

The Demo's main file selects the title as its start-up program and keeps the opening's board and character:

```
startupPrg = "title.prg"     // from Prg/title.prg in this pack
initBoard  = "home.brd"      // unchanged, from basic-demo-opening
initChar   = "rowan.tem"     // unchanged
```

New Game ends the start-up program, so the engine boots `home.brd` and its enter program as today. Because only one pack may set a start, integration either (a) folds the title's files into the Demo pack and sets `startupPrg`, or (b) builds the demo starter as a composite of the opening and title packs with `startupPrg` set. `tools/editor-vscode-test/test/starter-title.test.ts` already composes (b) from the disk catalog and proves create → boot → New Game → export → isolated replay; enabling it in `STARTER_DEFINITIONS` is the release step, gated on moving the pack into `content/` and clearing the rights question.

## Derivation

Everything under `content-draft/basic-demo-title/files/` is made by `tools/content/basic-demo-title/derive.mjs` from the three supplied files in [docs/design/basic-demo-title](../basic-demo-title/README.md), which are never edited:

- **The still.** Cropped to the rainbow-rimmed art and the stationary panel below it — the decorative desktop window title bar above it is dropped, which the production contract permits — and scaled once, Lanczos in RGB, from 1228×1154 to 511×480 so it fills the 640×480 view's height and sits 64 pixels in from each side. No pixel of the upper art is repainted or recoloured; the single scale is the only change, and it is the smallest one that fits the fixed view.
- **The two rainbow cycles.** The rim animates every 212 video frames (about 7.07 s) and the wave every 586 (about 19.5 s); one cycle of each is cut with the same crop and scale as the still. Every other source frame is kept (15 fps), so each played picture is a source frame exactly: 106 rim pictures and 293 wave pictures, 4 ticks each (the rim's 424 ticks and the wave's 1172 are the video's own durations). A picture keeps a pixel only where it differs from the still by at least 8 levels of 255 (and, in the wave band, where either image is coloured), so the still shows through unchanged elsewhere. Transparent pixels are zero alpha and the key colour, so a keying renderer and a blending one agree. Half the source rate is a deliberate trade: every frame at 30 fps would double the pack, which is embedded in every editor build.
- **The idle New Game button.** The still draws New Game as the focused control. A menu whose focus moves cannot leave that mark on one button, so the same button is also cut without it: the still's own Continue button style widened by repeating one of its middle columns, and the still's own label pixels moved left to the centre.
- **The music.** Copied byte for byte, with its tempo and channel-volume messages (CC 7) intact.
- **The animation documents.** Written with the repository's animation writer; they only place the pictures.

What is **not** carried, and why: the boast scroller's travel, the stars' travel and the glints that follow note starts. The scroller does not repeat inside the 2:03 video, so carrying it would need every frame of the whole clip, and the stars and glints move by a few pixels that the still already shows. Their absence keeps the still's first boast line static and the composition complete; it is a reduction of motion, not of the owner's picture, rainbow or music.

## Controls

`Prg/title.prg` publishes one author surface (`uiBegin`/`uiItem`/`uiEnd`) every frame on the four rectangles the still draws: New Game (79, 427, 124×36), Continue (214, 427, 114×36), Settings (340, 427, 109×36) and Quit (459, 427, 100×36). The engine owns focus, pointer hit-testing and the accessibility tree; keyboard, controller and pointer therefore agree from the first frame. The buttons never move and no message box precedes them.

- **New Game** ends the program; the engine starts `home.brd` and its enter program. The title music stops first.
- **Continue** is enabled when `savelist()` lists at least one candidate and disabled with the reason printed under the button when it does not. Only a name the stock picker will list — `saved/` + a non-empty name + `.sav` — enables Continue; `slot.sav.bak` does not. A listed name is not a validity check: the stock `dirsav` picker lists the saves (with the title's pinned layers hidden for the picker and restored after it), and the chosen one goes through the ordinary `load`. A **successful** load returns `1` to the calling thread over the restored game, and the title calls `end()` at once so no cleanup runs on the restored drawing or animations; a refusal returns `0`, leaves the live game untouched, says so on the still and keeps the title usable. Saves are never deleted, and nothing loads a save merely to test it.
- **Settings** is disabled and says why until story 34.7's presentation-independent settings surface exists (`#1104`); it must then invoke that surface, not a stock screen.
- **Quit** calls `quitGame()`, which posts the host's quit request; a browser page that cannot close itself leaves the title usable.
- **Selection.** While New Game has focus the still's own focused button is shown. As soon as focus moves, `new-game-idle.png` replaces that one rectangle so there is never a stale second selection; the engine's ring marks the control that has focus.

## Reduced motion, and the provider it waits for

The production contract says title scripts read the shared preference and that a title-local preference store is prohibited. This build has no such query: `a11yPref` is documented in [rpgcode-functions](../../spec/engine/rpgcode-functions.md) but `packages/core` contains no such command, and no reduced-motion state exists (`#1102` owns the read-only bindings, `#1104` the preference state and Settings surface). Calling it today raises `unknown.command` on every frame, so the program does not call it.

When `#1102` lands, the exact change is one block at the top of `Prg/title.prg`:

```
if (a11yPref("reduceMotion") == "on")
{
    showpinnedanimation(rim, false)
    showpinnedanimation(wave, false)
}
```

and the same check inside the loop (about four lines) so a preference changed while the title is open takes effect. Nothing else changes: the still is a complete composition, the controls do not move, and the still shows the wave's first position. This remains an explicit blocker for story 33.7's acceptance, not a fallback.

## Known fidelity gaps (open, not claimed complete)

Independent review of the first delivery rejected two things, both correct:

1. **Ghosting.** The overlay keeps only pixels differing by ≥8/255 (and coloured pixels in the wave band). Where the source wave has left a pixel that differs by less, the still's rainbow shows through, so a faint duplicate of the still's arc survives beside the source arc. Reviewers asked for the **full wave footprint including vacated pixels** from source pixels. The fix is to store the whole band/ring opaquely (no threshold); that is measured but not shipped here because of (2).
2. **Duration and memory.** The supplied animation is 3695 frames at 30 fps (123.17 s). Exactness for the full duration therefore needs every source frame:
   - full art (511×346): 3695 × 707,224 B ≈ **2.6 GB** decoded;
   - the wave band alone (499×65): 3695 × 129,740 B ≈ **479 MB** decoded;
   - lossless PNG bytes for the full art are hundreds of MB.
   Every host keeps a decoded texture for each asset it has drawn (`liveTextureProvider` caches by asset), so frames are not evictable today. A bounded solution needs decode-on-demand with an eviction bound in the runners plus a pack of the size above; that is a runner and distribution change, not a content tweak. The current pack ships 399 frames (106 rim at 15 fps, 293 wave at 15 fps) ≈ **107.7 MiB** decoded per copy and loops each cycle, which drifts by 6.19/255 after the first pass because the source is not perfectly periodic. The scroller's travel, the stars' travel and the note-reactive glints are therefore also not carried: their exact form has the same per-frame cost, and any in-engine re-rendering would substitute the owner's lettering.
3. **Startup.** The wiring above is a tested delta, not applied, because release embedding is gated on rights.

These are recorded as open gaps for story 33.7; the pack is **not** claimed to be the exact full video.

## What is proven

`tools/content/basic-demo-title/verify-rainbow.mjs` compares the composed title with the supplied video at source frames (`ffmpeg` required). Measured 2026-12-05 on ffmpeg 9.1:

| Band | Mean difference (of 255) | Worst |
|---|---|---|
| Rainbow rim, first cycle | **0.22** | 7 |
| Rainbow wave band | **0.48** | 7 |
| Rim after the loop repeats | 6.19 | — |
| Rest of the picture (reported only) | 7.55 | — |

The rim is not perfectly periodic upstream (its best 211–213-frame lags differ by about 0.1 levels), so later passes repeat the nearest 212-frame window and drift by those few levels; the first pass is the video's own pixels wherever they differ from the still by 8 levels or more. The "rest" figure is the scroller, stars and glints that are not carried.

`tools/editor-vscode-test/test/starter-title.test.ts` proves through the real runtime: the wizard writes the title pack with verified hashes, the composed 640×480 art is exactly the still with the animation frame the state reports over it (zero differing pixels above the button band), the rim advances, the chosen MIDI plays looping at its own 7359 ticks, the four surface rectangles sit on the still's drawn buttons, New Game reaches `home.brd` and the opening, a valid Continue restores the save, a corrupt one is refused with the reason and no deletion, Quit leaves the title usable, and the ordinary export's own bytes play the title in isolation with the notice and the supplied MIDI and without the MP4 or any substitute cue.

## Rights

The still, the animation and the MIDI are recorded as `NOASSERTION` (pack licence `owner-supplied`): Jensen's chosen work, made with OpenAI image generation, an unrecorded animation tool and Google Flow Music stems, with the CORE-window screenshot as a reference. No grant is recorded for distribution with the Demo, copying into creator projects, redistribution inside exported games, or theme installation, and none is asserted; the files are outside the project's CC0 dedication. What would resolve each use is a recorded statement of the applicable service terms plus Jensen's grant for that use. Until then the pack is not offered as CC0 reusable library content, and this contract neither assumes clearance nor declares the work unusable.

The title does **not** use PR #4553's procedural title elements or its substitute `Media/music/title.mid`; those are studies. #4553's independently useful seven music cues and eighteen effects are original CC0-to-the-extent-held work and belong in a library pack (story 33.6), not in place of the owner's title music.

## Open items

- `#1102` / `#1104` — the reduced-motion query and the shared settings surface (blocker for the reduced-motion clause and for Settings).
- `#4553` — the 33.6 draft: its seven non-title cues and eighteen effects now ship as the `starter-audio` library pack (byte-identical, regenerated from `tools/content/starter-audio`), and its title elements and substitute `title.mid` are superseded. The draft can close once this branch integrates.
- `#4385` — story 33.7 acceptance (this pack plus the launch wiring above).
- The function table's `void load(string file)` row still differs from the save contract's `1`/`0`; the engine **does** return `1` on a startup-program success and `0` on failure, proven in the exact title flow (a probe that changed the main file changed the game identity and misread a missing blob as a refusal). [[#4756](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4756) was closed as an invalid diagnosis; the table row is a docs nit only.]

## References

- [Approved title reference](../basic-demo-title/README.md) — the owner's still, MP4 and MIDI, and their recorded sources.
- [Production contract](starter-contract.md) — settled direction, presentation, and the rights rule.
- [Opening scene contract](opening-contract.md) — the board New Game starts.
- [Producer boundary](release-manifest.md) — packs, manifests and the installer.
- [Animation format](../../spec/formats/animation.md) — the `.anm` layout these clips use.
- [Author UI surface](../../spec/engine/accessibility.md#a11y-15) — `uiBegin`/`uiItem`/`uiEnd`.
