---
type: feature
title: "Admit compressed audio without breaking references"
ticket: 12
status: draft
risk: medium
---

## Scope

Admit Ogg Opus, Ogg Vorbis, MP3, FLAC and 24/32-bit or float WAV into a project as the author's original bytes, under their original logical names, per ADR 0044 Question 1 (decided 2026-11-29) and `docs/spec/engine/audio-media.md#audio-import-policy`. Nothing is converted or re-encoded. Header detection and lengths come from 32.2; playback comes from 32.3.

Report, without changing the project, audio that no runtime plays: AAC/`.m4a`, Ogg FLAC, more than 2 channels, and the other F1 unsupported rows. Note in the import report that an MP3's loop is best effort, since music usually loops. Expose one admission service that 14.14 calls from project import and package export. Conversion (to Opus or anything else) is out of scope until ADR 0044 Question 5 picks a tool route.

## Acceptance and verification

Use small authored samples of each admitted format. Prove imported bytes are identical to the source and logical names are unchanged, the files play through the 32.3 source, unsupported inputs are reported without a project change, and an imported MP3 carries the loop note. Keep unit cases under one second; explain any slower integration proof.

## Prerequisites

6.5, 11.3, 32.2 and 32.3. Follow G1–G7, AD-18/19 and shared platform-services.
