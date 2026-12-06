# BASIC DEMO! title screen and music: licences and sources

This notice travels with the files of the `basic-demo-title` pack. It is copied into your project so your game keeps it when you package it.

**The title picture, its animation and its music are not CC0 and are not cleared for reuse by this notice.** They are the game owner's chosen creative work, made with third-party services. No licence grant is recorded for them. Before you share a game that contains them, establish the terms of the services named below; do not assume they are free to use, and do not assume they are not.

## Licences

- **NOASSERTION** (owner-supplied): Supplied to the project by Jensen Chappell as his chosen title screen and music for BASIC DEMO! (docs/design/basic-demo-title/README.md; owner clarification of 2026-12-05). They were made with third-party services from his own screenshot and supplied stems. No licence grant covering distribution, copying into creator projects, redistribution inside exported games, or installation by theme is recorded for them, and none is claimed here. They are outside the project's CC0 dedication unless their source and tool terms separately permit it. Missing terms are neither a grant nor a prohibition: each intended use stays unresolved until the terms are established from the service records.
- **MIT** (mit-content): Game data and programs written for this project, under the repository's MIT licence.

## Sources

- **title-still** (ai-assisted, licence owner-supplied): Crop the decorative window bar and scale the supplied still once to 511 by 480. Separate the upper poster from the stationary panel by cutting whole rows; no repaint or recolour. The still draws New Game as focused, so a small alternate button uses the still's own Continue style and New Game label pixels when focus moves.
  - Tool: OpenAI image generation, run by Jensen Chappell; cropped and scaled with ffmpeg by tools/content/basic-demo-title/derive.mjs
  - Terms: docs/design/basic-demo-title/README.md records that OpenAI image generation produced the still from Jensen's screenshot of the CORE window (https://www.youtube.com/watch?v=0emL2ACcBkk). The OpenAI terms that applied, and any rights in the screenshot's subject, are not verified here.
  - Inputs: docs/design/basic-demo-title/BASIC-DEMO-title.png (SHA-256 a650653306784ce9f31ab69a901eaca63dca8d8dce0c8d0b9cb42047d92d5d60)
- **title-animation** (imported, licence owner-supplied): None. The pack carries the whole original MP4 byte for byte; the player crops and scales the display only.
  - Tool: The animation was supplied by Jensen Chappell as BASIC-DEMO-Classic.mp4; its animation tool is not recorded.
  - Terms: docs/design/basic-demo-title/README.md says the video combines the animated still, the starter concept's scroller and a TinySoundFont render of the MIDI with the CC0 TK-16 bank, with no Flow recording or CORE footage. The animation tool and its terms are not recorded and not verified here.
  - Inputs: docs/design/basic-demo-title/BASIC-DEMO-Classic.mp4 (SHA-256 7e191e9835753bd96379d9d28a0b3d4b52b59b189737bae2dea7c4edf1d5489a)
- **title-music** (imported, licence owner-supplied): None. The file is a byte-for-byte copy, so its channel volumes (CC 7) and tempo (about 136 BPM) are as supplied.
  - Tool: Google Flow Music (https://www.flowmusic.app/song/b6055c90-ddf4-4c77-a763-cfb62ed0ab79), stems supplied by Jensen Chappell; the arrangement of them as MIDI is Jensen's
  - Terms: docs/design/basic-demo-title/README.md says the MIDI is an arrangement of Jensen's supplied stems with the lead and upper runs estimated from a shared stem. Flow Music's terms for those stems are not verified here.
  - Inputs: docs/design/basic-demo-title/Neon-Classic-Rebalanced.mid (SHA-256 e6a77e08651b40dc761a5ad3e6f1a8707bfaf3cf493e1c754212da26cfd0dfe4)
- **title-derivation** (procedural, licence mit-content): One solid black square that dims a button that cannot be used.
  - Tool: tools/content/basic-demo-title/derive.mjs
- **title-program** (manual, licence mit-content): The start-up program that presents the supplied animation and mix beneath its stationary control panel.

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

