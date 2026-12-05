---
type: feature
title: "Spec: action vocabulary, bindings, controller configuration and accessibility (ADR 0017)"
ticket: 1
tracker_id: "#1098"
status: done
---

# Spec: action vocabulary, bindings, controller configuration and accessibility (ADR 0017)

## Scope and evidence

The existing [issue #1098](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1098) remains the authoritative historical acceptance source. This plan records its ticket-store identity; it does not claim new implementation or reinterpret a closed issue.

Record the existing action, input and accessibility contracts without changing legacy behaviour.

## Verification

The ADR and every ACT/A11Y rule have stable anchors and no conflicting guardrail or broken reference.

Before implementation, rebaseline the issue's historical wording against the current normative specifications and delivered code; preserve completed slices and implement only the remaining acceptance. Do not downgrade a newer save schema to the version named by an old issue title. No new verification run is claimed by this migration.

## Provider handoff

Dependencies and shared-surface ordering are recorded in tickets.toml; existing issue IDs and native parent #1097 are preserved.

## Imported status

GitHub #1098 was closed (completed) when mapped. The existing completion is retained, not re-certified by this documentation change.
