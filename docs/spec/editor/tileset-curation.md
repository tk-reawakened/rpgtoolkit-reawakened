# Curating tilesets

Arrange tiles, copy them between sets, and review what a change will affect before saving it. The editor works on drafts: choosing a tile, changing the display, or cancelling must not change a project file.

These are Reawakened editing rules for the retained tileset tools, not a claim that every detail matches the old editor. Existing file formats and the specified permanent square-to-isometric conversion remain unchanged.

## Workspace and drafts

Open **Curate tilesets** from the shared artwork browser or command palette. Legacy entry uses the existing tileset browser; native entry uses the scene's existing native inventory and owning-game session. Bind native entry to the selected inventory candidate, not successful brush preparation: an animated-only or other non-brush palette must be curatable without a brush-compatible palette in the game. Both routes feed the same curator. Pane choices remain local to the draft; do not extend the legacy preview dispatcher by pretending a `.tkrtst` is a tile bitmap, or create a competing catalogue. Show two labelled sets, paths, selected-tile previews and a compact operation bar. Match the Connected Editor's sheet-first hierarchy and inspector; at narrow widths, stack rather than overlap. Publication refreshes the current shared selection without selecting an unrelated asset. Cancellation preserves the board → artwork → board return path.

Each pane selects a saved `.tst`, `.iso` or `.tkrtst` in the same owning game. Exclude generated or claimed legacy output targets: their native producer owns those bytes. A pair is either legacy or native; mixed pairs are refused because a numeric legacy slot is not a native tile identity. Selecting the same file in both panes is refused, including case aliases. One populated pane is sufficient for operations within a set.

The draft retains the exact source bytes and revision evidence. Each accepted draft operation has draft Undo and Redo; these do not enter the source document's history. Changing a pane with staged work requires applying or discarding that draft first. **Cancel** discards all staged changes and returns to the prior browser selection. No file, dirty flag, source Undo/Redo entry or recovery group changes before confirmation.

Display width is a positive whole number of tile columns, from 1 through 32. It changes only the view; it does not reorder or save tiles. Empty legacy sets have no selected tile. Native sets must retain at least one member because their format requires a non-empty palette.

Each pane has its own page start and its own registered paging command. Typing a page in one pane never changes the other pane's page, selection or unsubmitted page input. When an edit, Undo or Redo changes a set's page, only that pane follows the changed page; the other pane keeps its unsubmitted page input.

Every operation, including selection, pane navigation, draft history, review and confirmation, is a registered editor command. Pointer dragging and keyboard move controls invoke the same reorder command. Use browser focus, scrolling and accessibility rather than a separate input system.

Each command reads the live form, drag and pane state when it is invoked, never a value captured when the curator opened. Each pane keeps its own pending page start and destination text, and the drag reorder command moves the tile being dragged rather than whichever tile was selected before the drag.

Disable a command whose required input is absent or unusable in the current state instead of sending it. If an invalid request still reaches the host, settle it with a correlated `invalid-request` error that names the request and the field to fix, and leave the curator usable for the next action.

## Legacy operations

Legacy indices are one-based in the UI. Operations below refer to the currently selected tile; insertion has a visible position before a tile or at the end. Validate the extension/version/detail combination: TST is version 20 with detail 1–6; ISO is version 30 with detail 150. Keep each set's version, detail, unchanged tile blocks and its own accepted trailing residue, even after deleting to zero. Residue belongs to that file, not to a transferred tile.

| Operation | Result |
|---|---|
| Insert from the other set | Copy the selected tile at the chosen position; leave the donor unchanged. |
| Delete | Remove the selected block and shift later indices down by one. |
| Insert blank | Insert one fully transparent tile in the destination's existing storage format. |
| Move up, move down, or drag | Move one tile to the displayed final position; preserve the relative order of the others. Moving to the same position changes nothing. |
| Remove exact duplicates | Keep the first byte-identical block and remove later copies, in original order. Do not combine merely similar colours. |

A set cannot exceed 32,767 tiles. An operation that would exceed the limit is refused without changing either draft. The UI shows the resulting order and selected tile before confirmation.

### Transfer formats

- `.tst` to `.tst` keeps the stored dimensions. Matching details copy stored bytes. Whenever details differ, use an exact colour conversion into the destination's existing palette or true-colour format, including transfers between the 256-colour and 16-colour details. Refuse a colour that cannot be represented, an opaque transparency-key collision, or unequal stored dimensions; never resize or quantize silently.
- `.tst` to `.iso` uses the existing permanent conversion, including its explicit 16-to-32 expansion and transparency-key refusal. Show the converted diamond before insertion.
- `.iso` to `.iso` copies the stored diamond samples unchanged.
- `.iso` to `.tst` is not a supported direction. Refuse it rather than invent an inverse of the lossy permanent conversion.

