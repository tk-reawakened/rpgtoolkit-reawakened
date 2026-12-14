# BASIC DEMO! title screen

Jensen approved this animation and mix for [Epic 33, E3](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4036) on 2026-12-03.

On 2026-12-05 Jensen clarified that the existing screen and audio are creative decisions, not merely a direction for replacements. The upper rainbow portion is exactly as wanted and must remain so. Use the available artwork and audio; only minimal necessary derivation elsewhere is intended. On 2026-12-06 the owner confirmed that all of it was made by him with his own AI tooling and that CC0 is fine (quoted below), and in the Epic 33 session that day confirmed that ChatGPT created the title MP4 and that the applicable terms permit his CC0 dedication. These are recorded below as owner confirmations.

[Watch the animation with music (MP4, 2:03)](BASIC-DEMO-Classic.mp4) · [Download the editable MIDI](Neon-Classic-Rebalanced.mid) · [TK-16 Classic SoundFont](../../../media/soundfonts/TK-16.sf2)

![Stacked silver BASIC DEMO! lettering over a starfield, a wave of scrolling text and a stationary game menu](BASIC-DEMO-title.png)

## Motion and sound

The rainbow moves around the rim and behind the chrome. Boasts and greetings scroll in a wave. Glints follow note starts in the upper runs and in the lead when it carries the arpeggios. Watch the passage at 0:46. The draft's stationary game controls are usable immediately and honour reduced motion and music volume.

Play **Entire Budget — Neon** at the MIDI's recorded tempo (about 136 BPM) with TK-16 Classic. This is the non-galloping mix. Preserve the channel volume messages (CC 7) that bring the arpeggios forward and soften the drums, bass and echo. The preview plays once. The game should provide editable effects, controls and music.

## Playable released title pack

The [`basic-demo-title`](../../../content/basic-demo/title/pack.json) pack keeps the MIDI byte for byte and ships the MP4 trimmed to the rainbow square and re-encoded, which the owner approved on 2026-12-14. The file in this folder stays the untouched original. The game fits the intact upper rainbow artwork to the whole viewport without stretching or cutting off the border, plays the original mix, and overlays the live controls beneath the scrolling words **inside** the rainbow. The source's baked-in title bar and lower menu are trimmed away. Its rights are recorded under the owner's CC0 dedication (see below). The pack is released: its 14 MB MP4 ships as a content payload that each host copies and verifies, so it is not part of editor startup; see the [title contract](../basic-demo/title-contract.md).

## Sources and permitted use


> **Owner confirmation (recorded 2026-12-06 UTC).** Asked whether this material incorporates anyone
> else's artwork, music, templates, samples or tools, Jensen answered verbatim:
> “all that was made by me and my AI tooling. so yes CC0 is fine”. Asked whether the Flow Music song
> was made on a paid or free plan, he answered verbatim: “Flow music plus plan”.

**Further owner confirmation (2026-12-06, Epic 33 session; his words relayed to the maintainers, not a transcript).** ChatGPT created the title MP4. The applicable terms permit him to dedicate the title material under CC0. His CC0 grant stands for all of it, including the Flow Music Plus music.

Rights record (2026-12-06): the title still, animation and MIDI are dedicated under **CC0 1.0 Universal** by the owner, to the extent he holds rights in them. This rests on the owner's confirmations above. The project relies on them; this record cites only the specific provider statements quoted below, does not set out the complete provider terms and does not adjudicate how they apply, so the dedication is not a warranty that no other rights exist. The provider statements below are recorded as background and have not been independently verified. Supporting facts already on record:

- The still was produced by OpenAI image generation from Jensen's own screenshot. OpenAI's individual terms and business services agreement (both effective 2026-01-01) assign OpenAI's interest, if any, to the user or customer, and no third-party expression is identified in the result.
- The song was made on Flow Music Plus, priced at $24 a month ($18 a month billed yearly) on flowmusic.app/pricing and included with Google AI Pro (it is not Google AI Plus, whose included plan is Starter). Google's Google AI Pro help page lists “Commercial use rights” for that plan, and Google's Terms of Service (effective 2026-07-30) and Flow Music's FAQ say Google does not claim ownership of original generated content. An earlier project review noted a Google restriction on using the services' output to develop machine-learning models; the owner's confirmation is that his CC0 dedication is nonetheless permitted, and the project does not adjudicate those terms.
- The MP4 was created with ChatGPT. Its prompts, model and generation date were not supplied and are not claimed.

The supplied video, MIDI and still in this folder are unchanged. The pack is in the release catalog; its MP4 is deferred to a host payload and never embedded in startup JavaScript.

- The MIDI is an arrangement of Jensen's supplied stems from [Google Flow Music](https://www.flowmusic.app/song/b6055c90-ddf4-4c77-a763-cfb62ed0ab79). The lead and upper runs were estimated from a shared stem.
- OpenAI image generation produced the still using Jensen's screenshot of the [CORE window](https://www.youtube.com/watch?v=0emL2ACcBkk) as a visual reference.
- The video, created with ChatGPT, is described by this design record as combining the animated still, the [starter concept](../../../_bmad-output/initiative-rpgtoolkit-reawakened/starter-game-concept.md) scroller and a TinySoundFont render of the MIDI with the [CC0 TK-16 bank](../../../media/soundfonts/README.md), with no Flow recording or CORE footage. That description is the project's record of the approved design; the project has not independently verified the MP4's composition.
