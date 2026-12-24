# Deferred VS Code acceptance ledger

Initial sweep for the 2026-12-09 ruling ([ADR 0049](../../../../docs/adr/0049-browser-editor-is-the-go-live-host.md)). For every editor ticket whose text names VS Code, this records the go-live half (browser, plus desktop where the ticket names it) and the deferred half, with the Phase 2 entry that owns it. Closed tickets are historical evidence: their VS Code proofs already exist and are not reopened.

## Open tickets

| Ticket | Where VS Code appears | Go-live disposition | Phase 2 owner |
|---|---|---|---|
| #2652 | Character edit posted but not yet delivered when a webview closes | VS Code transport only. Shared views must still preserve accepted document edits (ADR 0022 D3.7). | P2.7 (#2652), with host proof in P2.4 |
| #3477 | Native Save All and Close on a clean custom document with a field draft | VS Code native commands only. The editor's own saves, guards, packaging and close questions must still account for drafts ([ADR 0022, 2026-12-23](../../../../docs/adr/0022-shared-editor-authoring-contracts.md#owner-amendment-2026-12-23-5013)). | P2.8 (#3477), with host proof in P2.4 |
| 13.19 (#1743) | Verify says "Document web and VS Code results" | Document the web/desktop results per retained T-ID; the VS Code results are Phase 2 | P2.4 (#4935) |
| 14.10 (#1757) | "across supported hosts" | Supported go-live hosts: browser (desktop when shipped); VS Code is not implied | P2.4 (#4935) |
| 14.11 (#1752) | Plan's host-scope question names "browser/VS Code web, local VS Code desktop" | Decide the browser and desktop routes; the VS Code route is Phase 2 | P2.3 (#4934) and P2.5 (#4936) |
| 14.15 (#3640) | Observe the first-time author "in browser and VS Code" | Observe in the browser (desktop when shipped); a VS Code observation is Phase 2 | P2.4 (#4935) |
| 14.17 (#3675) | Description says 14.19 adds the VS Code host | Browser-only description; the VS Code audio path is Phase 2 | P2.2 (#3676) |
| 14.19 (#3676) | Whole story | Moved out of Epic 14 | P2.2 (#3676) |
| 22.9 (#633) | Verify says the integration passes "in host-web/PWA and host-vscode including vscode.dev" | `editor-ui` and `host-web` half is go-live | P2.4 (#4935) |
| Restore VS Code CI (#4930) | `vscode-web`, `editor-vscode` and `editor-vscode-creator` | Retain the local proofs but do not run the lanes in CI (28.22, #4939; owner decision #5047). | P2.5 (#4936) |

## Closed tickets (historical evidence, not reopened)

| Epic | Tickets | Note |
|---|---|---|
| 11 editor foundation | 11.2 (#1700), 11.3 (#1701), 11.7 (#1705), 11.13 (#1711), 11.18 (#1833), 11.22 (#2987), 11.23 (#2988), 11.24 (#3148), 11.30 (#3745), #2246 | The VS Code adapter, vscode.dev proof and cross-host conformance were delivered while the host was in go-live scope. The code and proofs remain; Phase 2 re-baselines them. |
| 12 P0 asset editors | 12.1 (#1712), 12.14 (#1725), #3192 | VS Code proofs recorded in closed tickets; P2.4 re-proves the shipped kinds. |
| 13 P1 editor tools | 13.1 (#1727), 13.16 (#1741), 13.20 (#1939), #3719 | Same; 13.19 remains open for the browser/desktop results and passes its VS Code half to P2.4. |
| 14 P2 beginner tools | 14.2 (#1745), 14.4 (#1747), 14.8 (#1751) | Their VS Code technical proofs are historical evidence. 14.15's human observation is now browser-first. |
| 10 RPGCode tooling | 10.1 (#935), 10.10 (#950) | The `lsp`/`dap` packages are host-neutral go-live deliverables; the `vscode.dev` client proof is Phase 2 (TOOL-0). |

## Rules for this ledger

- An open ticket is go-live ready only when its remaining acceptance can be met in the browser host (plus desktop where named).
- A VS Code clause is never silently dropped: it is either historical evidence or assigned to a Phase 2 entry here.
- When a Phase 2 entry is built or dropped, update this table with the tracker link and the date.
