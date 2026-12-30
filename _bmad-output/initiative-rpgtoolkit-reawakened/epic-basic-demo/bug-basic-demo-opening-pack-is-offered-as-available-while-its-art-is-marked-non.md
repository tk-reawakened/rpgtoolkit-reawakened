---
type: bug
title: "BASIC DEMO opening pack is offered as available while its art is marked non-release"
ticket: bug-basic-demo-opening-pack-is-offered-as-available-while-its-art-is-marked-non
tracker_id: "#4589"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4589"
status: in-review
---

# BASIC DEMO opening pack is offered as available while its art is marked non-release

## Symptom, evidence and acceptance

Independent review of draft PR #4561 at 5da4a10a4 vs 14fd5f8cc.

**Symptom.** `content/basic-demo/opening/pack.json:29-43` marks the interior "PLACEHOLDER STUDY, not release art" and records Hero/Mum generation terms unverified, yet `packages/editor-model/src/new-project.ts` offers `basic-demo` as available in both editors and `docs/spec/formats/packaging-and-paths.md` describes it as cleared/CC0. A draft PR is not a distribution gate.

**Proves the fix.** Either the pack is listed unavailable with its reason until reviewed interior art and completed provenance are approved (and the spec row matches), or those assets are cleared and the placeholder note removed. Add a test that an unapproved/placeholder pack is unavailable and writes nothing.


## Acceptance gate

PR #4561 was closed without merging; its replacement #4750 merged the opening pack. Keep this open until the unavailable gate is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
