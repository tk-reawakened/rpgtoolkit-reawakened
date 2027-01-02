---
type: feature
title: "Core: device-independent action layer and input save schema v3"
ticket: 3
tracker_id: "#1099"
status: draft
---

# Core: device-independent action layer and input save schema v3

## Scope and evidence

The existing [issue #1099](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1099) remains the authoritative historical acceptance source. This plan records its ticket-store identity; it does not claim new implementation or reinterpret a closed issue.

Deliver deterministic device-independent actions and compatible saved input state alongside the unchanged legacy key queue.

## Verification

Action-only and equivalent key-driven runs agree, mid-action restore agrees, and unbound legacy keys still reach wait/get without consuming action events.

Before implementation, rebaseline the issue's historical wording against the current normative specifications and delivered code; preserve completed slices and implement only the remaining acceptance. Do not downgrade a newer save schema to the version named by an old issue title. No new verification run is claimed by this migration.

## Provider handoff

At `792e1adb0`, [#3287](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3287) already preserves bound and unbound legacy names, and `packages/core/test/input.test.ts` covers held-key repeats and registry restore. Do not reimplement those slices. `packages/core/src/ports/input.ts` still requires a runner-supplied `name` rather than `vk`, and `legacyKeyName` in `packages/core/src/input/input.ts` still falls back to that name. The existing [#3286](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3286) owns the protocol and replay work needed for the [E-110 naming rule](../../../docs/spec/engine/display-input-audio.md#reawakened-key-name). That protocol version is not the input save section version. Its delivery alone does not prove action parity or unblock stock battle navigation (#1101).

Dependencies and shared-surface ordering are recorded in tickets.toml; existing issue IDs and native parent #1097 are preserved.

## Imported status

GitHub #1099 was open (unresolved) when mapped. The entry remains unstarted in this store; partially present code is not acceptance closure.
