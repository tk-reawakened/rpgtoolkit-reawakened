---
type: decision
ticket: 11.25
tracker_id: "#3183"
epic: epic-editor-foundation
status: decided
created: '2026-12-11'
decided: '2026-12-25'
owner_decision: delegated
---

# Decision 11.25 — the project-shared editor metadata contract

**Status: Option A taken on 2026-12-25 under the owner's delegation, "Use your best recommendations", by the coordinating agent session. The owner has not reviewed this packet on its own, and the decision can be revisited.** The published contract is [native-presentation.md](../../../docs/spec/formats/native-presentation.md); nothing is implemented by this packet. This packet decides storage, identity, lifecycle, fallback and group rules only. It does not add a field to a reader, write `.brd` bytes or unblock 30.8 by itself.

## The decision, in one sentence

> Will you approve **Option A** as written — an optional `presentation: { friendlyName?, description? }` owned by the native document or element that displays it, with a required stable local `id` on every annotated contained element, path identity for assets, the lifecycle and display precedence in this packet, and flat per-category groups whose deletion returns members to ungrouped — so 11.26–11.29 and 30.8 can proceed?

## Why this needs the owner, and what already points here

- The issue requires a **person-approved** published contract before any implementation entry starts, and lists what that approval must cover: storage, asset and contained-element identity, ambiguity, move/rename/delete/external-change behaviour, fallback precedence, project ownership, group nesting and group deletion.
- The owner's comment on #3183 (2026-11-19) supersedes the earlier permanent-sidecar draft (#3220): **native documents own Friendly name/description; scene-local elements own theirs; project data owns groups and program/media presentation.** 11.25 now consumes 27.16 (#3234) and owns lifecycle, fallback and group rules. The earlier draft must not become a duplicate native annotation store.
- `docs/design/editor-project-metadata.md:3` records that direction but explicitly leaves the exact contract fields and lifecycle "to be specified and verified".
- The 30.8 investigation (`_bmad-output/initiative-rpgtoolkit-reawakened/epic-board-authoring/story-name-and-describe-scene-elements-through-shared-presentation-services-plan.md`, "Board-specific identity investigation") reached the same shape from board data: slot indexes shift, so a board-local map keyed by slot attaches names to the wrong element.

## Recommendation

**Option A — inline, owner-local presentation with a stable local identity.**

The metadata is exactly two optional short texts: `friendlyName` and `description`. They live inside the object that already owns the thing being displayed: the native document for the document, the native scene record for a placement/region/interaction, and the project root only where the source format has no native place for it (programs, standalone media, legacy assets). Nothing stores a second copy. `presentation` is a declared core field of a closed contract, never the inert `metadata` stamp and never a plugin block.

## What counts as editor metadata (and what does not)

| In scope | Out of scope |
|---|---|
| `friendlyName`: one short line shown instead of the derived label | Gameplay names (`character.name`, item name, variable handle, script-visible vector handle) |
| `description`: a short hover/focus explanation | References, dependencies, startup entries, group membership as a reference manifest |
| Where the object is organized (project groups) | File paths, file contents, `.brd` bytes, generated output |
| — | `tags`, `metadata`, `pluginData`, history, layout/preferences, long-form notes |

A friendly name never renames a file, changes a reference or changes behaviour. The underlying filename/reference stays available so equal friendly names can be told apart.

## Existing-metadata investigation (the evidence behind the choice)

