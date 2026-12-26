# Friendly names, descriptions and Game-drawer groups

**Status: decided contract.** The [scene contract](native-scene.md#names-and-descriptions) implements it from `1.0.0-pre.3`; the other native contracts and the project fields are not implemented yet. This is a **Reawakened rule** for the editor's own metadata, not a Toolkit 3.1 behaviour. It publishes Option A of [decision 11.25](../../../_bmad-output/initiative-rpgtoolkit-reawakened/epic-editor-foundation/decision-11.25-editor-metadata-contract.md) ([#3183](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3183)). It sits on the common rules of [native-contracts.md](native-contracts.md).

**How it was decided.** Option A was taken on 2026-12-25 under the owner's delegation, "Use your best recommendations", by the coordinating agent session. The owner has not reviewed this text on its own. It can be revisited. Nothing outside Option A was decided: what the packet left open is [still open](#not-decided-here).

## In plain words

You can give a thing in your project a friendly name, such as "Talk to old man", and a short description of what it is for. The editor shows the name instead of the file name or a label like "Program 3". This changes nothing in the game: no file is renamed, no script sees the text, and a build does not put it in the board. You can also sort the assets in one category of the Game drawer into groups. Groups only change what you see in the drawer.

A project with none of this opens and runs as before.

## What this metadata is, and is not

| Editor metadata | Not editor metadata |
|---|---|
| `friendlyName`: one short line shown instead of the derived label | Gameplay names: a character's name, an item's name, a variable or waypoint handle, any script-visible name |
| `description`: a short explanation shown on hover or keyboard focus | References, dependencies, startup entries |
| Which group of its category an asset is shown in | File paths, file contents, `.brd` bytes, generated output |
| | `tags`, `metadata`, `pluginData`, history, layout preferences, long notes |

Authored game data stays authoritative for behaviour and references. Metadata is never a second copy of a reference, and it belongs to the shared project, not to one user's preferences.

## The `presentation` mapping

```yaml
presentation:
  friendlyName: Talk to old man
  description: The conversation shared by the village greeting interactions.
```

`presentation` is a **closed** mapping with exactly two keys, `friendlyName` and `description`, both optional text. It is a declared core field of the contract that carries it. It is not `metadata` (which the core never reads and which cannot change what a build writes), not `pluginData`, and not a second copy of a gameplay name. Plugin data stays under `pluginData` and is not affected.

- A value is read and written with leading and trailing whitespace removed. A value that is empty after that is **unset**.
- A writer never persists an empty or whitespace-only string. Clearing a value removes its key; clearing both removes `presentation`.
- The description is never used to derive a name.
- Writing a name never writes a game-visible field and never changes a reference.

A native contract accepts `presentation` once its own page declares it. Until then its reader refuses the key, because every contract's top level is closed. Each contract page declares it in the same change that teaches its reader the field, with a pre-release version bump.

## Storage and ownership

Each annotation has one home: the object that already owns the thing being displayed. Nothing stores a second copy, and there is no sidecar file.

| Displayed thing | Where its `presentation` lives | Identity |
|---|---|---|
| Native document (scene, character, item, enemy, animation, tileset, pack, project) | `presentation` on that document | The document's project-relative path |
| Element inside a scene: shading layer, light, vector, trigger, item placement, image, pack placement, terrain region | `presentation` inside that element's record | The record's local `id` (`instanceId` for a pack placement) |
| Board placement, region or interaction | The scene record that represents it | That record's local `id` |
| Program, standalone media file or legacy asset shown in the Game drawer | Project root `resourcePresentation`, keyed by the asset's project-relative path | The asset path |
| Group name and membership | Project root `organization` | The group's `id`; each member's asset path |
| Gameplay name, handle, reference, or a description a legacy format already has | The existing field, untouched | Unchanged |

The project root is the project document whose field spellings [#3234](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3234) specifies. Nothing is written to `resourcePresentation` or `organization` before that is published.

A legacy file never gains an editor-only field or byte.

## Identity

**Documents and assets** are identified by their project-relative path with extension, compared with A to Z folded, as [native identity](native-contracts.md#identity) says. There is no global UUID.

- A supported rename changes identity through the reviewed rename operation, which rewrites known references and any `resourcePresentation` or `organization` key in the same operation.
- A rename or move made outside the editor cannot be inferred. The old entry stays as **unresolved** data, is reported, and is never matched to another file by friendly name, content or nearness. A file that disappears is reported the same way. If the same path returns, it resolves again and the editor says so.
- Two paths that are equal after folding are an error that names both. No annotation is attached by guessing.

**Contained elements:**

- A record that carries `presentation` **must** also carry a non-empty local `id` (`instanceId` for a pack placement). The reader refuses `presentation` without it, and refuses duplicate ids within one list.
- The id grammar is the existing lowercase kebab-case rule ([scene conventions](native-scene.md#conventions)).
- The editor gives a fresh id to every element it creates and to every record an explicit conversion creates.
- An existing record without an id stays valid and runs. Adding a name to it assigns an id at that moment. Opening a document never rewrites it.
- A slot index, array position or display order is **never** identity and never keys an annotation.

## Lifecycle

| Event | Behaviour |
|---|---|
| Create | A fresh `id` and no `presentation`. |
| Move or reorder within a scene | The record keeps its `id` and `presentation`; the name follows the element. |
| Copy and paste within a scene | A fresh `id`; the text is copied. |
| Copy to another scene | A fresh `id` there; the text is copied. |
| Rename a native file, or move an asset, through the editor | The path identity changes through the reviewed rename, which updates known references and the project keys. Inline `presentation` moves with the file. |
| Delete an element | The record and its `presentation` go together. Undo restores both. |
| Create again after a delete | A new element with a fresh `id` and no name. |
| Delete an asset file | A document's inline text goes with the file. A project entry for that path is kept as unresolved and reported; it never attaches to another path. |
| External edit that keeps the record | The name stays. |
| External edit that removes the record | The name goes with it. |
| External edit that changes the `id` | Treated as a removal and an addition; the old annotation is not reattached. |
| Duplicate or malformed ids | A reader error; nothing is attached. |
| Editing a legacy `.brd` directly | No annotation is possible: derived labels only, until an explicit **Import as Scene** creates native records with ids. |
| Build or export | `presentation` and `id` are not written into a `.brd`, and each is reported as a dropped note ([what a `.brd` cannot hold](native-scene.md#what-a-brd-cannot-hold), which gains a row for each in the revision that adds the field). The scene stays the source. |

A project with no metadata, or with stale metadata (an entry that no longer resolves), still opens and runs. The problem is reported and authored data is neither lost nor rewritten. A malformed `presentation` inside a native document is a reader error, like any other malformed field of a closed contract.

## Which name is shown

**A document or asset in the Game drawer:**

1. `presentation.friendlyName`, trimmed and non-empty.
2. The kind's own display or game name when it has one and it is non-empty (for example a character's name).
3. The project-relative filename, extension included. The editor may de-emphasise the extension.

**A contained element** (placement, region or interaction):

1. `presentation.friendlyName`, trimmed and non-empty.
2. The kind's existing display value: a waypoint vector's handle, a program filename, an item file, an image source, a pack asset id.
3. The local `id` with its kind, for example `Wall north`.
4. Kind and ordinal, for example `Wall 3`, as a last resort for display only. It is never written, is never identity and never matches metadata.

The underlying filename or reference stays available, so two equal friendly names can be told apart.

## Groups

- Groups are **flat** within each Game-drawer category. There is no nesting.
- An asset is in **at most one group** of its category, or in none. An ungrouped asset shows directly under the category.
- A group's `id` is a stable local identifier, not a path. Its name is ordinary presentation text.
- **Deleting a group returns its members to ungrouped.** It never deletes an asset, a file, a reference or an annotation. Undo restores the group and its members.
- Membership is keyed by asset path. A missing asset leaves an unresolved membership that is reported and kept, not dropped or pointed elsewhere. A file added outside the editor shows as ungrouped.
- Grouping changes the view only. It never moves, renames or rewrites a file, a reference or a gameplay name.

## Migrating the older display fields

The scene contract has two display-only fields that would compete with `presentation`: the root `name`, and `label` on a vector or a terrain region. They move into `presentation.friendlyName` in **one** pre-release cutover, with no period in which both spellings name the same thing. A terrain region already requires its `id`. A vector that had a `label` but no `id` is given one. Gameplay fields, including a vector's `handle`, are not touched.

The [scene page](native-scene.md#names-and-descriptions) says how a `1.0.0-pre.2` document is read and upgraded. The project contract's own migration is [#3234](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3234)'s.

An import creates no metadata: only the creator authors it.

## Not decided here

- The project document's field spellings, its root identity and the row-by-row `.gam` ledger: [#3234](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3234). It must specify them before anything is written to a project root.
- Description length limits and the wording in the editor: story 11.28 ([#3186](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3186)), within the trimming rule above.
- What happens when the project document itself cannot be read: the recovery contract belongs with [#3234](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3234).
- Nested groups and cross-category labels: possible later, not approved work.
