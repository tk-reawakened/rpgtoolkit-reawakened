---
type: feature
title: "Accessibility: tree records, host bridges, contrast, focus, motion and target size"
ticket: 7
tracker_id: "#1104"
status: draft
---

# Accessibility: tree records, host bridges, contrast, focus, motion and target size

## Scope and evidence

The existing [issue #1104](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1104) remains the authoritative historical acceptance source. This plan records its ticket-store identity; it does not claim new implementation or reinterpret a closed issue.

Deliver plain-data accessibility trees, host bridges and shared preferences, plus a docs-first presentation-independent Settings model/action surface over the `ui` owner for stock and authored title/phone screens.

## Verification

Real supported hosts expose named focused controls, including stock battle. Stock and authored Settings actions update the same persisted `ui` preference owner and return its value without a second store or stock-screen detour. Inspect the owner and action result here; entry 5 proves the later read-only RPGCode binding, and 33.7 proves the title's script-drawn animation response. Do not require `a11yPref` before its provider or add a reverse dependency.

Before implementation, rebaseline the issue's historical wording against the current normative specifications and delivered code; preserve completed slices and implement only the remaining acceptance. Do not downgrade a newer save schema to the version named by an old issue title. No new verification run is claimed by this migration.

## Provider handoff

Entry 7 owns preference state, persistence, host/stock controls and the shared Settings model/action surface. Before code, document its presentation-independent integration in the menu-provider and accessibility contracts, including the VM/script routing needed by authored game screens; neither current facade exposes this today. User activation changes the existing `ui` owner and returns its updated value; an authored phone/title retains its own layout and is not sent to an unrelated stock screen. Entry 5 owns the read-only RPGCode query bindings, including `a11yPref`, and waits on this provider. Do not turn that query into an undocumented setter.

Entry 4 owns stock battle navigation migration; this entry proves its accessible tree/host result too. Pin 9.16's live presentation loop. 9.2's protocol schema is a reference, not a substitute for the loop that presents the tree; changes to that protocol must follow its existing versioning contract.

## Imported status

GitHub #1104 was open (unresolved) when mapped. The entry remains unstarted in this store; partially present code is not acceptance closure.
