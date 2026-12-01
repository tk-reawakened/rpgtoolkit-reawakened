---
title: 'Provide safe create-only publication for browser native artwork PNGs'
type: feature
ticket: 32
created: '2026-12-01'
status: draft
route: full
route_source: auto
risk: high
context: ['{project-root}/docs/guardrails.md', '{project-root}/docs/spec/formats/native-artwork-source.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Saving a new native artwork PNG to a browser-selected folder cannot safely use ordinary browser writes. A second application can claim the digest path between the check and the write, and the browser can then replace its file.

**Approach:** Use a storage provider with a real no-replace operation. Keep the existing artwork source format and require saved-revision recovery before writes, payloads before the manifest, and a dirty document on failure.

## Boundaries & Constraints

**Always:** Make unsupported storage fail visibly before publishing the changed manifest. Retain the original manifest and payloads and the local dirty work on a payload collision. Verify bytes before reusing a pre-existing PNG.

**Never:** Fake exclusive creation with a check followed by a normal write, treat a browser writer lock as an OS file lock, turn an export into an in-place Save, change the artwork schema, or enable VS Code native pixel writes (#3742).

## I/O & Edge-Case Matrix

| State | Expected result |
|---|---|
| No file at the digest path | Only the complete PNG becomes visible there; the manifest publishes last. |
| Competing process creates identical bytes after validation | Verify and reuse its file without replacing it. |
| Competing process creates different bytes after validation | Preserve those bytes, keep the old manifest, and report the conflict. |
| Recovery or exclusive publication unavailable | Refuse the save and retain the dirty edit. |

</frozen-after-approval>

## Open Questions

1. Which storage experience is in scope? **Desktop editor first** uses the approved Electron shell and saves to the actual folder, but depends on the Epic 15 provider (#1760) and leaves browser-folder support open. **Browser-managed copy and explicit export** preserves the no-install browser experience and avoids writing into the opened folder; it needs a product decision on storage, recovery and export. **Keep in-place browser Save mandatory** retains the contract and waits for a supported browser primitive; do not substitute an installed service without a separate decision.

## Code Map

- `packages/host-web/src/filesystem.ts` — browser folder adapter; ordinary `getFileHandle` and writable streams do not implement no-replace.
- `packages/platform-services/src/fs.ts` — existing shared filesystem boundary. Any capability must be bound to the active project, not exposed as arbitrary host filesystem access.
- `packages/host-web/src/artwork-source-publication.ts` on `feat/1728-browser-native-cel-effects` (`2c435d08b042cf9f3ef565cde6fde60571373b4c`) — prototype verifies and checkpoints the dependency closure; its new-PNG publication port is deliberately unavailable on the browser folder host.
- `docs/adr/0013-desktop-shell-electron.md` and #1760 — the desktop editor is separate from the existing desktop player; no `host-desktop` provider is shipped in this tree.

## Tasks & Acceptance

- [ ] Record the selected provider and its supported storage behavior in the contract before implementation.
- [ ] Prove the provider on its real storage surface with a competing writer after the last absence check. Check exact bytes and no partial payload at the final path.
- [ ] Wire the verified provider through the existing artwork save and recovery boundary, without treating ordinary browser folder writes as capable.
- [ ] In the supported editor, edit, save, close, reopen, and check exact PNG bytes and preserved artwork. Repeat with a late conflicting file and verify unchanged persisted source, unchanged external bytes and available dirty work.

## Implementation Notes

## Plan Change Log

## Review Triage Log

## Design Notes

A disposable macOS probe staged and flushed a file, then published it with same-volume `fs.link`. The absent path received the complete bytes; a separate process creating the path after preflight caused `EEXIST` for both identical and differing bytes without replacing either file. This establishes the primitive on the tested filesystem, not end-to-end host integration, supported volumes, or power-loss durability. Evidence: [#3858](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3858#issuecomment-7328836432).

## Verification

- Existing BMAD store validation and scoped resolver must agree on 13.32.
- After implementation, run the affected host adapter tests and real editor save/reopen and refusal checks. The external writer must be independent of the save adapter.
