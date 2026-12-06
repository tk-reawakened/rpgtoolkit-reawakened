---
type: bug
title: "Pack validation accepts editor-only launch assets the exporter strips"
ticket: bug-pack-validation-accepts-editor-only-launch-assets-the-exporter-strips
tracker_id: "#4644"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4644"
status: in-review
---

# Pack validation accepts editor-only launch assets the exporter strips

## Symptom, evidence and acceptance

Found by exact-head review of draft PR #4561.

**Symptom.** `parsePackManifest` resolves a launch reference and only checks that a listed file exists at that path. It does not apply the exporter's exclusion policy, so a pack can set `initBoard: home.tkrscn` with `Boards/home.tkrscn` listed, pass validation and install, and then fail packaging (the archive strips editor-only types).

**Evidence.** `packages/editor-model/src/content-pack.ts` membership check; `packages/editor-model/src/package-export.ts` excludes `.tkrscn/.tkrtst/.tkrtle/.tkrpack`, script-spec and `*.spec.prg`. Previously reported for startup files in #4576; this is the general launch-asset case.

**Fix (ff8a967cf64697558c5d4cd7494f518b9b65f21b).** A shared `exporterExcludesPath` predicate drives both export and pack validation; every resolved launch asset is checked. Tests: pack validation refuses an editor-only initial board; export accepts an ordinary board and refuses the editor-only one with the path named.

## Acceptance gate

Keep this open until PR #4561 is reviewed and merged and the focused tests named above pass. This unlisted leaf carries the existing GitHub tracker id; it does not create another issue or edit the shared ticket index.
