---
type: feature
title: "Name and describe scene elements through shared presentation services"
ticket: 8
status: 'blocked' # draft | ready-for-dev | in-progress | in-review | built | done | blocked | dropped
created: '2026-12-10'
baseline_revision: '9679d524ee62fda207f060bd312ed696154d6499'
route: 'full'
route_source: 'auto'
risk: high
tracker_id: "#3188"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3188"
gates: ["11.25 #3183 open", "11.26 #3184 open", "11.28 #3186 open", "11.29 #3187 open", "27.16 #3234 open"]
context: ["docs/design/editor-project-metadata.md", "docs/design/native-authoring-format-set.md", "docs/design/board-authoring.md", "docs/adr/0005-independent-product-v1-and-native-format.md", "docs/adr/0022-shared-editor-authoring-contracts.md", "docs/adr/0038-every-editor-action-is-a-registered-command.md", "docs/adr/0049-browser-editor-is-the-go-live-host.md", "docs/spec/formats/board.md", "docs/spec/formats/tkr-authoring.md", "docs/spec/formats/native-asset-pack.md", "docs/editor-features.md"]
---

# Name and describe scene elements through shared presentation services (30.8)

## Status: blocked on its own gate (verification 1)

The issue requires, **before any board UI**, that the owner-approved metadata contract (11.25, #3183), the shared persistence provider (11.26, #3184) and the shared name/description component (11.28, #3186) exist and are consumed here. It also forbids a stub and a board-local metadata store.

At `9679d524e` (2026-12-10):

| Required provider | Issue state | Evidence on main |
| --- | --- | --- |
| 11.25 contract | **OPEN** (#3183) | `docs/design/editor-project-metadata.md:3` still says the exact contract fields and lifecycle "require specification and verification". |
| 11.26 persistence | **OPEN** (#3184) | No project-metadata/presentation module exists in `packages/`; `grep -r friendlyName packages` matches nothing. |
| 11.28 shared component | **OPEN** (#3186) | No shared name/description component; the outline and inspector call the local `boardObjectLabel`. |
| 11.29 safe rename | **OPEN** (#3187) | Required by the issue for the Rename file action; not present. |
| 27.16 project/native presentation contract | **OPEN** (#3234) | `native-authoring-format-set.md:39` calls `presentation` "a proposed pre-release contract amendment, not a field accepted by current readers". |

Epic 30's own `Done when` keeps the same condition: 30.8 applies the shared provider "once the shared metadata provider and stable identity exist". The epic comment of 2026-11-19 says scenes own local element names/descriptions through the 11.25/11.26/11.28 services, with no duplicate project annotations and no board sidecar.

This plan therefore delivers the one thing verification 1 does own — the **board-specific identity investigation against current main** — and states the design recommendation for 11.25. It implements no board UI, creates no store and adds no stub. The story stays `blocked` until the gate lands.

## Intent

Let a creator give an optional friendly name and a short description to a board placement, region or interaction, see them in the scene outline, canvas, inspector, overlap list and connected visits, and discover the description on hover or keyboard focus with equivalent screen-reader and touch access. A friendly name annotates an element: it never renames a file, changes a reference, changes a game-visible name or alters behaviour. Underlying filenames and references stay visible on demand. Derived labels from 30.2 remain the fallback when no name is set.

## Board-specific identity investigation (current main)

### 1. What identifies a board document

A board's document identity is its path. `boardReferenceDescriptor`/`boardReferenceName` (`packages/editor-model/src/board-references.ts:81-115`) treat references as board-path strings, and a board exit stores its destination as a path inside RPGCode (`packages/editor-model/src/board-exits.ts`). Renaming the file changes document identity; keeping references correct is 11.29's reference-safe rename, not this story's.

### 2. What identifies a board element today

`BoardObjectSelection` is `{ kind, index }` where `kind` is `vectors | programs | sprites | images` and `index` is the **zero-based stored slot** (`packages/editor-model/src/board-objects.ts:5-13`). The outline and inspector name an element through `boardObjectLabel` (`:38-58`), in this order:

- vector: the script-visible `handle` when the type is 16 (waypoint), else `Wall n` / `Walk-behind n` / `Vector n` by stored type;
- program: the `.prg` filename when the source is a file, else `Inline program n` / `Program n`;
- sprite: `itemFile` when set, else `Item n`;
- image: the stored file when set, else `Image n`.

These are derived, honest fallbacks. Nothing stores a per-element name, description or stable id, and the numeric part is the current slot, so deleting slot 2 renames slot 3 and reordering renames everything after the change. The editor deliberately never renumbers silently (30.2's boundary), and 30.2's plan already marks optional annotations as 30.8.

### 3. What a legacy `.brd` can carry

Nothing. Its records are fixed fields (`docs/spec/formats/board.md`); the reader/writer preserves unknown residue only so a command cannot destroy data (`packages/editor-model/src/board-document.ts:20`). Adding editor-only bytes is forbidden by the owner direction, ADR 0005's direct-editing commitment and the metadata design. Direct legacy editing therefore keeps derived labels only; native-only annotations require explicit scene conversion, as the issue says.

### 4. What a native scene carries

`packages/native-data/src/scene.ts` defines optional `id` on shading, lights, vectors, triggers, items and images (`:81-160`), a required unique `instanceId` on placed packs (`:157`), `label` on vectors and terrain regions (descriptive, not identity: `docs/spec/formats/native-asset-pack.md:153`) and a root `name` that is the document's display name. The scene contract is a closed-key contract, so a new `presentation` key must be added to the contract, not smuggled in through `metadata`.

### 5. What survives conversion (the decisive gap)

- **Scene → board** (`packages/editor-model/src/scene-build.ts:52-64`): every record `id` is dropped ("The board stores the slot index, not the native record ID."), vector labels are dropped, the scene `name` is dropped, and pack placement provenance is dropped.
- **Board → scene** (`packages/native-data-import/src/scene.ts:441-537`): imported vectors, triggers, items and images are created **without ids**; the recovery contract names the loss as U2 (record ids), U3 (vector labels) and U7 (scene display name) at `:217-222`.
- **Scene path** is derived from the board name; a recovery import writes a new `.recovered.tkrscn` rather than guessing the original scene.

So no element identity on a board survives a conversion today, and an imported scene has no stable per-element identity at all. A board-local name map keyed by slot would attach a name to a different object after any delete, reorder or conversion — the exact failure verification 2 forbids.

### 6. The working precedent

Placed pack instances already implement the intended shape: `instanceId` is authored, unique, checked (`scene.ts:987`), kept through a move (`packages/editor-model/src/scene-pack-placements.ts:91`), freshly allocated on create and copy (`:55-64`, `:104-115`) and removed with the placement (`:118-121`). That is the model the recommendation below follows.

## Recommendation to 11.25 (not decided here)

1. **Storage.** `presentation: { friendlyName?, description? }` lives **inside each annotatable native element record** (vector, trigger, item, image, placed pack), as `native-authoring-format-set.md:37` proposes and the epic comment requires. No project copy, no board sidecar and no `.brd` bytes.
2. **Identity.** An element that carries `presentation` must also carry a unique local `id` in the same record; the scene checker refuses `presentation` without one, so an inline annotation can never be orphaned from its element. Ids are assigned when an element is created and when an explicit conversion creates native records.
3. **Lifecycle.** Move/reorder carries the record, so the name follows the element. Delete removes the record and its annotation with it; undo restores both, and a fresh recreate is a new element with a fresh id (a deliberate copy keeps the name, as most editors do, but gets a fresh id — the 11.25 ruling should confirm the copy rule). An external edit that keeps the record keeps the name; one that removes it removes the name; neither can move a name to a different record.
4. **Ambiguity.** Because the annotation is inside the record, there is no second record to match. Missing/duplicate ids and a `presentation` without an id are checker refusals, not guesses. A legacy board has no annotation at all until explicit conversion.
5. **Fallback.** Display precedence: friendly name → 30.2 derived label (handle/filename/slot) → slot. Underlying filename/reference stays available. A name never writes to a game-visible field.

Alternatives rejected:

- **Project/board sidecar keyed by slot index** — breaks on delete, reorder and conversion; duplicates scene-owned data, which the epic comment forbids.
- **Content hash as identity** — duplicate elements collide and an ordinary edit renames the element.
- **Project map keyed by board path + slot** — the same defects, plus it survives a file rename as a stale entry.
- **Names in `.brd`** — editor-only bytes in a legacy format; forbidden.

## Work once the gate lands

### editor-model (pure, no DOM)

- Consume the 11.26 provider's resolution for a scene element (id → presentation) and return an ordered projection for the outline: `{ id, kind, derivedLabel, friendlyName?, description? }`.
- Extend the display precedence in one place; do not add a board-local store or write path.
- Registered commands (ADR 0038): `board.element.rename`, `board.element.describe`, `board.element.clearPresentation`, with plain-then-technical help text. A command that acts on the selection reads the workbench target, and is disabled with a reason when the element is legacy-only.

### editor-ui

- Outline, canvas selection, inspector, overlap list and connected visits show the friendly name; the underlying reference/file remains on demand through the existing reference rows (`packages/editor-model/src/board-references.ts`), never a second copy of the reference.
- Description is discoverable on **hover and keyboard focus**, with screen-reader text and a touch-reachable disclosure; never hover- or colour-only.
- Editing happens in the inspector through the 11.28 component; focus returns to the name after edit; long text wraps in light, dark and high-contrast themes.
- Browser workbench is the go-live proof (ADR 0049 HOST-1/2); VS Code stays shared-seam compatible and Phase 2 proves it later.

### Tests and proofs (when unblocked)

- Under 1 s each: identity keeps the name through reorder and move; delete/recreate is a new element; copy is a fresh id; validation of length, empty-after-trim, unicode and control characters; projection ordering; unreadable metadata reports and retains data.
- Byte guard: editing a name leaves `.brd` and `.tkrscn` gameplay fields, references and comments unchanged; a legacy board gains no field.
- Component test: name/description display, hover, focus, screen-reader name, touch disclosure.
- Browser journey: name a placed element, see it in the outline and on focus, save/reopen, move it (name follows), delete and recreate (documented behaviour), convert a legacy board explicitly.
- Perturbations: break the id-based identity → the move test goes red; write the name into the board bytes → the byte guard goes red.

## Boundaries

- No board-local metadata store, no stub provider and no editor-only field in `.brd`.
- No change to runtime references, game-visible names, behaviour or formats.
- No `docs/spec/editor/` page and no `docs/editor-features.md` T-row in this change: the shape is not normative until 11.25/27.16 rule it, and the feature inventory describes legacy editor capabilities, not an unshipped application of a pending contract. Both are written with the implementation once the gate lands.
- Does not own other asset kinds, Game-drawer grouping, a cross-category label view, long-form notes, a new definition editor or file rename (11.29).
- Epic 30's own acceptance/close-out is separate from this story.

## Verification of this plan-only change

- Gate evidence re-checked at `9679d524e`: the five issues above are open; no shared presentation module exists.
- The investigation cites the exact file and line for every claim.
- No code, fixture or format changed.

## Plan Change Log

- 2026-12-10: plan written at `9679d524e`. Status `blocked`: verification 1's providers (11.25/11.26/11.28, with 11.29 and 27.16) do not exist on main. The board identity investigation and the recommendation to 11.25 are recorded; no board UI is implemented.
