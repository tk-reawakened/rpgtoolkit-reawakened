# Native artwork source

> Normative pre-release contract. See [ADR 0046](../../adr/0046-native-artwork-source-and-interchange.md). This page specifies the wire; registry, reader, editor and checker implementations are separate and must remain conformant to it.

### Approved references and semantics

Use one closed, mutually exclusive sample: managed `{source, frame, region}` or raster `{file, rect}`. Both paths are project-relative. A managed sample never carries a second crop or generated raster path. Tile transparency and playback stay outside both reference records.

```yaml
managed: {source: art/village-pond.tkrart, frame: ripple-01, region: bank-ne}
raster: {file: art/imported/odd-grid.png, rect: [39, 5, 32, 32]}
```

`managed` and `raster` are labels for alternatives, not wrapper fields; `.tkrart` is registered for `artwork-source`; the native contract version is `1.0.0-pre.1`. Frame IDs are unique within a source, region IDs name one logical region within that source, and geometry is recorded in each frame. Renames, reorder and geometry changes do not change IDs. A duplicate frame gets a new ID. Missing per-frame region geometry is an error, not inherited. Moving a named region changes consuming crops on rebuild. A missing source, frame or region preserves the authored reference and never selects a neighbour.

### Stamp, path, identity and records

Native artwork source is a standalone document: `.tkrart`, `contract: artwork-source`, `version: 1.0.0-pre.1`; its extension and stamp must agree. It is a document, not plugin data or a PNG sidecar inferred from a filename, because tiles and recipes refer to its ID ([native document test](native-contracts.md#block-or-document)). Use one UTF-8 YAML mapping and the shared [stamp, version, path identity and preservation rules](native-contracts.md#stamp). Preserve shared `tags`, `metadata`, and `pluginData`. Core keys are closed and ordered; every field below, including empty lists and `recipe: null`, is required. Reject duplicate keys, aliases, anchors, merge keys, explicit tags and unsupported core versions/shapes. Opening never upgrades.

The source ID is its project-relative path including extension, using the shared ASCII-folded identity and rename behavior. Write normalized lowercase ASCII paths with `/`; non-ASCII path characters remain case-sensitive. Refuse absolute paths, URI/drive forms, `..`, backslashes, control characters, folded collisions, ambiguous resolution and resolution outside the project through host links. Normalize empty or `.` segments as shared native paths do; reject an empty result. Plugin-owned strings are not interpreted as paths.

| Record | Approved exact core fields and meaning |
|---|---|
| Source | `canvas: [width,height]`; `layers: Layer[]`; `regions: Region[]`; `frames: Frame[]`; `retired: {layers: Id[], frames: Id[], regions: Id[]}`. At least one frame. |
| `Layer` | `{id,name,visible,opacity}`: local ID, non-empty display name, boolean, integer `0..255`. Array order bottom to top. |
| `Region` | `{id,name}`: source-local ID and non-empty display name. |
| `Frame` | `{id,name,durationMs,cels,regions,recipe,overrides}`: ID, non-empty name, positive integer ms, `Cel[]`, `RegionRect[]`, `Recipe|null`, `Patch[]`. Array order is art-preview/exchange order, not tile playback. |
| `Cel` | `{layer,png,offset}`: existing layer ID, native payload path, `[x,y]`; unique layer per frame. Missing cel draws nothing. |
| `RegionRect` | `{region,rect}`: existing region ID and `[x,y,width,height]` in this frame's composite canvas; unique per region, no inheritance; overlap allowed. |
| `Recipe` | `{inputs}`: nonempty ordered `{sample,offset}` list. Each `sample` is exactly one approved reference shape. This is raster assembly, not a terrain/projection program. |
| `Patch` | `{png,offset}`: native PNG path and destination `[x,y]`. Array order is application order; patch pixels replace, including alpha-zero erase. |

`Id` matches `[a-z][a-z0-9-]{0,63}`. Layer, frame and region namespaces are separate and unique within the source. IDs do not change with labels, order, geometry or pixel edits. Duplicating a frame makes a fresh frame ID; a new logical region gets a fresh region ID. Deletion retires IDs; active and retired sets cannot overlap. Reuse requires explicit undo/restore of that same entity. This applies to layer IDs too. Recipe dependency graph uses `(source,frame)` nodes; reject cycles before compose. Persistent terrain rules, anchors, collision and walk-behind stay with tile/tileset owners.

### Pixel coordinates, alpha, bounds, and payload

- Integers are top-left origin, x right, y down. Rectangles are half-open, nonnegative origin, positive dimensions, wholly within source. No source crop clips, resizes, rotates or guesses a grid. Signed placement offset `[-8192,8192]` locates stored top-left pixel; clip only at destination canvas.
- Aggregate refusal bounds for the source and transitive recipe dependencies: UTF-8 YAML <=4 MiB and <=32,768 core nodes; dimensions <=8,192 each and <=16,777,216 pixels per raster/canvas; duration `1..2,147,483,647` ms; <=128 layers, <=4,096 regions, <=1,024 frames, <=4,096 cels, <=8,192 region rectangles, <=4,096 recipe inputs and <=4,096 patches. Sum unique decoded raster inputs <=16,777,216 pixels (64 MiB RGBA); sum all frame canvases <=16,777,216 pixels. Sum unique managed encoded PNG payloads across the complete dependency closure <=512 MiB, each <=128 MiB; count each distinct canonical normalized payload path once (its filename embeds the digest). Stat sizes are preflight only. Read each opened payload through a bounded stream into non-managed staging, charging observed bytes before accepting every chunk against both per-file and aggregate caps; abort on overflow/change. Hash the staged bytes and verify the filename digest, then decode only that verified staged content within its checked dimensions. Compose <=67,108,864 pixel visits per build. Stream frames; cap live RGBA buffers at 256 MiB. Hash import/export also cap 1,024 frames, 16,777,216-pixel sum each for frame canvases, atlas and decoded inputs, 67,108,864 pixel copies and 256 MiB live buffers; every selected, managed or generated PNG is <=128 MiB, JSON <=1 MiB. Check counts and overflow-safe arithmetic before allocation; detect cycles before loading. Any exceeded bound refuses before managed writes/publication; this is an enforceable refusal limit, not a catch-after-allocation target.
- Native payloads are immutable `.tkr-artwork-pixels/<lowercase-sha256-of-complete-PNG-bytes>.png`. Validate digest before reuse. Manifest references only; don't infer ownership, overwrite, or auto-delete by name. Source rename rewrites references, not payload names. Package exclusion remains an admission decision.
- Native managed payloads are canonical PNG: exactly `IHDR`, one or more `IDAT`, `IEND`, valid CRCs; static non-interlaced 8-bit RGBA type 6; no other chunks. Encode decoded samples as straight RGBA in sRGB; preserve all channels in stored payloads. No profile conversion. Missing stored pixels are zero RGBA. Fully empty cel may be omitted; blank frame remains explicit.
- Compose transparent zero canvas: ordered recipe inputs, visible cels bottom-to-top, then patches. Source-over is full opacity for inputs, cel alpha is scaled by layer opacity. For source alpha `s`, opacity `o`, destination alpha `d`: `a=roundHalfUp(s*o/255)`, `n=a*255+d*(255-a)`, result alpha `roundHalfUp(n/255)` and each straight channel `roundHalfUp((src*a*255+dst*d*(255-a))/n)` (`0` when `n=0`). `roundHalfUp(n/d)=floor((n+floor(d/2))/d)`. Normalize zero-alpha composite pixels to zero RGBA. This is encoded-space blend, not linear-light; compositing loses hidden layer RGB. No implicit key, palette, mask, group, scaling or blend mode.

An editor can preview or ordinarily paint an existing target in an input-free selected frame from its accepted working copy without reading the filesystem, including pending cels, even when another frame has inputs. This selected-frame shortcut checks the resulting cel and applicable local bounds; it is not proof that the complete source dependency closure is valid. Adding a paint layer or an effect's hidden original, and preparing saved managed samples, still validate the complete effective closure. In-memory pixel edits follow the [editor working-copy contract](../../editor-features.md#native-artwork-pixel-editing); they add no native wire fields or publication permission.

### Save, failure, recovery and generated freshness

Use [ADR 0022 D4](../../adr/0022-shared-editor-authoring-contracts.md#d4--operations-that-touch-several-documents) and [D12 checkpoint groups](../../adr/0022-shared-editor-authoring-contracts.md#d12--history-and-checkpoint-groups), not a new atomic transaction. Capture source revision and referenced PNG bytes; validate all destinations, compare disk baselines, then durably record prior manifest, intended writes and created paths in the group before first write. Verify/reuse payload bytes; write new immutable PNGs in path order; publish manifest last through authoritative text document. Mark that revision clean only after durable host receipt for its manifest and every new payload. Later edits stay dirty. Preserve unknown plugin bytes and unrelated text by owned splices; refuse if unable.

A host publishing a new payload must make the complete PNG available at the digest path without replacing an entry that appears after preflight. A host may reuse an existing file only after verifying that its bytes match. If the host cannot provide this operation, refuse a save that needs a new payload before publishing the manifest and leave the local edit dirty. The [desktop-first amendment](../../adr/0046-native-artwork-source-and-interchange.md#amendment-2026-12-01-save-new-pixels-on-desktop-first) defines the first supported host; it does not change the document format.

On conflict retain both local dirty work and external bytes. Stop at first failed write, show per-file written/reused, failed and pending. Before manifest publication old manifest/payloads remain referenced; orphan writes may remain. During manifest write, incomplete bytes may remain: reading them back is no durability guarantee. Prior revision is recoverable only if the checkpoint really contains its bytes and dependent payloads. Never delete unreceipted or referenced files automatically. Retry against refreshed baseline. Ordinary image-file history coverage is not assumed; checkpoint every managed source payload write and report when recovery is unavailable. #2321 owns host-level save/reopen/failure proof.

Output owner declares targets and allocations, never inferred by file name. Artwork document contains no runtime slots, target paths, caches or save timestamps. Target owner tracks freshness outside authored YAML: generator/version, target binding, sorted transitive `(path,SHA-256(input bytes))`, and emitted output SHA-256. Current only if all match present inputs and output. Dirty/unresolved inputs, external mutation, missing output or partial write mean stale/conflict. Preflight targets and refuse overwriting sources or outside edits. Stop on write failure and list per-file results. A successful subset is not a current build/export; don't launch/package target as successful. This rebuildable record is not a second authoring authority or new format here.

## Structural schema

The [JSON Schema](../schemas/tkr-artwork-source.schema.json) describes parsed values, not full acceptance. The reader checks YAML syntax, ordering and raw limits before projection, resolves paths and IDs, checks uniqueness and retirement, validates geometry and payloads, and enforces all aggregate limits. Missing references are located errors; preserve their authored text.

## Roof manifest example

The digests illustrate the required path spelling; no matching PNG fixtures are supplied.

```yaml
contract: artwork-source
version: 1.0.0-pre.1
canvas: [64, 32]
layers:
  - {id: shingles, name: Shingles, visible: true, opacity: 255}
  - {id: shadow, name: Shadow, visible: true, opacity: 128}
regions:
  - {id: roof-west, name: West roof}
  - {id: roof-east, name: East roof}
frames:
  - id: rest
    name: Rest
    durationMs: 200
    cels:
      - {layer: shingles, png: .tkr-artwork-pixels/1111111111111111111111111111111111111111111111111111111111111111.png, offset: [0, 0]}
      - {layer: shadow, png: .tkr-artwork-pixels/2222222222222222222222222222222222222222222222222222222222222222.png, offset: [0, 0]}
    regions:
      - {region: roof-west, rect: [0, 0, 32, 32]}
      - {region: roof-east, rect: [32, 0, 32, 32]}
    recipe: null
    overrides: []
retired: {layers: [], frames: [], regions: []}
```
For further examples and playback boundaries, see [artwork interchange](artwork-interchange.md#worked-examples).