| Claim | Evidence |
|---|---|
| A native scene is a **closed** contract: the top level and every nested mapping admit only listed keys, except a plugin block's `data`. | `docs/spec/formats/native-scene.md:39` |
| Adding a new optional property is a **MINOR** contract change, and existing documents stay valid. Before 1.0.0 a contract is pre-release and free to change. | `docs/spec/formats/native-contracts.md:63`, `docs/spec/formats/native-contracts.md:70-72` |
| The scene already has optional local `id`s on shading, lights, vectors, triggers, items and images, and a required `instanceId` on pack placements. | `docs/spec/formats/native-scene.md:204`, `docs/spec/formats/native-scene.md:219`, `docs/spec/formats/native-scene.md:231`, `docs/spec/formats/native-scene.md:249`, `docs/spec/formats/native-scene.md:267`, `docs/spec/formats/native-scene.md:285`, `docs/spec/formats/native-scene.md:299`; `packages/native-data/src/scene.ts:81-160` |
| Local ids are lowercase kebab-case and unique within their list; they are not document identities and are never case-folded. | `docs/spec/formats/native-scene.md:76` |
| A document/asset identity is its project-relative path, extension included; a rename is a new identity and known references are rewritten by an explicit rename. | `docs/spec/formats/native-contracts.md:130-138`; ADR 0022 D1 |
| The scene already has display fields that would otherwise compete: root `name`, vector/terrain `label`. They are editor-only and dropped by a build. | `docs/spec/formats/native-scene.md:43`, `docs/spec/formats/native-scene.md:231`, `docs/spec/formats/native-scene.md:438-444` (U2/U3/U7) |
| A `.brd` has **no** name or description field; its records are fixed fields and unknown residue is preserved only so an edit cannot destroy data. | `docs/spec/formats/board.md` field tables; `packages/editor-model/src/board-document.ts:20` |
| The board identifies a record by slot index only; a build already reports a native record `id`/`label`/`name` as dropped. | `docs/spec/formats/native-scene.md:439-444`; `packages/editor-model/src/scene-build.ts:56` |
| The owner direction for ownership and the project root is already written down. | `docs/design/native-authoring-format-set.md:29-43`, `docs/design/native-authoring-format-set.md:58-100`, `docs/design/native-authoring-format-set.md:107-114`; `docs/design/editor-project-metadata.md:3-13` |

**Feasibility of Option A:** not merely possible — it is the shape the closed contracts already support. `presentation` is added as a declared optional field (MINOR bump, `docs/spec/formats/native-contracts.md:63`); an annotated record requires the `id` the contract already defines (`docs/spec/formats/native-scene.md:76`, `docs/spec/formats/native-scene.md:204` etc.). Existing documents without `presentation` or `id` stay valid and run. No format constraint blocks this option.

## Options considered

| | Storage | Identity key | Migration from TK3 | Ownership and round-trip | Main failure mode | Verdict |
|---|---|---|---|---|---|---|
| **A. Inline `presentation` on the owner** | Optional field on the native document and on each native scene record; project root only for programs/media/legacy assets | Document/asset: path. Contained element: required local `id` | TK3 has no metadata; explicit scene conversion assigns ids. Existing native `name`/`label` migrate in one pre-1.0 cutover | The object that owns the thing owns the text. Builds drop what `.brd` cannot hold and note it | Annotating a legacy board requires explicit conversion | **Recommended** |
| **B. Project sidecar keyed by stable id** | One project metadata file keyed by document path + element id | Same ids as A — the sidecar cannot work without them | Sidecar starts empty; conversion still assigns ids | Two owners for one annotation: the document and the sidecar can disagree, and a missing sidecar loses names that the document could have kept | Stale/unreadable sidecar, duplicate data, external edits, one more file to keep in sync. The owner direction explicitly forbids a permanent sidecar duplicating native fields | Rejected |
| **C. Slot/path-keyed project map** | Project map keyed by board path + slot index (or path alone) | Mutable slot/path | No ids needed, so it looks cheap | Attaches to whatever now occupies the slot | Deleting slot 2 renames slot 3; reorder renames everything after it; a file rename leaves stale entries — the exact silent misattachment the issue forbids | Rejected |
| **D. Names in `.brd`/legacy fields** | New bytes/fields in the legacy board or a legacy field reused as a name | Slot / legacy field | Would write on first edit | Editor-only data leaks into a legacy format and residue handling changes | `.brd` has no such field (`docs/spec/formats/board.md`); writing one risks destroying legacy data and breaks direct-edit compatibility | Rejected |

Also rejected in the 30.8 investigation: a content hash as identity (duplicates collide; an ordinary edit renames the element).

## Option A — the proposed contract text

### 1. Storage and ownership matrix

| Displayed thing | Where its presentation lives | Identity |
|---|---|---|
| Native document (scene, character, item, enemy, animation, tileset, pack, project) | `presentation` on that document | The document's project-relative path |
| Scene-contained element: shading, light, vector, trigger, item placement, image, pack placement | `presentation` inside that element's record | The record's local `id` (`instanceId` for a pack placement) |
| Board placement, region or interaction | The scene record that represents it (board placements are a view of scene records) | Same local `id` |
| Program, standalone media, legacy asset shown in the Game drawer | Project root `resourcePresentation`, keyed by the asset's project-relative path | The asset path |
| Group name and membership | Project root `organization` | Group `id`; member asset path |
| Gameplay name, handle, reference, description-owning legacy field | Untouched existing field | Unchanged |

`presentation` is a closed shape with exactly `friendlyName` and `description`, both optional text. It is not `metadata` (which the core never reads and which cannot change what a build writes), not `pluginData`, and not a second copy of a gameplay name.

