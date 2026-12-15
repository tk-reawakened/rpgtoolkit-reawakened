# BASIC DEMO! music and sound effects: licences and sources

This notice travels with the files of the `starter-audio` pack. It is copied into your project so your game keeps it when you package it.

Eight of the nine music cues and all eighteen sound effects are original work written for this project and dedicated under CC0 1.0 to the extent the project holds rights. The ninth cue, `title-theme.mid`, is the owner's supplied title music, copied byte for byte, and is dedicated under CC0 1.0 by the owner himself, to the extent he holds rights in it; the Demo's title pack carries the same file.

## Licences

- **CC0-1.0** (project-dedication): Music and sound effects written for BASIC DEMO with Anthropic's Claude in coding sessions directed by Jensen Chappell, dedicated to the public domain under CC0 1.0 Universal only to the extent the project holds rights in them. Both Anthropic's Consumer Terms section 4 and Commercial Terms section B assign Anthropic's interest, if any, in outputs to the user or customer; which account's terms governed the sessions was not recorded, so the dedication is bounded to the extent held and is not a warranty that no other rights exist.
- **CC0-1.0** (owner-dedication): Dedicated to the public domain under CC0 1.0 Universal by Jensen Chappell, owner of BASIC DEMO!, for the title still, the title animation (MP4) and the title music (MIDI), to the extent he holds rights in them. The basis is his own confirmations, recorded on 2026-12-06. Asked whether the material incorporates anyone else's artwork, music, templates, samples or tools, he answered verbatim: “all that was made by me and my AI tooling. so yes CC0 is fine”. Asked whether the Flow Music song was made on a paid or free plan, he answered verbatim: “Flow music plus plan”. In the Epic 33 session on the same day he further confirmed, in his own words relayed to the maintainers (not a transcript), that ChatGPT created the title MP4, that the applicable terms permit him to dedicate the title material under CC0, and that his CC0 grant stands for all of it, including the Flow Music Plus music. The project records these as owner confirmations and relies on them. This record cites only the specific provider statements quoted in the sources below; it does not set out the complete provider terms, does not adjudicate how they apply, and does not warrant that no other rights exist. The provider statements are recorded as background and have not been independently verified.
- **MIT** (mit-documents): The generator scripts and metadata in this repository are under the repository's MIT licence.

## Sources

- **composed-cues** (procedural, licence project-dedication): None: every cue is an original written for this project. At the owner's request (2026-12-14) game-over.mid takes the title theme's key, tempo, instruments and gestures, but copies none of its notes. Levels were set by channel volume (CC 7) and velocity from measurements; see gains.mjs.
  - Tool: tools/content/starter-audio/lib/cues.mjs and score.mjs (hand-entered note/beat strings and chord lists), run by Node.js
  - Terms: Anthropic Consumer Terms section 4, https://www.anthropic.com/legal/consumer-terms, and Commercial Terms section B, https://www.anthropic.com/legal/commercial-terms (both assign Anthropic's interest, if any, in Outputs to the user or customer; the governing account was not recorded). No generative audio model produced any note. The TK-16 SoundFont plays the MIDI and is not embedded.
- **synthesised-effects** (procedural, licence project-dedication): None: every effect is an original rendered to mono 16-bit PCM at 44.1 kHz.
  - Tool: tools/content/starter-audio/lib/sfx.mjs (oscillators, shaped noise from a fixed-seed generator and envelopes), run by Node.js
  - Terms: No samples, recordings or third-party audio were read into any effect.
- **title-music** (imported, licence owner-dedication): None. The file is a byte-for-byte copy, so its channel volumes (CC 7) and tempo (about 136 BPM) are as supplied.
  - Tool: Google Flow Music (https://www.flowmusic.app/song/b6055c90-ddf4-4c77-a763-cfb62ed0ab79), stems supplied by Jensen Chappell; the arrangement of them as MIDI is Jensen's
  - Terms: The MIDI is Jensen's arrangement of his supplied stems, with the lead and upper runs estimated from a shared stem. The owner answered verbatim that the song was made on the “Flow music plus plan”, meaning Flow Music Plus, the plan priced at $24 a month ($18 a month billed yearly) on flowmusic.app/pricing and included with Google AI Pro; it is not Google AI Plus, whose included Flow Music plan is Starter. Google's Google AI Pro help page lists “Commercial use rights” for Flow Music's Plus plan, and the Google Terms of Service (effective 2026-07-30) and Flow Music's FAQ say Google does not claim ownership of original generated content. An earlier project review also noted a Google restriction on using the services' output to develop machine-learning models. The owner confirms (2026-12-06) that his CC0 grant stands for the Flow Music Plus music and that the applicable terms permit it; the project relies on that confirmation and cites only the specific statements above rather than the complete provider terms.
- **documents** (procedural, licence mit-documents): The pack manifest and notice.
  - Tool: tools/content/starter-audio/author.mjs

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