These refusals preserve the destination format and make any change of appearance explicit.

### Single-tile files

**Import GPH** matches a wildcard against the normalized `/`-separated references returned by the shared browser's recursive Tiles-folder inventory. Matching is ASCII case-insensitive: `*` matches any characters, including `/`, and `?` matches one character. Other characters are literal. Show all matches in normalized path order before inserting them, and report an empty match. An unreadable directory, invalid tile, unrepresentable colour or incompatible size refuses the batch rather than silently skipping files. Original `.gph` files are never changed or removed.

Decode GPH through the existing reader and runtime colour interpretation, but validate authoring input before colour expansion: complete integer tokens, supported detail/compression, positive RLE counts that total exactly the stored pixel count, and legal samples. True-colour details 1, 2, 4 and 6 allow `-1` or 0…16777215. Detail 3 allows `-1` or 0…255; detail 5 allows `-1`, 0…15, or transparent 255. Refuse decimal prefixes, overflow, missing or extra samples with the file and line; do not change the runtime reader's permissive compatibility behavior. In particular, details 4 and 6 use COLORREF values, not the old-editor palette interpretation. Keep opaque `(0,1,2)` distinct from GPH's transparent `-1` until destination encoding. Show the decoded preview. TST insertion uses the exact conversion above; ISO insertion uses the same permanent conversion as a TST donor.

**Export GPH** writes the selected TST tile at its stored 16×16 or 32×32 size as true-colour detail 2 or 1, compression 1. Preserve every stored pixel's visible colour and transparency; do not export indexed details 4 or 6, whose engine and old-editor interpretations differ. Export does not change the source set. An existing destination requires an explicit replacement review. ISO-to-GPH is refused for the same reason as ISO-to-TST: GPH has no diamond shape or lossless inverse-conversion contract.

An export destination must not resolve to any input in the same review, including wildcard GPH donors and case aliases. Replacing an unrelated existing GPH remains possible after impact review; replacing a donor would violate the unchanged-original guarantee.

## Native identity and ownership

A native member names a standalone `.tkrtle` path. Its position in the palette is not its identity, its source rectangle, or its generated legacy slot. Never turn a presentation change into an artwork edit.

- **Reorder** changes only the `tiles` sequence. Keep the tile documents, terrain rules, source rectangles, frame and region IDs, and every existing output slot unchanged.
- **Duplicate** creates an explicitly named, absent `.tkrtle` path and inserts that new identity in the same palette. Copy the source tile's complete bytes, including its animation, geometry and plugin data. It shares the existing artwork sources; no new PNG is generated.
- **Transfer to the other set** copies to a new standalone path, leaving the donor's membership, bytes and slots untouched. This is the native counterpart of inserting a copy from the other legacy set, not an ownership move. A single tile path cannot belong to two sets. Existing consumers keep referencing the original tile.

Allocate after the destination's highest recorded slot, counting reserved rows toward the limit. Allocate one row for a still tile and one per authored cel in cel-list order, including unused and transparent cels; repeated timeline references reuse that cel's row. Never compact, reuse or renumber existing rows. Refuse projection, cell-size, capacity or output-representability conflicts. Validate the proposed palette with the slot planner and actual sample encoder even when no scene uses it; compiling one unrelated scene is not sufficient.

If a palette is currently usable as a saved whole-source region brush, prepare its proposed form through that same provider before accepting a change. Refuse overlapping cells, mixed frames, animations or other changes that would make that brush unusable; explain that the author can copy into another compatible palette instead. Show and require acknowledgement of any valid footprint change. Reorder must preserve the footprint and remain stampable. General palettes that were not whole-source brushes can still duplicate entries; do not claim those palettes have become region brushes.

Native edits preserve comments, quote styles, line endings, unrelated keys, and opaque plugin data. Reorder retained sequence records without regenerating the whole document; newly inserted records may use the existing local style. A copied tile keeps its exact bytes. Build fresh generated output through the existing scene provider when required; the curator never patches generated TST/TAN files behind that provider.

## Reference-impact review

Before confirmation, show changed files, the before/after order, and separate lists headed **Known uses** and **Uncertain or unexamined uses**. Recompute this review when either draft changes.

Known legacy uses come from successfully decoded board tile lookups, tile-bitmap cells, animated-tile frames, animation frame image references, and every declared native-scene tile-reference site: palette, override and `floors[].boundarySources.walkableTiles[]` legacy values. Resolve them through the existing project path and tile-reference rules; the native path-reference inventory alone does not include legacy scene values. Include consumers of a GPH file before replacing it. Name the owning file and field or index. Report decode/read failures, unsupported files and incomplete inventory separately. RPGCode may construct names dynamically; a static scan cannot prove that a tile is unused. Keep that warning even when no known use is found.

