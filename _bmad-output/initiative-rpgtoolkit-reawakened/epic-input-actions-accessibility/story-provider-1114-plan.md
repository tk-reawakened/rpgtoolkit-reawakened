---
type: feature
title: "Tool: accessibility report for a port (tier, labels, unlabelled surfaces, script location)"
ticket: 9
tracker_id: "#1114"
status: draft
---

# Tool: accessibility report for a port (tier, labels, unlabelled surfaces, script location)

## Scope and evidence

The existing [issue #1114](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1114) remains the authoritative historical acceptance source. This plan records its ticket-store identity; it does not claim new implementation or reinterpret a closed issue.

Report the accessibility tier and labels of surfaces actually reached by an authored or legacy scenario without claiming unvisited coverage.

## Verification

The report locates an unlabelled canvas, marks unreached surfaces honestly, preserves state/draw hashes and produces matching JSON and human summaries.

Before implementation, rebaseline the issue's historical wording against the current normative specifications and delivered code; preserve completed slices and implement only the remaining acceptance. Do not downgrade a newer save schema to the version named by an old issue title. No new verification run is claimed by this migration.

## Provider handoff

Dependencies and shared-surface ordering are recorded in tickets.toml; existing issue IDs and native parent #1097 are preserved.

## Imported status

GitHub #1114 was open (unresolved) when mapped. The entry remains unstarted in this store; partially present code is not acceptance closure.
