---
title: 'Provide safe create-only publication for native artwork PNGs'
type: feature
ticket: 11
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

**Approach:** Defer until Epic 15 (owner choice, 2026-12-01). Deliver in-place Save first on the standalone Electron editor, using the desktop project filesystem from 15.3 and a real no-replace operation. Keep the existing artwork source format and require saved-revision recovery before writes, payloads before the manifest, and a dirty document on failure.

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

## Code Map

- `packages/host-web/src/filesystem.ts` — browser folder adapter; ordinary `getFileHandle` and writable streams do not implement no-replace.
- `packages/platform-services/src/fs.ts` — existing shared filesystem boundary. Any capability must be bound to the active project, not exposed as arbitrary host filesystem access.
- `packages/host-web/src/artwork-source-publication.ts` on `feat/1728-browser-native-cel-effects` (`2c435d08b042cf9f3ef565cde6fde60571373b4c`) — prototype verifies and checkpoints the dependency closure; its new-PNG publication port is deliberately unavailable on the browser folder host.
- `docs/adr/0013-desktop-shell-electron.md` and #1760 — the desktop editor is separate from the existing desktop player; no `host-desktop` provider is shipped in this tree.

## Tasks & Acceptance

- [ ] Record the selected provider and its supported storage behavior in the contract before implementation.
- [ ] Prove the provider on its real storage surface with a competing writer after the last absence check. Check exact bytes and no partial payload at the final path.
- [ ] Wire the verified provider through the existing artwork save and recovery boundary, without treating ordinary browser folder writes as capable.
- [ ] Apply an effect to one frame in the desktop editor, save, close, and reopen. Check exact output PNG bytes and changed cel, a hidden editable original in that frame only, unaffected layers and frames, and unchanged region identities.
- [ ] Repeat with late competing files. Reuse only verified identical bytes; for different bytes verify unchanged persisted source, unchanged external bytes and available dirty work.
- [ ] Revisit the 13.19 acceptance list and exercise its deferred new-PNG save/reopen steps on the supported desktop host. Record actual results per journey rather than counting web or VS Code existing-payload checks.

## Implementation Notes

## Plan Change Log

## Review Triage Log

## Design Notes

A disposable macOS probe staged and flushed a file, then published it with same-volume `fs.link`. The absent path received the complete bytes; a separate process creating the path after preflight caused `EEXIST` for both identical and differing bytes without replacing either file. This establishes the primitive on the tested filesystem, not end-to-end host integration, supported volumes, or power-loss durability. Evidence: [#3858](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3858#issuecomment-7328836432).

## Verification

- Existing BMAD store validation and scoped resolver must agree on 15.11.
- After implementation, run the affected host adapter tests and real editor save/reopen and refusal checks. The external writer must be independent of the save adapter.
