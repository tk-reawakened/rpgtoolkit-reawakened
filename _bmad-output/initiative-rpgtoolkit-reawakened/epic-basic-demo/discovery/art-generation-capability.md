# Reference-guided art generation: capability record (story 33.5)

Status: investigation for the owner correction of 2026-12-05. **No artwork was produced under this
record.** It exists because the flat procedural props/icons/effects in PR #4560 were rejected on
visual grounds; the owner instructed the branch to stay a draft while a real, reference-guided
production path is identified.

## Owner corrections this record answers

1. The result must match the previously supplied reference work; the flat procedural style does not.
2. The supplied reference work **is the art direction**, not inspiration. Preserve established
   race/ancestry/class, appearance, costume and character identity as depicted and documented;
   never redesign, substitute, invent, "improve" or replace Hero/Mum or any supplied design.
   Unknown attributes stay unknown.
3. No further flat procedural placeholders. Keep the issue open and visual PRs draft.

## What was verified on this machine (2026-12-05)

Correction (after provenance review): an earlier draft of this page attributed the supplied sheets to Codex session `01a23e8c…` and quoted image-model names from the tool's documentation. That was wrong. The session shows the sheets arriving as owner-supplied attachments; model names in the instruction text are not call evidence. Only the candidate stall has a recorded executed generation call (session `01a24694…`).

| Capability | Evidence | Usable now |
|---|---|---|
| Codex built-in `image_gen` (generation, reference-image editing, transparent-background requests) | `codex features list` → `image_generation stable true`; real binary `~/.codex/packages/standalone/current/bin/codex` contains the `image_gen` tool, `/v1/images/edits`, `gpt-image-2` / `gpt-image-1.5` / `gpt-image-1` guidance, high-fidelity image inputs and transparent-background guidance | **Yes**, through a Codex session (ChatGPT/Codex auth; no `OPENAI_API_KEY` required) |
| Prior tool use in this project | Session `01a23e8c-1b72-7253-9891-d80229060632` records owner-supplied clipboard attachments being copied into the archive, and its generation calls are for other art (Mum's house, character studies). The supplied street/vehicle/lighting sheets are **not** shown by that session to be generated there. | Tool availability is proven; the supplied sheets' upstream generator/model/terms are **unverified**. Do not attribute them to that session. |
| `codex exec -i <file> … -C <dir> -s workspace-write` for unattended runs | `codex exec --help` lists `-i/--image`, `-C/--cd`, `-s/--sandbox`, `--skip-git-repo-check`; the agent can then call `image_gen` and save under `$CODEX_HOME/generated_images/<session>/` | **Yes**; generation is an agent tool, not a shell command |
| Gemini CLI image generation | `gemini` CLI is installed (OAuth present), but no extensions are installed and the CLI exposes text models only; image output would need a Gemini API/Vertex call | No |
| OpenAI / Gemini / Replicate / Stability / fal API keys | all unset in the environment | No |
| Local diffusion (ComfyUI, Draw Things, InvokeAI, SD web UI) | none installed; `~/Library/Application Support` and `/Applications` have none; Hugging Face cache holds only Whisper, a captioning model and embeddings | No |
| Local model runtime | `ollama` absent | No |

Conclusion: **reference-guided generation is available and is proven by the recorded candidate call.**
The supplied sheets are owner-provided; their upstream generator is not established by the archive. The missing piece is not a tool; it is an agreed production and rights procedure, plus the
owner/reviewer acceptance gate. Do not attribute the supplied sheets to any recorded session.

## Rights and provenance shape

- Tool: OpenAI Codex built-in `image_gen` (record the exact model the tool reports, e.g. `gpt-image-2`,
  and the Codex session id). Terms: OpenAI Terms of Use / API image terms as applicable to the
  account that runs it; record the link and the date.
- Inputs: only files this project owns or was supplied for the project (the archived vehicle,
  street-prop, lighting, architecture, terrain, Hero/Mum sheets, the approved title still). Attach
  them as the reference input and record each input's SHA-256. The edit path keeps the supplied
  identity; text-only prompts may not.
- Record per asset: prompt, reference input(s) and hashes, model, session id, output file, the
  downscale/quantize recipe, and every manual touch-up. Licence record: CC0-1.0 dedication to the
  extent the project holds rights, with the AI-assisted method and tool disclosed.
- Do **not** feed reference-franchise art, the approved MP4/MIDI references, or anything without a
  recorded source. Unknown attributes of supplied designs stay unknown; do not let the model invent
  ancestry, class, costume details or character identity.

## Production pipeline that matches the supplied look

1. **Style references, not new designs.** Use the supplied sheets and the existing project masters
   as image inputs. For each asset, start from the closest supplied piece and ask for an *edit*
   (same silhouette, palette, outline weight, light direction, view), not a free generation.
2. Generate at 2–4× the 32-pixel target (e.g. 512–1024 px masters) with a transparent background
   request; keep masters in `media/basic-demo/workbench/<family>/masters/` with the prompt record.
3. Downscale deterministically to the 32 px grid (area/nearest + fixed palette quantisation),
   clean up by hand where the model blurs pixel edges, then set anchors, footprints and
   walk-behind. The existing `check.py` and `proof.mjs` already validate bounds, readability and
   real-engine rendering; extend the same record for provenance fields.
4. Rebuild each family pack from the new masters. Keep the masters and prompts out of release
   packs, as the release-manifest contract requires.

## Open questions for the owner / reviewer

- Confirm the account's OpenAI image terms may be recorded as the release basis for CC0-dedicated
  output (the current contract permits AI-assisted assets when tool terms allow it).
- Confirm the intended scope: replace only the rejected procedurally drawn families, or also
  re-derive the archived vehicle/prop art now that its provenance is under review? Supplied art is
  preserved as-is either way, and no supplied design is redesigned.
- Confirm ownership of generation time/cost (many reference edits) and who signs off visual
  acceptance. The 33.5 issue stays open and PR #4560 stays draft until then.

## What this record does not claim

No new art exists, no generation was run for this investigation, no licence clearance is inferred,
and the procedural pack's passing checks are **not** visual acceptance.