### 2. Asset and document identity

- Native documents and assets are identified by **project-relative path with extension**, compared ASCII-folded, per `docs/spec/formats/native-contracts.md:130-138` and ADR 0022 D1. There is no new global UUID system.
- A supported rename changes identity through the reviewed rename operation, which rewrites known references and any `resourcePresentation` key in the same operation.
- An external rename or move cannot be inferred. The old entry stays as **unresolved data**, is reported, and is never matched to a different file by friendly name, content or proximity. A file that disappears is reported the same way; if the same path returns, the same identity resolves again and the UI says so.
- Duplicate paths after folding are an error naming both paths (`docs/spec/formats/native-contracts.md:135`), not a guess.

### 3. Contained-element identity

- An element that carries `presentation` **MUST** also carry a non-empty local `id` in the same record. The checker refuses `presentation` without `id`, and refuses duplicate ids within a list. This is a reader error, not an editor warning.
- `id` grammar is the existing lowercase kebab-case rule (`docs/spec/formats/native-scene.md:76`). `instanceId` is the pack placement's spelling.
- The editor assigns a fresh `id` when it creates an element. It also assigns one when an explicit conversion creates native records, so an imported scene is annotatable.
- Existing native records without an `id` stay valid and run; adding a name to one assigns an `id` at that moment. Existing documents are never rewritten merely by being opened.
- Slot index, array position and display order are **never** identity and never key an annotation.

### 4. Lifecycle

| Event | Behaviour |
|---|---|
| **Create** | Fresh `id`; no `presentation`. |
| **Move / reorder within the scene** | The record carries its `id` and `presentation`; the name follows the element. |
| **Copy / paste within a scene** | Fresh `id`; the text is copied (recommended, matching ordinary editor behaviour). The fresh id prevents two records claiming one annotation. |
| **Copy to another scene** | Fresh `id` in the destination; text copied. |
| **Rename a native file / move an asset** | Path identity changes through the reviewed rename, which updates known references and the project `resourcePresentation` key. Inline `presentation` moves with the file. |
| **Delete an element** | The record and its `presentation` are removed together. Undo restores both. |
| **Recreate after delete** | A new element with a fresh `id` and no name; a fresh recreate is not the old element. |
| **Delete an asset file** | A document's inline text goes with the file. A project `resourcePresentation` entry is retained as unresolved and reported; it never attaches to another path. |
| **External edit that keeps the record** | The name stays. |
| **External edit that removes the record** | The name goes with it. |
| **External edit that changes the `id`** | Treated as remove + add; the old annotation is not reattached. |
| **Duplicate / malformed ids** | Checker error; nothing is attached. |
| **Direct legacy `.brd` editing** | No annotation is possible. Derived labels only, until an explicit **Import as Scene** creates native records with ids. |
| **Build / export** | `presentation`, `id`, `label` and document `name` are not written into a `.brd`; each is reported as a dropped note (`docs/spec/formats/native-scene.md:438-444`). Source remains the truth. |

### 5. Display fallback precedence

For a **document or asset** in the Game drawer:

1. `presentation.friendlyName`, trimmed and non-empty.
2. The kind's declared existing display/game name when non-empty (for example a character's own name).
3. The project-relative filename, extension included (the UI may visually de-emphasise the extension).

For a **contained element** (placement, region, interaction):

1. `presentation.friendlyName`, trimmed and non-empty.
2. The kind's existing display value: a waypoint vector's script-visible handle, a program filename, an item file, an image source, a pack asset id.
3. The local `id` rendered with its kind (for example `Wall north`).
4. Kind + ordinal (`Wall 3`) as a **last-resort display only** — never written, never identity, never used to match metadata.

Rules common to both:

- Trim leading and trailing whitespace before display and before writing; a value that is empty after trimming is **unset**.
- Clearing removes the field; no empty or whitespace-only string is persisted.
- The description is never used to derive a name.
- A name never writes to a game-visible field and never changes a reference.

### 6. Migration and cutover (pre-1.0, one cutover)

