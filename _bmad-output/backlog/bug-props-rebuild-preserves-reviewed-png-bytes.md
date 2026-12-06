---
id: 106
type: bug
title: "props rebuild changes published PNG bytes when the encoder changes despite identical pixels"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4811"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4811"
refined: true
hitl: false
risk: low
severity: P3
---

# props rebuild changes published PNG bytes when the encoder changes despite identical pixels

## Description

A genuine props rebuild can replace published PNG bytes when Pillow or zlib emits a different encoding for the same image. The rebuild should keep approved published bytes when decoded RGBA pixels are unchanged, and refuse pixel changes until the art change is reviewed.

## Reproduction

1. Run `media/basic-demo/workbench/props-icons-effects/test_publish_safety.py` with Pillow/zlib that encodes the generated world-props atlas differently from the checked-in PNG.
2. The rebuilt atlas has identical decoded pixels but different bytes; its pack metadata and `archived-art.family.json` then change too.
3. Expected: the rebuild preserves all published bytes when pixels match, and refuses a real pixel change before publishing.

## Cause Hypothesis

The builder re-encodes cropped prop atlases on every run and stages those new bytes without checking whether the existing published image already has identical decoded pixels.

## Acceptance Criteria

1. **Equivalent rebuilds preserve approved bytes**
   **Given** a published atlas and a rebuild that produces the same RGBA pixels with a different PNG encoding
   **When** the props builder runs
   **Then** the existing PNG bytes, associated pack metadata, family manifest, and other published bytes remain unchanged.
2. **Pixel changes require review**
   **Given** an existing published atlas whose decoded pixels differ from the rebuild
   **When** the props builder runs
   **Then** it refuses before changing any published bytes.
3. **Focused tests prove both outcomes**
   **Given** the publish-safety test module
   **When** the encoder-equivalence and pixel-change cases run
   **Then** each catches its corresponding regression and each completes in under one second.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4811
- pull request — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4750
- test — `media/basic-demo/workbench/props-icons-effects/test_publish_safety.py`
- builder — `media/basic-demo/workbench/props-icons-effects/build_icons_effects.py`

## Notes

- The existing reviewed candidate art and its recorded digests remain unchanged.
