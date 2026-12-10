# ADR 0049 — The browser editor is the go-live host; VS Code editor support moves to post-go-live Phase 2

* **Status:** Accepted (owner ruling, 2026-12-09).
* **Date:** 2026-12-09
* **Context documents:** [CAP-14, CAP-15 and CAP-18](../../_bmad-output/initiative-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened/spec-rpgtoolkit-reawakened.md) (language tooling and editor hosts), [G2 host boundary](../guardrails.md#g2--hard-package-boundaries), [ADR 0021](0021-monaco-code-editor.md), [ADR 0022](0022-shared-editor-authoring-contracts.md), [ADR 0025](0025-editor-ui-framework-preact-tsx.md), [ADR 0031](0031-owned-art-editor-with-permissive-reuse.md), [ADR 0037](0037-vscode-launches-in-run-and-debug.md)
* **Does not reopen:** the platform-services seam (G2), the Monaco choice (ADR 0021), the shared editor contracts (ADR 0022), the browser-first editor experience (ADR 0031), or the desktop shell choice (ADR 0013).

## In plain terms

The first release ships its editors in the browser — the installable web editor — and, when the desktop shell ships, the same editors on the desktop. The VS Code extension becomes a second initiative **after go-live**. VS Code editor work already merged is not deleted: it stays behind the same host seam so Phase 2 can resume it. Between now and go-live, nothing in the release waits for, is gated by, or claims VS Code editing.

## Context

* **The editor was designed for three hosts.** One `editor-ui` build reaches the host only through `platform-services` (G2). `host-web`, `host-vscode` and later `host-desktop` adapt that seam, and CAP-18 asks that every editor feature exist in VS Code and in the standalone editor.
* **The VS Code host is real, and expensive.** `packages/host-vscode` and `extensions/editor` implement the settings tracer, board inspector, creator tests, animation commands, native text editing, custom editors, webviews and an audio path. CI runs a `vscode-web` job and `editor-vscode`/`editor-vscode-creator` proof lanes. Each editor feature therefore has to be proven twice, in two very different host models: native `TextDocument` ownership, custom-editor registration and webview CSP on one side; the shared document, Monaco and the browser workbench on the other.
* **The browser editor is the primary authoring experience.** ADR 0031 directs the editor experience toward browser capabilities, and story 11.24 delivers the installable standalone editor entry. The browser workbench is the only editor host a first-time author needs before go-live.
* **The cost of two hosts lands before the first release.** It widens every acceptance, adds a second lifecycle and CSP surface, and makes flaky real-workbench proofs part of the release gate. That cost buys no go-live user: the browser editor is the planned standalone product, and the desktop shell is a separate epic.
* **The owner ruled on 2026-12-09.** Focus on the browser editors for Epic 14 and the rest of the go-live work. Any VS Code editor capability is reprioritized into a Phase 2 initiative after go-live.

## Decision

1. **Go-live editor hosts are the browser workbench/PWA and, when Epic 15 ships, the desktop shell.** The VS Code editor host is not a go-live host.
2. **No go-live requirement may depend on VS Code editing.** A go-live story's `verify`, an epic's Done-when, a release gate or a required CI check must be satisfiable in the browser host (and the desktop host where the epic names it). Where an existing acceptance names both hosts, the go-live half is the browser/desktop half; the VS Code half moves to the Phase 2 initiative.
3. **The shared seam is unchanged.** `editor-ui`, `editor-model` and `platform-services` stay host-neutral, every editor feature still lands in `editor-ui` first, and no `host-*` package may be imported by `editor-ui` (G2). This seam is why Phase 2 can resume the VS Code host instead of rebuilding it.
4. **Existing VS Code code stays.** No deletion, rewrite or new VS Code editor feature work during go-live. Where a shared-package change breaks a VS Code-only test, that test is quarantined or demoted from required checks and recorded in the Phase 2 initiative; it must not block a go-live pull request. A break in a shared package remains an ordinary defect.
5. **Host-neutral language tooling stays go-live.** The `lsp` and `dap` packages, the `tkr script` front end and their browser/standalone/CLI consumers are CAP-14 deliverables. The VS Code language-client extension and the `vscode.dev` language proof are Phase 2, because they ship inside the deferred editor extension.
6. **The VS Code game player and Run and Debug integration are Phase 2.** ADR 0037's `tkr` debug type lives in the editor extension, so it waits with that host. The runner contract and the game player on every other host are unchanged.
7. **The Phase 2 home exists now.** The initiative `_bmad-output/initiative-vscode-editor-phase-2/` and its VS Code editor-host epic ([#4932](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4932)) own the deferred host, the moved audio story (14.19, now P2.2), the parity proofs, file associations (T-82), packaging and documentation.
8. **Documentation states the scope.** `docs/editor-features.md` and the tooling spec keep their VS Code descriptions as the Phase 2 contract, marked as not part of the go-live release. The browser path is the only editor path a go-live pull request must prove.

## Day-one rules

**HOST-1 Go-live host (OWNER; ruled 2026-12-09).** The editor ships in the browser workbench/PWA at go-live; the desktop shell joins when Epic 15 ships. The VS Code extension is not a go-live deliverable and its absence is not a release defect.

**HOST-2 Acceptance scope (OWNER; ruled 2026-12-09).** A go-live ticket proves its behaviour in the browser host, plus the desktop host only where that ticket already names it. A VS Code acceptance clause is Phase 2 scope; it is never a reason to hold a go-live story, epic or release.

**HOST-3 Shared seam (OWNER; ruled 2026-12-09).** Deferring the host does not relax G2. Editor features land in `editor-ui` first, reach the host only through `platform-services`, and keep the dependency direction `core ← synth ← runners/lsp/dap/editor-ui ← host-*`.

**HOST-4 Phase 2 re-entry (OWNER; ruled 2026-12-09).** VS Code editor work resumes only after go-live, through the Phase 2 initiative. Phase 2 starts by re-baselining the host against the shipped `editor-ui` and `platform-services`, then closes the parity, packaging and documentation entries; it does not reopen the browser-first design or the shared contracts.

## Consequences

**Positive**

* The go-live acceptance surface is one host model instead of two: one document lifecycle, one CSP story, one set of real-host proofs.
* Editor features still land in `editor-ui` first, so the browser and desktop release keeps the same code path Phase 2 will reuse.
* The existing VS Code code and proofs are preserved rather than discarded.

**Negative**

* The VS Code host will drift while the shared editor moves on; Phase 2 pays for a re-baseline.
  *Mitigation:* HOST-3 keeps the seam; Phase 2 entry 1 is the re-baseline; shared-package changes still have to keep the packages' own tests green.
* Documentation and old tickets still mention VS Code as a peer host and can mislead a reader.
  *Mitigation:* this ADR, the host-scope banners on the feature and tooling pages, the amended CAP-18 text, and comments on affected open tickets.
* Required CI checks may still include VS Code lanes, so a go-live PR can be blocked by them.
  *Mitigation:* the required-check demotion is tracked as 28.22 ([#4939](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4939)); until it lands, a VS Code-only failure is quarantined under decision 4 rather than fixed as go-live work.
* A VS Code user may expect the extension at launch.
  *Mitigation:* the release notes and documentation name the browser and desktop editors as the launch hosts and the extension as later.

## Alternatives rejected

* **Keep both hosts as go-live gates.** Rejected: it doubles the acceptance surface and keeps flaky real-workbench proofs on the release path, buying no launch user.
* **Delete the VS Code host now.** Rejected: it is working code behind the correct seam, and deleting it makes Phase 2 pay again. The ruling defers, it does not destroy.
* **Keep VS Code feature work but drop only the proofs.** Rejected: unproven host code drifts faster and gives no go-live value.
* **Defer the language server and debug adapter as well.** Rejected: `lsp` and `dap` are host-neutral and serve the browser editor, the CLI and any LSP/DAP client; only their VS Code packaging is deferred.
* **Defer the desktop shell too.** Rejected: the desktop shell is the same `editor-ui` and platform-services model as the browser, not a second host implementation; it stays with Epic 15.

## Deferred to Phase 2

The deferred host, its audio output, file associations, host-conformance and `vscode.dev` proofs, the moved 14.19 story, Run and Debug launches (ADR 0037), extension packaging and VS Code documentation. The Phase 2 initiative records the exact entries and their tracker ids.
