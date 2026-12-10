# Phase 2 inception proposal: the VS Code editor host

## Why this exists

On 2026-12-09 the owner deferred the VS Code editor host from the go-live release so the browser editor could finish without carrying a second host's acceptance surface. [ADR 0049](../../../../docs/adr/0049-browser-editor-is-the-go-live-host.md) records the ruling; this initiative is the deferred home. It is not a rewrite: `packages/host-vscode` and `extensions/editor` already contain a working slice behind the shared seam.

## Starting point

| Item | Current state | Evidence |
|---|---|---|
| Shared editor | `editor-ui`, `editor-model` and `platform-services` ship for the browser and desktop editors | packages/ |
| VS Code host | Adapter, custom editors, commands, webviews, native text and a `vscode.dev` proof exist; frozen during go-live | packages/host-vscode, extensions/editor |
| Host conformance | Cases exist for undo by `editId`, save, revert, backup and external change | tools/editor-vscode-test/conformance |
| CI | `vscode-web` and `editor-vscode`/`editor-vscode-creator` lanes exist; their required status is being demoted for go-live | .github/workflows/ci.yml |
| Audio | VS Code reports audition unavailable; this is the moved 14.19 | #3676 |

## Entries

| Entry | Scope | Depends on |
|---|---|---|
| P2.1 (#4933) | Re-baseline and resume the host; run host conformance in desktop and `vscode.dev` | go-live |
| P2.2 (#3676) | Audio output for audition and the audio player; ADR 0047 policy | P2.1, 14.5 |
| P2.3 (#4934) | File associations (T-82), custom-editor registrations, native chrome and ADR 0037 Run and Debug from the registry | P2.1 |
| P2.4 (#4935) | Every go-live editor kind proved in both VS Code builds; 13.19 and 22.9 VS Code halves | P2.1, P2.3 |
| P2.5 (#4936) | VSIX packaging, install/first-run docs, marketplace, required-check restoration | P2.2, P2.4 |
| P2.6 (#4937) | Keep the deferred-acceptance ledger current during go-live | none |

## Deferred-acceptance ledger

The initial sweep and its per-ticket dispositions are in [deferred-acceptance.md](deferred-acceptance.md). It is the source for P2.6 and for comments on the affected tickets.

## Rules carried over

- G2: `editor-ui` imports no `host-*` package; the host reaches the editor only through `platform-services`.
- The shared contracts (ADR 0022), Monaco (ADR 0021), Preact (ADR 0025) and the browser-first experience (ADR 0031) are unchanged.
- Every editor action is a registered command (ADR 0038).
- G6 applies to the VSIX and its dependencies; G7 clean-room rules apply to every VS Code host change.
- Real-workbench proofs are paced under the host-overload rule; no back-to-back heavy host operations.

## Not in scope

Browser or desktop feature work, new shared contracts, a new VS Code editor feature beyond parity, and the game player outside the extension (the runner contract is unchanged).
