# Candidate: hero fencing lunge (reference-guided, additional pose)

One generated battle pose for the existing hero, made to test whether reference-guided work can supply the poses the
supplied art does not include. **It is not wired into the family, it does not replace any supplied Hero frame, and it
is not release art.** It needs independent review first.

| Field | Record |
| --- | --- |
| Method | AI-assisted generation, reference-conditioned; then deterministic derivation |
| Tool / model | OpenAI image generation via the Codex CLI 0.166.0 built-in tool; `gpt-6.1-terra`, provider `openai`, approval `never`, sandbox `read-only` |
| Session | `01a2469b-b93d-7071-9b71-29550e66b484` (see `log-header-compact.txt`) |
| Command | `codex exec --skip-git-repo-check -C <dir> -i Bitmap/characters/hero/atlas.png -i reference/hero-master.png - < prompt-compact.txt` |
| Inputs | The project's own Hero atlas and 2× master. No third-party image. |
| Prompt | `prompt-compact.txt`: one west-facing fencing lunge, exact costume/identity, foil angled up for a compact silhouette |
| Output | `source-compact.png`, 1254×1254 RGB, model output unmodified |
| Derivation | `derive-frames.py --cell 64x64`: flat-background key, crop, premultiplied Lanczos, binary alpha, baseline on row 62. Record: `fight-compact-64x64.json` |
| In-game proof | `candidate-proof.mjs` stages the frame as the hero's fight clip in the real stock battle screen; `screen-*.png` are the 1× slot crops (rest, the family's current fight, this candidate) and `plate.png` puts them beside the supplied world sprite at 1× and 3× |
| Terms | OpenAI Terms of Use, effective 2026-01-01, "Ownership of content": the user owns the Output and OpenAI assigns its rights; output may not be unique (`https://openai.com/policies/terms-of-use/`). The design being followed is the supplied Hero, whose own source record is still incomplete. |

## What it shows

- **Readability:** the lunge reads as an attack at 1× and 3× — front leg loaded, back leg straight, hips low, torso
  committed, foil extended, tail counterbalancing. This is the quality the flat derived poses lacked (#4575).
- **Identity:** blue skin, horns, pointed ears, dark hair, green tunic, pale sleeves, belt, dark trousers, boots and
  tail are all preserved; nothing was added or removed.
- **Scale and crispness are not solved.** The wide foil limits the fit to 64 px, so the body is about two-thirds the
  rest frame's height, and deriving a 1254 px painted image down to 64 px softens the face. The next iteration should
  ask for a *chunky-pixel* sheet (each logical pixel a 4×4 block on a 256 px canvas) and reduce by 4 with nearest
  neighbour, and/or a more compact silhouette, before any full set is attempted.

## Plate order

`plate.png`, top row at 1×: supplied world sprite (centred in a 64 px cell), family rest, family's current fight pose,
this candidate. Bottom row: the same four at 3× nearest neighbour.
