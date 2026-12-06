# BASIC DEMO! music and sound effects: licences and sources

This notice travels with the files of the `starter-audio` pack. It is copied into your project so your game keeps it when you package it.

The seven music cues and eighteen sound effects are original work written for this project and dedicated under CC0 1.0 to the extent the project holds rights. They contain no material from the Demo's approved title recording, which is separate and is not in this pack.

## Licences

- **CC0-1.0** (project-dedication): Music and sound effects written for BASIC DEMO with Anthropic's Claude in coding sessions directed by Jensen Chappell, dedicated to the public domain under CC0 1.0 Universal only to the extent the project holds rights in them. Both Anthropic's Consumer Terms section 4 and Commercial Terms section B assign Anthropic's interest, if any, in outputs to the user or customer; which account's terms governed the sessions was not recorded, so the dedication is bounded to the extent held and is not a warranty that no other rights exist.
- **MIT** (mit-documents): The generator scripts and metadata in this repository are under the repository's MIT licence.

## Sources

- **composed-cues** (procedural, licence project-dedication): None: every cue is an original written for this project. Levels were set by channel volume (CC 7) and velocity from measurements; see gains.mjs.
  - Tool: tools/content/starter-audio/lib/cues.mjs and score.mjs (hand-entered note/beat strings and chord lists), run by Node.js
  - Terms: Anthropic Consumer Terms section 4, https://www.anthropic.com/legal/consumer-terms, and Commercial Terms section B, https://www.anthropic.com/legal/commercial-terms (both assign Anthropic's interest, if any, in Outputs to the user or customer; the governing account was not recorded). No generative audio model produced any note. The TK-16 SoundFont plays the MIDI and is not embedded.
- **synthesised-effects** (procedural, licence project-dedication): None: every effect is an original rendered to mono 16-bit PCM at 44.1 kHz.
  - Tool: tools/content/starter-audio/lib/sfx.mjs (oscillators, shaped noise from a fixed-seed generator and envelopes), run by Node.js
  - Terms: No samples, recordings or third-party audio were read into any effect.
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

