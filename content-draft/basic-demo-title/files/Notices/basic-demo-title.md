# BASIC DEMO! title screen and music: licences and sources

This notice travels with the files of the `basic-demo-title` pack. It is copied into your project so your game keeps it when you package it.

**The title picture, its animation and its music are not CC0 and are not cleared for reuse by this notice.** They are the game owner's chosen creative work, made with third-party services. No licence grant is recorded for them. Before you share a game that contains them, establish the terms of the services named below; do not assume they are free to use, and do not assume they are not.

## Licences

- **NOASSERTION** (owner-supplied): Supplied to the project by Jensen Chappell as his chosen title screen and music for BASIC DEMO! (docs/design/basic-demo-title/README.md; owner clarification of 2026-12-05). They were made with third-party services from his own screenshot and supplied stems. No licence grant covering distribution, copying into creator projects, redistribution inside exported games, or installation by theme is recorded for them, and none is claimed here. They are outside the project's CC0 dedication unless their source and tool terms separately permit it. Missing terms are neither a grant nor a prohibition: each intended use stays unresolved until the terms are established from the service records.
- **MIT** (mit-content): Game data and programs written for this project, under the repository's MIT licence.

## Sources

- **title-still** (ai-assisted, licence owner-supplied): The picture is cropped to the rainbow-rimmed art and the stationary panel below it, which drops only the decorative desktop window title bar, and scaled once with Lanczos to 511 by 480 pixels so it fits the 640 by 480 view. No pixel of the upper art is repainted or recoloured. One small patch is made below it: the still draws New Game as the focused button, which would be stale once focus moves, so the same button is also cut without the focus mark, using the still's own Continue button style and its own label pixels moved to the centre.
  - Tool: OpenAI image generation, run by Jensen Chappell; cropped and scaled with ffmpeg by tools/content/basic-demo-title/derive.mjs
  - Terms: docs/design/basic-demo-title/README.md records that OpenAI image generation produced the still from Jensen's screenshot of the CORE window (https://www.youtube.com/watch?v=0emL2ACcBkk). The OpenAI terms that applied, and any rights in the screenshot's subject, are not verified here.
  - Inputs: docs/design/basic-demo-title/BASIC-DEMO-title.png (SHA-256 a650653306784ce9f31ab69a901eaca63dca8d8dce0c8d0b9cb42047d92d5d60)
- **title-animation** (imported, licence owner-supplied): One cycle of the rainbow rim (the video's first 212 frames, every second one, 106 pictures) and of the rainbow wave (the first 586 frames, every second one, 293 pictures) is cut with the same crop and scale as the still. A picture keeps a pixel only where it differs visibly from the still (and, for the wave, where colour is present); every other pixel is transparent. Kept pixels are the video's own. The scroller, star travel and the note-reactive glints are not carried.
  - Tool: The animation was supplied by Jensen Chappell as BASIC-DEMO-Classic.mp4; how it was animated is not recorded. Frames were read with ffmpeg by tools/content/basic-demo-title/derive.mjs
  - Terms: docs/design/basic-demo-title/README.md says the video combines the animated still, the starter concept's scroller and a TinySoundFont render of the MIDI with the CC0 TK-16 bank, with no Flow recording or CORE footage. The animation tool and its terms are not recorded and not verified here.
  - Inputs: docs/design/basic-demo-title/BASIC-DEMO-Classic.mp4 (SHA-256 7e191e9835753bd96379d9d28a0b3d4b52b59b189737bae2dea7c4edf1d5489a)
- **title-music** (imported, licence owner-supplied): None. The file is a byte-for-byte copy, so its channel volumes (CC 7) and tempo (about 136 BPM) are as supplied.
  - Tool: Google Flow Music (https://www.flowmusic.app/song/b6055c90-ddf4-4c77-a763-cfb62ed0ab79), stems supplied by Jensen Chappell; the arrangement of them as MIDI is Jensen's
  - Terms: docs/design/basic-demo-title/README.md says the MIDI is an arrangement of Jensen's supplied stems with the lead and upper runs estimated from a shared stem. Flow Music's terms for those stems are not verified here.
  - Inputs: docs/design/basic-demo-title/Neon-Classic-Rebalanced.mid (SHA-256 e6a77e08651b40dc761a5ad3e6f1a8707bfaf3cf493e1c754212da26cfd0dfe4)
- **title-derivation** (procedural, licence mit-content): The two animation documents that play the rainbow pictures, and one solid black square that dims a button that cannot be used.
  - Tool: tools/content/basic-demo-title/derive.mjs with the repository's animation writer
- **title-program** (manual, licence mit-content): The start-up program that draws the still, plays the music and animations and runs the four controls.

## Full MIT licence text (LICENSE, verbatim)

MIT License

Copyright (c) 2026 Jensen Chappell

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