- The scene contract is currently `1.0.0-pre.2` (`docs/spec/formats/native-scene.md:27`). Add `presentation` as an optional declared field and require `id` when `presentation` is present; bump the pre-release version. This is a MINOR/additive change under `docs/spec/formats/native-contracts.md:63`.
- Migrate the existing display-only fields into the chosen shape **once**, with no competing second name field: scene root `name` becomes `presentation.friendlyName`; a vector/terrain `label` becomes `presentation.friendlyName`. Gameplay fields are untouched.
- Because the contract is pre-1.0, the cutover may tighten these fields (for example removing root `name`); no 1.0 promise is broken. 27.16 (#3234) specifies the same migration for `.tkrproj`.
- A legacy project with no metadata opens and runs unchanged. Import creates no metadata unless the user authors it.

### 7. Group rules (the issue's remaining open questions)

- Groups are **flat within each existing Game-drawer category** for v1: no nesting. Rationale: nesting adds cycle, ordering and recursive-delete rules with no demonstrated user need; the design already recommends flat groups (`docs/design/native-authoring-format-set.md:107-114`).
- An asset belongs to **at most one group in its category**, or none. Ungrouped assets remain directly under the category.
- Group `id` is a stable local identifier, not a path; the group's display name is ordinary presentation text.
- **Deleting a group returns its members to ungrouped.** It never deletes an asset, a file, a reference or an annotation. Undo restores the group and its membership.
- Membership keys an asset by path identity. A missing asset leaves an unresolved membership that is reported and retained, not dropped or re-pointed. An externally added file appears ungrouped.
- Grouping organizes the view only: it never moves, renames or rewrites a file, a reference or a gameplay name.
- Cross-category labels and nested groups remain future possibilities, not committed work.

## What each consumer builds once this is ruled

| Entry | What it does against this contract |
|---|---|
| **11.26** (#3184) | Implements persistence once, through platform-services: reads/writes inline `presentation` in its owning document and project `resourcePresentation`/`organization` in the project; resolves ids; reports unsupported moves, deletion, external changes and ambiguity without attaching anything to another object; never writes editor-only bytes to a legacy asset. |
| **11.27** (#3185) | Builds the Game-drawer group UI under the flat-group and delete-returns-to-ungrouped rules above; proves files and references are byte-identical after grouping. |
| **11.28** (#3186) | Builds the shared name/description component and applies the exact fallback precedence; description discovered on hover and keyboard focus with screen-reader and touch access. |
| **11.29** (#3187) | Keeps **Friendly name…** and **Rename file…** separate; implements the reference-safe rename; proves metadata still resolves after a supported rename. |
| **30.8** (#3188) | Resumes against this contract: a board placement/region/interaction stores `presentation` in its own scene record, keyed by a required local `id`; move keeps it, delete removes it, and a legacy board gains nothing until explicit conversion. No board sidecar, no stub. |

**Acceptance statement for 30.8:** "A scene element annotated through 30.8 stores `presentation` in its own record under a required local `id`; the name follows a move/reorder, disappears with a delete, is never keyed by slot, and a legacy board gains no field until an explicit Import as Scene."

**Correction made on publication:** the storage matrix in section 1 did not list terrain regions, but section 6 moves their `label` into `presentation.friendlyName`. The published page lists terrain regions among the elements that carry `presentation`.

## What this packet deliberately leaves open

- The exact `.tkrproj` field spellings, root identity and row-by-row `.gam` ledger: **27.16 (#3234)**, which must specify them before 11.26/11.27 write a project root.
- Description length limits and UI wording: **11.28**, within the trimmed-text rule here.
- Nested groups and cross-category labels: future possibilities, not approved work.
- Plugin interaction: `presentation` is a core field; plugin data continues under `pluginData` and is unaffected.

## Consequences

**If approved:** 11.26, 11.27, 11.28 and 11.29 can start; 30.8's gate gains its contract row; the format work in 27.16 can adopt the same presentation/migration rules without inventing a second store.

**If not approved:** 30.8 stays `blocked` (its plan requires this contract, 11.26 and 11.28), no implementation entry starts, and the project keeps the current design direction without a testable contract. An alternative must then answer the same identity and lifecycle questions before any code.

## Approval

- [x] Option A approved as the storage and ownership contract.
- [x] Contained elements require a local `id` whenever they carry `presentation`; copies get a fresh id and keep the text.
- [x] Lifecycle, external-change and ambiguity rules approved as written.
- [x] Display precedence approved as written.
- [x] Flat per-category groups approved; deleting a group returns members to ungrouped and never deletes assets.
- [x] The pre-1.0 migration of root `name` and vector/terrain `label` into `presentation.friendlyName` approved as one cutover with no dual name fields.

Ruling: approved as written, under the owner's delegation ("Use your best recommendations"). Date: 2026-12-25. Taken by: the coordinating agent session, not by the owner in person. Open to revision.
