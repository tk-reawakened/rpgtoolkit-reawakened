---
type: feature
title: ".gam: TRKINP block for action bindings, controller enablement and locked actions"
ticket: 2
tracker_id: "#1100"
status: done
---

# .gam: TRKINP block for action bindings, controller enablement and locked actions

## Scope and evidence

The existing [issue #1100](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1100) remains the authoritative historical acceptance source. This plan records its ticket-store identity; it does not claim new implementation or reinterpret a closed issue.

Preserve the existing TRKINP reader/writer and its independent legacy settings.

## Verification

Absent, valid, malformed and opaque-residue inputs round-trip or refuse exactly as the main-file contract requires.

Before implementation, rebaseline the issue's historical wording against the current normative specifications and delivered code; preserve completed slices and implement only the remaining acceptance. Do not downgrade a newer save schema to the version named by an old issue title. No new verification run is claimed by this migration.

## Provider handoff

Dependencies and shared-surface ordering are recorded in tickets.toml; existing issue IDs and native parent #1097 are preserved.

## Imported status

GitHub #1100 was closed (completed) when mapped. The existing completion is retained, not re-certified by this documentation change.
