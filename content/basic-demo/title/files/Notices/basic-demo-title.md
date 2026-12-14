# BASIC DEMO! title screen and music: licences and sources

This notice travels with the files of the `basic-demo-title` pack. It is copied into your project so your game keeps it when you package it.

**The title picture, its animation and its music are dedicated to the public domain under CC0 1.0 Universal by the game owner, Jensen Chappell, to the extent he holds rights in them.** This rests on his own confirmations: he made them with his own AI tooling (the still with OpenAI image generation, the animation with ChatGPT, the song on the Flow Music Plus plan), and he confirms that the applicable service terms permit the dedication. This project relies on those confirmations and records them as such. The licences and sources below cite only the specific provider statements recorded here; they do not set out the complete provider terms, they are not a warranty that no other rights exist, and the provider statements are recorded as background rather than independently verified. The start-up program that plays and controls the title is under the repository's MIT licence.

## Licences

- **CC0-1.0** (owner-dedication): Dedicated to the public domain under CC0 1.0 Universal by Jensen Chappell, owner of BASIC DEMO!, for the title still, the title animation (MP4) and the title music (MIDI), to the extent he holds rights in them. The basis is his own confirmations, recorded on 2026-12-06. Asked whether the material incorporates anyone else's artwork, music, templates, samples or tools, he answered verbatim: “all that was made by me and my AI tooling. so yes CC0 is fine”. Asked whether the Flow Music song was made on a paid or free plan, he answered verbatim: “Flow music plus plan”. In the Epic 33 session on the same day he further confirmed, in his own words relayed to the maintainers (not a transcript), that ChatGPT created the title MP4, that the applicable terms permit him to dedicate the title material under CC0, and that his CC0 grant stands for all of it, including the Flow Music Plus music. The project records these as owner confirmations and relies on them. This record cites only the specific provider statements quoted in the sources below; it does not set out the complete provider terms, does not adjudicate how they apply, and does not warrant that no other rights exist. The provider statements are recorded as background and have not been independently verified.
- **MIT** (mit-content): Game data and programs written for this project, under the repository's MIT licence.

## Sources

- **title-still** (ai-assisted, licence owner-dedication): The supplied still is cropped to the intact upper rainbow artwork for the video poster, without resampling or repainting it.
  - Tool: OpenAI image generation, run by Jensen Chappell; the playback poster is cropped with FFmpeg
  - Terms: OpenAI image generation produced the still from Jensen's own screenshot of the CORE window (https://www.youtube.com/watch?v=0emL2ACcBkk). OpenAI's individual Terms of Use and business Services Agreement, both effective 2026-01-01, assign OpenAI's interest, if any, to the user or customer. No copied third-party expression is identified in the result. The owner confirms (2026-12-06) that the applicable terms permit his CC0 dedication.
  - Inputs: docs/design/basic-demo-title/BASIC-DEMO-title.png (SHA-256 a650653306784ce9f31ab69a901eaca63dca8d8dce0c8d0b9cb42047d92d5d60)
- **title-animation** (ai-assisted, licence owner-dedication): The supplied MP4 is trimmed to the rainbow-framed artwork, which leaves out its painted title bar and menu, and re-encoded at the same picture scale, frame rate and length (H.264 and 160 kbps AAC) to make it a smaller download. The owner approved this version on 2026-12-14. Nothing is repainted.
  - Tool: ChatGPT, run by Jensen Chappell, who supplied the result as BASIC-DEMO-Classic.mp4; trimmed and re-encoded with FFmpeg
  - Terms: The title design record (docs/design/basic-demo-title/README.md) describes the video as combining the animated still, the starter concept's scroller and a TinySoundFont render of the MIDI with the CC0 TK-16 bank, with no Flow recording or CORE footage. That description is the project's record of the approved design; the project has not independently verified the MP4's composition. The owner confirms (2026-12-06) that ChatGPT created the MP4 and that the applicable terms permit his CC0 dedication; the prompts, model and generation date were not supplied.
  - Inputs: docs/design/basic-demo-title/BASIC-DEMO-Classic.mp4 (SHA-256 7e191e9835753bd96379d9d28a0b3d4b52b59b189737bae2dea7c4edf1d5489a)
- **title-music** (imported, licence owner-dedication): None. The file is a byte-for-byte copy, so its channel volumes (CC 7) and tempo (about 136 BPM) are as supplied.
  - Tool: Google Flow Music (https://www.flowmusic.app/song/b6055c90-ddf4-4c77-a763-cfb62ed0ab79), stems supplied by Jensen Chappell; the arrangement of them as MIDI is Jensen's
  - Terms: The MIDI is Jensen's arrangement of his supplied stems, with the lead and upper runs estimated from a shared stem. The owner answered verbatim that the song was made on the “Flow music plus plan”, meaning Flow Music Plus, the plan priced at $24 a month ($18 a month billed yearly) on flowmusic.app/pricing and included with Google AI Pro; it is not Google AI Plus, whose included Flow Music plan is Starter. Google's Google AI Pro help page lists “Commercial use rights” for Flow Music's Plus plan, and the Google Terms of Service (effective 2026-07-30) and Flow Music's FAQ say Google does not claim ownership of original generated content. An earlier project review also noted a Google restriction on using the services' output to develop machine-learning models. The owner confirms (2026-12-06) that his CC0 grant stands for the Flow Music Plus music and that the applicable terms permit it; the project relies on that confirmation and cites only the specific statements above rather than the complete provider terms.
  - Inputs: docs/design/basic-demo-title/Neon-Classic-Rebalanced.mid (SHA-256 e6a77e08651b40dc761a5ad3e6f1a8707bfaf3cf493e1c754212da26cfd0dfe4)
- **title-program** (manual, licence mit-content): The start-up program that overlays the live title menu and presents the game's shared Settings.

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