For legacy insertion, deletion, duplicate removal and reorder, explain that existing numeric references are not automatically rewritten and may now show different artwork or become invalid. Show affected known indices and require explicit acknowledgement. Copying at the end does not renumber earlier tiles, but it still requires destination review.

Native review lists declared scene, recipe and slot references through the existing native inventory, plus known legacy consumers of the affected generated targets. Reorder and copy preserve all prior generated slot numbers and animated filenames. Identify dependent scenes that need rebuilding through the existing provider before Play or packaging; stale generated output is not success. Check both already placed cells and fresh preparation/stamping of saved region brushes. Never label an incomplete scan as safe. Native publication requires a complete ownership inventory and a valid proposed graph; unreadable or ambiguous unrelated documents refuse publication.

## Confirmation, failure and recovery

Confirmation freezes the proposed bytes, exact paths and original declared game. Pin authoritative open-document instances and monotonic edit revisions or native text versions, not only content hashes: edit followed by Undo invalidates a live review. Recheck inventory membership too, so a newly created consumer cannot escape the review. Before capture and each receiving-boundary write, validate ownership, source/output claims and current versions. Files not yet written must match their reviewed before-version; completed files and dependencies must match a durable write receipt or an explicitly reviewed unchanged version. Never mistake the curator's own successful writes for external drift.

A pre-capture refusal changes no source or recovery data. A refusal after checkpoint capture retains an honest pending/failed record even if no target write succeeded. Structural publication starts fresh per-document Undo history only after successful writes, with this consequence shown before confirmation. Use accepted replacement and normal save for safe open custom documents, carrying live authority through the receiving write. If an open host text editor cannot honor the exact-byte and structural-history policy, require closing it; do not bypass its authoritative text buffer.

If accepted replacement succeeds but saving fails, report the accepted-but-unsaved buffer separately from disk and receipts. Ordinary Save must not later publish it using stale approval. Offer fresh review or explicit discard back to valid persisted content; unreadable partial disk content requires reviewed repair first. Do not silently discard edits made while a save was pending.

Recovery can find several independent unsaved copies of the same document, for example after separate editor windows or a workbench backup and a retained journal diverge. Never silently replace one copy with another or choose by an unrelated revision counter. Show the available copies and require an explicit choice of the version to open; retain every unchosen copy for a later recovery choice. Discard or successful repair retires only the chosen copy, not another window's work. When the host cannot tell whether a predecessor is still owned by another window, retain it and label it as a possible duplicate for the author to resolve explicitly. If the host cannot safely list, preserve, or distinguish the copies, refuse the recovery and explain why rather than opening the disk version as though no work existed.

When a host cannot coordinate recovery copies safely, retain them rather than performing an unsafe discard or cleanup. If safe recovery storage cannot accept another write, refuse the write before relying on it and explain the limitation; never evict an unresolved copy to make room. The author can resolve or export their work through the available safe choices. Recovery can therefore be limited on a host that cannot provide the required coordination.

Reversing curation goes through reviewed project recovery, not one palette's Undo or an unreviewed timeline/named-checkpoint replacement. Record a durable structural-review marker for each affected path in canonical history before its first target write. Historical replacement of that path must route through curation review; deleting an individual group must not erase this protection. Ordinary editing and its new working Undo stack remain available after successful publication.

Record a schema-4 `before-curation` checkpoint before the first target write. Alongside the existing dependency, before/after and receipt fields, persist `curationOwner: {mainPath, projectFolder}` with the original declared game's exact project-relative spelling. Older readers must refuse this schema without modifying it. Every later review checks that original owner; a new game now claiming the paths does not inherit the old authorization.

Schema 4 explicitly covers its reviewed `.tst`, `.iso`, `.gph`, `.tkrtst` and `.tkrtle` targets, even if an extension has no registered document kind. Capture required prior and intended content under the existing per-file history size limit. If a required version is over the limit or cannot be captured, refuse before target writes; do not silently mark it uncovered and proceed. Ordinary saved-version and named-checkpoint coverage is unchanged.

Create copied tile documents before palettes that name them. Serialize same-editor path/output claims and recheck absence at the receiving write boundary. Use exclusive creation where available; otherwise visibly disclose the existing **single-user, non-atomic creation** limitation: an external writer can create a path after the check and have it replaced. Do not describe the check as filesystem exclusivity. Observed collisions are refused even when bytes match. A fresh recovery group includes already-written prerequisites as checked, unchanged rows when needed; dependencies cannot point outside the group. No cross-file atomic save or rollback is promised.

