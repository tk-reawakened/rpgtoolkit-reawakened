---
type: feature
title: "RPGCode: action queries and remapping alongside the unchanged key queue"
ticket: 5
tracker_id: "#1102"
status: draft
---

# RPGCode: action queries and remapping alongside the unchanged key queue

## Scope and evidence

The existing [issue #1102](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1102) remains the authoritative historical acceptance source. This plan records its ticket-store identity; it does not claim new implementation or reinterpret a closed issue.

Deliver the specified RPGCode action/remapping and accessibility query commands, including a11yPref over the preference owner from entry 7, without changing the legacy queue.

## Verification

Legacy and action-driven scripts preserve existing outputs, the catalogue is exhaustive, and a11yPref reports the same shared motion value before and after save/load rather than reading a second store.

Before implementation, rebaseline the issue's historical wording against the current normative specifications and delivered code; preserve completed slices and implement only the remaining acceptance. Do not downgrade a newer save schema to the version named by an old issue title. No new verification run is claimed by this migration.

## Provider handoff

Entry 7 owns shared preference state, persistence and host/stock controls; entry 5 owns the RPGCode accessibility/query bindings, including a11yPref. Entry 5 waits on entry 7; consumers must not add a second preference store.

## Imported status

GitHub #1102 was open (unresolved) when mapped. The entry remains unstarted in this store; partially present code is not acceptance closure.
