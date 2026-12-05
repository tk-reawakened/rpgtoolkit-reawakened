# Reference-guided generation probe (not release art)

One generated study, made to test whether a reference-conditioned image model can follow the supplied Hero/Mum
designs. It is **evidence about capability**, not a replacement for the approved art, and nothing here is shipped.

| Field | Record |
| --- | --- |
| Method | AI-assisted generation, reference-conditioned (two supplied sheets as image inputs) |
| Tool | OpenAI image generation through the Codex CLI 0.166.0 built-in `image_generation` feature |
| Model / run | `gpt-6.1-terra`, provider `openai`, session `01a24690-2654-7071-9bba-b5f769a7e614` (see `log-header.txt`) |
| Command | `codex exec --skip-git-repo-check -C <dir> -i hero/atlas.png -i mum/atlas.png - < prompt.txt` |
| Inputs | `Bitmap/characters/hero/atlas.png`, `Bitmap/characters/mum/atlas.png` (project art; no third-party images) |
| Prompt | `prompt.txt` (asks for one front-facing hero study, exact costume/proportions, no redesign) |
| Output | `reference-guided-hero.png`, 1086×1448 RGB PNG, ~1.2 MB |
| Modifications | None. The file is the model's output as returned; the probe did not slice, downscale or repaint it. |
| Terms | OpenAI Terms of Use, effective 1 January 2026, "Ownership of content": "you … own the Output. We hereby assign to you all our right, title, and interest, if any, in and to Output." Output may not be unique (`https://openai.com/policies/terms-of-use/`). |
| Rights caveat | The output follows a design whose own source record is incomplete. The probe proves capability; it does not clear the design or the derived files. |

## What it shows

The generated study keeps the established identity: blue skin, horns, dark hair, pointed ears, green tunic with pale
sleeves, belt, trousers and boots, and the tail. Shading and colour density are much closer to the supplied art than the
flat procedural family. It is a single standing figure, so it says nothing yet about frame-to-frame consistency, which
is the real risk for animation (see the family README's "Reference-guided production" plan).
