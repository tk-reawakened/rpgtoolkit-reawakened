---
type: feature
title: "Arrange the editor frame as the design language places it"
ticket: 30
status: done
---

## Verification

[PR #3755](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3755) merged as `8b3b09702c4cf28552d7ccaa81c5afc12a0f1a0e` after the [required CI gate](https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/46581288422). It delivers the workbench frame in [the editor design language](../../../docs/design/editor-design-language.md#where-things-live). The integrated branch also passed 27 scoped command/shell tests and three Chromium checks, including Save with Files in focus and Enter on tree rows versus dialog/menu controls. The board-specific inspector and split-view work are 30.1, not delivered here.
