---
title: "Prove tile bitmap and native board edits in both fresh-project creator journeys"
type: feature
ticket: 20
status: done
baseline_revision: 931135a4d6eeb942bdf6aa2fec8fc4f0bbd7bf4d
risk: medium
---

## Intent

Finish the retained creator-tool coverage in 12.14. Keep each host's existing fresh-project journey, authored item fixture, reviewed package download, descriptor verification and real gameplay input. This is proof of existing tools, not new authoring scope.

## Acceptance

- In each real host, edit and reopen a tile bitmap, place it as a whole stamp and check the saved board cells it changed.
- In each real host, author a native scene change, prove the old board remains untouched before authorization, and verify the authored board result after build and in the downloaded package.
- In the browser, reopen the authored animation and board properties and check the stored frame and board values. Play the edited start board from the exact reviewed archive in an isolated runner.

## Verification

Run the focused browser author-to-export test and the VS Code Web fresh creator proof (`TKR_VSCODE_CREATOR_ACCEPTANCE_PROOF=1`). The oracle reads authored fields or cells and never treats a successful save, an existing file or an unchanged blank cell as proof that the edit worked.

Both real hosts authored and reopened different bitmap cells and placed the whole stamp. Both proved a nonempty native scene cell was removed, an adjacent cell survived, and the reviewed archive contained the built board. The exact archive still ran in the isolated player and responded to gameplay input. The browser also reopened the edited animation and the saved board properties.

Verified by [required CI](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46584514464) and merged in [#3775](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3775) as `4a42c2789cd21718c13d34535180c76d71d7b77c`, closing #3761. The separately tracked open generated-board refresh issue #3773 does not change the save/reopen contract.
