---
type: feature
title: "Animated tile authoring"
ticket: 6
status: in-review
risk: medium
---

## Intent

Create and edit TAN files with ordered tile-reference frames, speed and playback using the shared tileset browser.

## Scope and acceptance

Use documented speed 1–200, preserve frame order and keyboard controls; region-level synchronous animation requires its own actual provider and is not invented.

## Verification

A sequence including an empty middle frame saves and reopens with its exact frame count and speed, and its board playback advances through the actual runner.

## Dependencies and decisions

Prerequisites: 5, 12.2. Apply the epic Notes, format specs, AD-18/19/20/22/29 and connected-authoring direction; T-39 maps to CAP-16. Preserve version and residue, use the existing shared model and browser, and route host access through platform-services. Where provider or host capability is unavailable, preserve data and report the limitation; do not simulate it.

## Implementation record (2026-12-09)

- Browser editor only. `.tan` is a registered `tile-animation` document with its own view, preview strip, command set and
  **New Animated Tile…**. Frames come from the shared tileset browser; the preview holds each frame for the same number of
  60 Hz ticks a board does (`tileAnimationTicksPerFrame`, now shared with board hydration).
- A file is written as read until its frames are edited; after a frame edit, trailing empty frames are not written
  (`docs/spec/formats/tiles.md#animated-tile-tan`). The editor refuses a `.tan` as a frame and a speed outside 1–200.
- Not done: no VS Code custom editor (the owner is considering deprioritizing that editor, 2026-12-09), so the tileset
  browser offers **Edit animated tile** only in the browser host. Region-level synchronous animation is out of scope.
