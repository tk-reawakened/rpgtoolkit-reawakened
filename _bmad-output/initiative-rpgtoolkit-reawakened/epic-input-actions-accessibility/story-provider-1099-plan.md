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

Dependencies and shared-surface ordering are recorded in tickets.toml; existing issue IDs and native parent #1097 are preserved.

## Imported status

GitHub #1099 was open (unresolved) when mapped. The entry remains unstarted in this store; partially present code is not acceptance closure.
