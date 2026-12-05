---
type: feature
title: "Options > Controls: remap UI, conflict detection and reset to game defaults"
ticket: 6
tracker_id: "#1103"
status: draft
---

# Options > Controls: remap UI, conflict detection and reset to game defaults

## Scope and evidence

The existing [issue #1103](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1103) remains the authoritative historical acceptance source. This plan records its ticket-store identity; it does not claim new implementation or reinterpret a closed issue.

Expose remapping, conflicts, locks and reset in game options and shared editor settings using the action owner.

## Verification

Each supported input device can rebind an action that works next tick and survives save/load and host changes while locked actions remain fixed.

Before implementation, rebaseline the issue's historical wording against the current normative specifications and delivered code; preserve completed slices and implement only the remaining acceptance. Do not downgrade a newer save schema to the version named by an old issue title. No new verification run is claimed by this migration.

## Provider handoff

Dependencies and shared-surface ordering are recorded in tickets.toml; existing issue IDs and native parent #1097 are preserved.

## Imported status

GitHub #1103 was open (unresolved) when mapped. The entry remains unstarted in this store; partially present code is not acceptance closure.
