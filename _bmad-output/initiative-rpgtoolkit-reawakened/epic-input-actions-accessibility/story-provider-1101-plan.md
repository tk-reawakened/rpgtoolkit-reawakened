---
type: feature
title: "Menus and dialogs: one navigation cursor for keyboard, pointer and controller"
ticket: 4
tracker_id: "#1101"
status: draft
---

# Menus and dialogs: one navigation cursor for keyboard, pointer and controller

## Scope and evidence

The existing [issue #1101](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1101) remains the authoritative historical acceptance source. This plan records its ticket-store identity; it does not claim new implementation or reinterpret a closed issue.

Use one navigation cursor and the ruled pointer cancellation semantics across stock menus, dialogs, cursor maps and stock battle. Migrate the stock battle's legacy key polling to the shared actions required by ADR 0017; preserving the legacy key queue does not excuse leaving a stock surface keyboard-only.

## Verification

Keyboard, actions/controller and pointer reach the same selections and activation sequence across stock menus, dialogs and battle, with visible focus, working cancel and no legacy-only battle navigation left outside the proof.

Before implementation, rebaseline the issue's historical wording against the current normative specifications and delivered code; preserve completed slices and implement only the remaining acceptance. Do not downgrade a newer save schema to the version named by an old issue title. No new verification run is claimed by this migration.

## Provider handoff

Pin the actual delivered surfaces: 8.7 controller/seam, 8.8 default menu screens, 4.21 message/prompt UI, 4.25 cursor maps and 7.11 stock battle UI. Entry 7 consumes this navigation work for named trees and host presentation; 7.12's replacement battle demonstration is not the stock UI provider. Existing issue IDs and parent #1097 are preserved.

## Imported status

GitHub #1101 was open (unresolved) when mapped. The entry remains unstarted in this store; partially present code is not acceptance closure.
