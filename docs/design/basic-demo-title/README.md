# BASIC DEMO! title screen

Jensen approved this animation and mix for [Epic 33, E3](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4036) on 2026-12-03.

On 2026-12-05 Jensen clarified that the existing screen and audio are creative decisions, not merely a direction for replacements. The upper rainbow portion is exactly as wanted and must remain so. Use the available artwork and audio; only minimal necessary derivation elsewhere is intended. This clarification does not itself establish third-party release rights.

[Watch the animation with music (MP4, 2:03)](BASIC-DEMO-Classic.mp4) · [Download the editable MIDI](Neon-Classic-Rebalanced.mid) · [TK-16 Classic SoundFont](../../../media/soundfonts/TK-16.sf2)

![Stacked silver BASIC DEMO! lettering over a starfield, a wave of scrolling text and a stationary game menu](BASIC-DEMO-title.png)

## Motion and sound

The rainbow moves around the rim and behind the chrome. Boasts and greetings scroll in a wave. Glints follow note starts in the upper runs and in the lead when it carries the arpeggios. Watch the passage at 0:46. Keep the adventure subtitle and controls stationary and usable immediately. Honour reduced motion and music volume.

Play **Entire Budget — Neon** at the MIDI's recorded tempo (about 136 BPM) with TK-16 Classic. This is the non-galloping mix. Preserve the channel volume messages (CC 7) that bring the arpeggios forward and soften the drums, bass and echo. The preview plays once. The game should provide editable effects, controls and music.

## Draft implementation (not shipped, not exact)

A **draft, non-released** title pack exists at [`content-draft/basic-demo-title`](../../../content-draft/basic-demo-title/pack.json), outside the release content: it is deliberately not embedded in the editor bundle or catalog while the rights below are unresolved. It contains this still scaled once into the 640×480 view, this MIDI copied byte for byte, and **approximate** motion — one 15 fps loop each of the rainbow rim and wave cut from the video with a change threshold (so faint remains of the still's arc can show beside the source arc, and the loops drift by 6.19/255 after the first pass). The scroller's travel, the stars' travel and the note-reactive glints (see 0:46 above) are **not** carried. The exactness gap, the measured numbers, the proposed presentation-only host video seam that would play this file's own pixels and audio under engine-owned controls, and the unresolved rights are recorded in the [title contract](../basic-demo/title-contract.md) and [host video backdrop specification](../../spec/engine/video-backdrop.md).

## Sources and permitted use

Jensen authorized public posting of these three design references. They are excluded from the starter library's CC0 dedication and the repository's code licence. Verify source and tool terms before shipping or licensing them for reuse.

- The MIDI is an arrangement of Jensen's supplied stems from [Google Flow Music](https://www.flowmusic.app/song/b6055c90-ddf4-4c77-a763-cfb62ed0ab79). The lead and upper runs were estimated from a shared stem.
- OpenAI image generation produced the still using Jensen's screenshot of the [CORE window](https://www.youtube.com/watch?v=0emL2ACcBkk) as a visual reference.
- The video combines the animated still, the [starter concept](../../../_bmad-output/initiative-rpgtoolkit-reawakened/starter-game-concept.md) scroller and a TinySoundFont render of the MIDI with the [CC0 TK-16 bank](../../../media/soundfonts/README.md). No Flow recording or CORE footage is included.
