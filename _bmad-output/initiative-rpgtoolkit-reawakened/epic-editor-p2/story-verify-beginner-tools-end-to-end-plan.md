---
type: feature
title: "Verify beginner tools end to end"
ticket: 10
status: draft
risk: high
---

# Verify beginner tools end to end

## Scope

Exercise visual events, skin preview, audio audition, media conversion at project import and package export, setup, visual tests and tutorial journeys across the go-live hosts: the browser editor, and the desktop shell when it ships. VS Code is post-go-live Phase 2 (ADR 0049) and does not gate this acceptance. Run the actual audio/video-bearing package produced by 14.14.

Include failed saves, unsupported handwritten text, missing audio capability, unsupported browser installation, fixture isolation and deliberate wall/door behavioral perturbations; distinguish headless and visible runs.

For T-72, prove a clean recipient can install, play and remove the game using the compatible launcher, with the [approved integrity and save handling](../../../docs/spec/formats/packaging-and-paths.md#reawakened-setup-delivery). Do not require a native installer or count downloading the ZIP as recipient proof.

## Acceptance and verification

The end-to-end suite demonstrates the epic outcomes with real saved assets and executable programs, negative cases and honest host limitations in the browser editor (and desktop when shipped) after the refactor sweep. A VS Code-only gap is Phase 2, not a failure of this acceptance.

## Dependencies and decisions

Requires 14.9. Follow the approved contracts and capability declarations; do not assume unimplemented provider behavior.
