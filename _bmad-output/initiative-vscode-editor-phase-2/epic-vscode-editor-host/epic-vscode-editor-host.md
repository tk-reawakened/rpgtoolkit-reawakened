---
type: epic
id: 1
title: "VS Code editor host: post-go-live Phase 2"
parent: initiative-vscode-editor-phase-2
covers: ["CAP-14", "CAP-18"]
assignee: ""
risk: medium
tracker_id: "#4932"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4932"
---

# VS Code editor host: post-go-live Phase 2

## Description

Resume the VS Code editor host after go-live: the host adapter and extension chrome, file associations, host conformance in desktop and `vscode.dev`, the deferred audio path (14.19), the VS Code halves of the go-live editor acceptance clauses, Run and Debug launches, and packaging and documentation.

## Outcome

The same `editor-ui` build opens, edits, saves and runs games in VS Code desktop and `vscode.dev` as in the browser and desktop editors, proved by one host-conformance suite and real-workbench proofs.

## Done when

1. The shipped `editor-ui` opens, edits, undoes and saves every go-live editor document kind through `platform-services` in VS Code desktop and in `vscode.dev`.
2. One host-conformance suite passes in both VS Code builds, and the real-workbench proofs are green and not flaky.
3. VS Code audio output works for audition and the audio player (14.19), with the ADR 0047 webview policy.
4. File associations and Run and Debug launches work as specified.
5. The extension is packaged, documented and published, and the VS Code-only CI lanes are required again only once they are green.

## Boundaries

- No browser or desktop feature work belongs here; those are go-live epics.
- No shared-contract change that reopens the browser-first design or ADR 0022/0025/0031.
- No new VS Code editor feature beyond parity with the go-live editors without a separate owner ruling.

## References

- decision - docs/adr/0049-browser-editor-is-the-go-live-host.md
- decision - docs/adr/0037-vscode-launches-in-run-and-debug.md
- decision - docs/adr/0047-players-and-editor-webviews-allow-bundled-webassembly.md
- constraint - docs/guardrails.md, section G2
- reference - docs/editor-features.md, T-82 and T-01 to T-14
- reference - docs/editor-ecosystem/architecture.md
- store - tickets.toml

## Notes

- Ruling: Jensen, 2026-12-09: the browser editor is the go-live host; VS Code editor capabilities are post-go-live Phase 2. [ADR 0049](../../../docs/adr/0049-browser-editor-is-the-go-live-host.md) is the decision record; this epic is the deferred home.
- The working slice already exists in `packages/host-vscode` and `extensions/editor`. This epic resumes it; it does not rebuild it from scratch.
- The VS Code halves of the go-live acceptance clauses (13.19's VS Code results, 22.9's `host-vscode` integration) are proved by P2.4 rather than reopening those go-live tickets.
