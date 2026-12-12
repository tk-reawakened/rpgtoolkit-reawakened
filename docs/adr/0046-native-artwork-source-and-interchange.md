# ADR 0046: Native artwork source and bounded interchange

* **Status:** Accepted (owner ruling, 2026-11-28)

## Summary
1. Keep editable artwork in a native YAML document backed by immutable PNG payloads.
2. Exchange pixels as PNG, optionally with bounded JSON Hash frame metadata. The creator confirms frame order.
3. Keep source timing separate from independently authored tile playback.

## Context

Tiles and recipes must address the same editable artwork without claiming that a flattened export is another authoring source. This requires a document identity and stable local frame and region IDs, not a plugin block or a sidecar recognized by name. See [ADR 0031](0031-owned-art-editor-with-permissive-reuse.md) and the [native admission test](../spec/formats/native-contracts.md#block-or-document).

## Decision

1. Publish [artwork-source 1.0.0-pre.1](../spec/formats/native-artwork-source.md), with the reserved extension .tkrart, closed core records and digest-addressed managed PNGs. The source owns pixel edits; the output owner owns targets and allocations.
2. Publish [PNG and PNG + JSON Hash interchange](../spec/formats/artwork-interchange.md#png-and-json-hash), with explicit loss reporting, resource limits, and creator-confirmed order before managed writes.
3. [Lower only representable tile timelines](../spec/formats/artwork-interchange.md#runtime-lowering) into existing assets. Refuse unsupported schedules rather than round or invent a group phase.
4. **Proposed (delegated):** Extend `.tkrart` with [version `1.0.0-pre.2` recipe instructions](../spec/formats/native-artwork-source.md#kitbash-recipes-in-100-pre2) for bounded piece transforms, exact colour replacement and local recolour overrides. Keep `1.0.0-pre.1` readable under its original rules.

## Day-one rules

Source saves use [existing checkpoint groups](0022-shared-editor-authoring-contracts.md#d12--history-and-checkpoint-groups): record recovery state before first write, write verified immutable payloads first, publish the manifest last, and report partial writes rather than claiming atomicity.

### Amendment (2026-12-01): save new pixels on desktop first

The owner deferred new native artwork pixel saves to Epic 15. The standalone desktop editor is the first planned host for saving new pixels in place. It will use a [project-scoped filesystem service](0013-desktop-shell-electron.md#decision) that can publish a complete file without replacing another application's file at the same path. This changes neither the artwork format nor recovery ordering, and does not move the desktop epic earlier.

An ordinary browser folder handle does not offer that guarantee. Leave new-payload saves unavailable there until a supported no-replace operation exists; metadata saves that reference already verified files are unaffected. This decision does not enable VS Code native pixel writes.

Implementation: [artwork publication #3858](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3858) and [desktop filesystem #1760](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1760).

### Amendment (2026-12-12): editable kitbash recipes

**Decision status:** Proposed (delegated); pending owner ratification.

**Decision log (2026-12-12):** Owner directive: “use your recommendations and move forward”; the owner is away all day and directed “merge when green.” This is approval by delegation, not personal owner ratification; owner ratification remains pending.

For [#2325 / 13.26](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2325), store how to assemble and recolour pieces, not a copy of their pixels. A piece can flip left-to-right, rotate in quarter turns and replace exact RGB colours. A variant can reference the shared recipe by source, frame and region and recolour a rectangle of its own composite. The shared artwork stays untouched, and regenerating from updated pieces reapplies the local adjustments.

A writable browser project can save those instructions in the manifest without publishing a new managed PNG. Saving the manifest and regenerating output are separate: each has its own recovery and receipts, and neither can mark the other's work current. The desktop-first amendment still governs any save that needs new managed pixels. This amendment does not grant that publication capability to another host.

## Consequences

Normal text diffs expose order, coordinates and changed payload paths; they do not expose pixel differences. Digest verification, bounded processing and per-file receipts constrain bad input and failures. Exchange loses editable structure but reports that loss.

## Alternatives rejected

- **Flattened PNG as the editable authority:** broadly accessible, but cannot preserve layers, IDs, recipes or patches.
- **Editable third-party binary:** may preserve more external edit state, but the evaluated release was not approved for editing or untrusted input.
- **Hash key name or member order as the sequence:** needs no confirmation but can silently reorder author intent.
- **Recolour only a recipe input or wrapper input:** saves as text but cannot recolour a rectangle of the final local composite after its cels and earlier overrides.
- **Bake a replacement PNG for the local recolour:** fits `pre.1` but freezes pixels that should follow the shared source, and publishing a new immutable payload in the browser would require a guarantee its folder handle does not offer.

## Deferred

Shipped registration, package exclusion, managed importer and save, external named slices, JSON Array, editable binary interchange, and raised projection are not delivered here. [#2320](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2320) remains open; [#2321](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2321) owns host save/reopen proof.

## Approval and evidence

See the [pinned approved decision and evidence](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/34c511f7aa4533d57ca3bbf79c1823ef0492a184/_bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-p1/story-editable-artwork-source-and-interchange-contracts-plan.md#owner-decision-packet--pre-release-wire-approved) and [approval PR #3638](https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/3638). The prototype and existing host proof are not tests of a shipped artwork importer or writer.
