# BASIC DEMO opening: licences and sources

This notice travels with the files of the `basic-demo-opening` pack. It is copied into your project so your game keeps it when you package it.

## Licences

- **CC0-1.0** (cc0-art): Artwork made for BASIC DEMO and dedicated to the public domain under CC0 1.0 to the extent the project holds rights in it (media/basic-demo/README.md).
- **MIT** (mit-content): Game data and programs written for this project, under the repository's MIT licence.
- **CC0-1.0** (project-dedication): Music and sound effects written for BASIC DEMO with Anthropic's Claude in coding sessions directed by Jensen Chappell, dedicated to the public domain under CC0 1.0 Universal only to the extent the project holds rights in them. Both Anthropic's Consumer Terms section 4 and Commercial Terms section B assign Anthropic's interest, if any, in outputs to the user or customer; which account's terms governed the sessions was not recorded, so the dedication is bounded to the extent held and is not a warranty that no other rights exist.

## Sources

- **interior-recipe** (procedural, licence cc0-art): PLACEHOLDER STUDY, not release art. Drawn by integer rules with fixed hashed texture and sliced into unique 32 by 32 tiles; no third-party image is used. Owner review (2026-12-05) found it does not visually match the Hero/Mum/Brookvale reference, so it must be replaced by reviewed interior art before the opening claims polished acceptance.
  - Tool: tools/content/basic-demo-opening/home-scene.mjs (this repository)
- **hero-mum-archive** (imported, licence cc0-art): None. Only the clips and frames this scene uses are included.
  - Terms: Copied unchanged from media/basic-demo. That folder records Jensen's corrected Hero and Mum directional sheets and an OpenAI image-generation study for Mum (OpenAI Terms of Use); generation details for the corrected sheets are not recorded there, so tool terms are not verified here.
  - Inputs: media/basic-demo/Misc/characters/hero, media/basic-demo/Misc/characters/mum, media/basic-demo/Bitmap/characters
- **authored-data** (procedural, licence mit-content): Layout, stats, collision and item data written from the opening contract.
  - Tool: tools/content/basic-demo-opening/author.mjs with the repository's board, character, item and tileset writers
- **authored-programs** (manual, licence mit-content): Supplied opening lines (Mum/Rowan and Destiny) are kept verbatim from the starter-game concept. Mum's lunch wording, the objective sentence and the optional banter are added production copy pending owner review; they assert no character identity, ancestry or appearance.
- **home-music** (procedural, licence project-dedication): None: a byte-for-byte copy of the starter library's quiet-interior cue, an original written for this project.
  - Tool: tools/content/starter-audio/lib/cues.mjs and score.mjs (hand-entered note/beat strings and chord lists), run by Node.js
  - Terms: Anthropic Consumer Terms section 4, https://www.anthropic.com/legal/consumer-terms, and Commercial Terms section B, https://www.anthropic.com/legal/commercial-terms (both assign Anthropic's interest, if any, in Outputs to the user or customer; the governing account was not recorded). No generative audio model produced any note. The TK-16 SoundFont plays the MIDI and is not embedded.
  - Inputs: content/library/starter-audio/files/Media/music/interior.mid (SHA-256 d1d8de375b5e4dfa827907dfe60334d1b49352b3cc4852f75f3a11d5555eec6b)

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