Take the project and scene write locks before entering the serial checkpoint queue. Curation, native creation and retry all use that order, and queue actions acquire no further locks, so no inversion (deadlock) is constructible.

Stop at the first failed write and show each written, failed or pending file. A failed write may have left partial bytes; a matching read is not a durable receipt. Keep the draft and persistent recovery record. Cancellation before confirmation creates neither; after capture it retains the record even if no target was written, and after a partial write it does not claim that already-written files were undone.

Generic **Retry**, **Apply** and **Restore** must refuse curation groups. **Review remaining** builds a new proposal against current files; it never replays old intent blindly. A damaged or unreceipted recorded target can be repaired only after explicitly showing its current state and obtaining a fresh decision. Validate the repaired candidate graph while retaining the observed bytes as the new before-version. This does not excuse an unrelated invalid or ambiguous document. A matching unreceipted copy is not automatically owned: explicitly adopt it as an existing file or choose another destination, and never later delete it as a proven creation.

Both remaining and inverse proposals preserve valid intervening edits too. Apply only an isolatable reviewed change to current content, retaining unrelated comments, plugin data and authoring changes; otherwise refuse that dependent portion with a located explanation. Merely storing the changed current file as the new before-version is not permission to overwrite its unrelated edits.

**Review restore** proposes an inverse, not exact rollback. Legacy recovery obeys the existing saved-slot floor: restore compatible earlier pixels while retaining later saved slots and pixels, reporting their one-based numbers. Confirmed initial Delete and Dedupe are intentional index edits; recovery is not permission to perform them again.

Native recovery preserves the highest allocated slot. Removing a copied member retires its allocations to reserved rows, including trailing rows; no slot is reclaimed or reused. Refuse the dependent inverse if a new saved or authoritative unsaved consumer needs the copied tile, its membership or generated slots. Keeping only its `.tkrtle` while removing its owner is not safe. Remove a created tile only with a durable creation receipt, unchanged bytes and a reviewed graph permitting removal. Refused portions retain the file, membership and allocations together. Review all remaining unknown/dynamic uses honestly.

For an inverse that removes a created tile, first durably save and receipt the palette's membership removal and slot tombstones. Deletion depends on that receipt and revalidation of the resulting owner graph. Failure before that receipt leaves the tile in place; failure afterwards can leave an unreferenced tile, never a palette naming a deleted tile.

Every recovery publication records a new schema-4 curation group linked through `restores`, with its original game binding, current before-versions and per-file results. It remains subject to reviewed recovery rather than becoming an ordinary unguarded restore. An ordinary restore is still bound to the exact bytes the creator confirmed: it settles first and compares the resulting bytes with those expected bytes, and if an edit accepted during settlement changed them it refuses without writing or saving, names the file and asks the creator to choose the version again.

## Acceptance evidence

Reopen GPH exports at both stored sizes and compare detail, transparency and visible pixels. Use independently expected one-based results for wildcard ordering, insertion, forward/backward moves and first-survivor deduplication. Use asymmetric square-to-ISO fixtures and report the actual donor index on conversion refusal. Cover zero tiles, exactly 32,767 tiles, and refused overflow without partial draft mutation.

Native proofs cover still and animated copies, unused/transparent cels, high-water overflow, an unused indexed target that cannot encode a colour, existing placed cells and fresh brush preparation/stamping. Enter the curator from an animated-only inventory without preparing a brush. Recovery proofs include a new saved override, a new unsaved reference, valid intervening plugin edits, an unreceipted byte-matching copy, and interruptions before/after the palette-inverse receipt. Exercise a located legacy boundary reference, a same-count timeline/named-checkpoint reorder bypass, over-limit/unreadable checkpoint content, pre-/post-capture refusals, failed-save buffer handling and GPH donor/export alias refusal. Assert on-disk untouched text and complete copied tile bytes, including flow/block sequences, comments, CRLF and opaque plugin text; both value round-tripping and parsed-tree reprinting must make those preservation tests fail.

Run real save/reopen and board → artwork → board journeys in the browser host and the packaged VS Code extension. Draft screenshots alone do not establish host publication or recovery correctness.

## References

- [Retained tileset tools](../../editor-features.md), T-38; [story #1730](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/1730).
- [Legacy tile storage and conversion](../formats/tiles.md).
- [Native palettes and persistent slots](../formats/native-tileset.md); [standalone tiles](../formats/native-tile.md); [native scene references](../formats/native-scene.md).
- [Shared creation and recovery](../editor-animation-authoring.md#persistent-checkpoint-groups).
- [Connected Editor visual reference](../../design/connected-editor/README.md).
