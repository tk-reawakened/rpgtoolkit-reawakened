---
type: feature
title: "Core: custom-UI insertion point (uiBegin/uiItem/uiEnd) with engine-owned navigation and tree"
ticket: 8
tracker_id: "#1113"
status: draft
---

# Core: custom-UI insertion point (uiBegin/uiItem/uiEnd) with engine-owned navigation and tree

## Scope and evidence

The existing [issue #1113](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1113) remains the authoritative historical acceptance source. This plan records its ticket-store identity; it does not claim new implementation or reinterpret a closed issue.

Complete the custom-UI insertion point using the same navigation and accessibility tree as stock surfaces.

## Verification

Keys, actions and pointer agree on an authored screen with a disabled item, stock/script tree shapes match, and malformed surfaces diagnose without stopping the script.

Before implementation, rebaseline the issue's historical wording against the current normative specifications and delivered code; preserve completed slices and implement only the remaining acceptance. Do not downgrade a newer save schema to the version named by an old issue title. No new verification run is claimed by this migration.

## Provider handoff

Dependencies and shared-surface ordering are recorded in tickets.toml; existing issue IDs and native parent #1097 are preserved.

## Imported status

GitHub #1113 was open (unresolved) when mapped. The entry remains unstarted in this store; partially present code is not acceptance closure.
