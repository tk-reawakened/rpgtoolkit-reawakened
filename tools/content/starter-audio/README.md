# Starter audio generator


> **Owner confirmation (recorded 2026-12-06 UTC).** Asked whether this material incorporates anyone
> else's artwork, music, templates, samples or tools, Jensen answered verbatim:
> “all that was made by me and my AI tooling. so yes CC0 is fine”. This records the owner's CC0 grant
> for their own contribution. It does not record the applicable provider account terms, which stay as
> cited below. The owner question named the *title* music, so this pack cites its own project dedication and the recorded provider terms rather than a fresh grant. Anthropic's consumer and commercial terms both assign Anthropic's interest, if any, to the user; the exact account route is unverified and is recorded as such. Unknown route alone is not a restriction.

Source and regeneration for the released `starter-audio` pack (`content/library/starter-audio`): eight original music cues and
eighteen sound effects, original work written for BASIC DEMO and dedicated under CC0 1.0 to the extent the project holds
rights ([story 33.6](../../../_bmad-output/initiative-rpgtoolkit-reawakened/epic-basic-demo/story-06-plan.md)), plus the owner's
supplied title theme as the ninth cue, copied byte for byte. Seven of the original cues come from draft PR #4553 (below);
the eighth, the game-over cue, was added later (below).

```bash
node tools/content/starter-audio/author.mjs            # write the released pack (manifest, files, notice)
node tools/content/starter-audio/author.mjs --check    # fail when the committed pack differs from a rebuild
node --test tools/content/test/starter-audio.test.mjs  # provenance, decoding and the excluded title cue
```

## Reconciled from PR #4553

Draft [PR #4553](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4553) carried eight cues, eighteen effects
and a set of procedural title elements. The owner ruled that the approved title screen and its music are his existing
creative decisions (docs/design/basic-demo/title-contract.md), so:

- the **procedural title cue** (`Media/music/title.mid`) is not in this pack and must not return: the Demo's title music
  is the owner's supplied MIDI, and a composed stand-in would be a substitute for it;
- the **procedural title elements** are studies and are not carried;
- the **seven other cues and all eighteen effects** are here, regenerated from the same scripts. Every committed byte is
  identical to #4553's file (checked against `origin/feat/4384-starter-audio-title` when this pack was made), so the work
  in that draft is preserved rather than re-authored.

`lib/cues.mjs`, `lib/score.mjs`, `lib/sfx.mjs` and `gains.mjs` are copies of #4553's workbench sources; only the output
location and the pack metadata are new. `gains.mjs` levels come from the measurements recorded in that draft. The
TK-16 SoundFont plays the MIDI and is not embedded.

## The game-over cue

`Media/music/game-over.mid` ("Budget exhausted", `gameOver()` in `lib/cues.mjs`) was written on 2026-12-14 for the Demo's
defeat screen and shaped with the owner: it opens on a deflating trombone (a G major stab, then D, C#, C onto a held B),
swells up a lament bass to a full-band B minor, sinks back down and ends on the same trombone and a held B minor. It plays
once. At the owner's request it takes the title theme's manner (B harmonic minor at 136 BPM, square-wave lead with a dotted
echo, upper runs, the octave-pumping synth bass, a chromatic bass climb) but copies none of its notes, so it sits under the
same `composed-cues` source and project dedication as the other originals. Its level in `gains.mjs` was measured through
TK-16 Classic: loudest 400 ms window -21.9 dBFS RMS, peak -10.2 dBFS.

## The title theme (ninth cue)

`Media/music/title-theme.mid` is the owner's supplied `docs/design/basic-demo-title/Neon-Classic-Rebalanced.mid`, copied
unchanged (27,091 bytes, SHA-256 `e6a77e08651b40dc761a5ad3e6f1a8707bfaf3cf493e1c754212da26cfd0dfe4`). It is the same bytes the
`basic-demo-title` pack carries as `neon-classic-rebalanced.mid`; the library holds its own copy under a different name so a
game can reuse the theme without the Demo, and so a project that installs both never has two items writing one path.

- **Rights.** The licence and source records are read from the committed `content/basic-demo/title/pack.json` (the
  `owner-dedication` licence and the `title-music` source), so the owner's wording has one home. `author.mjs` stops if that
  manifest no longer records the supplied file's hash, or if the supplied file's hash changes.
- **Never edited.** The generator copies the file; it does not re-level, transpose, trim or re-render it. The pack's
  `--check` and `starter-audio.test.mjs` compare the library copy to the owner's original and to the title pack's copy.
- **Not a substitute.** The composed `title` study from #4553 stays excluded. The Demo does not use the library copy; it
  plays its title from its own pack.
