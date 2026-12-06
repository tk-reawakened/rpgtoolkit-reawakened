# Candidate: rival-school slime design (proposal for review)

One resting design exploration for a **rival-school slime**. A **proposal**, additive only; the existing slime art and
Hero/Mum are untouched and nothing is wired into the manifest or `Misc/`.

## Source-confirmed brief

- `starter-game-concept.md:441`: "rival-colour slimes" sit beside the cast.
- `starter-game-concept.md:272/:287/:320`: slimes in the boss encounter; one objects that it was "told this was a
  non-combat role"; the encounter uses the visible slime attendant.
- Family brief in the manifest: the slime "hops, squashes when it lands and melts when it falls." That behaviour is
  the planned animation, not part of this still.
- **Not established:** any individual identity. The rival-school colours are not specified in the sources; the
  plum-and-gold band is a proposal drawn from the boss's theatrical palette, not a claim.

## Design

A glossy, rounded green slime with a small puddle base, a top highlight, two dark eyes and a tiny neutral mouth. One
narrow plum-and-gold striped band around the middle carries the rival-school cue; no letters, badge text, arms, legs,
teeth, weapon or crown. Hard pixel edges and a limited palette.

## Scales

- World: `slime-world-32x64.png` — **20 px body** on baseline row 62, 27 px wide (existing slime: 16 tall, 26 wide).
  The review found the face too faint at 16 px, so the world cel is one size up to keep the eyes readable; the band
  and base still fit with 2 px margins. At maximum squash the band and base must stay inside the cell.
- Battle: `slime-battle-64x64.png` — **32 px body** on baseline row 62, 44 px wide (existing: 32 tall, 42 wide).
- `plate-design.png` (1x/4x, width fits the enlarged battle cel), `plate-compare.png` (old procedural vs this
  proposal) and `plate-cast.png` (Hero/Mum scale context).

## Call record

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-slime -i <hero atlas> -i <mum atlas> -i <slime world atlas> -i <slime battle atlas> - < prompt-rest.txt`
- Session `01a246f8-d3bc-7802-9459-921c04e41957`; no `unable to read referenced image` in the log.
- Prompt `prompt-rest.txt`; output `source-rest.png` 1536×1024 RGB.
- Agent model `gpt-6.1-terra`; image backend reported as `gpt-image` (version not exposed).
- Terms: OpenAI Terms of Use, effective 2026-01-01 ("Ownership of content"). No clearance beyond that text is claimed.

## Derivation

`derive-frames.py --tolerance 40 --body-height 16 --cell 32x64` and `--body-height 32 --cell 64x64`: flood key,
premultiplied Lanczos, binary alpha, baseline row 62. `--fit-height` was rejected for the world cel because `place()`
re-scales to the cell and clipped the puddle; `--body-height` keeps the intended scale.

## Combat playback proof

The same `battle-candidate-proof.mjs` boots the stock battle with the **committed candidate ANMs** (path-rebased,
frames/order/delay preserved); rest, fight and die match **1.0** at enemy slot (40,40) (fight frame 71, die frame 144),
no diagnostics. Defend and special are not exercised by this enemy-AI fight and are labelled, not claimed. Screenshots
`proof/combat/slime-{rest,fight,die}.png`.

## Battle stances

Session `01a2470e…` (`prompt-battle.txt`, `source-battle.png`) plus the special redesign `01a24715…`
(`prompt-special.txt`, `source-special.png`): rest, fight, defend, **wind-up -> release special**, and die (melted).
Standing poses 64x64; the special's wind-up is compressed (20 px) and the release flared (36 px), distinct at 1x.
Eyeballs and band stay visible; margins >=12. ANMs `candidate-{rest,fight,defend,die}.anm` and the two-frame
`candidate-special.anm`, with the stock delays, written and read back (`slime-battle.json`); `plate-battle.png` and the
special comparison `plate-special.png`/`plate-special-cadence.gif` show the distinction. The earlier single special cel
is kept as `slime-special-superseded-64x64.png`.

## Directional hop clips

Session `01a24714…` (`prompt-hop-directions.txt`, `source-hop-directions.png`): west/east/north airborne and squash
poses, derived at 20 px (air, lifted 10 px) and 13 px (squash), margins 5-6 px. Three four-frame hop ANMs at 0.15 s
(`candidate-hop-{west,east,north}.anm`): idle -> air -> squash -> idle, written and read back
(`slime-hop-directions.json`). `plate-hop-directions.png`; west/east eyes and all bands stay readable.

## Directions (idle ANMs)

Turnaround session `01a24709…` (`prompt-directions.txt`, `source-directions.png`): west (face left), east (face right)
and north (rear, no face) at 32x64, 20 px body, baseline 62, margins 4/5. Idle ANMs
`candidate-idle-{west,east,north}.anm` (1 frame, 0.15 s) written and read back (`slime-directions.json`);
`plate-directions.png` at 1x/8x. Directional walk/hop and battle clips remain.

## Hop clip (squash/hop, margin and eye proof)

- `candidate-hop-south.anm` — four frames at 0.15 s: rest -> airborne hop -> landing squash -> rest, written with the
  project writer and read back with `readAnimation` (`slime-anim.json`).
- Frames: `slime-world-32x64.png` (rest, 20 px body), `slime-hop-air-32x64.png` (lifted 12 px, 23 px body,
  3 px side margins), `slime-squash-32x64.png` (13 px body, 28 wide, **2 px side margins** at maximum squash).
- `plate-hop-cadence.gif` (150 ms), `plate-hop-strip.png` (rest/hop/squash at 4x), `hop-proof.json`.
- Eyes stay readable through the squash: 19 dark face pixels in the squash, 34 in the hop, 27 in the rest; all poses
  are inside the cell (`hop-proof.json`). Band and base remain visible and intact at the squash.

## Next (only after independent review)

The required world directional clips and the battle stance set are built after this design is reviewed, as a separate
slice. No manifest, `Misc/` or project wiring until design and rights are accepted.
