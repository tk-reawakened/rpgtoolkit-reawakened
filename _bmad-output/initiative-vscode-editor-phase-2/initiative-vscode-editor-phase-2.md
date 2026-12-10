---
type: initiative
title: "Post-go-live Phase 2: the VS Code editor host"
parent: none
covers: ["CAP-14", "CAP-18"]
assignee: ""
risk: medium
---

# Post-go-live Phase 2: the VS Code editor host

## Description

The VS Code editor host was designed from the start behind the shared `editor-ui` and `platform-services` seam, and a working slice exists. On 2026-12-09 the owner deferred it from the go-live release so the browser editor could be finished without carrying a second host's acceptance surface. This initiative resumes it after go-live.

## Outcome

Authors who prefer VS Code get the same editors, documents, language tooling and run/debug experience as the browser and desktop editors, proven in VS Code desktop and in a `vscode.dev` web build.

## Done when

1. The shipped `editor-ui` opens, edits, undoes and saves every go-live editor document kind through `platform-services` in VS Code desktop and `vscode.dev`.
2. One host-conformance suite passes in both VS Code builds, and the real-workbench proofs are green and not flaky.
3. VS Code audio output works for audition and the audio player, with the ADR 0047 webview policy.
4. File associations (T-82) and Run and Debug launches (ADR 0037) work as specified.
5. The extension is packaged, documented and published, and the VS Code-only CI lanes are required again only once they are green.

## Boundaries

- No browser or desktop feature work: those are go-live epics.
- No shared-contract change that reopens the browser-first design or ADR 0022/0025/0031.
- No new VS Code editor feature beyond parity with the go-live editors without a separate owner ruling.
- The ruling that created this initiative is [ADR 0049](../../docs/adr/0049-browser-editor-is-the-go-live-host.md).

## References

- decision - docs/adr/0049-browser-editor-is-the-go-live-host.md
- constraint - docs/guardrails.md, section G2
- reference - _bmad-output/initiative-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened.md, CAP-14 and CAP-18
- reference - docs/editor-ecosystem/current-state.md
- store - epic-vscode-editor-host/tickets.toml

## Notes

- Ruling: Jensen, 2026-12-09. The browser editor is the go-live host; VS Code editor capabilities move to this post-go-live Phase 2 initiative. ADR 0049 records the decision and the exact scope.
- Naming: "post-go-live Phase 2" is a release phase, not Phase 2 of the editor-ecosystem roadmap proposal.
- Starting condition: go-live complete and the browser/desktop editor host shipped. The first epic entry re-baselines the host before any parity claim.
