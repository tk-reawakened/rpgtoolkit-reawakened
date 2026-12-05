# Candidate: Pip front design (proposal for review)

One front-facing design exploration for **Pip**, the companion, generated from the supplied Hero and Mum sheets for
style and proportion. This is a **proposal**, not an accepted or shipped design, and nothing is wired into the family or
a project.

## What is established and what is not

- **Established:** Pip is an upbeat rival-school alumnus who finds the theft embarrassing, knows Darren, joins before the
  boss with a healing/support role, and uses they/them dialogue. The rival-school healer/support relationship is settled.
- **Not established:** Pip's appearance, ancestry and class. This design shows no horns, tail or pointed ears and is not
  presented as any particular ancestry; the records mark those attributes unknown. It carries role cues only: a warm
  orange rival-school jacket with a plain shield patch (no invented school name or letters), cream sleeves, a satchel
  with a potion flask and an herb sprig, and no weapon or class-defining robe.

## Scale and style

Derived to the shared 32×64 cell at **body height 53 px** (Hero and Mum stand at 55 px), baseline row 62, binary alpha,
premultiplied Lanczos from the painted source. Head-to-body stays chibi. `plate.png` shows Hero, Mum and Pip side by side
at **1× and 8×**.

## Call record (precise)

- Command: `codex exec --skip-git-repo-check -C /tmp/tkr-pip-front -i media/basic-demo/Bitmap/characters/hero/atlas.png -i media/basic-demo/Bitmap/characters/mum/atlas.png - < media/basic-demo/workbench/people-creatures/proof/candidate-pip/prompt.txt`
- Prompt `prompt.txt`; inputs Hero and Mum atlases; output `source.png` 854×1842 RGB. Hashes in `provenance.json`.
- Session `01a246be-6bc1-7452-99a4-37bf3258fbd1`.
- Agent model `gpt-6.1-terra` (Codex CLI agent — not evidence of the image backend version); image backend reported as
  **gpt-image**, exact version not exposed by the CLI.
- Terms: OpenAI Terms of Use, effective 2026-01-01, "Ownership of content" (user owns Output; output may not be
  unique). No ownership or clearance beyond that evidence is claimed.

## Next (only after independent review)

Generate the four-direction standing/walk set and the healing/support poses from this front design as the identity
anchor, one reviewed slice at a time; keep Hero and Mum untouched. Until then this stays a candidate: no batch, no
acceptance, no family or manifest wiring.
