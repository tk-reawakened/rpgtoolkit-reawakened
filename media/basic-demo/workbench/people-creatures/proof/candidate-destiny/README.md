# Candidate: Destiny front design (proposal for review)

One front-facing design exploration for **Destiny**, the friend who sends the hero the main objective. This is a
**proposal**, not an accepted or shipped design; nothing is wired into the family or a project. Hero and Mum are
untouched.

## Established vs proposed

- **Established by the story:** Destiny is the friend who sends the main objective; the name and role are set. No
  appearance, ancestry or class is established.
- **Proposed here:** a friendly school-age friend/messenger: teal casual jacket over a cream shirt, dark trousers, brown
  shoes, and one canvas satchel with a sealed envelope peeking out. Normal rounded ears; no horns, tail, weapon, robe,
  armour or text. The design asserts **no ancestry and no class**.
- Deliberately distinct from Pip (orange jacket, shield patch, green flask) and from the supplied Hero/Mum.

## Call record

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-destiny -i <hero atlas> -i <mum atlas> -i <Pip source-v2.png> - < prompt-front.txt`
- Session `01a246ed-b629-7c23-ad20-b1779a9cc6c1`; the log records no `unable to read referenced image`, so the inputs
  were loaded for this call.
- Prompt `prompt-front.txt`; output `source-front.png` 1210×1300 RGB.
- Agent model `gpt-6.1-terra`; image backend reported as `gpt-image` (exact version not exposed).
- Terms: OpenAI Terms of Use, effective 2026-01-01 ("Ownership of content"). No ownership or clearance is claimed
  beyond that text.

## Derivation

`derive-frames.py --tolerance 40 --body-height 55 --cell 32x64`: flood-keyed background, premultiplied Lanczos to a
**55 px body** matching the supplied cast, binary alpha, baseline row 62. Bbox `(4,8)-(27,63)`, 4 px side margins, no
stray pure-white pixels.

`plate-cast.png` shows Hero, Mum, Pip and Destiny at **1× and 8×**. The finish is still softer than the supplied cast;
no exact match is claimed.

## Next (only after independent review)

Side/rear turnaround, then walk and battle poses as reviewed slices. No family manifest, `Misc/` clip or project wiring
until the design and the rights are accepted.
