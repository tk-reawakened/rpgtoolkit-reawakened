# Starter audio generator


> **Owner confirmation (recorded 2026-12-06 UTC).** Asked whether this material incorporates anyone
> else's artwork, music, templates, samples or tools, Jensen answered verbatim:
> “all that was made by me and my AI tooling. so yes CC0 is fine”. This records the owner's CC0 grant
> for their own contribution. It does not record the applicable provider account terms, which stay as
> cited below and remain the only open rights item.

Source and regeneration for the draft `starter-audio` pack (`content-draft/starter-audio`): seven music cues and
eighteen sound effects, original work written for BASIC DEMO and dedicated under CC0 1.0 to the extent the project holds
rights ([story 33.6](../../../_bmad-output/initiative-rpgtoolkit-reawakened/epic-basic-demo/story-06-plan.md)).

```bash
node tools/content/starter-audio/author.mjs            # write the draft pack (manifest, files, notice)
node tools/content/starter-audio/author.mjs --check    # fail when the committed pack differs from a rebuild
node --test tools/content/test/starter-audio.test.mjs  # provenance, decoding and the excluded title cue
```

## Reconciled from PR #4553

Draft [PR #4553](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4553) carried eight cues, eighteen effects
and a set of procedural title elements. The owner ruled that the approved title screen and its music are his existing
creative decisions (docs/design/basic-demo/title-contract.md), so:

- the **title cue** (`Media/music/title.mid`) is not in this pack: the Demo's title music is the supplied MIDI, copied
  unchanged in `basic-demo-title`;
- the **procedural title elements** are studies and are not carried;
- the **seven other cues and all eighteen effects** are here, regenerated from the same scripts. Every committed byte is
  identical to #4553's file (checked against `origin/feat/4384-starter-audio-title` when this pack was made), so the work
  in that draft is preserved rather than re-authored.

`lib/cues.mjs`, `lib/score.mjs`, `lib/sfx.mjs` and `gains.mjs` are copies of #4553's workbench sources; only the output
location and the pack metadata are new. `gains.mjs` levels come from the measurements recorded in that draft. The
TK-16 SoundFont plays the MIDI and is not embedded.